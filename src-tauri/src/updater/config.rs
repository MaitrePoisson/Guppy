// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use url::Url;

pub const FIRST_CHECK_MS: u64 = 30 * 1000;
pub const EVERY_MS: u64 = 6 * 60 * 60 * 1000;
pub const ERROR_SHOWN_MS: u64 = 60 * 1000;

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
    fn timings_of_the_schedule() {
        assert_eq!(FIRST_CHECK_MS, 30000);
        assert_eq!(EVERY_MS, 6 * 3600 * 1000);
        assert_eq!(ERROR_SHOWN_MS, 60000);
    }
}
