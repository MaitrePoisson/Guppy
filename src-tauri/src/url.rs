// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use url::Url;

const DUCKDUCKGO: &str = "https://duckduckgo.com/?q=";
const GOOGLE: &str = "https://www.google.com/search?q=";
const BING: &str = "https://www.bing.com/search?q=";
const BRAVE: &str = "https://search.brave.com/search?q=";
const QWANT: &str = "https://www.qwant.com/?q=";
const ECOSIA: &str = "https://www.ecosia.org/search?q=";
const STARTPAGE: &str = "https://www.startpage.com/do/search?q=";
const OPEN_SCHEMES: [&str; 4] = ["http", "https", "file", "guppy"];

fn is_space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

pub fn encode_component(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub fn search_url(text: &str, engine: &str) -> String {
    let base = match engine {
        "google" => GOOGLE,
        "bing" => BING,
        "brave" => BRAVE,
        "qwant" => QWANT,
        "ecosia" => ECOSIA,
        "startpage" => STARTPAGE,
        _ => DUCKDUCKGO,
    };
    format!("{base}{}", encode_component(text))
}

pub fn engine_name(engine: &str) -> &'static str {
    match engine {
        "google" => "Google",
        "bing" => "Bing",
        "brave" => "Brave Search",
        "qwant" => "Qwant",
        "ecosia" => "Ecosia",
        "startpage" => "Startpage",
        _ => "DuckDuckGo",
    }
}

fn is_label(label: &str) -> bool {
    let chars: Vec<char> = label.chars().collect();
    let edge = |c: &char| c.is_alphabetic() || c.is_ascii_digit();
    !chars.is_empty()
        && edge(&chars[0])
        && edge(&chars[chars.len() - 1])
        && chars.iter().all(|c| edge(c) || *c == '-')
}

fn is_ipv4(name: &str) -> bool {
    let parts: Vec<&str> = name.split('.').collect();
    parts.len() == 4
        && parts
            .iter()
            .all(|p| (1..=3).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
}

fn is_domain(name: &str) -> bool {
    let Some((labels, tld)) = name.rsplit_once('.') else { return false };
    tld.chars().count() >= 2 && tld.chars().all(char::is_alphabetic) && labels.split('.').all(is_label)
}

fn is_bracketed_ipv6(name: &str) -> bool {
    name.strip_prefix('[')
        .and_then(|rest| rest.strip_suffix(']'))
        .is_some_and(|inner| !inner.is_empty() && inner.bytes().all(|b| b.is_ascii_hexdigit() || b == b':' || b == b'.'))
}

fn without_port(host: &str) -> &str {
    match host.rsplit_once(':') {
        Some((name, port)) if (1..=5).contains(&port.len()) && port.bytes().all(|b| b.is_ascii_digit()) => name,
        _ => host,
    }
}

fn is_host_port(host: &str) -> bool {
    let name = without_port(host);
    is_bracketed_ipv6(name) || name.eq_ignore_ascii_case("localhost") || is_ipv4(name) || is_domain(name)
}

fn is_local_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    lower.starts_with('[') || lower.starts_with("localhost") || is_ipv4(without_port(host))
}

fn scheme_of(text: &str) -> Option<&str> {
    let (scheme, rest) = text.split_once(':')?;
    let mut chars = scheme.chars();
    let valid = chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c));
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    let port_like = digits > 0 && rest[digits..].chars().next().is_none_or(|c| "/?#".contains(c));
    (valid && !port_like).then_some(scheme)
}

pub fn resolve_input(input: &str, engine: &str) -> Option<String> {
    let text = input.trim_matches(is_space);
    if text.is_empty() {
        return None;
    }
    if text.chars().any(is_space) {
        return Some(search_url(text, engine));
    }
    if let Some(scheme) = scheme_of(text) {
        let open = OPEN_SCHEMES.contains(&scheme.to_ascii_lowercase().as_str()) && Url::parse(text).is_ok();
        return Some(if open { text.to_string() } else { search_url(text, engine) });
    }
    let host = text.split(['/', '?', '#']).next().unwrap_or("");
    if is_host_port(host) {
        let prefix = if is_local_host(host) { "http://" } else { "https://" };
        return Some(format!("{prefix}{text}"));
    }
    Some(search_url(text, engine))
}

#[cfg(test)]
mod tests {
    use super::*;

    const DDG: &str = "https://duckduckgo.com/?q=";
    const GGL: &str = "https://www.google.com/search?q=";

    fn ddg(q: &str) -> String {
        format!("{DDG}{q}")
    }

    #[test]
    fn every_listed_engine_has_its_own_search_address() {
        let mut seen: Vec<String> = crate::settings::ENGINES.iter().map(|e| search_url("a b", e)).collect();
        assert!(seen.iter().all(|u| u.starts_with("https://") && u.ends_with("?q=a%20b")));
        seen.sort();
        seen.dedup();
        assert_eq!(seen.len(), crate::settings::ENGINES.len());
    }

    #[test]
    fn resolves_like_the_previous_release() {
        let cases: Vec<(&str, &str, String)> = vec![
            ("example.com", "duckduckgo", "https://example.com".into()),
            ("  example.com  ", "duckduckgo", "https://example.com".into()),
            ("www.example.co.uk/a/b?x=1#h", "duckduckgo", "https://www.example.co.uk/a/b?x=1#h".into()),
            ("example.com:8080/path", "duckduckgo", "https://example.com:8080/path".into()),
            ("localhost", "duckduckgo", "http://localhost".into()),
            ("localhost:3000", "duckduckgo", "http://localhost:3000".into()),
            ("localhost:3000/app?x=1", "duckduckgo", "http://localhost:3000/app?x=1".into()),
            ("192.168.1.1", "duckduckgo", "http://192.168.1.1".into()),
            ("192.168.1.1:8080/admin", "duckduckgo", "http://192.168.1.1:8080/admin".into()),
            ("[::1]:8080", "duckduckgo", "http://[::1]:8080".into()),
            ("http://a.b", "duckduckgo", "http://a.b".into()),
            ("https://example.com/x?y=z", "google", "https://example.com/x?y=z".into()),
            ("guppy://history", "duckduckgo", "guppy://history".into()),
            ("file:///C:/test/page.html", "duckduckgo", "file:///C:/test/page.html".into()),
            ("HTTP://Example.com", "duckduckgo", "HTTP://Example.com".into()),
            ("lost cat", "duckduckgo", ddg("lost%20cat")),
            ("lost cat", "google", format!("{GGL}lost%20cat")),
            ("lost cat", "unknown", ddg("lost%20cat")),
            ("cat", "duckduckgo", ddg("cat")),
            ("a&b=c d", "duckduckgo", ddg("a%26b%3Dc%20d")),
            ("example.com is down", "duckduckgo", ddg("example.com%20is%20down")),
            ("e.g.", "duckduckgo", ddg("e.g.")),
            ("javascript:alert(1)", "duckduckgo", ddg("javascript%3Aalert(1)")),
            ("JavaScript:alert(1)", "google", format!("{GGL}JavaScript%3Aalert(1)")),
            ("data:text/html,<h1>x</h1>", "duckduckgo", ddg("data%3Atext%2Fhtml%2C%3Ch1%3Ex%3C%2Fh1%3E")),
            ("mailto:a@b.fr", "duckduckgo", ddg("mailto%3Aa%40b.fr")),
            ("caf\u{e9}", "duckduckgo", ddg("caf%C3%A9")),
            ("caf\u{e9}.fr", "duckduckgo", "https://caf\u{e9}.fr".into()),
        ];
        for (input, engine, expected) in cases {
            assert_eq!(resolve_input(input, engine).as_deref(), Some(expected.as_str()), "{input} ({engine})");
        }
    }

    #[test]
    fn empty_input_gives_none() {
        for v in ["", "   ", "\t\n", "\u{feff}"] {
            assert_eq!(resolve_input(v, "google"), None);
        }
    }

    #[test]
    fn scheme_without_host_is_a_search() {
        assert!(resolve_input("http://", "duckduckgo").unwrap().starts_with(DDG));
    }

    #[test]
    fn edge_cases_match_the_regexes() {
        assert_eq!(resolve_input("a.b", "duckduckgo"), Some(ddg("a.b")));
        assert_eq!(resolve_input("a-.com", "duckduckgo"), Some(ddg("a-.com")));
        assert_eq!(resolve_input("a.com:123456", "duckduckgo"), Some(ddg("a.com%3A123456")));
        assert_eq!(resolve_input("1.2.3.4.5", "duckduckgo"), Some(ddg("1.2.3.4.5")));
        assert_eq!(resolve_input("[]", "duckduckgo"), Some(ddg("%5B%5D")));
        assert_eq!(resolve_input("LOCALHOST:80", "duckduckgo").as_deref(), Some("http://LOCALHOST:80"));
        assert_eq!(resolve_input("a.com?q=1", "duckduckgo").as_deref(), Some("https://a.com?q=1"));
        assert_eq!(resolve_input("foo://bar", "duckduckgo"), Some(ddg("foo%3A%2F%2Fbar")));
        assert_eq!(resolve_input("123.example.com", "duckduckgo").as_deref(), Some("https://123.example.com"));
        assert_eq!(resolve_input("1.2.3.4:99999", "duckduckgo").as_deref(), Some("http://1.2.3.4:99999"));
        assert_eq!(resolve_input("[::1]", "duckduckgo").as_deref(), Some("http://[::1]"));
        assert_eq!(resolve_input("x.y:", "duckduckgo"), Some(ddg("x.y%3A")));
        assert_eq!(resolve_input("a:1", "duckduckgo"), Some(ddg("a%3A1")));
        assert_eq!(resolve_input("a:1x", "duckduckgo"), Some(ddg("a%3A1x")));
    }

    #[test]
    fn encode_component_keeps_the_unreserved_set() {
        assert_eq!(encode_component("-_.!~*'()AZaz09"), "-_.!~*'()AZaz09");
        assert_eq!(encode_component(" #\u{e9}"), "%20%23%C3%A9");
    }
}
