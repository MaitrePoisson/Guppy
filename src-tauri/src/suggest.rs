// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::palette::{self, Candidate, Group, Kind, Sources};
use crate::state::AppState;
use crate::tabs::Area;
use crate::{labels, theme, webview2};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};
use tauri::webview::{Color, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, WebviewUrl};

const PAGE: &str = "src/suggest/suggest.html";
const CLEAR: Color = Color(0, 0, 0, 0);
const LIMIT: usize = 6;
const MAX_QUERY: usize = 200;
const ROW: f64 = 40.0;
const EDGE: f64 = 10.0;
const GAP: f64 = 2.0;
const COORDINATE_MAX: f64 = 20000.0;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Row {
    pub title: String,
    pub url: String,
    pub bookmark: bool,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Shown {
    pub rows: Vec<Row>,
    pub selected: Option<usize>,
}

#[derive(Default)]
pub struct Suggest(Mutex<HashMap<u64, Shown>>);

impl Suggest {
    fn lock(&self) -> MutexGuard<'_, HashMap<u64, Shown>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn shown(&self, window: u64) -> Shown {
        self.lock().get(&window).cloned().unwrap_or_default()
    }
}

pub fn best(groups: Vec<Group>) -> Vec<Row> {
    let mut found: Vec<(u32, Row)> = groups
        .into_iter()
        .flat_map(|group| {
            let bookmark = group.kind == Kind::Bookmark;
            group.items.into_iter().map(move |item| (item.rank, Row { title: item.title, url: item.subtitle, bookmark }))
        })
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().take(LIMIT).map(|(_, row)| row).collect()
}

fn matches(app: &AppHandle, window: u64, text: &str) -> Vec<Row> {
    let text: String = text.chars().take(MAX_QUERY).collect();
    if text.trim().is_empty() {
        return Vec::new();
    }
    let state = app.state::<AppState>();
    let private = state.windows().get(window).is_some_and(|w| w.private);
    let bookmarks: Vec<Candidate> = state.bookmarks.list().iter().filter_map(Candidate::from_bookmark).collect();
    let history: Vec<Candidate> = if private { Vec::new() } else { state.history.list(None).iter().map(Candidate::from_history).collect() };
    best(palette::search(&text, &Sources { bookmarks: &bookmarks, history: &history, ..Sources::default() }, LIMIT))
}

pub fn area(window_width: f64, window_height: f64, x: f64, y: f64, width: f64, rows: usize) -> Area {
    let width = width.clamp(0.0, window_width.max(0.0));
    let x = x.clamp(0.0, (window_width - width).max(0.0));
    let y = (y + GAP).clamp(0.0, window_height.max(0.0));
    let height = (rows as f64 * ROW + EDGE).min((window_height - y).max(0.0));
    Area { x, y, width, height }
}

pub fn query(app: &AppHandle, window: u64, text: &str, x: f64, y: f64, width: f64) -> Result<Vec<Row>, String> {
    if ![x, y, width].iter().all(|v| v.is_finite() && (0.0..=COORDINATE_MAX).contains(v)) {
        return Err("invalid coordinates".into());
    }
    let rows = matches(app, window, text);
    if rows.is_empty() {
        hide(app, window);
        return Ok(rows);
    }
    app.state::<AppState>().suggest.lock().insert(window, Shown { rows: rows.clone(), selected: None });
    let frame = app.get_window(&labels::win(window)).ok_or("no such window")?;
    let size = frame.inner_size().ok().zip(frame.scale_factor().ok()).map(|(size, scale)| size.to_logical::<f64>(scale)).ok_or("no window size")?;
    let place = area(size.width, size.height, x, y, width, rows.len());
    let (position, bounds) = (LogicalPosition::new(place.x, place.y), LogicalSize::new(place.width, place.height));
    let label = labels::suggest(window);
    if let Some(webview) = app.get_webview(&label) {
        let _ = webview.set_bounds(Rect { position: position.into(), size: bounds.into() });
        let _ = app.emit_to(label, "suggest:changed", ());
        return Ok(rows);
    }
    let builder = theme::style(app, WebviewBuilder::new(&label, WebviewUrl::App(PAGE.into()))).transparent(true).background_color(CLEAR).focused(false);
    frame.add_child(builder, position, bounds).map_err(|e| e.to_string())?;
    if !app.state::<AppState>().suggest.lock().contains_key(&window) {
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.close();
        }
        return Ok(rows);
    }
    if let Some(webview) = app.get_webview(&label) {
        webview2::lock_down(&webview, None);
        let _ = webview2::raise(&webview);
    }
    Ok(rows)
}

pub fn select(app: &AppHandle, window: u64, index: Option<usize>) {
    if let Some(shown) = app.state::<AppState>().suggest.lock().get_mut(&window) {
        shown.selected = index.filter(|i| *i < shown.rows.len());
    }
    let _ = app.emit_to(labels::suggest(window), "suggest:changed", ());
}

pub fn hide(app: &AppHandle, window: u64) {
    app.state::<AppState>().suggest.lock().remove(&window);
    if let Some(overlay) = app.get_webview(&labels::suggest(window)) {
        let _ = overlay.close();
    }
}

pub fn pick(app: &AppHandle, window: u64, index: usize) -> Result<(), String> {
    let state = app.state::<AppState>();
    let url = state.suggest.shown(window).rows.get(index).map(|row| row.url.clone()).ok_or("unknown entry")?;
    let tab = state.windows().active(window).ok_or("no tab")?;
    hide(app, window);
    crate::nav::go(app, tab, &url)?;
    if let Some(webview) = app.get_webview(&crate::tabs::tab_label(tab)) {
        let _ = webview.set_focus();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn candidate(id: &str, title: &str, url: &str) -> Candidate {
        Candidate { id: id.into(), title: title.into(), url: url.into(), ..Candidate::default() }
    }

    #[test]
    fn bookmarks_and_history_are_merged_by_rank_and_limited() {
        let bookmarks = [candidate("b1", "Reef guide", "https://reef.example/")];
        let history: Vec<Candidate> = (0..9).map(|i| candidate(&format!("h{i}"), "A page about a reef", &format!("https://h{i}.example/"))).collect();
        let rows = best(palette::search("reef", &Sources { bookmarks: &bookmarks, history: &history, ..Sources::default() }, LIMIT));
        assert_eq!(rows.len(), LIMIT);
        assert!(rows[0].bookmark && rows[0].url == "https://reef.example/");
        assert!(rows[1..].iter().all(|row| !row.bookmark));
    }

    #[test]
    fn the_list_stays_under_the_field_and_inside_the_window() {
        let a = area(1280.0, 800.0, 200.0, 70.0, 900.0, 3);
        assert_eq!((a.x, a.y, a.width, a.height), (200.0, 72.0, 900.0, 130.0));
        let small = area(400.0, 120.0, 300.0, 70.0, 900.0, 6);
        assert_eq!((small.x, small.width, small.height), (0.0, 400.0, 48.0));
    }
}
