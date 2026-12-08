//! macOS live USB arrival/removal watcher (TODO - see `TODO.md`).
//!
//! Planned implementation: register `DiskArbitration` (`DASession` +
//! `DADiskRegisterDiskAppearedCallback` / `DADiskRegisterDiskDisappearedCallback`)
//! and emit `"drives-changed"` to the Tauri frontend.

use tauri::AppHandle;

pub fn start_drive_watcher(_app: AppHandle) {
    // macOS drive watcher will be implemented alongside macOS flasher support.
}
