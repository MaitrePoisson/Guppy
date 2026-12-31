// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::state::AppState;
use crate::{tabs, webview2};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, WebviewUrl, WindowBuilder};
const MAIN_WINDOW: &str = "main";
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEINPUT, MOUSE_EVENT_FLAGS, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CONTROL, VK_F5, VK_MENU, VK_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{ChildWindowFromPointEx, GetForegroundWindow, GetWindowThreadProcessId, SetCursorPos, SetForegroundWindow, CWP_SKIPINVISIBLE};

static LOG: Mutex<Vec<Value>> = Mutex::new(Vec::new());

pub fn note(kind: &str, event: Value) {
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
            if let Some(window) = app.get_window(MAIN_WINDOW) {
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

fn frame(app: &AppHandle, label: Option<&str>) -> Result<tauri::Window, String> {
    app.get_window(label.unwrap_or(MAIN_WINDOW)).ok_or_else(|| "no such window".to_string())
}

#[tauri::command]
pub async fn test_foreground(app: AppHandle, label: Option<String>) -> Result<bool, String> {
    let window = frame(&app, label.as_deref())?;
    let hwnd = HWND(window.hwnd().map_err(|e| e.to_string())?.0);
    let mut front = 0;
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut front)) };
    if front != std::process::id() {
        send(&[key_input(VK_MENU, false), key_input(VK_MENU, true)])?;
    }
    Ok(unsafe { SetForegroundWindow(hwnd) }.as_bool())
}

#[tauri::command]
pub async fn test_focus(app: AppHandle, label: String) -> Result<(), String> {
    app.get_webview(&label).ok_or("no such webview")?.set_focus().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn test_hit(app: AppHandle, x: f64, y: f64, window: Option<String>) -> Result<Option<String>, String> {
    let window = frame(&app, window.as_deref())?;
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
pub async fn test_click(app: AppHandle, x: f64, y: f64, window: Option<String>) -> Result<(), String> {
    let window = frame(&app, window.as_deref())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let origin = window.inner_position().map_err(|e| e.to_string())?;
    unsafe { SetCursorPos(origin.x + (x * scale) as i32, origin.y + (y * scale) as i32) }.map_err(|e| e.to_string())?;
    let button = |flags: MOUSE_EVENT_FLAGS| INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } };
    send(&[button(MOUSEEVENTF_LEFTDOWN), button(MOUSEEVENTF_LEFTUP)])
}

#[tauri::command]
pub async fn test_drag(app: AppHandle, from: (f64, f64), to: (f64, f64), steps: u32, window: Option<String>) -> Result<(), String> {
    let window = frame(&app, window.as_deref())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let origin = window.inner_position().map_err(|e| e.to_string())?;
    let at = |x: f64, y: f64| unsafe { SetCursorPos(origin.x + (x * scale) as i32, origin.y + (y * scale) as i32) }.map_err(|e| e.to_string());
    let button = |flags: MOUSE_EVENT_FLAGS| INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } };
    at(from.0, from.1)?;
    std::thread::sleep(std::time::Duration::from_millis(60));
    send(&[button(MOUSEEVENTF_LEFTDOWN)])?;
    for step in 1..=steps.max(1) {
        let k = f64::from(step) / f64::from(steps.max(1));
        at(from.0 + (to.0 - from.0) * k, from.1 + (to.1 - from.1) * k)?;
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    send(&[button(MOUSEEVENTF_LEFTUP)])
}

#[tauri::command]
pub async fn test_has_focus(app: AppHandle, label: String) -> Result<Option<bool>, String> {
    Ok(webview2::has_focus(&app.get_webview(&label).ok_or("no such webview")?))
}

#[tauri::command]
pub async fn test_spike_webview(app: AppHandle, label: String, url: String, x: f64, y: f64, width: f64, height: f64, window: Option<String>) -> Result<(), String> {
    let window = frame(&app, window.as_deref())?;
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
pub async fn test_clip_toast(app: AppHandle, window: u64, kind: String) -> Result<(), String> {
    use crate::clip::Toast;
    let toast = [Toast::Copied, Toast::Pinned, Toast::Cut, Toast::Empty, Toast::Failed, Toast::NoVideo, Toast::NoQr].into_iter().find(|t| crate::clip::toast::fragment(*t) == kind).ok_or("unknown toast")?;
    crate::clip::toast::show(&app, window, toast)
}

#[tauri::command]
pub async fn test_clip_panel(app: AppHandle, window: u64, open: bool) -> Result<(), String> {
    if open {
        return crate::clip::panel::open(&app, window);
    }
    crate::clip::panel::close(&app, window);
    Ok(())
}

#[tauri::command]
pub async fn test_devtools(app: AppHandle, window: u64, open: bool, dock: Option<String>, size: Option<f64>) -> Result<Value, String> {
    if let Some(dock) = dock.as_deref().and_then(crate::devtools::model::Dock::parse) {
        let private = app.state::<AppState>().windows().is_private(window);
        app.state::<AppState>().inspectors.with(window, private, |i| {
            i.dock = dock;
            if let Some(size) = size {
                i.sizes.set(dock, size);
            }
        });
    }
    if open {
        crate::devtools::open(&app, window)?;
    } else {
        crate::devtools::close(&app, window);
    }
    tabs::sync(&app, window);
    Ok(crate::devtools::state(&app, window))
}

#[tauri::command]
pub async fn test_devtools_stats(app: AppHandle, window: u64) -> Result<Value, String> {
    let (_, page) = tabs::areas_full(&app, window).ok_or("no such window")?;
    let scale = app.get_window(&crate::labels::win(window)).and_then(|w| w.scale_factor().ok()).unwrap_or(1.0);
    let mut labels: Vec<String> = app.state::<AppState>().windows().ids(window).into_iter().map(tabs::tab_label).collect();
    labels.push(crate::labels::devtools(window));
    labels.push(crate::labels::split(window));
    let rects: Vec<Value> = labels
        .iter()
        .filter_map(|label| {
            let webview = app.get_webview(label)?;
            if is_visible(&webview) != Some(true) {
                return None;
            }
            let position = webview.position().ok()?.to_logical::<f64>(scale);
            let size = webview.size().ok()?.to_logical::<f64>(scale);
            Some(json!({ "label": label, "x": position.x, "y": position.y, "width": size.width, "height": size.height }))
        })
        .collect();
    Ok(json!({ "page": { "x": page.x, "y": page.y, "width": page.width, "height": page.height }, "rects": rects, "dock": crate::devtools::state(&app, window)["dock"], "inspector": crate::devtools::stats(&app, window) }))
}

#[tauri::command]
pub async fn test_sleep_tab(app: AppHandle, id: u64) -> usize {
    tabs::exclusive(|| crate::discard::put_to_sleep(&app, &[id]))
}

#[tauri::command]
pub async fn test_reparent(app: AppHandle, label: String, window: String) -> Result<(), String> {
    let target = match app.get_window(&window) {
        Some(existing) => existing,
        None => {
            let built = WindowBuilder::new(&app, window).inner_size(900.0, 600.0).build().map_err(|e| e.to_string())?;
            tauri::async_runtime::spawn_blocking(|| std::thread::sleep(std::time::Duration::from_millis(500))).await.map_err(|e| e.to_string())?;
            built
        }
    };
    let webview = app.get_webview(&label).ok_or("no such webview")?;
    webview.reparent(&target).map_err(|e| e.to_string())?;
    webview.set_position(LogicalPosition::new(0.0, 0.0)).map_err(|e| e.to_string())?;
    webview.set_size(LogicalSize::new(600.0, 400.0)).map_err(|e| e.to_string())?;
    webview.show().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn test_watch(app: AppHandle, id: u64, what: String) -> Result<(), String> {
    let webview = app.get_webview(&tabs::tab_label(id)).ok_or("no such tab")?;
    match what.as_str() {
        "accelerators" => webview2::watch_accelerators(&webview, |chord| {
            note("accelerator", json!(chord));
            matches!(chord, "ctrl+t" | "f5" | "ctrl+shift+t")
        }),
        "fullscreen" => {
            webview2::watch_fullscreen(&webview, |on| note("fullscreen", json!(on)));
        }
        other => return Err(format!("unknown watch: {other}")),
    }
    Ok(())
}

const CDP_EVENTS: [&str; 6] = [
    "Network.requestWillBeSent",
    "Network.responseReceived",
    "Network.loadingFinished",
    "Network.loadingFailed",
    "Runtime.consoleAPICalled",
    "Runtime.exceptionThrown",
];

static CDP_LOG: Mutex<Vec<Value>> = Mutex::new(Vec::new());

#[tauri::command]
pub async fn test_cdp_probe(app: AppHandle, id: u64, action: String, method: Option<String>, params: Option<String>) -> Result<Value, String> {
    let webview = app.get_webview(&tabs::tab_label(id)).ok_or("no such tab")?;
    let log = || CDP_LOG.lock().unwrap_or_else(|e| e.into_inner());
    match action.as_str() {
        "subscribe" => webview2::subscribe(&webview, id, &CDP_EVENTS, |name, json| {
            let event = serde_json::from_str(&json).unwrap_or(Value::Null);
            let mut log = CDP_LOG.lock().unwrap_or_else(|e| e.into_inner());
            if log.len() < 400 {
                log.push(json!({"name": name, "event": event}));
            }
        }),
        "unsubscribe" => webview2::unsubscribe(&webview, id),
        "reset" => log().clear(),
        "call" => {
            let method = method.ok_or("missing method")?;
            let answer = webview2::call(&webview, &method, params.as_deref().unwrap_or("{}"), std::time::Duration::from_secs(5))?;
            return Ok(serde_json::from_str(&answer).unwrap_or(Value::Null));
        }
        "events" => return Ok(Value::Array(log().clone())),
        other => return Err(format!("unknown action: {other}")),
    }
    Ok(json!({"subscriptions": webview2::subscriptions(&webview, id), "received": log().len()}))
}

#[tauri::command]
pub fn test_shortcut(app: AppHandle, chord: String, window: Option<u64>) -> bool {
    crate::shortcuts::dispatch(&app, window.unwrap_or_else(|| tabs::window_for(&app, None)), &chord)
}

#[tauri::command]
pub fn test_menu(app: AppHandle) -> Value {
    let state = app.state::<AppState>();
    serde_json::to_value(crate::shortcuts::menu_entries(state.language(), state.settings.get().bookmarks_bar)).unwrap_or_default()
}

#[tauri::command]
pub async fn test_menu_pick(app: AppHandle, id: String, window: Option<u64>) -> bool {
    crate::app_menu::run(&app, window.unwrap_or_else(|| tabs::window_for(&app, None)), &id, None).is_ok()
}

#[tauri::command]
pub fn test_menu_close(app: AppHandle, window: Option<u64>) {
    crate::app_menu::close(&app, window.unwrap_or_else(|| tabs::window_for(&app, None)));
}

#[tauri::command]
pub fn test_menu_is_open(app: AppHandle, window: Option<u64>) -> bool {
    app.state::<AppState>().app_menu.is_open(window.unwrap_or_else(|| tabs::window_for(&app, None)))
}

#[tauri::command]
pub fn test_context_menu() -> Value {
    crate::context_menu::take()
}

#[tauri::command]
pub fn test_context_pick(app: AppHandle, id: String) -> bool {
    crate::context_menu::on_menu(&app, &id)
}

#[tauri::command]
pub fn test_downloads(app: AppHandle) -> Value {
    serde_json::to_value(app.state::<AppState>().downloads.list()).unwrap_or_default()
}

#[tauri::command]
pub async fn test_download_act(app: AppHandle, id: String, action: String) -> Result<bool, String> {
    let action = match action.as_str() {
        "pause" => crate::downloads::Action::Pause,
        "resume" => crate::downloads::Action::Resume,
        "cancel" => crate::downloads::Action::Cancel,
        other => return Err(format!("unknown action: {other}")),
    };
    Ok(crate::downloads::act(&app, &id, action))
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

#[tauri::command]
pub fn test_update_event(app: AppHandle, name: String, arg: Option<Value>) -> Result<(), String> {
    use crate::updater::Event;
    let arg = arg.unwrap_or(Value::Null);
    let version = arg["version"].as_str().map(str::to_string);
    let state = app.state::<AppState>();
    let mut updater = state.updater();
    match name.as_str() {
        "checking-for-update" => {
            updater.begin_check();
        }
        "update-available" => updater.event(Event::Available(version)),
        "update-not-available" => updater.event(Event::NotAvailable),
        "download-progress" => updater.event(Event::Progress(arg["percent"].as_f64().unwrap_or(0.0))),
        "update-downloaded" => updater.event(Event::Downloaded(version)),
        "error" => updater.finish_check(Err(failure_of(arg["kind"].as_str(), arg["message"].as_str().unwrap_or("error"))), crate::updater::now_ms()),
        other => return Err(format!("unknown update event: {other}")),
    }
    Ok(())
}

fn failure_of(kind: Option<&str>, message: &str) -> crate::updater::Failure {
    use crate::updater::Failure;
    match kind {
        Some("offline") => Failure::Offline,
        Some("timeout") => Failure::Timeout,
        Some("server") => Failure::Server,
        Some("no_release") => Failure::NoRelease,
        Some("signature") => Failure::Signature,
        Some("interrupted") => Failure::Interrupted,
        Some("install") => Failure::Install(message.to_string()),
        _ => Failure::Other(message.to_string()),
    }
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
pub async fn test_state(app: AppHandle, window: Option<String>) -> Value {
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
    let main = frame(&app, window.as_deref()).ok();
    let size = main.as_ref().and_then(|w| w.inner_size().ok());
    let scale = main.as_ref().and_then(|w| w.scale_factor().ok());
    json!({
        "webviews": webviews,
        "windows": windows,
        "mainSize": size.map(|s| json!({ "width": s.width, "height": s.height })),
        "title": main.as_ref().and_then(|w| w.title().ok()),
        "fullscreen": main.as_ref().and_then(|w| w.is_fullscreen().ok()),
        "scale": scale,
        "syncs": crate::tabs::SYNC_PASSES.load(std::sync::atomic::Ordering::Relaxed),
        "private": main.as_ref().and_then(|w| crate::labels::window_number(w.label())).is_some_and(|id| app.state::<AppState>().windows().is_private(id)),
        "outer": main.as_ref().and_then(|w| Some(json!({ "x": w.outer_position().ok()?.x, "y": w.outer_position().ok()?.y, "width": w.outer_size().ok()?.width, "height": w.outer_size().ok()?.height }))),
        "work": main.as_ref().and_then(|w| w.current_monitor().ok()?).map(|m| json!({ "x": m.work_area().position.x, "y": m.work_area().position.y, "width": m.work_area().size.width, "height": m.work_area().size.height })),
    })
}

#[tauri::command]
pub fn test_window(app: AppHandle, action: String, width: Option<f64>, height: Option<f64>, window: Option<String>) -> Result<(), String> {
    let window = frame(&app, window.as_deref())?;
    let done = match action.as_str() {
        "size" => window.set_size(tauri::LogicalSize::new(width.unwrap_or(900.0), height.unwrap_or(600.0))),
        "close" => window.close(),
        "maximize" => window.maximize(),
        "unmaximize" => window.unmaximize(),
        "fullscreen" => window.set_fullscreen(true),
        "windowed" => window.set_fullscreen(false),
        "page-fullscreen" | "page-windowed" => {
            let owner = crate::labels::window_number(window.label()).ok_or("no window number")?;
            let tab = app.state::<AppState>().windows().active(owner).ok_or("no active tab")?;
            tabs::set_html_fullscreen(&app, tab, action == "page-fullscreen");
            Ok(())
        }
        other => return Err(format!("unknown action: {other}")),
    };
    done.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn test_private_window(app: AppHandle) -> Result<u64, String> {
    crate::windows::create_private(&app, None)
}

#[tauri::command]
pub fn test_adblock(app: AppHandle, id: u64) -> Value {
    let state = app.state::<AppState>();
    let settings = state.adblock_state();
    json!({"count": state.adblock.count(id), "enabled": settings["enabled"], "allowlist": settings["allowlist"]})
}

#[tauri::command]
pub fn test_permission_list(app: AppHandle) -> Vec<Value> {
    let pending = app.state::<AppState>().prompts().pending();
    pending.into_iter().map(|(p, active)| json!({"id": p.id, "window": p.window, "tab": p.tab, "host": p.host, "kind": p.kind.key(), "active": active})).collect()
}

#[tauri::command]
pub fn test_permission_answer(app: AppHandle, id: u64, answer: String) -> Result<(), String> {
    let answer = crate::permissions::Answer::from_key(&answer).ok_or("unknown answer")?;
    if crate::prompt::answer(&app, id, answer) {
        Ok(())
    } else {
        Err(format!("no such prompt: {id}"))
    }
}

#[tauri::command]
pub fn test_close_window(app: AppHandle, label: String) -> Result<(), String> {
    app.get_window(&label).ok_or("no such window")?.close().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn test_quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub async fn test_nav(app: AppHandle, id: u64, name: String) -> Result<(), String> {
    crate::nav::action(&app, id, &name)
}

#[tauri::command]
pub fn test_reader_has(app: AppHandle, id: u64) -> bool {
    app.state::<crate::state::AppState>().reader.get(id).is_some()
}

#[tauri::command]
pub fn test_reader_set(app: AppHandle, id: u64, article: Option<Value>) -> Result<(), String> {
    let reader = &app.state::<crate::state::AppState>().reader;
    match article {
        Some(raw) => reader.set(id, serde_json::from_value(raw).map_err(|e| e.to_string())?),
        None => reader.forget(id),
    }
    Ok(())
}
