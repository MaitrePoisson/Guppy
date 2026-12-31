// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::events::forget_blocked;
use super::fullscreen::release_if_tab_in;
use super::layout::forget_hidden;
use super::{activate, create, emit_update, WELCOME};
use crate::state::AppState;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

const MAX_TITLE: usize = 200;

pub(super) fn restorable(url: &str) -> bool {
    !url.is_empty() && !["guppy://home", WELCOME, "guppy://downloads"].contains(&url)
}

pub(super) fn saved_session(saved: &Value) -> (Vec<(String, String, bool)>, Option<usize>) {
    let titles = saved.get("titles").and_then(Value::as_array);
    let pinned = saved.get("pinned").and_then(Value::as_array);
    let tabs: Vec<(String, String, bool)> = saved
        .get("urls")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .enumerate()
                .filter_map(|(i, url)| Some((i, url.as_str()?)))
                .filter(|(_, u)| u.len() <= 2048 && ["http:", "https:", "file:", "guppy:"].iter().any(|p| u.to_ascii_lowercase().starts_with(p)))
                .take(50)
                .map(|(i, url)| {
                    let title = titles.and_then(|t| t.get(i)).and_then(Value::as_str).unwrap_or_default();
                    let kept = pinned.and_then(|p| p.get(i)).and_then(Value::as_bool).unwrap_or_default();
                    (url.to_string(), title.chars().take(MAX_TITLE).collect(), kept)
                })
                .collect()
        })
        .unwrap_or_default();
    let active = saved.get("active").and_then(Value::as_u64).map(|i| i as usize).filter(|i| *i < tabs.len());
    (tabs, active)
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
    for tab in tabs {
        state.adblock.forget(*tab);
        state.reader.forget(*tab);
    }
    forget_blocked(tabs);
    forget_hidden(window);
    release_if_tab_in(tabs);
}

pub fn open_session(app: &AppHandle) {
    let state = app.state::<AppState>();
    let (saved, active) = if state.settings.get().restore_tabs { saved_session(&state.session.read()) } else { (Vec::new(), None) };
    let window = state.windows().current();
    let shown = active.unwrap_or(saved.len().saturating_sub(1));
    let (mut wanted, mut last) = (None, None);
    for (i, (url, title, pinned)) in saved.into_iter().enumerate() {
        let added = if i == shown {
            wanted = create(app, window, Some(url)).ok();
            wanted
        } else {
            add_asleep(app, window, &url, title)
        };
        if let Some(id) = added.filter(|_| pinned) {
            state.windows().update_tab(id, |tab| tab.pinned = true);
        }
        last = added.or(last);
    }
    let opened = wanted.or(last);
    if let Some(id) = opened {
        let _ = activate(app, id);
        emit_update(app, window);
    }
    if state.settings.get().language.is_none() {
        let _ = create(app, window, Some(WELCOME.into()));
    } else if opened.is_none() {
        let _ = create(app, window, None);
    }
}

fn add_asleep(app: &AppHandle, window: u64, url: &str, title: String) -> Option<u64> {
    let state = app.state::<AppState>();
    let id = state.windows().add_tab(window, url).ok()?;
    let favicon = state.favicons.of(url);
    state.windows().update_tab(id, |tab| {
        tab.discarded = true;
        tab.loading = false;
        tab.fresh = false;
        tab.title = Some(title).filter(|t| !t.is_empty());
        tab.favicon = favicon;
    });
    Some(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_session_is_rechecked_before_it_is_reopened() {
        let long = format!("https://x.example/{}", "a".repeat(2048));
        let saved = json!({ "urls": ["https://a.example", 4, "javascript:alert(1)", "ftp://x", long, "GUPPY://settings", "file:///c:/x"], "active": 2 });
        let (tabs, active) = saved_session(&saved);
        assert_eq!(tabs.iter().map(|(url, ..)| url.as_str()).collect::<Vec<_>>(), ["https://a.example", "GUPPY://settings", "file:///c:/x"]);
        assert_eq!(active, Some(2));
        assert_eq!(saved_session(&json!({ "urls": ["https://a.example"], "active": 5 })).1, None);
        assert_eq!(saved_session(&json!({ "urls": ["https://a.example"], "active": -1 })).1, None);
        assert_eq!(saved_session(&json!({})), (Vec::new(), None));
        let titled = json!({ "urls": ["javascript:1", "https://a.example", "https://b.example"], "titles": ["x", "A", 4] });
        assert_eq!(saved_session(&titled).0, [("https://a.example".to_string(), "A".to_string(), false), ("https://b.example".to_string(), String::new(), false)]);
        let held = json!({ "urls": ["javascript:1", "https://a.example", "https://b.example"], "pinned": [false, true, "yes"] });
        assert_eq!(saved_session(&held).0.iter().map(|t| t.2).collect::<Vec<_>>(), [true, false]);
        let many: Vec<String> = (0..80).map(|i| format!("https://a.example/{i}")).collect();
        assert_eq!(saved_session(&json!({ "urls": many })).0.len(), 50);
    }
}
