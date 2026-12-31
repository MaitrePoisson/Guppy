// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::address::{display_title, shown_url};
use super::{activate, close, create, emit_update};
use crate::state::AppState;
use tauri::{AppHandle, Manager};

pub fn cycled(ids: &[u64], active: Option<u64>, dir: i32) -> Option<u64> {
    let at = ids.iter().position(|id| Some(*id) == active)? as i64;
    let len = ids.len() as i64;
    ids.get((at + i64::from(dir.signum())).rem_euclid(len) as usize).copied()
}

pub(super) fn nth_id(ids: &[u64], n: usize) -> Option<u64> {
    if n == 9 {
        ids.last().copied()
    } else {
        ids.get(n.checked_sub(1)?).copied()
    }
}

pub fn close_active(app: &AppHandle, window: u64) -> Result<(), String> {
    let active = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        windows.active(window).filter(|id| !windows.tab(*id).is_some_and(|t| t.pinned))
    };
    active.map_or(Ok(()), |id| close(app, id))
}

pub fn cycle(app: &AppHandle, window: u64, dir: i32) -> Result<(), String> {
    let (ids, active) = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        (windows.ids(window), windows.active(window))
    };
    cycled(&ids, active, dir).map_or(Ok(()), |id| activate(app, id))
}

pub fn shift(app: &AppHandle, window: u64, dir: i32) -> Result<(), String> {
    let state = app.state::<AppState>();
    {
        let mut windows = state.windows();
        let list = windows.list(window).ok_or("no such window")?;
        let (ids, Some(active)) = (list.ids(), list.active()) else { return Ok(()) };
        let at = ids.iter().position(|id| *id == active).unwrap_or_default() as i64;
        let to = at + i64::from(dir.signum());
        if !(0..ids.len() as i64).contains(&to) {
            return Ok(());
        }
        list.reorder(active, to as usize)?;
    }
    emit_update(app, window);
    Ok(())
}

pub fn move_to(app: &AppHandle, window: u64, id: u64, index: i64) -> Result<(), String> {
    let state = app.state::<AppState>();
    {
        let mut windows = state.windows();
        let list = windows.list(window).ok_or("no such window")?;
        list.reorder(id, index.max(0) as usize)?;
    }
    emit_update(app, window);
    Ok(())
}

pub fn toggle_pin(app: &AppHandle, window: u64, id: u64) -> Result<(), String> {
    let state = app.state::<AppState>();
    {
        let mut windows = state.windows();
        let pinned = windows.tab(id).ok_or("unknown tab")?.pinned;
        windows.list(window).ok_or("no such window")?.set_pinned(id, !pinned)?;
    }
    emit_update(app, window);
    Ok(())
}

pub fn nth(app: &AppHandle, window: u64, n: usize) -> Result<(), String> {
    let ids = app.state::<AppState>().windows().ids(window);
    nth_id(&ids, n).map_or(Ok(()), |id| activate(app, id))
}

pub fn open_internal(app: &AppHandle, window: u64, name: &str) -> Result<(), String> {
    let url = format!("guppy://{name}");
    let state = app.state::<AppState>();
    let existing = state.windows().get(window).and_then(|w| w.tabs.tabs().iter().find(|t| t.url == url).map(|t| t.id));
    match existing {
        Some(id) => activate(app, id),
        None => create(app, window, Some(url)).map(|_| ()),
    }
}

pub fn toggle_bookmark(state: &AppState, window: u64) -> Result<bool, String> {
    let (url, title, icon) = {
        let windows = state.windows();
        let tab = windows.active(window).and_then(|id| windows.tab(id)).ok_or("no active tab")?;
        let shown = shown_url(&tab.url);
        let title = display_title(&tab.url, &shown, tab.title.as_deref(), state.language());
        (shown, title, tab.icon.clone())
    };
    let added = state.bookmarks.toggle(&url, Some(&title))?;
    if let Some(icon) = icon.filter(|_| added) {
        if state.favicons.set(vec![(url, icon)]) > 0 {
            state.bookmarks.touch();
        }
    }
    Ok(added)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cycling_wraps_around_both_ways() {
        assert_eq!(cycled(&[1, 2, 3], Some(1), 1), Some(2));
        assert_eq!(cycled(&[1, 2, 3], Some(3), 1), Some(1));
        assert_eq!(cycled(&[1, 2, 3], Some(1), -1), Some(3));
        assert_eq!(cycled(&[7], Some(7), 1), Some(7));
        assert_eq!(cycled(&[1, 2], None, 1), None);
        assert_eq!(cycled(&[], None, 1), None);
    }

    #[test]
    fn the_nth_tab_is_chosen_and_nine_is_the_last() {
        let ids = [4, 5, 6];
        assert_eq!(nth_id(&ids, 1), Some(4));
        assert_eq!(nth_id(&ids, 3), Some(6));
        assert_eq!(nth_id(&ids, 4), None);
        assert_eq!(nth_id(&ids, 9), Some(6));
        assert_eq!(nth_id(&ids, 0), None);
        assert_eq!(nth_id(&[], 9), None);
    }
}
