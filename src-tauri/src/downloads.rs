// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use crate::history::now_ms;
use crate::state::AppState;
use crate::storage::JsonStore;
use crate::{tabs, webview2};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Webview};

pub const MAX_ENTRIES: usize = 500;
const WRITE_DELAY: Duration = Duration::from_millis(500);
const MAX_NAME: usize = 200;
const MAX_EXT: usize = 20;
const RESERVED: [&str; 22] = [
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Progressing,
    Paused,
    Completed,
    Cancelled,
    Interrupted,
}

impl State {
    fn active(self) -> bool {
        matches!(self, State::Progressing | State::Paused)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wv {
    Progressing,
    Interrupted,
    Completed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Pause,
    Resume,
    Cancel,
}

const RUNNABLE: [&str; 44] = [
    "exe", "msi", "msix", "appx", "bat", "cmd", "com", "scr", "pif", "lnk", "ps1", "psm1", "vbs", "vbe", "vb", "wsf", "wsh", "ws", "wsc", "js", "jse", "jar", "hta", "reg", "cpl", "msc", "dll", "sh", "url", "msp", "mst", "scf", "inf",
    "gadget", "application", "appref-ms", "py", "pyw", "bas", "chm", "diagcab", "settingcontent-ms", "ps1xml", "psc1",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    #[serde(flatten)]
    entry: Entry,
    live: bool,
    resumable: bool,
    missing: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub url: String,
    pub save_path: String,
    pub total_bytes: i64,
    pub received_bytes: i64,
    pub state: State,
    pub started_at: i64,
    #[serde(default)]
    pub ended_at: Option<i64>,
}

pub fn is_runnable(path: &str) -> bool {
    let name = Path::new(path.trim_end_matches(['.', ' '])).extension().map(|e| e.to_string_lossy().trim().to_ascii_lowercase());
    name.is_some_and(|ext| RUNNABLE.contains(&ext.as_str()))
}

pub fn sanitize_name(raw: &str) -> String {
    let mapped: String = raw.chars().map(|c| if "\\/:*?\"<>|".contains(c) || c < ' ' { '_' } else { c }).collect();
    let mut name = mapped.trim_end_matches(['.', ' ']).trim_start_matches(' ').to_string();
    if name.is_empty() || name.chars().all(|c| c == '.') {
        name = "download".into();
    }
    let stem = name.split('.').next().unwrap_or_default().trim().to_ascii_lowercase();
    if RESERVED.contains(&stem.as_str()) {
        name.insert(0, '_');
    }
    if name.chars().count() > MAX_NAME {
        let ext: String = Path::new(&name).extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default().chars().take(MAX_EXT).collect();
        let keep = MAX_NAME - ext.chars().count();
        name = name.chars().take(keep).chain(ext.chars()).collect();
    }
    name
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = bytes.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok());
        match (bytes[i], hex) {
            (b'%', Some(byte)) => {
                out.push(byte);
                i += 3;
            }
            (byte, _) => {
                out.push(byte);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn requested_name(disposition: &str, url: &str, suggested: &str) -> String {
    let param = |key: &str| {
        let lower = disposition.to_ascii_lowercase();
        let at = lower.find(key)? + key.len();
        let rest = disposition[at..].trim_start();
        let value = match rest.strip_prefix('"') {
            Some(quoted) => quoted.split('"').next()?,
            None => rest.split(';').next()?.trim(),
        };
        (!value.is_empty()).then(|| value.to_string())
    };
    let encoded = param("filename*=").map(|v| percent_decode(v.rsplit("''").next().unwrap_or_default()));
    let plain = || param("filename=");
    let from_url = || {
        let parsed = url::Url::parse(url).ok()?;
        let last = parsed.path_segments()?.next_back()?;
        (!last.is_empty()).then(|| percent_decode(last))
    };
    encoded.or_else(plain).or_else(from_url).unwrap_or_else(|| suggested.to_string())
}

pub fn unique_path(dir: &Path, name: &str, taken: impl Fn(&Path) -> bool) -> PathBuf {
    let (base, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    let mut candidate = dir.join(name);
    let mut i = 1;
    while taken(&candidate) {
        candidate = if i < 10000 { dir.join(format!("{base} ({i}){ext}")) } else { dir.join(format!("{base} ({}){ext}", uuid::Uuid::new_v4())) };
        i += 1;
    }
    candidate
}

pub fn next_state(wv: Wv, resumable: bool, paused: bool) -> State {
    match wv {
        Wv::Completed => State::Completed,
        Wv::Interrupted if !resumable => State::Interrupted,
        _ if paused => State::Paused,
        Wv::Interrupted => State::Interrupted,
        Wv::Progressing => State::Progressing,
    }
}

fn cap(entries: &mut Vec<Entry>) {
    let mut i = entries.len();
    while i > 0 && entries.len() > MAX_ENTRIES {
        i -= 1;
        if !entries[i].state.active() {
            entries.remove(i);
        }
    }
}

pub fn resolve_dir(forced: Option<&str>, user_data: &Path, tmp: &Path, fallback: PathBuf) -> PathBuf {
    let lower = |p: &Path| PathBuf::from(p.to_string_lossy().to_lowercase());
    match forced {
        Some(dir) if !dir.is_empty() && lower(user_data).starts_with(lower(tmp)) => PathBuf::from(dir),
        _ => fallback,
    }
}

struct Live {
    op: u64,
    tab: u64,
    paused: bool,
}

#[derive(Default)]
struct Inner {
    entries: Vec<Entry>,
    live: HashMap<String, Live>,
    reserved: HashSet<PathBuf>,
    private: HashMap<PathBuf, (u64, Option<u64>)>,
    retired: HashSet<u64>,
    written: Option<Instant>,
    changed: bool,
}

impl Inner {
    fn persist(&mut self, store: &JsonStore, force: bool, at: Instant) {
        if force || self.written.is_none_or(|w| at.duration_since(w) >= WRITE_DELAY) {
            let _ = store.write(&serde_json::to_value(&self.entries).unwrap_or_default());
            self.written = Some(at);
            self.changed = true;
        }
    }

    fn finish(&mut self, id: &str) {
        self.live.remove(id);
        if let Some(path) = self.entries.iter().find(|e| e.id == id).map(|e| PathBuf::from(&e.save_path)) {
            self.reserved.remove(&path);
        }
    }
}

pub struct Downloads {
    store: JsonStore,
    user_data: PathBuf,
    inner: Mutex<Inner>,
}

impl Downloads {
    pub fn new(store: JsonStore, user_data: PathBuf) -> Self {
        let raw = store.read();
        let items = raw.as_array().cloned().unwrap_or_default();
        let mut entries: Vec<Entry> = items.into_iter().filter_map(|item| serde_json::from_value(item).ok()).take(MAX_ENTRIES).collect();
        let mut changed = raw.as_array().is_some_and(|a| a.len() != entries.len());
        for entry in entries.iter_mut().filter(|e| e.state.active()) {
            entry.state = State::Interrupted;
            entry.ended_at = entry.ended_at.or(Some(now_ms()));
            changed = true;
        }
        if changed {
            let _ = store.write(&serde_json::to_value(&entries).unwrap_or_default());
        }
        Self { store, user_data, inner: Mutex::new(Inner { entries, ..Inner::default() }) }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn folder(&self, fallback: Option<PathBuf>) -> PathBuf {
        let forced = std::env::var("GUPPY_DOWNLOADS_DIR").ok();
        resolve_dir(forced.as_deref(), &self.user_data, &std::env::temp_dir(), fallback.unwrap_or_else(|| self.user_data.join("downloads")))
    }

    pub fn plan(&self, dir: &Path, raw_name: &str, private_tab: Option<u64>) -> PathBuf {
        let _ = std::fs::create_dir_all(dir);
        let mut inner = self.lock();
        let path = unique_path(dir, &sanitize_name(raw_name), |p| inner.reserved.contains(p) || p.exists());
        inner.reserved.insert(path.clone());
        if let Some(tab) = private_tab {
            inner.private.insert(path.clone(), (tab, None));
        }
        path
    }

    pub fn claim_private(&self, path: &Path, op: u64) -> bool {
        self.lock().private.get_mut(path).map(|p| p.1 = Some(op)).is_some()
    }

    pub fn private_event(&self, op: u64, ended: bool) -> bool {
        let mut inner = self.lock();
        let Some(path) = inner.private.iter().find(|(_, p)| p.1 == Some(op)).map(|(path, _)| path.clone()) else { return false };
        if ended {
            inner.private.remove(&path);
            inner.reserved.remove(&path);
        }
        true
    }

    pub fn begin(&self, path: &Path, url: &str, total: i64, op: u64, tab: u64, at: Instant) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let entry = Entry {
            id: id.clone(),
            name,
            url: url.into(),
            save_path: path.to_string_lossy().into_owned(),
            total_bytes: total,
            received_bytes: 0,
            state: State::Progressing,
            started_at: now_ms(),
            ended_at: None,
        };
        let mut inner = self.lock();
        inner.reserved.insert(path.to_path_buf());
        inner.entries.insert(0, entry);
        cap(&mut inner.entries);
        inner.live.insert(id.clone(), Live { op, tab, paused: false });
        inner.persist(&self.store, true, at);
        id
    }

    pub fn update(&self, op: u64, received: i64, total: i64, wv: Option<(Wv, bool)>, at: Instant) -> Option<u64> {
        let mut inner = self.lock();
        let (id, tab, paused) = inner.live.iter().find(|(_, l)| l.op == op).map(|(id, l)| (id.clone(), l.tab, l.paused))?;
        let entry = inner.entries.iter_mut().find(|e| e.id == id)?;
        let restarted = received < entry.received_bytes;
        if !restarted {
            entry.received_bytes = received;
        }
        if total > 0 {
            entry.total_bytes = total;
        }
        let before = entry.state;
        let mut finished = false;
        if restarted {
            entry.state = State::Interrupted;
            entry.ended_at = Some(now_ms());
            finished = true;
        } else if let Some((wv, resumable)) = wv {
            entry.state = next_state(wv, resumable, paused);
            finished = entry.state == State::Completed || (entry.state == State::Interrupted && !resumable);
            if finished {
                entry.ended_at = Some(now_ms());
            }
        }
        let changed = entry.state != before;
        if finished {
            inner.finish(&id);
        }
        inner.persist(&self.store, changed || finished, at);
        Some(tab)
    }

    pub fn request(&self, id: &str, action: Action, at: Instant) -> Option<(u64, u64)> {
        let mut inner = self.lock();
        let (op, tab) = inner.live.get(id).map(|l| (l.op, l.tab))?;
        let entry = inner.entries.iter_mut().find(|e| e.id == id)?;
        match (action, entry.state) {
            (Action::Pause, State::Progressing) => entry.state = State::Paused,
            (Action::Resume, State::Paused | State::Interrupted) => entry.state = State::Progressing,
            (Action::Cancel, State::Progressing | State::Paused | State::Interrupted) => {
                entry.state = State::Cancelled;
                entry.ended_at = Some(now_ms());
            }
            _ => return None,
        }
        match action {
            Action::Cancel => inner.finish(id),
            _ => inner.live.get_mut(id)?.paused = action == Action::Pause,
        }
        inner.persist(&self.store, true, at);
        Some((op, tab))
    }

    #[cfg(any(test, feature = "e2e"))]
    pub fn list(&self) -> Vec<Entry> {
        self.lock().entries.clone()
    }

    pub fn view(&self) -> Vec<View> {
        let inner = self.lock();
        inner
            .entries
            .iter()
            .map(|entry| {
                let live = inner.live.contains_key(&entry.id);
                let missing = entry.state == State::Completed && !Path::new(&entry.save_path).exists();
                View { live, resumable: live && entry.state != State::Progressing, missing, entry: entry.clone() }
            })
            .collect()
    }

    pub fn finished_file(&self, id: &str) -> Option<PathBuf> {
        let inner = self.lock();
        let entry = inner.entries.iter().find(|e| e.id == id && e.state == State::Completed)?;
        Path::new(&entry.save_path).exists().then(|| PathBuf::from(&entry.save_path))
    }

    pub fn remove(&self, id: &str) -> bool {
        let mut inner = self.lock();
        if inner.live.contains_key(id) {
            return false;
        }
        let before = inner.entries.len();
        inner.entries.retain(|e| e.id != id);
        let removed = inner.entries.len() != before;
        if removed {
            inner.persist(&self.store, true, Instant::now());
        }
        removed
    }

    pub fn clear_finished(&self) -> usize {
        let mut inner = self.lock();
        let before = inner.entries.len();
        let live: HashSet<String> = inner.live.keys().cloned().collect();
        inner.entries.retain(|e| live.contains(&e.id));
        let removed = before - inner.entries.len();
        if removed > 0 {
            inner.persist(&self.store, true, Instant::now());
        }
        removed
    }

    pub fn take_changed(&self) -> bool {
        std::mem::take(&mut self.lock().changed)
    }

    pub fn is_downloading(&self, tab: u64) -> bool {
        let inner = self.lock();
        inner.live.values().any(|l| l.tab == tab) || inner.private.values().any(|p| p.0 == tab)
    }

    pub fn abandon(&self, tabs: Option<&[u64]>, at: Instant) -> Vec<PathBuf> {
        let mut inner = self.lock();
        let ids: Vec<String> = inner.live.iter().filter(|(_, l)| tabs.is_none_or(|t| t.contains(&l.tab))).map(|(id, _)| id.clone()).collect();
        let mut files: Vec<PathBuf> = inner.private.iter().filter(|(_, p)| tabs.is_none_or(|t| t.contains(&p.0))).map(|(path, _)| path.clone()).collect();
        for path in &files {
            inner.private.remove(path);
            inner.reserved.remove(path);
        }
        for id in &ids {
            if let Some(entry) = inner.entries.iter_mut().find(|e| e.id == *id) {
                entry.state = State::Interrupted;
                entry.ended_at = Some(now_ms());
                files.push(PathBuf::from(&entry.save_path));
            }
            inner.finish(id);
        }
        if !ids.is_empty() {
            inner.persist(&self.store, true, at);
        }
        files
    }

    pub fn retire(&self, tab: u64) {
        self.lock().retired.insert(tab);
    }

    pub fn take_retired_idle(&self, tab: u64) -> bool {
        let mut inner = self.lock();
        let idle = !inner.live.values().any(|l| l.tab == tab);
        idle && inner.retired.remove(&tab)
    }
}

fn number(event: &Value, key: &str) -> i64 {
    event.get(key).and_then(Value::as_i64).unwrap_or_default()
}

fn webview_state(event: &Value) -> Option<(Wv, bool)> {
    let resumable = event.get("canResume").and_then(Value::as_bool).unwrap_or_default();
    match event.get("state")?.as_str()? {
        "progressing" => Some((Wv::Progressing, resumable)),
        "interrupted" => Some((Wv::Interrupted, resumable)),
        "completed" => Some((Wv::Completed, resumable)),
        _ => None,
    }
}

fn on_started(app: &AppHandle, tab: u64) {
    webview2::note_download_nav(tab);
    if tabs::is_fresh_extra(app, tab) {
        app.state::<AppState>().downloads.retire(tab);
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tabs::retire(&app, tab);
        });
    }
}

fn settle(app: &AppHandle, tab: u64) {
    let state = app.state::<AppState>();
    let busy = state.downloads.is_downloading(tab);
    tabs::update(app, tab, |t| t.downloading = busy);
    if !busy && state.downloads.take_retired_idle(tab) {
        if let Some(webview) = app.get_webview(&tabs::tab_label(tab)) {
            let _ = webview.close();
        }
    }
}

fn on_event(app: &AppHandle, tab: u64, event: Value) {
    #[cfg(feature = "e2e")]
    crate::e2e::note("download-event", event.clone());
    let state = app.state::<AppState>();
    let op = number(&event, "id") as u64;
    let kind = event.get("event").and_then(Value::as_str);
    let path = PathBuf::from(event.get("path").and_then(Value::as_str).unwrap_or_default());
    let ended = webview_state(&event).is_some_and(|(wv, resumable)| wv == Wv::Completed || (wv == Wv::Interrupted && !resumable));
    let private = if kind == Some("started") { state.downloads.claim_private(&path, op) } else { state.downloads.private_event(op, ended) };
    if private {
        if kind == Some("started") {
            on_started(app, tab);
        }
        settle(app, tab);
        return;
    }
    let touched = match kind {
        Some("started") => {
            let url = event.get("url").and_then(Value::as_str).unwrap_or_default();
            state.downloads.begin(&path, url, number(&event, "total"), op, tab, Instant::now());
            on_started(app, tab);
            Some(tab)
        }
        Some("progress") => state.downloads.update(op, number(&event, "received"), number(&event, "total"), None, Instant::now()),
        Some("state") => state.downloads.update(op, number(&event, "received"), number(&event, "total"), webview_state(&event), Instant::now()),
        _ => None,
    };
    notify(app);
    if let Some(tab) = touched {
        settle(app, tab);
    }
}

pub fn watch(app: &AppHandle, webview: &Webview, tab: u64) {
    let (app, webview) = (app.clone(), webview.clone());
    std::thread::spawn(move || {
        watch_now(&app, &webview, tab);
    });
}

fn watch_now(app: &AppHandle, webview: &Webview, tab: u64) {
    webview2::retry(webview2::READY_ATTEMPTS, webview2::READY_WAIT, || {
        let (planner, sink) = (app.clone(), app.clone());
        webview2::watch_downloads(
            webview,
            move |url, disposition, suggested| {
                let name = &requested_name(disposition, url, suggested);
                let state = planner.state::<AppState>();
                let dir = state.downloads.folder(planner.path().download_dir().ok());
                let private = state.windows().is_private_tab(tab);
                state.downloads.plan(&dir, name, private.then_some(tab))
            },
            move |event| on_event(&sink, tab, event),
        )
        .is_ok()
    });
}

pub fn window_closed(app: &AppHandle, tabs: &[u64]) {
    let files = app.state::<AppState>().downloads.abandon(Some(tabs), Instant::now());
    if files.is_empty() {
        return;
    }
    notify(app);
    std::thread::spawn(move || {
        for _ in 0..40 {
            files.iter().for_each(|f| drop(std::fs::remove_file(f)));
            if files.iter().all(|f| !f.exists()) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
    });
}

pub fn quit(app: &AppHandle) {
    app.state::<AppState>().downloads.abandon(None, Instant::now());
}

pub fn notify(app: &AppHandle) {
    if app.state::<AppState>().downloads.take_changed() {
        let _ = app.emit("downloads:changed", ());
    }
}

#[cfg(not(feature = "e2e"))]
fn shell(path: &Path, reveal: bool) -> bool {
    if reveal {
        tauri_plugin_opener::reveal_item_in_dir(path).is_ok()
    } else {
        tauri_plugin_opener::open_path(path, None::<&str>).is_ok()
    }
}

#[cfg(feature = "e2e")]
fn shell(path: &Path, reveal: bool) -> bool {
    crate::e2e::note("download-shell", serde_json::json!({ "path": path.to_string_lossy(), "reveal": reveal }));
    true
}

pub fn open(app: &AppHandle, id: &str, reveal: bool) -> bool {
    let Some(path) = app.state::<AppState>().downloads.finished_file(id) else { return false };
    shell(&path, reveal || is_runnable(&path.to_string_lossy()))
}

pub fn act(app: &AppHandle, id: &str, action: Action) -> bool {
    let Some((op, tab)) = app.state::<AppState>().downloads.request(id, action, Instant::now()) else { return false };
    notify(app);
    let name = match action {
        Action::Pause => "pause",
        Action::Resume => "resume",
        Action::Cancel => "cancel",
    };
    app.get_webview(&tabs::tab_label(tab)).and_then(|w| webview2::control_download(&w, op, name)).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;
    use serde_json::json;

    fn engine() -> (Downloads, PathBuf) {
        let dir = tmp();
        (Downloads::new(JsonStore::new(dir.join("downloads.json"), json!([])), dir.clone()), dir)
    }

    fn start(d: &Downloads, dir: &Path, name: &str, op: u64) -> String {
        let path = d.plan(&dir.join("dl"), name, None);
        d.begin(&path, "https://a.test/f.bin", 1000, op, 1, Instant::now())
    }

    fn on_disk(dir: &Path) -> Vec<Value> {
        serde_json::from_str(&std::fs::read_to_string(dir.join("downloads.json")).unwrap()).unwrap()
    }

    #[test]
    fn names_are_safe_on_every_platform() {
        assert_eq!(sanitize_name("a/b\\c:d*e?f\"g<h>i|j.txt"), "a_b_c_d_e_f_g_h_i_j.txt");
        assert_eq!(sanitize_name("x\u{1}y.bin"), "x_y.bin");
        assert_eq!(sanitize_name("  name.txt. . "), "name.txt");
        assert_eq!(sanitize_name(""), "download");
        assert_eq!(sanitize_name("..."), "download");
        assert_eq!(sanitize_name("CON.txt"), "_CON.txt");
        assert_eq!(sanitize_name("nul"), "_nul");
        assert_eq!(sanitize_name("console.txt"), "console.txt");
    }

    #[test]
    fn long_names_keep_their_extension() {
        let name = sanitize_name(&format!("{}.pdf", "a".repeat(300)));
        assert_eq!(name.chars().count(), 200);
        assert!(name.ends_with(".pdf"));
    }

    #[test]
    fn the_wanted_name_comes_from_the_server_before_the_suggestion() {
        let name = |d, u| requested_name(d, u, "suggested (3).bin");
        assert_eq!(name("attachment; filename=\"a b.pdf\"", "http://h/x"), "a b.pdf");
        assert_eq!(name("attachment; filename=plain.txt; size=4", "http://h/x"), "plain.txt");
        assert_eq!(name("attachment; filename=\"fallback.txt\"; filename*=UTF-8''%C3%A9t%C3%A9.txt", "http://h/x"), "\u{e9}t\u{e9}.txt");
        assert_eq!(name("", "http://h/dir/some%20file.zip?token=1#frag"), "some file.zip");
        assert_eq!(name("", "http://h:80"), "suggested (3).bin");
        assert_eq!(name("", "http://h/"), "suggested (3).bin");
    }

    #[test]
    fn unique_names_count_up_before_the_extension() {
        let dir = Path::new("d");
        let used: HashSet<PathBuf> = ["f.txt", "f (1).txt", "g", "g (1)", ".bashrc"].iter().map(|n| dir.join(n)).collect();
        let free = |name| unique_path(dir, name, |p| used.contains(p));
        assert_eq!(free("f.txt"), dir.join("f (2).txt"));
        assert_eq!(free("h.txt"), dir.join("h.txt"));
        assert_eq!(free("g"), dir.join("g (2)"));
        assert_eq!(free(".bashrc"), dir.join(".bashrc (1)"));
    }

    #[test]
    fn webview_states_map_to_ours() {
        assert_eq!(next_state(Wv::Progressing, true, false), State::Progressing);
        assert_eq!(next_state(Wv::Progressing, true, true), State::Paused);
        assert_eq!(next_state(Wv::Interrupted, true, true), State::Paused);
        assert_eq!(next_state(Wv::Interrupted, true, false), State::Interrupted);
        assert_eq!(next_state(Wv::Interrupted, false, true), State::Interrupted);
        assert_eq!(next_state(Wv::Completed, false, false), State::Completed);
    }

    #[test]
    fn the_forced_folder_only_counts_in_a_temporary_profile() {
        let tmp = Path::new("C:/Temp");
        let fallback = PathBuf::from("C:/Users/me/Downloads");
        assert_eq!(resolve_dir(Some("X:/forced"), Path::new("c:/temp/profile"), tmp, fallback.clone()), PathBuf::from("X:/forced"));
        assert_eq!(resolve_dir(Some("X:/forced"), Path::new("C:/Users/me/AppData/guppy"), tmp, fallback.clone()), fallback);
        assert_eq!(resolve_dir(Some("X:/forced"), Path::new("C:/Temporary/profile"), tmp, fallback.clone()), fallback);
        assert_eq!(resolve_dir(None, Path::new("C:/Temp/p"), tmp, fallback.clone()), fallback);
    }

    #[test]
    fn a_download_gets_a_unique_sanitised_path_and_is_written_at_once() {
        let (d, dir) = engine();
        std::fs::create_dir_all(dir.join("dl")).unwrap();
        std::fs::write(dir.join("dl").join("f.bin"), "old").unwrap();
        let first = start(&d, &dir, "f.bin", 1);
        let second = start(&d, &dir, "f.bin", 2);
        let list = d.list();
        assert_eq!(list[1].id, first);
        assert_eq!(list[1].name, "f (1).bin");
        assert_eq!(list[0].id, second);
        assert_eq!(list[0].name, "f (2).bin");
        assert_eq!((list[0].state, list[0].received_bytes, list[0].total_bytes, list[0].ended_at), (State::Progressing, 0, 1000, None));
        assert_eq!(std::fs::read_to_string(dir.join("dl").join("f.bin")).unwrap(), "old");
        assert_eq!(on_disk(&dir).len(), 2);
    }

    #[test]
    fn progress_pause_resume_and_completion() {
        let (d, dir) = engine();
        let id = start(&d, &dir, "f.bin", 7);
        let now = Instant::now();
        assert_eq!(d.update(7, 400, 1000, Some((Wv::Progressing, true)), now), Some(1));
        assert_eq!(d.list()[0].received_bytes, 400);
        assert_eq!(d.request(&id, Action::Pause, now), Some((7, 1)));
        assert_eq!(d.list()[0].state, State::Paused);
        d.update(7, 400, 1000, Some((Wv::Interrupted, true)), now);
        assert_eq!(d.list()[0].state, State::Paused);
        assert!(d.request(&id, Action::Pause, now).is_none());
        assert_eq!(d.request(&id, Action::Resume, now), Some((7, 1)));
        assert_eq!(d.list()[0].state, State::Progressing);
        assert!(d.is_downloading(1));
        d.update(7, 1000, 1000, Some((Wv::Completed, false)), now);
        let done = &d.list()[0];
        assert_eq!((done.state, done.received_bytes), (State::Completed, 1000));
        assert!(done.ended_at.is_some());
        assert!(!d.is_downloading(1));
        assert!(d.request(&id, Action::Cancel, now).is_none());
        assert_eq!(d.update(7, 1, 1, None, now), None);
    }

    #[test]
    fn programs_and_scripts_are_never_opened_but_documents_are() {
        for name in ["a.exe", "A.BAT", "x.cmd", "s.scr", "i.msi", "f.js", "f.vbs", "l.lnk", "p.ps1", "a.exe.", "a.bat ", "dir/z.Cmd", "t.py", "m.url", "r.reg", "h.hta", "j.jar"] {
            assert!(is_runnable(name), "{name}");
        }
        for name in ["a.txt", "photo.png", "report.pdf", "archive.zip", "noextension", "exe", ".gitignore", "x.exe.txt", "doc.docx"] {
            assert!(!is_runnable(name), "{name}");
        }
    }

    #[test]
    fn the_page_sees_live_resumable_and_missing_flags() {
        let (d, dir) = engine();
        let id = start(&d, &dir, "f.bin", 3);
        let now = Instant::now();
        let row = |d: &Downloads| serde_json::to_value(&d.view()[0]).unwrap();
        let running = row(&d);
        assert_eq!((running["live"].clone(), running["resumable"].clone(), running["missing"].clone()), (json!(true), json!(false), json!(false)));
        d.request(&id, Action::Pause, now);
        assert_eq!(row(&d)["resumable"], json!(true));
        d.update(3, 1000, 1000, Some((Wv::Completed, false)), now);
        assert_eq!((row(&d)["live"].clone(), row(&d)["missing"].clone()), (json!(false), json!(true)));
        let path = PathBuf::from(row(&d)["savePath"].as_str().unwrap());
        std::fs::write(&path, "x").unwrap();
        assert_eq!(row(&d)["missing"], json!(false));
        assert_eq!(d.finished_file(&id), Some(path.clone()));
        std::fs::remove_file(&path).unwrap();
        assert_eq!(d.finished_file(&id), None);
        assert_eq!(d.finished_file("other"), None);
    }

    #[test]
    fn removing_and_clearing_keep_running_downloads_and_changes_are_announced_once() {
        let (d, dir) = engine();
        let live = start(&d, &dir, "live.bin", 1);
        let done = start(&d, &dir, "done.bin", 2);
        let gone = start(&d, &dir, "gone.bin", 3);
        let now = Instant::now();
        d.update(2, 5, 5, Some((Wv::Completed, false)), now);
        d.update(3, 5, 5, Some((Wv::Completed, false)), now);
        assert!(d.take_changed());
        assert!(!d.take_changed());
        assert!(!d.remove(&live), "a running download is cancelled first");
        assert!(!d.remove("nothing"));
        assert!(d.remove(&done));
        assert!(d.take_changed());
        assert_eq!(d.clear_finished(), 1);
        assert_eq!(d.list().iter().map(|e| e.id.clone()).collect::<Vec<_>>(), vec![live.clone()]);
        assert_eq!(on_disk(&dir).len(), 1);
        assert_eq!(d.clear_finished(), 0);
        assert!(!d.list().iter().any(|e| e.id == gone));
    }

    #[test]
    fn a_download_the_browser_restarts_from_zero_is_failed_not_left_running() {
        let (d, dir) = engine();
        start(&d, &dir, "f.bin", 5);
        let now = Instant::now();
        d.update(5, 400, 1000, None, now);
        assert_eq!(d.update(5, 0, 1000, None, now), Some(1));
        let failed = &d.list()[0];
        assert_eq!((failed.state, failed.received_bytes), (State::Interrupted, 400));
        assert!(failed.ended_at.is_some());
        assert!(!d.is_downloading(1));
        assert_eq!(d.update(5, 10, 1000, None, now), None);
    }

    #[test]
    fn abandoning_ends_only_the_running_downloads_of_the_given_tabs() {
        let (d, dir) = engine();
        let a = start(&d, &dir, "a.bin", 1);
        let b = d.plan(&dir.join("dl"), "b.bin", None);
        d.begin(&b, "https://a.test/b.bin", 1000, 2, 9, Instant::now());
        let files = d.abandon(Some(&[1]), Instant::now());
        assert_eq!(files, vec![dir.join("dl").join("a.bin")]);
        let list = d.list();
        assert_eq!((list[0].state, list[1].state), (State::Progressing, State::Interrupted));
        assert_eq!(list[1].id, a);
        assert!(list[1].ended_at.is_some() && !d.is_downloading(1) && d.is_downloading(9));
        assert_eq!(d.update(1, 5, 1000, None, Instant::now()), None);
        d.abandon(None, Instant::now());
        assert!(d.list().iter().all(|e| e.state == State::Interrupted));
        assert!(on_disk(&dir).iter().all(|e| e["state"] == "interrupted" && !e["endedAt"].is_null()));
    }

    #[test]
    fn a_private_download_keeps_a_unique_name_but_no_entry_and_ends_with_its_window() {
        let (d, dir) = engine();
        let folder = dir.join("dl");
        let first = d.plan(&folder, "p.bin", Some(7));
        let second = d.plan(&folder, "p.bin", Some(8));
        assert_ne!(first, second);
        assert!(d.claim_private(&first, 1) && !d.claim_private(&folder.join("other.bin"), 2));
        assert!(d.private_event(1, false) && !d.private_event(99, false));
        assert!(d.list().is_empty() && d.view().is_empty() && !d.take_changed());
        assert!(!dir.join("downloads.json").exists() || on_disk(&dir).is_empty());
        assert!(d.is_downloading(7) && d.is_downloading(8));
        assert_eq!(d.abandon(Some(&[7]), Instant::now()), vec![first.clone()]);
        assert!(!d.is_downloading(7) && d.is_downloading(8) && !d.private_event(1, false));
        assert!(d.claim_private(&second, 3) && d.private_event(3, true) && !d.is_downloading(8));
        assert_eq!(d.plan(&folder, "p.bin", None), first);
        assert!(d.list().is_empty() && !d.take_changed());
    }

    #[test]
    fn cancelling_frees_the_name_and_ignores_late_events() {
        let (d, dir) = engine();
        let id = start(&d, &dir, "f.bin", 3);
        assert_eq!(d.request(&id, Action::Cancel, Instant::now()), Some((3, 1)));
        assert_eq!(d.list()[0].state, State::Cancelled);
        assert_eq!(d.update(3, 5, 1000, Some((Wv::Interrupted, false)), Instant::now()), None);
        assert_eq!(d.list()[0].state, State::Cancelled);
        assert_eq!(d.plan(&dir.join("dl"), "f.bin", None), dir.join("dl").join("f.bin"));
    }

    #[test]
    fn a_network_interruption_stays_resumable_only_when_the_download_can() {
        let (d, dir) = engine();
        let id = start(&d, &dir, "f.bin", 4);
        let now = Instant::now();
        d.update(4, 10, 1000, Some((Wv::Interrupted, true)), now);
        assert_eq!(d.list()[0].state, State::Interrupted);
        assert!(d.is_downloading(1));
        assert_eq!(d.request(&id, Action::Resume, now), Some((4, 1)));
        d.update(4, 10, 1000, Some((Wv::Interrupted, false)), now);
        assert_eq!(d.list()[0].state, State::Interrupted);
        assert!(d.list()[0].ended_at.is_some());
        assert!(!d.is_downloading(1));
    }

    #[test]
    fn progress_is_written_at_most_every_500_ms_and_state_changes_at_once() {
        let (d, dir) = engine();
        start(&d, &dir, "f.bin", 5);
        let base = Instant::now() + Duration::from_secs(10);
        d.update(5, 100, 1000, None, base);
        assert_eq!(on_disk(&dir)[0]["receivedBytes"], 100);
        d.update(5, 200, 1000, None, base + Duration::from_millis(100));
        assert_eq!(on_disk(&dir)[0]["receivedBytes"], 100);
        d.update(5, 300, 1000, None, base + Duration::from_millis(600));
        assert_eq!(on_disk(&dir)[0]["receivedBytes"], 300);
        d.update(5, 400, 1000, Some((Wv::Completed, false)), base + Duration::from_millis(610));
        assert_eq!(on_disk(&dir)[0]["state"], "completed");
        assert!(std::fs::read_dir(&dir).unwrap().all(|e| e.unwrap().path().extension().is_none_or(|x| x != "tmp")));
    }

    #[test]
    fn running_downloads_become_interrupted_at_startup_and_history_is_kept() {
        let dir = tmp();
        let entry = |id: &str, state: &str| json!({"id": id, "name": id, "url": "https://a.test/x", "savePath": "C:/x", "totalBytes": 10, "receivedBytes": 3, "state": state, "startedAt": 1});
        let items = json!([entry("a", "progressing"), entry("b", "paused"), entry("c", "completed"), entry("d", "cancelled"), entry("e", "interrupted"), {"id": "bad"}, {"state": "weird"}]);
        std::fs::write(dir.join("downloads.json"), items.to_string()).unwrap();
        let d = Downloads::new(JsonStore::new(dir.join("downloads.json"), json!([])), dir.clone());
        let states: Vec<State> = d.list().iter().map(|e| e.state).collect();
        assert_eq!(states, [State::Interrupted, State::Interrupted, State::Completed, State::Cancelled, State::Interrupted]);
        assert!(d.list()[0].ended_at.is_some() && d.list()[2].ended_at.is_none());
        assert_eq!(on_disk(&dir).len(), 5);
        assert_eq!(on_disk(&dir)[1]["state"], "interrupted");
        assert!(!d.is_downloading(1));
    }

    #[test]
    fn invalid_file_contents_are_ignored() {
        for text in ["{not json", "{}", "\"x\"", "null", ""] {
            let dir = tmp();
            std::fs::write(dir.join("downloads.json"), text).unwrap();
            assert!(Downloads::new(JsonStore::new(dir.join("downloads.json"), json!([])), dir).list().is_empty(), "{text}");
        }
    }

    #[test]
    fn the_previous_profile_downloads_are_read() {
        let dir = tmp();
        let legacy = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/profile-1.2.0/downloads.json");
        std::fs::copy(legacy, dir.join("downloads.json")).unwrap();
        let d = Downloads::new(JsonStore::new(dir.join("downloads.json"), json!([])), dir);
        assert!(d.list().iter().all(|e| !e.state.active() && !e.id.is_empty()));
    }

    #[test]
    fn the_list_never_exceeds_the_cap_and_never_drops_a_running_download() {
        let (d, dir) = engine();
        let running = start(&d, &dir, "run.bin", 1);
        for i in 0..MAX_ENTRIES + 20 {
            let id = start(&d, &dir, "f.bin", 100 + i as u64);
            d.update(100 + i as u64, 1, 1, Some((Wv::Completed, false)), Instant::now());
            assert!(!id.is_empty());
        }
        let list = d.list();
        assert_eq!(list.len(), MAX_ENTRIES);
        assert!(list.iter().any(|e| e.id == running));
        assert_eq!(on_disk(&dir).len(), MAX_ENTRIES);
    }

    #[test]
    fn a_retired_tab_is_released_once_its_downloads_end() {
        let (d, dir) = engine();
        start(&d, &dir, "f.bin", 9);
        d.retire(1);
        assert!(!d.take_retired_idle(1));
        d.update(9, 1, 1, Some((Wv::Completed, false)), Instant::now());
        assert!(d.take_retired_idle(1));
        assert!(!d.take_retired_idle(1));
    }
}
