use crate::tabs;
use tauri::{AppHandle, Webview};
use webview2_com::take_pwstr;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2, ICoreWebView2_15};
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, FaviconChangedEventHandler, HistoryChangedEventHandler, NavigationCompletedEventHandler, NavigationStartingEventHandler, SourceChangedEventHandler,
};
use windows_core::{w, Interface, BOOL, PWSTR};

const OPERATION_CANCELED: i32 = 14;

pub fn error_code(status: i32) -> Option<&'static str> {
    match status {
        OPERATION_CANCELED => None,
        1..=5 => Some("net::ERR_CERT_COMMON_NAME_INVALID"),
        6 => Some("net::ERR_ADDRESS_UNREACHABLE"),
        7 => Some("net::ERR_CONNECTION_TIMED_OUT"),
        8 => Some("net::ERR_INVALID_HTTP_RESPONSE"),
        9 => Some("net::ERR_CONNECTION_ABORTED"),
        10 => Some("net::ERR_CONNECTION_RESET"),
        11 => Some("net::ERR_INTERNET_DISCONNECTED"),
        0 | 12 => Some("net::ERR_CONNECTION_REFUSED"),
        13 => Some("net::ERR_NAME_NOT_RESOLVED"),
        15 => Some("net::ERR_TOO_MANY_REDIRECTS"),
        _ => Some("net::ERR_FAILED"),
    }
}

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

fn push_history(app: &AppHandle, id: u64, core: &ICoreWebView2) {
    let (back, forward) = history(core);
    tabs::update(app, id, |tab| {
        tab.can_go_back = back;
        tab.can_go_forward = forward;
    });
}

fn push_favicon(app: &AppHandle, id: u64, core: &ICoreWebView2) {
    let icon = favicon(core);
    tabs::update(app, id, |tab| tab.favicon = icon);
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

pub fn previous_entry(history: &serde_json::Value, failed: &str) -> Option<i64> {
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

unsafe fn go_before(core: &ICoreWebView2, failed: String) {
    let next = core.clone();
    let read = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |_, json| {
        let history: serde_json::Value = serde_json::from_str(&json).unwrap_or_default();
        if let Some(id) = previous_entry(&history, &failed) {
            let params = windows_core::HSTRING::from(format!("{{\"entryId\":{id}}}"));
            let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
            let _ = next.CallDevToolsProtocolMethod(w!("Page.navigateToHistoryEntry"), &params, &done);
        }
        Ok(())
    }));
    let _ = core.CallDevToolsProtocolMethod(w!("Page.getNavigationHistory"), w!("{}"), &read);
}

pub fn back_past_error(webview: &Webview, failed: String) {
    let _ = webview.with_webview(move |platform| unsafe {
        if let Ok(core) = platform.controller().CoreWebView2() {
            go_before(&core, failed);
        }
    });
}

fn text(read: impl FnOnce(&mut PWSTR) -> windows_core::Result<()>) -> Option<String> {
    let mut value = PWSTR::null();
    read(&mut value).ok()?;
    Some(take_pwstr(value))
}

pub fn refresh(webview: &Webview, app: AppHandle, id: u64) {
    let _ = webview.with_webview(move |platform| {
        if let Ok(core) = unsafe { platform.controller().CoreWebView2() } {
            push_history(&app, id, &core);
            push_favicon(&app, id, &core);
        }
    });
}

fn record(app: &AppHandle, core: &ICoreWebView2) {
    let Some(url) = text(|v| unsafe { core.Source(v) }) else { return };
    let title = text(|v| unsafe { core.DocumentTitle(v) });
    tabs::visited(app, &crate::protocol::from_webview_url(&url), title.as_deref());
}

pub fn attach(webview: &Webview, app: AppHandle, id: u64) {
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let mut token = Default::default();
        let handle = app.clone();
        let _ = core.add_HistoryChanged(
            &HistoryChangedEventHandler::create(Box::new(move |sender, _| {
                if let Some(core) = sender {
                    push_history(&handle, id, &core);
                }
                Ok(())
            })),
            &mut token,
        );
        let handle = app.clone();
        if let Ok(icons) = core.cast::<ICoreWebView2_15>() {
            let _ = icons.add_FaviconChanged(
                &FaviconChangedEventHandler::create(Box::new(move |sender, _| {
                    if let Some(core) = sender {
                        push_favicon(&handle, id, &core);
                    }
                    Ok(())
                })),
                &mut token,
            );
        }
        let handle = app.clone();
        let _ = core.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut uri = PWSTR::null();
                if args.Uri(&mut uri).is_ok() {
                    let target = crate::protocol::from_webview_url(&take_pwstr(uri));
                    let mut redirected = BOOL(0);
                    let _ = args.IsRedirected(&mut redirected);
                    if redirected.as_bool() && !crate::security::is_redirect_allowed(&target) {
                        let _ = args.SetCancel(true);
                        return Ok(());
                    }
                    tabs::update(&handle, id, |tab| {
                        tab.loading = true;
                        tab.nav_url = Some(target);
                    });
                }
                Ok(())
            })),
            &mut token,
        );
        let handle = app.clone();
        let _ = core.add_SourceChanged(
            &SourceChangedEventHandler::create(Box::new(move |sender, args| {
                let (Some(core), Some(args)) = (sender, args) else { return Ok(()) };
                let mut new_document = BOOL(1);
                let _ = args.IsNewDocument(&mut new_document);
                if !new_document.as_bool() {
                    if let Some(url) = text(|v| core.Source(v)) {
                        let url = crate::protocol::from_webview_url(&url);
                        tabs::update(&handle, id, |tab| tab.url = tabs::tidy_url(&url));
                        record(&handle, &core);
                    }
                }
                Ok(())
            })),
            &mut token,
        );
        let handle = app.clone();
        let _ = core.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                let Some(args) = args else { return Ok(()) };
                let (mut success, mut status) = (BOOL(0), Default::default());
                let _ = args.IsSuccess(&mut success);
                let _ = args.WebErrorStatus(&mut status);
                tabs::untrust(&handle, id);
                tabs::update(&handle, id, |tab| tab.loading = false);
                if success.as_bool() {
                    if let Some(core) = sender {
                        record(&handle, &core);
                    }
                } else if let Some(failed) = tabs::take_stopped(&handle, id) {
                    tabs::trust(&handle, id);
                    if let Some(core) = sender {
                        let shown = text(|v| core.Source(v)).map(|u| crate::protocol::from_webview_url(&u));
                        if shown.as_deref().map(tabs::tidy_url) == Some(tabs::tidy_url(&failed)) {
                            go_before(&core, failed);
                        }
                    }
                } else if let Some(code) = error_code(status.0) {
                    tabs::load_failed(&handle, id, code);
                } else if let Some(core) = sender {
                    if let Some(url) = text(|v| core.Source(v)) {
                        tabs::update(&handle, id, |tab| tab.url = tabs::tidy_url(&crate::protocol::from_webview_url(&url)));
                    }
                }
                Ok(())
            })),
            &mut token,
        );
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_errors_map_to_chromium_codes() {
        assert_eq!(error_code(13), Some("net::ERR_NAME_NOT_RESOLVED"));
        assert_eq!(error_code(12), Some("net::ERR_CONNECTION_REFUSED"));
        assert_eq!(error_code(2), Some("net::ERR_CERT_COMMON_NAME_INVALID"));
        assert_eq!(error_code(7), Some("net::ERR_CONNECTION_TIMED_OUT"));
        assert_eq!(error_code(0), Some("net::ERR_CONNECTION_REFUSED"));
        assert_eq!(error_code(16), Some("net::ERR_FAILED"));
    }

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
    fn a_cancelled_navigation_is_not_an_error() {
        assert_eq!(error_code(14), None);
    }
}
