use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

#[tauri::command]
pub fn test_state(app: AppHandle) -> Value {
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
            })
        })
        .collect();
    webviews.sort_by(|a, b| a["label"].as_str().cmp(&b["label"].as_str()));
    let mut windows: Vec<String> = app.webview_windows().into_keys().collect();
    windows.extend(app.windows().into_keys());
    windows.sort();
    windows.dedup();
    json!({ "webviews": webviews, "windows": windows })
}

#[tauri::command]
pub fn test_quit(app: AppHandle) {
    app.exit(0);
}
