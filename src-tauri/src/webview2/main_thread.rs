// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use tauri::Webview;
use webview2_com::take_pwstr;
use windows_core::PWSTR;

pub(super) fn text(read: impl FnOnce(&mut PWSTR) -> windows_core::Result<()>) -> Option<String> {
    let mut value = PWSTR::null();
    read(&mut value).ok()?;
    Some(take_pwstr(value))
}

pub const READY_ATTEMPTS: u32 = 50;

pub const READY_WAIT: std::time::Duration = std::time::Duration::from_millis(100);

pub fn retry(attempts: u32, wait: std::time::Duration, mut attempt: impl FnMut() -> bool) -> bool {
    for turn in 0..attempts {
        if attempt() {
            return true;
        }
        if turn + 1 < attempts {
            std::thread::sleep(wait);
        }
    }
    false
}

pub(super) fn on_main<T: Send + 'static>(webview: &Webview, work: impl FnOnce(&tauri::webview::PlatformWebview) -> T + Send + 'static) -> Option<T> {
    let (sender, receiver) = std::sync::mpsc::channel();
    webview
        .with_webview(move |platform| {
            let _ = sender.send(work(&platform));
        })
        .ok()?;
    receiver.recv_timeout(std::time::Duration::from_secs(5)).ok()
}

#[cfg(test)]
mod tests {
    #[test]
    fn retry_waits_for_the_webview_then_gives_up() {
        let none = std::time::Duration::ZERO;
        let mut calls = 0;
        assert!(super::retry(5, none, || {
            calls += 1;
            calls == 3
        }));
        assert_eq!(calls, 3);
        let mut calls = 0;
        assert!(!super::retry(4, none, || {
            calls += 1;
            false
        }));
        assert_eq!(calls, 4);
    }
}
