// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::fullscreen::{HTML_FULLSCREEN, UI_HIDDEN};
use super::events::BLOCK_UPDATES;
use super::{activate, create, WELCOME};
use crate::state::AppState;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager};

pub(super) fn restorable(url: &str) -> bool {
    !url.is_empty() && !["guppy://home", WELCOME, "guppy://downloads"].contains(&url)
}

pub fn saved_session(saved: &Value) -> (Vec<String>, Option<usize>) {
    let urls: Vec<String> = saved
        .get("urls")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(Value::as_str)
                .filter(|u| u.len() <= 2048 && ["http:", "https:", "file:", "guppy:"].iter().any(|p| u.to_ascii_lowercase().starts_with(p)))
                .take(50)
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();
    let active = saved.get("active").and_then(Value::as_u64).map(|i| i as usize).filter(|i| *i < urls.len());
    (urls, active)
}

pub fn save_session(app: &AppHandle, window: Option<u64>) {
    let state = app.state::<AppState>();
    let data = if state.settings.get().restore_tabs {
        let windows = state.windows();
        match windows.session_window(window).and_then(|id| windows.get(id)) {
            Some(w) => w.tabs.snapshot(),
            None => return,
        }
    } else {
        json!({})
    };
    if state.session.read() != data {
        let _ = state.session.write(&data);
    }
}

pub fn window_closed(app: &AppHandle, window: u64, tabs: &[u64]) {
    let state = app.state::<AppState>();
    let mut updates = BLOCK_UPDATES.lock().unwrap_or_else(|e| e.into_inner());
    for tab in tabs {
        state.adblock.forget(*tab);
        state.reader.forget(*tab);
        if let Some(m) = updates.as_mut() {
            m.remove(tab);
        }
    }
    drop(updates);
    UI_HIDDEN.lock().unwrap_or_else(|e| e.into_inner()).retain(|w| *w != window);
    if tabs.contains(&HTML_FULLSCREEN.load(Ordering::SeqCst)) {
        HTML_FULLSCREEN.store(0, Ordering::SeqCst);
    }
}

pub fn open_session(app: &AppHandle) {
    let state = app.state::<AppState>();
    let (urls, active) = if state.settings.get().restore_tabs { saved_session(&state.session.read()) } else { (Vec::new(), None) };
    let window = state.windows().current();
    let ids: Vec<u64> = urls.into_iter().filter_map(|url| create(app, window, Some(url)).ok()).collect();
    if let Some(id) = active.and_then(|i| ids.get(i)) {
        let _ = activate(app, *id);
    }
    if state.settings.get().language.is_none() {
        let _ = create(app, window, Some(WELCOME.into()));
    } else if ids.is_empty() {
        let _ = create(app, window, None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_session_is_rechecked_before_it_is_reopened() {
        let long = format!("https://x.example/{}", "a".repeat(2048));
        let saved = json!({ "urls": ["https://a.example", 4, "javascript:alert(1)", "ftp://x", long, "GUPPY://settings", "file:///c:/x"], "active": 2 });
        let (urls, active) = saved_session(&saved);
        assert_eq!(urls, ["https://a.example", "GUPPY://settings", "file:///c:/x"]);
        assert_eq!(active, Some(2));
        assert_eq!(saved_session(&json!({ "urls": ["https://a.example"], "active": 5 })).1, None);
        assert_eq!(saved_session(&json!({ "urls": ["https://a.example"], "active": -1 })).1, None);
        assert_eq!(saved_session(&json!({})), (Vec::new(), None));
        let many: Vec<String> = (0..80).map(|i| format!("https://a.example/{i}")).collect();
        assert_eq!(saved_session(&json!({ "urls": many })).0.len(), 50);
    }
}
