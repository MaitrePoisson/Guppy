#[cfg(feature = "e2e")]
mod e2e;

use std::path::PathBuf;
use tauri::webview::WebviewBuilder;
use tauri::{Manager, LogicalPosition, LogicalSize, WebviewUrl, WindowBuilder};

const WINDOW_WIDTH: f64 = 1200.0;
const WINDOW_HEIGHT: f64 = 800.0;
const UI_HEIGHT: f64 = 112.0;

pub struct ProfileDir(pub PathBuf);

fn profile_dir(app: &tauri::AppHandle) -> tauri::Result<PathBuf> {
    match std::env::var_os("GUPPY_USER_DATA") {
        Some(dir) if !dir.is_empty() => Ok(PathBuf::from(dir)),
        _ => app.path().app_data_dir(),
    }
}

fn open_main_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    let window = WindowBuilder::new(app, "main")
        .title("Guppy")
        .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
        .min_inner_size(480.0, 320.0)
        .build()?;
    let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);
    window.add_child(
        WebviewBuilder::new("ui", WebviewUrl::App("index.html".into())),
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(size.width, UI_HEIGHT.min(size.height)),
    )?;
    Ok(())
}

pub fn run() {
    let builder = tauri::Builder::default().setup(|app| {
        let dir = profile_dir(app.handle())?;
        std::fs::create_dir_all(&dir)?;
        app.manage(ProfileDir(dir));
        open_main_window(app.handle())?;
        Ok(())
    });
    #[cfg(feature = "e2e")]
    let builder = builder.invoke_handler(tauri::generate_handler![e2e::test_state, e2e::test_quit]);
    builder
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Guppy");
}
