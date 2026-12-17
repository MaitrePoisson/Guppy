use crate::bookmarks::Item;
use crate::history::Entry;
use crate::i18n::I18nData;
use crate::settings::Settings;
use crate::state::AppState;
use crate::{nav, tabs};
use serde_json::Value;
use tauri::{AppHandle, Emitter, State, Webview};

#[tauri::command]
pub fn settings_get(state: State<AppState>) -> Settings {
    state.settings.get()
}

#[tauri::command]
pub fn settings_set(app: AppHandle, state: State<AppState>, patch: Value) -> Result<Settings, String> {
    let (settings, changed) = state.set_settings(&patch)?;
    tabs::sync(&app);
    let _ = app.emit("settings:changed", &settings);
    if let Some(data) = changed {
        app.emit("i18n:changed", data).map_err(|e| e.to_string())?;
    }
    Ok(settings)
}

#[tauri::command]
pub fn i18n_get(state: State<AppState>, lang: Option<String>) -> Result<I18nData, String> {
    state.i18n_get(lang.as_deref())
}

#[tauri::command]
pub fn history_list(state: State<AppState>, q: Option<String>) -> Vec<Entry> {
    state.history.list(q.as_deref())
}

#[tauri::command]
pub fn history_remove(app: AppHandle, state: State<AppState>, id: String) -> bool {
    let removed = state.history.remove(&id);
    if removed {
        let _ = app.emit("history:changed", ());
    }
    removed
}

#[tauri::command]
pub fn history_clear(app: AppHandle, state: State<AppState>) {
    state.history.clear();
    let _ = app.emit("history:changed", ());
}

#[tauri::command]
pub async fn history_open(app: AppHandle, state: State<'_, AppState>, webview: Webview, id: String) -> Result<(), String> {
    let entry = state.history.get(&id).ok_or("unknown entry")?;
    let tab = tabs::id_of_label(webview.label()).ok_or("not a tab")?;
    nav::go(&app, tab, &entry.url)
}

#[tauri::command]
pub fn bookmarks_list(state: State<AppState>) -> Vec<Item> {
    state.bookmarks.list()
}

#[tauri::command]
pub fn bookmarks_toggle(state: State<AppState>) -> Result<bool, String> {
    let (url, title) = {
        let list = state.tabs.lock().unwrap_or_else(|e| e.into_inner());
        let tab = list.active().and_then(|id| list.get(id)).ok_or("no active tab")?;
        let shown = tabs::shown_url(&tab.url);
        let title = tabs::display_title(&tab.url, &shown, tab.title.as_deref(), state.language());
        (shown, title)
    };
    state.bookmarks.toggle(&url, Some(&title))
}

#[tauri::command]
pub fn bookmarks_tree(state: State<AppState>) -> Vec<Value> {
    state.bookmarks.tree()
}

#[tauri::command]
pub fn bookmarks_add_folder(state: State<AppState>, title: String, parent_id: Option<String>) -> Result<Item, String> {
    state.bookmarks.add_folder(&title, parent_id.as_deref())
}

#[tauri::command]
pub fn bookmarks_rename(state: State<AppState>, id: String, title: String) -> Result<bool, String> {
    state.bookmarks.rename(&id, &title)
}

#[tauri::command]
pub fn bookmarks_move(state: State<AppState>, id: String, parent_id: Option<String>, index: Option<i64>) -> Result<bool, String> {
    state.bookmarks.move_item(&id, parent_id.as_deref(), index)
}

#[tauri::command]
pub fn bookmarks_remove(state: State<AppState>, id: String) -> Result<bool, String> {
    state.bookmarks.remove(&id)
}

#[tauri::command]
pub fn tabs_list(state: State<AppState>) -> Vec<Value> {
    tabs::states(&state)
}

#[tauri::command]
pub async fn tabs_create(app: AppHandle, url: Option<String>) -> Result<u64, String> {
    tabs::create(&app, url)
}

#[tauri::command]
pub async fn tabs_close(app: AppHandle, id: u64) -> Result<(), String> {
    tabs::close(&app, id)
}

#[tauri::command]
pub async fn tabs_activate(app: AppHandle, id: u64) -> Result<(), String> {
    tabs::activate(&app, id)
}

#[tauri::command]
pub async fn tabs_reopen(app: AppHandle) -> Result<Option<u64>, String> {
    tabs::reopen(&app)
}

#[tauri::command]
pub async fn nav_go(app: AppHandle, id: u64, input: String) -> Result<(), String> {
    nav::go(&app, id, &input)
}

#[tauri::command]
pub async fn nav_action(app: AppHandle, id: u64, name: String) -> Result<(), String> {
    match name.as_str() {
        "reloadHard" | "devtools" => Err(format!("Unknown action: {name}")),
        _ => nav::action(&app, id, &name),
    }
}

#[tauri::command]
pub async fn nav_zoom(app: AppHandle, dir: i32) -> Result<f64, String> {
    nav::zoom(&app, dir)
}

#[tauri::command]
pub async fn nav_open_url(app: AppHandle, webview: Webview, url: String) -> Result<(), String> {
    let id = tabs::id_of_label(webview.label()).ok_or("not a tab")?;
    nav::open_from_page(&app, id, &url)
}

#[tauri::command]
pub fn update_get() -> Value {
    serde_json::json!({ "status": "disabled" })
}

#[tauri::command]
pub fn window_id() -> u64 {
    crate::labels::MAIN_ID
}
