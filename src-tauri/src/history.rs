// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use crate::storage::JsonStore;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const MAX_ENTRIES: usize = 5000;
const MAX_URL_LEN: usize = 2048;
const MAX_TITLE_LEN: usize = 200;
const MAX_DATE_MS: f64 = 8.64e15;
const SAVE_DELAY: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub title: String,
    pub url: String,
    pub visited_at: i64,
}

pub struct Visit {
    pub url: String,
    pub title: String,
    pub visited_at: i64,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

pub fn is_recordable(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    url.encode_utf16().count() <= MAX_URL_LEN
        && ["http://", "https://", "file://"].iter().any(|p| lower.starts_with(p))
}

fn clean(title: Option<&str>, url: &str) -> String {
    match title.map(str::trim) {
        Some(t) if !t.is_empty() => t.chars().take(MAX_TITLE_LEN).collect(),
        _ => url.to_string(),
    }
}

fn parse(item: &Value) -> Option<Entry> {
    let url = item.get("url")?.as_str().filter(|u| is_recordable(u))?;
    let visited = item.get("visitedAt")?.as_f64().filter(|f| (0.0..=MAX_DATE_MS).contains(f))?;
    Some(Entry {
        id: item.get("id")?.as_str()?.into(),
        title: item.get("title").and_then(Value::as_str).unwrap_or(url).into(),
        url: url.into(),
        visited_at: visited as i64,
    })
}

fn parse_all(raw: &Value) -> Vec<Entry> {
    raw.as_array().map_or_else(Vec::new, |items| items.iter().filter_map(parse).collect())
}

fn to_value(entries: &[Entry]) -> Value {
    serde_json::to_value(entries).unwrap_or_else(|_| Value::Array(Vec::new()))
}

#[derive(Default)]
struct Cache {
    items: Option<Vec<Entry>>,
    unsaved: bool,
    scheduled: bool,
}

struct Shared {
    store: JsonStore,
    cache: Mutex<Cache>,
}

impl Shared {
    fn cache(&self) -> MutexGuard<'_, Cache> {
        self.cache.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn items<'a>(&self, cache: &'a mut Cache) -> &'a mut Vec<Entry> {
        cache.items.get_or_insert_with(|| parse_all(&self.store.read()))
    }

    fn save(&self, cache: &mut Cache) -> bool {
        let Some(items) = &cache.items else { return true };
        let saved = self.store.write(&to_value(items)).is_ok();
        cache.unsaved = !saved;
        saved
    }

    fn flush(&self) {
        let mut cache = self.cache();
        cache.scheduled = false;
        if cache.unsaved {
            self.save(&mut cache);
        }
    }
}

pub struct History {
    shared: Arc<Shared>,
}

impl History {
    pub fn new(store: JsonStore) -> Self {
        Self { shared: Arc::new(Shared { store, cache: Mutex::default() }) }
    }

    pub fn flush(&self) {
        self.shared.flush();
    }

    fn save_later(&self, cache: &mut Cache) {
        cache.unsaved = true;
        if !cache.scheduled {
            cache.scheduled = true;
            let shared = self.shared.clone();
            thread::spawn(move || {
                thread::sleep(SAVE_DELAY);
                shared.flush();
            });
        }
    }

    pub fn list(&self, query: Option<&str>) -> Vec<Entry> {
        let q = query.map(|q| q.trim().to_lowercase()).unwrap_or_default();
        let mut cache = self.shared.cache();
        let items = self.shared.items(&mut cache);
        if q.is_empty() {
            return items.clone();
        }
        items
            .iter()
            .filter(|h| h.title.to_lowercase().contains(&q) || h.url.to_lowercase().contains(&q))
            .cloned()
            .collect()
    }

    pub fn get(&self, id: &str) -> Option<Entry> {
        let mut cache = self.shared.cache();
        self.shared.items(&mut cache).iter().find(|h| h.id == id).cloned()
    }

    pub fn record(&self, url: &str, title: Option<&str>, now: i64) -> bool {
        if !is_recordable(url) {
            return false;
        }
        let mut cache = self.shared.cache();
        let items = self.shared.items(&mut cache);
        if items.first().is_some_and(|h| h.url == url) {
            return false;
        }
        items.insert(
            0,
            Entry {
                id: uuid::Uuid::new_v4().to_string(),
                title: clean(title, url),
                url: url.into(),
                visited_at: now,
            },
        );
        items.truncate(MAX_ENTRIES);
        self.save_later(&mut cache);
        true
    }

    pub fn import(&self, visits: Vec<Visit>) -> usize {
        let mut cache = self.shared.cache();
        let items = self.shared.items(&mut cache);
        let mut known: HashSet<String> = items.iter().map(|h| h.url.clone()).collect();
        let mut fresh = HashSet::new();
        for visit in visits.iter().filter(|v| is_recordable(&v.url)) {
            if known.insert(visit.url.clone()) {
                let id = uuid::Uuid::new_v4().to_string();
                fresh.insert(id.clone());
                items.push(Entry { id, title: clean(Some(&visit.title), &visit.url), url: visit.url.clone(), visited_at: visit.visited_at });
            }
        }
        items.sort_by_key(|h| std::cmp::Reverse(h.visited_at));
        items.truncate(MAX_ENTRIES);
        let added = items.iter().filter(|h| fresh.contains(&h.id)).count();
        if added > 0 && !self.shared.save(&mut cache) {
            return 0;
        }
        added
    }

    pub fn set_title(&self, url: &str, title: Option<&str>) -> bool {
        let mut cache = self.shared.cache();
        let next = clean(title, url);
        match self.shared.items(&mut cache).iter_mut().find(|h| h.url == url) {
            Some(h) if h.title != next => h.title = next,
            _ => return false,
        }
        self.save_later(&mut cache);
        true
    }

    pub fn remove(&self, id: &str) -> bool {
        self.drop_where(|h| h.id == id)
    }

    pub fn clear_since(&self, from: i64) -> bool {
        self.drop_where(|h| h.visited_at >= from)
    }

    fn drop_where(&self, gone: impl Fn(&Entry) -> bool) -> bool {
        let mut cache = self.shared.cache();
        let items = self.shared.items(&mut cache);
        let before = items.len();
        items.retain(|h| !gone(h));
        items.len() != before && self.shared.save(&mut cache)
    }

    pub fn clear(&self) -> bool {
        let mut cache = self.shared.cache();
        cache.items = Some(Vec::new());
        self.shared.save(&mut cache)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;
    use serde_json::json;
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn clearing_a_period_keeps_the_older_visits() {
        let (h, _) = make();
        h.record("https://old.example/", None, 1000);
        h.record("https://new.example/", None, 5000);
        assert!(h.clear_since(2000));
        assert_eq!(urls(&h), ["https://old.example/"]);
        assert!(!h.clear_since(2000));
    }

    fn make() -> (History, PathBuf) {
        let file = tmp().join("history.json");
        (History::new(JsonStore::new(&file, json!([]))), file)
    }

    fn reopen(file: &std::path::Path) -> History {
        History::new(JsonStore::new(file, json!([])))
    }

    #[test]
    fn visits_reach_the_disk_on_flush_and_removals_at_once() {
        let (h, file) = make();
        h.record("https://a.test/", Some("A"), 1);
        h.set_title("https://a.test/", Some("Title"));
        h.flush();
        assert_eq!(reopen(&file).list(None)[0].title, "Title");
        h.record("https://b.test/", Some("B"), 2);
        assert!(h.clear_since(2));
        assert_eq!(urls(&reopen(&file)), ["https://a.test/"]);
        assert!(h.clear());
        assert!(reopen(&file).list(None).is_empty());
    }

    #[test]
    fn a_visit_is_saved_by_itself_after_a_moment() {
        let (h, file) = make();
        h.record("https://a.test/", Some("A"), 1);
        std::thread::sleep(SAVE_DELAY * 3);
        assert_eq!(urls(&reopen(&file)), ["https://a.test/"]);
    }

    fn urls(h: &History) -> Vec<String> {
        h.list(None).into_iter().map(|e| e.url).collect()
    }

    #[test]
    fn only_http_https_and_file_are_recorded() {
        let (h, _) = make();
        for u in ["guppy://home", "javascript:alert(1)", "data:text/html,x", "chrome-error://chromewebdata/", ""] {
            assert!(!h.record(u, Some("t"), 1), "{u}");
        }
        assert!(h.record("https://a.test/", Some("A"), 1));
        assert!(h.record("file:///C:/x.html", Some("X"), 2));
        assert!(h.record("HTTP://b.test/", Some("B"), 3));
        assert_eq!(urls(&h), ["HTTP://b.test/", "file:///C:/x.html", "https://a.test/"]);
        assert!(!is_recordable("ftp://a.test/"));
        assert!(!is_recordable(&format!("https://a.test/{}", "x".repeat(2048))));
    }

    #[test]
    fn only_consecutive_duplicates_are_dropped_newest_first_with_contract_fields() {
        let (h, _) = make();
        h.record("https://a.test/", Some("A"), 1000);
        assert!(!h.record("https://a.test/", Some("A"), 2000));
        h.record("https://b.test/", Some("B"), 3000);
        assert!(h.record("https://a.test/", Some("A"), 4000));
        let items = h.list(None);
        let seen: Vec<_> = items.iter().map(|e| (e.url.as_str(), e.visited_at)).collect();
        assert_eq!(seen, [("https://a.test/", 4000), ("https://b.test/", 3000), ("https://a.test/", 1000)]);
        let v = serde_json::to_value(&items[0]).unwrap();
        let mut keys: Vec<_> = v.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["id", "title", "url", "visitedAt"]);
        assert_eq!(items.iter().map(|e| &e.id).collect::<std::collections::HashSet<_>>().len(), 3);
    }

    #[test]
    fn fallback_title_truncated_and_updated_afterwards() {
        let (h, _) = make();
        h.record("https://a.test/", Some("   "), 1);
        assert_eq!(h.list(None)[0].title, "https://a.test/");
        assert!(h.set_title("https://a.test/", Some(&"x".repeat(500))));
        assert_eq!(h.list(None)[0].title.chars().count(), 200);
        assert!(h.set_title("https://a.test/", Some("Title")));
        assert!(!h.set_title("https://a.test/", Some("Title")));
        assert!(!h.set_title("https://unknown.test/", Some("Z")));
        assert_eq!(h.list(None)[0].title, "Title");
    }

    #[test]
    fn case_insensitive_filter_on_title_and_url() {
        let (h, _) = make();
        h.record("https://a.test/cats", Some("The Fish"), 1);
        h.record("https://b.test/", Some("Other"), 2);
        assert_eq!(h.list(Some("fish")).len(), 1);
        assert_eq!(h.list(Some("B.TEST")).len(), 1);
        assert_eq!(h.list(Some("  ")).len(), 2);
        assert_eq!(h.list(Some("zzz")).len(), 0);
        assert_eq!(h.list(None).len(), 2);
    }

    #[test]
    fn single_entry_removal_clearing_and_5000_cap() {
        let (h, file) = make();
        h.record("https://a.test/", Some("A"), 1);
        h.record("https://b.test/", Some("B"), 2);
        let id = h.list(None)[0].id.clone();
        assert!(h.remove(&id));
        assert!(!h.remove(&id));
        assert_eq!(h.get(&id), None);
        assert_eq!(urls(&h), ["https://a.test/"]);
        assert!(h.clear());
        assert!(h.list(None).is_empty());
        let full: Vec<Value> = (0..5000)
            .map(|i| json!({"id": format!("i{i}"), "title": "t", "url": format!("https://x.test/{i}"), "visitedAt": i}))
            .collect();
        fs::write(&file, Value::Array(full).to_string()).unwrap();
        let h = reopen(&file);
        h.record("https://new.test/", Some("N"), 9999);
        let items = urls(&h);
        assert_eq!(items.len(), MAX_ENTRIES);
        assert_eq!(items[0], "https://new.test/");
        assert_eq!(items.last().unwrap(), "https://x.test/4998");
    }

    #[test]
    fn corrupt_file_or_invalid_entries_are_ignored() {
        let (h, file) = make();
        let raw = json!([
            null,
            {"id": "a", "title": "t", "url": "guppy://x", "visitedAt": 1},
            {"id": "b", "title": "t", "url": "https://ok.test/", "visitedAt": 1},
            {"title": "t", "url": "https://noid.test/", "visitedAt": 1},
            {"id": "c", "title": "t", "url": "https://novisit.test/"},
            {"id": "d", "title": "t", "url": "https://strvisit.test/", "visitedAt": "1"},
            {"id": "e", "title": "t", "url": "https://huge.test/", "visitedAt": 1e300},
            {"id": "f", "title": "t", "url": "https://negative.test/", "visitedAt": -5}
        ]);
        fs::write(&file, raw.to_string()).unwrap();
        let ids: Vec<_> = h.list(None).into_iter().map(|e| e.id).collect();
        assert_eq!(ids, ["b"]);
        for text in ["{not json", "null", "{\"a\":1}"] {
            fs::write(&file, text).unwrap();
            assert!(reopen(&file).list(None).is_empty(), "{text}");
        }
    }

    #[test]
    fn an_entry_without_a_title_is_readable_and_filterable() {
        let (h, file) = make();
        fs::write(&file, json!([{"id": "a", "url": "https://a.test/", "visitedAt": 1}]).to_string()).unwrap();
        assert_eq!(h.list(Some("a.test")).len(), 1);
        assert_eq!(h.list(None)[0].title, "https://a.test/");
    }

    #[test]
    fn the_1_2_0_profile_history_is_migrated_on_read() {
        let dest = tmp();
        crate::storage::migrate_legacy(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/profile-1.2.0"), &dest).unwrap();
        let h = History::new(JsonStore::new(dest.join("history.json"), json!([])));
        let items = h.list(None);
        assert_eq!(items.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), ["h3", "h2", "h1"]);
        assert_eq!(items[1].title, "https://example.com/");
        assert_eq!(h.list(Some("local")).len(), 1);
    }
}
