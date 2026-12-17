use crate::tabs;
use tauri::{AppHandle, Webview};
use webview2_com::take_pwstr;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2, ICoreWebView2_15};
use webview2_com::{FaviconChangedEventHandler, HistoryChangedEventHandler, NavigationCompletedEventHandler, NavigationStartingEventHandler};
use windows_core::{Interface, BOOL, PWSTR};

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

pub fn refresh(webview: &Webview, app: AppHandle, id: u64) {
    let _ = webview.with_webview(move |platform| {
        if let Ok(core) = unsafe { platform.controller().CoreWebView2() } {
            push_history(&app, id, &core);
            push_favicon(&app, id, &core);
        }
    });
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
        let _ = core.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let (mut success, mut status) = (BOOL(0), Default::default());
                let _ = args.IsSuccess(&mut success);
                let _ = args.WebErrorStatus(&mut status);
                tabs::update(&handle, id, |tab| tab.loading = false);
                if !success.as_bool() {
                    if let Some(code) = error_code(status.0) {
                        tabs::load_failed(&handle, id, code);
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
    fn a_cancelled_navigation_is_not_an_error() {
        assert_eq!(error_code(14), None);
    }
}
