// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::clip::{self, Captured, Scope, Toast};
use crate::permissions::{self, Kind, Setting, Site, KINDS};
use crate::shortcuts::{native_item, Entry};
use crate::state::AppState;
use crate::webview2::MenuRequest;
use crate::{i18n, labels, nav, tabs, webview2};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::menu::{ContextMenu, Menu};
use tauri::{AppHandle, LogicalPosition, Manager, PhysicalPosition, Webview, Window};
use windows::Win32::Foundation::{HANDLE, HWND};
use windows::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::CF_UNICODETEXT;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Target {
    pub link: Option<String>,
    pub image: Option<String>,
    pub selection: bool,
    pub search: Option<String>,
    pub editable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Page {
    pub can_back: bool,
    pub can_forward: bool,
    pub web: bool,
}

#[derive(Debug, Clone)]
struct Pending {
    window: u64,
    webview: Option<String>,
    tab: Option<u64>,
    target: Target,
}

static PENDING: Mutex<Option<Pending>> = Mutex::new(None);
static LAST: Mutex<Value> = Mutex::new(Value::Null);

const IDS: &[&str] = &[
    "ctx.openLink",
    "ctx.copyLink",
    "ctx.search",
    "ctx.copyImage",
    "act.cut",
    "act.copy",
    "act.paste",
    "act.selectAll",
    "act.back",
    "act.forward",
    "act.reload",
    "ctx.inspect",
    "tab.close",
    "tab.closeOthers",
    "tab.reopen",
    "tab.duplicate",
    "tab.pin",
    "tab.split",
    "tab.unsplit",
    "tab.mute",
    "tab.pip",
    "tab.keepAwake",
    "tab.moveToNewWindow",
    "clip.copySelection",
    "clip.copyPage",
    "clip.pinSelection",
    "clip.pinPage",
];

fn web_address(address: Option<String>) -> Option<String> {
    address.filter(|a| {
        let lower = a.to_ascii_lowercase();
        lower.starts_with("http://") || lower.starts_with("https://")
    })
}

const MAX_SEARCH: usize = 500;

fn wanted(selected: &str) -> Option<String> {
    let text: String = selected.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_SEARCH).collect();
    Some(text).filter(|t| !t.is_empty())
}

impl Target {
    pub fn from_request(request: &MenuRequest, page: bool) -> Self {
        Target {
            link: web_address(request.link.clone()).filter(|_| page),
            image: web_address(request.image.clone()).filter(|_| page),
            selection: request.selection,
            search: request.text.as_deref().filter(|_| page && !request.editable).and_then(wanted),
            editable: request.editable,
        }
    }
}

fn item(lang: &str, id: &str, key: &str, enabled: bool) -> Entry {
    Entry::Item { id: id.to_string(), label: i18n::translate(lang, key, &[]), accel: None, enabled, checked: None, icon: None }
}

pub fn entries(lang: &str, page: Option<Page>, target: &Target) -> Vec<Entry> {
    let it = |id, key, enabled| item(lang, id, key, enabled);
    let mut groups: Vec<Vec<Entry>> = vec![];
    if target.link.is_some() {
        groups.push(vec![it("ctx.openLink", "ctx.openLink", true), it("ctx.copyLink", "ctx.copyLink", true)]);
    }
    if target.image.is_some() {
        groups.push(vec![it("ctx.copyImage", "ctx.copyImage", true)]);
    }
    if target.editable {
        groups.push(vec![
            it("act.cut", "edit.cut", target.selection),
            it("act.copy", "edit.copy", target.selection),
            it("act.paste", "edit.paste", true),
            it("act.selectAll", "edit.selectAll", true),
        ]);
    } else if target.selection {
        groups.push(vec![it("act.copy", "edit.copy", true)]);
    }
    if page.is_some_and(|p| p.web) && !target.editable {
        let mut items = Vec::new();
        for (id, needs_selection) in [("clip.copySelection", true), ("clip.copyPage", false), ("clip.pinSelection", true), ("clip.pinPage", false)] {
            if target.selection || !needs_selection {
                items.push(it(id, id, true));
            }
        }
        groups.push(vec![Entry::Submenu { label: i18n::translate(lang, "clip.menu", &[]), items }]);
    }
    if let Some(page) = page {
        groups.push(vec![
            it("act.back", "toolbar.back", page.can_back),
            it("act.forward", "toolbar.forward", page.can_forward),
            it("act.reload", "toolbar.reload", true),
            Entry::Separator,
            it("ctx.inspect", "ctx.inspect", true),
        ]);
    }
    let last = groups.len().saturating_sub(1);
    groups.into_iter().enumerate().flat_map(|(i, g)| if i < last { g.into_iter().chain([Entry::Separator]).collect::<Vec<_>>() } else { g }).collect()
}

const MOVE_TO_WINDOW: &str = "tab.moveToWindow:";

pub fn tab_entries(lang: &str, tab_count: usize, can_reopen: bool, in_split: bool, muted: bool, pinned: bool, keep_awake: Option<bool>, others: &[(u64, String)]) -> Vec<Entry> {
    let mut entries = vec![
        item(lang, "tab.close", "menu.closeTab", true),
        item(lang, "tab.closeOthers", "tabs.closeOthers", tab_count > 1),
        item(lang, "tab.reopen", "menu.reopen", can_reopen),
        item(lang, "tab.duplicate", "tabs.duplicate", true),
        item(lang, "tab.pin", if pinned { "tabs.unpin" } else { "tabs.pin" }, true),
        item(lang, "tab.mute", if muted { "tabs.unmute" } else { "tabs.mute" }, true),
        if in_split { item(lang, "tab.unsplit", "tabs.splitClose", true) } else { item(lang, "tab.split", "tabs.splitOpen", true) },
        Entry::Separator,
        item(lang, "tab.moveToNewWindow", "tabs.moveToNewWindow", true),
    ];
    if let Some(kept) = keep_awake {
        entries.insert(6, Entry::Item { id: "tab.keepAwake".into(), label: i18n::translate(lang, "tabs.keepAwake", &[]), accel: None, enabled: true, checked: Some(kept), icon: None });
    }
    if !others.is_empty() {
        let items = others.iter().map(|(id, title)| Entry::Item { id: format!("{MOVE_TO_WINDOW}{id}"), label: bar_label(title), accel: None, enabled: true, checked: None, icon: None });
        entries.push(Entry::Submenu { label: i18n::translate(lang, "tabs.moveToWindow", &[]), items: items.collect() });
    }
    entries
}

fn add_float(lang: &str, entries: &mut Vec<Entry>, floating: bool) {
    let mute = entries.iter().position(|e| matches!(e, Entry::Item { id, .. } if id == "tab.mute"));
    let at = mute.map_or(entries.len(), |i| i + 1);
    entries.insert(at, item(lang, "tab.pip", if floating { "toolbar.pipExit" } else { "toolbar.pip" }, true));
}

fn add_search(lang: &str, entries: &mut Vec<Entry>, engine: &str) {
    let copy = entries.iter().position(|e| matches!(e, Entry::Item { id, .. } if id == "act.copy"));
    let at = copy.map_or(0, |i| i + 1);
    let label = i18n::translate(lang, "ctx.search", &[("engine", crate::url::engine_name(engine))]);
    entries.insert(at, Entry::Item { id: "ctx.search".into(), label, accel: None, enabled: true, checked: None, icon: None });
}

const ADBLOCK_TOGGLE: &str = "adblock:toggle:";

pub fn adblock_entries(lang: &str, blocked: u64, host: &str, allowed: bool) -> Vec<Entry> {
    let count = i18n::translate(lang, "adblock.menuCount", &[("n", &blocked.to_string())]);
    let key = if allowed { "adblock.menuEnable" } else { "adblock.menuDisable" };
    vec![
        Entry::Item { id: "adblock:count".into(), label: count, accel: None, enabled: false, checked: None, icon: None },
        Entry::Separator,
        Entry::Item { id: format!("{ADBLOCK_TOGGLE}{host}"), label: i18n::translate(lang, key, &[]), accel: None, enabled: true, checked: None, icon: None },
    ]
}

const PERM_SET: &str = "perm:set:";
const PERM_RESET: &str = "perm:reset:";
const PERM_ALL: &str = "perm:all";

#[derive(Debug, PartialEq)]
enum Perm {
    Set(Kind, Setting, String),
    Reset(String),
    All,
}

fn parse_perm(id: &str) -> Option<Perm> {
    if id == PERM_ALL {
        return Some(Perm::All);
    }
    if let Some(host) = id.strip_prefix(PERM_RESET) {
        return Some(Perm::Reset(host.to_string()));
    }
    let mut parts = id.strip_prefix(PERM_SET)?.splitn(3, ':');
    Some(Perm::Set(Kind::from_key(parts.next()?)?, Setting::from_key(parts.next()?)?, parts.next()?.to_string()))
}

fn plain(label: String, id: String, enabled: bool, checked: Option<bool>) -> Entry {
    Entry::Item { id, label, accel: None, enabled, checked, icon: None }
}

pub fn permission_entries(lang: &str, host: Option<&str>, site: &Site) -> Vec<Entry> {
    let tr = |key: &str| i18n::translate(lang, key, &[]);
    let Some(host) = host else { return vec![plain(tr("lock.internal"), "perm:none".into(), false, None)] };
    let mut entries = vec![plain(host.into(), "perm:host".into(), false, None), Entry::Separator];
    for kind in KINDS {
        let current = site[kind.index()];
        let label = i18n::translate(lang, "lock.kindState", &[("kind", &tr(&format!("lock.kind.{}", kind.key()))), ("state", &tr(&format!("lock.state.{}", current.key())))]);
        let items = [Setting::Ask, Setting::Allow, Setting::Block].map(|s| plain(tr(&format!("lock.state.{}", s.key())), format!("{PERM_SET}{}:{}:{host}", kind.key(), s.key()), true, Some(s == current)));
        entries.push(Entry::Submenu { label, items: items.into() });
    }
    entries.extend([Entry::Separator, plain(tr("lock.reset"), format!("{PERM_RESET}{host}"), site.iter().any(|s| *s != Setting::Ask), None), plain(tr("lock.all"), PERM_ALL.into(), true, None)]);
    entries
}

const MAX_LABEL: usize = 60;

fn bar_label(title: &str) -> String {
    let shown = if title.chars().count() > MAX_LABEL { title.chars().take(MAX_LABEL - 1).collect::<String>() + "\u{2026}" } else { title.to_string() };
    shown.replace('&', "&&")
}

fn menu_title(node: &Value) -> String {
    let title = node["title"].as_str().unwrap_or_default();
    let site = node["url"].as_str().filter(|url| *url == title).and_then(|url| ::url::Url::parse(url).ok());
    site.as_ref().and_then(|u| u.host_str()).map_or(title, |host| host.strip_prefix("www.").unwrap_or(host)).to_string()
}

pub fn bookmark_entries(lang: &str, nodes: &[Value]) -> Vec<Entry> {
    if nodes.is_empty() {
        return vec![item(lang, "bm:none", "bookmarksBar.empty", false)];
    }
    nodes
        .iter()
        .map(|n| {
            let label = bar_label(&menu_title(n));
            match (n["type"].as_str(), n["children"].as_array()) {
                (Some("folder"), Some(children)) => Entry::Submenu { label, items: bookmark_entries(lang, children) },
                _ => Entry::Item { id: format!("bm:open:{}", n["id"].as_str().unwrap_or_default()), label, accel: None, enabled: true, checked: None, icon: None },
            }
        })
        .collect()
}

pub fn bookmark_item_entries(lang: &str, id: &str, folder: bool) -> Vec<Entry> {
    let mut out = Vec::new();
    if !folder {
        out.push(item(lang, &format!("bm:tab:{id}"), "bookmarksBar.openNewTab", true));
    }
    out.push(item(lang, &format!("bm:rename:{id}"), "bookmarksBar.rename", true));
    out.push(item(lang, &format!("bm:delete:{id}"), "bookmarksBar.delete", true));
    out
}

fn find<'a>(nodes: &'a [Value], id: &str) -> Option<&'a Value> {
    nodes.iter().find_map(|n| if n["id"] == id { Some(n) } else { n["children"].as_array().and_then(|c| find(c, id)) })
}

fn menu_of(app: &AppHandle, entries: &[Entry]) -> Result<Menu<tauri::Wry>, String> {
    let built = entries.iter().map(|e| native_item(app, e)).collect::<Result<Vec<_>, _>>()?;
    let refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = built.iter().map(|b| b.as_ref()).collect();
    Menu::with_items(app, &refs).map_err(|e| e.to_string())
}

fn window_id(app: &AppHandle, window: &Window) -> u64 {
    labels::window_number(window.label()).unwrap_or_else(|| tabs::window_for(app, None))
}

fn record(entries: &[Entry], pending: &Pending) {
    *LAST.lock().unwrap_or_else(|e| e.into_inner()) = json!({
        "entries": entries,
        "webview": pending.webview,
        "tab": pending.tab,
        "link": pending.target.link,
        "image": pending.target.image,
        "selection": pending.target.selection,
        "editable": pending.target.editable,
    });
}

fn present(app: &AppHandle, window: Window, at: tauri::Position, entries: Vec<Entry>, pending: Pending) -> Result<(), String> {
    record(&entries, &pending);
    *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = Some(pending);
    if cfg!(feature = "e2e") {
        return Ok(());
    }
    menu_of(app, &entries)?.popup_at(window, at).map_err(|e| e.to_string())
}

#[cfg(feature = "e2e")]
pub fn take() -> Value {
    std::mem::take(&mut *LAST.lock().unwrap_or_else(|e| e.into_inner()))
}

pub fn watch(app: &AppHandle, webview: &Webview) {
    let app = app.clone();
    let hooked = webview.clone();
    webview2::watch_context_menu(webview, move |request| {
        let (app, webview) = (app.clone(), hooked.clone());
        tauri::async_runtime::spawn(async move {
            let _ = show_page(&app, &webview, &request);
        });
    });
}

fn show_page(app: &AppHandle, webview: &Webview, request: &MenuRequest) -> Result<(), String> {
    let state = app.state::<AppState>();
    let tab = tabs::id_of_label(webview.label());
    let page = tab.and_then(|id| {
        let windows = state.windows();
        windows.tab(id).map(|t| Page { can_back: t.can_go_back, can_forward: t.can_go_forward, web: clip::capturable(&t.url, t.discarded, t.loading) })
    });
    let target = Target::from_request(request, page.is_some());
    let mut entries = entries(state.language(), page, &target);
    if target.search.is_some() {
        add_search(state.language(), &mut entries, &state.settings.get().search_engine);
    }
    if entries.is_empty() {
        return Ok(());
    }
    let origin = webview.position().map_err(|e| e.to_string())?;
    let at = PhysicalPosition::new(origin.x + request.x, origin.y + request.y);
    let window = webview.window();
    let pending = Pending { window: window_id(app, &window), webview: Some(webview.label().to_string()), tab, target };
    present(app, window, at.into(), entries, pending)
}

fn popup_at(app: &AppHandle, window: Window, x: f64, y: f64, entries: Vec<Entry>, tab: Option<u64>) -> Result<(), String> {
    if !(x.is_finite() && y.is_finite() && (0.0..=20000.0).contains(&x) && (0.0..=20000.0).contains(&y)) {
        return Err("invalid coordinates".into());
    }
    let pending = Pending { window: window_id(app, &window), webview: None, tab, target: Target::default() };
    present(app, window, LogicalPosition::new(x, y).into(), entries, pending)
}

const MIN_ROWS: usize = 5;

fn label_nodes(nodes: &mut [Value]) {
    for node in nodes {
        node["label"] = menu_title(node).into();
        if let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) {
            label_nodes(children);
        }
    }
}

fn rows_of(nodes: &[Value]) -> usize {
    nodes.iter().filter_map(|n| n["children"].as_array()).map(|children| rows_of(children) + 1).fold(nodes.len().max(1), usize::max)
}

pub fn popup_bookmarks(app: &AppHandle, window: Window, kind: &str, ids: &[String], x: f64, y: f64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let tree = state.bookmarks.tree();
    let lang = state.language();
    let entries = match kind {
        "folder" => match find(&tree, &ids[0]) {
            Some(n) if n["type"] == "folder" => bookmark_entries(lang, n["children"].as_array().map(Vec::as_slice).unwrap_or_default()),
            _ => return Err("unknown folder".into()),
        },
        "item" => {
            let n = find(&tree, &ids[0]).ok_or("unknown item")?;
            bookmark_item_entries(lang, &ids[0], n["type"] == "folder")
        }
        _ => {
            let roots: Vec<Value> = tree.iter().filter(|n| n["id"].as_str().is_some_and(|i| ids.iter().any(|x| x == i))).cloned().collect();
            bookmark_entries(lang, &roots)
        }
    };
    let window_number = window_id(app, &window);
    let pending = Pending { window: window_number, webview: None, tab: None, target: Target::default() };
    record(&entries, &pending);
    *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = Some(pending);
    if cfg!(feature = "e2e") {
        return Ok(());
    }
    let mut nodes: Vec<Value> = match kind {
        "folder" => find(&tree, &ids[0]).and_then(|n| n["children"].as_array().cloned()).unwrap_or_default(),
        "item" => find(&tree, &ids[0]).cloned().into_iter().collect(),
        _ => tree.iter().filter(|n| n["id"].as_str().is_some_and(|i| ids.iter().any(|x| x == i))).cloned().collect(),
    };
    state.favicons.decorate(&mut nodes);
    label_nodes(&mut nodes);
    let rows = if kind == "item" { MIN_ROWS } else { rows_of(&nodes).max(MIN_ROWS) };
    let tr = |key: &str| i18n::translate(lang, key, &[]);
    let content = json!({
        "kind": "bookmarks",
        "item": kind == "item",
        "nodes": nodes,
        "labels": {"empty": tr("bookmarksBar.empty"), "openNewTab": tr("bookmarksBar.openNewTab"), "rename": tr("bookmarksBar.rename"), "delete": tr("bookmarksBar.delete"), "back": tr("toolbar.back"), "name": tr("bookmarks.nameLabel"), "save": tr("home.dock.save")},
    });
    crate::app_menu::open_bar(app, window_number, x, y, rows, content)
}

pub fn open_bookmark(app: &AppHandle, window: u64, id: &str, new_tab: bool) -> Result<(), String> {
    let state = app.state::<AppState>();
    let url = find(&state.bookmarks.tree(), id).filter(|n| n["type"] == "bookmark").and_then(|n| n["url"].as_str().map(String::from)).ok_or("unknown bookmark")?;
    let active = state.windows().active(window);
    match active {
        Some(tab) if !new_tab => nav::go(app, tab, &url),
        _ => tabs::create(app, window, Some(url)).map(|_| ()),
    }
}

fn run_bookmark(app: &AppHandle, window: u64, action: &str, id: &str) -> Result<(), String> {
    match action {
        "open" => open_bookmark(app, window, id, false),
        "tab" => open_bookmark(app, window, id, true),
        "rename" => tabs::open_internal(app, window, "bookmarks"),
        "delete" => app.state::<AppState>().bookmarks.remove(id).map(|_| ()),
        _ => Ok(()),
    }
}

pub fn popup_tab(app: &AppHandle, window: Window, id: u64, x: f64, y: f64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let language = state.language();
    let kept = state.settings.get().never_sleep;
    let (count, can_reopen, in_split, muted, pinned, keep_awake, others) = {
        let windows = state.windows();
        let owner = windows.owner_of_tab(id).ok_or_else(|| format!("Unknown tab: {id}"))?;
        let list = &windows.get(owner).ok_or("no such window")?.tabs;
        let named = |w: &crate::windows::Window| {
            let tab = w.tabs.active().and_then(|a| w.tabs.get(a));
            (w.id, tab.map_or_else(|| "Guppy".to_string(), |t| tabs::display_title(&t.url, &tabs::shown_url(&t.url), t.title.as_deref(), language)))
        };
        (list.tabs().len(), list.can_reopen(), list.split().is_some_and(|s| s.has(id)), list.get(id).is_some_and(|t| t.muted), list.get(id).is_some_and(|t| t.pinned), list.get(id).filter(|t| !windows.is_private(owner) && crate::discard::site(&t.url).is_some()).map(|t| crate::discard::kept_awake(&kept, &t.url)), windows.all().iter().filter(|w| windows.movable(owner, w.id)).map(named).collect::<Vec<_>>())
    };
    let mut entries = tab_entries(language, count, can_reopen, in_split, muted, pinned, keep_awake, &others);
    let float = app.state::<AppState>().windows().tab(id).filter(|t| t.audible || t.pip).map(|t| t.pip);
    if let Some(floating) = float {
        add_float(language, &mut entries, floating);
    }
    popup_at(app, window, x, y, entries, Some(id))
}

pub fn popup_adblock(app: &AppHandle, window: Window, id: u64, x: f64, y: f64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let (url, blocked) = state.windows().tab(id).map(|t| (t.url.clone(), t.blocked)).ok_or_else(|| format!("Unknown tab: {id}"))?;
    let host = url::Url::parse(&url).ok().filter(|u| matches!(u.scheme(), "http" | "https")).and_then(|u| u.host_str().map(str::to_ascii_lowercase)).ok_or("not a web page")?;
    let allowed = state.adblock.is_allowed_site(&host);
    popup_at(app, window, x, y, adblock_entries(state.language(), blocked, &host, allowed), Some(id))
}

pub fn popup_permissions(app: &AppHandle, window: Window, id: u64, x: f64, y: f64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let url = state.windows().tab(id).map(|t| t.url.clone()).ok_or_else(|| format!("Unknown tab: {id}"))?;
    let host = permissions::site_key(&url);
    let private = state.private_window_of_tab(id);
    let site = host.as_deref().map(|h| state.site_permissions(private, h)).unwrap_or_default();
    popup_at(app, window, x, y, permission_entries(state.language(), host.as_deref(), &site), Some(id))
}

pub fn on_menu(app: &AppHandle, id: &str) -> bool {
    let pending = PENDING.lock().unwrap_or_else(|e| e.into_inner()).clone();
    if let Some((action, node)) = id.strip_prefix("bm:").and_then(|rest| rest.split_once(':')) {
        let window = pending.map_or_else(|| tabs::window_for(app, None), |p| p.window);
        let (app, action, node) = (app.clone(), action.to_string(), node.to_string());
        tauri::async_runtime::spawn(async move {
            let _ = run_bookmark(&app, window, &action, &node);
        });
        return true;
    }
    let Some(pending) = pending else { return false };
    let app = app.clone();
    if let Some(to) = id.strip_prefix(MOVE_TO_WINDOW).and_then(|n| n.parse::<u64>().ok()) {
        let tab = pending.tab.unwrap_or_default();
        tauri::async_runtime::spawn(async move {
            let _ = crate::windows::move_tab(&app, tab, crate::windows::Target::Window(to, None));
        });
        return true;
    }
    if let Some(host) = id.strip_prefix(ADBLOCK_TOGGLE) {
        let host = host.to_string();
        tauri::async_runtime::spawn(async move {
            let _ = crate::commands::adblock_toggle_site(app, host);
        });
        return true;
    }
    if let Some(perm) = parse_perm(id) {
        tauri::async_runtime::spawn(async move {
            let private = app.state::<AppState>().private_window_of_tab(pending.tab.unwrap_or_default());
            let _ = match perm {
                Perm::Set(kind, setting, host) => crate::commands::set_permission(&app, private, &host, kind.key(), setting.key()).map(|_| ()),
                Perm::Reset(host) => crate::commands::reset_permission(&app, private, &host).map(|_| ()),
                Perm::All => tabs::create(&app, pending.window, Some("guppy://settings#permissions".into())).map(|_| ()),
            };
        });
        return true;
    }
    let Some(&id) = IDS.iter().find(|i| **i == id) else { return false };
    let clip = match id {
        "clip.copySelection" => Some((Scope::Selection, false)),
        "clip.copyPage" => Some((Scope::Page, false)),
        "clip.pinSelection" => Some((Scope::Selection, true)),
        "clip.pinPage" => Some((Scope::Page, true)),
        _ => None,
    };
    tauri::async_runtime::spawn(async move {
        match clip {
            Some((scope, pin)) => copy_markdown(&app, &pending, scope, pin).await,
            None => {
                let _ = run(&app, id, &pending);
            }
        }
    });
    true
}

async fn copy_markdown(app: &AppHandle, pending: &Pending, scope: Scope, pin: bool) {
    let toast = match clip::capture(app, pending.tab.unwrap_or_default(), scope).await {
        Captured::Clip(clip) if clip.markdown.trim().is_empty() => Toast::Empty,
        Captured::Clip(clip) if pin => match clip::pin(app, pending.window, clip) {
            Ok(()) => Toast::Pinned,
            Err(_) => Toast::Failed,
        },
        Captured::Clip(clip) => match copy_text(app, pending.window, Some(&clip.markdown)) {
            Ok(()) if clip.truncated => Toast::Cut,
            Ok(()) => Toast::Copied,
            Err(_) => Toast::Failed,
        },
        Captured::Empty => Toast::Empty,
        Captured::Failed | Captured::Unavailable => Toast::Failed,
    };
    clip::notify(app, pending.window, toast);
}

fn run(app: &AppHandle, id: &str, pending: &Pending) -> Result<(), String> {
    let (window, tab) = (pending.window, pending.tab.unwrap_or_default());
    let target = &pending.target;
    let edit = |command: &'static str| {
        let webview = pending.webview.as_deref().and_then(|label| app.get_webview(label)).ok_or("no webview")?;
        let _ = webview.set_focus();
        webview2::edit(&webview, command);
        Ok(())
    };
    match id {
        "ctx.openLink" => tabs::create(app, window, target.link.clone()).map(|_| ()),
        "ctx.copyLink" => copy_text(app, window, target.link.as_deref()),
        "ctx.search" => {
            let text = target.search.as_deref().ok_or("nothing to search")?;
            let engine = app.state::<AppState>().settings.get().search_engine;
            tabs::create(app, window, Some(crate::url::search_url(text, &engine))).map(|_| ())
        }
        "ctx.copyImage" => copy_text(app, window, target.image.as_deref()),
        "act.cut" => edit("Cut"),
        "act.copy" => edit("Copy"),
        "act.paste" => edit("Paste"),
        "act.selectAll" => edit("SelectAll"),
        "act.back" => nav::action(app, tab, "back"),
        "act.forward" => nav::action(app, tab, "forward"),
        "act.reload" => nav::action(app, tab, "reload"),
        "ctx.inspect" => nav::action(app, tab, "devtools"),
        "tab.close" => tabs::close(app, tab),
        "tab.closeOthers" => tabs::close_others(app, tab),
        "tab.reopen" => tabs::reopen(app, window).map(|_| ()),
        "tab.split" => {
            let active = app.state::<AppState>().windows().active(window);
            tabs::split_open(app, window, Some(tab).filter(|t| active != Some(*t)))
        }
        "tab.unsplit" => tabs::split_close(app, window),
        "tab.pin" => tabs::toggle_pin(app, window, tab),
        "tab.mute" => nav::action(app, tab, "mute"),
        "tab.pip" => nav::action(app, tab, "pip"),
        "tab.keepAwake" => {
            let state = app.state::<AppState>();
            let url = state.windows().tab(tab).map(|t| t.url.clone()).ok_or("unknown tab")?;
            let list = crate::discard::toggled(&state.settings.get().never_sleep, &url).ok_or("no site to keep awake")?;
            state.settings.set(&serde_json::json!({ "neverSleep": list })).map(|_| ())
        }
        "tab.moveToNewWindow" => {
            let (x, y) = crate::windows::pointer(app);
            crate::windows::move_tab(app, tab, crate::windows::Target::Pointer(x, y)).map(|_| ())
        }
        "tab.duplicate" => {
            let url = app.state::<AppState>().windows().tab(tab).map(|t| tabs::shown_url(&t.url));
            tabs::create(app, window, Some(url.ok_or("unknown tab")?)).map(|_| ())
        }
        _ => Ok(()),
    }
}

pub fn copy_text(app: &AppHandle, window: u64, text: Option<&str>) -> Result<(), String> {
    let text = text.ok_or("nothing to copy")?;
    let owner = app.get_window(&labels::win(window)).and_then(|w| w.hwnd().ok()).unwrap_or(HWND(std::ptr::null_mut()));
    set_clipboard(owner, text)
}

fn set_clipboard(owner: HWND, text: &str) -> Result<(), String> {
    let wide: Vec<u16> = text.encode_utf16().chain([0]).collect();
    unsafe {
        let memory = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2).map_err(|e| e.to_string())?;
        let locked = GlobalLock(memory) as *mut u16;
        if locked.is_null() {
            return Err(windows_core::Error::from_thread().to_string());
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr(), locked, wide.len());
        let _ = GlobalUnlock(memory);
        OpenClipboard(Some(owner)).map_err(|e| e.to_string())?;
        let done = (|| {
            EmptyClipboard()?;
            SetClipboardData(u32::from(CF_UNICODETEXT.0), Some(HANDLE(memory.0))).map(|_| ())
        })();
        let _ = CloseClipboard();
        done.map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(entries: &[Entry]) -> Vec<String> {
        entries
            .iter()
            .map(|e| match e {
                Entry::Item { id, enabled, .. } => format!("{id}{}", if *enabled { "" } else { "!" }),
                Entry::Separator => "-".to_string(),
                Entry::Submenu { .. } => "submenu".to_string(),
            })
            .collect()
    }

    const PAGE: Page = Page { can_back: false, can_forward: true, web: false };
    const WEB: Page = Page { web: true, ..PAGE };

    fn request(link: Option<&str>, image: Option<&str>, selection: bool, editable: bool) -> MenuRequest {
        MenuRequest { link: link.map(String::from), image: image.map(String::from), selection, editable, ..Default::default() }
    }

    #[test]
    fn plain_page_offers_navigation_with_its_states() {
        let target = Target::from_request(&request(None, None, false, false), true);
        assert_eq!(ids(&entries("en", Some(PAGE), &target)), ["act.back!", "act.forward", "act.reload", "-", "ctx.inspect"]);
    }

    #[test]
    fn link_comes_first_and_only_web_addresses_count() {
        let target = Target::from_request(&request(Some("https://a.org/x"), None, false, false), true);
        assert_eq!(ids(&entries("en", Some(PAGE), &target))[..4], ["ctx.openLink", "ctx.copyLink", "-", "act.back!"]);
        for bad in ["javascript:alert(1)", "file:///C:/x", "mailto:a@b.c", "guppy://history", ""] {
            assert_eq!(Target::from_request(&request(Some(bad), Some(bad), false, false), true), Target::default(), "{bad}");
        }
        assert_eq!(Target::from_request(&request(Some("HTTP://A.ORG"), None, false, false), true).link.as_deref(), Some("HTTP://A.ORG"));
    }

    #[test]
    fn image_offers_its_address() {
        let target = Target::from_request(&request(None, Some("https://a.org/i.png"), false, false), true);
        assert_eq!(ids(&entries("en", Some(PAGE), &target))[..2], ["ctx.copyImage", "-"]);
    }

    #[test]
    fn only_selected_page_text_can_be_searched() {
        let asked = |text: &str, editable, page| Target::from_request(&MenuRequest { text: Some(text.into()), selection: true, editable, ..Default::default() }, page).search;
        assert_eq!(asked("  two\n words ", false, true).as_deref(), Some("two words"));
        assert_eq!(asked("secret", true, true), None);
        assert_eq!(asked("interface", false, false), None);
        assert_eq!(asked(" \n ", false, true), None);
        assert_eq!(asked(&"x".repeat(900), false, true).map(|t| t.len()), Some(MAX_SEARCH));
    }

    #[test]
    fn selection_offers_copy_and_inputs_offer_editing() {
        let selected = Target::from_request(&request(None, None, true, false), true);
        assert_eq!(ids(&entries("en", Some(PAGE), &selected))[..2], ["act.copy", "-"]);
        let empty_field = Target::from_request(&request(None, None, false, true), true);
        assert_eq!(ids(&entries("en", Some(PAGE), &empty_field))[..5], ["act.cut!", "act.copy!", "act.paste", "act.selectAll", "-"]);
        let filled_field = Target::from_request(&request(None, None, true, true), true);
        assert_eq!(ids(&entries("en", Some(PAGE), &filled_field))[..4], ["act.cut", "act.copy", "act.paste", "act.selectAll"]);
    }

    fn clip_ids(entries: &[Entry]) -> Option<Vec<String>> {
        entries.iter().find_map(|e| match e {
            Entry::Submenu { items, .. } => Some(ids(items)),
            _ => None,
        })
    }

    #[test]
    fn harpon_submenu_follows_web_pages_selection_and_fields() {
        let plain = Target::from_request(&request(None, None, false, false), true);
        assert_eq!(clip_ids(&entries("en", Some(WEB), &plain)), Some(vec!["clip.copyPage".to_string(), "clip.pinPage".to_string()]));
        let selected = Target::from_request(&request(None, None, true, false), true);
        assert_eq!(clip_ids(&entries("en", Some(WEB), &selected)), Some(["clip.copySelection", "clip.copyPage", "clip.pinSelection", "clip.pinPage"].map(String::from).to_vec()));
        assert_eq!(clip_ids(&entries("en", Some(PAGE), &selected)), None, "guppy:// page");
        for selection in [false, true] {
            let field = Target::from_request(&request(None, None, selection, true), true);
            assert_eq!(clip_ids(&entries("en", Some(WEB), &field)), None, "field");
        }
        assert_eq!(clip_ids(&entries("en", None, &selected)), None, "interface");
        let Some(Entry::Submenu { label, .. }) = entries("fr", Some(WEB), &plain).into_iter().find(|e| matches!(e, Entry::Submenu { .. })) else { panic!("no submenu") };
        assert_eq!(label, "Harpon");
    }

    #[test]
    fn interface_offers_editing_only_and_never_links() {
        let target = Target::from_request(&request(Some("https://a.org"), Some("https://a.org/i.png"), false, true), false);
        assert_eq!(ids(&entries("en", None, &target)), ["act.cut!", "act.copy!", "act.paste", "act.selectAll"]);
        assert!(entries("en", None, &Target::from_request(&request(None, None, false, false), false)).is_empty());
    }

    #[test]
    fn the_floating_video_entry_follows_the_sound_entry() {
        let mut entries = tab_entries("en", 1, false, false, false, false, None, &[]);
        add_float("en", &mut entries, false);
        assert_eq!(ids(&entries)[5..7], ["tab.mute", "tab.pip"]);
    }

    #[test]
    fn tab_menu_states_and_languages() {
        assert_eq!(ids(&tab_entries("en", 1, false, false, false, false, None, &[])), ["tab.close", "tab.closeOthers!", "tab.reopen!", "tab.duplicate", "tab.pin", "tab.mute", "tab.split", "-", "tab.moveToNewWindow"]);
        assert_eq!(ids(&tab_entries("en", 2, false, true, false, false, None, &[]))[6], "tab.unsplit");
        let others = [(2, "Page b & c".to_string()), (5, "x".repeat(80))];
        let with_others = tab_entries("en", 3, true, false, false, false, None, &others);
        assert_eq!(ids(&with_others), ["tab.close", "tab.closeOthers", "tab.reopen", "tab.duplicate", "tab.pin", "tab.mute", "tab.split", "-", "tab.moveToNewWindow", "submenu"]);
        let Some(Entry::Submenu { label, items }) = with_others.last() else { panic!("a submenu") };
        assert_eq!(label, "Move to window");
        assert_eq!(ids(items), ["tab.moveToWindow:2", "tab.moveToWindow:5"]);
        assert!(matches!(&items[0], Entry::Item { label, .. } if label == "Page b && c"));
        assert!(matches!(&items[1], Entry::Item { label, .. } if label.chars().count() == MAX_LABEL));
        assert_eq!(ids(&tab_entries("en", 2, false, false, false, false, Some(true), &[]))[6], "tab.keepAwake");
        assert!(matches!(tab_entries("fr", 3, true, false, false, false, None, &others).last(), Some(Entry::Submenu { label, .. }) if label != "Move to window"));
        let labels = |lang| {
            tab_entries(lang, 2, true, false, false, false, None, &[]).into_iter().chain(entries(lang, Some(PAGE), &Target { link: Some("https://a.org".into()), image: Some("https://a.org/i".into()), selection: true, search: None, editable: true })).filter_map(|e| match e {
                Entry::Item { label, .. } => Some(label),
                _ => None,
            }).collect::<Vec<_>>()
        };
        let (en, fr) = (labels("en"), labels("fr"));
        assert!(en.contains(&"Close other tabs".to_string()) && en.contains(&"Copy Image Address".to_string()) && en.contains(&"Inspect".to_string()));
        assert!(fr.iter().all(|l| !en.contains(l)), "every French label differs from the English one");
        assert!(en.iter().chain(fr.iter()).all(|l| !l.contains('.') || l.contains(' ')), "a key is untranslated");
    }

    #[test]
    fn adblock_menu_counts_and_toggles_the_site() {
        assert_eq!(ids(&adblock_entries("en", 3, "ads.org", false)), ["adblock:count!", "-", "adblock:toggle:ads.org"]);
        let label = |entries: Vec<Entry>, at: usize| match &entries[at] {
            Entry::Item { label, .. } => label.clone(),
            _ => panic!("an item"),
        };
        assert_eq!(label(adblock_entries("en", 3, "a.org", false), 0), "Blocked on this page: 3");
        assert_eq!(label(adblock_entries("en", 3, "a.org", false), 2), "Disable on this site");
        assert_eq!(label(adblock_entries("en", 0, "a.org", true), 2), "Enable on this site");
        assert_ne!(label(adblock_entries("fr", 3, "a.org", true), 2), "Enable on this site");
    }

    #[test]
    fn permission_menu_shows_states_checks_and_follows_the_language() {
        let mut site = Site::default();
        site[Kind::Camera.index()] = Setting::Allow;
        site[Kind::Geolocation.index()] = Setting::Block;
        let entries = permission_entries("en", Some("a.org"), &site);
        let subs: Vec<(String, Vec<(String, Option<bool>)>)> = entries
            .iter()
            .filter_map(|e| match e {
                Entry::Submenu { label, items } => Some((label.clone(), items.iter().filter_map(|i| if let Entry::Item { label, checked, .. } = i { Some((label.clone(), *checked)) } else { None }).collect())),
                _ => None,
            })
            .collect();
        let names: Vec<&str> = subs.iter().map(|s| s.0.as_str()).collect();
        assert_eq!(names, ["Camera: Allow", "Microphone: Ask", "Location: Block", "Notifications: Ask"]);
        let ticks = |at: usize| subs[at].1.iter().map(|(l, c)| format!("{l}{}", if *c == Some(true) { "*" } else { "" })).collect::<Vec<_>>();
        assert_eq!(ticks(0), ["Ask", "Allow*", "Block"]);
        assert_eq!(ticks(1), ["Ask*", "Allow", "Block"]);
        assert_eq!(ticks(2), ["Ask", "Allow", "Block*"]);
        assert!(matches!(&entries[0], Entry::Item { label, enabled: false, .. } if label == "a.org"));
        assert_eq!(ids(&permission_entries("en", None, &site)), ["perm:none!"]);
        let fr = permission_entries("fr", Some("a.org"), &site);
        let fr_labels: Vec<String> = fr.iter().filter_map(|e| if let Entry::Submenu { label, .. } = e { Some(label.clone()) } else { None }).collect();
        assert!(fr_labels.iter().zip(names).all(|(f, e)| f != e), "{fr_labels:?}");
        let all = permission_entries("fr", None, &site).into_iter().chain(fr).chain(permission_entries("en", None, &site));
        let texts: Vec<String> = all.filter_map(|e| if let Entry::Item { label, .. } | Entry::Submenu { label, .. } = e { Some(label) } else { None }).collect();
        assert!(texts.iter().all(|l| !l.starts_with("lock.")), "a key is untranslated");
    }

    #[test]
    fn every_permission_entry_id_is_handled_by_on_menu() {
        for entry in permission_entries("en", Some("a.org"), &Site::default()) {
            let items = match entry {
                Entry::Submenu { items, .. } => items,
                other => vec![other],
            };
            for item in items {
                if let Entry::Item { id, enabled: true, .. } = item {
                    assert!(parse_perm(&id).is_some(), "{id} is not handled");
                }
            }
        }
        assert_eq!(parse_perm("perm:set:camera:block:a.org"), Some(Perm::Set(Kind::Camera, Setting::Block, "a.org".into())));
        assert_eq!(parse_perm("perm:reset:a.org"), Some(Perm::Reset("a.org".into())));
        assert_eq!(parse_perm("perm:all"), Some(Perm::All));
        for bad in ["perm:set:camera:maybe:a.org", "perm:set:mouse:allow:a.org", "perm:set:camera:allow", "perm:none"] {
            assert_eq!(parse_perm(bad), None, "{bad}");
        }
    }

    #[test]
    fn permission_entry_ids_carry_ipv6_and_punycode_hosts_back_intact() {
        for host in ["[::1]", "[2001:db8::ff00:42:8329]", "xn--bcher-kva.de", "a_b.test", "127.0.0.1"] {
            let entries = permission_entries("en", Some(host), &[Setting::Block, Setting::Ask, Setting::Ask, Setting::Ask]);
            let mut seen = 0;
            for entry in entries {
                let items = match entry {
                    Entry::Submenu { items, .. } => items,
                    other => vec![other],
                };
                for item in items {
                    if let Entry::Item { id, enabled: true, .. } = item {
                        match parse_perm(&id) {
                            Some(Perm::Set(_, _, back)) | Some(Perm::Reset(back)) => {
                                assert_eq!(back, host, "{id}");
                                assert_eq!(permissions::site_key(&back).as_deref(), Some(host));
                                seen += 1;
                            }
                            Some(Perm::All) => {}
                            None => panic!("{id} is not handled"),
                        }
                    }
                }
            }
            assert_eq!(seen, 13, "{host}");
        }
    }

    #[test]
    fn every_entry_id_is_handled() {
        let target = |editable| Target { link: Some("https://a.org".into()), image: Some("https://a.org/i".into()), selection: true, search: None, editable };
        let all = tab_entries("en", 2, true, false, false, false, None, &[]).into_iter().chain(entries("en", Some(WEB), &target(true))).chain(entries("en", Some(WEB), &target(false)));
        for entry in all {
            let flat = match entry {
                Entry::Submenu { items, .. } => items,
                other => vec![other],
            };
            for entry in flat {
                if let Entry::Item { id, .. } = entry {
                    assert!(IDS.contains(&id.as_str()), "{id} is not in IDS");
                }
            }
        }
    }

    fn tree() -> Vec<Value> {
        vec![
            json!({"id": "f1", "type": "folder", "title": "Reading", "children": [
                {"id": "b1", "type": "bookmark", "title": "Page a", "url": "http://a/"},
                {"id": "f2", "type": "folder", "title": "Deep", "children": []},
            ]}),
            json!({"id": "b2", "type": "bookmark", "title": "A & B", "url": "http://b/"}),
        ]
    }

    #[test]
    fn bookmark_menus_nest_folders_and_mark_an_empty_one() {
        let entries = bookmark_entries("en", &tree());
        let Entry::Submenu { label, items } = &entries[0] else { panic!("a folder is a submenu") };
        assert_eq!(label, "Reading");
        assert_eq!(ids(items), ["bm:open:b1", "submenu"]);
        let Entry::Submenu { items: deep, .. } = &items[1] else { panic!() };
        assert_eq!(ids(deep), ["bm:none!"]);
        assert!(matches!(&entries[1], Entry::Item { label, .. } if label == "A && B"));
        assert_eq!(ids(&bookmark_entries("en", &[])), ["bm:none!"]);
    }

    #[test]
    fn long_titles_are_cut_and_bar_item_menus_depend_on_the_kind() {
        let long = "x".repeat(80);
        assert_eq!(bar_label(&long).chars().count(), MAX_LABEL);
        assert!(bar_label(&long).ends_with('\u{2026}'));
        assert_eq!(ids(&bookmark_item_entries("en", "b1", false)), ["bm:tab:b1", "bm:rename:b1", "bm:delete:b1"]);
        assert_eq!(ids(&bookmark_item_entries("en", "f1", true)), ["bm:rename:f1", "bm:delete:f1"]);
        assert!(find(&tree(), "f2").is_some() && find(&tree(), "nope").is_none());
    }
}
