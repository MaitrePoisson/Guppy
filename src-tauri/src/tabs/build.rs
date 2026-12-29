// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::address::{new_tab_url, shown_url, tab_label, tidy_url};
use super::events::blocked_changed;
use super::fullscreen::set_html_fullscreen;
use super::status::{allow_navigation, apply_zoom, update};
use super::{areas, emit_update, exclusive, reconcile, sync, window_of_tab};
use crate::labels;
use crate::protocol::{from_webview_url, to_webview_url};
use crate::security;
use crate::state::AppState;
use crate::webview2;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl};

pub fn create(app: &AppHandle, window: u64, input: Option<String>) -> Result<u64, String> {
    exclusive(|| {
        let created = create_now(app, window, input);
        reconcile(app);
        created
    })
}

pub(super) fn create_now(app: &AppHandle, window: u64, input: Option<String>) -> Result<u64, String> {
    let state = app.state::<AppState>();
    let settings = state.settings.get();
    let private = state.windows().is_private(window);
    let url = new_tab_url(private, input.as_deref(), &settings.search_engine, &settings.homepage);
    let target = to_webview_url(&url).parse().map_err(|e| format!("invalid url: {e}"))?;
    let id = state.windows().add_tab(window, &url)?;
    if let Err(error) = build(app, window, id, target) {
        let _ = state.windows().list(window).map(|list| list.remove(id));
        sync(app, window);
        emit_update(app, window);
        return Err(error);
    }
    crate::find::tab_changed(app, window, id);
    crate::clip::tab_changed(app, window);
    crate::palette::tab_changed(app, window);
    crate::app_menu::tab_changed(app, window);
    crate::devtools::tab_changed(app, window);
    sync(app, window);
    emit_update(app, window);
    Ok(id)
}

pub(super) fn build(app: &AppHandle, owner: u64, id: u64, target: tauri::Url) -> Result<(), String> {
    let window = app.get_window(&labels::win(owner)).ok_or("no such window")?;
    let (_, page) = areas(app, owner).ok_or("no window size")?;
    let opener = app.clone();
    let flood = std::sync::Mutex::new(Vec::<u64>::new());
    let guard = app.clone();
    let titled = app.clone();
    let loaded = app.clone();
    let private = app.state::<AppState>().windows().is_private(owner);
    let builder = crate::theme::style(app, crate::private::configure(WebviewBuilder::new(tab_label(id), WebviewUrl::External(target)), owner, private))
        .disable_drag_drop_handler()
        .initialization_script(webview2::DENIED_QUERIES)
        .initialization_script(webview2::HIDE_TAURI)
        .initialization_script(webview2::WHEEL_ZOOM)
        .on_navigation(move |target| match allow_navigation(&guard, id, target.as_str()) {
            security::Verdict::Allow => true,
            security::Verdict::External => {
                security::open_external(&from_webview_url(target.as_str()));
                false
            }
            security::Verdict::Block => false,
        })
        .on_document_title_changed(move |webview, title| {
            let url = webview.url().map(|u| from_webview_url(u.as_str())).unwrap_or_default();
            let state = titled.state::<AppState>();
            let private = state.windows().is_private_tab(id);
            if !private && state.history.set_title(&url, Some(&title)) {
                let _ = titled.emit("history:changed", ());
            }
            update(&titled, id, |tab| tab.title = Some(title));
        })
        .on_page_load(move |webview, payload| {
            let url = from_webview_url(payload.url().as_str());
            let started = matches!(payload.event(), PageLoadEvent::Started);
            update(&loaded, id, |tab| {
                let same_page = tab.url == tidy_url(&url);
                tab.url = tidy_url(&url);
                tab.loading = started;
                if started {
                    tab.favicon = None;
                    tab.icon = None;
                    if !same_page {
                        tab.title = None;
                    }
                }
            });
            apply_zoom(&loaded, &webview, id);
            if started {
                crate::auth::navigated(&loaded, id, &url);
                crate::prompt::navigated(&loaded, id, &url);
            } else {
                crate::auth::loaded(&loaded, id);
            }
            if !started {
                webview2::refresh(&webview, loaded.clone(), id);
            }
        })
        .on_new_window(move |opened, _| {
            let opened = from_webview_url(opened.as_str());
            let from = opener.state::<AppState>().windows().tab(id).map(|t| t.url.clone()).unwrap_or_default();
            match security::page_navigation(&opened, &from) {
                security::Verdict::Allow => {
                    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
                    if security::flood_allows(&mut flood.lock().unwrap_or_else(|e| e.into_inner()), now) {
                        let app = opener.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Ok(window) = window_of_tab(&app, id) {
                                let _ = create(&app, window, Some(opened));
                            }
                        });
                    }
                }
                security::Verdict::External => security::open_external(&opened),
                security::Verdict::Block => {}
            }
            NewWindowResponse::Deny
        });
    window.add_child(builder, LogicalPosition::new(page.x, page.y), LogicalSize::new(page.width, page.height)).map_err(|e| e.to_string())?;
    if let Some(webview) = app.get_webview(&tab_label(id)) {
        webview2::lock_down(&webview, Some(id));
        let fullscreen = app.clone();
        webview2::watch_fullscreen(&webview, move |on| set_html_fullscreen(&fullscreen, id, on));
        crate::shortcuts::watch(app, &webview);
        let wheel = app.clone();
        webview2::watch_wheel(&webview, move |dir| {
            let app = wheel.clone();
            tauri::async_runtime::spawn(async move {
                let _ = crate::nav::zoom_tab(&app, id, dir);
            });
        });
        crate::context_menu::watch(app, &webview);
        crate::downloads::watch(app, &webview, id);
        crate::auth::watch(app, &webview, id);
        let blocker = app.clone();
        webview2::watch_requests(&webview, move |url, kind| {
            let state = blocker.state::<AppState>();
            let source = state.windows().tab(id).map(|t| shown_url(&if t.loading { t.nav_url.clone().unwrap_or(t.url.clone()) } else { t.url.clone() }));
            let private = state.private_window_of_tab(id);
            let blocked = state.adblock.decide(private, id, url, &source.unwrap_or_default(), kind) == crate::adblock::Verdict::Block;
            if blocked {
                blocked_changed(&blocker, id);
                crate::devtools::blocked(&blocker, id, url, kind, state.adblock.reason_for(url, private));
            }
            blocked
        });
        webview2::attach(&webview, app.clone(), id);
    }
    Ok(())
}
