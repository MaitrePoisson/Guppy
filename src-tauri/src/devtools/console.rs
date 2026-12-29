// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::model::{truncate, Ring, CONSOLE_CAP, MAX_TEXT, MAX_URL};
use serde::Serialize;
use serde_json::Value;

pub const MAX_EVAL: usize = 10_000;
const PREVIEW_VALUE: usize = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Log,
    Info,
    Warn,
    Error,
    Input,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ConsoleEntry {
    pub id: u64,
    pub level: Level,
    pub text: String,
    pub source: String,
    pub line: u32,
    pub at: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EvalResult {
    pub ok: bool,
    pub text: String,
}

pub struct Console {
    entries: Ring<ConsoleEntry>,
    next_id: u64,
}

impl Default for Console {
    fn default() -> Self {
        Console::new()
    }
}

fn preview_value(property: &Value) -> String {
    let text = property.get("value").and_then(Value::as_str).unwrap_or("");
    let shown = truncate(text, PREVIEW_VALUE);
    match property.get("type").and_then(Value::as_str) {
        Some("string") => format!("\"{shown}\""),
        Some("object") | Some("function") if property.get("subtype").and_then(Value::as_str) != Some("null") => {
            property.get("valuePreview").and_then(self::preview).unwrap_or(shown)
        }
        _ => shown,
    }
}

fn preview(object: &Value) -> Option<String> {
    let description = object.get("description").and_then(Value::as_str).unwrap_or("Object");
    let more = if object.get("overflow").and_then(Value::as_bool) == Some(true) { ", …" } else { "" };
    let kind = object.get("subtype").and_then(Value::as_str);
    let listed = |items: Option<&Vec<Value>>, each: &dyn Fn(&Value) -> String| items.map(|l| l.iter().map(each).collect::<Vec<_>>().join(", "));
    let properties = object.get("properties").and_then(Value::as_array);
    match kind {
        Some("array") | Some("typedarray") => {
            let items = listed(properties, &preview_value)?;
            Some(format!("{description} [{items}{more}]"))
        }
        Some("map") | Some("set") => {
            let entries = object.get("entries").and_then(Value::as_array)?;
            let items = entries
                .iter()
                .map(|e| match e.get("key") {
                    Some(key) => format!("{} => {}", preview_value_of(key), preview_value_of(e.get("value").unwrap_or(&Value::Null))),
                    None => preview_value_of(e.get("value").unwrap_or(&Value::Null)),
                })
                .collect::<Vec<_>>()
                .join(", ");
            Some(format!("{description} {{{items}{more}}}"))
        }
        Some(_) => None,
        None => {
            let items = listed(properties, &|p| format!("{}: {}", p.get("name").and_then(Value::as_str).unwrap_or("?"), preview_value(p)))?;
            let head = if description == "Object" { String::new() } else { format!("{description} ") };
            Some(format!("{head}{{{items}{more}}}"))
        }
    }
}

fn preview_value_of(object: &Value) -> String {
    let kind = object.get("type").and_then(Value::as_str).unwrap_or("");
    let text = object.get("description").and_then(Value::as_str).unwrap_or("");
    let shown = truncate(text, PREVIEW_VALUE);
    if kind == "string" { format!("\"{shown}\"") } else { shown }
}

fn remote(object: &Value) -> String {
    if let Some(value) = object.get("value") {
        return match value {
            Value::String(text) => text.clone(),
            other => other.to_string(),
        };
    }
    if let Some(shown) = object.get("preview").and_then(preview) {
        return shown;
    }
    for key in ["unserializableValue", "description"] {
        if let Some(text) = object.get(key).and_then(Value::as_str) {
            return text.to_string();
        }
    }
    match object.get("type").and_then(Value::as_str) {
        Some("undefined") => "undefined".to_string(),
        Some(kind) => kind.to_string(),
        None => String::new(),
    }
}

fn first_frame(trace: Option<&Value>) -> (String, u32) {
    let frame = trace.and_then(|t| t.get("callFrames")).and_then(|f| f.get(0));
    let url = frame.and_then(|f| f.get("url")).and_then(Value::as_str).unwrap_or("");
    let line = frame.and_then(|f| f.get("lineNumber")).and_then(Value::as_u64).unwrap_or(0);
    (truncate(url, MAX_URL), line as u32 + 1)
}

impl Console {
    pub fn new() -> Self {
        Console { entries: Ring::new(CONSOLE_CAP), next_id: 1 }
    }

    pub fn entries(&self) -> impl DoubleEndedIterator<Item = &ConsoleEntry> {
        self.entries.iter()
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn clear(&mut self) {
        self.entries.clear();
    }

    fn push(&mut self, level: Level, text: &str, source: String, line: u32, at: f64) {
        let entry = ConsoleEntry { id: self.next_id, level, text: truncate(text, MAX_TEXT), source, line, at };
        self.next_id += 1;
        self.entries.push(entry);
    }

    pub fn evaluated(&mut self, expression: &str, result: &EvalResult, at: f64) {
        self.push(Level::Input, expression, String::new(), 0, at);
        let level = if result.ok { Level::Log } else { Level::Error };
        self.push(level, &result.text, String::new(), 0, at);
    }

    pub fn apply(&mut self, name: &str, json: &str) -> bool {
        let Ok(event) = serde_json::from_str::<Value>(json) else { return false };
        let at = event.get("timestamp").and_then(Value::as_f64).unwrap_or(0.0);
        match name {
            "Runtime.consoleAPICalled" => {
                let kind = event.get("type").and_then(Value::as_str).unwrap_or("log");
                let level = match kind {
                    "info" => Level::Info,
                    "warning" => Level::Warn,
                    "error" | "assert" => Level::Error,
                    _ => Level::Log,
                };
                let mut parts: Vec<String> = event
                    .get("args")
                    .and_then(Value::as_array)
                    .map(|args| args.iter().map(remote).collect())
                    .unwrap_or_default();
                if kind == "assert" {
                    parts.insert(0, "Assertion failed:".to_string());
                } else if parts.len() > 1 && event.pointer("/args/0/type").and_then(Value::as_str) == Some("string") {
                    parts = apply_format(parts);
                }
                let (source, line) = first_frame(event.get("stackTrace"));
                self.push(level, &parts.join(" "), source, line, at);
                true
            }
            "Runtime.exceptionThrown" => {
                let Some(details) = event.get("exceptionDetails") else { return false };
                let text = exception_text(details);
                let url = details.get("url").and_then(Value::as_str).unwrap_or("");
                let line = details.get("lineNumber").and_then(Value::as_u64).unwrap_or(0) as u32 + 1;
                self.push(Level::Error, &text, truncate(url, MAX_URL), line, at);
                true
            }
            _ => false,
        }
    }
}

fn apply_format(parts: Vec<String>) -> Vec<String> {
    let mut rest = parts.into_iter();
    let template = rest.next().unwrap_or_default();
    let mut rest: Vec<String> = rest.collect();
    rest.reverse();
    let mut out = String::new();
    let mut chars = template.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '%' {
            out.push(c);
            continue;
        }
        match chars.peek().copied() {
            Some('%') => {
                chars.next();
                out.push('%');
            }
            Some(spec @ ('s' | 'd' | 'i' | 'f' | 'o' | 'O' | 'c')) if !rest.is_empty() => {
                chars.next();
                let arg = rest.pop().unwrap_or_default();
                match spec {
                    'c' => {}
                    'd' | 'i' => out.push_str(arg.split('.').next().unwrap_or(&arg)),
                    _ => out.push_str(&arg),
                }
            }
            _ => out.push('%'),
        }
    }
    rest.reverse();
    std::iter::once(out).chain(rest).collect()
}

fn exception_text(details: &Value) -> String {
    let described = details.get("exception").and_then(|e| e.get("description")).and_then(Value::as_str);
    described.or_else(|| details.get("text").and_then(Value::as_str)).unwrap_or("Error").to_string()
}

pub fn format_eval(json: &str) -> EvalResult {
    let Ok(answer) = serde_json::from_str::<Value>(json) else {
        return EvalResult { ok: false, text: "@unreadable".to_string() };
    };
    if let Some(details) = answer.get("exceptionDetails") {
        return EvalResult { ok: false, text: truncate(&exception_text(details), MAX_EVAL) };
    }
    let result = answer.get("result").unwrap_or(&Value::Null);
    let text = match result.get("value") {
        Some(Value::String(s)) => Value::String(s.clone()).to_string(),
        _ => remote(result),
    };
    EvalResult { ok: true, text: truncate(&text, MAX_EVAL) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(kind: &str, args: &str) -> String {
        format!(
            r#"{{"type":"{kind}","args":{args},"executionContextId":1,"timestamp":1700000000000.5,"stackTrace":{{"callFrames":[{{"functionName":"f","url":"https://a.test/app.js","lineNumber":41,"columnNumber":3}}]}}}}"#
        )
    }

    fn one(kind: &str, args: &str) -> ConsoleEntry {
        let mut console = Console::new();
        assert!(console.apply("Runtime.consoleAPICalled", &call(kind, args)));
        let entry = console.entries().next().unwrap().clone();
        entry
    }

    #[test]
    fn levels_follow_the_call_type() {
        for (kind, level) in [
            ("log", Level::Log), ("debug", Level::Log), ("dir", Level::Log), ("table", Level::Log), ("trace", Level::Log),
            ("info", Level::Info), ("warning", Level::Warn), ("error", Level::Error), ("assert", Level::Error),
        ] {
            assert_eq!(one(kind, r#"[{"type":"string","value":"x"}]"#).level, level, "{kind}");
        }
    }

    #[test]
    fn arguments_use_value_description_or_the_unserializable_literal() {
        let args = r#"[{"type":"string","value":"n="},{"type":"number","value":3},{"type":"number","unserializableValue":"NaN","description":"NaN"},
            {"type":"bigint","unserializableValue":"10n","description":"10n"},{"type":"object","className":"Object","description":"Object"},
            {"type":"undefined"},{"type":"boolean","value":true},{"type":"object","subtype":"null","value":null}]"#;
        let entry = one("log", args);
        assert_eq!(entry.text, "n= 3 NaN 10n Object undefined true null");
        assert_eq!((entry.source.as_str(), entry.line, entry.at), ("https://a.test/app.js", 42, 1700000000000.5));
    }

    #[test]
    fn an_assert_says_so_and_a_call_without_stack_has_no_source() {
        let mut console = Console::new();
        console.apply("Runtime.consoleAPICalled", r#"{"type":"assert","args":[{"type":"string","value":"bad"}],"timestamp":1}"#);
        let entry = console.entries().next().unwrap();
        assert_eq!((entry.text.as_str(), entry.source.as_str(), entry.line), ("Assertion failed: bad", "", 1));
    }

    #[test]
    fn an_exception_gives_an_error_entry_with_its_place() {
        let mut console = Console::new();
        let json = r#"{"timestamp":5.5,"exceptionDetails":{"exceptionId":1,"text":"Uncaught","lineNumber":9,"columnNumber":1,"url":"https://a.test/x.js","exception":{"type":"object","subtype":"error","description":"ReferenceError: foo is not defined\n    at x.js:10:2"}}}"#;
        assert!(console.apply("Runtime.exceptionThrown", json));
        let entry = console.entries().next().unwrap();
        assert_eq!(entry.level, Level::Error);
        assert!(entry.text.starts_with("ReferenceError: foo is not defined"));
        assert_eq!((entry.source.as_str(), entry.line), ("https://a.test/x.js", 10));
        let plain = r#"{"exceptionDetails":{"text":"Uncaught SyntaxError","lineNumber":0,"url":""}}"#;
        console.apply("Runtime.exceptionThrown", plain);
        assert_eq!(console.entries().last().unwrap().text, "Uncaught SyntaxError");
    }

    #[test]
    fn junk_and_other_events_change_nothing() {
        let mut console = Console::new();
        assert!(!console.apply("Runtime.consoleAPICalled", "not json"));
        assert!(!console.apply("Runtime.exceptionThrown", "{}"));
        assert!(!console.apply("Network.requestWillBeSent", "{}"));
        assert_eq!(console.len(), 0);
    }

    #[test]
    fn the_journal_keeps_the_last_500_with_rising_ids_and_long_text_is_cut() {
        let mut console = Console::new();
        for n in 0..505 {
            console.apply("Runtime.consoleAPICalled", &call("log", &format!(r#"[{{"type":"number","value":{n}}}]"#)));
        }
        assert_eq!(console.len(), 500);
        assert_eq!((console.entries().next().unwrap().id, console.entries().last().unwrap().id), (6, 505));
        let long = "\u{e9}".repeat(MAX_TEXT + 50);
        console.apply("Runtime.consoleAPICalled", &call("log", &format!(r#"[{{"type":"string","value":"{long}"}}]"#)));
        assert_eq!(console.entries().last().unwrap().text.chars().count(), MAX_TEXT + 1);
        console.clear();
        assert_eq!(console.len(), 0);
    }

    #[test]
    fn evaluate_results_read_like_a_browser_console() {
        let ok = |json: &str| format_eval(json);
        assert_eq!(ok(r#"{"result":{"type":"number","value":42,"description":"42"}}"#), EvalResult { ok: true, text: "42".into() });
        assert_eq!(ok(r#"{"result":{"type":"string","value":"hi"}}"#).text, "\"hi\"");
        assert_eq!(ok(r#"{"result":{"type":"string","value":""}}"#).text, "\"\"");
        assert_eq!(ok(r#"{"result":{"type":"undefined"}}"#).text, "undefined");
        assert_eq!(ok(r#"{"result":{"type":"object","subtype":"null","value":null}}"#).text, "null");
        assert_eq!(ok(r#"{"result":{"type":"number","unserializableValue":"-Infinity","description":"-Infinity"}}"#).text, "-Infinity");
        assert_eq!(ok(r#"{"result":{"type":"object","className":"Array","description":"Array(3)","objectId":"1"}}"#).text, "Array(3)");
        assert_eq!(ok(r#"{"result":{"type":"boolean","value":false}}"#).text, "false");
    }

    #[test]
    fn evaluate_exceptions_are_not_ok_and_long_results_are_cut() {
        let failed = format_eval(r#"{"result":{"type":"object","subtype":"error","description":"ReferenceError: x is not defined"},"exceptionDetails":{"text":"Uncaught","exception":{"description":"ReferenceError: x is not defined\n at <anonymous>:1:1"}}}"#);
        assert!(!failed.ok);
        assert!(failed.text.starts_with("ReferenceError: x is not defined"));
        let long = "a".repeat(MAX_EVAL + 500);
        let cut = format_eval(&format!(r#"{{"result":{{"type":"string","value":"{long}"}}}}"#));
        assert!(cut.ok);
        assert_eq!(cut.text.chars().count(), MAX_EVAL + 1);
        assert!(!format_eval("oops").ok);
    }

    #[test]
    fn an_evaluation_adds_a_console_line_with_no_source() {
        let mut console = Console::new();
        console.evaluated("1+1", &format_eval(r#"{"result":{"type":"number","value":2}}"#), 7.0);
        console.evaluated("boom", &format_eval(r#"{"exceptionDetails":{"text":"Uncaught"}}"#), 8.0);
        let lines: Vec<_> = console.entries().map(|e| (e.level, e.text.as_str(), e.source.as_str(), e.line)).collect();
        assert_eq!(
            lines,
            [(Level::Input, "1+1", "", 0), (Level::Log, "2", "", 0), (Level::Input, "boom", "", 0), (Level::Error, "Uncaught", "", 0)]
        );
    }

    #[test]
    fn objects_arrays_and_maps_show_their_content() {
        let object = r#"[{"type":"object","description":"Object","preview":{"type":"object","description":"Object","overflow":false,"properties":[{"name":"a","type":"number","value":"1"},{"name":"b","type":"string","value":"x"},{"name":"c","type":"object","value":"Array(2)","valuePreview":{"type":"object","subtype":"array","description":"Array(2)","properties":[{"name":"0","type":"number","value":"1"},{"name":"1","type":"number","value":"2"}]}}]}}]"#;
        assert_eq!(one("log", object).text, r#"{a: 1, b: "x", c: Array(2) [1, 2]}"#);
        let array = r#"[{"type":"object","subtype":"array","description":"Array(3)","preview":{"type":"object","subtype":"array","description":"Array(3)","overflow":true,"properties":[{"name":"0","type":"number","value":"1"}]}}]"#;
        assert_eq!(one("log", array).text, "Array(3) [1, …]");
        let map = r#"[{"type":"object","subtype":"map","description":"Map(1)","preview":{"type":"object","subtype":"map","description":"Map(1)","overflow":false,"properties":[],"entries":[{"key":{"type":"string","description":"k"},"value":{"type":"number","description":"2"}}]}}]"#;
        assert_eq!(one("log", map).text, r#"Map(1) {"k" => 2}"#);
    }

    #[test]
    fn format_marks_are_applied_and_extra_arguments_follow() {
        let args = r#"[{"type":"string","value":"%s is %d%% %c styled"},{"type":"string","value":"a"},{"type":"number","value":5},{"type":"string","value":"color:red"},{"type":"string","value":"rest"}]"#;
        assert_eq!(one("log", args).text, "a is 5%  styled rest");
        assert_eq!(one("log", r#"[{"type":"string","value":"100%"},{"type":"number","value":1}]"#).text, "100% 1");
    }
}
