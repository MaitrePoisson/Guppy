// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::OnceLock;

pub type Messages = BTreeMap<String, String>;

const EN: &str = include_str!("../../src/i18n/locales/en.json");
const FR: &str = include_str!("../../src/i18n/locales/fr.json");
const FALLBACK: &str = "en";
const SUPPORTED: [(&str, &str, &str); 2] = [("en", "English", EN), ("fr", "Fran\u{e7}ais", FR)];

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Language {
    pub code: &'static str,
    pub name: &'static str,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct I18nData {
    pub lang: &'static str,
    pub messages: Messages,
    pub languages: Vec<Language>,
}

pub fn languages() -> Vec<Language> {
    SUPPORTED.iter().map(|&(code, name, _)| Language { code, name }).collect()
}

pub fn is_language(code: &str) -> bool {
    SUPPORTED.iter().any(|&(c, _, _)| c == code)
}

fn dictionary(code: &str) -> Option<&'static Messages> {
    static DICTS: OnceLock<Vec<Messages>> = OnceLock::new();
    let dicts = DICTS.get_or_init(|| SUPPORTED.iter().map(|&(_, _, json)| serde_json::from_str(json).expect("invalid locale file")).collect());
    SUPPORTED.iter().position(|&(c, _, _)| c == code).map(|i| &dicts[i])
}

pub fn resolve_language(locale: Option<&str>) -> &'static str {
    let base = locale.unwrap_or("").to_lowercase();
    let base = base.split(['-', '_']).next().unwrap_or("");
    SUPPORTED.iter().map(|&(c, _, _)| c).find(|&c| c == base).unwrap_or(FALLBACK)
}

pub fn effective_language(chosen: Option<&str>, system_locale: Option<&str>) -> &'static str {
    chosen.filter(|c| is_language(c)).map_or_else(|| resolve_language(system_locale), |c| resolve_language(Some(c)))
}

pub fn messages_for(code: &str) -> Messages {
    merge(dictionary(FALLBACK).cloned().unwrap_or_default(), dictionary(code))
}

fn merge(mut base: Messages, over: Option<&Messages>) -> Messages {
    base.extend(over.into_iter().flatten().map(|(k, v)| (k.clone(), v.clone())));
    base
}

fn interpolate(text: &str, params: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let tail = &rest[open..];
        let name_len = tail[1..].find(|c: char| !(c.is_alphanumeric() || c == '_')).unwrap_or(tail.len() - 1);
        let closes = name_len > 0 && tail[1 + name_len..].starts_with('}');
        match params.iter().find(|(k, _)| closes && *k == &tail[1..1 + name_len]) {
            Some((_, v)) => {
                out.push_str(v);
                rest = &tail[name_len + 2..];
            }
            None => {
                out.push('{');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

pub fn translate(code: &str, key: &str, params: &[(&str, &str)]) -> String {
    let messages = messages_for(code);
    interpolate(messages.get(key).map_or(key, String::as_str), params)
}

pub fn data(lang: Option<&str>, current: &'static str) -> Result<I18nData, String> {
    let code = match lang {
        Some(l) => SUPPORTED.iter().map(|&(c, _, _)| c).find(|&c| c == l).ok_or("invalid language")?,
        None => current,
    };
    Ok(I18nData { lang: code, messages: messages_for(code), languages: languages() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    use std::fs;
    use std::path::{Path, PathBuf};

    fn params(text: &str) -> BTreeSet<String> {
        let mut out = BTreeSet::new();
        let mut rest = text;
        while let Some(i) = rest.find('{') {
            let tail = &rest[i + 1..];
            let n = tail.find(|c: char| !(c.is_alphanumeric() || c == '_')).unwrap_or(tail.len());
            if n > 0 && tail[n..].starts_with('}') {
                out.insert(tail[..n].to_string());
            }
            rest = tail;
        }
        out
    }

    #[test]
    fn languages_are_english_and_french_with_native_names() {
        let l = languages();
        assert_eq!(l.iter().map(|l| l.code).collect::<Vec<_>>(), ["en", "fr"]);
        assert_eq!((l[0].name, l[1].name), ("English", "Fran\u{e7}ais"));
    }

    #[test]
    fn resolve_language_region_case_unknown_and_missing() {
        for (input, want) in [(Some("fr-FR"), "fr"), (Some("FR"), "fr"), (Some("fr_CA"), "fr"), (Some("en-US"), "en"), (Some("de"), "en"), (Some(""), "en"), (None, "en")] {
            assert_eq!(resolve_language(input), want, "{input:?}");
        }
    }

    #[test]
    fn effective_language_is_the_chosen_one_else_the_system_one() {
        assert_eq!(effective_language(None, Some("fr-FR")), "fr");
        assert_eq!(effective_language(Some("en"), Some("fr-FR")), "en");
        assert_eq!(effective_language(Some("klingon"), Some("fr-FR")), "fr");
        assert_eq!(effective_language(None, Some("de-DE")), "en");
    }

    #[test]
    fn every_language_has_the_same_keys_and_parameters_as_english() {
        let en = dictionary("en").unwrap();
        for (code, _, _) in SUPPORTED {
            let d = dictionary(code).unwrap();
            assert_eq!(d.keys().collect::<Vec<_>>(), en.keys().collect::<Vec<_>>(), "{code}");
            for (k, v) in en {
                assert_eq!(params(&d[k]), params(v), "{code}:{k}");
            }
        }
    }

    #[test]
    fn t_parameters_fallback_to_english_then_to_the_key() {
        assert_eq!(translate("en", "find.count", &[("n", "3"), ("total", "7")]), "3 of 7");
        assert_eq!(translate("fr", "find.count", &[("n", "3"), ("total", "7")]), dictionary("fr").unwrap()["find.count"].replace("{n}", "3").replace("{total}", "7"));
        assert_eq!(translate("en", "find.count", &[]), "{n} of {total}");
        assert_eq!(translate("xx", "toolbar.back", &[]), "Back");
        assert_eq!(translate("fr", "no.such.key", &[]), "no.such.key");
        assert_eq!(translate("fr", "toString", &[]), "toString");
        assert_eq!(interpolate("{a} {} {b {a}", &[("a", "1")]), "1 {} {b 1");
    }

    #[test]
    fn a_key_missing_from_a_language_shows_the_english_text() {
        let en = dictionary("en").unwrap();
        let mut fr = dictionary("fr").unwrap().clone();
        fr.remove("menu.zoom");
        assert_eq!(merge(en.clone(), Some(&fr))["menu.zoom"], en["menu.zoom"]);
        assert_eq!(messages_for("fr")["menu.zoom"], dictionary("fr").unwrap()["menu.zoom"]);
        assert_eq!(messages_for("xx"), *en);
    }

    #[test]
    fn data_previews_a_language_and_refuses_an_unknown_one() {
        assert_eq!(data(None, "fr").unwrap().lang, "fr");
        let d = data(Some("en"), "fr").unwrap();
        assert_eq!((d.lang, d.messages["toolbar.back"].as_str()), ("en", "Back"));
        assert_eq!(d.languages.len(), 2);
        assert_eq!(data(Some("klingon"), "fr").unwrap_err(), "invalid language");
        assert_eq!(data(Some("FR"), "en").unwrap_err(), "invalid language");
    }

    fn dynamic_keys() -> Vec<String> {
        let states = ["progressing", "paused", "completed", "cancelled", "interrupted"].map(|s| format!("downloads.state.{s}"));
        let actions = ["cancel", "open", "showInFolder", "remove"].map(|a| format!("downloads.{a}"));
        let lock = ["default", "custom", "blocked"].map(|s| format!("lock.{s}"));
        let kinds = ["camera", "microphone", "geolocation", "notifications"];
        let lock_kinds = kinds.map(|k| format!("lock.kind.{k}"));
        let prompts = kinds.map(|k| format!("permission.{k}"));
        let lock_states = ["ask", "allow", "block"].map(|s| format!("lock.state.{s}"));
        let groups = ["tab", "bookmark", "history", "action"].map(|g| format!("palette.group.{g}"));
        let errors = ["offline", "timeout", "server", "signature", "interrupted", "install", "other"].map(|k| format!("update.error.{k}"));
        let progress = ["checking", "upToDate", "available", "downloading", "ready", "installing", "off"].map(|k| format!("settings.update.status.{k}"));
        let palette = crate::palette::ACTIONS.iter().flat_map(|(_, title, words)| std::iter::once(*title).chain(words.iter().copied())).map(String::from).chain(["palette.action.toggle-theme.dark", "palette.theme.light", "palette.theme.dark"].map(String::from));
        let net_kinds = ["document", "script", "stylesheet", "image", "font", "xhr", "media", "other"].map(|k| format!("devtools.net.kind.{k}"));
        let con_levels = ["error", "warn", "log"].map(|k| format!("devtools.con.level.{k}"));
        states.into_iter().chain(net_kinds).chain(con_levels).chain(actions).chain(lock).chain(lock_kinds).chain(prompts).chain(lock_states).chain(groups).chain(errors).chain(progress).chain(palette).collect()
    }

    fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
        for e in fs::read_dir(dir).into_iter().flatten().flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            if p.is_dir() {
                if name != "locales" {
                    sources(&p, out);
                }
            } else if [".js", ".html", ".rs"].iter().any(|x| name.ends_with(x)) {
                out.push(p);
            }
        }
    }

    fn used_keys(prefixes: &BTreeSet<&str>) -> BTreeSet<String> {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut files = Vec::new();
        sources(&root.join("src"), &mut files);
        sources(&root.join("src-tauri").join("src"), &mut files);
        files.extend(["renderer.js", "index.html"].map(|f| root.join(f)));
        let mut used: BTreeSet<String> = dynamic_keys().into_iter().collect();
        for f in files.iter().filter(|f| f.is_file() && !f.ends_with("i18n.rs")) {
            let text = fs::read_to_string(f).unwrap_or_default();
            for (i, q) in text.char_indices().filter(|(_, c)| matches!(c, '\'' | '"' | '`')) {
                let body = &text[i + 1..];
                let Some(end) = body.find(q) else { continue };
                let s = &body[..end];
                let mut words = s.split('.');
                let first = words.next().unwrap_or("");
                let rest: Vec<&str> = words.collect();
                let is_word = |w: &&str| !w.is_empty() && w.chars().all(|c| c.is_ascii_alphanumeric());
                let skip = rest.last().is_some_and(|w| ["json", "js", "html", "css", "rs"].contains(w));
                if prefixes.contains(first) && !rest.is_empty() && rest.iter().all(is_word) && !skip {
                    used.insert(s.to_string());
                }
            }
        }
        used
    }

    #[test]
    fn keys_used_in_the_code_and_keys_of_en_json_are_the_same_set() {
        let en = dictionary("en").unwrap();
        let prefixes: BTreeSet<&str> = en.keys().filter_map(|k| k.split('.').next()).collect();
        let used = used_keys(&prefixes);
        let unknown: Vec<&String> = used.iter().filter(|k| !en.contains_key(*k)).collect();
        let unused: Vec<&String> = en.keys().filter(|k| !used.contains(*k)).collect();
        assert!(unknown.is_empty(), "keys used but missing from en.json: {unknown:?}");
        assert!(unused.is_empty(), "keys of en.json used nowhere: {unused:?}");
    }
}
