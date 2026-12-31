// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::bookmarks::Item;
use crate::clip::panel::Panel;
use crate::clip::{self, Clip};
use crate::history::Entry;
use crate::i18n::I18nData;
use crate::permissions::{self, Kind, Setting};
use crate::settings::Settings;
use crate::state::AppState;
use crate::updater::UpdateState;
use crate::{auth, bookmarks_io, devtools, downloads, find, labels, nav, prompt, reader, tabs};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State, Webview, Window};

fn own_tab(app: &AppHandle, window: u64, id: u64) -> Result<(), String> {
    if app.state::<AppState>().windows().owner_of_tab(id) == Some(window) {
        Ok(())
    } else {
        Err(format!("Unknown tab: {id}"))
    }
}

fn caller_window(state: &AppState, webview: &Webview) -> Result<u64, String> {
    state.windows().context_for(webview.label(), |_| None).ok_or_else(|| format!("no window for {}", webview.label()))
}

#[tauri::command]
pub fn settings_get(state: State<AppState>) -> Settings {
    state.settings.get()
}

#[tauri::command]
pub fn theme_get(state: State<AppState>) -> String {
    state.settings.get().theme
}

fn home_page(webview: &Webview) -> Result<(), String> {
    match webview.url() {
        Ok(url) if url.path() == "/home" => Ok(()),
        _ => Err("only the home page may change its shortcuts".into()),
    }
}

#[tauri::command]
pub async fn dock_get(app: AppHandle, webview: Webview) -> Result<Option<Vec<Value>>, String> {
    home_page(&webview)?;
    let state = app.state::<AppState>();
    Ok(state.dock.get().map(|mut sites| {
        state.favicons.decorate(&mut sites);
        sites
    }))
}

#[tauri::command]
pub async fn dock_set(app: AppHandle, webview: Webview, sites: Option<Vec<crate::dock::Site>>) -> Result<(), String> {
    home_page(&webview)?;
    if app.state::<AppState>().dock.set(sites) { Ok(()) } else { Err("these shortcuts cannot be saved".into()) }
}

#[tauri::command]
pub fn skin_get(state: State<AppState>) -> Option<crate::skins::Skin> {
    state.skins.active()
}

fn themes_page(webview: &Webview) -> Result<(), String> {
    match webview.url() {
        Ok(url) if url.path() == "/themes" => Ok(()),
        _ => Err("only the themes page may change themes".into()),
    }
}

fn skin_changed(app: &AppHandle) -> Result<(), String> {
    let skin = app.state::<AppState>().skins.active();
    if let Some(skin) = &skin {
        apply_settings(app, &serde_json::json!({"theme": skin.mode}))?;
    }
    app.emit("skin:changed", &skin).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn skins_list(app: AppHandle, webview: Webview) -> Result<Value, String> {
    themes_page(&webview)?;
    Ok(app.state::<AppState>().skins.list())
}

#[tauri::command]
pub async fn skins_save(app: AppHandle, webview: Webview, theme: crate::skins::Skin) -> Result<String, String> {
    themes_page(&webview)?;
    let saved = app.state::<AppState>().skins.save(theme).ok_or("this theme cannot be saved")?;
    app.state::<AppState>().skins.apply(Some(&saved.id)).ok_or("unknown theme")?;
    skin_changed(&app)?;
    Ok(saved.id)
}

#[tauri::command]
pub async fn skins_apply(app: AppHandle, webview: Webview, id: Option<String>) -> Result<(), String> {
    themes_page(&webview)?;
    app.state::<AppState>().skins.apply(id.as_deref()).ok_or("unknown theme")?;
    skin_changed(&app)
}

#[tauri::command]
pub async fn skins_remove(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    themes_page(&webview)?;
    if !app.state::<AppState>().skins.remove(&id) {
        return Err("unknown theme".into());
    }
    skin_changed(&app)
}

#[tauri::command]
pub async fn skins_import(app: AppHandle, webview: Webview) -> Result<Value, String> {
    themes_page(&webview)?;
    let state = app.state::<AppState>();
    let window = caller_window(&state, &webview)?;
    Ok(match bookmarks_io::pick(&app, window, state.language(), "themes.import", "themes.fileFilter", "guppytheme", None) {
        Some(path) => state.skins.import_file(&path),
        None => serde_json::json!({"status": "canceled"}),
    })
}

#[tauri::command]
pub async fn skins_export(app: AppHandle, webview: Webview, id: String) -> Result<Value, String> {
    themes_page(&webview)?;
    let state = app.state::<AppState>();
    let window = caller_window(&state, &webview)?;
    let name: String = state.skins.find(&id).ok_or("unknown theme")?.name.chars().filter(|c| c.is_alphanumeric() || " -_".contains(*c)).collect();
    let file = format!("{}.guppytheme", if name.trim().is_empty() { "theme" } else { name.trim() });
    Ok(match bookmarks_io::pick(&app, window, state.language(), "themes.export", "themes.fileFilter", "guppytheme", Some(&file)) {
        Some(path) => state.skins.export_file(&id, &path),
        None => serde_json::json!({"status": "canceled"}),
    })
}

pub fn reveal_bookmarks_bar(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.bookmarks.tree().is_empty() {
        return;
    }
    let Some(settings) = state.settings.reveal_bookmarks_bar() else { return };
    tabs::sync_all(app);
    let _ = app.emit("settings:changed", &settings);
    let _ = app.emit("ui:bookmarksBar", true);
}

#[tauri::command]
pub fn settings_set(app: AppHandle, patch: Value) -> Result<Settings, String> {
    apply_settings(&app, &patch)
}

pub fn apply_settings(app: &AppHandle, patch: &Value) -> Result<Settings, String> {
    let theme_before = app.state::<AppState>().settings.get().theme;
    let (settings, changed) = app.state::<AppState>().set_settings(patch)?;
    tabs::sync_all(app);
    app.state::<AppState>().updater().refresh(settings.auto_update);
    let _ = app.emit("settings:changed", &settings);
    let _ = app.emit("ui:bookmarksBar", settings.bookmarks_bar);
    if settings.theme != theme_before {
        crate::theme::apply_native(app, &settings.theme);
        let _ = app.emit("theme:changed", &settings.theme);
    }
    if let Some(data) = changed {
        app.emit("i18n:changed", data).map_err(|e| e.to_string())?;
        find::relabel(app);
    }
    Ok(settings)
}

#[tauri::command]
pub fn dashboard_blocker(state: State<AppState>) -> Value {
    state.dashboard_blocker()
}

#[tauri::command]
pub async fn dashboard_memory(app: AppHandle, webview: Webview) -> Result<Value, String> {
    let window = caller_window(&app.state::<AppState>(), &webview)?;
    let report = crate::memory::dashboard(&app, &webview, window)?;
    serde_json::to_value(report).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn dashboard_sleep_all(app: AppHandle, webview: Webview) -> Result<usize, String> {
    let window = caller_window(&app.state::<AppState>(), &webview)?;
    Ok(crate::discard::sweep_window(&app, window))
}

#[tauri::command]
pub fn notes_get(state: State<AppState>) -> String {
    state.notes.get()
}

#[tauri::command]
pub fn notes_set(state: State<AppState>, text: String) -> Result<(), String> {
    state.notes.set(&text)
}

#[tauri::command]
pub fn clip_list(state: State<AppState>, webview: Webview) -> Vec<Clip> {
    state.with_clips(caller_private(&state, &webview), |clips| clips.list())
}

#[tauri::command]
pub fn clip_copy(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    let window = caller_window(&state, &webview)?;
    let clip = state.with_clips(state.private_window(window), |clips| clips.get(&id)).ok_or("unknown clip")?;
    crate::context_menu::copy_text(&app, window, Some(&clip.markdown))
}

#[tauri::command]
pub fn clip_remove(app: AppHandle, webview: Webview, id: String) -> Result<bool, String> {
    let state = app.state::<AppState>();
    let window = caller_window(&state, &webview)?;
    let removed = state.with_clips(state.private_window(window), |clips| clips.remove(&id))?;
    if removed {
        clip::changed(&app, window, None);
    }
    Ok(removed)
}

fn clip_panel_caller(state: &AppState, webview: &Webview) -> Result<u64, String> {
    let window = caller_window(state, webview)?;
    if webview.label() == labels::clip(window) {
        Ok(window)
    } else {
        Err("only the clip panel may call this".into())
    }
}

#[tauri::command]
pub async fn clip_panel_get(app: AppHandle, webview: Webview) -> Result<Panel, String> {
    clip::panel::get(&app, clip_panel_caller(&app.state::<AppState>(), &webview)?)
}

#[tauri::command]
pub async fn clip_panel_move(app: AppHandle, webview: Webview, x: f64, y: f64) -> Result<Panel, String> {
    clip::panel::change(&app, clip_panel_caller(&app.state::<AppState>(), &webview)?, |p| (p.x, p.y) = (x, y))
}

#[tauri::command]
pub async fn clip_panel_resize(app: AppHandle, webview: Webview, width: f64, height: f64) -> Result<Panel, String> {
    clip::panel::change(&app, clip_panel_caller(&app.state::<AppState>(), &webview)?, |p| (p.width, p.height) = (width, height))
}

#[tauri::command]
pub async fn clip_panel_collapse(app: AppHandle, webview: Webview, collapsed: bool) -> Result<Panel, String> {
    clip::panel::change(&app, clip_panel_caller(&app.state::<AppState>(), &webview)?, |p| p.collapsed = collapsed)
}

#[tauri::command]
pub async fn clip_panel_blur(app: AppHandle, webview: Webview) -> Result<(), String> {
    clip::panel::focus_tab(&app, clip_panel_caller(&app.state::<AppState>(), &webview)?);
    Ok(())
}

#[tauri::command]
pub async fn clip_panel_close(app: AppHandle, webview: Webview) -> Result<(), String> {
    clip::panel::close(&app, clip_panel_caller(&app.state::<AppState>(), &webview)?);
    Ok(())
}

#[tauri::command]
pub async fn clip_panel_toggle(app: AppHandle, webview: Webview) -> Result<(), String> {
    clip::panel::toggle(&app, caller_window(&app.state::<AppState>(), &webview)?)
}

fn devtools_caller(state: &AppState, webview: &Webview) -> Result<u64, String> {
    let window = caller_window(state, webview)?;
    if webview.label() == labels::devtools(window) {
        Ok(window)
    } else {
        Err("only the inspector may call this".into())
    }
}

#[tauri::command]
pub async fn devtools_snapshot(app: AppHandle, webview: Webview) -> Result<Value, String> {
    Ok(devtools::snapshot(&app, devtools_caller(&app.state::<AppState>(), &webview)?))
}

#[tauri::command]
pub async fn devtools_view(app: AppHandle, webview: Webview, tab: String) -> Result<(), String> {
    devtools::set_view(&app, devtools_caller(&app.state::<AppState>(), &webview)?, &tab)
}

#[tauri::command]
pub async fn devtools_set_dock(app: AppHandle, webview: Webview, dock: String) -> Result<Value, String> {
    devtools::set_dock(&app, devtools_caller(&app.state::<AppState>(), &webview)?, &dock)
}

#[tauri::command]
pub async fn devtools_resize(app: AppHandle, webview: Webview, size: f64) -> Result<Value, String> {
    devtools::resize(&app, devtools_caller(&app.state::<AppState>(), &webview)?, size)
}

#[tauri::command]
pub async fn devtools_clear(app: AppHandle, webview: Webview, kind: String) -> Result<(), String> {
    devtools::clear(&app, devtools_caller(&app.state::<AppState>(), &webview)?, &kind)
}

#[tauri::command]
pub async fn devtools_eval(app: AppHandle, webview: Webview, expression: String) -> Result<devtools::console::EvalResult, String> {
    devtools::eval(&app, devtools_caller(&app.state::<AppState>(), &webview)?, &expression)
}

#[tauri::command]
pub async fn devtools_domain_rule(app: AppHandle, webview: Webview, domain: String, action: String) -> Result<Value, String> {
    devtools::domain_rule(&app, devtools_caller(&app.state::<AppState>(), &webview)?, &domain, &action)
}

#[tauri::command]
pub async fn devtools_explain(app: AppHandle, webview: Webview, id: u64) -> Result<Value, String> {
    devtools::explain(&app, devtools_caller(&app.state::<AppState>(), &webview)?, id)
}

#[tauri::command]
pub async fn devtools_open_native(app: AppHandle, webview: Webview) -> Result<(), String> {
    devtools::open_native(&app, devtools_caller(&app.state::<AppState>(), &webview)?)
}

#[tauri::command]
pub async fn devtools_close(app: AppHandle, webview: Webview) -> Result<(), String> {
    devtools::close(&app, devtools_caller(&app.state::<AppState>(), &webview)?);
    Ok(())
}

#[tauri::command]
pub fn adblock_state(state: State<AppState>) -> Value {
    state.adblock_state()
}

#[tauri::command]
pub fn adblock_toggle_site(app: AppHandle, host: String) -> Result<Value, String> {
    let patch = app.state::<AppState>().adblock_toggle_patch(&host)?;
    apply_settings(&app, &patch)?;
    Ok(app.state::<AppState>().adblock_state())
}

#[tauri::command]
pub async fn adblock_menu(app: AppHandle, window: Window, id: u64, x: f64, y: f64) -> Result<(), String> {
    own_tab(&app, crate::labels::window_number(window.label()).ok_or("not a window")?, id)?;
    crate::context_menu::popup_adblock(&app, window, id, x, y)
}

#[tauri::command]
pub async fn permissions_menu(app: AppHandle, window: Window, id: u64, x: f64, y: f64) -> Result<(), String> {
    own_tab(&app, crate::labels::window_number(window.label()).ok_or("not a window")?, id)?;
    crate::context_menu::popup_permissions(&app, window, id, x, y)
}

fn caller_private(state: &AppState, webview: &Webview) -> Option<u64> {
    caller_window(state, webview).ok().and_then(|window| state.private_window(window))
}

#[tauri::command]
pub fn permissions_site(state: State<AppState>, webview: Webview, host: String) -> Value {
    permissions::site_json(&state.site_permissions(caller_private(&state, &webview), &host))
}

pub fn set_permission(app: &AppHandle, private: Option<u64>, host: &str, kind: &str, setting: &str) -> Result<Value, String> {
    let kind = Kind::from_key(kind).ok_or_else(|| format!("invalid kind: {kind}"))?;
    let setting = Setting::from_key(setting).ok_or_else(|| format!("invalid setting: {setting}"))?;
    let state = app.state::<AppState>();
    let before = state.site_permissions(private, host);
    state.write_permissions(private, |store| store.set(host, kind, setting))?;
    let after = state.site_permissions(private, host);
    if after != before {
        let _ = app.emit("permissions:changed", ());
        crate::prompt::settle_stored(app);
    }
    Ok(permissions::site_json(&after))
}

pub fn reset_permission(app: &AppHandle, private: Option<u64>, host: &str) -> Result<bool, String> {
    let state = app.state::<AppState>();
    let before = state.site_permissions(private, host);
    state.write_permissions(private, |store| store.reset(host))?;
    let removed = state.site_permissions(private, host) != before;
    if removed {
        let _ = app.emit("permissions:changed", ());
    }
    Ok(removed)
}

#[tauri::command]
pub fn permissions_set(app: AppHandle, webview: Webview, host: String, kind: String, setting: String) -> Result<Value, String> {
    set_permission(&app, caller_private(&app.state::<AppState>(), &webview), &host, &kind, &setting)
}

#[tauri::command]
pub fn permissions_reset(app: AppHandle, webview: Webview, host: String) -> Result<bool, String> {
    reset_permission(&app, caller_private(&app.state::<AppState>(), &webview), &host)
}

#[tauri::command]
pub fn permissions_list(state: State<AppState>, webview: Webview) -> Vec<Value> {
    state
        .permission_list(caller_private(&state, &webview))
        .iter()
        .map(|(host, site)| {
            let mut entry = permissions::site_json(site);
            entry["host"] = Value::String(host.clone());
            entry
        })
        .collect()
}

#[tauri::command]
pub fn permissions_clear(app: AppHandle, webview: Webview) -> Result<(), String> {
    let state = app.state::<AppState>();
    let private = caller_private(&state, &webview);
    let hosts: Vec<String> = state.permission_list(private).into_iter().map(|(host, _)| host).collect();
    for host in &hosts {
        state.write_permissions(private, |store| store.reset(host))?;
    }
    if private.is_none() {
        state.permissions.clear()?;
    }
    if !hosts.is_empty() {
        let _ = app.emit("permissions:changed", ());
    }
    Ok(())
}

#[tauri::command]
pub fn i18n_get(state: State<AppState>, lang: Option<String>) -> Result<I18nData, String> {
    state.i18n_get(lang.as_deref())
}

fn from_private_tab(state: &AppState, webview: &Webview) -> bool {
    tabs::id_of_label(webview.label()).is_some_and(|tab| state.windows().is_private_tab(tab))
}

#[tauri::command]
pub fn history_list(state: State<AppState>, webview: Webview, q: Option<String>) -> Vec<Entry> {
    if from_private_tab(&state, &webview) {
        return Vec::new();
    }
    state.history.list(q.as_deref())
}

#[tauri::command]
pub fn history_remove(app: AppHandle, state: State<AppState>, webview: Webview, id: String) -> bool {
    let removed = !from_private_tab(&state, &webview) && state.history.remove(&id);
    if removed {
        let _ = app.emit("history:changed", ());
    }
    removed
}

#[tauri::command]
pub fn history_clear(app: AppHandle, state: State<AppState>, webview: Webview) {
    if from_private_tab(&state, &webview) {
        return;
    }
    state.history.clear();
    let _ = state.with_clips(None, |clips| clips.clear());
    clip::changed(&app, 0, None);
    let _ = app.emit("history:changed", ());
}

#[tauri::command]
pub async fn default_browser_get() -> bool {
    crate::default_browser::is_default()
}

#[tauri::command]
pub async fn default_browser_choose() -> Result<(), String> {
    crate::default_browser::choose()
}

fn setup_page(webview: &Webview) -> Result<(), String> {
    match webview.url() {
        Ok(url) if matches!(url.path(), "/settings" | "/welcome") => Ok(()),
        _ => Err("only the settings and welcome pages may import from a browser".into()),
    }
}

#[tauri::command]
pub async fn browsers_list(webview: Webview) -> Result<Vec<Value>, String> {
    setup_page(&webview)?;
    Ok(crate::browser_import::detected())
}

#[tauri::command]
pub async fn browsers_import(app: AppHandle, webview: Webview, browser: String) -> Result<Value, String> {
    setup_page(&webview)?;
    let state = app.state::<AppState>();
    if from_private_tab(&state, &webview) {
        return Err("not available in a private window".into());
    }
    Ok(crate::browser_import::import(&browser, &state.bookmarks, &state.history, &state.favicons))
}

#[tauri::command]
pub async fn data_clear(app: AppHandle, webview: Webview, data: crate::webview2::Data, period: String) -> Result<(), String> {
    if from_private_tab(&app.state::<AppState>(), &webview) {
        return Err("not available in a private window".into());
    }
    crate::data::clear(&app, &webview, data, &period).await
}

#[tauri::command]
pub async fn history_open(app: AppHandle, state: State<'_, AppState>, webview: Webview, id: String) -> Result<(), String> {
    let entry = state.history.get(&id).ok_or("unknown entry")?;
    let tab = tabs::id_of_label(webview.label()).ok_or("not a tab")?;
    nav::go(&app, tab, &entry.url)
}

#[tauri::command]
pub fn about_info(state: State<AppState>) -> Value {
    crate::about::info(state.language())
}

#[tauri::command]
pub fn downloads_list(state: State<AppState>, webview: Webview) -> Vec<downloads::View> {
    if from_private_tab(&state, &webview) {
        return Vec::new();
    }
    state.downloads.view()
}

#[tauri::command]
pub async fn auth_info(app: AppHandle) -> Result<Value, String> {
    auth::info(&app)
}

#[tauri::command]
pub async fn auth_answer(app: AppHandle, webview: Webview, credentials: Option<auth::Answer>) -> Result<(), String> {
    auth::answer(&app, webview.label(), credentials)
}

#[tauri::command]
pub async fn permission_info(app: AppHandle, webview: Webview) -> Result<Value, String> {
    prompt::info(&app, webview.label())
}

#[tauri::command]
pub async fn permission_answer(app: AppHandle, webview: Webview, answer: String) -> Result<(), String> {
    prompt::answer_from(&app, webview.label(), &answer)
}

#[tauri::command]
pub async fn downloads_pause(app: AppHandle, webview: Webview, id: String) -> bool {
    !from_private_tab(&app.state::<AppState>(), &webview) && downloads::act(&app, &id, downloads::Action::Pause)
}

#[tauri::command]
pub async fn downloads_resume(app: AppHandle, webview: Webview, id: String) -> bool {
    !from_private_tab(&app.state::<AppState>(), &webview) && downloads::act(&app, &id, downloads::Action::Resume)
}

#[tauri::command]
pub async fn downloads_cancel(app: AppHandle, webview: Webview, id: String) -> bool {
    !from_private_tab(&app.state::<AppState>(), &webview) && downloads::act(&app, &id, downloads::Action::Cancel)
}

#[tauri::command]
pub async fn downloads_open(app: AppHandle, id: String) -> bool {
    downloads::open(&app, &id, false)
}

#[tauri::command]
pub async fn downloads_show_in_folder(app: AppHandle, id: String) -> bool {
    downloads::open(&app, &id, true)
}

#[tauri::command]
pub fn downloads_remove(app: AppHandle, state: State<AppState>, webview: Webview, id: String) -> bool {
    let removed = !from_private_tab(&state, &webview) && state.downloads.remove(&id);
    downloads::notify(&app);
    removed
}

#[tauri::command]
pub fn downloads_clear_finished(app: AppHandle, state: State<AppState>, webview: Webview) -> usize {
    let removed = if from_private_tab(&state, &webview) { 0 } else { state.downloads.clear_finished() };
    downloads::notify(&app);
    removed
}

#[tauri::command]
pub fn bookmarks_list(state: State<AppState>) -> Vec<Value> {
    let mut items: Vec<Value> = state.bookmarks.list().iter().filter_map(|i| serde_json::to_value(i).ok()).collect();
    state.favicons.decorate(&mut items);
    items
}

#[tauri::command]
pub fn bookmarks_toggle(state: State<AppState>, webview: Webview) -> Result<bool, String> {
    let window = caller_window(&state, &webview)?;
    tabs::toggle_bookmark(&state, window)
}

#[tauri::command]
pub fn bookmarks_open(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    let window = caller_window(&app.state::<AppState>(), &webview)?;
    crate::context_menu::open_bookmark(&app, window, &id, false)
}

#[tauri::command]
pub async fn bookmarks_folder_menu(app: AppHandle, window: Window, id: String, x: f64, y: f64) -> Result<(), String> {
    crate::context_menu::popup_bookmarks(&app, window, "folder", &[id], x, y)
}

#[tauri::command]
pub async fn bookmarks_item_menu(app: AppHandle, window: Window, id: String, x: f64, y: f64) -> Result<(), String> {
    crate::context_menu::popup_bookmarks(&app, window, "item", &[id], x, y)
}

#[tauri::command]
pub async fn bookmarks_overflow_menu(app: AppHandle, window: Window, ids: Vec<String>, x: f64, y: f64) -> Result<(), String> {
    crate::context_menu::popup_bookmarks(&app, window, "overflow", &ids, x, y)
}

#[tauri::command]
pub fn bookmarks_bar_move(state: State<AppState>, id: String, parent_id: Option<String>, index: Option<i64>) -> Result<bool, String> {
    state.bookmarks.move_item(&id, parent_id.as_deref(), index)
}

#[tauri::command]
pub fn bookmarks_tree(state: State<AppState>) -> Vec<Value> {
    let mut tree = state.bookmarks.tree();
    state.favicons.decorate(&mut tree);
    tree
}

#[tauri::command]
pub fn bookmarks_add_folder(state: State<AppState>, title: String, parent_id: Option<String>) -> Result<Item, String> {
    state.bookmarks.add_folder(&title, parent_id.as_deref())
}

#[tauri::command]
pub fn bookmarks_rename(state: State<AppState>, id: String, title: String) -> Result<bool, String> {
    state.bookmarks.rename(&id, &title)
}

#[tauri::command]
pub fn bookmarks_move(state: State<AppState>, id: String, parent_id: Option<String>, index: Option<i64>) -> Result<bool, String> {
    state.bookmarks.move_item(&id, parent_id.as_deref(), index)
}

fn bookmarks_page(webview: &Webview) -> Result<(), String> {
    match webview.url() {
        Ok(url) if matches!(url.path(), "/bookmarks" | "/welcome") => Ok(()),
        _ => Err("only the bookmarks page and the setup may import or export".into()),
    }
}

#[tauri::command]
pub async fn bookmarks_import(app: AppHandle, webview: Webview) -> Result<Value, String> {
    bookmarks_page(&webview)?;
    let state = app.state::<AppState>();
    let window = caller_window(&state, &webview)?;
    Ok(bookmarks_io::import(&app, window, &state.bookmarks, state.language()))
}

#[tauri::command]
pub async fn bookmarks_export(app: AppHandle, webview: Webview) -> Result<Value, String> {
    bookmarks_page(&webview)?;
    let state = app.state::<AppState>();
    let window = caller_window(&state, &webview)?;
    Ok(bookmarks_io::export(&app, window, &state.bookmarks, state.language()))
}

#[tauri::command]
pub fn bookmarks_remove(state: State<AppState>, id: String) -> Result<bool, String> {
    state.bookmarks.remove(&id)
}

#[tauri::command]
pub fn tabs_list(state: State<AppState>, webview: Webview) -> Vec<Value> {
    tabs::states(&state, caller_window(&state, &webview).unwrap_or_default())
}

#[tauri::command]
pub async fn tabs_create(app: AppHandle, webview: Webview, url: Option<String>) -> Result<u64, String> {
    let window = caller_window(&app.state::<AppState>(), &webview)?;
    tabs::create(&app, window, url)
}

#[tauri::command]
pub async fn tabs_close(app: AppHandle, webview: Webview, id: u64) -> Result<(), String> {
    own_tab(&app, caller_window(&app.state::<AppState>(), &webview)?, id)?;
    tabs::close(&app, id)
}

fn whole_pixel(value: f64) -> bool {
    value.fract() == 0.0 && value.abs() < 20000.0
}

#[tauri::command]
pub async fn tabs_detach(app: AppHandle, webview: Webview, id: u64, x: f64, y: f64) -> Result<(), String> {
    own_tab(&app, caller_window(&app.state::<AppState>(), &webview)?, id)?;
    if !whole_pixel(x) || !whole_pixel(y) {
        return Err("invalid arguments".into());
    }
    crate::windows::move_tab(&app, id, crate::windows::Target::Pointer(x, y)).map(|_| ())
}

#[tauri::command]
pub async fn tabs_adopt(app: AppHandle, webview: Webview, source_window_id: u64, id: u64, index: Option<usize>) -> Result<(), String> {
    let state = app.state::<AppState>();
    let to = caller_window(&state, &webview)?;
    if !state.windows().adoptable(to, source_window_id, id) {
        return Err("unknown source tab".into());
    }
    crate::windows::move_tab(&app, id, crate::windows::Target::Window(to, index)).map(|_| ())
}

#[tauri::command]
pub async fn tabs_tear(app: AppHandle, webview: Webview, id: u64, x: f64, y: f64) -> Result<(), String> {
    let from = caller_window(&app.state::<AppState>(), &webview)?;
    own_tab(&app, from, id)?;
    if !whole_pixel(x) || !whole_pixel(y) {
        return Err("invalid arguments".into());
    }
    crate::tear::tear(&app, from, id, (x, y))
}

#[tauri::command]
pub async fn tabs_move(app: AppHandle, webview: Webview, id: u64, index: i64) -> Result<(), String> {
    let window = caller_window(&app.state::<AppState>(), &webview)?;
    tabs::move_to(&app, window, id, index)
}

#[tauri::command]
pub async fn tabs_activate(app: AppHandle, webview: Webview, id: u64) -> Result<(), String> {
    own_tab(&app, caller_window(&app.state::<AppState>(), &webview)?, id)?;
    tabs::activate(&app, id)
}

#[tauri::command]
pub async fn tabs_reopen(app: AppHandle, webview: Webview) -> Result<Option<u64>, String> {
    let window = caller_window(&app.state::<AppState>(), &webview)?;
    tabs::reopen(&app, window)
}

#[tauri::command]
pub async fn nav_go(app: AppHandle, webview: Webview, id: u64, input: String) -> Result<(), String> {
    own_tab(&app, caller_window(&app.state::<AppState>(), &webview)?, id)?;
    nav::go(&app, id, &input)
}

#[tauri::command]
pub async fn nav_action(app: AppHandle, webview: Webview, id: u64, name: String) -> Result<(), String> {
    own_tab(&app, caller_window(&app.state::<AppState>(), &webview)?, id)?;
    match name.as_str() {
        "reloadHard" | "devtools" => Err(format!("Unknown action: {name}")),
        _ => nav::action(&app, id, &name),
    }
}

#[tauri::command]
pub async fn nav_zoom(app: AppHandle, webview: Webview, dir: i32) -> Result<f64, String> {
    let window = caller_window(&app.state::<AppState>(), &webview)?;
    nav::zoom(&app, window, dir)
}

#[tauri::command]
pub async fn nav_open_url(app: AppHandle, webview: Webview, url: String) -> Result<(), String> {
    let id = tabs::id_of_label(webview.label()).ok_or("not a tab")?;
    nav::open_from_page(&app, id, &url)
}

#[tauri::command]
pub fn update_get(state: State<AppState>) -> UpdateState {
    state.updater().get()
}

#[tauri::command]
pub fn update_check(state: State<AppState>) -> UpdateState {
    let mut updater = state.updater();
    updater.check();
    updater.get()
}

#[tauri::command]
pub async fn update_history(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Vec<crate::updater::PastRelease>, String> {
    let language = state.language();
    crate::updater::history(&language, &app.package_info().version.to_string()).await
}

#[tauri::command]
pub fn update_install(state: State<AppState>) -> bool {
    state.updater().install_now()
}

#[tauri::command]
pub fn private_state(state: State<AppState>, webview: Webview) -> bool {
    caller_private(&state, &webview).is_some()
}

#[tauri::command]
pub fn window_id(state: State<AppState>, webview: Webview) -> Result<u64, String> {
    caller_window(&state, &webview)
}

fn own_ui(app: &AppHandle, webview: &Webview) -> Result<u64, String> {
    let id = caller_window(&app.state::<AppState>(), webview)?;
    if webview.label() != crate::labels::ui(id) {
        return Err("this command comes from the window's own interface".into());
    }
    Ok(id)
}

fn own_frame(app: &AppHandle, webview: &Webview) -> Result<tauri::Window, String> {
    app.get_window(&crate::labels::win(own_ui(app, webview)?)).ok_or_else(|| "no such window".into())
}

#[tauri::command]
pub fn frame_minimize(app: AppHandle, webview: Webview) -> Result<(), String> {
    own_frame(&app, &webview)?.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn frame_toggle_maximize(app: AppHandle, webview: Webview) -> Result<(), String> {
    let window = own_frame(&app, &webview)?;
    if window.is_maximized().map_err(|e| e.to_string())? { window.unmaximize() } else { window.maximize() }.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn frame_close(app: AppHandle, webview: Webview) -> Result<(), String> {
    own_frame(&app, &webview)?.close().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn frame_start_drag(app: AppHandle, webview: Webview, edge: Option<String>) -> Result<(), String> {
    let window = own_frame(&app, &webview)?;
    match edge {
        None => window.start_dragging(),
        Some(edge) => window.start_resize_dragging(serde_json::from_value(Value::String(edge)).map_err(|e| e.to_string())?),
    }
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn frame_state(app: AppHandle, webview: Webview) -> Result<Value, String> {
    let window = own_frame(&app, &webview)?;
    Ok(serde_json::json!({ "maximized": window.is_maximized().map_err(|e| e.to_string())?, "fullscreen": window.is_fullscreen().map_err(|e| e.to_string())? }))
}

#[tauri::command]
pub async fn menu_toggle(app: AppHandle, webview: Webview, right: f64, bottom: f64) -> Result<(), String> {
    crate::app_menu::toggle(&app, own_ui(&app, &webview)?, right, bottom)
}

#[tauri::command]
pub async fn menu_ready(app: AppHandle, webview: Webview) -> Result<(), String> {
    crate::app_menu::ready(&app, caller_window(&app.state::<AppState>(), &webview)?);
    Ok(())
}

#[tauri::command]
pub async fn menu_entries(app: AppHandle, webview: Webview) -> Result<Value, String> {
    let window = caller_window(&app.state::<AppState>(), &webview)?;
    Ok(crate::app_menu::entries(&app, window))
}

#[tauri::command]
pub async fn menu_run(app: AppHandle, webview: Webview, id: String, title: Option<String>) -> Result<(), String> {
    crate::app_menu::run(&app, caller_window(&app.state::<AppState>(), &webview)?, &id, title.as_deref())
}

#[tauri::command]
pub async fn menu_close(app: AppHandle, webview: Webview, to_button: Option<bool>) -> Result<(), String> {
    let window = caller_window(&app.state::<AppState>(), &webview)?;
    if to_button == Some(true) { crate::app_menu::close_to_button(&app, window) } else { crate::app_menu::close(&app, window) }
    Ok(())
}

#[tauri::command]
pub async fn tabs_menu(app: AppHandle, window: Window, id: u64, x: f64, y: f64) -> Result<(), String> {
    own_tab(&app, crate::labels::window_number(window.label()).ok_or("not a window")?, id)?;
    crate::context_menu::popup_tab(&app, window, id, x, y)
}

#[tauri::command]
pub async fn find_search(app: AppHandle, webview: Webview, text: String) -> Result<(), String> {
    find::search(&app, caller_window(&app.state::<AppState>(), &webview)?, &text);
    Ok(())
}

#[tauri::command]
pub async fn find_match_case(app: AppHandle, webview: Webview, on: bool) -> Result<(), String> {
    find::set_match_case(&app, caller_window(&app.state::<AppState>(), &webview)?, on);
    Ok(())
}

#[tauri::command]
pub async fn find_next(app: AppHandle, webview: Webview, forward: Option<bool>) -> Result<(), String> {
    find::next(&app, caller_window(&app.state::<AppState>(), &webview)?, forward != Some(false));
    Ok(())
}

#[tauri::command]
pub async fn find_close(app: AppHandle, webview: Webview) -> Result<(), String> {
    find::close(&app, caller_window(&app.state::<AppState>(), &webview)?);
    Ok(())
}

#[tauri::command]
pub async fn find_ready(app: AppHandle, webview: Webview) -> Result<(), String> {
    find::ready(&app, caller_window(&app.state::<AppState>(), &webview)?);
    Ok(())
}

#[tauri::command]
pub async fn reader_toggle(app: AppHandle, webview: Webview) -> Result<Value, String> {
    let window = caller_window(&app.state::<AppState>(), &webview)?;
    Ok(serde_json::json!({ "state": reader::toggle(&app, window).await? }))
}

#[tauri::command]
pub fn reader_get(app: AppHandle, webview: Webview) -> Result<Value, String> {
    let (tab, origin) = reader::caller(&webview)?;
    Ok(reader::view(&app, tab, &origin))
}

#[tauri::command]
pub fn reader_exit(app: AppHandle, webview: Webview) -> Result<(), String> {
    reader::exit(&app, reader::leaving_tab(&webview)?);
    Ok(())
}

#[tauri::command]
pub async fn split_state(app: AppHandle, webview: Webview) -> Result<Value, String> {
    Ok(tabs::split_info(&app, caller_window(&app.state::<AppState>(), &webview)?))
}

#[tauri::command]
pub async fn split_open(app: AppHandle, webview: Webview, tab: Option<u64>) -> Result<(), String> {
    tabs::split_open(&app, caller_window(&app.state::<AppState>(), &webview)?, tab)
}

#[tauri::command]
pub async fn split_close(app: AppHandle, webview: Webview) -> Result<(), String> {
    tabs::split_close(&app, caller_window(&app.state::<AppState>(), &webview)?)
}

#[tauri::command]
pub async fn split_drag(app: AppHandle, webview: Webview, screen_x: f64, done: Option<bool>) -> Result<(), String> {
    tabs::split_drag(&app, caller_window(&app.state::<AppState>(), &webview)?, screen_x, done == Some(true))
}

#[tauri::command]
pub async fn split_reset(app: AppHandle, webview: Webview) -> Result<(), String> {
    tabs::split_reset(&app, caller_window(&app.state::<AppState>(), &webview)?)
}

#[tauri::command]
pub async fn suggest_query(app: AppHandle, webview: Webview, text: String, x: f64, y: f64, width: f64) -> Result<Vec<crate::suggest::Row>, String> {
    crate::suggest::query(&app, own_ui(&app, &webview)?, &text, x, y, width)
}

#[tauri::command]
pub async fn suggest_select(app: AppHandle, webview: Webview, index: Option<usize>) -> Result<(), String> {
    crate::suggest::select(&app, own_ui(&app, &webview)?, index);
    Ok(())
}

#[tauri::command]
pub async fn suggest_hide(app: AppHandle, webview: Webview) -> Result<(), String> {
    crate::suggest::hide(&app, own_ui(&app, &webview)?);
    Ok(())
}

#[tauri::command]
pub async fn suggest_rows(app: AppHandle, webview: Webview) -> Result<crate::suggest::Shown, String> {
    let state = app.state::<AppState>();
    Ok(state.suggest.shown(caller_window(&state, &webview)?))
}

#[tauri::command]
pub async fn suggest_pick(app: AppHandle, webview: Webview, index: usize) -> Result<(), String> {
    crate::suggest::pick(&app, caller_window(&app.state::<AppState>(), &webview)?, index)
}

#[tauri::command]
pub async fn palette_ready(app: AppHandle, webview: Webview) -> Result<(), String> {
    crate::palette::ready(&app, caller_window(&app.state::<AppState>(), &webview)?);
    Ok(())
}

#[tauri::command]
pub async fn palette_query(app: AppHandle, webview: Webview, text: String, seq: u64) -> Result<Value, String> {
    Ok(crate::palette::query(&app, caller_window(&app.state::<AppState>(), &webview)?, &text, seq))
}

#[tauri::command]
pub async fn palette_run(app: AppHandle, webview: Webview, kind: crate::palette::Kind, id: String, new_tab: bool, confirmed: Option<bool>) -> Result<Option<Value>, String> {
    crate::palette::run(&app, caller_window(&app.state::<AppState>(), &webview)?, kind, &id, new_tab, confirmed == Some(true)).await
}

#[tauri::command]
pub async fn palette_close(app: AppHandle, webview: Webview) -> Result<(), String> {
    crate::palette::close(&app, caller_window(&app.state::<AppState>(), &webview)?);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::whole_pixel;

    #[test]
    fn a_drop_point_is_a_whole_pixel_inside_the_screen_range() {
        assert!(whole_pixel(300.0) && whole_pixel(-40.0) && whole_pixel(0.0));
        for bad in [1.5, 99999.0, -20000.0, f64::NAN, f64::INFINITY] {
            assert!(!whole_pixel(bad), "{bad}");
        }
    }
}
