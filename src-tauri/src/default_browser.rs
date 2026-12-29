// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::state::AppState;
use crate::tabs;
use tauri::{AppHandle, Manager};
use ::windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
use windows_core::w;

const PROG_ID: &str = "GuppyURL";
const SETTINGS_PAGE: &str = "ms-settings:defaultapps?registeredAppUser=Guppy";
const MAX_LINK: usize = 2048;

pub fn link_from(args: impl IntoIterator<Item = String>) -> Option<String> {
    args.into_iter().skip(1).find(|arg| {
        let lower = arg.to_ascii_lowercase();
        (lower.starts_with("http://") || lower.starts_with("https://")) && arg.encode_utf16().count() <= MAX_LINK && !arg.chars().any(|c| c.is_whitespace() || c.is_control())
    })
}

pub fn open_link(app: &AppHandle, link: String) {
    let Some(window) = app.state::<AppState>().windows().current_normal() else { return };
    let _ = tabs::create(app, window, Some(link));
}

pub fn second_launch(app: &AppHandle, args: Vec<String>) {
    let Some(link) = link_from(args) else { return };
    let app = app.clone();
    tauri::async_runtime::spawn(async move { open_link(&app, link) });
}

pub fn is_default() -> bool {
    let mut buffer = [0u16; 64];
    let mut size = std::mem::size_of_val(&buffer) as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice"),
            w!("ProgId"),
            RRF_RT_REG_SZ,
            None,
            Some(buffer.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    status.is_ok() && String::from_utf16_lossy(&buffer).trim_end_matches('\0') == PROG_ID
}

pub fn choose() -> Result<(), String> {
    tauri_plugin_opener::open_url(SETTINGS_PAGE, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link(args: &[&str]) -> Option<String> {
        link_from(args.iter().map(|a| a.to_string()))
    }

    #[test]
    fn only_a_web_link_given_after_the_program_name_is_opened() {
        assert_eq!(link(&["guppy.exe", "--force-run", "HTTPS://a.example/x?q=1"]), Some("HTTPS://a.example/x?q=1".into()));
        assert_eq!(link(&["https://program.example"]), None);
        for refused in ["file:///c:/x", "javascript:alert(1)", "guppy://settings", "a.example", "http://a b"] {
            assert_eq!(link(&["guppy.exe", refused]), None, "{refused}");
        }
        assert_eq!(link(&["guppy.exe", &format!("https://a.example/{}", "a".repeat(MAX_LINK))]), None);
    }

    #[test]
    fn the_installer_registers_the_identifier_the_application_looks_for() {
        let hooks = include_str!("../nsis/hooks.nsh");
        assert!(hooks.contains(&format!("\"https\" \"{PROG_ID}\"")));
        assert!(hooks.contains("Software\\RegisteredApplications\" \"Guppy\""));
    }
}
