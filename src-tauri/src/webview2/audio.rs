// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use crate::state::AppState;
use crate::tabs;
use tauri::{AppHandle, Manager, Webview};
use webview2_com::IsDocumentPlayingAudioChangedEventHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2, ICoreWebView2_8};
use windows::core::{Interface, BOOL};

pub(super) unsafe fn listen(app: &AppHandle, id: u64, core: &ICoreWebView2) {
    let Ok(audio) = core.cast::<ICoreWebView2_8>() else { return };
    let muted = app.state::<AppState>().windows().tab(id).is_some_and(|tab| tab.muted);
    let _ = audio.SetIsMuted(muted);
    let handle = app.clone();
    let mut token = Default::default();
    let _ = audio.add_IsDocumentPlayingAudioChanged(
        &IsDocumentPlayingAudioChangedEventHandler::create(Box::new(move |sender, _| {
            if let Some(audio) = sender.and_then(|core| core.cast::<ICoreWebView2_8>().ok()) {
                let mut playing = BOOL(0);
                let _ = audio.IsDocumentPlayingAudio(&mut playing);
                tabs::update(&handle, id, |tab| tab.audible = playing.as_bool());
            }
            Ok(())
        })),
        &mut token,
    );
}

pub fn set_muted(webview: &Webview, muted: bool) {
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        if let Ok(audio) = core.cast::<ICoreWebView2_8>() {
            let _ = audio.SetIsMuted(muted);
        }
    });
}
