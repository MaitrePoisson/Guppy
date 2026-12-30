// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::failure::{load_error, note_failure, take_download_nav, take_failure, CONNECTION_ABORTED};
use super::focus::watch_got_focus;
use super::history::{go_before, previous_entry, push_favicon, push_history, record};
use super::main_thread::text;
use crate::tabs;
use tauri::{AppHandle, Webview};
use webview2_com::take_pwstr;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2NavigationCompletedEventArgs2, ICoreWebView2_15, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED};
use webview2_com::{CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler, FaviconChangedEventHandler, HistoryChangedEventHandler, NavigationCompletedEventHandler, NavigationStartingEventHandler, ProcessFailedEventHandler, SourceChangedEventHandler};
use windows_core::{w, Interface, BOOL, PWSTR};

pub fn attach(webview: &Webview, app: AppHandle, id: u64) {
    let focused = app.clone();
    watch_got_focus(webview, move || {
        let app = focused.clone();
        tauri::async_runtime::spawn(async move { tabs::pane_focused(&app, id) });
    });
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let mut token = Default::default();
        super::audio::listen(&app, id, &core);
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
            &NavigationStartingEventHandler::create(Box::new(move |sender, args| {
                let Some(args) = args else { return Ok(()) };
                let mut nav = 0u64;
                let _ = args.NavigationId(&mut nav);
                take_download_nav(id);
                tabs::update(&handle, id, |tab| tab.nav_id = nav);
                let mut uri = PWSTR::null();
                if args.Uri(&mut uri).is_ok() {
                    let target = crate::protocol::from_webview_url(&take_pwstr(uri));
                    let mut redirected = BOOL(0);
                    let _ = args.IsRedirected(&mut redirected);
                    if redirected.as_bool() && !crate::security::is_redirect_allowed(&target) {
                        let _ = args.SetCancel(true);
                        return Ok(());
                    }
                    let current = sender.and_then(|core| text(|v| core.Source(v))).map(|u| crate::protocol::from_webview_url(&u)).unwrap_or_default();
                    crate::find::navigated(&handle, id, &current, &target);
                    tabs::navigation_started(&handle, id, &current, &target);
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
        let _ = core.add_ProcessFailed(
            &ProcessFailedEventHandler::create(Box::new(move |_, args| {
                let mut kind = Default::default();
                if args.is_some_and(|a| a.ProcessFailedKind(&mut kind).is_ok()) && kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                    let handle = handle.clone();
                    tauri::async_runtime::spawn(async move { tabs::crashed(&handle, id) });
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
                        record(&handle, id, &core);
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
                let mut http = 0;
                if let Ok(extra) = args.cast::<ICoreWebView2NavigationCompletedEventArgs2>() {
                    let _ = extra.HttpStatusCode(&mut http);
                }
                let mut nav = 0u64;
                let _ = args.NavigationId(&mut nav);
                if success.as_bool() {
                    tabs::update(&handle, id, |tab| tab.fresh = false);
                }
                if !success.as_bool() && take_download_nav(id) {
                    let shown = sender.and_then(|core| text(|v| core.Source(v))).map(|u| crate::protocol::from_webview_url(&u));
                    tabs::update(&handle, id, |tab| {
                        tab.loading = false;
                        if let Some(url) = shown {
                            tab.url = tabs::tidy_url(&url);
                        }
                    });
                    return Ok(());
                }
                if !success.as_bool() && tabs::is_superseded(&handle, id, nav) {
                    return Ok(());
                }
                let reported = take_failure(id);
                let blocked = reported.as_deref().is_some_and(|r| r.contains("ERR_UNSAFE_REDIRECT"));
                tabs::untrust(&handle, id);
                tabs::update(&handle, id, |tab| tab.loading = false);
                if success.as_bool() || http >= 400 {
                    if let Some(core) = sender {
                        record(&handle, id, &core);
                    }
                } else if let Some(failed) = tabs::take_stopped(&handle, id, blocked) {
                    tabs::trust(&handle, id);
                    if let Some(core) = sender {
                        let shown = text(|v| core.Source(v)).map(|u| crate::protocol::from_webview_url(&u));
                        if shown.as_deref().map(tabs::tidy_url) == Some(tabs::tidy_url(&failed)) {
                            go_before(&core, move |history| previous_entry(history, &failed), || {});
                        }
                    }
                } else if let Some(code) = load_error(false, status.0, http) {
                    if status.0 == CONNECTION_ABORTED {
                        let shown = sender.and_then(|core| text(|v| core.Source(v))).map(|u| crate::protocol::from_webview_url(&u));
                        let handle = handle.clone();
                        std::thread::spawn(move || {
                            std::thread::sleep(std::time::Duration::from_millis(300));
                            if !tabs::is_latest_navigation(&handle, id, nav) {
                                return;
                            }
                            if !take_download_nav(id) {
                                tabs::load_failed(&handle, id, reported.as_deref().unwrap_or(code));
                            } else if let Some(url) = shown {
                                tabs::update(&handle, id, |tab| tab.url = tabs::tidy_url(&url));
                            }
                        });
                    } else {
                        tabs::load_failed(&handle, id, reported.as_deref().unwrap_or(code));
                    }
                } else if let Some(core) = sender {
                    if let Some(url) = text(|v| core.Source(v)) {
                        tabs::update(&handle, id, |tab| tab.url = tabs::tidy_url(&crate::protocol::from_webview_url(&url)));
                    }
                }
                Ok(())
            })),
            &mut token,
        );
        let enabled = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
        let _ = core.CallDevToolsProtocolMethod(w!("Network.enable"), w!("{}"), &enabled);
        if let Ok(receiver) = core.GetDevToolsProtocolEventReceiver(w!("Network.loadingFailed")) {
            let _ = receiver.add_DevToolsProtocolEventReceived(
                &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                    if let Some(json) = args.and_then(|a| text(|v| a.ParameterObjectAsJson(v))) {
                        note_failure(id, &json);
                    }
                    Ok(())
                })),
                &mut token,
            );
        }
    });
}
