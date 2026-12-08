# Crown OS Imager — TODO

## macOS Development (Pending)
- [ ] **USB Drive Enumeration & Auto-Refresh (`crates/crown-flasher/src/platform/macos.rs`, `src-tauri/src/drive_watcher/macos.rs`)**
  - Parse `diskutil list -plist` (or `IOKit` / `DiskArbitration`) to discover external removable USB/SD drives.
  - Watch disk arrival/removal via `DiskArbitration` (`DADiskRegisterDiskAppearedCallback` / `DADiskRegisterDiskDisappearedCallback`) and emit `"drives-changed"` for auto-refresh.
  - Detect and exclude internal/system/APFS root disks (`disk0` / boot container) before passing to `crown_core::filter_safe_drives`.
  - Map device nodes to `/dev/rdiskN` (raw character device) for unbuffered writes.
- [ ] **macOS Flashing & Privilege Elevation (`crates/crown-flasher/src/platform/macos.rs`)**
  - Unmount all partitions on the target disk (`diskutil unmountDisk /dev/diskN`).
  - Implement macOS authorization/elevation (e.g., `AuthorizationExecuteWithPrivileges` / helper tool or `osascript` admin prompt) with live progress streaming back to the sidecar.
  - Write aligned blocks directly to `/dev/rdiskN` and flush buffers.
  - Perform read-back SHA-256 verification and `diskutil eject /dev/diskN`.
- [ ] **macOS Packaging & Verification**
  - Build and test `crown-flasher` and `.dmg` / `.app` bundle on Apple Silicon (`aarch64-apple-darwin`) and Intel (`x86_64-apple-darwin`).
  - Test OS-specific overscroll/window behavior in WKWebView.

## Windows & Core Enhancements
- [ ] Streaming decompression for compressed images (`.iso.xz`, `.iso.zst`).
- [ ] Local ISO file picker fallback & local ISO download cache.
- [ ] Real-time abort/cancellation signaling for in-progress flash jobs.
