// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::state::AppState;
use crate::tabs::{self, Area};
use crate::{labels, shortcuts, theme, webview2};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Rect, WebviewUrl};

const PAGE: &str = "src/clip/clip.html";
pub const MIN_WIDTH: f64 = 240.0;
pub const MIN_HEIGHT: f64 = 160.0;
pub const BAR: f64 = 36.0;
pub const WIDTH: f64 = 360.0;
pub const HEIGHT: f64 = 440.0;
const MARGIN: f64 = 24.0;

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
pub struct Panel {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub collapsed: bool,
}

impl Panel {
    pub fn initial(page: Area) -> Panel {
        Panel { x: page.x + page.width - WIDTH - MARGIN, y: page.y + page.height - HEIGHT - MARGIN, width: WIDTH, height: HEIGHT, collapsed: false }
    }

    pub fn bounded(self, page: Area) -> Panel {
        let width = self.width.max(MIN_WIDTH).min(page.width);
        let height = self.height.max(MIN_HEIGHT).min(page.height);
        let shown = if self.collapsed { BAR.min(page.height) } else { height };
        let x = self.x.max(page.x).min(page.x + page.width - width);
        let y = self.y.max(page.y).min(page.y + page.height - shown);
        Panel { x, y, width, height, collapsed: self.collapsed }
    }

    pub fn area(self, page: Area) -> Area {
        let p = self.bounded(page);
        Area { x: p.x, y: p.y, width: p.width, height: if p.collapsed { BAR.min(page.height) } else { p.height } }
    }
}

#[derive(Default)]
struct Entry {
    open: bool,
    panel: Option<Panel>,
}

#[derive(Default)]
pub struct Panels(Mutex<HashMap<u64, Entry>>);

impl Panels {
    fn lock(&self) -> MutexGuard<'_, HashMap<u64, Entry>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn is_open(&self, window: u64) -> bool {
        self.lock().get(&window).is_some_and(|e| e.open)
    }

    fn set_open(&self, window: u64, open: bool) -> bool {
        std::mem::replace(&mut self.lock().entry(window).or_default().open, open)
    }

    fn panel(&self, window: u64, page: Area) -> Panel {
        *self.lock().entry(window).or_default().panel.get_or_insert_with(|| Panel::initial(page))
    }

    fn update(&self, window: u64, page: Area, change: impl FnOnce(&mut Panel)) {
        let mut guard = self.lock();
        let panel = guard.entry(window).or_default().panel.get_or_insert_with(|| Panel::initial(page));
        change(panel);
        *panel = panel.bounded(page);
    }

    fn forget(&self, window: u64) {
        self.lock().remove(&window);
    }
}

fn layout(app: &AppHandle, window: u64) {
    let Some(webview) = app.get_webview(&labels::clip(window)) else { return };
    let Some((_, page)) = tabs::areas_full(app, window) else { return };
    let area = app.state::<AppState>().panel.panel(window, page).area(page);
    let _ = webview.set_bounds(Rect { position: LogicalPosition::new(area.x, area.y).into(), size: LogicalSize::new(area.width, area.height).into() });
}

pub fn raise(app: &AppHandle, window: u64) {
    if !app.state::<AppState>().panel.is_open(window) {
        return;
    }
    let stack = [labels::clip(window), labels::find(window), labels::clip_toast(window), labels::palette(window), labels::menu(window)];
    for webview in stack.iter().filter_map(|label| app.get_webview(label)) {
        let _ = webview2::raise(&webview);
    }
}

pub fn relayout(app: &AppHandle, window: u64) {
    layout(app, window);
    raise(app, window);
}

pub fn open(app: &AppHandle, window: u64) -> Result<(), String> {
    let state = app.state::<AppState>();
    if state.panel.set_open(window, true) {
        raise(app, window);
        return Ok(());
    }
    let label = labels::clip(window);
    let frame = app.get_window(&labels::win(window)).ok_or("no such window")?;
    let builder = theme::style(app, WebviewBuilder::new(&label, WebviewUrl::App(PAGE.into())));
    if let Err(error) = frame.add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(WIDTH, HEIGHT)) {
        state.panel.set_open(window, false);
        return Err(error.to_string());
    }
    if !state.panel.is_open(window) {
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.close();
        }
        return Ok(());
    }
    if let Some(webview) = app.get_webview(&label) {
        webview2::lock_down(&webview, None);
        shortcuts::watch(app, &webview);
        crate::context_menu::watch(app, &webview);
    }
    relayout(app, window);
    Ok(())
}

pub fn close(app: &AppHandle, window: u64) {
    if app.state::<AppState>().panel.set_open(window, false) {
        if let Some(webview) = app.get_webview(&labels::clip(window)) {
            let _ = webview.close();
        }
    }
}

pub fn toggle(app: &AppHandle, window: u64) -> Result<(), String> {
    if app.state::<AppState>().panel.is_open(window) {
        close(app, window);
        Ok(())
    } else {
        open(app, window)
    }
}

pub fn get(app: &AppHandle, window: u64) -> Result<Panel, String> {
    let (_, page) = tabs::areas_full(app, window).ok_or("no such window")?;
    Ok(app.state::<AppState>().panel.panel(window, page).bounded(page))
}

pub fn change(app: &AppHandle, window: u64, change: impl FnOnce(&mut Panel)) -> Result<Panel, String> {
    let (_, page) = tabs::areas_full(app, window).ok_or("no such window")?;
    app.state::<AppState>().panel.update(window, page, change);
    layout(app, window);
    get(app, window)
}

pub fn focus_tab(app: &AppHandle, window: u64) {
    let active = app.state::<AppState>().windows().active(window).map(tabs::tab_label);
    if let Some(webview) = active.and_then(|label| app.get_webview(&label)) {
        let _ = webview.set_focus();
    }
}

pub fn window_closed(app: &AppHandle, window: u64) {
    close(app, window);
    app.state::<AppState>().panel.forget(window);
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE_AREA: Area = Area { x: 0.0, y: 100.0, width: 1000.0, height: 600.0 };
    const EXPANDED: Panel = Panel { x: 100.0, y: 200.0, width: 300.0, height: 300.0, collapsed: false };

    fn inside(a: Area, page: Area) -> bool {
        a.x >= page.x && a.y >= page.y && a.x + a.width <= page.x + page.width && a.y + a.height <= page.y + page.height
    }

    #[test]
    fn a_panel_inside_the_page_is_left_as_it_is() {
        assert_eq!(EXPANDED.bounded(PAGE_AREA), EXPANDED);
        assert_eq!(EXPANDED.area(PAGE_AREA), Area { x: 100.0, y: 200.0, width: 300.0, height: 300.0 });
    }

    #[test]
    fn the_panel_never_leaves_the_page_nor_gets_smaller_than_its_minimum() {
        for (x, y, w, h) in [(-50.0, -50.0, 300.0, 300.0), (900.0, 650.0, 300.0, 300.0), (0.0, 0.0, 10.0, 10.0), (0.0, 0.0, 5000.0, 5000.0), (f64::NAN, f64::NAN, 300.0, 300.0)] {
            for collapsed in [false, true] {
                let area = Panel { x, y, width: w, height: h, collapsed }.area(PAGE_AREA);
                assert!(inside(area, PAGE_AREA), "{x} {y} {w} {h} {collapsed}: {area:?}");
                assert!(area.width >= MIN_WIDTH && (collapsed || area.height >= MIN_HEIGHT));
            }
        }
        let small = Panel { width: 10.0, height: 10.0, ..EXPANDED }.area(PAGE_AREA);
        assert_eq!((small.width, small.height), (MIN_WIDTH, MIN_HEIGHT));
    }

    #[test]
    fn a_page_smaller_than_the_minimum_wins_over_it() {
        let tiny = Area { x: 0.0, y: 50.0, width: 200.0, height: 120.0 };
        let area = EXPANDED.area(tiny);
        assert_eq!((area.x, area.y, area.width, area.height), (0.0, 50.0, 200.0, 120.0));
        assert!(inside(Panel { collapsed: true, ..EXPANDED }.area(tiny), tiny));
    }

    #[test]
    fn collapsed_is_the_title_bar_height_and_keeps_the_expanded_height() {
        let collapsed = Panel { collapsed: true, ..EXPANDED };
        assert_eq!(collapsed.area(PAGE_AREA).height, BAR);
        assert_eq!(collapsed.bounded(PAGE_AREA).height, 300.0);
        let low = Panel { y: 5000.0, collapsed: true, ..EXPANDED }.area(PAGE_AREA);
        assert_eq!(low.y + low.height, PAGE_AREA.y + PAGE_AREA.height);
    }

    #[test]
    fn the_panel_follows_a_window_that_shrinks_then_grows_back() {
        let anchored = Panel::initial(PAGE_AREA);
        let shrunk = Area { width: 500.0, height: 300.0, ..PAGE_AREA };
        assert!(inside(anchored.area(shrunk), shrunk));
        assert_eq!(anchored.area(PAGE_AREA), Area { x: 616.0, y: 236.0, width: 360.0, height: 440.0 });
    }

    #[test]
    fn each_window_has_its_own_panel_and_closing_one_forgets_it() {
        let panels = Panels::default();
        assert!(!panels.set_open(1, true) && panels.set_open(1, true));
        assert!(panels.is_open(1) && !panels.is_open(2));
        assert_eq!(panels.panel(2, PAGE_AREA), Panel::initial(PAGE_AREA));
        panels.forget(1);
        assert!(!panels.is_open(1));
    }

    #[test]
    fn the_page_is_served_with_images_from_itself_and_data_only() {
        let html = std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(PAGE)).unwrap();
        assert!(html.contains("img-src 'self' data:;"), "{html}");
        assert!(!html.contains("http:") && !html.contains("https:"));
    }
}
