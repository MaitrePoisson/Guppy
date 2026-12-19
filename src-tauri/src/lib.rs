mod auth;
mod bookmarks;
mod bookmarks_io;
mod commands;
mod context_menu;
mod discard;
mod downloads;
mod find;
#[cfg(feature = "e2e")]
mod e2e;
mod history;
mod i18n;
mod labels;
mod nav;
mod protocol;
mod security;
mod settings;
mod shortcuts;
mod state;
mod storage;
mod tabs;
mod url;
mod webview2;
mod windows;

use std::path::PathBuf;
use tauri::webview::WebviewBuilder;
use tauri::{Emitter, LogicalPosition, LogicalSize, Manager, RunEvent, WebviewUrl, WindowBuilder, WindowEvent};

const WINDOW_WIDTH: f64 = 1200.0;
const WINDOW_HEIGHT: f64 = 800.0;

fn open_state(app: &tauri::AppHandle) -> Result<state::AppState, Box<dyn std::error::Error>> {
    match std::env::var_os("GUPPY_USER_DATA") {
        Some(dir) if !dir.is_empty() => Ok(state::AppState::open(&PathBuf::from(dir), None)?),
        _ => {
            let legacy = app.path().data_dir()?.join("Guppy");
            Ok(state::AppState::open(&app.path().app_data_dir()?, Some(&legacy))?)
        }
    }
}

fn open_window(app: &tauri::AppHandle, id: u64) -> tauri::Result<()> {
    let window = WindowBuilder::new(app, labels::win(id))
        .title("Guppy")
        .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
        .min_inner_size(600.0, 400.0)
        .build()?;
    let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);
    let ui = window.add_child(
        WebviewBuilder::new(labels::ui(id), WebviewUrl::App("index.html".into())),
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(size.width, tabs::UI_HEIGHT.min(size.height)),
    )?;
    webview2::lock_down(&ui, false);
    shortcuts::watch(app, &ui);
    context_menu::watch(app, &ui);
    Ok(())
}

fn focus_main(app: &tauri::AppHandle) {
    let first = app.state::<state::AppState>().windows().all().first().map(|w| w.id);
    if let Some(window) = first.and_then(|id| app.get_window(&labels::win(id))) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn run() {
    let mut builder = tauri::Builder::default();
    if std::env::var_os("GUPPY_USER_DATA").is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| focus_main(app)));
    }
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol(protocol::SCHEME, |ctx, request| protocol::handle(ctx.app_handle(), &request))
        .setup(|app| {
        #[allow(unused_mut)]
        let mut state = open_state(app.handle())?;
        #[cfg(feature = "e2e")]
        if let Some(locale) = std::env::var_os("GUPPY_LOCALE") {
            state.locale = locale.into_string().ok();
        }
        app.manage(state);
        let changed = app.handle().clone();
        app.state::<state::AppState>().bookmarks.on_change(move || {
            let _ = changed.emit("bookmarks:changed", ());
            tabs::emit_update_all(&changed);
        });
        let first = app.state::<state::AppState>().windows().all()[0].id;
        open_window(app.handle(), first)?;
        #[cfg(feature = "e2e")]
        e2e::setup(app)?;
        let handle = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            tabs::open_session(&handle);
        });
        discard::spawn(app.handle().clone());
        Ok(())
    })
    .on_menu_event(|app, event| {
        let id = event.id().as_ref();
        if !context_menu::on_menu(app, id) {
            shortcuts::on_menu(app, None, id);
        }
    })
    .on_window_event(|window, event| {
        if let (Some(id), WindowEvent::Resized(_)) = (labels::window_number(window.label()), event) {
            tabs::sync(window.app_handle(), id);
        }
    });
    #[cfg(feature = "e2e")]
    let builder = builder.invoke_handler(security::guard(tauri::generate_handler![
        commands::settings_get,
        commands::settings_set,
        commands::i18n_get,
        commands::history_list,
        commands::history_remove,
        commands::history_clear,
        commands::history_open,
        commands::bookmarks_list,
        commands::bookmarks_toggle,
        commands::bookmarks_open,
        commands::bookmarks_folder_menu,
        commands::bookmarks_item_menu,
        commands::bookmarks_overflow_menu,
        commands::bookmarks_tree,
        commands::bookmarks_add_folder,
        commands::bookmarks_rename,
        commands::bookmarks_move,
        commands::bookmarks_remove,
        commands::bookmarks_import,
        commands::bookmarks_export,
        commands::tabs_list,
        commands::tabs_create,
        commands::tabs_close,
        commands::tabs_activate,
        commands::tabs_reopen,
        commands::nav_go,
        commands::nav_action,
        commands::nav_zoom,
        commands::update_get,
        commands::window_id,
        commands::nav_open_url,
        commands::downloads_list,
        commands::downloads_pause,
        commands::downloads_resume,
        commands::downloads_cancel,
        commands::downloads_open,
        commands::downloads_show_in_folder,
        commands::downloads_remove,
        commands::downloads_clear_finished,
        commands::auth_info,
        commands::auth_answer,
        commands::menu_popup,
        commands::tabs_menu,
        commands::find_search,
        commands::find_match_case,
        commands::find_next,
        commands::find_close,
        e2e::test_nav,
        e2e::test_keys,
        e2e::test_foreground,
        e2e::test_focus,
        e2e::test_hit,
        e2e::test_has_focus,
        e2e::test_spike_webview,
        e2e::test_raise,
        e2e::test_reparent,
        e2e::test_watch,
        e2e::test_shortcut,
        e2e::test_menu,
        e2e::test_menu_pick,
        e2e::test_menu_close,
        e2e::test_context_menu,
        e2e::test_context_pick,
        e2e::test_downloads,
        e2e::test_download_act,
        e2e::test_log,
        e2e::test_state,
        e2e::test_window,
        e2e::test_quit
    ]));
    #[cfg(not(feature = "e2e"))]
    let builder = builder.invoke_handler(security::guard(tauri::generate_handler![
        commands::settings_get,
        commands::settings_set,
        commands::i18n_get,
        commands::history_list,
        commands::history_remove,
        commands::history_clear,
        commands::history_open,
        commands::bookmarks_list,
        commands::bookmarks_toggle,
        commands::bookmarks_open,
        commands::bookmarks_folder_menu,
        commands::bookmarks_item_menu,
        commands::bookmarks_overflow_menu,
        commands::bookmarks_tree,
        commands::bookmarks_add_folder,
        commands::bookmarks_rename,
        commands::bookmarks_move,
        commands::bookmarks_remove,
        commands::bookmarks_import,
        commands::bookmarks_export,
        commands::tabs_list,
        commands::tabs_create,
        commands::tabs_close,
        commands::tabs_activate,
        commands::tabs_reopen,
        commands::nav_go,
        commands::nav_action,
        commands::nav_zoom,
        commands::update_get,
        commands::window_id,
        commands::nav_open_url,
        commands::downloads_list,
        commands::downloads_pause,
        commands::downloads_resume,
        commands::downloads_cancel,
        commands::downloads_open,
        commands::downloads_show_in_folder,
        commands::downloads_remove,
        commands::downloads_clear_finished,
        commands::auth_info,
        commands::auth_answer,
        commands::menu_popup,
        commands::tabs_menu,
        commands::find_search,
        commands::find_match_case,
        commands::find_next,
        commands::find_close
    ]));
    builder
        .build(tauri::generate_context!())
        .expect("erreur au lancement de Guppy")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                tabs::save_session(app);
            }
        });
}
