// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use crate::bookmarks::Bookmarks;
use crate::bookmarks_io::Node;
use crate::favicons::{data_uri, Favicons};
use crate::history::{History, Visit, MAX_ENTRIES};
use crate::sqlite::Database;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

const BROWSERS: [(&str, &str, &str); 2] = [("chrome", "Google Chrome", "Google/Chrome/User Data"), ("edge", "Microsoft Edge", "Microsoft/Edge/User Data")];
const BOOKMARK_FILES: [&str; 2] = ["Bookmarks", "AccountBookmarks"];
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
        .filter(|p| BOOKMARK_FILES.iter().chain(&["History"]).any(|f| p.join(f).is_file()))
        .collect();
    found.sort();
    found
}

fn label(browser: &str, state: &Value, folder: &str, several: bool) -> String {
    let info = &state["profile"]["info_cache"][folder];
    let name = info["name"].as_str().filter(|n| !n.is_empty()).unwrap_or(folder);
    match info["user_name"].as_str().filter(|u| !u.is_empty()) {
        Some(account) if several => format!("{browser} : {name} ({account})"),
        _ if several => format!("{browser} : {name}"),
        _ => browser.to_string(),
    }
}

fn listed(base: &Path) -> Vec<Value> {
    let mut found = Vec::new();
    for (id, browser, dir) in BROWSERS {
        let root = base.join(dir);
        let state: Value = std::fs::read(root.join("Local State")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let folders = profiles(&root);
        for folder in folders.iter().filter_map(|p| p.file_name()?.to_str()) {
            found.push(json!({"id": format!("{id}/{folder}"), "name": label(browser, &state, folder, folders.len() > 1)}));
        }
    }
    found
}

pub fn detected() -> Vec<Value> {
    base().map(|base| listed(&base)).unwrap_or_default()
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

fn with_copy<T>(file: &Path, read: impl FnOnce(&Database) -> Option<T>) -> Option<T> {
    let copy = std::env::temp_dir().join(format!("guppy-import-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&copy).ok()?;
    let name = file.file_name()?.to_str()?;
    let found = (|| {
        std::fs::copy(file, copy.join(name)).ok()?;
        for suffix in ["-journal", "-wal"] {
            let extra = format!("{name}{suffix}");
            let _ = std::fs::copy(file.with_file_name(&extra), copy.join(&extra));
        }
        read(&Database::open(&copy.join(name))?)
    })();
    let _ = std::fs::remove_dir_all(&copy);
    found
}

fn read_visits(history: &Path) -> Option<Vec<Visit>> {
    with_copy(history, |database| {
        let local = format!("SELECT u.url, u.title, MAX(v.visit_time) FROM urls u JOIN visits v ON v.url = u.id WHERE u.hidden = 0 AND COALESCE(v.originator_cache_guid, '') = '' GROUP BY u.id ORDER BY 3 DESC LIMIT {MAX_ENTRIES}");
        let unsynced = format!("SELECT url, title, last_visit_time FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT {MAX_ENTRIES}");
        [local, unsynced].iter().find_map(|query| {
            let mut visits = Vec::new();
            database.each(query, |row| {
                if let Some(visited_at) = unix_ms(row.number(2)) {
                    visits.push(Visit { url: row.text(0), title: row.text(1), visited_at });
                }
            })?;
            Some(visits)
        })
    })
}

fn read_icons(file: &Path, wanted: &mut HashSet<String>) -> Vec<(String, String)> {
    with_copy(file, |database| {
        let mut icons = Vec::new();
        let query = "SELECT m.page_url, b.image_data FROM icon_mapping m JOIN favicon_bitmaps b ON b.icon_id = m.icon_id WHERE b.width <= 64 ORDER BY b.width DESC";
        database.each(query, |row| {
            let url = row.text(0);
            if wanted.contains(&url) {
                if let Some(icon) = data_uri(&row.bytes(1)) {
                    wanted.remove(&url);
                    icons.push((url, icon));
                }
            }
        })?;
        Some(icons)
    })
    .unwrap_or_default()
}

fn addresses(nodes: &[Node], into: &mut HashSet<String>) {
    for node in nodes {
        match node {
            Node::Folder { children, .. } => addresses(children, into),
            Node::Bookmark { url, .. } => {
                into.insert(url.clone());
            }
        }
    }
}

fn read_bookmarks(file: &Path) -> Option<Vec<Node>> {
    std::fs::metadata(file).ok().filter(|m| m.len() <= MAX_BOOKMARKS_BYTES)?;
    parse_bookmarks(&std::fs::read(file).ok()?)
}

fn import_from(profile: &Path, bookmarks: &Bookmarks, history: &History, favicons: &Favicons) -> Value {
    let (mut nodes, mut visits, mut read, mut missed) = (Vec::new(), Vec::new(), 0, 0);
    for file in BOOKMARK_FILES.map(|name| profile.join(name)).iter().filter(|f| f.is_file()) {
        match read_bookmarks(file) {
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
    if read == 0 {
        return json!({"status": "error"});
    }
    let Ok(result) = bookmarks.import_tree(&nodes) else { return json!({"status": "error"}) };
    let added = history.import(visits);
    let mut wanted = HashSet::new();
    addresses(&nodes, &mut wanted);
    let file = profile.join("Favicons");
    if file.is_file() && favicons.set(read_icons(&file, &mut wanted)) > 0 {
        bookmarks.touch();
    }
    json!({"status": if missed == 0 { "ok" } else { "partial" }, "bookmarks": result.added, "history": added})
}

fn profile_of(base: &Path, id: &str) -> Option<PathBuf> {
    let (browser, folder) = id.split_once('/')?;
    let (_, _, dir) = BROWSERS.iter().find(|b| b.0 == browser)?;
    profiles(&base.join(dir)).into_iter().find(|p| p.file_name().is_some_and(|n| n == folder))
}

pub fn import(id: &str, bookmarks: &Bookmarks, history: &History, favicons: &Favicons) -> Value {
    match base().and_then(|base| profile_of(&base, id)) {
        Some(profile) => import_from(&profile, bookmarks, history, favicons),
        None => json!({"status": "error"}),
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
        let database = Database::create(&profile.join("Favicons")).unwrap();
        for sql in [
            "CREATE TABLE icon_mapping (page_url TEXT, icon_id INTEGER)",
            "CREATE TABLE favicon_bitmaps (icon_id INTEGER, image_data BLOB, width INTEGER)",
            "INSERT INTO icon_mapping VALUES ('https://one.example/', 1)",
            "INSERT INTO favicon_bitmaps VALUES (1, x'89504e4701', 16)",
        ] {
            database.each(sql, |_| ()).unwrap();
        }
        drop(database);
        let bookmarks = Bookmarks::new(JsonStore::ephemeral(json!([])));
        let history = History::new(JsonStore::ephemeral(json!([])));
        let favicons = Favicons::new(JsonStore::ephemeral(json!({})));
        assert_eq!(import_from(&profile, &bookmarks, &history, &favicons), json!({"status": "ok", "bookmarks": 3, "history": 1}));
        assert_eq!(history.list(None)[0].title, "Seen");
        let mut tree = bookmarks.tree();
        favicons.decorate(&mut tree);
        assert_eq!(tree[0]["icon"], json!("data:image/png;base64,iVBORwE="));
        assert_eq!(import_from(&profile, &bookmarks, &history, &favicons), json!({"status": "ok", "bookmarks": 0, "history": 0}));
    }

    #[test]
    fn a_signed_in_profile_brings_the_bookmarks_of_its_account() {
        let dir = tmp();
        let profile = dir.join("Default");
        std::fs::create_dir_all(&profile).unwrap();
        std::fs::write(profile.join("AccountBookmarks"), FILE).unwrap();
        let bookmarks = Bookmarks::new(JsonStore::ephemeral(json!([])));
        let history = History::new(JsonStore::ephemeral(json!([])));
        let favicons = Favicons::new(JsonStore::ephemeral(json!({})));
        assert_eq!(import_from(&profile, &bookmarks, &history, &favicons), json!({"status": "ok", "bookmarks": 3, "history": 0}));
    }

    #[test]
    fn visits_synced_from_another_device_are_left_out() {
        let dir = tmp();
        let database = Database::create(&dir.join("History")).unwrap();
        for sql in [
            "CREATE TABLE urls (id INTEGER, url TEXT, title TEXT, last_visit_time INTEGER, hidden INTEGER)",
            "CREATE TABLE visits (url INTEGER, visit_time INTEGER, originator_cache_guid TEXT)",
            "INSERT INTO urls VALUES (1, 'https://here.example/', 'Here', 13400000000000000, 0)",
            "INSERT INTO urls VALUES (2, 'https://there.example/', 'There', 13400000000000000, 0)",
            "INSERT INTO visits VALUES (1, 13300000000000000, '')",
            "INSERT INTO visits VALUES (1, 13400000000000000, 'remote')",
            "INSERT INTO visits VALUES (2, 13400000000000000, 'remote')",
        ] {
            database.each(sql, |_| ()).unwrap();
        }
        drop(database);
        let visits = read_visits(&dir.join("History")).unwrap();
        assert_eq!(visits.len(), 1);
        assert_eq!((visits[0].url.as_str(), visits[0].visited_at), ("https://here.example/", 1_655_526_400_000));
    }

    #[test]
    fn each_profile_is_offered_by_its_name_and_only_a_listed_one_is_read() {
        let dir = tmp();
        let root = dir.join("Google/Chrome/User Data");
        for folder in ["Default", "Profile 1"] {
            std::fs::create_dir_all(root.join(folder)).unwrap();
            std::fs::write(root.join(folder).join("Bookmarks"), FILE).unwrap();
        }
        std::fs::write(root.join("Local State"), r#"{"profile":{"info_cache":{"Default":{"name":"Home","user_name":"a@b.example"},"Profile 1":{"name":"Work"}}}}"#).unwrap();
        assert_eq!(listed(&dir), [json!({"id": "chrome/Default", "name": "Google Chrome : Home (a@b.example)"}), json!({"id": "chrome/Profile 1", "name": "Google Chrome : Work"})]);
        assert!(profile_of(&dir, "chrome/Profile 1").is_some());
        assert!(profile_of(&dir, "chrome/..").is_none());
        assert!(profile_of(&dir, "opera/Default").is_none());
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
        let favicons = Favicons::new(JsonStore::ephemeral(json!({})));
        assert_eq!(import_from(&profile, &bookmarks, &history, &favicons)["status"], "partial");
    }
}
