// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::tabs::Area;
use std::collections::VecDeque;

pub const BOTTOM_DEFAULT: f64 = 280.0;
pub const BOTTOM_MIN: f64 = 140.0;
pub const RIGHT_DEFAULT: f64 = 400.0;
pub const RIGHT_MIN: f64 = 280.0;
pub const PAGE_MIN_HEIGHT: f64 = 160.0;
pub const PAGE_MIN_WIDTH: f64 = 320.0;
pub const HANDLE: f64 = 6.0;
pub const NETWORK_CAP: usize = 500;
pub const CONSOLE_CAP: usize = 500;
pub const MAX_TEXT: usize = 2000;
pub const MAX_URL: usize = 2048;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dock {
    Bottom,
    Right,
}

impl Dock {
    pub fn name(self) -> &'static str {
        match self {
            Dock::Bottom => "bottom",
            Dock::Right => "right",
        }
    }

    pub fn parse(name: &str) -> Option<Dock> {
        match name {
            "bottom" => Some(Dock::Bottom),
            "right" => Some(Dock::Right),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sizes {
    pub bottom: f64,
    pub right: f64,
}

impl Default for Sizes {
    fn default() -> Self {
        Sizes { bottom: BOTTOM_DEFAULT, right: RIGHT_DEFAULT }
    }
}

impl Sizes {
    pub fn get(&self, dock: Dock) -> f64 {
        match dock {
            Dock::Bottom => self.bottom,
            Dock::Right => self.right,
        }
    }

    pub fn set(&mut self, dock: Dock, size: f64) {
        match dock {
            Dock::Bottom => self.bottom = size,
            Dock::Right => self.right = size,
        }
    }
}

fn bounds(dock: Dock, page: Area) -> (f64, f64, f64) {
    match dock {
        Dock::Bottom => (BOTTOM_MIN, page.height - PAGE_MIN_HEIGHT, BOTTOM_DEFAULT),
        Dock::Right => (RIGHT_MIN, page.width - PAGE_MIN_WIDTH, RIGHT_DEFAULT),
    }
}

pub fn clamp(dock: Dock, page: Area, size: f64) -> f64 {
    let (min, max, default) = bounds(dock, page);
    let size = if size.is_nan() { default } else { size };
    size.min(max).max(min).round()
}

pub fn split(page: Area, dock: Dock, size: f64) -> Option<(Area, Area)> {
    let (min, max, _) = bounds(dock, page);
    if max < min {
        return None;
    }
    let size = clamp(dock, page, size);
    Some(match dock {
        Dock::Bottom => {
            let rest = page.height - size;
            (Area { height: rest, ..page }, Area { y: page.y + rest, height: size, ..page })
        }
        Dock::Right => {
            let rest = page.width - size;
            (Area { width: rest, ..page }, Area { x: page.x + rest, width: size, ..page })
        }
    })
}

#[derive(Debug, Clone)]
pub struct Ring<T> {
    cap: usize,
    items: VecDeque<T>,
}

impl<T> Ring<T> {
    pub fn new(cap: usize) -> Self {
        Ring { cap, items: VecDeque::with_capacity(cap.min(64)) }
    }

    pub fn push(&mut self, item: T) -> Option<T> {
        let dropped = if self.items.len() >= self.cap { self.items.pop_front() } else { None };
        if self.cap > 0 {
            self.items.push_back(item);
            dropped
        } else {
            Some(item)
        }
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    pub fn clear(&mut self) {
        self.items.clear();
    }

    pub fn iter(&self) -> impl DoubleEndedIterator<Item = &T> {
        self.items.iter()
    }

    pub fn iter_mut(&mut self) -> impl DoubleEndedIterator<Item = &mut T> {
        self.items.iter_mut()
    }
}

pub fn truncate(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(width: f64, height: f64) -> Area {
        Area { x: 10.5, y: 80.0, width, height }
    }

    fn exact(page: Area, a: Area, b: Area, dock: Dock) {
        match dock {
            Dock::Bottom => {
                assert_eq!(a.height + b.height, page.height);
                assert_eq!(a.y + a.height, b.y);
                assert_eq!((a.width, b.width, a.x, b.x), (page.width, page.width, page.x, page.x));
            }
            Dock::Right => {
                assert_eq!(a.width + b.width, page.width);
                assert_eq!(a.x + a.width, b.x);
                assert_eq!((a.height, b.height, a.y, b.y), (page.height, page.height, page.y, page.y));
            }
        }
    }

    #[test]
    fn bottom_dock_takes_the_lower_strip() {
        let p = page(1200.0, 800.0);
        let (rest, panel) = split(p, Dock::Bottom, 280.0).unwrap();
        assert_eq!((rest.height, panel.height, panel.y), (520.0, 280.0, 600.0));
        exact(p, rest, panel, Dock::Bottom);
    }

    #[test]
    fn right_dock_takes_the_right_strip() {
        let p = page(1200.0, 800.0);
        let (rest, panel) = split(p, Dock::Right, 400.0).unwrap();
        assert_eq!((rest.width, panel.width, panel.x), (800.0, 400.0, 810.5));
        exact(p, rest, panel, Dock::Right);
    }

    #[test]
    fn the_panel_never_goes_under_its_minimum() {
        assert_eq!(clamp(Dock::Bottom, page(1200.0, 800.0), 10.0), BOTTOM_MIN);
        assert_eq!(clamp(Dock::Right, page(1200.0, 800.0), -5.0), RIGHT_MIN);
        let (_, panel) = split(page(1200.0, 800.0), Dock::Right, 1.0).unwrap();
        assert_eq!(panel.width, RIGHT_MIN);
    }

    #[test]
    fn the_page_keeps_its_minimum_at_the_maximum_size() {
        let (rest, panel) = split(page(1200.0, 800.0), Dock::Bottom, 9999.0).unwrap();
        assert_eq!(rest.height, PAGE_MIN_HEIGHT);
        assert_eq!(panel.height, 640.0);
        let (rest, _) = split(page(1200.0, 800.0), Dock::Right, 9999.0).unwrap();
        assert_eq!(rest.width, PAGE_MIN_WIDTH);
    }

    #[test]
    fn a_window_too_small_gives_none() {
        assert!(split(page(1200.0, BOTTOM_MIN + PAGE_MIN_HEIGHT - 1.0), Dock::Bottom, 280.0).is_none());
        assert!(split(page(RIGHT_MIN + PAGE_MIN_WIDTH - 1.0, 800.0), Dock::Right, 400.0).is_none());
        assert!(split(page(RIGHT_MIN + PAGE_MIN_WIDTH, 800.0), Dock::Right, 400.0).is_some());
        assert!(split(page(0.0, 0.0), Dock::Bottom, 280.0).is_none());
    }

    #[test]
    fn a_fractional_size_and_nan_still_sum_exactly() {
        let p = page(1000.5, 700.25);
        for size in [200.4, 333.5, 280.0, f64::NAN] {
            for dock in [Dock::Bottom, Dock::Right] {
                let (a, b) = split(p, dock, size).unwrap();
                exact(p, a, b, dock);
            }
        }
        assert_eq!(clamp(Dock::Bottom, p, f64::NAN), BOTTOM_DEFAULT);
        assert_eq!(Sizes::default().get(Dock::Right), RIGHT_DEFAULT);
    }

    #[test]
    fn sizes_are_kept_per_dock() {
        let mut sizes = Sizes::default();
        sizes.set(Dock::Bottom, 300.0);
        assert_eq!((sizes.get(Dock::Bottom), sizes.get(Dock::Right)), (300.0, RIGHT_DEFAULT));
    }

    #[test]
    fn the_ring_drops_the_oldest_item() {
        let mut ring = Ring::new(3);
        assert!((1..=3).all(|n| ring.push(n).is_none()));
        assert_eq!(ring.push(4), Some(1));
        assert_eq!(ring.iter().copied().collect::<Vec<_>>(), vec![2, 3, 4]);
        assert_eq!(ring.len(), 3);
        ring.clear();
        assert!(ring.is_empty());
    }

    #[test]
    fn a_ring_without_room_keeps_nothing() {
        let mut ring = Ring::new(0);
        assert_eq!(ring.push(1), Some(1));
        assert!(ring.is_empty());
    }

    #[test]
    fn the_ring_holds_the_documented_caps() {
        let mut ring = Ring::new(NETWORK_CAP);
        for n in 0..NETWORK_CAP + 10 {
            ring.push(n);
        }
        assert_eq!((ring.len(), ring.iter().next().copied()), (NETWORK_CAP, Some(10)));
    }

    #[test]
    fn truncation_cuts_on_a_character_boundary() {
        assert_eq!(truncate("abc", 3), "abc");
        assert_eq!(truncate("abcd", 3), "abc…");
        assert_eq!(truncate("\u{e9}\u{e9}\u{e9}\u{e9}", 2), "\u{e9}\u{e9}\u{2026}");
        assert_eq!(truncate("日本語です", 3), "日本語…");
        assert_eq!(truncate("", 0), "");
        let long = "x".repeat(MAX_TEXT + 5);
        assert_eq!(truncate(&long, MAX_TEXT).chars().count(), MAX_TEXT + 1);
    }
}
