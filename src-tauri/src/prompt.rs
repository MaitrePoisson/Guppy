// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::permissions::{self, Answer, Kind, Prompt, Resolved, Setting};
use crate::state::AppState;
use crate::{auth, labels, tabs, webview2};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use tauri::{AppHandle, Emitter, Manager, WindowEvent};

const DIALOG_PAGE: &str = "src/permission/permission.html";
const SIZE: (f64, f64) = (440.0, 200.0);

pub fn ask(app: &AppHandle, tab: u64, host: &str, kind: Kind) -> Option<u64> {
    let state = app.state::<AppState>();
    let window = state.windows().owner_of_tab(tab)?;
    let (id, _) = state.prompts().enqueue(window, tab, host, kind);
    advance(app, window);
    Some(id)
}

fn advance(app: &AppHandle, window: u64) {
    let next = app.state::<AppState>().prompts().advance(window);
    let Some(next) = next else { return };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if open_dialog(&app, &next).is_err() {
            answer(&app, next.id, Answer::Dismiss);
        }
    });
}

fn open_dialog(app: &AppHandle, prompt: &Prompt) -> Result<(), String> {
    let label = labels::permission(prompt.id);
    let _ = tabs::activate(app, prompt.tab);
    auth::set_enabled(app, prompt.window, false);
    let window = auth::modal(app, prompt.window, &label, &prompt.host, DIALOG_PAGE, SIZE).inspect_err(|_| auth::set_enabled(app, prompt.window, true))?;
    let (closing, id, tab) = (app.clone(), prompt.id, prompt.tab);
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            answer(&closing, id, Answer::Dismiss);
            if let Some(webview) = closing.get_webview(&tabs::tab_label(tab)) {
                let _ = webview.set_focus();
            }
        }
    });
    if app.state::<AppState>().prompts().get(prompt.id).is_none() {
        close_dialog(app, prompt.window, prompt.id);
    } else {
        let _ = window.set_focus();
    }
    Ok(())
}

fn close_dialog(app: &AppHandle, window: u64, id: u64) {
    auth::set_enabled(app, window, true);
    if let Some(dialog) = app.get_window(&labels::permission(id)) {
        let _ = dialog.close();
    }
}

fn settle(app: &AppHandle, resolved: Vec<Resolved>) {
    if resolved.is_empty() {
        return;
    }
    webview2::release_permissions(app, resolved.iter().map(|r| (r.id, r.allow)).collect());
    for gone in resolved.iter().filter(|r| r.was_active) {
        close_dialog(app, gone.window, gone.id);
    }
    for window in resolved.iter().map(|r| r.window).collect::<BTreeSet<u64>>() {
        advance(app, window);
    }
}

pub fn settle_stored(app: &AppHandle) {
    let state = app.state::<AppState>();
    let private = private_windows(app);
    let resolved = state.prompts().settle_stored(|p| state.site_permissions(private.contains(&p.window).then_some(p.window), &p.host)[p.kind.index()]);
    settle(app, resolved);
}

fn private_windows(app: &AppHandle) -> BTreeSet<u64> {
    app.state::<AppState>().windows().all().iter().filter(|w| w.private).map(|w| w.id).collect()
}

fn remember(app: &AppHandle, window: u64, host: &str, kind: Kind, setting: Setting) {
    let state = app.state::<AppState>();
    let private = state.private_window(window);
    let before = state.site_permissions(private, host);
    if state.write_permissions(private, |store| store.set(host, kind, setting)).is_ok() && state.site_permissions(private, host) != before {
        let _ = app.emit("permissions:changed", ());
    }
}

pub fn answer(app: &AppHandle, id: u64, answer: Answer) -> bool {
    let state = app.state::<AppState>();
    let private = private_windows(app);
    let (asked, resolved) = {
        let mut prompts = state.prompts();
        let asked = prompts.get(id);
        let own = asked.as_ref().map(|p| p.window);
        let shares = |p: &Prompt| match own {
            Some(window) if private.contains(&window) => p.window == window,
            _ => !private.contains(&p.window),
        };
        (asked, prompts.answer_in(id, answer, shares))
    };
    let Some(asked) = asked.filter(|_| !resolved.is_empty()) else { return false };
    match answer {
        Answer::Allow => remember(app, asked.window, &asked.host, asked.kind, Setting::Allow),
        Answer::Block => remember(app, asked.window, &asked.host, asked.kind, Setting::Block),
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

fn open_prompt(app: &AppHandle, label: &str) -> Result<Prompt, String> {
    let id = labels::permission_of(label).ok_or("not a prompt window")?;
    let state = app.state::<AppState>();
    let found = state.prompts().pending().into_iter().find(|(p, active)| p.id == id && *active);
    found.map(|(p, _)| p).ok_or_else(|| "no question open".into())
}

pub fn info(app: &AppHandle, label: &str) -> Result<Value, String> {
    let prompt = open_prompt(app, label)?;
    let state = app.state::<AppState>();
    let title = state.windows().tab(prompt.tab).and_then(|t| t.title.clone()).unwrap_or_default();
    Ok(json!({ "host": prompt.host, "kind": prompt.kind.key(), "title": title, "i18n": state.i18n_get(None)? }))
}

pub fn answer_from(app: &AppHandle, label: &str, key: &str) -> Result<(), String> {
    let prompt = open_prompt(app, label)?;
    let given = Answer::from_key(key).ok_or("unknown answer")?;
    if answer(app, prompt.id, given) {
        Ok(())
    } else {
        Err("no question open".into())
    }
}
