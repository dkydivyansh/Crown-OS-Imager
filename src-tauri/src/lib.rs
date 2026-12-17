mod downloader;
mod drive_watcher;

use crown_core::catalog::bundled_catalog;
use crown_core::{
    validate_target_drive, DriveInfo, FlashPhase, FlashProgressEvent, FlashRequest, ImageSource,
    OsCatalog,
};
use downloader::DownloadControl;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::State;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

struct FlashJobState {
    current_job_id: AtomicU64,
    active_control: Mutex<Option<Arc<DownloadControl>>>,
    active_child: Mutex<Option<CommandChild>>,
}

impl Default for FlashJobState {
    fn default() -> Self {
        Self {
            current_job_id: AtomicU64::new(0),
            active_control: Mutex::new(None),
            active_child: Mutex::new(None),
        }
    }
}

#[tauri::command]
fn get_catalog() -> OsCatalog {
    bundled_catalog()
}

#[tauri::command]
async fn list_drives(app: tauri::AppHandle) -> Result<Vec<DriveInfo>, String> {
    let output = app
        .shell()
        .sidecar("crown-flasher")
        .map_err(|e| format!("failed to locate crown-flasher sidecar: {e}"))?
        .args(["list-drives"])
        .output()
        .await
        .map_err(|e| format!("failed to run crown-flasher list-drives: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("crown-flasher exited with error: {stderr}"));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str::<Vec<DriveInfo>>(&stdout)
        .map_err(|e| format!("invalid drive list from sidecar: {e}"))
}

fn send_flash_command(state: &State<'_, FlashJobState>, cmd: &[u8]) -> Result<(), String> {
    let mut guard = state
        .active_child
        .lock()
        .map_err(|_| "flash state lock poisoned".to_string())?;
    if let Some(ref mut child) = *guard {
        child
            .write(cmd)
            .map_err(|e| format!("failed to send control command to flasher: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
async fn pause_flash(state: State<'_, FlashJobState>) -> Result<(), String> {
    if let Ok(guard) = state.active_control.lock() {
        if let Some(ref control) = *guard {
            control.request_pause();
        }
    }
    send_flash_command(&state, b"pause\n")
}

#[tauri::command]
async fn resume_flash(state: State<'_, FlashJobState>) -> Result<(), String> {
    if let Ok(guard) = state.active_control.lock() {
        if let Some(ref control) = *guard {
            control.request_resume();
        }
    }
    send_flash_command(&state, b"resume\n")
}

#[tauri::command]
async fn abort_flash(state: State<'_, FlashJobState>) -> Result<(), String> {
    state.current_job_id.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut guard) = state.active_control.lock() {
        if let Some(control) = guard.take() {
            control.request_abort();
        }
    }
    let child = state
        .active_child
        .lock()
        .map_err(|_| "flash state lock poisoned".to_string())?
        .take();
    if let Some(mut c) = child {
        let _ = c.write(b"abort\n");
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(250));
            let _ = c.kill();
        });
    }
    Ok(())
}

#[tauri::command]
async fn start_flash(
    app: tauri::AppHandle,
    state: State<'_, FlashJobState>,
    request: FlashRequest,
    on_progress: Channel<FlashProgressEvent>,
) -> Result<(), String> {
    let job_id = state.current_job_id.fetch_add(1, Ordering::SeqCst) + 1;

    if let Ok(mut guard) = state.active_control.lock() {
        if let Some(prev) = guard.take() {
            prev.request_abort();
        }
    }
    if let Ok(mut guard) = state.active_child.lock() {
        if let Some(prev) = guard.take() {
            let _ = prev.kill();
        }
    }

    let control = Arc::new(DownloadControl::new());
    if let Ok(mut guard) = state.active_control.lock() {
        *guard = Some(Arc::clone(&control));
    }

    let emit_progress: Arc<dyn Fn(FlashProgressEvent) + Send + Sync> = {
        let channel = on_progress.clone();
        Arc::new(move |ev: FlashProgressEvent| {
            let _ = channel.send(ev);
        })
    };

    emit_progress(FlashProgressEvent {
        phase: FlashPhase::Preparing,
        bytes_processed: 0,
        total_bytes: 0,
        speed_mbps: 0.0,
        message: Some("Validating target USB device".to_string()),
    });

    let safe_drives = list_drives(app.clone()).await?;
    let target = safe_drives
        .iter()
        .find(|d| {
            d.device_path
                .eq_ignore_ascii_case(&request.target_device_path)
        })
        .ok_or_else(|| {
            let msg = format!(
                "Target drive '{}' is not a valid removable USB/SD drive",
                request.target_device_path
            );
            emit_progress(FlashProgressEvent {
                phase: FlashPhase::Failed,
                bytes_processed: 0,
                total_bytes: 0,
                speed_mbps: 0.0,
                message: Some(msg.clone()),
            });
            msg
        })?;
    if let Err(err) = validate_target_drive(target) {
        let msg = err.to_string();
        emit_progress(FlashProgressEvent {
            phase: FlashPhase::Failed,
            bytes_processed: 0,
            total_bytes: 0,
            speed_mbps: 0.0,
            message: Some(msg.clone()),
        });
        return Err(msg);
    }

    let sidecar_request = match &request.source {
        ImageSource::LocalFile { .. } => request,
        ImageSource::CatalogUrl {
            url,
            mirror_url,
            sha256,
        } => {
            let expected = request.expected_sha256.as_deref().or(sha256.as_deref());
            match downloader::download_and_verify_to_cache(
                url,
                mirror_url.as_deref(),
                expected,
                Arc::clone(&control),
                Arc::clone(&emit_progress),
            )
            .await
            {
                Ok(downloaded) => FlashRequest {
                    source: ImageSource::LocalFile {
                        path: downloaded.path.to_string_lossy().to_string(),
                        skip_pre_verify: true,
                    },
                    target_device_path: request.target_device_path,
                    expected_sha256: Some(downloaded.sha256),
                    verify_after_write: request.verify_after_write,
                    eject_after_write: request.eject_after_write,
                },
                Err(msg) => {
                    let is_current = state.current_job_id.load(Ordering::SeqCst) == job_id;
                    if is_current {
                        if let Ok(mut guard) = state.active_control.lock() {
                            *guard = None;
                        }
                    }
                    if !is_current || control.is_cancelled() {
                        return Ok(());
                    }
                    emit_progress(FlashProgressEvent {
                        phase: FlashPhase::Failed,
                        bytes_processed: 0,
                        total_bytes: 0,
                        speed_mbps: 0.0,
                        message: Some(msg.clone()),
                    });
                    return Err(msg);
                }
            }
        }
    };

    if state.current_job_id.load(Ordering::SeqCst) != job_id || control.is_cancelled() {
        return Ok(());
    }

    let payload = serde_json::to_string(&sidecar_request)
        .map_err(|e| format!("serialize flash request: {e}"))?;

    let (mut rx, child) = app
        .shell()
        .sidecar("crown-flasher")
        .map_err(|e| format!("failed to locate crown-flasher sidecar: {e}"))?
        .args(["flash", &payload])
        .spawn()
        .map_err(|e| format!("failed to launch crown-flasher: {e}"))?;

    if let Ok(mut guard) = state.active_child.lock() {
        *guard = Some(child);
    }

    let mut stderr_lines = Vec::new();
    let mut last_failed_message: Option<String> = None;
    let mut exit_code: Option<i32> = None;

    while let Some(event) = rx.recv().await {
        let is_current = state.current_job_id.load(Ordering::SeqCst) == job_id;
        match event {
            CommandEvent::Stdout(line_bytes) => {
                if !is_current {
                    continue;
                }
                let text = String::from_utf8_lossy(&line_bytes);
                for line in text.lines().filter(|l| !l.trim().is_empty()) {
                    if let Ok(progress) = serde_json::from_str::<FlashProgressEvent>(line) {
                        if progress.phase == FlashPhase::Failed {
                            if let Some(ref msg) = progress.message {
                                last_failed_message = Some(msg.clone());
                            }
                        }
                        emit_progress(progress);
                    }
                }
            }
            CommandEvent::Stderr(err_bytes) => {
                let text = String::from_utf8_lossy(&err_bytes).trim().to_string();
                if !text.is_empty() {
                    stderr_lines.push(text);
                }
            }
            CommandEvent::Error(err) => {
                stderr_lines.push(err);
            }
            CommandEvent::Terminated(term) => {
                exit_code = term.code;
            }
            _ => {}
        }
    }

    if state.current_job_id.load(Ordering::SeqCst) == job_id {
        if let Ok(mut guard) = state.active_control.lock() {
            *guard = None;
        }
        if let Ok(mut guard) = state.active_child.lock() {
            *guard = None;
        }
    } else {
        // Superseded or aborted by user
        return Ok(());
    }

    if exit_code != Some(0) {
        let had_failed_event = last_failed_message.is_some();
        let msg = last_failed_message.unwrap_or_else(|| {
            if stderr_lines.is_empty() {
                "Flashing failed in sidecar".to_string()
            } else {
                stderr_lines.join("\n")
            }
        });
        if !had_failed_event {
            emit_progress(FlashProgressEvent {
                phase: FlashPhase::Failed,
                bytes_processed: 0,
                total_bytes: 0,
                speed_mbps: 0.0,
                message: Some(msg.clone()),
            });
        }
        return Err(msg);
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(FlashJobState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            drive_watcher::start_drive_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_catalog,
            list_drives,
            start_flash,
            pause_flash,
            resume_flash,
            abort_flash
        ])
        .run(tauri::generate_context!())
        .expect("error while running Crown OS Imager");
}
