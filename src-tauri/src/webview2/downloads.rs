// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::main_thread::{on_main, text};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::Webview;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2DownloadOperation, ICoreWebView2_4};
use webview2_com::DownloadStartingEventHandler;
use windows_core::{Interface, BOOL, HSTRING};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

thread_local! {
    static DOWNLOADS: RefCell<HashMap<u64, ICoreWebView2DownloadOperation>> = RefCell::default();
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

