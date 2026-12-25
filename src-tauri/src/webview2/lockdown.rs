// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::permissions::watch_permissions;
use super::main_thread::{on_main, retry, READY_ATTEMPTS, READY_WAIT};
use tauri::{AppHandle, Manager, Webview};
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Settings3, ICoreWebView2Settings4, ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL};
use windows_core::{Interface, BOOL};
#[cfg(feature = "e2e")]
use serde_json::{json, Value};


pub fn memory_target(webview: &Webview, low: bool) {
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let Ok(core) = core.cast::<ICoreWebView2_19>() else { return };
        let _ = core.SetMemoryUsageTargetLevel(if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL });
    });
}

const AUTOFILL_PASSES: u32 = 40;

const AUTOFILL_WAIT: std::time::Duration = std::time::Duration::from_millis(250);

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
