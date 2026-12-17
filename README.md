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

- **v0.1.0 (Current)**: Full Windows flashing pipeline (`SetupAPI` / `IOCTL_STORAGE_QUERY_PROPERTY` USB isolation, raw block writer, disk layout reset, SHA-256 verification), resilient multi-part downloader with local ISO cache, live remote manifest via Cloudflare Workers, and automated Windows `.msi` / `.exe` release workflow.
- **Upcoming**:
  - macOS USB enumeration (`diskutil` / `IOKit`) and elevated flashing support in `crown-flasher`.
  - Streaming compressed image decompression (`.xz`, `.zst`) during download/write.
  - Code-signed Windows & macOS release artifacts.

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines on pull requests, safety checks, and code style.

## License

Licensed under the [MIT License](LICENSE).
