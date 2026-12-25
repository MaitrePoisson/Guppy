// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::adblock::Kind;
use crate::security;
use crate::tabs;
use serde_json::{json, Value};
use std::cell::RefCell;
use std::rc::Rc;
use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Manager, Webview};
use crate::permissions::Decision;
use crate::state::AppState;
use webview2_com::take_pwstr;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2, ICoreWebView2Deferral, ICoreWebView2DownloadOperation, ICoreWebView2PermissionRequestedEventArgs, ICoreWebView2PermissionRequestedEventArgs3, ICoreWebView2Environment15, ICoreWebView2Find, ICoreWebView2_28, ICoreWebView2NavigationCompletedEventArgs2, ICoreWebView2Settings3, ICoreWebView2Settings4, ICoreWebView2_10, ICoreWebView2_11, ICoreWebView2_13, ICoreWebView2_15, ICoreWebView2Profile2, COREWEBVIEW2_BROWSING_DATA_KINDS, COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE, COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE, ICoreWebView2_19, COREWEBVIEW2_CONTEXT_MENU_TARGET_KIND_IMAGE, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL, ICoreWebView2_4, ICoreWebView2_2, COREWEBVIEW2_WEB_RESOURCE_CONTEXT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST,
    COREWEBVIEW2_PERMISSION_STATE_ALLOW, COREWEBVIEW2_PERMISSION_STATE_DENY, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
};
use webview2_com::{
    AcceleratorKeyPressedEventHandler, ClearBrowsingDataCompletedHandler, ContextMenuRequestedEventHandler, FocusChangedEventHandler, FindActiveMatchIndexChangedEventHandler, FindMatchCountChangedEventHandler, FindStartCompletedHandler, CallDevToolsProtocolMethodCompletedHandler, BasicAuthenticationRequestedEventHandler, ContainsFullScreenElementChangedEventHandler, DevToolsProtocolEventReceivedEventHandler, DownloadStartingEventHandler,
    ExecuteScriptCompletedHandler, FaviconChangedEventHandler, HistoryChangedEventHandler, NavigationCompletedEventHandler, NavigationStartingEventHandler, PermissionRequestedEventHandler,
    ProcessFailedEventHandler, SourceChangedEventHandler, WebResourceRequestedEventHandler,
};
use windows::Win32::Foundation::{HWND, POINT};
use std::cell::Cell;
use windows::Win32::UI::Input::KeyboardAndMouse::GetFocus;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, GetKeyboardLayout, MapVirtualKeyExW, ToUnicodeEx, HKL, MAPVK_VK_TO_VSC, VK_CONTROL, VK_MENU, VK_SHIFT};
use windows::Win32::UI::WindowsAndMessaging::IsChild;
use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE};
use windows::Win32::System::Com::IStream;
use windows_core::{w, Interface, BOOL, HSTRING, PWSTR};

const OPERATION_CANCELED: i32 = 14;
const VALID_AUTHENTICATION_CREDENTIALS_REQUIRED: i32 = 17;

pub fn error_code(status: i32) -> Option<&'static str> {
    match status {
        OPERATION_CANCELED | VALID_AUTHENTICATION_CREDENTIALS_REQUIRED => None,
        1 => Some("net::ERR_CERT_COMMON_NAME_INVALID"),
        2 => Some("net::ERR_CERT_DATE_INVALID"),
        3 => Some("net::ERR_BAD_SSL_CLIENT_AUTH_CERT"),
        4 => Some("net::ERR_CERT_REVOKED"),
        5 => Some("net::ERR_CERT_INVALID"),
        6 => Some("net::ERR_ADDRESS_UNREACHABLE"),
        7 => Some("net::ERR_CONNECTION_TIMED_OUT"),
        8 => Some("net::ERR_INVALID_HTTP_RESPONSE"),
        9 => Some("net::ERR_CONNECTION_ABORTED"),
        10 => Some("net::ERR_CONNECTION_RESET"),
        11 => Some("net::ERR_INTERNET_DISCONNECTED"),
        0 | 12 => Some("net::ERR_CONNECTION_REFUSED"),
        13 => Some("net::ERR_NAME_NOT_RESOLVED"),
        15 => Some("net::ERR_TOO_MANY_REDIRECTS"),
        16 => Some("net::ERR_UNEXPECTED"),
        18 => Some("net::ERR_PROXY_AUTH_REQUESTED"),
        _ => Some("net::ERR_FAILED"),
    }
}

static FAILURES: Mutex<BTreeMap<u64, String>> = Mutex::new(BTreeMap::new());
static DOWNLOAD_NAVS: Mutex<std::collections::BTreeSet<u64>> = Mutex::new(std::collections::BTreeSet::new());

pub fn note_download_nav(id: u64) {
    DOWNLOAD_NAVS.lock().unwrap_or_else(|e| e.into_inner()).insert(id);
}

pub fn forget_tab(id: u64) {
    take_failure(id);
    take_download_nav(id);
}

fn take_download_nav(id: u64) -> bool {
    DOWNLOAD_NAVS.lock().unwrap_or_else(|e| e.into_inner()).remove(&id)
}

pub fn failure_text(json: &str) -> Option<String> {
    let event: Value = serde_json::from_str(json).ok()?;
    let text = event["errorText"].as_str()?;
    (event["type"] == "Document" && text.starts_with("net::") && !text.contains("ERR_ABORTED")).then(|| text.to_string())
}

fn note_failure(id: u64, json: &str) {
    if let Some(text) = failure_text(json) {
        FAILURES.lock().unwrap_or_else(|e| e.into_inner()).insert(id, text);
    }
}

fn take_failure(id: u64) -> Option<String> {
    FAILURES.lock().unwrap_or_else(|e| e.into_inner()).remove(&id)
}

pub fn load_error(success: bool, status: i32, http_status: i32) -> Option<&'static str> {
    if success || http_status >= 400 {
        None
    } else {
        error_code(status)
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

fn push_title(app: &AppHandle, id: u64, core: &ICoreWebView2) {
    if let Some(title) = text(|v| unsafe { core.DocumentTitle(v) }).filter(|t| !t.is_empty()) {
        tabs::update(app, id, |tab| {
            if tab.title.is_none() {
                tab.title = Some(title);
            }
        });
    }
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

pub fn memory_target(webview: &Webview, low: bool) {
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let Ok(core) = core.cast::<ICoreWebView2_19>() else { return };
        let _ = core.SetMemoryUsageTargetLevel(if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL });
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

unsafe fn go_before(core: &ICoreWebView2, pick: impl FnOnce(&serde_json::Value) -> Option<i64> + 'static, otherwise: impl FnOnce() + 'static) {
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

pub fn entry_before(history: &serde_json::Value, url: &str) -> Option<i64> {
    let entries = history["entries"].as_array()?;
    let current = history["currentIndex"].as_u64()? as usize;
    let before = entries.get(current.checked_sub(1)?)?;
    (crate::protocol::from_webview_url(before["url"].as_str()?) == url).then(|| before["id"].as_i64()).flatten()
}

pub fn execute_script(webview: &Webview, script: &'static str) -> std::sync::mpsc::Receiver<Option<String>> {
    let (sender, receiver) = std::sync::mpsc::channel();
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let answer = sender.clone();
        let done = ExecuteScriptCompletedHandler::create(Box::new(move |error, result| {
            let _ = answer.send(error.ok().map(|_| result));
            Ok(())
        }));
        if core.ExecuteScript(&HSTRING::from(script), &done).is_err() {
            let _ = sender.send(None);
        }
    });
    receiver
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
            push_title(&app, id, &core);
            push_favicon(&app, id, &core);
        }
    });
}

fn record(app: &AppHandle, id: u64, core: &ICoreWebView2) {
    let Some(url) = text(|v| unsafe { core.Source(v) }) else { return };
    let title = text(|v| unsafe { core.DocumentTitle(v) });
    tabs::visited(app, id, &crate::protocol::from_webview_url(&url), title.as_deref());
}

pub fn permission_name(kind: i32) -> &'static str {
    match kind {
        1 => "microphone",
        2 => "camera",
        3 => "geolocation",
        4 => "notifications",
        5 => "sensors",
        6 => "clipboard-read",
        7 => "multiple-downloads",
        8 => "file-system",
        9 => "autoplay",
        10 => "local-fonts",
        11 => "midi-sysex",
        12 => "window-management",
        _ => "unknown",
    }
}

pub const DENIED_QUERIES: &str = "(()=>{const query=Permissions.prototype.query;Permissions.prototype.query=function(descriptor){return query.call(this,descriptor).then((status)=>{if(descriptor&&descriptor.name==='clipboard-read')Object.defineProperty(status,'state',{value:'denied'});return status;});};})();";

pub fn release_permissions(app: &AppHandle, resolved: Vec<(u64, bool)>) {
    let _ = app.run_on_main_thread(move || {
        for (id, allow) in resolved {
            for (args, deferral) in HELD.with(|held| held.borrow_mut().remove(&id)).unwrap_or_default() {
                unsafe {
                    let _ = args.SetState(if allow { COREWEBVIEW2_PERMISSION_STATE_ALLOW } else { COREWEBVIEW2_PERMISSION_STATE_DENY });
                    let _ = deferral.Complete();
                }
            }
        }
    });
}

fn hold_permission(id: u64, args: &ICoreWebView2PermissionRequestedEventArgs) -> windows_core::Result<()> {
    let deferral = unsafe { args.GetDeferral()? };
    HELD.with(|held| held.borrow_mut().entry(id).or_default().push((args.clone(), deferral)));
    Ok(())
}

fn watch_permissions(core: &ICoreWebView2, app: AppHandle, tab: Option<u64>) {
    let source = core.clone();
    unsafe {
        let _ = core.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = Default::default();
                args.PermissionKind(&mut kind)?;
                let uri = text(|v| args.Uri(v)).unwrap_or_default();
                let tab_url = text(|v| source.Source(v)).unwrap_or_default();
                let decision = app.state::<AppState>().decide_permission(tab, kind.0, &uri, &tab_url);
                if crate::permissions::Kind::from_webview2(kind.0).is_some() {
                    if let Ok(args) = args.cast::<ICoreWebView2PermissionRequestedEventArgs3>() {
                        let _ = args.SetSavesInProfile(false);
                    }
                }
                if let (Decision::Ask(kind, host), Some(tab)) = (&decision, tab) {
                    if let Some(id) = crate::prompt::ask(&app, tab, host, *kind) {
                        if hold_permission(id, &args).is_ok() {
                            return Ok(());
                        }
                    }
                }
                args.SetState(if decision == Decision::Allow { COREWEBVIEW2_PERMISSION_STATE_ALLOW } else { COREWEBVIEW2_PERMISSION_STATE_DENY })
            })),
            &mut Default::default(),
        );
    }
}

pub const HIDE_TAURI: &str = "(()=>{if(location.hostname!=='guppy.localhost')delete window.__TAURI__;})();";

pub const WHEEL_ZOOM: &str = "(()=>{const M='guppy-zoom:';const send=(d)=>{if(typeof window.guppyZoom==='function')window.guppyZoom(JSON.stringify({guppyZoom:d}));else if(parent!==window)parent.postMessage(M+d,'*');};let sum=0,sign=0,last=-1e9;addEventListener('wheel',(e)=>{if(!e.isTrusted||!e.ctrlKey||!e.deltaY)return;e.preventDefault();const d=e.deltaY<0?1:-1;if(d!==sign||e.timeStamp-last>300){sum=0;sign=d;send(d);}else{sum+=Math.abs(e.deltaY)*(e.deltaMode===1?33:1);if(sum>=90){sum=0;send(d);}}last=e.timeStamp;},{capture:true,passive:false});addEventListener('message',(e)=>{if(e.source&&e.source!==window&&e.source.parent===window&&typeof e.data==='string'&&(e.data===M+'1'||e.data===M+'-1'))send(Number(e.data.slice(M.length)));});})();";

pub fn watch_wheel<F>(webview: &Webview, handle: F)
where
    F: Fn(i32) + Send + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
        let _ = core.CallDevToolsProtocolMethod(w!("Runtime.addBinding"), w!("{\"name\":\"guppyZoom\"}"), &done);
        let enabled = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
        let _ = core.CallDevToolsProtocolMethod(w!("Runtime.enable"), w!("{}"), &enabled);
        if let Ok(receiver) = core.GetDevToolsProtocolEventReceiver(w!("Runtime.bindingCalled")) {
            let _ = receiver.add_DevToolsProtocolEventReceived(
                &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                    let call = args.and_then(|a| text(|v| a.ParameterObjectAsJson(v))).and_then(|json| serde_json::from_str::<Value>(&json).ok());
                    let called = call.as_ref().filter(|c| c["name"] == "guppyZoom").and_then(|c| c["payload"].as_str());
                    if let Some(dir) = called.and_then(security::wheel_direction) {
                        handle(dir);
                    }
                    Ok(())
                })),
                &mut Default::default(),
            );
        }
    });
}

pub const READY_ATTEMPTS: u32 = 50;
pub const READY_WAIT: std::time::Duration = std::time::Duration::from_millis(100);
const AUTOFILL_PASSES: u32 = 40;
const AUTOFILL_WAIT: std::time::Duration = std::time::Duration::from_millis(250);

pub fn retry(attempts: u32, wait: std::time::Duration, mut attempt: impl FnMut() -> bool) -> bool {
    for turn in 0..attempts {
        if attempt() {
            return true;
        }
        if turn + 1 < attempts {
            std::thread::sleep(wait);
        }
    }
    false
}

fn apply_lock_down(platform: &tauri::webview::PlatformWebview, tab: Option<u64>, app: AppHandle) -> bool {
    unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return false };
        if let Ok(settings) = core.Settings() {
            let _ = settings.SetIsStatusBarEnabled(false);
            let _ = settings.SetIsZoomControlEnabled(false);
            if tab.is_some() {
                if let Ok(settings) = settings.cast::<ICoreWebView2Settings3>() {
                    let _ = settings.SetAreBrowserAcceleratorKeysEnabled(false);
                }
            }
        }
        watch_permissions(&core, app, tab);
    }
    true
}

fn disable_autofill(platform: &tauri::webview::PlatformWebview) -> bool {
    unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return false };
        let Ok(settings) = core.Settings().and_then(|s| s.cast::<ICoreWebView2Settings4>()) else { return false };
        let set = settings.SetIsGeneralAutofillEnabled(false).is_ok() & settings.SetIsPasswordAutosaveEnabled(false).is_ok();
        let mut general = BOOL(1);
        let mut password = BOOL(1);
        let read = settings.IsGeneralAutofillEnabled(&mut general).is_ok() & settings.IsPasswordAutosaveEnabled(&mut password).is_ok();
        set && read && !general.as_bool() && !password.as_bool()
    }
}

pub fn lock_down(webview: &Webview, tab: Option<u64>) {
    let webview = webview.clone();
    std::thread::spawn(move || {
        let app = webview.app_handle().clone();
        let applied = retry(READY_ATTEMPTS, READY_WAIT, || {
            let app = app.clone();
            on_main(&webview, move |platform| apply_lock_down(platform, tab, app)).unwrap_or(false)
        });
        if !applied {
            eprintln!("lock_down: {} never became ready, its settings were not applied", webview.label());
        }
        for _ in 0..AUTOFILL_PASSES {
            on_main(&webview, disable_autofill);
            std::thread::sleep(AUTOFILL_WAIT);
        }
    });
}

#[cfg(feature = "e2e")]
pub fn lock_down_state(webview: &Webview) -> Option<Value> {
    on_main(webview, |platform| unsafe {
        let settings = platform.controller().CoreWebView2().ok()?.Settings().ok()?;
        let read = |get: &dyn Fn(&mut BOOL) -> windows_core::Result<()>| {
            let mut value = BOOL(1);
            get(&mut value).ok().map(|_| value.as_bool())
        };
        let accelerators = settings.cast::<ICoreWebView2Settings3>().ok()?;
        let autofill = settings.cast::<ICoreWebView2Settings4>().ok()?;
        Some(json!({
            "contextMenus": read(&|v| settings.AreDefaultContextMenusEnabled(v)),
            "statusBar": read(&|v| settings.IsStatusBarEnabled(v)),
            "zoomControl": read(&|v| settings.IsZoomControlEnabled(v)),
            "acceleratorKeys": read(&|v| accelerators.AreBrowserAcceleratorKeysEnabled(v)),
            "autofill": read(&|v| autofill.IsGeneralAutofillEnabled(v)),
            "passwordAutosave": read(&|v| autofill.IsPasswordAutosaveEnabled(v)),
        }))
    })
    .flatten()
}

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

const CONNECTION_ABORTED: i32 = 9;

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

thread_local! {
    static DOWNLOADS: RefCell<HashMap<u64, ICoreWebView2DownloadOperation>> = RefCell::default();
    static SEARCH: RefCell<Option<(ICoreWebView2Find, i64, i64)>> = RefCell::default();
    static HELD: RefCell<HashMap<u64, Vec<(ICoreWebView2PermissionRequestedEventArgs, ICoreWebView2Deferral)>>> = RefCell::default();
}

fn on_main<T: Send + 'static>(webview: &Webview, work: impl FnOnce(&tauri::webview::PlatformWebview) -> T + Send + 'static) -> Option<T> {
    let (sender, receiver) = std::sync::mpsc::channel();
    webview
        .with_webview(move |platform| {
            let _ = sender.send(work(&platform));
        })
        .ok()?;
    receiver.recv_timeout(std::time::Duration::from_secs(5)).ok()
}

fn search_counts(find: &ICoreWebView2Find) -> Option<(i32, i32)> {
    let (mut active, mut matches) = (0, 0);
    unsafe {
        find.ActiveMatchIndex(&mut active).ok()?;
        find.MatchCount(&mut matches).ok()?;
    }
    Some((active, matches))
}

fn end_search() {
    if let Some((find, active, count)) = SEARCH.with(|search| search.borrow_mut().take()) {
        unsafe {
            let _ = find.remove_ActiveMatchIndexChanged(active);
            let _ = find.remove_MatchCountChanged(count);
            let _ = find.Stop();
        }
    }
}

pub fn find_start<S>(webview: &Webview, query: String, match_case: bool, sink: S)
where
    S: Fn(i32, i32) + Send + Sync + 'static,
{
    let sink = Arc::new(sink);
    let _ = webview.with_webview(move |platform| unsafe {
        end_search();
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let Ok(find) = core.cast::<ICoreWebView2_28>().and_then(|core| core.Find()) else { return };
        let Ok(options) = platform.environment().cast::<ICoreWebView2Environment15>().and_then(|env| env.CreateFindOptions()) else { return };
        let _ = options.SetFindTerm(&HSTRING::from(query.as_str()));
        let _ = options.SetIsCaseSensitive(match_case);
        let _ = options.SetShouldHighlightAllMatches(true);
        let _ = options.SetSuppressDefaultFindDialog(true);
        let report = move |find: &Option<ICoreWebView2Find>, sink: &Arc<S>| {
            if let Some((active, matches)) = find.as_ref().and_then(search_counts) {
                sink(active, matches);
            }
        };
        let (mut active, mut count) = (0, 0);
        let on_active = sink.clone();
        let _ = find.add_ActiveMatchIndexChanged(
            &FindActiveMatchIndexChangedEventHandler::create(Box::new(move |sender, _| {
                report(&sender, &on_active);
                Ok(())
            })),
            &mut active,
        );
        let on_count = sink.clone();
        let _ = find.add_MatchCountChanged(
            &FindMatchCountChangedEventHandler::create(Box::new(move |sender, _| {
                report(&sender, &on_count);
                Ok(())
            })),
            &mut count,
        );
        let started = find.clone();
        let done = FindStartCompletedHandler::create(Box::new(move |_| {
            report(&Some(started.clone()), &sink);
            Ok(())
        }));
        let _ = find.Start(&options, &done);
        SEARCH.with(|search| *search.borrow_mut() = Some((find, active, count)));
    });
}

pub fn find_step(webview: &Webview, forward: bool) {
    let _ = webview.with_webview(move |_| {
        SEARCH.with(|search| {
            if let Some((find, _, _)) = search.borrow().as_ref() {
                let _ = unsafe { if forward { find.FindNext() } else { find.FindPrevious() } };
            }
        });
    });
}

pub fn find_stop(_webview: &Webview) {
    let _ = _webview.with_webview(|_| end_search());
}

fn download_state(operation: &ICoreWebView2DownloadOperation) -> (&'static str, bool, String) {
    let mut state = Default::default();
    let mut resumable = BOOL(0);
    unsafe {
        let _ = operation.State(&mut state);
        let _ = operation.CanResume(&mut resumable);
    }
    let path = text(|v| unsafe { operation.ResultFilePath(v) }).unwrap_or_default();
    let name = match state.0 {
        0 => "progressing",
        1 => "interrupted",
        _ => "completed",
    };
    (name, resumable.as_bool(), path)
}

fn download_counts(operation: &ICoreWebView2DownloadOperation) -> (i64, i64) {
    let (mut received, mut total) = (0i64, 0i64);
    unsafe {
        let _ = operation.BytesReceived(&mut received);
        let _ = operation.TotalBytesToReceive(&mut total);
    }
    (received, total)
}

fn poll_download(webview: Webview, id: u64, sink: Arc<impl Fn(Value) + Send + Sync + 'static>) {
    std::thread::spawn(move || {
        let (mut last_received, mut last_state) = (-1i64, String::new());
        loop {
            std::thread::sleep(std::time::Duration::from_millis(150));
            let read = on_main(&webview, move |_| {
                DOWNLOADS.with(|all| all.borrow().get(&id).map(|operation| (download_state(operation), download_counts(operation))))
            });
            let Some(Some(((state, resumable, path), (received, total)))) = read else {
                sink(json!({"event": "state", "id": id, "state": "interrupted", "canResume": false, "path": "", "received": last_received.max(0), "total": 0}));
                return;
            };
            if received != last_received {
                last_received = received;
                sink(json!({"event": "progress", "id": id, "received": received, "total": total}));
            }
            let key = format!("{state}{resumable}");
            if key != last_state {
                last_state = key;
                sink(json!({"event": "state", "id": id, "state": state, "canResume": resumable, "path": path, "received": received, "total": total}));
            }
            if state == "completed" || (state == "interrupted" && !resumable) {
                on_main(&webview, move |_| {
                    DOWNLOADS.with(|all| all.borrow_mut().remove(&id));
                });
                return;
            }
        }
    });
}

pub fn watch_downloads<D, S>(webview: &Webview, destination: D, sink: S) -> Result<(), String>
where
    D: Fn(&str, &str, &str) -> PathBuf + Send + Sync + 'static,
    S: Fn(Value) + Send + Sync + 'static,
{
    let (destination, sink) = (Arc::new(destination), Arc::new(sink));
    let webview = webview.clone();
    let owner = webview.clone();
    on_main(&owner, move |platform| unsafe {
        let core = platform.controller().CoreWebView2().map_err(|e| e.to_string())?;
        let core = core.cast::<ICoreWebView2_4>().map_err(|e| e.to_string())?;
        core.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let failed = sink.clone();
                let started = (|| -> windows_core::Result<()> {
                let operation = args.DownloadOperation()?;
                let url = text(|v| operation.Uri(v)).unwrap_or_default();
                let mime = text(|v| operation.MimeType(v)).unwrap_or_default();
                let suggested = text(|v| args.ResultFilePath(v)).unwrap_or_default();
                let name = std::path::Path::new(&suggested).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                let disposition = text(|v| operation.ContentDisposition(v)).unwrap_or_default();
                let path = destination(&url, &disposition, &name);
                args.SetResultFilePath(&HSTRING::from(path.to_string_lossy().as_ref()))?;
                args.SetHandled(true)?;
                let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
                DOWNLOADS.with(|all| all.borrow_mut().insert(id, operation.clone()));
                let (_, total) = download_counts(&operation);
                sink(json!({"event": "started", "id": id, "url": url, "mime": mime, "total": total, "path": path.to_string_lossy()}));
                poll_download(webview.clone(), id, sink.clone());
                Ok(())
                })();
                if let Err(error) = started {
                    failed(json!({"event": "error", "message": error.to_string()}));
                }
                Ok(())
            })),
            &mut Default::default(),
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
    })
    .ok_or("webview unavailable")?
}

pub fn control_download(webview: &Webview, id: u64, action: &'static str) -> Option<bool> {
    on_main(webview, move |_| {
        let operation = DOWNLOADS.with(|all| all.borrow().get(&id).cloned())?;
        unsafe {
            match action {
                "cancel" => operation.Cancel(),
                "pause" => operation.Pause(),
                _ => operation.Resume(),
            }
        }
        .ok()
        .map(|_| true)
    })
    .flatten()
}

pub type Credentials = (String, String);

pub fn watch_auth<R>(webview: &Webview, resolve: R)
where
    R: Fn(&str, &str) -> Option<Credentials> + Send + Sync + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let Ok(core) = core.cast::<ICoreWebView2_10>() else { return };
        let _ = core.add_BasicAuthenticationRequested(
            &BasicAuthenticationRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let uri = text(|v| args.Uri(v)).unwrap_or_default();
                let challenge = text(|v| args.Challenge(v)).unwrap_or_default();
                match resolve(&uri, &challenge) {
                    Some((user, password)) => {
                        let response = args.Response()?;
                        response.SetUserName(&HSTRING::from(user.as_str()))?;
                        response.SetPassword(&HSTRING::from(password.as_str()))
                    }
                    None => args.SetCancel(true),
                }
            })),
            &mut Default::default(),
        );
    });
}

pub fn kind_of(context: COREWEBVIEW2_WEB_RESOURCE_CONTEXT, subframe: bool) -> Kind {
    match context {
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT if subframe => Kind::Subdocument,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT => Kind::Document,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT => Kind::Script,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE => Kind::Image,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET => Kind::Stylesheet,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH => Kind::Xhr,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA => Kind::Media,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT => Kind::Font,
        _ => Kind::Other,
    }
}

pub fn is_subframe(url: &str, referer: &str, main_navigations: &[String]) -> bool {
    !referer.is_empty() && !main_navigations.iter().any(|nav| nav == url)
}

pub fn watch_requests<D>(webview: &Webview, decide: D)
where
    D: Fn(&str, Kind) -> bool + Send + Sync + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let Ok(environment) = core.cast::<ICoreWebView2_2>().and_then(|core| core.Environment()) else { return };
        if core.AddWebResourceRequestedFilter(w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL).is_err() {
            return;
        }
        let navigations = Rc::new(RefCell::new(Vec::<String>::new()));
        let seen = navigations.clone();
        let _ = core.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                let Some(uri) = args.and_then(|args| text(|v| args.Uri(v))) else { return Ok(()) };
                let mut seen = seen.borrow_mut();
                if seen.len() >= 8 {
                    seen.remove(0);
                }
                seen.push(uri);
                Ok(())
            })),
            &mut Default::default(),
        );
        let _ = core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |sender, args| {
                let (Some(core), Some(args)) = (sender, args) else { return Ok(()) };
                let Ok(request) = args.Request() else { return Ok(()) };
                let mut context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
                let _ = args.ResourceContext(&mut context);
                let url = text(|v| request.Uri(v)).unwrap_or_default();
                let referer = request.Headers().ok().and_then(|headers| text(|v| headers.GetHeader(w!("Referer"), v))).unwrap_or_default();
                let subframe = context == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT && is_subframe(&url, &referer, &navigations.borrow());
                let kind = kind_of(context, subframe);
                if kind == Kind::Document {
                    return Ok(());
                }
                let source = text(|v| core.Source(v)).unwrap_or_default();
                let from_reader = crate::reader::is_reader(&crate::protocol::from_webview_url(&source)) && security::is_filterable_source(&url);
                if !(security::is_filterable_source(&source) || from_reader) || !decide(&url, kind) {
                    return Ok(());
                }
                if let Ok(response) = environment.CreateWebResourceResponse(None::<&IStream>, 403, w!("Blocked"), w!("")) {
                    let _ = args.SetResponse(&response);
                }
                Ok(())
            })),
            &mut Default::default(),
        );
    });
}

pub async fn clear_cache(webview: &Webview) -> Result<(), String> {
    let (tx, mut rx) = tauri::async_runtime::channel::<Result<(), String>>(1);
    let failed = tx.clone();
    webview
        .with_webview(move |platform| unsafe {
            let started = platform
                .controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_13>())
                .and_then(|core| core.Profile())
                .and_then(|profile| profile.cast::<ICoreWebView2Profile2>())
                .and_then(|profile| {
                    let kinds = COREWEBVIEW2_BROWSING_DATA_KINDS(COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE.0 | COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE.0);
                    let done = ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
                        let _ = tx.try_send(result.map_err(|e| e.to_string()));
                        Ok(())
                    }));
                    profile.ClearBrowsingData(kinds, &done)
                });
            if let Err(e) = started {
                let _ = failed.try_send(Err(e.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;
    rx.recv().await.unwrap_or_else(|| Err("cache clearing was cancelled".into()))
}

pub fn challenge_field(challenge: &str, name: &str) -> Option<String> {
    let lower = challenge.to_ascii_lowercase();
    let start = lower.find(&format!("{name}="))? + name.len() + 1;
    let rest = &challenge[start..];
    match rest.strip_prefix('"') {
        Some(quoted) => quoted.split('"').next().map(str::to_string),
        None => Some(rest.split([',', ' ']).next().unwrap_or_default().to_string()),
    }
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
    #[test]
    fn resource_contexts_map_to_filter_kinds() {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        let cases = [
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT, Kind::Document),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT, Kind::Script),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE, Kind::Image),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET, Kind::Stylesheet),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST, Kind::Xhr),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH, Kind::Xhr),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA, Kind::Media),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT, Kind::Font),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_OTHER, Kind::Other),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING, Kind::Other),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_WEBSOCKET, Kind::Other),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, Kind::Other),
        ];
        for (context, kind) in cases {
            assert_eq!(kind_of(context, false), kind, "{context:?}");
        }
    }

    #[test]
    fn a_document_is_a_subdocument_only_for_a_frame() {
        let document = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT;
        assert_eq!(kind_of(document, true), Kind::Subdocument);
        assert_eq!(kind_of(document, false), Kind::Document);
        assert_eq!(kind_of(COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT, true), Kind::Script);
    }

    #[test]
    fn frames_are_told_from_top_navigations_by_referer() {
        let top = vec!["http://a.test/".to_string()];
        assert!(!is_subframe("http://a.test/", "", &top));
        assert!(!is_subframe("http://a.test/", "http://b.test/", &top));
        assert!(is_subframe("http://ads.test/frame", "http://a.test/", &top));
        assert!(!is_subframe("http://ads.test/frame", "", &top));
    }

    #[test]
    fn retry_waits_for_the_webview_then_gives_up() {
        let none = std::time::Duration::ZERO;
        let mut calls = 0;
        assert!(super::retry(5, none, || {
            calls += 1;
            calls == 3
        }));
        assert_eq!(calls, 3);
        let mut calls = 0;
        assert!(!super::retry(4, none, || {
            calls += 1;
            false
        }));
        assert_eq!(calls, 4);
    }

    use super::*;

    #[test]
    fn a_challenge_gives_its_scheme_and_realm() {
        let basic = "Basic realm=\"Guppy Test Realm\"";
        assert_eq!(challenge_field(basic, "realm").as_deref(), Some("Guppy Test Realm"));
        let digest = "Digest realm=\"Zone, privee\", qop=\"auth\", nonce=\"abc\", algorithm=MD5";
        assert_eq!(challenge_field(digest, "realm").as_deref(), Some("Zone, privee"));
        assert_eq!(challenge_field(digest, "algorithm").as_deref(), Some("MD5"));
        assert_eq!(challenge_field("Negotiate", "realm"), None);
    }

    #[test]
    fn every_webview2_permission_kind_is_named_and_only_downloads_are_allowed() {
        for kind in 0..=13 {
            let name = permission_name(kind);
            assert!(!name.is_empty());
            assert_eq!(crate::security::is_permission_allowed(name), kind == 7, "{kind} {name}");
        }
        assert_eq!(permission_name(3), "geolocation");
        assert_eq!(permission_name(6), "clipboard-read");
        assert_eq!(permission_name(99), "unknown");
    }

    #[test]
    fn keys_are_named_with_their_modifiers() {
        assert_eq!(chord_name(0x54, true, false, false).as_deref(), Some("ctrl+t"));
        assert_eq!(chord_name(0x54, true, true, false).as_deref(), Some("ctrl+shift+t"));
        assert_eq!(chord_name(0x74, false, false, false).as_deref(), Some("f5"));
        assert_eq!(chord_name(0x25, false, false, true).as_deref(), Some("alt+left"));
        assert_eq!(chord_name(0xBB, true, false, false).as_deref(), Some("ctrl+plus"));
        assert_eq!(chord_name(0x11, true, false, false), None);
    }

    #[test]
    fn http_statuses_and_cancellations_are_not_load_errors() {
        assert_eq!(load_error(false, 0, 404), None);
        assert_eq!(load_error(false, 0, 503), None);
        assert_eq!(load_error(true, 0, 200), None);
        assert_eq!(load_error(false, 14, 0), None);
        assert_eq!(load_error(false, 0, 0), Some("net::ERR_CONNECTION_REFUSED"));
        assert_eq!(load_error(false, 13, 0), Some("net::ERR_NAME_NOT_RESOLVED"));
        assert_eq!(load_error(false, 16, 0), Some("net::ERR_UNEXPECTED"));
        assert_eq!(load_error(false, 2, 0), Some("net::ERR_CERT_DATE_INVALID"));
        assert_eq!(load_error(false, 4, 0), Some("net::ERR_CERT_REVOKED"));
        assert_eq!(load_error(false, 99, 0), Some("net::ERR_FAILED"));
    }

    #[test]
    fn the_browser_reported_failure_of_a_document_gives_its_exact_code() {
        let event = |kind: &str, text: &str| format!("{{\"type\":\"{kind}\",\"errorText\":\"{text}\"}}");
        assert_eq!(failure_text(&event("Document", "net::ERR_SSL_PROTOCOL_ERROR")).as_deref(), Some("net::ERR_SSL_PROTOCOL_ERROR"));
        assert_eq!(failure_text(&event("Image", "net::ERR_CONNECTION_REFUSED")), None);
        assert_eq!(failure_text(&event("Document", "net::ERR_ABORTED")), None);
        assert_eq!(failure_text(&event("Document", "boom")), None);
        assert_eq!(failure_text("not json"), None);
    }

    #[test]
    fn web_errors_map_to_chromium_codes() {
        assert_eq!(error_code(13), Some("net::ERR_NAME_NOT_RESOLVED"));
        assert_eq!(error_code(12), Some("net::ERR_CONNECTION_REFUSED"));
        assert_eq!(error_code(1), Some("net::ERR_CERT_COMMON_NAME_INVALID"));
        assert_eq!(error_code(7), Some("net::ERR_CONNECTION_TIMED_OUT"));
        assert_eq!(error_code(0), Some("net::ERR_CONNECTION_REFUSED"));
        assert_eq!(error_code(16), Some("net::ERR_UNEXPECTED"));
        assert_eq!(error_code(99), Some("net::ERR_FAILED"));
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

    #[test]
    fn a_cancelled_navigation_is_not_an_error() {
        assert_eq!(error_code(14), None);
    }
}
