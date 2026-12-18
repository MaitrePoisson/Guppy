use crate::state::AppState;
use crate::{tabs, webview2};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, WebviewUrl, WindowBuilder};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CONTROL, VK_F5, VK_MENU, VK_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{ChildWindowFromPointEx, EndMenu, SetForegroundWindow, CWP_SKIPINVISIBLE};

static LOG: Mutex<Vec<Value>> = Mutex::new(Vec::new());

fn note(kind: &str, event: Value) {
    LOG.lock().unwrap_or_else(|e| e.into_inner()).push(json!({"kind": kind, "event": event}));
}

pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    if let Some(mode) = std::env::var_os("GUPPY_SPIKE_MENU") {
        let item = |id: &str, accelerator: &str| MenuItemBuilder::with_id(id, id).accelerator(accelerator).build(app);
        let submenu = SubmenuBuilder::new(app, "Spike")
            .item(&item("ctrl-t", "CmdOrCtrl+T")?)
            .item(&item("f5", "F5")?)
            .item(&item("ctrl-shift-t", "CmdOrCtrl+Shift+T")?)
            .build()?;
        app.set_menu(MenuBuilder::new(app).item(&submenu).build()?)?;
        app.on_menu_event(|_, event| note("menu", json!(event.id().as_ref())));
        if mode == "hidden" {
            if let Some(window) = app.get_window(tabs::MAIN_WINDOW) {
                window.hide_menu()?;
            }
        }
    }
    Ok(())
}

fn key_input(key: VIRTUAL_KEY, up: bool) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: key, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) }, time: 0, dwExtraInfo: 0 },
        },
    }
}

fn send(inputs: &[INPUT]) -> Result<(), String> {
    let sent = unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
    if sent as usize == inputs.len() { Ok(()) } else { Err(format!("SendInput blocked ({sent} of {} sent): the desktop is not interactive", inputs.len())) }
}

fn parse_keys(chord: &str) -> Result<Vec<VIRTUAL_KEY>, String> {
    chord
        .split('+')
        .map(|part| match part.to_ascii_lowercase().as_str() {
            "ctrl" => Ok(VK_CONTROL),
            "shift" => Ok(VK_SHIFT),
            "f5" => Ok(VK_F5),
            single if single.len() == 1 && single.as_bytes()[0].is_ascii_alphanumeric() => Ok(VIRTUAL_KEY(single.to_ascii_uppercase().as_bytes()[0] as u16)),
            other => Err(format!("unknown key: {other}")),
        })
        .collect()
}

#[tauri::command]
pub async fn test_keys(chord: String) -> Result<(), String> {
    let keys = parse_keys(&chord)?;
    let mut inputs: Vec<INPUT> = keys.iter().map(|k| key_input(*k, false)).collect();
    inputs.extend(keys.iter().rev().map(|k| key_input(*k, true)));
    send(&inputs)
}

#[tauri::command]
pub async fn test_foreground(app: AppHandle, label: Option<String>) -> Result<bool, String> {
    let window = app.get_window(label.as_deref().unwrap_or(tabs::MAIN_WINDOW)).ok_or("no such window")?;
    let hwnd = HWND(window.hwnd().map_err(|e| e.to_string())?.0);
    send(&[key_input(VK_MENU, false), key_input(VK_MENU, true)])?;
    Ok(unsafe { SetForegroundWindow(hwnd) }.as_bool())
}

#[tauri::command]
pub async fn test_focus(app: AppHandle, label: String) -> Result<(), String> {
    app.get_webview(&label).ok_or("no such webview")?.set_focus().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn test_hit(app: AppHandle, x: f64, y: f64) -> Result<Option<String>, String> {
    let window = app.get_window(tabs::MAIN_WINDOW).ok_or("no main window")?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let parent = HWND(window.hwnd().map_err(|e| e.to_string())?.0);
    let hit = unsafe { ChildWindowFromPointEx(parent, POINT { x: (x * scale) as i32, y: (y * scale) as i32 }, CWP_SKIPINVISIBLE) };
    for (label, webview) in app.webviews() {
        if webview2::container(&webview).is_some_and(|c| c == hit.0 as isize) {
            return Ok(Some(label));
        }
    }
    Ok(None)
}

#[tauri::command]
pub async fn test_has_focus(app: AppHandle, label: String) -> Result<Option<bool>, String> {
    Ok(webview2::has_focus(&app.get_webview(&label).ok_or("no such webview")?))
}

#[tauri::command]
pub async fn test_spike_webview(app: AppHandle, label: String, url: String, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    let window = app.get_window(tabs::MAIN_WINDOW).ok_or("no main window")?;
    let target = url.parse().map_err(|e| format!("invalid url: {e}"))?;
    window
        .add_child(WebviewBuilder::new(label, WebviewUrl::External(target)), LogicalPosition::new(x, y), LogicalSize::new(width, height))
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn test_raise(app: AppHandle, label: String) -> Result<Option<bool>, String> {
    Ok(webview2::raise(&app.get_webview(&label).ok_or("no such webview")?))
}

#[tauri::command]
pub async fn test_reparent(app: AppHandle, label: String, window: String) -> Result<(), String> {
    let target = match app.get_window(&window) {
        Some(existing) => existing,
        None => WindowBuilder::new(&app, window).inner_size(900.0, 600.0).build().map_err(|e| e.to_string())?,
    };
    let webview = app.get_webview(&label).ok_or("no such webview")?;
    webview.reparent(&target).map_err(|e| e.to_string())?;
    webview.set_position(LogicalPosition::new(0.0, 0.0)).map_err(|e| e.to_string())?;
    webview.set_size(LogicalSize::new(600.0, 400.0)).map_err(|e| e.to_string())?;
    webview.show().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn test_watch(app: AppHandle, id: u64, what: String, folder: Option<String>) -> Result<(), String> {
    let webview = app.get_webview(&tabs::tab_label(id)).ok_or("no such tab")?;
    match what.as_str() {
        "downloads" => {
            let folder = PathBuf::from(folder.ok_or("missing folder")?);
            webview2::watch_downloads(
                &webview,
                move |url| folder.join(url.rsplit('/').next().unwrap_or("download.bin")),
                |event| note("download", event),
            )?;
        }
        "accelerators" => webview2::watch_accelerators(&webview, |chord| {
            note("accelerator", json!(chord));
            matches!(chord, "ctrl+t" | "f5" | "ctrl+shift+t")
        }),
        "auth" => webview2::watch_auth(&webview, |event| note("auth", event)),
        "fullscreen" => {
            let window = app.get_window(tabs::MAIN_WINDOW).ok_or("no main window")?;
            webview2::watch_fullscreen(&webview, move |on| {
                note("fullscreen", json!(on));
                let _ = window.set_fullscreen(on);
            });
        }
        other => return Err(format!("unknown watch: {other}")),
    }
    Ok(())
}

#[tauri::command]
pub fn test_shortcut(app: AppHandle, chord: String) -> bool {
    crate::shortcuts::dispatch(&app, &chord)
}

#[tauri::command]
pub fn test_menu(app: AppHandle) -> Value {
    let state = app.state::<AppState>();
    serde_json::to_value(crate::shortcuts::menu_entries(state.language(), state.settings.get().bookmarks_bar)).unwrap_or_default()
}

#[tauri::command]
pub fn test_menu_pick(app: AppHandle, id: String) -> bool {
    crate::shortcuts::on_menu(&app, &id)
}

#[tauri::command]
pub fn test_menu_close(app: AppHandle) {
    let _ = app.run_on_main_thread(|| unsafe {
        let _ = EndMenu();
    });
}

#[tauri::command]
pub async fn test_download(app: AppHandle, id: u64, download: u64, action: String) -> Result<Option<bool>, String> {
    let webview = app.get_webview(&tabs::tab_label(id)).ok_or("no such tab")?;
    let action = match action.as_str() {
        "cancel" => "cancel",
        "pause" => "pause",
        "resume" => "resume",
        other => return Err(format!("unknown action: {other}")),
    };
    Ok(webview2::control_download(&webview, download, action))
}

#[tauri::command]
pub async fn test_auth_answer(app: AppHandle, id: u64, challenge: u64, user: Option<String>, password: Option<String>) -> Result<Option<bool>, String> {
    let webview = app.get_webview(&tabs::tab_label(id)).ok_or("no such tab")?;
    Ok(webview2::answer_auth(&webview, challenge, user.zip(password)))
}

#[tauri::command]
pub fn test_log(kind: String, clear: Option<bool>) -> Vec<Value> {
    let mut log = LOG.lock().unwrap_or_else(|e| e.into_inner());
    let found = log.iter().filter(|entry| entry["kind"] == kind.as_str()).map(|entry| entry["event"].clone()).collect();
    if clear.unwrap_or(false) {
        log.retain(|entry| entry["kind"] != kind.as_str());
    }
    found
}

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
                "lockDown": crate::webview2::lock_down_state(&webview),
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
        "title": main.as_ref().and_then(|w| w.title().ok()),
        "fullscreen": main.as_ref().and_then(|w| w.is_fullscreen().ok()),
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
