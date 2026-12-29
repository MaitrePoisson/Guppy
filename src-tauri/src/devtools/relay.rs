// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::private;
use crate::adblock::{Coalescer, Emit};
use crate::labels;
use crate::state::AppState;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager};

type Gaps = HashMap<(u64, &'static str), Coalescer>;

static GAPS: Mutex<Option<Gaps>> = Mutex::new(None);

fn gaps<R>(change: impl FnOnce(&mut Gaps) -> R) -> R {
    change(GAPS.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(Default::default))
}

pub fn notify(app: &AppHandle, window: u64, kind: &'static str) {
    match gaps(|all| all.entry((window, kind)).or_default().offer(Instant::now())) {
        Emit::Now => publish(app, window, kind),
        Emit::After(wait) => {
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(wait);
                gaps(|all| all.get_mut(&(window, kind)).map(|c| c.flushed(Instant::now())));
                publish(&app, window, kind);
            });
        }
        Emit::Wait => {}
    }
}

pub fn forget(window: u64) {
    gaps(|all| all.retain(|(id, _), _| *id != window));
}

fn publish(app: &AppHandle, window: u64, kind: &'static str) {
    let state = app.state::<AppState>();
    let label = labels::devtools(window);
    if !state.inspectors.is_open(window) || app.get_webview(&label).is_none() {
        return;
    }
    let payload = state.inspectors.with(window, private(app, window), |i| i.delta(kind));
    if app.emit_to(label, &format!("devtools:{kind}"), payload).is_ok() {
        state.inspectors.with(window, private(app, window), |i| *i.sent.entry(kind).or_default() += 1);
    }
}
