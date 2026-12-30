// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::storage::JsonStore;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::sync::{Mutex, MutexGuard};

pub const ENGINES: [&str; 7] = ["duckduckgo", "google", "bing", "brave", "qwant", "ecosia", "startpage"];
pub const LANGUAGES: [&str; 2] = ["en", "fr"];
pub const THEMES: [&str; 2] = ["light", "dark"];
pub const HOME: &str = "guppy://home";
pub const MAX_DISCARD_MINUTES: i64 = 1440;
pub const MEMORY_LIMITS_MB: [i64; 4] = [0, 1024, 2048, 4096];
const DEFAULT_MEMORY_LIMIT_MB: i64 = 2048;
pub const DEFAULT_DISCARD_MINUTES: i64 = 30;
pub const MAX_ALLOWLIST: usize = 200;
pub const CONTRASTS: [&str; 2] = ["normal", "high"];
pub const READER_SIZES: std::ops::RangeInclusive<i64> = 14..=28;
pub const DEFAULT_READER_SIZE: u8 = 18;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub search_engine: String,
    pub homepage: String,
    pub restore_tabs: bool,
    pub bookmarks_bar: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub bookmarks_bar_chosen: bool,
    pub auto_update: bool,
    pub language: Option<String>,
    pub theme: String,
    pub theme_chosen: bool,
    pub discard_after_minutes: i64,
    pub memory_limit_mb: i64,
    pub never_sleep: Vec<String>,
    pub adblock_enabled: bool,
    pub adblock_allowlist: Vec<String>,
    pub reader_font_size: u8,
    pub reader_contrast: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            search_engine: ENGINES[0].into(),
            homepage: HOME.into(),
            restore_tabs: true,
            bookmarks_bar: false,
            bookmarks_bar_chosen: false,
            auto_update: true,
            language: None,
            theme: THEMES[0].into(),
            theme_chosen: false,
            discard_after_minutes: DEFAULT_DISCARD_MINUTES,
            memory_limit_mb: DEFAULT_MEMORY_LIMIT_MB,
            never_sleep: Vec::new(),
            adblock_enabled: true,
            adblock_allowlist: Vec::new(),
            reader_font_size: DEFAULT_READER_SIZE,
            reader_contrast: CONTRASTS[0].into(),
        }
    }
}

fn is_valid_homepage(v: &Value) -> bool {
    match v.as_str() {
        Some(HOME) => true,
        Some(s) => url::Url::parse(s).is_ok_and(|u| matches!(u.scheme(), "http" | "https")),
        None => false,
    }
}

fn whole_minutes(v: &Value) -> Option<i64> {
    let n = v.as_i64().or_else(|| v.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64))?;
    (0..=MAX_DISCARD_MINUTES).contains(&n).then_some(n)
}

fn reader_size(v: &Value) -> Option<u8> {
    let n = v.as_i64().or_else(|| v.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64))?;
    (READER_SIZES.contains(&n) && n % 2 == 0).then_some(n as u8)
}

pub fn normalize_hosts(v: &Value) -> Option<Vec<String>> {
    let mut hosts: Vec<String> = Vec::new();
    for item in v.as_array()? {
        let host = item.as_str()?.trim().trim_end_matches('.').to_ascii_lowercase();
        if !crate::adblock::valid_host(&host) {
            return None;
        }
        if !hosts.contains(&host) {
            hosts.push(host);
        }
    }
    (hosts.len() <= MAX_ALLOWLIST).then_some(hosts)
}

fn valid(key: &str, v: &Value) -> Option<bool> {
    Some(match key {
        "searchEngine" => v.as_str().is_some_and(|s| ENGINES.contains(&s)),
        "homepage" => is_valid_homepage(v),
        "restoreTabs" | "bookmarksBar" | "autoUpdate" => v.is_boolean(),
        "language" => v.is_null() || v.as_str().is_some_and(|s| LANGUAGES.contains(&s)),
        "theme" => v.as_str().is_some_and(|s| THEMES.contains(&s)),
        "discardAfterMinutes" => whole_minutes(v).is_some(),
        "memoryLimitMb" => v.as_i64().is_some_and(|n| MEMORY_LIMITS_MB.contains(&n)),
        "neverSleep" => normalize_hosts(v).is_some(),
        "adblockEnabled" => v.is_boolean(),
        "adblockAllowlist" => normalize_hosts(v).is_some(),
        "readerFontSize" => reader_size(v).is_some(),
        "readerContrast" => v.as_str().is_some_and(|s| CONTRASTS.contains(&s)),
        _ => return None,
    })
}

fn apply(settings: &mut Settings, key: &str, v: &Value) {
    match key {
        "searchEngine" => settings.search_engine = v.as_str().unwrap_or_default().into(),
        "homepage" => settings.homepage = v.as_str().unwrap_or_default().into(),
        "restoreTabs" => settings.restore_tabs = v.as_bool().unwrap_or_default(),
        "bookmarksBar" => settings.bookmarks_bar = v.as_bool().unwrap_or_default(),
        "autoUpdate" => settings.auto_update = v.as_bool().unwrap_or_default(),
        "language" => settings.language = v.as_str().map(String::from),
        "theme" => settings.theme = v.as_str().unwrap_or_default().into(),
        "discardAfterMinutes" => settings.discard_after_minutes = whole_minutes(v).unwrap_or_default(),
        "memoryLimitMb" => settings.memory_limit_mb = v.as_i64().unwrap_or_default(),
        "neverSleep" => settings.never_sleep = normalize_hosts(v).unwrap_or_default(),
        "adblockEnabled" => settings.adblock_enabled = v.as_bool().unwrap_or_default(),
        "adblockAllowlist" => settings.adblock_allowlist = normalize_hosts(v).unwrap_or_default(),
        "readerFontSize" => settings.reader_font_size = reader_size(v).unwrap_or(DEFAULT_READER_SIZE),
        "readerContrast" => settings.reader_contrast = v.as_str().unwrap_or(CONTRASTS[0]).into(),
        _ => {}
    }
}

const KEYS: [&str; 14] = [
    "searchEngine",
    "homepage",
    "restoreTabs",
    "bookmarksBar",
    "autoUpdate",
    "language",
    "theme",
    "discardAfterMinutes",
    "memoryLimitMb",
    "neverSleep",
    "adblockEnabled",
    "adblockAllowlist",
    "readerFontSize",
    "readerContrast",
];

pub fn from_value(stored: &Value) -> Settings {
    let mut out = Settings::default();
    for key in KEYS {
        if let Some(v) = stored.get(key).filter(|v| valid(key, v) == Some(true)) {
            apply(&mut out, key, v);
        }
    }
    out.bookmarks_bar_chosen = stored.get("bookmarksBarChosen").and_then(Value::as_bool).unwrap_or(false);
    out.theme_chosen = stored.get("themeChosen").and_then(Value::as_bool).unwrap_or(false);
    if !out.theme_chosen {
        out.theme = THEMES[0].into();
    }
    out
}

pub fn validate(patch: &Value) -> Result<&Map<String, Value>, String> {
    let patch = patch.as_object().ok_or("invalid settings")?;
    for (key, v) in patch {
        match valid(key, v) {
            None => return Err(format!("unknown setting: {key}")),
            Some(false) => return Err(format!("invalid value for {key}")),
            Some(true) => {}
        }
    }
    Ok(patch)
}

pub struct SettingsStore {
    store: JsonStore,
    cache: Mutex<Option<Settings>>,
}

impl SettingsStore {
    pub fn new(store: JsonStore) -> Self {
        Self { store, cache: Mutex::default() }
    }

    pub fn get(&self) -> Settings {
        self.cache().get_or_insert_with(|| from_value(&self.store.read())).clone()
    }

    fn cache(&self) -> MutexGuard<'_, Option<Settings>> {
        self.cache.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn reveal_bookmarks_bar(&self) -> Option<Settings> {
        let mut cache = self.cache();
        let revealed = self
            .store
            .update(|stored| {
                let mut next = from_value(&stored);
                if next.bookmarks_bar || next.bookmarks_bar_chosen {
                    return (None, None);
                }
                next.bookmarks_bar = true;
                (Some(serde_json::to_value(&next).unwrap_or_else(|_| json!({}))), Some(next))
            })
            .ok()
            .flatten();
        *cache = None;
        revealed
    }

    pub fn set(&self, patch: &Value) -> Result<Settings, String> {
        let patch = validate(patch)?;
        let mut cache = self.cache();
        let saved = self
            .store
            .update(|stored| {
                let mut next = from_value(&stored);
                for (key, v) in patch {
                    apply(&mut next, key, v);
                }
                next.theme_chosen |= patch.contains_key("theme");
                next.bookmarks_bar_chosen |= patch.contains_key("bookmarksBar");
                let value = serde_json::to_value(&next).unwrap_or_else(|_| json!({}));
                (Some(value), next)
            })
            .map_err(|e| e.to_string());
        *cache = None;
        saved
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;
    use std::fs;

    fn make(initial: Option<Value>) -> (SettingsStore, std::path::PathBuf) {
        let file = tmp().join("s.json");
        if let Some(v) = initial {
            fs::write(&file, v.to_string()).unwrap();
        }
        (SettingsStore::new(JsonStore::new(&file, json!({}))), file)
    }

    fn base() -> Settings {
        Settings::default()
    }

    #[test]
    fn defaults_and_a_valid_set_persists() {
        let (s, file) = make(None);
        assert_eq!(s.get(), base());
        s.set(&json!({"searchEngine": "google"})).unwrap();
        s.set(&json!({"homepage": "https://example.com/"})).unwrap();
        let again = SettingsStore::new(JsonStore::new(&file, json!({}))).get();
        assert_eq!(
            again,
            Settings {
                search_engine: "google".into(),
                homepage: "https://example.com/".into(),
                ..base()
            }
        );
    }

    #[test]
    fn invalid_values_and_keys_are_rejected_and_nothing_is_written() {
        let (s, file) = make(None);
        let bad = [
            json!({"searchEngine": "altavista"}),
            json!({"homepage": "javascript:alert(1)"}),
            json!({"homepage": "file:///c:/"}),
            json!({"homepage": "abc"}),
            json!({"homepage": 42}),
            json!({"unknown": 1}),
            json!({"restoreTabs": "yes"}),
            json!(null),
            json!("x"),
            json!([]),
            json!({"searchEngine": "google", "homepage": "ftp://x"}),
        ];
        for b in bad {
            assert!(s.set(&b).is_err(), "{b}");
        }
        assert!(!file.exists());
        assert_eq!(s.set(&json!({"unknown": 1})).unwrap_err(), "unknown setting: unknown");
        assert_eq!(s.set(&json!({"homepage": 1})).unwrap_err(), "invalid value for homepage");
        assert_eq!(s.set(&json!(null)).unwrap_err(), "invalid settings");
    }

    #[test]
    fn an_invalid_stored_value_is_ignored_in_favor_of_the_default() {
        let (s, _) = make(Some(json!({"searchEngine": "altavista", "homepage": "https://a.b"})));
        assert_eq!(s.get(), Settings { homepage: "https://a.b".into(), ..base() });
    }

    #[test]
    fn null_wrong_type_and_corrupt_files_give_the_defaults() {
        for text in ["null", "[1,2]", "7", "{broken"] {
            let file = tmp().join("s.json");
            fs::write(&file, text).unwrap();
            assert_eq!(SettingsStore::new(JsonStore::new(&file, json!({}))).get(), base(), "{text}");
        }
    }

    #[test]
    fn language_is_null_by_default_valid_values_accepted_invalid_refused() {
        let (s, _) = make(None);
        assert_eq!(s.get().language, None);
        assert_eq!(s.set(&json!({"language": "fr"})).unwrap().language.as_deref(), Some("fr"));
        assert_eq!(s.get().language.as_deref(), Some("fr"));
        assert_eq!(s.set(&json!({"language": null})).unwrap().language, None);
        for bad in [json!("xx"), json!(""), json!(5)] {
            assert_eq!(s.set(&json!({"language": bad})).unwrap_err(), "invalid value for language");
        }
        assert_eq!(s.get().language, None);
    }

    #[test]
    fn theme_is_dark_by_default_valid_values_accepted_invalid_refused_and_persisted() {
        let (s, file) = make(None);
        assert_eq!(s.get().theme, "light");
        assert!(!s.get().theme_chosen);
        assert_eq!(s.set(&json!({"theme": "dark"})).unwrap().theme, "dark");
        assert!(s.get().theme_chosen);
        for bad in [json!("xx"), json!(""), json!(null), json!(5)] {
            assert_eq!(s.set(&json!({"theme": bad})).unwrap_err(), "invalid value for theme");
        }
        assert_eq!(s.get().theme, "dark");
        assert_eq!(SettingsStore::new(JsonStore::new(&file, json!({}))).get().theme, "dark");
    }

    #[test]
    fn an_invalid_or_corrupt_stored_theme_gives_light_and_keeps_other_settings() {
        let (s, _) = make(Some(json!({"theme": "neon", "themeChosen": true, "searchEngine": "google"})));
        assert_eq!((s.get().theme.as_str(), s.get().search_engine.as_str()), ("light", "google"));
        let (s, _) = make(Some(json!({"theme": "dark", "themeChosen": true})));
        assert_eq!(s.get().theme, "dark");
        let (s, _) = make(Some(json!({"theme": "dark"})));
        assert_eq!(s.get().theme, "light");
        let (s, _) = make(Some(json!({"theme": "dark", "searchEngine": "google"})));
        assert_eq!(s.set(&json!({"searchEngine": "duckduckgo"})).unwrap().theme, "light");
        assert_eq!(s.set(&json!({"language": "fr"})).unwrap().theme_chosen, false);
        assert_eq!(s.set(&json!({"theme": "light"})).unwrap().theme_chosen, true);
        assert!(s.set(&json!({"themeChosen": true})).is_err());
        let file = tmp().join("s.json");
        fs::write(&file, "{\"theme\": \"lig").unwrap();
        assert_eq!(SettingsStore::new(JsonStore::new(&file, json!({}))).get().theme, "light");
    }

    #[test]
    fn an_invalid_stored_language_is_ignored_and_other_settings_kept() {
        let (s, _) = make(Some(json!({"language": "klingon", "searchEngine": "google"})));
        assert_eq!(s.get().language, None);
        assert_eq!(s.get().search_engine, "google");
        let (s, _) = make(Some(json!({"language": "fr"})));
        assert_eq!(s.get().language.as_deref(), Some("fr"));
    }

    #[test]
    fn booleans_only_with_defaults_and_invalid_stored_values_ignored() {
        let (s, _) = make(None);
        assert!(!s.get().bookmarks_bar);
        assert!(s.get().auto_update);
        assert!(s.set(&json!({"bookmarksBar": true})).unwrap().bookmarks_bar);
        assert!(!s.set(&json!({"autoUpdate": false})).unwrap().auto_update);
        for key in ["bookmarksBar", "autoUpdate", "restoreTabs"] {
            for bad in [json!("true"), json!(1), json!(null)] {
                assert_eq!(s.set(&json!({key: bad})).unwrap_err(), format!("invalid value for {key}"));
            }
        }
        let (s, _) = make(Some(json!({"bookmarksBar": "yes", "autoUpdate": "no"})));
        assert!(!s.get().bookmarks_bar);
        assert!(s.get().auto_update);
    }

    #[test]
    fn discard_after_minutes_defaults_to_30_and_accepts_0_to_1440() {
        let (s, _) = make(None);
        assert_eq!(s.get().discard_after_minutes, 30);
        for ok in [0, 1, 30, 1440] {
            assert_eq!(s.set(&json!({"discardAfterMinutes": ok})).unwrap().discard_after_minutes, ok);
        }
        assert_eq!(s.set(&json!({"discardAfterMinutes": 60.0})).unwrap().discard_after_minutes, 60);
        for bad in [json!(-1), json!(1441), json!(1.5), json!("30"), json!(null), json!(true)] {
            assert_eq!(s.set(&json!({"discardAfterMinutes": bad})).unwrap_err(), "invalid value for discardAfterMinutes");
        }
        assert_eq!(s.get().discard_after_minutes, 60);
        let (s, _) = make(Some(json!({"discardAfterMinutes": 5000})));
        assert_eq!(s.get().discard_after_minutes, 30);
    }

    #[test]
    fn reader_size_and_contrast_have_defaults_accept_only_valid_values_and_persist() {
        let (s, file) = make(None);
        assert_eq!((s.get().reader_font_size, s.get().reader_contrast.as_str()), (18, "normal"));
        for ok in [14, 16, 28] {
            assert_eq!(s.set(&json!({"readerFontSize": ok})).unwrap().reader_font_size, ok);
        }
        assert_eq!(s.set(&json!({"readerFontSize": 20.0})).unwrap().reader_font_size, 20);
        for bad in [json!(15), json!(30), json!(12), json!(0), json!(-2), json!(18.5), json!("18"), json!(null), json!(true)] {
            assert_eq!(s.set(&json!({"readerFontSize": bad})).unwrap_err(), "invalid value for readerFontSize", "{bad}");
        }
        assert_eq!(s.set(&json!({"readerContrast": "high"})).unwrap().reader_contrast, "high");
        for bad in [json!("medium"), json!("High"), json!(""), json!(null), json!(1)] {
            assert_eq!(s.set(&json!({"readerContrast": bad})).unwrap_err(), "invalid value for readerContrast", "{bad}");
        }
        let again = SettingsStore::new(JsonStore::new(&file, json!({}))).get();
        assert_eq!((again.reader_font_size, again.reader_contrast.as_str()), (20, "high"));
    }

    #[test]
    fn invalid_stored_reader_values_fall_back_to_the_defaults_key_by_key() {
        for bad in [json!(15), json!(30), json!("20"), json!(null)] {
            let (s, _) = make(Some(json!({"readerFontSize": bad, "readerContrast": "high", "searchEngine": "google"})));
            assert_eq!((s.get().reader_font_size, s.get().reader_contrast.as_str(), s.get().search_engine.as_str()), (18, "high", "google"), "{bad}");
        }
        let (s, _) = make(Some(json!({"readerFontSize": 24, "readerContrast": "medium"})));
        assert_eq!((s.get().reader_font_size, s.get().reader_contrast.as_str()), (24, "normal"));
    }

    #[test]
    fn serialization_uses_the_camel_case_contract() {
        let v = serde_json::to_value(base()).unwrap();
        assert_eq!(
            v,
            json!({"searchEngine": "duckduckgo", "homepage": "guppy://home", "restoreTabs": true, "bookmarksBar": false, "autoUpdate": true, "language": null, "theme": "light", "themeChosen": false, "discardAfterMinutes": 30, "memoryLimitMb": 2048, "neverSleep": [], "adblockEnabled": true, "adblockAllowlist": [], "readerFontSize": 18, "readerContrast": "normal"})
        );
    }

    #[test]
    fn the_1_2_0_profile_settings_are_read_unchanged() {
        let text = fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/profile-1.2.0/settings.json")).unwrap();
        let s = from_value(&serde_json::from_str(&text).unwrap());
        assert_eq!(s.search_engine, "google");
        assert_eq!(s.language.as_deref(), Some("fr"));
        assert!(!s.restore_tabs && s.bookmarks_bar);
        assert_eq!(s.discard_after_minutes, 30);
    }

    #[test]
    fn adblock_settings_default_on_with_an_empty_allowlist_and_old_files_are_read() {
        let (s, _) = make(Some(json!({"searchEngine": "google"})));
        assert!(s.get().adblock_enabled);
        assert!(s.get().adblock_allowlist.is_empty());
        assert!(!s.set(&json!({"adblockEnabled": false})).unwrap().adblock_enabled);
        assert!(!s.get().adblock_enabled);
        for bad in [json!("true"), json!(1), json!(null)] {
            assert_eq!(s.set(&json!({"adblockEnabled": bad})).unwrap_err(), "invalid value for adblockEnabled");
        }
    }

    #[test]
    fn the_allowlist_is_normalized_deduplicated_and_bounded() {
        let (s, _) = make(None);
        let set = s.set(&json!({"adblockAllowlist": [" Example.COM ", "example.com", "a.b.org.", "x_y.net"]})).unwrap();
        assert_eq!(set.adblock_allowlist, ["example.com", "a.b.org", "x_y.net"]);
        assert_eq!(s.get().adblock_allowlist, ["example.com", "a.b.org", "x_y.net"]);
        let many: Vec<String> = (0..MAX_ALLOWLIST).map(|i| format!("h{i}.org")).collect();
        assert_eq!(s.set(&json!({"adblockAllowlist": many})).unwrap().adblock_allowlist.len(), MAX_ALLOWLIST);
        let too_many: Vec<String> = (0..=MAX_ALLOWLIST).map(|i| format!("h{i}.org")).collect();
        let long = "a".repeat(64);
        for bad in [json!(too_many), json!("a.org"), json!([1]), json!([""]), json!(["a b.org"]), json!(["a..org"]), json!(["http://a.org"]), json!(["\u{e9}.org"]), json!([long]), json!(null)] {
            assert_eq!(s.set(&json!({"adblockAllowlist": bad})).unwrap_err(), "invalid value for adblockAllowlist", "{bad}");
        }
        assert_eq!(s.get().adblock_allowlist.len(), MAX_ALLOWLIST);
        let (s, _) = make(Some(json!({"adblockAllowlist": ["ok.org", "not valid"]})));
        assert!(s.get().adblock_allowlist.is_empty());
    }

    #[test]
    fn corrupt_adblock_keys_on_disk_fall_back_to_the_defaults_key_by_key() {
        let huge: Vec<String> = (0..=MAX_ALLOWLIST).map(|i| format!("h{i}.org")).collect();
        let corrupt = [
            json!({"adblockAllowlist": null}),
            json!({"adblockAllowlist": "a.org"}),
            json!({"adblockAllowlist": {"0": "a.org"}}),
            json!({"adblockAllowlist": [null]}),
            json!({"adblockAllowlist": [["a.org"]]}),
            json!({"adblockAllowlist": ["http://x y"]}),
            json!({"adblockAllowlist": ["ok.org", "x".repeat(300)]}),
            json!({"adblockAllowlist": huge}),
        ];
        for stored in corrupt {
            let mut file = json!({"searchEngine": "google", "adblockEnabled": false});
            file.as_object_mut().unwrap().extend(stored.as_object().unwrap().clone());
            let (s, _) = make(Some(file));
            assert!(s.get().adblock_allowlist.is_empty(), "{stored}");
            assert!(!s.get().adblock_enabled, "{stored}");
            assert_eq!(s.get().search_engine, "google", "{stored}");
        }
        for bad in [json!("false"), json!(0), json!(null), json!([true])] {
            let (s, _) = make(Some(json!({"adblockEnabled": bad, "adblockAllowlist": ["Ok.org"]})));
            assert!(s.get().adblock_enabled);
            assert_eq!(s.get().adblock_allowlist, ["ok.org"]);
        }
    }

    #[test]
    fn a_list_file_that_is_not_json_or_not_an_object_gives_the_defaults() {
        for text in ["", "{", "null", "[]", "\"adblockEnabled\"", "{\"adblockEnabled\": false", "\u{0}\u{0}"] {
            let file = tmp().join("s.json");
            fs::write(&file, text).unwrap();
            let s = SettingsStore::new(JsonStore::new(&file, json!({})));
            assert!(s.get().adblock_enabled && s.get().adblock_allowlist.is_empty(), "{text:?}");
        }
    }
    #[test]
    fn the_bookmarks_bar_shows_by_itself_until_the_user_chooses() {
        let (s, _) = make(Some(json!({"bookmarksBar": false})));
        assert!(s.reveal_bookmarks_bar().unwrap().bookmarks_bar);
        assert!(s.reveal_bookmarks_bar().is_none());
        assert!(!s.set(&json!({"bookmarksBar": false})).unwrap().bookmarks_bar);
        assert!(s.reveal_bookmarks_bar().is_none());
    }

}
