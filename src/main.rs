//! 数统 V3.3 (Aurora) entry point: CLI flags first, then the Tauri app.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
extern "system" {
    fn AttachConsole(process_id: u32) -> i32;
}

fn attach_console() {
    #[cfg(windows)]
    unsafe {
        // ATTACH_PARENT_PROCESS = -1 (0xFFFF_FFFF)
        let _ = AttachConsole(u32::MAX);
    }
}

fn out_line(s: &str) {
    use std::io::Write;
    let mut out = std::io::stdout();
    let _ = writeln!(out, "{}", s);
    let _ = out.flush();
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--version" || a == "-V") {
        attach_console();
        out_line(&format!("数统 V{} ({})", shutong_v3::APP_VERSION, shutong_v3::APP_CODENAME));
        return;
    }
    if args.iter().any(|a| a == "--selftest") {
        attach_console();
        match shutong_v3::selftest::run_selftest() {
            Ok(()) => {
                out_line("SELFTEST OK");
                std::process::exit(0);
            }
            Err(e) => {
                out_line(&format!("SELFTEST FAIL: {}", e));
                std::process::exit(1);
            }
        }
    }
    let guismoke = args.iter().any(|a| a == "--guismoke");
    if guismoke {
        attach_console();
    }
    shutong_v3::run(guismoke);
}
