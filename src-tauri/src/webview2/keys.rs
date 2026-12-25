// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use std::cell::Cell;
use tauri::Webview;
use webview2_com::AcceleratorKeyPressedEventHandler;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, GetKeyboardLayout, MapVirtualKeyExW, ToUnicodeEx, HKL, MAPVK_VK_TO_VSC, VK_CONTROL, VK_MENU, VK_SHIFT};

fn typed_char(layout: HKL, key: u32, shift: bool) -> Option<char> {
    let mut state = [0u8; 256];
    state[0x10] = if shift { 0x80 } else { 0 };
    let mut out = [0u16; 4];
    let scan = unsafe { MapVirtualKeyExW(key, MAPVK_VK_TO_VSC, Some(layout)) };
    let count = unsafe { ToUnicodeEx(key, scan, &state, &mut out, 4, Some(layout)) };
    (count == 1).then(|| char::from_u32(u32::from(out[0]))).flatten()
}

pub fn chord_name(key: u32, ctrl: bool, shift: bool, alt: bool) -> Option<String> {
    chord_name_in(unsafe { GetKeyboardLayout(0) }, key, ctrl, shift, alt)
}

pub fn chord_name_in(layout: HKL, key: u32, ctrl: bool, shift: bool, alt: bool) -> Option<String> {
    let name = match key {
        0x30..=0x39 => match typed_char(layout, key, shift) {
            Some('-') => "minus".to_string(),
            Some('+' | '=') => "plus".to_string(),
            _ => char::from_u32(key)?.to_string(),
        },
        0x41..=0x5A => char::from_u32(key)?.to_ascii_lowercase().to_string(),
        0x60 => "0".to_string(),
        0x70..=0x87 => format!("f{}", key - 0x6F),
        0x1B => "escape".to_string(),
        0x09 => "tab".to_string(),
        0x21 => "pageup".to_string(),
        0x22 => "pagedown".to_string(),
        0x25 => "left".to_string(),
        0x27 => "right".to_string(),
        0xBB | 0x6B => "plus".to_string(),
        0xBD | 0x6D => "minus".to_string(),
        _ => return None,
    };
    let held = [(ctrl, "ctrl"), (alt, "alt"), (shift, "shift")].iter().filter(|(on, _)| *on).map(|(_, n)| *n).collect::<Vec<_>>();
    Some(held.into_iter().chain([name.as_str()]).collect::<Vec<_>>().join("+"))
}

pub fn watch_accelerators<F>(webview: &Webview, handle: F)
where
    F: Fn(&str) -> bool + Send + Sync + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let held = Cell::new((false, false, false));
        let _ = platform.controller().add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let (mut kind, mut key) = (Default::default(), 0u32);
                args.KeyEventKind(&mut kind)?;
                args.VirtualKey(&mut key)?;
                let down = matches!(kind.0, 0 | 2);
                let (ctrl, shift, alt) = held.get();
                let flag = |known: bool, vk: u16| GetKeyState(vk as i32) < 0 || known;
                match key {
                    0x11 => held.set((down, shift, alt)),
                    0x10 => held.set((ctrl, down, alt)),
                    0x12 => held.set((ctrl, shift, down)),
                    _ => {}
                }
                if down {
                    if let Some(chord) = chord_name(key, flag(ctrl, VK_CONTROL.0), flag(shift, VK_SHIFT.0), flag(alt, VK_MENU.0)) {
                        if handle(&chord) {
                            args.SetHandled(true)?;
                        }
                    }
                }
                Ok(())
            })),
            &mut Default::default(),
        );
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_named_with_their_modifiers() {
        assert_eq!(chord_name(0x54, true, false, false).as_deref(), Some("ctrl+t"));
        assert_eq!(chord_name(0x54, true, true, false).as_deref(), Some("ctrl+shift+t"));
        assert_eq!(chord_name(0x74, false, false, false).as_deref(), Some("f5"));
        assert_eq!(chord_name(0x25, false, false, true).as_deref(), Some("alt+left"));
        assert_eq!(chord_name(0xBB, true, false, false).as_deref(), Some("ctrl+plus"));
        assert_eq!(chord_name(0x11, true, false, false), None);
    }
}
