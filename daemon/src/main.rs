use rsgit_daemon::{start_daemon, DaemonConfig};
use std::path::PathBuf;

fn parse_arg(flag: &str) -> Option<String> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == flag {
            return args.next();
        }
    }
    None
}

#[tokio::main]
async fn main() {
    let config = DaemonConfig {
        port: parse_arg("--port").and_then(|s| s.parse().ok()).unwrap_or(0),
        db_path: parse_arg("--db").map(PathBuf::from),
        ui_dir: parse_arg("--ui-dir").map(PathBuf::from),
        seed_demo: std::env::args().any(|a| a == "--seed"),
        folder_picker: None,
    };

    let started = start_daemon(config)
        .await
        .expect("Failed to start rsgit daemon");

    println!("rsgit daemon listening on 127.0.0.1:{}", started.port);
    println!("Open in browser: {}", started.url);

    started.serve().await.expect("axum server error");
}
