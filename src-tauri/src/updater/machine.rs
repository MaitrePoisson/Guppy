// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::config::{Config, ERROR_SHOWN_MS, EVERY_MS};
use super::failure::Failure;
use serde::Serialize;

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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<&'static str>,
}

impl UpdateState {
    pub(crate) fn of(status: Status) -> Self {
        Self { status, progress: None, version: None, error: None, kind: None }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    Available(Option<String>),
    NotAvailable,
    Progress(f64),
    Downloaded(Option<String>),
}

pub trait Feed {
    fn start_check(&mut self, run: u64);
    fn cancel(&mut self);
    fn install(&mut self) -> Result<(), Failure>;
}

type Notify = Box<dyn FnMut(&UpdateState) + Send>;

pub struct Updater<F: Feed> {
    pub feed: F,
    config: Config,
    state: UpdateState,
    first_at: Option<u64>,
    loop_at: Option<u64>,
    error_until: Option<u64>,
    run: u64,
    started: bool,
    notify: Option<Notify>,
}

impl<F: Feed> Updater<F> {
    pub fn new(feed: F, config: Config) -> Self {
        Self { feed, config, state: UpdateState::of(Status::Idle), first_at: None, loop_at: None, error_until: None, run: 0, started: false, notify: None }
    }

    pub fn set_notify(&mut self, notify: Notify) {
        self.notify = Some(notify);
    }

    pub fn get(&self) -> UpdateState {
        self.state.clone()
    }

    pub fn feed_url(&self) -> Option<&str> {
        self.config.feed_url.as_deref()
    }

    pub fn enabled(&self) -> bool {
        self.config.available() && self.config.auto_update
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

    fn in_flight(&self) -> bool {
        matches!(self.state.status, Status::Checking | Status::Available | Status::Downloading)
    }

    pub fn is_current(&self, run: u64) -> bool {
        run == self.run && self.in_flight()
    }

    fn busy(&self) -> bool {
        matches!(self.state.status, Status::Checking | Status::Available | Status::Downloading | Status::Ready)
    }

    pub fn event(&mut self, event: Event) {
        match event {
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
        }
    }

    fn fail(&mut self, failure: Failure, now: u64) {
        if failure == Failure::NoRelease {
            let status = self.rest();
            self.set(UpdateState::of(status));
            return;
        }
        if self.state.status == Status::Error {
            return;
        }
        self.set(UpdateState { error: Some(failure.detail()), kind: Some(failure.kind()), ..UpdateState::of(Status::Error) });
        self.error_until = Some(now + ERROR_SHOWN_MS);
    }

    pub fn begin_check(&mut self) -> bool {
        if !self.enabled() || self.busy() {
            return false;
        }
        self.run += 1;
        self.set(UpdateState::of(Status::Checking));
        true
    }

    pub fn finish_check(&mut self, result: Result<Vec<Event>, Failure>, now: u64) {
        match result {
            Ok(events) => {
                for event in events {
                    self.event(event);
                }
                if self.state.status == Status::Checking {
                    self.set(UpdateState::of(Status::Idle));
                }
            }
            Err(failure) => self.fail(failure, now),
        }
    }

    pub fn event_of(&mut self, run: u64, event: Event) {
        if self.is_current(run) {
            self.event(event);
        }
    }

    pub fn finish_run(&mut self, run: u64, result: Result<Vec<Event>, Failure>, now: u64) {
        if self.is_current(run) {
            self.finish_check(result, now);
        }
    }

    pub fn check(&mut self) -> bool {
        if !self.begin_check() {
            return false;
        }
        self.feed.start_check(self.run);
        true
    }

    pub fn refresh(&mut self, auto_update: bool) {
        self.config.auto_update = auto_update;
        let rest = self.rest();
        if rest == Status::Disabled {
            if self.state.status != Status::Disabled {
                if self.busy() {
                    self.run += 1;
                    self.feed.cancel();
                }
                self.set(UpdateState::of(Status::Disabled));
            }
        } else if self.state.status == Status::Disabled {
            self.set(UpdateState::of(Status::Idle));
            if self.started {
                self.first_at = Some(0);
            }
        }
    }

    pub fn start(&mut self, now: u64) {
        if self.started {
            return;
        }
        self.started = true;
        self.refresh(self.config.auto_update);
        self.first_at = Some(now + self.config.first_delay_ms);
        self.loop_at = Some(now + EVERY_MS);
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
            self.check();
        }
        if self.loop_at.is_some_and(|t| t <= now) {
            self.loop_at = Some(now + EVERY_MS);
            self.check();
        }
    }

    pub fn install_now(&mut self) -> bool {
        if self.state.status != Status::Ready || !self.enabled() {
            return false;
        }
        match self.feed.install() {
            Ok(()) => true,
            Err(failure) => {
                self.fail(failure, super::now_ms());
                false
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::updater::config::FIRST_CHECK_MS;
    use std::sync::{Arc, Mutex};

    type Outcome = Result<Vec<Event>, Failure>;

    #[derive(Default)]
    struct Fake {
        checks: usize,
        installs: usize,
        cancels: usize,
        last_run: u64,
    }

    impl Feed for Fake {
        fn start_check(&mut self, run: u64) {
            self.checks += 1;
            self.last_run = run;
        }

        fn cancel(&mut self) {
            self.cancels += 1;
        }

        fn install(&mut self) -> Result<(), Failure> {
            self.installs += 1;
            Ok(())
        }
    }

    type Log = Arc<Mutex<Vec<UpdateState>>>;

    fn setup(config: Config) -> (Updater<Fake>, Log) {
        let mut u = Updater::new(Fake::default(), config);
        let log: Log = Arc::default();
        let sink = log.clone();
        u.set_notify(Box::new(move |s| sink.lock().unwrap().push(s.clone())));
        (u, log)
    }

    fn std_setup() -> (Updater<Fake>, Log) {
        setup(Config::resolve(true, None, None, true))
    }

    fn run_at(u: &mut Updater<Fake>, now: u64, outcome: Outcome) {
        assert!(u.check());
        u.finish_check(outcome, now);
    }

    fn run(u: &mut Updater<Fake>, outcome: Outcome) {
        run_at(u, 0, outcome);
    }

    fn next_wakeup(u: &Updater<Fake>) -> Option<u64> {
        [u.first_at, u.loop_at, u.error_until].into_iter().flatten().min()
    }

    fn statuses(log: &Log) -> Vec<Status> {
        log.lock().unwrap().iter().map(|s| s.status).collect()
    }

    fn boom() -> Failure {
        Failure::Other("boom".into())
    }

    fn version(v: &str) -> Option<String> {
        Some(v.to_string())
    }

    #[test]
    fn starts_idle_and_enabled() {
        let (u, _) = std_setup();
        assert_eq!(u.get(), UpdateState::of(Status::Idle));
        assert!(u.enabled());
    }

    #[test]
    fn first_check_30_s_after_start_then_every_6_h() {
        let (mut u, _) = std_setup();
        u.start(1000);
        assert_eq!(next_wakeup(&u), Some(1000 + FIRST_CHECK_MS));
        u.start(5000);
        assert_eq!(next_wakeup(&u), Some(1000 + FIRST_CHECK_MS));
        u.tick(31000);
        assert_eq!(u.feed.checks, 1);
        assert_eq!(next_wakeup(&u), Some(1000 + EVERY_MS));
        u.finish_check(Ok(vec![]), 31000);
        u.tick(1000 + EVERY_MS);
        assert_eq!(u.feed.checks, 2);
        assert_eq!(next_wakeup(&u), Some(1000 + 2 * EVERY_MS));
        u.finish_check(Ok(vec![]), 1000 + EVERY_MS);
        u.tick(1000 + 2 * EVERY_MS - 1);
        assert_eq!(u.feed.checks, 2);
    }

    #[test]
    fn the_first_check_waits_for_the_configured_delay() {
        let (mut u, _) = setup(Config::resolve(true, Some("http://localhost:1/"), Some("50"), true));
        u.start(0);
        assert_eq!(next_wakeup(&u), Some(50));
    }

    #[test]
    fn a_check_stays_on_checking_until_its_result_comes_back() {
        let (mut u, log) = std_setup();
        assert!(u.check());
        assert_eq!(u.get().status, Status::Checking);
        assert_eq!(u.feed.checks, 1);
        u.finish_check(Ok(vec![Event::NotAvailable]), 0);
        assert_eq!(statuses(&log), vec![Status::Checking, Status::Idle]);
    }

    #[test]
    fn full_path_checking_available_downloading_ready() {
        let events = vec![Event::Available(version("1.2.0")), Event::Progress(42.4), Event::Progress(100.0), Event::Downloaded(version("1.2.0"))];
        let (mut u, log) = std_setup();
        run(&mut u, Ok(events));
        assert_eq!(statuses(&log), vec![Status::Checking, Status::Available, Status::Downloading, Status::Downloading, Status::Ready]);
        assert_eq!(log.lock().unwrap()[2].progress, Some(42));
        assert_eq!(u.get(), UpdateState { version: version("1.2.0"), ..UpdateState::of(Status::Ready) });
        assert_eq!(u.feed.checks, 1);
    }

    #[test]
    fn no_update_goes_back_to_idle() {
        let (mut u, log) = std_setup();
        run(&mut u, Ok(vec![Event::NotAvailable]));
        assert_eq!(u.get().status, Status::Idle);
        assert_eq!(statuses(&log), vec![Status::Checking, Status::Idle]);
    }

    #[test]
    fn a_silent_feed_does_not_leave_the_state_on_checking() {
        let (mut u, _) = std_setup();
        run(&mut u, Ok(vec![]));
        assert_eq!(u.get().status, Status::Idle);
    }

    #[test]
    fn auto_update_false_is_disabled_without_check_or_install() {
        let (mut u, _) = setup(Config::resolve(true, None, None, false));
        u.start(0);
        assert_eq!(u.get().status, Status::Disabled);
        assert!(!u.enabled());
        assert!(!u.check());
        u.tick(FIRST_CHECK_MS);
        assert_eq!(u.feed.checks, 0);
    }

    #[test]
    fn setting_off_then_on_is_applied_at_once_by_refresh() {
        let (mut u, log) = std_setup();
        u.start(0);
        u.refresh(false);
        assert_eq!(u.get().status, Status::Disabled);
        assert!(!u.enabled());
        assert!(!u.check());
        u.refresh(true);
        assert_eq!(u.get().status, Status::Idle);
        assert!(u.enabled());
        assert_eq!(statuses(&log), vec![Status::Disabled, Status::Idle]);
        assert_eq!(u.feed.checks, 0);
    }

    fn downloading(u: &mut Updater<Fake>) -> u64 {
        assert!(u.check());
        let run = u.feed.last_run;
        u.event_of(run, Event::Available(version("2.0.0")));
        u.event_of(run, Event::Progress(10.0));
        assert_eq!(u.get().status, Status::Downloading);
        run
    }

    #[test]
    fn turning_the_setting_off_during_a_download_abandons_the_run() {
        let (mut u, _) = std_setup();
        let run = downloading(&mut u);
        u.refresh(false);
        assert_eq!((u.get(), u.feed.cancels), (UpdateState::of(Status::Disabled), 1));
        u.event_of(run, Event::Progress(80.0));
        u.event_of(run, Event::Downloaded(version("2.0.0")));
        u.finish_run(run, Ok(vec![Event::Downloaded(version("2.0.0"))]), 0);
        u.finish_run(run, Err(boom()), 0);
        assert_eq!(u.get(), UpdateState::of(Status::Disabled));
    }

    #[test]
    fn turning_the_setting_off_during_a_check_or_with_an_update_ready_abandons_the_run() {
        let (mut u, _) = std_setup();
        assert!(u.check());
        let run = u.feed.last_run;
        u.refresh(false);
        u.finish_run(run, Err(boom()), 0);
        assert_eq!((u.get().status, u.feed.cancels), (Status::Disabled, 1));
        u.refresh(true);
        assert!(u.check());
        let run = u.feed.last_run;
        u.finish_run(run, Ok(vec![Event::Downloaded(version("2.0.0"))]), 0);
        assert_eq!(u.get().status, Status::Ready);
        u.refresh(false);
        assert_eq!((u.get().status, u.feed.cancels), (Status::Disabled, 2));
        u.refresh(true);
        u.refresh(false);
        assert_eq!(u.feed.cancels, 2);
    }

    #[test]
    fn a_result_of_an_older_run_never_touches_the_new_run() {
        let (mut u, _) = std_setup();
        let old = downloading(&mut u);
        u.refresh(false);
        u.refresh(true);
        assert!(u.check());
        let new = u.feed.last_run;
        assert_ne!(old, new);
        u.event_of(old, Event::Downloaded(version("1.0.0")));
        u.finish_run(old, Err(boom()), 0);
        assert_eq!(u.get().status, Status::Checking);
        u.finish_run(new, Ok(vec![Event::NotAvailable]), 0);
        assert_eq!(u.get().status, Status::Idle);
        u.finish_run(new, Err(boom()), 0);
        assert_eq!(u.get().status, Status::Idle);
    }

    #[test]
    fn turning_the_setting_back_on_checks_again_at_the_next_tick() {
        let (mut u, _) = std_setup();
        u.start(0);
        u.refresh(false);
        u.refresh(true);
        u.tick(1);
        assert_eq!(u.feed.checks, 1);
        assert_eq!(u.get().status, Status::Checking);
        assert_eq!(next_wakeup(&u), Some(EVERY_MS));
    }

    #[test]
    fn development_without_feed_is_disabled() {
        let (mut u, _) = setup(Config::resolve(false, None, None, true));
        u.start(0);
        assert_eq!(u.get().status, Status::Disabled);
        assert!(!u.check());
        assert_eq!(u.feed.checks, 0);
        assert_eq!(u.feed_url(), None);
    }

    #[test]
    fn test_feed_opens_updates_in_development() {
        let (mut u, _) = setup(Config::resolve(false, Some("http://127.0.0.1:8099/updates"), None, true));
        assert_eq!(u.feed_url(), Some("http://127.0.0.1:8099/updates"));
        assert!(u.check());
        assert_eq!(u.feed.checks, 1);
    }

    #[test]
    fn packaged_app_with_a_feed_replaces_it() {
        let (u, _) = setup(Config::resolve(true, Some("https://example.org/up"), None, true));
        assert_eq!(u.feed_url(), Some("https://example.org/up"));
    }

    #[test]
    fn an_invalid_feed_url_is_ignored() {
        let (mut u, _) = setup(Config::resolve(false, Some("http://example.org/"), None, true));
        assert_eq!(u.feed_url(), None);
        u.start(0);
        assert_eq!(u.get().status, Status::Disabled);
    }

    #[test]
    fn never_two_checks_at_the_same_time() {
        let (mut u, _) = std_setup();
        assert!(u.begin_check());
        assert_eq!(u.get().status, Status::Checking);
        assert!(!u.begin_check());
        assert!(!u.check());
        assert_eq!(u.feed.checks, 0);
        u.finish_check(Ok(vec![]), 0);
        assert_eq!(u.get().status, Status::Idle);
        assert!(u.check());
        assert_eq!(u.feed.checks, 1);
    }

    #[test]
    fn no_new_check_during_a_download_or_once_an_update_is_ready() {
        let (mut u, _) = std_setup();
        assert!(u.check());
        u.event(Event::Available(version("2.0.0")));
        u.event(Event::Progress(10.0));
        assert_eq!(u.get().status, Status::Downloading);
        assert!(!u.check());
        u.event(Event::Downloaded(version("2.0.0")));
        assert!(!u.check());
        assert_eq!(u.feed.checks, 1);
    }

    #[test]
    fn a_failure_shows_a_short_message_and_its_kind_then_goes_back_to_idle() {
        let (mut u, log) = std_setup();
        run_at(&mut u, 10, Err(Failure::Offline));
        let s = u.get();
        assert_eq!(s.status, Status::Error);
        assert_eq!((s.error.as_deref(), s.kind), (Some("offline"), Some("offline")));
        assert_eq!(u.feed.checks, 1);
        assert_eq!(next_wakeup(&u), Some(10 + ERROR_SHOWN_MS));
        u.tick(10 + ERROR_SHOWN_MS - 1);
        assert_eq!(u.get().status, Status::Error);
        u.tick(10 + ERROR_SHOWN_MS);
        assert_eq!(u.get().status, Status::Idle);
        assert_eq!(statuses(&log), vec![Status::Checking, Status::Error, Status::Idle]);
    }

    #[test]
    fn a_second_failure_while_the_error_is_shown_is_ignored() {
        let (mut u, log) = std_setup();
        run(&mut u, Err(boom()));
        u.finish_check(Err(boom()), 0);
        assert_eq!(statuses(&log).iter().filter(|s| **s == Status::Error).count(), 1);
        assert_eq!(u.feed.checks, 1);
    }

    #[test]
    fn a_failure_during_the_download_is_reported_then_a_new_check_is_possible() {
        let (mut u, _) = std_setup();
        assert!(u.check());
        u.event(Event::Available(version("2.0.0")));
        u.event(Event::Progress(5.0));
        u.finish_check(Err(Failure::Signature), 0);
        assert_eq!(u.get(), UpdateState { error: Some("invalid signature".into()), kind: Some("signature"), ..UpdateState::of(Status::Error) });
        assert!(u.check());
        assert_eq!(u.feed.checks, 2);
    }

    #[test]
    fn the_error_timer_does_not_overwrite_a_newer_state() {
        let (mut u, _) = std_setup();
        run(&mut u, Err(boom()));
        u.event(Event::NotAvailable);
        assert!(u.check());
        u.finish_check(Ok(vec![Event::Available(version("2.0.0"))]), 6);
        assert_eq!(u.get().status, Status::Available);
        u.tick(ERROR_SHOWN_MS);
        assert_eq!(u.get().status, Status::Available);
    }

    #[test]
    fn the_error_ends_as_disabled_when_the_setting_was_turned_off_meanwhile() {
        let (mut u, _) = std_setup();
        run(&mut u, Err(boom()));
        u.refresh(false);
        assert_eq!(u.get().status, Status::Disabled);
        u.tick(ERROR_SHOWN_MS);
        assert_eq!(u.get().status, Status::Disabled);
    }

    #[test]
    fn install_now_only_when_ready_and_enabled() {
        let (mut u, _) = std_setup();
        assert!(!u.install_now());
        run(&mut u, Ok(vec![Event::Available(version("2.0.0")), Event::Downloaded(version("2.0.0"))]));
        assert!(u.install_now());
        assert_eq!(u.feed.installs, 1);
    }

    #[test]
    fn install_now_is_refused_once_the_setting_is_turned_off() {
        let (mut u, _) = std_setup();
        run(&mut u, Ok(vec![Event::Downloaded(version("2.0.0"))]));
        u.refresh(false);
        assert!(!u.install_now());
        assert_eq!(u.feed.installs, 0);
    }

    #[test]
    fn install_now_is_refused_in_every_other_state() {
        for status in [Status::Idle, Status::Checking, Status::Available, Status::Downloading, Status::Error, Status::Disabled] {
            let (mut u, _) = std_setup();
            u.state = UpdateState::of(status);
            assert!(!u.install_now(), "{status:?}");
        }
    }

    #[test]
    fn identical_states_are_pushed_once_and_progress_is_clamped() {
        let events = vec![Event::Progress(3.2), Event::Progress(3.4), Event::Progress(250.0), Event::Progress(-4.0)];
        let (mut u, log) = std_setup();
        run(&mut u, Ok(events));
        let seen: Vec<Option<u8>> = log.lock().unwrap().iter().map(|s| s.progress).collect();
        assert_eq!(seen, vec![None, Some(3), Some(100), Some(0)]);
    }

    #[test]
    fn no_release_published_is_up_to_date_never_an_error() {
        let (mut u, log) = std_setup();
        run(&mut u, Err(Failure::NoRelease));
        assert_eq!(u.get(), UpdateState::of(Status::Idle));
        assert!(!statuses(&log).contains(&Status::Error));
        let (mut off, _) = setup(Config::resolve(true, None, None, false));
        off.finish_check(Err(Failure::NoRelease), 0);
        assert_eq!(off.get().status, Status::Disabled);
    }

    #[test]
    fn serialization_matches_the_event_contract() {
        let idle = serde_json::to_value(UpdateState::of(Status::Idle)).unwrap();
        assert_eq!(idle, serde_json::json!({ "status": "idle" }));
        let downloading = UpdateState { progress: Some(42), version: version("1.2.0"), ..UpdateState::of(Status::Downloading) };
        assert_eq!(serde_json::to_value(downloading).unwrap(), serde_json::json!({ "status": "downloading", "progress": 42, "version": "1.2.0" }));
        let error = UpdateState { error: Some("boom".into()), kind: Some("other"), ..UpdateState::of(Status::Error) };
        assert_eq!(serde_json::to_value(error).unwrap(), serde_json::json!({ "status": "error", "error": "boom", "kind": "other" }));
    }
}
