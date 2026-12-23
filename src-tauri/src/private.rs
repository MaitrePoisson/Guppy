// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Manager, Wry};

pub const PRIVATE_MARK: [u8; 4] = *b"gpPv";
const PROFILE_PREFIX: &str = "wv2profile_";
const CLOSE_ATTEMPTS: u32 = 10;
const CLOSE_WAIT: Duration = Duration::from_millis(200);
const EXIT_WAIT: Duration = Duration::from_secs(3);
const HELPER_SECONDS: u32 = 60;

static CREATED: AtomicBool = AtomicBool::new(false);

fn nonce() -> [u8; 4] {
    static NONCE: OnceLock<[u8; 4]> = OnceLock::new();
    *NONCE.get_or_init(|| uuid::Uuid::new_v4().as_bytes()[..4].try_into().unwrap_or_default())
}

pub fn profile_id(window: u64) -> [u8; 16] {
    let mut id = [0u8; 16];
    id[..4].copy_from_slice(&PRIVATE_MARK);
    id[4..8].copy_from_slice(&nonce());
    id[8..].copy_from_slice(&window.to_be_bytes());
    id
}

#[cfg(test)]
pub fn is_private_profile(id: &[u8; 16]) -> bool {
    id[..4] == PRIVATE_MARK
}

fn data_dir() -> Option<PathBuf> {
    std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").filter(|v| !v.is_empty()).map(PathBuf::from)
}

pub fn configure(builder: WebviewBuilder<Wry>, window: u64, private: bool) -> WebviewBuilder<Wry> {
    let builder = match data_dir() {
        Some(dir) => builder.data_directory(dir),
        None => builder,
    };
    if private {
        CREATED.store(true, Ordering::SeqCst);
        builder.incognito(true).profile_identifier(profile_id(window))
    } else {
        builder
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn root(app: &AppHandle) -> Option<PathBuf> {
    data_dir().or_else(|| app.path().app_local_data_dir().ok()).map(|dir| dir.join("EBWebView"))
}

pub fn leftover(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.starts_with("removed") || name.starts_with("tauriremovedprofile_") || name.starts_with(&format!("{PROFILE_PREFIX}{}", hex(&PRIVATE_MARK)))
}

fn leftovers(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(root) else { return Vec::new() };
    entries.flatten().filter(|e| leftover(&e.file_name().to_string_lossy())).map(|e| e.path()).collect()
}

fn remove_all(root: &Path) -> Vec<PathBuf> {
    leftovers(root).into_iter().filter(|dir| std::fs::remove_dir_all(dir).is_err() && dir.exists()).collect()
}

fn forget_keys(map: &mut serde_json::Map<String, serde_json::Value>) -> bool {
    let before = map.len();
    map.retain(|name, _| !leftover(name.rsplit(['\\', '/']).next().unwrap_or(name)));
    map.len() != before
}

fn forget(state: &mut serde_json::Value) -> bool {
    let mut changed = state.get_mut("variations_google_groups").and_then(|m| m.as_object_mut()).is_some_and(forget_keys);
    let Some(profile) = state.get_mut("profile").and_then(|p| p.as_object_mut()) else { return changed };
    for key in ["info_cache", "edge_preference_files_seen"] {
        changed |= profile.get_mut(key).and_then(|m| m.as_object_mut()).is_some_and(forget_keys);
    }
    for key in ["profiles_order", "last_active_profiles"] {
        if let Some(list) = profile.get_mut(key).and_then(|l| l.as_array_mut()) {
            let before = list.len();
            list.retain(|name| !name.as_str().is_some_and(leftover));
            changed |= list.len() != before;
        }
    }
    if profile.get("last_used").and_then(|v| v.as_str()).is_some_and(leftover) {
        profile.insert("last_used".into(), "Default".into());
        changed = true;
    }
    changed
}

fn forget_in(root: &Path) {
    let file = root.join("Local State");
    let Ok(text) = std::fs::read_to_string(&file) else { return };
    let Ok(mut state) = serde_json::from_str::<serde_json::Value>(&text) else { return };
    if forget(&mut state) {
        let _ = std::fs::write(&file, state.to_string());
    }
}

pub fn sweep(app: &AppHandle) {
    if let Some(root) = root(app) {
        remove_all(&root);
        forget_in(&root);
    }
}

pub fn discard(app: &AppHandle, window: u64) {
    let (app, id) = (app.clone(), profile_id(window));
    std::thread::spawn(move || {
        for _ in 0..CLOSE_ATTEMPTS {
            std::thread::sleep(CLOSE_WAIT);
            if tauri::async_runtime::block_on(app.remove_profile(id)).is_ok() {
                return;
            }
        }
    });
}

pub fn helper_script(dirs: &[PathBuf]) -> String {
    let all = dirs.iter().map(|d| format!("\"{}\"", d.display())).collect::<Vec<_>>();
    let removal = all.iter().map(|d| format!("rmdir /s /q {d} 2>nul")).collect::<Vec<_>>().join(" & ");
    let gone = all.iter().map(|d| format!("if not exist {d}")).collect::<Vec<_>>().join(" ");
    format!("for /l %i in (1,1,{HELPER_SECONDS}) do @(ping -n 2 127.0.0.1 >nul & {removal} & {gone} exit)")
}

pub fn cleanup_blocking(app: &AppHandle) {
    if !CREATED.load(Ordering::SeqCst) {
        return;
    }
    let Some(root) = root(app) else { return };
    let end = Instant::now() + EXIT_WAIT;
    let mut left = remove_all(&root);
    while !left.is_empty() && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(100));
        left = remove_all(&root);
    }
    if !left.is_empty() {
        use std::os::windows::process::CommandExt;
        const NO_WINDOW_DETACHED: u32 = 0x0800_0000 | 0x0000_0008;
        let _ = std::process::Command::new("cmd").raw_arg(format!("/c {}", helper_script(&left))).creation_flags(NO_WINDOW_DETACHED).spawn();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_private_profiles_and_removed_folders_are_leftovers() {
        let names = ["EBWebView", "Default", "WV2Profile_67705076deadbeef0011223344556677", "wv2profile_67705076AB", "Removed123", "TauriRemovedProfile_9", "WV2Profile_0a0b0c0d6f9497bfc20b7c58a8019bac", "WV2Profile_6770507", "Local State", "Crashpad"];
        let found: Vec<_> = names.iter().filter(|n| leftover(n)).collect();
        assert_eq!(found, [&"WV2Profile_67705076deadbeef0011223344556677", &"wv2profile_67705076AB", &"Removed123", &"TauriRemovedProfile_9"]);
    }

    #[test]
    fn the_profile_of_a_window_is_a_leftover_by_its_folder_name() {
        assert!(leftover(&format!("WV2Profile_{}", hex(&profile_id(3)))));
        assert!(!leftover(&format!("WV2Profile_{}", hex(&[0u8; 16]))));
    }

    #[test]
    fn leftovers_are_found_on_disk_and_removed_and_a_normal_profile_stays() {
        let root = std::env::temp_dir().join(format!("guppy-private-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let private = root.join(format!("WV2Profile_{}", hex(&profile_id(1))));
        for dir in [&private, &root.join("Removed9"), &root.join("WV2Profile_00112233445566778899aabbccddeeff"), &root.join("Default")] {
            std::fs::create_dir_all(dir.join("sub")).unwrap();
        }
        assert_eq!(leftovers(&root).len(), 2);
        assert!(remove_all(&root).is_empty());
        assert!(!private.exists() && !root.join("Removed9").exists());
        assert!(root.join("Default").exists() && root.join("WV2Profile_00112233445566778899aabbccddeeff").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_browser_state_forgets_private_profiles_only() {
        let private = format!("WV2Profile_{}", hex(&profile_id(2)));
        let mut state = serde_json::json!({"profile": {
            "info_cache": {"Default": {"name": "x"}, private.clone(): {"active_time": 1}},
            "edge_preference_files_seen": {format!("C:\\d\\EBWebView\\{private}"): {}, "C:\\d\\EBWebView\\Default": {}},
            "profiles_order": ["Default", private.clone()],
            "last_active_profiles": [private.clone()],
            "last_used": private
        }, "variations_google_groups": {private.clone(): [], "Default": []}, "other": 1});
        assert!(forget(&mut state));
        assert_eq!(state["profile"]["info_cache"].as_object().unwrap().len(), 1);
        assert_eq!(state["profile"]["edge_preference_files_seen"].as_object().unwrap().len(), 1);
        assert_eq!(state["profile"]["profiles_order"], serde_json::json!(["Default"]));
        assert_eq!(state["profile"]["last_active_profiles"], serde_json::json!([]));
        assert_eq!(state["profile"]["last_used"], "Default");
        assert_eq!(state["variations_google_groups"].as_object().unwrap().len(), 1);
        assert!(!forget(&mut state));
    }

    #[test]
    fn the_exit_helper_loops_until_every_folder_is_gone() {
        let script = helper_script(&[PathBuf::from("C:/d/a"), PathBuf::from("C:/d/b")]);
        assert!(script.starts_with("for /l %i in (1,1,60) do @("));
        assert!(script.contains("rmdir /s /q \"C:/d/a\" 2>nul & rmdir /s /q \"C:/d/b\" 2>nul"));
        assert!(script.ends_with("if not exist \"C:/d/a\" if not exist \"C:/d/b\" exit)"));
    }

    #[test]
    fn a_private_profile_carries_the_mark_and_its_window() {
        let id = profile_id(7);
        assert!(is_private_profile(&id));
        assert_eq!(&id[..4], &PRIVATE_MARK);
        assert_eq!(&id[8..], &7u64.to_be_bytes());
    }

    #[test]
    fn profiles_are_unique_per_window() {
        let ids: Vec<_> = (1..=50).map(profile_id).collect();
        for (i, a) in ids.iter().enumerate() {
            assert!(ids[i + 1..].iter().all(|b| a != b));
        }
    }

    #[test]
    fn a_normal_identifier_is_never_private() {
        assert!(!is_private_profile(&[0; 16]));
        assert!(!is_private_profile(&[0xff; 16]));
        assert!(!is_private_profile(uuid::Uuid::nil().as_bytes()));
        let mut near = profile_id(1);
        near[3] ^= 1;
        assert!(!is_private_profile(&near));
    }
}
