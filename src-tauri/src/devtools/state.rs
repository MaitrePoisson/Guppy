// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::console::Console;
use super::model::{Dock, Sizes};
use super::network::Network;
use crate::storage::JsonStore;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

pub const VIEWS: [&str; 3] = ["network", "console", "budget"];

pub struct Inspector {
    pub open: bool,
    pub dock: Dock,
    pub sizes: Sizes,
    pub tab: Option<u64>,
    pub view: &'static str,
    pub refused: Option<&'static str>,
    pub network: Network,
    pub console: Console,
    pub received: u64,
    pub sent: HashMap<&'static str, u64>,
    pub ram: Option<(u64, bool)>,
    pub ram_samples: u64,
    pub ram_running: bool,
    console_sent: u64,
    private: bool,
}

impl Inspector {
    pub(super) fn new(private: bool, dock: Dock, sizes: Sizes) -> Self {
        Inspector { open: false, dock, sizes, tab: None, view: VIEWS[0], refused: None, network: Network::new(), console: Console::new(), received: 0, sent: HashMap::new(), ram: None, ram_samples: 0, ram_running: false, console_sent: 0, private }
    }

    pub fn is_private(&self) -> bool {
        self.private
    }

    pub fn reset_logs(&mut self) {
        self.network.reset();
        self.console.clear();
        self.ram = None;
    }

    pub fn summary(&self) -> Value {
        json!({ "open": self.open, "tab": self.tab, "refused": self.refused, "dock": self.dock.name() })
    }

    pub fn geometry(&self) -> Value {
        json!({ "dock": self.dock.name(), "size": self.sizes.get(self.dock) })
    }

    fn budget(&self) -> Value {
        let b = &self.network.budget;
        json!({ "bytes": b.bytes, "requests": b.requests, "blocked": b.blocked, "thirdParty": b.third_party_domains.len(), "top": b.top(8), "ram": self.ram.map(|(bytes, approx)| json!({ "bytes": bytes, "approx": approx })) })
    }

    pub fn snapshot(&mut self) -> Value {
        let mut all = self.summary();
        all["view"] = json!(self.view);
        all["size"] = json!(self.sizes.get(self.dock));
        let console: Vec<_> = self.console.entries().collect();
        self.console_sent = console.last().map_or(self.console_sent, |e| e.id);
        all["network"] = json!(self.network.entries().collect::<Vec<_>>());
        all["console"] = json!(console);
        all["budget"] = self.budget();
        all
    }

    pub fn delta(&mut self, kind: &str) -> Value {
        match kind {
            "network" => json!({ "entries": self.network.take_changed() }),
            "console" => {
                let from = self.console_sent;
                let entries: Vec<_> = self.console.entries().filter(|e| e.id > from).collect();
                self.console_sent = entries.last().map_or(from, |e| e.id);
                json!({ "entries": entries })
            }
            "budget" => self.budget(),
            _ => self.summary(),
        }
    }
}

fn size_of(value: &Value, key: &str, default: f64) -> f64 {
    value.get(key).and_then(Value::as_f64).filter(|n| n.is_finite() && *n > 0.0).unwrap_or(default)
}

fn remembered(store: &JsonStore) -> (Dock, Sizes) {
    let value = store.read();
    let dock = value.get("dock").and_then(Value::as_str).and_then(Dock::parse).unwrap_or(Dock::Bottom);
    let defaults = Sizes::default();
    (dock, Sizes { bottom: size_of(&value, "bottom", defaults.bottom), right: size_of(&value, "right", defaults.right) })
}

pub struct Inspectors {
    windows: Mutex<HashMap<u64, Inspector>>,
    store: JsonStore,
}

impl Inspectors {
    pub fn new(store: JsonStore) -> Self {
        Inspectors { windows: Mutex::new(HashMap::new()), store }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<u64, Inspector>> {
        self.windows.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn with<R>(&self, window: u64, private: bool, change: impl FnOnce(&mut Inspector) -> R) -> R {
        let mut windows = self.lock();
        let inspector = windows.entry(window).or_insert_with(|| {
            let (dock, sizes) = if private { (Dock::Bottom, Sizes::default()) } else { remembered(&self.store) };
            Inspector::new(private, dock, sizes)
        });
        let (dock, sizes) = (inspector.dock, inspector.sizes);
        let result = change(inspector);
        if !inspector.private && (inspector.dock, inspector.sizes) != (dock, sizes) {
            let _ = self.store.write(&json!({ "dock": inspector.dock.name(), "bottom": inspector.sizes.bottom, "right": inspector.sizes.right }));
        }
        result
    }

    pub fn is_open(&self, window: u64) -> bool {
        self.lock().get(&window).is_some_and(|inspector| inspector.open)
    }

    pub fn window_of_tab(&self, tab: u64) -> Option<u64> {
        self.lock().iter().find_map(|(window, inspector)| (inspector.open && inspector.tab == Some(tab)).then_some(*window))
    }

    pub fn feed(&self, window: u64, tab: u64, name: &str, json: &str) -> &'static [&'static str] {
        let mut windows = self.lock();
        let Some(inspector) = windows.get_mut(&window) else { return &[] };
        inspector.received += 1;
        if !inspector.open || inspector.tab != Some(tab) {
            &[]
        } else if inspector.network.apply(name, json) {
            &["network", "budget"]
        } else if inspector.console.apply(name, json) {
            &["console"]
        } else {
            &[]
        }
    }

    pub fn peek<R>(&self, window: u64, change: impl FnOnce(&mut Inspector) -> R) -> Option<R> {
        self.lock().get_mut(&window).map(change)
    }

    pub fn forget(&self, window: u64) {
        self.lock().remove(&window);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;

    fn inspectors(dir: &std::path::Path) -> Inspectors {
        Inspectors::new(JsonStore::new(dir.join("devtools.json"), json!({})))
    }

    #[test]
    fn a_new_window_starts_closed_with_the_defaults() {
        let dir = tmp();
        let all = inspectors(&dir);
        all.with(1, false, |i| assert_eq!((i.open, i.dock, i.sizes, i.tab, i.network.len(), i.console.len()), (false, Dock::Bottom, Sizes::default(), None, 0, 0)));
        assert!(!all.is_open(1) && !dir.join("devtools.json").exists());
    }

    #[test]
    fn a_new_normal_window_takes_the_last_dock_and_sizes_of_the_profile() {
        let dir = tmp();
        let all = inspectors(&dir);
        all.with(1, false, |i| {
            i.dock = Dock::Right;
            i.sizes.set(Dock::Right, 512.0);
            i.sizes.set(Dock::Bottom, 190.0);
        });
        all.with(2, false, |i| assert_eq!((i.dock, i.sizes), (Dock::Right, Sizes { bottom: 190.0, right: 512.0 })));
        let again = inspectors(&dir);
        again.with(3, false, |i| assert_eq!((i.dock, i.sizes), (Dock::Right, Sizes { bottom: 190.0, right: 512.0 })));
    }

    #[test]
    fn opening_alone_writes_nothing_and_each_window_keeps_its_own_state() {
        let dir = tmp();
        let all = inspectors(&dir);
        all.with(1, false, |i| i.open = true);
        all.with(2, false, |i| i.tab = Some(7));
        assert!(all.is_open(1) && !all.is_open(2) && !dir.join("devtools.json").exists());
        all.with(1, false, |i| assert_eq!(i.tab, None));
        all.with(2, false, |i| assert_eq!((i.open, i.tab), (false, Some(7))));
    }

    #[test]
    fn a_private_window_starts_from_the_defaults_and_never_writes_the_file() {
        let dir = tmp();
        let all = inspectors(&dir);
        all.with(1, false, |i| i.dock = Dock::Right);
        let before = std::fs::read_to_string(dir.join("devtools.json")).unwrap();
        all.with(2, true, |i| {
            assert_eq!((i.dock, i.sizes, i.is_private()), (Dock::Bottom, Sizes::default(), true));
            i.dock = Dock::Right;
            i.sizes.set(Dock::Right, 333.0);
            i.sizes.set(Dock::Bottom, 150.0);
        });
        all.with(2, true, |i| assert_eq!((i.dock, i.sizes.right), (Dock::Right, 333.0)));
        assert_eq!(std::fs::read_to_string(dir.join("devtools.json")).unwrap(), before);
        all.with(3, false, |i| assert_eq!((i.dock, i.sizes), (Dock::Right, Sizes::default())));
    }

    #[test]
    fn a_private_window_alone_leaves_no_file() {
        let dir = tmp();
        let all = inspectors(&dir);
        all.with(4, true, |i| i.dock = Dock::Right);
        assert!(!dir.join("devtools.json").exists());
    }

    #[test]
    fn a_corrupt_or_odd_file_gives_the_defaults() {
        for text in ["{ not json", "[1, 2]", "42", r#"{"dock":"top","bottom":-3,"right":"wide"}"#, r#"{"dock":7,"bottom":null}"#] {
            let dir = tmp();
            std::fs::write(dir.join("devtools.json"), text).unwrap();
            inspectors(&dir).with(1, false, |i| assert_eq!((i.dock, i.sizes), (Dock::Bottom, Sizes::default()), "{text}"));
        }
        let dir = tmp();
        std::fs::write(dir.join("devtools.json"), r#"{"dock":"right","bottom":"x","right":450}"#).unwrap();
        inspectors(&dir).with(1, false, |i| assert_eq!((i.dock, i.sizes), (Dock::Right, Sizes { bottom: 280.0, right: 450.0 })));
    }

    #[test]
    fn forgetting_a_window_drops_its_state_and_keeps_the_profile() {
        let dir = tmp();
        let all = inspectors(&dir);
        all.with(1, false, |i| {
            i.open = true;
            i.tab = Some(4);
            i.dock = Dock::Right;
        });
        all.forget(1);
        assert!(!all.is_open(1));
        all.with(1, false, |i| assert_eq!((i.open, i.tab, i.dock), (false, None, Dock::Right)));
        all.forget(99);
    }

    #[test]
    fn events_feed_only_the_inspected_tab_of_an_open_window_and_are_always_counted() {
        let all = inspectors(&tmp());
        let log = r#"{"type":"log","args":[{"type":"string","value":"hi"}],"timestamp":1}"#;
        all.feed(9, 4, "Runtime.consoleAPICalled", log);
        all.with(1, false, |i| {
            i.open = true;
            i.tab = Some(4);
        });
        assert!(all.feed(1, 5, "Runtime.consoleAPICalled", log).is_empty());
        all.with(1, false, |i| assert_eq!((i.received, i.console.len()), (1, 0)));
        assert_eq!(all.feed(1, 4, "Runtime.consoleAPICalled", log), ["console"]);
        let sent = all.feed(1, 4, "Network.requestWillBeSent", r#"{"requestId":"1","timestamp":1,"type":"Image","request":{"url":"https://a.test/x.png","method":"GET"}}"#);
        assert_eq!(sent, ["network", "budget"]);
        all.with(1, false, |i| assert_eq!((i.received, i.console.len(), i.network.len()), (3, 1, 1)));
        all.with(1, false, |i| i.open = false);
        all.feed(1, 4, "Runtime.consoleAPICalled", log);
        all.with(1, false, |i| assert_eq!((i.received, i.console.len()), (4, 1)));
    }

    #[test]
    fn deltas_carry_only_what_is_new_and_the_state_names_the_dock() {
        let all = inspectors(&tmp());
        let log = |text: &str| format!(r#"{{"type":"log","args":[{{"type":"string","value":"{text}"}}],"timestamp":1}}"#);
        all.with(1, false, |i| {
            i.console.apply("Runtime.consoleAPICalled", &log("one"));
            i.console.apply("Runtime.consoleAPICalled", &log("two"));
            assert_eq!(i.delta("console")["entries"].as_array().map(Vec::len), Some(2));
            assert_eq!(i.delta("console")["entries"].as_array().map(Vec::len), Some(0));
            i.console.apply("Runtime.consoleAPICalled", &log("three"));
            assert_eq!(i.delta("console")["entries"][0]["text"], "three");
            assert_eq!(i.delta("budget")["requests"], 0);
            assert_eq!(i.delta("state")["dock"], "bottom");
        });
    }

    #[test]
    fn the_logs_and_the_budget_reset_together() {
        let all = inspectors(&tmp());
        all.with(1, false, |i| {
            i.console.apply("Runtime.consoleAPICalled", r#"{"type":"log","args":[{"type":"string","value":"hi"}],"timestamp":1}"#);
            i.network.budget.bytes = 10;
            assert_eq!(i.console.len(), 1);
            i.reset_logs();
            assert_eq!((i.console.len(), i.network.len(), i.network.budget.bytes), (0, 0, 0));
        });
    }

    #[test]
    fn the_snapshot_carries_view_size_and_logs_and_later_deltas_skip_what_it_sent() {
        let dir = tmp();
        let all = inspectors(&dir);
        all.with(1, false, |i| {
            i.console.apply("Runtime.consoleAPICalled", r#"{"type":"log","args":[{"type":"string","value":"a"}],"timestamp":1}"#);
            let shot = i.snapshot();
            assert_eq!((shot["view"].as_str(), shot["size"].as_f64(), shot["dock"].as_str(), shot["console"].as_array().map(Vec::len)), (Some("network"), Some(280.0), Some("bottom"), Some(1)));
            assert_eq!(i.delta("console")["entries"].as_array().map(Vec::len), Some(0));
            i.console.apply("Runtime.consoleAPICalled", r#"{"type":"log","args":[{"type":"string","value":"b"}],"timestamp":2}"#);
            assert_eq!(i.delta("console")["entries"].as_array().map(Vec::len), Some(1));
            assert_eq!(i.geometry(), json!({ "dock": "bottom", "size": 280.0 }));
        });
    }
}
