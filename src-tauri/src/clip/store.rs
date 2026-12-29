// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::Clip;
use crate::storage::JsonStore;
use serde_json::{json, Value};

pub const MAX_CLIPS: usize = 50;
pub const MAX_BYTES: usize = 400 * 1024;

pub struct Clips {
    store: JsonStore,
}

fn cap(text: &mut String) -> bool {
    if text.len() <= MAX_BYTES {
        return false;
    }
    let mut end = MAX_BYTES;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text.truncate(end);
    true
}

fn fitted(mut clip: Clip) -> Result<Clip, String> {
    if clip.markdown.trim().is_empty() {
        return Err("nothing to pin".to_string());
    }
    let markdown = cap(&mut clip.markdown);
    let html = cap(&mut clip.html);
    clip.truncated = clip.truncated || markdown || html;
    Ok(clip)
}

impl Clips {
    pub fn new(store: JsonStore) -> Self {
        Self { store }
    }

    pub fn ephemeral() -> Self {
        Self { store: JsonStore::ephemeral(json!([])) }
    }

    pub fn list(&self) -> Vec<Clip> {
        match self.store.read() {
            Value::Array(items) => items.into_iter().filter_map(|item| serde_json::from_value(item).ok()).collect(),
            _ => Vec::new(),
        }
    }

    pub fn get(&self, id: &str) -> Option<Clip> {
        self.list().into_iter().find(|clip| clip.id == id)
    }

    pub fn add(&self, clip: Clip) -> Result<Clip, String> {
        let clip = fitted(clip)?;
        let mut items = self.list();
        items.retain(|old| !(old.url == clip.url && old.markdown == clip.markdown));
        items.insert(0, clip.clone());
        items.truncate(MAX_CLIPS);
        self.save(&items)?;
        Ok(clip)
    }

    pub fn clear(&self) -> Result<(), String> {
        self.save(&[])
    }

    pub fn remove(&self, id: &str) -> Result<bool, String> {
        let mut items = self.list();
        let before = items.len();
        items.retain(|clip| clip.id != id);
        if items.len() == before {
            return Ok(false);
        }
        self.save(&items)?;
        Ok(true)
    }

    fn save(&self, items: &[Clip]) -> Result<(), String> {
        let value = serde_json::to_value(items).map_err(|_| "could not save the clips".to_string())?;
        self.store.write(&value).map_err(|_| "could not save the clips".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clip::Scope;
    use crate::storage::testutil::tmp;
    use std::path::Path;

    fn open(file: &Path) -> Clips {
        Clips::new(JsonStore::new(file, json!([])))
    }

    fn clip(id: &str, url: &str, markdown: &str) -> Clip {
        Clip {
            id: id.to_string(),
            title: format!("Title {id}"),
            url: url.to_string(),
            markdown: markdown.to_string(),
            html: format!("<p>{markdown}</p>"),
            at: 1,
            scope: Scope::Page,
            truncated: false,
        }
    }

    #[test]
    fn round_trip_survives_a_new_store_newest_first() {
        let file = tmp().join("clips.json");
        let text = "caf\u{e9} \u{2615} \"quotes\"\n- item";
        open(&file).add(clip("a", "https://a.test/", text)).unwrap();
        open(&file).add(clip("b", "https://b.test/", "second")).unwrap();
        let ids: Vec<String> = open(&file).list().into_iter().map(|c| c.id).collect();
        assert_eq!(ids, ["b", "a"]);
        assert_eq!(open(&file).get("a").unwrap().markdown, text);
        assert!(open(&file).get("zz").is_none());
    }

    #[test]
    fn clear_empties_the_file() {
        let file = tmp().join("clips.json");
        open(&file).add(clip("a", "https://a.test/", "x")).unwrap();
        open(&file).clear().unwrap();
        assert!(open(&file).list().is_empty());
    }

    #[test]
    fn the_oldest_leaves_after_fifty() {
        let clips = Clips::ephemeral();
        for n in 0..MAX_CLIPS + 3 {
            clips.add(clip(&n.to_string(), "https://a.test/", &format!("text {n}"))).unwrap();
        }
        let list = clips.list();
        assert_eq!(list.len(), MAX_CLIPS);
        assert_eq!(list[0].id, (MAX_CLIPS + 2).to_string());
        assert_eq!(list.last().unwrap().id, "3");
        assert!(clips.get("0").is_none());
    }

    #[test]
    fn a_big_clip_is_cut_at_the_cap_and_flagged() {
        let clips = Clips::ephemeral();
        let big = "\u{e9}".repeat(MAX_BYTES);
        let mut item = clip("big", "https://a.test/", &big);
        item.html = "x".repeat(MAX_BYTES + 10);
        let saved = clips.add(item).unwrap();
        assert!(saved.truncated);
        assert!(saved.markdown.len() <= MAX_BYTES && saved.markdown.len() >= MAX_BYTES - 1);
        assert_eq!(saved.html.len(), MAX_BYTES);
        assert!(clips.get("big").unwrap().truncated);
        let small = clips.add(clip("small", "https://a.test/", "ok")).unwrap();
        assert!(!small.truncated);
    }

    #[test]
    fn an_empty_clip_is_refused_and_the_stock_kept() {
        let clips = Clips::ephemeral();
        clips.add(clip("a", "https://a.test/", "keep")).unwrap();
        assert!(clips.add(clip("b", "https://a.test/", " \n ")).is_err());
        assert!(clips.add(clip("c", "https://a.test/", "")).is_err());
        assert_eq!(clips.list().len(), 1);
    }

    #[test]
    fn a_corrupt_file_gives_an_empty_list_and_can_be_rewritten() {
        let dir = tmp();
        let file = dir.join("clips.json");
        std::fs::write(&file, "{ not json").unwrap();
        assert!(open(&file).list().is_empty());
        std::fs::write(&file, "{\"a\":1}").unwrap();
        assert!(open(&file).list().is_empty());
        std::fs::write(&file, "[1, {\"id\":\"x\"}]").unwrap();
        assert!(open(&file).list().is_empty());
        open(&file).add(clip("a", "https://a.test/", "fresh")).unwrap();
        assert_eq!(open(&file).list().len(), 1);
    }

    #[test]
    fn the_same_page_and_text_rises_without_a_copy() {
        let clips = Clips::ephemeral();
        clips.add(clip("a", "https://a.test/", "same")).unwrap();
        clips.add(clip("b", "https://b.test/", "other")).unwrap();
        clips.add(clip("c", "https://a.test/", "same")).unwrap();
        clips.add(clip("d", "https://a.test/", "different text")).unwrap();
        let ids: Vec<String> = clips.list().into_iter().map(|c| c.id).collect();
        assert_eq!(ids, ["d", "c", "b"]);
    }

    #[test]
    fn remove_deletes_one_and_reports_a_missing_id() {
        let clips = Clips::ephemeral();
        clips.add(clip("a", "https://a.test/", "one")).unwrap();
        clips.add(clip("b", "https://a.test/", "two")).unwrap();
        assert!(clips.remove("a").unwrap());
        assert!(!clips.remove("a").unwrap());
        assert_eq!(clips.list().len(), 1);
    }

    #[test]
    fn the_memory_store_never_creates_a_file() {
        let dir = tmp();
        let clips = Clips::ephemeral();
        clips.add(clip("a", "https://a.test/", "private")).unwrap();
        assert_eq!(clips.list().len(), 1);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        assert!(Clips::ephemeral().list().is_empty());
    }
}
