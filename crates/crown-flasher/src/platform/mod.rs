use crown_core::{DriveInfo, FlashProgressEvent};
use std::fs::File;
use thiserror::Error;

#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "macos")]
mod macos;

#[derive(Debug, Error)]
pub enum PlatformError {
    #[allow(dead_code)]
    #[error("{0}")]
    Unsupported(String),
    #[allow(dead_code)]
    #[error("{0}")]
    ElevationCancelled(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Other(String),
}

pub fn list_safe_drives() -> Result<Vec<DriveInfo>, PlatformError> {
    #[cfg(target_os = "windows")]
    {
        windows::list_safe_drives()
    }
    #[cfg(target_os = "macos")]
    {
        macos::list_safe_drives()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        Err(PlatformError::Unsupported(
            "USB enumeration is only supported on Windows (macOS planned in TODO.md)".to_string(),
        ))
    }
}

pub fn is_elevated() -> bool {
    #[cfg(target_os = "windows")]
    {
        windows::is_elevated()
    }
    #[cfg(target_os = "macos")]
    {
        macos::is_elevated()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        false
    }
}

pub fn run_elevated_flash(
    raw_request_json: &str,
    on_event: &mut dyn FnMut(&str),
) -> Result<i32, PlatformError> {
    #[cfg(target_os = "windows")]
    {
        windows::run_elevated_flash(raw_request_json, on_event)
    }
    #[cfg(target_os = "macos")]
    {
        let _ = (raw_request_json, on_event);
        macos::run_elevated_flash()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (raw_request_json, on_event);
        Err(PlatformError::Unsupported(
            "Elevated flashing is only implemented on Windows (macOS planned in TODO.md)"
                .to_string(),
        ))
    }
}

pub fn write_and_verify_device(
    device_path: &str,
    image_file: &mut File,
    image_size: u64,
    expected_sha256: Option<&str>,
    verify_after_write: bool,
    eject_after_write: bool,
    emit: &mut dyn FnMut(FlashProgressEvent),
) -> Result<(), PlatformError> {
    #[cfg(target_os = "windows")]
    {
        windows::write_and_verify_device(
            device_path,
            image_file,
            image_size,
            expected_sha256,
            verify_after_write,
            eject_after_write,
            emit,
        )
    }
    #[cfg(target_os = "macos")]
    {
        let _ = (
            device_path,
            image_file,
            image_size,
            expected_sha256,
            verify_after_write,
            eject_after_write,
            emit,
        );
        macos::write_and_verify_device()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (
            device_path,
            image_file,
            image_size,
            expected_sha256,
            verify_after_write,
            eject_after_write,
            emit,
        );
        Err(PlatformError::Unsupported(
            "Raw block flashing is only implemented on Windows (macOS planned in TODO.md)"
                .to_string(),
        ))
    }
}
