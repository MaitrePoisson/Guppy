// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
pub const MAIN_ID: u64 = 1;

pub fn win(window: u64) -> String {
    if window == MAIN_ID {
        "main".into()
    } else {
        format!("win-{window}")
    }
}

pub fn window_number(label: &str) -> Option<u64> {
    if label == "main" {
        Some(MAIN_ID)
    } else {
        label.strip_prefix("win-")?.parse().ok().filter(|n| *n != MAIN_ID)
    }
}

pub fn ui(window: u64) -> String {
    format!("ui-{window}")
}

pub fn find(window: u64) -> String {
    format!("find-{window}")
}

#[allow(dead_code)]
pub fn devtools(window: u64) -> String {
    format!("devtools-{window}")
}

pub fn clip(window: u64) -> String {
    format!("clip-{window}")
}

pub fn clip_toast(window: u64) -> String {
    format!("clip-toast-{window}")
}

pub fn split(window: u64) -> String {
    format!("split-{window}")
}

pub fn palette(window: u64) -> String {
    format!("palette-{window}")
}

pub fn suggest(window: u64) -> String {
    format!("suggest-{window}")
}

pub fn menu(window: u64) -> String {
    format!("menu-{window}")
}

pub fn auth(id: u64) -> String {
    format!("auth-{id}")
}

pub fn permission(id: u64) -> String {
    format!("permission-{id}")
}

fn numbered(label: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|prefix| label.strip_prefix(prefix).is_some_and(|n| n.parse::<u64>().is_ok()))
}

pub fn is_ui(label: &str) -> bool {
    numbered(label, &["ui-", "find-", "palette-", "split-", "menu-", "devtools-", "clip-toast-", "clip-", "suggest-"])
}

pub fn window_of(label: &str) -> Option<u64> {
    ["ui-", "find-", "palette-", "split-", "menu-", "devtools-", "clip-toast-", "clip-", "suggest-"].iter().find_map(|prefix| label.strip_prefix(prefix)?.parse().ok())
}

pub fn dialog_of(label: &str) -> Option<u64> {
    label.strip_prefix("auth-")?.parse().ok()
}

pub fn is_auth(label: &str) -> bool {
    numbered(label, &["auth-"])
}

pub fn permission_of(label: &str) -> Option<u64> {
    label.strip_prefix("permission-")?.parse().ok()
}

pub fn is_permission(label: &str) -> bool {
    permission_of(label).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn labels_follow_the_window_id() {
        assert_eq!(ui(1), "ui-1");
        assert_eq!(find(3), "find-3");
        assert_eq!(palette(2), "palette-2");
        assert_eq!((menu(6), window_of(&menu(6)), is_ui(&menu(6)), is_ui("menu-x"), window_number(&menu(6))), ("menu-6".to_string(), Some(6), true, false, None));
        assert_eq!((split(5), window_of(&split(5)), is_ui(&split(5)), is_ui("split-x")), ("split-5".to_string(), Some(5), true, false));
        assert_eq!((devtools(4), window_of(&devtools(4)), is_ui(&devtools(4)), is_ui("devtools-x"), window_number(&devtools(4))), ("devtools-4".to_string(), Some(4), true, false, None));
        assert_eq!(auth(7), "auth-7");
        assert_eq!(permission(8), "permission-8");
    }

    #[test]
    fn the_first_window_is_main_and_the_others_are_numbered() {
        assert_eq!((win(1).as_str(), win(2).as_str(), win(13).as_str()), ("main", "win-2", "win-13"));
    }

    #[test]
    fn a_window_label_maps_back_to_its_number() {
        assert_eq!((window_number("main"), window_number(&win(2)), window_number("win-1"), window_number("win-x"), window_number("ui-1"), window_number("auth-1")), (Some(1), Some(2), None, None, None, None));
    }

    #[test]
    fn interface_and_dialog_labels_map_back_to_numbers() {
        assert_eq!((window_of(&ui(3)), window_of(&find(4)), window_of("ui-x"), window_of("tab-3"), window_of(&auth(5))), (Some(3), Some(4), None, None, None));
        assert_eq!((dialog_of(&auth(5)), dialog_of(&ui(5)), dialog_of("auth-x")), (Some(5), None, None));
    }

    #[test]
    fn the_dialog_label_is_not_an_interface_label() {
        assert!(is_auth("auth-7") && !is_ui("auth-7") && !is_auth("ui-1") && !is_auth("auth-") && !is_auth("auth-x") && !is_auth("tab-3"));
    }

    #[test]
    fn the_prompt_label_maps_back_to_its_number_and_is_nothing_else() {
        assert_eq!((permission_of(&permission(9)), permission_of("permission-"), permission_of("permission-x"), permission_of("auth-9")), (Some(9), None, None, None));
        assert!(is_permission("permission-3") && !is_permission("auth-3") && !is_ui("permission-3") && !is_auth("permission-3") && window_number("permission-1").is_none());
    }

    #[test]
    fn only_interface_labels_are_recognised() {
        assert!(is_ui("ui-1") && is_ui("find-12") && is_ui("palette-3"));
        assert!(!is_ui("palette") && !is_ui("palette-x") && !is_auth("palette-1") && window_number("palette-1").is_none());
        assert_eq!((window_of(&palette(4)), dialog_of(&palette(4))), (Some(4), None));
        assert!(!is_ui("ui") && !is_ui("find") && !is_ui("ui-x") && !is_ui("tab-1") && !is_ui("ui-1-2") && !is_ui("xui-1"));
    }

    #[test]
    fn no_other_module_spells_an_interface_label() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.file_name().unwrap() == "labels.rs" || path.extension().is_none_or(|e| e != "rs") {
                continue;
            }
            let text = fs::read_to_string(&path).unwrap();
            for literal in ["\"ui\"", "\"find\"", "\"ui-", "\"find-", "\"palette-", "\"menu-", "\"devtools-", "\"split-", "\"clip-toast-", "\"clip-", "\"auth-", "\"permission-", "\"win-"] {
                assert!(!text.contains(literal), "{} spells {literal}", path.display());
            }
        }
    }
}
