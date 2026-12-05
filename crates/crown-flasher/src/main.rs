use crown_core::{DriveInfo, FlashPhase, FlashProgressEvent, FlashRequest};
use std::env;
use std::io::{self, Write};
use std::process;

fn emit_event(event: &FlashProgressEvent) {
    if let Ok(line) = serde_json::to_string(event) {
        let mut stdout = io::stdout().lock();
        let _ = writeln!(stdout, "{line}");
        let _ = stdout.flush();
    }
}

fn print_usage() {
    eprintln!(
        "crown-flasher {}\n\
         Usage:\n  \
           crown-flasher list-drives\n  \
           crown-flasher flash <request-json>\n  \
           crown-flasher --version",
        env!("CARGO_PKG_VERSION")
    );
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("--version") | Some("-V") => {
            println!("crown-flasher {}", env!("CARGO_PKG_VERSION"));
        }
        Some("list-drives") => {
            // Platform-specific USB enumeration (Win32 SetupAPI / macOS diskutil) lands in Phase 2.
            let drives: Vec<DriveInfo> = Vec::new();
            println!(
                "{}",
                serde_json::to_string(&drives).expect("serialize drives")
            );
        }
        Some("flash") => {
            let Some(raw_req) = args.get(1) else {
                eprintln!("missing <request-json> argument");
                process::exit(2);
            };
            let req: FlashRequest = match serde_json::from_str(raw_req) {
                Ok(parsed) => parsed,
                Err(err) => {
                    emit_event(&FlashProgressEvent {
                        phase: FlashPhase::Failed,
                        bytes_processed: 0,
                        total_bytes: 0,
                        speed_mbps: 0.0,
                        message: Some(format!("Invalid flash request: {err}")),
                    });
                    process::exit(2);
                }
            };

            emit_event(&FlashProgressEvent {
                phase: FlashPhase::Failed,
                bytes_processed: 0,
                total_bytes: 0,
                speed_mbps: 0.0,
                message: Some(format!(
                    "Raw disk flashing engine for '{}' is not implemented yet (scaffold).",
                    req.target_device_path
                )),
            });
            process::exit(1);
        }
        _ => {
            print_usage();
            process::exit(2);
        }
    }
}
