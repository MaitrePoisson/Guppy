// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
pub mod console;
pub mod model;
pub mod network;
pub mod state;

use crate::state::AppState;
use crate::{labels, reader, shortcuts, tabs, theme, webview2};
use serde_json::{json, Value};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Rect, WebviewUrl};

const PAGE: &str = "src/devtools/devtools.html";

fn refusal(url: &str, discarded: bool) -> Option<&'static str> {
    if discarded {
        Some("sleeping")
    } else if url == "about:blank" || reader::is_web(url) {
        None
    } else {
        Some("internal")
    }
}

fn private(app: &AppHandle, window: u64) -> bool {
    app.state::<AppState>().windows().is_private(window)
}

pub fn layout(app: &AppHandle, window: u64) {
    let Some(webview) = app.get_webview(&labels::devtools(window)) else { return };
    let Some((_, page)) = tabs::areas(app, window) else { return };
    let (dock, size) = app.state::<AppState>().inspectors.with(window, private(app, window), |i| (i.dock, i.sizes.get(i.dock)));
    let area = model::split(page, dock, size).map_or(page, |(_, panel)| panel);
    let _ = webview.set_bounds(Rect { position: LogicalPosition::new(area.x, area.y).into(), size: LogicalSize::new(area.width, area.height).into() });
}

pub fn raise(app: &AppHandle, window: u64) {
    if let Some(webview) = app.get_webview(&labels::devtools(window)) {
        let _ = webview2::raise(&webview);
    }
}

pub fn relayout(app: &AppHandle, window: u64) {
    layout(app, window);
    raise(app, window);
}

pub fn open(app: &AppHandle, window: u64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let private = private(app, window);
    if state.inspectors.with(window, private, |i| std::mem::replace(&mut i.open, true)) {
        raise(app, window);
        return Ok(());
    }
    let target = {
        let windows = state.windows();
        windows.active(window).and_then(|id| windows.tab(id).map(|tab| (id, refusal(&tab.url, tab.discarded))))
    };
    let Some((tab, refused)) = target else {
        state.inspectors.with(window, private, |i| i.open = false);
        return Err("no active tab".into());
    };
    state.inspectors.with(window, private, |i| {
        i.tab = Some(tab);
        i.refused = refused;
        i.reset_logs();
    });
    let label = labels::devtools(window);
    let created = app.get_window(&labels::win(window)).ok_or_else(|| "no such window".to_string()).and_then(|frame| {
        let builder = theme::style(app, WebviewBuilder::new(&label, WebviewUrl::App(PAGE.into())));
        frame.add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(1.0, 1.0)).map_err(|e| e.to_string())
    });
    if let Err(error) = created {
        state.inspectors.with(window, private, |i| i.open = false);
        return Err(error);
    }
    if let Some(webview) = app.get_webview(&label) {
        webview2::lock_down(&webview, None);
        shortcuts::watch(app, &webview);
    }
    relayout(app, window);
    crate::clip::panel::raise(app, window);
    Ok(())
}

pub fn close(app: &AppHandle, window: u64) {
    let state = app.state::<AppState>();
    if !state.inspectors.is_open(window) {
        return;
    }
    state.inspectors.with(window, private(app, window), |i| {
        i.open = false;
        i.tab = None;
        i.refused = None;
        i.reset_logs();
    });
    if let Some(webview) = app.get_webview(&labels::devtools(window)) {
        let _ = webview.close();
    }
}

pub fn toggle(app: &AppHandle, window: u64) -> Result<(), String> {
    if app.state::<AppState>().inspectors.is_open(window) {
        close(app, window);
        Ok(())
    } else {
        open(app, window)
    }
}

pub fn state(app: &AppHandle, window: u64) -> Value {
    app.state::<AppState>().inspectors.with(window, private(app, window), |i| json!({ "open": i.open, "tab": i.tab, "refused": i.refused, "dock": i.dock.name() }))
}

pub fn window_closed(app: &AppHandle, window: u64) {
    close(app, window);
    app.state::<AppState>().inspectors.forget(window);
}

pub fn tab_closed(app: &AppHandle, tab: u64) {
    if let Some(window) = app.state::<AppState>().inspectors.window_of_tab(tab) {
        close(app, window);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_live_web_page_or_a_blank_tab_can_be_inspected() {
        assert_eq!(refusal("https://example.com/", false), None);
        assert_eq!(refusal("http://127.0.0.1:80/", false), None);
        assert_eq!(refusal("about:blank", false), None);
        assert_eq!(refusal("guppy://home", false), Some("internal"));
        assert_eq!(refusal("https://guppy.localhost/home", true), Some("sleeping"));
        assert_eq!(refusal("file:///c:/a.txt", false), Some("internal"));
    }
}
