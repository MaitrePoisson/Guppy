use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

fn is_visible(webview: &tauri::Webview) -> Option<bool> {
    let (sender, receiver) = std::sync::mpsc::channel();
    webview
        .with_webview(move |platform| {
            let mut visible = Default::default();
            let read = unsafe { platform.controller().IsVisible(&mut visible) };
            let _ = sender.send(read.ok().map(|_| visible.as_bool()));
        })
        .ok()?;
    receiver.recv_timeout(std::time::Duration::from_secs(5)).ok().flatten()
}

#[tauri::command]
pub async fn test_state(app: AppHandle) -> Value {
    let mut webviews: Vec<Value> = app
        .webviews()
        .into_iter()
        .map(|(label, webview)| {
            let position = webview.position().ok();
            let size = webview.size().ok();
            json!({
                "label": label,
                "url": webview.url().map(|u| u.to_string()).unwrap_or_default(),
                "x": position.map(|p| p.x),
                "y": position.map(|p| p.y),
                "width": size.map(|s| s.width),
                "height": size.map(|s| s.height),
                "visible": is_visible(&webview),
            })
        })
        .collect();
    webviews.sort_by(|a, b| a["label"].as_str().cmp(&b["label"].as_str()));
    let mut windows: Vec<String> = app.webview_windows().into_keys().collect();
    windows.extend(app.windows().into_keys());
    windows.sort();
    windows.dedup();
    let main = app.get_window("main");
    let size = main.as_ref().and_then(|w| w.inner_size().ok());
    let scale = main.as_ref().and_then(|w| w.scale_factor().ok());
    json!({
        "webviews": webviews,
        "windows": windows,
        "mainSize": size.map(|s| json!({ "width": s.width, "height": s.height })),
        "scale": scale,
    })
}

#[tauri::command]
pub fn test_window(app: AppHandle, action: String, width: Option<f64>, height: Option<f64>) -> Result<(), String> {
    let window = app.get_window("main").ok_or("no main window")?;
    let done = match action.as_str() {
        "size" => window.set_size(tauri::LogicalSize::new(width.unwrap_or(900.0), height.unwrap_or(600.0))),
        "maximize" => window.maximize(),
        "unmaximize" => window.unmaximize(),
        "fullscreen" => window.set_fullscreen(true),
        "windowed" => window.set_fullscreen(false),
        other => return Err(format!("unknown action: {other}")),
    };
    done.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn test_quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub async fn test_nav(app: AppHandle, id: u64, name: String) -> Result<(), String> {
    crate::nav::action(&app, id, &name)
}
