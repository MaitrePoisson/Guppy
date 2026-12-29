// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
pub mod console;
pub mod model;
pub mod network;
pub mod ram;
pub mod relay;
pub mod state;

use crate::adblock::{Kind, UserRule, Verdict};
use crate::state::AppState;
use crate::tabs::Area;
use crate::{labels, nav, reader, shortcuts, tabs, theme, webview2};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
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

fn plan(app: &AppHandle, window: u64, page: Area) -> Option<(Area, Area)> {
    let state = app.state::<AppState>();
    if !state.inspectors.is_open(window) || tabs::page_covers_window(app, window) {
        return None;
    }
    let (dock, size) = state.inspectors.with(window, private(app, window), |i| (i.dock, i.sizes.get(i.dock)));
    model::split(page, dock, size)
}

pub fn split_page(app: &AppHandle, window: u64, page: Area) -> Area {
    plan(app, window, page).map_or(page, |(rest, _)| rest)
}

pub fn place(app: &AppHandle, window: u64, page: Area) {
    let Some(webview) = app.get_webview(&labels::devtools(window)) else { return };
    match plan(app, window, page) {
        Some((_, area)) => {
            let _ = webview.set_bounds(Rect { position: LogicalPosition::new(area.x, area.y).into(), size: LogicalSize::new(area.width, area.height).into() });
            let _ = webview.show();
        }
        None => {
            let _ = webview.hide();
        }
    }
}

pub fn raise(app: &AppHandle, window: u64) {
    if let Some(webview) = app.get_webview(&labels::devtools(window)) {
        let _ = webview2::raise(&webview);
    }
}

pub fn relayout(app: &AppHandle, window: u64, page: Area) {
    place(app, window, page);
    raise(app, window);
}

const EVENTS: [&str; 6] = [
    "Network.requestWillBeSent",
    "Network.responseReceived",
    "Network.loadingFinished",
    "Network.loadingFailed",
    "Runtime.consoleAPICalled",
    "Runtime.exceptionThrown",
];

fn unfollow(app: &AppHandle, tab: u64) {
    if let Some(webview) = app.get_webview(&tabs::tab_label(tab)) {
        webview2::unsubscribe(&webview, tab);
    }
}

fn follow(app: &AppHandle, window: u64, tab: u64) {
    let Some(webview) = app.get_webview(&tabs::tab_label(tab)) else { return };
    let handle = app.clone();
    webview2::subscribe(&webview, tab, &EVENTS, move |name, json| {
        for kind in handle.state::<AppState>().inspectors.feed(window, tab, name, &json) {
            relay::notify(&handle, window, kind);
        }
    });
}

fn target(app: &AppHandle, window: u64) -> Option<(u64, Option<&'static str>, String)> {
    let state = app.state::<AppState>();
    let windows = state.windows();
    windows.active(window).and_then(|id| windows.tab(id).map(|tab| (id, refusal(&tab.url, tab.discarded), tab.url.clone())))
}

fn attach(app: &AppHandle, window: u64) -> Result<(), String> {
    let (tab, refused, url) = target(app, window).ok_or("no active tab")?;
    let state = app.state::<AppState>();
    let private = private(app, window);
    let previous = state.inspectors.with(window, private, |i| {
        i.refused = refused;
        i.tab.replace(tab)
    });
    if let Some(previous) = previous {
        unfollow(app, previous);
    }
    state.inspectors.with(window, private, |i| {
        i.reset_logs();
        i.network.set_page(&url);
    });
    if refused.is_none() {
        follow(app, window, tab);
    }
    relay::notify(app, window, "state");
    ram::sync(app, window);
    Ok(())
}

pub fn tab_changed(app: &AppHandle, window: u64) {
    if !app.state::<AppState>().inspectors.is_open(window) {
        return;
    }
    let Some((tab, refused, _)) = target(app, window) else { return };
    let current = app.state::<AppState>().inspectors.with(window, private(app, window), |i| (i.tab, i.refused));
    if current != (Some(tab), refused) {
        let _ = attach(app, window);
    }
}

pub fn navigated(app: &AppHandle, tab: u64, url: &str) {
    let state = app.state::<AppState>();
    let Some(window) = state.inspectors.window_of_tab(tab) else { return };
    let refused = refusal(url, false);
    let was = state.inspectors.with(window, private(app, window), |i| {
        i.network.reset();
        i.network.set_page(url);
        std::mem::replace(&mut i.refused, refused)
    });
    match (was, refused) {
        (None, Some(_)) => unfollow(app, tab),
        (Some(_), None) => follow(app, window, tab),
        _ => {}
    }
    relay::notify(app, window, "state");
    ram::sync(app, window);
}

fn refuse(app: &AppHandle, tab: u64, reason: &'static str) {
    let state = app.state::<AppState>();
    let Some(window) = state.inspectors.window_of_tab(tab) else { return };
    state.inspectors.with(window, private(app, window), |i| i.refused = Some(reason));
    unfollow(app, tab);
    relay::notify(app, window, "state");
}

fn reportable(kind: Kind, refused: Option<&str>) -> bool {
    kind != Kind::Document && refused.is_none()
}

pub fn blocked(app: &AppHandle, tab: u64, url: &str, kind: Kind, reason: &str) {
    let state = app.state::<AppState>();
    let Some(window) = state.inspectors.window_of_tab(tab) else { return };
    let seen = state.inspectors.with(window, private(app, window), |i| {
        let seen = reportable(kind, i.refused);
        if seen {
            i.network.blocked(url, kind, reason);
        }
        seen
    });
    if seen {
        relay::notify(app, window, "network");
        relay::notify(app, window, "budget");
    }
}

pub fn slept(app: &AppHandle, tab: u64) {
    refuse(app, tab, "sleeping");
}

pub fn crashed(app: &AppHandle, tab: u64) {
    refuse(app, tab, "crashed");
}

#[cfg(feature = "e2e")]
pub fn stats(app: &AppHandle, window: u64) -> Value {
    let state = app.state::<AppState>();
    let (tab, mut seen) = state.inspectors.with(window, private(app, window), |i| {
        let urls: Vec<String> = i.network.entries().map(|e| e.url.clone()).collect();
        let messages: Vec<String> = i.console.entries().map(|e| e.text.clone()).collect();
        let blocked: Vec<String> = i.network.entries().filter(|e| e.blocked).map(|e| format!("{} {}", e.url, e.rule.clone().unwrap_or_default())).collect();
        (i.tab, json!({ "received": i.received, "sent": i.sent, "network": urls.len(), "console": messages.len(), "urls": urls, "blocked": blocked, "messages": messages, "requests": i.network.budget.requests, "bytes": i.network.budget.bytes, "ramSamples": i.ram_samples, "ramRunning": i.ram_running, "ram": i.ram }))
    });
    let subscriptions = tab.and_then(|id| app.get_webview(&tabs::tab_label(id)).map(|webview| webview2::subscriptions(&webview, id))).unwrap_or(0);
    seen["subscriptions"] = json!(subscriptions);
    seen
}

pub fn open(app: &AppHandle, window: u64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let private = private(app, window);
    let was_open = state.inspectors.with(window, private, |i| {
        let was = std::mem::replace(&mut i.open, true);
        if !was {
            i.ram_samples = 0;
            i.received = 0;
            i.sent.clear();
        }
        was
    });
    if was_open {
        raise(app, window);
        return Ok(());
    }
    if let Err(error) = attach(app, window) {
        state.inspectors.with(window, private, |i| i.open = false);
        return Err(error);
    }
    let label = labels::devtools(window);
    let created = app.get_window(&labels::win(window)).ok_or_else(|| "no such window".to_string()).and_then(|frame| {
        let builder = theme::style(app, WebviewBuilder::new(&label, WebviewUrl::App(PAGE.into())));
        frame.add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(1.0, 1.0)).map_err(|e| e.to_string())
    });
    if let Err(error) = created {
        shut(app, window);
        return Err(error);
    }
    if let Some(webview) = app.get_webview(&label) {
        webview2::lock_down(&webview, None);
        shortcuts::watch(app, &webview);
    }
    tabs::sync(app, window);
    crate::clip::panel::raise(app, window);
    Ok(())
}

fn shut(app: &AppHandle, window: u64) {
    let state = app.state::<AppState>();
    if !state.inspectors.is_open(window) {
        return;
    }
    let tab = state.inspectors.with(window, private(app, window), |i| {
        i.open = false;
        i.refused = None;
        i.reset_logs();
        i.tab.take()
    });
    if let Some(tab) = tab {
        unfollow(app, tab);
    }
    relay::forget(window);
    if let Some(webview) = app.get_webview(&labels::devtools(window)) {
        let _ = webview.close();
    }
}

pub fn close(app: &AppHandle, window: u64) {
    if app.state::<AppState>().inspectors.is_open(window) {
        shut(app, window);
        tabs::sync(app, window);
    }
}

static SWITCHING: AtomicBool = AtomicBool::new(false);

pub fn toggle(app: &AppHandle, window: u64) -> Result<(), String> {
    if SWITCHING.swap(true, Ordering::AcqRel) {
        return Ok(());
    }
    let done = if app.state::<AppState>().inspectors.is_open(window) {
        close(app, window);
        Ok(())
    } else {
        open(app, window)
    };
    SWITCHING.store(false, Ordering::Release);
    done
}

pub fn state(app: &AppHandle, window: u64) -> Value {
    change(app, window, |i| i.summary())
}

fn change<R>(app: &AppHandle, window: u64, change: impl FnOnce(&mut state::Inspector) -> R) -> R {
    app.state::<AppState>().inspectors.with(window, private(app, window), change)
}

pub fn snapshot(app: &AppHandle, window: u64) -> Value {
    change(app, window, |i| i.snapshot())
}

pub fn set_view(app: &AppHandle, window: u64, view: &str) -> Result<(), String> {
    let view = state::VIEWS.iter().find(|name| **name == view).ok_or("unknown view")?;
    change(app, window, |i| i.view = view);
    ram::sync(app, window);
    Ok(())
}

pub fn set_dock(app: &AppHandle, window: u64, dock: &str) -> Result<Value, String> {
    let dock = model::Dock::parse(dock).ok_or("unknown dock")?;
    change(app, window, |i| i.dock = dock);
    tabs::sync(app, window);
    Ok(change(app, window, |i| i.geometry()))
}

pub fn resize(app: &AppHandle, window: u64, size: f64) -> Result<Value, String> {
    if !size.is_finite() {
        return Err("invalid size".into());
    }
    let (_, page) = tabs::areas_full(app, window).ok_or("no such window")?;
    change(app, window, |i| {
        let dock = i.dock;
        i.sizes.set(dock, model::clamp(dock, page, size));
    });
    tabs::sync(app, window);
    Ok(change(app, window, |i| i.geometry()))
}

pub fn clear(app: &AppHandle, window: u64, kind: &str) -> Result<(), String> {
    match kind {
        "network" => change(app, window, |i| i.network.clear()),
        "console" => change(app, window, |i| i.console.clear()),
        _ => return Err("unknown log".into()),
    }
    Ok(())
}

pub fn eval(app: &AppHandle, window: u64, expression: &str) -> Result<console::EvalResult, String> {
    if expression.trim().is_empty() || expression.chars().count() > console::MAX_EVAL {
        return Err("invalid expression".into());
    }
    let (tab, refused) = change(app, window, |i| (i.tab, i.refused));
    let tab = tab.ok_or("no inspected tab")?;
    if refused.is_some() {
        return Err("not available on this page".into());
    }
    let webview = app.get_webview(&tabs::tab_label(tab)).ok_or("no such tab")?;
    let params = json!({ "expression": expression, "awaitPromise": true, "timeout": 5000, "userGesture": true, "generatePreview": true }).to_string();
    let result = match webview2::call(&webview, "Runtime.evaluate", &params, Duration::from_secs(6)) {
        Ok(answer) => console::format_eval(&answer),
        Err(_) => console::EvalResult { ok: false, text: "@stopped".into() },
    };
    let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
    change(app, window, |i| i.console.evaluated(expression, &result, at));
    relay::notify(app, window, "console");
    Ok(result)
}

pub fn domain_rule(app: &AppHandle, window: u64, domain: &str, action: &str) -> Result<Value, String> {
    let rule = match action {
        "block" => UserRule::Block,
        "allow" => UserRule::Allow,
        "clear" => UserRule::Clear,
        _ => return Err("unknown action".into()),
    };
    let domain = domain.trim().trim_end_matches('.').to_ascii_lowercase();
    if !change(app, window, |i| i.network.entries().any(|e| e.domain.eq_ignore_ascii_case(&domain))) {
        return Err("domain not in this window's log".into());
    }
    app.state::<AppState>().set_domain_rule(private(app, window).then_some(window), &domain, rule)?;
    Ok(json!({ "domain": domain, "action": action }))
}

pub fn explain(app: &AppHandle, window: u64, id: u64) -> Result<Value, String> {
    let (tab, entry) = change(app, window, |i| (i.tab, i.network.entries().find(|e| e.id == id).map(|e| (e.url.clone(), e.kind))));
    let (url, kind) = entry.ok_or("no such request")?;
    let state = app.state::<AppState>();
    let page = tab.and_then(|id| state.windows().tab(id).map(|t| t.url.clone())).unwrap_or_default();
    let said = state.adblock.explain(state.private_window(window), &url, &page, kind.to_filter());
    Ok(json!({ "id": id, "blocked": said.verdict == Verdict::Block, "reason": said.reason, "rule": said.rule }))
}

pub fn open_native(app: &AppHandle, window: u64) -> Result<(), String> {
    let tab = change(app, window, |i| i.tab).ok_or("no inspected tab")?;
    nav::action(app, tab, "devtools")
}

pub fn window_closed(app: &AppHandle, window: u64) {
    shut(app, window);
    app.state::<AppState>().inspectors.forget(window);
}

pub fn tab_closed(app: &AppHandle, tab: u64) {
    if let Some(window) = app.state::<AppState>().inspectors.window_of_tab(tab) {
        shut(app, window);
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

    #[test]
    fn a_blocked_document_or_a_refused_page_is_never_reported() {
        assert!(reportable(Kind::Image, None));
        assert!(reportable(Kind::Subdocument, None));
        assert!(!reportable(Kind::Document, None));
        assert!(!reportable(Kind::Script, Some("internal")));
    }
}
