// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const MAX_INPUT: usize = 4 << 20;
const MAX_OUTPUT: usize = 1 << 20;
const MAX_DEPTH: usize = 64;
const MAX_SPAN: usize = 20;
const VOID: &[&str] = &["br", "hr", "img", "meta", "link", "input", "wbr", "col", "source"];
const SKIPPED: &[&str] = &["script", "style", "head", "title", "template", "noscript", "svg", "math"];
const BLOCKS: &[&str] = &[
    "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "dl", "dt", "dd",
    "figure", "figcaption", "hr", "div", "section", "article", "main", "header", "footer", "aside", "nav", "details", "summary", "address", "form", "fieldset", "body",
    "html", "center",
];

enum Node {
    Text(String),
    Element(Element),
}

struct Element {
    name: String,
    attrs: Vec<(String, String)>,
    kids: Vec<Node>,
}

impl Element {
    fn new(name: &str) -> Self {
        Element { name: name.to_string(), attrs: vec![], kids: vec![] }
    }

    fn attr(&self, key: &str) -> Option<&str> {
        self.attrs.iter().find(|(name, _)| name == key).map(|(_, value)| value.as_str())
    }
}

enum Tag {
    Open(Element, bool),
    Close(String),
    Skip,
}

fn entity(name: &str) -> Option<char> {
    match name {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "nbsp" => Some(' '),
        _ => {
            let number = name.strip_prefix('#')?;
            let code = match number.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => number.parse().ok()?,
            };
            char::from_u32(code).filter(|c| *c != '\0')
        }
    }
}

fn decode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let tail = &rest[at..];
        match tail.find(';').filter(|end| *end <= 10).and_then(|end| entity(&tail[1..end]).map(|c| (c, end))) {
            Some((c, end)) => {
                out.push(c);
                rest = &tail[end + 1..];
            }
            None => {
                out.push('&');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn read_tag(html: &str, start: usize) -> Option<(usize, Tag)> {
    let bytes = html.as_bytes();
    let rest = &html[start..];
    if rest.starts_with("<!--") {
        let end = rest[4..].find("-->").map_or(html.len(), |e| start + 4 + e + 3);
        return Some((end, Tag::Skip));
    }
    let next = *bytes.get(start + 1)?;
    if next == b'!' || next == b'?' {
        let end = rest.find('>').map_or(html.len(), |e| start + e + 1);
        return Some((end, Tag::Skip));
    }
    let closing = next == b'/';
    let mut at = start + if closing { 2 } else { 1 };
    if !bytes.get(at)?.is_ascii_alphabetic() {
        return None;
    }
    let name_start = at;
    while at < bytes.len() && !bytes[at].is_ascii_whitespace() && bytes[at] != b'/' && bytes[at] != b'>' {
        at += 1;
    }
    let name = html[name_start..at].to_ascii_lowercase();
    let mut element = Element::new(&name);
    let mut self_closing = false;
    loop {
        while at < bytes.len() && (bytes[at].is_ascii_whitespace() || bytes[at] == b'/') {
            self_closing = bytes[at] == b'/';
            at += 1;
        }
        let current = *bytes.get(at)?;
        if current == b'>' {
            at += 1;
            break;
        }
        self_closing = false;
        let key_start = at;
        while at < bytes.len() && !bytes[at].is_ascii_whitespace() && !matches!(bytes[at], b'=' | b'>' | b'/') {
            at += 1;
        }
        let key = html[key_start..at].to_ascii_lowercase();
        while at < bytes.len() && bytes[at].is_ascii_whitespace() {
            at += 1;
        }
        let mut value = String::new();
        if bytes.get(at) == Some(&b'=') {
            at += 1;
            while at < bytes.len() && bytes[at].is_ascii_whitespace() {
                at += 1;
            }
            let quote = *bytes.get(at)?;
            if quote == b'"' || quote == b'\'' {
                let begin = at + 1;
                let end = begin + html[begin..].find(quote as char)?;
                value = decode(&html[begin..end]);
                at = end + 1;
            } else {
                let begin = at;
                while at < bytes.len() && !bytes[at].is_ascii_whitespace() && bytes[at] != b'>' {
                    at += 1;
                }
                value = decode(&html[begin..at]);
            }
        }
        if !key.is_empty() {
            element.attrs.push((key, value));
        }
    }
    Some((at, if closing { Tag::Close(name) } else { Tag::Open(element, self_closing) }))
}

fn parse(html: &str) -> Vec<Node> {
    let mut cut = html.len().min(MAX_INPUT);
    while !html.is_char_boundary(cut) {
        cut -= 1;
    }
    let html = &html[..cut];
    let mut stack = vec![Element::new("")];
    let (mut at, mut text_from) = (0, 0);
    let add = |stack: &mut Vec<Element>, node: Node| {
        if let Some(top) = stack.last_mut() {
            top.kids.push(node);
        }
    };
    while at < html.len() {
        let Some(offset) = html[at..].find('<') else { break };
        at += offset;
        let Some((end, tag)) = read_tag(html, at) else {
            at += 1;
            continue;
        };
        if at > text_from {
            add(&mut stack, Node::Text(decode(&html[text_from..at])));
        }
        match tag {
            Tag::Skip => {}
            Tag::Open(element, self_closing) => {
                if VOID.contains(&element.name.as_str()) || self_closing {
                    add(&mut stack, Node::Element(element));
                } else if stack.len() < MAX_DEPTH {
                    stack.push(element);
                }
            }
            Tag::Close(name) => {
                if let Some(index) = stack.iter().rposition(|e| e.name == name).filter(|i| *i > 0) {
                    while stack.len() > index {
                        let done = stack.pop().unwrap_or_else(|| Element::new(""));
                        add(&mut stack, Node::Element(done));
                    }
                }
            }
        }
        at = end;
        text_from = end;
    }
    if text_from < html.len() {
        add(&mut stack, Node::Text(decode(&html[text_from..])));
    }
    while stack.len() > 1 {
        let done = stack.pop().unwrap_or_else(|| Element::new(""));
        add(&mut stack, Node::Element(done));
    }
    stack.pop().map(|root| root.kids).unwrap_or_default()
}

pub(super) fn escape(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let word = |index: Option<usize>| index.and_then(|i| chars.get(i)).is_some_and(|c| c.is_alphanumeric());
    let mut out = String::with_capacity(text.len());
    for (i, &c) in chars.iter().enumerate() {
        match c {
            '\\' | '`' | '*' | '[' | ']' | '<' | '>' => {
                out.push('\\');
                out.push(c);
            }
            '_' if word(i.checked_sub(1)) && word(Some(i + 1)) => out.push('_'),
            '_' => out.push_str("\\_"),
            _ => out.push(c),
        }
    }
    out
}

fn collapse(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut pending = false;
    for c in text.chars() {
        if c.is_whitespace() {
            pending = true;
        } else {
            if pending {
                out.push(' ');
                pending = false;
            }
            out.push(c);
        }
    }
    if pending {
        out.push(' ');
    }
    out
}

fn push_spaced(out: &mut String, piece: &str) {
    let skip = piece.starts_with(' ') && (out.ends_with(' ') || out.ends_with('\n'));
    out.push_str(if skip { &piece[1..] } else { piece });
}

fn max_run(text: &str, mark: char) -> usize {
    let (mut best, mut run) = (0, 0);
    for c in text.chars() {
        run = if c == mark { run + 1 } else { 0 };
        best = best.max(run);
    }
    best
}

fn raw(nodes: &[Node]) -> String {
    let mut out = String::new();
    for node in nodes {
        match node {
            Node::Text(text) => out.push_str(text),
            Node::Element(el) if el.name == "br" => out.push('\n'),
            Node::Element(el) if SKIPPED.contains(&el.name.as_str()) => {}
            Node::Element(el) => out.push_str(&raw(&el.kids)),
        }
    }
    out
}

fn code_span(text: &str) -> String {
    let text = text.replace('\n', " ");
    if text.is_empty() {
        return String::new();
    }
    let fence = "`".repeat(max_run(&text, '`') + 1);
    let pad = if text.starts_with(['`', ' ']) || text.ends_with(['`', ' ']) { " " } else { "" };
    format!("{fence}{pad}{text}{pad}{fence}")
}

fn safe_link(address: &str) -> Option<String> {
    let address = address.trim();
    let lower = address.to_ascii_lowercase();
    let allowed = ["http://", "https://", "mailto:"].iter().any(|scheme| lower.starts_with(scheme));
    allowed.then(|| address.replace(' ', "%20").replace('(', "%28").replace(')', "%29").replace('<', "%3C").replace('>', "%3E"))
}

fn safe_image(address: &str) -> Option<String> {
    let lower = address.trim().to_ascii_lowercase();
    (lower.starts_with("http://") || lower.starts_with("https://")).then(|| safe_link(address)).flatten()
}

fn wrap(out: &mut String, inner: &str, build: impl Fn(&str) -> String) {
    let core = inner.trim();
    if core.is_empty() {
        push_spaced(out, if inner.is_empty() { "" } else { " " });
        return;
    }
    if inner.starts_with(' ') {
        push_spaced(out, " ");
    }
    out.push_str(&build(core));
    if inner.ends_with(' ') {
        out.push(' ');
    }
}

fn inline_element(el: &Element, out: &mut String) {
    let name = el.name.as_str();
    match name {
        _ if SKIPPED.contains(&name) => {}
        "br" => {
            while out.ends_with(' ') {
                out.pop();
            }
            out.push_str("  \n");
        }
        "img" => {
            let alt = escape(&collapse(el.attr("alt").unwrap_or_default())).trim().to_string();
            match el.attr("src").and_then(safe_image) {
                Some(src) => out.push_str(&format!("![{alt}]({src})")),
                None => push_spaced(out, &alt),
            }
        }
        "a" => {
            let inner = inline(&el.kids);
            match el.attr("href").and_then(safe_link) {
                Some(href) => wrap(out, &inner, |core| format!("[{core}]({href})")),
                None => push_spaced(out, &inner),
            }
        }
        "em" | "i" => wrap(out, &inline(&el.kids), |core| format!("*{core}*")),
        "strong" | "b" => wrap(out, &inline(&el.kids), |core| format!("**{core}**")),
        "s" | "strike" | "del" => wrap(out, &inline(&el.kids), |core| format!("~~{core}~~")),
        "code" | "kbd" | "samp" | "tt" => out.push_str(&code_span(&raw(&el.kids))),
        _ if BLOCKS.contains(&name) => {
            push_spaced(out, &inline(&el.kids));
            if !out.is_empty() && !out.ends_with(' ') && !out.ends_with('\n') {
                out.push(' ');
            }
        }
        _ => push_spaced(out, &inline(&el.kids)),
    }
}

fn inline(nodes: &[Node]) -> String {
    let mut out = String::new();
    for node in nodes {
        match node {
            Node::Text(text) => push_spaced(&mut out, &escape(&collapse(text))),
            Node::Element(el) => inline_element(el, &mut out),
        }
    }
    out
}

fn guard_line(line: &str) -> String {
    let text = line.trim_start();
    let digits = text.chars().take_while(char::is_ascii_digit).count();
    let after = &text[digits..];
    if text.starts_with(['#', '+', '-', '=']) {
        format!("\\{text}")
    } else if digits > 0 && after.starts_with(['.', ')']) {
        format!("{}\\{}", &text[..digits], after)
    } else {
        line.to_string()
    }
}

fn paragraph(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.split('\n').map(guard_line).collect::<Vec<_>>().join("\n"))
}

fn single_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn looks_like_list(block: &str) -> bool {
    let first = block.lines().next().unwrap_or_default();
    let digits = first.chars().take_while(char::is_ascii_digit).count();
    first.starts_with("- ") || (digits > 0 && first[digits..].starts_with(". "))
}

fn indent(text: &str, first: &str, rest: &str) -> String {
    text.split('\n')
        .enumerate()
        .map(|(i, line)| {
            let prefix = if i == 0 { first } else { rest };
            if line.is_empty() { prefix.trim_end().to_string() } else { format!("{prefix}{line}") }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn list(el: &Element, out: &mut Vec<String>) {
    let ordered = el.name == "ol";
    let mut number: u32 = el.attr("start").and_then(|s| s.trim().parse().ok()).unwrap_or(1);
    let mut items = vec![];
    for kid in &el.kids {
        let Node::Element(item) = kid else { continue };
        if item.name != "li" {
            continue;
        }
        let body = blocks(&item.kids);
        if body.is_empty() {
            continue;
        }
        let marker = if ordered { format!("{number}. ") } else { "- ".to_string() };
        number = number.saturating_add(1);
        let tight = body[1..].iter().all(|b| looks_like_list(b));
        let text = body.join(if tight { "\n" } else { "\n\n" });
        items.push(indent(&text, &marker, &" ".repeat(marker.len())));
    }
    if !items.is_empty() {
        out.push(items.join("\n"));
    }
}

fn preformatted(el: &Element, out: &mut Vec<String>) {
    let text = raw(&el.kids);
    let text = text.trim_matches('\n');
    if text.trim().is_empty() {
        return;
    }
    let fence = "`".repeat(3.max(max_run(text, '`') + 1));
    out.push(format!("{fence}\n{text}\n{fence}"));
}

fn cell_text(cell: &Element) -> String {
    single_line(&inline(&cell.kids)).replace('|', "\\|")
}

fn fill_spanned(cells: &mut Vec<String>, carry: &mut [usize]) {
    while let Some(left) = carry.get_mut(cells.len()).filter(|left| **left > 0) {
        *left -= 1;
        cells.push(String::new());
    }
}

fn collect_rows(nodes: &[Node], rows: &mut Vec<Vec<String>>, caption: &mut String, carry: &mut Vec<usize>) {
    for node in nodes {
        let Node::Element(el) = node else { continue };
        match el.name.as_str() {
            "thead" | "tbody" | "tfoot" => collect_rows(&el.kids, rows, caption, carry),
            "caption" => *caption = single_line(&inline(&el.kids)),
            "tr" => {
                let mut cells = vec![];
                for kid in &el.kids {
                    let Node::Element(cell) = kid else { continue };
                    if cell.name != "td" && cell.name != "th" {
                        continue;
                    }
                    fill_spanned(&mut cells, carry);
                    let start = cells.len();
                    cells.push(cell_text(cell));
                    let span_of = |name: &str| cell.attr(name).and_then(|s| s.trim().parse::<usize>().ok()).unwrap_or(1).clamp(1, MAX_SPAN);
                    let span = span_of("colspan");
                    cells.extend(std::iter::repeat_n(String::new(), span - 1));
                    let down = span_of("rowspan") - 1;
                    if down > 0 {
                        if carry.len() < start + span {
                            carry.resize(start + span, 0);
                        }
                        carry[start..start + span].fill(down);
                    }
                }
                fill_spanned(&mut cells, carry);
                if !cells.is_empty() {
                    rows.push(cells);
                }
            }
            _ => {}
        }
    }
}

fn table(el: &Element, out: &mut Vec<String>) {
    let (mut rows, mut caption) = (vec![], String::new());
    collect_rows(&el.kids, &mut rows, &mut caption, &mut vec![]);
    let columns = rows.iter().map(Vec::len).max().unwrap_or(0);
    if !caption.is_empty() {
        out.extend(paragraph(&format!("*{caption}*")));
    }
    if columns == 0 {
        return;
    }
    let line = |row: &Vec<String>| {
        let cells = (0..columns).map(|i| row.get(i).map_or("", String::as_str)).collect::<Vec<_>>();
        format!("| {} |", cells.join(" | "))
    };
    let mut lines = vec![line(&rows[0]), format!("|{}", " --- |".repeat(columns))];
    lines.extend(rows[1..].iter().map(line));
    out.push(lines.join("\n"));
}

fn block(el: &Element, out: &mut Vec<String>) {
    let name = el.name.as_str();
    match name {
        _ if SKIPPED.contains(&name) => {}
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
            let level = name[1..].parse::<usize>().unwrap_or(1);
            let text = single_line(&inline(&el.kids));
            if !text.is_empty() {
                out.push(format!("{} {text}", "#".repeat(level)));
            }
        }
        "ul" | "ol" => list(el, out),
        "blockquote" => {
            let inner = blocks(&el.kids).join("\n\n");
            if !inner.is_empty() {
                out.push(indent(&inner, "> ", "> "));
            }
        }
        "pre" => preformatted(el, out),
        "table" => table(el, out),
        "hr" => out.push("---".to_string()),
        "dt" => {
            let text = single_line(&inline(&el.kids));
            if !text.is_empty() {
                out.push(format!("**{text}**"));
            }
        }
        "figcaption" => {
            let text = single_line(&inline(&el.kids));
            if !text.is_empty() {
                out.push(format!("*{text}*"));
            }
        }
        _ => out.extend(blocks(&el.kids)),
    }
}

fn flush(run: &mut String, out: &mut Vec<String>) {
    out.extend(paragraph(run));
    run.clear();
}

fn blocks(nodes: &[Node]) -> Vec<String> {
    let mut out = vec![];
    let mut run = String::new();
    for node in nodes {
        match node {
            Node::Element(el) if BLOCKS.contains(&el.name.as_str()) || SKIPPED.contains(&el.name.as_str()) => {
                flush(&mut run, &mut out);
                block(el, &mut out);
            }
            Node::Text(text) => push_spaced(&mut run, &escape(&collapse(text))),
            Node::Element(el) => inline_element(el, &mut run),
        }
    }
    flush(&mut run, &mut out);
    out
}

pub fn to_markdown(html: &str) -> String {
    to_markdown_capped(html).0
}

pub fn to_markdown_capped(html: &str) -> (String, bool) {
    let mut text = blocks(&parse(html)).join("\n\n");
    let mut cut = html.len() > MAX_INPUT;
    if text.len() > MAX_OUTPUT {
        let mut end = MAX_OUTPUT;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
        cut = true;
    }
    (text.trim().to_string(), cut)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headings_paragraphs_and_inline_marks() {
        let md = to_markdown("<h2>Title <em>here</em></h2><p>One <strong>bold</strong> and <code>x</code>.</p><p>Two</p>");
        assert_eq!(md, "## Title *here*\n\nOne **bold** and `x`.\n\nTwo");
    }

    #[test]
    fn nested_lists_are_indented_and_ordered_lists_count() {
        let md = to_markdown("<ul><li>a<ul><li>b</li><li>c</li></ul></li><li>d</li></ul><ol start=\"3\"><li>x</li><li>y</li></ol>");
        assert_eq!(md, "- a\n  - b\n  - c\n- d\n\n3. x\n4. y");
    }

    #[test]
    fn blockquotes_are_prefixed() {
        assert_eq!(to_markdown("<blockquote><p>a</p><p>b</p></blockquote>"), "> a\n>\n> b");
    }

    #[test]
    fn code_blocks_use_a_fence_longer_than_any_backtick_run() {
        let md = to_markdown("<pre><code>let a = \"```\";\nlet b = 1;\n</code></pre>");
        assert_eq!(md, "````\nlet a = \"```\";\nlet b = 1;\n````");
        assert_eq!(to_markdown("<p><code>a`b</code></p>"), "``a`b``");
    }

    #[test]
    fn tables_become_pipe_tables_with_escaped_pipes() {
        let md = to_markdown("<table><caption>Prices</caption><thead><tr><th>Name</th><th>Cost</th></tr></thead><tbody><tr><td>a|b</td><td colspan=\"2\">1</td></tr></tbody></table>");
        assert_eq!(md, "*Prices*\n\n| Name | Cost |  |\n| --- | --- | --- |\n| a\\|b | 1 |  |");
        assert_eq!(to_markdown("<table><tr><td>x</td><td>y</td></tr></table>"), "| x | y |\n| --- | --- |");
        assert_eq!(to_markdown("<table></table>"), "");
    }

    #[test]
    fn a_row_span_keeps_the_next_cells_in_their_columns() {
        let md = to_markdown("<table><tr><th>A</th><th>B</th></tr><tr><td rowspan=\"2\">1</td><td>2</td></tr><tr><td>3</td></tr></table>");
        assert_eq!(md, "| A | B |\n| --- | --- |\n| 1 | 2 |\n|  | 3 |");
    }

    #[test]
    fn only_web_and_mail_links_survive() {
        assert_eq!(to_markdown("<p><a href=\"https://a.test/x y(1)\">go</a></p>"), "[go](https://a.test/x%20y%281%29)");
        assert_eq!(to_markdown("<p><a href=\"mailto:a@b.test\">mail</a></p>"), "[mail](mailto:a@b.test)");
        assert_eq!(to_markdown("<p><a href=\"javascript:alert(1)\">bad</a></p>"), "bad");
        assert_eq!(to_markdown("<p><a href=\"data:text/html,x\">bad</a> <a href=\"https://a.test\"></a></p>"), "bad");
    }

    #[test]
    fn images_keep_web_sources_and_fall_back_to_their_text() {
        assert_eq!(to_markdown("<p><img src=\"https://a.test/i.png\" alt=\"A [cat]\"></p>"), "![A \\[cat\\]](https://a.test/i.png)");
        assert_eq!(to_markdown("<p>x <img src=\"javascript:1\" alt=\"pic\"></p>"), "x pic");
    }

    #[test]
    fn entities_are_decoded_and_markdown_characters_escaped() {
        assert_eq!(to_markdown("<p>a &amp; b &lt;c&gt; &#65;&#x42; &nbsp;d &unknown; &</p>"), "a & b \\<c\\> AB d &unknown; &");
        assert_eq!(to_markdown("<p>*x* [y] snake_case _lead</p>"), "\\*x\\* \\[y\\] snake_case \\_lead");
        assert_eq!(to_markdown("<p># not a title</p><p>1. not a list</p>"), "\\# not a title\n\n1\\. not a list");
    }

    #[test]
    fn breaks_rules_definitions_and_figures() {
        assert_eq!(to_markdown("<p>a<br>b</p><hr><dl><dt>Term</dt><dd>Meaning</dd></dl>"), "a  \nb\n\n---\n\n**Term**\n\nMeaning");
        assert_eq!(to_markdown("<figure><img src=\"https://a.test/i.png\" alt=\"i\"><figcaption>Cap</figcaption></figure>"), "![i](https://a.test/i.png)\n\n*Cap*");
    }

    #[test]
    fn emphasis_keeps_its_surrounding_spaces_outside_the_marks() {
        assert_eq!(to_markdown("<p>a<strong> b </strong>c</p>"), "a **b** c");
        assert_eq!(to_markdown("<p>a <em> </em>b</p>"), "a b");
    }

    #[test]
    fn scripts_comments_and_stray_markup_are_dropped_without_panic() {
        assert_eq!(to_markdown("<!-- x --><script>alert(1)</script><p>ok</p></div></b><p"), "ok\n\n\\<p");
        assert_eq!(to_markdown("<div><p>unclosed <b>bold"), "unclosed **bold**");
        assert_eq!(to_markdown("1 < 2 and 3 > 2"), "1 \\< 2 and 3 \\> 2");
    }

    #[test]
    fn empty_input_gives_an_empty_string() {
        assert_eq!(to_markdown(""), "");
        assert_eq!(to_markdown("   <p> </p> <ul></ul>"), "");
    }

    #[test]
    fn deep_and_huge_inputs_are_bounded() {
        let deep = "<div>".repeat(5000) + "text";
        assert_eq!(to_markdown(&deep), "text");
        let huge = format!("<p>{}</p>", "\u{e9}".repeat(2 << 20));
        assert!(to_markdown(&huge).len() <= MAX_OUTPUT);
        assert!(to_markdown_capped(&huge).1, "the cut is reported");
        assert!(!to_markdown_capped("<p>short</p>").1);
    }
}
