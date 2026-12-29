// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::model::{truncate, Ring, MAX_URL, NETWORK_CAP};
use crate::adblock::{registrable, Kind};
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NetKind {
    Document,
    Script,
    Stylesheet,
    Image,
    Font,
    Xhr,
    Media,
    Other,
}

impl NetKind {
    fn from_cdp(name: &str) -> NetKind {
        match name {
            "Document" => NetKind::Document,
            "Script" => NetKind::Script,
            "Stylesheet" => NetKind::Stylesheet,
            "Image" => NetKind::Image,
            "Font" => NetKind::Font,
            "XHR" | "Fetch" => NetKind::Xhr,
            "Media" => NetKind::Media,
            _ => NetKind::Other,
        }
    }

    pub fn to_filter(self) -> Kind {
        match self {
            NetKind::Document => Kind::Subdocument,
            NetKind::Script => Kind::Script,
            NetKind::Stylesheet => Kind::Stylesheet,
            NetKind::Image => Kind::Image,
            NetKind::Font => Kind::Font,
            NetKind::Xhr => Kind::Xhr,
            NetKind::Media => Kind::Media,
            NetKind::Other => Kind::Other,
        }
    }

    fn from_filter(kind: Kind) -> NetKind {
        match kind {
            Kind::Document | Kind::Subdocument => NetKind::Document,
            Kind::Script => NetKind::Script,
            Kind::Stylesheet => NetKind::Stylesheet,
            Kind::Image => NetKind::Image,
            Kind::Font => NetKind::Font,
            Kind::Xhr => NetKind::Xhr,
            Kind::Media => NetKind::Media,
            Kind::Other => NetKind::Other,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NetworkEntry {
    pub id: u64,
    pub method: String,
    pub url: String,
    pub domain: String,
    pub status: Option<u16>,
    pub kind: NetKind,
    pub size: Option<u64>,
    pub duration_ms: Option<u64>,
    pub third_party: bool,
    pub blocked: bool,
    pub cached: bool,
    pub rule: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct Budget {
    pub bytes: u64,
    pub requests: u64,
    pub blocked: u64,
    pub third_party_domains: HashSet<String>,
    pub by_domain: HashMap<String, u64>,
}

impl Budget {
    pub fn reset(&mut self) {
        *self = Budget::default();
    }

    pub fn top(&self, n: usize) -> Vec<(String, u64)> {
        let mut all: Vec<(String, u64)> = self.by_domain.iter().map(|(d, b)| (d.clone(), *b)).collect();
        all.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        all.truncate(n);
        all
    }
}

#[derive(Debug, Clone, Copy)]
struct Pending {
    id: u64,
    start: f64,
}

pub struct Network {
    entries: Ring<NetworkEntry>,
    pending: HashMap<String, Pending>,
    unclaimed: Vec<u64>,
    touched: Vec<u64>,
    next_id: u64,
    page: String,
    pub budget: Budget,
}

impl Default for Network {
    fn default() -> Self {
        Network::new()
    }
}

fn host_of(url: &str) -> String {
    url::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default()
}

fn seconds(value: &Value, key: &str) -> f64 {
    value.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

impl Network {
    pub fn new() -> Self {
        Network {
            entries: Ring::new(NETWORK_CAP),
            pending: HashMap::new(),
            unclaimed: Vec::new(),
            touched: Vec::new(),
            next_id: 1,
            page: String::new(),
            budget: Budget::default(),
        }
    }

    pub fn set_page(&mut self, url: &str) {
        self.page = registrable(&host_of(url)).to_string();
    }

    pub fn entries(&self) -> impl DoubleEndedIterator<Item = &NetworkEntry> {
        self.entries.iter()
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.pending.clear();
        self.unclaimed.clear();
        self.touched.clear();
    }

    fn touch(&mut self, id: u64) {
        if !self.touched.contains(&id) {
            self.touched.push(id);
        }
    }

    pub fn take_changed(&mut self) -> Vec<NetworkEntry> {
        let touched = std::mem::take(&mut self.touched);
        self.entries.iter().filter(|e| touched.contains(&e.id)).cloned().collect()
    }

    pub fn reset(&mut self) {
        self.clear();
        self.budget.reset();
    }

    pub fn apply(&mut self, name: &str, json: &str) -> bool {
        let Ok(event) = serde_json::from_str::<Value>(json) else { return false };
        let Some(request) = event.get("requestId").and_then(Value::as_str) else { return false };
        let at = seconds(&event, "timestamp");
        match name {
            "Network.requestWillBeSent" => self.sent(request, &event, at),
            "Network.responseReceived" => self.answered(request, &event),
            "Network.loadingFinished" => self.close(request, at, event.get("encodedDataLength").and_then(Value::as_f64), None, None),
            "Network.loadingFailed" => {
                let error = event.get("errorText").and_then(Value::as_str).unwrap_or("failed");
                self.close(request, at, None, None, Some(truncate(error, 200)))
            }
            _ => false,
        }
    }

    pub fn blocked(&mut self, url: &str, kind: Kind, reason: &str) {
        let shown = truncate(url, MAX_URL);
        let pending = &self.pending;
        let settled = self
            .entries
            .iter_mut()
            .rev()
            .find(|e| !e.blocked && e.url == shown && (e.status == Some(403) || e.error.is_some() || (e.status.is_none() && pending.values().any(|p| p.id == e.id))));
        if let Some(entry) = settled {
            entry.blocked = true;
            entry.status = None;
            entry.rule = Some(reason.to_string());
            let id = entry.id;
            self.budget.blocked += 1;
            self.touch(id);
            return;
        }
        let mut entry = self.register(url, "GET", NetKind::from_filter(kind));
        entry.size = Some(0);
        entry.blocked = true;
        entry.rule = Some(reason.to_string());
        self.budget.blocked += 1;
        self.unclaimed.push(entry.id);
        self.touch(entry.id);
        self.store(entry);
    }

    fn register(&mut self, url: &str, method: &str, kind: NetKind) -> NetworkEntry {
        let domain = host_of(url);
        let third_party = !domain.is_empty() && !self.page.is_empty() && registrable(&domain) != self.page;
        if third_party {
            self.budget.third_party_domains.insert(registrable(&domain).to_string());
        }
        self.budget.requests += 1;
        let id = self.next_id;
        self.next_id += 1;
        NetworkEntry {
            id,
            method: method.to_string(),
            url: truncate(url, MAX_URL),
            domain,
            status: None,
            kind,
            size: None,
            duration_ms: None,
            third_party,
            blocked: false,
            cached: false,
            rule: None,
            error: None,
        }
    }

    fn store(&mut self, entry: NetworkEntry) {
        if let Some(dropped) = self.entries.push(entry) {
            self.unclaimed.retain(|id| *id != dropped.id);
        }
    }

    fn sent(&mut self, request: &str, event: &Value, at: f64) -> bool {
        if let Some(redirect) = event.get("redirectResponse") {
            let status = redirect.get("status").and_then(Value::as_u64).map(|s| s as u16);
            self.close(request, at, redirect.get("encodedDataLength").and_then(Value::as_f64), status, None);
        }
        let url = event.pointer("/request/url").and_then(Value::as_str).unwrap_or_default();
        let method = event.pointer("/request/method").and_then(Value::as_str).unwrap_or("GET");
        let kind = NetKind::from_cdp(event.get("type").and_then(Value::as_str).unwrap_or_default());
        let shown = truncate(url, MAX_URL);
        let unclaimed = &self.unclaimed;
        let claimed = self.entries.iter_mut().rev().find(|e| e.url == shown && unclaimed.contains(&e.id));
        let id = match claimed {
            Some(entry) => {
                entry.method = method.to_string();
                entry.kind = kind;
                let id = entry.id;
                self.unclaimed.retain(|u| *u != id);
                id
            }
            None => {
                let entry = self.register(url, method, kind);
                let id = entry.id;
                self.store(entry);
                id
            }
        };
        self.touch(id);
        self.pending.insert(request.to_string(), Pending { id, start: at });
        true
    }

    fn answered(&mut self, request: &str, event: &Value) -> bool {
        let Some(pending) = self.pending.get(request).copied() else { return false };
        let Some(entry) = self.entries.iter_mut().rev().find(|e| e.id == pending.id) else { return false };
        if !entry.blocked {
            entry.status = event.pointer("/response/status").and_then(Value::as_u64).map(|s| s as u16);
        }
        entry.cached = ["fromDiskCache", "fromServiceWorker", "fromPrefetchCache"].iter().any(|k| event.pointer(&format!("/response/{k}")).and_then(Value::as_bool) == Some(true));
        if let Some(name) = event.get("type").and_then(Value::as_str) {
            entry.kind = NetKind::from_cdp(name);
        }
        self.touch(pending.id);
        true
    }

    fn close(&mut self, request: &str, at: f64, size: Option<f64>, status: Option<u16>, error: Option<String>) -> bool {
        let Some(pending) = self.pending.remove(request) else { return false };
        let Some(entry) = self.entries.iter_mut().rev().find(|e| e.id == pending.id) else { return false };
        entry.duration_ms = Some(((at - pending.start) * 1000.0).max(0.0).round() as u64);
        if status.is_some() && !entry.blocked {
            entry.status = status;
        }
        if error.is_some() {
            entry.error = error;
        }
        if let Some(bytes) = size.map(|s| s.max(0.0) as u64) {
            entry.size = Some(bytes);
            self.budget.bytes += bytes;
            if !entry.domain.is_empty() {
                *self.budget.by_domain.entry(registrable(&entry.domain).to_string()).or_default() += bytes;
            }
        }
        self.touch(pending.id);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sent(id: &str, url: &str, kind: &str, at: f64) -> String {
        format!(r#"{{"requestId":"{id}","loaderId":"L1","documentURL":"https://www.a.co.uk/","request":{{"url":"{url}","method":"GET","headers":{{}}}},"timestamp":{at},"wallTime":1.7e9,"initiator":{{"type":"parser"}},"type":"{kind}","frameId":"F1"}}"#)
    }

    fn received(id: &str, status: u16, kind: &str, at: f64) -> String {
        format!(r#"{{"requestId":"{id}","loaderId":"L1","timestamp":{at},"type":"{kind}","response":{{"url":"u","status":{status},"statusText":"","mimeType":"x"}},"frameId":"F1"}}"#)
    }

    fn finished(id: &str, size: f64, at: f64) -> String {
        format!(r#"{{"requestId":"{id}","timestamp":{at},"encodedDataLength":{size}}}"#)
    }

    fn net() -> Network {
        let mut n = Network::new();
        n.set_page("https://www.a.co.uk/index.html");
        n
    }

    fn run(n: &mut Network, id: &str, url: &str, kind: &str, size: f64) {
        n.apply("Network.requestWillBeSent", &sent(id, url, kind, 100.0));
        n.apply("Network.responseReceived", &received(id, 200, kind, 100.1));
        n.apply("Network.loadingFinished", &finished(id, size, 100.25));
    }

    #[test]
    fn a_request_is_assembled_from_its_events() {
        let mut n = net();
        run(&mut n, "1", "https://www.a.co.uk/logo.png", "Image", 2048.0);
        let e = n.entries().next().unwrap();
        assert_eq!((e.method.as_str(), e.url.as_str(), e.domain.as_str()), ("GET", "https://www.a.co.uk/logo.png", "www.a.co.uk"));
        assert_eq!((e.status, e.kind, e.size, e.duration_ms), (Some(200), NetKind::Image, Some(2048), Some(250)));
        assert!(!e.third_party && !e.blocked && e.rule.is_none() && e.error.is_none());
        assert_eq!((n.budget.requests, n.budget.bytes), (1, 2048));
    }

    #[test]
    fn a_redirect_closes_the_first_hop_and_opens_a_second() {
        let mut n = net();
        n.apply("Network.requestWillBeSent", &sent("7", "http://www.a.co.uk/", "Document", 10.0));
        let hop = r#"{"requestId":"7","loaderId":"L1","request":{"url":"https://www.a.co.uk/","method":"GET"},"timestamp":10.05,"redirectResponse":{"url":"http://www.a.co.uk/","status":301,"encodedDataLength":120.0},"type":"Document"}"#;
        n.apply("Network.requestWillBeSent", hop);
        n.apply("Network.responseReceived", &received("7", 200, "Document", 10.1));
        n.apply("Network.loadingFinished", &finished("7", 5000.0, 10.3));
        let all: Vec<_> = n.entries().collect();
        assert_eq!(all.len(), 2);
        assert_eq!((all[0].status, all[0].duration_ms, all[0].size), (Some(301), Some(50), Some(120)));
        assert_eq!((all[1].status, all[1].url.as_str(), all[1].duration_ms), (Some(200), "https://www.a.co.uk/", Some(250)));
        assert_eq!((n.budget.requests, n.budget.bytes), (2, 5120));
    }

    #[test]
    fn a_failed_request_keeps_its_error() {
        let mut n = net();
        n.apply("Network.requestWillBeSent", &sent("3", "https://x.example/a.js", "Script", 5.0));
        let failed = r#"{"requestId":"3","timestamp":5.5,"type":"Script","errorText":"net::ERR_NAME_NOT_RESOLVED","canceled":false}"#;
        assert!(n.apply("Network.loadingFailed", failed));
        let e = n.entries().next().unwrap();
        assert_eq!((e.status, e.duration_ms, e.error.as_deref()), (None, Some(500), Some("net::ERR_NAME_NOT_RESOLVED")));
        assert_eq!(n.budget.bytes, 0);
    }

    #[test]
    fn third_party_uses_the_registrable_domain() {
        let mut n = net();
        run(&mut n, "1", "https://img.a.co.uk/x.png", "Image", 10.0);
        run(&mut n, "2", "https://cdn.b.co.uk/x.js", "Script", 300.0);
        run(&mut n, "3", "https://static.b.co.uk/y.js", "Script", 100.0);
        run(&mut n, "4", "data:image/png;base64,AAAA", "Image", 4.0);
        let flags: Vec<bool> = n.entries().map(|e| e.third_party).collect();
        assert_eq!(flags, [false, true, true, false]);
        assert_eq!(n.budget.third_party_domains, HashSet::from(["b.co.uk".to_string()]));
        assert_eq!(n.budget.top(5), [("b.co.uk".to_string(), 400), ("a.co.uk".to_string(), 10)]);
        assert_eq!(n.budget.top(1).len(), 1);
    }

    #[test]
    fn only_the_entries_changed_since_the_last_take_are_returned() {
        let mut n = net();
        run(&mut n, "1", "https://a.co.uk/a.js", "Script", 10.0);
        n.apply("Network.requestWillBeSent", &sent("2", "https://a.co.uk/b.js", "Script", 101.0));
        let first = n.take_changed();
        assert_eq!(first.iter().map(|e| e.id).collect::<Vec<_>>(), vec![1, 2]);
        assert!(n.take_changed().is_empty());
        n.apply("Network.loadingFinished", &finished("2", 5.0, 101.2));
        n.blocked("https://ads.example/x.gif", Kind::Image, "list");
        let next = n.take_changed();
        assert_eq!(next.iter().map(|e| (e.id, e.blocked)).collect::<Vec<_>>(), vec![(2, false), (3, true)]);
        n.reset();
        assert!(n.take_changed().is_empty());
    }

    #[test]
    fn a_blocked_request_reported_after_its_403_is_not_duplicated() {
        let mut n = net();
        let url = "https://ads.example/pixel.gif";
        n.apply("Network.requestWillBeSent", &sent("9", url, "Image", 1.0));
        n.apply("Network.responseReceived", &received("9", 403, "Image", 1.1));
        n.apply("Network.loadingFinished", &finished("9", 0.0, 1.2));
        n.blocked(url, Kind::Image, "list");
        assert_eq!(n.len(), 1);
        let e = n.entries().next().unwrap();
        assert_eq!((e.blocked, e.rule.as_deref(), e.status), (true, Some("list"), None));
        assert_eq!((n.budget.requests, n.budget.blocked), (1, 1));
    }

    #[test]
    fn a_cached_response_is_flagged_and_a_blocked_one_has_no_status() {
        let mut n = net();
        n.apply("Network.requestWillBeSent", &sent("1", "https://cdn.a.com/a.js", "Script", 1.0));
        n.apply("Network.responseReceived", &received("1", 200, "Script", 1.1).replace(r#""mimeType":"x""#, r#""mimeType":"x","fromDiskCache":true"#));
        n.apply("Network.loadingFinished", &finished("1", 0.0, 1.2));
        n.blocked("https://ads.example/p.gif", Kind::Image, "list");
        let all: Vec<_> = n.entries().collect();
        assert_eq!((all[0].cached, all[0].status), (true, Some(200)));
        assert_eq!((all[1].cached, all[1].status, all[1].blocked), (false, None, true));
    }

    #[test]
    fn a_blocked_request_reported_before_its_events_is_adopted() {
        let mut n = net();
        let url = "https://ads.example/pixel.gif";
        n.blocked(url, Kind::Image, "user");
        assert_eq!(n.len(), 1);
        n.apply("Network.requestWillBeSent", &sent("9", url, "Image", 1.0));
        n.apply("Network.responseReceived", &received("9", 403, "Image", 1.1));
        n.apply("Network.loadingFinished", &finished("9", 0.0, 1.2));
        assert_eq!(n.len(), 1);
        let e = n.entries().next().unwrap();
        assert_eq!((e.blocked, e.rule.as_deref(), e.status, e.duration_ms), (true, Some("user"), None, Some(200)));
        assert_eq!((n.budget.requests, n.budget.blocked), (1, 1));
    }

    #[test]
    fn a_blocked_cross_origin_fetch_failure_is_marked_blocked() {
        let mut n = net();
        let url = "https://ads.example/track";
        n.apply("Network.requestWillBeSent", &sent("5", url, "Fetch", 1.0));
        n.blocked(url, Kind::Xhr, "list");
        let failed = r#"{"requestId":"5","timestamp":1.1,"type":"Fetch","errorText":"net::ERR_FAILED","canceled":false}"#;
        n.apply("Network.loadingFailed", failed);
        let e = n.entries().next().unwrap();
        assert_eq!((n.len(), e.blocked, e.kind, e.error.as_deref()), (1, true, NetKind::Xhr, Some("net::ERR_FAILED")));
    }

    #[test]
    fn an_earlier_successful_load_of_the_same_url_is_not_marked() {
        let mut n = net();
        let url = "https://ads.example/pixel.gif";
        run(&mut n, "1", url, "Image", 50.0);
        n.blocked(url, Kind::Image, "list");
        assert_eq!(n.len(), 2);
        let all: Vec<_> = n.entries().collect();
        assert_eq!((all[0].blocked, all[1].blocked), (false, true));
        assert_eq!((n.budget.requests, n.budget.blocked), (2, 1));
    }

    #[test]
    fn the_log_is_capped_but_the_budget_keeps_counting() {
        let mut n = net();
        for i in 0..600 {
            run(&mut n, &i.to_string(), &format!("https://www.a.co.uk/{i}.png"), "Image", 10.0);
        }
        assert_eq!(n.len(), NETWORK_CAP);
        assert!(n.entries().next().unwrap().url.ends_with("/100.png"));
        assert_eq!((n.budget.requests, n.budget.bytes), (600, 6000));
    }

    #[test]
    fn reset_clears_the_log_and_the_budget() {
        let mut n = net();
        run(&mut n, "1", "https://cdn.b.co.uk/x.js", "Script", 300.0);
        n.blocked("https://ads.example/p", Kind::Image, "list");
        n.reset();
        assert_eq!((n.len(), n.budget.bytes, n.budget.requests, n.budget.blocked), (0, 0, 0, 0));
        assert!(n.budget.third_party_domains.is_empty() && n.budget.by_domain.is_empty());
        assert!(!n.apply("Network.loadingFinished", &finished("1", 5.0, 2.0)));
    }

    #[test]
    fn malformed_or_unrelated_events_change_nothing() {
        let mut n = net();
        assert!(!n.apply("Network.requestWillBeSent", "not json"));
        assert!(!n.apply("Network.requestWillBeSent", "{}"));
        assert!(!n.apply("Runtime.consoleAPICalled", r#"{"requestId":"1"}"#));
        assert!(!n.apply("Network.loadingFinished", &finished("404", 1.0, 1.0)));
        assert_eq!(n.len(), 0);
    }

    #[test]
    fn a_very_long_url_is_truncated_but_keeps_its_domain() {
        let mut n = net();
        let url = format!("https://cdn.b.co.uk/{}", "a".repeat(5000));
        run(&mut n, "1", &url, "Script", 1.0);
        let e = n.entries().next().unwrap();
        assert_eq!(e.url.chars().count(), MAX_URL + 1);
        assert_eq!((e.domain.as_str(), e.third_party), ("cdn.b.co.uk", true));
    }
}
