// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::state::AppState;
use crate::{i18n, labels, tabs, webview2};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Webview, WebviewUrl, Window, WindowBuilder, WindowEvent};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Input::KeyboardAndMouse::EnableWindow;

const DIALOG_PAGE: &str = "src/auth/auth.html";
const MAX_REALM: usize = 100;
const MAX_FIELD: usize = 1000;
const WIDTH: f64 = 440.0;
const HEIGHT: f64 = 360.0;
const RETRY: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, PartialEq)]
pub struct Login {
    pub scope: u64,
    pub site: String,
    pub realm: String,
}

impl Login {
    fn key(&self) -> String {
        format!("{}|{}|{}", self.scope, self.site, self.realm)
    }
}

pub fn normalize_realm(realm: &str) -> String {
    let plain: String = realm
        .chars()
        .map(|c| if c.is_control() || ('\u{202a}'..='\u{202e}').contains(&c) || ('\u{2066}'..='\u{2069}').contains(&c) { ' ' } else { c })
        .collect();
    plain.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_REALM).collect()
}

pub fn describe_login(uri: &str, realm: Option<&str>) -> Login {
    let site = url::Url::parse(uri).ok().filter(|u| matches!(u.scheme(), "http" | "https")).map(|u| u.origin().ascii_serialization());
    Login { scope: 0, site: site.unwrap_or_default(), realm: normalize_realm(realm.unwrap_or_default()) }
}

#[derive(Deserialize)]
pub struct Answer {
    user: String,
    pass: String,
    remember: Option<bool>,
}

impl Answer {
    fn is_valid(&self) -> bool {
        self.user.chars().count() <= MAX_FIELD && self.pass.chars().count() <= MAX_FIELD
    }
}

#[derive(Clone)]
pub struct Challenge {
    pub id: u64,
    pub tab: u64,
    pub uri: String,
    pub login: Login,
}

struct Saved {
    user: String,
    pass: String,
    remember: bool,
    tab: u64,
}

#[derive(Default)]
struct Inner {
    queue: VecDeque<Challenge>,
    current: Option<Challenge>,
    saved: HashMap<String, Saved>,
    sent: HashMap<String, Instant>,
    last_id: u64,
    started: HashMap<u64, String>,
    owners: HashMap<u64, u64>,
}

#[derive(Default)]
pub struct Auth(Mutex<Inner>);

impl Auth {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn lookup(&self, login: &Login, uri: &str, now: Instant) -> Option<(String, String)> {
        let mut inner = self.lock();
        inner.sent.retain(|_, at| now.duration_since(*at) <= RETRY);
        let key = login.key();
        let attempt = format!("{key}|{uri}");
        if !inner.saved.contains_key(&key) {
            return None;
        }
        if inner.sent.contains_key(&attempt) {
            inner.saved.remove(&key);
            return None;
        }
        inner.sent.insert(attempt, now);
        inner.saved.get(&key).map(|s| (s.user.clone(), s.pass.clone()))
    }

    pub fn forget_scope(&self, scope: u64) {
        let mut inner = self.lock();
        let prefix = format!("{scope}|");
        inner.saved.retain(|key, _| !key.starts_with(&prefix));
        inner.sent.retain(|attempt, _| !attempt.starts_with(&prefix));
    }

    pub fn enqueue(&self, tab: u64, uri: &str, login: Login) {
        let mut inner = self.lock();
        let key = login.key();
        if inner.current.iter().chain(inner.queue.iter()).any(|c| c.tab == tab && c.login.key() == key) {
            return;
        }
        inner.last_id += 1;
        let id = inner.last_id;
        inner.queue.push_back(Challenge { id, tab, uri: uri.to_string(), login });
    }

    pub fn advance(&self) -> Option<Challenge> {
        let mut inner = self.lock();
        if inner.current.is_some() {
            return None;
        }
        inner.current = inner.queue.pop_front();
        inner.current.clone()
    }

    pub fn bind(&self, dialog: u64, window: u64) {
        self.lock().owners.insert(dialog, window);
    }

    pub fn unbind(&self, dialog: u64) -> Option<u64> {
        self.lock().owners.remove(&dialog)
    }

    pub fn current(&self) -> Option<Challenge> {
        self.lock().current.clone()
    }

    pub fn finish(&self, id: u64, answer: Option<Answer>) -> Option<Challenge> {
        let mut inner = self.lock();
        if inner.current.as_ref()?.id != id {
            return None;
        }
        let challenge = inner.current.take()?;
        if let Some(a) = answer {
            let key = challenge.login.key();
            inner.sent.retain(|attempt, _| !attempt.starts_with(&format!("{key}|")));
            inner.saved.insert(key, Saved { user: a.user, pass: a.pass, remember: a.remember == Some(true), tab: challenge.tab });
        }
        Some(challenge)
    }

    pub fn drop_tab(&self, tab: u64) -> Option<u64> {
        let mut inner = self.lock();
        inner.queue.retain(|c| c.tab != tab);
        if inner.current.as_ref()?.tab != tab {
            return None;
        }
        inner.current.take().map(|c| c.id)
    }

    pub fn loaded(&self, tab: u64) {
        self.lock().saved.retain(|_, s| s.remember || s.tab != tab);
    }

    pub fn started(&self, tab: u64, url: &str) -> bool {
        self.lock().started.insert(tab, url.to_string()).is_some_and(|before| before != url)
    }

    #[cfg(test)]
    pub fn forget(&self) {
        let mut inner = self.lock();
        inner.saved.clear();
        inner.sent.clear();
    }
}

pub fn watch(app: &AppHandle, webview: &Webview, tab: u64) {
    let app = app.clone();
    webview2::watch_auth(webview, move |uri, challenge| {
        let state = app.state::<AppState>();
        let mut login = describe_login(uri, webview2::challenge_field(challenge, "realm").as_deref());
        login.scope = state.private_window_of_tab(tab).unwrap_or(0);
        if let Some(found) = state.auth.lookup(&login, uri, Instant::now()) {
            return Some(found);
        }
        state.auth.enqueue(tab, uri, login);
        open_next(&app);
        None
    });
}

pub fn navigated(app: &AppHandle, tab: u64, url: &str) {
    if app.state::<AppState>().auth.started(tab, url) {
        forget_tab(app, tab);
    }
}

pub fn closed(app: &AppHandle, tab: u64) {
    app.state::<AppState>().auth.0.lock().unwrap_or_else(|e| e.into_inner()).started.remove(&tab);
    forget_tab(app, tab);
}

fn forget_tab(app: &AppHandle, tab: u64) {
    if let Some(id) = app.state::<AppState>().auth.drop_tab(tab) {
        close_dialog(app, id);
        open_next(app);
    }
}

pub fn loaded(app: &AppHandle, tab: u64) {
    app.state::<AppState>().auth.loaded(tab);
}

fn open_next(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(challenge) = app.state::<AppState>().auth.advance() {
            if open_dialog(&app, &challenge).is_ok() {
                return;
            }
            app.state::<AppState>().auth.finish(challenge.id, None);
        }
    });
}

pub fn set_enabled(app: &AppHandle, window: u64, enabled: bool) {
    if let Some(owner) = app.get_window(&labels::win(window)) {
        if let Ok(hwnd) = owner.hwnd() {
            let _ = unsafe { EnableWindow(HWND(hwnd.0), enabled) };
        }
    }
}

pub fn modal(app: &AppHandle, owner: u64, label: &str, title: &str, page: &str, (width, height): (f64, f64)) -> Result<Window, String> {
    let main = app.get_window(&labels::win(owner)).ok_or("no such window")?;
    let scale = main.scale_factor().map_err(|e| e.to_string())?;
    let at = main.outer_position().map_err(|e| e.to_string())?.to_logical::<f64>(scale);
    let size = main.inner_size().map_err(|e| e.to_string())?.to_logical::<f64>(scale);
    let (x, y) = (at.x + (size.width - width) / 2.0, at.y + (size.height - height).clamp(0.0, 80.0));
    let window = WindowBuilder::new(app, label)
        .title(title)
        .inner_size(width, height)
        .position(x, y)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .skip_taskbar(true)
        .background_color(crate::theme::background(&crate::theme::current(app)))
        .parent(&main)
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;
    let content = crate::theme::style(app, WebviewBuilder::new(label, WebviewUrl::App(page.into())));
    window.add_child(content, LogicalPosition::new(0.0, 0.0), LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
    if let Some(webview) = app.get_webview(label) {
        webview2::lock_down(&webview, None);
    }
    Ok(window)
}

fn open_dialog(app: &AppHandle, challenge: &Challenge) -> Result<(), String> {
    let state = app.state::<AppState>();
    let owner = state.windows().owner_of_tab(challenge.tab).ok_or("no window for the tab")?;
    let label = labels::auth(challenge.id);
    let title = i18n::translate(app.state::<AppState>().language(), "auth.title", &[]);
    state.auth.bind(challenge.id, owner);
    set_enabled(app, owner, false);
    let window = modal(app, owner, &label, &title, DIALOG_PAGE, (WIDTH, HEIGHT)).inspect_err(|_| {
        state.auth.unbind(challenge.id);
        set_enabled(app, owner, true);
    })?;
    if let Some(webview) = app.get_webview(&label) {
        crate::context_menu::watch(app, &webview);
    }
    let closing = app.clone();
    let id = challenge.id;
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            finish(&closing, id, None);
        }
    });
    let _ = window.set_focus();
    Ok(())
}

fn close_dialog(app: &AppHandle, id: u64) {
    if let Some(owner) = app.state::<AppState>().auth.unbind(id) {
        set_enabled(app, owner, true);
    }
    if let Some(window) = app.get_window(&labels::auth(id)) {
        let _ = window.close();
    }
}

pub fn finish(app: &AppHandle, id: u64, answer: Option<Answer>) {
    let answered = answer.is_some();
    let Some(challenge) = app.state::<AppState>().auth.finish(id, answer) else { return };
    close_dialog(app, id);
    if answered {
        resume(app, &challenge);
    }
    open_next(app);
}

fn resume(app: &AppHandle, challenge: &Challenge) {
    let Some(webview) = app.get_webview(&tabs::tab_label(challenge.tab)) else { return };
    let page = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        windows.tab(challenge.tab).and_then(|t| t.nav_url.clone())
    };
    match challenge.uri.parse::<tauri::Url>() {
        Ok(target) if page.as_deref() == Some(challenge.uri.as_str()) => {
            let _ = webview.navigate(target);
        }
        _ => {
            let _ = webview.reload();
        }
    }
}

pub fn info(app: &AppHandle) -> Result<Value, String> {
    let state = app.state::<AppState>();
    let challenge = state.auth.current().ok_or("no question open")?;
    Ok(json!({ "site": challenge.login.site, "realm": challenge.login.realm, "proxy": false, "i18n": state.i18n_get(None)? }))
}

pub fn answer(app: &AppHandle, label: &str, answer: Option<Answer>) -> Result<(), String> {
    if answer.as_ref().is_some_and(|a| !a.is_valid()) {
        return Err("invalid answer".into());
    }
    let open = app.state::<AppState>().auth.current().filter(|c| labels::auth(c.id) == label).ok_or("no question open")?;
    finish(app, open.id, answer);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn login(uri: &str, realm: &str) -> Login {
        describe_login(uri, Some(realm))
    }

    fn answer(user: &str, pass: &str, remember: bool) -> Option<Answer> {
        Some(Answer { user: user.into(), pass: pass.into(), remember: Some(remember) })
    }

    fn sign_in(auth: &Auth, tab: u64, uri: &str, given: Option<Answer>) -> Challenge {
        auth.enqueue(tab, uri, login(uri, "R"));
        let open = auth.advance().unwrap();
        auth.finish(open.id, given);
        open
    }

    #[test]
    fn the_site_is_the_origin_of_the_request() {
        assert_eq!(login("http://127.0.0.1:8080/a/b?x=1", "R"), Login { scope: 0, site: "http://127.0.0.1:8080".into(), realm: "R".into() });
        assert_eq!(login("https://example.com/x", "").site, "https://example.com");
        assert_eq!(login("https://example.com:8443/x", "").site, "https://example.com:8443");
        assert_eq!(login("file:///x", "").site, "");
        assert_eq!(login("not a url", "").site, "");
        assert_eq!(describe_login("http://h/", None).realm, "");
    }

    #[test]
    fn the_realm_is_one_bounded_line_of_plain_text() {
        assert_eq!(normalize_realm("  My   Realm \n"), "My Realm");
        assert_eq!(normalize_realm("a\u{0}b\u{202e}c\u{2067}d"), "a b c d");
        assert_eq!(normalize_realm(&"x".repeat(500)).chars().count(), 100);
        assert_eq!(normalize_realm(""), "");
    }

    #[test]
    fn an_answer_is_two_bounded_strings_or_nothing() {
        let fine = serde_json::from_value::<Option<Answer>>(json!({"user": "u", "pass": "p", "remember": true})).unwrap().unwrap();
        assert!(fine.is_valid());
        assert!(serde_json::from_value::<Option<Answer>>(json!(null)).unwrap().is_none());
        for bad in [json!({}), json!({"user": "u"}), json!({"user": 1, "pass": "p"}), json!({"user": "u", "pass": "p", "remember": "yes"}), json!("x")] {
            assert!(serde_json::from_value::<Option<Answer>>(bad).is_err());
        }
        assert!(!answer("u", &"p".repeat(1001), false).unwrap().is_valid());
        assert!(answer("u", &"p".repeat(1000), false).unwrap().is_valid());
    }

    #[test]
    fn questions_are_served_one_after_the_other_in_arrival_order() {
        let auth = Auth::default();
        auth.enqueue(1, "http://a:1/", login("http://a:1/", "R"));
        auth.enqueue(2, "http://b:1/", login("http://b:1/", "R"));
        let first = auth.advance().unwrap();
        assert_eq!((first.tab, first.login.site.as_str()), (1, "http://a:1"));
        assert!(auth.advance().is_none(), "no second question while one is open");
        assert!(auth.finish(first.id + 1, None).is_none(), "only the open question can be answered");
        assert_eq!(auth.finish(first.id, None).unwrap().tab, 1);
        assert_eq!(auth.advance().unwrap().tab, 2);
        assert!(auth.finish(first.id, None).is_none(), "an answer counts once");
    }

    #[test]
    fn a_tab_asking_again_for_the_same_origin_and_realm_adds_nothing() {
        let auth = Auth::default();
        auth.enqueue(1, "http://a:1/pic1.png", login("http://a:1/pic1.png", "R"));
        auth.enqueue(1, "http://a:1/pic2.png", login("http://a:1/pic2.png", "R"));
        auth.enqueue(1, "http://a:1/pic3.png", login("http://a:1/pic3.png", "Other"));
        auth.enqueue(2, "http://a:1/pic1.png", login("http://a:1/pic1.png", "R"));
        let mut tabs = Vec::new();
        while let Some(open) = auth.advance() {
            tabs.push((open.tab, open.login.realm.clone()));
            auth.finish(open.id, None);
        }
        assert_eq!(tabs, [(1, "R".to_string()), (1, "Other".to_string()), (2, "R".to_string())]);
    }

    #[test]
    fn a_dialog_remembers_the_window_it_blocks_until_it_closes() {
        let auth = Auth::default();
        auth.bind(1, 2);
        auth.bind(2, 3);
        assert_eq!((auth.unbind(1), auth.unbind(1), auth.unbind(2)), (Some(2), None, Some(3)));
    }

    #[test]
    fn closing_or_leaving_a_tab_drops_its_questions_only() {
        let auth = Auth::default();
        auth.enqueue(1, "http://a:1/", login("http://a:1/", "R"));
        auth.enqueue(2, "http://b:1/", login("http://b:1/", "R"));
        auth.enqueue(1, "http://c:1/", login("http://c:1/", "R"));
        let open = auth.advance().unwrap();
        assert_eq!(auth.drop_tab(1), Some(open.id));
        assert!(auth.current().is_none());
        assert_eq!(auth.advance().unwrap().tab, 2);
        assert_eq!(auth.drop_tab(1), None);
        assert_eq!(auth.current().unwrap().tab, 2);
        assert_eq!(auth.drop_tab(2).is_some(), true);
        assert!(auth.advance().is_none());
    }

    #[test]
    fn remembered_credentials_are_reused_for_the_same_origin_and_realm_only() {
        let (auth, now) = (Auth::default(), Instant::now());
        sign_in(&auth, 1, "http://h:1/a", answer("u", "p", true));
        let reused = auth.lookup(&login("http://h:1/other", "R"), "http://h:1/other", now);
        assert_eq!(reused, Some(("u".to_string(), "p".to_string())));
        assert!(auth.lookup(&login("http://h:1/x", "Other realm"), "http://h:1/x", now).is_none());
        assert!(auth.lookup(&login("http://h2:1/x", "R"), "http://h2:1/x", now).is_none());
        auth.loaded(1);
        assert!(auth.lookup(&login("http://h:1/third", "R"), "http://h:1/third", now).is_some(), "a page load does not forget them");
    }

    #[test]
    fn a_login_remembered_in_a_private_window_is_served_to_that_window_only() {
        let (auth, now) = (Auth::default(), Instant::now());
        let scoped = |uri: &str, scope: u64| Login { scope, ..login(uri, "R") };
        auth.enqueue(1, "http://h:1/a", scoped("http://h:1/a", 5));
        let open = auth.advance().unwrap();
        auth.finish(open.id, answer("u", "p", true));
        assert!(auth.lookup(&scoped("http://h:1/b", 5), "http://h:1/b", now).is_some());
        assert!(auth.lookup(&scoped("http://h:1/b", 0), "http://h:1/c", now).is_none(), "not served to a normal window");
        assert!(auth.lookup(&scoped("http://h:1/b", 6), "http://h:1/d", now).is_none(), "not served to another private window");
        auth.forget_scope(5);
        assert!(auth.lookup(&scoped("http://h:1/b", 5), "http://h:1/e", now).is_none(), "gone with its window");
    }

    #[test]
    fn credentials_not_remembered_are_forgotten_when_the_tab_stops_loading() {
        let (auth, now) = (Auth::default(), Instant::now());
        sign_in(&auth, 1, "http://h:1/", answer("u", "p", false));
        assert!(auth.lookup(&login("http://h:1/", "R"), "http://h:1/", now).is_some(), "the retry of the page uses them");
        auth.loaded(2);
        assert!(auth.lookup(&login("http://h:1/img", "R"), "http://h:1/img", now).is_some(), "another tab does not clear them");
        auth.loaded(1);
        assert!(auth.lookup(&login("http://h:1/again", "R"), "http://h:1/again", now).is_none());
    }

    #[test]
    fn a_refusal_drops_the_credentials_so_the_question_comes_back() {
        let (auth, now) = (Auth::default(), Instant::now());
        sign_in(&auth, 1, "http://h:1/", answer("u", "bad", true));
        let here = login("http://h:1/", "R");
        assert_eq!(auth.lookup(&here, "http://h:1/", now), Some(("u".to_string(), "bad".to_string())));
        assert!(auth.lookup(&here, "http://h:1/", now + Duration::from_secs(1)).is_none(), "the same URL asking again = refused");
        assert!(auth.lookup(&here, "http://h:1/", now + Duration::from_secs(2)).is_none(), "and they are gone");
        sign_in(&auth, 1, "http://h:1/", answer("u", "good", true));
        assert_eq!(auth.lookup(&here, "http://h:1/", now + Duration::from_secs(3)), Some(("u".to_string(), "good".to_string())), "the same URL, with the new pair, is tried again");
        assert_eq!(auth.lookup(&here, "http://h:1/b", now + Duration::from_secs(3)), Some(("u".to_string(), "good".to_string())), "the new pair replaced the old one");
    }

    #[test]
    fn an_old_attempt_is_not_a_refusal() {
        let (auth, now) = (Auth::default(), Instant::now());
        sign_in(&auth, 1, "http://h:1/", answer("u", "p", true));
        let here = login("http://h:1/", "R");
        assert!(auth.lookup(&here, "http://h:1/", now).is_some());
        assert!(auth.lookup(&here, "http://h:1/", now + RETRY + Duration::from_secs(1)).is_some());
    }

    #[test]
    fn cancelling_keeps_nothing_and_forget_purges() {
        let (auth, now) = (Auth::default(), Instant::now());
        sign_in(&auth, 1, "http://h:1/", None);
        assert!(auth.lookup(&login("http://h:1/", "R"), "http://h:1/", now).is_none());
        sign_in(&auth, 1, "http://h:1/", answer("u", "p-secret", true));
        auth.forget();
        assert!(auth.lookup(&login("http://h:1/x", "R"), "http://h:1/x", now).is_none());
    }

    #[test]
    fn only_a_different_page_makes_a_tab_move_on() {
        let auth = Auth::default();
        assert!(!auth.started(1, "http://h:1/"));
        assert!(!auth.started(1, "http://h:1/"), "the cancelled request restarts the same page");
        assert!(auth.started(1, "http://h:1/other"));
        assert!(!auth.started(2, "http://h:1/other"), "tabs are independent");
    }

    #[test]
    fn the_dialog_page_ships_with_the_ui_bundle() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        assert!(root.join(DIALOG_PAGE).is_file());
        let build = std::fs::read_to_string(root.join("tools/build-ui.js")).unwrap();
        assert!(build.contains("'src/auth'"));
    }
}
