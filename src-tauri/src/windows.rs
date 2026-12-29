// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::labels;
use crate::split::Split;
use crate::state::AppState;
use crate::tabs::{self, id_of_label, Area, Tab, TabList};
use crate::{auth, downloads, find, private, shortcuts, webview2};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WindowBuilder};

pub const DEFAULT_SIZE: (f64, f64) = (1200.0, 800.0);
const CASCADE: f64 = 32.0;
const AUTOSAVE: Duration = Duration::from_secs(30);

static QUITTING: AtomicBool = AtomicBool::new(false);

#[derive(Debug)]
pub struct Window {
    pub id: u64,
    pub label: String,
    pub tabs: TabList,
    pub private: bool,
}

#[derive(Debug, PartialEq)]
pub struct Detached {
    pub tab: Tab,
    pub next_active: Option<u64>,
    pub emptied: bool,
}

#[derive(Debug, Default)]
pub struct Windows {
    last_window: u64,
    last_tab: u64,
    focus: Option<u64>,
    list: Vec<Window>,
}

impl Windows {
    pub fn add(&mut self) -> u64 {
        self.push(false)
    }

    pub fn add_private(&mut self) -> u64 {
        self.push(true)
    }

    fn push(&mut self, private: bool) -> u64 {
        self.last_window += 1;
        let id = self.last_window;
        self.list.push(Window { id, label: labels::win(id), tabs: TabList::default(), private });
        id
    }

    pub fn is_private(&self, window: u64) -> bool {
        self.get(window).is_some_and(|w| w.private)
    }

    pub fn is_private_tab(&self, tab: u64) -> bool {
        self.owner_of_tab(tab).is_some_and(|window| self.is_private(window))
    }

    pub fn normal_count(&self) -> usize {
        self.list.iter().filter(|w| !w.private).count()
    }

    pub fn remove(&mut self, id: u64) -> bool {
        let before = self.list.len();
        self.list.retain(|w| w.id != id);
        if self.focus == Some(id) {
            self.focus = None;
        }
        self.list.len() != before
    }

    pub fn all(&self) -> &[Window] {
        &self.list
    }

    #[cfg(test)]
    pub fn count(&self) -> usize {
        self.list.len()
    }

    pub fn get(&self, id: u64) -> Option<&Window> {
        self.list.iter().find(|w| w.id == id)
    }

    pub fn get_mut(&mut self, id: u64) -> Option<&mut Window> {
        self.list.iter_mut().find(|w| w.id == id)
    }

    pub fn list(&mut self, window: u64) -> Option<&mut TabList> {
        self.get_mut(window).map(|w| &mut w.tabs)
    }

    pub fn tab(&self, id: u64) -> Option<&Tab> {
        self.list.iter().find_map(|w| w.tabs.get(id))
    }

    pub fn update_tab(&mut self, id: u64, change: impl FnOnce(&mut Tab)) -> Option<u64> {
        let window = self.owner_of_tab(id)?;
        self.list(window)?.update(id, change);
        Some(window)
    }

    pub fn ids(&self, window: u64) -> Vec<u64> {
        self.get(window).map(|w| w.tabs.ids()).unwrap_or_default()
    }

    pub fn active(&self, window: u64) -> Option<u64> {
        self.get(window)?.tabs.active()
    }

    pub fn split(&self, window: u64) -> Option<Split> {
        self.get(window)?.tabs.split()
    }

    pub fn all_tab_ids(&self) -> Vec<u64> {
        self.list.iter().flat_map(|w| w.tabs.ids()).collect()
    }

    pub fn sleepers(&self, now: Instant, delay: Duration) -> Vec<u64> {
        self.list.iter().flat_map(|w| w.tabs.sleepers(now, delay)).collect()
    }

    pub fn sleepers_in(&self, window: u64, now: Instant, delay: Duration) -> Vec<u64> {
        self.get(window).map(|w| w.tabs.sleepers(now, delay)).unwrap_or_default()
    }

    pub fn current(&self) -> u64 {
        self.focused(None).unwrap_or(labels::MAIN_ID)
    }

    pub fn current_normal(&self) -> Option<u64> {
        let focus = self.focus.and_then(|id| self.get(id)).filter(|w| !w.private);
        focus.or_else(|| self.list.iter().rev().find(|w| !w.private)).map(|w| w.id)
    }

    pub fn session_window(&self, requested: Option<u64>) -> Option<u64> {
        requested.filter(|id| self.get(*id).is_some_and(|w| !w.private)).or_else(|| self.current_normal())
    }

    pub fn new_tab_id(&mut self) -> u64 {
        self.last_tab += 1;
        self.last_tab
    }

    pub fn add_tab(&mut self, window: u64, url: &str) -> Result<u64, String> {
        self.get(window).ok_or_else(|| format!("Unknown window: {window}"))?;
        let id = self.new_tab_id();
        self.get_mut(window).map(|w| w.tabs.add_with_id(id, url)).ok_or_else(|| format!("Unknown window: {window}"))
    }

    pub fn owner_of_tab(&self, tab: u64) -> Option<u64> {
        self.list.iter().find(|w| w.tabs.get(tab).is_some()).map(|w| w.id)
    }

    pub fn context_for(&self, label: &str, dialog_tab: impl Fn(u64) -> Option<u64>) -> Option<u64> {
        let window = labels::window_of(label)
            .or_else(|| id_of_label(label).and_then(|tab| self.owner_of_tab(tab)))
            .or_else(|| labels::dialog_of(label).and_then(dialog_tab).and_then(|tab| self.owner_of_tab(tab)))?;
        self.get(window).map(|w| w.id)
    }

    pub fn set_focus(&mut self, id: u64) {
        if self.get(id).is_some() {
            self.focus = Some(id);
        }
    }

    pub fn focused(&self, label: Option<&str>) -> Option<u64> {
        let named = label.and_then(|l| self.list.iter().find(|w| w.label == l));
        let focus = self.focus.and_then(|id| self.get(id));
        named.or(focus).or(self.list.last()).map(|w| w.id)
    }

    pub fn detach(&mut self, from: u64, tab: u64) -> Result<Detached, String> {
        let window = self.get_mut(from).ok_or_else(|| format!("Unknown window: {from}"))?;
        let (tab, removal) = window.tabs.detach(tab)?;
        Ok(Detached { tab, next_active: removal.next_active, emptied: window.tabs.tabs().is_empty() })
    }

    pub fn movable(&self, from: u64, to: u64) -> bool {
        from != to && self.get(from).is_some_and(|w| !w.private) && self.get(to).is_some_and(|w| !w.private)
    }

    pub fn adoptable(&self, to: u64, source: u64, tab: u64) -> bool {
        self.movable(source, to) && self.owner_of_tab(tab) == Some(source)
    }

    pub fn adopt(&mut self, to: u64, tab: Tab, index: Option<usize>) -> Result<(), String> {
        if self.owner_of_tab(tab.id).is_some() {
            return Err(format!("Tab {} is already here", tab.id));
        }
        let window = self.get_mut(to).ok_or_else(|| format!("Unknown window: {to}"))?;
        window.tabs.adopt(tab, index)
    }
}

pub struct Wish {
    pub x: f64,
    pub y: f64,
    pub work: Area,
}

fn beside(window: &tauri::Window) -> Option<Wish> {
    let scale = window.scale_factor().ok()?;
    let at = window.outer_position().ok()?.to_logical::<f64>(scale);
    let work = window.current_monitor().ok()??.work_area().clone();
    let (corner, size) = (work.position.to_logical::<f64>(scale), work.size.to_logical::<f64>(scale));
    Some(Wish { x: at.x + CASCADE, y: at.y + CASCADE, work: Area { x: corner.x, y: corner.y, width: size.width, height: size.height } })
}

fn fit(window: &tauri::Window, wish: &Wish) -> Option<()> {
    let scale = window.scale_factor().ok()?;
    let outer = window.outer_size().ok()?.to_logical::<f64>(scale);
    let inner = window.inner_size().ok()?.to_logical::<f64>(scale);
    let (frame_width, frame_height) = (outer.width - inner.width, outer.height - inner.height);
    let spot = place_window(wish.x, wish.y, wish.work, (outer.width, outer.height));
    window.set_size(LogicalSize::new(spot.width - frame_width, spot.height - frame_height)).ok()?;
    window.set_position(LogicalPosition::new(spot.x, spot.y)).ok()
}

pub fn pointer(app: &AppHandle) -> (f64, f64) {
    let Ok(at) = app.cursor_position() else { return (0.0, 0.0) };
    let scale = app.monitor_from_point(at.x, at.y).ok().flatten().map_or(1.0, |m| m.scale_factor());
    (at.x / scale, at.y / scale)
}

fn work_at(app: &AppHandle, x: f64, y: f64) -> Option<Area> {
    let areas: Vec<Area> = app
        .available_monitors()
        .ok()?
        .iter()
        .map(|monitor| {
            let scale = monitor.scale_factor();
            let work = monitor.work_area();
            let (corner, size) = (work.position.to_logical::<f64>(scale), work.size.to_logical::<f64>(scale));
            Area { x: corner.x, y: corner.y, width: size.width, height: size.height }
        })
        .collect();
    let inside = |a: &&Area| x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height;
    areas.iter().find(inside).or(areas.first()).cloned()
}

pub fn open(app: &AppHandle, id: u64, wish: Option<Wish>) -> tauri::Result<()> {
    let builder = WindowBuilder::new(app, labels::win(id)).title("Guppy").decorations(false).min_inner_size(600.0, 400.0).background_color(crate::theme::background(&crate::theme::current(app)));
    let builder = match &wish {
        Some(wish) => {
            let spot = place_window(wish.x, wish.y, wish.work, DEFAULT_SIZE);
            builder.inner_size(spot.width, spot.height).position(spot.x, spot.y)
        }
        None => builder.inner_size(DEFAULT_SIZE.0, DEFAULT_SIZE.1),
    };
    let window = builder.build()?;
    let private = app.state::<AppState>().windows().is_private(id);
    if let Some(wish) = &wish {
        fit(&window, wish);
    }
    let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);
    let ui = window.add_child(
        crate::theme::style(app, private::configure(WebviewBuilder::new(labels::ui(id), WebviewUrl::App("index.html".into())), id, private)).disable_drag_drop_handler(),
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(size.width, tabs::UI_HEIGHT.min(size.height)),
    )?;
    webview2::lock_down(&ui, None);
    shortcuts::watch(app, &ui);
    crate::context_menu::watch(app, &ui);
    Ok(())
}

pub fn create(app: &AppHandle, from: Option<u64>) -> Result<u64, String> {
    let private = from.is_some_and(|from| app.state::<AppState>().windows().is_private(from));
    create_with(app, from, private)
}

pub fn create_private(app: &AppHandle, from: Option<u64>) -> Result<u64, String> {
    create_with(app, from, true)
}

fn create_with(app: &AppHandle, from: Option<u64>, private: bool) -> Result<u64, String> {
    let state = app.state::<AppState>();
    let id = if private { state.windows().add_private() } else { state.windows().add() };
    let wish = from.and_then(|from| app.get_window(&labels::win(from))).and_then(|w| beside(&w));
    if let Err(error) = open(app, id, wish) {
        app.state::<AppState>().windows().remove(id);
        return Err(error.to_string());
    }
    tabs::create(app, id, None)?;
    Ok(id)
}

pub enum Target {
    Window(u64, Option<usize>),
    Pointer(f64, f64),
}

pub fn move_tab(app: &AppHandle, tab: u64, target: Target) -> Result<u64, String> {
    let from = tabs::window_of_tab(app, tab)?;
    let state = app.state::<AppState>();
    let private = state.windows().is_private(from);
    let (to, index, fresh) = match target {
        Target::Window(to, index) => {
            if !state.windows().movable(from, to) {
                return Err(format!("Unknown destination window: {to}"));
            }
            (to, index, false)
        }
        Target::Pointer(x, y) => {
            let wish = work_at(app, x, y).map(|work| Wish { x, y, work });
            let id = if private { state.windows().add_private() } else { state.windows().add() };
            if let Err(error) = open(app, id, wish) {
                state.windows().remove(id);
                return Err(error.to_string());
            }
            (id, None, true)
        }
    };
    if private {
        return rebuild(app, tab, from, to);
    }
    match tabs::transfer(app, tab, to, index) {
        Ok(emptied) => {
            if emptied {
                if let Some(window) = app.get_window(&labels::win(from)) {
                    let _ = window.destroy();
                }
            }
            if let Some(window) = app.get_window(&labels::win(to)) {
                let _ = window.set_focus();
            }
            Ok(to)
        }
        Err(error) => {
            if fresh {
                if let Some(window) = app.get_window(&labels::win(to)) {
                    let _ = window.destroy();
                }
            }
            Err(error)
        }
    }
}

fn rebuild(app: &AppHandle, tab: u64, from: u64, to: u64) -> Result<u64, String> {
    let state = app.state::<AppState>();
    let (url, alone) = {
        let windows = state.windows();
        (windows.tab(tab).map(|t| tabs::shown_url(&t.url)), windows.ids(from).len() == 1)
    };
    let created = url.ok_or_else(|| format!("Unknown tab: {tab}")).and_then(|url| tabs::create(app, to, Some(url)));
    if let Err(error) = created {
        if let Some(window) = app.get_window(&labels::win(to)) {
            let _ = window.destroy();
        }
        return Err(error);
    }
    match app.get_window(&labels::win(from)).filter(|_| alone) {
        Some(window) => {
            let _ = window.destroy();
        }
        None => tabs::close(app, tab)?,
    }
    if let Some(window) = app.get_window(&labels::win(to)) {
        let _ = window.set_focus();
    }
    Ok(to)
}

pub fn emit_state(app: &AppHandle, id: u64) {
    if let Some(window) = app.get_window(&labels::win(id)) {
        let _ = app.emit_to(labels::ui(id), "window:state", serde_json::json!({ "maximized": window.is_maximized().unwrap_or(false), "fullscreen": window.is_fullscreen().unwrap_or(false) }));
    }
}

pub fn closing(app: &AppHandle, id: u64) {
    let last_normal = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        !windows.is_private(id) && windows.normal_count() == 1
    };
    if !QUITTING.load(Ordering::SeqCst) && last_normal {
        tabs::save_session(app, Some(id));
    }
}

pub fn closed(app: &AppHandle, id: u64) {
    let state = app.state::<AppState>();
    let ids = state.windows().ids(id);
    let private = state.windows().is_private(id);
    find::window_closed(app, id);
    crate::clip::toast::window_closed(app, id);
    crate::clip::panel::window_closed(app, id);
    crate::devtools::window_closed(app, id);
    crate::app_menu::window_closed(app, id);
    crate::suggest::hide(app, id);
    crate::palette::window_closed(app, id);
    for tab in &ids {
        auth::closed(app, *tab);
        crate::prompt::closed(app, *tab);
        webview2::forget_tab(*tab);
    }
    tabs::window_closed(app, id, &ids);
    downloads::window_closed(app, &ids);
    state.windows().remove(id);
    state.forget_private(id);
    state.auth.forget_scope(id);
    if private && !QUITTING.load(Ordering::SeqCst) {
        private::discard(app, id);
    }
}

pub fn quit(app: &AppHandle) {
    if !QUITTING.swap(true, Ordering::SeqCst) {
        tabs::save_session(app, None);
        downloads::quit(app);
        app.state::<AppState>().zoom.flush();
        app.state::<AppState>().adblock.stats.flush();
    }
}

pub fn spawn_autosave(app: AppHandle) {
    let every = std::env::var("GUPPY_SESSION_MS").ok().and_then(|v| v.parse().ok()).map_or(AUTOSAVE, Duration::from_millis);
    std::thread::spawn(move || loop {
        std::thread::sleep(every);
        if !QUITTING.load(Ordering::SeqCst) {
            tabs::save_session(&app, None);
        }
    });
}

pub fn place_window(x: f64, y: f64, work: Area, size: (f64, f64)) -> Area {
    let width = size.0.min(work.width);
    let height = size.1.min(work.height);
    Area {
        x: x.min(work.x + work.width - width).max(work.x),
        y: y.min(work.y + work.height - height).max(work.y),
        width,
        height,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn two() -> (Windows, u64, u64) {
        let mut windows = Windows::default();
        let (a, b) = (windows.add(), windows.add());
        (windows, a, b)
    }

    fn ids(windows: &Windows, window: u64) -> Vec<u64> {
        windows.get(window).unwrap().tabs.ids()
    }

    fn area(x: f64, y: f64, width: f64, height: f64) -> Area {
        Area { x, y, width, height }
    }

    #[test]
    fn windows_get_increasing_ids_and_labels() {
        let (mut windows, a, b) = two();
        assert_eq!((a, b, windows.count()), (1, 2, 2));
        assert_eq!((windows.get(a).unwrap().label.as_str(), windows.get(b).unwrap().label.as_str()), ("main", labels::win(2).as_str()));
        assert!(windows.remove(b) && !windows.remove(b));
        assert_eq!(windows.add(), 3);
        assert_eq!(windows.all().iter().map(|w| w.id).collect::<Vec<_>>(), [1, 3]);
    }

    #[test]
    fn tab_ids_are_unique_across_windows() {
        let (mut windows, a, b) = two();
        let made = [windows.add_tab(a, "https://x.example/").unwrap(), windows.add_tab(b, "https://y.example/").unwrap(), windows.add_tab(a, "https://z.example/").unwrap()];
        assert_eq!(made, [1, 2, 3]);
        assert_eq!((ids(&windows, a), ids(&windows, b)), (vec![1, 3], vec![2]));
        assert!(windows.add_tab(9, "https://x.example/").is_err());
        assert_eq!(windows.new_tab_id(), 4);
    }

    #[test]
    fn every_window_spares_its_own_active_tab_when_sleeping() {
        let (mut windows, a, b) = two();
        for window in [a, a, b, b] {
            let id = windows.add_tab(window, "https://x.example/").unwrap();
            windows.update_tab(id, |tab| tab.loading = false);
        }
        windows.list(a).unwrap().activate(1).unwrap();
        windows.list(b).unwrap().activate(3).unwrap();
        let later = Instant::now() + Duration::from_secs(10);
        assert_eq!(windows.sleepers(later, Duration::from_secs(1)), vec![2, 4]);
        assert_eq!((windows.active(a), windows.active(b)), (Some(1), Some(3)));
        assert_eq!(windows.sleepers_in(a, later, Duration::ZERO), vec![2], "a second window keeps its tabs awake");
        assert_eq!(windows.sleepers_in(9, later, Duration::ZERO), Vec::<u64>::new());
    }

    #[test]
    fn a_label_finds_the_window_of_its_view() {
        let (mut windows, a, b) = two();
        let tab = windows.add_tab(b, "https://x.example/").unwrap();
        let dialog = |id: u64| (id == 7).then_some(tab);
        assert_eq!(windows.context_for(&labels::ui(a), dialog), Some(a));
        assert_eq!(windows.context_for(&labels::find(b), dialog), Some(b));
        assert_eq!(windows.context_for(&crate::tabs::tab_label(tab), dialog), Some(b));
        assert_eq!(windows.context_for(&labels::auth(7), dialog), Some(b));
        assert_eq!(windows.context_for(&labels::auth(8), dialog), None);
        assert_eq!(windows.context_for(&labels::ui(9), dialog), None);
        assert_eq!(windows.context_for(&crate::tabs::tab_label(99), dialog), None);
        assert_eq!(windows.context_for("elsewhere", dialog), None);
        windows.remove(b);
        assert_eq!(windows.context_for(&labels::ui(b), dialog), None);
        assert_eq!(windows.context_for(&crate::tabs::tab_label(tab), dialog), None);
    }

    #[test]
    fn focused_is_the_named_window_else_the_most_recent_one() {
        let (mut windows, a, b) = two();
        assert_eq!(windows.focused(Some(&labels::win(a))), Some(a));
        assert_eq!(windows.focused(None), Some(b));
        assert_eq!(windows.focused(Some("elsewhere")), Some(b));
        windows.remove(b);
        assert_eq!(windows.focused(Some(&labels::win(b))), Some(a));
        windows.remove(a);
        assert_eq!(windows.focused(None), None);
    }

    #[test]
    fn focus_follows_the_last_focused_window_and_falls_back_when_it_goes() {
        let (mut windows, a, b) = two();
        assert_eq!(windows.focused(None), Some(b));
        windows.set_focus(a);
        assert_eq!(windows.focused(None), Some(a));
        assert_eq!(windows.focused(Some(&labels::win(2))), Some(b));
        windows.set_focus(99);
        assert_eq!(windows.focused(None), Some(a));
        windows.remove(a);
        assert_eq!(windows.focused(None), Some(b));
        windows.remove(b);
        assert_eq!(windows.focused(None), None);
    }

    #[test]
    fn the_view_belongs_to_one_window_and_ends_when_a_tab_leaves_or_arrives() {
        let (mut windows, a, b) = two();
        for _ in 0..3 {
            windows.add_tab(a, "https://x.example/").unwrap();
        }
        let other = windows.add_tab(b, "https://y.example/").unwrap();
        assert_eq!(windows.split(a), None);
        windows.get_mut(a).unwrap().tabs.open_split(1).unwrap();
        assert_eq!(windows.split(a), Some(Split::new(3, 1)));
        assert_eq!((windows.split(b), windows.split(9)), (None, None));
        let tab = windows.detach(a, 2).unwrap().tab;
        assert_eq!(windows.split(a), Some(Split::new(3, 1)));
        windows.adopt(b, tab, None).unwrap();
        assert_eq!(windows.split(b), None);
        let moved = windows.detach(a, 1).unwrap();
        assert_eq!((moved.next_active, windows.split(a)), (Some(3), None));
        windows.get_mut(b).unwrap().tabs.open_split(other).unwrap();
        let back = windows.detach(a, 3).unwrap().tab;
        windows.adopt(b, back, None).unwrap();
        assert_eq!(windows.split(b), None);
    }

    #[test]
    fn detach_removes_the_tab_and_the_next_one_becomes_active() {
        let (mut windows, a, _) = two();
        for _ in 0..3 {
            windows.add_tab(a, "https://x.example/").unwrap();
        }
        windows.get_mut(a).unwrap().tabs.activate(2).unwrap();
        let moved = windows.detach(a, 2).unwrap();
        assert_eq!((moved.tab.id, moved.next_active, moved.emptied), (2, Some(3), false));
        assert_eq!(ids(&windows, a), [1, 3]);
        assert!(!windows.get(a).unwrap().tabs.can_reopen());
        assert!(windows.detach(a, 2).unwrap_err().contains("Unknown tab"));
        assert!(windows.detach(9, 1).is_err());
    }

    #[test]
    fn detaching_an_inactive_tab_keeps_the_active_one() {
        let (mut windows, a, _) = two();
        for _ in 0..3 {
            windows.add_tab(a, "https://x.example/").unwrap();
        }
        let moved = windows.detach(a, 1).unwrap();
        assert_eq!((moved.next_active, windows.get(a).unwrap().tabs.active()), (Some(3), Some(3)));
    }

    #[test]
    fn detaching_the_last_tab_empties_the_window() {
        let (mut windows, a, _) = two();
        windows.add_tab(a, "https://x.example/").unwrap();
        let moved = windows.detach(a, 1).unwrap();
        assert_eq!((moved.next_active, moved.emptied), (None, true));
        assert_eq!(windows.get(a).unwrap().tabs.active(), None);
    }

    #[test]
    fn adopt_puts_the_tab_at_a_clamped_index_and_activates_it() {
        let (mut windows, a, b) = two();
        for _ in 0..3 {
            windows.add_tab(a, "https://x.example/").unwrap();
        }
        let first = windows.add_tab(b, "https://y.example/").unwrap();
        let moved = windows.detach(b, first).unwrap().tab;
        windows.adopt(a, moved, Some(1)).unwrap();
        assert_eq!((ids(&windows, a), windows.get(a).unwrap().tabs.active()), (vec![1, 4, 2, 3], Some(4)));
        assert_eq!(windows.owner_of_tab(4), Some(a));
        let far = windows.detach(a, 1).unwrap().tab;
        windows.adopt(b, far, Some(99)).unwrap();
        assert_eq!((ids(&windows, b), windows.get(b).unwrap().tabs.active()), (vec![1], Some(1)));
        let again = windows.detach(a, 3).unwrap().tab;
        windows.adopt(b, again, None).unwrap();
        let head = windows.detach(a, 2).unwrap().tab;
        windows.adopt(b, head, Some(0)).unwrap();
        assert_eq!(ids(&windows, b), [2, 1, 3]);
    }

    #[test]
    fn adopting_into_a_window_makes_the_previous_active_tab_idle() {
        let (mut windows, a, b) = two();
        let own = windows.add_tab(a, "https://x.example/").unwrap();
        let other = windows.add_tab(b, "https://y.example/").unwrap();
        let moved = windows.detach(b, other).unwrap().tab;
        windows.adopt(a, moved, None).unwrap();
        let tabs = &windows.get(a).unwrap().tabs;
        assert!(tabs.get(own).unwrap().inactive_since.is_some() && tabs.get(other).unwrap().inactive_since.is_none());
    }

    #[test]
    fn adopt_refuses_a_tab_that_is_already_somewhere_and_an_unknown_window() {
        let (mut windows, a, b) = two();
        let id = windows.add_tab(a, "https://x.example/").unwrap();
        let copy = windows.get(a).unwrap().tabs.get(id).unwrap().clone();
        assert!(windows.adopt(a, copy.clone(), None).unwrap_err().contains("already here"));
        assert!(windows.adopt(b, copy.clone(), None).unwrap_err().contains("already here"));
        let moved = windows.detach(a, id).unwrap().tab;
        assert!(windows.adopt(9, moved, None).unwrap_err().contains("Unknown window"));
        assert_eq!(windows.owner_of_tab(id), None);
    }

    #[test]
    fn only_a_tab_of_another_window_can_be_adopted() {
        let (mut windows, a, b) = two();
        let id = windows.add_tab(a, "https://x.example/").unwrap();
        assert!(windows.adoptable(b, a, id));
        assert!(!windows.adoptable(a, a, id));
        assert!(!windows.adoptable(a, b, id));
        assert!(!windows.adoptable(b, a, id + 1));
        assert!(!windows.adoptable(b, 7, id));
    }

    #[test]
    fn a_tab_never_crosses_between_private_and_normal_windows() {
        let mut windows = Windows::default();
        let (normal, other, secret, second) = (windows.add(), windows.add(), windows.add_private(), windows.add_private());
        let (in_normal, in_secret) = (windows.add_tab(normal, "https://x.example/").unwrap(), windows.add_tab(secret, "https://y.example/").unwrap());
        assert!(windows.adoptable(other, normal, in_normal));
        assert!(!windows.adoptable(secret, normal, in_normal));
        assert!(!windows.adoptable(normal, secret, in_secret));
        assert!(!windows.adoptable(second, secret, in_secret));
        assert!(windows.movable(normal, other) && !windows.movable(normal, secret) && !windows.movable(secret, normal) && !windows.movable(secret, second));
        assert!(!windows.movable(normal, normal) && !windows.movable(normal, 99));
    }

    #[test]
    fn private_windows_are_marked_and_never_counted_as_normal() {
        let mut windows = Windows::default();
        let (normal, secret) = (windows.add(), windows.add_private());
        let (in_normal, in_secret) = (windows.add_tab(normal, "https://x.example/").unwrap(), windows.add_tab(secret, "https://y.example/").unwrap());
        assert_eq!((windows.is_private(normal), windows.is_private(secret), windows.is_private(9)), (false, true, false));
        assert_eq!((windows.is_private_tab(in_normal), windows.is_private_tab(in_secret), windows.is_private_tab(99)), (false, true, false));
        assert_eq!((windows.count(), windows.normal_count()), (2, 1));
        windows.remove(normal);
        assert_eq!(windows.normal_count(), 0);
    }

    #[test]
    fn the_session_and_external_opens_never_target_a_private_window() {
        let mut windows = Windows::default();
        let (first, second, secret) = (windows.add(), windows.add(), windows.add_private());
        windows.set_focus(secret);
        assert_eq!(windows.focused(None), Some(secret));
        assert_eq!((windows.current_normal(), windows.session_window(None), windows.session_window(Some(secret))), (Some(second), Some(second), Some(second)));
        assert_eq!((windows.session_window(Some(first)), windows.session_window(Some(99))), (Some(first), Some(second)));
        windows.set_focus(first);
        assert_eq!((windows.current_normal(), windows.session_window(None)), (Some(first), Some(first)));
        windows.remove(first);
        windows.remove(second);
        assert_eq!((windows.current_normal(), windows.session_window(None), windows.session_window(Some(secret))), (None, None, None));
    }

    #[test]
    fn a_dropped_window_stays_inside_the_work_area() {
        let work = area(0.0, 0.0, 1920.0, 1040.0);
        assert_eq!(place_window(100.0, 50.0, work, DEFAULT_SIZE), area(100.0, 50.0, 1200.0, 800.0));
        assert_eq!(place_window(1900.0, 1000.0, work, DEFAULT_SIZE), area(720.0, 240.0, 1200.0, 800.0));
        assert_eq!(place_window(-500.0, -9.0, work, DEFAULT_SIZE), area(0.0, 0.0, 1200.0, 800.0));
        let left = area(-1920.0, 0.0, 1280.0, 680.0);
        assert_eq!(place_window(-1900.0, 10.0, left, DEFAULT_SIZE), area(-1900.0, 0.0, 1200.0, 680.0));
    }
}
