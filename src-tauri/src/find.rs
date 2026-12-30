// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::state::AppState;
use crate::tabs::{self, Area};
use crate::{i18n, labels, shortcuts, webview2};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, WebviewUrl};

const PAGE: &str = "src/find/find.html";
const MAX_QUERY: usize = 200;
pub const WIDTH: f64 = 360.0;
pub const HEIGHT: f64 = 44.0;
const MARGIN: f64 = 24.0;
const GAP: f64 = 8.0;

pub fn normalize_query(text: &str) -> String {
    text.trim().chars().take(MAX_QUERY).collect()
}

pub fn count_text(language: &str, result: Option<(i32, i32)>) -> String {
    match result {
        None => String::new(),
        Some((active, matches)) => {
            let shown = if matches > 0 { active.max(0) } else { 0 };
            i18n::translate(language, "find.count", &[("n", &shown.to_string()), ("total", &matches.to_string())])
        }
    }
}

pub fn bar_area(window_width: f64, chrome: f64) -> Area {
    let width = WIDTH.min(window_width);
    Area { x: (window_width - width - MARGIN).max(0.0), y: chrome + GAP, width, height: HEIGHT }
}

#[derive(Default)]
struct Inner {
    open: bool,
    tab: Option<u64>,
    query: String,
    match_case: bool,
    result: Option<(i32, i32)>,
}

#[derive(Default)]
pub struct Find(Mutex<HashMap<u64, Inner>>);

impl Find {
    fn lock(&self) -> MutexGuard<'_, HashMap<u64, Inner>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn read<T>(&self, window: u64, read: impl FnOnce(&Inner) -> T) -> Option<T> {
        self.lock().get(&window).map(read)
    }

    fn write<T>(&self, window: u64, change: impl FnOnce(&mut Inner) -> T) -> T {
        change(self.lock().entry(window).or_default())
    }

    pub fn is_open(&self, window: u64) -> bool {
        self.read(window, |i| i.open).unwrap_or(false)
    }

    pub fn tab(&self, window: u64) -> Option<u64> {
        self.read(window, |i| i.open.then_some(i.tab).flatten()).flatten()
    }

    pub fn window_of_tab(&self, tab: u64) -> Option<u64> {
        self.lock().iter().find(|(_, i)| i.open && i.tab == Some(tab)).map(|(window, _)| *window)
    }

    pub fn open_windows(&self) -> Vec<u64> {
        self.lock().iter().filter(|(_, i)| i.open).map(|(window, _)| *window).collect()
    }
}

fn emit_count(app: &AppHandle, window: u64) {
    let state = app.state::<AppState>();
    let result = state.find.read(window, |i| i.result).flatten();
    let _ = app.emit_to(labels::find(window), "find:result", count_text(state.language(), result));
}

pub fn relabel(app: &AppHandle) {
    for window in app.state::<AppState>().find.open_windows() {
        emit_count(app, window);
    }
}

fn on_result(app: &AppHandle, window: u64, tab: u64, active: i32, matches: i32) {
    let stored = app.state::<AppState>().find.write(window, |inner| {
        let current = inner.open && inner.tab == Some(tab) && !inner.query.is_empty();
        if current {
            inner.result = Some((active, matches));
        }
        current
    });
    if stored {
        emit_count(app, window);
    }
}

pub fn layout(app: &AppHandle, window: u64) {
    let Some(webview) = app.get_webview(&labels::find(window)) else { return };
    let Some(frame) = app.get_window(&labels::win(window)) else { return };
    let Some(size) = frame.inner_size().ok().zip(frame.scale_factor().ok()).map(|(size, scale)| size.to_logical::<f64>(scale)) else { return };
    let Some((_, page)) = tabs::areas_full(app, window) else { return };
    let area = bar_area(size.width, page.y);
    let _ = webview.set_bounds(Rect { position: LogicalPosition::new(area.x, area.y).into(), size: LogicalSize::new(area.width, area.height).into() });
}

pub fn ready(app: &AppHandle, window: u64) {
    let match_case = app.state::<AppState>().find.read(window, |i| i.match_case).unwrap_or(false);
    let target = labels::find(window);
    let _ = app.emit_to(target.clone(), "find:options", serde_json::json!({ "matchCase": match_case }));
    let _ = app.emit_to(target, "find:focus", ());
}

pub fn open(app: &AppHandle, window: u64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let label = labels::find(window);
    crate::palette::close(app, window);
    crate::app_menu::close(app, window);
    if state.find.is_open(window) {
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.set_focus();
        }
        return app.emit_to(label, "find:focus", ()).map_err(|e| e.to_string());
    }
    let tab = state.windows().active(window).ok_or("no active tab")?;
    let frame = app.get_window(&labels::win(window)).ok_or("no such window")?;
    state.find.write(window, |inner| {
        inner.open = true;
        inner.tab = Some(tab);
        inner.query.clear();
        inner.result = None;
    });
    let builder = crate::theme::style(app, WebviewBuilder::new(&label, WebviewUrl::App(PAGE.into())));
    if let Err(error) = frame.add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(WIDTH, HEIGHT)) {
        state.find.write(window, |inner| inner.open = false);
        return Err(error.to_string());
    }
    if !state.find.is_open(window) {
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.close();
        }
        return Ok(());
    }
    layout(app, window);
    if let Some(webview) = app.get_webview(&label) {
        webview2::lock_down(&webview, None);
        shortcuts::watch(app, &webview);
        crate::context_menu::watch(app, &webview);
        let _ = webview2::raise(&webview);
        crate::clip::toast::raise(app, window);
        let _ = webview.set_focus();
    }
    Ok(())
}

fn target(app: &AppHandle, window: u64) -> Option<(u64, tauri::Webview, String, bool)> {
    let state = app.state::<AppState>();
    let (tab, query, match_case) = state.find.read(window, |i| (i.open.then_some(i.tab).flatten(), i.query.clone(), i.match_case))?;
    Some((tab?, app.get_webview(&tabs::tab_label(tab?))?, query, match_case))
}

fn start(app: &AppHandle, window: u64) {
    let Some((tab, webview, query, match_case)) = target(app, window) else { return };
    if query.is_empty() {
        webview2::find_stop(&webview);
        emit_count(app, window);
        return;
    }
    let sink = app.clone();
    webview2::find_start(&webview, query, match_case, move |active, matches| on_result(&sink, window, tab, active, matches));
}

pub fn search(app: &AppHandle, window: u64, text: &str) {
    let opened = app.state::<AppState>().find.write(window, |inner| {
        if inner.open {
            inner.query = normalize_query(text);
            inner.result = None;
        }
        inner.open
    });
    if opened {
        start(app, window);
    }
}

pub fn next(app: &AppHandle, window: u64, forward: bool) {
    if let Some((_, webview, query, _)) = target(app, window) {
        if !query.is_empty() {
            webview2::find_step(&webview, forward);
        }
    }
}

pub fn set_match_case(app: &AppHandle, window: u64, on: bool) {
    app.state::<AppState>().find.write(window, |inner| {
        inner.match_case = on;
        inner.result = None;
    });
    start(app, window);
}

pub fn close(app: &AppHandle, window: u64) {
    close_to(app, window, None);
}

fn close_to(app: &AppHandle, window: u64, focus: Option<u64>) {
    let (tab, was_open) = app.state::<AppState>().find.write(window, |inner| {
        let was_open = std::mem::take(&mut inner.open);
        inner.query.clear();
        inner.result = None;
        (inner.tab.take(), was_open)
    });
    if !was_open {
        return;
    }
    let webview = tab.and_then(|id| app.get_webview(&tabs::tab_label(id)));
    if let Some(webview) = &webview {
        webview2::find_stop(webview);
    }
    if let Some(bar) = app.get_webview(&labels::find(window)) {
        let _ = bar.close();
    }
    if let Some(webview) = focus.and_then(|id| app.get_webview(&tabs::tab_label(id))).or(webview) {
        let _ = webview.set_focus();
    }
}

pub fn tab_changed(app: &AppHandle, window: u64, active: u64) {
    if app.state::<AppState>().find.tab(window).is_some_and(|tab| tab != active) {
        close_to(app, window, Some(active));
    }
}

pub fn is_in_place(current: &str, target: &str) -> bool {
    let strip = |url: &str| url.split('#').next().unwrap_or_default().to_string();
    current != target && strip(current) == strip(target)
}

pub fn navigated(app: &AppHandle, id: u64, current: &str, target: &str) {
    if let Some(window) = app.state::<AppState>().find.window_of_tab(id).filter(|_| !is_in_place(current, target)) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { close(&app, window) });
    }
}

pub fn window_closed(app: &AppHandle, window: u64) {
    close(app, window);
    app.state::<AppState>().find.lock().remove(&window);
}

pub fn tab_closed(app: &AppHandle, id: u64) {
    if let Some(window) = app.state::<AppState>().find.window_of_tab(id) {
        close(app, window);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_is_trimmed_emptied_and_bounded() {
        assert_eq!(normalize_query("  guppy "), "guppy");
        assert_eq!(normalize_query("   "), "");
        assert_eq!(normalize_query(""), "");
        assert_eq!(normalize_query(&"a".repeat(500)).chars().count(), 200);
        assert_eq!(normalize_query(&"\u{e9}".repeat(300)).chars().count(), 200);
    }

    #[test]
    fn counter_reads_n_of_total_zero_without_result_empty_before_a_search() {
        assert_eq!(count_text("en", Some((2, 3))), "2 of 3");
        assert_eq!(count_text("en", Some((0, 0))), "0 of 0");
        assert_eq!(count_text("en", Some((5, 0))), "0 of 0");
        assert_eq!(count_text("en", Some((-1, 4))), "0 of 4");
        assert_eq!(count_text("en", None), "");
        assert_eq!(count_text("fr", Some((1, 4))), "1 sur 4");
    }

    #[test]
    fn bar_sits_top_right_of_the_content_area_and_never_leaves_a_narrow_window() {
        let area = bar_area(1200.0, 80.0);
        assert_eq!((area.width, area.height, area.y), (360.0, 44.0, 88.0));
        assert_eq!(area.x + area.width, 1200.0 - 24.0);
        let narrow = bar_area(300.0, 112.0);
        assert_eq!((narrow.x, narrow.width, narrow.y), (0.0, 300.0, 120.0));
    }

    #[test]
    fn only_an_anchor_change_keeps_the_search() {
        assert!(is_in_place("http://a/p", "http://a/p#x"));
        assert!(is_in_place("http://a/p#x", "http://a/p#y"));
        assert!(!is_in_place("http://a/p", "http://a/p"));
        assert!(!is_in_place("http://a/p#x", "http://a/p#x"));
        assert!(!is_in_place("http://a/p", "http://a/q#x"));
    }

    #[test]
    fn state_tracks_the_searched_tab_per_window_only_while_open() {
        let find = Find::default();
        assert_eq!(find.tab(1), None);
        find.write(1, |inner| inner.tab = Some(3));
        assert_eq!((find.tab(1), find.window_of_tab(3)), (None, None));
        find.write(1, |inner| inner.open = true);
        find.write(2, |inner| {
            inner.open = true;
            inner.tab = Some(7);
        });
        assert_eq!((find.tab(1), find.tab(2), find.window_of_tab(7), find.window_of_tab(3)), (Some(3), Some(7), Some(2), Some(1)));
        find.write(1, |inner| inner.open = false);
        assert_eq!((find.is_open(1), find.is_open(2), find.open_windows()), (false, true, vec![2]));
    }
}
