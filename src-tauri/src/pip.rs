// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::clip::Toast;
use crate::state::AppState;
use crate::tabs;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Webview};
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::core::{w, HSTRING};

const DOCS: &str = "const docs = []; const look = (doc) => { docs.push(doc); for (const frame of doc.querySelectorAll('iframe')) { try { if (frame.contentDocument) look(frame.contentDocument); } catch {} } }; look(document); const floating = docs.find((doc) => doc.pictureInPictureElement);";

const TOGGLE: &str = "if (floating) { await floating.exitPictureInPicture(); return 'off'; } const score = (v) => (v.paused ? 0 : 1e9) + v.clientWidth * v.clientHeight; const video = docs.flatMap((doc) => [...doc.querySelectorAll('video')]).filter((v) => v.readyState > 0 && v.videoWidth > 0 && !v.disablePictureInPicture).sort((a, b) => score(b) - score(a))[0]; if (!video) return 'none'; await video.requestPictureInPicture(); return 'on';";

const CLOSED: &str = "if (!floating) return 'off'; return new Promise((resolve) => floating.pictureInPictureElement.addEventListener('leavepictureinpicture', () => resolve('off'), { once: true }));";

fn expression(body: &str) -> String {
    format!("(async () => {{ {DOCS} {body} }})()")
}

pub fn outcome(reply: &str) -> Option<String> {
    let reply: Value = serde_json::from_str(reply).ok()?;
    Some(reply.get("result")?.get("value")?.as_str()?.to_string())
}

fn evaluate(webview: &Webview, body: &str, then: impl FnOnce(Option<String>) + Send + 'static) -> Result<(), String> {
    let params = json!({ "expression": expression(body), "userGesture": true, "awaitPromise": true, "returnByValue": true }).to_string();
    webview
        .with_webview(move |platform| unsafe {
            let Ok(core) = platform.controller().CoreWebView2() else { return };
            let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |_, reply: String| {
                tauri::async_runtime::spawn(async move { then(outcome(&reply)) });
                Ok(())
            }));
            let _ = core.CallDevToolsProtocolMethod(w!("Runtime.evaluate"), &HSTRING::from(params), &done);
        })
        .map_err(|e| e.to_string())
}

fn refuse(app: &AppHandle, id: u64) {
    if let Ok(window) = tabs::window_of_tab(app, id) {
        crate::clip::notify(app, window, Toast::NoVideo);
    }
}

fn watch(app: AppHandle, id: u64) {
    let Some(webview) = app.get_webview(&tabs::tab_label(id)) else { return };
    let _ = evaluate(&webview, CLOSED, move |_| tabs::update(&app, id, |tab| tab.pip = false));
}

pub fn toggle(app: &AppHandle, id: u64) -> Result<(), String> {
    let url = app.state::<AppState>().windows().tab(id).map(|t| t.url.clone()).ok_or("unknown tab")?;
    let web = ["http:", "https:", "file:"].iter().any(|scheme| url.starts_with(scheme));
    let Some(webview) = app.get_webview(&tabs::tab_label(id)).filter(|_| web) else {
        refuse(app, id);
        return Ok(());
    };
    let sink = app.clone();
    evaluate(&webview, TOGGLE, move |answer| match answer.as_deref() {
        Some("on") => {
            tabs::update(&sink, id, |tab| tab.pip = true);
            watch(sink, id);
        }
        Some("off") => tabs::update(&sink, id, |tab| tab.pip = false),
        _ => refuse(&sink, id),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_plain_string_answer_counts() {
        assert_eq!(outcome(r#"{"result":{"type":"string","value":"on"}}"#).as_deref(), Some("on"));
        assert_eq!(outcome(r#"{"result":{"type":"object","subtype":"error"},"exceptionDetails":{}}"#), None);
        assert_eq!(outcome(""), None);
    }
}
