// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::protocol::to_webview_url;
use crate::security;
use crate::state::AppState;
use crate::tabs::{shown_url, start_url, tab_label};
use crate::webview2::{self, Op};
use tauri::{AppHandle, Manager, Webview};

pub const MIN_ZOOM: f64 = 0.5;
pub const MAX_ZOOM: f64 = 3.0;

pub fn zoom_step(current: f64, dir: i32) -> f64 {
    if dir == 0 {
        return 1.0;
    }
    (((current + f64::from(dir.signum()) * 0.1) * 10.0).round() / 10.0).clamp(MIN_ZOOM, MAX_ZOOM)
}

fn webview_of(app: &AppHandle, id: u64) -> Result<Webview, String> {
    app.get_webview(&tab_label(id)).ok_or_else(|| format!("Unknown tab: {id}"))
}

fn open(app: &AppHandle, id: u64, url: &str) -> Result<(), String> {
    if !security::is_navigation_allowed(url, true) {
        return Err(format!("navigation refused: {url}"));
    }
    let webview = webview_of(app, id)?;
    let target = to_webview_url(url).parse().map_err(|e| format!("invalid url: {e}"))?;
    crate::tabs::trust(app, id);
    crate::tabs::supersede(app, id);
    if let Err(error) = webview.navigate(target) {
        crate::tabs::untrust(app, id);
        return Err(error.to_string());
    }
    let active = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        windows.owner_of_tab(id).and_then(|w| windows.active(w)) == Some(id)
    };
    if active {
        let _ = webview.set_focus();
    }
    Ok(())
}

pub fn go(app: &AppHandle, id: u64, input: &str) -> Result<(), String> {
    let settings = app.state::<AppState>().settings.get();
    open(app, id, &start_url(Some(input), &settings.search_engine, &settings.homepage))
}

pub fn page_target(input: &str, engine: &str) -> Option<String> {
    let url = (input.encode_utf16().count() <= 2048).then(|| crate::url::resolve_input(input, engine)).flatten()?;
    let lower = url.to_ascii_lowercase();
    ["http:", "https:", "guppy:"].iter().any(|scheme| lower.starts_with(scheme)).then_some(url)
}

pub fn open_from_page(app: &AppHandle, id: u64, input: &str) -> Result<(), String> {
    let url = page_target(input, &app.state::<AppState>().settings.get().search_engine).ok_or("invalid url")?;
    open(app, id, &url)
}

pub fn action(app: &AppHandle, id: u64, name: &str) -> Result<(), String> {
    let state = app.state::<AppState>();
    let tab = state.windows().tab(id).cloned().ok_or_else(|| format!("Unknown tab: {id}"))?;
    let webview = webview_of(app, id)?;
    let error_page = shown_url(&tab.url) != tab.url;
    match name {
        "home" => {
            let settings = state.settings.get();
            open(app, id, &start_url(None, &settings.search_engine, &settings.homepage))
        }
        "back" | "forward" => {
            let possible = if name == "back" { tab.can_go_back } else { tab.can_go_forward };
            if possible {
                crate::tabs::trust(app, id);
                if name == "back" && error_page {
                    webview2::back_past_error(&webview, shown_url(&tab.url));
                } else {
                    webview2::run(&webview, if name == "back" { Op::Back } else { Op::Forward });
                }
            }
            Ok(())
        }
        "reload" | "reloadHard" if error_page => open(app, id, &shown_url(&tab.url)),
        "reload" => Ok(webview2::run(&webview, Op::Reload)),
        "reloadHard" => Ok(webview2::run(&webview, Op::HardReload)),
        "stop" => {
            crate::tabs::mark_stopped(app, id);
            webview2::run(&webview, Op::Stop);
            Ok(())
        }
        "devtools" => open_devtools(&webview),
        _ => Err(format!("Unknown action: {name}")),
    }
}

pub fn on_active(app: &AppHandle, window: u64, name: &str) -> Result<(), String> {
    let active = app.state::<AppState>().windows().active(window);
    active.map_or(Ok(()), |id| action(app, id, name))
}

fn open_devtools(webview: &Webview) -> Result<(), String> {
    webview.open_devtools();
    Ok(())
}

pub fn zoom(app: &AppHandle, window: u64, dir: i32) -> Result<f64, String> {
    let state = app.state::<AppState>();
    let (id, next) = {
        let mut windows = state.windows();
        let id = windows.active(window).ok_or("no active tab")?;
        let mut next = 1.0;
        windows.update_tab(id, |tab| {
            tab.zoom = zoom_step(tab.zoom, dir);
            next = tab.zoom;
        });
        (id, next)
    };
    webview_of(app, id)?.set_zoom(next).map_err(|e| e.to_string())?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_open_only_short_web_or_internal_addresses() {
        assert!(page_target("javascript:alert(1)", "duckduckgo").unwrap().starts_with("https://duckduckgo.com/"));
        assert_eq!(page_target("guppy://settings", "duckduckgo").as_deref(), Some("guppy://settings"));
        assert_eq!(page_target("a.org/x", "duckduckgo").as_deref(), Some("https://a.org/x"));
        assert_eq!(page_target("", "duckduckgo"), None);
        assert_eq!(page_target("   ", "duckduckgo"), None);
        assert_eq!(page_target(&"x".repeat(3000), "duckduckgo"), None);
        assert_eq!(page_target("file:///C:/x.html", "duckduckgo"), None);
    }

    #[test]
    fn zoom_moves_by_a_tenth_within_bounds_and_resets() {
        assert_eq!(zoom_step(1.0, 1), 1.1);
        assert_eq!(zoom_step(1.1, 1), 1.2);
        assert_eq!(zoom_step(1.0, -1), 0.9);
        assert_eq!(zoom_step(0.5, -1), 0.5);
        assert_eq!(zoom_step(3.0, 1), 3.0);
        assert_eq!(zoom_step(2.4, 0), 1.0);
        let mut z = 1.0;
        for _ in 0..30 {
            z = zoom_step(z, 1);
        }
        assert_eq!(z, 3.0);
        for _ in 0..30 {
            z = zoom_step(z, -1);
        }
        assert_eq!(z, 0.5);
    }
}
