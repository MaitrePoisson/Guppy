// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::adblock::Adblock;
use crate::auth::Auth;
use crate::bookmarks::Bookmarks;
use crate::downloads::Downloads;
use crate::find::Find;
use crate::history::History;
use crate::permissions::{self, Decision, Permissions, Prompts};
use crate::zoom::Zoom;
use crate::i18n::{self, I18nData};
use crate::settings::{normalize_hosts, Settings, SettingsStore};
use crate::storage::{migrate_legacy, JsonStore};
use crate::updater::{AppFeed, Updater};
use crate::windows::Windows;
use serde_json::{json, Value};
use std::io;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

pub struct AppState {
    pub settings: SettingsStore,
    pub history: History,
    pub bookmarks: Bookmarks,
    pub downloads: Downloads,
    pub auth: Auth,
    pub find: Find,
    pub adblock: Adblock,
    pub permissions: Permissions,
    pub zoom: Zoom,
    pub prompts: Mutex<Prompts>,
    pub windows: Mutex<Windows>,
    pub session: JsonStore,
    pub updater: Mutex<Updater<AppFeed>>,
    pub locale: Option<String>,
}

fn first_window() -> Windows {
    let mut windows = Windows::default();
    windows.add();
    windows
}

fn sync_adblock(adblock: &Adblock, settings: &Settings) {
    adblock.set_enabled(settings.adblock_enabled);
    adblock.set_allowlist(settings.adblock_allowlist.clone());
}

impl AppState {
    pub fn open(dir: &Path, legacy: Option<&Path>) -> io::Result<Self> {
        std::fs::create_dir_all(dir)?;
        if let Some(legacy) = legacy {
            migrate_legacy(legacy, dir)?;
        }
        let settings = SettingsStore::new(JsonStore::new(dir.join("settings.json"), json!({})));
        let feed = std::env::var("GUPPY_UPDATE_URL").ok();
        let delay = std::env::var("GUPPY_UPDATE_DELAY_MS").ok();
        let updater = Updater::new(AppFeed::new(), !cfg!(debug_assertions) || crate::updater::fake_requested(), feed.as_deref(), delay.as_deref(), settings.get().auto_update);
        let extra = if cfg!(feature = "e2e") { std::env::var("GUPPY_ADBLOCK_RULES").unwrap_or_default() } else { String::new() };
        let adblock = Adblock::embedded(&extra);
        sync_adblock(&adblock, &settings.get());
        Ok(Self {
            settings,
            history: History::new(JsonStore::new(dir.join("history.json"), json!([]))),
            bookmarks: Bookmarks::new(JsonStore::new(dir.join("bookmarks.json"), json!([]))),
            downloads: Downloads::new(JsonStore::new(dir.join("downloads.json"), json!([])), dir.to_path_buf()),
            auth: Auth::default(),
            find: Find::default(),
            adblock,
            permissions: Permissions::new(JsonStore::new(dir.join("permissions.json"), json!({}))),
            zoom: Zoom::new(JsonStore::new(dir.join("zoom.json"), json!({}))),
            prompts: Mutex::default(),
            windows: Mutex::new(first_window()),
            session: JsonStore::new(dir.join("session.json"), json!({})),
            updater: Mutex::new(updater),
            locale: sys_locale::get_locale(),
        })
    }

    pub fn windows(&self) -> MutexGuard<'_, Windows> {
        self.windows.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn updater(&self) -> MutexGuard<'_, Updater<AppFeed>> {
        self.updater.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn language(&self) -> &'static str {
        i18n::effective_language(self.settings.get().language.as_deref(), self.locale.as_deref())
    }

    pub fn i18n_get(&self, lang: Option<&str>) -> Result<I18nData, String> {
        i18n::data(lang, self.language())
    }

    pub fn prompts(&self) -> MutexGuard<'_, Prompts> {
        self.prompts.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn decide_permission(&self, kind: i32, uri: &str, tab_url: &str) -> Decision {
        let allowed = |yes| if yes { Decision::Allow } else { Decision::Deny };
        let Some(kind) = permissions::Kind::from_webview2(kind) else {
            return allowed(crate::security::is_permission_allowed(crate::webview2::permission_name(kind)));
        };
        let Some(host) = permissions::site_key(uri).or_else(|| permissions::site_key(tab_url)) else { return Decision::Deny };
        match self.permissions.get(&host, kind) {
            permissions::Setting::Allow => Decision::Allow,
            permissions::Setting::Block => Decision::Deny,
            permissions::Setting::Ask => Decision::Ask(kind, host),
        }
    }

    pub fn adblock_state(&self) -> Value {
        let settings = self.settings.get();
        json!({"enabled": settings.adblock_enabled, "allowlist": settings.adblock_allowlist, "blocked_total": self.adblock.total()})
    }

    pub fn adblock_toggle_patch(&self, host: &str) -> Result<Value, String> {
        let host = normalize_hosts(&json!([host])).and_then(|mut hosts| hosts.pop()).ok_or("invalid host")?;
        let mut list = self.settings.get().adblock_allowlist;
        let before = list.len();
        list.retain(|item| *item != host && !host.ends_with(&format!(".{item}")));
        if list.len() == before {
            list.push(host);
        }
        Ok(json!({"adblockAllowlist": list}))
    }

    pub fn set_settings(&self, patch: &Value) -> Result<(Settings, Option<I18nData>), String> {
        let before = self.language();
        let next = self.settings.set(patch)?;
        sync_adblock(&self.adblock, &next);
        let after = self.language();
        let changed = if after != before { self.i18n_get(None).ok() } else { None };
        Ok((next, changed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;

    #[test]
    fn a_first_launch_adopts_the_1_2_0_profile() {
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
    fn a_permission_request_is_decided_by_the_site_setting_of_the_asking_host() {
        use permissions::{Kind, Setting};
        let state = AppState::open(&tmp().join("data"), None).unwrap();
        state.permissions.set("a.test", Kind::Camera, Setting::Allow).unwrap();
        state.permissions.set("b.test", Kind::Camera, Setting::Block).unwrap();
        state.permissions.set("a.test", Kind::Geolocation, Setting::Block).unwrap();
        let ask = |kind, host: &str| Decision::Ask(kind, host.to_string());
        assert_eq!(state.decide_permission(2, "https://a.test/page", "https://other.test/"), Decision::Allow);
        assert_eq!(state.decide_permission(2, "https://b.test/", "https://a.test/"), Decision::Deny);
        assert_eq!(state.decide_permission(2, "https://c.test/", "https://a.test/"), ask(Kind::Camera, "c.test"));
        assert_eq!(state.decide_permission(3, "https://a.test/", "https://a.test/"), Decision::Deny);
        assert_eq!(state.decide_permission(1, "https://a.test/", "https://a.test/"), ask(Kind::Microphone, "a.test"));
        assert_eq!(state.decide_permission(4, "https://a.test/", "https://a.test/"), ask(Kind::Notifications, "a.test"));
        assert_eq!(state.decide_permission(2, "", "https://a.test/x"), Decision::Allow);
        assert_eq!(state.decide_permission(2, "about:blank", "http://A.test:8080/x"), Decision::Allow);
        assert_eq!(state.decide_permission(2, "", ""), Decision::Deny);
        assert_eq!(state.decide_permission(2, "file:///c:/x.html", "file:///c:/x.html"), Decision::Deny);
        assert_eq!(state.decide_permission(7, "https://c.test/", "https://c.test/"), Decision::Allow);
        assert_eq!(state.decide_permission(6, "https://a.test/", "https://a.test/"), Decision::Deny);
    }

    #[test]
    fn a_permission_request_is_decided_the_same_for_every_spelling_of_the_host() {
        use permissions::{Kind, Setting};
        let state = AppState::open(&tmp().join("data"), None).unwrap();
        state.permissions.set("[::1]", Kind::Camera, Setting::Block).unwrap();
        state.permissions.set("xn--bcher-kva.de", Kind::Camera, Setting::Allow).unwrap();
        state.permissions.set("localhost", Kind::Microphone, Setting::Allow).unwrap();
        let ask = |kind, host: &str| Decision::Ask(kind, host.to_string());
        for uri in ["http://[::1]:3000/", "https://[0:0:0:0:0:0:0:1]/x", "http://[::1]"] {
            assert_eq!(state.decide_permission(2, uri, "http://other.test/"), Decision::Deny, "{uri}");
        }
        for uri in ["https://b\u{fc}cher.de/", "https://B\u{dc}CHER.de.:8443/", "https://xn--bcher-kva.de"] {
            assert_eq!(state.decide_permission(2, uri, "http://other.test/"), Decision::Allow, "{uri}");
        }
        for uri in ["http://LOCALHOST:1/", "http://localhost./", "http://localhost"] {
            assert_eq!(state.decide_permission(1, uri, ""), Decision::Allow, "{uri}");
            assert_eq!(state.decide_permission(2, uri, ""), ask(Kind::Camera, "localhost"), "{uri}");
        }
        assert_eq!(state.decide_permission(2, "http://127.0.0.1/", ""), ask(Kind::Camera, "127.0.0.1"));
        let long = format!("http://{}.org/", "a".repeat(64));
        for uri in [long.as_str(), "blob:http://localhost/1", "data:text/html,x", "http://guppy.localhost/", "http://tauri.localhost/"] {
            assert_eq!(state.decide_permission(2, uri, uri), Decision::Deny, "{uri}");
        }
        assert_eq!(state.decide_permission(2, "data:text/html,x", "http://[::1]/"), Decision::Deny, "a data: frame follows the tab that holds it");
        assert_eq!(state.decide_permission(2, "blob:http://localhost/1", "http://localhost/"), ask(Kind::Camera, "localhost"));
        for code in [0, 5, 6, 8, 9, 10, 11, 12, 13, 99, -1] {
            assert_eq!(state.decide_permission(code, "http://localhost/", "http://localhost/"), Decision::Deny, "{code}");
        }
    }

    #[test]
    fn the_language_is_the_chosen_one_else_the_system_one_and_a_change_is_reported() {
        let mut state = AppState::open(&tmp().join("data"), None).unwrap();
        state.locale = Some("fr-FR".into());
        assert_eq!(state.language(), "fr");
        assert_eq!(state.i18n_get(None).unwrap().lang, "fr");
        let (_, changed) = state.set_settings(&json!({"searchEngine": "google"})).unwrap();
        assert!(changed.is_none());
        let (s, changed) = state.set_settings(&json!({"language": "en"})).unwrap();
        assert_eq!(s.language.as_deref(), Some("en"));
        assert_eq!(changed.unwrap().lang, "en");
        assert_eq!(state.set_settings(&json!({"language": null})).unwrap().1.unwrap().lang, "fr");
        assert!(state.set_settings(&json!({"language": "klingon"})).is_err());
        state.set_settings(&json!({"language": "fr"})).unwrap();
        assert!(state.set_settings(&json!({"language": null})).unwrap().1.is_none());
    }

    #[test]
    fn without_a_legacy_profile_everything_starts_at_the_defaults() {
        let state = AppState::open(&tmp().join("data"), None).unwrap();
        assert_eq!(state.settings.get(), Default::default());
        assert!(state.history.list(None).is_empty());
    }

    #[test]
    fn adblock_follows_the_settings_at_start_and_after_each_change() {
        let dir = tmp().join("data");
        let state = AppState::open(&dir, None).unwrap();
        assert!(state.adblock.enabled());
        assert_eq!(state.adblock_state(), json!({"enabled": true, "allowlist": [], "blocked_total": 0}));
        state.set_settings(&json!({"adblockEnabled": false, "adblockAllowlist": ["Example.org"]})).unwrap();
        assert!(!state.adblock.enabled());
        assert!(state.adblock.is_allowed_site("www.example.org"));
        assert_eq!(state.adblock_state(), json!({"enabled": false, "allowlist": ["example.org"], "blocked_total": 0}));
        let again = AppState::open(&dir, None).unwrap();
        assert!(!again.adblock.enabled() && again.adblock.is_allowed_site("example.org"));
        assert!(state.set_settings(&json!({"adblockEnabled": "no"})).is_err());
        assert!(!state.adblock.enabled());
    }

    #[test]
    fn toggling_a_site_adds_then_removes_the_normalized_host() {
        let state = AppState::open(&tmp().join("data"), None).unwrap();
        let patch = state.adblock_toggle_patch(" News.Example.ORG. ").unwrap();
        assert_eq!(patch, json!({"adblockAllowlist": ["news.example.org"]}));
        state.set_settings(&patch).unwrap();
        assert!(state.adblock.is_allowed_site("news.example.org"));
        assert_eq!(state.adblock_toggle_patch("news.example.org").unwrap(), json!({"adblockAllowlist": []}));
        for bad in ["", "a b", "http://x.org", "a..b"] {
            assert_eq!(state.adblock_toggle_patch(bad).unwrap_err(), "invalid host", "{bad}");
        }
    }

    #[test]
    fn an_ipv6_page_can_be_exempted_from_the_badge_menu() {
        let state = AppState::open(&tmp().join("data"), None).unwrap();
        let host = url::Url::parse("http://[::1]:8080/page").unwrap().host_str().map(str::to_ascii_lowercase).unwrap();
        assert!(state.adblock_toggle_patch(&host).is_ok(), "{host}");
    }
}
