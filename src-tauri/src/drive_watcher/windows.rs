use std::mem::{size_of, zeroed};
use std::ptr;
use std::sync::mpsc;
use std::sync::OnceLock;
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use windows_sys::core::GUID;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, PostQuitMessage,
    RegisterClassExW, RegisterDeviceNotificationW, TranslateMessage, UnregisterDeviceNotification,
    DBT_DEVICEARRIVAL, DBT_DEVICEREMOVECOMPLETE, DBT_DEVNODES_CHANGED, DBT_DEVTYP_DEVICEINTERFACE,
    DEVICE_NOTIFY_WINDOW_HANDLE, DEV_BROADCAST_DEVICEINTERFACE_W, HWND_MESSAGE, MSG,
    WM_DESTROY, WM_DEVICECHANGE, WNDCLASSEXW,
};

// GUID_DEVINTERFACE_DISK {53F56307-B6BF-11D0-94F2-00A0C91EFB8B}
const GUID_DEVINTERFACE_DISK: GUID = GUID {
    data1: 0x53f5_6307,
    data2: 0xb6bf,
    data3: 0x11d0,
    data4: [0x94, 0xf2, 0x00, 0xa0, 0xc9, 0x1e, 0xfb, 0x8b],
};

// GUID_DEVINTERFACE_VOLUME {53F5630D-B6BF-11D0-94F2-00A0C91EFB8B}
const GUID_DEVINTERFACE_VOLUME: GUID = GUID {
    data1: 0x53f5_630d,
    data2: 0xb6bf,
    data3: 0x11d0,
    data4: [0x94, 0xf2, 0x00, 0xa0, 0xc9, 0x1e, 0xfb, 0x8b],
};

static DEVICE_NOTIFY_TX: OnceLock<mpsc::Sender<()>> = OnceLock::new();

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe extern "system" fn wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_DEVICECHANGE => {
            let event = wparam as u32;
            if event == DBT_DEVICEARRIVAL
                || event == DBT_DEVICEREMOVECOMPLETE
                || event == DBT_DEVNODES_CHANGED
            {
                if let Some(tx) = DEVICE_NOTIFY_TX.get() {
                    let _ = tx.send(());
                }
            }
            1
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

fn register_interface(hwnd: HWND, guid: GUID) -> *mut core::ffi::c_void {
    let filter = DEV_BROADCAST_DEVICEINTERFACE_W {
        dbcc_size: size_of::<DEV_BROADCAST_DEVICEINTERFACE_W>() as u32,
        dbcc_devicetype: DBT_DEVTYP_DEVICEINTERFACE,
        dbcc_reserved: 0,
        dbcc_classguid: guid,
        dbcc_name: [0],
    };
    unsafe {
        RegisterDeviceNotificationW(
            hwnd,
            (&filter as *const DEV_BROADCAST_DEVICEINTERFACE_W).cast(),
            DEVICE_NOTIFY_WINDOW_HANDLE,
        )
    }
}

pub fn start_drive_watcher(app: AppHandle) {
    let (tx, rx) = mpsc::channel::<()>();
    if DEVICE_NOTIFY_TX.set(tx).is_err() {
        return;
    }

    // Debounce burst PnP events before notifying the UI
    thread::spawn(move || {
        while rx.recv().is_ok() {
            while rx.recv_timeout(Duration::from_millis(400)).is_ok() {}
            let _ = app.emit("drives-changed", ());
        }
    });

    // Dedicated Win32 message-only window thread for WM_DEVICECHANGE
    thread::spawn(move || unsafe {
        let class_name = to_wide("CrownImagerDriveWatcher");
        let hinstance = GetModuleHandleW(ptr::null());

        let wc = WNDCLASSEXW {
            cbSize: size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(wnd_proc),
            hInstance: hinstance,
            lpszClassName: class_name.as_ptr(),
            ..zeroed()
        };

        if RegisterClassExW(&wc) == 0 {
            return;
        }

        let hwnd = CreateWindowExW(
            0,
            class_name.as_ptr(),
            class_name.as_ptr(),
            0,
            0,
            0,
            0,
            0,
            HWND_MESSAGE,
            ptr::null_mut(),
            hinstance,
            ptr::null(),
        );
        if hwnd.is_null() {
            return;
        }

        let disk_notify = register_interface(hwnd, GUID_DEVINTERFACE_DISK);
        let vol_notify = register_interface(hwnd, GUID_DEVINTERFACE_VOLUME);

        let mut msg: MSG = zeroed();
        while GetMessageW(&mut msg, ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        if !disk_notify.is_null() {
            UnregisterDeviceNotification(disk_notify);
        }
        if !vol_notify.is_null() {
            UnregisterDeviceNotification(vol_notify);
        }
    });
}
