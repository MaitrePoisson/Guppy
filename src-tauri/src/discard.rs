// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::state::AppState;
use crate::tabs;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const TICK_MAX: Duration = Duration::from_secs(5);
const TICK_MIN: Duration = Duration::from_millis(50);

pub fn delay(minutes: i64, override_ms: Option<&str>) -> Option<Duration> {
    if minutes <= 0 {
        return None;
    }
    let forced = override_ms.and_then(|v| v.parse::<u64>().ok()).map(Duration::from_millis);
    Some(forced.unwrap_or_else(|| Duration::from_secs(minutes as u64 * 60)))
}

fn current(app: &AppHandle) -> Option<Duration> {
    let minutes = app.state::<AppState>().settings.get().discard_after_minutes;
    delay(minutes, std::env::var("GUPPY_DISCARD_MS").ok().as_deref())
}

pub fn sweep(app: &AppHandle, delay: Duration) {
    tabs::exclusive(|| sweep_now(app, |windows| windows.sleepers(Instant::now(), delay)));
}

pub fn sweep_window(app: &AppHandle, window: u64) -> usize {
    tabs::exclusive(|| sweep_now(app, |windows| windows.sleepers_in(window, Instant::now(), Duration::ZERO)))
}

fn sweep_now(app: &AppHandle, pick: impl FnOnce(&crate::windows::Windows) -> Vec<u64>) -> usize {
    let due = pick(&app.state::<AppState>().windows());
    put_to_sleep(app, &due)
}

pub fn put_to_sleep(app: &AppHandle, due: &[u64]) -> usize {
    {
        let state = app.state::<AppState>();
        let mut windows = state.windows();
        for id in due {
            windows.update_tab(*id, |tab| {
                tab.discarded = true;
                tab.audible = false;
            });
        }
    }
    for id in due {
        crate::devtools::slept(app, *id);
        if let Some(webview) = app.get_webview(&tabs::tab_label(*id)) {
            let _ = webview.close();
        }
    }
    if !due.is_empty() {
        tabs::emit_update_all(app);
    }
    due.len()
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || loop {
        let tick = current(&app).map_or(TICK_MAX, |d| (d / 4).clamp(TICK_MIN, TICK_MAX));
        std::thread::sleep(tick);
        if let Some(delay) = current(&app) {
            sweep(&app, delay);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zero_minutes_never_sleeps_even_with_the_override() {
        assert_eq!(delay(0, Some("100")), None);
    }

    #[test]
    fn the_delay_is_in_minutes_unless_the_override_gives_milliseconds() {
        assert_eq!(delay(30, None), Some(Duration::from_secs(1800)));
        assert_eq!(delay(30, Some("250")), Some(Duration::from_millis(250)));
        assert_eq!(delay(30, Some("abc")), Some(Duration::from_secs(1800)));
    }
}
