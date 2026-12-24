// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use std::time::Duration;
use url::Url;

pub const FIRST_CHECK_MS: u64 = 30 * 1000;
pub const EVERY_MS: u64 = 6 * 60 * 60 * 1000;
pub const ERROR_SHOWN_MS: u64 = 60 * 1000;
pub const CHECK_TIMEOUT_MS: u64 = 20 * 1000;
pub const DOWNLOAD_TIMEOUT_MS: u64 = 15 * 60 * 1000;
pub const GUARD_MARGIN_MS: u64 = 10 * 1000;
pub const RETRY_MS: u64 = 15 * 60 * 1000;
pub const RETRIES: u32 = 3;

#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    pub packaged: bool,
    pub feed_url: Option<String>,
    pub first_delay_ms: u64,
    pub auto_update: bool,
    pub check_timeout_ms: u64,
    pub download_timeout_ms: u64,
}

impl Config {
    pub fn from_env(auto_update: bool) -> Self {
        let feed = std::env::var("GUPPY_UPDATE_URL").ok();
        let delay = std::env::var("GUPPY_UPDATE_DELAY_MS").ok();
        let config = Self::resolve(!cfg!(debug_assertions) || super::fake_requested(), feed.as_deref(), delay.as_deref(), auto_update);
        #[cfg(feature = "e2e")]
        let config = config.with_timeout(std::env::var("GUPPY_TEST_UPDATE_TIMEOUT_MS").ok().as_deref());
        config
    }

    pub fn resolve(packaged: bool, feed_url: Option<&str>, delay_ms: Option<&str>, auto_update: bool) -> Self {
        let feed_url = feed_url.and_then(valid_feed_url);
        let delay = delay_ms.filter(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit())).and_then(|d| d.parse::<u64>().ok());
        let first_delay_ms = if feed_url.is_some() { delay.unwrap_or(FIRST_CHECK_MS) } else { FIRST_CHECK_MS };
        Self { packaged, feed_url, first_delay_ms, auto_update, check_timeout_ms: CHECK_TIMEOUT_MS, download_timeout_ms: DOWNLOAD_TIMEOUT_MS }
    }

    #[cfg(any(test, feature = "e2e"))]
    pub fn with_timeout(mut self, timeout_ms: Option<&str>) -> Self {
        let timeout = timeout_ms.filter(|t| t.bytes().all(|b| b.is_ascii_digit())).and_then(|t| t.parse::<u64>().ok()).filter(|t| *t > 0);
        if let (Some(timeout), Some(_)) = (timeout, &self.feed_url) {
            self.check_timeout_ms = timeout;
            self.download_timeout_ms = timeout;
        }
        self
    }

    pub fn check_timeout(&self) -> Duration {
        Duration::from_millis(self.check_timeout_ms)
    }

    pub fn download_timeout(&self) -> Duration {
        Duration::from_millis(self.download_timeout_ms)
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
        assert_eq!(c, Config { packaged: false, feed_url: Some("http://127.0.0.1:8099/updates".into()), first_delay_ms: FIRST_CHECK_MS, auto_update: true, check_timeout_ms: CHECK_TIMEOUT_MS, download_timeout_ms: DOWNLOAD_TIMEOUT_MS });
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
        assert_eq!((RETRY_MS, RETRIES, GUARD_MARGIN_MS), (15 * 60 * 1000, 3, 10000));
    }

    #[test]
    fn network_timeouts_are_20_s_for_a_check_and_15_min_for_a_download() {
        let config = Config::resolve(true, None, None, true);
        assert_eq!((config.check_timeout(), config.download_timeout()), (Duration::from_secs(20), Duration::from_secs(900)));
    }

    #[test]
    fn the_test_timeout_shortens_both_delays_only_with_a_valid_feed() {
        let with = |feed, timeout| Config::resolve(true, feed, None, true).with_timeout(timeout);
        let short = with(Some("http://localhost:1/"), Some("1500"));
        assert_eq!((short.check_timeout(), short.download_timeout()), (Duration::from_millis(1500), Duration::from_millis(1500)));
        for ignored in [with(None, Some("1500")), with(Some("http://localhost:1/"), Some("abc")), with(Some("http://localhost:1/"), Some("0")), with(Some("http://localhost:1/"), None), with(Some("http://example.org/"), Some("1500"))] {
            assert_eq!((ignored.check_timeout_ms, ignored.download_timeout_ms), (CHECK_TIMEOUT_MS, DOWNLOAD_TIMEOUT_MS));
        }
    }
}
