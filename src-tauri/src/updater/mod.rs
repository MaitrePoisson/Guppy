// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
mod app_feed;
mod config;
mod failure;
mod history;
mod machine;
mod model;
mod release;

pub use app_feed::{fake_requested, AppFeed};
pub use config::Config;
pub use history::{history, PastRelease};
#[cfg(feature = "e2e")]
pub use failure::Failure;
#[cfg(feature = "e2e")]
pub use model::Event;
pub use machine::Updater;
pub use model::UpdateState;

use tauri::Manager;

pub fn now_ms() -> u64 {
    use std::sync::OnceLock;
    use std::time::Instant;
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

pub fn wall_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

pub fn setup(app: &tauri::AppHandle) {
    let handle = app.clone();
    let state = app.state::<crate::state::AppState>();
    let mut updater = state.updater();
    updater.feed.app = Some(app.clone());
    updater.feed.fake = fake_requested();
    updater.set_notify(Box::new(move |state| emit_all(&handle, state)));
    updater.start(now_ms());
    drop(updater);
    let handle = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(250));
        handle.state::<crate::state::AppState>().updater().tick(now_ms());
    });
}

fn emit_all(app: &tauri::AppHandle, state: &UpdateState) {
    use tauri::{Emitter, EventTarget};
    let _ = app.emit_filter("update:state", state, |target| matches!(target, EventTarget::Webview { label } | EventTarget::AnyLabel { label } if label.starts_with("tab-")));
    let ids: Vec<u64> = app.state::<crate::state::AppState>().windows().all().iter().map(|w| w.id).collect();
    for id in ids {
        let _ = app.emit_to(crate::labels::ui(id), "update:state", state);
    }
}
