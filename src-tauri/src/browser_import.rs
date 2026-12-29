// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use crate::bookmarks::Bookmarks;
use crate::bookmarks_io::Node;
use crate::history::{History, Visit, MAX_ENTRIES};
use crate::sqlite::Database;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const BROWSERS: [(&str, &str, &str); 2] = [("chrome", "Google Chrome", "Google/Chrome/User Data"), ("edge", "Microsoft Edge", "Microsoft/Edge/User Data")];
const MAX_BOOKMARKS_BYTES: u64 = 20 * 1024 * 1024;
const EPOCH_OFFSET_MS: i64 = 11_644_473_600_000;

fn base() -> Option<PathBuf> {
    #[cfg(feature = "e2e")]
    if let Some(dir) = std::env::var_os("GUPPY_E2E_BROWSERS") {
        return Some(dir.into());
    }
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
}

fn profiles(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(root) else { return Vec::new() };
    let mut found: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .filter(|e| e.file_name().to_str().is_some_and(|n| n == "Default" || n.starts_with("Profile ")))
        .map(|e| e.path())
        .filter(|p| p.join("Bookmarks").is_file() || p.join("History").is_file())
        .collect();
    found.sort();
    found
}

pub fn detected() -> Vec<Value> {
    let Some(base) = base() else { return Vec::new() };
    BROWSERS.iter().filter(|(_, _, dir)| !profiles(&base.join(dir)).is_empty()).map(|(id, name, _)| json!({"id": id, "name": name})).collect()
}

fn unix_ms(chrome_microseconds: i64) -> Option<i64> {
    Some(chrome_microseconds / 1000 - EPOCH_OFFSET_MS).filter(|ms| *ms > 0)
}

fn node(item: &Value) -> Option<Node> {
    let title = item["name"].as_str().unwrap_or_default().to_string();
    let added_at = item["date_added"].as_str().and_then(|d| d.parse().ok()).and_then(unix_ms);
    match item["type"].as_str()? {
        "folder" => Some(Node::Folder { title, added_at, children: children(item) }),
        "url" => Some(Node::Bookmark { title, url: item["url"].as_str()?.to_string(), added_at }),
        _ => None,
    }
}

fn children(folder: &Value) -> Vec<Node> {
    folder["children"].as_array().map_or_else(Vec::new, |items| items.iter().filter_map(node).collect())
}

pub fn parse_bookmarks(bytes: &[u8]) -> Option<Vec<Node>> {
    let file: Value = serde_json::from_slice(bytes).ok()?;
    let roots = file.get("roots")?;
    let mut nodes = children(&roots["bookmark_bar"]);
    for key in ["other", "synced"] {
        if !children(&roots[key]).is_empty() {
            nodes.extend(node(&roots[key]));
        }
    }
    Some(nodes)
}

fn read_visits(history: &Path) -> Option<Vec<Visit>> {
    let copy = std::env::temp_dir().join(format!("guppy-import-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&copy).ok()?;
    let visits = (|| {
        std::fs::copy(history, copy.join("History")).ok()?;
        for extra in ["History-journal", "History-wal"] {
            let _ = std::fs::copy(history.with_file_name(extra), copy.join(extra));
        }
        let database = Database::open(&copy.join("History"))?;
        let mut visits = Vec::new();
        let query = format!("SELECT url, title, last_visit_time FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT {MAX_ENTRIES}");
        database.each(&query, |row| {
            if let Some(visited_at) = unix_ms(row.number(2)) {
                visits.push(Visit { url: row.text(0), title: row.text(1), visited_at });
            }
        })?;
        Some(visits)
    })();
    let _ = std::fs::remove_dir_all(&copy);
    visits
}

fn read_bookmarks(file: &Path) -> Option<Vec<Node>> {
    std::fs::metadata(file).ok().filter(|m| m.len() <= MAX_BOOKMARKS_BYTES)?;
    parse_bookmarks(&std::fs::read(file).ok()?)
}

fn import_from(root: &Path, bookmarks: &Bookmarks, history: &History) -> Value {
    let (mut nodes, mut visits, mut read, mut missed) = (Vec::new(), Vec::new(), 0, 0);
    for profile in profiles(root) {
        let file = profile.join("Bookmarks");
        if file.is_file() {
            match read_bookmarks(&file) {
                Some(found) => (nodes.extend(found), read += 1).1,
                None => missed += 1,
            }
        }
        let file = profile.join("History");
        if file.is_file() {
            match read_visits(&file) {
                Some(found) => (visits.extend(found), read += 1).1,
                None => missed += 1,
            }
        }
    }
    if read == 0 {
        return json!({"status": "error"});
    }
    let Ok(result) = bookmarks.import_tree(&nodes) else { return json!({"status": "error"}) };
    let added = history.import(visits);
    json!({"status": if missed == 0 { "ok" } else { "partial" }, "bookmarks": result.added, "history": added})
}

pub fn import(id: &str, bookmarks: &Bookmarks, history: &History) -> Value {
    match (BROWSERS.iter().find(|b| b.0 == id), base()) {
        (Some((_, _, dir)), Some(base)) => import_from(&base.join(dir), bookmarks, history),
        _ => json!({"status": "error"}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;
    use crate::storage::JsonStore;

    const FILE: &str = r#"{"roots":{"bookmark_bar":{"type":"folder","name":"Bar","children":[{"type":"url","name":"One","url":"https://one.example/","date_added":"13300000000000000"},{"type":"folder","name":"Sub","children":[{"type":"url","name":"Two","url":"https://two.example/"}]}]},"other":{"type":"folder","name":"Other","children":[{"type":"url","name":"Three","url":"https://three.example/"}]},"synced":{"type":"folder","name":"Mobile","children":[]}}}"#;

    #[test]
    fn the_bar_lands_at_the_root_and_the_other_folder_keeps_its_name() {
        let nodes = parse_bookmarks(FILE.as_bytes()).unwrap();
        assert_eq!(nodes.len(), 3);
        assert_eq!(nodes[0], Node::Bookmark { title: "One".into(), url: "https://one.example/".into(), added_at: Some(1_655_526_400_000) });
        assert!(matches!(&nodes[2], Node::Folder { title, children, .. } if title == "Other" && children.len() == 1));
        assert!(parse_bookmarks(b"not json").is_none());
    }

    #[test]
    fn a_profile_brings_its_bookmarks_and_visible_history_once() {
        let dir = tmp();
        let profile = dir.join("Default");
        std::fs::create_dir_all(&profile).unwrap();
        std::fs::write(profile.join("Bookmarks"), FILE).unwrap();
        let database = Database::create(&profile.join("History")).unwrap();
        for sql in [
            "CREATE TABLE urls (url TEXT, title TEXT, last_visit_time INTEGER, hidden INTEGER)",
            "INSERT INTO urls VALUES ('https://seen.example/', 'Seen', 13300000000000000, 0)",
            "INSERT INTO urls VALUES ('https://hidden.example/', 'Hidden', 13300000000000000, 1)",
            "INSERT INTO urls VALUES ('chrome://settings/', 'Internal', 13300000000000000, 0)",
        ] {
            database.each(sql, |_| ()).unwrap();
        }
        drop(database);
        let bookmarks = Bookmarks::new(JsonStore::ephemeral(json!([])));
        let history = History::new(JsonStore::ephemeral(json!([])));
        assert_eq!(import_from(&dir, &bookmarks, &history), json!({"status": "ok", "bookmarks": 3, "history": 1}));
        assert_eq!(history.list(None)[0].title, "Seen");
        assert_eq!(import_from(&dir, &bookmarks, &history), json!({"status": "ok", "bookmarks": 0, "history": 0}));
    }

    #[test]
    fn an_unreadable_history_still_brings_the_bookmarks() {
        let dir = tmp();
        let profile = dir.join("Profile 1");
        std::fs::create_dir_all(&profile).unwrap();
        std::fs::write(profile.join("Bookmarks"), FILE).unwrap();
        std::fs::write(profile.join("History"), "broken").unwrap();
        let bookmarks = Bookmarks::new(JsonStore::ephemeral(json!([])));
        let history = History::new(JsonStore::ephemeral(json!([])));
        assert_eq!(import_from(&dir, &bookmarks, &history)["status"], "partial");
    }
}
