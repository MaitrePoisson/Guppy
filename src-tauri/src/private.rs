// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use std::path::PathBuf;
use std::sync::OnceLock;
use tauri::webview::WebviewBuilder;
use tauri::Wry;

pub const PRIVATE_MARK: [u8; 4] = *b"gpPv";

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
        builder.incognito(true).profile_identifier(profile_id(window))
    } else {
        builder
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
