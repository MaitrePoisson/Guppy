mod bookmarks;
mod commands;
#[cfg(feature = "e2e")]
mod e2e;
mod history;
mod i18n;
mod protocol;
mod security;
mod settings;
mod state;
mod storage;
mod url;

use std::path::PathBuf;
use tauri::webview::WebviewBuilder;
use tauri::{Manager, LogicalPosition, LogicalSize, WebviewUrl, WindowBuilder};

const WINDOW_WIDTH: f64 = 1200.0;
const WINDOW_HEIGHT: f64 = 800.0;
const UI_HEIGHT: f64 = 112.0;

fn open_state(app: &tauri::AppHandle) -> Result<state::AppState, Box<dyn std::error::Error>> {
    match std::env::var_os("GUPPY_USER_DATA") {
        Some(dir) if !dir.is_empty() => Ok(state::AppState::open(&PathBuf::from(dir), None)?),
        _ => {
            let legacy = app.path().data_dir()?.join("Guppy");
            Ok(state::AppState::open(&app.path().app_data_dir()?, Some(&legacy))?)
        }
    }
}

fn open_main_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    let window = WindowBuilder::new(app, "main")
        .title("Guppy")
        .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
        .min_inner_size(480.0, 320.0)
        .build()?;
    let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);
    window.add_child(
        WebviewBuilder::new("ui", WebviewUrl::App("index.html".into())),
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(size.width, UI_HEIGHT.min(size.height)),
    )?;
    Ok(())
}

pub fn run() {
    let builder = tauri::Builder::default()
        .register_uri_scheme_protocol(protocol::SCHEME, |ctx, request| protocol::handle(ctx.app_handle(), &request))
        .setup(|app| {
        app.manage(open_state(app.handle())?);
        open_main_window(app.handle())?;
        Ok(())
    });
    #[cfg(feature = "e2e")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        commands::settings_get,
        commands::settings_set,
        commands::i18n_get,
        commands::history_list,
        commands::history_remove,
        commands::history_clear,
        commands::bookmarks_list,
        commands::bookmarks_tree,
        commands::bookmarks_add_folder,
        commands::bookmarks_rename,
        commands::bookmarks_move,
        commands::bookmarks_remove,
        e2e::test_state,
        e2e::test_quit
    ]);
    #[cfg(not(feature = "e2e"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        commands::settings_get,
        commands::settings_set,
        commands::i18n_get,
        commands::history_list,
        commands::history_remove,
        commands::history_clear,
        commands::bookmarks_list,
        commands::bookmarks_tree,
        commands::bookmarks_add_folder,
        commands::bookmarks_rename,
        commands::bookmarks_move,
        commands::bookmarks_remove
    ]);
    builder
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Guppy");
}
