// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
pub mod markdown;
pub mod panel;
pub mod store;
pub mod toast;

use crate::reader::{self, Article};
use crate::state::AppState;
use crate::{tabs, webview2};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Manager};

pub fn tab_changed(app: &AppHandle, window: u64) {
    crate::devtools::raise(app, window);
    panel::raise(app, window);
}

static SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Page,
    Selection,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Toast {
    Copied,
    Pinned,
    Cut,
    Empty,
    Failed,
    NoVideo,
    NoQr,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub struct Clip {
    pub id: String,
    pub title: String,
    pub url: String,
    pub markdown: String,
    pub html: String,
    pub at: u64,
    pub scope: Scope,
    #[serde(default)]
    pub truncated: bool,
}

#[derive(Debug, PartialEq)]
pub enum Captured {
    Clip(Clip),
    Empty,
    Failed,
    Unavailable,
}

pub fn script_for(scope: Scope, extract: &str) -> String {
    match scope {
        Scope::Page => format!("globalThis.__harpon = 'page'; try {{\n{extract}\n}} finally {{ delete globalThis.__harpon }}"),
        Scope::Selection => format!("globalThis.__harpon = 'selection'; try {{\n{extract}\n}} finally {{ delete globalThis.__harpon }}"),
    }
}

pub fn capturable(url: &str, discarded: bool, loading: bool) -> bool {
    !discarded && !loading && reader::is_web(url)
}

impl Clip {
    pub fn from_article(article: &Article, scope: Scope, at: u64, id: String) -> Clip {
        let (body, truncated) = markdown::to_markdown_capped(&article.html);
        let markdown = match scope {
            Scope::Page if body.trim().is_empty() => String::new(),
            Scope::Page => format!("# {}\n\n{body}", markdown::escape(&article.title)).trim().to_string(),
            Scope::Selection => body,
        };
        Clip { id, title: article.title.clone(), url: article.url.clone(), markdown, html: article.html.clone(), at, scope, truncated }
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

pub async fn capture(app: &AppHandle, tab: u64, scope: Scope) -> Captured {
    let state = app.state::<AppState>();
    let current = state.windows().tab(tab).cloned();
    let Some(tab) = current.filter(|tab| capturable(&tab.url, tab.discarded, tab.loading)) else { return Captured::Unavailable };
    let Some(webview) = app.get_webview(&tabs::tab_label(tab.id)) else { return Captured::Failed };
    let receiver = webview2::execute_script(&webview, &script_for(scope, reader::SCRIPT));
    let answer = tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(reader::ANSWER_WITHIN)).await;
    let Ok(Ok(Some(raw))) = answer else { return Captured::Failed };
    match reader::parse(&raw) {
        Some(article) => {
            let at = now_ms();
            let id = format!("{at}-{}", SEQUENCE.fetch_add(1, Ordering::Relaxed));
            Captured::Clip(Clip::from_article(&article, scope, at, id))
        }
        None if raw.trim() == "null" => Captured::Empty,
        None => Captured::Failed,
    }
}

pub fn changed(app: &AppHandle, window: u64, id: Option<&str>) {
    let _ = if app.state::<AppState>().private_window(window).is_some() {
        app.emit_to(crate::labels::clip(window), "clip:changed", id)
    } else {
        app.emit("clip:changed", id)
    };
}

pub fn pin(app: &AppHandle, window: u64, clip: Clip) -> Result<(), String> {
    let state = app.state::<AppState>();
    let kept = state.with_clips(state.private_window(window), |clips| clips.add(clip))?;
    changed(app, window, Some(&kept.id));
    panel::open(app, window)
}

pub fn notify(app: &AppHandle, window: u64, toast: Toast) {
    eprintln!("clip: toast {toast:?} window {window}");
    if let Err(error) = toast::show(app, window, toast) {
        eprintln!("clip: toast not shown: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXTRACT: &str = "(() => 1)()";

    fn article() -> Article {
        Article { title: "Le titre".into(), url: "https://example.com/a".into(), html: "<p>Un <strong>mot</strong></p>".into(), ..Article::default() }
    }

    #[test]
    fn selection_envelope_sets_then_removes_the_flag() {
        let script = script_for(Scope::Selection, EXTRACT);
        assert_eq!(script, "globalThis.__harpon = 'selection'; try {\n(() => 1)()\n} finally { delete globalThis.__harpon }");
        let set = script.find("__harpon = 'selection'").unwrap();
        let unset = script.find("delete globalThis.__harpon").unwrap();
        assert!(set < script.find(EXTRACT).unwrap() && script.find(EXTRACT).unwrap() < unset);
    }

    #[test]
    fn page_script_sets_the_page_flag_only() {
        assert_eq!(script_for(Scope::Page, EXTRACT), "globalThis.__harpon = 'page'; try {\n(() => 1)()\n} finally { delete globalThis.__harpon }");
        assert!(!script_for(Scope::Page, reader::SCRIPT).contains("globalThis.__harpon = 'selection'"));
    }

    #[test]
    fn a_page_with_a_title_and_no_body_copies_nothing() {
        let bare = Article { html: "<p> </p>".into(), ..article() };
        assert_eq!(Clip::from_article(&bare, Scope::Page, 1, "a".into()).markdown, "");
    }

    #[test]
    fn page_clip_starts_with_the_title_heading() {
        let clip = Clip::from_article(&article(), Scope::Page, 42, "id".into());
        assert_eq!(clip.markdown, "# Le titre\n\nUn **mot**");
        assert_eq!((clip.title.as_str(), clip.url.as_str(), clip.at, clip.scope), ("Le titre", "https://example.com/a", 42, Scope::Page));
        assert_eq!(clip.html, "<p>Un <strong>mot</strong></p>");
    }

    #[test]
    fn the_title_is_escaped_in_the_heading() {
        let odd = Article { title: "Using *args [WIP] <b>".into(), ..article() };
        assert_eq!(Clip::from_article(&odd, Scope::Page, 1, "a".into()).markdown, "# Using \\*args \\[WIP\\] \\<b\\>\n\nUn **mot**");
    }

    #[test]
    fn an_over_long_page_is_marked_cut() {
        let huge = Article { html: format!("<p>{}</p>", "\u{e9}".repeat(2 << 20)), ..article() };
        assert!(Clip::from_article(&huge, Scope::Page, 1, "a".into()).truncated);
        assert!(!Clip::from_article(&article(), Scope::Page, 1, "a".into()).truncated);
    }

    #[test]
    fn selection_clip_has_no_heading() {
        let clip = Clip::from_article(&article(), Scope::Selection, 7, "x".into());
        assert_eq!(clip.markdown, "Un **mot**");
        assert_eq!(clip.id, "x");
    }

    #[test]
    fn clip_is_built_from_the_extractor_json() {
        let raw = serde_json::to_string(&serde_json::json!({
            "title": "Titre", "url": "https://example.com/p", "html": "<h2>Sous</h2><p>Texte</p>", "text": 9, "images": []
        }))
        .unwrap();
        let article = reader::parse(&serde_json::to_string(&raw).unwrap()).unwrap();
        let clip = Clip::from_article(&article, Scope::Page, 1, "1-0".into());
        assert_eq!(clip.markdown, "# Titre\n\n## Sous\n\nTexte");
    }

    #[test]
    fn sleeping_loading_and_non_web_tabs_are_unavailable() {
        assert!(capturable("https://example.com/", false, false));
        assert!(!capturable("https://example.com/", true, false));
        assert!(!capturable("https://example.com/", false, true));
        assert!(!capturable("guppy://newtab", false, false));
        assert!(!capturable("file:///c:/a.html", false, false));
    }

    #[test]
    fn the_extractor_is_included_once() {
        assert!(reader::SCRIPT.contains("__harpon"));
    }
}
