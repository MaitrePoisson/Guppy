// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::storage::JsonStore;
use serde_json::Value;

pub const MAX_CHARS: usize = 20_000;

pub struct Notes {
    store: JsonStore,
}

impl Notes {
    pub fn new(store: JsonStore) -> Self {
        Self { store }
    }

    pub fn get(&self) -> String {
        self.store.read().as_str().unwrap_or_default().to_string()
    }

    pub fn set(&self, text: &str) -> Result<(), String> {
        if text.chars().count() > MAX_CHARS {
            return Err(format!("note too long (max {MAX_CHARS} characters)"));
        }
        self.store.write(&Value::String(text.to_string())).map_err(|_| "could not save the note".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;
    use serde_json::json;

    fn open(file: &std::path::Path) -> Notes {
        Notes::new(JsonStore::new(file, json!("")))
    }

    #[test]
    fn round_trip_survives_a_new_store() {
        let file = tmp().join("notes.json");
        let text = "Shopping:\n- milk\n- caf\u{e9} \u{2615} \"quotes\"";
        open(&file).set(text).unwrap();
        assert_eq!(open(&file).get(), text);
        open(&file).set("").unwrap();
        assert_eq!(open(&file).get(), "");
    }

    #[test]
    fn long_text_is_refused_and_content_kept() {
        let file = tmp().join("notes.json");
        let notes = open(&file);
        notes.set("keep me").unwrap();
        let err = notes.set(&"\u{e9}".repeat(MAX_CHARS + 1)).unwrap_err();
        assert!(err.contains("too long"));
        assert_eq!(notes.get(), "keep me");
        notes.set(&"\u{e9}".repeat(MAX_CHARS)).unwrap();
        assert_eq!(open(&file).get().chars().count(), MAX_CHARS);
    }

    #[test]
    fn corrupt_or_wrong_shape_file_gives_an_empty_note() {
        let dir = tmp();
        let file = dir.join("notes.json");
        std::fs::write(&file, "{ not json").unwrap();
        assert_eq!(open(&file).get(), "");
        std::fs::write(&file, "[1,2]").unwrap();
        assert_eq!(open(&file).get(), "");
        open(&file).set("fresh").unwrap();
        assert_eq!(open(&file).get(), "fresh");
    }
}
