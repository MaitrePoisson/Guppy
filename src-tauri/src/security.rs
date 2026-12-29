// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use crate::labels;
use tauri::ipc::Invoke;
use tauri::{Runtime, Webview};
use url::Url;

const LISTING: &str = include_str!("../commands.txt");
const UI_HOST: &str = "tauri.localhost";
const PAGE_HOST: &str = "guppy.localhost";
const AUTH_PATH: &str = "/src/auth/auth.html";
const PERMISSION_PATH: &str = "/src/permission/permission.html";

pub const USER_SCHEMES: [&str; 4] = ["http", "https", "guppy", "file"];
pub const EXTERNAL_SCHEMES: [&str; 2] = ["mailto", "tel"];
pub const ALLOWED_PERMISSIONS: [&str; 3] = ["fullscreen", "clipboard-sanitized-write", "multiple-downloads"];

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

pub fn external_scheme_allowed(url: &str) -> bool {
    scheme_of(url).is_some_and(|s| EXTERNAL_SCHEMES.contains(&s.as_str()))
}

pub fn open_external(url: &str) {
    if !external_scheme_allowed(url) {
        return;
    }
    #[cfg(feature = "e2e")]
    if let Some(file) = std::env::var_os("GUPPY_E2E_EXTERNAL_FILE") {
        use std::io::Write;
        if let Ok(mut out) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
            let _ = writeln!(out, "{url}");
        }
        return;
    }
    let _ = tauri_plugin_opener::open_url(url, None::<&str>);
}

const FLOOD_WINDOW_MS: u64 = 5000;
const FLOOD_MAX: usize = 5;

pub fn flood_allows(opened: &mut Vec<u64>, now_ms: u64) -> bool {
    opened.retain(|t| now_ms.saturating_sub(*t) < FLOOD_WINDOW_MS);
    if opened.len() >= FLOOD_MAX {
        return false;
    }
    opened.push(now_ms);
    true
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    Page,
    Ui,
    Auth,
    Permission,
    Any,
}

pub fn access_of(command: &str) -> Option<Access> {
    LISTING.lines().filter_map(|line| line.split_once(' ')).find(|(name, _)| *name == command).map(|(_, kind)| match kind {
        "page" => Access::Page,
        "auth" => Access::Auth,
        "permission" => Access::Permission,
        "any" => Access::Any,
        _ => Access::Ui,
    })
}

fn host_is(url: &str, host: &str) -> bool {
    Url::parse(url).ok().is_some_and(|u| u.scheme() == "http" && u.host_str() == Some(host))
}

fn is_auth_page(url: &str) -> bool {
    host_is(url, UI_HOST) && Url::parse(url).is_ok_and(|u| u.path() == AUTH_PATH)
}

fn is_permission_page(url: &str) -> bool {
    host_is(url, UI_HOST) && Url::parse(url).is_ok_and(|u| u.path() == PERMISSION_PATH)
}

pub fn is_authorized(command: &str, window: &str, label: &str, url: &str) -> bool {
    if labels::is_auth(window) {
        return window == label && matches!(access_of(command), Some(Access::Auth | Access::Any)) && is_auth_page(url);
    }
    if labels::is_permission(window) {
        return window == label && matches!(access_of(command), Some(Access::Permission | Access::Any)) && is_permission_page(url);
    }
    let Some(number) = labels::window_number(window) else { return false };
    match access_of(command) {
        None => false,
        Some(access) => {
            let ui = !matches!(access, Access::Auth | Access::Permission) && labels::is_ui(label) && labels::window_of(label) == Some(number) && host_is(url, UI_HOST);
            let page = matches!(access, Access::Page | Access::Any) && label.strip_prefix("tab-").is_some_and(|id| id.parse::<u64>().is_ok()) && host_is(url, PAGE_HOST);
            ui || page
        }
    }
}

pub fn authorize<R: Runtime>(webview: &Webview<R>, command: &str) -> Result<(), String> {
    let url = webview.url().map(|u| u.to_string()).unwrap_or_default();
    if is_authorized(command, webview.window().label(), webview.label(), &url) {
        Ok(())
    } else {
        Err(format!("{command} is not allowed from this page"))
    }
}

pub fn guard<R: Runtime>(handler: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| match authorize(invoke.message.webview_ref(), invoke.message.command()) {
        Ok(()) => handler(invoke),
        Err(error) => {
            invoke.resolver.reject(error);
            true
        }
    }
}

pub fn wheel_direction(payload: &str) -> Option<i32> {
    let value: serde_json::Value = serde_json::from_str(payload).ok()?;
    let object = value.as_object().filter(|o| o.len() == 1)?;
    object.get("guppyZoom")?.as_i64().filter(|d| d.abs() == 1).map(|d| d as i32)
}

pub fn is_filterable_source(url: &str) -> bool {
    Url::parse(url).is_ok_and(|u| matches!(u.scheme(), "http" | "https") && !matches!(u.host_str(), Some(UI_HOST | PAGE_HOST)))
}

pub fn is_permission_allowed(permission: &str) -> bool {
    ALLOWED_PERMISSIONS.contains(&permission)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wheel_payload_is_exactly_one_step_up_or_down() {
        assert_eq!(wheel_direction(r#"{"guppyZoom":1}"#), Some(1));
        assert_eq!(wheel_direction(r#"{"guppyZoom": -1}"#), Some(-1));
        for bad in ["", "1", "[1]", "null", r#""guppyZoom""#, "{}", r#"{"guppyZoom":0}"#, r#"{"guppyZoom":2}"#, r#"{"guppyZoom":1.0}"#, r#"{"guppyZoom":"1"}"#, r#"{"guppyZoom":null}"#, r#"{"guppyZoom":1,"tab":2}"#, r#"{"zoom":1}"#, r#"{"guppyZoom":9223372036854775807}"#] {
            assert_eq!(wheel_direction(bad), None, "{bad}");
        }
    }

    #[test]
    fn external_links_are_mail_and_phone_only() {
        for url in ["mailto:a@b.c", "MAILTO:a@b.c", "tel:+33123"] {
            assert!(external_scheme_allowed(url), "{url}");
        }
        for url in ["file:///C:/Windows/notepad.exe", "ms-settings:privacy", "search-ms:query=x", "javascript:alert(1)", "data:text/html,x", "http://a.b/", "guppy://home", "weird-scheme:x", "no scheme", ""] {
            assert!(!external_scheme_allowed(url), "{url}");
        }
    }

    #[test]
    fn only_web_pages_are_filtered() {
        assert!(is_filterable_source("https://example.org/a"));
        assert!(is_filterable_source("http://localhost:8080/"));
        assert!(is_filterable_source("http://127.0.0.1/"));
        for url in ["http://guppy.localhost/", "http://tauri.localhost/index.html", "about:blank", "data:text/html,x", "guppy://home", "file:///C:/x", "", "not a url"] {
            assert!(!is_filterable_source(url), "{url}");
        }
    }

    #[test]
    fn window_open_bursts_are_limited_to_five_per_five_seconds() {
        let mut opened = Vec::new();
        assert!((0..5).all(|i| flood_allows(&mut opened, 1000 + i)));
        assert!(!flood_allows(&mut opened, 1100));
        assert!(!flood_allows(&mut opened, 5999));
        assert!(flood_allows(&mut opened, 6000));
    }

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
    fn redirects_stay_on_http() {
        assert!(is_redirect_allowed("https://a.org") && is_redirect_allowed("HTTP://a.org"));
        for u in ["file:///x", "guppy://home", "data:text/html,x", "javascript:1"] {
            assert!(!is_redirect_allowed(u), "{u}");
        }
    }

    #[test]
    fn permissions_are_denied_except_fullscreen_copy_and_downloads() {
        for p in ["fullscreen", "clipboard-sanitized-write", "multiple-downloads"] {
            assert!(is_permission_allowed(p), "{p}");
        }
        for p in ["geolocation", "notifications", "media", "clipboard-read", ""] {
            assert!(!is_permission_allowed(p), "{p}");
        }
    }

    fn names(text: &str, prefixes: &[&str]) -> Vec<String> {
        let mut found = Vec::new();
        for prefix in prefixes {
            for part in text.split(prefix).skip(1) {
                let name: String = part.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
                found.push(name);
            }
        }
        found.sort();
        found.dedup();
        found
    }

    #[test]
    fn every_registered_command_has_a_policy_and_a_permission() {
        let lib = include_str!("lib.rs");
        let handlers = lib.split("generate_handler![").skip(1).map(|chunk| chunk.split(']').next().unwrap_or("")).collect::<Vec<_>>().join(",");
        let registered = names(&handlers, &["commands::", "e2e::"]);
        let listed: Vec<String> = {
            let mut all: Vec<String> = LISTING.lines().filter_map(|l| l.split_once(' ')).map(|(n, _)| n.to_string()).collect();
            all.sort();
            all
        };
        assert!(registered.len() > 30);
        assert_eq!(registered, listed);
        let default = include_str!("../capabilities/default.json");
        let internal = include_str!("../capabilities/internal.json");
        let e2e = include_str!("../capabilities-e2e/e2e.json");
        let dialog = include_str!("../capabilities/auth.json");
        let prompt = include_str!("../capabilities/permission.json");
        for line in LISTING.lines() {
            let (name, kind) = line.split_once(' ').unwrap();
            let permission = format!("\"allow-{}\"", name.replace('_', "-"));
            assert_eq!(default.contains(&permission), !["e2e", "auth", "permission"].contains(&kind), "default {name}");
            assert_eq!(dialog.contains(&permission), ["auth", "any"].contains(&kind), "auth {name}");
            assert_eq!(prompt.contains(&permission), ["permission", "any"].contains(&kind), "permission {name}");
            assert_eq!(internal.contains(&permission), ["page", "any"].contains(&kind), "internal {name}");
            assert_eq!(e2e.contains(&permission), kind == "e2e", "e2e {name}");
        }
    }

    #[test]
    fn the_login_commands_are_reachable_from_the_login_dialog_only() {
        let dialog = "http://tauri.localhost/src/auth/auth.html";
        let (own, other) = (labels::auth(4), labels::auth(5));
        for command in ["auth_info", "auth_answer"] {
            assert!(is_authorized(command, &own, &own, dialog), "{command}");
            assert!(!is_authorized(command, &own, &own, "http://tauri.localhost/index.html"), "{command} from another page");
            assert!(!is_authorized(command, &own, &own, "http://guppy.localhost/src/auth/auth.html"), "{command} from a guppy page");
            assert!(!is_authorized(command, &own, &other, dialog), "{command} from a webview of another label");
            assert!(!is_authorized(command, "main", &labels::ui(labels::MAIN_ID), dialog), "{command} from the interface");
            assert!(!is_authorized(command, "main", "tab-3", "http://guppy.localhost/settings"), "{command} from a tab");
        }
        for command in ["settings_get", "tabs_list", "downloads_list", "nav_go", "test_quit", "unknown_command"] {
            assert!(!is_authorized(command, &own, &own, dialog), "{command} from the dialog");
        }
        assert!(is_authorized("theme_get", &own, &own, dialog), "theme_get from the dialog");
        assert!(!is_authorized("theme_get", &own, &other, dialog), "theme_get from another label");
    }

    #[test]
    fn the_prompt_commands_are_reachable_from_the_prompt_window_only() {
        let page = "http://tauri.localhost/src/permission/permission.html";
        let (own, other) = (labels::permission(4), labels::permission(5));
        for command in ["permission_info", "permission_answer"] {
            assert!(is_authorized(command, &own, &own, page), "{command}");
            assert!(!is_authorized(command, &own, &own, "http://tauri.localhost/src/auth/auth.html"), "{command} from another page");
            assert!(!is_authorized(command, &own, &own, "http://guppy.localhost/src/permission/permission.html"), "{command} from a guppy page");
            assert!(!is_authorized(command, &own, &other, page), "{command} from a webview of another label");
            assert!(!is_authorized(command, "main", &labels::ui(labels::MAIN_ID), page), "{command} from the interface");
            assert!(!is_authorized(command, "main", "tab-3", "http://guppy.localhost/settings"), "{command} from a tab");
            assert!(!is_authorized(command, &labels::auth(4), &labels::auth(4), page), "{command} from a login dialog");
        }
        for command in ["settings_get", "permissions_set", "permissions_list", "tabs_list", "auth_answer", "test_permission_answer", "test_quit", "unknown_command"] {
            assert!(!is_authorized(command, &own, &own, page), "{command} from the prompt");
        }
        assert!(!is_authorized("auth_answer", &labels::auth(4), &labels::auth(4), page), "the login dialog keeps to its own page");
        assert!(is_authorized("theme_get", &own, &own, page), "theme_get from the prompt");
    }

    #[test]
    fn only_the_interface_and_guppy_pages_may_call_commands() {
        let ui = "http://tauri.localhost/index.html";
        let page = "http://guppy.localhost/settings";
        assert!(is_authorized("tabs_create", "main", &labels::ui(labels::MAIN_ID), ui));
        assert!(is_authorized("settings_get", "main", &labels::ui(labels::MAIN_ID), ui));
        assert!(is_authorized("settings_get", "main", "tab-3", page));
        assert!(is_authorized("history_open", "main", "tab-12", "http://guppy.localhost/error?u=x"));
        for command in ["tabs_create", "tabs_close", "tabs_activate", "tabs_list", "nav_go", "nav_action", "nav_zoom", "bookmarks_toggle", "test_quit"] {
            assert!(!is_authorized(command, "main", "tab-3", page), "{command}");
        }
        assert!(!is_authorized("settings_get", "main", "tab-3", "https://example.org/"));
        assert!(!is_authorized("settings_get", "main", "tab-3", "http://guppy.localhost.evil.example/"));
        assert!(!is_authorized("settings_get", "main", "tab-3", "http://example.org/http://guppy.localhost/"));
        assert!(!is_authorized("settings_get", "main", "tab-x", page));
        assert!(is_authorized("settings_get", "main", &labels::find(labels::MAIN_ID), ui));
        assert!(!is_authorized("settings_get", "main", &labels::ui(labels::MAIN_ID), "https://example.org/"));
        assert!(is_authorized("theme_get", "main", &labels::ui(labels::MAIN_ID), ui));
        assert!(is_authorized("theme_get", "main", &labels::find(labels::MAIN_ID), ui));
        assert!(is_authorized("theme_get", "main", "tab-3", page));
        assert!(!is_authorized("theme_get", "main", "tab-3", "https://example.org/"));
        assert!(!is_authorized("theme_get", "main", "other", ui));
        assert!(!is_authorized("settings_get", "main", "other", ui));
        assert!(!is_authorized("settings_get", "second", &labels::ui(labels::MAIN_ID), ui));
    }

    #[test]
    fn a_guppy_page_reads_and_checks_the_update_but_only_the_interface_installs_it() {
        let (ui, page) = ("http://tauri.localhost/index.html", "http://guppy.localhost/settings");
        let interface = labels::ui(labels::MAIN_ID);
        for command in ["update_get", "update_check", "update_history"] {
            assert!(is_authorized(command, "main", "tab-3", page), "{command} from a guppy page");
            assert!(is_authorized(command, "main", &interface, ui), "{command} from the interface");
        }
        assert!(is_authorized("update_install", "main", &interface, ui));
        assert!(!is_authorized("update_install", "main", "tab-3", page), "update_install from a guppy page");
        for command in ["update_get", "update_check", "update_install"] {
            assert!(!is_authorized(command, "main", "tab-3", "https://example.org/"), "{command} from a web page");
            assert!(!is_authorized(command, "main", "tab-3", "http://guppy.localhost.evil.example/"), "{command} from a look-alike host");
        }
    }

    #[test]
    fn only_the_reader_page_of_a_tab_reads_or_leaves_the_reader() {
        let reader = "http://guppy.localhost/reader?u=https%3A%2F%2Fa.test%2Fx";
        let ui = "http://tauri.localhost/index.html";
        for command in ["reader_get", "reader_exit"] {
            assert!(is_authorized(command, "main", "tab-3", reader), "{command}");
            assert!(!is_authorized(command, "main", "tab-3", "https://a.test/x"), "{command} from a web page");
        }
        assert!(is_authorized("reader_toggle", "main", &labels::ui(labels::MAIN_ID), ui));
        assert!(!is_authorized("reader_toggle", "main", "tab-3", reader));
        assert_eq!(crate::reader::page_origin(reader).as_deref(), Some("https://a.test/x"));
        for other in ["http://guppy.localhost/history", "http://guppy.localhost/settings?u=https%3A%2F%2Fa.test%2Fx", "http://guppy.localhost/error?u=https%3A%2F%2Fa.test%2Fx", "https://a.test/reader?u=https%3A%2F%2Fa.test%2Fx", "http://guppy.localhost/readers?u=https%3A%2F%2Fa.test%2Fx", "http://guppy.localhost/reader?u=javascript%3Aalert(1)", "http://guppy.localhost/reader"] {
            assert_eq!(crate::reader::page_origin(other), None, "{other}");
        }
    }

    #[test]
    fn a_second_window_has_its_own_interface_and_nothing_else() {
        let (ui, page) = ("http://tauri.localhost/index.html", "http://guppy.localhost/settings");
        let win = labels::win(2);
        assert!(is_authorized("tabs_create", &win, &labels::ui(2), ui));
        assert!(is_authorized("settings_get", &win, &labels::find(2), ui));
        assert!(is_authorized("settings_get", &win, "tab-9", page));
        assert!(!is_authorized("tabs_create", &win, &labels::ui(1), ui), "the interface of the first window");
        assert!(!is_authorized("settings_get", &win, &labels::find(1), ui));
        assert!(!is_authorized("tabs_create", "main", &labels::ui(2), ui), "the interface of the second window");
        assert!(!is_authorized("tabs_create", &win, "tab-9", page));
        assert!(!is_authorized("settings_get", "second", &labels::ui(2), ui));
        assert!(!is_authorized("unknown_command", "main", &labels::ui(labels::MAIN_ID), ui));
        assert!(!is_authorized("settings_get", "main", "tab-3", ""));
    }
}
