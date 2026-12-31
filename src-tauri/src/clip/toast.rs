// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::Toast;
use crate::state::AppState;
use crate::tabs::{self, Area};
use crate::{labels, theme, webview2};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Rect, Webview, WebviewUrl};

const PAGE: &str = "src/clip/toast.html";
pub const LIFETIME: Duration = Duration::from_millis(2500);
pub const WIDTH: f64 = 260.0;
pub const HEIGHT: f64 = 36.0;
const MARGIN: f64 = 24.0;

static SEQUENCE: AtomicU64 = AtomicU64::new(0);

pub fn fragment(toast: Toast) -> &'static str {
    match toast {
        Toast::Copied => "copied",
        Toast::Pinned => "pinned",
        Toast::Cut => "cut",
        Toast::Empty => "empty",
        Toast::Failed => "failed",
        Toast::NoVideo => "novideo",
        Toast::NoQr => "noqr",
    }
}

pub fn key(toast: Toast) -> &'static str {
    match toast {
        Toast::Copied => "clip.toast.copied",
        Toast::Pinned => "clip.toast.pinned",
        Toast::Cut => "clip.toast.cut",
        Toast::Empty => "clip.toast.empty",
        Toast::Failed => "clip.toast.failed",
        Toast::NoVideo => "clip.toast.novideo",
        Toast::NoQr => "clip.toast.noqr",
    }
}

pub fn area(page: Area) -> Area {
    let width = WIDTH.min(page.width);
    Area { x: page.x + (page.width - width) / 2.0, y: (page.y + page.height - HEIGHT - MARGIN).max(page.y), width, height: HEIGHT }
}

#[derive(Default)]
pub struct Toasts(Mutex<HashMap<u64, u64>>);

impl Toasts {
    fn lock(&self) -> MutexGuard<'_, HashMap<u64, u64>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn begin(&self, window: u64) -> (u64, bool) {
        let ticket = SEQUENCE.fetch_add(1, Ordering::SeqCst) + 1;
        (ticket, self.lock().insert(window, ticket).is_some())
    }

    fn end(&self, window: u64, ticket: u64) -> bool {
        let mut all = self.lock();
        all.get(&window) == Some(&ticket) && all.remove(&window).is_some()
    }

    pub fn is_shown(&self, window: u64) -> bool {
        self.lock().contains_key(&window)
    }

    fn forget(&self, window: u64) -> bool {
        self.lock().remove(&window).is_some()
    }
}

fn layout(app: &AppHandle, window: u64, webview: &Webview) {
    let Some((_, page)) = tabs::areas_full(app, window) else { return };
    let area = area(page);
    let _ = webview.set_bounds(Rect { position: LogicalPosition::new(area.x, area.y).into(), size: LogicalSize::new(area.width, area.height).into() });
}

fn site_focus(app: &AppHandle, window: u64) -> Option<Webview> {
    let active = app.state::<AppState>().windows().active(window).map(tabs::tab_label);
    [Some(labels::ui(window)), active].into_iter().flatten().filter_map(|label| app.get_webview(&label)).find(|w| webview2::has_focus(w).unwrap_or(false))
}

fn hand_back(toast: &Webview, to: Option<&Webview>) {
    if let Some(site) = to.filter(|_| webview2::has_focus(toast).unwrap_or(false)) {
        let _ = site.set_focus();
    }
}

fn expire(app: &AppHandle, window: u64, ticket: u64, site: Option<Webview>) {
    if !app.state::<AppState>().toast.end(window, ticket) {
        return;
    }
    if let Some(toast) = app.get_webview(&labels::clip_toast(window)) {
        hand_back(&toast, site.as_ref());
        let _ = toast.close();
    }
}

pub fn show(app: &AppHandle, window: u64, toast: Toast) -> Result<(), String> {
    let state = app.state::<AppState>();
    let label = labels::clip_toast(window);
    let frame = app.get_window(&labels::win(window)).ok_or("no such window")?;
    let site = site_focus(app, window);
    let (ticket, replaced) = state.toast.begin(window);
    let existing = app.get_webview(&label).filter(|_| replaced);
    let shown = match existing {
        Some(webview) => webview.url().map_err(|e| e.to_string()).and_then(|mut url| {
            url.set_fragment(Some(fragment(toast)));
            webview.navigate(url).map_err(|e| e.to_string())
        }),
        None => {
            let url = WebviewUrl::App(format!("{PAGE}#{}", fragment(toast)).into());
            frame.add_child(theme::style(app, WebviewBuilder::new(&label, url)), LogicalPosition::new(0.0, 0.0), LogicalSize::new(WIDTH, HEIGHT)).map(|_| ()).map_err(|e| e.to_string())
        }
    };
    if let Err(error) = shown {
        state.toast.end(window, ticket);
        return Err(error);
    }
    if let Some(webview) = app.get_webview(&label) {
        layout(app, window, &webview);
        webview2::lock_down(&webview, None);
        let _ = webview2::raise(&webview);
        hand_back(&webview, site.as_ref());
    }
    let sink = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(LIFETIME);
        expire(&sink, window, ticket, site);
    });
    Ok(())
}

pub fn raise(app: &AppHandle, window: u64) {
    if let Some(webview) = app.get_webview(&labels::clip_toast(window)) {
        let _ = webview2::raise(&webview);
    }
}

pub fn relayout(app: &AppHandle, window: u64) {
    if let Some(webview) = app.get_webview(&labels::clip_toast(window)) {
        layout(app, window, &webview);
    }
}

pub fn window_closed(app: &AppHandle, window: u64) {
    if app.state::<AppState>().toast.forget(window) {
        if let Some(webview) = app.get_webview(&labels::clip_toast(window)) {
            let _ = webview.close();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_toast_has_its_own_fragment_and_a_key_in_both_languages() {
        let all = [Toast::Copied, Toast::Pinned, Toast::Cut, Toast::Empty, Toast::Failed];
        let names: Vec<_> = all.iter().map(|t| fragment(*t)).collect();
        assert_eq!(names, ["copied", "pinned", "cut", "empty", "failed"]);
        for lang in ["en", "fr"] {
            for toast in all {
                let key = key(toast);
                assert_eq!(key, format!("clip.toast.{}", fragment(toast)));
                assert_ne!(crate::i18n::translate(lang, key, &[]), key, "{lang} lacks {key}");
            }
        }
    }

    #[test]
    fn the_toast_lasts_two_and_a_half_seconds() {
        assert_eq!(LIFETIME, Duration::from_millis(2500));
    }

    #[test]
    fn a_new_toast_replaces_the_shown_one_and_only_the_last_ticket_ends_it() {
        let toasts = Toasts::default();
        let (first, replaced) = toasts.begin(1);
        assert!(!replaced && toasts.is_shown(1) && !toasts.is_shown(2));
        let (second, replaced) = toasts.begin(1);
        assert!(replaced && second > first);
        assert!(!toasts.end(1, first) && toasts.is_shown(1));
        assert!(toasts.end(1, second) && !toasts.is_shown(1));
        assert!(!toasts.end(1, second));
    }

    #[test]
    fn windows_have_their_own_toast_and_closing_one_forgets_it() {
        let toasts = Toasts::default();
        let (a, _) = toasts.begin(1);
        let (b, _) = toasts.begin(2);
        assert!(toasts.end(1, a) && toasts.is_shown(2));
        assert!(toasts.forget(2) && !toasts.end(2, b));
    }

    #[test]
    fn the_toast_sits_at_the_bottom_centre_of_the_page_and_never_leaves_it() {
        let page = Area { x: 0.0, y: 100.0, width: 1000.0, height: 600.0 };
        let wide = area(page);
        assert_eq!((wide.x, wide.width, wide.height), (370.0, WIDTH, HEIGHT));
        assert_eq!(wide.y, 100.0 + 600.0 - HEIGHT - MARGIN);
        let narrow = area(Area { x: 10.0, y: 50.0, width: 120.0, height: 30.0 });
        assert_eq!((narrow.x, narrow.y, narrow.width), (10.0, 50.0, 120.0));
    }
}
