use crown_core::catalog::bundled_catalog;
use crown_core::{DriveInfo, FlashPhase, FlashProgressEvent, FlashRequest, OsCatalog};
use tauri::Emitter;
use tauri_plugin_shell::ShellExt;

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

#[tauri::command]
async fn start_flash(app: tauri::AppHandle, request: FlashRequest) -> Result<(), String> {
    let payload =
        serde_json::to_string(&request).map_err(|e| format!("serialize flash request: {e}"))?;

    let output = app
        .shell()
        .sidecar("crown-flasher")
        .map_err(|e| format!("failed to locate crown-flasher sidecar: {e}"))?
        .args(["flash", &payload])
        .output()
        .await
        .map_err(|e| format!("failed to launch crown-flasher: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    for line in stdout.lines().filter(|l| !l.trim().is_empty()) {
        if let Ok(event) = serde_json::from_str::<FlashProgressEvent>(line) {
            let _ = app.emit("flash-progress", event);
        }
    }

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let msg = if stderr.trim().is_empty() {
            "Flashing failed in sidecar".to_string()
        } else {
            stderr.trim().to_string()
        };
        let _ = app.emit(
            "flash-progress",
            FlashProgressEvent {
                phase: FlashPhase::Failed,
                bytes_processed: 0,
                total_bytes: 0,
                speed_mbps: 0.0,
                message: Some(msg.clone()),
            },
        );
        return Err(msg);
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            get_catalog,
            list_drives,
            start_flash
        ])
        .run(tauri::generate_context!())
        .expect("error while running Crown OS Imager");
}
