// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::i18n::translate;
use crate::labels;
use crate::protocol::{from_webview_url, to_webview_url};
use crate::security;
use crate::split::{self, Panes, Split};
use crate::state::AppState;
use crate::url::resolve_input;
use crate::webview2;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, WebviewUrl};

pub const UI_HEIGHT: f64 = 80.0;
pub const BOOKMARKS_BAR_HEIGHT: f64 = 32.0;
pub const WELCOME: &str = "guppy://welcome";
pub const PRIVATE: &str = "guppy://private";
const MAX_CLOSED: usize = 20;

#[derive(Debug, Clone, PartialEq)]
pub struct Tab {
    pub id: u64,
    pub url: String,
    pub title: Option<String>,
    pub favicon: Option<String>,
    pub loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub discarded: bool,
    pub nav_url: Option<String>,
    pub zoom: u32,
    pub trusted: bool,
    pub stopped: bool,
    pub nav_id: u64,
    pub superseded: u64,
    pub downloading: bool,
    pub blocked: u64,
    pub fresh: bool,
    pub inactive_since: Option<Instant>,
}

impl Tab {
    fn new(id: u64, url: &str) -> Self {
        Tab {
            id,
            url: tidy_url(url),
            title: None,
            favicon: None,
            loading: true,
            can_go_back: false,
            can_go_forward: false,
            discarded: false,
            nav_url: None,
            zoom: crate::zoom::DEFAULT,
            trusted: true,
            stopped: false,
            nav_id: 0,
            superseded: 0,
            downloading: false,
            blocked: 0,
            fresh: true,
            inactive_since: None,
        }
    }
}

#[derive(Debug, Default)]
pub struct TabList {
    last_id: u64,
    tabs: Vec<Tab>,
    active: Option<u64>,
    split: Option<Split>,
    closed: Vec<String>,
}

#[derive(Debug, PartialEq)]
pub struct Removal {
    pub next_active: Option<u64>,
}

impl TabList {
    #[cfg(test)]
    pub fn add(&mut self, url: &str) -> u64 {
        self.add_with_id(self.last_id + 1, url)
    }

    pub fn add_with_id(&mut self, id: u64, url: &str) -> u64 {
        self.leave_active();
        self.last_id = self.last_id.max(id);
        self.tabs.push(Tab::new(id, url));
        self.route(id);
        id
    }

    pub fn detach(&mut self, id: u64) -> Result<(Tab, Removal), String> {
        let tab = self.get(id).cloned().ok_or_else(|| format!("Unknown tab: {id}"))?;
        let removal = self.remove_with(id, false)?;
        Ok((tab, removal))
    }

    pub fn adopt(&mut self, mut tab: Tab, index: Option<usize>) -> Result<(), String> {
        if self.get(tab.id).is_some() {
            return Err(format!("Tab {} is already here", tab.id));
        }
        self.leave_active();
        tab.inactive_since = None;
        self.active = Some(tab.id);
        self.split = None;
        let at = index.map_or(self.tabs.len(), |i| i.min(self.tabs.len()));
        self.tabs.insert(at, tab);
        Ok(())
    }

    pub fn reorder(&mut self, id: u64, index: usize) -> Result<(), String> {
        let tab = self.tabs.remove(self.index_of(id)?);
        self.tabs.insert(index.min(self.tabs.len()), tab);
        Ok(())
    }

    pub fn remove(&mut self, id: u64) -> Result<Removal, String> {
        self.remove_with(id, true)
    }

    pub fn remove_with(&mut self, id: u64, remember: bool) -> Result<Removal, String> {
        let index = self.index_of(id)?;
        let gone = self.tabs.remove(index);
        let url = tidy_url(&shown_url(&gone.url));
        if remember && !url.is_empty() && url != WELCOME && url != PRIVATE {
            self.closed.push(url);
            if self.closed.len() > MAX_CLOSED {
                self.closed.remove(0);
            }
        }
        let other = self.split.and_then(|s| s.without(id));
        if other.is_some() {
            self.split = None;
        }
        if self.active == Some(id) {
            let neighbour = self.tabs.get(index).or_else(|| self.tabs.get(index.wrapping_sub(1))).map(|t| t.id);
            self.active = other.or(neighbour);
            self.enter_active();
        }
        Ok(Removal { next_active: self.active })
    }

    pub fn activate(&mut self, id: u64) -> Result<(), String> {
        self.index_of(id)?;
        if self.active != Some(id) {
            self.leave_active();
            self.route(id);
            self.enter_active();
        }
        Ok(())
    }

    fn route(&mut self, id: u64) {
        if let (Some(split), Some(active)) = (self.split, self.active) {
            self.split = Some(split.activate(active, id).0);
        }
        self.active = Some(id);
    }

    pub fn split(&self) -> Option<Split> {
        self.split
    }

    pub fn open_split(&mut self, other: u64) -> Result<(), String> {
        self.index_of(other)?;
        match self.active {
            Some(active) if active != other => {
                self.split = Some(Split::new(active, other));
                Ok(())
            }
            _ => Err(format!("Cannot split tab {other} with itself")),
        }
    }

    pub fn close_split(&mut self) {
        self.split = None;
    }

    pub fn set_split_ratio(&mut self, ratio: f64) -> bool {
        match self.split.as_mut() {
            Some(split) if split.ratio != ratio => {
                split.ratio = ratio;
                true
            }
            _ => false,
        }
    }

    fn leave_active(&mut self) {
        let active = self.active;
        self.update(active.unwrap_or_default(), |tab| tab.inactive_since = Some(Instant::now()));
    }

    fn enter_active(&mut self) {
        let active = self.active;
        self.update(active.unwrap_or_default(), |tab| tab.inactive_since = None);
    }

    pub fn sleepers(&self, now: Instant, delay: Duration) -> Vec<u64> {
        let idle = |since: Instant| now.checked_duration_since(since).is_some_and(|d| d > delay);
        self.tabs
            .iter()
            .filter(|t| self.active != Some(t.id) && !self.split.is_some_and(|s| s.has(t.id)))
            .filter(|t| !t.discarded && !t.loading && !t.downloading)
            .filter(|t| t.inactive_since.is_some_and(idle))
            .map(|t| t.id)
            .collect()
    }

    pub fn update(&mut self, id: u64, change: impl FnOnce(&mut Tab)) -> bool {
        match self.tabs.iter_mut().find(|t| t.id == id) {
            Some(tab) => {
                change(tab);
                true
            }
            None => false,
        }
    }

    pub fn can_reopen(&self) -> bool {
        !self.closed.is_empty()
    }

    pub fn reopen(&mut self) -> Option<String> {
        self.closed.pop()
    }

    pub fn get(&self, id: u64) -> Option<&Tab> {
        self.tabs.iter().find(|t| t.id == id)
    }

    pub fn ids(&self) -> Vec<u64> {
        self.tabs.iter().map(|t| t.id).collect()
    }

    pub fn active(&self) -> Option<u64> {
        self.active
    }

    pub fn tabs(&self) -> &[Tab] {
        &self.tabs
    }

    pub fn snapshot(&self) -> Value {
        let kept: Vec<&Tab> = self.tabs.iter().filter(|t| restorable(&t.url)).collect();
        let active = kept.iter().position(|t| self.active == Some(t.id)).map_or(-1, |i| i as i64);
        json!({ "urls": kept.iter().map(|t| t.url.as_str()).collect::<Vec<_>>(), "active": active })
    }

    fn index_of(&self, id: u64) -> Result<usize, String> {
        self.tabs.iter().position(|t| t.id == id).ok_or_else(|| format!("Unknown tab: {id}"))
    }
}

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

pub fn id_of_label(label: &str) -> Option<u64> {
    label.strip_prefix("tab-")?.parse().ok()
}

pub fn tab_label(id: u64) -> String {
    format!("tab-{id}")
}

pub fn start_url(input: Option<&str>, engine: &str, homepage: &str) -> String {
    input
        .and_then(|text| resolve_input(text, engine))
        .or_else(|| resolve_input(homepage, engine))
        .unwrap_or_else(|| homepage.to_string())
}

pub fn new_tab_url(private: bool, input: Option<&str>, engine: &str, homepage: &str) -> String {
    match (private, input) {
        (true, None) => PRIVATE.into(),
        _ => start_url(input, engine, homepage),
    }
}

pub fn tidy_url(url: &str) -> String {
    match url.strip_prefix("guppy://").and_then(|rest| rest.strip_suffix('/')) {
        Some(name) if !name.is_empty() && name.chars().all(|c| c.is_ascii_lowercase()) => format!("guppy://{name}"),
        _ => url.to_string(),
    }
}

pub fn shown_url(url: &str) -> String {
    if let Some(origin) = crate::reader::origin_of(url) {
        return origin;
    }
    if let Ok(parsed) = url::Url::parse(url) {
        if parsed.scheme() == "guppy" && parsed.host_str() == Some("error") {
            let failed = parsed.query_pairs().find(|(key, _)| key == "u").map(|(_, value)| value.into_owned());
            if let Some(failed) = failed.filter(|u| ["http:", "https:", "file:"].iter().any(|p| u.to_ascii_lowercase().starts_with(p))) {
                return failed;
            }
        }
    }
    url.to_string()
}

pub fn is_error_page(url: &str) -> bool {
    shown_url(url) != url && !crate::reader::is_reader(url)
}

pub fn display_title(url: &str, shown: &str, title: Option<&str>, language: &str) -> String {
    let own = if shown == url || crate::reader::is_reader(url) { title.filter(|t| !t.is_empty()) } else { None };
    match own {
        Some(title) => title.to_string(),
        None if !shown.is_empty() => shown.to_string(),
        None => translate(language, "tabs.new", &[]),
    }
}

pub fn error_url(failed: &str, code: &str) -> Option<String> {
    let lower = failed.to_ascii_lowercase();
    if !["http:", "https:", "file:"].iter().any(|p| lower.starts_with(p)) {
        return None;
    }
    let query = url::form_urlencoded::Serializer::new(String::new()).append_pair("u", failed).append_pair("d", code).finish();
    Some(format!("guppy://error?{query}"))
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

pub fn is_same_document(current: &str, target: &str) -> bool {
    current != target && current.split('#').next() == target.split('#').next()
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
    fn fragment_change_is_the_same_document_but_a_reload_is_not() {
        assert!(is_same_document("https://a.org/p", "https://a.org/p#top"));
        assert!(is_same_document("https://a.org/p#a", "https://a.org/p#b"));
        assert!(!is_same_document("https://a.org/p#a", "https://a.org/p#a"));
        assert!(!is_same_document("https://a.org/p", "https://a.org/q#top"));
    }

    fn list(n: usize) -> TabList {
        let mut list = TabList::default();
        for _ in 0..n {
            let id = list.add("guppy://home");
            list.update(id, |tab| tab.loading = false);
        }
        list
    }

    #[test]
    fn only_tab_webviews_without_a_listed_tab_are_orphans() {
        let labels: Vec<String> = ["main", "tab-x", "tab-1", "tab-2", "tab-7"].iter().map(|l| l.to_string()).collect();
        assert_eq!(orphans(&labels, &[2]), vec!["tab-1".to_string(), "tab-7".to_string()]);
        assert!(orphans(&labels, &[1, 2, 7]).is_empty());
        assert!(orphans(&labels, &[]).len() == 3);
    }

    #[test]
    fn reordering_keeps_the_active_tab_and_clamps_the_index() {
        let mut list = list(3);
        list.reorder(1, 1).unwrap();
        assert_eq!(list.ids(), [2, 1, 3]);
        list.reorder(2, 99).unwrap();
        assert_eq!((list.ids(), list.active()), (vec![1, 3, 2], Some(3)));
        assert!(list.reorder(9, 0).is_err());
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
    fn only_idle_background_tabs_are_chosen_to_sleep() {
        let mut list = list(5);
        let later = Instant::now() + Duration::from_secs(120);
        let minute = Duration::from_secs(60);
        assert_eq!(list.sleepers(later, minute), vec![1, 2, 3, 4]);
        list.update(1, |t| t.loading = true);
        list.update(2, |t| t.downloading = true);
        list.update(3, |t| t.discarded = true);
        assert_eq!(list.sleepers(later, minute), vec![4]);
        assert!(list.sleepers(later, Duration::from_secs(600)).is_empty());
        list.activate(4).unwrap();
        assert_eq!(list.sleepers(later, minute), vec![5]);
        list.activate(5).unwrap();
        assert_eq!(list.get(4).unwrap().inactive_since.is_some(), true);
        assert_eq!(list.get(5).unwrap().inactive_since, None);
    }

    #[test]
    fn closing_the_active_tab_wakes_the_neighbour_clock() {
        let mut list = list(3);
        list.remove(3).unwrap();
        assert_eq!(list.get(2).unwrap().inactive_since, None);
        assert!(list.get(1).unwrap().inactive_since.is_some());
    }

    #[test]
    fn ids_are_unique_and_never_reused() {
        let mut list = list(3);
        assert_eq!(list.ids(), vec![1, 2, 3]);
        list.remove(3).unwrap();
        assert_eq!(list.add("guppy://home"), 4);
    }

    #[test]
    fn a_new_tab_becomes_active() {
        let mut list = list(2);
        assert_eq!(list.active(), Some(2));
        list.activate(1).unwrap();
        assert_eq!(list.active(), Some(1));
        assert_eq!(list.add("https://a.org"), 3);
        assert_eq!(list.active(), Some(3));
    }

    #[test]
    fn closing_the_active_tab_activates_the_right_neighbour_else_the_left_one() {
        let mut list = list(4);
        list.activate(2).unwrap();
        assert_eq!(list.remove(2).unwrap().next_active, Some(3));
        assert_eq!(list.remove(4).unwrap().next_active, Some(3));
        assert_eq!(list.remove(3).unwrap().next_active, Some(1));
        assert_eq!(list.remove(1).unwrap().next_active, None);
        assert!(list.ids().is_empty());
    }

    #[test]
    fn closing_an_inactive_tab_keeps_the_active_one() {
        let mut list = list(3);
        list.activate(1).unwrap();
        assert_eq!(list.remove(2).unwrap().next_active, Some(1));
        assert_eq!(list.ids(), vec![1, 3]);
    }

    #[test]
    fn an_unknown_tab_is_refused() {
        let mut list = list(1);
        assert_eq!(list.remove(9), Err("Unknown tab: 9".to_string()));
        assert_eq!(list.activate(9), Err("Unknown tab: 9".to_string()));
        assert_eq!(list.ids(), vec![1]);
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
    fn a_private_window_opens_its_own_page_instead_of_the_home_page() {
        assert_eq!(new_tab_url(true, None, "google", "https://a.org/"), "guppy://private");
        assert_eq!(new_tab_url(true, Some("https://b.org/"), "google", "https://a.org/"), "https://b.org/");
        assert_eq!(new_tab_url(false, None, "google", "https://a.org/"), "https://a.org/");
    }

    #[test]
    fn the_start_address_comes_from_the_input_else_the_home_page() {
        assert_eq!(start_url(Some("https://a.org/x"), "google", "guppy://home"), "https://a.org/x");
        assert_eq!(start_url(None, "google", "guppy://home"), "guppy://home");
        assert_eq!(start_url(Some("  "), "google", "https://h.org"), "https://h.org");
        assert!(start_url(Some("hello world"), "duckduckgo", "guppy://home").starts_with("https://duckduckgo.com/"));
    }

    #[test]
    fn internal_addresses_lose_their_trailing_slash() {
        assert_eq!(tidy_url("guppy://home/"), "guppy://home");
        assert_eq!(tidy_url("guppy://home"), "guppy://home");
        assert_eq!(tidy_url("https://a.org/"), "https://a.org/");
    }

    #[test]
    fn the_error_page_shows_the_failed_address() {
        let page = error_url("http://127.0.0.1:9/x?a=1&b=2", "net::ERR_CONNECTION_REFUSED").unwrap();
        assert_eq!(shown_url(&page), "http://127.0.0.1:9/x?a=1&b=2");
        assert_eq!(display_title(&page, &shown_url(&page), Some("Error"), "en"), "http://127.0.0.1:9/x?a=1&b=2");
        assert_eq!(shown_url("guppy://error?u=javascript%3Aalert(1)"), "guppy://error?u=javascript%3Aalert(1)");
        assert_eq!(error_url("guppy://home", "x"), None);
        assert_eq!(error_url("javascript:1", "x"), None);
    }

    #[test]
    fn the_reader_page_shows_its_origin_and_keeps_its_own_title() {
        let page = crate::reader::reader_url("https://a.test/x?a=1&b=2#top");
        assert_eq!(shown_url(&page), "https://a.test/x?a=1&b=2#top");
        assert_eq!(shown_url("guppy://reader?u=https://a.test/x"), "https://a.test/x");
        assert_eq!(shown_url("guppy://reader?u=javascript%3Aalert(1)"), "guppy://reader?u=javascript%3Aalert(1)");
        let shown = shown_url(&page);
        assert_eq!(display_title(&page, &shown, Some("The article"), "en"), "The article");
        assert_eq!(display_title(&page, &shown, None, "en"), "https://a.test/x?a=1&b=2#top");
        assert!(!is_error_page(&page));
        assert!(!is_error_page("https://a.test/"));
        assert!(is_error_page(&error_url("https://a.test/", "x").unwrap()));
    }

    #[test]
    fn the_title_falls_back_to_the_address_then_to_a_localized_name() {
        assert_eq!(display_title("https://a.org/", "https://a.org/", Some("Page A"), "en"), "Page A");
        assert_eq!(display_title("https://a.org/", "https://a.org/", Some(""), "en"), "https://a.org/");
        assert_eq!(display_title("", "", None, "en"), "New tab");
        assert_eq!(display_title("", "", None, "fr"), "Nouvel onglet");
    }

    #[test]
    fn updating_a_tab_reports_whether_it_exists() {
        let mut list = list(1);
        assert!(list.update(1, |tab| tab.loading = true));
        assert!(list.tabs()[0].loading);
        assert!(!list.update(9, |tab| tab.loading = false));
    }

    #[test]
    fn closed_tabs_are_reopened_latest_first_with_a_cap_of_twenty() {
        let mut list = TabList::default();
        for n in 0..25 {
            list.add(&format!("https://a.org/{n}"));
        }
        for id in list.ids() {
            list.remove(id).unwrap();
        }
        assert_eq!(list.reopen().as_deref(), Some("https://a.org/24"));
        let mut left = 1;
        while list.reopen().is_some() {
            left += 1;
        }
        assert_eq!(left, 20);
    }

    #[test]
    fn the_welcome_screen_and_blank_tabs_are_never_reopened() {
        let mut list = TabList::default();
        let welcome = list.add(WELCOME);
        let blank = list.add("");
        let home = list.add("guppy://home/");
        let failed = list.add("guppy://error?u=http%3A%2F%2Fa.org%2F&d=x");
        for id in [welcome, blank, home, failed] {
            list.remove(id).unwrap();
        }
        assert_eq!(list.reopen().as_deref(), Some("http://a.org/"));
        assert_eq!(list.reopen().as_deref(), Some("guppy://home"));
        assert_eq!(list.reopen(), None);
    }

    #[test]
    fn the_private_notice_page_is_never_reopened() {
        let mut list = TabList::default();
        let notice = list.add(PRIVATE);
        list.remove(notice).unwrap();
        assert_eq!(list.reopen(), None);
    }

    #[test]
    fn the_snapshot_keeps_the_pages_and_the_active_rank_among_them() {
        let mut list = TabList::default();
        list.add("https://a.example/");
        list.add("guppy://home");
        let b = list.add("guppy://settings");
        list.add(WELCOME);
        list.add("guppy://downloads");
        list.add("");
        list.activate(b).unwrap();
        assert_eq!(list.snapshot(), json!({ "urls": ["https://a.example/", "guppy://settings"], "active": 1 }));
        list.activate(list.ids()[1]).unwrap();
        assert_eq!(list.snapshot()["active"], -1);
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

    fn split_list() -> TabList {
        let mut list = list(4);
        list.activate(2).unwrap();
        list.open_split(3).unwrap();
        list
    }

    #[test]
    fn the_ratio_changes_only_inside_a_view_and_reports_whether_it_moved() {
        let mut lone = list(2);
        assert!(!lone.set_split_ratio(0.3));
        let mut list = split_list();
        assert!(list.set_split_ratio(0.3));
        assert!(!list.set_split_ratio(0.3));
        assert_eq!(list.split().map(|s| s.ratio), Some(0.3));
        list.close_split();
        assert!(!list.set_split_ratio(0.6));
    }

    #[test]
    fn a_view_needs_two_distinct_tabs_of_the_list() {
        let mut list = list(3);
        assert_eq!(list.split(), None);
        assert!(list.open_split(3).is_err());
        assert!(list.open_split(9).is_err());
        assert_eq!(list.split(), None);
        list.open_split(1).unwrap();
        assert_eq!(list.split(), Some(Split::new(3, 1)));
        list.close_split();
        assert_eq!(list.split(), None);
        assert_eq!(list.active(), Some(3));
    }

    #[test]
    fn choosing_a_tab_of_the_pair_only_switches_the_active_pane() {
        let mut list = split_list();
        assert_eq!((list.active(), list.split()), (Some(2), Some(Split::new(2, 3))));
        list.activate(3).unwrap();
        assert_eq!((list.active(), list.split()), (Some(3), Some(Split::new(2, 3))));
        list.activate(2).unwrap();
        assert_eq!((list.active(), list.split()), (Some(2), Some(Split::new(2, 3))));
    }

    #[test]
    fn choosing_another_tab_replaces_the_active_pane() {
        let mut list = split_list();
        list.activate(4).unwrap();
        assert_eq!((list.active(), list.split()), (Some(4), Some(Split::new(4, 3))));
        list.activate(3).unwrap();
        list.activate(1).unwrap();
        assert_eq!((list.active(), list.split()), (Some(1), Some(Split::new(4, 1))));
        let fresh = list.add("https://new.example/");
        assert_eq!((list.active(), list.split()), (Some(fresh), Some(Split::new(4, fresh))));
    }

    #[test]
    fn closing_either_tab_of_the_pair_ends_the_view_and_the_other_is_active() {
        for (closed, kept) in [(2, 3), (3, 2)] {
            let mut list = split_list();
            let removal = list.remove(closed).unwrap();
            assert_eq!((removal.next_active, list.active(), list.split()), (Some(kept), Some(kept), None));
        }
        let mut list = split_list();
        list.activate(3).unwrap();
        assert_eq!(list.remove(3).unwrap().next_active, Some(2));
        let mut list = split_list();
        assert_eq!(list.remove(4).unwrap().next_active, Some(2));
        assert_eq!(list.split(), Some(Split::new(2, 3)));
    }

    #[test]
    fn detaching_or_adopting_ends_the_view() {
        let mut list = split_list();
        let (tab, removal) = list.detach(3).unwrap();
        assert_eq!((removal.next_active, list.split()), (Some(2), None));
        let mut list = split_list();
        list.adopt(Tab { id: 9, ..tab }, None).unwrap();
        assert_eq!((list.active(), list.split()), (Some(9), None));
    }

    #[test]
    fn the_tabs_of_the_view_never_sleep() {
        let mut list = split_list();
        let later = Instant::now() + Duration::from_secs(120);
        let minute = Duration::from_secs(60);
        assert_eq!(list.sleepers(later, minute), vec![1, 4]);
        list.activate(4).unwrap();
        assert_eq!(list.sleepers(later, minute), vec![1, 2]);
        list.close_split();
        assert_eq!(list.sleepers(later, minute), vec![1, 2, 3]);
    }

    #[test]
    fn the_snapshot_ignores_the_view() {
        let mut plain = TabList::default();
        for n in 0..4 {
            plain.add(&format!("https://{n}.example/"));
        }
        plain.activate(2).unwrap();
        let mut split = TabList::default();
        split.add_with_id(1, "https://0.example/");
        for n in 1..4 {
            split.add(&format!("https://{n}.example/"));
        }
        split.activate(2).unwrap();
        split.open_split(3).unwrap();
        assert_eq!(split.snapshot(), plain.snapshot());
        split.activate(3).unwrap();
        assert_eq!(split.snapshot()["active"], 2);
        assert_eq!(split.snapshot()["urls"], plain.snapshot()["urls"]);
    }

    #[test]
    fn labels_map_back_to_ids() {
        assert_eq!(id_of_label("tab-12"), Some(12));
        assert_eq!(id_of_label(&labels::ui(1)), None);
        assert_eq!(id_of_label("tab-x"), None);
    }

    #[test]
    fn labels_follow_the_id() {
        assert_eq!(tab_label(12), "tab-12");
    }
}
