// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
mod auth;
mod downloads;
mod failure;
mod find;
mod history;
mod lockdown;
mod permissions;
mod requests;
mod script;

pub use auth::{challenge_field, watch_auth};
pub use downloads::{control_download, watch_downloads};
pub use find::{find_start, find_step, find_stop};
pub use permissions::{permission_name, release_permissions};
use permissions::watch_permissions;
pub use requests::{clear_cache, watch_requests};

pub use failure::{forget_tab, load_error, note_download_nav};
use failure::{note_failure, take_download_nav, take_failure, CONNECTION_ABORTED};
pub use history::{back_past_error, back_to, previous_entry, refresh, run, Op};
use history::{go_before, push_favicon, push_history, record};
#[cfg(feature = "e2e")]
pub use lockdown::lock_down_state;
pub use lockdown::{lock_down, memory_target};
pub use script::{execute_script, retry, watch_wheel, DENIED_QUERIES, HIDE_TAURI, READY_ATTEMPTS, READY_WAIT, WHEEL_ZOOM};
use script::{on_main, text};
use crate::tabs;
use std::rc::Rc;
use std::sync::Arc;
use tauri::{AppHandle, Webview};
use webview2_com::take_pwstr;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2NavigationCompletedEventArgs2, ICoreWebView2_11, ICoreWebView2_15, COREWEBVIEW2_CONTEXT_MENU_TARGET_KIND_IMAGE, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED};
use webview2_com::{AcceleratorKeyPressedEventHandler, ContextMenuRequestedEventHandler, FocusChangedEventHandler, CallDevToolsProtocolMethodCompletedHandler, ContainsFullScreenElementChangedEventHandler, DevToolsProtocolEventReceivedEventHandler, FaviconChangedEventHandler, HistoryChangedEventHandler, NavigationCompletedEventHandler, NavigationStartingEventHandler, ProcessFailedEventHandler, SourceChangedEventHandler};
use windows::Win32::Foundation::{HWND, POINT};
use std::cell::Cell;
use windows::Win32::UI::Input::KeyboardAndMouse::GetFocus;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, GetKeyboardLayout, MapVirtualKeyExW, ToUnicodeEx, HKL, MAPVK_VK_TO_VSC, VK_CONTROL, VK_MENU, VK_SHIFT};
use windows::Win32::UI::WindowsAndMessaging::IsChild;
use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE};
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

pub fn watch_fullscreen<F>(webview: &Webview, changed: F)
where
    F: Fn(bool) + Send + Sync + 'static,
{
    let changed = Arc::new(changed);
    let webview = webview.clone();
    std::thread::spawn(move || {
        retry(READY_ATTEMPTS, READY_WAIT, || {
            let changed = changed.clone();
            on_main(&webview, move |platform| unsafe {
                let Ok(core) = platform.controller().CoreWebView2() else { return false };
                let _ = core.add_ContainsFullScreenElementChanged(
                    &ContainsFullScreenElementChangedEventHandler::create(Box::new(move |sender, _| {
                        if let Some(core) = sender {
                            let mut contains = BOOL(0);
                            let _ = core.ContainsFullScreenElement(&mut contains);
                            changed(contains.as_bool());
                        }
                        Ok(())
                    })),
                    &mut Default::default(),
                );
                true
            })
            .unwrap_or(false)
        });
    });
}

#[derive(Debug, Default)]
pub struct MenuRequest {
    pub image: Option<String>,
    pub link: Option<String>,
    pub editable: bool,
    pub selection: bool,
    pub x: i32,
    pub y: i32,
}

pub fn watch_context_menu<F>(webview: &Webview, handle: F)
where
    F: Fn(MenuRequest) + Send + Sync + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2().and_then(|c| c.cast::<ICoreWebView2_11>()) else { return };
        let _ = core.add_ContextMenuRequested(
            &ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                args.SetHandled(true)?;
                let target = args.ContextMenuTarget()?;
                let flag = |read: &dyn Fn(&mut BOOL) -> windows_core::Result<()>| {
                    let mut value = BOOL(0);
                    read(&mut value).is_ok() && value.as_bool()
                };
                let mut kind = Default::default();
                target.Kind(&mut kind)?;
                let mut at = POINT::default();
                args.Location(&mut at)?;
                handle(MenuRequest {
                    image: (kind == COREWEBVIEW2_CONTEXT_MENU_TARGET_KIND_IMAGE).then(|| text(|v| target.SourceUri(v))).flatten().filter(|u| !u.is_empty()),
                    link: flag(&|v| target.HasLinkUri(v)).then(|| text(|v| target.LinkUri(v))).flatten(),
                    editable: flag(&|v| target.IsEditable(v)),
                    selection: flag(&|v| target.HasSelection(v)),
                    x: at.x,
                    y: at.y,
                });
                Ok(())
            })),
            &mut Default::default(),
        );
    });
}

pub fn edit(webview: &Webview, command: &'static str) {
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let params = windows_core::HSTRING::from(format!("{{\"type\":\"keyDown\",\"commands\":[\"{command}\"]}}"));
        let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
        let _ = core.CallDevToolsProtocolMethod(w!("Input.dispatchKeyEvent"), &params, &done);
    });
}

fn typed_char(layout: HKL, key: u32, shift: bool) -> Option<char> {
    let mut state = [0u8; 256];
    state[0x10] = if shift { 0x80 } else { 0 };
    let mut out = [0u16; 4];
    let scan = unsafe { MapVirtualKeyExW(key, MAPVK_VK_TO_VSC, Some(layout)) };
    let count = unsafe { ToUnicodeEx(key, scan, &state, &mut out, 4, Some(layout)) };
    (count == 1).then(|| char::from_u32(u32::from(out[0]))).flatten()
}

pub fn chord_name(key: u32, ctrl: bool, shift: bool, alt: bool) -> Option<String> {
    chord_name_in(unsafe { GetKeyboardLayout(0) }, key, ctrl, shift, alt)
}

pub fn chord_name_in(layout: HKL, key: u32, ctrl: bool, shift: bool, alt: bool) -> Option<String> {
    let name = match key {
        0x30..=0x39 => match typed_char(layout, key, shift) {
            Some('-') => "minus".to_string(),
            Some('+' | '=') => "plus".to_string(),
            _ => char::from_u32(key)?.to_string(),
        },
        0x41..=0x5A => char::from_u32(key)?.to_ascii_lowercase().to_string(),
        0x60 => "0".to_string(),
        0x70..=0x87 => format!("f{}", key - 0x6F),
        0x1B => "escape".to_string(),
        0x09 => "tab".to_string(),
        0x21 => "pageup".to_string(),
        0x22 => "pagedown".to_string(),
        0x25 => "left".to_string(),
        0x27 => "right".to_string(),
        0xBB | 0x6B => "plus".to_string(),
        0xBD | 0x6D => "minus".to_string(),
        _ => return None,
    };
    let held = [(ctrl, "ctrl"), (alt, "alt"), (shift, "shift")].iter().filter(|(on, _)| *on).map(|(_, n)| *n).collect::<Vec<_>>();
    Some(held.into_iter().chain([name.as_str()]).collect::<Vec<_>>().join("+"))
}

pub fn watch_got_focus<F>(webview: &Webview, got: F)
where
    F: Fn() + Send + Sync + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let _ = platform.controller().add_GotFocus(
            &FocusChangedEventHandler::create(Box::new(move |_, _| {
                got();
                Ok(())
            })),
            &mut Default::default(),
        );
    });
}

pub fn watch_lost_focus<F>(webview: &Webview, lost: F)
where
    F: Fn() + Send + Sync + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let had = Rc::new(Cell::new(false));
        let seen = had.clone();
        let _ = platform.controller().add_GotFocus(
            &FocusChangedEventHandler::create(Box::new(move |_, _| {
                seen.set(true);
                Ok(())
            })),
            &mut Default::default(),
        );
        let _ = platform.controller().add_LostFocus(
            &FocusChangedEventHandler::create(Box::new(move |_, _| {
                if had.replace(false) {
                    lost();
                }
                Ok(())
            })),
            &mut Default::default(),
        );
    });
}

pub fn watch_accelerators<F>(webview: &Webview, handle: F)
where
    F: Fn(&str) -> bool + Send + Sync + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let held = Cell::new((false, false, false));
        let _ = platform.controller().add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let (mut kind, mut key) = (Default::default(), 0u32);
                args.KeyEventKind(&mut kind)?;
                args.VirtualKey(&mut key)?;
                let down = matches!(kind.0, 0 | 2);
                let (ctrl, shift, alt) = held.get();
                let flag = |known: bool, vk: u16| GetKeyState(vk as i32) < 0 || known;
                match key {
                    0x11 => held.set((down, shift, alt)),
                    0x10 => held.set((ctrl, down, alt)),
                    0x12 => held.set((ctrl, shift, down)),
                    _ => {}
                }
                if down {
                    if let Some(chord) = chord_name(key, flag(ctrl, VK_CONTROL.0), flag(shift, VK_SHIFT.0), flag(alt, VK_MENU.0)) {
                        if handle(&chord) {
                            args.SetHandled(true)?;
                        }
                    }
                }
                Ok(())
            })),
            &mut Default::default(),
        );
    });
}

pub fn container(webview: &Webview) -> Option<isize> {
    on_main(webview, |platform| unsafe {
        let mut parent = HWND::default();
        platform.controller().ParentWindow(&mut parent).ok()?;
        Some(parent.0 as isize)
    })
    .flatten()
}

pub fn raise(webview: &Webview) -> Option<bool> {
    let parent = HWND(container(webview)? as _);
    unsafe { SetWindowPos(parent, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) }.ok().map(|_| true)
}

pub fn has_focus(webview: &Webview) -> Option<bool> {
    let parent = container(webview)?;
    on_main(webview, move |_| unsafe {
        let (parent, focus) = (HWND(parent as _), GetFocus());
        !focus.0.is_null() && (focus == parent || IsChild(parent, focus).as_bool())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_named_with_their_modifiers() {
        assert_eq!(chord_name(0x54, true, false, false).as_deref(), Some("ctrl+t"));
        assert_eq!(chord_name(0x54, true, true, false).as_deref(), Some("ctrl+shift+t"));
        assert_eq!(chord_name(0x74, false, false, false).as_deref(), Some("f5"));
        assert_eq!(chord_name(0x25, false, false, true).as_deref(), Some("alt+left"));
        assert_eq!(chord_name(0xBB, true, false, false).as_deref(), Some("ctrl+plus"));
        assert_eq!(chord_name(0x11, true, false, false), None);
    }
}
