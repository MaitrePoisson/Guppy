// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::fullscreen::{page_covers_window, release_closed_fullscreen};
use super::split_view::{emit_split, shown_split};
use super::tab_label;
use crate::labels;
use crate::split;
use crate::state::AppState;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Rect};

pub const UI_HEIGHT: f64 = 80.0;

pub(super) const BOOKMARKS_BAR_HEIGHT: f64 = 32.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

pub(super) fn chrome_height(bookmarks_bar: bool) -> f64 {
    if bookmarks_bar {
        UI_HEIGHT + BOOKMARKS_BAR_HEIGHT
    } else {
        UI_HEIGHT
    }
}

pub(super) fn layout(width: f64, height: f64, chrome: f64) -> (Area, Area) {
    let ui = Area { x: 0.0, y: 0.0, width, height: chrome.min(height) };
    let page = Area { x: 0.0, y: ui.height, width, height: (height - chrome).max(0.0) };
    (ui, page)
}

static OPERATIONS: Mutex<()> = Mutex::new(());

static UI_HIDDEN: Mutex<Vec<u64>> = Mutex::new(Vec::new());

pub(super) fn forget_hidden(window: u64) {
    UI_HIDDEN.lock().unwrap_or_else(|e| e.into_inner()).retain(|w| *w != window);
}

pub static SYNC_PASSES: AtomicU64 = AtomicU64::new(0);

pub fn exclusive<T>(work: impl FnOnce() -> T) -> T {
    let _turn = OPERATIONS.lock().unwrap_or_else(|e| e.into_inner());
    work()
}

fn rect(area: Area) -> Rect {
    Rect {
        position: LogicalPosition::new(area.x, area.y).into(),
        size: LogicalSize::new(area.width, area.height).into(),
    }
}

pub fn areas_full(app: &AppHandle, id: u64) -> Option<(Area, Area)> {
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

pub fn areas(app: &AppHandle, id: u64) -> Option<(Area, Area)> {
    let (ui, page) = areas_full(app, id)?;
    Some((ui, crate::devtools::split_page(app, id, page)))
}

pub fn sync_all(app: &AppHandle) {
    let windows: Vec<u64> = app.state::<AppState>().windows().all().iter().map(|w| w.id).collect();
    for window in windows {
        sync(app, window);
    }
}

pub fn sync(app: &AppHandle, window: u64) {
    let Some((ui, full)) = areas_full(app, window) else { return };
    let page = crate::devtools::split_page(app, window, full);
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
    crate::clip::toast::relayout(app, window);
    crate::devtools::relayout(app, window, full);
    crate::clip::panel::relayout(app, window);
}

pub fn resized(app: &AppHandle, window: u64) {
    sync(app, window);
    emit_split(app, window);
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
