// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
mod address;
mod model;

pub use address::{display_title, error_url, id_of_label, is_error_page, is_same_document, new_tab_url, shown_url, start_url, tab_label, tidy_url, WELCOME};
pub use model::{Tab, TabList};
use crate::i18n::translate;
use crate::labels;
use crate::protocol::{from_webview_url, to_webview_url};
use crate::security;
use crate::split::{self, Panes, Split};
use crate::state::AppState;
use crate::webview2;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Instant;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, WebviewUrl};

pub const UI_HEIGHT: f64 = 80.0;
pub const BOOKMARKS_BAR_HEIGHT: f64 = 32.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

pub fn chrome_height(bookmarks_bar: bool) -> f64 {
    if bookmarks_bar {
        UI_HEIGHT + BOOKMARKS_BAR_HEIGHT
    } else {
        UI_HEIGHT
    }
}

pub fn layout(width: f64, height: f64, chrome: f64) -> (Area, Area) {
    let ui = Area { x: 0.0, y: 0.0, width, height: chrome.min(height) };
    let page = Area { x: 0.0, y: ui.height, width, height: (height - chrome).max(0.0) };
    (ui, page)
}

fn restorable(url: &str) -> bool {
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

pub fn window_title(state: &AppState, window: u64) -> String {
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

fn allow_navigation(app: &AppHandle, id: u64, target: &str) -> security::Verdict {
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

pub fn cycled(ids: &[u64], active: Option<u64>, dir: i32) -> Option<u64> {
    let at = ids.iter().position(|id| Some(*id) == active)? as i64;
    let len = ids.len() as i64;
    ids.get((at + i64::from(dir.signum())).rem_euclid(len) as usize).copied()
}

pub fn nth_id(ids: &[u64], n: usize) -> Option<u64> {
    if n == 9 {
        ids.last().copied()
    } else {
        ids.get(n.checked_sub(1)?).copied()
    }
}

pub fn close_active(app: &AppHandle, window: u64) -> Result<(), String> {
    let active = app.state::<AppState>().windows().active(window);
    active.map_or(Ok(()), |id| close(app, id))
}

pub fn cycle(app: &AppHandle, window: u64, dir: i32) -> Result<(), String> {
    let (ids, active) = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        (windows.ids(window), windows.active(window))
    };
    cycled(&ids, active, dir).map_or(Ok(()), |id| activate(app, id))
}

pub fn shift(app: &AppHandle, window: u64, dir: i32) -> Result<(), String> {
    let state = app.state::<AppState>();
    {
        let mut windows = state.windows();
        let list = windows.list(window).ok_or("no such window")?;
        let (ids, Some(active)) = (list.ids(), list.active()) else { return Ok(()) };
        let at = ids.iter().position(|id| *id == active).unwrap_or_default() as i64;
        let to = at + i64::from(dir.signum());
        if !(0..ids.len() as i64).contains(&to) {
            return Ok(());
        }
        list.reorder(active, to as usize)?;
    }
    emit_update(app, window);
    Ok(())
}

pub fn move_to(app: &AppHandle, window: u64, id: u64, index: i64) -> Result<(), String> {
    let state = app.state::<AppState>();
    {
        let mut windows = state.windows();
        let list = windows.list(window).ok_or("no such window")?;
        list.reorder(id, index.max(0) as usize)?;
    }
    emit_update(app, window);
    Ok(())
}

pub fn nth(app: &AppHandle, window: u64, n: usize) -> Result<(), String> {
    let ids = app.state::<AppState>().windows().ids(window);
    nth_id(&ids, n).map_or(Ok(()), |id| activate(app, id))
}

pub fn open_internal(app: &AppHandle, window: u64, name: &str) -> Result<(), String> {
    let url = format!("guppy://{name}");
    let state = app.state::<AppState>();
    let existing = state.windows().get(window).and_then(|w| w.tabs.tabs().iter().find(|t| t.url == url).map(|t| t.id));
    match existing {
        Some(id) => activate(app, id),
        None => create(app, window, Some(url)).map(|_| ()),
    }
}

pub fn toggle_bookmark(state: &AppState, window: u64) -> Result<bool, String> {
    let (url, title) = {
        let windows = state.windows();
        let tab = windows.active(window).and_then(|id| windows.tab(id)).ok_or("no active tab")?;
        let shown = shown_url(&tab.url);
        let title = display_title(&tab.url, &shown, tab.title.as_deref(), state.language());
        (shown, title)
    };
    state.bookmarks.toggle(&url, Some(&title))
}

static OPERATIONS: Mutex<()> = Mutex::new(());
static RETIRED: Mutex<Vec<u64>> = Mutex::new(Vec::new());
static BLOCK_UPDATES: Mutex<Option<std::collections::HashMap<u64, crate::adblock::Coalescer>>> = Mutex::new(None);
static HTML_FULLSCREEN: AtomicU64 = AtomicU64::new(0);
static WINDOW_WAS_FULLSCREEN: AtomicBool = AtomicBool::new(false);
pub static SYNC_PASSES: AtomicU64 = AtomicU64::new(0);
static UI_HIDDEN: Mutex<Vec<u64>> = Mutex::new(Vec::new());

pub fn covers_window(fullscreen: u64, active: Option<u64>) -> bool {
    fullscreen != 0 && active == Some(fullscreen)
}

fn page_covers_window(app: &AppHandle, window: u64) -> bool {
    let active = app.state::<AppState>().windows().active(window);
    covers_window(HTML_FULLSCREEN.load(Ordering::SeqCst), active)
}

pub fn set_html_fullscreen(app: &AppHandle, tab: u64, on: bool) {
    let Ok(owner) = window_of_tab(app, tab) else { return };
    let Some(window) = app.get_window(&labels::win(owner)) else { return };
    let current = HTML_FULLSCREEN.load(Ordering::SeqCst);
    if on {
        pane_focused(app, tab);
        if current == 0 {
            WINDOW_WAS_FULLSCREEN.store(window.is_fullscreen().unwrap_or(false), Ordering::SeqCst);
        }
        HTML_FULLSCREEN.store(tab, Ordering::SeqCst);
        crate::palette::close(app, owner);
        let _ = window.set_fullscreen(true);
    } else if current == tab {
        HTML_FULLSCREEN.store(0, Ordering::SeqCst);
        let _ = window.set_fullscreen(WINDOW_WAS_FULLSCREEN.load(Ordering::SeqCst));
    }
    sync(app, owner);
}

fn release_closed_fullscreen(app: &AppHandle, window: u64) {
    let current = HTML_FULLSCREEN.load(Ordering::SeqCst);
    if current != 0 && !app.state::<AppState>().windows().all_tab_ids().contains(&current) {
        HTML_FULLSCREEN.store(0, Ordering::SeqCst);
        if let Some(window) = app.get_window(&labels::win(window)) {
            let _ = window.set_fullscreen(WINDOW_WAS_FULLSCREEN.load(Ordering::SeqCst));
        }
    }
}

pub fn exclusive<T>(work: impl FnOnce() -> T) -> T {
    let _turn = OPERATIONS.lock().unwrap_or_else(|e| e.into_inner());
    work()
}

pub fn orphans<'a>(labels: impl IntoIterator<Item = &'a String>, ids: &[u64]) -> Vec<String> {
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

fn rect(area: Area) -> Rect {
    Rect {
        position: LogicalPosition::new(area.x, area.y).into(),
        size: LogicalSize::new(area.width, area.height).into(),
    }
}

pub fn areas(app: &AppHandle, id: u64) -> Option<(Area, Area)> {
    let window = app.get_window(&labels::win(id))?;
    let size = window.inner_size().ok()?.to_logical::<f64>(window.scale_factor().ok()?);
    let chrome = if page_covers_window(app, id) {
        0.0
    } else {
        let split = app.state::<AppState>().windows().split(id).is_some() && split::fits(size.width);
        chrome_height(app.state::<AppState>().settings.get().bookmarks_bar) + if split { split::STRIP } else { 0.0 }
    };
    Some(layout(size.width, size.height, chrome))
}

pub fn sync_all(app: &AppHandle) {
    let windows: Vec<u64> = app.state::<AppState>().windows().all().iter().map(|w| w.id).collect();
    for window in windows {
        sync(app, window);
    }
}

pub fn sync(app: &AppHandle, window: u64) {
    let Some((ui, page)) = areas(app, window) else { return };
    SYNC_PASSES.fetch_add(1, Ordering::Relaxed);
    let (ids, active) = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        (windows.ids(window), windows.active(window))
    };
    release_closed_fullscreen(app, window);
    if let Some(webview) = app.get_webview(&labels::ui(window)) {
        let _ = webview.set_bounds(rect(ui));
        let hidden = ui.height == 0.0;
        let mut hiding = UI_HIDDEN.lock().unwrap_or_else(|e| e.into_inner());
        if hiding.contains(&window) != hidden {
            hiding.retain(|w| *w != window);
            if hidden {
                hiding.push(window);
            }
            let _ = if hidden { webview.hide() } else { webview.show() };
        }
    }
    let view = shown_split(app, window, page);
    let mut shown: Vec<(u64, Area)> = match view {
        Some((s, p)) => vec![(s.left, p.left), (s.right, p.right)],
        None => active.map(|id| (id, page)).into_iter().collect(),
    };
    shown.sort_by(|a, b| a.1.width.total_cmp(&b.1.width));
    for id in &ids {
        if !shown.iter().any(|(s, _)| s == id) {
            if let Some(webview) = app.get_webview(&tab_label(*id)) {
                let _ = webview.hide();
                crate::webview2::memory_target(&webview, true);
            }
        }
    }
    for (id, area) in shown {
        let Some(webview) = app.get_webview(&tab_label(id)) else { continue };
        crate::webview2::memory_target(&webview, false);
        let _ = webview.set_bounds(rect(area));
        let _ = webview.show();
    }
    let open = app.state::<AppState>().windows().split(window).is_some();
    split::place_bar(app, window, view.map(|(_, p)| p.bar), open);
    crate::find::layout(app, window);
    crate::palette::layout(app, window);
}

fn shown_split(app: &AppHandle, window: u64, page: Area) -> Option<(Split, Panes)> {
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
        crate::palette::tab_changed(app, window);
        emit_update(app, window);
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

pub fn resized(app: &AppHandle, window: u64) {
    sync(app, window);
    emit_split(app, window);
}

fn emit_split(app: &AppHandle, id: u64) {
    let _ = app.emit_to(labels::ui(id), "split:update", split_info(app, id));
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

pub fn create(app: &AppHandle, window: u64, input: Option<String>) -> Result<u64, String> {
    exclusive(|| {
        let created = create_now(app, window, input);
        reconcile(app);
        created
    })
}

fn create_now(app: &AppHandle, window: u64, input: Option<String>) -> Result<u64, String> {
    let state = app.state::<AppState>();
    let settings = state.settings.get();
    let private = state.windows().is_private(window);
    let url = new_tab_url(private, input.as_deref(), &settings.search_engine, &settings.homepage);
    let target = to_webview_url(&url).parse().map_err(|e| format!("invalid url: {e}"))?;
    let id = state.windows().add_tab(window, &url)?;
    if let Err(error) = build(app, window, id, target) {
        let _ = state.windows().list(window).map(|list| list.remove(id));
        sync(app, window);
        emit_update(app, window);
        return Err(error);
    }
    crate::find::tab_changed(app, window, id);
    crate::palette::tab_changed(app, window);
    sync(app, window);
    emit_update(app, window);
    Ok(id)
}

fn build(app: &AppHandle, owner: u64, id: u64, target: tauri::Url) -> Result<(), String> {
    let window = app.get_window(&labels::win(owner)).ok_or("no such window")?;
    let (_, page) = areas(app, owner).ok_or("no window size")?;
    let opener = app.clone();
    let flood = std::sync::Mutex::new(Vec::<u64>::new());
    let guard = app.clone();
    let titled = app.clone();
    let loaded = app.clone();
    let private = app.state::<AppState>().windows().is_private(owner);
    let builder = crate::theme::style(app, crate::private::configure(WebviewBuilder::new(tab_label(id), WebviewUrl::External(target)), owner, private))
        .initialization_script(webview2::DENIED_QUERIES)
        .initialization_script(webview2::HIDE_TAURI)
        .initialization_script(webview2::WHEEL_ZOOM)
        .on_navigation(move |target| match allow_navigation(&guard, id, target.as_str()) {
            security::Verdict::Allow => true,
            security::Verdict::External => {
                security::open_external(&from_webview_url(target.as_str()));
                false
            }
            security::Verdict::Block => false,
        })
        .on_document_title_changed(move |webview, title| {
            let url = webview.url().map(|u| from_webview_url(u.as_str())).unwrap_or_default();
            let state = titled.state::<AppState>();
            let private = state.windows().is_private_tab(id);
            if !private && state.history.set_title(&url, Some(&title)) {
                let _ = titled.emit("history:changed", ());
            }
            update(&titled, id, |tab| tab.title = Some(title));
        })
        .on_page_load(move |webview, payload| {
            let url = from_webview_url(payload.url().as_str());
            let started = matches!(payload.event(), PageLoadEvent::Started);
            update(&loaded, id, |tab| {
                let same_page = tab.url == tidy_url(&url);
                tab.url = tidy_url(&url);
                tab.loading = started;
                if started {
                    tab.favicon = None;
                    if !same_page {
                        tab.title = None;
                    }
                }
            });
            apply_zoom(&loaded, &webview, id);
            if started {
                crate::auth::navigated(&loaded, id, &url);
                crate::prompt::navigated(&loaded, id, &url);
            } else {
                crate::auth::loaded(&loaded, id);
            }
            if !started {
                webview2::refresh(&webview, loaded.clone(), id);
            }
        })
        .on_new_window(move |opened, _| {
            let opened = from_webview_url(opened.as_str());
            let from = opener.state::<AppState>().windows().tab(id).map(|t| t.url.clone()).unwrap_or_default();
            match security::page_navigation(&opened, &from) {
                security::Verdict::Allow => {
                    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
                    if security::flood_allows(&mut flood.lock().unwrap_or_else(|e| e.into_inner()), now) {
                        let app = opener.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Ok(window) = window_of_tab(&app, id) {
                                let _ = create(&app, window, Some(opened));
                            }
                        });
                    }
                }
                security::Verdict::External => security::open_external(&opened),
                security::Verdict::Block => {}
            }
            NewWindowResponse::Deny
        });
    window.add_child(builder, LogicalPosition::new(page.x, page.y), LogicalSize::new(page.width, page.height)).map_err(|e| e.to_string())?;
    if let Some(webview) = app.get_webview(&tab_label(id)) {
        webview2::lock_down(&webview, Some(id));
        let fullscreen = app.clone();
        webview2::watch_fullscreen(&webview, move |on| set_html_fullscreen(&fullscreen, id, on));
        crate::shortcuts::watch(app, &webview);
        let wheel = app.clone();
        webview2::watch_wheel(&webview, move |dir| {
            let app = wheel.clone();
            tauri::async_runtime::spawn(async move {
                let _ = crate::nav::zoom_tab(&app, id, dir);
            });
        });
        crate::context_menu::watch(app, &webview);
        crate::downloads::watch(app, &webview, id);
        crate::auth::watch(app, &webview, id);
        let blocker = app.clone();
        webview2::watch_requests(&webview, move |url, kind| {
            let state = blocker.state::<AppState>();
            let source = state.windows().tab(id).map(|t| shown_url(&if t.loading { t.nav_url.clone().unwrap_or(t.url.clone()) } else { t.url.clone() }));
            let blocked = state.adblock.decide(id, url, &source.unwrap_or_default(), kind) == crate::adblock::Verdict::Block;
            if blocked {
                blocked_changed(&blocker, id);
            }
            blocked
        });
        webview2::attach(&webview, app.clone(), id);
    }
    Ok(())
}

fn blocked_changed(app: &AppHandle, id: u64) {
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
    update(app, id, |tab| tab.blocked = 0);
}

fn revive(app: &AppHandle, id: u64) -> Result<(), String> {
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
    let ids = app.state::<AppState>().windows().ids(window);
    for id in ids.into_iter().filter(|id| *id != keep) {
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
    crate::palette::tab_changed(app, window);
    crate::webview2::forget_tab(id);
    app.state::<AppState>().adblock.forget(id);
    app.state::<AppState>().reader.forget(id);
    if let Some(m) = BLOCK_UPDATES.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        m.remove(&id);
    }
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
            crate::palette::tab_changed(app, from);
        }
        sync(app, from);
        emit_update(app, from);
    }
    crate::find::tab_changed(app, to, id);
    crate::palette::tab_changed(app, to);
    revive(app, id)?;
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

fn activate_now(app: &AppHandle, id: u64) -> Result<(), String> {
    let window = window_of_tab(app, id)?;
    app.state::<AppState>().windows().list(window).ok_or("no such window")?.activate(id)?;
    crate::find::tab_changed(app, window, id);
    crate::palette::tab_changed(app, window);
    revive(app, id)?;
    sync(app, window);
    if let Some(webview) = app.get_webview(&tab_label(id)) {
        let _ = webview.set_focus();
    }
    emit_update(app, window);
    Ok(())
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

    #[test]
    fn cycling_wraps_around_both_ways() {
        assert_eq!(cycled(&[1, 2, 3], Some(1), 1), Some(2));
        assert_eq!(cycled(&[1, 2, 3], Some(3), 1), Some(1));
        assert_eq!(cycled(&[1, 2, 3], Some(1), -1), Some(3));
        assert_eq!(cycled(&[7], Some(7), 1), Some(7));
        assert_eq!(cycled(&[1, 2], None, 1), None);
        assert_eq!(cycled(&[], None, 1), None);
    }

    #[test]
    fn the_nth_tab_is_chosen_and_nine_is_the_last() {
        let ids = [4, 5, 6];
        assert_eq!(nth_id(&ids, 1), Some(4));
        assert_eq!(nth_id(&ids, 3), Some(6));
        assert_eq!(nth_id(&ids, 4), None);
        assert_eq!(nth_id(&ids, 9), Some(6));
        assert_eq!(nth_id(&ids, 0), None);
        assert_eq!(nth_id(&[], 9), None);
    }

    #[test]
    fn the_page_fills_the_window_under_the_interface() {
        let (ui, page) = layout(1200.0, 800.0, chrome_height(false));
        assert_eq!(ui, Area { x: 0.0, y: 0.0, width: 1200.0, height: 80.0 });
        assert_eq!(page, Area { x: 0.0, y: 80.0, width: 1200.0, height: 720.0 });
        let (ui, page) = layout(900.0, 600.0, chrome_height(true));
        assert_eq!((ui.height, page.y, page.height), (112.0, 112.0, 488.0));
    }

    #[test]
    fn a_window_smaller_than_the_interface_leaves_no_page() {
        let (ui, page) = layout(480.0, 50.0, chrome_height(true));
        assert_eq!((ui.height, page.y, page.height), (50.0, 50.0, 0.0));
    }

    #[test]
    fn only_the_fullscreen_tab_covers_the_window_while_it_is_active() {
        assert!(covers_window(3, Some(3)));
        assert!(!covers_window(3, Some(2)));
        assert!(!covers_window(0, Some(3)));
        assert!(!covers_window(3, None));
    }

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
