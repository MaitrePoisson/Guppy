// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::protocol::to_webview_url;
use crate::security;
use crate::state::AppState;
use crate::permissions::site_key;
use crate::tabs::{apply_zoom, shown_url, start_url, tab_label};
use crate::webview2::{self, Op};
use crate::zoom;
use tauri::{AppHandle, Manager, Webview};

fn webview_of(app: &AppHandle, id: u64) -> Result<Webview, String> {
    app.get_webview(&tab_label(id)).ok_or_else(|| format!("Unknown tab: {id}"))
}

pub fn open(app: &AppHandle, id: u64, url: &str) -> Result<(), String> {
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
    if name == "pip" {
        return crate::pip::toggle(app, id);
    }
    if name == "mute" {
        let muted = !tab.muted;
        crate::tabs::update(app, id, |tab| tab.muted = muted);
        if let Ok(webview) = webview_of(app, id) {
            webview2::set_muted(&webview, muted);
        }
        return Ok(());
    }
    let webview = webview_of(app, id)?;
    let error_page = crate::tabs::is_error_page(&tab.url);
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
    let id = app.state::<AppState>().windows().active(window).ok_or("no active tab")?;
    zoom_tab(app, id, dir)
}

pub fn zoom_tab(app: &AppHandle, id: u64, dir: i32) -> Result<f64, String> {
    let state = app.state::<AppState>();
    let url = state.windows().tab(id).map(|tab| tab.url.clone()).ok_or("no such tab")?;
    let private = state.private_window_of_tab(id);
    let applied = match private {
        Some(window) => state.private_store(window).zoom.apply_over(&url, dir, state.zoom.get(&url)),
        None => state.zoom.apply(&url, dir),
    };
    let percent = match applied {
        Some(percent) => {
            let key = site_key(&url);
            let same_site: Vec<u64> = {
                let windows = state.windows();
                let on_site = |id: &u64| windows.tab(*id).is_some_and(|tab| site_key(&tab.url) == key) && (private.is_none() || windows.owner_of_tab(*id) == private);
                windows.all_tab_ids().into_iter().filter(on_site).collect()
            };
            for tab in same_site {
                if let Some(webview) = app.get_webview(&tab_label(tab)) {
                    apply_zoom(app, &webview, tab);
                }
            }
            percent
        }
        None => {
            let mut percent = zoom::DEFAULT;
            state.windows().update_tab(id, |tab| {
                tab.zoom = zoom::step(tab.zoom, dir);
                percent = tab.zoom;
            });
            apply_zoom(app, &webview_of(app, id)?, id);
            percent
        }
    };
    Ok(zoom::factor(percent))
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
}
