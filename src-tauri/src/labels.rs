pub const MAIN_ID: u64 = 1;

pub fn ui(window: u64) -> String {
    format!("ui-{window}")
}

pub fn find(window: u64) -> String {
    format!("find-{window}")
}

pub fn is_ui(label: &str) -> bool {
    ["ui-", "find-"].iter().any(|prefix| label.strip_prefix(prefix).is_some_and(|n| n.parse::<u64>().is_ok()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn labels_follow_the_window_id() {
        assert_eq!(ui(1), "ui-1");
        assert_eq!(find(3), "find-3");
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
            for literal in ["\"ui\"", "\"find\"", "\"ui-", "\"find-"] {
                assert!(!text.contains(literal), "{} spells {literal}", path.display());
            }
        }
    }
}
