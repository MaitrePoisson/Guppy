// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::main_thread::{on_main, text};
use crate::memory::{Frame, Process};
use tauri::Webview;
use webview2_com::GetProcessExtendedInfosCompletedHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment13, ICoreWebView2FrameInfo, ICoreWebView2FrameInfo2, ICoreWebView2ProcessExtendedInfo, ICoreWebView2_2};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows_core::{Interface, BOOL};

const MAX_DEPTH: usize = 32;

pub fn source(webview: &Webview) -> Option<String> {
    on_main(webview, |platform| unsafe {
        let core = platform.controller().CoreWebView2().ok()?;
        text(|value| core.Source(value))
    })
    .flatten()
}

fn private_bytes(pid: u32) -> Option<u64> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut counters = PROCESS_MEMORY_COUNTERS_EX::default();
        let size = std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
        let read = GetProcessMemoryInfo(handle, &mut counters as *mut _ as *mut PROCESS_MEMORY_COUNTERS, size).is_ok();
        let _ = CloseHandle(handle);
        read.then_some(counters.PrivateUsage as u64)
    }
}

unsafe fn top_frame(frame: ICoreWebView2FrameInfo) -> Frame {
    let mut top = frame;
    for _ in 0..MAX_DEPTH {
        let Some(parent) = top.cast::<ICoreWebView2FrameInfo2>().ok().and_then(|f| f.ParentFrameInfo().ok()) else { break };
        top = parent;
    }
    let mut root = 0u32;
    if let Ok(info) = top.cast::<ICoreWebView2FrameInfo2>() {
        let _ = info.FrameId(&mut root);
    }
    Frame { root, source: text(|value| top.Source(value)).unwrap_or_default() }
}

unsafe fn process(extended: &ICoreWebView2ProcessExtendedInfo) -> Option<Process> {
    let info = extended.ProcessInfo().ok()?;
    let mut pid = 0i32;
    info.ProcessId(&mut pid).ok()?;
    let bytes = private_bytes(pid as u32)?;
    let mut frames = vec![];
    if let Some(iterator) = extended.AssociatedFrameInfos().ok().and_then(|list| list.GetIterator().ok()) {
        loop {
            let mut current = BOOL(0);
            let _ = iterator.HasCurrent(&mut current);
            if !current.as_bool() {
                break;
            }
            if let Ok(frame) = iterator.GetCurrent() {
                frames.push(top_frame(frame));
            }
            let mut more = BOOL(0);
            let _ = iterator.MoveNext(&mut more);
        }
    }
    Some(Process { bytes, frames })
}

pub fn processes(webview: &Webview) -> Option<Vec<Process>> {
    let (sender, receiver) = std::sync::mpsc::channel();
    on_main(webview, move |platform| unsafe {
        let core = platform.controller().CoreWebView2().ok()?;
        let environment = core.cast::<ICoreWebView2_2>().ok()?.Environment().ok()?.cast::<ICoreWebView2Environment13>().ok()?;
        let handler = GetProcessExtendedInfosCompletedHandler::create(Box::new(move |result, collection| {
            let mut list = vec![];
            if let (true, Some(collection)) = (result.is_ok(), collection) {
                let mut count = 0u32;
                let _ = collection.Count(&mut count);
                list.extend((0..count).filter_map(|i| collection.GetValueAtIndex(i).ok()).filter_map(|extended| process(&extended)));
            }
            let _ = sender.send(list);
            Ok(())
        }));
        environment.GetProcessExtendedInfos(&handler).ok()
    })??;
    receiver.recv_timeout(std::time::Duration::from_secs(5)).ok()
}
