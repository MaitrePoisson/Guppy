// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use crate::state::AppState;
use crate::{labels, windows};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition};
use ::windows::Win32::Foundation::POINT;
use ::windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use ::windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetSystemMetrics, SM_SWAPBUTTON};

const STRIP: f64 = 36.0;
const TICK: Duration = Duration::from_millis(10);
const LIMIT: Duration = Duration::from_secs(120);
const SETTLE: Duration = Duration::from_millis(1500);

fn held() -> bool {
    let key = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 { VK_RBUTTON } else { VK_LBUTTON };
    (unsafe { GetAsyncKeyState(i32::from(key.0)) } as u16) & 0x8000 != 0
}

fn cursor() -> Option<(f64, f64)> {
    let mut at = POINT::default();
    unsafe { GetCursorPos(&mut at) }.ok()?;
    Some((f64::from(at.x), f64::from(at.y)))
}

pub fn over_strip(at: (f64, f64), corner: (f64, f64), width: f64, scale: f64) -> Option<f64> {
    let inside = at.0 >= corner.0 && at.0 < corner.0 + width && at.1 >= corner.1 && at.1 < corner.1 + STRIP * scale;
    inside.then(|| (at.0 - corner.0) / scale)
}

fn target_at(app: &AppHandle, dragged: u64, at: (f64, f64)) -> Option<(u64, f64)> {
    let others: Vec<u64> = {
        let state = app.state::<AppState>();
        let registry = state.windows();
        registry.all().iter().map(|w| w.id).filter(|id| registry.movable(dragged, *id)).collect()
    };
    others.into_iter().find_map(|id| {
        let window = app.get_window(&labels::win(id))?;
        if window.is_minimized().unwrap_or(true) {
            return None;
        }
        let corner = window.inner_position().ok()?;
        let size = window.inner_size().ok()?;
        let x = over_strip(at, (f64::from(corner.x), f64::from(corner.y)), f64::from(size.width), window.scale_factor().ok()?)?;
        Some((id, x))
    })
}

pub fn tear(app: &AppHandle, from: u64, tab: u64, grab: (f64, f64)) -> Result<(), String> {
    let source = app.get_window(&labels::win(from)).ok_or("no such window")?;
    let scale = source.scale_factor().map_err(|e| e.to_string())?;
    let start = cursor().ok_or("no pointer")?;
    let alone = app.state::<AppState>().windows().ids(from).len() == 1;
    let dragged = if alone {
        if source.is_maximized().unwrap_or(false) {
            let _ = source.unmaximize();
        }
        from
    } else {
        let spot = windows::Target::Pointer((start.0 / scale - grab.0).round(), (start.1 / scale - grab.1).round());
        windows::move_tab(app, tab, spot)?
    };
    if held() {
        follow(app, dragged, grab);
    }
    Ok(())
}

fn follow(app: &AppHandle, dragged: u64, grab: (f64, f64)) {
    let Some(window) = app.get_window(&labels::win(dragged)) else { return };
    let started = Instant::now();
    let mut over: Option<(u64, f64)> = None;
    while held() && started.elapsed() < LIMIT {
        let Some(at) = cursor() else { break };
        let scale = window.scale_factor().unwrap_or(1.0);
        let _ = window.set_position(PhysicalPosition::new((at.0 - grab.0 * scale).round() as i32, (at.1 - grab.1 * scale).round() as i32));
        let next = target_at(app, dragged, at);
        if let Some((left, _)) = over.filter(|(id, _)| next.is_none_or(|(n, _)| n != *id)) {
            let _ = app.emit_to(labels::ui(left), "tabs:hover", None::<f64>);
        }
        match next {
            Some((id, x)) => {
                if over.is_none() {
                    let _ = window.hide();
                }
                let _ = app.emit_to(labels::ui(id), "tabs:hover", Some(x));
            }
            None if over.is_some() => {
                let _ = window.show();
            }
            None => {}
        }
        over = next;
        std::thread::sleep(TICK);
    }
    let Some((target, x)) = over else { return };
    let ids = app.state::<AppState>().windows().ids(dragged);
    if let [tab] = ids[..] {
        let _ = app.emit_to(labels::ui(target), "tabs:drop", serde_json::json!({"windowId": dragged, "tabId": tab, "x": x}));
        std::thread::sleep(SETTLE);
    }
    if let Some(window) = app.get_window(&labels::win(dragged)) {
        let _ = window.show();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_tab_strip_of_a_window_is_hit_at_any_scale() {
        assert_eq!(over_strip((150.0, 110.0), (100.0, 100.0), 400.0, 1.0), Some(50.0));
        assert_eq!(over_strip((200.0, 150.0), (100.0, 100.0), 800.0, 2.0), Some(50.0));
        assert_eq!(over_strip((150.0, 137.0), (100.0, 100.0), 400.0, 1.0), None);
        assert_eq!(over_strip((99.0, 110.0), (100.0, 100.0), 400.0, 1.0), None);
    }
}
