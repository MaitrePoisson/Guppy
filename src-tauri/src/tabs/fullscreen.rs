// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::{pane_focused, sync, window_of_tab};
use crate::labels;
use crate::state::AppState;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tauri::{AppHandle, Manager};

static HTML_FULLSCREEN: AtomicU64 = AtomicU64::new(0);

static WINDOW_WAS_FULLSCREEN: AtomicBool = AtomicBool::new(false);

pub(super) fn covers_window(fullscreen: u64, active: Option<u64>) -> bool {
    fullscreen != 0 && active == Some(fullscreen)
}

pub(super) fn page_covers_window(app: &AppHandle, window: u64) -> bool {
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

pub(super) fn release_if_tab_in(tabs: &[u64]) {
    if tabs.contains(&HTML_FULLSCREEN.load(Ordering::SeqCst)) {
        HTML_FULLSCREEN.store(0, Ordering::SeqCst);
    }
}

pub(super) fn release_closed_fullscreen(app: &AppHandle, window: u64) {
    let current = HTML_FULLSCREEN.load(Ordering::SeqCst);
    if current != 0 && !app.state::<AppState>().windows().all_tab_ids().contains(&current) {
        HTML_FULLSCREEN.store(0, Ordering::SeqCst);
        if let Some(window) = app.get_window(&labels::win(window)) {
            let _ = window.set_fullscreen(WINDOW_WAS_FULLSCREEN.load(Ordering::SeqCst));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_fullscreen_tab_covers_the_window_while_it_is_active() {
        assert!(covers_window(3, Some(3)));
        assert!(!covers_window(3, Some(2)));
        assert!(!covers_window(0, Some(3)));
        assert!(!covers_window(3, None));
    }
}
