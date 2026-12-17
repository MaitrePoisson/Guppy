use crate::protocol::{from_webview_url, to_webview_url};
use crate::security;
use crate::state::AppState;
use crate::url::resolve_input;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::webview::{NewWindowResponse, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, WebviewUrl};

pub const MAIN_WINDOW: &str = "main";
pub const UI_LABEL: &str = "ui";
pub const UI_HEIGHT: f64 = 80.0;
pub const BOOKMARKS_BAR_HEIGHT: f64 = 32.0;

#[derive(Debug, Clone, PartialEq)]
pub struct Tab {
    pub id: u64,
    pub url: String,
}

#[derive(Debug, Default)]
pub struct TabList {
    last_id: u64,
    tabs: Vec<Tab>,
    active: Option<u64>,
}

#[derive(Debug, PartialEq)]
pub struct Removal {
    pub next_active: Option<u64>,
}

impl TabList {
    pub fn add(&mut self, url: &str) -> u64 {
        self.last_id += 1;
        self.tabs.push(Tab { id: self.last_id, url: url.to_string() });
        self.active = Some(self.last_id);
        self.last_id
    }

    pub fn remove(&mut self, id: u64) -> Result<Removal, String> {
        let index = self.index_of(id)?;
        self.tabs.remove(index);
        if self.active == Some(id) {
            self.active = self.tabs.get(index).or_else(|| self.tabs.get(index.wrapping_sub(1))).map(|t| t.id);
        }
        Ok(Removal { next_active: self.active })
    }

    pub fn activate(&mut self, id: u64) -> Result<(), String> {
        self.index_of(id)?;
        self.active = Some(id);
        Ok(())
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

pub fn tab_label(id: u64) -> String {
    format!("tab-{id}")
}

pub fn start_url(input: Option<&str>, engine: &str, homepage: &str) -> String {
    input
        .and_then(|text| resolve_input(text, engine))
        .or_else(|| resolve_input(homepage, engine))
        .unwrap_or_else(|| homepage.to_string())
}

pub fn states(state: &AppState) -> Vec<Value> {
    let list = state.tabs.lock().unwrap_or_else(|e| e.into_inner());
    let active = list.active();
    list.tabs()
        .iter()
        .map(|tab| {
            json!({
                "id": tab.id,
                "title": tab.url,
                "url": tab.url,
                "favicon": Value::Null,
                "loading": false,
                "canGoBack": false,
                "canGoForward": false,
                "active": active == Some(tab.id),
                "bookmarked": state.bookmarks.has(&tab.url),
            })
        })
        .collect()
}

pub fn new_list() -> Mutex<TabList> {
    Mutex::new(TabList::default())
}

fn rect(area: Area) -> Rect {
    Rect {
        position: LogicalPosition::new(area.x, area.y).into(),
        size: LogicalSize::new(area.width, area.height).into(),
    }
}

fn areas(app: &AppHandle) -> Option<(Area, Area)> {
    let window = app.get_window(MAIN_WINDOW)?;
    let size = window.inner_size().ok()?.to_logical::<f64>(window.scale_factor().ok()?);
    let chrome = chrome_height(app.state::<AppState>().settings.get().bookmarks_bar);
    Some(layout(size.width, size.height, chrome))
}

pub fn sync(app: &AppHandle) {
    let Some((ui, page)) = areas(app) else { return };
    if let Some(webview) = app.get_webview(UI_LABEL) {
        let _ = webview.set_bounds(rect(ui));
    }
    let (ids, active) = {
        let state = app.state::<AppState>();
        let list = state.tabs.lock().unwrap_or_else(|e| e.into_inner());
        (list.ids(), list.active())
    };
    for id in ids {
        let Some(webview) = app.get_webview(&tab_label(id)) else { continue };
        if active == Some(id) {
            let _ = webview.set_bounds(rect(page));
            let _ = webview.show();
        } else {
            let _ = webview.hide();
        }
    }
}

pub fn emit_update(app: &AppHandle) {
    let _ = app.emit_to(UI_LABEL, "tabs:update", states(&app.state::<AppState>()));
}

pub fn create(app: &AppHandle, input: Option<String>) -> Result<u64, String> {
    let state = app.state::<AppState>();
    let settings = state.settings.get();
    let url = start_url(input.as_deref(), &settings.search_engine, &settings.homepage);
    let target = to_webview_url(&url).parse().map_err(|e| format!("invalid url: {e}"))?;
    let window = app.get_window(MAIN_WINDOW).ok_or("no main window")?;
    let (_, page) = areas(app).ok_or("no window size")?;
    let id = state.tabs.lock().unwrap_or_else(|e| e.into_inner()).add(&url);
    let opener = app.clone();
    let builder = WebviewBuilder::new(tab_label(id), WebviewUrl::External(target)).on_new_window(move |opened, _| {
        let opened = from_webview_url(opened.as_str());
        if security::is_navigation_allowed(&opened, false) {
            let app = opener.clone();
            tauri::async_runtime::spawn(async move {
                let _ = create(&app, Some(opened));
            });
        }
        NewWindowResponse::Deny
    });
    let added = window.add_child(builder, LogicalPosition::new(page.x, page.y), LogicalSize::new(page.width, page.height));
    if let Err(error) = added {
        let _ = state.tabs.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        sync(app);
        emit_update(app);
        return Err(error.to_string());
    }
    sync(app);
    emit_update(app);
    Ok(id)
}

pub fn close(app: &AppHandle, id: u64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let empty = {
        let mut list = state.tabs.lock().unwrap_or_else(|e| e.into_inner());
        list.remove(id)?;
        list.tabs().is_empty()
    };
    if let Some(webview) = app.get_webview(&tab_label(id)) {
        let _ = webview.close();
    }
    if empty {
        create(app, None)?;
    } else {
        sync(app);
        emit_update(app);
    }
    Ok(())
}

pub fn activate(app: &AppHandle, id: u64) -> Result<(), String> {
    app.state::<AppState>().tabs.lock().unwrap_or_else(|e| e.into_inner()).activate(id)?;
    sync(app);
    if let Some(webview) = app.get_webview(&tab_label(id)) {
        let _ = webview.set_focus();
    }
    emit_update(app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(n: usize) -> TabList {
        let mut list = TabList::default();
        for _ in 0..n {
            list.add("guppy://home");
        }
        list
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
    fn the_start_address_comes_from_the_input_else_the_home_page() {
        assert_eq!(start_url(Some("https://a.org/x"), "google", "guppy://home"), "https://a.org/x");
        assert_eq!(start_url(None, "google", "guppy://home"), "guppy://home");
        assert_eq!(start_url(Some("  "), "google", "https://h.org"), "https://h.org");
        assert!(start_url(Some("hello world"), "duckduckgo", "guppy://home").starts_with("https://duckduckgo.com/"));
    }

    #[test]
    fn labels_follow_the_id() {
        assert_eq!(tab_label(12), "tab-12");
    }
}
