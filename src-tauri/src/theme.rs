// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::state::AppState;
use tauri::webview::{Color, WebviewBuilder};
use tauri::{AppHandle, Manager, Wry};

const DARK_BG: Color = Color(15, 27, 45, 255);
const LIGHT_BG: Color = Color(251, 246, 236, 255);

pub fn background(theme: &str) -> Color {
    if theme == "dark" { DARK_BG } else { LIGHT_BG }
}

pub fn current(app: &AppHandle) -> String {
    app.state::<AppState>().settings.get().theme
}

pub fn init_script(theme: &str) -> String {
    format!(
        "(()=>{{if(!/^(guppy|tauri)\\.localhost$/.test(location.hostname))return;const set=()=>{{document.documentElement.dataset.theme='{theme}';}};if(document.documentElement)set();else new MutationObserver((_,o)=>{{if(document.documentElement){{o.disconnect();set();}}}}).observe(document,{{childList:true}});}})();"
    )
}

pub fn style(app: &AppHandle, builder: WebviewBuilder<Wry>) -> WebviewBuilder<Wry> {
    let theme = current(app);
    builder.background_color(background(&theme)).initialization_script(init_script(&theme))
}

pub fn apply_native(app: &AppHandle, theme: &str) {
    let color = Some(background(theme));
    for webview in app.webviews().values() {
        let _ = webview.set_background_color(color);
    }
    for window in app.windows().values() {
        let _ = window.set_background_color(color);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_native_background_matches_the_theme_tokens() {
        let tokens = include_str!("../../src/theme/tokens.css");
        assert!(tokens.contains("--gp-bg: #fbf6ec"));
        assert!(tokens.contains("--gp-bg: #0f1b2d"));
        assert_eq!(background("dark"), DARK_BG);
        assert_eq!(background("light"), LIGHT_BG);
        assert_eq!(background("anything else"), LIGHT_BG);
    }

    #[test]
    fn the_script_sets_the_theme_only_on_the_app_pages() {
        let script = init_script("light");
        assert!(script.contains("dataset.theme='light'"));
        assert!(script.contains("(guppy|tauri)\\.localhost"));
    }
}
