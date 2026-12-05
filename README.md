# Crown OS Imager

**Bootable USB media utility for CrownOS on Windows and macOS.**

Crown OS Imager is a lightweight, cross-platform desktop application built with **Tauri v2**, **Rust**, and **React** to select CrownOS releases, isolate removable USB targets from internal system disks, write hybrid images, and verify integrity via SHA-256 read-back.

---

## Development Setup

### Prerequisites

- **Rust** (`stable` toolchain via `rustup`, with `cargo` and `clippy`)
- **Node.js** (v20+ recommended) and `npm`
- **Windows**: Visual Studio Build Tools (MSVC C++ x86/x64) and WebView2 Runtime
- **macOS**: Xcode Command Line Tools (`xcode-select --install`)

### Install Dependencies

```bash
npm install
```

### Run Desktop App in Development

Builds the `crown-flasher` sidecar for the host target triple and launches Vite + Tauri:

```bash
npm run tauri:dev
```

### Run Frontend Preview Only (Browser)

```bash
npm run dev
```

---

## Verification & Testing

Run all frontend and Rust workspace checks:

```bash
npm run build
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
```

---

## Building Release Installers

Compiles `crown-flasher` in release mode, stages it into `src-tauri/binaries/`, bundles the frontend, and packages native installers (`.msi` / `.exe` on Windows, `.dmg` / `.app` on macOS):

```bash
npm run tauri:build
```

---

## Project Status

- **v0.1.0 (Current)**: Workspace architecture, `crown-core` catalog/drive-safety/SHA-256 primitives, `crown-flasher` sidecar CLI contract, Tauri v2 shell, and complete 4-step desktop UI with simulated deployment telemetry.
- **Upcoming**:
  - Platform USB enumeration (`SetupAPI` / `IOCTL_STORAGE_QUERY_PROPERTY` on Windows; `diskutil` / `IOKit` on macOS).
  - Elevated raw block writer, read-back SHA-256 verification, and hardware ejection in `crown-flasher`.
  - Live CDN `catalog.json` fetching, streaming decompression (`.iso`, `.xz`, `.zst`), and local ISO caching.

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines on pull requests, safety checks, and code style.

## License

Licensed under the [MIT License](LICENSE).
