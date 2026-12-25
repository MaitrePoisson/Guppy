// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
mod address;
mod events;
mod fullscreen;
mod layout;
mod model;
mod session;
mod status;
mod switch;

pub use address::{display_title, id_of_label, is_error_page, new_tab_url, shown_url, start_url, tab_label, tidy_url, WELCOME};
pub use fullscreen::set_html_fullscreen;
use fullscreen::page_covers_window;
pub use layout::{areas, exclusive, resized, sync, sync_all, Area, UI_HEIGHT};
#[cfg(feature = "e2e")]
pub use layout::SYNC_PASSES;
pub use model::{Tab, TabList};
pub use session::{open_session, save_session, window_closed};
pub use events::{emit_update, emit_update_all, navigation_started};
use events::{blocked_changed, BLOCK_UPDATES};
pub use status::{apply_zoom, crashed, is_superseded, load_failed, mark_stopped, reconcile, reopen, states, supersede, take_stopped, trust, untrust, update, visited, window_for, window_of_tab};
use status::{allow_navigation, RETIRED};
pub use switch::{close_active, cycle, cycled, move_to, nth, open_internal, shift, toggle_bookmark};
use crate::labels;
use crate::protocol::{from_webview_url, to_webview_url};
use crate::security;
use crate::split::{self, Panes, Split};
use crate::state::AppState;
use crate::webview2;
use serde_json::{json, Value};
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl};

fn shown_split(app: &AppHandle, window: u64, page: Area) -> Option<(Split, Panes)> {
    let split = app.state::<AppState>().windows().split(window)?;
    (split::fits(page.width) && !page_covers_window(app, window)).then(|| (split, split::panes(page, split.ratio)))
}

pub fn split_info(app: &AppHandle, window: u64) -> Value {
    let (state, active) = (app.state::<AppState>(), app.state::<AppState>().windows().active(window));
    let split = state.windows().split(window);
    let shown = areas(app, window).is_some_and(|(_, page)| shown_split(app, window, page).is_some());
    split.map_or(Value::Null, |s| json!({ "left": s.left, "right": s.right, "active": active, "ratio": s.ratio, "shown": shown }))
}

pub fn split_open(app: &AppHandle, window: u64, tab: Option<u64>) -> Result<(), String> {
    if let Some(tab) = tab {
        if window_of_tab(app, tab)? != window {
            return Err(format!("Unknown tab: {tab}"));
        }
    }
    exclusive(|| {
        let opened = split_open_now(app, window, tab);
        reconcile(app);
        opened
    })
}

fn split_open_now(app: &AppHandle, window: u64, tab: Option<u64>) -> Result<(), String> {
    let (ids, active, open) = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        (windows.ids(window), windows.active(window), windows.split(window).is_some())
    };
    let active = active.ok_or("no active tab")?;
    if open {
        return tab.map_or(Ok(()), |tab| activate_now(app, tab));
    }
    let other = match tab {
        Some(tab) => Some(tab),
        None => cycled(&ids, Some(active), 1).filter(|next| *next != active),
    };
    let fresh = if other.is_none() { Some(create_now(app, window, None)?) } else { None };
    let other = other.or(fresh).ok_or("no tab to split with")?;
    {
        let state = app.state::<AppState>();
        let mut windows = state.windows();
        let list = windows.list(window).ok_or("no such window")?;
        list.activate(active)?;
        list.open_split(other)?;
        if fresh.is_some() {
            list.activate(other)?;
        }
    }
    revive(app, other)?;
    sync(app, window);
    emit_update(app, window);
    Ok(())
}

pub fn split_close(app: &AppHandle, window: u64) -> Result<(), String> {
    exclusive(|| {
        let active = {
            let state = app.state::<AppState>();
            let mut windows = state.windows();
            windows.list(window).ok_or("no such window")?.close_split();
            windows.active(window)
        };
        sync(app, window);
        if let Some(webview) = active.and_then(|id| app.get_webview(&tab_label(id))) {
            let _ = webview.set_focus();
        }
        emit_update(app, window);
        Ok(())
    })
}

pub fn split_toggle(app: &AppHandle, window: u64) -> Result<(), String> {
    if app.state::<AppState>().windows().split(window).is_some() {
        split_close(app, window)
    } else {
        split_open(app, window, None)
    }
}

pub fn split_drag(app: &AppHandle, window: u64, screen_x: f64, done: bool) -> Result<(), String> {
    let (_, page) = areas(app, window).ok_or("no such window")?;
    if split::fits(page.width) {
        let ratio = split::dragged_ratio(app, window, page, screen_x).ok_or("no such window")?;
        split_ratio(app, window, ratio)?;
    }
    if done {
        let active = app.state::<AppState>().windows().active(window);
        if let Some(webview) = active.and_then(|id| app.get_webview(&tab_label(id))) {
            let _ = webview.set_focus();
        }
    }
    Ok(())
}

pub fn split_reset(app: &AppHandle, window: u64) -> Result<(), String> {
    split_ratio(app, window, split::HALF)
}

fn split_ratio(app: &AppHandle, window: u64, ratio: f64) -> Result<(), String> {
    let changed = app.state::<AppState>().windows().list(window).ok_or("no such window")?.set_split_ratio(ratio);
    if changed {
        sync(app, window);
        emit_split(app, window);
    }
    Ok(())
}

pub fn pane_focused(app: &AppHandle, tab: u64) {
    let Ok(window) = window_of_tab(app, tab) else { return };
    let state = app.state::<AppState>();
    let switched = {
        let mut windows = state.windows();
        let in_view = windows.split(window).is_some_and(|s| s.has(tab));
        in_view && windows.active(window) != Some(tab) && windows.list(window).is_some_and(|list| list.activate(tab).is_ok())
    };
    if switched {
        crate::find::tab_changed(app, window, tab);
        crate::palette::tab_changed(app, window);
        emit_update(app, window);
    }
}

fn emit_split(app: &AppHandle, id: u64) {
    let _ = app.emit_to(labels::ui(id), "split:update", split_info(app, id));
}

pub fn create(app: &AppHandle, window: u64, input: Option<String>) -> Result<u64, String> {
    exclusive(|| {
        let created = create_now(app, window, input);
        reconcile(app);
        created
    })
}

fn create_now(app: &AppHandle, window: u64, input: Option<String>) -> Result<u64, String> {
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
    crate::palette::tab_changed(app, window);
    sync(app, window);
    emit_update(app, window);
    Ok(id)
}

fn build(app: &AppHandle, owner: u64, id: u64, target: tauri::Url) -> Result<(), String> {
    let window = app.get_window(&labels::win(owner)).ok_or("no such window")?;
    let (_, page) = areas(app, owner).ok_or("no window size")?;
    let opener = app.clone();
    let flood = std::sync::Mutex::new(Vec::<u64>::new());
    let guard = app.clone();
    let titled = app.clone();
    let loaded = app.clone();
    let private = app.state::<AppState>().windows().is_private(owner);
    let builder = crate::theme::style(app, crate::private::configure(WebviewBuilder::new(tab_label(id), WebviewUrl::External(target)), owner, private))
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
            let blocked = state.adblock.decide(id, url, &source.unwrap_or_default(), kind) == crate::adblock::Verdict::Block;
            if blocked {
                blocked_changed(&blocker, id);
            }
            blocked
        });
        webview2::attach(&webview, app.clone(), id);
    }
    Ok(())
}

fn revive(app: &AppHandle, id: u64) -> Result<(), String> {
    let url = app.state::<AppState>().windows().tab(id).filter(|t| t.discarded).map(|t| t.url.clone());
    let Some(url) = url else { return Ok(()) };
    let window = window_of_tab(app, id)?;
    trust(app, id);
    build(app, window, id, to_webview_url(&url).parse().map_err(|e| format!("invalid url: {e}"))?)?;
    update(app, id, |tab| {
        tab.discarded = false;
        tab.loading = true;
    });
    Ok(())
}

pub fn close(app: &AppHandle, id: u64) -> Result<(), String> {
    exclusive(|| leave_and_reconcile(app, id, true))
}

pub fn close_others(app: &AppHandle, keep: u64) -> Result<(), String> {
    let window = window_of_tab(app, keep)?;
    let ids = app.state::<AppState>().windows().ids(window);
    for id in ids.into_iter().filter(|id| *id != keep) {
        close(app, id)?;
    }
    activate(app, keep)
}

pub fn is_fresh_extra(app: &AppHandle, id: u64) -> bool {
    let state = app.state::<AppState>();
    let windows = state.windows();
    windows.owner_of_tab(id).and_then(|w| windows.get(w)).is_some_and(|w| w.tabs.tabs().len() > 1) && windows.tab(id).is_some_and(|t| t.fresh)
}

pub fn retire(app: &AppHandle, id: u64) {
    RETIRED.lock().unwrap_or_else(|e| e.into_inner()).push(id);
    let _ = exclusive(|| leave_and_reconcile(app, id, false));
}

fn leave_and_reconcile(app: &AppHandle, id: u64, destroy: bool) -> Result<(), String> {
    let left = leave(app, id, destroy);
    reconcile(app);
    left
}

fn leave(app: &AppHandle, id: u64, destroy: bool) -> Result<(), String> {
    let state = app.state::<AppState>();
    let window = window_of_tab(app, id)?;
    let empty = {
        let mut windows = state.windows();
        let list = windows.list(window).ok_or("no such window")?;
        list.remove_with(id, destroy)?;
        list.tabs().is_empty()
    };
    crate::auth::closed(app, id);
    crate::prompt::closed(app, id);
    crate::find::tab_closed(app, id);
    crate::palette::tab_changed(app, window);
    crate::webview2::forget_tab(id);
    app.state::<AppState>().adblock.forget(id);
    app.state::<AppState>().reader.forget(id);
    if let Some(m) = BLOCK_UPDATES.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        m.remove(&id);
    }
    if let Some(webview) = app.get_webview(&tab_label(id)) {
        let _ = if destroy { webview.close() } else { webview.hide() };
    }
    if empty {
        create_now(app, window, None)?;
    } else {
        let active = state.windows().active(window);
        if let Some(id) = active {
            revive(app, id)?;
        }
        sync(app, window);
        emit_update(app, window);
    }
    Ok(())
}

pub fn transfer(app: &AppHandle, id: u64, to: u64, index: Option<usize>) -> Result<bool, String> {
    exclusive(|| {
        let moved = transfer_now(app, id, to, index);
        reconcile(app);
        moved
    })
}

fn transfer_now(app: &AppHandle, id: u64, to: u64, index: Option<usize>) -> Result<bool, String> {
    let state = app.state::<AppState>();
    let from = window_of_tab(app, id)?;
    let target = app.get_window(&labels::win(to)).ok_or("no such window")?;
    let webview = app.get_webview(&tab_label(id));
    if let Some(webview) = &webview {
        webview.reparent(&target).map_err(|e| e.to_string())?;
    }
    crate::find::tab_closed(app, id);
    crate::auth::closed(app, id);
    crate::prompt::closed(app, id);
    let emptied = {
        let mut windows = state.windows();
        let detached = windows.detach(from, id)?;
        windows.adopt(to, detached.tab, index)?;
        detached.emptied
    };
    if !emptied {
        let active = state.windows().active(from);
        if let Some(active) = active {
            revive(app, active)?;
            crate::find::tab_changed(app, from, active);
            crate::palette::tab_changed(app, from);
        }
        sync(app, from);
        emit_update(app, from);
    }
    crate::find::tab_changed(app, to, id);
    crate::palette::tab_changed(app, to);
    revive(app, id)?;
    sync(app, to);
    if let Some(webview) = webview.or_else(|| app.get_webview(&tab_label(id))) {
        let _ = webview.set_focus();
    }
    emit_update(app, to);
    Ok(emptied)
}

pub fn activate(app: &AppHandle, id: u64) -> Result<(), String> {
    exclusive(|| {
        let activated = activate_now(app, id);
        reconcile(app);
        activated
    })
}

fn activate_now(app: &AppHandle, id: u64) -> Result<(), String> {
    let window = window_of_tab(app, id)?;
    app.state::<AppState>().windows().list(window).ok_or("no such window")?.activate(id)?;
    crate::find::tab_changed(app, window, id);
    crate::palette::tab_changed(app, window);
    revive(app, id)?;
    sync(app, window);
    if let Some(webview) = app.get_webview(&tab_label(id)) {
        let _ = webview.set_focus();
    }
    emit_update(app, window);
    Ok(())
}
