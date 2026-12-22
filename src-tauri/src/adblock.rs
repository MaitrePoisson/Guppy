// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use std::net::IpAddr;

const MAX_LINE: usize = 4096;
const LOCAL_NAMES: [&str; 5] = ["localhost", "localhost.localdomain", "broadcasthost", "ip6-localhost", "ip6-loopback"];
const COSMETIC_MARKS: [&str; 7] = ["##", "#@#", "#?#", "#$#", "#%#", "#@$#", "#@%#"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Document,
    Subdocument,
    Script,
    Image,
    Stylesheet,
    Xhr,
    Media,
    Font,
    Other,
}

impl Kind {
    pub fn bit(self) -> u16 {
        1 << self as u16
    }

    fn from_option(name: &str) -> Option<Kind> {
        Some(match name {
            "document" => Kind::Document,
            "subdocument" => Kind::Subdocument,
            "script" => Kind::Script,
            "image" => Kind::Image,
            "stylesheet" | "css" => Kind::Stylesheet,
            "xmlhttprequest" | "xhr" => Kind::Xhr,
            "media" => Kind::Media,
            "font" => Kind::Font,
            "other" => Kind::Other,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Anchor {
    None,
    Start,
    Host,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Body {
    Host(String),
    Pattern { text: String, anchor: Anchor, end: bool },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rule {
    pub exception: bool,
    pub body: Body,
    pub types: u16,
    pub not_types: u16,
    pub third_party: Option<bool>,
    pub domains: Vec<String>,
    pub not_domains: Vec<String>,
}

impl Rule {
    fn new(exception: bool, body: Body) -> Rule {
        Rule { exception, body, types: 0, not_types: 0, third_party: None, domains: Vec::new(), not_domains: Vec::new() }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Blank,
    Comment,
    Unsupported,
    Added,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct ParseStats {
    pub rules: usize,
    pub exceptions: usize,
    pub comments: usize,
    pub unsupported: usize,
}

#[derive(Debug, Default)]
pub struct FilterList {
    pub rules: Vec<Rule>,
    pub stats: ParseStats,
}

impl FilterList {
    pub fn parse(text: &str) -> FilterList {
        let mut list = FilterList::default();
        for line in text.split(['\n', '\r']) {
            let before = list.rules.len();
            match parse_line(line, &mut list.rules) {
                Outcome::Blank => {}
                Outcome::Comment => list.stats.comments += 1,
                Outcome::Unsupported => list.stats.unsupported += 1,
                Outcome::Added => {
                    for rule in &list.rules[before..] {
                        if rule.exception {
                            list.stats.exceptions += 1;
                        } else {
                            list.stats.rules += 1;
                        }
                    }
                }
            }
        }
        list
    }
}

fn valid_host(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 253
        && host.split('.').all(|label| {
            !label.is_empty() && label.len() <= 63 && label.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
        })
}

fn is_bare_domain(text: &str) -> bool {
    valid_host(text) && text.rsplit_once('.').is_some_and(|(_, tld)| tld.len() >= 2 && tld.bytes().all(|b| b.is_ascii_lowercase()))
}

fn is_cosmetic(line: &str) -> bool {
    COSMETIC_MARKS.iter().any(|mark| line.contains(mark))
}

fn is_regex(pattern: &str) -> bool {
    pattern.len() > 2 && pattern.starts_with('/') && pattern.ends_with('/') && pattern.contains(['\\', '(', ')', '[', ']', '{', '}', '+', '?', '|'])
}

fn hosts_line(line: &str, out: &mut Vec<Rule>) -> Option<Outcome> {
    let mut tokens = line.split_whitespace();
    tokens.next()?.parse::<IpAddr>().ok()?;
    let before = out.len();
    let mut invalid = false;
    for token in tokens.take_while(|t| !t.starts_with('#')) {
        let host = token.to_ascii_lowercase();
        if LOCAL_NAMES.contains(&host.as_str()) {
            continue;
        }
        if valid_host(&host) {
            out.push(Rule::new(false, Body::Host(host)));
        } else {
            invalid = true;
        }
    }
    Some(if out.len() > before {
        Outcome::Added
    } else if invalid {
        Outcome::Unsupported
    } else {
        Outcome::Comment
    })
}

fn apply_options(options: &str, rule: &mut Rule) -> bool {
    for option in options.split(',') {
        let (negated, name) = match option.strip_prefix('~') {
            Some(name) => (true, name),
            None => (false, option),
        };
        match name {
            "third-party" | "3p" => rule.third_party = Some(!negated),
            "first-party" | "1p" => rule.third_party = Some(negated),
            _ if name.starts_with("domain=") && !negated => {
                let list = &name["domain=".len()..];
                for entry in list.split('|') {
                    let (excluded, host) = match entry.strip_prefix('~') {
                        Some(host) => (true, host.to_ascii_lowercase()),
                        None => (false, entry.to_ascii_lowercase()),
                    };
                    if !valid_host(&host) {
                        return false;
                    }
                    if excluded {
                        rule.not_domains.push(host);
                    } else {
                        rule.domains.push(host);
                    }
                }
            }
            _ => match Kind::from_option(name) {
                Some(kind) if negated => rule.not_types |= kind.bit(),
                Some(kind) => rule.types |= kind.bit(),
                None => return false,
            },
        }
    }
    true
}

fn build_body(pattern: &str) -> Option<Body> {
    if pattern.is_empty() || !pattern.is_ascii() || pattern.bytes().any(|b| b.is_ascii_whitespace() || b.is_ascii_control()) || is_regex(pattern) {
        return None;
    }
    let (anchor, rest) = if let Some(rest) = pattern.strip_prefix("||") {
        (Anchor::Host, rest)
    } else if let Some(rest) = pattern.strip_prefix('|') {
        (Anchor::Start, rest)
    } else {
        (Anchor::None, pattern)
    };
    let (text, end) = match rest.strip_suffix('|') {
        Some(text) => (text, true),
        None => (rest, false),
    };
    if text.trim_matches('*').is_empty() || text.contains('|') {
        return None;
    }
    let text = text.to_ascii_lowercase();
    if !end {
        let host = text.strip_suffix('^').unwrap_or(&text);
        if (anchor == Anchor::Host && valid_host(host)) || (anchor == Anchor::None && is_bare_domain(&text)) {
            return Some(Body::Host(host.to_string()));
        }
    }
    Some(Body::Pattern { text, anchor, end })
}

fn network_rule(line: &str, out: &mut Vec<Rule>) -> Outcome {
    let (exception, rest) = match line.strip_prefix("@@") {
        Some(rest) => (true, rest),
        None => (false, line),
    };
    let (pattern, options) = match rest.rfind('$') {
        Some(at) if !rest[at + 1..].contains('/') => (&rest[..at], Some(&rest[at + 1..])),
        _ => (rest, None),
    };
    let mut rule = Rule::new(exception, Body::Host(String::new()));
    if options.is_some_and(|options| !apply_options(options, &mut rule)) {
        return Outcome::Unsupported;
    }
    match build_body(pattern) {
        Some(body) => {
            rule.body = body;
            out.push(rule);
            Outcome::Added
        }
        None => Outcome::Unsupported,
    }
}

pub fn parse_line(raw: &str, out: &mut Vec<Rule>) -> Outcome {
    let line = raw.trim();
    if line.is_empty() {
        return Outcome::Blank;
    }
    if line.len() > MAX_LINE {
        return Outcome::Unsupported;
    }
    if line.starts_with('!') || (line.starts_with('[') && line.ends_with(']')) {
        return Outcome::Comment;
    }
    if let Some(outcome) = hosts_line(line, out) {
        return outcome;
    }
    if is_cosmetic(line) {
        return Outcome::Unsupported;
    }
    if line.starts_with('#') {
        return Outcome::Comment;
    }
    network_rule(line, out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(line: &str) -> Option<Rule> {
        let mut out = Vec::new();
        match parse_line(line, &mut out) {
            Outcome::Added => {
                assert_eq!(out.len(), 1, "{line}");
                out.pop()
            }
            _ => None,
        }
    }

    fn host(name: &str) -> Body {
        Body::Host(name.to_string())
    }

    fn pattern(text: &str, anchor: Anchor, end: bool) -> Body {
        Body::Pattern { text: text.to_string(), anchor, end }
    }

    fn outcome(line: &str) -> Outcome {
        parse_line(line, &mut Vec::new())
    }

    struct Rng(u64);

    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
    }

    #[test]
    fn domain_rule_is_a_host() {
        let rule = one("||ads.example.com^").unwrap();
        assert_eq!(rule.body, host("ads.example.com"));
        assert!(!rule.exception);
        assert_eq!(one("||ads.example.com").unwrap().body, host("ads.example.com"));
    }

    #[test]
    fn domain_rule_is_lowercased() {
        assert_eq!(one("||ADS.Example.COM^").unwrap().body, host("ads.example.com"));
    }

    #[test]
    fn exception_rule() {
        let rule = one("@@||ok.example.com/ok^").unwrap();
        assert!(rule.exception);
        assert_eq!(rule.body, pattern("ok.example.com/ok^", Anchor::Host, false));
        assert!(one("@@||ok.example.com^").unwrap().exception);
    }

    #[test]
    fn wildcard_pattern() {
        assert_eq!(one("/ads/*").unwrap().body, pattern("/ads/*", Anchor::None, false));
        assert_eq!(one("/banner*/img^").unwrap().body, pattern("/banner*/img^", Anchor::None, false));
    }

    #[test]
    fn anchors() {
        assert_eq!(one("|https://ads.").unwrap().body, pattern("https://ads.", Anchor::Start, false));
        assert_eq!(one("/player.swf|").unwrap().body, pattern("/player.swf", Anchor::None, true));
        assert_eq!(one("|http://x.y/z|").unwrap().body, pattern("http://x.y/z", Anchor::Start, true));
        assert_eq!(one("||ex.com/ads/").unwrap().body, pattern("ex.com/ads/", Anchor::Host, false));
    }

    #[test]
    fn third_party_options() {
        assert_eq!(one("||t.com^$third-party").unwrap().third_party, Some(true));
        assert_eq!(one("||t.com^$~third-party").unwrap().third_party, Some(false));
        assert_eq!(one("||t.com^$first-party").unwrap().third_party, Some(false));
        assert_eq!(one("||t.com^$3p").unwrap().third_party, Some(true));
        assert_eq!(one("||t.com^").unwrap().third_party, None);
    }

    #[test]
    fn type_options() {
        let rule = one("/x.js$script,image,stylesheet,xmlhttprequest,subdocument,other").unwrap();
        let all = [Kind::Script, Kind::Image, Kind::Stylesheet, Kind::Xhr, Kind::Subdocument, Kind::Other];
        assert_eq!(rule.types, all.iter().fold(0, |acc, k| acc | k.bit()));
        assert_eq!(rule.not_types, 0);
        let negated = one("/x.js$~image,third-party").unwrap();
        assert_eq!(negated.types, 0);
        assert_eq!(negated.not_types, Kind::Image.bit());
        assert_eq!(negated.third_party, Some(true));
    }

    #[test]
    fn domain_option() {
        let rule = one("||t.com^$domain=A.com|~b.com|c.org").unwrap();
        assert_eq!(rule.domains, vec!["a.com", "c.org"]);
        assert_eq!(rule.not_domains, vec!["b.com"]);
        assert_eq!(outcome("||t.com^$domain="), Outcome::Unsupported);
        assert_eq!(outcome("||t.com^$domain=a b.com"), Outcome::Unsupported);
        assert_eq!(outcome("||t.com^$~domain=a.com"), Outcome::Unsupported);
    }

    #[test]
    fn hosts_lines() {
        assert_eq!(one("0.0.0.0 ads.example.com").unwrap().body, host("ads.example.com"));
        assert_eq!(one("127.0.0.1\ttrack.example.com").unwrap().body, host("track.example.com"));
        assert_eq!(one("::1 Six.Example.com # note").unwrap().body, host("six.example.com"));
        let mut out = Vec::new();
        assert_eq!(parse_line("0.0.0.0 a.com b.com # c.com", &mut out), Outcome::Added);
        assert_eq!(out.len(), 2);
    }

    #[test]
    fn hosts_local_names_are_not_rules() {
        assert_eq!(outcome("127.0.0.1 localhost"), Outcome::Comment);
        assert_eq!(outcome("::1 ip6-localhost ip6-loopback"), Outcome::Comment);
        assert_eq!(outcome("0.0.0.0 0.0.0.0"), Outcome::Added);
        assert_eq!(outcome("0.0.0.0"), Outcome::Comment);
        assert_eq!(outcome("0.0.0.0 bad!host"), Outcome::Unsupported);
    }

    #[test]
    fn bare_domain() {
        assert_eq!(one("tracker.example.net").unwrap().body, host("tracker.example.net"));
        assert_eq!(one("Tracker.Example.NET").unwrap().body, host("tracker.example.net"));
        assert_eq!(one("ads").unwrap().body, pattern("ads", Anchor::None, false));
    }

    #[test]
    fn comments() {
        for line in ["! Title: list", "!", "# hosts comment", "#", "[Adblock Plus 2.0]", "  ! indented", "#just text"] {
            assert_eq!(outcome(line), Outcome::Comment, "{line}");
        }
    }

    #[test]
    fn cosmetic_rules_are_unsupported() {
        for line in ["##.ad-banner", "example.com##.ad", "#@#.ad", "example.com#@#.ad", "a.com#?#div:has(.ad)", "a.com#$#body { x: y }", "a.com#%#//scriptlet('x')"] {
            assert_eq!(outcome(line), Outcome::Unsupported, "{line}");
        }
    }

    #[test]
    fn unknown_options_are_unsupported() {
        for line in ["||a.com^$csp=script-src 'none'", "||a.com^$redirect=noop.js", "||a.com^$removeparam=utm", "||a.com^$important", "||a.com^$script,popup", "||a.com^$"] {
            assert_eq!(outcome(line), Outcome::Unsupported, "{line}");
        }
    }

    #[test]
    fn blank_lines_are_not_counted() {
        let list = FilterList::parse("\n\n   \n\t\n");
        assert!(list.rules.is_empty());
        assert_eq!(list.stats, ParseStats::default());
        assert_eq!(outcome(""), Outcome::Blank);
        assert_eq!(outcome(" \t "), Outcome::Blank);
    }

    #[test]
    fn crlf_and_cr_line_endings() {
        for text in ["! c\r\n||a.com^\r\n@@||b.com^\r\n", "! c\r||a.com^\r@@||b.com^\r", "! c\n||a.com^\n@@||b.com^"] {
            let list = FilterList::parse(text);
            assert_eq!(list.stats, ParseStats { rules: 1, exceptions: 1, comments: 1, unsupported: 0 }, "{text:?}");
            assert_eq!(list.rules[0].body, host("a.com"));
        }
    }

    #[test]
    fn very_long_line_is_unsupported() {
        let long = format!("||{}.com^", "a".repeat(10_000));
        assert_eq!(outcome(&long), Outcome::Unsupported);
        let long_pattern = "x".repeat(10_000);
        assert_eq!(outcome(&long_pattern), Outcome::Unsupported);
        let list = FilterList::parse(&format!("{long}\n||ok.com^\n"));
        assert_eq!(list.stats, ParseStats { rules: 1, exceptions: 0, comments: 0, unsupported: 1 });
    }

    #[test]
    fn odd_utf8_does_not_panic() {
        for line in ["||b\u{fc}cher.de^", "/\u{e9}€😀/", "\u{0}\u{1}||a.com^", "||a.com^$domain=\u{e9}.com", "😀", "\u{feff}||a.com^", "0.0.0.0 \u{fc}n\u{ef}.com", "a\u{200b}b.com", "||a.com\u{0}^"] {
            let _ = outcome(line);
        }
        assert_eq!(outcome("||b\u{fc}cher.de^"), Outcome::Unsupported);
        assert_eq!(outcome("/\u{e9}€😀/"), Outcome::Unsupported);
        assert_eq!(outcome("0.0.0.0 \u{fc}n\u{ef}.com"), Outcome::Unsupported);
    }

    #[test]
    fn useless_or_dangerous_patterns_are_unsupported() {
        for line in ["*", "**", "|", "||", "||*", "^$", "/ad+s?/", r"/banner\d+/", "ads banner", "a|b"] {
            assert_eq!(outcome(line), Outcome::Unsupported, "{line}");
        }
        assert_eq!(one("/ads/").unwrap().body, pattern("/ads/", Anchor::None, false));
    }

    #[test]
    fn stats_over_a_mixed_list() {
        let text = "[Adblock Plus 2.0]\n! Title\n||ads.com^\n||t.com^$third-party\n@@||ads.com/ok^\n/ads/*\nex.com##.x\n||a.com^$csp=x\n0.0.0.0 h.com\n\n# note\n";
        let list = FilterList::parse(text);
        assert_eq!(list.stats, ParseStats { rules: 4, exceptions: 1, comments: 3, unsupported: 2 });
        assert_eq!(list.rules.len(), 5);
    }

    #[test]
    fn random_lines_never_panic() {
        let alphabet: Vec<&str> = vec![
            "|", "||", "@@", "$", "^", "*", "/", ".", "-", "_", "#", "##", "#@#", "!", "~", "=", ",", ":", "[", "]", " ", "\t", "\r", "0.0.0.0 ", "a", "ex", ".com", "ads", "\u{e9}", "€", "😀", "\u{0}", "domain=", "third-party", "script", "$domain=", "~", "(", ")", "+", "?",
        ];
        let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
        let mut text = String::new();
        for _ in 0..2000 {
            for _ in 0..(rng.next() % 12) {
                text.push_str(alphabet[(rng.next() % alphabet.len() as u64) as usize]);
            }
            text.push('\n');
        }
        let list = FilterList::parse(&text);
        assert!(list.stats.unsupported > 0 && list.stats.comments > 0);
        assert_eq!(list.stats.rules + list.stats.exceptions, list.rules.len());
        for rule in &list.rules {
            match &rule.body {
                Body::Host(h) => assert!(valid_host(h), "{h}"),
                Body::Pattern { text, .. } => assert!(!text.trim_matches('*').is_empty() && text.is_ascii(), "{text}"),
            }
        }
    }

    #[test]
    fn random_bytes_never_panic() {
        let mut rng = Rng(0xD1B5_4A32_D192_ED03);
        for _ in 0..2000 {
            let len = (rng.next() % 64) as usize;
            let bytes: Vec<u8> = (0..len).map(|_| rng.next() as u8).collect();
            let text = String::from_utf8_lossy(&bytes);
            let _ = FilterList::parse(&text);
        }
    }

    #[test]
    fn kind_bits_are_distinct() {
        let kinds = [Kind::Document, Kind::Subdocument, Kind::Script, Kind::Image, Kind::Stylesheet, Kind::Xhr, Kind::Media, Kind::Font, Kind::Other];
        let all = kinds.iter().fold(0u16, |acc, k| acc | k.bit());
        assert_eq!(all.count_ones() as usize, kinds.len());
    }
}
