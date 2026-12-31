// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::address::{display_title, error_url, id_of_label, is_error_page, shown_url, tab_label};
use super::{create, emit_update, Tab};
use crate::protocol::{from_webview_url, to_webview_url};
use crate::security;
use crate::state::AppState;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

pub fn states(state: &AppState, window: u64) -> Vec<Value> {
    let windows = state.windows();
    let active = windows.active(window);
    let language = state.language();
    let split = windows.split(window);
    windows.get(window).map_or(&[][..], |w| w.tabs.tabs())
        .iter()
        .map(|tab| {
            let shown = shown_url(&tab.url);
            json!({
                "id": tab.id,
                "title": display_title(&tab.url, &shown, tab.title.as_deref(), language),
                "url": shown,
                "favicon": tab.favicon,
                "loading": tab.loading,
                "canGoBack": tab.can_go_back,
                "canGoForward": tab.can_go_forward,
                "active": active == Some(tab.id),
                "bookmarked": state.bookmarks.has(&shown),
                "discarded": tab.discarded,
                "blocked": tab.blocked,
                "muted": tab.muted,
                "audible": tab.audible,
                "pinned": tab.pinned,
                "pip": tab.pip,
                "inSplit": split.is_some_and(|s| s.has(tab.id)),
                "reader": crate::reader::is_reader(&tab.url),
                "error": is_error_page(&tab.url),
            })
        })
        .collect()
}

pub fn update(app: &AppHandle, id: u64, change: impl FnOnce(&mut Tab)) {
    let owner = app.state::<AppState>().windows().update_tab(id, change);
    if let Some(window) = owner {
        emit_update(app, window);
    }
}

pub fn window_for(app: &AppHandle, tab: Option<u64>) -> u64 {
    let state = app.state::<AppState>();
    let windows = state.windows();
    tab.and_then(|t| windows.owner_of_tab(t)).unwrap_or_else(|| windows.current())
}

pub fn window_of_tab(app: &AppHandle, id: u64) -> Result<u64, String> {
    app.state::<AppState>().windows().owner_of_tab(id).ok_or_else(|| format!("Unknown tab: {id}"))
}

pub fn load_failed(app: &AppHandle, id: u64, code: &str) {
    let state = app.state::<AppState>();
    let failed = state.windows().tab(id).and_then(|t| t.nav_url.clone());
    let Some(target) = failed.and_then(|f| error_url(&f, code)) else { return };
    let Some(webview) = app.get_webview(&tab_label(id)) else { return };
    if let Ok(parsed) = to_webview_url(&target).parse() {
        trust(app, id);
        let _ = webview.navigate(parsed);
    }
}

pub fn trust(app: &AppHandle, id: u64) {
    app.state::<AppState>().windows().update_tab(id, |tab| tab.trusted = true);
}

pub(super) fn allow_navigation(app: &AppHandle, id: u64, target: &str) -> security::Verdict {
    let target = from_webview_url(target);
    let state = app.state::<AppState>();
    let (mut trusted, mut from) = (false, String::new());
    state.windows().update_tab(id, |tab| {
        trusted = std::mem::take(&mut tab.trusted);
        from = tab.url.clone();
    });
    if trusted {
        if security::is_navigation_allowed(&target, true) { security::Verdict::Allow } else { security::Verdict::Block }
    } else {
        security::page_navigation(&target, &from)
    }
}

pub fn crashed(app: &AppHandle, id: u64) {
    let shown = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        windows.tab(id).filter(|t| !t.discarded).map(|t| shown_url(&t.url))
    };
    let Some(shown) = shown else { return };
    crate::devtools::crashed(app, id);
    let target = error_url(&shown, "crashed").unwrap_or(shown);
    let Some(webview) = app.get_webview(&tab_label(id)) else { return };
    if let Ok(parsed) = to_webview_url(&target).parse() {
        trust(app, id);
        let _ = webview.navigate(parsed);
    }
}

pub fn mark_stopped(app: &AppHandle, id: u64) {
    app.state::<AppState>().windows().update_tab(id, |tab| tab.stopped = tab.loading);
}

pub fn take_stopped(app: &AppHandle, id: u64, blocked: bool) -> Option<String> {
    let mut failed = None;
    app.state::<AppState>().windows().update_tab(id, |tab| {
        if std::mem::take(&mut tab.stopped) || blocked {
            failed = Some(tab.nav_url.clone().unwrap_or_default());
        }
    });
    failed
}

pub fn is_latest_navigation(app: &AppHandle, id: u64, nav: u64) -> bool {
    app.state::<AppState>().windows().tab(id).is_some_and(|tab| tab.nav_id == nav)
}

pub fn supersede(app: &AppHandle, id: u64) {
    app.state::<AppState>().windows().update_tab(id, |tab| {
        if tab.loading {
            tab.superseded = tab.nav_id;
        }
    });
}

pub fn is_superseded(app: &AppHandle, id: u64, nav: u64) -> bool {
    app.state::<AppState>().windows().tab(id).is_some_and(|tab| tab.superseded != 0 && tab.superseded == nav)
}

pub fn untrust(app: &AppHandle, id: u64) {
    app.state::<AppState>().windows().update_tab(id, |tab| tab.trusted = false);
}

pub fn visited(app: &AppHandle, tab: u64, url: &str, title: Option<&str>) {
    let state = app.state::<AppState>();
    let private = state.windows().is_private_tab(tab);
    if !private && state.history.record(url, title, crate::history::now_ms()) {
        let _ = app.emit("history:changed", ());
    }
}

pub fn apply_zoom(app: &AppHandle, webview: &tauri::Webview, id: u64) {
    let state = app.state::<AppState>();
    let (url, session) = state.windows().tab(id).map_or((String::new(), crate::zoom::DEFAULT), |t| (t.url.clone(), t.zoom));
    let percent = if crate::permissions::site_key(&url).is_some() { state.zoom_level(state.private_window_of_tab(id), &url) } else { session };
    let _ = webview.set_zoom(crate::zoom::factor(percent));
}

pub fn reopen(app: &AppHandle, window: u64) -> Result<Option<u64>, String> {
    let url = app.state::<AppState>().windows().list(window).and_then(|list| list.reopen());
    url.map(|url| create(app, window, Some(url))).transpose()
}

pub(super) static RETIRED: Mutex<Vec<u64>> = Mutex::new(Vec::new());

pub(super) fn orphans<'a>(labels: impl IntoIterator<Item = &'a String>, ids: &[u64]) -> Vec<String> {
    labels.into_iter().filter(|l| id_of_label(l).is_some_and(|id| !ids.contains(&id))).cloned().collect()
}

pub fn reconcile(app: &AppHandle) {
    let mut ids = app.state::<AppState>().windows().all_tab_ids();
    ids.extend(RETIRED.lock().unwrap_or_else(|e| e.into_inner()).iter());
    let webviews = app.webviews();
    for label in orphans(webviews.keys(), &ids) {
        if let Some(webview) = webviews.get(&label) {
            let _ = webview.close();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_tab_webviews_without_a_listed_tab_are_orphans() {
        let labels: Vec<String> = ["main", "tab-x", "tab-1", "tab-2", "tab-7"].iter().map(|l| l.to_string()).collect();
        assert_eq!(orphans(&labels, &[2]), vec!["tab-1".to_string(), "tab-7".to_string()]);
        assert!(orphans(&labels, &[1, 2, 7]).is_empty());
        assert!(orphans(&labels, &[]).len() == 3);
    }
}
