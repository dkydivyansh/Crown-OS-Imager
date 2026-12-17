use super::PlatformError;
use crown_core::{filter_safe_drives, BusType, DriveInfo, FlashPhase, FlashProgressEvent};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::mem::{size_of, zeroed};
use std::ptr;
use std::thread;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_BROKEN_PIPE, ERROR_CANCELLED, ERROR_PIPE_CONNECTED,
    GENERIC_READ, GENERIC_WRITE, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
};
use windows_sys::Win32::Security::{
    GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FindFirstVolumeW, FindNextVolumeW, FindVolumeClose, FlushFileBuffers,
    GetDriveTypeW, GetVolumeNameForVolumeMountPointW, GetVolumePathNamesForVolumeNameW, ReadFile,
    SetFilePointerEx, WriteFile, FILE_BEGIN, FILE_FLAG_NO_BUFFERING, FILE_FLAG_WRITE_THROUGH,
    FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING, PIPE_ACCESS_INBOUND, PIPE_ACCESS_OUTBOUND,
};
use windows_sys::Win32::System::Ioctl::{
    PropertyStandardQuery, StorageDeviceProperty, DISK_GEOMETRY_EX, FSCTL_DISMOUNT_VOLUME,
    FSCTL_LOCK_VOLUME, IOCTL_DISK_DELETE_DRIVE_LAYOUT, IOCTL_DISK_GET_DRIVE_GEOMETRY_EX,
    IOCTL_DISK_UPDATE_PROPERTIES, IOCTL_STORAGE_EJECT_MEDIA, IOCTL_STORAGE_GET_DEVICE_NUMBER,
    IOCTL_STORAGE_QUERY_PROPERTY, STORAGE_DEVICE_DESCRIPTOR, STORAGE_DEVICE_NUMBER,
    STORAGE_PROPERTY_QUERY,
};
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_TYPE_BYTE, PIPE_WAIT,
};
use windows_sys::Win32::System::SystemInformation::GetWindowsDirectoryW;
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetCurrentProcessId, GetExitCodeProcess, OpenProcessToken,
    WaitForSingleObject, INFINITE,
};
use windows_sys::Win32::System::IO::DeviceIoControl;
use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

const DRIVE_REMOVABLE_TYPE: u32 = 2;
// STORAGE_BUS_TYPE enum values from Windows WDK (winioctl.h)
const BUS_TYPE_ATAPI: i32 = 2;
const BUS_TYPE_USB: i32 = 7;
const BUS_TYPE_RAID: i32 = 8;
const BUS_TYPE_SATA: i32 = 11;
const BUS_TYPE_SD: i32 = 12;
const BUS_TYPE_FILE_BACKED_VIRTUAL: i32 = 15;
const BUS_TYPE_SPACES: i32 = 16;
const BUS_TYPE_NVME: i32 = 17;
const MAX_PROBE_DISKS: u32 = 32;
const WRITE_BUFFER_BYTES: usize = 1024 * 1024;

struct OwnedHandle(HANDLE);

unsafe impl Send for OwnedHandle {}

impl OwnedHandle {
    fn from_raw(handle: HANDLE) -> Option<Self> {
        if handle.is_null() || handle == INVALID_HANDLE_VALUE {
            None
        } else {
            Some(Self(handle))
        }
    }

    fn as_raw(&self) -> HANDLE {
        self.0
    }
}

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

struct AlignedBuffer {
    storage: Vec<u8>,
    offset: usize,
    len: usize,
}

impl AlignedBuffer {
    fn new(len: usize, alignment: usize) -> Self {
        let align = alignment.max(4096);
        let storage = vec![0u8; len + align];
        let addr = storage.as_ptr() as usize;
        let offset = (align - (addr % align)) % align;
        Self {
            storage,
            offset,
            len,
        }
    }

    fn as_mut_slice(&mut self) -> &mut [u8] {
        &mut self.storage[self.offset..self.offset + self.len]
    }
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn from_wide_nul(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end])
}

fn open_device_handle(
    path: &str,
    access: u32,
    share: u32,
    flags: u32,
) -> Result<OwnedHandle, std::io::Error> {
    let wide = to_wide(path);
    let handle = unsafe {
        CreateFileW(
            wide.as_ptr(),
            access,
            share,
            ptr::null(),
            OPEN_EXISTING,
            flags,
            ptr::null_mut(),
        )
    };
    OwnedHandle::from_raw(handle).ok_or_else(std::io::Error::last_os_error)
}

fn query_device_number(handle: HANDLE) -> Option<u32> {
    let mut dev_num: STORAGE_DEVICE_NUMBER = unsafe { zeroed() };
    let mut returned: u32 = 0;
    let ok = unsafe {
        DeviceIoControl(
            handle,
            IOCTL_STORAGE_GET_DEVICE_NUMBER,
            ptr::null(),
            0,
            (&mut dev_num as *mut STORAGE_DEVICE_NUMBER).cast::<c_void>(),
            size_of::<STORAGE_DEVICE_NUMBER>() as u32,
            &mut returned,
            ptr::null_mut(),
        )
    };
    if ok != 0 {
        Some(dev_num.DeviceNumber)
    } else {
        None
    }
}

fn get_windows_drive_root() -> String {
    let mut buf = [0u16; 260];
    let len = unsafe { GetWindowsDirectoryW(buf.as_mut_ptr(), buf.len() as u32) };
    if len > 0 {
        let dir = from_wide_nul(&buf[..len as usize]);
        if let Some(prefix) = dir.get(0..2) {
            if prefix.ends_with(':') {
                return format!("{prefix}\\");
            }
        }
    }
    "C:\\".to_string()
}

struct VolumeInventory {
    mount_points_by_disk: HashMap<u32, Vec<String>>,
    volume_guids_by_disk: HashMap<u32, Vec<String>>,
    system_disks: HashSet<u32>,
}

fn scan_volumes() -> VolumeInventory {
    let mut mount_points_by_disk: HashMap<u32, Vec<String>> = HashMap::new();
    let mut volume_guids_by_disk: HashMap<u32, Vec<String>> = HashMap::new();
    let mut system_disks: HashSet<u32> = HashSet::new();

    let win_root = get_windows_drive_root();
    let win_drive_upper = win_root.to_ascii_uppercase();

    let mut sys_vol_guid = [0u16; 260];
    let wide_win_root = to_wide(&win_root);
    if unsafe {
        GetVolumeNameForVolumeMountPointW(
            wide_win_root.as_ptr(),
            sys_vol_guid.as_mut_ptr(),
            sys_vol_guid.len() as u32,
        )
    } != 0
    {
        let guid_trimmed = from_wide_nul(&sys_vol_guid)
            .trim_end_matches('\\')
            .to_string();
        if let Ok(h) = open_device_handle(&guid_trimmed, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, 0) {
            if let Some(disk_num) = query_device_number(h.as_raw()) {
                system_disks.insert(disk_num);
            }
        }
    }

    // Fallback check using \\.\C: directly
    let raw_win_drive = format!(r"\\.\{}", win_root.trim_end_matches('\\'));
    if let Ok(h) = open_device_handle(&raw_win_drive, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, 0) {
        if let Some(disk_num) = query_device_number(h.as_raw()) {
            system_disks.insert(disk_num);
        }
    }

    let mut vol_buf = [0u16; 260];
    let find_handle = unsafe { FindFirstVolumeW(vol_buf.as_mut_ptr(), vol_buf.len() as u32) };
    if find_handle == INVALID_HANDLE_VALUE || find_handle.is_null() {
        return VolumeInventory {
            mount_points_by_disk,
            volume_guids_by_disk,
            system_disks,
        };
    }

    loop {
        let volume_with_slash = from_wide_nul(&vol_buf);
        let volume_no_slash = volume_with_slash.trim_end_matches('\\').to_string();

        if let Ok(h) =
            open_device_handle(&volume_no_slash, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, 0)
        {
            if let Some(disk_num) = query_device_number(h.as_raw()) {
                volume_guids_by_disk
                    .entry(disk_num)
                    .or_default()
                    .push(volume_no_slash.clone());

                let mut paths_buf = vec![0u16; 1024];
                let mut needed: u32 = 0;
                let wide_vol = to_wide(&volume_with_slash);
                let ok = unsafe {
                    GetVolumePathNamesForVolumeNameW(
                        wide_vol.as_ptr(),
                        paths_buf.as_mut_ptr(),
                        paths_buf.len() as u32,
                        &mut needed,
                    )
                };
                if ok != 0 {
                    let mut start = 0;
                    while start < paths_buf.len() && paths_buf[start] != 0 {
                        let end = paths_buf[start..]
                            .iter()
                            .position(|&c| c == 0)
                            .map(|p| start + p)
                            .unwrap_or(paths_buf.len());
                        let mount = String::from_utf16_lossy(&paths_buf[start..end]);
                        if !mount.is_empty() {
                            if mount.to_ascii_uppercase() == win_drive_upper {
                                system_disks.insert(disk_num);
                            }
                            mount_points_by_disk
                                .entry(disk_num)
                                .or_default()
                                .push(mount);
                        }
                        start = end + 1;
                    }
                }
            }
        }

        if unsafe { FindNextVolumeW(find_handle, vol_buf.as_mut_ptr(), vol_buf.len() as u32) } == 0
        {
            break;
        }
    }

    unsafe {
        FindVolumeClose(find_handle);
    }

    VolumeInventory {
        mount_points_by_disk,
        volume_guids_by_disk,
        system_disks,
    }
}

fn read_cstr_at(buf: &[u8], offset: u32) -> String {
    let idx = offset as usize;
    if offset == 0 || idx >= buf.len() {
        return String::new();
    }
    let slice = &buf[idx..];
    let end = slice.iter().position(|&b| b == 0).unwrap_or(slice.len());
    String::from_utf8_lossy(&slice[..end]).trim().to_string()
}

fn map_bus_type(bus: i32) -> BusType {
    match bus {
        BUS_TYPE_USB => BusType::Usb,
        BUS_TYPE_SD => BusType::Sd,
        BUS_TYPE_NVME => BusType::Nvme,
        BUS_TYPE_SATA | BUS_TYPE_ATAPI | BUS_TYPE_RAID => BusType::Sata,
        BUS_TYPE_FILE_BACKED_VIRTUAL | BUS_TYPE_SPACES => BusType::Virtual,
        _ => BusType::Unknown,
    }
}

struct DiskProbe {
    info: DriveInfo,
    bytes_per_sector: usize,
}

fn probe_physical_disk(disk_index: u32, inventory: &VolumeInventory) -> Option<DiskProbe> {
    let device_path = format!(r"\\.\PhysicalDrive{disk_index}");
    let handle = open_device_handle(&device_path, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, 0).ok()?;

    let query = STORAGE_PROPERTY_QUERY {
        PropertyId: StorageDeviceProperty,
        QueryType: PropertyStandardQuery,
        AdditionalParameters: [0],
    };
    let mut desc_buf = vec![0u8; 4096];
    let mut returned: u32 = 0;
    let desc_ok = unsafe {
        DeviceIoControl(
            handle.as_raw(),
            IOCTL_STORAGE_QUERY_PROPERTY,
            (&query as *const STORAGE_PROPERTY_QUERY).cast::<c_void>(),
            size_of::<STORAGE_PROPERTY_QUERY>() as u32,
            desc_buf.as_mut_ptr().cast::<c_void>(),
            desc_buf.len() as u32,
            &mut returned,
            ptr::null_mut(),
        )
    };
    if desc_ok == 0 || (returned as usize) < size_of::<STORAGE_DEVICE_DESCRIPTOR>() {
        return None;
    }

    let desc = unsafe { &*(desc_buf.as_ptr() as *const STORAGE_DEVICE_DESCRIPTOR) };
    let valid_slice = &desc_buf[..(returned as usize).min(desc_buf.len())];
    let vendor = read_cstr_at(valid_slice, desc.VendorIdOffset);
    let model = read_cstr_at(valid_slice, desc.ProductIdOffset);
    let bus_type = map_bus_type(desc.BusType);

    let mount_points = inventory
        .mount_points_by_disk
        .get(&disk_index)
        .cloned()
        .unwrap_or_default();

    let has_removable_mount = mount_points.iter().any(|mp| {
        let wide = to_wide(mp);
        unsafe { GetDriveTypeW(wide.as_ptr()) == DRIVE_REMOVABLE_TYPE }
    });
    let is_removable = desc.RemovableMedia || has_removable_mount;

    let mut geo_buf = vec![0u8; size_of::<DISK_GEOMETRY_EX>() + 128];
    let mut geo_ret: u32 = 0;
    let geo_ok = unsafe {
        DeviceIoControl(
            handle.as_raw(),
            IOCTL_DISK_GET_DRIVE_GEOMETRY_EX,
            ptr::null(),
            0,
            geo_buf.as_mut_ptr().cast::<c_void>(),
            geo_buf.len() as u32,
            &mut geo_ret,
            ptr::null_mut(),
        )
    };
    if geo_ok == 0 || (geo_ret as usize) < size_of::<DISK_GEOMETRY_EX>() {
        return None;
    }
    let geo = unsafe { &*(geo_buf.as_ptr() as *const DISK_GEOMETRY_EX) };
    let size_bytes = geo.DiskSize.max(0) as u64;
    let bytes_per_sector = (geo.Geometry.BytesPerSector as usize).max(512);

    let is_system_drive = inventory.system_disks.contains(&disk_index) || disk_index == 0;

    let mut label_parts = Vec::new();
    if !vendor.is_empty() {
        label_parts.push(vendor.clone());
    }
    if !model.is_empty() && !model.eq_ignore_ascii_case(&vendor) {
        label_parts.push(model.clone());
    }
    let display_name = if label_parts.is_empty() {
        format!("USB Storage (PhysicalDrive{disk_index})")
    } else {
        label_parts.join(" ")
    };

    Some(DiskProbe {
        info: DriveInfo {
            device_path,
            display_name,
            vendor,
            model,
            size_bytes,
            bus_type,
            is_removable,
            is_system_drive,
            mount_points,
        },
        bytes_per_sector,
    })
}

pub fn list_safe_drives() -> Result<Vec<DriveInfo>, PlatformError> {
    let inventory = scan_volumes();
    let mut raw = Vec::new();
    for idx in 0..MAX_PROBE_DISKS {
        if let Some(probe) = probe_physical_disk(idx, &inventory) {
            raw.push(probe.info);
        }
    }
    Ok(filter_safe_drives(raw))
}

pub fn is_elevated() -> bool {
    let mut token: HANDLE = ptr::null_mut();
    let opened = unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) };
    if opened == 0 {
        return false;
    }
    let _token_guard = OwnedHandle::from_raw(token);
    let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
    let mut ret_len: u32 = 0;
    let ok = unsafe {
        GetTokenInformation(
            token,
            TokenElevation,
            (&mut elevation as *mut TOKEN_ELEVATION).cast::<c_void>(),
            size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        )
    };
    ok != 0 && elevation.TokenIsElevated != 0
}

pub fn run_elevated_flash(
    raw_request_json: &str,
    on_event: &mut dyn FnMut(&str),
) -> Result<i32, PlatformError> {
    let pid = unsafe { GetCurrentProcessId() };
    let pipe_name = format!(r"\\.\pipe\crown-flasher-{pid}");
    let ctrl_pipe_name = format!(r"\\.\pipe\crown-flasher-ctrl-{pid}");
    let wide_pipe = to_wide(&pipe_name);
    let wide_ctrl_pipe = to_wide(&ctrl_pipe_name);

    let pipe_raw = unsafe {
        CreateNamedPipeW(
            wide_pipe.as_ptr(),
            PIPE_ACCESS_INBOUND,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
            1,
            65_536,
            65_536,
            0,
            ptr::null(),
        )
    };
    let pipe = OwnedHandle::from_raw(pipe_raw).ok_or_else(std::io::Error::last_os_error)?;

    let ctrl_pipe_raw = unsafe {
        CreateNamedPipeW(
            wide_ctrl_pipe.as_ptr(),
            PIPE_ACCESS_OUTBOUND,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
            1,
            4096,
            4096,
            0,
            ptr::null(),
        )
    };
    let ctrl_pipe =
        OwnedHandle::from_raw(ctrl_pipe_raw).ok_or_else(std::io::Error::last_os_error)?;

    let exe_path = std::env::current_exe()?;
    let exe_str = exe_path.to_string_lossy().to_string();
    let hex_req = hex::encode(raw_request_json.as_bytes());
    let params =
        format!("flash-elevated {hex_req} --pipe {pipe_name} --ctrl-pipe {ctrl_pipe_name}");

    let wide_verb = to_wide("runas");
    let wide_file = to_wide(&exe_str);
    let wide_params = to_wide(&params);

    let mut sei: SHELLEXECUTEINFOW = unsafe { zeroed() };
    sei.cbSize = size_of::<SHELLEXECUTEINFOW>() as u32;
    sei.fMask = SEE_MASK_NOCLOSEPROCESS;
    sei.lpVerb = wide_verb.as_ptr();
    sei.lpFile = wide_file.as_ptr();
    sei.lpParameters = wide_params.as_ptr();
    sei.nShow = SW_HIDE;

    let launched = unsafe { ShellExecuteExW(&mut sei) };
    if launched == 0 {
        let code = unsafe { GetLastError() };
        if code == ERROR_CANCELLED {
            return Err(PlatformError::ElevationCancelled(
                "Administrator privileges are required to write to the USB drive. Please approve the UAC prompt to continue.".to_string(),
            ));
        }
        return Err(PlatformError::Io(std::io::Error::from_raw_os_error(
            code as i32,
        )));
    }

    let process_handle = OwnedHandle::from_raw(sei.hProcess).ok_or_else(|| {
        PlatformError::Other("Elevated helper process handle was not returned".to_string())
    })?;

    let connected = unsafe { ConnectNamedPipe(pipe.as_raw(), ptr::null_mut()) };
    if connected == 0 {
        let err = unsafe { GetLastError() };
        if err != ERROR_PIPE_CONNECTED {
            return Err(PlatformError::Io(std::io::Error::from_raw_os_error(
                err as i32,
            )));
        }
    }

    let ctrl_connected = unsafe { ConnectNamedPipe(ctrl_pipe.as_raw(), ptr::null_mut()) };
    if ctrl_connected == 0 {
        let err = unsafe { GetLastError() };
        if err != ERROR_PIPE_CONNECTED {
            return Err(PlatformError::Io(std::io::Error::from_raw_os_error(
                err as i32,
            )));
        }
    }

    thread::spawn(move || {
        use std::io::BufRead;
        let stdin = std::io::stdin();
        let reader = std::io::BufReader::new(stdin.lock());
        for line in reader.lines().map_while(Result::ok) {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let payload = format!("{trimmed}\n");
            let mut written: u32 = 0;
            let ok = unsafe {
                WriteFile(
                    ctrl_pipe.as_raw(),
                    payload.as_ptr(),
                    payload.len() as u32,
                    &mut written,
                    ptr::null_mut(),
                )
            };
            if ok == 0 {
                break;
            }
        }
    });

    let mut read_buf = [0u8; 4096];
    let mut line_buf = String::new();
    loop {
        let mut bytes_read: u32 = 0;
        let ok = unsafe {
            ReadFile(
                pipe.as_raw(),
                read_buf.as_mut_ptr(),
                read_buf.len() as u32,
                &mut bytes_read,
                ptr::null_mut(),
            )
        };
        if ok == 0 || bytes_read == 0 {
            let err = unsafe { GetLastError() };
            if err != ERROR_BROKEN_PIPE && ok == 0 && bytes_read == 0 {
                // End of pipe stream
            }
            break;
        }
        line_buf.push_str(&String::from_utf8_lossy(&read_buf[..bytes_read as usize]));
        while let Some(pos) = line_buf.find('\n') {
            let line = line_buf[..pos].trim().to_string();
            line_buf.drain(..=pos);
            if !line.is_empty() {
                on_event(&line);
            }
        }
    }
    if !line_buf.trim().is_empty() {
        on_event(line_buf.trim());
    }

    let wait_res = unsafe { WaitForSingleObject(process_handle.as_raw(), INFINITE) };
    if wait_res != WAIT_OBJECT_0 {
        return Err(PlatformError::Other(
            "Failed while waiting for elevated helper".to_string(),
        ));
    }

    let mut exit_code: u32 = 1;
    unsafe {
        GetExitCodeProcess(process_handle.as_raw(), &mut exit_code);
    }
    Ok(exit_code as i32)
}

fn parse_physical_drive_index(device_path: &str) -> Option<u32> {
    let lower = device_path.trim().to_ascii_lowercase();
    let suffix = lower.strip_prefix(r"\\.\physicaldrive")?;
    suffix.parse::<u32>().ok()
}

fn lock_and_dismount_disk_volumes(
    disk_index: u32,
    inventory: &VolumeInventory,
) -> Result<Vec<OwnedHandle>, PlatformError> {
    let mut locked = Vec::new();
    let Some(vol_guids) = inventory.volume_guids_by_disk.get(&disk_index) else {
        return Ok(locked);
    };

    for guid in vol_guids {
        let handle = open_device_handle(
            guid,
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            0,
        )?;

        let mut lock_ok = false;
        for _ in 0..8 {
            let mut returned: u32 = 0;
            let ok = unsafe {
                DeviceIoControl(
                    handle.as_raw(),
                    FSCTL_LOCK_VOLUME,
                    ptr::null(),
                    0,
                    ptr::null_mut(),
                    0,
                    &mut returned,
                    ptr::null_mut(),
                )
            };
            if ok != 0 {
                lock_ok = true;
                break;
            }
            thread::sleep(Duration::from_millis(150));
        }
        if !lock_ok {
            return Err(PlatformError::Other(format!(
                "Could not lock volume {guid}; close any open Explorer windows or files on the USB drive"
            )));
        }

        let mut dismount_ret: u32 = 0;
        let dismount_ok = unsafe {
            DeviceIoControl(
                handle.as_raw(),
                FSCTL_DISMOUNT_VOLUME,
                ptr::null(),
                0,
                ptr::null_mut(),
                0,
                &mut dismount_ret,
                ptr::null_mut(),
            )
        };
        if dismount_ok == 0 {
            return Err(PlatformError::Io(std::io::Error::last_os_error()));
        }

        locked.push(handle);
    }

    Ok(locked)
}

fn seek_handle_start(handle: HANDLE) -> Result<(), PlatformError> {
    let ok = unsafe { SetFilePointerEx(handle, 0, ptr::null_mut(), FILE_BEGIN) };
    if ok == 0 {
        return Err(PlatformError::Io(std::io::Error::last_os_error()));
    }
    Ok(())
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
    let disk_index = parse_physical_drive_index(device_path).ok_or_else(|| {
        PlatformError::Other(format!(
            "Invalid Windows physical drive path '{device_path}'"
        ))
    })?;

    let inventory = scan_volumes();
    let probe = probe_physical_disk(disk_index, &inventory).ok_or_else(|| {
        PlatformError::Other(format!(
            "Target drive '{device_path}' is no longer connected"
        ))
    })?;

    crown_core::validate_target_drive(&probe.info)
        .map_err(|e| PlatformError::Other(e.to_string()))?;

    if image_size > probe.info.size_bytes {
        return Err(PlatformError::Other(format!(
            "Image size ({image_size} bytes) exceeds drive capacity ({} bytes)",
            probe.info.size_bytes
        )));
    }

    let sector_size = probe.bytes_per_sector.max(512);
    let _locked_volumes = lock_and_dismount_disk_volumes(disk_index, &inventory)?;

    let disk_handle = open_device_handle(
        device_path,
        GENERIC_READ | GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE,
        FILE_FLAG_NO_BUFFERING | FILE_FLAG_WRITE_THROUGH,
    )?;

    // Drop Windows partition table objects before raw sector writes so the OS does not
    // mount stale partitions or interfere with direct I/O.
    unsafe {
        let mut dummy: u32 = 0;
        DeviceIoControl(
            disk_handle.as_raw(),
            IOCTL_DISK_DELETE_DRIVE_LAYOUT,
            ptr::null(),
            0,
            ptr::null_mut(),
            0,
            &mut dummy,
            ptr::null_mut(),
        );
    }

    image_file.seek(SeekFrom::Start(0))?;
    seek_handle_start(disk_handle.as_raw())?;

    let chunk_cap = WRITE_BUFFER_BYTES.div_ceil(sector_size) * sector_size;
    let mut aligned = AlignedBuffer::new(chunk_cap, sector_size);
    let mut source_hasher = Sha256::new();

    let mut written_total: u64 = 0;
    let write_start = Instant::now();
    let mut last_emit = Instant::now();

    emit(FlashProgressEvent {
        phase: FlashPhase::Flashing,
        bytes_processed: 0,
        total_bytes: image_size,
        speed_mbps: 0.0,
        message: Some(format!("Writing sectors to {device_path}")),
    });

    loop {
        let slice = aligned.as_mut_slice();
        let mut filled = 0usize;
        while filled < slice.len() {
            let n = image_file.read(&mut slice[filled..])?;
            if n == 0 {
                break;
            }
            filled += n;
        }
        if filled == 0 {
            break;
        }

        source_hasher.update(&slice[..filled]);

        let aligned_write_len = filled.div_ceil(sector_size) * sector_size;
        if aligned_write_len > filled {
            slice[filled..aligned_write_len].fill(0);
        }

        let mut bytes_written: u32 = 0;
        let ok = unsafe {
            WriteFile(
                disk_handle.as_raw(),
                slice.as_ptr(),
                aligned_write_len as u32,
                &mut bytes_written,
                ptr::null_mut(),
            )
        };
        if ok == 0 || (bytes_written as usize) < filled {
            return Err(PlatformError::Io(std::io::Error::last_os_error()));
        }

        written_total += filled as u64;
        if last_emit.elapsed() >= Duration::from_millis(200) || written_total >= image_size {
            let elapsed = write_start.elapsed().as_secs_f64().max(0.001);
            let mbps = (written_total as f64 / (1024.0 * 1024.0)) / elapsed;
            emit(FlashProgressEvent {
                phase: FlashPhase::Flashing,
                bytes_processed: written_total.min(image_size),
                total_bytes: image_size,
                speed_mbps: (mbps * 10.0).round() / 10.0,
                message: None,
            });
            last_emit = Instant::now();
        }
    }

    unsafe {
        FlushFileBuffers(disk_handle.as_raw());
    }

    let source_digest = hex::encode(source_hasher.finalize());
    if let Some(expected) = expected_sha256 {
        let expected_norm = expected.trim().to_ascii_lowercase();
        if !expected_norm.is_empty() && expected_norm != source_digest {
            return Err(PlatformError::Other(format!(
                "Source image SHA-256 mismatch (expected {expected_norm}, got {source_digest})"
            )));
        }
    }

    if verify_after_write {
        seek_handle_start(disk_handle.as_raw())?;
        let mut verify_hasher = Sha256::new();
        let mut remaining = image_size;
        let mut verified_total: u64 = 0;
        let verify_start = Instant::now();
        let mut last_verify_emit = Instant::now();

        emit(FlashProgressEvent {
            phase: FlashPhase::Verifying,
            bytes_processed: 0,
            total_bytes: image_size,
            speed_mbps: 0.0,
            message: Some("Verifying written sectors (SHA-256 read-back)".to_string()),
        });

        while remaining > 0 {
            let want_payload = remaining.min(chunk_cap as u64) as usize;
            let aligned_read_len = want_payload.div_ceil(sector_size) * sector_size;
            let slice = aligned.as_mut_slice();
            let mut bytes_read: u32 = 0;
            let ok = unsafe {
                ReadFile(
                    disk_handle.as_raw(),
                    slice.as_mut_ptr(),
                    aligned_read_len as u32,
                    &mut bytes_read,
                    ptr::null_mut(),
                )
            };
            if ok == 0 || (bytes_read as usize) < want_payload {
                return Err(PlatformError::Io(std::io::Error::last_os_error()));
            }
            verify_hasher.update(&slice[..want_payload]);
            remaining -= want_payload as u64;
            verified_total += want_payload as u64;

            if last_verify_emit.elapsed() >= Duration::from_millis(200) || remaining == 0 {
                let elapsed = verify_start.elapsed().as_secs_f64().max(0.001);
                let mbps = (verified_total as f64 / (1024.0 * 1024.0)) / elapsed;
                emit(FlashProgressEvent {
                    phase: FlashPhase::Verifying,
                    bytes_processed: verified_total,
                    total_bytes: image_size,
                    speed_mbps: (mbps * 10.0).round() / 10.0,
                    message: None,
                });
                last_verify_emit = Instant::now();
            }
        }

        let readback_digest = hex::encode(verify_hasher.finalize());
        if readback_digest != source_digest {
            return Err(PlatformError::Other(format!(
                "Read-back verification failed: media SHA-256 ({readback_digest}) does not match image ({source_digest})"
            )));
        }
    }

    if eject_after_write {
        emit(FlashProgressEvent {
            phase: FlashPhase::Ejecting,
            bytes_processed: image_size,
            total_bytes: image_size,
            speed_mbps: 0.0,
            message: Some("Safely ejecting target drive".to_string()),
        });
        let mut dummy: u32 = 0;
        unsafe {
            DeviceIoControl(
                disk_handle.as_raw(),
                IOCTL_STORAGE_EJECT_MEDIA,
                ptr::null(),
                0,
                ptr::null_mut(),
                0,
                &mut dummy,
                ptr::null_mut(),
            );
        }
    } else {
        let mut dummy: u32 = 0;
        unsafe {
            DeviceIoControl(
                disk_handle.as_raw(),
                IOCTL_DISK_UPDATE_PROPERTIES,
                ptr::null(),
                0,
                ptr::null_mut(),
                0,
                &mut dummy,
                ptr::null_mut(),
            );
        }
    }

    emit(FlashProgressEvent {
        phase: FlashPhase::Complete,
        bytes_processed: image_size,
        total_bytes: image_size,
        speed_mbps: 0.0,
        message: Some("Flash and verification complete".to_string()),
    });

    Ok(())
}
