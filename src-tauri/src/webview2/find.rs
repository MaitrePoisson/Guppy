// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use std::cell::RefCell;
use std::sync::Arc;
use tauri::Webview;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment15, ICoreWebView2Find, ICoreWebView2_28};
use webview2_com::{FindActiveMatchIndexChangedEventHandler, FindMatchCountChangedEventHandler, FindStartCompletedHandler};
use windows_core::{Interface, HSTRING};

thread_local! {
    static SEARCH: RefCell<Option<(ICoreWebView2Find, i64, i64)>> = RefCell::default();
}

fn search_counts(find: &ICoreWebView2Find) -> Option<(i32, i32)> {
    let (mut active, mut matches) = (0, 0);
    unsafe {
        find.ActiveMatchIndex(&mut active).ok()?;
        find.MatchCount(&mut matches).ok()?;
    }
    Some((active, matches))
}

fn end_search() {
    if let Some((find, active, count)) = SEARCH.with(|search| search.borrow_mut().take()) {
        unsafe {
            let _ = find.remove_ActiveMatchIndexChanged(active);
            let _ = find.remove_MatchCountChanged(count);
            let _ = find.Stop();
        }
    }
}

pub fn find_start<S>(webview: &Webview, query: String, match_case: bool, sink: S)
where
    S: Fn(i32, i32) + Send + Sync + 'static,
{
    let sink = Arc::new(sink);
    let _ = webview.with_webview(move |platform| unsafe {
        end_search();
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let Ok(find) = core.cast::<ICoreWebView2_28>().and_then(|core| core.Find()) else { return };
        let Ok(options) = platform.environment().cast::<ICoreWebView2Environment15>().and_then(|env| env.CreateFindOptions()) else { return };
        let _ = options.SetFindTerm(&HSTRING::from(query.as_str()));
        let _ = options.SetIsCaseSensitive(match_case);
        let _ = options.SetShouldHighlightAllMatches(true);
        let _ = options.SetSuppressDefaultFindDialog(true);
        let report = move |find: &Option<ICoreWebView2Find>, sink: &Arc<S>| {
            if let Some((active, matches)) = find.as_ref().and_then(search_counts) {
                sink(active, matches);
            }
        };
        let (mut active, mut count) = (0, 0);
        let on_active = sink.clone();
        let _ = find.add_ActiveMatchIndexChanged(
            &FindActiveMatchIndexChangedEventHandler::create(Box::new(move |sender, _| {
                report(&sender, &on_active);
                Ok(())
            })),
            &mut active,
        );
        let on_count = sink.clone();
        let _ = find.add_MatchCountChanged(
            &FindMatchCountChangedEventHandler::create(Box::new(move |sender, _| {
                report(&sender, &on_count);
                Ok(())
            })),
            &mut count,
        );
        let started = find.clone();
        let done = FindStartCompletedHandler::create(Box::new(move |_| {
            report(&Some(started.clone()), &sink);
            Ok(())
        }));
        let _ = find.Start(&options, &done);
        SEARCH.with(|search| *search.borrow_mut() = Some((find, active, count)));
    });
}

pub fn find_step(webview: &Webview, forward: bool) {
    let _ = webview.with_webview(move |_| {
        SEARCH.with(|search| {
            if let Some((find, _, _)) = search.borrow().as_ref() {
                let _ = unsafe { if forward { find.FindNext() } else { find.FindPrevious() } };
            }
        });
    });
}

pub fn find_stop(_webview: &Webview) {
    let _ = _webview.with_webview(|_| end_search());
}

