// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::i18n;
use crate::shortcuts::{Action, TABLE};
use serde_json::{json, Value};

const CREATED: &str = "2026-12-15";
const UNRELEASED: &str = "Unreleased";
const CHANGELOG_EN: &str = include_str!("../../CHANGELOG.md");
const CHANGELOG_FR: &str = include_str!("../../CHANGELOG.fr.md");
const SPAN: usize = 4;

type Row = (&'static str, &'static [Action]);

const GROUPS: &[(&str, &[Row])] = &[
    (
        "about.group.tabs",
        &[
            ("about.key.newTab", &[Action::NewTab]),
            ("about.key.closeTab", &[Action::CloseTab]),
            ("about.key.reopen", &[Action::Reopen]),
            ("about.key.nextTab", &[Action::Cycle(1)]),
            ("about.key.previousTab", &[Action::Cycle(-1)]),
            ("about.key.moveLeft", &[Action::Shift(-1)]),
            ("about.key.moveRight", &[Action::Shift(1)]),
            ("about.key.nthTab", &[Action::Nth(1), Action::Nth(2), Action::Nth(3), Action::Nth(4), Action::Nth(5), Action::Nth(6), Action::Nth(7), Action::Nth(8)]),
            ("about.key.lastTab", &[Action::Nth(9)]),
            ("about.key.newWindow", &[Action::NewWindow]),
            ("about.key.newPrivateWindow", &[Action::NewPrivateWindow]),
        ],
    ),
    (
        "about.group.navigation",
        &[
            ("about.key.address", &[Action::Omnibox]),
            ("about.key.palette", &[Action::Palette]),
            ("about.key.back", &[Action::Nav("back")]),
            ("about.key.forward", &[Action::Nav("forward")]),
            ("about.key.reload", &[Action::Nav("reload")]),
            ("about.key.reloadHard", &[Action::Nav("reloadHard")]),
            ("about.key.find", &[Action::Find]),
        ],
    ),
    (
        "about.group.view",
        &[
            ("about.key.split", &[Action::SplitToggle]),
            ("about.key.reader", &[Action::Reader]),
            ("about.key.pip", &[Action::Nav("pip")]),
            ("about.key.zoomIn", &[Action::Zoom(1)]),
            ("about.key.zoomOut", &[Action::Zoom(-1)]),
            ("about.key.zoomReset", &[Action::Zoom(0)]),
            ("about.key.fullscreen", &[Action::Fullscreen]),
        ],
    ),
    (
        "about.group.tools",
        &[
            ("about.key.bookmark", &[Action::Bookmark]),
            ("about.key.bookmarks", &[Action::OpenInternal("bookmarks")]),
            ("about.key.bookmarksBar", &[Action::ToggleBookmarksBar]),
            ("about.key.history", &[Action::OpenInternal("history")]),
            ("about.key.downloads", &[Action::OpenInternal("downloads")]),
            ("about.key.clips", &[Action::Clips]),
            ("about.key.inspector", &[Action::Inspector]),
            ("about.key.devtools", &[Action::Nav("devtools")]),
        ],
    ),
];

#[derive(Debug, Default, PartialEq)]
struct Release {
    version: String,
    date: String,
    sections: Vec<(String, Vec<String>)>,
}

fn key_name(part: &str) -> String {
    match part {
        "plus" => "+".into(),
        "minus" => "-".into(),
        "pageup" => "PageUp".into(),
        "pagedown" => "PageDown".into(),
        other => {
            let mut letters = other.chars();
            letters.next().map(|first| first.to_uppercase().chain(letters).collect()).unwrap_or_default()
        }
    }
}

fn shown(chord: &str) -> String {
    chord.split('+').map(key_name).collect::<Vec<_>>().join("+")
}

fn keys(actions: &[Action]) -> Vec<String> {
    let found: Vec<String> = TABLE.iter().filter(|(_, action)| actions.contains(action)).map(|(chord, _)| shown(chord)).collect();
    match (found.first(), found.last()) {
        (Some(first), Some(last)) if found.len() > SPAN => vec![format!("{first} \u{2026} {last}")],
        _ => found,
    }
}

fn shortcuts(lang: &str) -> Value {
    let groups: Vec<Value> = GROUPS
        .iter()
        .map(|(group, rows)| {
            let rows: Vec<Value> = rows.iter().map(|(name, actions)| json!({ "label": i18n::translate(lang, name, &[]), "keys": keys(actions) })).collect();
            json!({ "title": i18n::translate(lang, group, &[]), "rows": rows })
        })
        .collect();
    Value::Array(groups)
}

fn plain(text: &str) -> String {
    text.replace('`', "").replace("**", "")
}

fn releases(changelog: &str) -> Vec<Release> {
    let mut found: Vec<Release> = Vec::new();
    for line in changelog.lines() {
        if let Some(head) = line.strip_prefix("## [") {
            let (version, date) = head.split_once(']').unwrap_or((head, ""));
            found.push(Release { version: version.into(), date: date.trim_start_matches([' ', '-']).trim().into(), sections: Vec::new() });
            continue;
        }
        let Some(release) = found.last_mut() else { continue };
        if let Some(title) = line.strip_prefix("### ") {
            release.sections.push((title.trim().into(), Vec::new()));
        } else if let Some(item) = line.strip_prefix("- ") {
            if let Some((_, items)) = release.sections.last_mut() {
                items.push(plain(item.trim()));
            }
        }
    }
    found.retain(|r| r.sections.iter().any(|(_, items)| !items.is_empty()));
    found
}

pub fn info(lang: &str) -> Value {
    let changelog = if lang == "fr" { CHANGELOG_FR } else { CHANGELOG_EN };
    let history: Vec<Value> = releases(changelog)
        .into_iter()
        .map(|release| {
            let version = if release.version == UNRELEASED { i18n::translate(lang, "about.unreleased", &[]) } else { release.version };
            let sections: Vec<Value> = release.sections.into_iter().map(|(title, items)| json!({ "title": title, "items": items })).collect();
            json!({ "version": version, "date": release.date, "sections": sections })
        })
        .collect();
    json!({ "version": env!("CARGO_PKG_VERSION"), "created": CREATED, "shortcuts": shortcuts(lang), "releases": history })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_shortcut_of_the_application_is_listed_once() {
        let listed: Vec<Action> = GROUPS.iter().flat_map(|(_, rows)| rows.iter().flat_map(|(_, actions)| actions.iter().copied())).collect();
        for (chord, action) in TABLE {
            assert_eq!(listed.iter().filter(|a| *a == action).count(), 1, "{chord}");
        }
        for (_, rows) in GROUPS {
            for (name, actions) in *rows {
                assert!(!keys(actions).is_empty(), "{name}");
            }
        }
    }

    #[test]
    fn shortcuts_are_written_the_way_the_keyboard_shows_them() {
        assert_eq!(shown("ctrl+shift+pageup"), "Ctrl+Shift+PageUp");
        assert_eq!(shown("ctrl+plus"), "Ctrl++");
        assert_eq!(shown("f11"), "F11");
        assert_eq!(keys(GROUPS[0].1[7].1), ["Ctrl+1 \u{2026} Ctrl+8"]);
    }

    #[test]
    fn the_changelog_is_read_version_by_version() {
        let text = "# Changelog\n\n## [Unreleased]\n\n## [1.1.0] - 2026-01-02\n\n### Added\n\n- One `thing`.\n- Two.\n\n[1.1.0]: https://x\n";
        assert_eq!(releases(text), [Release { version: "1.1.0".into(), date: "2026-01-02".into(), sections: vec![("Added".into(), vec!["One thing.".into(), "Two.".into()])] }]);
        assert!(releases(CHANGELOG_EN).len() > 40);
        assert_eq!(releases(CHANGELOG_EN)[0].version, releases(CHANGELOG_FR)[0].version);
    }
}
