mod safety;
mod scanner;

use safety::{validate_remote_path, validate_ssh_host, HARD_EXCLUDES};
use scanner::scan_workspace;
use serde_json::json;
use std::env;
use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    let Some(cmd) = args.first().map(String::as_str) else {
        eprintln!("Usage: hermes-vscode-sync <scan|excludes|validate> [options]");
        return ExitCode::from(2);
    };

    match cmd {
        "excludes" => {
            println!("{}", json!({ "ok": true, "excludes": HARD_EXCLUDES }));
            ExitCode::SUCCESS
        }
        "validate" => {
            let mut host: Option<String> = None;
            let mut remote_path: Option<String> = None;
            let mut i = 1;
            while i < args.len() {
                match args[i].as_str() {
                    "--host" if i + 1 < args.len() => {
                        host = Some(args[i + 1].clone());
                        i += 2;
                    }
                    "--remote-path" if i + 1 < args.len() => {
                        remote_path = Some(args[i + 1].clone());
                        i += 2;
                    }
                    _ => i += 1,
                }
            }
            if let Some(h) = host {
                if let Err(err) = validate_ssh_host(&h) {
                    println!("{}", json!({ "ok": false, "error": err }));
                    return ExitCode::from(1);
                }
            }
            if let Some(p) = remote_path {
                if let Err(err) = validate_remote_path(&p) {
                    println!("{}", json!({ "ok": false, "error": err }));
                    return ExitCode::from(1);
                }
            }
            println!("{}", json!({ "ok": true }));
            ExitCode::SUCCESS
        }
        "scan" => {
            let mut root = PathBuf::from(".");
            let mut include_hash = false;
            let mut i = 1;
            while i < args.len() {
                match args[i].as_str() {
                    "--root" if i + 1 < args.len() => {
                        root = PathBuf::from(&args[i + 1]);
                        i += 2;
                    }
                    "--hash" => {
                        include_hash = true;
                        i += 1;
                    }
                    _ => i += 1,
                }
            }
            match scan_workspace(&root, include_hash) {
                Ok(manifest) => {
                    println!(
                        "{}",
                        serde_json::to_string(&manifest).unwrap_or_else(|_| "{}".to_string())
                    );
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    println!("{}", json!({ "ok": false, "error": err.to_string() }));
                    ExitCode::from(1)
                }
            }
        }
        other => {
            eprintln!("Unknown subcommand: {other}");
            ExitCode::from(2)
        }
    }
}
