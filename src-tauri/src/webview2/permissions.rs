// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::main_thread::text;
use crate::permissions::Decision;
use crate::state::AppState;
use std::cell::RefCell;
use std::collections::HashMap;
use tauri::{AppHandle, Manager};
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2, ICoreWebView2Deferral, ICoreWebView2PermissionRequestedEventArgs, ICoreWebView2PermissionRequestedEventArgs3, COREWEBVIEW2_PERMISSION_STATE_ALLOW, COREWEBVIEW2_PERMISSION_STATE_DENY};
use webview2_com::PermissionRequestedEventHandler;
use windows_core::Interface;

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

pub(super) fn watch_permissions(core: &ICoreWebView2, app: AppHandle, tab: Option<u64>) {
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

thread_local! {
    static HELD: RefCell<HashMap<u64, Vec<(ICoreWebView2PermissionRequestedEventArgs, ICoreWebView2Deferral)>>> = RefCell::default();
}


#[cfg(test)]
mod tests {
    use super::*;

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
}
