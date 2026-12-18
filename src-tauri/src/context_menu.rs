use crate::shortcuts::{native_item, Entry};
use crate::state::AppState;
use crate::webview2::MenuRequest;
use crate::{i18n, nav, tabs, webview2};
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

fn item(lang: &str, id: &'static str, key: &str, enabled: bool) -> Entry {
    Entry::Item { id, label: i18n::translate(lang, key, &[]), accel: None, enabled }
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

pub fn tab_entries(lang: &str, tab_count: usize, can_reopen: bool) -> Vec<Entry> {
    vec![
        item(lang, "tab.close", "menu.closeTab", true),
        item(lang, "tab.closeOthers", "tabs.closeOthers", tab_count > 1),
        item(lang, "tab.reopen", "menu.reopen", can_reopen),
        item(lang, "tab.duplicate", "tabs.duplicate", true),
        Entry::Separator,
        item(lang, "tab.moveToNewWindow", "tabs.moveToNewWindow", false),
    ]
}

fn menu_of(app: &AppHandle, entries: &[Entry]) -> Result<Menu<tauri::Wry>, String> {
    let built = entries.iter().map(|e| native_item(app, e)).collect::<Result<Vec<_>, _>>()?;
    let refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = built.iter().map(|b| b.as_ref()).collect();
    Menu::with_items(app, &refs).map_err(|e| e.to_string())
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
        let list = state.tabs.lock().unwrap_or_else(|e| e.into_inner());
        list.get(id).map(|t| Page { can_back: t.can_go_back, can_forward: t.can_go_forward })
    });
    let target = Target::from_request(request, page.is_some());
    let entries = entries(state.language(), page, &target);
    if entries.is_empty() {
        return Ok(());
    }
    let origin = webview.position().map_err(|e| e.to_string())?;
    let at = PhysicalPosition::new(origin.x + request.x, origin.y + request.y);
    let pending = Pending { webview: Some(webview.label().to_string()), tab, target };
    present(app, webview.window(), at.into(), entries, pending)
}

pub fn popup_tab(app: &AppHandle, window: Window, id: u64, x: f64, y: f64) -> Result<(), String> {
    if !(x.is_finite() && y.is_finite() && (0.0..=20000.0).contains(&x) && (0.0..=20000.0).contains(&y)) {
        return Err("invalid coordinates".into());
    }
    let state = app.state::<AppState>();
    let (count, can_reopen) = {
        let list = state.tabs.lock().unwrap_or_else(|e| e.into_inner());
        list.get(id).ok_or_else(|| format!("Unknown tab: {id}"))?;
        (list.tabs().len(), list.can_reopen())
    };
    let entries = tab_entries(state.language(), count, can_reopen);
    let pending = Pending { webview: None, tab: Some(id), target: Target::default() };
    present(app, window, LogicalPosition::new(x, y).into(), entries, pending)
}

pub fn on_menu(app: &AppHandle, id: &str) -> bool {
    let Some(&id) = IDS.iter().find(|i| **i == id) else { return false };
    let Some(pending) = PENDING.lock().unwrap_or_else(|e| e.into_inner()).clone() else { return false };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = run(&app, id, &pending);
    });
    true
}

fn run(app: &AppHandle, id: &str, pending: &Pending) -> Result<(), String> {
    let tab = pending.tab.unwrap_or_default();
    let target = &pending.target;
    let edit = |command: &'static str| {
        let webview = pending.webview.as_deref().and_then(|label| app.get_webview(label)).ok_or("no webview")?;
        let _ = webview.set_focus();
        webview2::edit(&webview, command);
        Ok(())
    };
    match id {
        "ctx.openLink" => tabs::create(app, target.link.clone()).map(|_| ()),
        "ctx.copyLink" => copy_text(app, target.link.as_deref()),
        "ctx.copyImage" => copy_text(app, target.image.as_deref()),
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
        "tab.reopen" => tabs::reopen(app).map(|_| ()),
        "tab.duplicate" => {
            let url = app.state::<AppState>().tabs.lock().unwrap_or_else(|e| e.into_inner()).get(tab).map(|t| tabs::shown_url(&t.url));
            tabs::create(app, Some(url.ok_or("unknown tab")?)).map(|_| ())
        }
        _ => Ok(()),
    }
}

fn copy_text(app: &AppHandle, text: Option<&str>) -> Result<(), String> {
    let text = text.ok_or("nothing to copy")?;
    let owner = app.get_window(tabs::MAIN_WINDOW).and_then(|w| w.hwnd().ok()).unwrap_or(HWND(std::ptr::null_mut()));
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
        assert_eq!(ids(&tab_entries("en", 1, false)), ["tab.close", "tab.closeOthers!", "tab.reopen!", "tab.duplicate", "-", "tab.moveToNewWindow!"]);
        assert_eq!(ids(&tab_entries("en", 3, true)), ["tab.close", "tab.closeOthers", "tab.reopen", "tab.duplicate", "-", "tab.moveToNewWindow!"]);
        let labels = |lang| {
            tab_entries(lang, 2, true).into_iter().chain(entries(lang, Some(PAGE), &Target { link: Some("https://a.org".into()), image: Some("https://a.org/i".into()), selection: true, editable: true })).filter_map(|e| match e {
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
    fn every_entry_id_is_handled() {
        let all = tab_entries("en", 2, true).into_iter().chain(entries("en", Some(PAGE), &Target { link: Some("https://a.org".into()), image: Some("https://a.org/i".into()), selection: true, editable: true }));
        for entry in all {
            if let Entry::Item { id, .. } = entry {
                assert!(IDS.contains(&id), "{id} is not in IDS");
            }
        }
    }
}
