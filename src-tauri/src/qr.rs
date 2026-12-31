// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::clip::Toast;
use crate::state::AppState;
use qrcode::{Color, QrCode};
use serde_json::{json, Value};
use std::fmt::Write;
use tauri::{AppHandle, Manager};

const QUIET: usize = 4;

pub fn drawing(text: &str) -> Option<(usize, String)> {
    let code = QrCode::new(text.as_bytes()).ok()?;
    let width = code.width();
    let mut path = String::new();
    for (at, color) in code.to_colors().into_iter().enumerate() {
        if color == Color::Dark {
            let _ = write!(path, "M{} {}h1v1h-1z", at % width + QUIET, at / width + QUIET);
        }
    }
    Some((width + 2 * QUIET, path))
}

pub fn card(url: &str, language: &str) -> Option<Value> {
    if !["http://", "https://"].iter().any(|scheme| url.starts_with(scheme)) {
        return None;
    }
    let (size, path) = drawing(url)?;
    let title = crate::i18n::translate(language, "qr.title", &[]);
    Some(json!({ "kind": "qr", "language": language, "title": title, "url": url, "size": size, "path": path }))
}

pub fn show(app: &AppHandle, window: u64) -> Result<(), String> {
    let state = app.state::<AppState>();
    let url = {
        let windows = state.windows();
        windows.active(window).and_then(|id| windows.tab(id).map(|tab| tab.url.clone()))
    };
    match url.and_then(|url| card(&url, &state.language())) {
        Some(content) => crate::app_menu::open_card(app, window, content),
        None => {
            crate::app_menu::close(app, window);
            crate::clip::notify(app, window, Toast::NoQr);
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_web_address_becomes_a_square_with_a_quiet_zone() {
        let (size, path) = drawing("https://example.com/").unwrap();
        assert_eq!(size, 25 + 2 * QUIET);
        assert!(path.starts_with("M4 4h1v1h-1z"));
    }

    #[test]
    fn only_a_web_address_that_fits_gets_a_card() {
        assert!(card("https://example.com/", "en").is_some());
        for url in ["guppy://home", "file:///C:/x", "about:blank", ""] {
            assert!(card(url, "en").is_none(), "{url}");
        }
        assert!(card(&format!("https://example.com/{}", "a".repeat(5000)), "en").is_none());
    }
}
