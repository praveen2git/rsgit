#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rsgit_daemon::{start_daemon, DaemonConfig};
use std::collections::HashMap;
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{mpsc, Arc};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget};
use tao::window::{Icon, Window, WindowBuilder};
use wry::{WebContext, WebView, WebViewBuilder};

enum UserEvent {
    PickFolder(mpsc::Sender<Option<String>>),
    OpenWindow(String),
}

fn parse_arg(flag: &str) -> Option<String> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == flag {
            return args.next();
        }
    }
    None
}

/// Generate a crisp anti-aliased 64x64 RGBA window icon matching the rsgit mark (#B84414 rounded square + white R).
fn build_app_icon() -> Option<Icon> {
    const SIZE: usize = 64;
    let aa = 24.0_f32 / SIZE as f32;

    let sd_segment = |px: f32, py: f32, ax: f32, ay: f32, bx: f32, by: f32| -> f32 {
        let (pax, pay) = (px - ax, py - ay);
        let (bax, bay) = (bx - ax, by - ay);
        let h = ((pax * bax + pay * bay) / (bax * bax + bay * bay)).clamp(0.0, 1.0);
        (pax - bax * h).hypot(pay - bay * h)
    };

    let sd_right_semicircle = |px: f32, py: f32, cx: f32, cy: f32, r: f32| -> f32 {
        let (dx, dy) = (px - cx, py - cy);
        if dx >= 0.0 {
            (dx.hypot(dy) - r).abs()
        } else {
            dx.hypot(dy - r).min(dx.hypot(dy + r))
        }
    };

    let mut rgba = vec![0u8; SIZE * SIZE * 4];
    for y in 0..SIZE {
        for x in 0..SIZE {
            let px = (x as f32 + 0.5) * 24.0 / SIZE as f32;
            let py = (y as f32 + 0.5) * 24.0 / SIZE as f32;

            let qx = (px - 12.0).abs() - 10.0 + 5.0;
            let qy = (py - 12.0).abs() - 10.0 + 5.0;
            let d_box = qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - 5.0;
            let alpha_box = (0.5 - d_box / aa).clamp(0.0, 1.0);
            if alpha_box <= 0.0 {
                continue;
            }

            let d_r = sd_segment(px, py, 8.25, 7.0, 8.25, 17.0)
                .min(sd_segment(px, py, 8.25, 7.0, 12.5, 7.0))
                .min(sd_right_semicircle(px, py, 12.5, 9.85, 2.85))
                .min(sd_segment(px, py, 8.25, 12.7, 12.5, 12.7))
                .min(sd_segment(px, py, 12.25, 12.7, 15.75, 17.0))
                - 1.2;
            let cov_r = (0.5 - d_r / aa).clamp(0.0, 1.0);

            let idx = (y * SIZE + x) * 4;
            rgba[idx] = (184.0 * (1.0 - cov_r) + 255.0 * cov_r).round() as u8;
            rgba[idx + 1] = (68.0 * (1.0 - cov_r) + 255.0 * cov_r).round() as u8;
            rgba[idx + 2] = (20.0 * (1.0 - cov_r) + 255.0 * cov_r).round() as u8;
            rgba[idx + 3] = (255.0 * alpha_box).round() as u8;
        }
    }
    Icon::from_rgba(rgba, SIZE as u32, SIZE as u32).ok()
}

fn preferred_desktop_port() -> u16 {
    const DEFAULT_DESKTOP_PORT: u16 = 57831;
    if TcpListener::bind(("127.0.0.1", DEFAULT_DESKTOP_PORT)).is_ok() {
        DEFAULT_DESKTOP_PORT
    } else {
        0
    }
}

fn portable_webview_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    if dir.join("rsgit.portable").is_file()
        || dir.join("data").is_dir()
    {
        let web_dir = dir.join("data").join("webview");
        let _ = std::fs::create_dir_all(&web_dir);
        Some(web_dir)
    } else {
        None
    }
}

/// Opens one app window. A new-window request for `app_origin` opens another native window;
/// any other http(s) URL goes to the system browser.
fn open_app_window(
    target: &EventLoopWindowTarget<UserEvent>,
    web_context: &mut WebContext,
    proxy: EventLoopProxy<UserEvent>,
    app_origin: String,
    url: &str,
    title: &str,
    maximized: bool,
) -> Result<(WebView, Window), Box<dyn std::error::Error>> {
    let window = WindowBuilder::new()
        .with_title(title)
        .with_inner_size(LogicalSize::new(1380.0, 860.0))
        .with_min_inner_size(LogicalSize::new(960.0, 620.0))
        .with_maximized(maximized)
        .with_window_icon(build_app_icon())
        .build(target)?;
    let builder = WebViewBuilder::with_web_context(web_context)
        .with_url(url)
        .with_new_window_req_handler(move |req_url| {
            if req_url.starts_with(&app_origin) {
                let _ = proxy.send_event(UserEvent::OpenWindow(req_url));
            } else if req_url.starts_with("https://") || req_url.starts_with("http://") {
                let _ = open::that(&req_url);
            }
            false
        });
    let webview = builder.build(&window)?;
    Ok((webview, window))
}

fn main() {
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let picker_proxy = proxy.clone();
    let folder_picker = Arc::new(move || {
        let (tx, rx) = mpsc::channel();
        if picker_proxy.send_event(UserEvent::PickFolder(tx)).is_err() {
            return None;
        }
        rx.recv().ok().flatten()
    });

    let config = DaemonConfig {
        port: parse_arg("--port")
            .and_then(|s| s.parse().ok())
            .unwrap_or_else(preferred_desktop_port),
        db_path: parse_arg("--db").map(PathBuf::from),
        ui_dir: parse_arg("--ui-dir").map(PathBuf::from),
        seed_demo: std::env::args().any(|a| a == "--seed"),
        folder_picker: Some(folder_picker),
    };

    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("Failed to create Tokio runtime");

    let started = rt
        .block_on(start_daemon(config))
        .expect("Failed to start embedded RSGit engine");
    let app_url = started.url.clone();

    rt.spawn(async move {
        let _ = started.serve().await;
    });

    // "http://127.0.0.1:PORT/": the trailing slash keeps other ports from matching.
    let app_origin = app_url.split('#').next().unwrap_or(&app_url).to_string();
    let title = format!("RSGit - {}", env!("CARGO_PKG_VERSION"));
    let mut web_context = WebContext::new(portable_webview_dir());
    let main_window = open_app_window(
        &event_loop,
        &mut web_context,
        proxy.clone(),
        app_origin.clone(),
        &app_url,
        &title,
        false,
    )
    .expect("Failed to create RSGit desktop window");
    // Each value drops its webview before its window.
    let mut windows = HashMap::from([(main_window.1.id(), main_window)]);

    event_loop.run(move |event, target, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                window_id,
                event: WindowEvent::CloseRequested,
                ..
            } => {
                windows.remove(&window_id);
                if windows.is_empty() {
                    *control_flow = ControlFlow::Exit;
                }
            }
            Event::UserEvent(UserEvent::OpenWindow(url)) => {
                let maximized = windows.values().any(|(_, w)| w.is_focused() && w.is_maximized());
                match open_app_window(
                    target,
                    &mut web_context,
                    proxy.clone(),
                    app_origin.clone(),
                    &url,
                    &format!("{title} (Log)"),
                    maximized,
                ) {
                    Ok(opened) => {
                        windows.insert(opened.1.id(), opened);
                    }
                    Err(err) => eprintln!("Failed to open Log window: {err}"),
                }
            }
            Event::UserEvent(UserEvent::PickFolder(reply_tx)) => {
                let mut dialog = rfd::FileDialog::new().set_title("Select Git Repository Folder");
                let parent = windows.values().find(|(_, w)| w.is_focused()).or(windows.values().next());
                if let Some((_, window)) = parent {
                    dialog = dialog.set_parent(window);
                }
                let picked = dialog.pick_folder().map(|p| p.to_string_lossy().into_owned());
                let _ = reply_tx.send(picked);
            }
            _ => {}
        }
    });
}
