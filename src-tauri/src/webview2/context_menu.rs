// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::main_thread::text;
use tauri::Webview;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_11, COREWEBVIEW2_CONTEXT_MENU_TARGET_KIND_IMAGE};
use webview2_com::{CallDevToolsProtocolMethodCompletedHandler, ContextMenuRequestedEventHandler};
use windows::Win32::Foundation::POINT;
use windows_core::{w, Interface, BOOL};

#[derive(Debug, Default)]
pub struct MenuRequest {
    pub image: Option<String>,
    pub link: Option<String>,
    pub editable: bool,
    pub selection: bool,
    pub text: Option<String>,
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
                    text: flag(&|v| target.HasSelection(v)).then(|| text(|v| target.SelectionText(v))).flatten(),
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
