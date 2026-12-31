// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::address::{shown_url, tidy_url, PRIVATE, WELCOME};
use super::session::restorable;
use crate::split::Split;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const MAX_CLOSED: usize = 20;

#[derive(Debug, Clone, PartialEq)]
pub struct Tab {
    pub id: u64,
    pub url: String,
    pub title: Option<String>,
    pub favicon: Option<String>,
    pub icon: Option<String>,
    pub loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub discarded: bool,
    pub nav_url: Option<String>,
    pub zoom: u32,
    pub trusted: bool,
    pub stopped: bool,
    pub nav_id: u64,
    pub superseded: u64,
    pub downloading: bool,
    pub blocked: u64,
    pub muted: bool,
    pub audible: bool,
    pub pinned: bool,
    pub pip: bool,
    pub fresh: bool,
    pub inactive_since: Option<Instant>,
}

impl Tab {
    fn new(id: u64, url: &str) -> Self {
        Tab {
            id,
            url: tidy_url(url),
            title: None,
            favicon: None,
            icon: None,
            loading: true,
            can_go_back: false,
            can_go_forward: false,
            discarded: false,
            nav_url: None,
            zoom: crate::zoom::DEFAULT,
            trusted: true,
            stopped: false,
            nav_id: 0,
            superseded: 0,
            downloading: false,
            blocked: 0,
            muted: false,
            audible: false,
            pinned: false,
            pip: false,
            fresh: true,
            inactive_since: None,
        }
    }
}

#[derive(Debug, Default)]
pub struct TabList {
    last_id: u64,
    tabs: Vec<Tab>,
    active: Option<u64>,
    split: Option<Split>,
    closed: Vec<String>,
}

#[derive(Debug, PartialEq)]
pub struct Removal {
    pub next_active: Option<u64>,
}

impl TabList {
    #[cfg(test)]
    pub fn add(&mut self, url: &str) -> u64 {
        self.add_with_id(self.last_id + 1, url)
    }

    pub fn add_with_id(&mut self, id: u64, url: &str) -> u64 {
        self.leave_active();
        self.last_id = self.last_id.max(id);
        self.tabs.push(Tab::new(id, url));
        self.route(id);
        id
    }

    pub fn detach(&mut self, id: u64) -> Result<(Tab, Removal), String> {
        let tab = self.get(id).cloned().ok_or_else(|| format!("Unknown tab: {id}"))?;
        let removal = self.remove_with(id, false)?;
        Ok((tab, removal))
    }

    pub fn adopt(&mut self, mut tab: Tab, index: Option<usize>) -> Result<(), String> {
        if self.get(tab.id).is_some() {
            return Err(format!("Tab {} is already here", tab.id));
        }
        self.leave_active();
        tab.inactive_since = None;
        self.active = Some(tab.id);
        self.split = None;
        let at = self.within_group(tab.pinned, index.unwrap_or(self.tabs.len()));
        self.tabs.insert(at, tab);
        Ok(())
    }

    pub fn reorder(&mut self, id: u64, index: usize) -> Result<(), String> {
        let tab = self.tabs.remove(self.index_of(id)?);
        let at = self.within_group(tab.pinned, index);
        self.tabs.insert(at, tab);
        Ok(())
    }

    pub fn set_pinned(&mut self, id: u64, pinned: bool) -> Result<(), String> {
        let mut tab = self.tabs.remove(self.index_of(id)?);
        tab.pinned = pinned;
        let at = self.pinned_count();
        self.tabs.insert(at, tab);
        Ok(())
    }

    fn pinned_count(&self) -> usize {
        self.tabs.iter().filter(|t| t.pinned).count()
    }

    fn within_group(&self, pinned: bool, index: usize) -> usize {
        let border = self.pinned_count();
        if pinned {
            index.min(border)
        } else {
            index.clamp(border, self.tabs.len())
        }
    }

    pub fn remove(&mut self, id: u64) -> Result<Removal, String> {
        self.remove_with(id, true)
    }

    pub fn remove_with(&mut self, id: u64, remember: bool) -> Result<Removal, String> {
        let index = self.index_of(id)?;
        let gone = self.tabs.remove(index);
        let url = tidy_url(&shown_url(&gone.url));
        if remember && !url.is_empty() && url != WELCOME && url != PRIVATE {
            self.closed.push(url);
            if self.closed.len() > MAX_CLOSED {
                self.closed.remove(0);
            }
        }
        let other = self.split.and_then(|s| s.without(id));
        if other.is_some() {
            self.split = None;
        }
        if self.active == Some(id) {
            let neighbour = self.tabs.get(index).or_else(|| self.tabs.get(index.wrapping_sub(1))).map(|t| t.id);
            self.active = other.or(neighbour);
            self.enter_active();
        }
        Ok(Removal { next_active: self.active })
    }

    pub fn activate(&mut self, id: u64) -> Result<(), String> {
        self.index_of(id)?;
        if self.active != Some(id) {
            self.leave_active();
            self.route(id);
            self.enter_active();
        }
        Ok(())
    }

    fn route(&mut self, id: u64) {
        if let (Some(split), Some(active)) = (self.split, self.active) {
            self.split = Some(split.activate(active, id).0);
        }
        self.active = Some(id);
    }

    pub fn split(&self) -> Option<Split> {
        self.split
    }

    pub fn open_split(&mut self, other: u64) -> Result<(), String> {
        self.index_of(other)?;
        match self.active {
            Some(active) if active != other => {
                self.split = Some(Split::new(active, other));
                Ok(())
            }
            _ => Err(format!("Cannot split tab {other} with itself")),
        }
    }

    pub fn close_split(&mut self) {
        self.split = None;
    }

    pub fn set_split_ratio(&mut self, ratio: f64) -> bool {
        match self.split.as_mut() {
            Some(split) if split.ratio != ratio => {
                split.ratio = ratio;
                true
            }
            _ => false,
        }
    }

    fn leave_active(&mut self) {
        let active = self.active;
        self.update(active.unwrap_or_default(), |tab| tab.inactive_since = Some(Instant::now()));
    }

    fn enter_active(&mut self) {
        let active = self.active;
        self.update(active.unwrap_or_default(), |tab| tab.inactive_since = None);
    }

    pub fn sleepers(&self, now: Instant, delay: Duration) -> Vec<u64> {
        let idle = |since: Instant| now.checked_duration_since(since).is_some_and(|d| d > delay);
        self.tabs
            .iter()
            .filter(|t| self.active != Some(t.id) && !self.split.is_some_and(|s| s.has(t.id)))
            .filter(|t| !t.discarded && !t.loading && !t.downloading && !t.pip && (t.muted || !t.audible))
            .filter(|t| t.inactive_since.is_some_and(idle))
            .map(|t| t.id)
            .collect()
    }

    pub fn update(&mut self, id: u64, change: impl FnOnce(&mut Tab)) -> bool {
        match self.tabs.iter_mut().find(|t| t.id == id) {
            Some(tab) => {
                change(tab);
                true
            }
            None => false,
        }
    }

    pub fn can_reopen(&self) -> bool {
        !self.closed.is_empty()
    }

    pub fn reopen(&mut self) -> Option<String> {
        self.closed.pop()
    }

    pub fn get(&self, id: u64) -> Option<&Tab> {
        self.tabs.iter().find(|t| t.id == id)
    }

    pub fn ids(&self) -> Vec<u64> {
        self.tabs.iter().map(|t| t.id).collect()
    }

    pub fn active(&self) -> Option<u64> {
        self.active
    }

    pub fn tabs(&self) -> &[Tab] {
        &self.tabs
    }

    pub fn snapshot(&self) -> Value {
        let kept: Vec<&Tab> = self.tabs.iter().filter(|t| restorable(&t.url) || (t.pinned && !t.url.is_empty())).collect();
        let active = kept.iter().position(|t| self.active == Some(t.id)).map_or(-1, |i| i as i64);
        let mut data = json!({ "urls": kept.iter().map(|t| t.url.as_str()).collect::<Vec<_>>(), "titles": kept.iter().map(|t| t.title.as_deref().unwrap_or_default()).collect::<Vec<_>>(), "active": active });
        if kept.iter().any(|t| t.pinned) {
            data["pinned"] = kept.iter().map(|t| t.pinned).collect();
        }
        data
    }

    fn index_of(&self, id: u64) -> Result<usize, String> {
        self.tabs.iter().position(|t| t.id == id).ok_or_else(|| format!("Unknown tab: {id}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(n: usize) -> TabList {
        let mut list = TabList::default();
        for _ in 0..n {
            let id = list.add("guppy://home");
            list.update(id, |tab| tab.loading = false);
        }
        list
    }

    #[test]
    fn pinned_tabs_stay_in_front_however_they_are_moved() {
        let mut list = list(4);
        list.set_pinned(3, true).unwrap();
        list.set_pinned(2, true).unwrap();
        assert_eq!(list.ids(), vec![3, 2, 1, 4]);
        list.reorder(3, 99).unwrap();
        assert_eq!(list.ids(), vec![2, 3, 1, 4]);
        list.reorder(4, 0).unwrap();
        assert_eq!(list.ids(), vec![2, 3, 4, 1]);
        assert_eq!(list.snapshot()["pinned"], json!([true, true]));
        let (tab, _) = list.detach(3).unwrap();
        list.adopt(tab, Some(99)).unwrap();
        assert_eq!(list.ids(), vec![2, 3, 4, 1]);
        list.set_pinned(2, false).unwrap();
        assert_eq!(list.ids(), vec![3, 2, 4, 1]);
        assert!(list.set_pinned(9, true).is_err());
    }

    #[test]
    fn reordering_keeps_the_active_tab_and_clamps_the_index() {
        let mut list = list(3);
        list.reorder(1, 1).unwrap();
        assert_eq!(list.ids(), [2, 1, 3]);
        list.reorder(2, 99).unwrap();
        assert_eq!((list.ids(), list.active()), (vec![1, 3, 2], Some(3)));
        assert!(list.reorder(9, 0).is_err());
    }

    #[test]
    fn only_idle_background_tabs_are_chosen_to_sleep() {
        let mut list = list(5);
        let later = Instant::now() + Duration::from_secs(120);
        let minute = Duration::from_secs(60);
        assert_eq!(list.sleepers(later, minute), vec![1, 2, 3, 4]);
        list.update(1, |t| t.loading = true);
        list.update(2, |t| t.downloading = true);
        list.update(3, |t| t.discarded = true);
        assert_eq!(list.sleepers(later, minute), vec![4]);
        assert!(list.sleepers(later, Duration::from_secs(600)).is_empty());
        list.activate(4).unwrap();
        assert_eq!(list.sleepers(later, minute), vec![5]);
        list.activate(5).unwrap();
        assert_eq!(list.get(4).unwrap().inactive_since.is_some(), true);
        assert_eq!(list.get(5).unwrap().inactive_since, None);
    }

    #[test]
    fn a_tab_with_a_floating_video_is_never_put_to_sleep() {
        let mut list = list(3);
        let later = Instant::now() + Duration::from_secs(3600);
        for id in [1, 2] {
            list.update(id, |t| t.loading = false);
        }
        list.update(1, |t| t.pip = true);
        assert_eq!(list.sleepers(later, Duration::from_secs(60)), vec![2]);
    }

    #[test]
    fn closing_the_active_tab_wakes_the_neighbour_clock() {
        let mut list = list(3);
        list.remove(3).unwrap();
        assert_eq!(list.get(2).unwrap().inactive_since, None);
        assert!(list.get(1).unwrap().inactive_since.is_some());
    }

    #[test]
    fn ids_are_unique_and_never_reused() {
        let mut list = list(3);
        assert_eq!(list.ids(), vec![1, 2, 3]);
        list.remove(3).unwrap();
        assert_eq!(list.add("guppy://home"), 4);
    }

    #[test]
    fn a_new_tab_becomes_active() {
        let mut list = list(2);
        assert_eq!(list.active(), Some(2));
        list.activate(1).unwrap();
        assert_eq!(list.active(), Some(1));
        assert_eq!(list.add("https://a.org"), 3);
        assert_eq!(list.active(), Some(3));
    }

    #[test]
    fn closing_the_active_tab_activates_the_right_neighbour_else_the_left_one() {
        let mut list = list(4);
        list.activate(2).unwrap();
        assert_eq!(list.remove(2).unwrap().next_active, Some(3));
        assert_eq!(list.remove(4).unwrap().next_active, Some(3));
        assert_eq!(list.remove(3).unwrap().next_active, Some(1));
        assert_eq!(list.remove(1).unwrap().next_active, None);
        assert!(list.ids().is_empty());
    }

    #[test]
    fn closing_an_inactive_tab_keeps_the_active_one() {
        let mut list = list(3);
        list.activate(1).unwrap();
        assert_eq!(list.remove(2).unwrap().next_active, Some(1));
        assert_eq!(list.ids(), vec![1, 3]);
    }

    #[test]
    fn an_unknown_tab_is_refused() {
        let mut list = list(1);
        assert_eq!(list.remove(9), Err("Unknown tab: 9".to_string()));
        assert_eq!(list.activate(9), Err("Unknown tab: 9".to_string()));
        assert_eq!(list.ids(), vec![1]);
    }

    #[test]
    fn updating_a_tab_reports_whether_it_exists() {
        let mut list = list(1);
        assert!(list.update(1, |tab| tab.loading = true));
        assert!(list.tabs()[0].loading);
        assert!(!list.update(9, |tab| tab.loading = false));
    }

    #[test]
    fn closed_tabs_are_reopened_latest_first_with_a_cap_of_twenty() {
        let mut list = TabList::default();
        for n in 0..25 {
            list.add(&format!("https://a.org/{n}"));
        }
        for id in list.ids() {
            list.remove(id).unwrap();
        }
        assert_eq!(list.reopen().as_deref(), Some("https://a.org/24"));
        let mut left = 1;
        while list.reopen().is_some() {
            left += 1;
        }
        assert_eq!(left, 20);
    }

    #[test]
    fn the_welcome_screen_and_blank_tabs_are_never_reopened() {
        let mut list = TabList::default();
        let welcome = list.add(WELCOME);
        let blank = list.add("");
        let home = list.add("guppy://home/");
        let failed = list.add("guppy://error?u=http%3A%2F%2Fa.org%2F&d=x");
        for id in [welcome, blank, home, failed] {
            list.remove(id).unwrap();
        }
        assert_eq!(list.reopen().as_deref(), Some("http://a.org/"));
        assert_eq!(list.reopen().as_deref(), Some("guppy://home"));
        assert_eq!(list.reopen(), None);
    }

    #[test]
    fn the_private_notice_page_is_never_reopened() {
        let mut list = TabList::default();
        let notice = list.add(PRIVATE);
        list.remove(notice).unwrap();
        assert_eq!(list.reopen(), None);
    }

    #[test]
    fn the_snapshot_keeps_the_pages_and_the_active_rank_among_them() {
        let mut list = TabList::default();
        list.add("https://a.example/");
        list.add("guppy://home");
        let b = list.add("guppy://settings");
        list.add(WELCOME);
        list.add("guppy://downloads");
        list.add("");
        list.activate(b).unwrap();
        assert_eq!(list.snapshot(), json!({ "urls": ["https://a.example/", "guppy://settings"], "titles": ["", ""], "active": 1 }));
        list.activate(list.ids()[1]).unwrap();
        assert_eq!(list.snapshot()["active"], -1);
    }

    fn split_list() -> TabList {
        let mut list = list(4);
        list.activate(2).unwrap();
        list.open_split(3).unwrap();
        list
    }

    #[test]
    fn the_ratio_changes_only_inside_a_view_and_reports_whether_it_moved() {
        let mut lone = list(2);
        assert!(!lone.set_split_ratio(0.3));
        let mut list = split_list();
        assert!(list.set_split_ratio(0.3));
        assert!(!list.set_split_ratio(0.3));
        assert_eq!(list.split().map(|s| s.ratio), Some(0.3));
        list.close_split();
        assert!(!list.set_split_ratio(0.6));
    }

    #[test]
    fn a_view_needs_two_distinct_tabs_of_the_list() {
        let mut list = list(3);
        assert_eq!(list.split(), None);
        assert!(list.open_split(3).is_err());
        assert!(list.open_split(9).is_err());
        assert_eq!(list.split(), None);
        list.open_split(1).unwrap();
        assert_eq!(list.split(), Some(Split::new(3, 1)));
        list.close_split();
        assert_eq!(list.split(), None);
        assert_eq!(list.active(), Some(3));
    }

    #[test]
    fn choosing_a_tab_of_the_pair_only_switches_the_active_pane() {
        let mut list = split_list();
        assert_eq!((list.active(), list.split()), (Some(2), Some(Split::new(2, 3))));
        list.activate(3).unwrap();
        assert_eq!((list.active(), list.split()), (Some(3), Some(Split::new(2, 3))));
        list.activate(2).unwrap();
        assert_eq!((list.active(), list.split()), (Some(2), Some(Split::new(2, 3))));
    }

    #[test]
    fn choosing_another_tab_replaces_the_active_pane() {
        let mut list = split_list();
        list.activate(4).unwrap();
        assert_eq!((list.active(), list.split()), (Some(4), Some(Split::new(4, 3))));
        list.activate(3).unwrap();
        list.activate(1).unwrap();
        assert_eq!((list.active(), list.split()), (Some(1), Some(Split::new(4, 1))));
        let fresh = list.add("https://new.example/");
        assert_eq!((list.active(), list.split()), (Some(fresh), Some(Split::new(4, fresh))));
    }

    #[test]
    fn closing_either_tab_of_the_pair_ends_the_view_and_the_other_is_active() {
        for (closed, kept) in [(2, 3), (3, 2)] {
            let mut list = split_list();
            let removal = list.remove(closed).unwrap();
            assert_eq!((removal.next_active, list.active(), list.split()), (Some(kept), Some(kept), None));
        }
        let mut list = split_list();
        list.activate(3).unwrap();
        assert_eq!(list.remove(3).unwrap().next_active, Some(2));
        let mut list = split_list();
        assert_eq!(list.remove(4).unwrap().next_active, Some(2));
        assert_eq!(list.split(), Some(Split::new(2, 3)));
    }

    #[test]
    fn detaching_or_adopting_ends_the_view() {
        let mut list = split_list();
        let (tab, removal) = list.detach(3).unwrap();
        assert_eq!((removal.next_active, list.split()), (Some(2), None));
        let mut list = split_list();
        list.adopt(Tab { id: 9, ..tab }, None).unwrap();
        assert_eq!((list.active(), list.split()), (Some(9), None));
    }

    #[test]
    fn the_tabs_of_the_view_never_sleep() {
        let mut list = split_list();
        let later = Instant::now() + Duration::from_secs(120);
        let minute = Duration::from_secs(60);
        assert_eq!(list.sleepers(later, minute), vec![1, 4]);
        list.activate(4).unwrap();
        assert_eq!(list.sleepers(later, minute), vec![1, 2]);
        list.close_split();
        assert_eq!(list.sleepers(later, minute), vec![1, 2, 3]);
    }

    #[test]
    fn the_snapshot_ignores_the_view() {
        let mut plain = TabList::default();
        for n in 0..4 {
            plain.add(&format!("https://{n}.example/"));
        }
        plain.activate(2).unwrap();
        let mut split = TabList::default();
        split.add_with_id(1, "https://0.example/");
        for n in 1..4 {
            split.add(&format!("https://{n}.example/"));
        }
        split.activate(2).unwrap();
        split.open_split(3).unwrap();
        assert_eq!(split.snapshot(), plain.snapshot());
        split.activate(3).unwrap();
        assert_eq!(split.snapshot()["active"], 2);
        assert_eq!(split.snapshot()["urls"], plain.snapshot()["urls"]);
    }
}
