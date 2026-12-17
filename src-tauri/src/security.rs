#![allow(dead_code)]

use url::Url;

pub const USER_SCHEMES: [&str; 4] = ["http", "https", "guppy", "file"];
pub const EXTERNAL_SCHEMES: [&str; 2] = ["mailto", "tel"];
pub const ALLOWED_PERMISSIONS: [&str; 2] = ["fullscreen", "clipboard-sanitized-write"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Allow,
    External,
    Block,
}

fn scheme_of(url: &str) -> Option<String> {
    Url::parse(url).ok().map(|u| u.scheme().to_string())
}

pub fn page_navigation(url: &str, from_url: &str) -> Verdict {
    match scheme_of(url).as_deref() {
        None => Verdict::Block,
        Some("http" | "https") => Verdict::Allow,
        Some("guppy") if from_url.starts_with("guppy:") => Verdict::Allow,
        Some(s) if EXTERNAL_SCHEMES.contains(&s) => Verdict::External,
        Some(_) => Verdict::Block,
    }
}

pub fn is_navigation_allowed(url: &str, user_initiated: bool) -> bool {
    if user_initiated {
        scheme_of(url).is_some_and(|s| USER_SCHEMES.contains(&s.as_str()))
    } else {
        page_navigation(url, "") == Verdict::Allow
    }
}

pub fn is_redirect_allowed(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("http:") || lower.starts_with("https:")
}

pub fn is_frame_navigation_allowed(url: &str, is_main_frame: bool) -> bool {
    is_main_frame || !url.to_ascii_lowercase().starts_with("guppy:")
}

pub fn is_permission_allowed(permission: &str) -> bool {
    ALLOWED_PERMISSIONS.contains(&permission)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_navigation_is_an_allowlist() {
        assert_eq!(page_navigation("https://a.org/x", ""), Verdict::Allow);
        assert_eq!(page_navigation("http://a.org", ""), Verdict::Allow);
        assert_eq!(page_navigation("mailto:a@b.c", ""), Verdict::External);
        assert_eq!(page_navigation("tel:+33123", ""), Verdict::External);
        for u in ["javascript:alert(1)", "data:text/html,x", "file:///C:/x", "ftp://a/b", "foo://bar", "about:blank", "not a url"] {
            assert_eq!(page_navigation(u, ""), Verdict::Block, "{u}");
        }
        assert_eq!(page_navigation("guppy://settings", "guppy://home/"), Verdict::Allow);
        assert_eq!(page_navigation("guppy://settings", "https://a.org"), Verdict::Block);
    }

    #[test]
    fn user_input_may_open_files_but_pages_may_not() {
        for u in ["https://a.org", "http://a.org", "guppy://home", "file:///C:/x.html"] {
            assert!(is_navigation_allowed(u, true), "{u}");
        }
        for u in ["javascript:alert(1)", "data:text/html,x", "mailto:a@b.c", "not a url"] {
            assert!(!is_navigation_allowed(u, true), "{u}");
        }
        assert!(is_navigation_allowed("https://a.org", false));
        for u in ["file:///C:/x", "guppy://home", "mailto:a@b.c", "javascript:1"] {
            assert!(!is_navigation_allowed(u, false), "{u}");
        }
    }

    #[test]
    fn redirects_and_subframes() {
        assert!(is_redirect_allowed("https://a.org") && is_redirect_allowed("HTTP://a.org"));
        for u in ["file:///x", "guppy://home", "data:text/html,x", "javascript:1"] {
            assert!(!is_redirect_allowed(u), "{u}");
        }
        assert!(is_frame_navigation_allowed("guppy://settings", true));
        assert!(!is_frame_navigation_allowed("guppy://settings", false));
        assert!(!is_frame_navigation_allowed("GUPPY://settings", false));
        assert!(is_frame_navigation_allowed("https://a.org", false));
    }

    #[test]
    fn permissions_are_denied_except_fullscreen_and_copy() {
        for p in ["fullscreen", "clipboard-sanitized-write"] {
            assert!(is_permission_allowed(p), "{p}");
        }
        for p in ["geolocation", "notifications", "media", "clipboard-read", ""] {
            assert!(!is_permission_allowed(p), "{p}");
        }
    }
}
