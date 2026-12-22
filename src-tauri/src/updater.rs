// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use serde::Serialize;

pub const FIRST_CHECK_MS: u64 = 30 * 1000;
pub const EVERY_MS: u64 = 6 * 60 * 60 * 1000;
pub const ERROR_SHOWN_MS: u64 = 60 * 1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Idle,
    Checking,
    Available,
    Downloading,
    Ready,
    Error,
    Disabled,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct UpdateState {
    pub status: Status,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl UpdateState {
    fn of(status: Status) -> Self {
        Self { status, progress: None, version: None, error: None }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    #[cfg(any(test, feature = "e2e"))]
    Checking,
    Available(Option<String>),
    NotAvailable,
    Progress(f64),
    Downloaded(Option<String>),
    #[cfg(any(test, feature = "e2e"))]
    Error(String),
}

pub trait Feed {
    fn check(&mut self) -> Result<Vec<Event>, String>;
    fn install(&mut self) -> Result<(), String>;
    fn deferred(&self) -> bool {
        false
    }
}

pub fn valid_feed_url(value: &str) -> Option<String> {
    let rest = value.strip_prefix("https://").map(|r| (true, r)).or_else(|| value.strip_prefix("http://").map(|r| (false, r)))?;
    let (secure, rest) = rest;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') || authority.contains(char::is_whitespace) {
        return None;
    }
    let host = if let Some(v6) = authority.strip_prefix('[') {
        let end = v6.find(']')?;
        let (name, tail) = v6.split_at(end);
        if !(tail[1..].is_empty() || tail[1..].strip_prefix(':').is_some_and(valid_port)) {
            return None;
        }
        format!("[{name}]")
    } else {
        let name = match authority.split_once(':') {
            Some((n, p)) if valid_port(p) => n,
            Some(_) => return None,
            None => authority,
        };
        name.to_string()
    };
    if host.is_empty() {
        return None;
    }
    if secure || matches!(host.to_ascii_lowercase().as_str(), "localhost" | "127.0.0.1" | "[::1]") {
        Some(value.to_string())
    } else {
        None
    }
}

fn valid_port(p: &str) -> bool {
    !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit())
}

fn short_error(message: &str) -> String {
    let line = message.lines().next().unwrap_or("");
    let line = if line.is_empty() { "error" } else { line };
    line.chars().take(120).collect()
}

fn has_word_404(message: &str) -> bool {
    let bytes = message.as_bytes();
    let word = |b: u8| b.is_ascii_alphanumeric() || b == b'_';
    message.match_indices("404").any(|(i, _)| (i == 0 || !word(bytes[i - 1])) && bytes.get(i + 3).is_none_or(|b| !word(*b)))
}

fn is_no_release(message: &str) -> bool {
    let lower = message.to_lowercase();
    has_word_404(message) || lower.contains("cannot find channel") || lower.contains("no release") || lower.contains("could not fetch a valid release json")
}

type Notify = Box<dyn FnMut(&UpdateState) + Send>;

pub struct Updater<F: Feed> {
    pub feed: F,
    state: UpdateState,
    available: bool,
    auto_update: bool,
    feed_url: Option<String>,
    #[cfg(test)]
    test_run: bool,
    first_delay: u64,
    first_at: Option<u64>,
    loop_at: Option<u64>,
    error_until: Option<u64>,
    started: bool,
    notify: Option<Notify>,
}

impl<F: Feed> Updater<F> {
    pub fn new(feed: F, packaged: bool, feed_url: Option<&str>, delay_ms: Option<&str>, auto_update: bool) -> Self {
        let feed_url = feed_url.and_then(valid_feed_url);
        let delay = delay_ms.filter(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit())).and_then(|d| d.parse::<u64>().ok());
        let test_run = feed_url.is_some() && delay.is_some();
        Self {
            feed,
            state: UpdateState::of(Status::Idle),
            available: packaged || feed_url.is_some(),
            auto_update,
            #[cfg(test)]
            test_run,
            first_delay: if test_run { delay.unwrap_or(FIRST_CHECK_MS) } else { FIRST_CHECK_MS },
            feed_url,
            first_at: None,
            loop_at: None,
            error_until: None,
            started: false,
            notify: None,
        }
    }

    pub fn set_notify(&mut self, notify: Notify) {
        self.notify = Some(notify);
    }

    pub fn get(&self) -> UpdateState {
        self.state.clone()
    }

    pub fn feed_url(&self) -> Option<&str> {
        self.feed_url.as_deref()
    }

    #[cfg(test)]
    pub fn whole_package_only(&self) -> bool {
        self.test_run
    }

    pub fn enabled(&self) -> bool {
        self.available && self.auto_update
    }

    #[cfg(test)]
    pub fn install_at_quit(&self) -> bool {
        self.enabled()
    }

    fn rest(&self) -> Status {
        if self.enabled() {
            Status::Idle
        } else {
            Status::Disabled
        }
    }

    fn set(&mut self, next: UpdateState) {
        if self.state == next {
            return;
        }
        self.state = next;
        if let Some(notify) = self.notify.as_mut() {
            notify(&self.state);
        }
    }

    fn busy(&self) -> bool {
        matches!(self.state.status, Status::Checking | Status::Available | Status::Downloading | Status::Ready)
    }

    #[cfg_attr(not(any(test, feature = "e2e")), allow(unused_variables))]
    pub fn event(&mut self, event: Event, now: u64) {
        match event {
            #[cfg(any(test, feature = "e2e"))]
            Event::Checking => self.set(UpdateState::of(Status::Checking)),
            Event::Available(version) => self.set(UpdateState { version, ..UpdateState::of(Status::Available) }),
            Event::NotAvailable => self.set(UpdateState::of(Status::Idle)),
            Event::Progress(percent) => {
                let progress = percent.clamp(0.0, 100.0).round() as u8;
                let version = self.state.version.clone();
                self.set(UpdateState { progress: Some(progress), version, ..UpdateState::of(Status::Downloading) });
            }
            Event::Downloaded(version) => {
                let version = version.or_else(|| self.state.version.clone());
                self.set(UpdateState { version, ..UpdateState::of(Status::Ready) });
            }
            #[cfg(any(test, feature = "e2e"))]
            Event::Error(message) => self.fail(&message, now),
        }
    }

    fn fail(&mut self, message: &str, now: u64) {
        if is_no_release(message) {
            let status = self.rest();
            self.set(UpdateState::of(status));
            return;
        }
        if self.state.status == Status::Error {
            return;
        }
        self.set(UpdateState { error: Some(short_error(message)), ..UpdateState::of(Status::Error) });
        self.error_until = Some(now + ERROR_SHOWN_MS);
    }

    pub fn begin_check(&mut self) -> bool {
        if !self.enabled() || self.busy() {
            return false;
        }
        self.set(UpdateState::of(Status::Checking));
        true
    }

    pub fn finish_check(&mut self, result: Result<Vec<Event>, String>, now: u64) {
        match result {
            Ok(events) => {
                for event in events {
                    self.event(event, now);
                }
                if self.state.status == Status::Checking {
                    self.set(UpdateState::of(Status::Idle));
                }
            }
            Err(message) => self.fail(&message, now),
        }
    }

    pub fn check(&mut self, now: u64) -> bool {
        if !self.begin_check() {
            return false;
        }
        let result = self.feed.check();
        if !self.feed.deferred() {
            self.finish_check(result, now);
        }
        true
    }

    pub fn refresh(&mut self, auto_update: bool) {
        self.auto_update = auto_update;
        let rest = self.rest();
        if rest == Status::Disabled {
            if self.state.status != Status::Disabled {
                self.set(UpdateState::of(Status::Disabled));
            }
        } else if self.state.status == Status::Disabled {
            self.set(UpdateState::of(Status::Idle));
        }
    }

    pub fn start(&mut self, now: u64) {
        if self.started {
            return;
        }
        self.started = true;
        self.refresh(self.auto_update);
        self.first_at = Some(now + self.first_delay);
        self.loop_at = Some(now + EVERY_MS);
    }

    #[cfg(test)]
    pub fn next_wakeup(&self) -> Option<u64> {
        [self.first_at, self.loop_at, self.error_until].into_iter().flatten().min()
    }

    pub fn tick(&mut self, now: u64) {
        if self.error_until.is_some_and(|t| t <= now) {
            self.error_until = None;
            if self.state.status == Status::Error {
                let status = self.rest();
                self.set(UpdateState::of(status));
            }
        }
        if self.first_at.is_some_and(|t| t <= now) {
            self.first_at = None;
            self.check(now);
        }
        if self.loop_at.is_some_and(|t| t <= now) {
            self.loop_at = Some(now + EVERY_MS);
            self.check(now);
        }
    }

    #[cfg(test)]
    pub fn dispose(&mut self) {
        self.first_at = None;
        self.loop_at = None;
        self.error_until = None;
    }

    pub fn install_now(&mut self) -> bool {
        if self.state.status != Status::Ready || !self.enabled() {
            return false;
        }
        match self.feed.install() {
            Ok(()) => true,
            Err(message) => {
                self.fail(&message, now_ms());
                false
            }
        }
    }
}

use tauri::Manager;

pub fn now_ms() -> u64 {
    use std::sync::OnceLock;
    use std::time::Instant;
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

pub struct AppFeed {
    app: Option<tauri::AppHandle>,
    fake: bool,
    ready: Option<(tauri_plugin_updater::Update, Vec<u8>)>,
}

impl AppFeed {
    pub fn new() -> Self {
        Self { app: None, fake: false, ready: None }
    }
}

pub fn fake_requested() -> bool {
    cfg!(feature = "e2e") && std::env::var("GUPPY_TEST_UPDATER").is_ok_and(|v| v == "fake")
}

impl Feed for AppFeed {
    fn check(&mut self) -> Result<Vec<Event>, String> {
        if let (false, Some(app)) = (self.fake, self.app.clone()) {
            tauri::async_runtime::spawn(async move {
                let result = run_check(&app).await;
                app.state::<crate::state::AppState>().updater().finish_check(result, now_ms());
            });
        }
        Ok(Vec::new())
    }

    fn deferred(&self) -> bool {
        !self.fake && self.app.is_some()
    }

    fn install(&mut self) -> Result<(), String> {
        if self.fake {
            #[cfg(feature = "e2e")]
            crate::e2e::note("update-install", serde_json::json!(true));
            return Ok(());
        }
        let (update, bytes) = self.ready.take().ok_or("no update downloaded")?;
        update.install(bytes).map_err(|e| e.to_string())?;
        if let Some(app) = &self.app {
            app.restart();
        }
        Ok(())
    }
}

fn report(app: &tauri::AppHandle, event: Event) {
    app.state::<crate::state::AppState>().updater().event(event, now_ms());
}

async fn run_check(app: &tauri::AppHandle) -> Result<Vec<Event>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let url = app.state::<crate::state::AppState>().updater().feed_url().map(str::to_string);
    let mut builder = app.updater_builder();
    if let Some(url) = url {
        builder = builder.endpoints(vec![url.parse().map_err(|e: url::ParseError| e.to_string())?]).map_err(|e| e.to_string())?;
    }
    let Some(update) = builder.build().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())? else {
        return Ok(vec![Event::NotAvailable]);
    };
    let version = update.version.clone();
    report(app, Event::Available(Some(version.clone())));
    let mut received = 0u64;
    let bytes = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                if let Some(total) = total.filter(|t| *t > 0) {
                    report(app, Event::Progress(received as f64 * 100.0 / total as f64));
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    app.state::<crate::state::AppState>().updater().feed.ready = Some((update, bytes));
    Ok(vec![Event::Downloaded(Some(version))])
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
    use tauri::Emitter;
    let ids: Vec<u64> = app.state::<crate::state::AppState>().windows().all().iter().map(|w| w.id).collect();
    for id in ids {
        let _ = app.emit_to(crate::labels::ui(id), "update:state", state);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct Fake {
        script: Vec<Result<Vec<Event>, String>>,
        checks: usize,
        installs: usize,
    }

    impl Feed for Fake {
        fn check(&mut self) -> Result<Vec<Event>, String> {
            self.checks += 1;
            if self.script.is_empty() {
                Ok(Vec::new())
            } else {
                self.script.remove(0)
            }
        }

        fn install(&mut self) -> Result<(), String> {
            self.installs += 1;
            Ok(())
        }
    }

    type Log = Arc<Mutex<Vec<UpdateState>>>;

    fn setup(packaged: bool, auto_update: bool, url: Option<&str>, delay: Option<&str>, script: Vec<Result<Vec<Event>, String>>) -> (Updater<Fake>, Log) {
        let mut u = Updater::new(Fake { script, ..Fake::default() }, packaged, url, delay, auto_update);
        let log: Log = Arc::default();
        let sink = log.clone();
        u.set_notify(Box::new(move |s| sink.lock().unwrap().push(s.clone())));
        (u, log)
    }

    fn std_setup(script: Vec<Result<Vec<Event>, String>>) -> (Updater<Fake>, Log) {
        setup(true, true, None, None, script)
    }

    fn statuses(log: &Log) -> Vec<Status> {
        log.lock().unwrap().iter().map(|s| s.status).collect()
    }

    fn version(v: &str) -> Option<String> {
        Some(v.to_string())
    }

    #[test]
    fn starts_idle_and_installs_at_quit() {
        let (u, _) = std_setup(vec![]);
        assert_eq!(u.get(), UpdateState::of(Status::Idle));
        assert!(u.install_at_quit());
    }

    #[test]
    fn first_check_30_s_after_start_then_every_6_h() {
        let (mut u, _) = std_setup(vec![]);
        u.start(1000);
        assert_eq!(FIRST_CHECK_MS, 30000);
        assert_eq!(EVERY_MS, 6 * 3600 * 1000);
        assert_eq!(u.next_wakeup(), Some(1000 + 30000));
        u.start(5000);
        assert_eq!(u.next_wakeup(), Some(1000 + 30000));
        u.tick(31000);
        assert_eq!(u.feed.checks, 1);
        assert_eq!(u.next_wakeup(), Some(1000 + EVERY_MS));
        u.tick(1000 + EVERY_MS);
        assert_eq!(u.feed.checks, 2);
        assert_eq!(u.next_wakeup(), Some(1000 + 2 * EVERY_MS));
        u.tick(1000 + 2 * EVERY_MS - 1);
        assert_eq!(u.feed.checks, 2);
    }

    #[test]
    fn full_path_checking_available_downloading_ready() {
        let events = vec![
            Event::Checking,
            Event::Available(version("1.2.0")),
            Event::Progress(42.4),
            Event::Progress(100.0),
            Event::Downloaded(version("1.2.0")),
        ];
        let (mut u, log) = std_setup(vec![Ok(events)]);
        assert!(u.check(0));
        assert_eq!(
            statuses(&log),
            vec![Status::Checking, Status::Available, Status::Downloading, Status::Downloading, Status::Ready]
        );
        assert_eq!(log.lock().unwrap()[2].progress, Some(42));
        assert_eq!(u.get(), UpdateState { version: version("1.2.0"), ..UpdateState::of(Status::Ready) });
        assert_eq!(u.feed.checks, 1);
    }

    #[test]
    fn no_update_goes_back_to_idle() {
        let (mut u, log) = std_setup(vec![Ok(vec![Event::Checking, Event::NotAvailable])]);
        u.check(0);
        assert_eq!(u.get().status, Status::Idle);
        assert_eq!(statuses(&log), vec![Status::Checking, Status::Idle]);
    }

    #[test]
    fn a_silent_feed_does_not_leave_the_state_on_checking() {
        let (mut u, _) = std_setup(vec![Ok(vec![])]);
        u.check(0);
        assert_eq!(u.get().status, Status::Idle);
    }

    #[test]
    fn auto_update_false_is_disabled_without_check_or_install_at_quit() {
        let (mut u, _) = setup(true, false, None, None, vec![]);
        u.start(0);
        assert_eq!(u.get().status, Status::Disabled);
        assert!(!u.install_at_quit());
        assert!(!u.check(0));
        u.tick(FIRST_CHECK_MS);
        assert_eq!(u.feed.checks, 0);
    }

    #[test]
    fn setting_off_then_on_is_applied_at_once_by_refresh() {
        let (mut u, log) = std_setup(vec![]);
        u.start(0);
        u.refresh(false);
        assert_eq!(u.get().status, Status::Disabled);
        assert!(!u.install_at_quit());
        assert!(!u.check(0));
        u.refresh(true);
        assert_eq!(u.get().status, Status::Idle);
        assert!(u.install_at_quit());
        assert_eq!(statuses(&log), vec![Status::Disabled, Status::Idle]);
        assert_eq!(u.feed.checks, 0);
    }

    #[test]
    fn development_without_feed_is_disabled() {
        let (mut u, _) = setup(false, true, None, None, vec![]);
        u.start(0);
        assert_eq!(u.get().status, Status::Disabled);
        assert!(!u.check(0));
        assert_eq!(u.feed.checks, 0);
        assert_eq!(u.feed_url(), None);
    }

    #[test]
    fn test_feed_opens_updates_in_development() {
        let (mut u, _) = setup(false, true, Some("http://127.0.0.1:8099/updates"), None, vec![]);
        assert_eq!(u.feed_url(), Some("http://127.0.0.1:8099/updates"));
        assert!(u.check(0));
        assert_eq!(u.feed.checks, 1);
    }

    #[test]
    fn packaged_app_with_a_feed_replaces_it() {
        let (u, _) = setup(true, true, Some("https://example.org/up"), None, vec![]);
        assert_eq!(u.feed_url(), Some("https://example.org/up"));
        assert!(!u.whole_package_only());
    }

    #[test]
    fn feed_url_https_or_http_to_this_computer_only() {
        assert_eq!(valid_feed_url("https://example.org/a"), Some("https://example.org/a".into()));
        assert_eq!(valid_feed_url("http://localhost:3000/"), Some("http://localhost:3000/".into()));
        assert_eq!(valid_feed_url("http://127.0.0.1/x"), Some("http://127.0.0.1/x".into()));
        assert_eq!(valid_feed_url("http://[::1]:80/x"), Some("http://[::1]:80/x".into()));
        for bad in [
            "http://example.org/",
            "ftp://localhost/",
            "file:///c:/x",
            "javascript:1",
            "nope",
            "",
            "https://",
            "http://localhost:abc/",
            "http://user@localhost/",
            "http://localhost.evil.com/",
            "http://127.0.0.1.evil.com/",
        ] {
            assert_eq!(valid_feed_url(bad), None, "{bad}");
        }
        let (mut u, _) = setup(false, true, Some("http://example.org/"), None, vec![]);
        assert_eq!(u.feed_url(), None);
        u.start(0);
        assert_eq!(u.get().status, Status::Disabled);
    }

    #[test]
    fn delay_is_honoured_only_with_a_valid_feed() {
        let (mut with_feed, _) = setup(true, true, Some("http://localhost:1/"), Some("50"), vec![]);
        with_feed.start(0);
        assert_eq!(with_feed.next_wakeup(), Some(50));
        let (mut without, _) = setup(true, true, None, Some("50"), vec![]);
        without.start(0);
        assert_eq!(without.next_wakeup(), Some(FIRST_CHECK_MS));
        let (mut junk, _) = setup(true, true, Some("http://localhost:1/"), Some("abc"), vec![]);
        junk.start(0);
        assert_eq!(junk.next_wakeup(), Some(FIRST_CHECK_MS));
        let (mut bad_feed, _) = setup(true, true, Some("http://example.org/"), Some("50"), vec![]);
        bad_feed.start(0);
        assert_eq!(bad_feed.next_wakeup(), Some(FIRST_CHECK_MS));
    }

    #[test]
    fn whole_package_only_in_a_test_run() {
        assert!(setup(true, true, Some("http://localhost:1/"), Some("50"), vec![]).0.whole_package_only());
        assert!(!setup(true, true, Some("https://example.org/up/"), None, vec![]).0.whole_package_only());
        assert!(!std_setup(vec![]).0.whole_package_only());
    }

    #[test]
    fn never_two_checks_at_the_same_time() {
        let (mut u, _) = std_setup(vec![]);
        assert!(u.begin_check());
        assert_eq!(u.get().status, Status::Checking);
        assert!(!u.begin_check());
        assert!(!u.check(0));
        assert_eq!(u.feed.checks, 0);
        u.finish_check(Ok(vec![]), 0);
        assert_eq!(u.get().status, Status::Idle);
        assert!(u.check(0));
        assert_eq!(u.feed.checks, 1);
    }

    #[test]
    fn no_new_check_during_a_download_or_once_an_update_is_ready() {
        let (mut u, _) = std_setup(vec![Ok(vec![Event::Available(version("2.0.0")), Event::Progress(10.0)])]);
        u.check(0);
        assert_eq!(u.get().status, Status::Downloading);
        assert!(!u.check(0));
        u.event(Event::Downloaded(version("2.0.0")), 0);
        assert!(!u.check(0));
        assert_eq!(u.feed.checks, 1);
    }

    #[test]
    fn network_error_shows_a_short_message_then_goes_back_to_idle() {
        let long = format!("net::ERR_INTERNET_DISCONNECTED\n    at stack line {}", "x".repeat(300));
        let (mut u, log) = std_setup(vec![Err(long)]);
        u.check(10);
        let s = u.get();
        assert_eq!(s.status, Status::Error);
        assert_eq!(s.error.as_deref(), Some("net::ERR_INTERNET_DISCONNECTED"));
        assert_eq!(u.feed.checks, 1);
        assert_eq!(u.next_wakeup(), Some(10 + ERROR_SHOWN_MS));
        u.tick(10 + ERROR_SHOWN_MS - 1);
        assert_eq!(u.get().status, Status::Error);
        u.tick(10 + ERROR_SHOWN_MS);
        assert_eq!(u.get().status, Status::Idle);
        assert_eq!(statuses(&log), vec![Status::Checking, Status::Error, Status::Idle]);
    }

    #[test]
    fn error_messages_are_cut_to_120_characters() {
        let (mut u, _) = std_setup(vec![Err("\u{e9}".repeat(300))]);
        u.check(0);
        assert_eq!(u.get().error.map(|e| e.chars().count()), Some(120));
        let (mut empty, _) = std_setup(vec![Err(String::new())]);
        empty.check(0);
        assert_eq!(empty.get().error.as_deref(), Some("error"));
    }

    #[test]
    fn the_error_event_and_the_failed_check_report_one_error_only() {
        let (mut u, log) = std_setup(vec![Err("boom".into())]);
        u.check(0);
        u.event(Event::Error("boom".into()), 0);
        assert_eq!(statuses(&log).iter().filter(|s| **s == Status::Error).count(), 1);
        assert_eq!(u.feed.checks, 1);
    }

    #[test]
    fn an_error_during_the_download_is_reported_then_a_new_check_is_possible() {
        let events = vec![Event::Available(version("2.0.0")), Event::Progress(5.0), Event::Error("sha512 checksum mismatch".into())];
        let (mut u, _) = std_setup(vec![Ok(events)]);
        u.check(0);
        assert_eq!(u.get(), UpdateState { error: Some("sha512 checksum mismatch".into()), ..UpdateState::of(Status::Error) });
        assert!(u.check(0));
        assert_eq!(u.feed.checks, 2);
    }

    #[test]
    fn the_error_timer_does_not_overwrite_a_newer_state() {
        let (mut u, _) = std_setup(vec![Err("boom".into()), Ok(vec![Event::Available(version("2.0.0"))])]);
        u.check(0);
        u.event(Event::NotAvailable, 5);
        assert!(u.check(6));
        assert_eq!(u.get().status, Status::Available);
        u.tick(ERROR_SHOWN_MS);
        assert_eq!(u.get().status, Status::Available);
    }

    #[test]
    fn the_error_ends_as_disabled_when_the_setting_was_turned_off_meanwhile() {
        let (mut u, _) = std_setup(vec![Err("boom".into())]);
        u.check(0);
        u.refresh(false);
        assert_eq!(u.get().status, Status::Disabled);
        u.tick(ERROR_SHOWN_MS);
        assert_eq!(u.get().status, Status::Disabled);
    }

    #[test]
    fn install_now_only_when_ready_and_enabled() {
        let (mut u, _) = std_setup(vec![Ok(vec![Event::Available(version("2.0.0")), Event::Downloaded(version("2.0.0"))])]);
        assert!(!u.install_now());
        u.check(0);
        assert!(u.install_now());
        assert_eq!(u.feed.installs, 1);
    }

    #[test]
    fn install_now_is_refused_once_the_setting_is_turned_off() {
        let (mut u, _) = std_setup(vec![Ok(vec![Event::Downloaded(version("2.0.0"))])]);
        u.check(0);
        u.refresh(false);
        assert!(!u.install_now());
        assert_eq!(u.feed.installs, 0);
    }

    #[test]
    fn install_now_is_refused_in_every_other_state() {
        for status in [Status::Idle, Status::Checking, Status::Available, Status::Downloading, Status::Error, Status::Disabled] {
            let (mut u, _) = std_setup(vec![]);
            u.state = UpdateState::of(status);
            assert!(!u.install_now(), "{status:?}");
        }
    }

    #[test]
    fn identical_states_are_pushed_once_and_progress_is_clamped() {
        let events = vec![Event::Progress(3.2), Event::Progress(3.4), Event::Progress(250.0), Event::Progress(-4.0)];
        let (mut u, log) = std_setup(vec![Ok(events)]);
        u.check(0);
        let seen: Vec<Option<u8>> = log.lock().unwrap().iter().map(|s| s.progress).collect();
        assert_eq!(seen, vec![None, Some(3), Some(100), Some(0)]);
    }

    #[test]
    fn dispose_cancels_every_timer() {
        let (mut u, _) = std_setup(vec![Err("boom".into())]);
        u.start(0);
        u.check(0);
        u.dispose();
        assert_eq!(u.next_wakeup(), None);
        u.tick(EVERY_MS * 3);
        assert_eq!(u.feed.checks, 1);
    }

    #[test]
    fn no_release_published_is_up_to_date_never_an_error() {
        for message in ["Cannot find channel \"latest.yml\" update info: Error: 404", "HttpError: 404 Not Found", "status 404", "no release found"] {
            for result in [Err(message.to_string()), Ok(vec![Event::Error(message.to_string())])] {
                let (mut u, log) = std_setup(vec![result]);
                u.check(0);
                assert_eq!(u.get().status, Status::Idle, "{message}");
                assert!(!statuses(&log).contains(&Status::Error));
            }
        }
        let (mut off, _) = setup(true, false, None, None, vec![]);
        off.event(Event::Error("404".into()), 0);
        assert_eq!(off.get().status, Status::Disabled);
    }

    #[test]
    fn the_plugin_message_for_a_missing_release_is_up_to_date() {
        let (mut u, _log) = std_setup(vec![Err("Could not fetch a valid release JSON from the remote".into())]);
        u.check(0);
        assert_eq!(u.get().status, Status::Idle);
    }

    #[test]
    fn a_number_containing_404_is_not_a_missing_release() {
        for message in ["port 14040 refused", "error 4041", "id_404x"] {
            assert!(!is_no_release(message), "{message}");
        }
    }

    #[test]
    fn serialization_matches_the_event_contract() {
        let idle = serde_json::to_value(UpdateState::of(Status::Idle)).unwrap();
        assert_eq!(idle, serde_json::json!({ "status": "idle" }));
        let downloading = UpdateState { progress: Some(42), version: version("1.2.0"), ..UpdateState::of(Status::Downloading) };
        assert_eq!(serde_json::to_value(downloading).unwrap(), serde_json::json!({ "status": "downloading", "progress": 42, "version": "1.2.0" }));
        let error = UpdateState { error: Some("boom".into()), ..UpdateState::of(Status::Error) };
        assert_eq!(serde_json::to_value(error).unwrap(), serde_json::json!({ "status": "error", "error": "boom" }));
    }
}
