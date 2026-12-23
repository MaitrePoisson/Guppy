// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.

#![allow(dead_code)]

use crate::{bookmarks, history};
use serde::Serialize;
use std::collections::HashSet;

pub const LIMIT: usize = 6;

pub const ACTIONS: &[(&str, &str, &[&str])] = &[
    ("new-private-window", "palette.action.new-private-window", &["palette.keywords.new-private-window"]),
    ("sleep-tabs", "palette.action.sleep-tabs", &["palette.keywords.sleep-tabs"]),
    ("toggle-theme", "palette.action.toggle-theme", &["palette.keywords.toggle-theme"]),
    ("clear-cache", "palette.action.clear-cache", &["palette.keywords.clear-cache"]),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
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
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' | 'ă' | 'ą' => out.push('a'),
            'ç' | 'ć' | 'č' => out.push('c'),
            'ď' | 'đ' => out.push('d'),
            'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ė' | 'ę' | 'ě' => out.push('e'),
            'ì' | 'í' | 'î' | 'ï' | 'ī' | 'į' => out.push('i'),
            'ł' => out.push('l'),
            'ñ' | 'ń' | 'ň' => out.push('n'),
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' | 'ő' => out.push('o'),
            'ř' => out.push('r'),
            'ś' | 'š' | 'ş' => out.push('s'),
            'ť' | 'ţ' => out.push('t'),
            'ù' | 'ú' | 'û' | 'ü' | 'ū' | 'ů' | 'ű' | 'ų' => out.push('u'),
            'ý' | 'ÿ' => out.push('y'),
            'ź' | 'ż' | 'ž' => out.push('z'),
            'œ' => out.push_str("oe"),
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

fn word_score(word: &str, hay: &str) -> u32 {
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
    let mut total = 0;
    let mut any = false;
    for word in query.split_whitespace() {
        any = true;
        match word_score(word, hay) {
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
            1
        } else {
            let whole = score_folded(query, &fold(&format!("{} {} {}", c.title, c.url, c.keywords)));
            if whole == 0 { 0 } else { whole + score_folded(query, &fold(&c.title)) }
        };
        if rank > 0 {
            scored.push((rank, c));
        }
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0));
    let items = scored
        .into_iter()
        .take(limit)
        .map(|(_, c)| Item { id: c.id.clone(), title: c.title.clone(), subtitle: c.url.clone(), active: c.active })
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
        pick(Kind::Action, sources.actions, query, limit, None),
    ]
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
    fn fold_lowercases_and_strips_accents() {
        assert_eq!(fold("Éléphant À Ça Über"), "elephant a ca uber");
        assert_eq!(fold("Œuf Cœur"), "oeuf coeur");
        assert_eq!(fold("ÆON Straße"), "aeon strasse");
        assert_eq!(fold("e\u{301}te\u{301}"), "ete");
        assert_eq!(fold("plain ASCII 42"), "plain ascii 42");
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
        assert!(score("ECOLE", "école primaire") > 0);
        assert!(score("coeur", "Mon CŒUR") > 0);
        assert_eq!(score("cafe", "un café"), score("café", "un cafe"));
    }

    fn sources_fixture() -> (Vec<Candidate>, Vec<Candidate>, Vec<Candidate>, Vec<Candidate>) {
        let tabs = vec![
            Candidate { active: true, ..cand("t1", "Guppy docs", "https://docs.example/guppy") },
            cand("t2", "Réglages", "guppy://settings"),
        ];
        let marks = vec![cand("b1", "Guppy blog", "https://blog.example/"), cand("b2", "Cuisine", "https://cuisine.example/")];
        let hist = vec![
            cand("h1", "Blog (visité)", "https://blog.example/"),
            cand("h2", "Guppy forum", "https://forum.example/"),
            cand("h3", "Internes", "guppy://history"),
        ];
        let actions = vec![
            Candidate { keywords: "incognito navigation privee".into(), ..cand("new-private-window", "Nouvelle fenêtre privée", "") },
            cand("toggle-theme", "Changer de thème", ""),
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
        assert_eq!((g[0].items.len(), g[1].items.len(), g[2].items.len(), g[3].items.len()), (3, 6, 6, 4));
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
        let g = Group { kind: Kind::Action, items: vec![Item { id: "x".into(), title: "T".into(), subtitle: "S".into(), active: true }] };
        assert_eq!(
            serde_json::to_value(&g).unwrap(),
            json!({"kind": "action", "items": [{"id": "x", "title": "T", "subtitle": "S", "active": true}]})
        );
        for (k, name) in [(Kind::Tab, "tab"), (Kind::Bookmark, "bookmark"), (Kind::History, "history")] {
            assert_eq!(serde_json::to_value(k).unwrap(), json!(name));
        }
    }

    #[test]
    fn actions_catalogue_has_the_four_fixed_ids() {
        let found: Vec<&str> = ACTIONS.iter().map(|a| a.0).collect();
        assert_eq!(found, ["new-private-window", "sleep-tabs", "toggle-theme", "clear-cache"]);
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
            .map(|i| cand(&format!("h{i}"), &format!("Page numéro {i} sur les poissons"), &format!("https://site{i}.example/chemin/{i}")))
            .collect();
        let s = Sources { history: &hist, ..Sources::default() };
        let start = Instant::now();
        let g = search("poisson 9999", &s, LIMIT);
        let ms = start.elapsed().as_millis();
        assert_eq!(ids(&g[2])[0], "h9999");
        assert!(ms < 250, "{ms} ms");
    }
}
