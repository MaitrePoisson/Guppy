// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::state::AppState;
use crate::{nav, tabs, webview2};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Manager, Webview};
use url::Url;

pub const MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_FIELD: usize = 200;
const MAX_ORIGIN: usize = 2048;
const HOST: &str = "reader";
pub const SCRIPT: &str = include_str!("../../src/reader/extract.js");
pub const ANSWER_WITHIN: Duration = Duration::from_secs(4);

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default)]
pub struct Article {
    pub title: String,
    pub byline: String,
    pub site: String,
    pub date: String,
    pub lang: String,
    pub dir: String,
    pub url: String,
    pub html: String,
    pub text: u64,
    pub images: Vec<String>,
}

fn clean(text: &str) -> String {
    let flat: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    flat.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_FIELD).collect()
}

pub fn is_web(url: &str) -> bool {
    Url::parse(url).is_ok_and(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some())
}

pub fn parse(raw: &str) -> Option<Article> {
    if raw.len() > MAX_BYTES {
        return None;
    }
    let inner: String = serde_json::from_str(raw).ok()?;
    let mut article: Article = serde_json::from_str(&inner).ok()?;
    article.title = clean(&article.title);
    article.byline = clean(&article.byline);
    article.site = clean(&article.site);
    article.date = clean(&article.date);
    article.lang = clean(&article.lang);
    article.dir = if article.dir == "rtl" { article.dir } else { String::new() };
    article.images.retain(|src| is_web(src));
    let usable = !article.title.is_empty() && !article.html.trim().is_empty() && is_web(&article.url);
    usable.then_some(article)
}

pub fn reader_url(origin: &str) -> String {
    let query = url::form_urlencoded::Serializer::new(String::new()).append_pair("u", origin).finish();
    format!("guppy://{HOST}?{query}")
}

pub fn is_reader(url: &str) -> bool {
    Url::parse(url).is_ok_and(|u| u.scheme() == "guppy" && u.host_str().is_some_and(|h| h.eq_ignore_ascii_case(HOST)))
}

pub fn origin_of(url: &str) -> Option<String> {
    let parsed = Url::parse(url).ok().filter(|_| is_reader(url))?;
    let origin = parsed.query_pairs().find(|(key, _)| key == "u").map(|(_, value)| value.into_owned())?;
    (origin.len() <= MAX_ORIGIN && is_web(&origin)).then_some(origin)
}

#[derive(Default)]
pub struct Reader(Mutex<HashMap<u64, Article>>);

impl Reader {
    fn lock(&self) -> MutexGuard<'_, HashMap<u64, Article>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn set(&self, tab: u64, article: Article) {
        self.lock().insert(tab, article);
    }

    pub fn get(&self, tab: u64) -> Option<Article> {
        self.lock().get(&tab).cloned()
    }

    pub fn forget(&self, tab: u64) {
        self.lock().remove(&tab);
    }
}

pub fn page_origin(webview_url: &str) -> Option<String> {
    origin_of(&crate::protocol::from_webview_url(webview_url))
}

pub fn caller(webview: &Webview) -> Result<(u64, String), String> {
    let url = webview.url().map_err(|e| e.to_string())?;
    let origin = page_origin(url.as_str()).ok_or("not the reader page")?;
    Ok((tabs::id_of_label(webview.label()).ok_or("not a tab")?, origin))
}

pub fn leaving_tab(webview: &Webview) -> Result<u64, String> {
    let url = webview.url().map_err(|e| e.to_string())?;
    if !is_reader(&crate::protocol::from_webview_url(url.as_str())) {
        return Err("not the reader page".into());
    }
    tabs::id_of_label(webview.label()).ok_or_else(|| "not a tab".into())
}

pub fn view(app: &AppHandle, tab: u64, origin: &str) -> Value {
    match app.state::<AppState>().reader.get(tab) {
        Some(article) if !article.html.is_empty() => json!({ "status": "ok", "article": article }),
        Some(_) => json!({ "status": "empty", "url": origin }),
        None => json!({ "status": "missing", "url": origin }),
    }
}

async fn extract(app: &AppHandle, tab: u64) -> Option<Option<Article>> {
    let webview = app.get_webview(&tabs::tab_label(tab))?;
    let receiver = webview2::execute_script(&webview, SCRIPT);
    let raw = tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(ANSWER_WITHIN)).await.ok()?.ok()??;
    Some(parse(&raw))
}

pub async fn toggle(app: &AppHandle, window: u64) -> Result<&'static str, String> {
    let state = app.state::<AppState>();
    let current = {
        let windows = state.windows();
        windows.active(window).and_then(|id| windows.tab(id).cloned())
    };
    let Some(tab) = current else { return Ok("unavailable") };
    if is_reader(&tab.url) {
        exit(app, tab.id);
        return Ok("exited");
    }
    if tab.discarded || tab.loading || !is_web(&tab.url) {
        return Ok("unavailable");
    }
    let Some(found) = extract(app, tab.id).await else { return Ok("unavailable") };
    let article = found.map_or_else(Article::default, |article| Article { url: tab.url.clone(), ..article });
    state.reader.set(tab.id, article);
    nav::open(app, tab.id, &reader_url(&tab.url))?;
    Ok("entered")
}

pub fn exit(app: &AppHandle, tab: u64) {
    let current_url = app.state::<AppState>().windows().tab(tab).map(|t| t.url.clone());
    let Some(current_url) = current_url else { return };
    let Some(webview) = app.get_webview(&tabs::tab_label(tab)) else { return };
    let Some(origin) = origin_of(&current_url) else {
        let app = app.clone();
        std::thread::spawn(move || {
            let _ = nav::open(&app, tab, "guppy://home");
        });
        return;
    };
    tabs::trust(app, tab);
    let app = app.clone();
    let target = origin.clone();
    webview2::back_to(&webview, origin, move || {
        std::thread::spawn(move || {
            let _ = nav::open(&app, tab, &target);
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wire(json: &serde_json::Value) -> String {
        serde_json::to_string(&json.to_string()).unwrap()
    }

    fn good() -> serde_json::Value {
        serde_json::json!({ "title": "A title", "html": "<p>Body</p>", "url": "https://a.test/x", "text": 400, "images": ["https://a.test/i.png", "javascript:alert(1)"] })
    }

    #[test]
    fn a_reader_address_round_trips_awkward_origins() {
        for origin in ["https://a.test/x?a=1&b=2#frag", "http://a.test/100%25/caf%C3%A9", "https://a.test/caf\u{e9}?q=\u{e9}&r=a b", "https://a.test:8080/p?u=https://b.test/#x"] {
            let url = reader_url(origin);
            assert!(is_reader(&url), "{url}");
            assert_eq!(origin_of(&url).as_deref(), Some(origin));
        }
    }

    #[test]
    fn origin_of_refuses_what_is_not_a_web_origin() {
        assert_eq!(origin_of("guppy://reader"), None);
        assert_eq!(origin_of("guppy://reader?u="), None);
        assert_eq!(origin_of("guppy://reader?u=javascript%3Aalert(1)"), None);
        assert_eq!(origin_of("guppy://reader?u=file%3A%2F%2F%2Fc%3A%2Fa"), None);
        assert_eq!(origin_of("guppy://reader?u=guppy%3A%2F%2Fhistory"), None);
        assert_eq!(origin_of("guppy://history?u=https%3A%2F%2Fa.test%2F"), None);
        assert_eq!(origin_of(&reader_url(&format!("https://a.test/{}", "a".repeat(MAX_ORIGIN)))), None);
    }

    #[test]
    fn only_the_reader_page_is_a_reader_address() {
        assert!(is_reader("guppy://reader"));
        assert!(is_reader("guppy://Reader?u=x"));
        assert!(!is_reader("guppy://readers"));
        assert!(!is_reader("guppy://error?u=https%3A%2F%2Fa.test%2F"));
        assert!(!is_reader("https://reader/"));
        assert!(!is_reader("garbage"));
    }

    #[test]
    fn parse_keeps_only_a_right_to_left_direction() {
        let mut json = good();
        json["dir"] = "rtl".into();
        assert_eq!(parse(&wire(&json)).unwrap().dir, "rtl");
        json["dir"] = "auto".into();
        assert_eq!(parse(&wire(&json)).unwrap().dir, "");
    }

    #[test]
    fn parse_decodes_twice_and_keeps_a_good_article() {
        let article = parse(&wire(&good())).unwrap();
        assert_eq!((article.title.as_str(), article.url.as_str(), article.text), ("A title", "https://a.test/x", 400));
        assert_eq!(article.images, vec!["https://a.test/i.png".to_string()]);
    }

    #[test]
    fn parse_rejects_bad_input() {
        assert!(parse("null").is_none());
        assert!(parse("").is_none());
        assert!(parse("not json").is_none());
        assert!(parse(&good().to_string()).is_none());
        assert!(parse(&serde_json::to_string(&"not json").unwrap()).is_none());
        let mut big = good();
        big["html"] = "x".repeat(3 * 1024 * 1024).into();
        assert!(parse(&wire(&big)).is_none());
        for (field, value) in [("title", ""), ("title", " \n\t "), ("html", ""), ("html", "  "), ("url", "javascript:alert(1)"), ("url", "guppy://history"), ("url", "")] {
            let mut bad = good();
            bad[field] = value.into();
            assert!(parse(&wire(&bad)).is_none(), "{field}={value}");
        }
    }

    #[test]
    fn parse_cleans_the_text_fields() {
        let mut messy = good();
        messy["title"] = format!("  Hello\u{0}\n\u{7}world {}", "x".repeat(400)).into();
        messy["byline"] = "By\tsomeone".into();
        let article = parse(&wire(&messy)).unwrap();
        assert!(article.title.starts_with("Hello world x"));
        assert_eq!(article.title.chars().count(), MAX_FIELD);
        assert!(!article.title.chars().any(char::is_control));
        assert_eq!(article.byline, "By someone");
    }

    #[test]
    fn the_store_keeps_one_article_per_tab_and_frees_it() {
        let store = Reader::default();
        let article = parse(&wire(&good())).unwrap();
        store.set(1, article.clone());
        store.set(2, Article { title: "Other".into(), ..article.clone() });
        assert_eq!(store.get(1), Some(article));
        assert_eq!(store.get(2).unwrap().title, "Other");
        store.forget(1);
        assert_eq!((store.get(1), store.get(3)), (None, None));
        assert!(store.get(2).is_some());
    }
}
