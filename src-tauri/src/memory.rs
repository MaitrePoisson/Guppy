// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::state::AppState;
use crate::tabs::tab_label;
use serde::Serialize;
use std::collections::BTreeMap;
use tauri::{AppHandle, Manager, Webview};

pub struct Frame {
    pub root: u32,
    pub source: String,
}

pub struct Process {
    pub bytes: u64,
    pub frames: Vec<Frame>,
}

pub struct Row {
    pub id: u64,
    pub title: String,
    pub url: String,
    pub active: bool,
    pub discarded: bool,
    pub source: Option<String>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Entry {
    pub id: u64,
    pub title: String,
    pub url: String,
    pub bytes: u64,
    pub active: bool,
    pub discarded: bool,
    pub approx: bool,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Report {
    pub total: u64,
    pub approximate: bool,
    pub tabs: Vec<Entry>,
}

pub fn attribute(processes: &[Process], rows: &[Row]) -> Report {
    let total = processes.iter().map(|p| p.bytes).sum();
    let mut roots: BTreeMap<u32, (&str, u64, bool)> = BTreeMap::new();
    for process in processes {
        let mut ids: Vec<u32> = process.frames.iter().map(|f| f.root).collect();
        ids.sort_unstable();
        ids.dedup();
        for id in &ids {
            let source = process.frames.iter().find(|f| f.root == *id).map_or("", |f| f.source.as_str());
            let root = roots.entry(*id).or_insert((source, 0, false));
            root.1 += process.bytes / ids.len() as u64;
            root.2 |= ids.len() > 1;
        }
    }
    let mut entries: Vec<Entry> = rows
        .iter()
        .map(|row| Entry { id: row.id, title: row.title.clone(), url: row.url.clone(), bytes: 0, active: row.active, discarded: row.discarded, approx: false })
        .collect();
    let mut sources: Vec<&str> = rows.iter().filter_map(|r| r.source.as_deref()).collect();
    sources.sort_unstable();
    sources.dedup();
    for source in sources {
        let mut mine: Vec<&mut Entry> = entries.iter_mut().zip(rows).filter(|(_, r)| r.source.as_deref() == Some(source)).map(|(e, _)| e).collect();
        mine.sort_by_key(|e| e.id);
        let twins = mine.len() > 1;
        for (entry, (_, bytes, shared)) in mine.into_iter().zip(roots.values().filter(|r| r.0 == source)) {
            entry.bytes = *bytes;
            entry.approx = *shared || twins;
        }
    }
    entries.sort_by(|a, b| b.bytes.cmp(&a.bytes).then(a.id.cmp(&b.id)));
    Report { total, approximate: entries.iter().any(|e| e.approx && e.bytes > 0), tabs: entries }
}

pub fn dashboard(app: &AppHandle, webview: &Webview, window: u64) -> Result<Report, String> {
    let rows: Vec<Row> = {
        let state = app.state::<AppState>();
        let windows = state.windows();
        let active = windows.active(window);
        windows
            .ids(window)
            .into_iter()
            .filter_map(|id| windows.tab(id))
            .map(|tab| Row { id: tab.id, title: tab.title.clone().unwrap_or_else(|| tab.url.clone()), url: tab.url.clone(), active: active == Some(tab.id), discarded: tab.discarded, source: None })
            .collect()
    };
    let rows = rows
        .into_iter()
        .map(|row| {
            let source = if row.discarded { None } else { app.get_webview(&tab_label(row.id)).and_then(|w| crate::webview2::source(&w)) };
            Row { source, ..row }
        })
        .collect::<Vec<_>>();
    let processes = crate::webview2::processes(webview).ok_or("WebView2 processes are unavailable")?;
    Ok(attribute(&processes, &rows))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn process(bytes: u64, frames: &[(u32, &str)]) -> Process {
        Process { bytes, frames: frames.iter().map(|(root, source)| Frame { root: *root, source: source.to_string() }).collect() }
    }

    fn row(id: u64, source: Option<&str>) -> Row {
        Row { id, title: format!("t{id}"), url: format!("u{id}"), active: id == 1, discarded: source.is_none(), source: source.map(String::from) }
    }

    #[test]
    fn tabs_are_sorted_from_the_heaviest_and_the_total_covers_every_process() {
        let processes = [process(40, &[(1, "http://shell/")]), process(10, &[(2, "http://a/")]), process(90, &[(3, "http://b/")]), process(25, &[])];
        let report = attribute(&processes, &[row(1, Some("http://a/")), row(2, Some("http://b/")), row(3, None)]);
        assert_eq!(report.total, 165);
        let bytes: Vec<(u64, u64)> = report.tabs.iter().map(|t| (t.id, t.bytes)).collect();
        assert_eq!(bytes, [(2, 90), (1, 10), (3, 0)]);
        assert!(report.total >= report.tabs.iter().map(|t| t.bytes).sum::<u64>());
        assert!(!report.approximate);
        assert!(report.tabs[2].discarded);
    }

    #[test]
    fn an_iframe_process_counts_for_the_tab_that_embeds_it() {
        let processes = [process(40, &[(4, "http://a/")]), process(23, &[(4, "http://a/")])];
        let report = attribute(&processes, &[row(1, Some("http://a/"))]);
        assert_eq!((report.tabs[0].bytes, report.tabs[0].approx), (63, false));
    }

    #[test]
    fn tabs_sharing_a_process_split_its_memory_in_equal_shares() {
        let processes = [process(100, &[(2, "http://a/"), (3, "http://b/")])];
        let report = attribute(&processes, &[row(1, Some("http://a/")), row(2, Some("http://b/"))]);
        assert_eq!(report.tabs.iter().map(|t| (t.bytes, t.approx)).collect::<Vec<_>>(), [(50, true), (50, true)]);
        assert!(report.approximate);
    }

    #[test]
    fn tabs_with_the_same_address_are_paired_in_creation_order_and_flagged() {
        let processes = [process(130, &[(6, "http://h/")]), process(70, &[(5, "http://h/")])];
        let report = attribute(&processes, &[row(7, Some("http://h/")), row(3, Some("http://h/"))]);
        let by_id: BTreeMap<u64, u64> = report.tabs.iter().map(|t| (t.id, t.bytes)).collect();
        assert_eq!((by_id[&3], by_id[&7]), (70, 130));
        assert!(report.tabs.iter().all(|t| t.approx) && report.approximate);
    }

    #[test]
    fn a_tab_without_a_renderer_yet_weighs_nothing() {
        let report = attribute(&[process(5, &[(1, "http://shell/")])], &[row(1, Some("http://a/"))]);
        assert_eq!((report.total, report.tabs[0].bytes), (5, 0));
    }
}
