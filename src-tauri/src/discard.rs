// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::labels;
use crate::state::AppState;
use crate::tabs;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const TICK_MAX: Duration = Duration::from_secs(5);
const TICK_MIN: Duration = Duration::from_millis(50);
const MEMORY_EVERY: Duration = Duration::from_secs(5);
const MEMORY_GRACE: Duration = Duration::from_secs(120);

pub fn site(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url).ok().filter(|u| matches!(u.scheme(), "http" | "https"))?;
    let host = parsed.host_str()?.trim_end_matches('.');
    Some(host.strip_prefix("www.").unwrap_or(host).to_string())
}

pub fn kept_awake(list: &[String], url: &str) -> bool {
    site(url).is_some_and(|host| list.iter().any(|kept| covers(kept, &host)))
}

pub fn toggled(list: &[String], url: &str) -> Option<Vec<String>> {
    let host = site(url)?;
    let mut next: Vec<String> = list.iter().filter(|kept| !covers(kept, &host)).cloned().collect();
    if next.len() == list.len() {
        next.push(host);
    }
    Some(next)
}

fn covers(kept: &str, host: &str) -> bool {
    host.strip_suffix(kept).is_some_and(|rest| rest.is_empty() || rest.ends_with('.'))
}

fn limit_bytes(megabytes: i64, override_mb: Option<&str>) -> Option<u64> {
    let megabytes = u64::try_from(megabytes).ok().filter(|m| *m > 0)?;
    Some(override_mb.and_then(|v| v.parse().ok()).unwrap_or(megabytes) * 1024 * 1024)
}

fn grace() -> Duration {
    std::env::var("GUPPY_MEMORY_GRACE_MS").ok().and_then(|v| v.parse().ok()).map_or(MEMORY_GRACE, Duration::from_millis)
}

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
    let kept = app.state::<AppState>().settings.get().never_sleep;
    let due = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        let mut due = pick(&windows);
        due.retain(|id| windows.tab(*id).is_some_and(|tab| !kept_awake(&kept, &tab.url)));
        due
    };
    put_to_sleep(app, &due)
}

fn oldest(app: &AppHandle, grace: Duration) -> Option<u64> {
    let kept = app.state::<AppState>().settings.get().never_sleep;
    let state = app.state::<AppState>();
    let windows = state.windows();
    windows
        .sleepers(Instant::now(), grace)
        .into_iter()
        .filter_map(|id| windows.tab(id))
        .filter(|tab| !kept_awake(&kept, &tab.url))
        .min_by_key(|tab| tab.inactive_since)
        .map(|tab| tab.id)
}

fn used_bytes(app: &AppHandle) -> Option<u64> {
    let window = app.state::<AppState>().windows().current_normal()?;
    let webview = app.get_webview(&labels::ui(window))?;
    Some(crate::webview2::processes(&webview)?.iter().map(|p| p.bytes).sum())
}

fn relieve(app: &AppHandle, grace: Duration) {
    let setting = app.state::<AppState>().settings.get().memory_limit_mb;
    let Some(limit) = limit_bytes(setting, std::env::var("GUPPY_MEMORY_LIMIT_MB").ok().as_deref()) else { return };
    if oldest(app, grace).is_none() || used_bytes(app).is_none_or(|used| used <= limit) {
        return;
    }
    tabs::exclusive(|| put_to_sleep(app, &oldest(app, grace).into_iter().collect::<Vec<_>>()));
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
    std::thread::spawn(move || {
        let grace = grace();
        let every = grace.clamp(TICK_MIN, MEMORY_EVERY);
        let mut checked = Instant::now();
        loop {
            let tick = current(&app).map_or(TICK_MAX, |d| (d / 4).clamp(TICK_MIN, TICK_MAX));
            std::thread::sleep(tick.min(every));
            if let Some(delay) = current(&app) {
                sweep(&app, delay);
            }
            if checked.elapsed() >= every {
                checked = Instant::now();
                relieve(&app, grace);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_kept_site_covers_its_subdomains_and_toggles_off() {
        let kept = vec!["youtube.com".to_string()];
        assert!(kept_awake(&kept, "https://www.youtube.com/watch"));
        assert!(kept_awake(&kept, "https://music.youtube.com/"));
        assert!(!kept_awake(&kept, "https://notyoutube.com/"));
        assert!(!kept_awake(&kept, "guppy://home"));
        assert_eq!(toggled(&kept, "https://music.youtube.com/"), Some(Vec::new()));
        assert_eq!(toggled(&[], "https://www.example.org/a"), Some(vec!["example.org".to_string()]));
        assert_eq!(toggled(&kept, "guppy://settings"), None);
    }

    #[test]
    fn a_memory_limit_of_zero_is_off_even_with_the_override() {
        assert_eq!(limit_bytes(0, Some("1")), None);
        assert_eq!(limit_bytes(1024, None), Some(1 << 30));
        assert_eq!(limit_bytes(1024, Some("1")), Some(1 << 20));
    }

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
