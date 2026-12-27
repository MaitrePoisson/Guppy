// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::{relay, state::Inspector};
use crate::state::AppState;
use crate::{labels, memory};
use std::time::Duration;
use tauri::{AppHandle, Manager};

const EVERY: Duration = Duration::from_secs(3);

pub fn wanted(i: &Inspector) -> bool {
    i.open && i.view == "budget" && i.refused.is_none() && i.tab.is_some()
}

fn measure(app: &AppHandle, window: u64, tab: u64) -> Option<(u64, bool)> {
    let webview = app.get_webview(&labels::devtools(window))?;
    let report = memory::dashboard(app, &webview, window).ok()?;
    report.tabs.iter().find(|e| e.id == tab && e.bytes > 0).map(|e| (e.bytes, e.approx))
}

pub fn sync(app: &AppHandle, window: u64) {
    let start = app.state::<AppState>().inspectors.peek(window, |i| wanted(i) && !std::mem::replace(&mut i.ram_running, true)).unwrap_or(false);
    if !start {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        let state = app.state::<AppState>();
        let tab = state.inspectors.peek(window, |i| {
            if !wanted(i) {
                i.ram_running = false;
            }
            wanted(i).then_some(i.tab).flatten()
        });
        let Some(Some(tab)) = tab else { return };
        let sample = measure(&app, window, tab);
        let stored = state.inspectors.peek(window, |i| {
            let keep = wanted(i) && i.tab == Some(tab);
            if keep {
                i.ram = sample;
                i.ram_samples += 1;
            }
            keep
        });
        if stored == Some(true) {
            relay::notify(&app, window, "budget");
        }
        std::thread::sleep(EVERY);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::devtools::model::{Dock, Sizes};

    #[test]
    fn it_runs_only_for_an_open_inspector_on_budget_with_a_live_tab() {
        let mut i = Inspector::new(false, Dock::Bottom, Sizes::default());
        assert!(!wanted(&i));
        i.open = true;
        i.tab = Some(3);
        assert!(!wanted(&i), "network is showing");
        i.view = "budget";
        assert!(wanted(&i));
        i.refused = Some("sleeping");
        assert!(!wanted(&i));
        i.refused = None;
        i.open = false;
        assert!(!wanted(&i));
    }
}
