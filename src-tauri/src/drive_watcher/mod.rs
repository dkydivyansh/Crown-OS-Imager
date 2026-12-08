use tauri::AppHandle;

#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "macos")]
mod macos;

pub fn start_drive_watcher(app: AppHandle) {
    #[cfg(target_os = "windows")]
    {
        windows::start_drive_watcher(app);
    }
    #[cfg(target_os = "macos")]
    {
        macos::start_drive_watcher(app);
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = app;
    }
}
