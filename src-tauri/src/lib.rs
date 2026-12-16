use tauri::{LogicalPosition, LogicalSize, WebviewUrl, WindowBuilder};
use tauri::webview::WebviewBuilder;

const WINDOW_WIDTH: f64 = 1200.0;
const WINDOW_HEIGHT: f64 = 800.0;
const UI_HEIGHT: f64 = 112.0;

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
    tauri::Builder::default()
        .setup(|app| {
            open_main_window(app.handle())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Guppy");
}
