// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::main_thread::{on_main, retry, READY_ATTEMPTS, READY_WAIT};
use std::sync::Arc;
use tauri::Webview;
use webview2_com::ContainsFullScreenElementChangedEventHandler;
use windows_core::BOOL;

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
