// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::address::{display_title, is_same_document, shown_url};
use super::split_view::emit_split;
use super::{states, update};
use crate::labels;
use crate::security;
use crate::state::AppState;
use crate::i18n::translate;
use std::sync::Mutex;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager};

pub(super) fn window_title(state: &AppState, window: u64) -> String {
    let windows = state.windows();
    let language = state.language();
    let title = match windows.active(window).and_then(|id| windows.tab(id)) {
        Some(tab) => format!("{} - Guppy", display_title(&tab.url, &shown_url(&tab.url), tab.title.as_deref(), language)),
        None => "Guppy".into(),
    };
    if windows.is_private(window) {
        format!("{title} \u{2014} {}", translate(language, "private.title", &[]))
    } else {
        title
    }
}

static BLOCK_UPDATES: Mutex<Option<std::collections::HashMap<u64, crate::adblock::Coalescer>>> = Mutex::new(None);

pub(super) fn forget_blocked(tabs: &[u64]) {
    if let Some(m) = BLOCK_UPDATES.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        for tab in tabs {
            m.remove(tab);
        }
    }
}

pub fn emit_update_all(app: &AppHandle) {
    let windows: Vec<u64> = app.state::<AppState>().windows().all().iter().map(|w| w.id).collect();
    for window in windows {
        emit_update(app, window);
    }
}

pub fn emit_update(app: &AppHandle, id: u64) {
    let state = app.state::<AppState>();
    if let Some(window) = app.get_window(&labels::win(id)) {
        let _ = window.set_title(&window_title(&state, id));
    }
    let _ = app.emit_to(labels::ui(id), "tabs:update", states(&state, id));
    emit_split(app, id);
}

pub(super) fn blocked_changed(app: &AppHandle, id: u64) {
    let offered = BLOCK_UPDATES.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(Default::default).entry(id).or_default().offer(Instant::now());
    match offered {
        crate::adblock::Emit::Now => publish_blocked(app, id),
        crate::adblock::Emit::After(wait) => {
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(wait);
                if let Some(c) = BLOCK_UPDATES.lock().unwrap_or_else(|e| e.into_inner()).as_mut().and_then(|m| m.get_mut(&id)) {
                    c.flushed(Instant::now());
                }
                publish_blocked(&app, id);
            });
        }
        crate::adblock::Emit::Wait => {}
    }
}

fn publish_blocked(app: &AppHandle, id: u64) {
    let count = app.state::<AppState>().adblock.count(id);
    update(app, id, |tab| tab.blocked = count);
}

pub fn navigation_started(app: &AppHandle, id: u64, current: &str, target: &str) {
    if is_same_document(current, target) || !security::is_navigation_allowed(target, true) {
        return;
    }
    app.state::<AppState>().adblock.reset(id);
    crate::devtools::navigated(app, id, target);
    update(app, id, |tab| tab.blocked = 0);
}
