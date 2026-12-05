use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Hardware interconnect bus type of a storage device.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum BusType {
    Usb,
    Sd,
    Nvme,
    Sata,
    Virtual,
    Unknown,
}

/// Normalized physical storage device metadata across Windows and macOS.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DriveInfo {
    /// OS-specific raw device path (e.g. `\\.\PhysicalDrive2` or `/dev/rdisk4`).
    pub device_path: String,
    /// Human-friendly label shown in the UI.
    pub display_name: String,
    pub vendor: String,
    pub model: String,
    pub size_bytes: u64,
    pub bus_type: BusType,
    pub is_removable: bool,
    pub is_system_drive: bool,
    pub mount_points: Vec<String>,
}

/// Reason a storage device is blocked from being flashed.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum UnsafeDriveReason {
    #[error("refusing to flash system or boot drive")]
    SystemDrive,
    #[error("drive bus {0:?} is not removable external media (USB/SD)")]
    UnsupportedBus(BusType),
    #[error("drive is not marked as removable external media")]
    NotRemovable,
    #[error("drive capacity is zero or unreadable")]
    ZeroCapacity,
    #[error("device path is empty")]
    EmptyPath,
}

/// Validates that a drive is eligible for safe raw flashing.
pub fn validate_target_drive(drive: &DriveInfo) -> Result<(), UnsafeDriveReason> {
    if drive.device_path.trim().is_empty() {
        return Err(UnsafeDriveReason::EmptyPath);
    }
    if drive.is_system_drive {
        return Err(UnsafeDriveReason::SystemDrive);
    }
    if drive.size_bytes == 0 {
        return Err(UnsafeDriveReason::ZeroCapacity);
    }
    if !matches!(drive.bus_type, BusType::Usb | BusType::Sd) {
        return Err(UnsafeDriveReason::UnsupportedBus(drive.bus_type));
    }
    if !drive.is_removable {
        return Err(UnsafeDriveReason::NotRemovable);
    }
    Ok(())
}

/// Filters a raw OS drive list down to only safe, removable USB/SD drives.
pub fn filter_safe_drives(drives: Vec<DriveInfo>) -> Vec<DriveInfo> {
    drives
        .into_iter()
        .filter(|d| validate_target_drive(d).is_ok())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_usb() -> DriveInfo {
        DriveInfo {
            device_path: r"\\.\PhysicalDrive2".to_string(),
            display_name: "SanDisk Ultra USB 3.0 (32 GB)".to_string(),
            vendor: "SanDisk".to_string(),
            model: "Ultra".to_string(),
            size_bytes: 32_000_000_000,
            bus_type: BusType::Usb,
            is_removable: true,
            is_system_drive: false,
            mount_points: vec!["E:\\".to_string()],
        }
    }

    #[test]
    fn allows_valid_usb_drive() {
        assert_eq!(validate_target_drive(&sample_usb()), Ok(()));
    }

    #[test]
    fn blocks_system_drive_even_if_usb() {
        let mut drive = sample_usb();
        drive.is_system_drive = true;
        assert_eq!(
            validate_target_drive(&drive),
            Err(UnsafeDriveReason::SystemDrive)
        );
    }

    #[test]
    fn blocks_internal_nvme_and_sata_drives() {
        let mut nvme = sample_usb();
        nvme.bus_type = BusType::Nvme;
        assert_eq!(
            validate_target_drive(&nvme),
            Err(UnsafeDriveReason::UnsupportedBus(BusType::Nvme))
        );

        let mut sata = sample_usb();
        sata.bus_type = BusType::Sata;
        assert_eq!(
            validate_target_drive(&sata),
            Err(UnsafeDriveReason::UnsupportedBus(BusType::Sata))
        );
    }

    #[test]
    fn blocks_non_removable_and_zero_size() {
        let mut non_rem = sample_usb();
        non_rem.is_removable = false;
        assert_eq!(
            validate_target_drive(&non_rem),
            Err(UnsafeDriveReason::NotRemovable)
        );

        let mut zero = sample_usb();
        zero.size_bytes = 0;
        assert_eq!(
            validate_target_drive(&zero),
            Err(UnsafeDriveReason::ZeroCapacity)
        );
    }
}
