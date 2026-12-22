// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::permissions::{self, Answer, Kind, Resolved, Setting};
use crate::state::AppState;
use crate::webview2;
use std::collections::BTreeSet;
use tauri::{AppHandle, Emitter, Manager};

pub fn ask(app: &AppHandle, tab: u64, host: &str, kind: Kind) -> Option<u64> {
    let state = app.state::<AppState>();
    let window = state.windows().owner_of_tab(tab)?;
    let mut prompts = state.prompts();
    let (id, _) = prompts.enqueue(window, tab, host, kind);
    prompts.advance(window);
    Some(id)
}

fn settle(app: &AppHandle, resolved: Vec<Resolved>) {
    if resolved.is_empty() {
        return;
    }
    webview2::release_permissions(app, resolved.iter().map(|r| (r.id, r.allow)).collect());
    let state = app.state::<AppState>();
    let mut prompts = state.prompts();
    for window in resolved.iter().map(|r| r.window).collect::<BTreeSet<u64>>() {
        prompts.advance(window);
    }
}

#[allow(dead_code)]
fn remember(app: &AppHandle, host: &str, kind: Kind, setting: Setting) {
    let state = app.state::<AppState>();
    let before = state.permissions.site(host);
    if state.permissions.set(host, kind, setting).is_ok() && state.permissions.site(host) != before {
        let _ = app.emit("permissions:changed", ());
    }
}

#[allow(dead_code)]
pub fn answer(app: &AppHandle, id: u64, answer: Answer) -> bool {
    let state = app.state::<AppState>();
    let (asked, resolved) = {
        let mut prompts = state.prompts();
        (prompts.get(id), prompts.answer(id, answer))
    };
    let Some(asked) = asked.filter(|_| !resolved.is_empty()) else { return false };
    match answer {
        Answer::Allow => remember(app, &asked.host, asked.kind, Setting::Allow),
        Answer::Block => remember(app, &asked.host, asked.kind, Setting::Block),
        Answer::Dismiss => {}
    }
    settle(app, resolved);
    true
}

pub fn closed(app: &AppHandle, tab: u64) {
    let resolved = app.state::<AppState>().prompts().cancel_tab(tab, None);
    settle(app, resolved);
}

pub fn navigated(app: &AppHandle, tab: u64, url: &str) {
    let host = permissions::site_key(url);
    let resolved = app.state::<AppState>().prompts().cancel_tab(tab, host.as_deref());
    settle(app, resolved);
}
