use crate::bookmarks::Bookmarks;
use crate::history::History;
use crate::settings::SettingsStore;
use crate::storage::{migrate_legacy, JsonStore};
use serde_json::json;
use std::io;
use std::path::Path;

pub struct AppState {
    pub settings: SettingsStore,
    pub history: History,
    pub bookmarks: Bookmarks,
}

impl AppState {
    pub fn open(dir: &Path, legacy: Option<&Path>) -> io::Result<Self> {
        std::fs::create_dir_all(dir)?;
        if let Some(legacy) = legacy {
            migrate_legacy(legacy, dir)?;
        }
        Ok(Self {
            settings: SettingsStore::new(JsonStore::new(dir.join("settings.json"), json!({}))),
            history: History::new(JsonStore::new(dir.join("history.json"), json!([]))),
            bookmarks: Bookmarks::new(JsonStore::new(dir.join("bookmarks.json"), json!([]))),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;

    #[test]
    fn a_first_launch_adopts_the_1_2_0_electron_profile() {
        let legacy = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/profile-1.2.0");
        let dir = tmp().join("data");
        let state = AppState::open(&dir, Some(&legacy)).unwrap();
        let settings = state.settings.get();
        assert_eq!(settings.language.as_deref(), Some("fr"));
        assert_eq!(settings.search_engine, "google");
        assert_eq!(state.history.list(None).len(), 3);
        assert_eq!(state.bookmarks.list().len(), 2);
        assert!(dir.join("bookmarks.json").is_file() && dir.join("session.json").is_file() && dir.join("downloads.json").is_file());
    }

    #[test]
    fn without_a_legacy_profile_everything_starts_at_the_defaults() {
        let state = AppState::open(&tmp().join("data"), None).unwrap();
        assert_eq!(state.settings.get(), Default::default());
        assert!(state.history.list(None).is_empty());
    }
}
