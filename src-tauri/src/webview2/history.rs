// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::favicons::{data_uri, MAX_ICON_BYTES};
use crate::state::AppState;
use crate::tabs::shown_url;
use tauri::Manager;
use webview2_com::GetFaviconCompletedHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_FAVICON_IMAGE_FORMAT_PNG;
use windows::Win32::System::Com::IStream;
use super::main_thread::text;
use crate::tabs;
use tauri::{AppHandle, Webview};
use webview2_com::take_pwstr;
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2, ICoreWebView2_15};
use windows_core::{w, Interface, BOOL, PWSTR};


fn favicon(core: &ICoreWebView2) -> Option<String> {
    let core = core.cast::<ICoreWebView2_15>().ok()?;
    let mut uri = PWSTR::null();
    unsafe { core.FaviconUri(&mut uri) }.ok()?;
    Some(take_pwstr(uri)).filter(|u| !u.is_empty())
}

fn history(core: &ICoreWebView2) -> (bool, bool) {
    let (mut back, mut forward) = (BOOL(0), BOOL(0));
    unsafe {
        let _ = core.CanGoBack(&mut back);
        let _ = core.CanGoForward(&mut forward);
    }
    (back.as_bool(), forward.as_bool())
}

pub(super) fn push_history(app: &AppHandle, id: u64, core: &ICoreWebView2) {
    let (back, forward) = history(core);
    tabs::update(app, id, |tab| {
        tab.can_go_back = back;
        tab.can_go_forward = forward;
    });
}

fn push_title(app: &AppHandle, id: u64, core: &ICoreWebView2) {
    if let Some(title) = text(|v| unsafe { core.DocumentTitle(v) }).filter(|t| !t.is_empty()) {
        tabs::update(app, id, |tab| {
            if tab.title.is_none() {
                tab.title = Some(title);
            }
        });
    }
}

pub(super) fn push_favicon(app: &AppHandle, id: u64, core: &ICoreWebView2) {
    let icon = favicon(core);
    tabs::update(app, id, |tab| tab.favicon = icon);
    fetch_icon(app, id, core);
}

fn fetch_icon(app: &AppHandle, id: u64, core: &ICoreWebView2) {
    let Ok(icons) = core.cast::<ICoreWebView2_15>() else { return };
    let handle = app.clone();
    let done = GetFaviconCompletedHandler::create(Box::new(move |status, stream| {
        if let Some(icon) = stream.filter(|_| status.is_ok()).and_then(|s| data_uri(&read_all(&s))) {
            keep_icon(&handle, id, icon);
        }
        Ok(())
    }));
    let _ = unsafe { icons.GetFavicon(COREWEBVIEW2_FAVICON_IMAGE_FORMAT_PNG, &done) };
}

fn read_all(stream: &IStream) -> Vec<u8> {
    let mut all = Vec::new();
    let mut chunk = [0u8; 4096];
    while all.len() <= MAX_ICON_BYTES {
        let mut read = 0u32;
        let status = unsafe { stream.Read(chunk.as_mut_ptr().cast(), chunk.len() as u32, Some(&mut read)) };
        if status.is_err() || read == 0 {
            break;
        }
        all.extend_from_slice(&chunk[..read as usize]);
    }
    all
}

fn keep_icon(app: &AppHandle, id: u64, icon: String) {
    let state = app.state::<AppState>();
    let url = {
        let mut windows = state.windows();
        let private = windows.is_private_tab(id);
        windows.update_tab(id, |tab| tab.icon = Some(icon.clone()));
        windows.tab(id).filter(|_| !private).map(|tab| shown_url(&tab.url))
    };
    if let Some(url) = url.filter(|url| state.bookmarks.has(url)) {
        if state.favicons.set(vec![(url, icon)]) > 0 {
            state.bookmarks.touch();
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Op {
    Back,
    Forward,
    Reload,
    HardReload,
    Stop,
}

pub fn run(webview: &Webview, op: Op) {
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let _ = match op {
            Op::Back => core.GoBack(),
            Op::Forward => core.GoForward(),
            Op::Reload => core.Reload(),
            Op::Stop => core.Stop(),
            Op::HardReload => {
                let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
                core.CallDevToolsProtocolMethod(w!("Page.reload"), w!("{\"ignoreCache\":true}"), &done)
            }
        };
    });
}

pub(super) fn previous_entry(history: &serde_json::Value, failed: &str) -> Option<i64> {
    let current = history["currentIndex"].as_u64()? as usize;
    history["entries"].as_array()?[..current.min(history["entries"].as_array()?.len())]
        .iter()
        .rev()
        .find(|entry| {
            let url = crate::protocol::from_webview_url(entry["url"].as_str().unwrap_or_default());
            url != failed && tabs::shown_url(&url) == url
        })
        .and_then(|entry| entry["id"].as_i64())
}

pub(super) unsafe fn go_before(core: &ICoreWebView2, pick: impl FnOnce(&serde_json::Value) -> Option<i64> + 'static, otherwise: impl FnOnce() + 'static) {
    let next = core.clone();
    let read = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |_, json| {
        let history: serde_json::Value = serde_json::from_str(&json).unwrap_or_default();
        if let Some(id) = pick(&history) {
            let params = windows_core::HSTRING::from(format!("{{\"entryId\":{id}}}"));
            let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
            let _ = next.CallDevToolsProtocolMethod(w!("Page.navigateToHistoryEntry"), &params, &done);
        } else {
            otherwise();
        }
        Ok(())
    }));
    let _ = core.CallDevToolsProtocolMethod(w!("Page.getNavigationHistory"), w!("{}"), &read);
}

pub fn back_past_error(webview: &Webview, failed: String) {
    let _ = webview.with_webview(move |platform| unsafe {
        if let Ok(core) = platform.controller().CoreWebView2() {
            go_before(&core, move |history| previous_entry(history, &failed), || {});
        }
    });
}

pub fn back_to(webview: &Webview, origin: String, otherwise: impl FnOnce() + Send + 'static) {
    let _ = webview.with_webview(move |platform| unsafe {
        match platform.controller().CoreWebView2() {
            Ok(core) => go_before(&core, move |history| entry_before(history, &origin), otherwise),
            Err(_) => otherwise(),
        }
    });
}

pub(super) fn entry_before(history: &serde_json::Value, url: &str) -> Option<i64> {
    let entries = history["entries"].as_array()?;
    let current = history["currentIndex"].as_u64()? as usize;
    let before = entries.get(current.checked_sub(1)?)?;
    (crate::protocol::from_webview_url(before["url"].as_str()?) == url).then(|| before["id"].as_i64()).flatten()
}

pub fn refresh(webview: &Webview, app: AppHandle, id: u64) {
    let _ = webview.with_webview(move |platform| {
        if let Ok(core) = unsafe { platform.controller().CoreWebView2() } {
            push_history(&app, id, &core);
            push_title(&app, id, &core);
            push_favicon(&app, id, &core);
        }
    });
}

pub(super) fn record(app: &AppHandle, id: u64, core: &ICoreWebView2) {
    let Some(url) = text(|v| unsafe { core.Source(v) }) else { return };
    let title = text(|v| unsafe { core.DocumentTitle(v) });
    tabs::visited(app, id, &crate::protocol::from_webview_url(&url), title.as_deref());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn back_from_an_error_page_skips_the_failed_entry_and_older_error_pages() {
        let history = serde_json::json!({"currentIndex": 3, "entries": [
            {"id": 9, "url": "http://guppy.localhost/home"},
            {"id": 11, "url": "http://a.org/"},
            {"id": 14, "url": "http://b.org/x"},
            {"id": 15, "url": "http://guppy.localhost/error?u=http%3A%2F%2Fb.org%2Fx&d=net"}
        ]});
        assert_eq!(previous_entry(&history, "http://b.org/x"), Some(11));
        let older = serde_json::json!({"currentIndex": 2, "entries": [
            {"id": 1, "url": "http://guppy.localhost/error?u=http%3A%2F%2Fb.org%2Fx&d=net"},
            {"id": 2, "url": "http://b.org/x"},
            {"id": 3, "url": "http://guppy.localhost/error?u=http%3A%2F%2Fb.org%2Fx&d=net"}
        ]});
        assert_eq!(previous_entry(&older, "http://b.org/x"), None);
        assert_eq!(previous_entry(&serde_json::json!({}), "x"), None);
    }

    #[test]
    fn entry_before_only_matches_the_entry_just_behind() {
        let history = serde_json::json!({ "currentIndex": 2, "entries": [
            { "id": 5, "url": "http://a.org/" },
            { "id": 6, "url": "http://b.org/x" },
            { "id": 7, "url": "http://guppy.localhost/reader?u=http%3A%2F%2Fb.org%2Fx" },
        ] });
        assert_eq!(entry_before(&history, "http://b.org/x"), Some(6));
        assert_eq!(entry_before(&history, "http://a.org/"), None);
        let first = serde_json::json!({ "currentIndex": 0, "entries": [{ "id": 1, "url": "http://b.org/x" }] });
        assert_eq!(entry_before(&first, "http://b.org/x"), None);
        assert_eq!(entry_before(&serde_json::json!({}), "http://b.org/x"), None);
    }
}
