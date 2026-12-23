// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::storage::JsonStore;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use url::Url;

const MAX_SITES: usize = 2000;
const NON_WEB_SCHEMES: [&str; 6] = ["data", "about", "blob", "file", "javascript", "mailto"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Camera,
    Microphone,
    Geolocation,
    Notifications,
}

pub const KINDS: [Kind; 4] = [Kind::Camera, Kind::Microphone, Kind::Geolocation, Kind::Notifications];

impl Kind {
    pub fn from_webview2(kind: i32) -> Option<Kind> {
        match kind {
            1 => Some(Kind::Microphone),
            2 => Some(Kind::Camera),
            3 => Some(Kind::Geolocation),
            4 => Some(Kind::Notifications),
            _ => None,
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Kind::Camera => "camera",
            Kind::Microphone => "microphone",
            Kind::Geolocation => "geolocation",
            Kind::Notifications => "notifications",
        }
    }

    pub fn from_key(key: &str) -> Option<Kind> {
        KINDS.into_iter().find(|kind| kind.key() == key)
    }

    pub fn index(self) -> usize {
        KINDS.iter().position(|kind| *kind == self).unwrap_or_default()
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Setting {
    #[default]
    Ask,
    Allow,
    Block,
}

impl Setting {
    pub fn key(self) -> &'static str {
        match self {
            Setting::Ask => "ask",
            Setting::Allow => "allow",
            Setting::Block => "block",
        }
    }

    pub fn from_key(key: &str) -> Option<Setting> {
        [Setting::Ask, Setting::Allow, Setting::Block].into_iter().find(|setting| setting.key() == key)
    }
}

pub type Site = [Setting; 4];

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Deny,
    Ask(Kind, String),
}

pub fn site_key(input: &str) -> Option<String> {
    let input = input.trim();
    if !input.contains("://") && input.split_once(':').is_some_and(|(scheme, _)| NON_WEB_SCHEMES.contains(&scheme.to_ascii_lowercase().as_str())) {
        return None;
    }
    let url = Url::parse(&if input.contains("://") { input.to_string() } else { format!("http://{input}") }).ok()?;
    if !crate::security::is_filterable_source(url.as_str()) {
        return None;
    }
    let host = url.host_str()?.trim_end_matches('.').to_string();
    crate::adblock::valid_host(&host).then_some(host)
}

pub fn site_json(site: &Site) -> Value {
    Value::Object(KINDS.iter().map(|kind| (kind.key().to_string(), json!(site[kind.index()].key()))).collect())
}

fn parse_site(entry: &Value) -> Site {
    let mut site = Site::default();
    for (name, value) in entry.as_object().into_iter().flatten() {
        if let (Some(kind), Some(setting)) = (Kind::from_key(name), value.as_str().and_then(Setting::from_key)) {
            site[kind.index()] = setting;
        }
    }
    site
}

fn load(raw: &Value, shadow: bool) -> BTreeMap<String, Site> {
    let mut sites = BTreeMap::new();
    for (host, entry) in raw.as_object().into_iter().flatten() {
        if site_key(host).as_deref() != Some(host.as_str()) {
            continue;
        }
        let site = parse_site(entry);
        if shadow || site.iter().any(|setting| *setting != Setting::Ask) {
            sites.insert(host.clone(), site);
        }
    }
    sites
}

fn dump(sites: &BTreeMap<String, Site>) -> Value {
    let mut out = Map::new();
    for (host, site) in sites {
        let entry: Map<String, Value> = KINDS.iter().filter(|kind| site[kind.index()] != Setting::Ask).map(|kind| (kind.key().to_string(), json!(site[kind.index()].key()))).collect();
        out.insert(host.clone(), Value::Object(entry));
    }
    Value::Object(out)
}

pub fn overlay(saved: Vec<(String, Site)>, private: Vec<(String, Site)>) -> Vec<(String, Site)> {
    let mut sites: BTreeMap<String, Site> = saved.into_iter().collect();
    sites.extend(private);
    sites.into_iter().filter(|(_, site)| site.iter().any(|setting| *setting != Setting::Ask)).collect()
}

pub struct Permissions {
    store: JsonStore,
    shadow: bool,
}

impl Permissions {
    pub fn new(store: JsonStore) -> Self {
        Self { store, shadow: false }
    }

    pub fn private() -> Self {
        Self { store: JsonStore::ephemeral(json!({})), shadow: true }
    }

    pub fn has(&self, input: &str) -> bool {
        site_key(input).is_some_and(|host| self.store.read().get(&host).is_some())
    }

    pub fn site(&self, input: &str) -> Site {
        site_key(input).and_then(|host| self.store.read().get(&host).map(parse_site)).unwrap_or_default()
    }

    #[cfg(test)]
    pub fn get(&self, input: &str, kind: Kind) -> Setting {
        self.site(input)[kind.index()]
    }

    pub fn all(&self) -> Vec<(String, Site)> {
        load(&self.store.read(), self.shadow).into_iter().collect()
    }

    fn change<R>(&self, edit: impl FnOnce(&mut BTreeMap<String, Site>) -> Result<R, String>) -> Result<R, String> {
        self.store
            .update(|raw| {
                let mut sites = load(&raw, self.shadow);
                match edit(&mut sites) {
                    Ok(done) => (Some(dump(&sites)), Ok(done)),
                    Err(error) => (None, Err(error)),
                }
            })
            .map_err(|e| format!("write failed: {e}"))?
    }

    pub fn set(&self, input: &str, kind: Kind, setting: Setting) -> Result<(), String> {
        let host = site_key(input).ok_or_else(|| format!("invalid site: {input}"))?;
        self.change(|sites| {
            if !self.shadow && !sites.contains_key(&host) && setting == Setting::Ask {
                return Ok(());
            }
            if !sites.contains_key(&host) && sites.len() >= MAX_SITES {
                return Err("too many sites".to_string());
            }
            let site = sites.entry(host.clone()).or_default();
            site[kind.index()] = setting;
            if !self.shadow && site.iter().all(|setting| *setting == Setting::Ask) {
                sites.remove(&host);
            }
            Ok(())
        })
    }

    pub fn reset(&self, input: &str) -> Result<bool, String> {
        let host = site_key(input).ok_or_else(|| format!("invalid site: {input}"))?;
        let shadow = self.shadow;
        self.change(|sites| {
            let had = sites.get(&host).is_some_and(|site| site.iter().any(|setting| *setting != Setting::Ask));
            if shadow {
                sites.insert(host, Site::default());
                Ok(had)
            } else {
                Ok(sites.remove(&host).is_some())
            }
        })
    }

    pub fn clear(&self) -> Result<(), String> {
        self.change(|sites| {
            sites.clear();
            Ok(())
        })
    }
}

#[allow(dead_code)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Answer {
    Allow,
    Block,
    Dismiss,
}

#[allow(dead_code)]
impl Answer {
    pub fn from_key(key: &str) -> Option<Answer> {
        [Answer::Allow, Answer::Block, Answer::Dismiss].into_iter().find(|answer| answer.key() == key)
    }

    pub fn key(self) -> &'static str {
        match self {
            Answer::Allow => "allow",
            Answer::Block => "block",
            Answer::Dismiss => "dismiss",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Prompt {
    pub id: u64,
    pub window: u64,
    pub tab: u64,
    pub host: String,
    pub kind: Kind,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Resolved {
    pub id: u64,
    pub window: u64,
    pub allow: bool,
    pub was_active: bool,
}

#[derive(Default)]
pub struct Prompts {
    list: Vec<Prompt>,
    active: HashMap<u64, u64>,
    last_id: u64,
}

impl Prompts {
    pub fn enqueue(&mut self, window: u64, tab: u64, host: &str, kind: Kind) -> (u64, bool) {
        if let Some(found) = self.list.iter().find(|p| p.tab == tab && p.host == host && p.kind == kind) {
            return (found.id, false);
        }
        self.last_id += 1;
        self.list.push(Prompt { id: self.last_id, window, tab, host: host.to_string(), kind });
        (self.last_id, true)
    }

    pub fn advance(&mut self, window: u64) -> Option<Prompt> {
        if self.active.contains_key(&window) {
            return None;
        }
        let next = self.list.iter().find(|p| p.window == window)?.clone();
        self.active.insert(window, next.id);
        Some(next)
    }

    pub fn get(&self, id: u64) -> Option<Prompt> {
        self.list.iter().find(|p| p.id == id).cloned()
    }

    #[allow(dead_code)]
    pub fn pending(&self) -> Vec<(Prompt, bool)> {
        self.list.iter().map(|p| (p.clone(), self.active.get(&p.window) == Some(&p.id))).collect()
    }

    #[cfg(test)]
    pub fn answer(&mut self, id: u64, answer: Answer) -> Vec<Resolved> {
        self.answer_in(id, answer, |_| true)
    }

    pub fn answer_in(&mut self, id: u64, answer: Answer, shares: impl Fn(&Prompt) -> bool) -> Vec<Resolved> {
        let Some(asked) = self.get(id) else { return Vec::new() };
        let remembered = answer != Answer::Dismiss;
        self.take(|p| p.id == id || (remembered && p.host == asked.host && p.kind == asked.kind && shares(p)), answer == Answer::Allow)
    }

    pub fn settle_stored(&mut self, stored: impl Fn(&Prompt) -> Setting) -> Vec<Resolved> {
        let mut resolved = self.take(|p| stored(p) == Setting::Allow, true);
        resolved.extend(self.take(|p| stored(p) == Setting::Block, false));
        resolved
    }

    pub fn cancel_tab(&mut self, tab: u64, keep_host: Option<&str>) -> Vec<Resolved> {
        self.take(|p| p.tab == tab && keep_host != Some(p.host.as_str()), false)
    }

    fn take(&mut self, hit: impl Fn(&Prompt) -> bool, allow: bool) -> Vec<Resolved> {
        let (gone, kept): (Vec<Prompt>, Vec<Prompt>) = std::mem::take(&mut self.list).into_iter().partition(|p| hit(p));
        self.list = kept;
        gone.into_iter()
            .map(|p| {
                let was_active = self.active.get(&p.window) == Some(&p.id);
                if was_active {
                    self.active.remove(&p.window);
                }
                Resolved { id: p.id, window: p.window, allow, was_active }
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;

    fn open() -> (Permissions, std::path::PathBuf) {
        let file = tmp().join("permissions.json");
        (Permissions::new(JsonStore::new(&file, json!({}))), file)
    }

    #[test]
    fn a_private_store_shadows_the_saved_choice_and_the_saved_file_stays_identical() {
        let (saved, file) = open();
        saved.set("a.test", Kind::Camera, Setting::Allow).unwrap();
        let bytes = std::fs::read(&file).unwrap();
        let private = Permissions::private();
        assert!(!private.has("a.test"));
        private.set("a.test", Kind::Microphone, Setting::Block).unwrap();
        assert!(private.has("https://a.test/x"));
        assert_eq!(private.site("a.test"), [Setting::Ask, Setting::Block, Setting::Ask, Setting::Ask]);
        private.reset("a.test").unwrap();
        assert!(private.has("a.test") && private.site("a.test") == [Setting::Ask; 4], "a private reset hides the saved choice");
        private.set("b.test", Kind::Camera, Setting::Ask).unwrap();
        assert!(private.has("b.test"), "an explicit Ask is kept too");
        assert!(overlay(saved.all(), private.all()).is_empty());
        private.set("c.test", Kind::Camera, Setting::Allow).unwrap();
        let hosts: Vec<_> = overlay(saved.all(), private.all()).into_iter().map(|(h, _)| h).collect();
        assert_eq!(hosts, ["c.test"]);
        assert_eq!(Permissions::private().all().len(), 0, "two private stores share nothing");
        assert_eq!(std::fs::read(&file).unwrap(), bytes);
    }

    #[test]
    fn an_answer_only_resolves_the_prompts_that_share_its_scope() {
        let mut prompts = Prompts::default();
        let (private, _) = prompts.enqueue(2, 20, "a.test", Kind::Camera);
        let (normal, _) = prompts.enqueue(1, 10, "a.test", Kind::Camera);
        let (other_private, _) = prompts.enqueue(3, 30, "a.test", Kind::Camera);
        let done = prompts.answer_in(private, Answer::Allow, |p| p.window == 2);
        assert_eq!(done.iter().map(|r| r.id).collect::<Vec<_>>(), vec![private]);
        let done = prompts.answer_in(normal, Answer::Block, |p| p.window == 1);
        assert_eq!(done.iter().map(|r| r.id).collect::<Vec<_>>(), vec![normal]);
        assert_eq!(prompts.get(other_private).map(|p| p.window), Some(3));
    }

    #[test]
    fn everything_is_ask_by_default() {
        let (permissions, file) = open();
        for kind in KINDS {
            assert_eq!(permissions.get("https://example.org/x", kind), Setting::Ask);
        }
        assert_eq!(permissions.site("example.org"), [Setting::Ask; 4]);
        assert!(permissions.all().is_empty());
        assert!(!file.exists());
    }

    #[test]
    fn a_choice_is_written_and_read_back_after_reopening() {
        let (permissions, file) = open();
        permissions.set("https://example.org/page", Kind::Camera, Setting::Allow).unwrap();
        permissions.set("example.org", Kind::Geolocation, Setting::Block).unwrap();
        assert_eq!(permissions.get("example.org", Kind::Camera), Setting::Allow);
        assert_eq!(permissions.get("example.org", Kind::Microphone), Setting::Ask);
        let again = Permissions::new(JsonStore::new(&file, json!({})));
        assert_eq!(again.get("example.org", Kind::Camera), Setting::Allow);
        assert_eq!(again.get("example.org", Kind::Geolocation), Setting::Block);
        assert_eq!(again.get("example.org", Kind::Notifications), Setting::Ask);
        let raw: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(raw, json!({"example.org": {"camera": "allow", "geolocation": "block"}}));
    }

    #[test]
    fn asking_again_removes_the_entry_and_then_the_site() {
        let (permissions, file) = open();
        permissions.set("example.org", Kind::Camera, Setting::Block).unwrap();
        permissions.set("example.org", Kind::Camera, Setting::Ask).unwrap();
        assert!(permissions.all().is_empty());
        assert_eq!(std::fs::read_to_string(&file).unwrap().replace(char::is_whitespace, ""), "{}");
        permissions.set("never.example", Kind::Camera, Setting::Ask).unwrap();
        assert!(permissions.all().is_empty());
    }

    #[test]
    fn sites_are_distinct_domains() {
        let (permissions, _) = open();
        permissions.set("example.org", Kind::Camera, Setting::Allow).unwrap();
        permissions.set("a.example.org", Kind::Camera, Setting::Block).unwrap();
        assert_eq!(permissions.get("example.org", Kind::Camera), Setting::Allow);
        assert_eq!(permissions.get("a.example.org", Kind::Camera), Setting::Block);
        assert_eq!(permissions.get("b.example.org", Kind::Camera), Setting::Ask);
        assert_eq!(permissions.get("example.com", Kind::Camera), Setting::Ask);
        let hosts: Vec<String> = permissions.all().into_iter().map(|(host, _)| host).collect();
        assert_eq!(hosts, vec!["a.example.org", "example.org"]);
    }

    #[test]
    fn site_keys_ignore_port_case_path_and_final_dot() {
        for input in ["EXAMPLE.org", "example.org.", "https://Example.ORG:8443/a?b#c", "http://example.org", "example.org:81"] {
            assert_eq!(site_key(input).as_deref(), Some("example.org"), "{input}");
        }
        assert_eq!(site_key("http://[::1]:8080/x").as_deref(), Some("[::1]"));
        assert_eq!(site_key("[2001:db8::1]").as_deref(), Some("[2001:db8::1]"));
        assert_eq!(site_key("127.0.0.1:3000").as_deref(), Some("127.0.0.1"));
        assert_eq!(site_key("localhost:8080").as_deref(), Some("localhost"));
        assert_ne!(site_key("localhost"), site_key("127.0.0.1"));
    }

    #[test]
    fn addresses_without_a_site_have_no_key() {
        for input in [
            "", "   ", "a b", "file:///c/x.html", "data:text/html,x", "about:blank", "blob:http://example.org/1", "javascript:1", "mailto:a@b.c", "ftp://example.org", "guppy.localhost", "https://tauri.localhost/x", "http://", "exa mple.org", "::1",
        ] {
            assert_eq!(site_key(input), None, "{input}");
        }
    }

    #[test]
    fn an_invalid_site_is_refused_and_changes_nothing() {
        let (permissions, file) = open();
        assert!(permissions.set("about:blank", Kind::Camera, Setting::Allow).is_err());
        assert!(permissions.reset("a b").is_err());
        assert_eq!(permissions.get("about:blank", Kind::Camera), Setting::Ask);
        assert!(!file.exists());
    }

    #[test]
    fn reset_and_clear_forget_sites() {
        let (permissions, _) = open();
        permissions.set("a.example", Kind::Camera, Setting::Allow).unwrap();
        permissions.set("b.example", Kind::Microphone, Setting::Block).unwrap();
        assert!(permissions.reset("https://a.example/").unwrap());
        assert!(!permissions.reset("a.example").unwrap());
        assert_eq!(permissions.all().len(), 1);
        permissions.clear().unwrap();
        assert!(permissions.all().is_empty());
    }

    #[test]
    fn a_missing_corrupted_or_odd_file_gives_the_defaults() {
        let (permissions, file) = open();
        assert_eq!(permissions.get("example.org", Kind::Camera), Setting::Ask);
        std::fs::write(&file, "{not json").unwrap();
        assert!(permissions.all().is_empty());
        permissions.set("example.org", Kind::Camera, Setting::Allow).unwrap();
        assert_eq!(permissions.get("example.org", Kind::Camera), Setting::Allow);
        std::fs::write(&file, "[1,2]").unwrap();
        assert!(permissions.all().is_empty());
        std::fs::write(
            &file,
            r#"{"ok.example": {"camera": "allow", "sensors": "allow", "microphone": "maybe", "geolocation": 3}, "bad host": {"camera": "block"}, "https://x.example": {"camera": "block"}, "empty.example": {}, "text.example": "allow"}"#,
        )
        .unwrap();
        assert_eq!(permissions.all(), vec![("ok.example".to_string(), [Setting::Allow, Setting::Ask, Setting::Ask, Setting::Ask])]);
    }

    #[test]
    fn the_number_of_sites_is_bounded() {
        let (permissions, _) = open();
        let mut sites = Map::new();
        for n in 0..MAX_SITES {
            sites.insert(format!("s{n}.example"), json!({"camera": "allow"}));
        }
        permissions.store.write(&Value::Object(sites)).unwrap();
        assert!(permissions.set("one-more.example", Kind::Camera, Setting::Allow).is_err());
        assert!(permissions.set("s1.example", Kind::Microphone, Setting::Block).is_ok());
        assert_eq!(permissions.all().len(), MAX_SITES);
    }

    #[test]
    fn webview2_kinds_and_keys_round_trip() {
        assert_eq!(Kind::from_webview2(1), Some(Kind::Microphone));
        assert_eq!(Kind::from_webview2(2), Some(Kind::Camera));
        assert_eq!(Kind::from_webview2(3), Some(Kind::Geolocation));
        assert_eq!(Kind::from_webview2(4), Some(Kind::Notifications));
        for kind in [0, 5, 6, 7, 99, -1] {
            assert_eq!(Kind::from_webview2(kind), None, "{kind}");
        }
        for kind in KINDS {
            assert_eq!(Kind::from_key(kind.key()), Some(kind));
        }
        for code in 1..=4 {
            assert_eq!(Kind::from_webview2(code).map(Kind::key), Some(crate::webview2::permission_name(code)));
        }
        for setting in [Setting::Ask, Setting::Allow, Setting::Block] {
            assert_eq!(Setting::from_key(setting.key()), Some(setting));
        }
        assert_eq!(Kind::from_key("clipboard-read"), None);
        assert_eq!(Setting::from_key("yes"), None);
    }

    fn ids(resolved: &[Resolved]) -> Vec<u64> {
        resolved.iter().map(|r| r.id).collect()
    }

    #[test]
    fn a_window_shows_one_prompt_at_a_time_and_the_next_waits_in_line() {
        let mut prompts = Prompts::default();
        let (a, _) = prompts.enqueue(1, 10, "a.test", Kind::Camera);
        let (b, _) = prompts.enqueue(1, 10, "a.test", Kind::Microphone);
        let (c, _) = prompts.enqueue(2, 20, "c.test", Kind::Camera);
        assert!(a != b && b != c && a != c);
        assert_eq!(prompts.advance(1).map(|p| p.id), Some(a));
        assert_eq!(prompts.advance(1), None);
        assert_eq!(prompts.advance(2).map(|p| p.id), Some(c));
        assert_eq!(prompts.advance(3), None);
        assert_eq!(prompts.pending().iter().map(|(p, active)| (p.id, *active)).collect::<Vec<_>>(), vec![(a, true), (b, false), (c, true)]);
        let done = prompts.answer(a, Answer::Dismiss);
        assert_eq!(done, vec![Resolved { id: a, window: 1, allow: false, was_active: true }]);
        assert_eq!(prompts.advance(1).map(|p| p.id), Some(b));
    }

    #[test]
    fn the_same_question_from_the_same_tab_is_asked_once() {
        let mut prompts = Prompts::default();
        let (a, fresh) = prompts.enqueue(1, 10, "a.test", Kind::Camera);
        assert!(fresh);
        assert_eq!(prompts.enqueue(1, 10, "a.test", Kind::Camera), (a, false));
        assert!(prompts.enqueue(1, 11, "a.test", Kind::Camera).1);
        assert!(prompts.enqueue(1, 10, "b.test", Kind::Camera).1);
        assert!(prompts.enqueue(1, 10, "a.test", Kind::Geolocation).1);
        assert_eq!(prompts.pending().len(), 4);
    }

    #[test]
    fn allow_and_block_settle_every_waiting_question_of_that_site_and_kind() {
        let mut prompts = Prompts::default();
        let (a, _) = prompts.enqueue(1, 10, "a.test", Kind::Camera);
        let (b, _) = prompts.enqueue(1, 10, "a.test", Kind::Microphone);
        let (c, _) = prompts.enqueue(2, 20, "a.test", Kind::Camera);
        let (d, _) = prompts.enqueue(2, 20, "b.test", Kind::Camera);
        prompts.advance(1);
        prompts.advance(2);
        let done = prompts.answer(a, Answer::Allow);
        assert_eq!(ids(&done), vec![a, c]);
        assert!(done.iter().all(|r| r.allow));
        assert_eq!(done.iter().map(|r| r.was_active).collect::<Vec<_>>(), vec![true, true]);
        assert_eq!(prompts.advance(1).map(|p| p.id), Some(b));
        assert_eq!(prompts.advance(2).map(|p| p.id), Some(d));
        let blocked = prompts.answer(d, Answer::Block);
        assert_eq!(blocked, vec![Resolved { id: d, window: 2, allow: false, was_active: true }]);
        assert_eq!(ids(&prompts.answer(b, Answer::Dismiss)), vec![b]);
        assert!(prompts.pending().is_empty());
    }

    #[test]
    fn dismissing_settles_only_that_question_and_an_unknown_id_does_nothing() {
        let mut prompts = Prompts::default();
        let (a, _) = prompts.enqueue(1, 10, "a.test", Kind::Camera);
        let (c, _) = prompts.enqueue(1, 11, "a.test", Kind::Camera);
        assert_eq!(ids(&prompts.answer(c, Answer::Dismiss)), vec![c]);
        assert!(prompts.answer(c, Answer::Allow).is_empty());
        assert!(prompts.answer(999, Answer::Block).is_empty());
        assert_eq!(prompts.pending().len(), 1);
        assert_eq!(prompts.get(a).map(|p| p.tab), Some(10));
    }

    #[test]
    fn a_closed_or_moved_tab_refuses_its_questions_and_leaves_the_others() {
        let mut prompts = Prompts::default();
        let (a, _) = prompts.enqueue(1, 10, "a.test", Kind::Camera);
        let (b, _) = prompts.enqueue(1, 10, "b.test", Kind::Camera);
        let (c, _) = prompts.enqueue(1, 11, "a.test", Kind::Camera);
        prompts.advance(1);
        let moved = prompts.cancel_tab(10, Some("a.test"));
        assert_eq!(moved, vec![Resolved { id: b, window: 1, allow: false, was_active: false }]);
        let closed = prompts.cancel_tab(10, None);
        assert_eq!(closed, vec![Resolved { id: a, window: 1, allow: false, was_active: true }]);
        assert_eq!(prompts.advance(1).map(|p| p.id), Some(c));
        assert!(prompts.cancel_tab(10, None).is_empty());
    }

    #[test]
    fn answers_have_keys() {
        for answer in [Answer::Allow, Answer::Block, Answer::Dismiss] {
            assert_eq!(Answer::from_key(answer.key()), Some(answer));
        }
        assert_eq!(Answer::from_key("maybe"), None);
    }

    #[test]
    fn odd_spellings_of_a_host_share_one_key() {
        let same: [(&str, &str); 14] = [
            ("http://[0:0:0:0:0:0:0:1]/", "[::1]"),
            ("http://[::ffff:127.0.0.1]:81/", "[::ffff:7f00:1]"),
            ("http://b\u{fc}cher.de/", "xn--bcher-kva.de"),
            ("http://B\u{dc}CHER.DE./", "xn--bcher-kva.de"),
            ("http://xn--bcher-kva.de:8443", "xn--bcher-kva.de"),
            ("http://fa\u{df}.de", "xn--fa-hia.de"),
            ("http://127.1/", "127.0.0.1"),
            ("http://0x7f.1/", "127.0.0.1"),
            ("http://2130706433/", "127.0.0.1"),
            ("http://1.2.3.4./", "1.2.3.4"),
            ("http://ex%41mple.org%2e/", "example.org"),
            ("http://user:pw@Example.ORG:81/p?q#f", "example.org"),
            ("EXAMPLE.org:9", "example.org"),
            ("http://a_b.test/", "a_b.test"),
        ];
        for (input, key) in same {
            assert_eq!(site_key(input).as_deref(), Some(key), "{input}");
        }
        for input in ["http://example.org:99999/", "http://[fe80::1%25eth0]/", "http://xn--.test", "ws://example.org/", "view-source:http://example.org/", "filesystem:http://example.org/temporary/", "blob:null/abc"] {
            assert_eq!(site_key(input), None, "{input}");
        }
        let label = |n: usize| "a".repeat(n);
        assert!(site_key(&format!("http://{}.org/", label(63))).is_some());
        assert_eq!(site_key(&format!("http://{}.org/", label(64))), None);
        assert!(site_key(&format!("http://{}/", [label(61), label(61), label(61), label(61)].join("."))).is_some());
        assert_eq!(site_key(&format!("http://{}/", [label(63), label(63), label(63), label(63), label(10)].join("."))), None);
    }

    #[test]
    fn a_read_only_or_unreadable_store_refuses_the_write_and_keeps_the_choices() {
        let (permissions, file) = open();
        permissions.set("a.example", Kind::Camera, Setting::Allow).unwrap();
        let mut mode = std::fs::metadata(&file).unwrap().permissions();
        mode.set_readonly(true);
        std::fs::set_permissions(&file, mode).unwrap();
        let refused = permissions.set("b.example", Kind::Camera, Setting::Allow);
        assert!(permissions.reset("a.example").is_err());
        assert!(permissions.clear().is_err());
        let mut mode = std::fs::metadata(&file).unwrap().permissions();
        mode.set_readonly(false);
        std::fs::set_permissions(&file, mode).unwrap();
        assert!(refused.unwrap_err().starts_with("write failed"));
        assert_eq!(permissions.get("a.example", Kind::Camera), Setting::Allow);
        assert_eq!(permissions.get("b.example", Kind::Camera), Setting::Ask);
        assert!(!file.with_extension("json.tmp").exists());
        let folder = tmp().join("permissions.json");
        std::fs::create_dir_all(&folder).unwrap();
        let blocked = Permissions::new(JsonStore::new(&folder, json!({})));
        assert!(blocked.set("a.example", Kind::Camera, Setting::Allow).is_err());
        assert_eq!(blocked.get("a.example", Kind::Camera), Setting::Ask);
    }

    #[test]
    fn a_garbage_file_is_saved_aside_and_replaced_by_the_next_choice() {
        let (permissions, file) = open();
        std::fs::write(&file, vec![b'x'; 3_000_000]).unwrap();
        assert!(permissions.all().is_empty());
        permissions.set("a.example", Kind::Camera, Setting::Block).unwrap();
        assert_eq!(std::fs::metadata(file.with_extension("json.bak")).unwrap().len(), 3_000_000);
        assert_eq!(permissions.get("a.example", Kind::Camera), Setting::Block);
        std::fs::write(&file, r#"{"a.example": {"camera": "block"}} trailing"#).unwrap();
        assert!(permissions.all().is_empty());
    }

    #[test]
    #[ignore = "BUG M182-7"]
    fn entries_this_version_does_not_know_survive_a_rewrite() {
        let (permissions, file) = open();
        std::fs::write(&file, r#"{"ok.example": {"camera": "allow", "clipboard": "allow"}, "Upper.Example": {"camera": "block"}}"#).unwrap();
        permissions.set("other.example", Kind::Camera, Setting::Allow).unwrap();
        let raw: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(raw["ok.example"]["clipboard"], "allow", "{raw}");
        assert!(raw.get("Upper.Example").is_some() || raw.get("upper.example").is_some(), "{raw}");
    }

    #[test]
    fn a_lookup_in_a_store_at_its_size_limit_is_fast() {
        let (permissions, file) = open();
        let mut sites = Map::new();
        for n in 0..MAX_SITES {
            sites.insert(format!("s{n}.example"), json!({"camera": "allow"}));
        }
        std::fs::write(&file, serde_json::to_string(&Value::Object(sites)).unwrap()).unwrap();
        let each = (0..5)
            .map(|_| {
                let start = std::time::Instant::now();
                for _ in 0..10 {
                    assert_eq!(permissions.get("s1.example", Kind::Camera), Setting::Allow);
                }
                start.elapsed() / 10
            })
            .min()
            .unwrap();
        assert!(each < std::time::Duration::from_millis(10), "{each:?} per lookup");
    }

    fn pseudo(seed: &mut u64) -> u64 {
        *seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        *seed >> 33
    }

    #[test]
    fn random_sequences_keep_the_prompt_queue_consistent() {
        let hosts = ["a.test", "b.test"];
        for round in 0..300u64 {
            let mut seed = round + 1;
            let mut prompts = Prompts::default();
            let mut known: Vec<u64> = Vec::new();
            for _ in 0..60 {
                let before: Vec<Prompt> = prompts.pending().into_iter().map(|(p, _)| p).collect();
                match pseudo(&mut seed) % 5 {
                    0 | 1 => {
                        let (window, tab) = (1 + pseudo(&mut seed) % 2, 10 + pseudo(&mut seed) % 3);
                        let (host, kind) = (hosts[(pseudo(&mut seed) % 2) as usize], KINDS[(pseudo(&mut seed) % 2) as usize]);
                        let window = if tab == 11 { 2 } else { window.min(1) };
                        let (id, fresh) = prompts.enqueue(window, tab, host, kind);
                        assert_eq!(fresh, !before.iter().any(|p| p.id == id));
                        known.push(id);
                    }
                    2 => {
                        prompts.advance(1 + pseudo(&mut seed) % 2);
                    }
                    3 => {
                        let id = known.get((pseudo(&mut seed) as usize) % known.len().max(1)).copied().unwrap_or(99);
                        let answer = [Answer::Allow, Answer::Block, Answer::Dismiss][(pseudo(&mut seed) % 3) as usize];
                        let gone = prompts.answer(id, answer);
                        let asked = before.iter().find(|p| p.id == id);
                        assert_eq!(gone.is_empty(), asked.is_none(), "round {round}");
                        if let Some(asked) = asked {
                            let want: Vec<u64> = before.iter().filter(|p| p.id == id || (answer != Answer::Dismiss && p.host == asked.host && p.kind == asked.kind)).map(|p| p.id).collect();
                            assert_eq!(ids(&gone), want);
                            assert!(gone.iter().all(|r| r.allow == (answer == Answer::Allow)));
                        }
                    }
                    _ => {
                        let tab = 10 + pseudo(&mut seed) % 3;
                        let keep = if pseudo(&mut seed) % 2 == 0 { Some(hosts[0]) } else { None };
                        let gone = prompts.cancel_tab(tab, keep);
                        assert!(gone.iter().all(|r| !r.allow));
                        assert!(prompts.pending().iter().all(|(p, _)| p.tab != tab || keep == Some(p.host.as_str())));
                    }
                }
                let now = prompts.pending();
                let mut seen = std::collections::HashSet::new();
                for (p, active) in &now {
                    assert!(seen.insert(p.id), "duplicate id");
                    assert!(now.iter().filter(|(q, _)| q.tab == p.tab && q.host == p.host && q.kind == p.kind).count() == 1, "duplicate question");
                    assert!(!*active || now.iter().filter(|(q, a)| *a && q.window == p.window).count() == 1, "two active in a window");
                }
                for window in 1..=2 {
                    let waiting = now.iter().any(|(p, _)| p.window == window);
                    let active = now.iter().any(|(p, a)| *a && p.window == window);
                    if waiting && !active {
                        assert!(prompts.advance(window).is_some(), "a window with waiting questions and no active one must advance");
                    }
                }
            }
        }
    }

    #[test]
    fn french_texts_use_one_word_for_site_permissions() {
        let fr: Value = serde_json::from_str(include_str!("../../src/i18n/locales/fr.json")).unwrap();
        let odd: Vec<String> = fr.as_object().unwrap().iter().filter(|(key, text)| (key.starts_with("lock.") || key.starts_with("permission.") || key.starts_with("settings.permissions.")) && text.as_str().unwrap().to_lowercase().contains("permission")).map(|(key, text)| format!("{key}: {text}")).collect();
        assert!(odd.is_empty(), "the menu says permissions where the page and the lock say autorisations: {odd:?}");
    }
}
