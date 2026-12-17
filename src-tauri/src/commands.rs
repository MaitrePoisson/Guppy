use crate::bookmarks::Item;
use crate::history::Entry;
use crate::settings::Settings;
use crate::state::AppState;
use serde_json::Value;
use tauri::State;

#[tauri::command]
pub fn settings_get(state: State<AppState>) -> Settings {
    state.settings.get()
}

#[tauri::command]
pub fn settings_set(state: State<AppState>, patch: Value) -> Result<Settings, String> {
    state.settings.set(&patch)
}

#[tauri::command]
pub fn history_list(state: State<AppState>, q: Option<String>) -> Vec<Entry> {
    state.history.list(q.as_deref())
}

#[tauri::command]
pub fn history_remove(state: State<AppState>, id: String) -> bool {
    state.history.remove(&id)
}

#[tauri::command]
pub fn history_clear(state: State<AppState>) {
    state.history.clear();
}

#[tauri::command]
pub fn bookmarks_list(state: State<AppState>) -> Vec<Item> {
    state.bookmarks.list()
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
