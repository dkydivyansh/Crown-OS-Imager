//! macOS USB enumeration and raw flashing backend (TODO).
//!
//! Planned implementation (see `TODO.md`):
//! - Enumerate external removable disks via `diskutil list -plist` / `IOKit`.
//! - Unmount target partitions with `diskutil unmountDisk /dev/diskN`.
//! - Write unbuffered aligned blocks to `/dev/rdiskN`.
//! - Perform read-back SHA-256 verification and `diskutil eject /dev/diskN`.

use super::PlatformError;
use crown_core::DriveInfo;

pub fn list_safe_drives() -> Result<Vec<DriveInfo>, PlatformError> {
    Err(PlatformError::Unsupported(
        "macOS USB enumeration is not implemented yet (see TODO.md)".to_string(),
    ))
}

pub fn is_elevated() -> bool {
    false
}

pub fn run_elevated_flash() -> Result<i32, PlatformError> {
    Err(PlatformError::Unsupported(
        "macOS privilege escalation and flashing are not implemented yet (see TODO.md)"
            .to_string(),
    ))
}

pub fn write_and_verify_device() -> Result<(), PlatformError> {
    Err(PlatformError::Unsupported(
        "macOS raw block flashing is not implemented yet (see TODO.md)".to_string(),
    ))
}
