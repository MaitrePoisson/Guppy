// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
#[allow(dead_code)]
mod about;
mod adblock;
mod auth;
mod bookmarks;
mod blockstats;
mod bookmarks_io;
mod browser_import;
#[allow(dead_code)]
mod clip;
mod commands;
mod context_menu;
#[allow(dead_code)]
mod devtools;
mod discard;
mod dock;
mod downloads;
mod favicons;
mod find;
#[cfg(feature = "e2e")]
mod e2e;
mod history;
mod i18n;
mod labels;
mod memory;
mod nav;
mod notes;
mod app_menu;
mod palette;
mod suggest;
mod data;
mod default_browser;
mod permissions;
mod pip;
mod private;
mod prompt;
mod protocol;
mod qr;
mod reader;
mod security;
mod settings;
mod shortcuts;
mod skins;
mod split;
mod sqlite;
mod state;
mod storage;
mod theme;
mod tabs;
mod tear;
mod updater;
mod url;
mod webview2;
mod windows;
mod zoom;

use std::path::PathBuf;
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

fn open_state(app: &tauri::AppHandle) -> Result<state::AppState, Box<dyn std::error::Error>> {
    match std::env::var_os("GUPPY_USER_DATA") {
        Some(dir) if !dir.is_empty() => Ok(state::AppState::open(&PathBuf::from(dir), None)?),
        _ => {
            let legacy = app.path().data_dir()?.join("Guppy");
            Ok(state::AppState::open(&app.path().app_data_dir()?, Some(&legacy))?)
        }
    }
}

fn focus_main(app: &tauri::AppHandle) {
    let current = app.state::<state::AppState>().windows().current_normal();
    let Some(current) = current.or_else(|| windows::create(app, None).ok()) else { return };
    if let Some(window) = app.get_window(&labels::win(current)) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(feature = "e2e")]
fn single_instance_off() -> bool {
    std::env::var("GUPPY_SINGLE_INSTANCE").is_ok_and(|v| v == "off")
}

#[cfg(not(feature = "e2e"))]
fn single_instance_off() -> bool {
    false
}

pub fn run() {
    let mut builder = tauri::Builder::default();
    if !single_instance_off() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
            focus_main(app);
            default_browser::second_launch(app, args);
        }));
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
            commands::reveal_bookmarks_bar(&changed);
        });
        private::sweep(app.handle());
        let first = app.state::<state::AppState>().windows().all()[0].id;
        windows::open(app.handle(), first, None)?;
        commands::reveal_bookmarks_bar(app.handle());
        #[cfg(feature = "e2e")]
        e2e::setup(app)?;
        let handle = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            tabs::open_session(&handle);
            if let Some(link) = default_browser::link_from(std::env::args_os().filter_map(|a| a.into_string().ok())) {
                default_browser::open_link(&handle, link);
            }
        });
        updater::setup(app.handle());
        discard::spawn(app.handle().clone());
        windows::spawn_autosave(app.handle().clone());
        Ok(())
    })
    .on_menu_event(|app, event| {
        let id = event.id().as_ref();
        context_menu::on_menu(app, id);
    })
    .on_window_event(|window, event| {
        let Some(id) = labels::window_number(window.label()) else { return };
        let app = window.app_handle();
        match event {
            WindowEvent::Resized(_) => {
                app_menu::window_resized(app, id);
                suggest::hide(app, id);
                tabs::resized(app, id);
                windows::emit_state(app, id);
            }
            WindowEvent::Focused(true) => app.state::<state::AppState>().windows().set_focus(id),
            WindowEvent::CloseRequested { .. } => windows::closing(app, id),
            WindowEvent::Destroyed => windows::closed(app, id),
            _ => {}
        }
    });
    #[cfg(feature = "e2e")]
    let builder = builder.invoke_handler(security::guard(tauri::generate_handler![
        commands::settings_get,
        commands::theme_get,
        commands::dock_get,
        commands::dock_set,
        commands::skin_get,
        commands::skins_list,
        commands::skins_save,
        commands::skins_apply,
        commands::skins_remove,
        commands::skins_import,
        commands::skins_export,
        commands::settings_set,
        commands::adblock_state,
        commands::dashboard_blocker,
        commands::dashboard_memory,
        commands::dashboard_sleep_all,
        commands::notes_get,
        commands::notes_set,
        commands::clip_list,
        commands::clip_copy,
        commands::clip_remove,
        commands::clip_panel_get,
        commands::clip_panel_move,
        commands::clip_panel_resize,
        commands::clip_panel_collapse,
        commands::clip_panel_blur,
        commands::clip_panel_close,
        commands::clip_panel_toggle,
        commands::devtools_snapshot,
        commands::devtools_view,
        commands::devtools_set_dock,
        commands::devtools_resize,
        commands::devtools_clear,
        commands::devtools_eval,
        commands::devtools_domain_rule,
        commands::devtools_explain,
        commands::devtools_open_native,
        commands::devtools_close,
        commands::adblock_toggle_site,
        commands::adblock_menu,
        commands::permissions_menu,
        commands::permissions_site,
        commands::permissions_set,
        commands::permissions_reset,
        commands::permissions_list,
        commands::permissions_clear,
        commands::i18n_get,
        commands::history_list,
        commands::history_remove,
        commands::history_clear,
        commands::data_clear,
        commands::browsers_list,
        commands::browsers_import,
        commands::default_browser_get,
        commands::default_browser_choose,
        commands::history_open,
        commands::bookmarks_list,
        commands::bookmarks_toggle,
        commands::bookmarks_open,
        commands::bookmarks_folder_menu,
        commands::bookmarks_item_menu,
        commands::bookmarks_overflow_menu,
        commands::bookmarks_bar_move,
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
        commands::tabs_move,
        commands::tabs_detach,
        commands::tabs_adopt,
        commands::tabs_tear,
        commands::tabs_reopen,
        commands::nav_go,
        commands::nav_action,
        commands::nav_zoom,
        commands::update_get,
        commands::update_check,
        commands::update_history,
        commands::update_install,
        commands::window_id,
        commands::frame_minimize,
        commands::frame_toggle_maximize,
        commands::frame_close,
        commands::frame_start_drag,
        commands::frame_state,
        commands::private_state,
        commands::nav_open_url,
        commands::about_info,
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
        commands::permission_info,
        commands::permission_answer,
        commands::menu_toggle,
        commands::menu_ready,
        commands::menu_entries,
        commands::menu_run,
        commands::menu_close,
        commands::tabs_menu,
        commands::find_search,
        commands::find_match_case,
        commands::find_next,
        commands::find_close,
        commands::find_ready,
        commands::reader_toggle,
        commands::reader_get,
        commands::reader_exit,
        commands::split_state,
        commands::split_open,
        commands::split_close,
        commands::split_drag,
        commands::split_reset,
        commands::palette_ready,
        commands::palette_query,
        commands::palette_run,
        commands::palette_close,
        commands::suggest_query,
        commands::suggest_select,
        commands::suggest_hide,
        commands::suggest_rows,
        commands::suggest_pick,
        e2e::test_nav,
        e2e::test_reader_has,
        e2e::test_reader_set,
        e2e::test_keys,
        e2e::test_foreground,
        e2e::test_focus,
        e2e::test_hit,
        e2e::test_click,
        e2e::test_drag,
        e2e::test_has_focus,
        e2e::test_spike_webview,
        e2e::test_raise,
        e2e::test_clip_toast,
        e2e::test_clip_panel,
        e2e::test_reparent,
        e2e::test_watch,
        e2e::test_cdp_probe,
        e2e::test_devtools,
        e2e::test_devtools_stats,
        e2e::test_sleep_tab,
        e2e::test_shortcut,
        e2e::test_menu,
        e2e::test_menu_pick,
        e2e::test_menu_close,
        e2e::test_menu_is_open,
        e2e::test_context_menu,
        e2e::test_context_pick,
        e2e::test_downloads,
        e2e::test_download_act,
        e2e::test_log,
        e2e::test_update_event,
        e2e::test_state,
        e2e::test_window,
        e2e::test_adblock,
        e2e::test_permission_list,
        e2e::test_permission_answer,
        e2e::test_close_window,
        e2e::test_private_window,
        e2e::test_quit
    ]));
    #[cfg(not(feature = "e2e"))]
    let builder = builder.invoke_handler(security::guard(tauri::generate_handler![
        commands::settings_get,
        commands::theme_get,
        commands::dock_get,
        commands::dock_set,
        commands::skin_get,
        commands::skins_list,
        commands::skins_save,
        commands::skins_apply,
        commands::skins_remove,
        commands::skins_import,
        commands::skins_export,
        commands::settings_set,
        commands::adblock_state,
        commands::dashboard_blocker,
        commands::dashboard_memory,
        commands::dashboard_sleep_all,
        commands::notes_get,
        commands::notes_set,
        commands::clip_list,
        commands::clip_copy,
        commands::clip_remove,
        commands::clip_panel_get,
        commands::clip_panel_move,
        commands::clip_panel_resize,
        commands::clip_panel_collapse,
        commands::clip_panel_blur,
        commands::clip_panel_close,
        commands::clip_panel_toggle,
        commands::devtools_snapshot,
        commands::devtools_view,
        commands::devtools_set_dock,
        commands::devtools_resize,
        commands::devtools_clear,
        commands::devtools_eval,
        commands::devtools_domain_rule,
        commands::devtools_explain,
        commands::devtools_open_native,
        commands::devtools_close,
        commands::adblock_toggle_site,
        commands::adblock_menu,
        commands::permissions_menu,
        commands::permissions_site,
        commands::permissions_set,
        commands::permissions_reset,
        commands::permissions_list,
        commands::permissions_clear,
        commands::i18n_get,
        commands::history_list,
        commands::history_remove,
        commands::history_clear,
        commands::data_clear,
        commands::browsers_list,
        commands::browsers_import,
        commands::default_browser_get,
        commands::default_browser_choose,
        commands::history_open,
        commands::bookmarks_list,
        commands::bookmarks_toggle,
        commands::bookmarks_open,
        commands::bookmarks_folder_menu,
        commands::bookmarks_item_menu,
        commands::bookmarks_overflow_menu,
        commands::bookmarks_bar_move,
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
        commands::tabs_move,
        commands::tabs_detach,
        commands::tabs_adopt,
        commands::tabs_tear,
        commands::tabs_reopen,
        commands::nav_go,
        commands::nav_action,
        commands::nav_zoom,
        commands::update_get,
        commands::update_check,
        commands::update_history,
        commands::update_install,
        commands::window_id,
        commands::frame_minimize,
        commands::frame_toggle_maximize,
        commands::frame_close,
        commands::frame_start_drag,
        commands::frame_state,
        commands::private_state,
        commands::nav_open_url,
        commands::about_info,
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
        commands::permission_info,
        commands::permission_answer,
        commands::menu_toggle,
        commands::menu_ready,
        commands::menu_entries,
        commands::menu_run,
        commands::menu_close,
        commands::tabs_menu,
        commands::find_search,
        commands::find_match_case,
        commands::find_next,
        commands::find_close,
        commands::find_ready,
        commands::reader_toggle,
        commands::reader_get,
        commands::reader_exit,
        commands::split_state,
        commands::split_open,
        commands::split_close,
        commands::split_drag,
        commands::split_reset,
        commands::palette_ready,
        commands::palette_query,
        commands::palette_run,
        commands::palette_close,
        commands::suggest_query,
        commands::suggest_select,
        commands::suggest_hide,
        commands::suggest_rows,
        commands::suggest_pick
    ]));
    builder
        .build(tauri::generate_context!())
        .expect("erreur au lancement de Guppy")
        .run(|app, event| {
            if matches!(event, RunEvent::ExitRequested { code: Some(_), .. } | RunEvent::Exit) {
                windows::quit(app);
            }
            if matches!(event, RunEvent::Exit) {
                app.state::<state::AppState>().history.flush();
                private::cleanup_blocking(app);
            }
        });
}

#[cfg(test)]
mod tests {
    const SOURCE: &str = include_str!("lib.rs");
    const LISTING: &str = include_str!("../commands.txt");

    fn handler_list(feature_gate: &str) -> Vec<String> {
        let start = SOURCE.find(feature_gate).expect("handler gate");
        let open = start + SOURCE[start..].find("generate_handler![").expect("generate_handler") + "generate_handler![".len();
        let close = open + SOURCE[open..].find(']').expect("closing bracket");
        SOURCE[open..close]
            .split(',')
            .map(|entry| entry.trim().rsplit("::").next().unwrap().to_string())
            .filter(|name| !name.is_empty())
            .collect()
    }

    fn listed(include_e2e: bool) -> Vec<String> {
        LISTING
            .lines()
            .filter_map(|line| line.split_once(' '))
            .filter(|(_, access)| include_e2e || *access != "e2e")
            .map(|(name, _)| name.to_string())
            .collect()
    }

    fn sorted(mut names: Vec<String>) -> Vec<String> {
        names.sort();
        names
    }

    #[test]
    fn production_handlers_are_exactly_the_listed_commands_without_test_ones() {
        let handlers = handler_list("#[cfg(not(feature = \"e2e\"))]\n    let builder");
        assert_eq!(sorted(handlers.clone()), sorted(listed(false)));
        assert!(handlers.iter().all(|name| !name.starts_with("test_")));
    }

    #[test]
    fn e2e_handlers_are_exactly_the_listed_commands() {
        let handlers = handler_list("#[cfg(feature = \"e2e\")]\n    let builder");
        assert_eq!(sorted(handlers), sorted(listed(true)));
    }

    #[test]
    fn e2e_handlers_are_the_production_ones_plus_test_ones() {
        let production = handler_list("#[cfg(not(feature = \"e2e\"))]\n    let builder");
        let e2e = handler_list("#[cfg(feature = \"e2e\")]\n    let builder");
        let extra: Vec<String> = e2e.iter().filter(|name| !production.contains(name)).cloned().collect();
        assert!(!extra.is_empty() && extra.iter().all(|name| name.starts_with("test_")));
        assert!(production.iter().all(|name| e2e.contains(name)));
    }
}
