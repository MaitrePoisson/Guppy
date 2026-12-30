// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use crate::bookmarks_io::Node;
use crate::history::now_ms;
use crate::storage::JsonStore;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

pub const MAX_ITEMS: usize = 5000;
pub const MAX_DEPTH: usize = 5;
const MAX_TITLE: usize = 200;
const MAX_URL: usize = 2048;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Bookmark,
    Folder,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: Kind,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    pub parent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub added_at: Option<i64>,
}

pub fn is_bookmarkable(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    url.encode_utf16().count() <= MAX_URL && (lower.starts_with("http://") || lower.starts_with("https://"))
}

fn clean_title(title: &str) -> String {
    title.trim().chars().take(MAX_TITLE).collect()
}

fn parse(raw: &Value) -> Option<Item> {
    let id = raw.get("id")?.as_str()?;
    let folder = raw.get("type").and_then(Value::as_str) == Some("folder");
    let title = raw.get("title").and_then(Value::as_str);
    let url = raw.get("url").and_then(Value::as_str);
    let (title, url) = if folder {
        let label = clean_title(title.unwrap_or(""));
        (Some(label).filter(|t| !t.is_empty())?, None)
    } else {
        let url = url.filter(|u| is_bookmarkable(u))?;
        (title.filter(|t| !t.trim().is_empty()).unwrap_or(url).to_string(), Some(url.to_string()))
    };
    Some(Item {
        id: id.into(),
        kind: if folder { Kind::Folder } else { Kind::Bookmark },
        title,
        url,
        parent_id: raw.get("parentId").and_then(Value::as_str).map(String::from),
        added_at: raw.get("addedAt").and_then(Value::as_f64).filter(|f| f.is_finite()).map(|f| f as i64),
    })
}

fn load(raw: &Value) -> Vec<Item> {
    let Some(list) = raw.as_array() else { return Vec::new() };
    let mut seen = HashSet::new();
    let mut items: Vec<Item> = list.iter().filter_map(parse).filter(|i| seen.insert(i.id.clone())).collect();
    let index: HashMap<String, usize> = items.iter().enumerate().map(|(n, i)| (i.id.clone(), n)).collect();
    for i in 0..items.len() {
        let (mut depth, mut p) = (0, i);
        while let Some(parent) = items[p].parent_id.clone() {
            depth += 1;
            match index.get(&parent) {
                Some(&q) if items[q].kind == Kind::Folder && depth < MAX_DEPTH => p = q,
                _ => {
                    items[i].parent_id = None;
                    break;
                }
            }
        }
    }
    items
}

fn children<'a>(items: &'a [Item], parent: Option<&str>) -> impl Iterator<Item = &'a Item> {
    let parent = parent.map(String::from);
    items.iter().filter(move |i| i.parent_id == parent)
}

fn depth_of(items: &[Item], id: Option<&str>) -> usize {
    let mut depth = 0;
    let mut cur = id.and_then(|id| items.iter().find(|i| i.id == id));
    while let Some(item) = cur {
        depth += 1;
        cur = item.parent_id.as_deref().and_then(|p| items.iter().find(|i| i.id == p));
    }
    depth
}

fn height_of(items: &[Item], id: &str) -> usize {
    1 + children(items, Some(id)).map(|c| height_of(items, &c.id)).max().unwrap_or(0)
}

fn descendants(items: &[Item], id: &str) -> Vec<String> {
    children(items, Some(id)).flat_map(|c| std::iter::once(c.id.clone()).chain(descendants(items, &c.id))).collect()
}

fn need<'a>(items: &'a [Item], id: &str) -> Result<&'a Item, String> {
    items.iter().find(|i| i.id == id).ok_or_else(|| "unknown item".to_string())
}

fn check_parent(items: &[Item], parent: Option<&str>) -> Result<(), String> {
    match parent {
        Some(p) if need(items, p)?.kind != Kind::Folder => Err("parent is not a folder".into()),
        _ => Ok(()),
    }
}

fn node(items: &[Item], item: &Item) -> Value {
    let mut v = serde_json::to_value(item).unwrap_or(Value::Null);
    if item.kind == Kind::Folder {
        v["children"] = Value::Array(children(items, Some(&item.id)).map(|c| node(items, c)).collect());
    }
    v
}

fn flatten<'a>(items: &'a [Item], parent: Option<&str>, out: &mut Vec<&'a Item>) {
    for i in children(items, parent) {
        match i.kind {
            Kind::Folder => flatten(items, Some(&i.id), out),
            Kind::Bookmark => out.push(i),
        }
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct ImportResult {
    pub added: usize,
    pub duplicates: usize,
    pub skipped: usize,
}

fn import_nodes(items: &mut Vec<Item>, nodes: &[Node], parent: Option<&str>, depth: usize, result: &mut ImportResult) {
    for node in nodes {
        let (title, added) = match node {
            Node::Folder { title, added_at, .. } => (clean_title(title), *added_at),
            Node::Bookmark { title, added_at, .. } => (clean_title(title), *added_at),
        };
        let at = added.unwrap_or_else(now_ms);
        let existing = match node {
            Node::Folder { .. } if title.is_empty() => {
                result.skipped += 1;
                continue;
            }
            Node::Bookmark { url, .. } if !is_bookmarkable(url) => {
                result.skipped += 1;
                continue;
            }
            Node::Bookmark { url, .. } => {
                if items.iter().any(|i| i.parent_id.as_deref() == parent && i.url.as_deref() == Some(url)) {
                    result.duplicates += 1;
                    continue;
                }
                None
            }
            Node::Folder { .. } => items.iter().find(|i| i.kind == Kind::Folder && i.parent_id.as_deref() == parent && i.title == title).map(|i| i.id.clone()),
        };
        let id = match existing {
            Some(id) => id,
            None => {
                if depth + 1 > MAX_DEPTH || items.len() >= MAX_ITEMS {
                    result.skipped += 1;
                    continue;
                }
                let id = uuid::Uuid::new_v4().to_string();
                let (kind, url, title) = match node {
                    Node::Folder { .. } => (Kind::Folder, None, title),
                    Node::Bookmark { url, .. } => (Kind::Bookmark, Some(url.clone()), if title.is_empty() { url.clone() } else { title }),
                };
                if kind == Kind::Bookmark {
                    result.added += 1;
                }
                items.push(Item { id: id.clone(), kind, title, url, parent_id: parent.map(String::from), added_at: Some(at) });
                id
            }
        };
        if let Node::Folder { children, .. } = node {
            import_nodes(items, children, Some(&id), depth + 1, result);
        }
    }
}

type Listener = Box<dyn Fn() + Send + Sync>;

pub struct Bookmarks {
    store: JsonStore,
    cache: Mutex<Option<Vec<Item>>>,
    listeners: Mutex<Vec<Listener>>,
}

impl Bookmarks {
    pub fn new(store: JsonStore) -> Self {
        Self { store, cache: Mutex::default(), listeners: Mutex::new(Vec::new()) }
    }

    pub fn on_change(&self, listener: impl Fn() + Send + Sync + 'static) {
        self.listeners.lock().unwrap_or_else(|e| e.into_inner()).push(Box::new(listener));
    }

    fn cached<R>(&self, read: impl FnOnce(&[Item]) -> R) -> R {
        let mut cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        read(cache.get_or_insert_with(|| load(&self.store.read())))
    }

    fn items(&self) -> Vec<Item> {
        self.cached(<[Item]>::to_vec)
    }

    fn mutate<R>(&self, change: impl FnOnce(&mut Vec<Item>) -> Result<(bool, R), String>) -> Result<R, String> {
        let mut cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        let written = self
            .store
            .update(|raw| {
                let mut items = load(&raw);
                match change(&mut items) {
                    Ok((true, r)) => (Some(serde_json::to_value(&items).unwrap_or_else(|_| json!([]))), Ok((true, r))),
                    Ok((false, r)) => (None, Ok((false, r))),
                    Err(e) => (None, Err(e)),
                }
            });
        *cache = None;
        drop(cache);
        let outcome = written.map_err(|e| format!("write failed: {e}"))??;
        if outcome.0 {
            for f in self.listeners.lock().unwrap_or_else(|e| e.into_inner()).iter() {
                f();
            }
        }
        Ok(outcome.1)
    }

    pub fn touch(&self) {
        for f in self.listeners.lock().unwrap_or_else(|e| e.into_inner()).iter() {
            f();
        }
    }

    pub fn tree(&self) -> Vec<Value> {
        let items = self.items();
        children(&items, None).map(|i| node(&items, i)).collect()
    }

    pub fn list(&self) -> Vec<Item> {
        let items = self.items();
        let mut out = Vec::new();
        flatten(&items, None, &mut out);
        out.into_iter().cloned().collect()
    }

    pub fn has(&self, url: &str) -> bool {
        self.cached(|items| items.iter().any(|b| b.kind == Kind::Bookmark && b.url.as_deref() == Some(url)))
    }

    pub fn toggle(&self, url: &str, title: Option<&str>) -> Result<bool, String> {
        if !is_bookmarkable(url) {
            return Err("url not bookmarkable".into());
        }
        self.mutate(|items| {
            if items.iter().any(|b| b.url.as_deref() == Some(url)) {
                items.retain(|b| b.url.as_deref() != Some(url));
                return Ok((true, false));
            }
            if items.len() >= MAX_ITEMS {
                return Err("too many bookmarks".into());
            }
            let label = clean_title(title.unwrap_or(""));
            items.push(Item {
                id: uuid::Uuid::new_v4().to_string(),
                kind: Kind::Bookmark,
                title: if label.is_empty() { url.into() } else { label },
                url: Some(url.into()),
                parent_id: None,
                added_at: Some(now_ms()),
            });
            Ok((true, true))
        })
    }

    pub fn add_folder(&self, title: &str, parent: Option<&str>) -> Result<Item, String> {
        let label = clean_title(title);
        if label.is_empty() {
            return Err("empty title".into());
        }
        self.mutate(|items| {
            check_parent(items, parent)?;
            if items.len() >= MAX_ITEMS {
                return Err("too many bookmarks".into());
            }
            if depth_of(items, parent) + 1 > MAX_DEPTH {
                return Err("too deep".into());
            }
            let folder = Item {
                id: uuid::Uuid::new_v4().to_string(),
                kind: Kind::Folder,
                title: label,
                url: None,
                parent_id: parent.map(String::from),
                added_at: Some(now_ms()),
            };
            items.push(folder.clone());
            Ok((true, folder))
        })
    }

    pub fn rename(&self, id: &str, title: &str) -> Result<bool, String> {
        let label = clean_title(title);
        if label.is_empty() {
            return Err("empty title".into());
        }
        self.mutate(|items| {
            need(items, id)?;
            items.iter_mut().filter(|i| i.id == id).for_each(|i| i.title = label.clone());
            Ok((true, true))
        })
    }

    pub fn move_item(&self, id: &str, parent: Option<&str>, index: Option<i64>) -> Result<bool, String> {
        self.mutate(|items| {
            need(items, id)?;
            check_parent(items, parent)?;
            if parent.is_some_and(|p| p == id || descendants(items, id).iter().any(|d| d == p)) {
                return Err("cannot move a folder into itself".into());
            }
            if depth_of(items, parent) + height_of(items, id) > MAX_DEPTH {
                return Err("too deep".into());
            }
            let at = items.iter().position(|i| i.id == id).unwrap_or(0);
            let mut item = items.remove(at);
            item.parent_id = parent.map(String::from);
            let sibling = index
                .and_then(|n| usize::try_from(n).ok())
                .and_then(|n| children(items, parent).nth(n).map(|s| s.id.clone()));
            let at = sibling.and_then(|s| items.iter().position(|i| i.id == s)).unwrap_or(items.len());
            items.insert(at, item);
            Ok((true, true))
        })
    }

    pub fn import_tree(&self, nodes: &[Node]) -> Result<ImportResult, String> {
        self.mutate(|items| {
            let before = items.len();
            let mut result = ImportResult::default();
            import_nodes(items, nodes, None, 0, &mut result);
            Ok((items.len() > before, result))
        })
    }

    pub fn remove(&self, id: &str) -> Result<bool, String> {
        self.mutate(|items| {
            if !items.iter().any(|i| i.id == id) {
                return Ok((false, false));
            }
            let gone: HashSet<String> = std::iter::once(id.to_string()).chain(descendants(items, id)).collect();
            items.retain(|i| !gone.contains(&i.id));
            Ok((true, true))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    fn make() -> (Bookmarks, PathBuf) {
        let file = tmp().join("bookmarks.json");
        (Bookmarks::new(JsonStore::new(&file, json!([]))), file)
    }

    fn titles(nodes: &[Value]) -> Value {
        Value::Array(
            nodes
                .iter()
                .map(|n| match n.get("children") {
                    Some(c) => json!([n["title"], titles(c.as_array().unwrap())]),
                    None => n["title"].clone(),
                })
                .collect(),
        )
    }

    fn flat_titles(bm: &Bookmarks) -> Vec<String> {
        bm.list().into_iter().map(|b| b.title).collect()
    }

    fn add(bm: &Bookmarks, host: &str) -> Item {
        bm.toggle(&format!("https://{host}.test/"), Some(host)).unwrap();
        bm.list().into_iter().find(|b| b.title == host).unwrap()
    }

    #[test]
    fn toggle_adds_then_removes_unique_per_url() {
        let (bm, _) = make();
        assert_eq!(bm.toggle("https://a.test/", Some("A")), Ok(true));
        assert!(bm.has("https://a.test/"));
        assert_eq!(bm.list().len(), 1);
        assert_eq!(bm.toggle("https://a.test/", Some("A again")), Ok(false));
        assert!(!bm.has("https://a.test/"));
        assert!(bm.list().is_empty());
    }

    #[test]
    fn toggle_appends_to_the_root_with_contract_fields_and_fallback_title() {
        let (bm, _) = make();
        bm.toggle("https://a.test/", Some("A")).unwrap();
        bm.toggle("http://x.test/p", Some("   ")).unwrap();
        let items = bm.list();
        let (a, b) = (&items[0], &items[1]);
        assert_eq!(a.url.as_deref(), Some("https://a.test/"));
        assert_eq!(b.title, "http://x.test/p");
        let v = serde_json::to_value(a).unwrap();
        let mut keys: Vec<_> = v.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["addedAt", "id", "parentId", "title", "type", "url"]);
        assert_eq!(v["type"], "bookmark");
        assert_eq!(v["parentId"], Value::Null);
        assert_ne!(a.id, b.id);
        bm.toggle("https://n.test/", None).unwrap();
        assert_eq!(bm.list()[2].title, "https://n.test/");
    }

    #[test]
    fn title_is_trimmed_and_cut_to_200_characters() {
        let (bm, _) = make();
        bm.toggle("https://a.test/", Some(&format!("  {}", "x".repeat(300)))).unwrap();
        assert_eq!(bm.list()[0].title.chars().count(), 200);
        let f = bm.add_folder(&"y".repeat(250), None).unwrap();
        assert_eq!(f.title.chars().count(), 200);
        bm.rename(&f.id, &"z".repeat(250)).unwrap();
        assert_eq!(bm.tree()[0]["title"].as_str().unwrap().chars().count(), 200);
    }

    #[test]
    fn persistence_removal_by_id_and_unknown_id_ignored() {
        let (bm, file) = make();
        bm.toggle("https://a.test/", Some("A")).unwrap();
        let again = Bookmarks::new(JsonStore::new(&file, json!([])));
        assert_eq!(again.list().len(), 1);
        assert_eq!(again.remove("unknown"), Ok(false));
        assert_eq!(again.remove(&again.list()[0].id), Ok(true));
        assert!(Bookmarks::new(JsonStore::new(&file, json!([]))).list().is_empty());
    }

    #[test]
    fn non_bookmarkable_urls_rejected_corrupt_file_and_invalid_entries_ignored() {
        let (bm, file) = make();
        let long = format!("https://x/{}", "a".repeat(3000));
        for u in ["guppy://home", "javascript:alert(1)", "ftp://x", "file:///x.html", "", long.as_str()] {
            assert_eq!(bm.toggle(u, Some("t")), Err("url not bookmarkable".into()), "{u}");
            assert!(!is_bookmarkable(u));
        }
        assert!(is_bookmarkable("HTTPS://A.TEST/"));
        let reopen = || Bookmarks::new(JsonStore::new(&file, json!([])));
        fs::write(&file, "{ not json").unwrap();
        assert!(reopen().list().is_empty());
        let raw = json!([
            {"id": "ok", "title": "t", "url": "https://ok.test/"},
            {"id": 1, "url": "https://x/"},
            {"id": "js", "url": "javascript:1"},
            {"id": "f", "type": "folder", "title": "  "},
            null
        ]);
        fs::write(&file, raw.to_string()).unwrap();
        let bm = reopen();
        assert_eq!(bm.list().iter().map(|b| b.id.as_str()).collect::<Vec<_>>(), ["ok"]);
        assert_eq!(bm.tree().iter().map(|b| b["id"].as_str().unwrap()).collect::<Vec<_>>(), ["ok"]);
    }

    #[test]
    fn old_format_reads_as_root_bookmarks_and_is_not_rewritten() {
        let (bm, file) = make();
        let old = json!([
            {"id": "n", "title": "New", "url": "https://n.test/", "addedAt": 2},
            {"id": "o", "title": "Old", "url": "https://o.test/", "addedAt": 1}
        ])
        .to_string();
        fs::write(&file, &old).unwrap();
        let t = bm.tree();
        let seen: Vec<_> = t.iter().map(|n| (n["id"].as_str().unwrap(), n["type"].as_str().unwrap(), n["parentId"].is_null(), n["title"].as_str().unwrap())).collect();
        assert_eq!(seen, [("n", "bookmark", true, "New"), ("o", "bookmark", true, "Old")]);
        assert!(bm.has("https://o.test/"));
        assert_eq!(fs::read_to_string(&file).unwrap(), old);
        bm.toggle("https://z.test/", Some("Z")).unwrap();
        let saved: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        let saved: Vec<_> = saved.as_array().unwrap().iter().map(|i| (i["type"].as_str().unwrap().to_string(), i["parentId"].is_null())).collect();
        assert_eq!(saved, vec![("bookmark".to_string(), true); 3]);
        assert_eq!(bm.list().iter().map(|b| b.id.as_str()).take(2).collect::<Vec<_>>(), ["n", "o"]);
    }

    #[test]
    fn duplicate_ids_keep_the_first_entry() {
        let (bm, file) = make();
        let raw = json!([
            {"id": "d", "title": "First", "url": "https://a.test/"},
            {"id": "d", "title": "Second", "url": "https://b.test/"}
        ]);
        fs::write(&file, raw.to_string()).unwrap();
        assert_eq!(flat_titles(&bm), ["First"]);
    }

    #[test]
    fn the_1_2_0_profile_bookmarks_are_read_as_root_bookmarks() {
        let dest = tmp();
        crate::storage::migrate_legacy(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/profile-1.2.0"), &dest).unwrap();
        let bm = Bookmarks::new(JsonStore::new(dest.join("bookmarks.json"), json!([])));
        let items = bm.list();
        assert_eq!(items.iter().map(|b| (b.id.as_str(), b.kind, b.parent_id.clone())).collect::<Vec<_>>(), [("b1", Kind::Bookmark, None), ("b2", Kind::Bookmark, None)]);
        assert_eq!(items[0].added_at, Some(1_700_000_000_000));
    }

    #[test]
    fn folders_tree_shape_and_flat_list_in_tree_order() {
        let (bm, _) = make();
        bm.toggle("https://a.test/", Some("A")).unwrap();
        let f = bm.add_folder("Work", None).unwrap();
        let sub = bm.add_folder("Sub", Some(&f.id)).unwrap();
        let b = add(&bm, "B");
        bm.move_item(&b.id, Some(&sub.id), Some(0)).unwrap();
        assert_eq!(titles(&bm.tree()), json!(["A", ["Work", [["Sub", ["B"]]]]]));
        assert_eq!(flat_titles(&bm), ["A", "B"]);
        assert_eq!(bm.tree()[1]["type"], "folder");
        assert!(bm.has("https://B.test/"));
    }

    #[test]
    fn rename_refused_on_empty_title_or_unknown_id() {
        let (bm, _) = make();
        let f = bm.add_folder("Old", None).unwrap();
        assert_eq!(bm.rename(&f.id, "  New  "), Ok(true));
        assert_eq!(bm.tree()[0]["title"], "New");
        assert_eq!(bm.rename(&f.id, "   "), Err("empty title".into()));
        assert_eq!(bm.rename("nope", "x"), Err("unknown item".into()));
        assert_eq!(bm.add_folder("", None), Err("empty title".into()));
        assert_eq!(bm.tree()[0]["title"], "New");
    }

    #[test]
    fn move_reorders_among_siblings_and_clamps_the_index() {
        let (bm, _) = make();
        let [a, b, c] = ["a", "b", "c"].map(|n| add(&bm, n));
        bm.move_item(&c.id, None, Some(0)).unwrap();
        assert_eq!(flat_titles(&bm), ["c", "a", "b"]);
        bm.move_item(&c.id, None, Some(99)).unwrap();
        assert_eq!(flat_titles(&bm), ["a", "b", "c"]);
        bm.move_item(&a.id, None, Some(1)).unwrap();
        assert_eq!(flat_titles(&bm), ["b", "a", "c"]);
        bm.move_item(&b.id, None, Some(-4)).unwrap();
        assert_eq!(flat_titles(&bm), ["a", "c", "b"]);
        bm.move_item(&b.id, None, None).unwrap();
        assert_eq!(flat_titles(&bm), ["a", "c", "b"]);
    }

    #[test]
    fn move_into_a_folder_between_folders_and_back_to_the_root() {
        let (bm, _) = make();
        let a = add(&bm, "A");
        let f1 = bm.add_folder("F1", None).unwrap();
        let f2 = bm.add_folder("F2", None).unwrap();
        bm.move_item(&a.id, Some(&f1.id), Some(0)).unwrap();
        assert_eq!(titles(&bm.tree()), json!([["F1", ["A"]], ["F2", []]]));
        bm.move_item(&a.id, Some(&f2.id), Some(0)).unwrap();
        assert_eq!(titles(&bm.tree()), json!([["F1", []], ["F2", ["A"]]]));
        bm.move_item(&a.id, None, Some(0)).unwrap();
        assert_eq!(titles(&bm.tree()), json!(["A", ["F1", []], ["F2", []]]));
    }

    #[test]
    fn move_refuses_unknown_parent_bookmark_parent_and_cycles() {
        let (bm, _) = make();
        let a = add(&bm, "A");
        let f = bm.add_folder("F", None).unwrap();
        let g = bm.add_folder("G", Some(&f.id)).unwrap();
        assert_eq!(bm.move_item(&a.id, Some("nope"), Some(0)), Err("unknown item".into()));
        assert_eq!(bm.move_item(&a.id, Some(&a.id), Some(0)), Err("parent is not a folder".into()));
        assert_eq!(bm.add_folder("X", Some(&a.id)), Err("parent is not a folder".into()));
        assert_eq!(bm.add_folder("X", Some("nope")), Err("unknown item".into()));
        assert_eq!(bm.move_item("nope", None, Some(0)), Err("unknown item".into()));
        assert_eq!(bm.move_item(&f.id, Some(&f.id), Some(0)), Err("cannot move a folder into itself".into()));
        assert_eq!(bm.move_item(&f.id, Some(&g.id), Some(0)), Err("cannot move a folder into itself".into()));
        assert_eq!(titles(&bm.tree()), json!(["A", ["F", [["G", []]]]]));
    }

    #[test]
    fn depth_limited_to_5_also_for_a_moved_folder_with_content() {
        let (bm, _) = make();
        let mut chain: Vec<Item> = Vec::new();
        for i in 1..=5 {
            let parent = chain.last().map(|p| p.id.clone());
            chain.push(bm.add_folder(&format!("d{i}"), parent.as_deref()).unwrap());
        }
        assert_eq!(bm.add_folder("d6", Some(&chain[4].id)), Err("too deep".into()));
        let loose = bm.add_folder("loose", None).unwrap();
        let a = add(&bm, "A");
        bm.move_item(&a.id, Some(&loose.id), Some(0)).unwrap();
        assert_eq!(bm.move_item(&loose.id, Some(&chain[4].id), Some(0)), Err("too deep".into()));
        let lone = bm.add_folder("lone", None).unwrap();
        assert_eq!(bm.move_item(&lone.id, Some(&chain[4].id), Some(0)), Err("too deep".into()));
        assert_eq!(bm.move_item(&lone.id, Some(&chain[3].id), Some(0)), Ok(true));
    }

    #[test]
    fn removing_a_folder_removes_its_whole_content() {
        let (bm, _) = make();
        bm.toggle("https://keep.test/", Some("keep")).unwrap();
        let f = bm.add_folder("F", None).unwrap();
        let g = bm.add_folder("G", Some(&f.id)).unwrap();
        let inner = add(&bm, "in");
        bm.move_item(&inner.id, Some(&g.id), Some(0)).unwrap();
        assert_eq!(bm.remove(&f.id), Ok(true));
        assert_eq!(titles(&bm.tree()), json!(["keep"]));
        assert!(!bm.has("https://in.test/"));
    }

    #[test]
    fn toggle_off_removes_a_bookmark_that_lives_in_a_folder() {
        let (bm, _) = make();
        let f = bm.add_folder("F", None).unwrap();
        let a = add(&bm, "A");
        bm.move_item(&a.id, Some(&f.id), Some(0)).unwrap();
        assert_eq!(bm.toggle("https://A.test/", Some("A")), Ok(false));
        assert_eq!(titles(&bm.tree()), json!([["F", []]]));
    }

    #[test]
    fn capped_at_5000_items() {
        let (bm, file) = make();
        let items: Vec<Value> = (0..5000).map(|i| json!({"id": format!("i{i}"), "type": "bookmark", "title": "t", "url": format!("https://h{i}.test/"), "parentId": null, "addedAt": 1})).collect();
        fs::write(&file, Value::Array(items).to_string()).unwrap();
        assert_eq!(bm.toggle("https://more.test/", Some("m")), Err("too many bookmarks".into()));
        assert_eq!(bm.add_folder("more", None), Err("too many bookmarks".into()));
        assert_eq!(bm.remove("i0"), Ok(true));
        assert_eq!(bm.toggle("https://more.test/", Some("m")), Ok(true));
    }

    #[test]
    fn a_damaged_file_falls_back_to_the_root() {
        let (bm, file) = make();
        let it = |id: &str, kind: &str, parent: Option<&str>| {
            let mut v = json!({"id": id, "type": kind, "title": id, "parentId": parent});
            if kind == "bookmark" {
                v["url"] = json!(format!("https://{id}.test/"));
            }
            v
        };
        let mut raw = vec![it("orphan", "bookmark", Some("ghost")), it("b", "bookmark", None), it("under-b", "bookmark", Some("b")), it("x", "folder", Some("y")), it("y", "folder", Some("x")), it("self", "folder", Some("self"))];
        let ids = ["c1", "c2", "c3", "c4", "c5", "c6"];
        for (n, id) in ids.iter().enumerate() {
            raw.push(it(id, "folder", n.checked_sub(1).map(|p| ids[p])));
        }
        fs::write(&file, Value::Array(raw).to_string()).unwrap();
        let roots: Vec<String> = bm.tree().iter().map(|n| n["id"].as_str().unwrap().to_string()).collect();
        for id in ["orphan", "under-b", "b", "self", "c1", "c6"] {
            assert!(roots.iter().any(|r| r == id), "{id} not at the root: {roots:?}");
        }
        assert!(roots.iter().any(|r| r == "x" || r == "y"));
        assert_eq!(bm.list().len(), 3);
    }

    #[test]
    fn on_change_fires_once_per_successful_write_never_on_a_refused_one() {
        let (bm, _) = make();
        let n = Arc::new(AtomicUsize::new(0));
        let seen = Arc::clone(&n);
        bm.on_change(move || {
            seen.fetch_add(1, Ordering::SeqCst);
        });
        bm.toggle("https://a.test/", Some("A")).unwrap();
        let f = bm.add_folder("F", None).unwrap();
        bm.rename(&f.id, "G").unwrap();
        bm.move_item(&bm.list()[0].id, Some(&f.id), Some(0)).unwrap();
        bm.remove(&f.id).unwrap();
        assert_eq!(n.load(Ordering::SeqCst), 5);
        assert!(bm.rename("nope", "x").is_err());
        assert_eq!(bm.remove("nope"), Ok(false));
        assert_eq!(n.load(Ordering::SeqCst), 5);
    }

    #[test]
    fn concurrent_toggles_lose_nothing() {
        let (bm, _) = make();
        let bm = Arc::new(bm);
        let threads: Vec<_> = (0..8)
            .map(|t| {
                let bm = Arc::clone(&bm);
                std::thread::spawn(move || {
                    for i in 0..10 {
                        bm.toggle(&format!("https://t{t}-{i}.test/"), None).unwrap();
                    }
                })
            })
            .collect();
        threads.into_iter().for_each(|t| t.join().unwrap());
        assert_eq!(bm.list().len(), 80);
    }
}
