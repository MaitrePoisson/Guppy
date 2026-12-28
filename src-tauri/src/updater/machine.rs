// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::config::{Config, ERROR_SHOWN_MS, EVERY_MS, GUARD_MARGIN_MS, RETRIES, RETRY_MS};
use super::failure::Failure;
use super::model::{Event, Feed, Status, UpdateState};
use std::time::Duration;

type Notify = Box<dyn FnMut(&UpdateState) + Send>;

pub struct Updater<F: Feed> {
    pub feed: F,
    config: Config,
    state: UpdateState,
    first_at: Option<u64>,
    loop_at: Option<u64>,
    error_until: Option<u64>,
    retry_at: Option<u64>,
    retries: u32,
    run: u64,
    manual: bool,
    phase_at: u64,
    clock: u64,
    checked_at: Option<u64>,
    started: bool,
    wanted: bool,
    downloaded: bool,
    notify: Option<Notify>,
}

impl<F: Feed> Updater<F> {
    pub fn new(feed: F, config: Config) -> Self {
        Self { feed, config, state: UpdateState::of(Status::Idle), first_at: None, loop_at: None, error_until: None, retry_at: None, retries: 0, run: 0, manual: true, phase_at: 0, clock: 0, checked_at: None, started: false, wanted: false, downloaded: false, notify: None }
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

    pub fn timeouts(&self) -> (Duration, Duration) {
        (self.config.check_timeout(), self.config.download_timeout())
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

    fn set(&mut self, mut next: UpdateState) {
        next.checked_at = self.checked_at;
        if self.state == next {
            return;
        }
        self.state = next;
        self.manual |= !self.in_flight();
        if let Some(notify) = self.notify.as_mut() {
            notify(&self.state);
        }
    }

    fn in_flight(&self) -> bool {
        matches!(self.state.status, Status::Checking | Status::Downloading)
    }

    pub fn is_current(&self, run: u64) -> bool {
        run == self.run && self.in_flight()
    }

    fn busy(&self) -> bool {
        matches!(self.state.status, Status::Checking | Status::Available | Status::Downloading | Status::Ready | Status::Installing)
    }

    pub fn event(&mut self, event: Event) {
        match event {
            Event::Available(version) => {
                self.checked_at = Some(super::wall_ms());
                self.phase_at = self.clock;
                self.set(UpdateState { version, ..UpdateState::of(Status::Available) });
            }
            Event::NotAvailable => {
                self.checked_at = Some(super::wall_ms());
                self.set(UpdateState::of(Status::Idle));
            }
            Event::Progress(percent) => {
                let progress = percent.clamp(0.0, 100.0).round() as u8;
                let version = self.state.version.clone();
                self.set(UpdateState { progress: Some(progress), version, ..UpdateState::of(Status::Downloading) });
            }
            Event::Downloaded(version) => {
                let version = version.or_else(|| self.state.version.clone());
                self.downloaded = true;
                self.set(UpdateState { version, ..UpdateState::of(Status::Ready) });
                if std::mem::take(&mut self.wanted) {
                    self.install_now();
                }
            }
        }
    }

    fn fail(&mut self, failure: Failure, now: u64, background: bool) {
        let version = if self.state.status == Status::Downloading { self.state.version.clone() } else { None };
        self.wanted = false;
        if failure == Failure::NoRelease && version.is_none() {
            self.retries = 0;
            self.checked_at = Some(super::wall_ms());
            let status = self.rest();
            self.set(UpdateState::of(status));
            return;
        }
        if self.state.status == Status::Error {
            return;
        }
        if background && failure.is_quiet() {
            let status = self.rest();
            self.set(UpdateState::of(status));
            if self.retries < RETRIES {
                self.retries += 1;
                self.retry_at = Some(now + RETRY_MS);
            }
            return;
        }
        self.show_error(failure, now, version);
    }

    fn show_error(&mut self, failure: Failure, now: u64, version: Option<String>) {
        self.set(UpdateState { error: Some(failure.detail()), kind: Some(failure.kind()), version, ..UpdateState::of(Status::Error) });
        self.error_until = Some(now + ERROR_SHOWN_MS);
    }

    #[cfg(any(test, feature = "e2e"))]
    pub fn begin_check(&mut self) -> bool {
        self.begin(true)
    }

    fn begin(&mut self, manual: bool) -> bool {
        if !self.enabled() || self.busy() {
            return false;
        }
        self.run += 1;
        self.manual = manual;
        self.wanted = false;
        self.downloaded = false;
        self.phase_at = self.clock;
        self.set(UpdateState::of(Status::Checking));
        true
    }

    pub fn finish_check(&mut self, result: Result<Vec<Event>, Failure>, now: u64) {
        let background = !std::mem::replace(&mut self.manual, true);
        match result {
            Ok(events) => {
                self.retries = 0;
                self.retry_at = None;
                for event in events {
                    self.event(event);
                }
                if self.state.status == Status::Checking {
                    self.set(UpdateState::of(Status::Idle));
                }
            }
            Err(failure) => self.fail(failure, now, background),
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
        self.launch(true)
    }

    fn launch(&mut self, manual: bool) -> bool {
        if !manual && self.state.status == Status::Error {
            self.retry_at = self.error_until;
            return false;
        }
        if !self.begin(manual) {
            return false;
        }
        self.feed.start_check(self.run);
        true
    }

    fn overdue(&self, now: u64) -> bool {
        let limit = match self.state.status {
            Status::Checking => self.config.check_timeout_ms,
            Status::Downloading => self.config.download_timeout_ms,
            _ => return false,
        };
        now.saturating_sub(self.phase_at) > limit + GUARD_MARGIN_MS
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
        self.clock = now;
        self.first_at = Some(now + self.config.first_delay_ms);
        self.loop_at = Some(now + EVERY_MS);
    }

    pub fn tick(&mut self, now: u64) {
        self.clock = now;
        if self.overdue(now) {
            self.run += 1;
            self.feed.cancel();
            self.finish_check(Err(Failure::Timeout), now);
        }
        if self.error_until.is_some_and(|t| t <= now) {
            self.error_until = None;
            if self.state.status == Status::Error {
                let next = match self.state.version.clone() {
                    Some(version) if self.enabled() => UpdateState { version: Some(version), ..UpdateState::of(if self.downloaded { Status::Ready } else { Status::Available }) },
                    _ => UpdateState::of(self.rest()),
                };
                self.set(next);
            }
        }
        if self.first_at.is_some_and(|t| t <= now) {
            self.first_at = None;
            self.launch(false);
        }
        if self.retry_at.is_some_and(|t| t <= now) {
            self.retry_at = None;
            self.launch(false);
        }
        if self.loop_at.is_some_and(|t| t <= now) {
            self.loop_at = Some(now + EVERY_MS);
            self.launch(false);
        }
    }

    pub fn install_now(&mut self) -> bool {
        if !matches!(self.state.status, Status::Available | Status::Ready) || !self.enabled() {
            return false;
        }
        let version = self.state.version.clone();
        if self.state.status == Status::Available {
            self.wanted = true;
            self.manual = true;
            self.phase_at = self.clock;
            self.set(UpdateState { progress: Some(0), version, ..UpdateState::of(Status::Downloading) });
            self.feed.download(self.run);
            return true;
        }
        self.set(UpdateState { version: version.clone(), ..UpdateState::of(Status::Installing) });
        match self.feed.install() {
            Ok(()) => true,
            Err(failure) => {
                self.show_error(failure, self.clock, version);
                false
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::updater::config::{RETRIES, RETRY_MS, CHECK_TIMEOUT_MS, DOWNLOAD_TIMEOUT_MS, FIRST_CHECK_MS};
    use std::sync::{Arc, Mutex};

    type Outcome = Result<Vec<Event>, Failure>;

    #[derive(Default)]
    struct Fake {
        checks: usize,
        installs: usize,
        downloads: usize,
        install_fails: bool,
        cancels: usize,
        last_run: u64,
    }

    impl Feed for Fake {
        fn start_check(&mut self, run: u64) {
            self.checks += 1;
            self.last_run = run;
        }

        fn download(&mut self, run: u64) {
            self.downloads += 1;
            self.last_run = run;
        }

        fn cancel(&mut self) {
            self.cancels += 1;
        }

        fn install(&mut self) -> Result<(), Failure> {
            self.installs += 1;
            if self.install_fails {
                return Err(Failure::Install("installer refused".into()));
            }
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
        [u.first_at, u.loop_at, u.error_until, u.retry_at].into_iter().flatten().min()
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
        assert_eq!(u.get(), UpdateState { version: version("1.2.0"), checked_at: u.get().checked_at, ..UpdateState::of(Status::Ready) });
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
        u.finish_run(run, Ok(vec![Event::Available(version("2.0.0"))]), 0);
        assert!(u.install_now());
        u.event_of(run, Event::Progress(10.0));
        assert_eq!(u.get().status, Status::Downloading);
        run
    }

    #[test]
    fn turning_the_setting_off_during_a_download_abandons_the_run() {
        let (mut u, _) = std_setup();
        let run = downloading(&mut u);
        u.refresh(false);
        assert_eq!((u.get(), u.feed.cancels), (UpdateState { checked_at: u.get().checked_at, ..UpdateState::of(Status::Disabled) }, 1));
        u.event_of(run, Event::Progress(80.0));
        u.event_of(run, Event::Downloaded(version("2.0.0")));
        u.finish_run(run, Ok(vec![Event::Downloaded(version("2.0.0"))]), 0);
        u.finish_run(run, Err(boom()), 0);
        assert_eq!(u.get().status, Status::Disabled);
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
    fn a_scheduled_check_waits_for_the_error_to_leave_the_screen() {
        let (mut u, log) = std_setup();
        run_at(&mut u, 10, Err(Failure::Offline));
        u.loop_at = Some(20);
        u.tick(20);
        assert_eq!((u.get().status, u.feed.checks), (Status::Error, 1));
        u.tick(10 + ERROR_SHOWN_MS);
        assert_eq!((u.get().status, u.feed.checks), (Status::Checking, 2));
        assert_eq!(statuses(&log), vec![Status::Checking, Status::Error, Status::Idle, Status::Checking]);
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
        assert_eq!(u.get(), UpdateState { version: version("2.0.0"), error: Some("invalid signature".into()), kind: Some("signature"), checked_at: u.get().checked_at, ..UpdateState::of(Status::Error) });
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
    fn nothing_is_downloaded_until_the_user_asks_then_it_installs() {
        let (mut u, _) = std_setup();
        run(&mut u, Ok(vec![Event::Available(version("2.0.0"))]));
        u.tick(EVERY_MS * 2);
        assert_eq!((u.get().status, u.feed.downloads), (Status::Available, 0));
        assert!(u.install_now());
        assert!(!u.install_now());
        assert_eq!((u.get().status, u.feed.downloads, u.feed.installs), (Status::Downloading, 1, 0));
        let run = u.feed.last_run;
        u.finish_run(run, Ok(vec![Event::Downloaded(version("2.0.0"))]), 0);
        assert_eq!((u.get().status, u.feed.installs), (Status::Installing, 1));
    }

    #[test]
    fn a_failed_download_goes_back_to_available_and_can_be_retried() {
        let (mut u, _) = std_setup();
        let run = downloading(&mut u);
        u.finish_run(run, Err(Failure::Interrupted), 0);
        assert_eq!(u.get().status, Status::Error);
        u.tick(ERROR_SHOWN_MS);
        assert_eq!((u.get().status, u.get().version), (Status::Available, version("2.0.0")));
        assert!(u.install_now());
        assert_eq!(u.feed.downloads, 2);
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
    fn install_now_goes_to_installing_and_a_second_call_is_refused_without_error() {
        let (mut u, log) = std_setup();
        run(&mut u, Ok(vec![Event::Downloaded(version("2.0.0"))]));
        assert!(u.install_now());
        assert_eq!(u.get(), UpdateState { version: version("2.0.0"), ..UpdateState::of(Status::Installing) });
        assert!(!u.install_now());
        assert_eq!(u.feed.installs, 1);
        assert_eq!(u.get().status, Status::Installing);
        assert_eq!(statuses(&log).last(), Some(&Status::Installing));
        assert!(!u.check());
    }

    #[test]
    fn a_failed_install_shows_an_install_error_then_returns_to_ready_and_can_be_retried() {
        let (mut u, _) = std_setup();
        run(&mut u, Ok(vec![Event::Downloaded(version("2.0.0"))]));
        u.feed.install_fails = true;
        assert!(!u.install_now());
        let shown = u.get();
        assert_eq!((shown.status, shown.kind, shown.version), (Status::Error, Some("install"), version("2.0.0")));
        u.tick(ERROR_SHOWN_MS - 1);
        assert_eq!(u.get().status, Status::Error);
        u.tick(ERROR_SHOWN_MS);
        assert_eq!(u.get(), UpdateState { version: version("2.0.0"), ..UpdateState::of(Status::Ready) });
        u.feed.install_fails = false;
        assert!(u.install_now());
        assert_eq!(u.feed.installs, 2);
    }

    #[test]
    fn a_failed_install_ends_as_disabled_when_the_setting_was_turned_off_meanwhile() {
        let (mut u, _) = std_setup();
        run(&mut u, Ok(vec![Event::Downloaded(version("2.0.0"))]));
        u.feed.install_fails = true;
        assert!(!u.install_now());
        u.refresh(false);
        u.tick(ERROR_SHOWN_MS);
        assert_eq!(u.get().status, Status::Disabled);
    }

    #[test]
    fn the_setting_turned_off_while_installing_is_still_applied() {
        let (mut u, _) = std_setup();
        run(&mut u, Ok(vec![Event::Downloaded(version("2.0.0"))]));
        assert!(u.install_now());
        u.refresh(false);
        assert_eq!(u.get().status, Status::Disabled);
        assert_eq!(u.feed.cancels, 1);
    }

    #[test]
    fn install_now_is_refused_in_every_other_state() {
        for status in [Status::Idle, Status::Checking, Status::Downloading, Status::Installing, Status::Error, Status::Disabled] {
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
        assert_eq!(u.get(), UpdateState { checked_at: u.get().checked_at, ..UpdateState::of(Status::Idle) });
        assert!(!statuses(&log).contains(&Status::Error));
        let (mut off, _) = setup(Config::resolve(true, None, None, false));
        off.finish_check(Err(Failure::NoRelease), 0);
        assert_eq!(off.get().status, Status::Disabled);
    }

    const CHECK_LIMIT: u64 = CHECK_TIMEOUT_MS + GUARD_MARGIN_MS;
    const DOWNLOAD_LIMIT: u64 = DOWNLOAD_TIMEOUT_MS + GUARD_MARGIN_MS;

    fn timed_out(u: &Updater<Fake>) -> bool {
        u.get() == UpdateState { error: Some("timed out".into()), kind: Some("timeout"), checked_at: u.get().checked_at, ..UpdateState::of(Status::Error) }
    }

    #[test]
    fn a_manual_check_stuck_for_its_delay_plus_10_s_ends_as_a_timeout_and_frees_the_next_one() {
        let (mut u, _) = std_setup();
        u.tick(1000);
        assert!(u.check());
        let stuck = u.feed.last_run;
        u.tick(1000 + CHECK_LIMIT);
        assert_eq!((u.get().status, u.feed.cancels), (Status::Checking, 0));
        u.tick(1000 + CHECK_LIMIT + 1);
        assert!(timed_out(&u));
        assert_eq!(u.feed.cancels, 1);
        u.finish_run(stuck, Ok(vec![Event::Downloaded(version("9.0.0"))]), 1000 + CHECK_LIMIT + 2);
        assert!(timed_out(&u));
        u.tick(1000 + CHECK_LIMIT + 1 + ERROR_SHOWN_MS);
        assert_eq!(u.get().status, Status::Idle);
        assert!(u.check());
        assert_ne!(u.feed.last_run, stuck);
    }

    #[test]
    fn a_download_is_given_its_own_longer_delay_counted_from_the_available_version() {
        let (mut u, _) = std_setup();
        u.tick(0);
        assert!(u.check());
        let run = u.feed.last_run;
        u.tick(CHECK_LIMIT);
        u.finish_run(run, Ok(vec![Event::Available(version("2.0.0"))]), CHECK_LIMIT);
        assert!(u.install_now());
        u.event_of(run, Event::Progress(5.0));
        u.tick(CHECK_LIMIT + DOWNLOAD_LIMIT);
        assert_eq!(u.get().status, Status::Downloading);
        u.tick(CHECK_LIMIT + DOWNLOAD_LIMIT + 1);
        assert_eq!((u.get().status, u.get().kind, u.get().version), (Status::Error, Some("timeout"), version("2.0.0")));
        assert_eq!(u.feed.cancels, 1);
    }

    #[test]
    fn the_guard_leaves_idle_ready_and_error_alone() {
        let (mut u, _) = std_setup();
        u.tick(DOWNLOAD_LIMIT * 3);
        assert_eq!(u.get().status, Status::Idle);
        run_at(&mut u, DOWNLOAD_LIMIT * 3, Ok(vec![Event::Downloaded(version("2.0.0"))]));
        u.tick(DOWNLOAD_LIMIT * 9);
        assert_eq!((u.get().status, u.feed.cancels), (Status::Ready, 0));
    }

    fn background_check(u: &mut Updater<Fake>, now: u64, outcome: Outcome) {
        let before = u.feed.checks;
        u.tick(now);
        assert_eq!(u.feed.checks, before + 1);
        let run = u.feed.last_run;
        u.finish_run(run, outcome, now);
    }

    #[test]
    fn a_background_check_offline_or_timed_out_is_silent_and_retried_3_times_15_min_apart() {
        for failure in [Failure::Offline, Failure::Timeout] {
            let (mut u, log) = std_setup();
            u.start(0);
            background_check(&mut u, FIRST_CHECK_MS, Err(failure.clone()));
            assert_eq!(u.get(), UpdateState::of(Status::Idle));
            assert_eq!(next_wakeup(&u), Some(FIRST_CHECK_MS + RETRY_MS));
            for attempt in 1..=RETRIES as u64 {
                background_check(&mut u, FIRST_CHECK_MS + attempt * RETRY_MS, Err(failure.clone()));
                assert_eq!(u.get().status, Status::Idle);
            }
            assert_eq!(u.feed.checks, 1 + RETRIES as usize);
            assert_eq!(next_wakeup(&u), Some(EVERY_MS));
            u.tick(EVERY_MS - 1);
            assert_eq!(u.feed.checks, 1 + RETRIES as usize);
            assert!(!statuses(&log).contains(&Status::Error));
        }
    }

    #[test]
    fn a_retry_that_succeeds_clears_the_retries_and_a_later_failure_starts_over() {
        let (mut u, _) = std_setup();
        u.start(0);
        background_check(&mut u, FIRST_CHECK_MS, Err(Failure::Offline));
        background_check(&mut u, FIRST_CHECK_MS + RETRY_MS, Ok(vec![Event::NotAvailable]));
        assert_eq!(next_wakeup(&u), Some(EVERY_MS));
        background_check(&mut u, EVERY_MS, Err(Failure::Offline));
        assert_eq!(next_wakeup(&u), Some(EVERY_MS + RETRY_MS));
        assert_eq!(u.retries, 1);
    }

    #[test]
    fn a_background_failure_of_another_kind_shows_the_banner_as_before() {
        for (failure, kind) in [(Failure::Server, "server"), (Failure::Signature, "signature"), (Failure::Interrupted, "interrupted"), (boom(), "other")] {
            let (mut u, _) = std_setup();
            u.start(0);
            background_check(&mut u, FIRST_CHECK_MS, Err(failure));
            assert_eq!((u.get().status, u.get().kind), (Status::Error, Some(kind)));
            assert_eq!(next_wakeup(&u), Some(FIRST_CHECK_MS + ERROR_SHOWN_MS));
        }
    }

    #[test]
    fn a_manual_check_always_shows_its_failure_and_never_schedules_a_retry() {
        for failure in [Failure::Offline, Failure::Timeout] {
            let (mut u, _) = std_setup();
            u.start(0);
            u.tick(FIRST_CHECK_MS - 1);
            run_at(&mut u, 5, Err(failure.clone()));
            assert_eq!((u.get().status, u.get().kind), (Status::Error, Some(failure.kind())));
            assert_eq!(u.retry_at, None);
        }
    }

    #[test]
    fn a_failure_with_no_run_in_flight_is_always_shown() {
        let (mut u, _) = std_setup();
        u.start(0);
        u.tick(FIRST_CHECK_MS);
        u.event(Event::NotAvailable);
        u.finish_check(Err(Failure::Offline), FIRST_CHECK_MS);
        assert_eq!((u.get().status, u.get().kind), (Status::Error, Some("offline")));
    }

    #[test]
    fn a_timed_out_background_check_is_silent_and_retried() {
        let (mut u, _) = std_setup();
        u.start(0);
        u.tick(FIRST_CHECK_MS);
        u.tick(FIRST_CHECK_MS + CHECK_LIMIT + 1);
        assert_eq!((u.get(), u.feed.cancels), (UpdateState::of(Status::Idle), 1));
        assert_eq!(next_wakeup(&u), Some(FIRST_CHECK_MS + CHECK_LIMIT + 1 + RETRY_MS));
    }

    #[test]
    fn checked_at_is_the_wall_clock_of_the_last_successful_check_and_absent_before() {
        let (mut u, _) = std_setup();
        assert_eq!(u.get().checked_at, None);
        u.start(0);
        u.tick(FIRST_CHECK_MS);
        assert_eq!(u.get().checked_at, None, "not while the first check runs");
        let before = crate::updater::wall_ms();
        u.finish_check(Ok(vec![Event::NotAvailable]), FIRST_CHECK_MS);
        let at = u.get().checked_at.expect("set once the check succeeded");
        assert!(at >= before && at <= crate::updater::wall_ms());
        assert!(u.begin_check());
        assert_eq!(u.get().checked_at, Some(at), "kept while the next check runs");
        u.finish_check(Err(Failure::Offline), FIRST_CHECK_MS);
        assert_eq!((u.get().status, u.get().checked_at), (Status::Error, Some(at)), "a failure does not move it");
    }

    #[test]
    fn checked_at_follows_an_available_update_and_a_missing_release() {
        let (mut u, _) = std_setup();
        u.start(0);
        u.tick(FIRST_CHECK_MS);
        u.event(Event::Available(version("1.2.0")));
        let at = u.get().checked_at.expect("an update found is a successful check");
        u.event(Event::Progress(40.0));
        u.event(Event::Downloaded(None));
        assert_eq!((u.get().status, u.get().checked_at), (Status::Ready, Some(at)));
        let (mut u, _) = std_setup();
        u.start(0);
        u.tick(FIRST_CHECK_MS);
        u.finish_check(Err(Failure::NoRelease), FIRST_CHECK_MS);
        assert!(u.get().checked_at.is_some(), "no release published is up to date");
    }

    #[test]
    fn serialization_matches_the_event_contract() {
        let idle = serde_json::to_value(UpdateState::of(Status::Idle)).unwrap();
        assert_eq!(idle, serde_json::json!({ "status": "idle" }));
        let downloading = UpdateState { progress: Some(42), version: version("1.2.0"), ..UpdateState::of(Status::Downloading) };
        assert_eq!(serde_json::to_value(downloading).unwrap(), serde_json::json!({ "status": "downloading", "progress": 42, "version": "1.2.0" }));
        let error = UpdateState { error: Some("boom".into()), kind: Some("other"), ..UpdateState::of(Status::Error) };
        assert_eq!(serde_json::to_value(error).unwrap(), serde_json::json!({ "status": "error", "error": "boom", "kind": "other" }));
        let checked = UpdateState { checked_at: Some(1_700_000_000_000), ..UpdateState::of(Status::Idle) };
        assert_eq!(serde_json::to_value(checked).unwrap(), serde_json::json!({ "status": "idle", "checkedAt": 1_700_000_000_000u64 }));
    }
}
