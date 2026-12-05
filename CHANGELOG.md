# Changelog

All notable changes to **Crown OS Imager** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-05

### Added
- Initial Cargo + Tauri v2 workspace (`crates/crown-core`, `crates/crown-flasher`, `src-tauri`).
- `crown-core` shared modules: `OsCatalog` schema parser, `DriveInfo` safety validator (`validate_target_drive` / `filter_safe_drives`), `sha256_reader`, and JSON-lines `FlashProgressEvent` IPC types.
- `crown-flasher` sidecar CLI skeleton and `scripts/build-sidecar.mjs` target-triple staging script.
- Minimal desktop UI built with React 19, TypeScript, Tailwind CSS v4, WebGL2 `Heatwave` shader background, `AnimatedList`, and bottom frosted-glass `Stepper`.
- Fixed non-maximizable desktop window configuration (`900x640`) for Crown OS Imager.
- Unit tests for catalog parsing, drive safety filtering, and SHA-256 hashing.
