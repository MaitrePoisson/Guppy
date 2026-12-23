// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
#![allow(dead_code)]
use crate::tabs::Area;
use crate::{labels, shortcuts, webview2};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Rect, WebviewUrl};

const PAGE: &str = "src/split/split.html";

pub const BAR: f64 = 6.0;
pub const MIN_PANE: f64 = 200.0;
pub const STRIP: f64 = 3.0;
pub const HALF: f64 = 0.5;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Split {
    pub left: u64,
    pub right: u64,
    pub ratio: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Panes {
    pub left: Area,
    pub bar: Area,
    pub right: Area,
}

pub fn fits(width: f64) -> bool {
    width >= 2.0 * MIN_PANE + BAR
}

pub fn clamp(width: f64, ratio: f64) -> f64 {
    let usable = width - BAR;
    if !fits(width) || ratio.is_nan() {
        return HALF;
    }
    let low = MIN_PANE / usable;
    ratio.max(low).min(1.0 - low)
}

pub fn ratio_at(width: f64, x: f64) -> f64 {
    let usable = width - BAR;
    if !fits(width) {
        return HALF;
    }
    clamp(width, (x - BAR / 2.0) / usable)
}

pub fn panes(page: Area, ratio: f64) -> Panes {
    let usable = page.width - BAR;
    let mut left = (usable * clamp(page.width, ratio)).round();
    if fits(page.width) {
        left = left.max(MIN_PANE).min((usable - MIN_PANE).floor());
    }
    let bar_x = page.x + left;
    let right_x = bar_x + BAR;
    let right = Area { x: right_x, y: page.y, width: page.x + page.width - right_x, height: page.height };
    Panes {
        left: Area { width: left, ..page },
        bar: Area { x: bar_x, width: BAR, ..page },
        right,
    }
}

pub fn place_bar(app: &AppHandle, window: u64, area: Option<Area>, open: bool) {
    let label = labels::split(window);
    let mut bar = app.get_webview(&label);
    let Some(area) = area else {
        if let Some(bar) = bar {
            let _ = if open { bar.hide() } else { bar.close() };
        }
        return;
    };
    if bar.is_none() {
        bar = create_bar(app, window, &label);
    }
    if let Some(bar) = bar {
        let _ = bar.set_bounds(Rect { position: LogicalPosition::new(area.x, area.y).into(), size: LogicalSize::new(area.width, area.height).into() });
        let _ = bar.show();
    }
}

fn create_bar(app: &AppHandle, window: u64, label: &str) -> Option<tauri::Webview> {
    let frame = app.get_window(&labels::win(window))?;
    let builder = crate::theme::style(app, WebviewBuilder::new(label, WebviewUrl::App(PAGE.into())));
    frame.add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(BAR, MIN_PANE)).ok()?;
    let webview = app.get_webview(label)?;
    webview2::lock_down(&webview, None);
    shortcuts::watch(app, &webview);
    let _ = webview2::raise(&webview);
    Some(webview)
}

pub fn dragged_ratio(app: &AppHandle, window: u64, page: Area, screen_x: f64) -> Option<f64> {
    let frame = app.get_window(&labels::win(window))?;
    let origin = frame.inner_position().ok()?.to_logical::<f64>(frame.scale_factor().ok()?).x;
    Some(ratio_at(page.width, screen_x - origin - page.x))
}

impl Split {
    pub fn new(left: u64, right: u64) -> Self {
        Split { left, right, ratio: HALF }
    }

    pub fn has(&self, tab: u64) -> bool {
        tab == self.left || tab == self.right
    }

    pub fn other(&self, tab: u64) -> Option<u64> {
        if tab == self.left {
            Some(self.right)
        } else if tab == self.right {
            Some(self.left)
        } else {
            None
        }
    }

    pub fn activate(self, active: u64, tab: u64) -> (Split, u64) {
        if self.has(tab) {
            return (self, tab);
        }
        let swapped = if active == self.right { Split { right: tab, ..self } } else { Split { left: tab, ..self } };
        (swapped, tab)
    }

    pub fn without(&self, tab: u64) -> Option<u64> {
        self.other(tab)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(width: f64) -> Area {
        Area { x: 0.0, y: 80.0, width, height: 600.0 }
    }

    fn sums(width: f64, ratio: f64) {
        let area = Area { x: 7.5, ..page(width) };
        let p = panes(area, ratio);
        assert!((p.left.width + BAR + p.right.width - width).abs() < 1e-9, "{width} {ratio}");
        assert!((p.left.x + p.left.width - p.bar.x).abs() < 1e-9);
        assert!((p.bar.x + BAR - p.right.x).abs() < 1e-9);
        assert_eq!(p.bar.width, BAR);
        assert!(p.left.width >= MIN_PANE && p.right.width >= MIN_PANE - 1e-9, "{width} {ratio}");
        assert_eq!((p.left.y, p.bar.height, p.right.height), (80.0, 600.0, 600.0));
    }

    #[test]
    fn two_panes_fit_from_406_pixels() {
        assert!(fits(406.0));
        assert!(fits(1920.0));
        assert!(!fits(405.9));
        assert!(!fits(0.0));
    }

    #[test]
    fn the_ratio_keeps_200_pixels_on_each_side() {
        assert_eq!(clamp(1006.0, 0.5), 0.5);
        assert_eq!(clamp(1006.0, 0.0), 0.2);
        assert_eq!(clamp(1006.0, 1.0), 0.8);
        assert_eq!(clamp(1006.0, -50.0), 0.2);
        assert_eq!(clamp(1006.0, 1e9), 0.8);
        assert_eq!(clamp(1006.0, f64::NAN), 0.5);
        assert_eq!(clamp(1006.0, f64::INFINITY), 0.8);
        assert_eq!(clamp(406.0, 0.1), 0.5);
        assert_eq!(clamp(300.0, 0.9), 0.5);
    }

    #[test]
    fn the_panes_add_up_exactly_at_every_ratio_and_width() {
        for width in [406.0, 407.0, 640.0, 999.0, 1280.0, 1920.0, 2561.0, 406.4, 777.7, 1333.33, 3840.5] {
            for ratio in [-1.0, 0.0, 0.1, 0.25, 0.333, 0.5, 0.5001, 0.667, 0.9, 1.0, 7.0, f64::NAN] {
                sums(width, ratio);
            }
        }
        let p = panes(page(1006.0), 0.5);
        assert_eq!((p.left.width, p.bar.x, p.right.x, p.right.width), (500.0, 500.0, 506.0, 500.0));
    }

    #[test]
    fn the_left_pane_is_a_whole_number_of_pixels() {
        let p = panes(page(1001.0), 0.4);
        assert_eq!(p.left.width, 398.0);
        assert_eq!(p.right.width, 1001.0 - 398.0 - BAR);
        assert_eq!(panes(Area { x: 0.0, ..page(777.7) }, 1.0).left.width.fract(), 0.0);
    }

    #[test]
    fn the_pointer_position_gives_the_ratio_of_the_bar_centre() {
        assert_eq!(ratio_at(1006.0, 503.0), 0.5);
        assert_eq!(ratio_at(1006.0, 253.0), 0.25);
        assert_eq!(ratio_at(1006.0, -400.0), 0.2);
        assert_eq!(ratio_at(1006.0, 5000.0), 0.8);
        assert_eq!(ratio_at(300.0, 10.0), 0.5);
        let p = panes(page(1006.0), ratio_at(1006.0, 303.0));
        assert_eq!(p.bar.x + BAR / 2.0, 303.0);
    }

    #[test]
    fn choosing_one_of_the_pair_only_moves_the_active_pane() {
        let split = Split::new(1, 2);
        assert_eq!(split.activate(1, 2), (split, 2));
        assert_eq!(split.activate(2, 1), (split, 1));
        assert_eq!(split.activate(1, 1), (split, 1));
    }

    #[test]
    fn another_tab_replaces_the_active_pane() {
        let split = Split { ratio: 0.3, ..Split::new(1, 2) };
        assert_eq!(split.activate(1, 3), (Split { left: 3, ..split }, 3));
        assert_eq!(split.activate(2, 3), (Split { right: 3, ..split }, 3));
    }

    #[test]
    fn removing_a_tab_of_the_pair_ends_the_view_and_returns_the_other() {
        let split = Split::new(4, 9);
        assert_eq!(split.without(4), Some(9));
        assert_eq!(split.without(9), Some(4));
        assert_eq!(split.without(5), None);
        assert!(split.has(4) && split.has(9) && !split.has(5));
    }
}
