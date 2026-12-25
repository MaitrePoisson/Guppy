// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::i18n::translate;
use crate::url::resolve_input;

pub const WELCOME: &str = "guppy://welcome";
pub(super) const PRIVATE: &str = "guppy://private";

pub fn id_of_label(label: &str) -> Option<u64> {
    label.strip_prefix("tab-")?.parse().ok()
}

pub fn tab_label(id: u64) -> String {
    format!("tab-{id}")
}

pub fn start_url(input: Option<&str>, engine: &str, homepage: &str) -> String {
    input
        .and_then(|text| resolve_input(text, engine))
        .or_else(|| resolve_input(homepage, engine))
        .unwrap_or_else(|| homepage.to_string())
}

pub(super) fn new_tab_url(private: bool, input: Option<&str>, engine: &str, homepage: &str) -> String {
    match (private, input) {
        (true, None) => PRIVATE.into(),
        _ => start_url(input, engine, homepage),
    }
}

pub fn tidy_url(url: &str) -> String {
    match url.strip_prefix("guppy://").and_then(|rest| rest.strip_suffix('/')) {
        Some(name) if !name.is_empty() && name.chars().all(|c| c.is_ascii_lowercase()) => format!("guppy://{name}"),
        _ => url.to_string(),
    }
}

pub fn shown_url(url: &str) -> String {
    if let Some(origin) = crate::reader::origin_of(url) {
        return origin;
    }
    if let Ok(parsed) = url::Url::parse(url) {
        if parsed.scheme() == "guppy" && parsed.host_str() == Some("error") {
            let failed = parsed.query_pairs().find(|(key, _)| key == "u").map(|(_, value)| value.into_owned());
            if let Some(failed) = failed.filter(|u| ["http:", "https:", "file:"].iter().any(|p| u.to_ascii_lowercase().starts_with(p))) {
                return failed;
            }
        }
    }
    url.to_string()
}

pub fn is_error_page(url: &str) -> bool {
    shown_url(url) != url && !crate::reader::is_reader(url)
}

pub fn display_title(url: &str, shown: &str, title: Option<&str>, language: &str) -> String {
    let own = if shown == url || crate::reader::is_reader(url) { title.filter(|t| !t.is_empty()) } else { None };
    match own {
        Some(title) => title.to_string(),
        None if !shown.is_empty() => shown.to_string(),
        None => translate(language, "tabs.new", &[]),
    }
}

pub(super) fn error_url(failed: &str, code: &str) -> Option<String> {
    let lower = failed.to_ascii_lowercase();
    if !["http:", "https:", "file:"].iter().any(|p| lower.starts_with(p)) {
        return None;
    }
    let query = url::form_urlencoded::Serializer::new(String::new()).append_pair("u", failed).append_pair("d", code).finish();
    Some(format!("guppy://error?{query}"))
}

pub(super) fn is_same_document(current: &str, target: &str) -> bool {
    current != target && current.split('#').next() == target.split('#').next()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::labels;

    #[test]
    fn fragment_change_is_the_same_document_but_a_reload_is_not() {
        assert!(is_same_document("https://a.org/p", "https://a.org/p#top"));
        assert!(is_same_document("https://a.org/p#a", "https://a.org/p#b"));
        assert!(!is_same_document("https://a.org/p#a", "https://a.org/p#a"));
        assert!(!is_same_document("https://a.org/p", "https://a.org/q#top"));
    }

    #[test]
    fn a_private_window_opens_its_own_page_instead_of_the_home_page() {
        assert_eq!(new_tab_url(true, None, "google", "https://a.org/"), "guppy://private");
        assert_eq!(new_tab_url(true, Some("https://b.org/"), "google", "https://a.org/"), "https://b.org/");
        assert_eq!(new_tab_url(false, None, "google", "https://a.org/"), "https://a.org/");
    }

    #[test]
    fn the_start_address_comes_from_the_input_else_the_home_page() {
        assert_eq!(start_url(Some("https://a.org/x"), "google", "guppy://home"), "https://a.org/x");
        assert_eq!(start_url(None, "google", "guppy://home"), "guppy://home");
        assert_eq!(start_url(Some("  "), "google", "https://h.org"), "https://h.org");
        assert!(start_url(Some("hello world"), "duckduckgo", "guppy://home").starts_with("https://duckduckgo.com/"));
    }

    #[test]
    fn internal_addresses_lose_their_trailing_slash() {
        assert_eq!(tidy_url("guppy://home/"), "guppy://home");
        assert_eq!(tidy_url("guppy://home"), "guppy://home");
        assert_eq!(tidy_url("https://a.org/"), "https://a.org/");
    }

    #[test]
    fn the_error_page_shows_the_failed_address() {
        let page = error_url("http://127.0.0.1:9/x?a=1&b=2", "net::ERR_CONNECTION_REFUSED").unwrap();
        assert_eq!(shown_url(&page), "http://127.0.0.1:9/x?a=1&b=2");
        assert_eq!(display_title(&page, &shown_url(&page), Some("Error"), "en"), "http://127.0.0.1:9/x?a=1&b=2");
        assert_eq!(shown_url("guppy://error?u=javascript%3Aalert(1)"), "guppy://error?u=javascript%3Aalert(1)");
        assert_eq!(error_url("guppy://home", "x"), None);
        assert_eq!(error_url("javascript:1", "x"), None);
    }

    #[test]
    fn the_reader_page_shows_its_origin_and_keeps_its_own_title() {
        let page = crate::reader::reader_url("https://a.test/x?a=1&b=2#top");
        assert_eq!(shown_url(&page), "https://a.test/x?a=1&b=2#top");
        assert_eq!(shown_url("guppy://reader?u=https://a.test/x"), "https://a.test/x");
        assert_eq!(shown_url("guppy://reader?u=javascript%3Aalert(1)"), "guppy://reader?u=javascript%3Aalert(1)");
        let shown = shown_url(&page);
        assert_eq!(display_title(&page, &shown, Some("The article"), "en"), "The article");
        assert_eq!(display_title(&page, &shown, None, "en"), "https://a.test/x?a=1&b=2#top");
        assert!(!is_error_page(&page));
        assert!(!is_error_page("https://a.test/"));
        assert!(is_error_page(&error_url("https://a.test/", "x").unwrap()));
    }

    #[test]
    fn the_title_falls_back_to_the_address_then_to_a_localized_name() {
        assert_eq!(display_title("https://a.org/", "https://a.org/", Some("Page A"), "en"), "Page A");
        assert_eq!(display_title("https://a.org/", "https://a.org/", Some(""), "en"), "https://a.org/");
        assert_eq!(display_title("", "", None, "en"), "New tab");
        assert_eq!(display_title("", "", None, "fr"), "Nouvel onglet");
    }

    #[test]
    fn labels_map_back_to_ids() {
        assert_eq!(id_of_label("tab-12"), Some(12));
        assert_eq!(id_of_label(&labels::ui(1)), None);
        assert_eq!(id_of_label("tab-x"), None);
    }

    #[test]
    fn labels_follow_the_id() {
        assert_eq!(tab_label(12), "tab-12");
    }
}
