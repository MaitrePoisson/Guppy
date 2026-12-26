// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::adblock::Kind;
use crate::storage::JsonStore;
use serde_json::json;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const WRITE_EVERY: Duration = Duration::from_secs(5);

pub fn saved_bytes(kind: Kind) -> u64 {
    match kind {
        Kind::Document | Kind::Subdocument => 50 * 1024,
        Kind::Script | Kind::Font => 30 * 1024,
        Kind::Image => 40 * 1024,
        Kind::Stylesheet => 20 * 1024,
        Kind::Media => 200 * 1024,
        Kind::Xhr => 5 * 1024,
        Kind::Other => 10 * 1024,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Snapshot {
    pub session_blocked: u64,
    pub session_saved: u64,
    pub total_blocked: u64,
    pub total_saved: u64,
    pub since: u64,
}

struct State {
    snapshot: Snapshot,
    written: Option<Instant>,
    dirty: bool,
}

pub struct BlockStats {
    store: JsonStore,
    state: Mutex<State>,
    every: Duration,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

impl BlockStats {
    pub fn new(store: JsonStore) -> Self {
        Self::with_interval(store, WRITE_EVERY)
    }

    pub fn ephemeral() -> Self {
        Self::new(JsonStore::ephemeral(json!({})))
    }

    fn with_interval(store: JsonStore, every: Duration) -> Self {
        let stored = store.read();
        let field = |name: &str| stored.get(name).and_then(|v| v.as_u64());
        let snapshot = Snapshot {
            session_blocked: 0,
            session_saved: 0,
            total_blocked: field("blocked").unwrap_or(0),
            total_saved: field("savedBytes").unwrap_or(0),
            since: field("since").unwrap_or_else(now),
        };
        Self { store, state: Mutex::new(State { snapshot, written: None, dirty: false }), every }
    }

    pub fn record(&self, kind: Kind) {
        let saved = saved_bytes(kind);
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let s = &mut state.snapshot;
        s.session_blocked = s.session_blocked.saturating_add(1);
        s.session_saved = s.session_saved.saturating_add(saved);
        s.total_blocked = s.total_blocked.saturating_add(1);
        s.total_saved = s.total_saved.saturating_add(saved);
        state.dirty = true;
        if state.written.is_none_or(|at| at.elapsed() >= self.every) {
            self.write(&mut state);
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).snapshot
    }

    pub fn flush(&self) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.dirty {
            self.write(&mut state);
        }
    }

    fn write(&self, state: &mut State) {
        let s = state.snapshot;
        let _ = self.store.write(&json!({"blocked": s.total_blocked, "savedBytes": s.total_saved, "since": s.since}));
        state.written = Some(Instant::now());
        state.dirty = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;

    fn at(dir: &std::path::Path, every: Duration) -> BlockStats {
        BlockStats::with_interval(JsonStore::new(dir.join("blockstats.json"), json!({})), every)
    }

    #[test]
    fn each_kind_has_its_own_documented_estimate() {
        assert_eq!(saved_bytes(Kind::Script), 30 * 1024);
        assert_eq!(saved_bytes(Kind::Image), 40 * 1024);
        assert_eq!(saved_bytes(Kind::Media), 200 * 1024);
        assert_eq!(saved_bytes(Kind::Xhr), 5 * 1024);
        assert_eq!(saved_bytes(Kind::Document), saved_bytes(Kind::Subdocument));
    }

    #[test]
    fn counts_add_up_per_kind_for_the_session_and_the_total() {
        let stats = BlockStats::ephemeral();
        stats.record(Kind::Script);
        stats.record(Kind::Image);
        let s = stats.snapshot();
        assert_eq!((s.session_blocked, s.total_blocked), (2, 2));
        assert_eq!((s.session_saved, s.total_saved), (70 * 1024, 70 * 1024));
    }

    #[test]
    fn the_total_survives_a_restart_but_the_session_starts_again() {
        let dir = tmp();
        let first = at(&dir, Duration::from_secs(3600));
        first.record(Kind::Script);
        first.record(Kind::Script);
        let since = first.snapshot().since;
        first.flush();
        let second = at(&dir, Duration::from_secs(3600));
        let s = second.snapshot();
        assert_eq!((s.session_blocked, s.total_blocked, s.total_saved, s.since), (0, 2, 60 * 1024, since));
        second.record(Kind::Image);
        assert_eq!((second.snapshot().session_blocked, second.snapshot().total_blocked), (1, 3));
    }

    #[test]
    fn writes_are_grouped_and_flush_writes_what_is_left() {
        let dir = tmp();
        let file = dir.join("blockstats.json");
        let stats = at(&dir, Duration::from_secs(3600));
        stats.record(Kind::Script);
        let stored = |f: &std::path::Path| serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(f).unwrap()).unwrap()["blocked"].as_u64().unwrap();
        assert_eq!(stored(&file), 1, "the first block is written at once");
        stats.record(Kind::Script);
        stats.record(Kind::Script);
        assert_eq!(stored(&file), 1, "the next ones wait for the interval");
        stats.flush();
        assert_eq!(stored(&file), 3);
    }

    #[test]
    fn a_missing_or_corrupt_file_gives_zeros_and_is_overwritten_cleanly() {
        let dir = tmp();
        assert_eq!(at(&dir, WRITE_EVERY).snapshot().total_blocked, 0);
        std::fs::write(dir.join("blockstats.json"), "{ not json").unwrap();
        let stats = at(&dir, WRITE_EVERY);
        assert_eq!((stats.snapshot().total_blocked, stats.snapshot().total_saved), (0, 0));
        stats.record(Kind::Font);
        assert_eq!(at(&dir, WRITE_EVERY).snapshot().total_blocked, 1);
        std::fs::write(dir.join("blockstats.json"), r#"{"blocked": "many", "savedBytes": -4}"#).unwrap();
        assert_eq!(at(&dir, WRITE_EVERY).snapshot().total_blocked, 0);
    }
}
