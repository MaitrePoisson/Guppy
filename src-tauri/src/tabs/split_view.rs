// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::address::tab_label;
use super::build::create_now;
use super::fullscreen::page_covers_window;
use super::lifecycle::{activate_now, revive};
use super::{areas, cycled, emit_update, exclusive, reconcile, sync, window_of_tab, Area};
use crate::labels;
use crate::split::{self, Panes, Split};
use crate::state::AppState;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

pub(super) fn shown_split(app: &AppHandle, window: u64, page: Area) -> Option<(Split, Panes)> {
    let split = app.state::<AppState>().windows().split(window)?;
    (split::fits(page.width) && !page_covers_window(app, window)).then(|| (split, split::panes(page, split.ratio)))
}

pub fn split_info(app: &AppHandle, window: u64) -> Value {
    let (state, active) = (app.state::<AppState>(), app.state::<AppState>().windows().active(window));
    let split = state.windows().split(window);
    let shown = areas(app, window).is_some_and(|(_, page)| shown_split(app, window, page).is_some());
    split.map_or(Value::Null, |s| json!({ "left": s.left, "right": s.right, "active": active, "ratio": s.ratio, "shown": shown }))
}

pub fn split_open(app: &AppHandle, window: u64, tab: Option<u64>) -> Result<(), String> {
    if let Some(tab) = tab {
        if window_of_tab(app, tab)? != window {
            return Err(format!("Unknown tab: {tab}"));
        }
    }
    exclusive(|| {
        let opened = split_open_now(app, window, tab);
        reconcile(app);
        opened
    })
}

fn split_open_now(app: &AppHandle, window: u64, tab: Option<u64>) -> Result<(), String> {
    let (ids, active, open) = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        (windows.ids(window), windows.active(window), windows.split(window).is_some())
    };
    let active = active.ok_or("no active tab")?;
    if open {
        return tab.map_or(Ok(()), |tab| activate_now(app, tab));
    }
    let other = match tab {
        Some(tab) => Some(tab),
        None => cycled(&ids, Some(active), 1).filter(|next| *next != active),
    };
    let fresh = if other.is_none() { Some(create_now(app, window, None)?) } else { None };
    let other = other.or(fresh).ok_or("no tab to split with")?;
    {
        let state = app.state::<AppState>();
        let mut windows = state.windows();
        let list = windows.list(window).ok_or("no such window")?;
        list.activate(active)?;
        list.open_split(other)?;
        if fresh.is_some() {
            list.activate(other)?;
        }
    }
    revive(app, other)?;
    sync(app, window);
    emit_update(app, window);
    Ok(())
}

pub fn split_close(app: &AppHandle, window: u64) -> Result<(), String> {
    exclusive(|| {
        let active = {
            let state = app.state::<AppState>();
            let mut windows = state.windows();
            windows.list(window).ok_or("no such window")?.close_split();
            windows.active(window)
        };
        sync(app, window);
        if let Some(webview) = active.and_then(|id| app.get_webview(&tab_label(id))) {
            let _ = webview.set_focus();
        }
        emit_update(app, window);
        Ok(())
    })
}

pub fn split_toggle(app: &AppHandle, window: u64) -> Result<(), String> {
    if app.state::<AppState>().windows().split(window).is_some() {
        split_close(app, window)
    } else {
        split_open(app, window, None)
    }
}

pub fn split_drag(app: &AppHandle, window: u64, screen_x: f64, done: bool) -> Result<(), String> {
    let (_, page) = areas(app, window).ok_or("no such window")?;
    if split::fits(page.width) {
        let ratio = split::dragged_ratio(app, window, page, screen_x).ok_or("no such window")?;
        split_ratio(app, window, ratio)?;
    }
    if done {
        let active = app.state::<AppState>().windows().active(window);
        if let Some(webview) = active.and_then(|id| app.get_webview(&tab_label(id))) {
            let _ = webview.set_focus();
        }
    }
    Ok(())
}

pub fn split_reset(app: &AppHandle, window: u64) -> Result<(), String> {
    split_ratio(app, window, split::HALF)
}

fn split_ratio(app: &AppHandle, window: u64, ratio: f64) -> Result<(), String> {
    let changed = app.state::<AppState>().windows().list(window).ok_or("no such window")?.set_split_ratio(ratio);
    if changed {
        sync(app, window);
        emit_split(app, window);
    }
    Ok(())
}

pub fn pane_focused(app: &AppHandle, tab: u64) {
    let Ok(window) = window_of_tab(app, tab) else { return };
    let state = app.state::<AppState>();
    let switched = {
        let mut windows = state.windows();
        let in_view = windows.split(window).is_some_and(|s| s.has(tab));
        in_view && windows.active(window) != Some(tab) && windows.list(window).is_some_and(|list| list.activate(tab).is_ok())
    };
    if switched {
        crate::find::tab_changed(app, window, tab);
        crate::clip::tab_changed(app, window);
        crate::palette::tab_changed(app, window);
        crate::app_menu::tab_changed(app, window);
        crate::devtools::tab_changed(app, window);
        emit_update(app, window);
    }
}

pub(super) fn emit_split(app: &AppHandle, id: u64) {
    let _ = app.emit_to(labels::ui(id), "split:update", split_info(app, id));
}
