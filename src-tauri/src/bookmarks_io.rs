// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::bookmarks::{is_bookmarkable, Bookmarks};
use crate::i18n;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

pub const MAX_BYTES: usize = 5 * 1024 * 1024;
const MAX_FOLDER_DEPTH: usize = 4;
const MAX_ENTITY: usize = 10;

#[derive(Debug, Clone, PartialEq)]
pub enum Node {
    Folder { title: String, added_at: Option<i64>, children: Vec<Node> },
    Bookmark { title: String, url: String, added_at: Option<i64> },
}

#[derive(Debug, PartialEq)]
pub struct Parsed {
    pub items: Vec<Node>,
    pub invalid: usize,
}

#[derive(Debug, PartialEq)]
pub struct InvalidFile;

fn named_entity(name: &str) -> Option<&'static str> {
    Some(match name.to_ascii_lowercase().as_str() {
        "amp" => "&",
        "lt" => "<",
        "gt" => ">",
        "quot" => "\"",
        "apos" => "'",
        "nbsp" => "\u{a0}",
        "copy" => "\u{a9}",
        "reg" => "\u{ae}",
        "hellip" => "\u{2026}",
        "ndash" => "\u{2013}",
        "mdash" => "\u{2014}",
        "laquo" => "\u{ab}",
        "raquo" => "\u{bb}",
        "eacute" => "\u{e9}",
        "egrave" => "\u{e8}",
        "agrave" => "\u{e0}",
        "ccedil" => "\u{e7}",
        _ => return None,
    })
}

fn entity(body: &str) -> Option<String> {
    if let Some(num) = body.strip_prefix('#') {
        let (digits, radix, max) = match num.strip_prefix(['x', 'X']) {
            Some(hex) => (hex, 16, 6),
            None => (num, 10, 7),
        };
        if digits.is_empty() || digits.len() > max || !digits.chars().all(|c| c.is_digit(radix)) {
            return None;
        }
        let code = u32::from_str_radix(digits, radix).ok().filter(|c| *c > 0)?;
        return char::from_u32(code).map(String::from);
    }
    if (2..=8).contains(&body.len()) && body.chars().all(|c| c.is_ascii_alphabetic()) {
        return named_entity(body).map(String::from);
    }
    None
}

fn decode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let tail = &rest[1..];
        let window = tail.char_indices().nth(MAX_ENTITY).map_or(tail.len(), |(i, _)| i);
        let decoded = tail[..window].find(';').and_then(|end| entity(&tail[..end]).map(|s| (s, end)));
        match decoded {
            Some((s, end)) => {
                out.push_str(&s);
                rest = &tail[end + 1..];
            }
            None => {
                out.push('&');
                rest = tail;
            }
        }
    }
    out.push_str(rest);
    out
}

pub fn escape_html(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

fn is_name_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | ':' | '-')
}

fn attributes(src: &str) -> Vec<(String, String)> {
    let chars: Vec<(usize, char)> = src.char_indices().collect();
    let at = |i: usize| chars.get(i).map(|(_, c)| *c);
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if !(chars[i].1.is_ascii_alphabetic() || chars[i].1 == '_') {
            i += 1;
            continue;
        }
        let start = i;
        while at(i).is_some_and(is_name_char) {
            i += 1;
        }
        let name = src[chars[start].0..chars.get(i).map_or(src.len(), |(b, _)| *b)].to_ascii_lowercase();
        let mut j = i;
        while at(j).is_some_and(char::is_whitespace) {
            j += 1;
        }
        if at(j) != Some('=') {
            continue;
        }
        j += 1;
        while at(j).is_some_and(char::is_whitespace) {
            j += 1;
        }
        let byte = |k: usize| chars.get(k).map_or(src.len(), |(b, _)| *b);
        let value = match at(j) {
            Some(q @ ('"' | '\'')) => (j + 1..chars.len()).find(|k| chars[*k].1 == q).map(|end| (byte(j + 1), byte(end), end + 1)),
            Some(_) => {
                let end = (j..chars.len()).find(|k| chars[*k].1.is_whitespace() || matches!(chars[*k].1, '"' | '\'' | '>')).unwrap_or(chars.len());
                (end > j).then(|| (byte(j), byte(end), end))
            }
            None => None,
        };
        if let Some((from, to, next)) = value {
            out.push((name, decode(&src[from..to])));
            i = next;
        }
    }
    out
}

fn attribute<'a>(list: &'a [(String, String)], name: &str) -> Option<&'a str> {
    list.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
}

fn seconds(value: Option<&str>) -> Option<i64> {
    let text = value?.trim_start();
    let digits: String = text.strip_prefix('+').unwrap_or(text).chars().take_while(char::is_ascii_digit).collect();
    let n: i64 = digits.parse().ok().filter(|n: &i64| *n > 0 && *n < 40_000_000_000)?;
    Some(n * 1000)
}

fn strip_comments(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(at) = rest.find("<!--") {
        out.push_str(&rest[..at]);
        rest = rest[at + 4..].find("-->").map_or("", |end| &rest[at + 4 + end + 3..]);
    }
    out.push_str(rest);
    out
}

fn strip_elements(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut from = 0;
    let mut search = 0;
    while let Some(found) = ["<script", "<style"].iter().filter_map(|t| lower[search..].find(t).map(|i| (i + search, *t))).min() {
        let (at, tag) = found;
        let after = lower[at + tag.len()..].chars().next();
        if after.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_') {
            search = at + tag.len();
            continue;
        }
        out.push_str(&html[from..at]);
        let closing = format!("</{}", &tag[1..]);
        let mut end = html.len();
        let mut probe = at + tag.len();
        while let Some(i) = lower[probe..].find(&closing) {
            let close = probe + i + closing.len();
            let gt = lower[close..].trim_start_matches(|c: char| c.is_whitespace());
            if gt.starts_with('>') {
                end = lower.len() - gt.len() + 1;
                break;
            }
            probe = close;
        }
        from = end;
        search = end;
    }
    out.push_str(&html[from.min(html.len())..]);
    out
}

#[derive(Debug)]
enum Token<'a> {
    Tag { closing: bool, name: String, attrs: &'a str },
    Text(&'a str),
    Other,
}

struct Tokens<'a> {
    html: &'a str,
    at: usize,
    no_double: bool,
    no_single: bool,
    no_close: bool,
}

impl<'a> Tokens<'a> {
    fn tag(&mut self) -> Option<(Token<'a>, usize)> {
        let rest = &self.html[self.at..];
        let bytes = rest.as_bytes();
        let mut i = 1;
        let closing = bytes.get(i) == Some(&b'/');
        if closing {
            i += 1;
        }
        let name_start = i;
        if !bytes.get(i).is_some_and(u8::is_ascii_alphabetic) {
            return None;
        }
        while bytes.get(i).is_some_and(u8::is_ascii_alphanumeric) {
            i += 1;
        }
        let name = rest[name_start..i].to_ascii_lowercase();
        let attrs_start = i;
        loop {
            match *bytes.get(i)? {
                b'>' => return Some((Token::Tag { closing, name, attrs: &rest[attrs_start..i] }, i + 1)),
                b'<' => return None,
                q @ (b'"' | b'\'') => {
                    let skip = if q == b'"' { self.no_double } else { self.no_single };
                    let end = if skip { None } else { rest[i + 1..].find(q as char) };
                    match end {
                        Some(e) => i += e + 2,
                        None => {
                            if q == b'"' {
                                self.no_double = true;
                            } else {
                                self.no_single = true;
                            }
                            return None;
                        }
                    }
                }
                _ => i += 1,
            }
        }
    }
}

impl<'a> Iterator for Tokens<'a> {
    type Item = Token<'a>;

    fn next(&mut self) -> Option<Token<'a>> {
        if self.at >= self.html.len() {
            return None;
        }
        let rest = &self.html[self.at..];
        if !rest.starts_with('<') {
            let end = rest.find('<').unwrap_or(rest.len());
            self.at += end;
            return Some(Token::Text(&rest[..end]));
        }
        if let Some((token, len)) = self.tag() {
            self.at += len;
            return Some(token);
        }
        if rest[1..].starts_with(['!', '?']) && !self.no_close {
            match rest.find('>') {
                Some(end) => {
                    self.at += end + 1;
                    return Some(Token::Other);
                }
                None => self.no_close = true,
            }
        }
        self.at += 1;
        Some(Token::Other)
    }
}

enum Entry {
    Folder { title: String, added_at: Option<i64>, list: usize },
    Bookmark { title: String, url: String, added_at: Option<i64> },
}

fn build(lists: &mut [Vec<Entry>], index: usize) -> Vec<Node> {
    std::mem::take(&mut lists[index])
        .into_iter()
        .map(|entry| match entry {
            Entry::Folder { title, added_at, list } => Node::Folder { title, added_at, children: build(lists, list) },
            Entry::Bookmark { title, url, added_at } => Node::Bookmark { title, url, added_at },
        })
        .collect()
}

struct Open {
    heading: bool,
    attrs: Vec<(String, String)>,
    text: String,
}

fn has_tag(lower: &str, name: &str) -> bool {
    let open = format!("<{name}");
    lower.match_indices(&open).any(|(i, _)| lower[i + open.len()..].starts_with(|c: char| c.is_whitespace() || c == '>'))
}

pub fn parse_netscape(input: &[u8]) -> Result<Parsed, InvalidFile> {
    if input.len() > MAX_BYTES || input.contains(&0) {
        return Err(InvalidFile);
    }
    let text = String::from_utf8_lossy(input);
    let html = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let lower = html.to_ascii_lowercase();
    let doctype = lower.find("<!doctype").is_some_and(|i| lower[i + 9..].trim_start().starts_with("netscape-bookmark-file-1") && lower[i + 9..].starts_with(char::is_whitespace));
    if !doctype && !(has_tag(&lower, "dl") && has_tag(&lower, "dt")) {
        return Err(InvalidFile);
    }
    let html = strip_elements(&strip_comments(html));

    let mut lists: Vec<Vec<Entry>> = vec![Vec::new()];
    let mut stack: Vec<(usize, usize)> = vec![(0, 0)];
    let mut pending: Option<(usize, usize)> = None;
    let mut open: Option<Open> = None;
    let mut invalid = 0;

    let finish = |open: &mut Option<Open>, lists: &mut Vec<Vec<Entry>>, stack: &[(usize, usize)], pending: &mut Option<(usize, usize)>, invalid: &mut usize| {
        let Some(done) = open.take() else { return };
        let title = decode(&done.text).split_whitespace().collect::<Vec<_>>().join(" ");
        let top = *stack.last().unwrap_or(&(0, 0));
        let added_at = seconds(attribute(&done.attrs, "add_date"));
        if done.heading {
            if !title.is_empty() && top.1 < MAX_FOLDER_DEPTH {
                lists.push(Vec::new());
                let list = lists.len() - 1;
                lists[top.0].push(Entry::Folder { title, added_at, list });
                *pending = Some((list, top.1 + 1));
            } else {
                *pending = Some(top);
            }
        } else {
            let href = attribute(&done.attrs, "href").map(str::trim).unwrap_or("");
            if is_bookmarkable(href) && url::Url::parse(href).is_ok() {
                let title = if title.is_empty() { href.to_string() } else { title };
                lists[top.0].push(Entry::Bookmark { title, url: href.to_string(), added_at });
            } else {
                *invalid += 1;
            }
        }
    };

    let tokens = Tokens { html: &html, at: 0, no_double: false, no_single: false, no_close: false };
    for token in tokens {
        match token {
            Token::Text(t) => {
                if let Some(o) = open.as_mut() {
                    o.text.push_str(t);
                }
            }
            Token::Other => {}
            Token::Tag { closing, name, attrs } => {
                let ends = open.as_ref().is_some_and(|o| {
                    let kind = if o.heading { "h3" } else { "a" };
                    if closing { name == kind || name == "dl" } else { ["dt", "dl", "dd", "h3", "a"].contains(&name.as_str()) }
                });
                if ends {
                    finish(&mut open, &mut lists, &stack, &mut pending, &mut invalid);
                }
                if closing {
                    if name == "dl" && stack.len() > 1 {
                        stack.pop();
                    }
                    continue;
                }
                if name == "dt" || name == "a" {
                    pending = None;
                }
                if name == "dl" {
                    let top = *stack.last().unwrap_or(&(0, 0));
                    stack.push(pending.take().unwrap_or(top));
                } else if name == "h3" || name == "a" {
                    open = Some(Open { heading: name == "h3", attrs: attributes(attrs), text: String::new() });
                }
            }
        }
    }
    finish(&mut open, &mut lists, &stack, &mut pending, &mut invalid);
    Ok(Parsed { items: build(&mut lists, 0), invalid })
}

fn date_attr(value: Option<i64>) -> String {
    value.map_or(String::new(), |ms| format!(" ADD_DATE=\"{}\"", ms.div_euclid(1000)))
}

fn render(nodes: &[Value], pad: &str, out: &mut String) {
    for n in nodes {
        let title = escape_html(n["title"].as_str().unwrap_or(""));
        let date = date_attr(n["addedAt"].as_i64());
        if n["type"] == "folder" {
            out.push_str(&format!("{pad}<DT><H3{date}>{title}</H3>\n{pad}<DL><p>\n"));
            render(n["children"].as_array().map_or(&[], Vec::as_slice), &format!("{pad}    "), out);
            out.push_str(&format!("{pad}</DL><p>\n"));
        } else {
            let url = escape_html(n["url"].as_str().unwrap_or(""));
            out.push_str(&format!("{pad}<DT><A HREF=\"{url}\"{date}>{title}</A>\n"));
        }
    }
}

pub fn to_netscape(tree: &[Value]) -> String {
    let mut body = String::new();
    render(tree, "    ", &mut body);
    format!("<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<!-- This is an automatically generated file. It will be read and overwritten. DO NOT EDIT! -->\n<META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n{body}</DL><p>\n")
}

pub fn import_file(bookmarks: &Bookmarks, path: &Path) -> Value {
    let parsed = std::fs::metadata(path)
        .ok()
        .filter(|m| m.len() as usize <= MAX_BYTES)
        .and_then(|_| std::fs::read(path).ok())
        .and_then(|bytes| parse_netscape(&bytes).ok());
    let Some(parsed) = parsed else { return json!({"status": "invalid"}) };
    match bookmarks.import_tree(&parsed.items) {
        Ok(r) => json!({"status": "ok", "added": r.added, "duplicates": r.duplicates, "skipped": r.skipped}),
        Err(_) => json!({"status": "error"}),
    }
}

pub fn export_file(bookmarks: &Bookmarks, path: &Path) -> Value {
    match std::fs::write(path, to_netscape(&bookmarks.tree())) {
        Ok(()) => json!({"status": "ok"}),
        Err(_) => json!({"status": "error"}),
    }
}

#[cfg(feature = "e2e")]
fn scripted(kind: &str) -> Option<PathBuf> {
    let file = std::env::var_os("GUPPY_E2E_DIALOG_FILE")?;
    let answers: Value = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
    answers[kind].as_str().map(PathBuf::from)
}

pub fn pick(app: &AppHandle, window: u64, lang: &str, title: &str, filter: &str, extension: &str, save_as: Option<&str>) -> Option<PathBuf> {
    #[cfg(feature = "e2e")]
    if std::env::var_os("GUPPY_E2E_DIALOG_FILE").is_some() {
        return scripted(if save_as.is_some() { "save" } else { "open" });
    }
    let title = i18n::translate(lang, title, &[]);
    let filter = i18n::translate(lang, filter, &[]);
    let extensions: &[&str] = if extension == "html" { &["html", "htm"] } else { std::slice::from_ref(&extension) };
    let mut dialog = app.dialog().file().set_title(title).add_filter(filter, extensions);
    if let Some(window) = tauri::Manager::get_window(app, &crate::labels::win(window)) {
        dialog = dialog.set_parent(&window);
    }
    let picked = match save_as {
        Some(name) => dialog.set_file_name(name).blocking_save_file(),
        None => dialog.blocking_pick_file(),
    };
    picked.and_then(|p| p.into_path().ok())
}

fn choose(app: &AppHandle, window: u64, lang: &str, save: bool) -> Option<PathBuf> {
    pick(app, window, lang, if save { "bookmarks.export" } else { "bookmarks.import" }, "bookmarks.fileFilter", "html", save.then_some("bookmarks.html"))
}

pub fn import(app: &AppHandle, window: u64, bookmarks: &Bookmarks, lang: &str) -> Value {
    match choose(app, window, lang, false) {
        Some(path) => import_file(bookmarks, &path),
        None => json!({"status": "canceled"}),
    }
}

pub fn export(app: &AppHandle, window: u64, bookmarks: &Bookmarks, lang: &str) -> Value {
    match choose(app, window, lang, true) {
        Some(path) => export_file(bookmarks, &path),
        None => json!({"status": "canceled"}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bookmarks::ImportResult;
    use crate::storage::testutil::tmp;
    use crate::storage::JsonStore;

    fn fixture(name: &str) -> Vec<u8> {
        std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures").join(name)).unwrap()
    }

    fn make() -> Bookmarks {
        Bookmarks::new(JsonStore::new(tmp().join("bookmarks.json"), json!([])))
    }

    fn shape(nodes: &[Node]) -> Value {
        Value::Array(
            nodes
                .iter()
                .map(|n| match n {
                    Node::Folder { title, children, .. } => json!([title, shape(children)]),
                    Node::Bookmark { title, url, .. } => json!([title, url]),
                })
                .collect(),
        )
    }

    fn tree_shape(nodes: &[Value]) -> Value {
        Value::Array(
            nodes
                .iter()
                .map(|n| match n.get("children") {
                    Some(c) => json!([n["title"], tree_shape(c.as_array().unwrap())]),
                    None => json!([n["title"], n["url"]]),
                })
                .collect(),
        )
    }

    fn parse(html: &str) -> Parsed {
        parse_netscape(html.as_bytes()).unwrap()
    }

    fn bm(title: &str, url: &str) -> Node {
        Node::Bookmark { title: title.into(), url: url.into(), added_at: None }
    }

    fn folder(title: &str, children: Vec<Node>) -> Node {
        Node::Folder { title: title.into(), added_at: None, children }
    }

    fn counts(added: usize, duplicates: usize, skipped: usize) -> ImportResult {
        ImportResult { added, duplicates, skipped }
    }

    #[test]
    fn chrome_fixture_keeps_the_tree_decodes_entities_and_drops_javascript_links() {
        let parsed = parse_netscape(&fixture("bookmarks-netscape.html")).unwrap();
        assert_eq!(parsed.invalid, 1);
        assert_eq!(
            shape(&parsed.items),
            json!([
                ["Bookmarks bar", [["Alpha & Omega", "https://alpha.test/"], ["News", [["Caf\u{e9} du jour \u{2013} \u{1f41f}", "https://news.test/?a=1&b=2"]]]]],
                ["Other bookmarks", [["Plain", "http://plain.test/path"]]]
            ])
        );
        let Node::Folder { children, .. } = &parsed.items[0] else { panic!() };
        assert!(matches!(&children[0], Node::Bookmark { added_at: Some(1_700_000_001_000), .. }));
    }

    #[test]
    fn firefox_fixture_ignores_descriptions_and_tolerates_a_missing_closing_list() {
        let parsed = parse_netscape(&fixture("bookmarks-firefox.html")).unwrap();
        assert_eq!(parsed.invalid, 0);
        assert_eq!(
            shape(&parsed.items),
            json!([
                ["Mozilla Firefox", [["Help and Tips", "https://help.test/"], ["About us", "https://about.test/"]]],
                ["Bookmarks Toolbar", [["Toolbar link", "https://toolbar.test/"]]]
            ])
        );
    }

    #[test]
    fn lower_case_missing_paragraphs_and_closers_unquoted_attributes() {
        let parsed = parse("<!doctype netscape-bookmark-file-1><dl><dt><h3>F</h3><dl><dt><a href=https://a.test/ add_date=5>A<dt><a href=\"https://b.test/\">B</a></dl></dl></dl></dl><dt><a href=\"https://c.test/\">C</a>");
        assert_eq!(shape(&parsed.items), json!([["F", [["A", "https://a.test/"], ["B", "https://b.test/"]]], ["C", "https://c.test/"]]));
        let Node::Folder { children, .. } = &parsed.items[0] else { panic!() };
        assert!(matches!(&children[0], Node::Bookmark { added_at: Some(5000), .. }));
    }

    #[test]
    fn entities_are_decoded_once_and_unknown_ones_are_kept() {
        let parsed = parse("<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF=\"https://a.test/?x=1&amp;y=2\">&lt;b&gt; &quot;q&quot; &#233;&#xE9; &amp;lt; &bogus; &#0; &#99999999;</A></DL>");
        assert_eq!(shape(&parsed.items), json!([["<b> \"q\" \u{e9}\u{e9} &lt; &bogus; &#0; &#99999999;", "https://a.test/?x=1&y=2"]]));
    }

    #[test]
    fn empty_title_falls_back_to_the_url_and_inner_markup_is_dropped() {
        let parsed = parse("<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF=\"https://a.test/\"></A><DT><A HREF=\"https://b.test/\"><b>Bold</b> <i>title</i></A></DL>");
        assert_eq!(shape(&parsed.items), json!([["https://a.test/", "https://a.test/"], ["Bold title", "https://b.test/"]]));
    }

    #[test]
    fn hostile_input_never_yields_a_bookmark() {
        let parsed = parse(
            "<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><script>var x = '<DT><A HREF=\"https://evil.test/\">x</A>';</script>
            <DT><A HREF=\"javascript:alert(1)\">js</A><DT><A HREF=\"JaVaScRiPt:alert(1)\">js2</A><DT><A HREF=\"data:text/html,<script>1</script>\">d</A>
            <DT><A HREF=\"file:///c:/secret\">f</A><DT><A HREF=\"ftp://a.test/\">ftp</A><DT><A>nohref</A>
            <DT><A HREF=\"https://ok.test/\" onclick=\"alert(1)\">&lt;script&gt;alert(1)&lt;/script&gt;</A></DL>",
        );
        assert_eq!(parsed.invalid, 6);
        assert_eq!(shape(&parsed.items), json!([["<script>alert(1)</script>", "https://ok.test/"]]));
    }

    #[test]
    fn folders_deeper_than_the_store_allows_are_flattened() {
        let opened: String = (1..=7).map(|i| format!("<DT><H3>L{i}</H3><DL>")).collect();
        let html = format!("<!DOCTYPE NETSCAPE-Bookmark-file-1><DL>{opened}<DT><A HREF=\"https://deep.test/\">Deep</A>{}", "</DL>".repeat(8));
        let store = make();
        let result = store.import_tree(&parse(&html).items).unwrap();
        assert_eq!(result, counts(1, 0, 0));
        assert_eq!(store.list()[0].url.as_deref(), Some("https://deep.test/"));
        let mut depth = 1;
        let mut level = store.tree();
        while let Some(children) = level[0].get("children").and_then(Value::as_array).cloned() {
            depth += 1;
            level = children;
        }
        assert!(depth <= 5);
    }

    #[test]
    fn rejects_json_binary_empty_pages_and_oversized_files() {
        for input in [
            b"".to_vec(),
            b"   \n".to_vec(),
            br#"{"roots":{"bookmark_bar":{"children":[]}}}"#.to_vec(),
            vec![0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52],
            fixture("bookmarks-invalid.html"),
            [fixture("bookmarks-netscape.html"), vec![b' '; MAX_BYTES]].concat(),
            [b"<!DOCTYPE NETSCAPE-Bookmark-file-1>".to_vec(), vec![b' '; MAX_BYTES]].concat(),
        ] {
            assert_eq!(parse_netscape(&input), Err(InvalidFile));
        }
    }

    #[test]
    fn an_empty_valid_file_and_a_byte_order_mark_are_accepted() {
        assert_eq!(parse("\u{feff}<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p></DL><p>"), Parsed { items: vec![], invalid: 0 });
    }

    #[test]
    fn pathological_input_is_parsed_in_linear_time() {
        let started = std::time::Instant::now();
        let html = format!("<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT>{}{}{}{}", "<a ".repeat(1_000_000), "<a '".repeat(100_000), "<!".repeat(500_000), "<a \"".repeat(100_000));
        parse_netscape(html.as_bytes()).unwrap();
        assert!(started.elapsed().as_secs() < 5);
    }

    #[test]
    fn export_is_valid_and_escaped() {
        let store = make();
        store.toggle("https://a.test/?x=1&y=\"2\"", Some("<b>Tom & \"Jerry\"</b>")).unwrap();
        store.add_folder("Dad's <stuff>", None).unwrap();
        let html = to_netscape(&store.tree());
        assert!(html.starts_with("<!DOCTYPE NETSCAPE-Bookmark-file-1>\n"));
        assert!(html.contains("charset=UTF-8") && html.contains("<DL><p>"));
        assert!(html.contains("<DT><A HREF=\"https://a.test/?x=1&amp;y=&quot;2&quot;\" ADD_DATE=\""));
        assert!(html.contains("&lt;b&gt;Tom &amp; &quot;Jerry&quot;&lt;/b&gt;</A>"));
        assert!(html.contains("Dad&#39;s &lt;stuff&gt;</H3>"));
        assert!(!html.contains("<b>Tom"));
    }

    #[test]
    fn export_then_import_gives_the_same_tree() {
        let a = make();
        a.toggle("https://root.test/", Some("Root & co")).unwrap();
        let f = a.add_folder("Caf\u{e9} \u{1f41f}", None).unwrap();
        let g = a.add_folder("Sub", Some(&f.id)).unwrap();
        a.add_folder("Empty", None).unwrap();
        a.import_tree(&[Node::Bookmark { title: "In f".into(), url: "https://f.test/".into(), added_at: Some(1_700_000_123_456) }]).unwrap();
        let moved = a.list().into_iter().find(|b| b.url.as_deref() == Some("https://f.test/")).unwrap();
        a.move_item(&moved.id, Some(&g.id), Some(0)).unwrap();
        let b = make();
        let parsed = parse_netscape(to_netscape(&a.tree()).as_bytes()).unwrap();
        assert_eq!(parsed.invalid, 0);
        assert_eq!(b.import_tree(&parsed.items).unwrap().added, 2);
        assert_eq!(tree_shape(&b.tree()), tree_shape(&a.tree()));
        let seconds = |tree: Vec<Value>| tree.iter().map(|n| n["addedAt"].as_i64().unwrap() / 1000).collect::<Vec<_>>();
        assert_eq!(seconds(b.tree()), seconds(a.tree()));
    }

    #[test]
    fn import_merges_folders_and_skips_urls_already_in_the_same_folder() {
        let store = make();
        let work = store.add_folder("Work", None).unwrap();
        let tree = || vec![folder("Work", vec![bm("X", "https://x.test/"), folder("New", vec![bm("Y", "https://y.test/")])])];
        assert_eq!(store.import_tree(&tree()).unwrap(), counts(2, 0, 0));
        assert_eq!(store.tree().len(), 1);
        assert_eq!(store.tree()[0]["id"], work.id.as_str());
        let mut again = tree();
        again.push(bm("X at root", "https://x.test/"));
        assert_eq!(store.import_tree(&again).unwrap(), counts(1, 2, 0));
        assert_eq!(tree_shape(&store.tree()), json!([["Work", [["X", "https://x.test/"], ["New", [["Y", "https://y.test/"]]]]], ["X at root", "https://x.test/"]]));
    }

    #[test]
    fn the_same_url_twice_is_one_duplicate_and_two_folders_may_hold_it() {
        let store = make();
        let result = store.import_tree(&[bm("A", "https://a.test/"), bm("A", "https://a.test/"), folder("F", vec![bm("A", "https://a.test/")])]).unwrap();
        assert_eq!(result, counts(2, 1, 0));
    }

    #[test]
    fn unsafe_urls_and_untitled_folders_change_nothing_and_do_not_notify() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        let store = make();
        let calls = Arc::new(AtomicUsize::new(0));
        let seen = calls.clone();
        store.on_change(move || {
            seen.fetch_add(1, Ordering::SeqCst);
        });
        assert_eq!(store.import_tree(&[bm("js", "javascript:alert(1)"), folder("  ", vec![])]).unwrap(), counts(0, 0, 2));
        assert_eq!(calls.load(Ordering::SeqCst), 0);
        store.import_tree(&[bm("A", "https://a.test/")]).unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(store.import_tree(&[bm("A", "https://a.test/")]).unwrap(), counts(0, 1, 0));
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn an_empty_folder_is_created_and_the_item_limit_is_respected() {
        let store = make();
        store.import_tree(&[folder("Empty", vec![])]).unwrap();
        assert_eq!(tree_shape(&store.tree()), json!([["Empty", []]]));
        let many: Vec<Node> = (0..5100).map(|i| bm(&format!("n{i}"), &format!("https://a.test/{i}"))).collect();
        assert_eq!(store.import_tree(&many).unwrap(), counts(4999, 0, 101));
        assert_eq!(store.list().len(), 4999);
    }

    #[test]
    fn importing_the_fixture_twice_makes_every_link_a_duplicate() {
        let store = make();
        let items = parse_netscape(&fixture("bookmarks-netscape.html")).unwrap().items;
        assert_eq!(store.import_tree(&items).unwrap(), counts(3, 0, 0));
        assert_eq!(store.import_tree(&items).unwrap(), counts(0, 3, 0));
    }

    #[test]
    fn file_import_reports_invalid_and_missing_files_and_writes_nothing() {
        let store = make();
        let dir = tmp();
        let invalid = dir.join("invalid.html");
        std::fs::write(&invalid, fixture("bookmarks-invalid.html")).unwrap();
        assert_eq!(import_file(&store, &invalid), json!({"status": "invalid"}));
        assert_eq!(import_file(&store, &dir.join("missing.html")), json!({"status": "invalid"}));
        assert!(store.tree().is_empty());
        let good = dir.join("good.html");
        std::fs::write(&good, fixture("bookmarks-netscape.html")).unwrap();
        assert_eq!(import_file(&store, &good), json!({"status": "ok", "added": 3, "duplicates": 0, "skipped": 0}));
        assert_eq!(import_file(&store, &good)["duplicates"], 3);
    }

    #[test]
    fn file_export_writes_the_tree_and_reports_unwritable_paths() {
        let store = make();
        store.toggle("https://a.test/", Some("A")).unwrap();
        let dir = tmp();
        let file = dir.join("out.html");
        assert_eq!(export_file(&store, &file), json!({"status": "ok"}));
        assert!(std::fs::read_to_string(&file).unwrap().starts_with("<!DOCTYPE NETSCAPE-Bookmark-file-1>"));
        assert_eq!(export_file(&store, &dir.join("no-such-dir").join("x.html")), json!({"status": "error"}));
    }
}
