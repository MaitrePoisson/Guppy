// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

const MAX_LINE: usize = 4096;
const MAX_URL: usize = 4096;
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
        for line in text.trim_start_matches('\u{feff}').split(['\n', '\r']) {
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

pub fn valid_host(host: &str) -> bool {
    if let Some(address) = host.strip_prefix('[').and_then(|rest| rest.strip_suffix(']')) {
        return address.len() <= 45 && address.matches(':').count() >= 2 && address.bytes().all(|b| b.is_ascii_hexdigit() || b == b':' || b == b'.');
    }
    !host.is_empty()
        && host.len() <= 253
        && host.split('.').all(|label| {
            !label.is_empty() && label.len() <= 63 && label.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
        })
}

const FILE_EXTENSIONS: [&str; 24] = [
    "js", "css", "gif", "png", "jpg", "jpeg", "webp", "svg", "ico", "php", "html", "htm", "json", "xml", "txt", "swf", "mp3", "mp4", "woff", "woff2", "ttf", "asp", "aspx", "cgi",
];

fn is_bare_domain(text: &str) -> bool {
    valid_host(text)
        && text.rsplit_once('.').is_some_and(|(_, tld)| tld.len() >= 2 && tld.bytes().all(|b| b.is_ascii_lowercase()) && !FILE_EXTENSIONS.contains(&tld))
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

const SHORT_SECOND_LEVEL: [&str; 10] = ["co", "com", "org", "net", "gov", "edu", "ac", "or", "ne", "go"];
const MIN_TOKEN: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Allow,
    Block,
}

fn fnv(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf29ce484222325, |hash, &b| (hash ^ b as u64).wrapping_mul(0x100000001b3))
}

fn suffixes(host: &str) -> impl Iterator<Item = &str> {
    let mut next = Some(host);
    std::iter::from_fn(move || {
        let current = next?;
        next = current.split_once('.').map(|(_, rest)| rest);
        Some(current)
    })
}

pub fn registrable(host: &str) -> &str {
    if host.starts_with('[') || host.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return host;
    }
    let mut dots = host.rmatch_indices('.').map(|(at, _)| at);
    let (Some(last), Some(second)) = (dots.next(), dots.next()) else {
        return host;
    };
    let keep = if host.len() - last == 3 && SHORT_SECOND_LEVEL.contains(&&host[second + 1..last]) {
        dots.next().map_or(0, |at| at + 1)
    } else {
        second + 1
    };
    &host[keep..]
}

struct Target {
    url: String,
    host: (usize, usize),
}

impl Target {
    fn parse(raw: &str) -> Option<Target> {
        let mut url = raw.trim().to_ascii_lowercase();
        if let Some(at) = url.find('#') {
            url.truncate(at);
        }
        let start = ["https://", "http://", "wss://", "ws://"].iter().find(|scheme| url.starts_with(**scheme)).map(|scheme| scheme.len())?;
        let authority_end = url[start..].find(['/', '?']).map_or(url.len(), |at| start + at);
        let host_start = url[start..authority_end].rfind('@').map_or(start, |at| start + at + 1);
        let mut host_end = if url[host_start..].starts_with('[') {
            url[host_start..authority_end].find(']').map_or(authority_end, |at| host_start + at + 1)
        } else {
            url[host_start..authority_end].find(':').map_or(authority_end, |at| host_start + at)
        };
        if host_end > host_start && url.as_bytes()[host_end - 1] == b'.' {
            host_end -= 1;
            url.remove(host_end);
        }
        let mut cut = host_end.max(MAX_URL).min(url.len());
        while !url.is_char_boundary(cut) {
            cut += 1;
        }
        url.truncate(cut);
        (host_end > host_start).then_some(Target { url, host: (host_start, host_end) })
    }

    fn host(&self) -> &str {
        &self.url[self.host.0..self.host.1]
    }
}

struct Request<'a> {
    target: &'a Target,
    kind: Kind,
    third_party: bool,
    source: Vec<u64>,
}

#[derive(Debug, Clone, Copy)]
struct Compiled {
    text: (u32, u32),
    anchor: Anchor,
    end: bool,
    third_party: Option<bool>,
    types: u16,
    not_types: u16,
    domains: (u32, u32),
    not_domains: (u32, u32),
}

#[derive(Debug, Default)]
struct Index {
    hosts: HashSet<u64>,
    tokens: HashMap<u64, Vec<u32>>,
    loose: Vec<u32>,
    rules: Vec<Compiled>,
    text: Vec<u8>,
    domains: Vec<u64>,
}

fn token_of(text: &[u8], anchor: Anchor, end: bool) -> Option<&[u8]> {
    let mut best: Option<&[u8]> = None;
    let mut at = 0;
    while at < text.len() {
        if !text[at].is_ascii_alphanumeric() {
            at += 1;
            continue;
        }
        let stop = text[at..].iter().position(|b| !b.is_ascii_alphanumeric()).map_or(text.len(), |len| at + len);
        let left = if at == 0 { anchor != Anchor::None } else { text[at - 1] != b'*' };
        let right = if stop == text.len() { end } else { text[stop] != b'*' };
        if left && right && stop - at >= MIN_TOKEN && best.is_none_or(|token| stop - at > token.len()) {
            best = Some(&text[at..stop]);
        }
        at = stop;
    }
    best
}

fn separator(byte: u8) -> bool {
    !(byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.' | b'%'))
}

fn glob(pattern: &[u8], url: &[u8], end: bool) -> bool {
    let (mut p, mut u) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    loop {
        if p == pattern.len() && (!end || u == url.len()) {
            return true;
        }
        if p < pattern.len() {
            match pattern[p] {
                b'*' => {
                    star = Some((p, u));
                    p += 1;
                    continue;
                }
                b'^' if u == url.len() => {
                    p += 1;
                    continue;
                }
                b'^' if u < url.len() && separator(url[u]) => {
                    p += 1;
                    u += 1;
                    continue;
                }
                byte if byte != b'^' && u < url.len() && url[u] == byte => {
                    p += 1;
                    u += 1;
                    continue;
                }
                _ => {}
            }
        }
        match star {
            Some((at, from)) if from < url.len() => {
                star = Some((at, from + 1));
                p = at + 1;
                u = from + 1;
            }
            _ => return false,
        }
    }
}

impl Index {
    fn bytes(&self) -> usize {
        let tokens: usize = self.tokens.values().map(|ids| ids.capacity() * 4).sum();
        self.hosts.capacity() * 9
            + self.tokens.capacity() * (8 + std::mem::size_of::<Vec<u32>>() + 1)
            + tokens
            + self.loose.capacity() * 4
            + self.rules.capacity() * std::mem::size_of::<Compiled>()
            + self.text.capacity()
            + self.domains.capacity() * 8
    }

    fn add(&mut self, rule: &Rule) {
        let plain = rule.types == 0 && rule.not_types == 0 && rule.third_party.is_none() && rule.domains.is_empty() && rule.not_domains.is_empty();
        let (text, anchor, end) = match &rule.body {
            Body::Host(host) if plain => {
                self.hosts.insert(fnv(host.as_bytes()));
                return;
            }
            Body::Host(host) => (format!("{host}^"), Anchor::Host, false),
            Body::Pattern { text, anchor, end } => (text.clone(), *anchor, *end),
        };
        let id = self.rules.len() as u32;
        let compiled = Compiled {
            text: (self.text.len() as u32, text.len() as u32),
            anchor,
            end,
            third_party: rule.third_party,
            types: rule.types,
            not_types: rule.not_types,
            domains: self.push_domains(&rule.domains),
            not_domains: self.push_domains(&rule.not_domains),
        };
        self.text.extend_from_slice(text.as_bytes());
        match token_of(text.as_bytes(), anchor, end) {
            Some(token) => self.tokens.entry(fnv(token)).or_default().push(id),
            None => self.loose.push(id),
        }
        self.rules.push(compiled);
    }

    fn push_domains(&mut self, domains: &[String]) -> (u32, u32) {
        let at = self.domains.len() as u32;
        self.domains.extend(domains.iter().map(|domain| fnv(domain.as_bytes())));
        (at, domains.len() as u32)
    }

    fn listed(&self, range: (u32, u32), source: &[u64]) -> bool {
        self.domains[range.0 as usize..(range.0 + range.1) as usize].iter().any(|hash| source.contains(hash))
    }

    fn applies(&self, rule: &Compiled, request: &Request) -> bool {
        (rule.types == 0 || rule.types & request.kind.bit() != 0)
            && rule.not_types & request.kind.bit() == 0
            && rule.third_party.is_none_or(|wanted| wanted == request.third_party)
            && (rule.domains.1 == 0 || self.listed(rule.domains, &request.source))
            && !self.listed(rule.not_domains, &request.source)
    }

    fn matches(&self, rule: &Compiled, target: &Target) -> bool {
        let text = &self.text[rule.text.0 as usize..(rule.text.0 + rule.text.1) as usize];
        let url = target.url.as_bytes();
        match rule.anchor {
            Anchor::Start => glob(text, url, rule.end),
            Anchor::Host => {
                let (start, stop) = target.host;
                glob(text, &url[start..], rule.end) || (start..stop).any(|at| url[at] == b'.' && glob(text, &url[at + 1..], rule.end))
            }
            Anchor::None if text.first() == Some(&b'*') => glob(text, url, rule.end),
            Anchor::None => (0..=url.len()).any(|at| glob(text, &url[at..], rule.end)),
        }
    }

    fn candidate(&self, id: u32, request: &Request) -> bool {
        let rule = &self.rules[id as usize];
        self.applies(rule, request) && self.matches(rule, request.target)
    }

    fn hit(&self, request: &Request) -> bool {
        if suffixes(request.target.host()).any(|suffix| self.hosts.contains(&fnv(suffix.as_bytes()))) {
            return true;
        }
        if self.loose.iter().any(|&id| self.candidate(id, request)) {
            return true;
        }
        let url = request.target.url.as_bytes();
        let mut at = 0;
        while at < url.len() {
            if !url[at].is_ascii_alphanumeric() {
                at += 1;
                continue;
            }
            let stop = url[at..].iter().position(|b| !b.is_ascii_alphanumeric()).map_or(url.len(), |len| at + len);
            if stop - at >= MIN_TOKEN
                && self.tokens.get(&fnv(&url[at..stop])).is_some_and(|ids| ids.iter().any(|&id| self.candidate(id, request)))
            {
                return true;
            }
            at = stop;
        }
        false
    }
}

#[derive(Debug, Default)]
pub struct Engine {
    block: Index,
    allow: Index,
}

impl Engine {
    pub fn build(list: &FilterList) -> Engine {
        let mut engine = Engine::default();
        for rule in &list.rules {
            if rule.exception { &mut engine.allow } else { &mut engine.block }.add(rule);
        }
        engine
    }

    pub fn hits(&self, url: &str, source_host: &str, kind: Kind) -> (bool, bool) {
        if kind == Kind::Document {
            return (false, false);
        }
        let Some(target) = Target::parse(url) else {
            return (false, false);
        };
        let source_host = source_host.trim().trim_end_matches('.').to_ascii_lowercase();
        let request = Request {
            third_party: !source_host.is_empty() && registrable(&source_host) != registrable(target.host()),
            source: suffixes(&source_host).filter(|suffix| !suffix.is_empty()).map(|suffix| fnv(suffix.as_bytes())).collect(),
            target: &target,
            kind,
        };
        (self.block.hit(&request), self.allow.hit(&request))
    }

    pub fn check(&self, url: &str, source_host: &str, kind: Kind) -> Verdict {
        match self.hits(url, source_host, kind) {
            (true, false) => Verdict::Block,
            _ => Verdict::Allow,
        }
    }

    pub fn bytes(&self) -> usize {
        self.block.bytes() + self.allow.bytes()
    }
}

pub const MAX_USER_RULES: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UserRule {
    Block,
    Allow,
    Clear,
}

#[derive(Default)]
struct Layer {
    blocked: Vec<String>,
    allowed: Vec<String>,
}

impl Layer {
    fn side(&self, domain: &str) -> Option<UserRule> {
        if self.allowed.iter().any(|d| d == domain) {
            Some(UserRule::Allow)
        } else if self.blocked.iter().any(|d| d == domain) {
            Some(UserRule::Block)
        } else {
            None
        }
    }

    fn set(&mut self, domain: &str, rule: UserRule) -> Result<(), String> {
        self.blocked.retain(|d| d != domain);
        self.allowed.retain(|d| d != domain);
        let list = match rule {
            UserRule::Clear => return Ok(()),
            UserRule::Block => &mut self.blocked,
            UserRule::Allow => &mut self.allowed,
        };
        if list.len() >= MAX_USER_RULES {
            return Err("too many rules".into());
        }
        list.push(domain.to_string());
        Ok(())
    }

    fn load(value: &serde_json::Value) -> Layer {
        let list = |name: &str| -> Vec<String> {
            let mut out: Vec<String> = Vec::new();
            for item in value.get(name).and_then(|v| v.as_array()).into_iter().flatten() {
                if let Some(host) = item.as_str().and_then(normalize_domain).filter(|host| !out.contains(host)) {
                    if out.len() < MAX_USER_RULES {
                        out.push(host);
                    }
                }
            }
            out
        };
        let allowed = list("allowed");
        let blocked = list("blocked").into_iter().filter(|d| !allowed.contains(d)).collect();
        Layer { blocked, allowed }
    }

    fn to_json(&self) -> serde_json::Value {
        serde_json::json!({"blocked": self.blocked, "allowed": self.allowed})
    }
}

fn normalize_domain(raw: &str) -> Option<String> {
    let host = raw.trim().trim_end_matches('.').to_ascii_lowercase();
    valid_host(&host).then_some(host)
}

struct UserRules {
    saved: Layer,
    private: HashMap<u64, Layer>,
    store: crate::storage::JsonStore,
}

impl UserRules {
    fn side(&self, domain: &str, private: Option<u64>) -> Option<UserRule> {
        private.and_then(|window| self.private.get(&window)).and_then(|layer| layer.side(domain)).or_else(|| self.saved.side(domain))
    }

    fn find(&self, host: &str, private: Option<u64>) -> Option<(UserRule, String)> {
        suffixes(host).find_map(|suffix| self.side(suffix, private).map(|rule| (rule, suffix.to_string())))
    }
}

pub const MAX_EXPLAIN_LINES: usize = 50_000;
const MAX_EXPLAINED: usize = 200;

#[derive(Debug, PartialEq, Eq)]
pub struct Explanation {
    pub verdict: Verdict,
    pub reason: &'static str,
    pub rule: Option<String>,
}

pub struct Adblock {
    engine: Engine,
    source: String,
    enabled: AtomicBool,
    allowlist: Mutex<HashSet<String>>,
    rules: Mutex<UserRules>,
    counts: Mutex<HashMap<u64, Arc<AtomicU64>>>,
    total: AtomicU64,
    pub stats: crate::blockstats::BlockStats,
}

impl Adblock {
    pub fn new(list_text: &str, extra: &str) -> Adblock {
        let text = format!("{list_text}\n{extra}");
        Adblock {
            engine: Engine::build(&FilterList::parse(&text)),
            source: text,
            enabled: AtomicBool::new(true),
            allowlist: Mutex::new(HashSet::new()),
            rules: Mutex::new(UserRules { saved: Layer::default(), private: HashMap::new(), store: crate::storage::JsonStore::ephemeral(serde_json::json!({})) }),
            counts: Mutex::new(HashMap::new()),
            total: AtomicU64::new(0),
            stats: crate::blockstats::BlockStats::ephemeral(),
        }
    }

    pub fn with_rules(self, store: crate::storage::JsonStore) -> Adblock {
        let saved = Layer::load(&store.read());
        *self.rules.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = UserRules { saved, private: HashMap::new(), store };
        self
    }

    pub fn set_user_rule(&self, domain: &str, rule: UserRule, private: Option<u64>) -> Result<(), String> {
        let domain = normalize_domain(domain).ok_or("invalid host")?;
        let mut rules = self.rules.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(window) = private {
            return rules.private.entry(window).or_default().set(&domain, rule);
        }
        let before = (rules.saved.blocked.clone(), rules.saved.allowed.clone());
        rules.saved.set(&domain, rule)?;
        if let Err(error) = rules.store.write(&rules.saved.to_json()) {
            (rules.saved.blocked, rules.saved.allowed) = before;
            return Err(error.to_string());
        }
        Ok(())
    }

    pub fn forget_private_rules(&self, window: u64) {
        self.rules.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).private.remove(&window);
    }

    fn matching_rule(&self, host: &str, private: Option<u64>) -> Option<(UserRule, String)> {
        let host = host.trim().trim_end_matches('.').to_ascii_lowercase();
        self.rules.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).find(&host, private)
    }

    pub fn user_rule(&self, host: &str, private: Option<u64>) -> Option<UserRule> {
        self.matching_rule(host, private).map(|(rule, _)| rule)
    }

    pub fn reason_for(&self, url: &str, private: Option<u64>) -> &'static str {
        if Target::parse(url).is_some_and(|target| self.user_rule(target.host(), private) == Some(UserRule::Block)) { "user" } else { "list" }
    }

    fn list_line(&self, url: &str, source_host: &str, kind: Kind, exception: bool) -> Option<String> {
        self.source.split(['\n', '\r']).take(MAX_EXPLAIN_LINES).find_map(|line| {
            let mut rules = Vec::new();
            if parse_line(line, &mut rules) != Outcome::Added || rules.iter().all(|rule| rule.exception != exception) {
                return None;
            }
            let (block, allow) = Engine::build(&FilterList { rules, stats: ParseStats::default() }).hits(url, source_host, kind);
            (if exception { allow } else { block }).then(|| line.trim().chars().take(MAX_EXPLAINED).collect())
        })
    }

    pub fn explain(&self, private: Option<u64>, url: &str, source_url: &str, kind: Kind) -> Explanation {
        let said = |verdict, reason, rule| Explanation { verdict, reason, rule };
        if !self.enabled() {
            return said(Verdict::Allow, "off", None);
        }
        let source = Target::parse(source_url);
        let source_host = source.as_ref().map_or("", Target::host);
        if !source_host.is_empty() && self.is_allowed_site(source_host) {
            return said(Verdict::Allow, "site", Some(source_host.to_string()));
        }
        let Some(target) = Target::parse(url) else { return said(Verdict::Allow, "none", None) };
        match self.matching_rule(target.host(), private) {
            Some((UserRule::Allow, domain)) => return said(Verdict::Allow, "user", Some(domain)),
            Some((_, domain)) => return said(Verdict::Block, "user", Some(domain)),
            None => {}
        }
        match self.engine.hits(url, source_host, kind) {
            (true, false) => said(Verdict::Block, "list", self.list_line(url, source_host, kind, false)),
            (true, true) => said(Verdict::Allow, "list", self.list_line(url, source_host, kind, true)),
            _ => said(Verdict::Allow, "none", None),
        }
    }

    pub fn with_stats(mut self, stats: crate::blockstats::BlockStats) -> Adblock {
        self.stats = stats;
        self
    }

    pub fn embedded(extra: &str) -> Adblock {
        Adblock::new(&format!("{}\n{}", include_str!("../filters/guppy-filters.txt"), include_str!("../filters/hosts.txt")), extra)
    }

    pub fn bytes(&self) -> usize {
        self.engine.bytes()
    }

    pub fn enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::Relaxed);
    }

    pub fn set_allowlist(&self, hosts: Vec<String>) {
        let hosts = hosts.iter().map(|host| host.trim().trim_end_matches('.').to_ascii_lowercase()).filter(|host| !host.is_empty());
        *self.allowlist.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = hosts.collect();
    }

    pub fn is_allowed_site(&self, host: &str) -> bool {
        let host = host.trim().trim_end_matches('.').to_ascii_lowercase();
        let list = self.allowlist.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let allowed = suffixes(&host).any(|suffix| list.contains(suffix));
        allowed
    }

    pub fn decide(&self, private: Option<u64>, tab_id: u64, url: &str, source_url: &str, kind: Kind) -> Verdict {
        if !self.enabled() {
            return Verdict::Allow;
        }
        let source = Target::parse(source_url);
        let source_host = source.as_ref().map_or("", Target::host);
        if !source_host.is_empty() && self.is_allowed_site(source_host) {
            return Verdict::Allow;
        }
        let verdict = match Target::parse(url).and_then(|target| self.user_rule(target.host(), private)) {
            Some(UserRule::Allow) => return Verdict::Allow,
            Some(_) => Verdict::Block,
            None => self.engine.check(url, source_host, kind),
        };
        if verdict == Verdict::Block {
            self.counter(tab_id).fetch_add(1, Ordering::Relaxed);
            self.total.fetch_add(1, Ordering::Relaxed);
            self.stats.record(kind);
        }
        verdict
    }

    fn counter(&self, tab_id: u64) -> Arc<AtomicU64> {
        self.counts.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).entry(tab_id).or_default().clone()
    }

    pub fn count(&self, tab_id: u64) -> u64 {
        self.counts.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).get(&tab_id).map_or(0, |count| count.load(Ordering::Relaxed))
    }

    pub fn reset(&self, tab_id: u64) {
        self.counter(tab_id).store(0, Ordering::Relaxed);
    }

    pub fn forget(&self, tab_id: u64) {
        self.counts.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).remove(&tab_id);
    }

    pub fn total(&self) -> u64 {
        self.total.load(Ordering::Relaxed)
    }
}

pub const COALESCE_GAP: std::time::Duration = std::time::Duration::from_millis(200);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Emit {
    Now,
    After(std::time::Duration),
    Wait,
}

#[derive(Debug, Default)]
pub struct Coalescer {
    last: Option<std::time::Instant>,
    pending: bool,
}

impl Coalescer {
    pub fn offer(&mut self, now: std::time::Instant) -> Emit {
        let due = self.last.map_or(std::time::Duration::ZERO, |last| COALESCE_GAP.saturating_sub(now.saturating_duration_since(last)));
        if self.pending {
            Emit::Wait
        } else if due.is_zero() {
            self.last = Some(now);
            Emit::Now
        } else {
            self.pending = true;
            Emit::After(due)
        }
    }

    pub fn flushed(&mut self, now: std::time::Instant) {
        self.last = Some(now);
        self.pending = false;
    }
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

    fn engine(rules: &str) -> Engine {
        Engine::build(&FilterList::parse(rules))
    }

    fn blocked(engine: &Engine, url: &str, source: &str, kind: Kind) -> bool {
        engine.check(url, source, kind) == Verdict::Block
    }

    #[test]
    fn exact_domain_and_subdomain_are_blocked() {
        let e = engine("||ads.com^");
        assert!(blocked(&e, "https://ads.com/x.js", "site.org", Kind::Script));
        assert!(blocked(&e, "https://cdn.ads.com/x.js", "site.org", Kind::Script));
        assert!(blocked(&e, "https://a.b.ads.com:8080/x", "site.org", Kind::Image));
    }

    #[test]
    fn lookalike_domains_are_not_blocked() {
        let e = engine("||ads.com^");
        assert!(!blocked(&e, "https://notads.com/x.js", "site.org", Kind::Script));
        assert!(!blocked(&e, "https://ads.com.evil.org/x.js", "site.org", Kind::Script));
        assert!(!blocked(&e, "https://evil.org/ads.com/x.js", "site.org", Kind::Script));
        let p = engine("||ads.com^$script");
        assert!(!blocked(&p, "https://ads.com.evil.org/x.js", "site.org", Kind::Script));
        assert!(!blocked(&p, "https://notads.com/x.js", "site.org", Kind::Script));
        assert!(blocked(&p, "https://ads.com/x.js", "site.org", Kind::Script));
    }

    #[test]
    fn pattern_with_star_and_caret() {
        let e = engine("/banner/*/img^");
        assert!(blocked(&e, "https://x.org/banner/300/img?a=1", "y.org", Kind::Image));
        assert!(blocked(&e, "https://x.org/banner/300/img", "y.org", Kind::Image));
        assert!(!blocked(&e, "https://x.org/banner/300/imgs", "y.org", Kind::Image));
        assert!(!blocked(&e, "https://x.org/banners/300/img", "y.org", Kind::Image));
    }

    #[test]
    fn start_anchor_and_end_anchor() {
        let e = engine("|https://track.*.gif|");
        assert!(blocked(&e, "https://track.net/p.gif", "y.org", Kind::Image));
        assert!(!blocked(&e, "http://track.net/p.gif", "y.org", Kind::Image));
        assert!(!blocked(&e, "https://track.net/p.gif?x", "y.org", Kind::Image));
        let s = engine("|http://ads.example.org/");
        assert!(blocked(&s, "http://ads.example.org/a", "y.org", Kind::Image));
        assert!(!blocked(&s, "https://ads.example.org/a", "y.org", Kind::Image));
        assert!(!blocked(&s, "http://x.org/?u=http://ads.example.org/", "y.org", Kind::Image));
        let t = engine("/pixel.gif|");
        assert!(blocked(&t, "https://x.org/pixel.gif", "y.org", Kind::Image));
        assert!(!blocked(&t, "https://x.org/pixel.gif?a", "y.org", Kind::Image));
    }

    #[test]
    fn exceptions_win_after_a_block() {
        let e = engine("||ex.com^\n@@||ex.com/ok^");
        assert!(blocked(&e, "https://ex.com/ads.js", "y.org", Kind::Script));
        assert!(!blocked(&e, "https://ex.com/ok/a.js", "y.org", Kind::Script));
        assert!(!blocked(&e, "https://ex.com/ok", "y.org", Kind::Script));
        assert!(blocked(&e, "https://ex.com/okay/a.js", "y.org", Kind::Script));
        let only = engine("@@||ex.com^");
        assert!(!blocked(&only, "https://ex.com/a.js", "y.org", Kind::Script));
    }

    #[test]
    fn third_party_true_and_false() {
        let third = engine("||cdn.net^$third-party");
        assert!(blocked(&third, "https://cdn.net/a.js", "site.org", Kind::Script));
        assert!(!blocked(&third, "https://cdn.net/a.js", "www.cdn.net", Kind::Script));
        assert!(!blocked(&third, "https://cdn.net/a.js", "", Kind::Script));
        let first = engine("||cdn.net^$~third-party");
        assert!(!blocked(&first, "https://cdn.net/a.js", "site.org", Kind::Script));
        assert!(blocked(&first, "https://img.cdn.net/a.js", "cdn.net", Kind::Script));
        let pattern = engine("/ads/*$third-party");
        assert!(blocked(&pattern, "https://a.org/ads/x", "b.org", Kind::Image));
        assert!(!blocked(&pattern, "https://a.org/ads/x", "www.a.org", Kind::Image));
    }

    #[test]
    fn registrable_domain_is_simplified() {
        assert_eq!(registrable("a.b.example.com"), "example.com");
        assert_eq!(registrable("example.com"), "example.com");
        assert_eq!(registrable("localhost"), "localhost");
        assert_eq!(registrable("www.bbc.co.uk"), "bbc.co.uk");
        assert_eq!(registrable("bbc.co.uk"), "bbc.co.uk");
        assert_eq!(registrable("co.uk"), "co.uk");
        assert_eq!(registrable("192.168.0.1"), "192.168.0.1");
        assert_eq!(registrable("[::1]"), "[::1]");
        let e = engine("||x.co.uk^$third-party");
        assert!(!blocked(&e, "https://x.co.uk/a", "y.co.uk.x.co.uk", Kind::Image));
        assert!(blocked(&e, "https://x.co.uk/a", "y.co.uk", Kind::Image));
    }

    #[test]
    fn type_options_filter_by_kind() {
        let e = engine("||ads.com^$script");
        assert!(blocked(&e, "https://ads.com/a.js", "y.org", Kind::Script));
        assert!(!blocked(&e, "https://ads.com/a.png", "y.org", Kind::Image));
        let not = engine("||ads.com^$~image");
        assert!(blocked(&not, "https://ads.com/a.js", "y.org", Kind::Script));
        assert!(!blocked(&not, "https://ads.com/a.png", "y.org", Kind::Image));
        let several = engine("/track.$script,xmlhttprequest");
        assert!(blocked(&several, "https://a.org/track.js", "y.org", Kind::Xhr));
        assert!(!blocked(&several, "https://a.org/track.js", "y.org", Kind::Font));
    }

    #[test]
    fn domain_option_restricts_the_source() {
        let e = engine("/promo.$domain=a.com|~b.a.com");
        assert!(blocked(&e, "https://x.org/promo.js", "a.com", Kind::Script));
        assert!(blocked(&e, "https://x.org/promo.js", "www.a.com", Kind::Script));
        assert!(!blocked(&e, "https://x.org/promo.js", "b.a.com", Kind::Script));
        assert!(!blocked(&e, "https://x.org/promo.js", "c.org", Kind::Script));
        assert!(!blocked(&e, "https://x.org/promo.js", "", Kind::Script));
        let only_not = engine("||ads.com^$domain=~safe.org");
        assert!(blocked(&only_not, "https://ads.com/a", "other.org", Kind::Image));
        assert!(!blocked(&only_not, "https://ads.com/a", "safe.org", Kind::Image));
    }

    #[test]
    fn documents_are_never_blocked() {
        let e = engine("||ads.com^\n/ads/*");
        assert!(!blocked(&e, "https://ads.com/", "", Kind::Document));
        assert!(!blocked(&e, "https://x.org/ads/page", "x.org", Kind::Document));
        assert!(blocked(&e, "https://ads.com/", "x.org", Kind::Subdocument));
    }

    #[test]
    fn ipv6_ports_and_case() {
        let e = engine("||ads.com^\n||10.0.0.7^");
        assert!(blocked(&e, "HTTPS://ADS.COM:8443/A.JS", "SITE.ORG", Kind::Script));
        assert!(blocked(&e, "https://ads.com.:443/a.js", "site.org", Kind::Script));
        assert!(blocked(&e, "https://user:pw@ads.com/a.js", "site.org", Kind::Script));
        assert!(!blocked(&e, "https://site.org/?u=ads.com", "site.org", Kind::Script));
        assert!(!blocked(&e, "https://[::1]:8080/a", "site.org", Kind::Script));
        assert!(!blocked(&e, "https://[2001:db8::1]/ads.com", "[::1]", Kind::Script));
        assert!(blocked(&e, "http://10.0.0.7:81/a", "site.org", Kind::Script));
        assert!(!blocked(&e, "http://110.0.0.7/a", "site.org", Kind::Script));
        let upper = engine("/AdBanner/*");
        assert!(blocked(&upper, "https://x.org/adbanner/a.png", "y.org", Kind::Image));
        assert!(blocked(&upper, "https://x.org/ADBANNER/a.png", "y.org", Kind::Image));
    }

    #[test]
    fn invalid_or_non_web_urls_are_allowed() {
        let e = engine("||ads.com^\n/ads/*\n*");
        for url in ["", "not a url", "ftp://ads.com/a", "data:text/html,ads", "file:///ads/a", "https://", "https:///ads/x", "http://:80/", "guppy://ads.com/", "about:blank", "https://[::1/"] {
            assert!(!blocked(&e, url, "x.org", Kind::Script), "{url}");
        }
    }

    #[test]
    fn fragment_is_ignored() {
        let e = engine("/ads/*");
        assert!(!blocked(&e, "https://x.org/page#/ads/x", "y.org", Kind::Image));
        assert!(blocked(&e, "https://x.org/ads/x#top", "y.org", Kind::Image));
    }

    #[test]
    fn hosts_file_lines_block_domains() {
        let e = engine("0.0.0.0 tracker.example\n127.0.0.1 localhost\n");
        assert!(blocked(&e, "https://tracker.example/p", "x.org", Kind::Image));
        assert!(blocked(&e, "https://sub.tracker.example/p", "x.org", Kind::Image));
    }

    #[test]
    fn loose_and_unanchored_patterns() {
        let e = engine("/ads/*\n*banner*\n/ad.js?");
        assert!(blocked(&e, "https://a.org/ads/x", "b.org", Kind::Image));
        assert!(blocked(&e, "https://a.org/my-banner.png", "b.org", Kind::Image));
        assert!(blocked(&e, "https://a.org/dir/ad.js?v=1", "b.org", Kind::Script));
        assert!(!blocked(&e, "https://a.org/loads/x", "b.org", Kind::Image));
    }

    #[test]
    fn token_must_not_be_cut_by_a_longer_word() {
        let e = engine("/ads/x\nbanner.gif?v");
        assert!(!blocked(&e, "https://a.org/loads/x", "b.org", Kind::Image));
        assert!(blocked(&e, "https://a.org/xbanner.gif?v=1", "b.org", Kind::Image));
        assert!(blocked(&e, "https://a.org/ads/x", "b.org", Kind::Image));
    }

    #[test]
    fn token_choice_respects_wildcards() {
        assert_eq!(token_of(b"/ads/*", Anchor::None, false), Some(&b"ads"[..]));
        assert_eq!(token_of(b"ads", Anchor::None, false), None);
        assert_eq!(token_of(b"ads.com^", Anchor::Host, false), Some(&b"ads"[..]));
        assert_eq!(token_of(b"/long*short/", Anchor::None, false), None);
        assert_eq!(token_of(b"/long/*/short/", Anchor::None, false), Some(&b"short"[..]));
        assert_eq!(token_of(b"/ab/", Anchor::None, false), None);
        assert_eq!(token_of(b"/a/token", Anchor::None, true), Some(&b"token"[..]));
    }

    #[test]
    fn engine_over_random_urls_never_panics() {
        let e = engine("||ads.com^\n/ads/*\n|https://t.\n@@||ads.com/ok^\n||x.net^$third-party,script\n*promo*$domain=a.com");
        let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
        let alphabet: Vec<char> = "abcdhpst:/.?&=#@[]%-_*^|~ 0123\u{e9}".chars().collect();
        for _ in 0..3000 {
            let len = (rng.next() % 80) as usize;
            let tail: String = (0..len).map(|_| alphabet[(rng.next() as usize) % alphabet.len()]).collect();
            let url = format!("https://{tail}");
            let source: String = (0..(rng.next() % 12)).map(|_| alphabet[(rng.next() as usize) % alphabet.len()]).collect();
            let _ = e.check(&url, &source, Kind::Script);
            let _ = e.check(&tail, &source, Kind::Image);
        }
    }

    fn synthetic_list(count: usize) -> String {
        let mut out = String::new();
        for n in 0..count {
            let line = match n % 6 {
                0 | 1 | 2 => format!("||tracker{n}.ads{}.example.com^", n % 997),
                3 => format!("||metrics{n}.net^$third-party"),
                4 => format!("/adserver{n}/banner{}.", n % 89),
                _ => format!("@@||tracker{n}.ads{}.example.com/ok^", n % 997),
            };
            out.push_str(&line);
            out.push('\n');
        }
        out
    }

    #[test]
    fn sixty_thousand_rules_are_fast_and_compact() {
        let text = synthetic_list(60_000);
        let started = std::time::Instant::now();
        let shield = Adblock::new(&text, "");
        println!("adblock: build {:?}", started.elapsed());
        let bytes = shield.bytes();
        println!("adblock: bytes() = {bytes}");
        assert!(bytes < 8 * 1024 * 1024, "{bytes}");
        let mut rng = Rng(7);
        let started = std::time::Instant::now();
        let mut blocked = 0;
        for n in 0..20_000u64 {
            let url = match n % 4 {
                0 => format!("https://tracker{}.ads{}.example.com/x.js", (n % 10_000) * 6, (n % 10_000) * 6 % 997),
                1 => format!("https://www.site{}.org/page/{}?q={}", rng.next() % 1000, n, rng.next() % 99),
                2 => format!("https://cdn.site{}.org/adserver{}/banner{}.png", n % 7, (n % 5000) * 6 + 4, ((n % 5000) * 6 + 4) % 89),
                _ => format!("https://metrics{}.net/p.gif", (n % 5000) * 6 + 3),
            };
            if shield.decide(None, n % 5, &url, "https://page.example.org/", Kind::Script) == Verdict::Block {
                blocked += 1;
            }
        }
        let elapsed = started.elapsed();
        println!("adblock: 20000 checks in {:?}, mean {:?}, blocked {blocked}", elapsed, elapsed / 20_000);
        assert!(elapsed < std::time::Duration::from_secs(2), "{elapsed:?}");
        assert_eq!(blocked, 15_000);
        assert_eq!(shield.total(), blocked);
    }

    fn shield(rules: &str) -> Adblock {
        Adblock::new(rules, "")
    }

    const ADS: &str = "https://ads.com/x.js";
    const PAGE: &str = "https://site.org/";

    #[test]
    fn disabled_allows_without_counting() {
        let s = shield("||ads.com^");
        assert!(s.enabled());
        assert_eq!(s.decide(None, 1, ADS, PAGE, Kind::Script), Verdict::Block);
        s.set_enabled(false);
        assert_eq!(s.decide(None, 1, ADS, PAGE, Kind::Script), Verdict::Allow);
        assert_eq!((s.count(1), s.total()), (1, 1));
        s.set_enabled(true);
        assert_eq!(s.decide(None, 1, ADS, PAGE, Kind::Script), Verdict::Block);
    }

    #[test]
    fn allowlisted_site_allows_without_counting() {
        let s = shield("||ads.com^");
        s.set_allowlist(vec![" Site.org. ".to_string(), String::new()]);
        assert!(s.is_allowed_site("site.org"));
        assert!(s.is_allowed_site("WWW.Site.org."));
        assert!(!s.is_allowed_site("notsite.org"));
        assert!(!s.is_allowed_site("org"));
        assert_eq!(s.decide(None, 1, ADS, "https://www.site.org/a", Kind::Script), Verdict::Allow);
        assert_eq!(s.decide(None, 1, ADS, "https://other.org/", Kind::Script), Verdict::Block);
        assert_eq!((s.count(1), s.total()), (1, 1));
        s.set_allowlist(Vec::new());
        assert_eq!(s.decide(None, 1, ADS, PAGE, Kind::Script), Verdict::Block);
    }

    #[test]
    fn counts_per_tab_with_reset_and_forget() {
        let s = shield("||ads.com^");
        assert_eq!(s.count(9), 0);
        for _ in 0..3 {
            s.decide(None, 1, ADS, PAGE, Kind::Script);
        }
        s.decide(None, 2, ADS, PAGE, Kind::Script);
        s.decide(None, 2, "https://fine.org/x.js", PAGE, Kind::Script);
        assert_eq!((s.count(1), s.count(2), s.total()), (3, 1, 4));
        s.reset(1);
        assert_eq!((s.count(1), s.total()), (0, 4));
        s.decide(None, 1, ADS, PAGE, Kind::Script);
        assert_eq!(s.count(1), 1);
        s.forget(1);
        assert_eq!((s.count(1), s.total()), (0, 5));
        s.forget(77);
        s.reset(78);
    }

    #[test]
    fn four_threads_count_exactly() {
        let s = Arc::new(shield("||ads.com^"));
        let handles: Vec<_> = (0..4u64)
            .map(|thread| {
                let s = s.clone();
                std::thread::spawn(move || {
                    for n in 0..5_000 {
                        s.decide(None, n % 3, ADS, PAGE, Kind::Script);
                        s.decide(None, thread + 10, "https://fine.org/", PAGE, Kind::Script);
                    }
                })
            })
            .collect();
        for handle in handles {
            handle.join().unwrap();
        }
        assert_eq!(s.total(), 20_000);
        assert_eq!(s.count(0) + s.count(1) + s.count(2), 20_000);
        assert_eq!(s.count(10), 0);
    }

    #[test]
    fn extra_rules_are_added_and_documents_are_never_blocked() {
        let s = Adblock::new("||ads.com^", "||extra.net^");
        assert_eq!(s.decide(None, 1, "https://extra.net/a", PAGE, Kind::Image), Verdict::Block);
        assert_eq!(s.decide(None, 1, ADS, PAGE, Kind::Document), Verdict::Allow);
        assert_eq!(s.decide(None, 1, ADS, "", Kind::Script), Verdict::Block);
    }

    const LIST: &str = include_str!("../filters/guppy-filters.txt");
    const HOSTS: &str = include_str!("../filters/hosts.txt");

    #[test]
    fn embedded_lists_parse_without_unsupported_lines() {
        for text in [LIST, HOSTS] {
            let parsed = FilterList::parse(text);
            assert_eq!(parsed.stats.unsupported, 0);
            assert!(parsed.stats.comments > 0);
        }
        let parsed = FilterList::parse(LIST);
        assert!(parsed.stats.rules + parsed.stats.exceptions >= 300, "{:?}", parsed.stats);
        assert!(FilterList::parse(HOSTS).stats.rules >= 100);
    }

    #[test]
    fn embedded_lists_have_no_duplicate_rules() {
        let all = FilterList::parse(&format!("{LIST}\n{HOSTS}"));
        let mut seen = HashSet::new();
        for rule in &all.rules {
            assert!(seen.insert(format!("{rule:?}")), "duplicate {rule:?}");
        }
    }

    #[test]
    fn every_block_feeds_the_statistics_and_nothing_else_does() {
        let s = Adblock::embedded("");
        let page = "https://news.example.org/story";
        s.decide(None, 1, "https://ad.doubleclick.net/x.js", page, Kind::Script);
        s.decide(None, 2, "https://zqtk.net/p.gif", page, Kind::Image);
        s.decide(None, 1, "https://example.org/a.js", page, Kind::Script);
        let snap = s.stats.snapshot();
        assert_eq!((snap.session_blocked, snap.total_blocked), (s.total(), s.total()));
        assert_eq!((s.total(), snap.session_saved), (2, 70 * 1024));
        s.set_enabled(false);
        s.decide(None, 1, "https://ad.doubleclick.net/x.js", page, Kind::Script);
        assert_eq!(s.stats.snapshot().session_blocked, 2);
    }

    #[test]
    fn embedded_shield_blocks_trackers_and_spares_normal_sites() {
        let s = Adblock::embedded("");
        let page = "https://news.example.org/story";
        for url in ["https://ad.doubleclick.net/x.js", "https://www.google-analytics.com/analytics.js", "https://zqtk.net/p.gif", "https://cdn.coinhive.com/lib.js"] {
            assert_eq!(s.decide(None, 1, url, page, Kind::Script), Verdict::Block, "{url}");
        }
        for url in ["https://example.org/a.js", "https://github.com/x/y", "https://www.wikipedia.org/", "https://www.paypal.com/sdk.js", "https://www.google.com/recaptcha/api.js"] {
            assert_eq!(s.decide(None, 1, url, page, Kind::Script), Verdict::Allow, "{url}");
        }
        assert_eq!(s.decide(None, 1, "https://www.sovrn.com/a.js", "https://www.sovrn.com/", Kind::Script), Verdict::Allow);
        assert_eq!(s.decide(None, 1, "https://www.sovrn.com/a.js", page, Kind::Script), Verdict::Block);
        assert!(s.bytes() < 8 * 1024 * 1024);
    }

    #[test]
    fn coalescer_burst_sends_at_most_five_per_second_and_the_last_value() {
        use std::time::{Duration, Instant};
        let start = Instant::now();
        let mut c = Coalescer::default();
        let mut sent: Vec<(u64, u64)> = Vec::new();
        let mut timer: Option<u64> = None;
        let mut value = 0u64;
        for ms in 0..3000u64 {
            let now = start + Duration::from_millis(ms);
            if timer == Some(ms) {
                c.flushed(now);
                sent.push((ms, value));
                timer = None;
            }
            if ms < 1500 && ms % 7 == 0 {
                value += 1;
                match c.offer(now) {
                    Emit::Now => sent.push((ms, value)),
                    Emit::After(wait) => timer = Some(ms + wait.as_millis() as u64),
                    Emit::Wait => {}
                }
            }
        }
        assert_eq!(sent.last().map(|s| s.1), Some(value));
        for window in sent.windows(2) {
            assert!(window[1].0 - window[0].0 >= 200, "{window:?}");
        }
        assert!(sent.iter().filter(|s| s.0 < 1000).count() <= 5);
    }

    #[test]
    fn coalescer_first_change_goes_at_once_then_defers_once() {
        use std::time::{Duration, Instant};
        let t = Instant::now();
        let mut c = Coalescer::default();
        assert_eq!(c.offer(t), Emit::Now);
        assert_eq!(c.offer(t + Duration::from_millis(50)), Emit::After(Duration::from_millis(150)));
        assert_eq!(c.offer(t + Duration::from_millis(60)), Emit::Wait);
        c.flushed(t + Duration::from_millis(200));
        assert_eq!(c.offer(t + Duration::from_millis(500)), Emit::Now);
    }

    fn timed<T>(limit_ms: u64, what: &str, work: impl FnOnce() -> T) -> T {
        let started = std::time::Instant::now();
        let out = work();
        let took = started.elapsed();
        assert!(took < std::time::Duration::from_millis(limit_ms), "{what}: {took:?}");
        out
    }

    #[test]
    fn empty_and_comment_only_lists_block_nothing() {
        for text in ["", "\n\n", "   \t\n", "! only\n! comments\n[Adblock Plus 2.0]\n# hosts note\n"] {
            let list = FilterList::parse(text);
            assert!(list.rules.is_empty(), "{text:?}");
            assert_eq!(list.stats.rules + list.stats.exceptions + list.stats.unsupported, 0, "{text:?}");
            let s = Adblock::new(text, "");
            assert_eq!(s.decide(None, 1, ADS, PAGE, Kind::Script), Verdict::Allow);
            assert_eq!((s.count(1), s.total()), (0, 0));
            assert!(s.bytes() < 4096);
        }
    }

    #[test]
    fn giant_lines_are_dropped_without_cost() {
        let giant = format!("||{}^\n/{}\n{}\n{}\n||ok.com^\n", "a".repeat(5_000_000), "b".repeat(5_000_000), "*".repeat(100_000), "|".repeat(100_000));
        let list = timed(2000, "parse of 10 MB of giant lines", || FilterList::parse(&giant));
        assert_eq!(list.stats, ParseStats { rules: 1, exceptions: 0, comments: 0, unsupported: 4 });
        let at_limit = format!("/{}", "a".repeat(MAX_LINE - 1));
        assert_eq!(outcome(&at_limit), Outcome::Added);
        assert_eq!(outcome(&format!("{at_limit}a")), Outcome::Unsupported);
    }

    #[test]
    fn pathological_globs_stay_bounded_on_ordinary_urls() {
        let stars = format!("/{}b", "a*".repeat(2046));
        let e = engine(&format!("{stars}\n{}\n*a*a*a*a*a*a*a*a*c\n/x*x*x*x*x*x*x*x*y", "a*".repeat(2000) + "c"));
        for url in [format!("https://x.org/{}", "a".repeat(2000)), format!("https://x.org/{}", "a".repeat(8000)), format!("https://x.org/{}", "x/".repeat(4000))] {
            let verdict = timed(1500, "pathological pattern", || e.check(&url, "y.org", Kind::Script));
            assert_eq!(verdict, Verdict::Allow);
        }
    }

    #[test]
    fn a_long_url_with_repeated_tokens_is_checked_quickly() {
        let s = Adblock::embedded("");
        for unit in ["adserver-", "analytics-", "pixel-"] {
            let url = format!("https://x.org/{}", unit.repeat(8_000 / unit.len()));
            let verdict = timed(1500, unit, || s.decide(None, 1, &url, PAGE, Kind::Script));
            assert_eq!(verdict, Verdict::Allow);
        }
    }

    #[test]
    fn a_hundred_kilobyte_url_cannot_freeze_the_filter() {
        let s = Adblock::embedded("");
        for unit in ["adserver-", "analytics-", "pixel-"] {
            let url = format!("https://x.org/{}", unit.repeat(100_000 / unit.len()));
            let verdict = timed(1000, unit, || s.decide(None, 1, &url, PAGE, Kind::Script));
            assert_eq!(verdict, Verdict::Allow);
        }
    }

    #[test]
    fn ipv6_idn_and_odd_authorities_follow_the_host() {
        let e = engine("||ads.com^\n||[2001:db8::1]^\n||xn--bcher-kva.de^\n||[::1]^$third-party\n@@||[2001:db8::1]/ok^");
        let blocks = |url: &str, source: &str| blocked(&e, url, source, Kind::Script);
        assert!(blocks("http://[2001:db8::1]/ad", "site.org"));
        assert!(blocks("http://[2001:db8::1]:8080/x", "site.org"));
        assert!(blocks("HTTP://[2001:DB8::1]/AD", "SITE.ORG"));
        assert!(!blocks("http://[2001:db8::10]/ad", "site.org"));
        assert!(!blocks("http://[2001:db8::1]/ok/x", "site.org"));
        assert!(blocks("http://[::1]:8080/x", "site.org"));
        assert!(!blocks("http://[::1]:8080/x", "[::1]"));
        assert!(blocks("http://xn--bcher-kva.de/x", "site.org"));
        assert!(blocks("https://WWW.XN--BCHER-KVA.DE./x", "site.org"));
        assert!(blocks("http://user:p%40ss@ads.com:81/x", "site.org"));
        assert!(blocks("http://u:p@ss@ads.com/x", "site.org"));
        assert!(!blocks("http://ads.com@safe.org/x", "site.org"));
        assert!(!blocks("http://safe.org?u=x@ads.com", "site.org"));
        assert!(!blocks("http://safe.org#@ads.com/", "site.org"));
        assert!(blocks("http://ads.com?x=1", "site.org"));
        assert!(blocks("http://ads.com:/x", "site.org"));
    }

    #[test]
    fn web_sockets_follow_the_host_rules() {
        let e = engine("||ads.com^");
        assert!(blocked(&e, "ws://ads.com/socket", "site.org", Kind::Other));
        assert!(blocked(&e, "wss://x.ads.com/socket", "site.org", Kind::Other));
        assert!(!blocked(&e, "wss://ok.com/socket", "site.org", Kind::Other));
    }

    #[test]
    fn non_web_schemes_and_hostless_urls_are_left_alone() {
        let e = engine("||ads.com^\n/ads/*\n||[::1]^");
        for url in [
            "blob:https://ads.com/6f0b", "data:text/html,<img src=//ads.com>", "about:blank", "file:///ads/x", "ftp://ads.com/x", "javascript:void(0)",
            "http://", "http:///x", "http://:80/x", "http://user@/x", "http://@", "http://./x", "http://..../x", "https://[]/x", "https://[/x", "http://[::1", "",
        ] {
            assert!(!blocked(&e, url, "site.org", Kind::Script), "{url}");
            assert!(!blocked(&e, url, "", Kind::Image), "{url}");
        }
    }

    #[test]
    fn options_and_exceptions_combine() {
        let e = engine("||ads.com^$image\n@@||ads.com^$image,domain=ok.org\n@@||ads.com/safe^$third-party\n||t.net^$script,third-party,domain=a.org|b.org\n@@||t.net^$~script");
        assert!(blocked(&e, "https://ads.com/a.png", "x.org", Kind::Image));
        assert!(!blocked(&e, "https://ads.com/a.png", "ok.org", Kind::Image));
        assert!(!blocked(&e, "https://ads.com/a.png", "www.ok.org", Kind::Image));
        assert!(blocked(&e, "https://ads.com/a.png", "notok.org", Kind::Image));
        assert!(!blocked(&e, "https://ads.com/a.js", "x.org", Kind::Script));
        assert!(!blocked(&e, "https://ads.com/safe/a.png", "x.org", Kind::Image));
        assert!(blocked(&e, "https://ads.com/safe/a.png", "ads.com", Kind::Image));
        assert!(blocked(&e, "https://t.net/a.js", "a.org", Kind::Script));
        assert!(blocked(&e, "https://t.net/a.js", "w.b.org", Kind::Script));
        assert!(!blocked(&e, "https://t.net/a.js", "c.org", Kind::Script));
        assert!(!blocked(&e, "https://t.net/a.js", "a.org.evil.net", Kind::Script));
        assert!(!blocked(&e, "https://t.net/a.js", "t.net", Kind::Script));
        assert!(!blocked(&e, "https://t.net/a.png", "a.org", Kind::Image));
    }

    #[test]
    fn local_hosts_and_lookalikes() {
        let e = engine("||localhost^\n||127.0.0.1^\n||example.com^");
        let blocks = |url: &str| blocked(&e, url, "site.org", Kind::Script);
        assert!(blocks("http://localhost:3000/a.js"));
        assert!(blocks("http://sub.localhost/a.js"));
        assert!(blocks("http://127.0.0.1:8080/a.js"));
        assert!(blocks("https://www.example.com/a.js"));
        for lookalike in ["http://localhost.evil.org/", "http://notlocalhost/", "http://127.0.0.2/", "http://127.0.0.10/", "http://1127.0.0.1/", "https://notexample.com/", "https://example.com.evil.org/", "https://example.comx/", "https://xexample.com/", "https://evil.org/example.com", "https://evil.org/?h=127.0.0.1"] {
            assert!(!blocks(lookalike), "{lookalike}");
        }
    }

    #[test]
    fn a_trailing_dot_does_not_bypass_a_host_anchored_pattern() {
        let e = engine("||googletagmanager.com/gtm.js$script\n/pagead/js/$script");
        assert!(blocked(&e, "https://www.googletagmanager.com/gtm.js", "site.org", Kind::Script));
        assert!(blocked(&e, "https://www.googletagmanager.com./gtm.js", "site.org", Kind::Script));
        let hosts = engine("||googletagmanager.com^");
        assert!(blocked(&hosts, "https://www.googletagmanager.com./gtm.js", "site.org", Kind::Script));
    }

    #[test]
    fn a_bare_file_name_rule_matches_the_path_not_only_a_host() {
        let e = engine("analytics.js\nad-banner.gif");
        assert!(blocked(&e, "https://x.org/js/analytics.js", "y.org", Kind::Script));
        assert!(blocked(&e, "https://x.org/img/ad-banner.gif", "y.org", Kind::Image));
    }

    #[test]
    fn a_list_starting_with_a_byte_order_mark_keeps_its_first_rule() {
        let list = FilterList::parse("\u{feff}||ads.com^\n||ok.net^\n");
        assert_eq!(list.stats.rules, 2);
        let bang = FilterList::parse("\u{feff}! Title: x\n||ok.net^\n");
        assert_eq!((bang.stats.rules, bang.stats.unsupported), (1, 0));
    }

    #[test]
    fn malformed_allowlist_entries_never_match_or_panic() {
        let s = shield("||ads.com^");
        let mut hosts: Vec<String> = ["http://x y", "", "   ", ".", "..", "\u{0}", "*", "a b", "//", "?"].iter().map(|h| h.to_string()).collect();
        hosts.push("a".repeat(100_000));
        hosts.push(format!("{}.org", "b".repeat(300)));
        hosts.extend((0..1000).map(|n| format!("h{n}.org")));
        timed(1000, "set_allowlist of 1000+ entries", || s.set_allowlist(hosts));
        assert!(s.is_allowed_site("h999.org") && s.is_allowed_site("www.h0.org") && s.is_allowed_site("H500.ORG."));
        for host in ["", ".", "x", "y", "http", "org", "h1000.org", "xh1.org", "h1.org.evil.net"] {
            assert!(!s.is_allowed_site(host), "{host:?}");
        }
        assert!(s.is_allowed_site("*"));
        assert_eq!(s.decide(None, 1, ADS, "https://h7.org/", Kind::Script), Verdict::Allow);
        assert_eq!(s.decide(None, 1, ADS, "https://x/", Kind::Script), Verdict::Block);
        assert_eq!(s.decide(None, 1, ADS, "", Kind::Script), Verdict::Block);
        let burst = timed(3000, "5000 checks with 1000 allowlist entries", || (0..5000).filter(|_| s.decide(None, 2, ADS, PAGE, Kind::Script) == Verdict::Block).count());
        assert_eq!((burst, s.count(2)), (5000, 5000));
    }

    #[test]
    fn a_burst_of_five_thousand_is_counted_exactly() {
        let s = shield("||ads.com^");
        for n in 0..5000u64 {
            assert_eq!(s.decide(None, 3, &format!("https://ads.com/{n}.png"), PAGE, Kind::Image), Verdict::Block);
        }
        assert_eq!((s.count(3), s.total()), (5000, 5000));
    }

    fn emissions_with_timer_jitter(jitter_ms: u64) -> Vec<u64> {
        use std::time::{Duration, Instant};
        let start = Instant::now();
        let mut c = Coalescer::default();
        let mut sent = Vec::new();
        let mut timer: Option<u64> = None;
        for ms in 0..3000u64 {
            let now = start + Duration::from_millis(ms);
            if timer == Some(ms) {
                c.flushed(now);
                sent.push(ms);
                timer = None;
            }
            match c.offer(now) {
                Emit::Now => sent.push(ms),
                Emit::After(wait) => timer = Some(ms + wait.as_millis() as u64 + jitter_ms),
                Emit::Wait => {}
            }
        }
        sent
    }

    #[test]
    fn a_continuous_burst_emits_at_most_five_per_second_with_an_exact_timer() {
        let sent = emissions_with_timer_jitter(0);
        for at in &sent {
            assert!(sent.iter().filter(|s| (*at..*at + 1000).contains(s)).count() <= 5, "{sent:?}");
        }
    }

    #[test]
    fn a_continuous_burst_emits_at_most_five_per_second_with_a_late_timer() {
        for jitter in [1, 5, 15] {
            let sent = emissions_with_timer_jitter(jitter);
            for at in &sent {
                assert!(sent.iter().filter(|s| (*at..*at + 1000).contains(s)).count() <= 5, "jitter {jitter}: {sent:?}");
            }
        }
    }

    #[test]
    fn settings_toggled_during_a_burst_keep_the_counts_consistent() {
        let s = Arc::new(shield("||ads.com^"));
        let running = Arc::new(AtomicBool::new(true));
        let toggler = {
            let (s, running) = (s.clone(), running.clone());
            std::thread::spawn(move || {
                let mut n = 0u32;
                while running.load(Ordering::Relaxed) {
                    s.set_enabled(n % 2 == 0);
                    s.set_allowlist(if n % 3 == 0 { vec!["site.org".to_string(), "x y".to_string()] } else { Vec::new() });
                    n += 1;
                }
            })
        };
        let workers: Vec<_> = (0..4u64)
            .map(|_| {
                let s = s.clone();
                std::thread::spawn(move || {
                    for n in 0..5_000 {
                        s.decide(None, n % 3, ADS, PAGE, Kind::Script);
                    }
                })
            })
            .collect();
        for worker in workers {
            worker.join().unwrap();
        }
        running.store(false, Ordering::Relaxed);
        toggler.join().unwrap();
        let counted = s.count(0) + s.count(1) + s.count(2);
        assert_eq!(counted, s.total());
        assert!(counted <= 20_000);
        s.set_enabled(true);
        s.set_allowlist(Vec::new());
        assert_eq!(s.decide(None, 9, ADS, PAGE, Kind::Script), Verdict::Block);
    }

    #[test]
    fn many_tabs_forgotten_leave_no_counter() {
        let s = shield("||ads.com^");
        for tab in 0..2000u64 {
            s.decide(None, tab, ADS, PAGE, Kind::Script);
            s.forget(tab);
        }
        assert_eq!(s.total(), 2000);
        assert_eq!((0..2000).map(|tab| s.count(tab)).sum::<u64>(), 0);
        assert_eq!(s.counts.lock().unwrap().len(), 0);
    }

    fn naive_prefix(pattern: &[u8], url: &[u8], end: bool) -> bool {
        match pattern.split_first() {
            None => !end || url.is_empty(),
            Some((b'*', rest)) => (0..=url.len()).any(|skip| naive_prefix(rest, &url[skip..], end)),
            Some((b'^', rest)) => match url.split_first() {
                None => naive_prefix(rest, url, end),
                Some((byte, tail)) => separator(*byte) && naive_prefix(rest, tail, end),
            },
            Some((byte, rest)) => url.split_first().is_some_and(|(head, tail)| head == byte && naive_prefix(rest, tail, end)),
        }
    }

    fn naive_blocks(rules: &[Rule], url: &str) -> bool {
        let target = Target::parse(url).unwrap();
        let hit = |rule: &Rule| match &rule.body {
            Body::Host(h) => target.host() == h || target.host().ends_with(&format!(".{h}")),
            Body::Pattern { text, anchor, end } => {
                let bytes = target.url.as_bytes();
                match anchor {
                    Anchor::Start => naive_prefix(text.as_bytes(), bytes, *end),
                    Anchor::Host => {
                        let (start, stop) = target.host;
                        naive_prefix(text.as_bytes(), &bytes[start..], *end) || (start..stop).any(|at| bytes[at] == b'.' && naive_prefix(text.as_bytes(), &bytes[at + 1..], *end))
                    }
                    Anchor::None => (0..=bytes.len()).any(|at| naive_prefix(text.as_bytes(), &bytes[at..], *end)),
                }
            }
        };
        rules.iter().any(|r| !r.exception && hit(r)) && !rules.iter().any(|r| r.exception && hit(r))
    }

    #[test]
    fn glob_agrees_with_a_naive_matcher() {
        let mut rng = Rng(0x1234_5678_9ABC_DEF1);
        let pieces = ["a", "b", "ab", "*", "^", "/", ".", "-", "a", "b", "*", "^"];
        let chars = ["a", "b", "/", ".", "-", "?", "a", "b", "_", "%"];
        for round in 0..20_000 {
            let pattern: String = (0..(rng.next() % 7)).map(|_| pieces[(rng.next() % pieces.len() as u64) as usize]).collect();
            let url: String = (0..(rng.next() % 10)).map(|_| chars[(rng.next() % chars.len() as u64) as usize]).collect();
            let end = rng.next() % 2 == 0;
            assert_eq!(glob(pattern.as_bytes(), url.as_bytes(), end), naive_prefix(pattern.as_bytes(), url.as_bytes(), end), "round {round}: {pattern:?} on {url:?} end={end}");
        }
    }

    #[test]
    fn engine_agrees_with_a_brute_force_scan_of_the_rules() {
        let mut rng = Rng(0xFEED_FACE_CAFE_BEEF);
        let words = ["ads", "ban", "banner", "x", "track", "pix", "a", "ads1", "gif", "js"];
        let seps = ["/", ".", "-", "_", "?", "=", "&", "*", "^", ""];
        let pick = |list: &[&str], rng: &mut Rng| list[(rng.next() % list.len() as u64) as usize].to_string();
        for round in 0..400 {
            let mut lines = String::new();
            for _ in 0..(1 + rng.next() % 6) {
                let mut line = match rng.next() % 5 {
                    0 => "||".to_string(),
                    1 => "|".to_string(),
                    2 => "@@".to_string(),
                    3 => "@@||".to_string(),
                    _ => String::new(),
                };
                for _ in 0..(1 + rng.next() % 4) {
                    line.push_str(&pick(&words, &mut rng));
                    line.push_str(&pick(&seps, &mut rng));
                }
                if rng.next() % 6 == 0 {
                    line.push('|');
                }
                lines.push_str(&line);
                lines.push('\n');
            }
            let list = FilterList::parse(&lines);
            let e = Engine::build(&list);
            for _ in 0..40 {
                let host = pick(&["ads.com", "a.ads.com", "site.org", "x.net", "ban.x.net", "ads1.track.org", "10.0.0.1", "[::1]"], &mut rng);
                let mut url = format!("https://{host}/");
                for _ in 0..(rng.next() % 5) {
                    url.push_str(&pick(&words, &mut rng));
                    url.push_str(&pick(&["/", ".", "-", "_", "?", "=", "&", "", "/"], &mut rng));
                }
                assert_eq!(blocked(&e, &url, "other.org", Kind::Image), naive_blocks(&list.rules, &url), "round {round}: {url} against\n{lines}");
            }
        }
    }

    #[test]
    fn user_rules_follow_the_priorities_and_cover_subdomains() {
        let s = shield("||ads.com^");
        let tracker = "https://cdn.tracker.net/x.js";
        assert_eq!(s.decide(None, 1, tracker, PAGE, Kind::Script), Verdict::Allow);
        s.set_user_rule(" Tracker.NET. ", UserRule::Block, None).unwrap();
        assert_eq!(s.decide(None, 1, tracker, PAGE, Kind::Script), Verdict::Block);
        assert_eq!((s.count(1), s.total()), (1, 1));
        s.set_user_rule("ads.com", UserRule::Allow, None).unwrap();
        assert_eq!(s.decide(None, 1, ADS, PAGE, Kind::Script), Verdict::Allow);
        assert_eq!((s.count(1), s.total()), (1, 1));
        s.set_user_rule("cdn.tracker.net", UserRule::Allow, None).unwrap();
        assert_eq!(s.decide(None, 1, tracker, PAGE, Kind::Script), Verdict::Allow);
        assert_eq!(s.user_rule("other.tracker.net", None), Some(UserRule::Block));
        assert_eq!(s.user_rule("nottracker.net", None), None);
        s.set_user_rule("ads.com", UserRule::Clear, None).unwrap();
        assert_eq!(s.decide(None, 1, ADS, PAGE, Kind::Script), Verdict::Block);
        s.set_allowlist(vec!["site.org".to_string()]);
        assert_eq!(s.decide(None, 1, "https://other.tracker.net/", PAGE, Kind::Script), Verdict::Allow);
        s.set_allowlist(vec![]);
        s.set_enabled(false);
        assert_eq!(s.decide(None, 1, "https://other.tracker.net/", PAGE, Kind::Script), Verdict::Allow);
        assert_eq!((s.count(1), s.total()), (2, 2));
    }

    #[test]
    fn user_rules_refuse_bad_hosts_and_stop_at_the_cap() {
        let s = shield("");
        for bad in ["", "a b", "https://x.com", "..", "x..com"] {
            assert_eq!(s.set_user_rule(bad, UserRule::Block, None), Err("invalid host".to_string()), "{bad}");
        }
        for n in 0..MAX_USER_RULES {
            s.set_user_rule(&format!("b{n}.com"), UserRule::Block, None).unwrap();
        }
        assert_eq!(s.set_user_rule("one-more.com", UserRule::Block, None), Err("too many rules".to_string()));
        s.set_user_rule("b0.com", UserRule::Block, None).unwrap();
        s.set_user_rule("allowed.com", UserRule::Allow, None).unwrap();
        s.set_user_rule("b1.com", UserRule::Allow, None).unwrap();
        s.set_user_rule("one-more.com", UserRule::Block, None).unwrap();
        assert_eq!(s.user_rule("b1.com", None), Some(UserRule::Allow));
    }

    #[test]
    fn the_most_specific_user_rule_wins_over_a_parent_rule() {
        let s = shield("");
        s.set_user_rule("a.com", UserRule::Allow, None).unwrap();
        s.set_user_rule("b.a.com", UserRule::Block, None).unwrap();
        let rule = |host: &str| s.user_rule(host, None);
        assert_eq!((rule("b.a.com"), rule("x.b.a.com"), rule("a.com"), rule("c.a.com")), (Some(UserRule::Block), Some(UserRule::Block), Some(UserRule::Allow), Some(UserRule::Allow)));
        assert_eq!(s.decide(None, 1, "https://x.b.a.com/p.js", PAGE, Kind::Script), Verdict::Block);
        assert_eq!(s.decide(None, 1, "https://c.a.com/p.js", PAGE, Kind::Script), Verdict::Allow);
        let e = s.explain(None, "https://x.b.a.com/p.js", PAGE, Kind::Script);
        assert_eq!((e.verdict, e.rule.as_deref()), (Verdict::Block, Some("b.a.com")));
    }

    #[test]
    fn a_private_window_rule_stays_in_that_window_and_is_forgotten_with_it() {
        let s = shield("");
        let url = "https://cdn.fine.net/x.js";
        s.set_user_rule("fine.net", UserRule::Block, Some(7)).unwrap();
        let verdicts = |private| s.decide(private, 1, url, PAGE, Kind::Script);
        assert_eq!((verdicts(Some(7)), verdicts(Some(8)), verdicts(None)), (Verdict::Block, Verdict::Allow, Verdict::Allow));
        s.set_user_rule("fine.net", UserRule::Allow, None).unwrap();
        assert_eq!((verdicts(Some(7)), verdicts(Some(8))), (Verdict::Block, Verdict::Allow));
        s.forget_private_rules(7);
        assert_eq!(verdicts(Some(7)), Verdict::Allow);
        assert_eq!(s.explain(None, url, PAGE, Kind::Script).rule.as_deref(), Some("fine.net"));
    }

    #[test]
    fn explain_names_the_deciding_rule_and_never_counts() {
        let s = shield("! comment\n||other.org^\n||ads.com^$script\n@@||ads.com/ok.js^");
        let said = |url: &str| s.explain(Some(1), url, PAGE, Kind::Script);
        let e = said(ADS);
        assert_eq!((e.verdict, e.reason, e.rule.as_deref()), (Verdict::Block, "list", Some("||ads.com^$script")));
        let e = said("https://ads.com/ok.js");
        assert_eq!((e.verdict, e.reason, e.rule.as_deref()), (Verdict::Allow, "list", Some("@@||ads.com/ok.js^")));
        assert_eq!(said("https://fine.net/x.js"), Explanation { verdict: Verdict::Allow, reason: "none", rule: None });
        s.set_user_rule("ads.com", UserRule::Allow, None).unwrap();
        let e = said(ADS);
        assert_eq!((e.verdict, e.reason, e.rule.as_deref()), (Verdict::Allow, "user", Some("ads.com")));
        s.set_user_rule("fine.net", UserRule::Block, Some(1)).unwrap();
        let e = said("https://cdn.fine.net/x.js");
        assert_eq!((e.verdict, e.reason, e.rule.as_deref()), (Verdict::Block, "user", Some("fine.net")));
        assert_eq!((s.reason_for("https://cdn.fine.net/x.js", Some(1)), s.reason_for("https://cdn.fine.net/x.js", None), s.reason_for(ADS, None)), ("user", "list", "list"));
        s.set_allowlist(vec!["site.org".to_string()]);
        assert_eq!(said(ADS).reason, "site");
        s.set_allowlist(vec![]);
        s.set_enabled(false);
        assert_eq!(said("https://cdn.fine.net/x.js").reason, "off");
        assert_eq!((s.count(1), s.total()), (0, 0));
    }
}
