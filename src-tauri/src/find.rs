use crate::state::AppState;
use crate::tabs::{self, Area};
use crate::{i18n, labels, shortcuts, webview2};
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
pub struct Find(Mutex<Inner>);

impl Find {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn is_open(&self) -> bool {
        self.lock().open
    }

    pub fn tab(&self) -> Option<u64> {
        let inner = self.lock();
        inner.open.then_some(inner.tab).flatten()
    }
}

fn emit_count(app: &AppHandle) {
    let state = app.state::<AppState>();
    let result = state.find.lock().result;
    let _ = app.emit_to(labels::find(labels::MAIN_ID), "find:result", count_text(state.language(), result));
}

pub fn relabel(app: &AppHandle) {
    if app.state::<AppState>().find.is_open() {
        emit_count(app);
    }
}

fn on_result(app: &AppHandle, tab: u64, active: i32, matches: i32) {
    {
        let state = app.state::<AppState>();
        let mut inner = state.find.lock();
        if !inner.open || inner.tab != Some(tab) || inner.query.is_empty() {
            return;
        }
        inner.result = Some((active, matches));
    }
    emit_count(app);
}

pub fn layout(app: &AppHandle) {
    let Some(webview) = app.get_webview(&labels::find(labels::MAIN_ID)) else { return };
    let Some(window) = app.get_window(&labels::win(labels::MAIN_ID)) else { return };
    let Some(size) = window.inner_size().ok().zip(window.scale_factor().ok()).map(|(size, scale)| size.to_logical::<f64>(scale)) else { return };
    let chrome = tabs::chrome_height(app.state::<AppState>().settings.get().bookmarks_bar);
    let area = bar_area(size.width, chrome);
    let _ = webview.set_bounds(Rect { position: LogicalPosition::new(area.x, area.y).into(), size: LogicalSize::new(area.width, area.height).into() });
}

pub fn open(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let label = labels::find(labels::MAIN_ID);
    if state.find.is_open() {
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.set_focus();
        }
        return app.emit_to(label, "find:focus", ()).map_err(|e| e.to_string());
    }
    let tab = state.windows().active(labels::MAIN_ID).ok_or("no active tab")?;
    let window = app.get_window(&labels::win(labels::MAIN_ID)).ok_or("no main window")?;
    {
        let mut inner = state.find.lock();
        inner.open = true;
        inner.tab = Some(tab);
        inner.query.clear();
        inner.result = None;
    }
    let ready = app.clone();
    let builder = WebviewBuilder::new(&label, WebviewUrl::App(PAGE.into())).on_page_load(move |_, payload| {
        if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
            let match_case = ready.state::<AppState>().find.lock().match_case;
            let target = labels::find(labels::MAIN_ID);
            let _ = ready.emit_to(target.clone(), "find:options", serde_json::json!({ "matchCase": match_case }));
            let _ = ready.emit_to(target, "find:focus", ());
        }
    });
    if let Err(error) = window.add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(WIDTH, HEIGHT)) {
        state.find.lock().open = false;
        return Err(error.to_string());
    }
    layout(app);
    if let Some(webview) = app.get_webview(&label) {
        webview2::lock_down(&webview, false);
        shortcuts::watch(app, &webview);
        crate::context_menu::watch(app, &webview);
        let _ = webview2::raise(&webview);
        let _ = webview.set_focus();
    }
    Ok(())
}

fn target(app: &AppHandle) -> Option<(u64, tauri::Webview, String, bool)> {
    let state = app.state::<AppState>();
    let (tab, query, match_case) = {
        let inner = state.find.lock();
        (inner.open.then_some(inner.tab).flatten()?, inner.query.clone(), inner.match_case)
    };
    Some((tab, app.get_webview(&tabs::tab_label(tab))?, query, match_case))
}

fn start(app: &AppHandle) {
    let Some((tab, webview, query, match_case)) = target(app) else { return };
    if query.is_empty() {
        webview2::find_stop(&webview);
        emit_count(app);
        return;
    }
    let sink = app.clone();
    webview2::find_start(&webview, query, match_case, move |active, matches| on_result(&sink, tab, active, matches));
}

pub fn search(app: &AppHandle, text: &str) {
    let state = app.state::<AppState>();
    {
        let mut inner = state.find.lock();
        if !inner.open {
            return;
        }
        inner.query = normalize_query(text);
        inner.result = None;
    }
    start(app);
}

pub fn next(app: &AppHandle, forward: bool) {
    if let Some((_, webview, query, _)) = target(app) {
        if !query.is_empty() {
            webview2::find_step(&webview, forward);
        }
    }
}

pub fn set_match_case(app: &AppHandle, on: bool) {
    let state = app.state::<AppState>();
    {
        let mut inner = state.find.lock();
        inner.match_case = on;
        inner.result = None;
    }
    start(app);
}

pub fn close(app: &AppHandle) {
    let (tab, was_open) = {
        let state = app.state::<AppState>();
        let mut inner = state.find.lock();
        let was_open = std::mem::take(&mut inner.open);
        inner.query.clear();
        inner.result = None;
        (inner.tab.take(), was_open)
    };
    if !was_open {
        return;
    }
    let webview = tab.and_then(|id| app.get_webview(&tabs::tab_label(id)));
    if let Some(webview) = &webview {
        webview2::find_stop(webview);
    }
    if let Some(bar) = app.get_webview(&labels::find(labels::MAIN_ID)) {
        let _ = bar.close();
    }
    if let Some(webview) = webview {
        let _ = webview.set_focus();
    }
}

pub fn tab_changed(app: &AppHandle, active: u64) {
    if app.state::<AppState>().find.tab().is_some_and(|tab| tab != active) {
        close(app);
    }
}

pub fn is_in_place(current: &str, target: &str) -> bool {
    let strip = |url: &str| url.split('#').next().unwrap_or_default().to_string();
    current != target && strip(current) == strip(target)
}

pub fn navigated(app: &AppHandle, id: u64, current: &str, target: &str) {
    if app.state::<AppState>().find.tab() == Some(id) && !is_in_place(current, target) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { close(&app) });
    }
}

pub fn tab_closed(app: &AppHandle, id: u64) {
    if app.state::<AppState>().find.tab() == Some(id) {
        close(app);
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
    fn state_tracks_the_searched_tab_only_while_open() {
        let find = Find::default();
        assert_eq!(find.tab(), None);
        {
            let mut inner = find.lock();
            inner.tab = Some(3);
        }
        assert_eq!(find.tab(), None);
        find.lock().open = true;
        assert_eq!(find.tab(), Some(3));
    }
}
