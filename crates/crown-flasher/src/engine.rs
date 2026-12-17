use crate::platform::{self, PlatformError};
use crown_core::{
    validate_target_drive, FlashPhase, FlashProgressEvent, FlashRequest, ImageSource,
};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// Shared pause/resume/abort signal passed down through download & hash stages.
#[derive(Default)]
pub struct JobControl {
    paused: AtomicBool,
    cancelled: AtomicBool,
    state_lock: Mutex<()>,
    state_cv: Condvar,
}

impl JobControl {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn request_pause(&self) {
        self.paused.store(true, Ordering::SeqCst);
        self.state_cv.notify_all();
    }

    pub fn request_resume(&self) {
        self.paused.store(false, Ordering::SeqCst);
        self.state_cv.notify_all();
    }

    pub fn request_abort(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.paused.store(false, Ordering::SeqCst);
        self.state_cv.notify_all();
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    pub fn apply_command(&self, line: &str) {
        match line.trim().to_ascii_lowercase().as_str() {
            "pause" => self.request_pause(),
            "resume" => self.request_resume(),
            "abort" => self.request_abort(),
            _ => {}
        }
    }

    /// Blocks while paused until resumed or cancelled. Returns `true` if aborted.
    pub fn wait_while_paused(&self) -> bool {
        let mut guard = self.state_lock.lock().unwrap();
        while self.is_paused() && !self.is_cancelled() {
            let (next_guard, _) = self
                .state_cv
                .wait_timeout(guard, Duration::from_millis(200))
                .unwrap();
            guard = next_guard;
        }
        self.is_cancelled()
    }
}

const DOWNLOAD_WORKERS: usize = 8;
const RANGE_CHUNK_BYTES: u64 = 4 * 1024 * 1024;
const MULTIPART_THRESHOLD_BYTES: u64 = 16 * 1024 * 1024;
const MAX_CHUNK_RETRIES: usize = 3;
const IO_BUFFER_BYTES: usize = 1024 * 1024;
const SPEED_PROBE_BYTES: u64 = 1024 * 1024;

struct TempFileGuard(Option<PathBuf>);

impl TempFileGuard {
    fn disarm(&mut self) {
        self.0 = None;
    }
}

impl Drop for TempFileGuard {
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

fn hash_file_with_progress(
    path: &Path,
    total: u64,
    phase: FlashPhase,
    message: &str,
    control: &JobControl,
    emit: &mut dyn FnMut(FlashProgressEvent),
) -> Result<String, PlatformError> {
    emit(FlashProgressEvent {
        phase,
        bytes_processed: 0,
        total_bytes: total,
        speed_mbps: 0.0,
        message: Some(message.to_string()),
    });

    let mut hasher = Sha256::new();
    let mut reader = File::open(path)?;
    let mut buf = vec![0u8; 2 * 1024 * 1024];
    let mut hashed = 0u64;
    let mut last_bytes = 0u64;
    let mut last_emit = Instant::now();

    loop {
        if control.is_cancelled() {
            return Err(PlatformError::Other("Flashing aborted".to_string()));
        }
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        hashed += n as u64;

        let elapsed = last_emit.elapsed().as_secs_f64();
        if elapsed >= 0.2 || hashed >= total {
            let mbps = round_mbps(hashed.saturating_sub(last_bytes), elapsed);
            emit(FlashProgressEvent {
                phase,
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
}

fn prepare_local_file(
    path: &str,
    expected_sha256: Option<&str>,
    skip_pre_verify: bool,
    control: &JobControl,
    emit: &mut dyn FnMut(FlashProgressEvent),
) -> Result<(File, u64, Option<String>), PlatformError> {
    let file = File::open(path)?;
    let total = file.metadata()?.len();
    if total == 0 {
        return Err(PlatformError::Other(
            "Selected image file is empty".to_string(),
        ));
    }

    if skip_pre_verify {
        let normalized = expected_sha256
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_ascii_lowercase());
        return Ok((file, total, normalized));
    }

    let computed = hash_file_with_progress(
        Path::new(path),
        total,
        FlashPhase::Preparing,
        "Verifying package SHA-256",
        control,
        emit,
    )?;

    if let Some(expected) = expected_sha256 {
        let norm = expected.trim().to_ascii_lowercase();
        if !norm.is_empty() && norm != computed {
            return Err(PlatformError::Other(format!(
                "Image SHA-256 mismatch (expected {norm}, got {computed})"
            )));
        }
    }

    Ok((file, total, Some(computed)))
}

fn build_http1_client(timeout_secs: u64) -> Result<reqwest::blocking::Client, PlatformError> {
    let mut builder = reqwest::blocking::Client::builder()
        .user_agent("Crown-OS-Imager/0.1")
        .http1_only()
        .connect_timeout(Duration::from_secs(12));
    if timeout_secs > 0 {
        builder = builder.timeout(Duration::from_secs(timeout_secs));
    }
    builder
        .build()
        .map_err(|e| PlatformError::Other(format!("Failed to build HTTP client: {e}")))
}

#[derive(Clone)]
struct ProbeMetadata {
    label: &'static str,
    final_url: String,
    total_bytes: u64,
    supports_ranges: bool,
    bytes_per_sec: f64,
}

fn benchmark_url(url: &str, label: &'static str) -> Option<ProbeMetadata> {
    let client = build_http1_client(8).ok()?;
    let head_res = client.head(url).send().ok()?;
    if !head_res.status().is_success() {
        return None;
    }

    let final_url = head_res.url().to_string();
    let total_bytes = head_res.content_length().unwrap_or(0);
    let supports_ranges = head_res
        .headers()
        .get(reqwest::header::ACCEPT_RANGES)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.to_ascii_lowercase().contains("bytes"))
        .unwrap_or(false);

    // Measure actual download speed over a short 1 MiB / 2.5s window
    let sample_end = if total_bytes > 0 {
        (SPEED_PROBE_BYTES - 1).min(total_bytes - 1)
    } else {
        SPEED_PROBE_BYTES - 1
    };

    let start = Instant::now();
    let mut sample_req = client.get(&final_url);
    if supports_ranges {
        sample_req = sample_req.header(reqwest::header::RANGE, format!("bytes=0-{sample_end}"));
    }

    let mut resp = sample_req.send().ok()?;
    if !resp.status().is_success() {
        return None;
    }

    let mut buf = [0u8; 64 * 1024];
    let mut received: u64 = 0;
    while received < SPEED_PROBE_BYTES && start.elapsed() < Duration::from_millis(2500) {
        match resp.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => received += n as u64,
            Err(_) => break,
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

fn select_fastest_source(
    primary_url: &str,
    mirror_url: Option<&str>,
    emit: &mut dyn FnMut(FlashProgressEvent),
) -> Option<ProbeMetadata> {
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
        return benchmark_url(primary_url, "primary");
    };

    emit(FlashProgressEvent {
        phase: FlashPhase::Preparing,
        bytes_processed: 0,
        total_bytes: 0,
        speed_mbps: 0.0,
        message: Some("Benchmarking primary & mirror servers...".to_string()),
    });

    let p_url = primary_url.to_string();
    let m_url = mirror.to_string();
    let p_handle = thread::spawn(move || benchmark_url(&p_url, "primary"));
    let m_handle = thread::spawn(move || benchmark_url(&m_url, "mirror"));

    let p_res = p_handle.join().ok().flatten();
    let m_res = m_handle.join().ok().flatten();

    match (p_res, m_res) {
        (Some(p), Some(m)) => {
            let p_mbps = (p.bytes_per_sec / (1024.0 * 1024.0) * 10.0).round() / 10.0;
            let m_mbps = (m.bytes_per_sec / (1024.0 * 1024.0) * 10.0).round() / 10.0;
            let chosen = if m.bytes_per_sec > p.bytes_per_sec * 1.1 {
                m
            } else {
                p
            };
            emit(FlashProgressEvent {
                phase: FlashPhase::Preparing,
                bytes_processed: 0,
                total_bytes: 0,
                speed_mbps: 0.0,
                message: Some(format!(
                    "Using {} server (primary {p_mbps:.1} MB/s vs mirror {m_mbps:.1} MB/s)",
                    chosen.label
                )),
            });
            Some(chosen)
        }
        (Some(p), None) => Some(p),
        (None, Some(m)) => Some(m),
        (None, None) => None,
    }
}

enum ChunkOutcome {
    Complete,
    Paused { next_start: u64 },
}

fn download_range_chunk(
    client: &reqwest::blocking::Client,
    url: &str,
    temp_path: &Path,
    (start, end_inclusive): (u64, u64),
    downloaded_counter: &AtomicU64,
    committed_for_chunk: &mut u64,
    control: &JobControl,
) -> Result<ChunkOutcome, PlatformError> {
    let expected_len = end_inclusive - start + 1;
    let range_header = format!("bytes={start}-{end_inclusive}");

    let mut resp = client
        .get(url)
        .header(reqwest::header::RANGE, range_header)
        .send()
        .map_err(|e| PlatformError::Other(format!("Chunk request failed: {e}")))?;

    if resp.status() != reqwest::StatusCode::PARTIAL_CONTENT {
        return Err(PlatformError::Other(format!(
            "Server returned HTTP {} for byte range request",
            resp.status().as_u16()
        )));
    }

    let mut file = OpenOptions::new().write(true).open(temp_path)?;
    file.seek(SeekFrom::Start(start))?;
    let mut writer = BufWriter::with_capacity(512 * 1024, file);
    let mut buf = vec![0u8; 256 * 1024];
    let mut chunk_written: u64 = 0;

    while chunk_written < expected_len {
        if control.is_cancelled() {
            return Err(PlatformError::Other("Download aborted".to_string()));
        }
        if control.is_paused() {
            writer.flush()?;
            if chunk_written < *committed_for_chunk {
                downloaded_counter
                    .fetch_sub(*committed_for_chunk - chunk_written, Ordering::Relaxed);
                *committed_for_chunk = chunk_written;
            }
            return Ok(ChunkOutcome::Paused {
                next_start: start + chunk_written,
            });
        }
        let max_read = ((expected_len - chunk_written) as usize).min(buf.len());
        let n = resp.read(&mut buf[..max_read])?;
        if n == 0 {
            break;
        }
        writer.write_all(&buf[..n])?;
        chunk_written += n as u64;
        if chunk_written > *committed_for_chunk {
            let newly_committed = chunk_written - *committed_for_chunk;
            *committed_for_chunk = chunk_written;
            downloaded_counter.fetch_add(newly_committed, Ordering::Relaxed);
        }
    }

    if chunk_written != expected_len {
        return Err(PlatformError::Other(format!(
            "Incomplete range chunk ({chunk_written}/{expected_len} bytes)"
        )));
    }

    writer.flush()?;
    Ok(ChunkOutcome::Complete)
}

fn download_multipart(
    url: &str,
    label: &str,
    total_bytes: u64,
    temp_path: &Path,
    control: &Arc<JobControl>,
    emit: &mut dyn FnMut(FlashProgressEvent),
) -> Result<(), PlatformError> {
    {
        let file = File::create(temp_path)?;
        file.set_len(total_bytes)?;
    }

    let mut chunks = VecDeque::new();
    let mut offset = 0u64;
    while offset < total_bytes {
        let end = (offset + RANGE_CHUNK_BYTES - 1).min(total_bytes - 1);
        chunks.push_back((offset, end));
        offset = end + 1;
    }

    let queue = Arc::new(Mutex::new(chunks));
    let downloaded = Arc::new(AtomicU64::new(0));
    let worker_abort_flag = Arc::new(AtomicBool::new(false));
    let error_slot: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let url_shared = Arc::new(url.to_string());
    let path_shared = Arc::new(temp_path.to_path_buf());

    emit(FlashProgressEvent {
        phase: FlashPhase::Downloading,
        bytes_processed: 0,
        total_bytes,
        speed_mbps: 0.0,
        message: Some(format!(
            "Downloading from {label} server ({DOWNLOAD_WORKERS} streams)"
        )),
    });

    let mut max_reported_bytes = 0u64;
    let mut last_bytes = 0u64;
    let mut last_emit = Instant::now();
    let mut smoothed_mbps = 0.0f64;

    loop {
        if control.is_cancelled() {
            return Err(PlatformError::Other("Download aborted".to_string()));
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
            if control.wait_while_paused() {
                return Err(PlatformError::Other("Download aborted".to_string()));
            }
            last_emit = Instant::now();
            emit(FlashProgressEvent {
                phase: FlashPhase::Downloading,
                bytes_processed: now_bytes,
                total_bytes,
                speed_mbps: 0.0,
                message: Some(format!(
                    "Resuming download from {label} server ({DOWNLOAD_WORKERS} streams)"
                )),
            });
        }

        let has_remaining = !queue.lock().unwrap().is_empty();
        if !has_remaining {
            break;
        }

        let mut handles = Vec::with_capacity(DOWNLOAD_WORKERS);
        for _ in 0..DOWNLOAD_WORKERS {
            let q = Arc::clone(&queue);
            let dl = Arc::clone(&downloaded);
            let abort_flag = Arc::clone(&worker_abort_flag);
            let ctrl = Arc::clone(control);
            let err_out = Arc::clone(&error_slot);
            let u = Arc::clone(&url_shared);
            let p = Arc::clone(&path_shared);

            handles.push(thread::spawn(move || {
                let client = match build_http1_client(120) {
                    Ok(c) => c,
                    Err(e) => {
                        abort_flag.store(true, Ordering::Relaxed);
                        let mut guard = err_out.lock().unwrap();
                        if guard.is_none() {
                            *guard = Some(e.to_string());
                        }
                        return;
                    }
                };

                loop {
                    if ctrl.is_cancelled() || ctrl.is_paused() || abort_flag.load(Ordering::Relaxed)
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

                    let mut last_err = None;
                    let mut paused_requeued = false;
                    let mut committed_for_chunk = 0u64;
                    for attempt in 0..MAX_CHUNK_RETRIES {
                        if ctrl.is_cancelled() {
                            last_err = Some("Download aborted".to_string());
                            break;
                        }
                        if ctrl.is_paused() {
                            q.lock().unwrap().push_front((start, end));
                            paused_requeued = true;
                            break;
                        }
                        match download_range_chunk(
                            &client,
                            &u,
                            &p,
                            (start, end),
                            &dl,
                            &mut committed_for_chunk,
                            &ctrl,
                        ) {
                            Ok(ChunkOutcome::Complete) => {
                                last_err = None;
                                break;
                            }
                            Ok(ChunkOutcome::Paused { next_start }) => {
                                if next_start <= end {
                                    q.lock().unwrap().push_front((next_start, end));
                                }
                                last_err = None;
                                paused_requeued = true;
                                break;
                            }
                            Err(err) => {
                                last_err = Some(err.to_string());
                                if attempt + 1 < MAX_CHUNK_RETRIES
                                    && !ctrl.is_cancelled()
                                    && !ctrl.is_paused()
                                {
                                    thread::sleep(Duration::from_millis(
                                        250 * (attempt as u64 + 1),
                                    ));
                                }
                            }
                        }
                    }

                    if paused_requeued {
                        break;
                    }

                    if let Some(err_msg) = last_err {
                        abort_flag.store(true, Ordering::Relaxed);
                        let mut guard = err_out.lock().unwrap();
                        if guard.is_none() {
                            *guard = Some(err_msg);
                        }
                        break;
                    }
                }
            }));
        }

        loop {
            if handles.iter().all(|h| h.is_finished()) {
                break;
            }
            thread::sleep(Duration::from_millis(200));

            if control.is_cancelled() || control.is_paused() {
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

        for h in handles {
            let _ = h.join();
        }

        if control.is_cancelled() {
            return Err(PlatformError::Other("Download aborted".to_string()));
        }

        if let Some(err_msg) = error_slot.lock().unwrap().take() {
            return Err(PlatformError::Other(err_msg));
        }
    }

    emit(FlashProgressEvent {
        phase: FlashPhase::Downloading,
        bytes_processed: total_bytes,
        total_bytes,
        speed_mbps: smoothed_mbps,
        message: Some("Download complete".to_string()),
    });

    Ok(())
}

fn download_single_stream(
    url: &str,
    supports_ranges: bool,
    temp_path: &Path,
    control: &JobControl,
    emit: &mut dyn FnMut(FlashProgressEvent),
) -> Result<u64, PlatformError> {
    let client = build_http1_client(180)?;
    let mut response = client
        .get(url)
        .send()
        .map_err(|e| PlatformError::Other(format!("Failed to download image: {e}")))?;

    if !response.status().is_success() {
        return Err(PlatformError::Other(format!(
            "Download server returned HTTP {}",
            response.status().as_u16()
        )));
    }

    let mut total = response.content_length().unwrap_or(0);
    let mut writer = Some(BufWriter::with_capacity(
        4 * IO_BUFFER_BYTES,
        File::create(temp_path)?,
    ));
    let mut buf = vec![0u8; 512 * 1024];
    let mut downloaded: u64 = 0;
    let mut last_bytes: u64 = 0;
    let mut last_emit = Instant::now();
    let mut smoothed_mbps = 0.0f64;

    emit(FlashProgressEvent {
        phase: FlashPhase::Downloading,
        bytes_processed: 0,
        total_bytes: total,
        speed_mbps: 0.0,
        message: Some("Downloading Crown OS image".to_string()),
    });

    loop {
        if control.is_cancelled() {
            return Err(PlatformError::Other("Download aborted".to_string()));
        }

        if control.is_paused() {
            if let Some(ref mut w) = writer {
                w.flush()?;
            }
            emit(FlashProgressEvent {
                phase: FlashPhase::Paused,
                bytes_processed: downloaded,
                total_bytes: total.max(downloaded),
                speed_mbps: 0.0,
                message: Some("Download paused".to_string()),
            });

            if supports_ranges && downloaded > 0 {
                drop(response);
                drop(writer.take());
                if control.wait_while_paused() {
                    return Err(PlatformError::Other("Download aborted".to_string()));
                }

                let resumed = client
                    .get(url)
                    .header(reqwest::header::RANGE, format!("bytes={downloaded}-"))
                    .send()
                    .map_err(|e| PlatformError::Other(format!("Failed to resume download: {e}")))?;

                if resumed.status() == reqwest::StatusCode::PARTIAL_CONTENT {
                    let mut file = OpenOptions::new().write(true).open(temp_path)?;
                    file.seek(SeekFrom::Start(downloaded))?;
                    writer = Some(BufWriter::with_capacity(4 * IO_BUFFER_BYTES, file));
                    response = resumed;
                } else if resumed.status().is_success() {
                    downloaded = 0;
                    total = resumed.content_length().unwrap_or(total);
                    writer = Some(BufWriter::with_capacity(
                        4 * IO_BUFFER_BYTES,
                        File::create(temp_path)?,
                    ));
                    response = resumed;
                } else {
                    return Err(PlatformError::Other(format!(
                        "Download server returned HTTP {} on resume",
                        resumed.status().as_u16()
                    )));
                }
            } else {
                if control.wait_while_paused() {
                    return Err(PlatformError::Other("Download aborted".to_string()));
                }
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

        let n = response.read(&mut buf)?;
        if n == 0 {
            break;
        }
        if let Some(ref mut w) = writer {
            w.write_all(&buf[..n])?;
        }
        downloaded += n as u64;

        let dt = last_emit.elapsed().as_secs_f64();
        if dt >= 0.2 || (total > 0 && downloaded >= total) {
            let inst_mbps = round_mbps(downloaded.saturating_sub(last_bytes), dt);
            smoothed_mbps = if smoothed_mbps == 0.0 {
                inst_mbps
            } else {
                ((smoothed_mbps * 0.65 + inst_mbps * 0.35) * 10.0).round() / 10.0
            };
            emit(FlashProgressEvent {
                phase: FlashPhase::Downloading,
                bytes_processed: downloaded,
                total_bytes: total.max(downloaded),
                speed_mbps: smoothed_mbps,
                message: None,
            });
            last_bytes = downloaded;
            last_emit = Instant::now();
        }
    }

    if let Some(mut w) = writer {
        w.flush()?;
    }
    Ok(downloaded)
}

fn cache_paths_for_image(
    url: &str,
    expected_sha256: Option<&str>,
) -> Result<(PathBuf, PathBuf, PathBuf), PlatformError> {
    let cache_dir = std::env::temp_dir().join("crown-os-imager-cache");
    fs::create_dir_all(&cache_dir)?;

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

fn download_catalog_image(
    url: &str,
    mirror_url: Option<&str>,
    expected_sha256: Option<&str>,
    control: &Arc<JobControl>,
    emit: &mut dyn FnMut(FlashProgressEvent),
) -> Result<(File, u64, Option<String>), PlatformError> {
    if control.is_cancelled() {
        return Err(PlatformError::Other("Download aborted".to_string()));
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
                    &cache_path,
                    cached_size,
                    FlashPhase::Preparing,
                    "Verifying cached package SHA-256",
                    control,
                    emit,
                )?;
                if computed == *norm {
                    let file = File::open(&cache_path)?;
                    return Ok((file, cached_size, Some(computed)));
                }
                let _ = fs::remove_file(&cache_path);
            }
        }
    }

    let probe = select_fastest_source(url, mirror_url, emit);
    if control.is_cancelled() {
        return Err(PlatformError::Other("Download aborted".to_string()));
    }

    if expected_norm.is_none() {
        if let (Some(ref p), Ok(meta)) = (&probe, fs::metadata(&cache_path)) {
            let cached_size = meta.len();
            if p.total_bytes > 0 && cached_size == p.total_bytes {
                emit(FlashProgressEvent {
                    phase: FlashPhase::Downloading,
                    bytes_processed: cached_size,
                    total_bytes: cached_size,
                    speed_mbps: 0.0,
                    message: Some("Using cached image from temp folder".to_string()),
                });
                let computed = hash_file_with_progress(
                    &cache_path,
                    cached_size,
                    FlashPhase::Preparing,
                    "Verifying cached package SHA-256",
                    control,
                    emit,
                )?;
                let file = File::open(&cache_path)?;
                return Ok((file, cached_size, Some(computed)));
            }
            let _ = fs::remove_file(&cache_path);
        }
    }

    cleanup_stale_cache_entries(&cache_dir, &cache_path, &part_path);
    let mut part_guard = TempFileGuard(Some(part_path.clone()));

    let final_size = match probe {
        Some(meta) if meta.supports_ranges && meta.total_bytes >= MULTIPART_THRESHOLD_BYTES => {
            download_multipart(
                &meta.final_url,
                meta.label,
                meta.total_bytes,
                &part_path,
                control,
                emit,
            )?;
            meta.total_bytes
        }
        Some(meta) => download_single_stream(
            &meta.final_url,
            meta.supports_ranges,
            &part_path,
            control,
            emit,
        )?,
        None => match download_single_stream(url, false, &part_path, control, emit) {
            Ok(sz) => sz,
            Err(primary_err) => {
                if control.is_cancelled() {
                    return Err(primary_err);
                }
                if let Some(m) = mirror_url.map(str::trim).filter(|u| !u.is_empty()) {
                    download_single_stream(m, false, &part_path, control, emit)?
                } else {
                    return Err(primary_err);
                }
            }
        },
    };

    let computed = hash_file_with_progress(
        &part_path,
        final_size,
        FlashPhase::Preparing,
        "Verifying package SHA-256",
        control,
        emit,
    )?;

    if let Some(ref norm) = expected_norm {
        if *norm != computed {
            return Err(PlatformError::Other(format!(
                "Downloaded image SHA-256 mismatch (expected {norm}, got {computed})"
            )));
        }
    }

    let _ = fs::remove_file(&cache_path);
    fs::rename(&part_path, &cache_path)?;
    part_guard.disarm();

    let file = File::open(&cache_path)?;
    Ok((file, final_size, Some(computed)))
}

pub fn execute_flash_pipeline(
    req: &FlashRequest,
    control: &Arc<JobControl>,
    emit: &mut dyn FnMut(FlashProgressEvent),
) -> Result<(), PlatformError> {
    emit(FlashProgressEvent {
        phase: FlashPhase::Preparing,
        bytes_processed: 0,
        total_bytes: 0,
        speed_mbps: 0.0,
        message: Some("Validating target USB device".to_string()),
    });

    if control.is_cancelled() {
        return Err(PlatformError::Other("Flashing aborted".to_string()));
    }

    let safe_drives = platform::list_safe_drives()?;
    let target = safe_drives
        .iter()
        .find(|d| d.device_path.eq_ignore_ascii_case(&req.target_device_path))
        .ok_or_else(|| {
            PlatformError::Other(format!(
                "Target drive '{}' is not a valid removable USB/SD drive",
                req.target_device_path
            ))
        })?;
    validate_target_drive(target).map_err(|e| PlatformError::Other(e.to_string()))?;

    let (mut image_file, image_size, verified_sha) = match &req.source {
        ImageSource::LocalFile {
            path,
            skip_pre_verify,
        } => prepare_local_file(
            path,
            req.expected_sha256.as_deref(),
            *skip_pre_verify,
            control,
            emit,
        )?,
        ImageSource::CatalogUrl {
            url,
            mirror_url,
            sha256,
        } => {
            let expected = req.expected_sha256.as_deref().or(sha256.as_deref());
            download_catalog_image(url, mirror_url.as_deref(), expected, control, emit)?
        }
    };

    if control.is_cancelled() {
        return Err(PlatformError::Other("Flashing aborted".to_string()));
    }

    platform::write_and_verify_device(
        &target.device_path,
        &mut image_file,
        image_size,
        verified_sha.as_deref(),
        req.verify_after_write,
        req.eject_after_write,
        emit,
    )
}
