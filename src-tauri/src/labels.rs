pub const MAIN_ID: u64 = 1;

pub fn ui(window: u64) -> String {
    format!("ui-{window}")
}

pub fn find(window: u64) -> String {
    format!("find-{window}")
}

pub fn auth(id: u64) -> String {
    format!("auth-{id}")
}

fn numbered(label: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|prefix| label.strip_prefix(prefix).is_some_and(|n| n.parse::<u64>().is_ok()))
}

pub fn is_ui(label: &str) -> bool {
    numbered(label, &["ui-", "find-"])
}

pub fn is_auth(label: &str) -> bool {
    numbered(label, &["auth-"])
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn labels_follow_the_window_id() {
        assert_eq!(ui(1), "ui-1");
        assert_eq!(find(3), "find-3");
        assert_eq!(auth(7), "auth-7");
    }

    #[test]
    fn the_dialog_label_is_not_an_interface_label() {
        assert!(is_auth("auth-7") && !is_ui("auth-7") && !is_auth("ui-1") && !is_auth("auth-") && !is_auth("auth-x") && !is_auth("tab-3"));
    }

    #[test]
    fn only_interface_labels_are_recognised() {
        assert!(is_ui("ui-1") && is_ui("find-12"));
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
            for literal in ["\"ui\"", "\"find\"", "\"ui-", "\"find-", "\"auth-"] {
                assert!(!text.contains(literal), "{} spells {literal}", path.display());
            }
        }
    }
}
