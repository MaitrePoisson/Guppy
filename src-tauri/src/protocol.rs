// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use tauri::http::{header, Method, Request, Response};
use tauri::{AppHandle, Runtime};
use url::Url;

pub const SCHEME: &str = "guppy";
pub const PAGES: [&str; 11] = ["about", "themes", "home", "history", "bookmarks", "downloads", "settings", "error", "welcome", "private", "reader"];

const WEBVIEW_PREFIX: &str = "http://guppy.localhost/";
const UNKNOWN_PREFIX: &str = "http://guppy.localhost/~/";
const INTERNAL_HOSTS: [&str; 2] = ["guppy.localhost", "tauri.localhost"];
const ASSET_DIR: &str = "src/internal/";
const EXTENSIONS: [&str; 6] = ["html", "js", "css", "svg", "png", "woff2"];
const BLOCKED_DESTINATIONS: [&str; 4] = ["iframe", "frame", "embed", "object"];
const CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; base-uri 'none'; frame-ancestors 'none'";
const READER_CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: http: https:; connect-src 'self' ipc: http://ipc.localhost; base-uri 'none'; frame-ancestors 'none'";

fn strip_prefix_ignore_case<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    let head = text.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix).then(|| &text[prefix.len()..])
}

pub fn to_webview_url(url: &str) -> String {
    match strip_prefix_ignore_case(url, "guppy://") {
        Some(rest) => {
            let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
            let host = rest[..end].to_ascii_lowercase();
            let tail = &rest[end..];
            let path = &tail[..tail.find(['?', '#']).unwrap_or(tail.len())];
            if PAGES.contains(&host.as_str()) && (path.is_empty() || path == "/") {
                format!("{WEBVIEW_PREFIX}{host}{tail}")
            } else {
                format!("{UNKNOWN_PREFIX}{rest}")
            }
        }
        None => url.to_string(),
    }
}

pub fn from_webview_url(url: &str) -> String {
    if let Some(rest) = strip_prefix_ignore_case(url, UNKNOWN_PREFIX) {
        return format!("guppy://{rest}");
    }
    match strip_prefix_ignore_case(url, WEBVIEW_PREFIX) {
        Some(rest) => format!("guppy://{rest}"),
        None => url.to_string(),
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Route {
    Page(String),
    Asset(String),
    Unknown,
}

fn is_flat_name(name: &str) -> Option<(&str, &str)> {
    let (stem, ext) = name.rsplit_once('.')?;
    let clean = !stem.is_empty() && stem.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    (clean && EXTENSIONS.contains(&ext)).then_some((stem, ext))
}

pub fn route(path: &str) -> Route {
    let name = path.strip_prefix('/').unwrap_or(path);
    let name = name.strip_suffix('/').unwrap_or(name);
    if PAGES.contains(&name) {
        return Route::Page(format!("{name}.html"));
    }
    match is_flat_name(name) {
        Some((stem, "html")) if PAGES.contains(&stem) => Route::Page(name.to_string()),
        Some((_, "html")) | None => Route::Unknown,
        Some(_) => Route::Asset(name.to_string()),
    }
}

pub fn csp_for(path: &str) -> &'static str {
    if route(path) == Route::Page("reader.html".to_string()) {
        READER_CSP
    } else {
        CSP
    }
}

pub fn mime_for(name: &str) -> &'static str {
    match name.rsplit_once('.').map(|(_, ext)| ext) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    }
}

#[derive(Default)]
pub struct Caller<'a> {
    pub origin: Option<&'a str>,
    pub referer: Option<&'a str>,
    pub site: Option<&'a str>,
    pub dest: Option<&'a str>,
}

fn is_internal(value: &str) -> bool {
    Url::parse(value).ok().is_some_and(|u| match u.scheme() {
        SCHEME => true,
        "http" | "https" => u.host_str().is_some_and(|h| INTERNAL_HOSTS.contains(&h)),
        _ => false,
    })
}

pub fn is_allowed(caller: &Caller) -> bool {
    caller.origin.into_iter().chain(caller.referer).all(is_internal)
        && caller.site != Some("cross-site")
        && !caller.dest.is_some_and(|d| BLOCKED_DESTINATIONS.contains(&d))
}

#[derive(Debug, PartialEq, Eq)]
pub struct Reply {
    pub status: u16,
    pub mime: &'static str,
    pub body: Vec<u8>,
}

fn not_found() -> Reply {
    Reply { status: 404, mime: "text/plain; charset=utf-8", body: b"Not found".to_vec() }
}

pub fn respond(path: &str, caller: &Caller, load: impl Fn(&str) -> Option<Vec<u8>>) -> Reply {
    if !is_allowed(caller) {
        return Reply { status: 403, mime: "text/plain; charset=utf-8", body: b"Forbidden".to_vec() };
    }
    let name = match route(path) {
        Route::Page(name) | Route::Asset(name) => name,
        Route::Unknown => return not_found(),
    };
    match load(&format!("{ASSET_DIR}{name}")) {
        Some(body) => Reply { status: 200, mime: mime_for(&name), body },
        None => not_found(),
    }
}

pub fn handle<R: Runtime>(app: &AppHandle<R>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let method = request.method();
    let header_of = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
    let reply = if matches!(*method, Method::GET | Method::HEAD) {
        let caller = Caller {
            origin: header_of("origin"),
            referer: header_of("referer"),
            site: header_of("sec-fetch-site"),
            dest: header_of("sec-fetch-dest"),
        };
        let resolver = app.asset_resolver();
        respond(request.uri().path(), &caller, |key| {
            resolver
                .get(key.to_string())
                .filter(|a| key.ends_with(".html") || !a.mime_type.starts_with("text/html"))
                .map(|a| a.bytes)
        })
    } else {
        Reply { status: 405, mime: "text/plain; charset=utf-8", body: b"Method Not Allowed".to_vec() }
    };
    let body = if *method == Method::HEAD { Vec::new() } else { reply.body };
    Response::builder()
        .status(reply.status)
        .header(header::CONTENT_TYPE, reply.mime)
        .header(header::CONTENT_SECURITY_POLICY, csp_for(request.uri().path()))
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn internal_dir() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("src").join("internal")
    }

    fn disk(key: &str) -> Option<Vec<u8>> {
        let name = key.strip_prefix(ASSET_DIR)?;
        std::fs::read(internal_dir().join(name)).or_else(|_| std::fs::read(internal_dir().join("..").join("theme").join(name))).ok()
    }

    fn fake(key: &str) -> Option<Vec<u8>> {
        match key {
            "src/internal/home.html" => Some(b"HOME".to_vec()),
            "src/internal/home.js" => Some(b"JS".to_vec()),
            "src/internal/error.html" => Some(b"ERROR".to_vec()),
            _ => None,
        }
    }

    #[test]
    fn url_mapping_both_ways() {
        assert_eq!(to_webview_url("guppy://home"), "http://guppy.localhost/home");
        assert_eq!(to_webview_url("GUPPY://error?u=x&d=y"), "http://guppy.localhost/error?u=x&d=y");
        assert_eq!(to_webview_url("guppy://HISTORY"), "http://guppy.localhost/history");
        assert_eq!(to_webview_url("guppy://Error?u=X"), "http://guppy.localhost/error?u=X");
        assert_eq!(to_webview_url("https://example.com/"), "https://example.com/");
        assert_eq!(from_webview_url("http://guppy.localhost/home"), "guppy://home");
        assert_eq!(from_webview_url("http://guppy.localhost/error?u=x"), "guppy://error?u=x");
        assert_eq!(from_webview_url("http://example.com/guppy.localhost/"), "http://example.com/guppy.localhost/");
        assert_eq!(from_webview_url(""), "");
        assert_eq!(from_webview_url("gup"), "gup");
        for u in ["guppy://home", "guppy://settings", "guppy://error?u=a%20b&d=net::ERR_X", "https://a.b/c"] {
            assert_eq!(from_webview_url(&to_webview_url(u)), u);
        }
    }

    #[test]
    fn only_the_known_pages_are_addressable() {
        for u in ["guppy://history.html", "guppy://internal.css", "guppy://settings/settings.js", "guppy://nothing", "guppy://", "guppy://home/x", "guppy://home.js?a=1"] {
            let mapped = to_webview_url(u);
            assert_eq!(route(&mapped["http://guppy.localhost".len()..]), Route::Unknown, "{u}");
            assert_eq!(from_webview_url(&mapped), u);
        }
        assert_eq!(to_webview_url("guppy://home/"), "http://guppy.localhost/home/");
        assert_eq!(to_webview_url("guppy://settings/?a=1#b"), "http://guppy.localhost/settings/?a=1#b");
        assert_eq!(to_webview_url("guppy://history#x"), "http://guppy.localhost/history#x");
    }

    #[test]
    fn routes_pages_and_flat_assets() {
        assert_eq!(route("/home"), Route::Page("home.html".into()));
        assert_eq!(route("/home/"), Route::Page("home.html".into()));
        assert_eq!(route("/home.html"), Route::Page("home.html".into()));
        assert_eq!(route("/home.js"), Route::Asset("home.js".into()));
        assert_eq!(route("/internal.css"), Route::Asset("internal.css".into()));
        for name in ["tokens.css", "components.css", "home.css", "settings.css", "bookmarks.css", "downloads.css"] {
            assert_eq!(route(&format!("/{name}")), Route::Asset(name.into()));
        }
        assert_eq!(route("/tauri-bridge.js"), Route::Asset("tauri-bridge.js".into()));
        assert_eq!(route("/fraunces.woff2"), Route::Asset("fraunces.woff2".into()));
        assert_eq!(route("/figtree.woff2"), Route::Asset("figtree.woff2".into()));
        assert_eq!(route("/icons.svg"), Route::Asset("icons.svg".into()));
    }

    #[test]
    fn rejects_traversal_and_unknown_paths() {
        for p in [
            "/", "", "/..", "/../index.html", "/..%2findex.html", "/%2e%2e/main.rs", "/a/../home", "/sub/home.js",
            "/home.js/..", "/..\\index.html", "/nope", "/nope.html", "/index.html", "/.js", "/home.exe", "/home.js.map",
            "/internal-preload.js/x", "//home", "/home%00.js", "/Home",
        ] {
            assert_eq!(route(p), Route::Unknown, "{p}");
        }
    }

    #[test]
    fn mime_types() {
        assert_eq!(mime_for("a.html"), "text/html; charset=utf-8");
        assert_eq!(mime_for("a.js"), "text/javascript; charset=utf-8");
        assert_eq!(mime_for("a.css"), "text/css; charset=utf-8");
        assert_eq!(mime_for("a.svg"), "image/svg+xml");
        assert_eq!(mime_for("a.png"), "image/png");
        assert_eq!(mime_for("a.woff2"), "font/woff2");
        assert_eq!(mime_for("icons.svg"), "image/svg+xml");
        assert_eq!(mime_for("a.bin"), "application/octet-stream");
    }

    #[test]
    fn serves_known_files_with_mime() {
        let r = respond("/home", &Caller::default(), fake);
        assert_eq!((r.status, r.mime, r.body.as_slice()), (200, "text/html; charset=utf-8", b"HOME".as_slice()));
        let r = respond("/home.js", &Caller::default(), fake);
        assert_eq!((r.status, r.mime), (200, "text/javascript; charset=utf-8"));
    }

    #[test]
    fn unknown_or_missing_answers_plain_not_found_404() {
        for p in ["/nope", "/../home", "/missing.js", "/history", "/", "/~/history.html"] {
            let r = respond(p, &Caller::default(), fake);
            assert_eq!((r.status, r.mime, r.body.as_slice()), (404, "text/plain; charset=utf-8", b"Not found".as_slice()), "{p}");
        }
    }

    #[test]
    fn refuses_foreign_origin_referer_site_and_frames() {
        let ok = [
            Caller::default(),
            Caller { referer: Some("http://guppy.localhost/home"), ..Default::default() },
            Caller { origin: Some("http://guppy.localhost"), site: Some("same-origin"), ..Default::default() },
            Caller { referer: Some("http://tauri.localhost/"), site: Some("same-site"), dest: Some("document"), ..Default::default() },
            Caller { referer: Some("guppy://home"), site: Some("none"), ..Default::default() },
        ];
        for c in &ok {
            assert_eq!(respond("/home", c, fake).status, 200);
        }
        let bad = [
            Caller { referer: Some("https://evil.example/page"), ..Default::default() },
            Caller { origin: Some("https://evil.example"), ..Default::default() },
            Caller { origin: Some("null"), ..Default::default() },
            Caller { referer: Some("http://guppy.localhost.evil.example/"), ..Default::default() },
            Caller { referer: Some("http://evil.example/http://guppy.localhost/"), ..Default::default() },
            Caller { referer: Some("garbage"), ..Default::default() },
            Caller { site: Some("cross-site"), ..Default::default() },
            Caller { dest: Some("iframe"), ..Default::default() },
            Caller { origin: Some("http://guppy.localhost"), referer: Some("https://evil.example/"), ..Default::default() },
        ];
        for c in &bad {
            let r = respond("/home", c, fake);
            assert_eq!((r.status, r.body.as_slice()), (403, b"Forbidden".as_slice()));
        }
    }

    #[test]
    fn only_the_reader_page_may_load_remote_images() {
        let reader = csp_for("/reader");
        assert_eq!(csp_for("/reader.html"), reader);
        assert_ne!(reader, CSP);
        assert!(reader.contains("img-src 'self' data: http: https:"));
        assert_eq!(reader.replace(" http: https:", ""), CSP);
        for other in ["/home", "/settings", "/error", "/history", "/reader.js", "/tokens.css", "/nothing"] {
            assert_eq!(csp_for(other), CSP, "{other}");
        }
    }

    #[test]
    fn the_reader_page_is_served_with_its_query() {
        assert_eq!(to_webview_url("guppy://reader?u=https%3A%2F%2Fa.test%2Fx"), "http://guppy.localhost/reader?u=https%3A%2F%2Fa.test%2Fx");
        assert_eq!(from_webview_url("http://guppy.localhost/reader?u=https%3A%2F%2Fa.test%2Fx"), "guppy://reader?u=https%3A%2F%2Fa.test%2Fx");
        assert_eq!(route("/reader"), Route::Page("reader.html".to_string()));
    }

    #[test]
    fn every_page_and_its_assets_exist_on_disk() {
        for page in PAGES {
            let r = respond(&format!("/{page}"), &Caller::default(), disk);
            assert_eq!(r.status, 200, "{page}");
            let html = String::from_utf8(r.body).unwrap();
            for attr in ["src=\"", "href=\""] {
                for part in html.split(attr).skip(1) {
                    let target = part.split('"').next().unwrap();
                    if target.starts_with("http") || target.starts_with("data:") || target.starts_with('#') {
                        continue;
                    }
                    let name = target.trim_start_matches("../");
                    let bundled = name == "tauri-bridge.js";
                    let served = respond(&format!("/{name}"), &Caller::default(), disk).status == 200;
                    assert!(served || bundled, "{page}: {target}");
                }
            }
        }
    }
}
