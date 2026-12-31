// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::state::AppState;
use crate::tabs::Area;
use crate::{labels, shortcuts, theme, webview2};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::webview::{Color, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, WebviewUrl};

const PAGE: &str = "src/menu/menu.html";
pub const WIDTH: f64 = 288.0;
pub const HEIGHT: f64 = 582.0;
const CARD_HEIGHT: f64 = 360.0;
const GAP: f64 = 4.0;
const ROW: f64 = 32.0;
const PADDING: f64 = 16.0;
const CLEAR: Color = Color(0, 0, 0, 0);
const COORDINATE_MAX: f64 = 20000.0;
const REOPEN_DELAY: Duration = Duration::from_millis(400);

pub fn menu_area(window_width: f64, window_height: f64, right: f64, bottom: f64) -> Area {
    let width = WIDTH.min(window_width.max(0.0));
    let x = (right - width).clamp(0.0, (window_width - width).max(0.0));
    let y = (bottom + GAP).clamp(0.0, window_height.max(0.0));
    Area { x, y, width, height: HEIGHT.min((window_height - y).max(0.0)) }
}

static EPOCH: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
struct Inner {
    open: bool,
    epoch: u64,
    lost: Option<Instant>,
}

#[derive(Default)]
pub struct AppMenu(Mutex<HashMap<u64, Inner>>, Mutex<HashMap<u64, Value>>);

impl AppMenu {
    fn lock(&self) -> MutexGuard<'_, HashMap<u64, Inner>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn is_open(&self, window: u64) -> bool {
        self.lock().get(&window).is_some_and(|i| i.open)
    }

    fn bar(&self) -> MutexGuard<'_, HashMap<u64, Value>> {
        self.1.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn renew(&self, window: u64) {
        if let Some(inner) = self.lock().get_mut(&window) {
            inner.epoch = EPOCH.fetch_add(1, Ordering::SeqCst) + 1;
        }
    }

    fn epoch(&self, window: u64) -> u64 {
        self.lock().get(&window).filter(|i| i.open).map_or(0, |i| i.epoch)
    }

    fn begin(&self, window: u64) -> bool {
        let mut all = self.lock();
        let inner = all.entry(window).or_default();
        let fresh = !inner.open;
        if fresh {
            *inner = Inner { open: true, epoch: EPOCH.fetch_add(1, Ordering::SeqCst) + 1, lost: None };
        }
        fresh
    }

    fn end(&self, window: u64, lost: bool) -> bool {
        self.lock().get_mut(&window).filter(|i| i.open).map(|i| {
            i.open = false;
            i.lost = lost.then(Instant::now);
        }).is_some()
    }

    fn just_lost(&self, window: u64) -> bool {
        self.lock().get(&window).and_then(|i| i.lost).is_some_and(|at| at.elapsed() < REOPEN_DELAY)
    }
}

fn dismiss(app: &AppHandle, window: u64, lost: bool) -> bool {
    if !app.state::<AppState>().app_menu.end(window, lost) {
        return false;
    }
    app.state::<AppState>().app_menu.bar().remove(&window);
    if let Some(overlay) = app.get_webview(&labels::menu(window)) {
        let _ = overlay.close();
    }
    true
}

pub fn close(app: &AppHandle, window: u64) {
    dismiss(app, window, false);
}

fn give_back(app: &AppHandle, window: u64) {
    if let Some(ui) = app.get_webview(&labels::ui(window)) {
        let _ = ui.set_focus();
    }
}

pub fn close_to_button(app: &AppHandle, window: u64) {
    if dismiss(app, window, false) {
        give_back(app, window);
        let _ = app.emit_to(labels::ui(window), "ui:focus-menu", ());
    }
}

fn valid(x: f64, y: f64) -> bool {
    x.is_finite() && y.is_finite() && (0.0..=COORDINATE_MAX).contains(&x) && (0.0..=COORDINATE_MAX).contains(&y)
}

fn window_size(app: &AppHandle, window: u64) -> Result<(f64, f64), String> {
    let frame = app.get_window(&labels::win(window)).ok_or("no such window")?;
    let size = frame.inner_size().ok().zip(frame.scale_factor().ok()).map(|(size, scale)| size.to_logical::<f64>(scale)).ok_or("no window size")?;
    Ok((size.width, size.height))
}

pub fn bar_area(window_width: f64, window_height: f64, left: f64, bottom: f64, rows: usize) -> Area {
    let width = WIDTH.min(window_width.max(0.0));
    let x = left.clamp(0.0, (window_width - width).max(0.0));
    let y = (bottom + GAP).clamp(0.0, window_height.max(0.0));
    Area { x, y, width, height: (rows as f64 * ROW + PADDING).min((window_height - y).max(0.0)) }
}

pub fn card_area(window_width: f64, window_height: f64, top: f64) -> Area {
    let area = menu_area(window_width, window_height, window_width - GAP, top);
    Area { height: CARD_HEIGHT.min(area.height), ..area }
}

pub fn open_card(app: &AppHandle, window: u64, content: Value) -> Result<(), String> {
    let (width, height) = window_size(app, window)?;
    let top = crate::tabs::areas_full(app, window).map_or(0.0, |(ui, _)| ui.height);
    app.state::<AppState>().app_menu.bar().insert(window, content);
    show(app, window, card_area(width, height, top))
}

pub fn open(app: &AppHandle, window: u64, right: f64, bottom: f64) -> Result<(), String> {
    if !valid(right, bottom) {
        return Err("invalid coordinates".into());
    }
    let (width, height) = window_size(app, window)?;
    app.state::<AppState>().app_menu.bar().remove(&window);
    show(app, window, menu_area(width, height, right, bottom))
}

pub fn open_bar(app: &AppHandle, window: u64, left: f64, bottom: f64, rows: usize, content: Value) -> Result<(), String> {
    if !valid(left, bottom) {
        return Err("invalid coordinates".into());
    }
    let (width, height) = window_size(app, window)?;
    app.state::<AppState>().app_menu.bar().insert(window, content);
    show(app, window, bar_area(width, height, left, bottom, rows))
}

fn show(app: &AppHandle, window: u64, area: Area) -> Result<(), String> {
    let state = app.state::<AppState>();
    let label = labels::menu(window);
    let frame = app.get_window(&labels::win(window)).ok_or("no such window")?;
    let bounds = Rect { position: LogicalPosition::new(area.x, area.y).into(), size: LogicalSize::new(area.width, area.height).into() };
    crate::find::close(app, window);
    crate::palette::close(app, window);
    if !state.app_menu.begin(window) {
        state.app_menu.renew(window);
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.set_bounds(bounds);
            let _ = webview2::raise(&webview);
            let _ = webview.set_focus();
            let _ = app.emit_to(label.as_str(), "menu:focus", ());
        }
        return Ok(());
    }
    let mine = state.app_menu.epoch(window);
    let builder = theme::style(app, WebviewBuilder::new(&label, WebviewUrl::App(PAGE.into()))).transparent(true).background_color(CLEAR);
    if let Err(error) = frame.add_child(builder, LogicalPosition::new(area.x, area.y), LogicalSize::new(area.width, area.height)) {
        state.app_menu.end(window, false);
        return Err(error.to_string());
    }
    if state.app_menu.epoch(window) != mine {
        if let Some(webview) = app.get_webview(&label).filter(|_| !state.app_menu.is_open(window)) {
            let _ = webview.close();
        }
        return Ok(());
    }
    if let Some(webview) = app.get_webview(&label) {
        let _ = webview.set_bounds(bounds);
        webview2::lock_down(&webview, None);
        shortcuts::watch(app, &webview);
        crate::context_menu::watch(app, &webview);
        let sink = app.clone();
        webview2::watch_lost_focus(&webview, move || lost_focus(&sink, window, sink.state::<AppState>().app_menu.epoch(window)));
        let _ = webview2::raise(&webview);
        let _ = webview.set_focus();
    }
    Ok(())
}

fn lost_focus(app: &AppHandle, window: u64, epoch: u64) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(150));
        let state = app.state::<AppState>();
        let back = app.get_webview(&labels::menu(window)).and_then(|w| webview2::has_focus(&w)).unwrap_or(false);
        if !back && state.app_menu.epoch(window) == epoch {
            dismiss(&app, window, true);
        }
    });
}

pub fn toggle(app: &AppHandle, window: u64, right: f64, bottom: f64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let showing_bar = state.app_menu.bar().contains_key(&window);
    if state.app_menu.is_open(window) && !showing_bar {
        dismiss(app, window, false);
        give_back(app, window);
        return Ok(());
    }
    if state.app_menu.just_lost(window) {
        return Ok(());
    }
    open(app, window, right, bottom)
}

pub fn ready(app: &AppHandle, window: u64) {
    let _ = app.emit_to(labels::menu(window), "menu:focus", ());
}

pub fn entries(app: &AppHandle, window: u64) -> Value {
    let state = app.state::<AppState>();
    if let Some(content) = state.app_menu.bar().get(&window) {
        return content.clone();
    }
    let (language, bar) = (state.language(), state.settings.get().bookmarks_bar);
    json!({ "language": language, "private": state.windows().is_private(window), "entries": shortcuts::menu_entries(language, bar) })
}

pub fn run(app: &AppHandle, window: u64, id: &str, title: Option<&str>) -> Result<(), String> {
    if id.starts_with("bm:") && app.state::<AppState>().app_menu.bar().contains_key(&window) {
        dismiss(app, window, false);
        if let Some((node, title)) = id.strip_prefix("bm:rename:").zip(title) {
            return app.state::<AppState>().bookmarks.rename(node, title).map(|_| ());
        }
        crate::context_menu::on_menu(app, id);
        return Ok(());
    }
    if !shortcuts::is_menu_item(id) {
        return Err("unknown entry".into());
    }
    if id == "qr" {
        return crate::qr::show(app, window);
    }
    dismiss(app, window, false);
    shortcuts::on_menu(app, Some(window), id);
    Ok(())
}

pub fn tab_changed(app: &AppHandle, window: u64) {
    close(app, window);
}

pub fn window_resized(app: &AppHandle, window: u64) {
    if dismiss(app, window, false) {
        give_back(app, window);
    }
}

pub fn window_closed(app: &AppHandle, window: u64) {
    close(app, window);
    app.state::<AppState>().app_menu.lock().remove(&window);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inside(a: Area, w: f64, h: f64) -> bool {
        a.x >= 0.0 && a.y >= 0.0 && a.width >= 0.0 && a.height >= 0.0 && a.x + a.width <= w + 1e-9 && a.y + a.height <= h + 1e-9
    }

    #[test]
    fn the_overlay_sits_under_the_button_on_its_right_edge() {
        let a = menu_area(1280.0, 800.0, 1250.0, 40.0);
        assert_eq!((a.x + a.width, a.y, a.width, a.height), (1250.0, 40.0 + GAP, WIDTH, HEIGHT));
    }

    #[test]
    fn the_overlay_never_leaves_the_window() {
        for (w, h, right, bottom) in [(1280.0, 800.0, 1280.0, 40.0), (1280.0, 800.0, 100.0, 40.0), (200.0, 300.0, 190.0, 40.0), (600.0, 400.0, 590.0, 380.0), (0.0, 0.0, 10.0, 10.0), (320.0, 240.0, 5.0, 500.0)] {
            let a = menu_area(w, h, right, bottom);
            assert!(inside(a, w, h), "{a:?} in {w}x{h}");
        }
    }

    #[test]
    fn a_folder_menu_starts_under_its_button_and_stays_in_the_window() {
        let a = bar_area(1280.0, 800.0, 100.0, 120.0, 5);
        assert_eq!((a.x, a.y, a.width, a.height), (100.0, 120.0 + GAP, WIDTH, 5.0 * ROW + PADDING));
        assert!(inside(bar_area(1280.0, 800.0, 1270.0, 120.0, 100), 1280.0, 800.0));
    }

    #[test]
    fn the_card_sits_at_the_top_right_of_the_page() {
        let a = card_area(1280.0, 800.0, 80.0);
        assert_eq!((a.x + a.width, a.y, a.height), (1280.0 - GAP, 80.0 + GAP, CARD_HEIGHT));
        assert!(inside(card_area(200.0, 200.0, 80.0), 200.0, 200.0));
    }

    #[test]
    fn a_short_window_shrinks_the_overlay_instead_of_hiding_it() {
        let a = menu_area(1280.0, 300.0, 1250.0, 40.0);
        assert_eq!((a.y, a.height), (40.0 + GAP, 300.0 - 40.0 - GAP));
        assert_eq!(menu_area(100.0, 800.0, 90.0, 40.0).width, 100.0);
    }

    #[test]
    fn a_close_forgets_the_open_state_and_a_focus_loss_blocks_a_quick_reopen() {
        let menu = AppMenu::default();
        assert!(menu.begin(1) && !menu.begin(1) && menu.is_open(1) && !menu.is_open(2));
        let epoch = menu.epoch(1);
        assert!(menu.end(1, false) && !menu.end(1, false) && !menu.just_lost(1));
        assert!(menu.begin(1) && menu.epoch(1) != epoch);
        assert!(menu.end(1, true) && menu.just_lost(1));
        assert!(menu.begin(1) && !menu.just_lost(1));
    }
}
