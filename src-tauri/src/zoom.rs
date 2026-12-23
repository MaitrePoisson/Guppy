// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::permissions::site_key;
use crate::storage::JsonStore;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

pub const MIN_PERCENT: u32 = 30;
pub const MAX_PERCENT: u32 = 500;
pub const STEP: u32 = 10;
pub const DEFAULT: u32 = 100;
const MAX_SITES: usize = 2000;

pub fn step(current: u32, dir: i32) -> u32 {
    if dir == 0 {
        return DEFAULT;
    }
    let tens = (current.min(MAX_PERCENT * 2) + STEP / 2) / STEP * STEP;
    let next = if dir > 0 { tens + STEP } else { tens.saturating_sub(STEP) };
    next.clamp(MIN_PERCENT, MAX_PERCENT)
}

pub fn factor(percent: u32) -> f64 {
    f64::from(percent) / 100.0
}

fn parse_percent(value: &Value) -> Option<u32> {
    let level = value.as_f64()?.max(0.0).floor() as u32;
    Some(level.clamp(MIN_PERCENT, MAX_PERCENT))
}

fn load(raw: &Value) -> BTreeMap<String, u32> {
    let mut sites = BTreeMap::new();
    for (host, value) in raw.as_object().into_iter().flatten() {
        if site_key(host).as_deref() != Some(host.as_str()) {
            continue;
        }
        if let Some(percent) = parse_percent(value).filter(|percent| *percent != DEFAULT) {
            sites.insert(host.clone(), percent);
        }
    }
    sites
}

fn dump(sites: &BTreeMap<String, u32>) -> Value {
    Value::Object(sites.iter().map(|(host, percent)| (host.clone(), json!(percent))).collect::<Map<_, _>>())
}

const QUIET: Duration = Duration::from_millis(300);
const LONGEST: Duration = Duration::from_secs(2);

#[derive(Default)]
struct State {
    sites: BTreeMap<String, u32>,
    overflow: BTreeMap<String, u32>,
    first: Option<Instant>,
    last: Option<Instant>,
    closed: bool,
}

struct Shared {
    state: Mutex<State>,
    wake: Condvar,
    io: Mutex<()>,
    store: JsonStore,
    shadow: bool,
    quiet: Duration,
    longest: Duration,
    writes: AtomicUsize,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

impl Shared {
    fn save(&self) {
        let _io = locked(&self.io);
        let snapshot = {
            let mut state = locked(&self.state);
            if state.last.take().is_none() {
                return;
            }
            state.first = None;
            dump(&state.sites)
        };
        self.writes.fetch_add(1, Ordering::SeqCst);
        if let Err(error) = self.store.write(&snapshot) {
            eprintln!("zoom: could not write the zoom levels, will retry: {error}");
            let now = Instant::now();
            let mut state = locked(&self.state);
            state.first.get_or_insert(now);
            state.last = Some(now + self.longest);
        }
    }

    fn run(&self) {
        let mut state = locked(&self.state);
        loop {
            if state.closed {
                return;
            }
            let due = state.first.zip(state.last).map(|(first, last)| (last + self.quiet).min(first + self.longest));
            let wait = due.map(|due| due.saturating_duration_since(Instant::now()));
            state = match wait {
                Some(wait) if wait.is_zero() => {
                    drop(state);
                    self.save();
                    locked(&self.state)
                }
                Some(wait) => self.wake.wait_timeout(state, wait).unwrap_or_else(|e| e.into_inner()).0,
                None => self.wake.wait(state).unwrap_or_else(|e| e.into_inner()),
            };
        }
    }
}

pub struct Zoom {
    shared: Arc<Shared>,
}

impl Zoom {
    pub fn new(store: JsonStore) -> Self {
        Self::with_delays(store, false, QUIET, LONGEST)
    }

    pub fn private() -> Self {
        Self::with_delays(JsonStore::ephemeral(json!({})), true, QUIET, LONGEST)
    }

    fn with_delays(store: JsonStore, shadow: bool, quiet: Duration, longest: Duration) -> Self {
        let sites = load(&store.read());
        let shared = Arc::new(Shared {
            state: Mutex::new(State { sites, ..State::default() }),
            wake: Condvar::new(),
            io: Mutex::new(()),
            store,
            shadow,
            quiet,
            longest,
            writes: AtomicUsize::new(0),
        });
        let worker = Arc::clone(&shared);
        std::thread::spawn(move || worker.run());
        Self { shared }
    }

    pub fn stored(&self, input: &str) -> Option<u32> {
        let host = site_key(input)?;
        let state = locked(&self.shared.state);
        state.overflow.get(&host).or_else(|| state.sites.get(&host)).copied()
    }

    pub fn get(&self, input: &str) -> u32 {
        self.stored(input).unwrap_or(DEFAULT)
    }

    pub fn apply(&self, input: &str, dir: i32) -> Option<u32> {
        self.apply_over(input, dir, DEFAULT)
    }

    pub fn apply_over(&self, input: &str, dir: i32, base: u32) -> Option<u32> {
        let host = site_key(input)?;
        let mut state = locked(&self.shared.state);
        let current = state.overflow.get(&host).or_else(|| state.sites.get(&host)).copied().unwrap_or(base);
        let next = step(current, dir);
        let before = state.sites.get(&host).copied();
        let after = ((next != DEFAULT || self.shared.shadow) && (before.is_some() || state.sites.len() < MAX_SITES)).then_some(next);
        match after {
            Some(percent) => {
                state.overflow.remove(&host);
                state.sites.insert(host, percent);
            }
            None => {
                state.sites.remove(&host);
                if next == DEFAULT {
                    state.overflow.remove(&host);
                } else {
                    state.overflow.insert(host, next);
                }
            }
        }
        if before != after {
            let now = Instant::now();
            state.first.get_or_insert(now);
            state.last = Some(now);
            self.shared.wake.notify_one();
        }
        Some(next)
    }

    #[cfg(test)]
    pub fn all(&self) -> Vec<(String, u32)> {
        locked(&self.shared.state).sites.iter().map(|(host, percent)| (host.clone(), *percent)).collect()
    }

    pub fn flush(&self) {
        self.shared.save();
    }
}

impl Drop for Zoom {
    fn drop(&mut self) {
        locked(&self.shared.state).closed = true;
        self.shared.wake.notify_all();
        self.shared.save();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;
    use std::fs;

    fn zoom_at(dir: &std::path::Path) -> Zoom {
        timed(dir, Duration::from_secs(60), Duration::from_secs(60))
    }

    fn timed(dir: &std::path::Path, quiet: Duration, longest: Duration) -> Zoom {
        Zoom::with_delays(JsonStore::new(dir.join("zoom.json"), json!({})), false, quiet, longest)
    }

    fn saved(dir: &std::path::Path, zoom: &Zoom) -> Value {
        zoom.flush();
        file(dir)
    }

    fn file(dir: &std::path::Path) -> Value {
        serde_json::from_str(&fs::read_to_string(dir.join("zoom.json")).unwrap()).unwrap()
    }

    #[test]
    fn a_private_zoom_starts_from_the_saved_level_and_leaves_the_file_alone() {
        let dir = tmp();
        let normal = zoom_at(&dir);
        normal.apply("https://a.test/", 1);
        let bytes = saved(&dir, &normal);
        let private = Zoom::private();
        assert_eq!(private.stored("https://a.test/"), None, "no private value yet: the caller falls back to the saved one");
        assert_eq!(private.apply_over("https://a.test/", 1, normal.get("https://a.test/")), Some(120));
        assert_eq!(private.stored("https://a.test/"), Some(120));
        assert_eq!(normal.get("https://a.test/"), 110);
        assert_eq!(private.apply_over("https://a.test/", 0, 110), Some(100));
        assert_eq!(private.stored("https://a.test/"), Some(100), "a private reset hides the saved level");
        assert_eq!(Zoom::private().stored("https://a.test/"), None, "two private zooms share nothing");
        private.flush();
        assert_eq!(file(&dir), bytes);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
    }

    #[test]
    fn a_step_moves_by_ten_percent_and_zero_resets() {
        assert_eq!(step(100, 1), 110);
        assert_eq!(step(100, -1), 90);
        assert_eq!(step(100, 5), 110);
        assert_eq!(step(100, -5), 90);
        assert_eq!(step(350, 0), 100);
        assert_eq!(step(155, 1), 170);
        assert_eq!(step(7, 1), 30);
        assert_eq!(factor(150), 1.5);
        assert_eq!(factor(30), 0.3);
    }

    #[test]
    fn steps_stop_at_the_bounds_without_drifting() {
        let mut level = 100;
        for _ in 0..100 {
            level = step(level, 1);
        }
        assert_eq!(level, 500);
        assert_eq!(step(level, -1), 490);
        for _ in 0..100 {
            level = step(level, -1);
        }
        assert_eq!(level, 30);
        assert_eq!(step(level, 1), 40);
        assert_eq!(step(u32::MAX, -1), 500);
    }

    #[test]
    fn a_host_is_remembered_and_restored_by_a_new_instance() {
        let dir = tmp();
        let zoom = zoom_at(&dir);
        assert_eq!(zoom.get("https://example.com/a"), 100);
        for _ in 0..5 {
            zoom.apply("https://example.com/a", 1);
        }
        assert_eq!(zoom.get("https://example.com/other?x=1"), 150);
        assert_eq!(saved(&dir, &zoom), json!({"example.com": 150}));
        assert_eq!(zoom_at(&dir).get("https://example.com/"), 150);
        assert_eq!(zoom_at(&dir).all(), vec![("example.com".to_string(), 150)]);
    }

    #[test]
    fn the_host_is_the_key_without_case_port_path_or_query() {
        let dir = tmp();
        let zoom = zoom_at(&dir);
        assert_eq!(zoom.apply("https://Example.COM:8080/a/b?c=1#d", 1), Some(110));
        assert_eq!(zoom.get("http://example.com/"), 110);
        assert_eq!(zoom.get("example.com"), 110);
        assert_eq!(zoom.get("https://www.example.com/"), 100);
        assert_eq!(zoom.apply("http://[::1]:3000/", -1), Some(90));
        assert_eq!(zoom.get("http://[::1]/"), 90);
        assert_eq!(saved(&dir, &zoom), json!({"example.com": 110, "[::1]": 90}));
    }

    #[test]
    fn pages_without_a_site_key_are_never_stored() {
        let dir = tmp();
        let zoom = zoom_at(&dir);
        for input in ["about:blank", "data:text/html,hi", "file:///C:/a.html", "guppy://home", "", "http://"] {
            assert_eq!(zoom.apply(input, 1), None, "{input}");
            assert_eq!(zoom.get(input), 100, "{input}");
        }
        zoom.flush();
        assert!(!dir.join("zoom.json").exists());
    }

    #[test]
    fn reset_removes_the_entry_and_never_writes_one_hundred() {
        let dir = tmp();
        let zoom = zoom_at(&dir);
        zoom.apply("a.example", 1);
        zoom.apply("b.example", -1);
        assert_eq!(zoom.apply("a.example", 0), Some(100));
        assert_eq!(saved(&dir, &zoom), json!({"b.example": 90}));
        assert_eq!(zoom.apply("b.example", 1), Some(100));
        assert_eq!(saved(&dir, &zoom), json!({}));
        assert_eq!(zoom_at(&dir).get("b.example"), 100);
    }

    #[test]
    fn two_hosts_keep_their_own_level() {
        let dir = tmp();
        let zoom = zoom_at(&dir);
        for _ in 0..5 {
            zoom.apply("one.example", 1);
        }
        for _ in 0..7 {
            zoom.apply("two.example", -1);
        }
        assert_eq!((zoom.get("one.example"), zoom.get("two.example"), zoom.get("three.example")), (150, 30, 100));
        zoom.apply("one.example", 0);
        assert_eq!((zoom.get("one.example"), zoom.get("two.example")), (100, 30));
    }

    #[test]
    fn a_missing_or_corrupt_file_means_one_hundred_percent() {
        let dir = tmp();
        assert_eq!(zoom_at(&dir).get("a.example"), 100);
        fs::write(dir.join("zoom.json"), "{not json").unwrap();
        let zoom = zoom_at(&dir);
        assert_eq!(zoom.get("a.example"), 100);
        assert!(dir.join("zoom.json.bak").exists());
        assert_eq!(zoom.apply("a.example", 1), Some(110));
        zoom.flush();
        assert_eq!(zoom_at(&dir).get("a.example"), 110);
        for body in ["[1,2,3]", "\"text\"", "42", "null", ""] {
            fs::write(dir.join("zoom.json"), body).unwrap();
            assert_eq!(zoom_at(&dir).get("a.example"), 100, "{body}");
            assert!(zoom_at(&dir).all().is_empty(), "{body}");
        }
    }

    #[test]
    fn values_of_the_file_are_brought_into_the_bounds_or_ignored() {
        let dir = tmp();
        fs::write(
            dir.join("zoom.json"),
            r#"{"a.example":"abc","b.example":null,"c.example":7,"d.example":99999,"e.example":150.5,"f.example":100,"g.example":-40,"h.example":[150],"Bad Host!":150,"I.Example":150,"j.example:80":150}"#,
        )
        .unwrap();
        let zoom = zoom_at(&dir);
        let level = |host: &str| zoom.get(host);
        assert_eq!(level("a.example"), 100);
        assert_eq!(level("b.example"), 100);
        assert_eq!(level("c.example"), 30);
        assert_eq!(level("d.example"), 500);
        assert_eq!(level("e.example"), 150);
        assert_eq!(level("f.example"), 100);
        assert_eq!(level("g.example"), 30);
        assert_eq!(level("h.example"), 100);
        assert_eq!(level("j.example"), 100);
        assert_eq!(zoom.all().iter().map(|(host, _)| host.as_str()).collect::<Vec<_>>(), vec!["c.example", "d.example", "e.example", "g.example"]);
    }

    #[test]
    fn a_rewrite_drops_what_it_cannot_read_and_keeps_the_rest() {
        let dir = tmp();
        fs::write(dir.join("zoom.json"), r#"{"a.example":"abc","b.example":200}"#).unwrap();
        let zoom = zoom_at(&dir);
        zoom.apply("c.example", 1);
        assert_eq!(saved(&dir, &zoom), json!({"b.example": 200, "c.example": 110}));
    }

    #[test]
    fn a_store_at_its_limit_keeps_new_hosts_for_the_session_only() {
        let dir = tmp();
        let full: Map<String, Value> = (0..MAX_SITES).map(|n| (format!("h{n}.example"), json!(150))).collect();
        fs::write(dir.join("zoom.json"), Value::Object(full).to_string()).unwrap();
        let zoom = zoom_at(&dir);
        assert_eq!(zoom.all().len(), MAX_SITES);
        assert_eq!(zoom.apply("new.example", 1), Some(110));
        assert_eq!(zoom.get("new.example"), 110);
        assert_eq!(zoom.apply("new.example", 1), Some(120));
        zoom.flush();
        assert_eq!(zoom_at(&dir).get("new.example"), 100);
        assert_eq!(zoom_at(&dir).all().len(), MAX_SITES);
        assert_eq!(zoom.apply("h5.example", 1), Some(160));
        zoom.flush();
        assert_eq!(zoom_at(&dir).get("h5.example"), 160);
        assert_eq!(zoom.apply("new.example", 0), Some(100));
        assert_eq!(zoom.get("new.example"), 100);
        assert_eq!(zoom.apply("h6.example", 0), Some(100));
        assert_eq!(zoom.apply("another.example", 1), Some(110));
        zoom.flush();
        assert_eq!(zoom_at(&dir).get("another.example"), 110);
    }

    #[test]
    fn a_failed_write_keeps_the_level_and_the_next_change_retries() {
        let dir = tmp();
        fs::create_dir_all(dir.join("zoom.json")).unwrap();
        let zoom = zoom_at(&dir);
        assert_eq!(zoom.apply("a.example", 1), Some(110));
        zoom.flush();
        assert_eq!(zoom.get("a.example"), 110);
        assert_eq!(zoom.shared.writes.load(Ordering::SeqCst), 1);
        fs::remove_dir_all(dir.join("zoom.json")).unwrap();
        assert_eq!(zoom.apply("a.example", 1), Some(120));
        assert_eq!(saved(&dir, &zoom), json!({"a.example": 120}));
    }

    #[test]
    fn applying_never_writes_by_itself_and_flush_writes_at_once() {
        let dir = tmp();
        let zoom = zoom_at(&dir);
        zoom.flush();
        assert_eq!(zoom.apply("unknown.example", 0), Some(100));
        zoom.flush();
        assert_eq!(zoom.shared.writes.load(Ordering::SeqCst), 0);
        assert!(!dir.join("zoom.json").exists());
        for _ in 0..50 {
            zoom.apply("a.example", 1);
        }
        assert_eq!(zoom.shared.writes.load(Ordering::SeqCst), 0);
        assert!(!dir.join("zoom.json").exists());
        assert_eq!(saved(&dir, &zoom), json!({"a.example": 500}));
        assert_eq!(zoom.shared.writes.load(Ordering::SeqCst), 1);
        zoom.flush();
        assert_eq!(zoom.shared.writes.load(Ordering::SeqCst), 1);
        assert_eq!(zoom.apply("a.example", 1), Some(500));
        zoom.flush();
        assert_eq!(zoom.shared.writes.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_burst_of_changes_is_written_once_after_the_quiet_delay() {
        let dir = tmp();
        let zoom = timed(&dir, Duration::from_millis(150), Duration::from_secs(30));
        for n in 0..50 {
            zoom.apply("a.example", if n < 20 { 1 } else { -1 });
        }
        assert_eq!(zoom.shared.writes.load(Ordering::SeqCst), 0);
        std::thread::sleep(Duration::from_millis(700));
        assert_eq!(zoom.shared.writes.load(Ordering::SeqCst), 1);
        assert_eq!(file(&dir), json!({"a.example": 30}));
        zoom.apply("b.example", 1);
        std::thread::sleep(Duration::from_millis(700));
        assert_eq!(zoom.shared.writes.load(Ordering::SeqCst), 2);
        assert_eq!(file(&dir), json!({"a.example": 30, "b.example": 110}));
    }

    #[test]
    fn a_continuous_series_is_still_written_before_the_longest_delay() {
        let dir = tmp();
        let zoom = timed(&dir, Duration::from_millis(400), Duration::from_millis(500));
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(900) {
            zoom.apply("a.example", 1);
            zoom.apply("a.example", -1);
            zoom.apply("a.example", 1);
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(zoom.shared.writes.load(Ordering::SeqCst) >= 1);
        assert!(dir.join("zoom.json").exists());
    }

    #[test]
    fn dropping_the_zoom_saves_what_is_pending() {
        let dir = tmp();
        {
            let zoom = zoom_at(&dir);
            zoom.apply("a.example", 1);
            assert!(!dir.join("zoom.json").exists());
        }
        assert_eq!(file(&dir), json!({"a.example": 110}));
    }

    #[test]
    fn many_levels_are_read_from_memory() {
        let dir = tmp();
        let zoom = zoom_at(&dir);
        for n in 0..MAX_SITES {
            zoom.apply(&format!("h{n}.example"), 1);
        }
        let start = Instant::now();
        for n in 0..MAX_SITES {
            assert_eq!(zoom.get(&format!("h{n}.example")), 110);
        }
        assert!(start.elapsed() < Duration::from_millis(500));
    }

    #[test]
    fn every_spelling_of_a_host_shares_one_level() {
        let dir = tmp();
        let zoom = zoom_at(&dir);
        assert_eq!(zoom.apply("http://B\u{00dc}CHER.example/", 1), Some(110));
        assert_eq!(zoom.get("http://xn--bcher-kva.example:8080/x?y#z"), 110);
        assert_eq!(zoom.get("https://b\u{00fc}cher.example./"), 110);
        assert_eq!(zoom.apply("http://example.com./a", 1), Some(110));
        assert_eq!((zoom.get("https://EXAMPLE.com:444/"), zoom.get("http://user:pw@example.com/")), (110, 110));
        assert_eq!(zoom.apply("http://[0:0:0:0:0:0:0:1]:81/", 1), Some(110));
        assert_eq!(zoom.get("http://[::1]/"), 110);
        assert_eq!(zoom.apply("http://127.1/", -1), Some(90));
        assert_eq!((zoom.get("http://2130706433/"), zoom.get("http://0x7f.0.0.1:99/")), (90, 90));
        for input in ["view-source:https://example.com/", "blob:https://example.com/id", "ws://example.com/", "ftp://example.com/", "javascript:alert(1)", "chrome://settings"] {
            assert_eq!((zoom.get(input), zoom.apply(input, 1)), (100, None), "{input}");
        }
        assert_eq!(saved(&dir, &zoom), json!({"xn--bcher-kva.example": 110, "example.com": 110, "[::1]": 110, "127.0.0.1": 90}));
    }

    #[test]
    fn a_write_that_failed_is_retried_when_the_application_quits() {
        let dir = tmp();
        fs::create_dir_all(dir.join("zoom.json")).unwrap();
        let zoom = zoom_at(&dir);
        assert_eq!(zoom.apply("a.example", 1), Some(110));
        zoom.flush();
        assert!(dir.join("zoom.json").is_dir());
        fs::remove_dir_all(dir.join("zoom.json")).unwrap();
        zoom.flush();
        assert_eq!(file(&dir), json!({"a.example": 110}));
    }

    #[test]
    fn a_read_only_file_keeps_the_level_for_the_session_and_leaves_no_temporary_file() {
        let dir = tmp();
        let path = dir.join("zoom.json");
        fs::write(&path, r#"{"a.example":120}"#).unwrap();
        let mut permissions = fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&path, permissions.clone()).unwrap();
        let zoom = zoom_at(&dir);
        assert_eq!(zoom.get("a.example"), 120);
        assert_eq!(zoom.apply("b.example", 1), Some(110));
        zoom.flush();
        assert_eq!((zoom.get("b.example"), zoom.get("a.example")), (110, 120));
        assert!(!dir.join("zoom.json.tmp").exists());
        permissions.set_readonly(false);
        fs::set_permissions(&path, permissions).unwrap();
        assert_eq!(zoom_at(&dir).get("a.example"), 120);
    }

    #[test]
    fn ctrl_minus_on_the_french_keyboard_zooms_out() {
        use windows::core::w;
        use windows::Win32::UI::Input::KeyboardAndMouse::{LoadKeyboardLayoutW, VkKeyScanExW, ACTIVATE_KEYBOARD_LAYOUT_FLAGS};
        let layout = unsafe { LoadKeyboardLayoutW(w!("0000040C"), ACTIVATE_KEYBOARD_LAYOUT_FLAGS(0)) }.unwrap();
        let packed = unsafe { VkKeyScanExW(b'-' as u16, layout) };
        let (key, shift) = ((packed & 0xFF) as u32, (packed >> 8) & 1 == 1);
        assert_eq!(crate::webview2::chord_name_in(layout, key, true, shift, false).as_deref(), Some("ctrl+minus"));
    }

    #[test]
    fn ctrl_numpad_zero_resets_the_zoom() {
        assert_eq!(crate::webview2::chord_name(0x60, true, false, false).as_deref(), Some("ctrl+0"));
    }
}
