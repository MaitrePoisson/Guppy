// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::state::AppState;
use crate::{commands, i18n, labels, nav, tabs, webview2};
use serde::Serialize;
use std::sync::Mutex;
use tauri::menu::{CheckMenuItem, ContextMenu, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, LogicalPosition, Manager, Webview, Window};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Action {
    NewTab,
    NewWindow,
    NewPrivateWindow,
    CloseTab,
    Cycle(i32),
    Shift(i32),
    Nth(usize),
    Reopen,
    Omnibox,
    Find,
    Palette,
    Nav(&'static str),
    Bookmark,
    Zoom(i32),
    Fullscreen,
    OpenInternal(&'static str),
    ToggleBookmarksBar,
    SplitToggle,
    Reader,
}

pub const TABLE: &[(&str, Action)] = &[
    ("ctrl+t", Action::NewTab),
    ("ctrl+w", Action::CloseTab),
    ("ctrl+tab", Action::Cycle(1)),
    ("ctrl+shift+tab", Action::Cycle(-1)),
    ("ctrl+shift+pageup", Action::Shift(-1)),
    ("ctrl+shift+pagedown", Action::Shift(1)),
    ("ctrl+shift+t", Action::Reopen),
    ("ctrl+1", Action::Nth(1)),
    ("ctrl+2", Action::Nth(2)),
    ("ctrl+3", Action::Nth(3)),
    ("ctrl+4", Action::Nth(4)),
    ("ctrl+5", Action::Nth(5)),
    ("ctrl+6", Action::Nth(6)),
    ("ctrl+7", Action::Nth(7)),
    ("ctrl+8", Action::Nth(8)),
    ("ctrl+9", Action::Nth(9)),
    ("ctrl+l", Action::Omnibox),
    ("ctrl+f", Action::Find),
    ("ctrl+k", Action::Palette),
    ("ctrl+shift+s", Action::SplitToggle),
    ("ctrl+alt+r", Action::Reader),
    ("ctrl+r", Action::Nav("reload")),
    ("f5", Action::Nav("reload")),
    ("ctrl+shift+r", Action::Nav("reloadHard")),
    ("ctrl+f5", Action::Nav("reloadHard")),
    ("alt+left", Action::Nav("back")),
    ("alt+right", Action::Nav("forward")),
    ("ctrl+d", Action::Bookmark),
    ("ctrl+plus", Action::Zoom(1)),
    ("ctrl+shift+plus", Action::Zoom(1)),
    ("ctrl+minus", Action::Zoom(-1)),
    ("ctrl+0", Action::Zoom(0)),
    ("f11", Action::Fullscreen),
    ("f12", Action::Nav("devtools")),
    ("ctrl+shift+i", Action::Nav("devtools")),
    ("ctrl+h", Action::OpenInternal("history")),
    ("ctrl+j", Action::OpenInternal("downloads")),
    ("ctrl+shift+o", Action::OpenInternal("bookmarks")),
    ("ctrl+shift+b", Action::ToggleBookmarksBar),
    ("ctrl+n", Action::NewWindow),
    ("ctrl+shift+n", Action::NewPrivateWindow),
];

pub fn lookup(chord: &str) -> Option<Action> {
    TABLE.iter().find(|(name, _)| *name == chord).map(|(_, action)| *action)
}

pub fn dispatch(app: &AppHandle, window: u64, chord: &str) -> bool {
    let Some(action) = lookup(chord) else { return false };
    spawn(app, window, action);
    true
}

fn spawn(app: &AppHandle, window: u64, action: Action) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = run(&app, window, action).await;
    });
}

pub fn watch(app: &AppHandle, webview: &Webview) {
    let (app, label) = (app.clone(), webview.label().to_string());
    webview2::watch_accelerators(webview, move |chord| {
        let window = app.state::<AppState>().windows().context_for(&label, |_| None);
        window.is_some_and(|window| dispatch(&app, window, chord))
    });
}

async fn run(app: &AppHandle, window: u64, action: Action) -> Result<(), String> {
    match action {
        Action::NewTab => tabs::create(app, window, None).map(|_| ()),
        Action::CloseTab => tabs::close_active(app, window),
        Action::Cycle(dir) => tabs::cycle(app, window, dir),
        Action::Shift(dir) => tabs::shift(app, window, dir),
        Action::Nth(n) => tabs::nth(app, window, n),
        Action::Reopen => tabs::reopen(app, window).map(|_| ()),
        Action::Omnibox => focus_omnibox(app, window),
        Action::Find => crate::find::open(app, window),
        Action::Palette => crate::palette::toggle(app, window),
        Action::SplitToggle => tabs::split_toggle(app, window),
        Action::Reader => crate::reader::toggle(app, window).await.map(|_| ()),
        Action::Nav(name) => nav::on_active(app, window, name),
        Action::Bookmark => tabs::toggle_bookmark(&app.state::<AppState>(), window).map(|_| ()),
        Action::Zoom(dir) => nav::zoom(app, window, dir).map(|_| ()),
        Action::Fullscreen => toggle_fullscreen(app, window),
        Action::OpenInternal(name) => tabs::open_internal(app, window, name),
        Action::ToggleBookmarksBar => {
            let on = app.state::<AppState>().settings.get().bookmarks_bar;
            commands::apply_settings(app, &serde_json::json!({ "bookmarksBar": !on })).map(|_| ())
        }
        Action::NewWindow => crate::windows::create(app, Some(window)).map(|_| ()),
        Action::NewPrivateWindow => crate::windows::create_private(app, Some(window)).map(|_| ()),
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Entry {
    Item {
        id: String,
        label: String,
        accel: Option<&'static str>,
        enabled: bool,
        checked: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")]
        icon: Option<&'static str>,
    },
    Separator,
    Submenu { label: String, items: Vec<Entry> },
}

const ITEMS: &[(&str, &str, Option<&str>, &str, Action)] = &[
    ("newTab", "menu.newTab", Some("Ctrl+T"), "new-tab", Action::NewTab),
    ("newWindow", "menu.newWindow", Some("Ctrl+N"), "window", Action::NewWindow),
    ("newPrivateWindow", "menu.newPrivateWindow", Some("Ctrl+Shift+N"), "private", Action::NewPrivateWindow),
    ("splitView", "menu.splitView", Some("Ctrl+Shift+S"), "split", Action::SplitToggle),
    ("reader", "menu.reader", Some("Ctrl+Alt+R"), "reader", Action::Reader),
    ("bookmarksBar", "menu.bookmarksBarShow", Some("Ctrl+Shift+B"), "bookmarks-bar", Action::ToggleBookmarksBar),
    ("bookmarks", "menu.bookmarks", Some("Ctrl+Shift+O"), "bookmarks", Action::OpenInternal("bookmarks")),
    ("history", "menu.history", Some("Ctrl+H"), "history", Action::OpenInternal("history")),
    ("downloads", "menu.downloads", Some("Ctrl+J"), "downloads", Action::OpenInternal("downloads")),
    ("settings", "menu.settings", None, "settings", Action::OpenInternal("settings")),
    ("zoomIn", "menu.zoomIn", Some("Ctrl+="), "zoom-in", Action::Zoom(1)),
    ("zoomOut", "menu.zoomOut", Some("Ctrl+-"), "zoom-out", Action::Zoom(-1)),
    ("zoomReset", "menu.zoomReset", Some("Ctrl+0"), "zoom-reset", Action::Zoom(0)),
    ("fullscreen", "menu.fullscreen", Some("F11"), "fullscreen", Action::Fullscreen),
    ("devtools", "menu.devtools", Some("F12"), "devtools", Action::Nav("devtools")),
];

fn item(lang: &str, id: &str, bar: bool) -> Entry {
    let &(id, key, accel, icon, _) = ITEMS.iter().find(|i| i.0 == id).expect("known menu item");
    let key = if id == "bookmarksBar" && bar { "menu.bookmarksBarHide" } else { key };
    Entry::Item { id: id.to_string(), label: i18n::translate(lang, key, &[]), accel, enabled: true, checked: None, icon: Some(icon) }
}

pub fn menu_entries(lang: &str, bar: bool) -> Vec<Entry> {
    let one = |id| item(lang, id, bar);
    let zoom = Entry::Submenu { label: i18n::translate(lang, "menu.zoom", &[]), items: vec![one("zoomOut"), one("zoomReset"), one("zoomIn")] };
    vec![
        one("newTab"),
        one("newWindow"),
        one("newPrivateWindow"),
        Entry::Separator,
        one("splitView"),
        one("reader"),
        one("bookmarksBar"),
        zoom,
        one("fullscreen"),
        Entry::Separator,
        one("bookmarks"),
        one("history"),
        one("downloads"),
        Entry::Separator,
        one("devtools"),
        one("settings"),
    ]
}

pub fn native_item(app: &AppHandle, entry: &Entry) -> Result<Box<dyn tauri::menu::IsMenuItem<tauri::Wry>>, String> {
    let fail = |e: tauri::Error| e.to_string();
    Ok(match entry {
        Entry::Item { id, label, enabled, checked: Some(checked), .. } => Box::new(CheckMenuItem::with_id(app, id, label, *enabled, *checked, None::<&str>).map_err(fail)?),
        Entry::Item { id, label, accel, enabled, .. } => Box::new(
            MenuItem::with_id(app, id, label, *enabled, *accel)
                .or_else(|_| MenuItem::with_id(app, id, label, *enabled, None::<&str>))
                .map_err(fail)?,
        ),
        Entry::Separator => Box::new(PredefinedMenuItem::separator(app).map_err(fail)?),
        Entry::Submenu { label, items } => {
            let built = items.iter().map(|e| native_item(app, e)).collect::<Result<Vec<_>, _>>()?;
            let refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = built.iter().map(|b| b.as_ref()).collect();
            Box::new(Submenu::with_items(app, label, true, &refs).map_err(fail)?)
        }
    })
}

pub fn build_menu(app: &AppHandle) -> Result<Menu<tauri::Wry>, String> {
    let state = app.state::<AppState>();
    let entries = menu_entries(state.language(), state.settings.get().bookmarks_bar);
    let built = entries.iter().map(|e| native_item(app, e)).collect::<Result<Vec<_>, _>>()?;
    let refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = built.iter().map(|b| b.as_ref()).collect();
    Menu::with_items(app, &refs).map_err(|e| e.to_string())
}

static MENU_WINDOW: Mutex<Option<u64>> = Mutex::new(None);

pub fn popup_menu(app: &AppHandle, window: Window, x: f64, y: f64) -> Result<(), String> {
    if !(x.is_finite() && y.is_finite() && (0.0..=20000.0).contains(&x) && (0.0..=20000.0).contains(&y)) {
        return Err("invalid coordinates".into());
    }
    *MENU_WINDOW.lock().unwrap_or_else(|e| e.into_inner()) = labels::window_number(window.label());
    build_menu(app)?.popup_at(window, LogicalPosition::new(x, y)).map_err(|e| e.to_string())
}

pub fn on_menu(app: &AppHandle, window: Option<u64>, id: &str) -> bool {
    let Some(&(_, _, _, _, action)) = ITEMS.iter().find(|i| i.0 == id) else { return false };
    let popped = *MENU_WINDOW.lock().unwrap_or_else(|e| e.into_inner());
    spawn(app, window.or(popped).unwrap_or_else(|| tabs::window_for(app, None)), action);
    true
}

fn focus_omnibox(app: &AppHandle, window: u64) -> Result<(), String> {
    let ui = app.get_webview(&labels::ui(window)).ok_or("no interface")?;
    ui.set_focus().map_err(|e| e.to_string())?;
    app.emit_to(labels::ui(window), "ui:focus-omnibox", ()).map_err(|e| e.to_string())
}

fn toggle_fullscreen(app: &AppHandle, window: u64) -> Result<(), String> {
    let frame = app.get_window(&labels::win(window)).ok_or("no such window")?;
    let on = frame.is_fullscreen().map_err(|e| e.to_string())?;
    frame.set_fullscreen(!on).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn no_chord_is_bound_twice() {
        let mut seen = HashSet::new();
        for (chord, _) in TABLE {
            assert!(seen.insert(*chord), "{chord} is bound twice");
        }
    }

    #[test]
    fn every_bound_chord_can_be_produced_by_the_keyboard_reader() {
        use windows::core::w;
        use windows::Win32::UI::Input::KeyboardAndMouse::{LoadKeyboardLayoutW, ACTIVATE_KEYBOARD_LAYOUT_FLAGS};
        let layout = unsafe { LoadKeyboardLayoutW(w!("00000409"), ACTIVATE_KEYBOARD_LAYOUT_FLAGS(0)) }.unwrap();
        let mut produced = HashSet::new();
        for key in 0..=0xFFu32 {
            for mods in 0..8u8 {
                if let Some(name) = webview2::chord_name_in(layout, key, mods & 1 != 0, mods & 2 != 0, mods & 4 != 0) {
                    produced.insert(name);
                }
            }
        }
        for (chord, _) in TABLE {
            assert!(produced.contains(*chord), "{chord} is never named by chord_name");
        }
    }

    #[test]
    fn chords_are_matched_exactly() {
        assert_eq!(lookup("ctrl+t"), Some(Action::NewTab));
        assert_eq!(lookup("ctrl+shift+t"), Some(Action::Reopen));
        assert_eq!(lookup("ctrl+9"), Some(Action::Nth(9)));
        assert_eq!(lookup("ctrl+shift+pageup"), Some(Action::Shift(-1)));
        assert_eq!(lookup("ctrl+shift+pagedown"), Some(Action::Shift(1)));
        assert_eq!(lookup("t"), None);
        assert_eq!(lookup("ctrl+alt+t"), None);
        assert_eq!(lookup("ctrl+alt+r"), Some(Action::Reader));
        assert_eq!(lookup("ctrl+r"), Some(Action::Nav("reload")));
        assert_eq!(lookup("CTRL+T"), None);
    }

    #[test]
    fn digits_one_to_nine_select_their_tab() {
        for n in 1..=9usize {
            assert_eq!(lookup(&format!("ctrl+{n}")), Some(Action::Nth(n)));
        }
    }

    fn accel_chord(accel: &str) -> String {
        accel.to_lowercase().replace('=', "plus").replace('-', "minus")
    }

    #[test]
    fn each_menu_entry_does_what_its_shortcut_does() {
        for (id, _, accel, _, action) in ITEMS {
            if let Some(accel) = accel {
                assert_eq!(lookup(&accel_chord(accel)), Some(*action), "{id} and {accel} differ");
            }
        }
    }

    fn ids(entries: &[Entry]) -> Vec<String> {
        entries
            .iter()
            .flat_map(|e| match e {
                Entry::Item { id, .. } => vec![id.clone()],
                Entry::Submenu { items, .. } => ids(items),
                Entry::Separator => vec![],
            })
            .collect()
    }

    #[test]
    fn menu_has_every_item_once_in_four_groups_with_an_icon_each() {
        let entries = menu_entries("en", false);
        let all = ids(&entries);
        let mut sorted = all.clone();
        sorted.sort();
        sorted.dedup();
        assert_eq!(sorted.len(), all.len(), "an id is repeated");
        let mut expected: Vec<_> = ITEMS.iter().map(|i| i.0.to_string()).collect();
        expected.sort();
        assert_eq!(sorted, expected);
        assert_eq!(all.len(), 15);
        let groups: Vec<Vec<String>> = entries.split(|e| *e == Entry::Separator).map(ids).collect();
        assert_eq!(groups.len(), 4);
        assert!(groups.iter().all(|g| !g.is_empty()), "an empty group");
        assert_eq!(groups[0], ["newTab", "newWindow", "newPrivateWindow"]);
        assert_eq!(groups[1], ["splitView", "reader", "bookmarksBar", "zoomOut", "zoomReset", "zoomIn", "fullscreen"]);
        assert_eq!(groups[2], ["bookmarks", "history", "downloads"]);
        assert_eq!(groups[3], ["devtools", "settings"]);
        assert!(matches!(entries.last(), Some(Entry::Item { id, .. }) if id == "settings"));
        let zooms: Vec<_> = entries.iter().filter(|e| matches!(e, Entry::Submenu { .. })).collect();
        assert_eq!(zooms.len(), 1, "the zoom row is the only submenu");
        fn icons(entries: &[Entry], out: &mut Vec<&'static str>) {
            for e in entries {
                match e {
                    Entry::Item { icon, id, .. } => out.push(icon.unwrap_or_else(|| panic!("{id} has no icon"))),
                    Entry::Submenu { items, .. } => icons(items, out),
                    Entry::Separator => {}
                }
            }
        }
        let mut names = vec![];
        icons(&entries, &mut names);
        names.sort();
        names.dedup();
        assert_eq!(names.len(), 15, "an icon is shared");
    }

    #[test]
    fn menu_accelerators_stay_unique_and_bound() {
        let mut seen = HashSet::new();
        for e in menu_entries("en", true) {
            for item in match e { Entry::Submenu { items, .. } => items, e => vec![e] } {
                if let Entry::Item { id, accel: Some(a), .. } = item {
                    assert!(seen.insert(a), "{id}: {a} is shared");
                    assert!(TABLE.iter().any(|(c, _)| *c == accel_chord(a)), "{id}: {a} is not a bound chord");
                }
            }
        }
        assert_eq!(seen.len(), 14);
    }

    #[test]
    fn menu_follows_language_and_bar_state() {
        let labels = |lang, bar| {
            let mut out = vec![];
            for e in menu_entries(lang, bar) {
                match e {
                    Entry::Item { label, .. } => out.push(label),
                    Entry::Submenu { label, items } => {
                        out.push(label);
                        out.extend(items.into_iter().filter_map(|i| if let Entry::Item { label, .. } = i { Some(label) } else { None }));
                    }
                    Entry::Separator => {}
                }
            }
            out
        };
        let en = labels("en", false);
        assert!(en.contains(&"New Tab".to_string()) && en.contains(&"Show Bookmarks Bar".to_string()) && en.contains(&"Zoom In".to_string()));
        assert!(en.contains(&"Reader View".to_string()));
        assert!(labels("en", true).contains(&"Hide Bookmarks Bar".to_string()));
        let fr = labels("fr", false);
        assert!(fr.contains(&"Historique".to_string()) && fr.contains(&"Mode lecture".to_string()) && fr.contains(&"Plein \u{e9}cran".to_string()));
        assert!(en.iter().chain(fr.iter()).all(|l| !l.starts_with("menu.")), "a key is untranslated");
    }
}
