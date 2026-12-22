// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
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
    pub editable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Page {
    pub can_back: bool,
    pub can_forward: bool,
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
    "tab.moveToNewWindow",
];

fn web_address(address: Option<String>) -> Option<String> {
    address.filter(|a| {
        let lower = a.to_ascii_lowercase();
        lower.starts_with("http://") || lower.starts_with("https://")
    })
}

impl Target {
    pub fn from_request(request: &MenuRequest, page: bool) -> Self {
        Target {
            link: web_address(request.link.clone()).filter(|_| page),
            image: web_address(request.image.clone()).filter(|_| page),
            selection: request.selection,
            editable: request.editable,
        }
    }
}

fn item(lang: &str, id: &str, key: &str, enabled: bool) -> Entry {
    Entry::Item { id: id.to_string(), label: i18n::translate(lang, key, &[]), accel: None, enabled }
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

pub fn tab_entries(lang: &str, tab_count: usize, can_reopen: bool, others: &[(u64, String)]) -> Vec<Entry> {
    let mut entries = vec![
        item(lang, "tab.close", "menu.closeTab", true),
        item(lang, "tab.closeOthers", "tabs.closeOthers", tab_count > 1),
        item(lang, "tab.reopen", "menu.reopen", can_reopen),
        item(lang, "tab.duplicate", "tabs.duplicate", true),
        Entry::Separator,
        item(lang, "tab.moveToNewWindow", "tabs.moveToNewWindow", true),
    ];
    if !others.is_empty() {
        let items = others.iter().map(|(id, title)| Entry::Item { id: format!("{MOVE_TO_WINDOW}{id}"), label: bar_label(title), accel: None, enabled: true });
        entries.push(Entry::Submenu { label: i18n::translate(lang, "tabs.moveToWindow", &[]), items: items.collect() });
    }
    entries
}

const ADBLOCK_TOGGLE: &str = "adblock:toggle:";

pub fn adblock_entries(lang: &str, blocked: u64, host: &str, allowed: bool) -> Vec<Entry> {
    let count = i18n::translate(lang, "adblock.menuCount", &[("n", &blocked.to_string())]);
    let key = if allowed { "adblock.menuEnable" } else { "adblock.menuDisable" };
    vec![
        Entry::Item { id: "adblock:count".into(), label: count, accel: None, enabled: false },
        Entry::Separator,
        Entry::Item { id: format!("{ADBLOCK_TOGGLE}{host}"), label: i18n::translate(lang, key, &[]), accel: None, enabled: true },
    ]
}

const MAX_LABEL: usize = 60;

fn bar_label(title: &str) -> String {
    let shown = if title.chars().count() > MAX_LABEL { title.chars().take(MAX_LABEL - 1).collect::<String>() + "\u{2026}" } else { title.to_string() };
    shown.replace('&', "&&")
}

pub fn bookmark_entries(lang: &str, nodes: &[Value]) -> Vec<Entry> {
    if nodes.is_empty() {
        return vec![item(lang, "bm:none", "bookmarksBar.empty", false)];
    }
    nodes
        .iter()
        .map(|n| {
            let label = bar_label(n["title"].as_str().unwrap_or_default());
            match (n["type"].as_str(), n["children"].as_array()) {
                (Some("folder"), Some(children)) => Entry::Submenu { label, items: bookmark_entries(lang, children) },
                _ => Entry::Item { id: format!("bm:open:{}", n["id"].as_str().unwrap_or_default()), label, accel: None, enabled: true },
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

fn present(app: &AppHandle, window: Window, at: tauri::Position, entries: Vec<Entry>, pending: Pending) -> Result<(), String> {
    *LAST.lock().unwrap_or_else(|e| e.into_inner()) = json!({
        "entries": entries,
        "webview": pending.webview,
        "tab": pending.tab,
        "link": pending.target.link,
        "image": pending.target.image,
        "selection": pending.target.selection,
        "editable": pending.target.editable,
    });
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
        windows.tab(id).map(|t| Page { can_back: t.can_go_back, can_forward: t.can_go_forward })
    });
    let target = Target::from_request(request, page.is_some());
    let entries = entries(state.language(), page, &target);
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
    popup_at(app, window, x, y, entries, None)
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
    let (count, can_reopen, others) = {
        let windows = state.windows();
        let owner = windows.owner_of_tab(id).ok_or_else(|| format!("Unknown tab: {id}"))?;
        let list = &windows.get(owner).ok_or("no such window")?.tabs;
        let named = |w: &crate::windows::Window| {
            let tab = w.tabs.active().and_then(|a| w.tabs.get(a));
            (w.id, tab.map_or_else(|| "Guppy".to_string(), |t| tabs::display_title(&t.url, &tabs::shown_url(&t.url), t.title.as_deref(), language)))
        };
        (list.tabs().len(), list.can_reopen(), windows.all().iter().filter(|w| w.id != owner).map(named).collect::<Vec<_>>())
    };
    popup_at(app, window, x, y, tab_entries(language, count, can_reopen, &others), Some(id))
}

pub fn popup_adblock(app: &AppHandle, window: Window, id: u64, x: f64, y: f64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let (url, blocked) = state.windows().tab(id).map(|t| (t.url.clone(), t.blocked)).ok_or_else(|| format!("Unknown tab: {id}"))?;
    let host = url::Url::parse(&url).ok().filter(|u| matches!(u.scheme(), "http" | "https")).and_then(|u| u.host_str().map(str::to_ascii_lowercase)).ok_or("not a web page")?;
    let allowed = state.settings.get().adblock_allowlist.contains(&host);
    popup_at(app, window, x, y, adblock_entries(state.language(), blocked, &host, allowed), Some(id))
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
    let Some(&id) = IDS.iter().find(|i| **i == id) else { return false };
    tauri::async_runtime::spawn(async move {
        let _ = run(&app, id, &pending);
    });
    true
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

fn copy_text(app: &AppHandle, window: u64, text: Option<&str>) -> Result<(), String> {
    let text = text.ok_or("nothing to copy")?;
    let owner = app.get_window(&labels::win(window)).and_then(|w| w.hwnd().ok()).unwrap_or(HWND(std::ptr::null_mut()));
    set_clipboard(owner, text)
}

fn set_clipboard(owner: HWND, text: &str) -> Result<(), String> {
    let wide: Vec<u16> = text.encode_utf16().chain([0]).collect();
    unsafe {
        OpenClipboard(Some(owner)).map_err(|e| e.to_string())?;
        let done = (|| {
            EmptyClipboard()?;
            let memory = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2)?;
            let locked = GlobalLock(memory) as *mut u16;
            if locked.is_null() {
                return Err(windows_core::Error::from_thread());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), locked, wide.len());
            let _ = GlobalUnlock(memory);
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

    const PAGE: Page = Page { can_back: false, can_forward: true };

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
    fn selection_offers_copy_and_inputs_offer_editing() {
        let selected = Target::from_request(&request(None, None, true, false), true);
        assert_eq!(ids(&entries("en", Some(PAGE), &selected))[..2], ["act.copy", "-"]);
        let empty_field = Target::from_request(&request(None, None, false, true), true);
        assert_eq!(ids(&entries("en", Some(PAGE), &empty_field))[..5], ["act.cut!", "act.copy!", "act.paste", "act.selectAll", "-"]);
        let filled_field = Target::from_request(&request(None, None, true, true), true);
        assert_eq!(ids(&entries("en", Some(PAGE), &filled_field))[..4], ["act.cut", "act.copy", "act.paste", "act.selectAll"]);
    }

    #[test]
    fn interface_offers_editing_only_and_never_links() {
        let target = Target::from_request(&request(Some("https://a.org"), Some("https://a.org/i.png"), false, true), false);
        assert_eq!(ids(&entries("en", None, &target)), ["act.cut!", "act.copy!", "act.paste", "act.selectAll"]);
        assert!(entries("en", None, &Target::from_request(&request(None, None, false, false), false)).is_empty());
    }

    #[test]
    fn tab_menu_states_and_languages() {
        assert_eq!(ids(&tab_entries("en", 1, false, &[])), ["tab.close", "tab.closeOthers!", "tab.reopen!", "tab.duplicate", "-", "tab.moveToNewWindow"]);
        let others = [(2, "Page b & c".to_string()), (5, "x".repeat(80))];
        let with_others = tab_entries("en", 3, true, &others);
        assert_eq!(ids(&with_others), ["tab.close", "tab.closeOthers", "tab.reopen", "tab.duplicate", "-", "tab.moveToNewWindow", "submenu"]);
        let Some(Entry::Submenu { label, items }) = with_others.last() else { panic!("a submenu") };
        assert_eq!(label, "Move to window");
        assert_eq!(ids(items), ["tab.moveToWindow:2", "tab.moveToWindow:5"]);
        assert!(matches!(&items[0], Entry::Item { label, .. } if label == "Page b && c"));
        assert!(matches!(&items[1], Entry::Item { label, .. } if label.chars().count() == MAX_LABEL));
        assert!(matches!(tab_entries("fr", 3, true, &others).last(), Some(Entry::Submenu { label, .. }) if label != "Move to window"));
        let labels = |lang| {
            tab_entries(lang, 2, true, &[]).into_iter().chain(entries(lang, Some(PAGE), &Target { link: Some("https://a.org".into()), image: Some("https://a.org/i".into()), selection: true, editable: true })).filter_map(|e| match e {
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
    fn every_entry_id_is_handled() {
        let all = tab_entries("en", 2, true, &[]).into_iter().chain(entries("en", Some(PAGE), &Target { link: Some("https://a.org".into()), image: Some("https://a.org/i".into()), selection: true, editable: true }));
        for entry in all {
            if let Entry::Item { id, .. } = entry {
                assert!(IDS.contains(&id.as_str()), "{id} is not in IDS");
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
