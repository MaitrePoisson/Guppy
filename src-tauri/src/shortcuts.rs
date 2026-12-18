use crate::state::AppState;
use crate::{labels, nav, tabs, webview2};
use tauri::{AppHandle, Emitter, Manager, Webview};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Action {
    NewTab,
    CloseTab,
    Cycle(i32),
    Nth(usize),
    Reopen,
    Omnibox,
    Nav(&'static str),
    Bookmark,
    Zoom(i32),
    Fullscreen,
}

pub const TABLE: &[(&str, Action)] = &[
    ("ctrl+t", Action::NewTab),
    ("ctrl+w", Action::CloseTab),
    ("ctrl+tab", Action::Cycle(1)),
    ("ctrl+shift+tab", Action::Cycle(-1)),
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
];

pub fn lookup(chord: &str) -> Option<Action> {
    TABLE.iter().find(|(name, _)| *name == chord).map(|(_, action)| *action)
}

pub fn dispatch(app: &AppHandle, chord: &str) -> bool {
    let Some(action) = lookup(chord) else { return false };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = run(&app, action);
    });
    true
}

pub fn watch(app: &AppHandle, webview: &Webview) {
    let app = app.clone();
    webview2::watch_accelerators(webview, move |chord| dispatch(&app, chord));
}

fn run(app: &AppHandle, action: Action) -> Result<(), String> {
    match action {
        Action::NewTab => tabs::create(app, None).map(|_| ()),
        Action::CloseTab => tabs::close_active(app),
        Action::Cycle(dir) => tabs::cycle(app, dir),
        Action::Nth(n) => tabs::nth(app, n),
        Action::Reopen => tabs::reopen(app).map(|_| ()),
        Action::Omnibox => focus_omnibox(app),
        Action::Nav(name) => nav::on_active(app, name),
        Action::Bookmark => tabs::toggle_bookmark(&app.state::<AppState>()).map(|_| ()),
        Action::Zoom(dir) => nav::zoom(app, dir).map(|_| ()),
        Action::Fullscreen => toggle_fullscreen(app),
    }
}

fn focus_omnibox(app: &AppHandle) -> Result<(), String> {
    let ui = app.get_webview(&labels::ui(labels::MAIN_ID)).ok_or("no interface")?;
    ui.set_focus().map_err(|e| e.to_string())?;
    app.emit("ui:focus-omnibox", ()).map_err(|e| e.to_string())
}

fn toggle_fullscreen(app: &AppHandle) -> Result<(), String> {
    let window = app.get_window(tabs::MAIN_WINDOW).ok_or("no main window")?;
    let on = window.is_fullscreen().map_err(|e| e.to_string())?;
    window.set_fullscreen(!on).map_err(|e| e.to_string())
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
        let mut produced = HashSet::new();
        for key in 0..=0xFFu32 {
            for mods in 0..8u8 {
                if let Some(name) = webview2::chord_name(key, mods & 1 != 0, mods & 2 != 0, mods & 4 != 0) {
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
        assert_eq!(lookup("t"), None);
        assert_eq!(lookup("ctrl+alt+t"), None);
        assert_eq!(lookup("CTRL+T"), None);
    }

    #[test]
    fn digits_one_to_nine_select_their_tab() {
        for n in 1..=9usize {
            assert_eq!(lookup(&format!("ctrl+{n}")), Some(Action::Nth(n)));
        }
    }
}
