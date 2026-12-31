// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.

#![allow(dead_code)]

use crate::state::AppState;
use crate::tabs::{self, Area};
use crate::{bookmarks, discard, history, i18n, labels, nav, security, shortcuts, theme, webview2, windows};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, WebviewUrl};

const PAGE: &str = "src/palette/palette.html";
pub const WIDTH: f64 = 560.0;
pub const HEIGHT: f64 = 360.0;
const MARGIN: f64 = 16.0;
const TOP_SHARE: f64 = 0.08;

pub const LIMIT: usize = 6;

pub const ACTIONS: &[(&str, &str, &[&str])] = &[
    ("new-private-window", "palette.action.new-private-window", &["palette.keywords.new-private-window"]),
    ("sleep-tabs", "palette.action.sleep-tabs", &["palette.keywords.sleep-tabs"]),
    ("toggle-theme", "palette.action.toggle-theme.light", &["palette.keywords.toggle-theme"]),
    ("clear-cache", "palette.action.clear-cache", &["palette.keywords.clear-cache"]),
    ("reader", "palette.action.reader", &["palette.keywords.reader"]),
    ("clip", "palette.action.clip", &["palette.keywords.clip"]),
    ("inspector", "palette.action.inspector", &["palette.keywords.inspector"]),
    ("qr", "palette.action.qr", &["palette.keywords.qr"]),
    ("about", "palette.action.about", &["palette.keywords.about"]),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Tab,
    Bookmark,
    History,
    Action,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub active: bool,
    pub rank: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub kind: Kind,
    pub items: Vec<Item>,
}

#[derive(Debug, Clone, Default)]
pub struct Candidate {
    pub id: String,
    pub title: String,
    pub url: String,
    pub keywords: String,
    pub active: bool,
}

impl Candidate {
    pub fn from_history(e: &history::Entry) -> Self {
        Self { id: e.id.clone(), title: e.title.clone(), url: e.url.clone(), ..Self::default() }
    }

    pub fn from_bookmark(i: &bookmarks::Item) -> Option<Self> {
        let url = i.url.clone()?;
        Some(Self { id: i.id.clone(), title: i.title.clone(), url, ..Self::default() })
    }
}

#[derive(Debug, Default)]
pub struct Sources<'a> {
    pub tabs: &'a [Candidate],
    pub bookmarks: &'a [Candidate],
    pub history: &'a [Candidate],
    pub actions: &'a [Candidate],
}

pub fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars().flat_map(char::to_lowercase) {
        match c {
            '\u{300}'..='\u{36f}' => {}
            '\u{1ea0}'..='\u{1ef9}' => out.push(match (c as u32 - 0x1ea0) / 2 {
                0..=11 => 'a',
                12..=19 => 'e',
                20..=21 => 'i',
                22..=33 => 'o',
                34..=40 => 'u',
                _ => 'y',
            }),
            '\u{11f}' | '\u{121}' => out.push('g'),
            '\u{131}' => out.push('i'),
            '\u{1a1}' => out.push('o'),
            '\u{1b0}' => out.push('u'),
            '\u{219}' => out.push('s'),
            '\u{21b}' => out.push('t'),
            '\u{e0}' | '\u{e1}' | '\u{e2}' | '\u{e3}' | '\u{e4}' | '\u{e5}' | '\u{101}' | '\u{103}' | '\u{105}' => out.push('a'),
            '\u{e7}' | '\u{107}' | '\u{10d}' => out.push('c'),
            'ď' | 'đ' => out.push('d'),
            '\u{e8}' | '\u{e9}' | '\u{ea}' | '\u{eb}' | '\u{113}' | '\u{117}' | '\u{119}' | '\u{11b}' => out.push('e'),
            '\u{ec}' | '\u{ed}' | '\u{ee}' | '\u{ef}' | '\u{12b}' | '\u{12f}' => out.push('i'),
            'ł' => out.push('l'),
            'ñ' | 'ń' | 'ň' => out.push('n'),
            '\u{f2}' | '\u{f3}' | '\u{f4}' | '\u{f5}' | '\u{f6}' | '\u{f8}' | '\u{14d}' | '\u{151}' => out.push('o'),
            'ř' => out.push('r'),
            'ś' | 'š' | 'ş' => out.push('s'),
            'ť' | 'ţ' => out.push('t'),
            '\u{f9}' | '\u{fa}' | '\u{fb}' | '\u{fc}' | '\u{16b}' | '\u{16f}' | '\u{171}' | '\u{173}' => out.push('u'),
            'ý' | 'ÿ' => out.push('y'),
            'ź' | 'ż' | 'ž' => out.push('z'),
            '\u{153}' => out.push_str("oe"),
            'æ' => out.push_str("ae"),
            'ß' => out.push_str("ss"),
            c => out.push(c),
        }
    }
    out
}

const PREFIX: u32 = 300;
const SUBSTRING: u32 = 200;
const SUBSEQUENCE: u32 = 100;

fn word_score(word: &str, hay: &str, scattered: bool) -> u32 {
    let mut starts_word = false;
    let mut found = false;
    for (i, _) in hay.match_indices(word) {
        found = true;
        if hay[..i].chars().next_back().map_or(true, |p| !p.is_alphanumeric()) {
            starts_word = true;
            break;
        }
    }
    if starts_word {
        return PREFIX;
    }
    if found {
        return SUBSTRING;
    }
    if !scattered {
        return 0;
    }
    let mut letters = word.chars();
    let mut next = letters.next();
    for c in hay.chars() {
        if next == Some(c) {
            next = letters.next();
        }
    }
    if next.is_none() { SUBSEQUENCE } else { 0 }
}

pub fn score(query: &str, text: &str) -> u32 {
    score_folded(&fold(query), &fold(text))
}

fn score_folded(query: &str, hay: &str) -> u32 {
    score_words(query, hay, true)
}

fn score_words(query: &str, hay: &str, scattered: bool) -> u32 {
    let mut total = 0;
    let mut any = false;
    for word in query.split_whitespace() {
        any = true;
        match word_score(word, hay, scattered) {
            0 => return 0,
            s => total += s,
        }
    }
    if any { total } else { 1 }
}

fn pick(group: Kind, list: &[Candidate], query: &str, limit: usize, skip: Option<&HashSet<&str>>) -> Group {
    let mut scored: Vec<(u32, &Candidate)> = Vec::new();
    for c in list {
        if c.url.starts_with("guppy://") && group != Kind::Tab {
            continue;
        }
        if skip.is_some_and(|s| s.contains(c.url.as_str())) {
            continue;
        }
        let rank = if query.is_empty() {
            1 + u32::from(c.active)
        } else {
            let title = score_folded(query, &fold(&c.title));
            let whole = score_words(query, &fold(&format!("{} {} {}", c.title, c.url, c.keywords)), false);
            if whole > 0 { whole + title } else { title }
        };
        if rank > 0 {
            scored.push((rank, c));
        }
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0));
    let items = scored
        .into_iter()
        .take(limit)
        .map(|(rank, c)| Item { id: c.id.clone(), title: c.title.clone(), subtitle: c.url.clone(), active: c.active, rank })
        .collect();
    Group { kind: group, items }
}

pub fn search(query: &str, sources: &Sources, limit: usize) -> Vec<Group> {
    let query = fold(query);
    let query = query.trim();
    let bookmarked: HashSet<&str> = sources.bookmarks.iter().map(|c| c.url.as_str()).collect();
    vec![
        pick(Kind::Tab, sources.tabs, query, limit, None),
        pick(Kind::Bookmark, sources.bookmarks, query, limit, None),
        pick(Kind::History, sources.history, query, limit, Some(&bookmarked)),
        pick(Kind::Action, sources.actions, query, limit.max(sources.actions.len()), None),
    ]
}

const MAX_QUERY: usize = 200;

fn tab_candidates(list: &[tabs::Tab], active: Option<u64>, language: &str) -> Vec<Candidate> {
    list.iter()
        .map(|t| {
            let shown = tabs::shown_url(&t.url);
            Candidate { id: t.id.to_string(), title: tabs::display_title(&t.url, &shown, t.title.as_deref(), language), url: shown, active: active == Some(t.id), ..Candidate::default() }
        })
        .collect()
}

pub fn other_theme(theme: &str) -> &'static str {
    if theme == "dark" { "light" } else { "dark" }
}

fn action_candidates(language: &str, theme: &str) -> Vec<Candidate> {
    ACTIONS
        .iter()
        .map(|(id, title, keywords)| Candidate {
            id: (*id).into(),
            title: i18n::translate(language, &if *id == "toggle-theme" { format!("palette.action.toggle-theme.{}", other_theme(theme)) } else { (*title).to_string() }, &[]),
            keywords: keywords.iter().map(|k| i18n::translate(language, k, &[])).collect::<Vec<_>>().join(" "),
            ..Candidate::default()
        })
        .collect()
}

pub fn query(app: &AppHandle, window: u64, text: &str, seq: u64) -> Value {
    let state = app.state::<AppState>();
    let language = state.language();
    let (tabs, private) = {
        let windows = state.windows();
        let found = windows.get(window);
        (found.map(|w| tab_candidates(w.tabs.tabs(), w.tabs.active(), language)).unwrap_or_default(), found.is_some_and(|w| w.private))
    };
    let bookmarks: Vec<Candidate> = state.bookmarks.list().iter().filter_map(Candidate::from_bookmark).collect();
    let history: Vec<Candidate> = if private { Vec::new() } else { state.history.list(None).iter().map(Candidate::from_history).collect() };
    let actions = action_candidates(language, &state.settings.get().theme);
    let text: String = text.chars().take(MAX_QUERY).collect();
    let groups = search(&text, &Sources { tabs: &tabs, bookmarks: &bookmarks, history: &history, actions: &actions }, LIMIT);
    json!({ "seq": seq, "language": language, "groups": groups })
}

#[derive(Debug, PartialEq)]
pub enum Target {
    Tab(u64),
    Url { url: String, new_tab: bool },
    Action(String),
    Ignored,
}

pub fn resolve(kind: Kind, id: &str, new_tab: bool, window_tabs: &[u64], stored_url: Option<&str>) -> Result<Target, String> {
    if new_tab && matches!(kind, Kind::Tab | Kind::Action) {
        return Ok(Target::Ignored);
    }
    match kind {
        Kind::Tab => {
            let tab = id.parse::<u64>().ok().filter(|t| window_tabs.contains(t)).ok_or("unknown tab")?;
            Ok(Target::Tab(tab))
        }
        Kind::Bookmark | Kind::History => {
            let url = stored_url.ok_or("unknown entry")?;
            if security::page_navigation(url, "guppy:") != security::Verdict::Allow {
                return Err(format!("navigation refused: {url}"));
            }
            Ok(Target::Url { url: url.into(), new_tab })
        }
        Kind::Action => ACTIONS.iter().find(|(known, _, _)| *known == id).map(|(known, _, _)| Target::Action((*known).into())).ok_or_else(|| "unknown action".into()),
    }
}

pub fn confirmed(action: &str, confirmed: bool) -> Result<(), String> {
    if action == "clear-cache" && !confirmed { Err("confirmation required".into()) } else { Ok(()) }
}

pub async fn run(app: &AppHandle, window: u64, kind: Kind, id: &str, new_tab: bool, confirm: bool) -> Result<Option<Value>, String> {
    let state = app.state::<AppState>();
    let (tab_ids, private, active) = {
        let windows = state.windows();
        let found = windows.get(window).ok_or("no such window")?;
        (found.tabs.tabs().iter().map(|t| t.id).collect::<Vec<_>>(), found.private, found.tabs.active())
    };
    let stored = match kind {
        Kind::Bookmark => state.bookmarks.list().into_iter().find(|i| i.id == id).and_then(|i| i.url),
        Kind::History if !private => state.history.get(id).map(|e| e.url),
        _ => None,
    };
    match resolve(kind, id, new_tab, &tab_ids, stored.as_deref())? {
        Target::Tab(tab) => tabs::activate(app, tab).map(|_| None),
        Target::Url { url, new_tab } => {
            close(app, window);
            match active {
                Some(tab) if !new_tab => nav::go(app, tab, &url),
                _ => tabs::create(app, window, Some(url)).map(|_| ()),
            }
            .map(|_| None)
        }
        Target::Action(action) => {
            confirmed(&action, confirm)?;
            match action.as_str() {
                "new-private-window" => {
                    close(app, window);
                    windows::create_private(app, Some(window)).map(|_| None)
                }
                "reader" => {
                    close(app, window);
                    crate::reader::toggle(app, window).await.map(|_| None)
                }
                "clip" => {
                    close(app, window);
                    crate::clip::panel::open(app, window).map(|_| None)
                }
                "inspector" => {
                    close(app, window);
                    crate::devtools::toggle(app, window).map(|_| None)
                }
                "qr" => {
                    close(app, window);
                    crate::qr::show(app, window).map(|_| None)
                }
                "about" => {
                    close(app, window);
                    tabs::open_internal(app, window, "about").map(|_| None)
                }
                "sleep-tabs" => Ok(Some(json!(discard::sweep_window(app, window)))),
                "toggle-theme" => {
                    let target = other_theme(&state.settings.get().theme);
                    crate::commands::apply_settings(app, &json!({ "theme": target })).map(|_| Some(json!(target)))
                }
                "clear-cache" => {
                    let webview = active.into_iter().chain(tab_ids).find_map(|tab| app.get_webview(&tabs::tab_label(tab))).ok_or("no tab to reach the profile")?;
                    webview2::clear_cache(&webview).await.map(|_| Some(json!("cache-cleared")))
                }
                _ => Ok(None),
            }
        }
        Target::Ignored => Ok(None),
    }
}

pub fn palette_area(window_width: f64, window_height: f64, chrome: f64) -> Area {
    let chrome = chrome.clamp(0.0, window_height.max(0.0));
    let width = WIDTH.min((window_width - 2.0 * MARGIN).max(0.0)).min(window_width.max(0.0));
    let y = chrome + (window_height - chrome) * TOP_SHARE;
    let height = HEIGHT.min((window_height - y - MARGIN).max(0.0));
    Area { x: (window_width - width) / 2.0, y, width, height }
}

static EPOCH: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
struct Inner {
    open: bool,
    from_ui: bool,
    epoch: u64,
}

#[derive(Default)]
pub struct Palette(Mutex<HashMap<u64, Inner>>);

impl Palette {
    fn lock(&self) -> MutexGuard<'_, HashMap<u64, Inner>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn is_open(&self, window: u64) -> bool {
        self.lock().get(&window).is_some_and(|i| i.open)
    }

    fn epoch(&self, window: u64) -> u64 {
        self.lock().get(&window).filter(|i| i.open).map_or(0, |i| i.epoch)
    }

    fn begin(&self, window: u64, from_ui: bool) -> bool {
        let mut all = self.lock();
        let inner = all.entry(window).or_default();
        let fresh = !inner.open;
        if fresh {
            *inner = Inner { open: true, from_ui, epoch: EPOCH.fetch_add(1, Ordering::SeqCst) + 1 };
        }
        fresh
    }

    fn is_current(&self, window: u64, epoch: u64) -> bool {
        self.lock().get(&window).is_some_and(|i| i.open && i.epoch == epoch)
    }

    fn end(&self, window: u64) -> Option<bool> {
        self.lock().get_mut(&window).filter(|i| i.open).map(|i| {
            i.open = false;
            i.from_ui
        })
    }
}

pub fn layout(app: &AppHandle, window: u64) {
    let Some(webview) = app.get_webview(&labels::palette(window)) else { return };
    let Some(frame) = app.get_window(&labels::win(window)) else { return };
    let Some(size) = frame.inner_size().ok().zip(frame.scale_factor().ok()).map(|(size, scale)| size.to_logical::<f64>(scale)) else { return };
    let Some((_, page)) = tabs::areas_full(app, window) else { return };
    let area = palette_area(size.width, size.height, page.y);
    let _ = webview.set_bounds(Rect { position: LogicalPosition::new(area.x, area.y).into(), size: LogicalSize::new(area.width, area.height).into() });
}

pub fn ready(app: &AppHandle, window: u64) {
    let _ = app.emit_to(labels::palette(window), "palette:focus", ());
}

pub fn open(app: &AppHandle, window: u64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let label = labels::palette(window);
    let frame = app.get_window(&labels::win(window)).ok_or("no such window")?;
    crate::find::close(app, window);
    crate::app_menu::close(app, window);
    let from_ui = app.get_webview(&labels::ui(window)).and_then(|ui| webview2::has_focus(&ui)).unwrap_or(false);
    if !state.palette.begin(window, from_ui) {
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.set_focus();
        }
        return app.emit_to(label, "palette:focus", ()).map_err(|e| e.to_string());
    }
    let epoch = state.palette.epoch(window);
    let builder = theme::style(app, WebviewBuilder::new(&label, WebviewUrl::App(PAGE.into())));
    if let Err(error) = frame.add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(WIDTH, HEIGHT)) {
        state.palette.end(window);
        return Err(error.to_string());
    }
    if !state.palette.is_current(window, epoch) {
        if let Some(overlay) = app.get_webview(&label) {
            let _ = overlay.close();
        }
        return Ok(());
    }
    layout(app, window);
    if let Some(webview) = app.get_webview(&label) {
        webview2::lock_down(&webview, None);
        shortcuts::watch(app, &webview);
        crate::context_menu::watch(app, &webview);
        let sink = app.clone();
        webview2::watch_lost_focus(&webview, move || lost_focus(&sink, window, epoch));
        let _ = webview2::raise(&webview);
        let _ = webview.set_focus();
    }
    Ok(())
}

fn dismiss(app: &AppHandle, window: u64) -> Option<bool> {
    let from_ui = app.state::<AppState>().palette.end(window)?;
    if let Some(overlay) = app.get_webview(&labels::palette(window)) {
        let _ = overlay.close();
    }
    Some(from_ui)
}

fn origin(app: &AppHandle, window: u64, from_ui: bool) -> Option<tauri::Webview> {
    let back = if from_ui { Some(labels::ui(window)) } else { app.state::<AppState>().windows().active(window).map(tabs::tab_label) };
    back.and_then(|label| app.get_webview(&label))
}

pub fn close(app: &AppHandle, window: u64) {
    let Some(from_ui) = dismiss(app, window) else { return };
    if let Some(webview) = origin(app, window, from_ui) {
        let _ = webview.set_focus();
    }
}

fn lost_focus(app: &AppHandle, window: u64, epoch: u64) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(150));
        let state = app.state::<AppState>();
        let back = app.get_webview(&labels::palette(window)).and_then(|w| webview2::has_focus(&w)).unwrap_or(false);
        if back || state.palette.epoch(window) != epoch {
            return;
        }
        let Some(from_ui) = dismiss(&app, window) else { return };
        let taken = [Some(labels::ui(window)), state.windows().active(window).map(tabs::tab_label)]
            .into_iter()
            .flatten()
            .filter_map(|label| app.get_webview(&label))
            .any(|webview| webview2::has_focus(&webview).unwrap_or(false));
        let active = app.get_window(&labels::win(window)).and_then(|w| w.is_focused().ok()).unwrap_or(false);
        if let Some(webview) = origin(&app, window, from_ui).filter(|_| !taken && active) {
            let _ = webview.set_focus();
        }
    });
}

pub fn tab_changed(app: &AppHandle, window: u64) {
    close(app, window);
}

pub fn toggle(app: &AppHandle, window: u64) -> Result<(), String> {
    if app.state::<AppState>().palette.is_open(window) {
        close(app, window);
        return Ok(());
    }
    open(app, window)
}

pub fn window_closed(app: &AppHandle, window: u64) {
    close(app, window);
    app.state::<AppState>().palette.lock().remove(&window);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::Instant;

    fn cand(id: &str, title: &str, url: &str) -> Candidate {
        Candidate { id: id.into(), title: title.into(), url: url.into(), ..Candidate::default() }
    }

    fn ids(g: &Group) -> Vec<&str> {
        g.items.iter().map(|i| i.id.as_str()).collect()
    }

    #[test]
    fn a_palette_dismissed_while_it_opens_is_no_longer_current() {
        let palette = Palette::default();
        assert!(palette.begin(1, false));
        let epoch = palette.epoch(1);
        assert!(palette.is_current(1, epoch));
        palette.end(1);
        assert!(!palette.is_current(1, epoch));
        assert!(palette.begin(1, false));
        assert!(!palette.is_current(1, epoch));
    }

    #[test]
    fn fold_lowercases_and_strips_accents() {
        assert_eq!(fold("\u{c9}l\u{e9}phant \u{c0} \u{c7}a \u{dc}ber"), "elephant a ca uber");
        assert_eq!(fold("\u{152}uf C\u{153}ur"), "oeuf coeur");
        assert_eq!(fold("ÆON Straße"), "aeon strasse");
        assert_eq!(fold("e\u{301}te\u{301}"), "ete");
        assert_eq!(fold("plain ASCII 42"), "plain ascii 42");
    }

    #[test]
    fn fold_covers_turkish_vietnamese_and_romanian_letters() {
        assert_eq!(fold("A\u{11f}a\u{e7} T\u{fc}rk\u{e7}e"), "agac turkce");
        assert_eq!(fold("Vi\u{1ec7}t Nam \u{1b0}\u{1a1}ng \u{1ef3}"), "viet nam uong y");
        assert_eq!(fold("\u{218}tefan \u{21b}ara"), "stefan tara");
    }

    #[test]
    fn scattered_letters_never_match_an_address_and_the_active_tab_leads_an_empty_query() {
        let marks = vec![cand("b1", "Nouveautes", "https://blog.example/news")];
        let acts = vec![cand("a1", "Switch to light theme", "")];
        let s = Sources { bookmarks: &marks, actions: &acts, ..Sources::default() };
        let found = search("thm", &s, LIMIT);
        assert!(found[1].items.is_empty(), "no match in the address");
        assert_eq!(ids(&found[3]), ["a1"]);
        let tabs = vec![cand("t1", "A", "https://a.example/"), Candidate { active: true, ..cand("t2", "B", "https://b.example/") }];
        assert_eq!(ids(&search("", &Sources { tabs: &tabs, ..Sources::default() }, LIMIT)[0]), ["t2", "t1"]);
    }

    #[test]
    fn score_orders_prefix_substring_subsequence() {
        let prefix = score("fire", "Mozilla Firefox");
        let sub = score("ire", "Mozilla Firefox");
        let seq = score("mzfx", "Mozilla Firefox");
        assert!(prefix > sub && sub > seq && seq > 0, "{prefix} {sub} {seq}");
        assert_eq!(score("zzz", "Mozilla Firefox"), 0);
    }

    #[test]
    fn score_requires_every_word_and_empty_matches_all() {
        assert!(score("mozilla fire", "Mozilla Firefox") > 0);
        assert_eq!(score("mozilla chrome", "Mozilla Firefox"), 0);
        assert!(score("", "n'importe quoi") > 0);
        assert!(score("   ", "") > 0);
    }

    #[test]
    fn score_ignores_case_and_accents() {
        assert!(score("ECOLE", "\u{e9}cole primaire") > 0);
        assert!(score("coeur", "Mon C\u{152}UR") > 0);
        assert_eq!(score("cafe", "un caf\u{e9}"), score("caf\u{e9}", "un cafe"));
    }

    fn sources_fixture() -> (Vec<Candidate>, Vec<Candidate>, Vec<Candidate>, Vec<Candidate>) {
        let tabs = vec![
            Candidate { active: true, ..cand("t1", "Guppy docs", "https://docs.example/guppy") },
            cand("t2", "R\u{e9}glages", "guppy://settings"),
        ];
        let marks = vec![cand("b1", "Guppy blog", "https://blog.example/"), cand("b2", "Cuisine", "https://cuisine.example/")];
        let hist = vec![
            cand("h1", "Blog (visit\u{e9})", "https://blog.example/"),
            cand("h2", "Guppy forum", "https://forum.example/"),
            cand("h3", "Internes", "guppy://history"),
        ];
        let actions = vec![
            Candidate { keywords: "incognito navigation privee".into(), ..cand("new-private-window", "Nouvelle fen\u{ea}tre priv\u{e9}e", "") },
            cand("toggle-theme", "Changer de th\u{e8}me", ""),
        ];
        (tabs, marks, hist, actions)
    }

    #[test]
    fn search_groups_order_dedupe_and_guppy_urls() {
        let (tabs, marks, hist, actions) = sources_fixture();
        let s = Sources { tabs: &tabs, bookmarks: &marks, history: &hist, actions: &actions };
        let g = search("guppy", &s, LIMIT);
        let kinds: Vec<Kind> = g.iter().map(|x| x.kind).collect();
        assert_eq!(kinds, [Kind::Tab, Kind::Bookmark, Kind::History, Kind::Action]);
        assert_eq!(ids(&g[0]), ["t1", "t2"]);
        assert_eq!(ids(&g[1]), ["b1"]);
        assert_eq!(ids(&g[2]), ["h2"]);
        assert!(g[3].items.is_empty());
        assert_eq!(ids(&search("incognito", &s, LIMIT)[3]), ["new-private-window"]);
    }

    #[test]
    fn search_empty_query_shows_overview_with_limits() {
        let tabs: Vec<_> = (0..3).map(|i| cand(&format!("t{i}"), "Onglet", "https://t.example/")).collect();
        let marks: Vec<_> = (0..10).map(|i| cand(&format!("b{i}"), "Fav", &format!("https://b{i}.example/"))).collect();
        let hist: Vec<_> = (0..10).map(|i| cand(&format!("h{i}"), "Hist", &format!("https://h{i}.example/"))).collect();
        let actions: Vec<_> = ACTIONS.iter().map(|a| cand(a.0, a.1, "")).collect();
        let s = Sources { tabs: &tabs, bookmarks: &marks, history: &hist, actions: &actions };
        let g = search("  ", &s, LIMIT);
        assert_eq!((g[0].items.len(), g[1].items.len(), g[2].items.len(), g[3].items.len()), (3, 6, 6, ACTIONS.len()));
        assert_eq!(ids(&g[2]), ["h0", "h1", "h2", "h3", "h4", "h5"]);
    }

    #[test]
    fn search_no_match_gives_empty_groups_and_is_deterministic() {
        let (tabs, marks, hist, actions) = sources_fixture();
        let s = Sources { tabs: &tabs, bookmarks: &marks, history: &hist, actions: &actions };
        let none = search("qqqqzzzz", &s, LIMIT);
        assert_eq!(none.len(), 4);
        assert!(none.iter().all(|g| g.items.is_empty()));
        assert_eq!(search("g", &s, LIMIT), search("g", &s, LIMIT));
    }

    #[test]
    fn search_ties_keep_source_order_and_better_scores_come_first() {
        let hist = vec![
            cand("x", "Xguppy", "https://x.example/"),
            cand("a", "Un site guppy", "https://a.example/"),
            cand("b", "Guppy d'abord", "https://b.example/"),
        ];
        let s = Sources { history: &hist, ..Sources::default() };
        assert_eq!(ids(&search("guppy", &s, LIMIT)[2]), ["a", "b", "x"]);
    }

    #[test]
    fn groups_serialize_as_camel_case_json() {
        let g = Group { kind: Kind::Action, items: vec![Item { id: "x".into(), title: "T".into(), subtitle: "S".into(), active: true, rank: 7 }] };
        assert_eq!(
            serde_json::to_value(&g).unwrap(),
            json!({"kind": "action", "items": [{"id": "x", "title": "T", "subtitle": "S", "active": true, "rank": 7}]})
        );
        for (k, name) in [(Kind::Tab, "tab"), (Kind::Bookmark, "bookmark"), (Kind::History, "history")] {
            assert_eq!(serde_json::to_value(k).unwrap(), json!(name));
        }
    }

    #[test]
    fn actions_catalogue_has_the_seven_fixed_ids() {
        let found: Vec<&str> = ACTIONS.iter().map(|a| a.0).collect();
        assert_eq!(found, ["new-private-window", "sleep-tabs", "toggle-theme", "clear-cache", "reader", "clip", "inspector", "qr", "about"]);
        assert!(confirmed("reader", false).is_ok());
        assert!(ACTIONS.iter().all(|a| a.1.starts_with("palette.action.") && !a.2.is_empty()));
    }

    #[test]
    fn candidates_come_from_history_and_bookmarks() {
        let e = history::Entry { id: "h".into(), title: "T".into(), url: "https://x.example/".into(), visited_at: 1 };
        assert_eq!(Candidate::from_history(&e).url, "https://x.example/");
        let folder = bookmarks::Item { id: "f".into(), kind: bookmarks::Kind::Folder, title: "D".into(), url: None, parent_id: None, added_at: None };
        assert!(Candidate::from_bookmark(&folder).is_none());
        let mark = bookmarks::Item { url: Some("https://x.example/".into()), kind: bookmarks::Kind::Bookmark, ..folder };
        assert_eq!(Candidate::from_bookmark(&mark).unwrap().url, "https://x.example/");
    }

    #[test]
    fn ten_thousand_history_entries_filter_quickly() {
        let hist: Vec<_> = (0..10_000)
            .map(|i| cand(&format!("h{i}"), &format!("Page num\u{e9}ro {i} poissons"), &format!("https://site{i}.example/chemin/{i}")))
            .collect();
        let s = Sources { history: &hist, ..Sources::default() };
        let start = Instant::now();
        let g = search("poisson 9999", &s, LIMIT);
        let ms = start.elapsed().as_millis();
        assert_eq!(ids(&g[2])[0], "h9999");
        assert!(ms < 250, "{ms} ms");
    }

    #[test]
    fn the_card_is_centred_at_most_560_wide_and_never_leaves_the_window() {
        let wide = palette_area(1400.0, 900.0, 80.0);
        assert_eq!((wide.width, wide.x), (560.0, 420.0));
        assert!((wide.y - (80.0 + 820.0 * 0.08)).abs() < 1e-9);
        assert_eq!(wide.height, 360.0);
        for (w, h, chrome) in [(600.0, 400.0, 112.0), (360.0, 300.0, 112.0), (200.0, 100.0, 112.0), (0.0, 0.0, 80.0), (800.0, 90.0, 112.0)] {
            let a = palette_area(w, h, chrome);
            assert!(a.x >= 0.0 && a.y >= 0.0 && a.width >= 0.0 && a.height >= 0.0, "{w}x{h}");
            assert!(a.x + a.width <= w + 1e-9 && a.y + a.height <= h.max(chrome) + 1e-9, "{w}x{h}");
        }
        let small = palette_area(600.0, 400.0, 112.0);
        assert_eq!((small.width, small.x), (560.0, 20.0));
        assert!(small.height > 200.0, "room for the field and a few rows");
    }

    #[test]
    fn one_overlay_per_window_and_the_origin_is_kept_until_it_closes() {
        let palette = Palette::default();
        assert!(!palette.is_open(1));
        assert!(palette.begin(1, true));
        assert!(!palette.begin(1, false), "a second opening reuses the overlay");
        assert!(palette.begin(2, false));
        assert_eq!((palette.is_open(1), palette.is_open(2)), (true, true));
        assert_eq!((palette.end(1), palette.end(1), palette.end(2), palette.end(3)), (Some(true), None, Some(false), None));
        assert!(palette.begin(1, false) && palette.end(1) == Some(false));
    }

    #[test]
    fn every_opening_has_its_own_epoch_so_a_stale_focus_loss_is_ignored() {
        let palette = Palette::default();
        assert_eq!(palette.epoch(1), 0);
        palette.begin(1, false);
        let first = palette.epoch(1);
        assert!(first > 0);
        palette.end(1);
        assert_eq!(palette.epoch(1), 0, "closed: nothing to dismiss");
        palette.begin(1, false);
        assert!(palette.epoch(1) > first, "reopened: the old overlay's event no longer matches");
    }

    #[test]
    fn tabs_and_actions_are_candidates_in_the_current_language() {
        let mut list = tabs::TabList::default();
        list.add_with_id(7, "https://a.example/page");
        list.update(7, |t| t.title = Some("Page A".into()));
        let found = tab_candidates(list.tabs(), list.active(), "en");
        assert_eq!((found[0].id.as_str(), found[0].title.as_str(), found[0].url.as_str(), found[0].active), ("7", "Page A", "https://a.example/page", true));
        let fr = action_candidates("fr", "dark");
        let en = action_candidates("en", "dark");
        assert_eq!(fr.len(), ACTIONS.len());
        assert!(fr.iter().zip(&en).all(|(f, e)| f.id == e.id && f.title != e.title && f.title != f.id && !f.keywords.is_empty() && !f.keywords.contains("palette.")));
        let s = Sources { actions: &fr, ..Sources::default() };
        assert_eq!(search("fenetre privee", &s, LIMIT)[3].items[0].id, "new-private-window");
    }

    #[test]
    fn the_theme_action_names_the_theme_it_leads_to() {
        let title = |lang, theme| action_candidates(lang, theme).into_iter().find(|c| c.id == "toggle-theme").unwrap().title;
        assert_eq!((other_theme("dark"), other_theme("light"), other_theme("?")), ("light", "dark", "dark"));
        assert_eq!((title("en", "dark").as_str(), title("en", "light").as_str()), ("Switch to light theme", "Switch to dark theme"));
        assert_eq!(title("fr", "dark"), "Passer au th\u{e8}me clair");
    }

    #[test]
    fn a_result_resolves_to_its_target_and_foreign_ids_are_refused() {
        let mine = [1, 2, 3];
        assert_eq!(resolve(Kind::Tab, "2", false, &mine, None), Ok(Target::Tab(2)));
        assert_eq!(resolve(Kind::Tab, "2", true, &mine, None), Ok(Target::Ignored));
        assert!(resolve(Kind::Tab, "9", false, &mine, None).is_err());
        assert!(resolve(Kind::Tab, "x", false, &mine, None).is_err());
        assert!(resolve(Kind::Tab, "-1", false, &mine, None).is_err());
        assert_eq!(resolve(Kind::Bookmark, "b", false, &mine, Some("https://a.org/")), Ok(Target::Url { url: "https://a.org/".into(), new_tab: false }));
        assert_eq!(resolve(Kind::History, "h", true, &mine, Some("https://a.org/")), Ok(Target::Url { url: "https://a.org/".into(), new_tab: true }));
        assert!(resolve(Kind::Bookmark, "gone", false, &mine, None).is_err());
        assert!(resolve(Kind::History, "gone", false, &mine, None).is_err());
    }

    #[test]
    fn only_web_and_guppy_addresses_are_opened() {
        for bad in ["javascript:alert(1)", "file:///c:/x", "data:text/html,x", "mailto:a@b.c", "view-source:https://a.org", "about:blank", ""] {
            assert!(resolve(Kind::Bookmark, "b", false, &[], Some(bad)).is_err(), "{bad}");
        }
        assert!(resolve(Kind::History, "h", false, &[], Some("guppy://settings")).is_ok());
    }

    #[test]
    fn actions_are_known_ones_only() {
        assert_eq!(resolve(Kind::Action, "sleep-tabs", false, &[], None), Ok(Target::Action("sleep-tabs".into())));
        assert_eq!(resolve(Kind::Action, "sleep-tabs", true, &[], None), Ok(Target::Ignored));
        assert!(resolve(Kind::Action, "format-disk", false, &[], None).is_err());
    }

    #[test]
    fn clearing_the_cache_is_refused_without_a_confirmation() {
        assert!(confirmed("clear-cache", false).is_err());
        assert!(confirmed("clear-cache", true).is_ok());
        assert!(confirmed("sleep-tabs", false).is_ok());
    }

    #[test]
    fn the_kind_comes_from_json_in_lowercase() {
        assert_eq!(serde_json::from_value::<Kind>(json!("bookmark")).unwrap(), Kind::Bookmark);
        assert!(serde_json::from_value::<Kind>(json!("Bookmark")).is_err());
    }
}
