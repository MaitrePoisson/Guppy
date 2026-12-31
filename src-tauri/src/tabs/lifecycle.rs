// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::address::tab_label;
use super::build::{build, create_now};
use super::events::forget_blocked;
use super::status::{trust, update, RETIRED};
use super::{emit_update, exclusive, reconcile, sync, window_of_tab};
use crate::labels;
use crate::protocol::to_webview_url;
use crate::state::AppState;
use tauri::{AppHandle, Manager};

pub(super) fn revive(app: &AppHandle, id: u64) -> Result<(), String> {
    let url = app.state::<AppState>().windows().tab(id).filter(|t| t.discarded).map(|t| t.url.clone());
    let Some(url) = url else { return Ok(()) };
    let window = window_of_tab(app, id)?;
    trust(app, id);
    build(app, window, id, to_webview_url(&url).parse().map_err(|e| format!("invalid url: {e}"))?)?;
    update(app, id, |tab| {
        tab.discarded = false;
        tab.loading = true;
    });
    Ok(())
}

pub fn close(app: &AppHandle, id: u64) -> Result<(), String> {
    exclusive(|| leave_and_reconcile(app, id, true))
}

pub fn close_others(app: &AppHandle, keep: u64) -> Result<(), String> {
    let window = window_of_tab(app, keep)?;
    let ids: Vec<u64> = app.state::<AppState>().windows().get(window).map(|w| w.tabs.tabs().iter().filter(|t| !t.pinned && t.id != keep).map(|t| t.id).collect()).unwrap_or_default();
    for id in ids {
        close(app, id)?;
    }
    activate(app, keep)
}

pub fn is_fresh_extra(app: &AppHandle, id: u64) -> bool {
    let state = app.state::<AppState>();
    let windows = state.windows();
    windows.owner_of_tab(id).and_then(|w| windows.get(w)).is_some_and(|w| w.tabs.tabs().len() > 1) && windows.tab(id).is_some_and(|t| t.fresh)
}

pub fn retire(app: &AppHandle, id: u64) {
    RETIRED.lock().unwrap_or_else(|e| e.into_inner()).push(id);
    let _ = exclusive(|| leave_and_reconcile(app, id, false));
}

fn leave_and_reconcile(app: &AppHandle, id: u64, destroy: bool) -> Result<(), String> {
    let left = leave(app, id, destroy);
    reconcile(app);
    left
}

fn leave(app: &AppHandle, id: u64, destroy: bool) -> Result<(), String> {
    let state = app.state::<AppState>();
    let window = window_of_tab(app, id)?;
    let empty = {
        let mut windows = state.windows();
        let list = windows.list(window).ok_or("no such window")?;
        list.remove_with(id, destroy)?;
        list.tabs().is_empty()
    };
    crate::auth::closed(app, id);
    crate::prompt::closed(app, id);
    crate::find::tab_closed(app, id);
    crate::devtools::tab_closed(app, id);
    crate::clip::tab_changed(app, window);
    crate::palette::tab_changed(app, window);
    crate::app_menu::tab_changed(app, window);
    crate::webview2::forget_tab(id);
    app.state::<AppState>().adblock.forget(id);
    app.state::<AppState>().reader.forget(id);
    forget_blocked(&[id]);
    if let Some(webview) = app.get_webview(&tab_label(id)) {
        let _ = if destroy { webview.close() } else { webview.hide() };
    }
    if empty {
        create_now(app, window, None)?;
    } else {
        let active = state.windows().active(window);
        if let Some(id) = active {
            revive(app, id)?;
        }
        crate::devtools::tab_changed(app, window);
        sync(app, window);
        emit_update(app, window);
    }
    Ok(())
}

pub fn transfer(app: &AppHandle, id: u64, to: u64, index: Option<usize>) -> Result<bool, String> {
    exclusive(|| {
        let moved = transfer_now(app, id, to, index);
        reconcile(app);
        moved
    })
}

fn transfer_now(app: &AppHandle, id: u64, to: u64, index: Option<usize>) -> Result<bool, String> {
    let state = app.state::<AppState>();
    let from = window_of_tab(app, id)?;
    let target = app.get_window(&labels::win(to)).ok_or("no such window")?;
    let webview = app.get_webview(&tab_label(id));
    if let Some(webview) = &webview {
        webview.reparent(&target).map_err(|e| e.to_string())?;
    }
    crate::find::tab_closed(app, id);
    crate::devtools::tab_closed(app, id);
    crate::auth::closed(app, id);
    crate::prompt::closed(app, id);
    let emptied = {
        let mut windows = state.windows();
        let detached = windows.detach(from, id)?;
        windows.adopt(to, detached.tab, index)?;
        detached.emptied
    };
    if !emptied {
        let active = state.windows().active(from);
        if let Some(active) = active {
            revive(app, active)?;
            crate::find::tab_changed(app, from, active);
            crate::clip::tab_changed(app, from);
            crate::palette::tab_changed(app, from);
            crate::app_menu::tab_changed(app, from);
            crate::devtools::tab_changed(app, from);
        }
        sync(app, from);
        emit_update(app, from);
    }
    crate::find::tab_changed(app, to, id);
    crate::clip::tab_changed(app, to);
    crate::palette::tab_changed(app, to);
    crate::app_menu::tab_changed(app, to);
    revive(app, id)?;
    crate::devtools::tab_changed(app, to);
    sync(app, to);
    if let Some(webview) = webview.or_else(|| app.get_webview(&tab_label(id))) {
        let _ = webview.set_focus();
    }
    emit_update(app, to);
    Ok(emptied)
}

pub fn activate(app: &AppHandle, id: u64) -> Result<(), String> {
    exclusive(|| {
        let activated = activate_now(app, id);
        reconcile(app);
        activated
    })
}

pub(super) fn activate_now(app: &AppHandle, id: u64) -> Result<(), String> {
    let window = window_of_tab(app, id)?;
    app.state::<AppState>().windows().list(window).ok_or("no such window")?.activate(id)?;
    crate::find::tab_changed(app, window, id);
    crate::clip::tab_changed(app, window);
    crate::palette::tab_changed(app, window);
    crate::app_menu::tab_changed(app, window);
    revive(app, id)?;
    crate::devtools::tab_changed(app, window);
    sync(app, window);
    if let Some(webview) = app.get_webview(&tab_label(id)) {
        let _ = webview.set_focus();
    }
    emit_update(app, window);
    Ok(())
}
