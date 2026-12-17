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
