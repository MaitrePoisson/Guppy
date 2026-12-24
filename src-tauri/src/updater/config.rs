// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use url::Url;

pub const FIRST_CHECK_MS: u64 = 30 * 1000;
pub const EVERY_MS: u64 = 6 * 60 * 60 * 1000;
pub const ERROR_SHOWN_MS: u64 = 60 * 1000;

#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    pub packaged: bool,
    pub feed_url: Option<String>,
    pub first_delay_ms: u64,
    pub auto_update: bool,
}

impl Config {
    pub fn from_env(auto_update: bool) -> Self {
        let feed = std::env::var("GUPPY_UPDATE_URL").ok();
        let delay = std::env::var("GUPPY_UPDATE_DELAY_MS").ok();
        Self::resolve(!cfg!(debug_assertions) || super::fake_requested(), feed.as_deref(), delay.as_deref(), auto_update)
    }

    pub fn resolve(packaged: bool, feed_url: Option<&str>, delay_ms: Option<&str>, auto_update: bool) -> Self {
        let feed_url = feed_url.and_then(valid_feed_url);
        let delay = delay_ms.filter(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit())).and_then(|d| d.parse::<u64>().ok());
        let first_delay_ms = if feed_url.is_some() { delay.unwrap_or(FIRST_CHECK_MS) } else { FIRST_CHECK_MS };
        Self { packaged, feed_url, first_delay_ms, auto_update }
    }

    pub fn available(&self) -> bool {
        self.packaged || self.feed_url.is_some()
    }
}

pub fn valid_feed_url(value: &str) -> Option<String> {
    if value.chars().any(|c| c.is_whitespace() || c.is_control() || c == '\\') {
        return None;
    }
    let url = Url::parse(value).ok()?;
    let host = url.host_str()?.to_ascii_lowercase();
    let after_scheme = value[url.scheme().len() + 3..].to_ascii_lowercase();
    let authority = after_scheme.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') || authority.ends_with(':') || !after_scheme.starts_with(&host) {
        return None;
    }
    let this_computer = matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]");
    let allowed = match url.scheme() {
        "https" => true,
        "http" => this_computer,
        _ => false,
    };
    allowed.then(|| value.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn feed_url_https_or_http_to_this_computer_only() {
        assert_eq!(valid_feed_url("https://example.org/a"), Some("https://example.org/a".into()));
        assert_eq!(valid_feed_url("http://localhost:3000/"), Some("http://localhost:3000/".into()));
        assert_eq!(valid_feed_url("http://127.0.0.1/x"), Some("http://127.0.0.1/x".into()));
        assert_eq!(valid_feed_url("http://[::1]:80/x"), Some("http://[::1]:80/x".into()));
        assert_eq!(valid_feed_url("HTTP://LocalHost/x"), Some("HTTP://LocalHost/x".into()));
        for bad in [
            "http://example.org/",
            "ftp://localhost/",
            "file:///c:/x",
            "javascript:1",
            "nope",
            "",
            "https://",
            "http://localhost:abc/",
            "http://localhost:/",
            "http://localhost:123456/",
            "http://user@localhost/",
            "https://@example.org/",
            "https://user:pw@example.org/",
            "http://localhost.evil.com/",
            "http://127.0.0.1.evil.com/",
            "http://2130706433/",
            "http://0x7f.0.0.1/",
            "http://[0:0:0:0:0:0:0:1]/",
            "https://exa mple.org/",
            "https://example.org/\tx",
            "https://example.org/\nx",
            "https:\\\\example.org/",
            "https://example.org\\@evil.com/",
            "https://example.org/\u{7}",
        ] {
            assert_eq!(valid_feed_url(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn config_from_the_environment_values() {
        let c = Config::resolve(false, Some("http://127.0.0.1:8099/updates"), None, true);
        assert_eq!(c, Config { packaged: false, feed_url: Some("http://127.0.0.1:8099/updates".into()), first_delay_ms: FIRST_CHECK_MS, auto_update: true });
        assert!(c.available());
        assert!(!Config::resolve(false, None, None, true).available());
        assert!(Config::resolve(true, Some("https://example.org/up"), None, true).available());
        assert_eq!(Config::resolve(false, Some("http://example.org/"), None, true).feed_url, None);
    }

    #[test]
    fn delay_is_honoured_only_with_a_valid_feed() {
        let delay = |feed, delay| Config::resolve(true, feed, delay, true).first_delay_ms;
        assert_eq!(delay(Some("http://localhost:1/"), Some("50")), 50);
        assert_eq!(delay(None, Some("50")), FIRST_CHECK_MS);
        assert_eq!(delay(Some("http://localhost:1/"), Some("abc")), FIRST_CHECK_MS);
        assert_eq!(delay(Some("http://localhost:1/"), Some("")), FIRST_CHECK_MS);
        assert_eq!(delay(Some("http://example.org/"), Some("50")), FIRST_CHECK_MS);
    }

    #[test]
    fn timings_of_the_schedule() {
        assert_eq!(FIRST_CHECK_MS, 30000);
        assert_eq!(EVERY_MS, 6 * 3600 * 1000);
        assert_eq!(ERROR_SHOWN_MS, 60000);
    }
}
