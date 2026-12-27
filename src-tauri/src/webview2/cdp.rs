// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
#[cfg(feature = "e2e")]
use super::main_thread::on_main;
use super::main_thread::text;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
#[cfg(feature = "e2e")]
use std::time::Duration;
use tauri::Webview;
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2DevToolsProtocolEventReceiver;
use webview2_com::{CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler};
use windows_core::{w, HSTRING};

type Registration = (ICoreWebView2DevToolsProtocolEventReceiver, i64);

thread_local! {
    static REGISTRY: RefCell<HashMap<u64, Vec<Registration>>> = RefCell::new(HashMap::new());
}

fn release(tab: u64) {
    let Some(entries) = REGISTRY.with(|registry| registry.borrow_mut().remove(&tab)) else { return };
    for (receiver, token) in entries {
        let _ = unsafe { receiver.remove_DevToolsProtocolEventReceived(token) };
    }
}

pub fn subscribe<F>(webview: &Webview, tab: u64, events: &[&str], sink: F)
where
    F: Fn(&str, String) + Send + 'static,
{
    let names: Vec<String> = events.iter().map(|name| name.to_string()).collect();
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        release(tab);
        for method in [w!("Network.enable"), w!("Runtime.enable")] {
            let enabled = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
            let _ = core.CallDevToolsProtocolMethod(method, w!("{}"), &enabled);
        }
        let sink = Rc::new(sink);
        let mut entries = Vec::new();
        for name in names {
            let Ok(receiver) = core.GetDevToolsProtocolEventReceiver(&HSTRING::from(name.as_str())) else { continue };
            let sink = sink.clone();
            let mut token = 0i64;
            let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                if let Some(json) = args.and_then(|a| text(|v| a.ParameterObjectAsJson(v))) {
                    sink(&name, json);
                }
                Ok(())
            }));
            if receiver.add_DevToolsProtocolEventReceived(&handler, &mut token).is_ok() {
                entries.push((receiver, token));
            }
        }
        REGISTRY.with(|registry| registry.borrow_mut().insert(tab, entries));
    });
}

pub fn unsubscribe(webview: &Webview, tab: u64) {
    let _ = webview.with_webview(move |_| release(tab));
}

#[cfg(feature = "e2e")]
pub fn subscriptions(webview: &Webview, tab: u64) -> usize {
    on_main(webview, move |_| REGISTRY.with(|registry| registry.borrow().get(&tab).map_or(0, Vec::len))).unwrap_or(0)
}

#[cfg(feature = "e2e")]
pub fn call(webview: &Webview, method: &str, params: &str, timeout: Duration) -> Result<String, String> {
    let (sender, receiver) = std::sync::mpsc::channel();
    let (method, params) = (HSTRING::from(method), HSTRING::from(params));
    webview
        .with_webview(move |platform| unsafe {
            let Ok(core) = platform.controller().CoreWebView2() else {
                let _ = sender.send(Err("no webview".to_string()));
                return;
            };
            let answer = sender.clone();
            let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |error, json| {
                let _ = answer.send(error.map(|_| json).map_err(|e| e.to_string()));
                Ok(())
            }));
            if let Err(error) = core.CallDevToolsProtocolMethod(&method, &params, &done) {
                let _ = sender.send(Err(error.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;
    receiver.recv_timeout(timeout).map_err(|_| "timeout".to_string())?
}
