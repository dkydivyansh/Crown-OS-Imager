# Changelog

All notable changes to **Crown OS Imager** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-18

### Added
- **Desktop Application (Tauri v2 + React 19 + TypeScript)**: 4-step imager flow (`Select OS`, `Select Drive`, `Flash`, `Done`) with WebGL2 `Heatwave` background, `AnimatedList`, and custom `900x640` desktop window.
- **Remote Manifest Integration**: Loads CrownOS editions, channels (`stable`, `beta`, `alpha`, `testing`), launcher notices, and app update metadata from `https://crownos-imager-api.sixthminds.com/manifest.json`.
- **Resilient Image Downloader & Cache**: Multi-part HTTP downloader with range resume, mirror fallback, retry handling, SHA-256 verification, and local ISO caching before flashing.
- **Windows USB Flashing Pipeline (`crown-core` + `crown-flasher`)**: Safe removable-drive filtering blocking system/internal disks, real-time Windows drive hotplug watcher, disk layout cleanup/reset, raw block writing, and read-back SHA-256 verification.
- **Control Plane & Release Automation (`worker/` + `.github/workflows/release.yml`)**: Cloudflare Worker serving `/manifest.json` and `/installer/latest.json`, Admin dashboard with Cloudflare Access / Email OTP / Bearer auth, and automated Windows `.msi` / `.exe` release builds with `SHA256SUMS`.
