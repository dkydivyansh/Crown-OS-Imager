# Contributing to Crown OS Imager

Thank you for helping improve **Crown OS Imager**. Because this project targets low-level storage devices, correctness and safety checks take top priority.

## Development Workflow

1. Fork the repository and create a descriptive branch (e.g., `feat/windows-drive-enum`, `fix/stepper-focus`).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run verification checks before opening a pull request:
   ```bash
   npm run build
   cargo test --workspace
   cargo clippy --workspace --all-targets -- -D warnings
   ```

## Code & Safety Guidelines

- **Drive Safety Isolation**: Any changes to `crates/crown-core/src/drive.rs` or `crates/crown-flasher` must preserve strict exclusion of system/boot disks and non-removable internal drives (`Nvme`, `Sata`). Add unit tests for every new validation rule.
- **Privilege Boundaries**: Keep UI rendering, network downloads, and catalog parsing in the unprivileged host (`src-tauri` / `src`). Only raw disk enumeration, volume locking, block writing, and verification belong in `crown-flasher`.
- **Sidecar Sync**: Whenever `crates/crown-flasher` changes, regenerate the staged binary with `npm run sidecar` before running `tauri dev`.
- **Commit Messages**: Keep commits focused and clear (e.g., `feat(core): ...`, `fix(ui): ...`, `docs: ...`).
