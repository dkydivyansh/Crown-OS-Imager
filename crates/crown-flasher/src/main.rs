mod engine;
mod platform;

use crown_core::{FlashPhase, FlashProgressEvent, FlashRequest};
use std::env;
use std::fs::OpenOptions;
use std::io::{self, BufRead, BufReader, Write};
use std::process;
use std::sync::Arc;
use std::thread;

fn emit_json_line(line: &str, pipe_file: Option<&mut std::fs::File>) {
    if let Some(file) = pipe_file {
        let _ = writeln!(file, "{line}");
        let _ = file.flush();
    } else {
        let mut stdout = io::stdout().lock();
        let _ = writeln!(stdout, "{line}");
        let _ = stdout.flush();
    }
}

fn emit_event(event: &FlashProgressEvent, pipe_file: &mut Option<std::fs::File>) {
    if let Ok(line) = serde_json::to_string(event) {
        emit_json_line(&line, pipe_file.as_mut());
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

fn spawn_control_listener(control: Arc<engine::JobControl>, ctrl_pipe_path: Option<&str>) {
    if let Some(path) = ctrl_pipe_path {
        if let Ok(file) = OpenOptions::new().read(true).open(path) {
            thread::spawn(move || {
                let reader = BufReader::new(file);
                for line in reader.lines().map_while(Result::ok) {
                    control.apply_command(&line);
                }
            });
        }
    } else {
        thread::spawn(move || {
            let stdin = io::stdin();
            let reader = BufReader::new(stdin.lock());
            for line in reader.lines().map_while(Result::ok) {
                control.apply_command(&line);
            }
        });
    }
}

fn run_flash_job(raw_req: &str, pipe_path: Option<&str>, ctrl_pipe_path: Option<&str>) -> i32 {
    let mut pipe_file = pipe_path.and_then(|p| OpenOptions::new().write(true).open(p).ok());
    let control = Arc::new(engine::JobControl::new());
    spawn_control_listener(Arc::clone(&control), ctrl_pipe_path);

    let req: FlashRequest = match serde_json::from_str(raw_req) {
        Ok(parsed) => parsed,
        Err(err) => {
            emit_event(
                &FlashProgressEvent {
                    phase: FlashPhase::Failed,
                    bytes_processed: 0,
                    total_bytes: 0,
                    speed_mbps: 0.0,
                    message: Some(format!("Invalid flash request: {err}")),
                },
                &mut pipe_file,
            );
            return 2;
        }
    };

    let result = engine::execute_flash_pipeline(&req, &control, &mut |ev| {
        emit_event(&ev, &mut pipe_file);
    });

    if let Err(err) = result {
        emit_event(
            &FlashProgressEvent {
                phase: FlashPhase::Failed,
                bytes_processed: 0,
                total_bytes: 0,
                speed_mbps: 0.0,
                message: Some(err.to_string()),
            },
            &mut pipe_file,
        );
        return 1;
    }

    0
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("--version") | Some("-V") => {
            println!("crown-flasher {}", env!("CARGO_PKG_VERSION"));
        }
        Some("list-drives") => match platform::list_safe_drives() {
            Ok(drives) => {
                println!(
                    "{}",
                    serde_json::to_string(&drives).expect("serialize drives")
                );
            }
            Err(err) => {
                eprintln!("{err}");
                process::exit(1);
            }
        },
        Some("flash") => {
            let Some(raw_req) = args.get(1) else {
                eprintln!("missing <request-json> argument");
                process::exit(2);
            };

            if platform::is_elevated() {
                process::exit(run_flash_job(raw_req, None, None));
            }

            let mut stdout_sink = None;
            match platform::run_elevated_flash(raw_req, &mut |line| {
                emit_json_line(line, None);
            }) {
                Ok(code) => process::exit(code),
                Err(err) => {
                    emit_event(
                        &FlashProgressEvent {
                            phase: FlashPhase::Failed,
                            bytes_processed: 0,
                            total_bytes: 0,
                            speed_mbps: 0.0,
                            message: Some(err.to_string()),
                        },
                        &mut stdout_sink,
                    );
                    process::exit(1);
                }
            }
        }
        Some("flash-elevated") => {
            let Some(hex_req) = args.get(1) else {
                eprintln!("missing <hex-request> argument");
                process::exit(2);
            };
            let pipe_path = args
                .windows(2)
                .find(|w| w[0] == "--pipe")
                .map(|w| w[1].as_str());
            let ctrl_pipe_path = args
                .windows(2)
                .find(|w| w[0] == "--ctrl-pipe")
                .map(|w| w[1].as_str());

            let decoded = match hex::decode(hex_req)
                .ok()
                .and_then(|bytes| String::from_utf8(bytes).ok())
            {
                Some(s) => s,
                None => {
                    let mut pipe_file =
                        pipe_path.and_then(|p| OpenOptions::new().write(true).open(p).ok());
                    emit_event(
                        &FlashProgressEvent {
                            phase: FlashPhase::Failed,
                            bytes_processed: 0,
                            total_bytes: 0,
                            speed_mbps: 0.0,
                            message: Some("Failed to decode elevated flash payload".to_string()),
                        },
                        &mut pipe_file,
                    );
                    process::exit(2);
                }
            };

            process::exit(run_flash_job(&decoded, pipe_path, ctrl_pipe_path));
        }
        _ => {
            print_usage();
            process::exit(2);
        }
    }
}
