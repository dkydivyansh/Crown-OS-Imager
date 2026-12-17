use crown_core::{FlashPhase, FlashProgressEvent};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::Notify;

const DOWNLOAD_WORKERS: usize = 3;
const MULTIPART_THRESHOLD_BYTES: u64 = 16 * 1024 * 1024;
const MAX_SLICE_RETRIES: usize = 10;
const CHUNK_FLUSH_BYTES: usize = 256 * 1024;
const SPEED_PROBE_BYTES: u64 = 1024 * 1024;
const READ_STALL_TIMEOUT: Duration = Duration::from_secs(25);

#[derive(Default)]
pub struct DownloadControl {
    paused: AtomicBool,
    cancelled: AtomicBool,
    notify: Notify,
}

impl DownloadControl {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn request_pause(&self) {
        self.paused.store(true, Ordering::SeqCst);
        self.notify.notify_waiters();
    }

    pub fn request_resume(&self) {
        self.paused.store(false, Ordering::SeqCst);
        self.notify.notify_waiters();
    }

    pub fn request_abort(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.paused.store(false, Ordering::SeqCst);
        self.notify.notify_waiters();
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    /// Waits while paused until resumed or aborted. Returns `true` if aborted.
    pub async fn wait_while_paused(&self) -> bool {
        while self.is_paused() && !self.is_cancelled() {
            self.notify.notified().await;
        }
        self.is_cancelled()
    }
}

pub struct DownloadedImage {
    pub path: PathBuf,
    pub sha256: String,
}

struct TempPartGuard(Option<PathBuf>);

impl TempPartGuard {
    fn disarm(&mut self) {
        self.0 = None;
    }
}

impl Drop for TempPartGuard {
    fn drop(&mut self) {
        if let Some(path) = self.0.take() {
            let _ = fs::remove_file(path);
        }
    }
}

fn round_mbps(bytes_delta: u64, secs_delta: f64) -> f64 {
    if secs_delta <= 0.001 {
        return 0.0;
    }
    let mbps = (bytes_delta as f64 / (1024.0 * 1024.0)) / secs_delta;
    (mbps * 10.0).round() / 10.0
}

fn build_streaming_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Crown-OS-Imager/0.1")
        .http1_only()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(READ_STALL_TIMEOUT)
        .pool_max_idle_per_host(8)
        .tcp_keepalive(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP downloader: {e}"))
}

fn build_probe_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Crown-OS-Imager/0.1")
        .http1_only()
        .connect_timeout(Duration::from_secs(8))
        .read_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Failed to initialize probe HTTP client: {e}"))
}

fn write_all_at_path(path: &Path, data: &[u8], offset: u64) -> std::io::Result<()> {
    let mut file = OpenOptions::new().write(true).open(path)?;
    file.seek(SeekFrom::Start(offset))?;
    file.write_all(data)?;
    Ok(())
}

async fn flush_buf_to_path(
    path: &Path,
    buf: &mut Vec<u8>,
    current_start: &mut u64,
    downloaded: &AtomicU64,
) -> Result<(), String> {
    if buf.is_empty() {
        return Ok(());
    }
    let data = std::mem::take(buf);
    let len = data.len() as u64;
    let offset = *current_start;
    let path_owned = path.to_path_buf();
    tokio::task::spawn_blocking(move || write_all_at_path(&path_owned, &data, offset))
        .await
        .map_err(|e| format!("Cache write task failed: {e}"))?
        .map_err(|e| format!("Failed writing to image cache: {e}"))?;

    *current_start += len;
    downloaded.fetch_add(len, Ordering::Relaxed);
    Ok(())
}

async fn flush_buf_to_disk(
    file: &Arc<File>,
    buf: &mut Vec<u8>,
    current_start: &mut u64,
    downloaded: &AtomicU64,
) -> Result<(), String> {
    if buf.is_empty() {
        return Ok(());
    }
    let data = std::mem::take(buf);
    let len = data.len() as u64;
    let offset = *current_start;
    let file_ref = Arc::clone(file);
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        let mut guard = &*file_ref;
        guard.seek(SeekFrom::Start(offset))?;
        guard.write_all(&data)?;
        Ok(())
    })
    .await
    .map_err(|e| format!("Cache write task failed: {e}"))?
    .map_err(|e| format!("Failed writing to image cache: {e}"))?;

    *current_start += len;
    downloaded.fetch_add(len, Ordering::Relaxed);
    Ok(())
}

fn parse_content_range_total(header_val: Option<&reqwest::header::HeaderValue>) -> Option<u64> {
    let text = header_val?.to_str().ok()?;
    let (_, total_str) = text.rsplit_once('/')?;
    if total_str.trim() == "*" {
        return None;
    }
    total_str.trim().parse::<u64>().ok()
}

fn parse_retry_after_secs(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    let text = headers
        .get(reqwest::header::RETRY_AFTER)?
        .to_str()
        .ok()?
        .trim();
    text.parse::<u64>().ok().map(|s| s.clamp(2, 45))
}

#[derive(Clone)]
struct ProbeMetadata {
    label: &'static str,
    final_url: String,
    total_bytes: u64,
    supports_ranges: bool,
    bytes_per_sec: f64,
}

async fn benchmark_url(
    client: reqwest::Client,
    url: String,
    label: &'static str,
) -> Option<ProbeMetadata> {
    let sample_end = SPEED_PROBE_BYTES - 1;
    let start = Instant::now();
    let mut resp = client
        .get(&url)
        .header(reqwest::header::RANGE, format!("bytes=0-{sample_end}"))
        .send()
        .await
        .ok()?;

    let status = resp.status();
    if !status.is_success() {
        return None;
    }

    let final_url = resp.url().to_string();
    let supports_ranges = status == reqwest::StatusCode::PARTIAL_CONTENT;
    let total_bytes = if supports_ranges {
        parse_content_range_total(resp.headers().get(reqwest::header::CONTENT_RANGE)).unwrap_or(0)
    } else {
        resp.content_length().unwrap_or(0)
    };

    let mut received: u64 = 0;
    while received < SPEED_PROBE_BYTES && start.elapsed() < Duration::from_millis(2500) {
        match tokio::time::timeout(Duration::from_millis(2500), resp.chunk()).await {
            Ok(Ok(Some(chunk))) => received += chunk.len() as u64,
            _ => break,
        }
    }

    let elapsed = start.elapsed().as_secs_f64().max(0.05);
    let bytes_per_sec = if received > 0 {
        received as f64 / elapsed
    } else {
        0.0
    };

    Some(ProbeMetadata {
        label,
        final_url,
        total_bytes,
        supports_ranges,
        bytes_per_sec,
    })
}

async fn select_ordered_sources(
    primary_url: &str,
    mirror_url: Option<&str>,
    control: &DownloadControl,
    emit: &(dyn Fn(FlashProgressEvent) + Send + Sync),
) -> Result<Vec<ProbeMetadata>, String> {
    let client = build_probe_client()?;
    let mirror_clean = mirror_url
        .map(str::trim)
        .filter(|u| !u.is_empty() && *u != primary_url);

    let Some(mirror) = mirror_clean else {
        emit(FlashProgressEvent {
            phase: FlashPhase::Preparing,
            bytes_processed: 0,
            total_bytes: 0,
            speed_mbps: 0.0,
            message: Some("Testing primary server speed...".to_string()),
        });
        let p = tokio::select! {
            res = benchmark_url(client, primary_url.to_string(), "primary") => res,
            _ = control.notify.notified(), if control.is_cancelled() => None,
        };
        if control.is_cancelled() {
            return Err("Download aborted".to_string());
        }
        return Ok(p.into_iter().collect());
    };

    emit(FlashProgressEvent {
        phase: FlashPhase::Preparing,
        bytes_processed: 0,
        total_bytes: 0,
        speed_mbps: 0.0,
        message: Some("Benchmarking primary & mirror servers...".to_string()),
    });

    let p_fut = benchmark_url(client.clone(), primary_url.to_string(), "primary");
    let m_fut = benchmark_url(client, mirror.to_string(), "mirror");
    let (p_res, m_res) = tokio::join!(p_fut, m_fut);

    if control.is_cancelled() {
        return Err("Download aborted".to_string());
    }

    match (p_res, m_res) {
        (Some(p), Some(m)) => {
            let p_mbps = (p.bytes_per_sec / (1024.0 * 1024.0) * 10.0).round() / 10.0;
            let m_mbps = (m.bytes_per_sec / (1024.0 * 1024.0) * 10.0).round() / 10.0;
            let mirror_faster = m.bytes_per_sec > p.bytes_per_sec * 1.1;
            let ordered = if mirror_faster {
                vec![m, p]
            } else {
                vec![p, m]
            };
            emit(FlashProgressEvent {
                phase: FlashPhase::Preparing,
                bytes_processed: 0,
                total_bytes: 0,
                speed_mbps: 0.0,
                message: Some(format!(
                    "Using {} server (primary {p_mbps:.1} MB/s vs mirror {m_mbps:.1} MB/s)",
                    ordered[0].label
                )),
            });
            Ok(ordered)
        }
        (Some(p), None) => Ok(vec![p]),
        (None, Some(m)) => Ok(vec![m]),
        (None, None) => Ok(Vec::new()),
    }
}

enum SliceOutcome {
    Complete,
    Yielded {
        next_start: u64,
        cooldown_secs: Option<u64>,
    },
}

#[allow(clippy::too_many_arguments)]
async fn download_slice_resilient(
    client: &reqwest::Client,
    urls: &[String],
    part_path: &Path,
    (start, end_inclusive): (u64, u64),
    downloaded: &AtomicU64,
    throttle_signal: &AtomicBool,
    allow_yield_on_429: bool,
    control: &DownloadControl,
) -> Result<SliceOutcome, String> {
    let mut current_start = start;
    let mut last_err = String::from("Download slice failed");
    let mut retries = 0usize;

    loop {
        if control.is_cancelled() {
            return Err("Download aborted".to_string());
        }
        if control.is_paused() || throttle_signal.load(Ordering::Relaxed) {
            return Ok(SliceOutcome::Yielded {
                next_start: current_start,
                cooldown_secs: None,
            });
        }
        if current_start > end_inclusive {
            return Ok(SliceOutcome::Complete);
        }

        let attempt_start = current_start;
        let url = &urls[retries % urls.len()];
        let range_header = format!("bytes={current_start}-{end_inclusive}");

        let send_fut = client
            .get(url)
            .header(reqwest::header::RANGE, range_header)
            .send();

        let resp_res = tokio::select! {
            res = send_fut => res,
            _ = control.notify.notified() => {
                if control.is_cancelled() {
                    return Err("Download aborted".to_string());
                }
                if control.is_paused() || throttle_signal.load(Ordering::Relaxed) {
                    return Ok(SliceOutcome::Yielded { next_start: current_start, cooldown_secs: None });
                }
                continue;
            }
        };

        let mut resp = match resp_res {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("Request failed: {e}");
                retries += 1;
                if retries >= MAX_SLICE_RETRIES {
                    return Err(last_err);
                }
                backoff_wait(retries - 1, None, control).await;
                continue;
            }
        };

        if resp.status() == reqwest::StatusCode::TOO_MANY_REQUESTS
            || resp.status() == reqwest::StatusCode::SERVICE_UNAVAILABLE
        {
            let retry_after = parse_retry_after_secs(resp.headers());
            let cooldown = retry_after.unwrap_or_else(|| (4 * (retries as u64 + 1)).min(25));
            last_err = format!(
                "Server returned HTTP {} for byte range request",
                resp.status().as_u16()
            );

            if allow_yield_on_429 {
                throttle_signal.store(true, Ordering::SeqCst);
                control.notify.notify_waiters();
                return Ok(SliceOutcome::Yielded {
                    next_start: current_start,
                    cooldown_secs: Some(cooldown),
                });
            }

            retries += 1;
            if retries >= MAX_SLICE_RETRIES {
                return Err(last_err);
            }
            backoff_wait(retries - 1, Some(cooldown), control).await;
            continue;
        }

        if resp.status() != reqwest::StatusCode::PARTIAL_CONTENT {
            last_err = format!(
                "Server returned HTTP {} for byte range request",
                resp.status().as_u16()
            );
            retries += 1;
            if retries >= MAX_SLICE_RETRIES {
                return Err(last_err);
            }
            backoff_wait(retries.saturating_sub(1), None, control).await;
            continue;
        }

        let mut local_buf = Vec::with_capacity(CHUNK_FLUSH_BYTES);
        let mut stream_err: Option<String> = None;

        while current_start + (local_buf.len() as u64) <= end_inclusive {
            if control.is_cancelled() {
                return Err("Download aborted".to_string());
            }
            if control.is_paused() || throttle_signal.load(Ordering::Relaxed) {
                flush_buf_to_path(part_path, &mut local_buf, &mut current_start, downloaded)
                    .await?;
                return Ok(SliceOutcome::Yielded {
                    next_start: current_start,
                    cooldown_secs: None,
                });
            }

            let next_chunk = tokio::select! {
                res = tokio::time::timeout(READ_STALL_TIMEOUT, resp.chunk()) => res,
                _ = control.notify.notified() => {
                    flush_buf_to_path(part_path, &mut local_buf, &mut current_start, downloaded).await?;
                    if control.is_cancelled() {
                        return Err("Download aborted".to_string());
                    }
                    if control.is_paused() || throttle_signal.load(Ordering::Relaxed) {
                        return Ok(SliceOutcome::Yielded { next_start: current_start, cooldown_secs: None });
                    }
                    continue;
                }
            };

            match next_chunk {
                Ok(Ok(Some(bytes))) => {
                    let remaining = (end_inclusive + 1)
                        .saturating_sub(current_start + local_buf.len() as u64)
                        as usize;
                    let take = bytes.len().min(remaining);
                    if take > 0 {
                        local_buf.extend_from_slice(&bytes[..take]);
                    }
                    if local_buf.len() >= CHUNK_FLUSH_BYTES
                        || current_start + (local_buf.len() as u64) > end_inclusive
                    {
                        flush_buf_to_path(
                            part_path,
                            &mut local_buf,
                            &mut current_start,
                            downloaded,
                        )
                        .await?;
                    }
                }
                Ok(Ok(None)) => {
                    flush_buf_to_path(part_path, &mut local_buf, &mut current_start, downloaded)
                        .await?;
                    if current_start <= end_inclusive {
                        stream_err = Some(format!(
                            "Connection closed early ({current_start}/{end_inclusive} bytes)"
                        ));
                    }
                    break;
                }
                Ok(Err(e)) => {
                    flush_buf_to_path(part_path, &mut local_buf, &mut current_start, downloaded)
                        .await?;
                    stream_err = Some(format!("Stream interrupted: {e}"));
                    break;
                }
                Err(_) => {
                    flush_buf_to_path(part_path, &mut local_buf, &mut current_start, downloaded)
                        .await?;
                    stream_err = Some("Connection stalled during chunk download".to_string());
                    break;
                }
            }
        }

        flush_buf_to_path(part_path, &mut local_buf, &mut current_start, downloaded).await?;
        if current_start > end_inclusive {
            return Ok(SliceOutcome::Complete);
        }

        if current_start > attempt_start + 512 * 1024 {
            retries = 0;
        } else {
            retries += 1;
        }
        if let Some(msg) = stream_err {
            last_err = msg;
        }
        if retries >= MAX_SLICE_RETRIES {
            return Err(last_err);
        }
        backoff_wait(retries.saturating_sub(1), None, control).await;
    }
}

async fn backoff_wait(attempt: usize, explicit_secs: Option<u64>, control: &DownloadControl) {
    let delay_ms = if let Some(secs) = explicit_secs {
        secs * 1000
    } else {
        (500u64.saturating_mul(1u64 << attempt.min(4))).min(8000)
    };
    tokio::select! {
        _ = tokio::time::sleep(Duration::from_millis(delay_ms)) => {},
        _ = control.notify.notified() => {},
    }
}

async fn download_multipart(
    sources: &[ProbeMetadata],
    total_bytes: u64,
    part_path: &Path,
    control: &Arc<DownloadControl>,
    emit: &(dyn Fn(FlashProgressEvent) + Send + Sync),
) -> Result<(), String> {
    let primary = &sources[0];
    let urls: Arc<Vec<String>> = Arc::new(
        sources
            .iter()
            .filter(|s| s.supports_ranges && (s.total_bytes == 0 || s.total_bytes == total_bytes))
            .map(|s| s.final_url.clone())
            .collect(),
    );
    let label = primary.label;

    let part_owned = part_path.to_path_buf();
    let part_for_create = part_owned.clone();
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        let f = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(&part_for_create)?;
        f.set_len(total_bytes)?;
        f.sync_data()?;
        Ok(())
    })
    .await
    .map_err(|e| format!("Failed creating cache file: {e}"))?
    .map_err(|e| format!("Failed pre-allocating cache file: {e}"))?;
    let shared_path = Arc::new(part_owned);

    let worker_count = DOWNLOAD_WORKERS as u64;
    let slice_size = total_bytes.div_ceil(worker_count).max(1);
    let mut chunks = VecDeque::new();
    let mut offset = 0u64;
    while offset < total_bytes {
        let end = (offset + slice_size - 1).min(total_bytes - 1);
        chunks.push_back((offset, end));
        offset = end + 1;
    }

    let queue = Arc::new(Mutex::new(chunks));
    let downloaded = Arc::new(AtomicU64::new(0));
    let completed_slice_bytes = Arc::new(AtomicU64::new(0));
    let client = build_streaming_client()?;
    let mut active_workers = DOWNLOAD_WORKERS;

    emit(FlashProgressEvent {
        phase: FlashPhase::Downloading,
        bytes_processed: 0,
        total_bytes,
        speed_mbps: 0.0,
        message: Some(format!(
            "Downloading from {label} server ({active_workers} streams)"
        )),
    });

    let mut max_reported_bytes = 0u64;
    let mut last_bytes = 0u64;
    let mut last_emit = Instant::now();
    let mut smoothed_mbps = 0.0f64;

    loop {
        if control.is_cancelled() {
            return Err("Download aborted".to_string());
        }

        if control.is_paused() {
            let now_bytes = downloaded
                .load(Ordering::Relaxed)
                .min(total_bytes)
                .max(max_reported_bytes);
            max_reported_bytes = now_bytes;
            smoothed_mbps = 0.0;
            last_bytes = now_bytes;
            emit(FlashProgressEvent {
                phase: FlashPhase::Paused,
                bytes_processed: now_bytes,
                total_bytes,
                speed_mbps: 0.0,
                message: Some("Download paused".to_string()),
            });
            if control.wait_while_paused().await {
                return Err("Download aborted".to_string());
            }
            last_emit = Instant::now();
            emit(FlashProgressEvent {
                phase: FlashPhase::Downloading,
                bytes_processed: now_bytes,
                total_bytes,
                speed_mbps: 0.0,
                message: Some(format!(
                    "Resuming download from {label} server ({active_workers} streams)"
                )),
            });
        }

        if queue.lock().unwrap().is_empty() {
            break;
        }

        let worker_abort = Arc::new(AtomicBool::new(false));
        let throttle_signal = Arc::new(AtomicBool::new(false));
        let cooldown_slot: Arc<Mutex<Option<u64>>> = Arc::new(Mutex::new(None));
        let error_slot: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let mut join_set = tokio::task::JoinSet::new();
        let allow_yield = active_workers > 1;

        for _ in 0..active_workers {
            let q = Arc::clone(&queue);
            let dl = Arc::clone(&downloaded);
            let done_bytes = Arc::clone(&completed_slice_bytes);
            let abort_flag = Arc::clone(&worker_abort);
            let throttle = Arc::clone(&throttle_signal);
            let cd_slot = Arc::clone(&cooldown_slot);
            let ctrl = Arc::clone(control);
            let err_out = Arc::clone(&error_slot);
            let c = client.clone();
            let u = Arc::clone(&urls);
            let p = Arc::clone(&shared_path);

            join_set.spawn(async move {
                loop {
                    if ctrl.is_cancelled()
                        || ctrl.is_paused()
                        || throttle.load(Ordering::Relaxed)
                        || abort_flag.load(Ordering::Relaxed)
                    {
                        break;
                    }
                    let next_chunk = {
                        let mut guard = q.lock().unwrap();
                        guard.pop_front()
                    };
                    let Some((start, end)) = next_chunk else {
                        break;
                    };

                    match download_slice_resilient(
                        &c,
                        &u,
                        &p,
                        (start, end),
                        &dl,
                        &throttle,
                        allow_yield,
                        &ctrl,
                    )
                    .await
                    {
                        Ok(SliceOutcome::Complete) => {
                            done_bytes.fetch_add(end - start + 1, Ordering::SeqCst);
                        }
                        Ok(SliceOutcome::Yielded {
                            next_start,
                            cooldown_secs,
                        }) => {
                            if next_start > start {
                                done_bytes.fetch_add(next_start - start, Ordering::SeqCst);
                            }
                            if next_start <= end {
                                q.lock().unwrap().push_front((next_start, end));
                            }
                            if let Some(secs) = cooldown_secs {
                                let mut cd_guard = cd_slot.lock().unwrap();
                                *cd_guard = Some(cd_guard.unwrap_or(0).max(secs));
                            }
                            break;
                        }
                        Err(err_msg) => {
                            abort_flag.store(true, Ordering::Relaxed);
                            let mut guard = err_out.lock().unwrap();
                            if guard.is_none() {
                                *guard = Some(err_msg);
                            }
                            break;
                        }
                    }
                }
            });
        }

        let mut ticker = tokio::time::interval(Duration::from_millis(180));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        while !join_set.is_empty() {
            tokio::select! {
                joined = join_set.join_next() => {
                    match joined {
                        None => break,
                        Some(Err(join_err)) => {
                            worker_abort.store(true, Ordering::Relaxed);
                            return Err(format!("Download worker failed: {join_err}"));
                        }
                        Some(Ok(())) => {}
                    }
                }
                _ = ticker.tick() => {
                    if control.is_cancelled() || control.is_paused() || throttle_signal.load(Ordering::Relaxed) {
                        continue;
                    }
                    let now_bytes = downloaded
                        .load(Ordering::Relaxed)
                        .min(total_bytes)
                        .max(max_reported_bytes);
                    max_reported_bytes = now_bytes;

                    let dt = last_emit.elapsed().as_secs_f64();
                    if dt >= 0.15 {
                        let inst_mbps = round_mbps(now_bytes.saturating_sub(last_bytes), dt);
                        smoothed_mbps = if smoothed_mbps == 0.0 {
                            inst_mbps
                        } else {
                            ((smoothed_mbps * 0.65 + inst_mbps * 0.35) * 10.0).round() / 10.0
                        };
                        emit(FlashProgressEvent {
                            phase: FlashPhase::Downloading,
                            bytes_processed: now_bytes,
                            total_bytes,
                            speed_mbps: smoothed_mbps,
                            message: None,
                        });
                        last_bytes = now_bytes;
                        last_emit = Instant::now();
                    }
                }
            }
        }

        if control.is_cancelled() {
            return Err("Download aborted".to_string());
        }

        let err_opt = error_slot.lock().unwrap().take();
        if let Some(err_msg) = err_opt {
            return Err(err_msg);
        }

        let cooldown_opt = cooldown_slot.lock().unwrap().take();
        if throttle_signal.load(Ordering::Relaxed) {
            active_workers = 1;
            let wait_secs = cooldown_opt.unwrap_or(5);
            let now_bytes = downloaded
                .load(Ordering::Relaxed)
                .min(total_bytes)
                .max(max_reported_bytes);
            max_reported_bytes = now_bytes;
            emit(FlashProgressEvent {
                phase: FlashPhase::Downloading,
                bytes_processed: now_bytes,
                total_bytes,
                speed_mbps: 0.0,
                message: Some(format!(
                    "Rate limited (HTTP 429) — cooling down {wait_secs}s and switching to 1 stream"
                )),
            });
            backoff_wait(0, Some(wait_secs), control).await;
            last_bytes = now_bytes;
            smoothed_mbps = 0.0;
            last_emit = Instant::now();
        }
    }

    let completed_total = completed_slice_bytes.load(Ordering::SeqCst);
    if completed_total != total_bytes {
        return Err(format!(
            "Incomplete multipart download ({completed_total}/{total_bytes} bytes verified)"
        ));
    }

    let path_for_sync = Arc::clone(&shared_path);
    let _ = tokio::task::spawn_blocking(move || {
        if let Ok(f) = File::open(&*path_for_sync) {
            let _ = f.sync_data();
        }
    })
    .await;

    emit(FlashProgressEvent {
        phase: FlashPhase::Downloading,
        bytes_processed: total_bytes,
        total_bytes,
        speed_mbps: smoothed_mbps,
        message: Some("Download complete".to_string()),
    });

    Ok(())
}

async fn download_single_stream(
    urls: &[String],
    supports_ranges: bool,
    expected_total: u64,
    part_path: &Path,
    control: &Arc<DownloadControl>,
    emit: &(dyn Fn(FlashProgressEvent) + Send + Sync),
) -> Result<u64, String> {
    let client = build_streaming_client()?;
    let part_owned = part_path.to_path_buf();
    let file = Arc::new(
        tokio::task::spawn_blocking(move || {
            OpenOptions::new()
                .create(true)
                .truncate(true)
                .read(true)
                .write(true)
                .open(&part_owned)
        })
        .await
        .map_err(|e| format!("Failed creating cache file: {e}"))?
        .map_err(|e| format!("Failed opening cache file: {e}"))?,
    );

    let mut total = expected_total;
    let mut downloaded: u64 = 0;
    let mut last_bytes: u64 = 0;
    let mut last_emit = Instant::now();
    let mut smoothed_mbps = 0.0f64;
    let mut local_buf = Vec::with_capacity(CHUNK_FLUSH_BYTES);
    let mut last_err = String::from("Download failed");

    emit(FlashProgressEvent {
        phase: FlashPhase::Downloading,
        bytes_processed: 0,
        total_bytes: total,
        speed_mbps: 0.0,
        message: Some("Downloading Crown OS image".to_string()),
    });

    let mut retries = 0usize;
    loop {
        if control.is_cancelled() {
            return Err("Download aborted".to_string());
        }
        if control.is_paused() {
            let mut offset = downloaded;
            let counter = AtomicU64::new(0);
            flush_buf_to_disk(&file, &mut local_buf, &mut offset, &counter).await?;
            downloaded = offset;
            emit(FlashProgressEvent {
                phase: FlashPhase::Paused,
                bytes_processed: downloaded,
                total_bytes: total.max(downloaded),
                speed_mbps: 0.0,
                message: Some("Download paused".to_string()),
            });
            if control.wait_while_paused().await {
                return Err("Download aborted".to_string());
            }
            last_bytes = downloaded;
            smoothed_mbps = 0.0;
            last_emit = Instant::now();
            emit(FlashProgressEvent {
                phase: FlashPhase::Downloading,
                bytes_processed: downloaded,
                total_bytes: total.max(downloaded),
                speed_mbps: 0.0,
                message: Some("Resuming download".to_string()),
            });
            continue;
        }

        let start_offset_this_attempt = downloaded;
        let url = &urls[retries % urls.len()];
        let mut req = client.get(url);
        let requesting_resume = supports_ranges && downloaded > 0;
        if requesting_resume {
            req = req.header(reqwest::header::RANGE, format!("bytes={downloaded}-"));
        }

        let resp_res = tokio::select! {
            res = req.send() => res,
            _ = control.notify.notified() => {
                if control.is_cancelled() {
                    return Err("Download aborted".to_string());
                }
                continue;
            }
        };

        let mut resp = match resp_res {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("Failed to download image: {e}");
                retries += 1;
                if retries >= MAX_SLICE_RETRIES {
                    return Err(last_err);
                }
                backoff_wait(retries - 1, None, control).await;
                continue;
            }
        };

        if requesting_resume && resp.status() == reqwest::StatusCode::OK {
            downloaded = 0;
            last_bytes = 0;
            let file_trunc = Arc::clone(&file);
            let _ = tokio::task::spawn_blocking(move || file_trunc.set_len(0)).await;
        } else if !resp.status().is_success() {
            let explicit_wait = if resp.status() == reqwest::StatusCode::TOO_MANY_REQUESTS
                || resp.status() == reqwest::StatusCode::SERVICE_UNAVAILABLE
            {
                Some(
                    parse_retry_after_secs(resp.headers())
                        .unwrap_or_else(|| (4 * (retries as u64 + 1)).min(25)),
                )
            } else {
                None
            };
            last_err = format!("Download server returned HTTP {}", resp.status().as_u16());
            retries += 1;
            if retries >= MAX_SLICE_RETRIES {
                return Err(last_err);
            }
            backoff_wait(retries - 1, explicit_wait, control).await;
            continue;
        }

        if total == 0 {
            if let Some(len) = resp.content_length() {
                total = downloaded + len;
            }
        }

        let mut completed_eof = false;
        loop {
            if control.is_cancelled() {
                return Err("Download aborted".to_string());
            }
            if control.is_paused() {
                let mut offset = downloaded;
                let counter = AtomicU64::new(0);
                flush_buf_to_disk(&file, &mut local_buf, &mut offset, &counter).await?;
                downloaded = offset;
                break;
            }

            let next_chunk = tokio::select! {
                res = tokio::time::timeout(READ_STALL_TIMEOUT, resp.chunk()) => res,
                _ = control.notify.notified() => {
                    let mut offset = downloaded;
                    let counter = AtomicU64::new(0);
                    flush_buf_to_disk(&file, &mut local_buf, &mut offset, &counter).await?;
                    downloaded = offset;
                    if control.is_cancelled() {
                        return Err("Download aborted".to_string());
                    }
                    break;
                }
            };

            match next_chunk {
                Ok(Ok(Some(bytes))) => {
                    local_buf.extend_from_slice(&bytes);
                    if local_buf.len() >= CHUNK_FLUSH_BYTES {
                        let mut offset = downloaded;
                        let counter = AtomicU64::new(0);
                        flush_buf_to_disk(&file, &mut local_buf, &mut offset, &counter).await?;
                        downloaded = offset;
                    }

                    let buffered_total = downloaded + local_buf.len() as u64;
                    let dt = last_emit.elapsed().as_secs_f64();
                    if dt >= 0.2 || (total > 0 && buffered_total >= total) {
                        let inst_mbps = round_mbps(buffered_total.saturating_sub(last_bytes), dt);
                        smoothed_mbps = if smoothed_mbps == 0.0 {
                            inst_mbps
                        } else {
                            ((smoothed_mbps * 0.65 + inst_mbps * 0.35) * 10.0).round() / 10.0
                        };
                        emit(FlashProgressEvent {
                            phase: FlashPhase::Downloading,
                            bytes_processed: buffered_total,
                            total_bytes: total.max(buffered_total),
                            speed_mbps: smoothed_mbps,
                            message: None,
                        });
                        last_bytes = buffered_total;
                        last_emit = Instant::now();
                    }
                }
                Ok(Ok(None)) => {
                    let mut offset = downloaded;
                    let counter = AtomicU64::new(0);
                    flush_buf_to_disk(&file, &mut local_buf, &mut offset, &counter).await?;
                    downloaded = offset;
                    if total == 0 || downloaded >= total {
                        completed_eof = true;
                    } else {
                        last_err = format!("Incomplete download ({downloaded}/{total} bytes)");
                    }
                    break;
                }
                Ok(Err(e)) => {
                    let mut offset = downloaded;
                    let counter = AtomicU64::new(0);
                    flush_buf_to_disk(&file, &mut local_buf, &mut offset, &counter).await?;
                    downloaded = offset;
                    last_err = format!("Stream interrupted: {e}");
                    break;
                }
                Err(_) => {
                    let mut offset = downloaded;
                    let counter = AtomicU64::new(0);
                    flush_buf_to_disk(&file, &mut local_buf, &mut offset, &counter).await?;
                    downloaded = offset;
                    last_err = "Connection stalled during download".to_string();
                    break;
                }
            }
        }

        if completed_eof {
            let file_for_sync = Arc::clone(&file);
            let _ = tokio::task::spawn_blocking(move || file_for_sync.sync_data()).await;
            emit(FlashProgressEvent {
                phase: FlashPhase::Downloading,
                bytes_processed: downloaded,
                total_bytes: total.max(downloaded),
                speed_mbps: smoothed_mbps,
                message: Some("Download complete".to_string()),
            });
            return Ok(downloaded);
        }

        if !control.is_paused() {
            if downloaded > start_offset_this_attempt + 512 * 1024 {
                retries = 0;
            } else {
                retries += 1;
            }
            if retries >= MAX_SLICE_RETRIES {
                return Err(last_err);
            }
            backoff_wait(retries.saturating_sub(1), None, control).await;
        }
    }
}

async fn hash_file_with_progress(
    path: PathBuf,
    total: u64,
    message: &'static str,
    control: Arc<DownloadControl>,
    emit: Arc<dyn Fn(FlashProgressEvent) + Send + Sync>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || -> Result<String, String> {
        emit(FlashProgressEvent {
            phase: FlashPhase::Preparing,
            bytes_processed: 0,
            total_bytes: total,
            speed_mbps: 0.0,
            message: Some(message.to_string()),
        });

        let mut hasher = Sha256::new();
        let mut reader = File::open(&path)
            .map_err(|e| format!("Failed reading cached image for verification: {e}"))?;
        let mut buf = vec![0u8; 2 * 1024 * 1024];
        let mut hashed = 0u64;
        let mut last_bytes = 0u64;
        let mut last_emit = Instant::now();

        loop {
            if control.is_cancelled() {
                return Err("Flashing aborted".to_string());
            }
            let n = reader
                .read(&mut buf)
                .map_err(|e| format!("Failed hashing downloaded image: {e}"))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            hashed += n as u64;

            let elapsed = last_emit.elapsed().as_secs_f64();
            if elapsed >= 0.2 || hashed >= total {
                let mbps = round_mbps(hashed.saturating_sub(last_bytes), elapsed);
                emit(FlashProgressEvent {
                    phase: FlashPhase::Preparing,
                    bytes_processed: hashed,
                    total_bytes: total,
                    speed_mbps: mbps,
                    message: Some(message.to_string()),
                });
                last_bytes = hashed;
                last_emit = Instant::now();
            }
        }

        Ok(hex::encode(hasher.finalize()))
    })
    .await
    .map_err(|e| format!("Verification task failed: {e}"))?
}

fn cache_paths_for_image(
    url: &str,
    expected_sha256: Option<&str>,
) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let cache_dir = std::env::temp_dir().join("crown-os-imager-cache");
    fs::create_dir_all(&cache_dir)
        .map_err(|e| format!("Failed to create cache directory in temp dir: {e}"))?;

    let key_material = expected_sha256
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| url.trim().to_string());

    let digest = hex::encode(Sha256::digest(key_material.as_bytes()));
    let short_key = &digest[..16];
    let cache_path = cache_dir.join(format!("crown-os-{short_key}.iso"));
    let part_path = cache_dir.join(format!("crown-os-{short_key}.iso.part"));
    Ok((cache_dir, cache_path, part_path))
}

fn cleanup_stale_cache_entries(cache_dir: &Path, keep_cache: &Path, keep_part: &Path) {
    let Ok(entries) = fs::read_dir(cache_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() && path != keep_cache && path != keep_part {
            let _ = fs::remove_file(path);
        }
    }
}

pub async fn download_and_verify_to_cache(
    url: &str,
    mirror_url: Option<&str>,
    expected_sha256: Option<&str>,
    control: Arc<DownloadControl>,
    emit: Arc<dyn Fn(FlashProgressEvent) + Send + Sync>,
) -> Result<DownloadedImage, String> {
    if control.is_cancelled() {
        return Err("Download aborted".to_string());
    }

    let expected_norm = expected_sha256
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());

    let (cache_dir, cache_path, part_path) = cache_paths_for_image(url, expected_norm.as_deref())?;

    if let Some(ref norm) = expected_norm {
        if let Ok(meta) = fs::metadata(&cache_path) {
            let cached_size = meta.len();
            if cached_size > 0 {
                emit(FlashProgressEvent {
                    phase: FlashPhase::Downloading,
                    bytes_processed: cached_size,
                    total_bytes: cached_size,
                    speed_mbps: 0.0,
                    message: Some("Using cached image from temp folder".to_string()),
                });
                let computed = hash_file_with_progress(
                    cache_path.clone(),
                    cached_size,
                    "Verifying cached package SHA-256",
                    Arc::clone(&control),
                    Arc::clone(&emit),
                )
                .await?;
                if computed == *norm {
                    return Ok(DownloadedImage {
                        path: cache_path,
                        sha256: computed,
                    });
                }
                let _ = fs::remove_file(&cache_path);
            }
        }
    }

    let sources = select_ordered_sources(url, mirror_url, &control, emit.as_ref()).await?;
    if control.is_cancelled() {
        return Err("Download aborted".to_string());
    }

    if expected_norm.is_none() {
        if let (Some(first), Ok(meta)) = (sources.first(), fs::metadata(&cache_path)) {
            let cached_size = meta.len();
            if first.total_bytes > 0 && cached_size == first.total_bytes {
                emit(FlashProgressEvent {
                    phase: FlashPhase::Downloading,
                    bytes_processed: cached_size,
                    total_bytes: cached_size,
                    speed_mbps: 0.0,
                    message: Some("Using cached image from temp folder".to_string()),
                });
                let computed = hash_file_with_progress(
                    cache_path.clone(),
                    cached_size,
                    "Verifying cached package SHA-256",
                    Arc::clone(&control),
                    Arc::clone(&emit),
                )
                .await?;
                return Ok(DownloadedImage {
                    path: cache_path,
                    sha256: computed,
                });
            }
            let _ = fs::remove_file(&cache_path);
        }
    }

    cleanup_stale_cache_entries(&cache_dir, &cache_path, &part_path);
    let mut part_guard = TempPartGuard(Some(part_path.clone()));

    let final_size = match sources.first() {
        Some(meta) if meta.supports_ranges && meta.total_bytes >= MULTIPART_THRESHOLD_BYTES => {
            download_multipart(
                &sources,
                meta.total_bytes,
                &part_path,
                &control,
                emit.as_ref(),
            )
            .await?;
            meta.total_bytes
        }
        Some(meta) => {
            let urls: Vec<String> = sources.iter().map(|s| s.final_url.clone()).collect();
            download_single_stream(
                &urls,
                meta.supports_ranges,
                meta.total_bytes,
                &part_path,
                &control,
                emit.as_ref(),
            )
            .await?
        }
        None => {
            let mut fallback_urls = vec![url.to_string()];
            if let Some(m) = mirror_url
                .map(str::trim)
                .filter(|u| !u.is_empty() && *u != url)
            {
                fallback_urls.push(m.to_string());
            }
            download_single_stream(
                &fallback_urls,
                false,
                0,
                &part_path,
                &control,
                emit.as_ref(),
            )
            .await?
        }
    };

    let computed = hash_file_with_progress(
        part_path.clone(),
        final_size,
        "Verifying package SHA-256",
        Arc::clone(&control),
        Arc::clone(&emit),
    )
    .await?;

    if let Some(ref norm) = expected_norm {
        if *norm != computed {
            return Err(format!(
                "Downloaded image SHA-256 mismatch (expected {norm}, got {computed})"
            ));
        }
    }

    let _ = fs::remove_file(&cache_path);
    fs::rename(&part_path, &cache_path)
        .map_err(|e| format!("Failed saving verified image to cache: {e}"))?;
    part_guard.disarm();

    Ok(DownloadedImage {
        path: cache_path,
        sha256: computed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::atomic::AtomicUsize;

    fn parse_range_header(req: &str, total: usize) -> Option<(usize, usize)> {
        for line in req.lines() {
            if let Some(rest) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                let (s, e) = rest.trim().split_once('-')?;
                let start = s.parse::<usize>().ok()?;
                let end = if e.is_empty() {
                    total.saturating_sub(1)
                } else {
                    e.parse::<usize>().ok()?.min(total.saturating_sub(1))
                };
                if start <= end && start < total {
                    return Some((start, end));
                }
            }
        }
        None
    }

    #[tokio::test]
    async fn multipart_resilient_download_matches_sha256_after_drops_and_429() {
        let total_size = 18 * 1024 * 1024;
        let payload: Arc<Vec<u8>> = Arc::new(
            (0..total_size)
                .map(|i: usize| {
                    ((i.wrapping_mul(131).wrapping_add((i >> 8).wrapping_mul(17))) & 0xff) as u8
                })
                .collect(),
        );
        let expected_sha = hex::encode(Sha256::digest(&*payload));

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
        let port = listener.local_addr().unwrap().port();
        let req_count = Arc::new(AtomicUsize::new(0));
        let stop = Arc::new(AtomicBool::new(false));

        let srv_payload = Arc::clone(&payload);
        let srv_reqs = Arc::clone(&req_count);
        let srv_stop = Arc::clone(&stop);

        let srv_thread = std::thread::spawn(move || {
            listener.set_nonblocking(true).unwrap();
            while !srv_stop.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let data = Arc::clone(&srv_payload);
                        let reqs = Arc::clone(&srv_reqs);
                        std::thread::spawn(move || {
                            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                            let mut buf = [0u8; 4096];
                            let Ok(n) = stream.read(&mut buf) else {
                                return;
                            };
                            if n == 0 {
                                return;
                            }
                            let req_str = String::from_utf8_lossy(&buf[..n]);
                            let idx = reqs.fetch_add(1, Ordering::SeqCst);

                            let Some((start, end)) = parse_range_header(&req_str, data.len())
                            else {
                                let hdr = format!(
                                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n",
                                    data.len()
                                );
                                let _ = stream.write_all(hdr.as_bytes());
                                let _ = stream.write_all(&data);
                                return;
                            };

                            // Inject HTTP 429 on request 2 and truncated body drop on request 3
                            if idx == 2 {
                                let resp = "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 2\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                                let _ = stream.write_all(resp.as_bytes());
                                return;
                            }

                            let slice = &data[start..=end];
                            let hdr = format!(
                                "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n",
                                data.len(),
                                slice.len()
                            );
                            let _ = stream.write_all(hdr.as_bytes());

                            if idx == 3 && slice.len() > 700_000 {
                                let _ = stream.write_all(&slice[..700_000]);
                                return;
                            }
                            let _ = stream.write_all(slice);
                        });
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });

        let url = format!("http://127.0.0.1:{port}/test.iso");
        let control = Arc::new(DownloadControl::new());
        let emit: Arc<dyn Fn(FlashProgressEvent) + Send + Sync> = Arc::new(|_| {});

        let result = download_and_verify_to_cache(&url, None, Some(&expected_sha), control, emit)
            .await
            .expect("resilient download should succeed and match SHA-256");

        stop.store(true, Ordering::Relaxed);
        let _ = srv_thread.join();
        assert_eq!(result.sha256, expected_sha);
        let _ = fs::remove_file(&result.path);
    }
}
