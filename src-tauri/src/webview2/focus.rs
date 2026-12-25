// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::main_thread::on_main;
use std::cell::Cell;
use std::rc::Rc;
use tauri::Webview;
use webview2_com::FocusChangedEventHandler;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Input::KeyboardAndMouse::GetFocus;
use windows::Win32::UI::WindowsAndMessaging::{IsChild, SetWindowPos, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE};

pub(super) fn watch_got_focus<F>(webview: &Webview, got: F)
where
    F: Fn() + Send + Sync + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let _ = platform.controller().add_GotFocus(
            &FocusChangedEventHandler::create(Box::new(move |_, _| {
                got();
                Ok(())
            })),
            &mut Default::default(),
        );
    });
}

pub fn watch_lost_focus<F>(webview: &Webview, lost: F)
where
    F: Fn() + Send + Sync + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let had = Rc::new(Cell::new(false));
        let seen = had.clone();
        let _ = platform.controller().add_GotFocus(
            &FocusChangedEventHandler::create(Box::new(move |_, _| {
                seen.set(true);
                Ok(())
            })),
            &mut Default::default(),
        );
        let _ = platform.controller().add_LostFocus(
            &FocusChangedEventHandler::create(Box::new(move |_, _| {
                if had.replace(false) {
                    lost();
                }
                Ok(())
            })),
            &mut Default::default(),
        );
    });
}

pub fn container(webview: &Webview) -> Option<isize> {
    on_main(webview, |platform| unsafe {
        let mut parent = HWND::default();
        platform.controller().ParentWindow(&mut parent).ok()?;
        Some(parent.0 as isize)
    })
    .flatten()
}

pub fn raise(webview: &Webview) -> Option<bool> {
    let parent = HWND(container(webview)? as _);
    unsafe { SetWindowPos(parent, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) }.ok().map(|_| true)
}

pub fn has_focus(webview: &Webview) -> Option<bool> {
    let parent = container(webview)?;
    on_main(webview, move |_| unsafe {
        let (parent, focus) = (HWND(parent as _), GetFocus());
        !focus.0.is_null() && (focus == parent || IsChild(parent, focus).as_bool())
    })
}
