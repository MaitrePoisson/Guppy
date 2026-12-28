// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::main_thread::text;
use crate::adblock::Kind;
use crate::security;
use std::cell::RefCell;
use std::rc::Rc;
use tauri::Webview;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST,
    ICoreWebView2Profile2, ICoreWebView2_13, ICoreWebView2_2, COREWEBVIEW2_BROWSING_DATA_KINDS, COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE, COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE,
    COREWEBVIEW2_BROWSING_DATA_KINDS_ALL_DOM_STORAGE, COREWEBVIEW2_BROWSING_DATA_KINDS_BROWSING_HISTORY, COREWEBVIEW2_BROWSING_DATA_KINDS_COOKIES,
};
use webview2_com::{ClearBrowsingDataCompletedHandler, NavigationStartingEventHandler, WebResourceRequestedEventHandler};
use windows::Win32::System::Com::IStream;
use windows_core::{w, Interface};

pub(super) fn kind_of(context: COREWEBVIEW2_WEB_RESOURCE_CONTEXT, subframe: bool) -> Kind {
    match context {
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT if subframe => Kind::Subdocument,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT => Kind::Document,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT => Kind::Script,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE => Kind::Image,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET => Kind::Stylesheet,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH => Kind::Xhr,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA => Kind::Media,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT => Kind::Font,
        _ => Kind::Other,
    }
}

pub(super) fn is_subframe(url: &str, referer: &str, main_navigations: &[String]) -> bool {
    !referer.is_empty() && !main_navigations.iter().any(|nav| nav == url)
}

pub fn watch_requests<D>(webview: &Webview, decide: D)
where
    D: Fn(&str, Kind) -> bool + Send + Sync + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let Ok(environment) = core.cast::<ICoreWebView2_2>().and_then(|core| core.Environment()) else { return };
        if core.AddWebResourceRequestedFilter(w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL).is_err() {
            return;
        }
        let navigations = Rc::new(RefCell::new(Vec::<String>::new()));
        let seen = navigations.clone();
        let _ = core.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                let Some(uri) = args.and_then(|args| text(|v| args.Uri(v))) else { return Ok(()) };
                let mut seen = seen.borrow_mut();
                if seen.len() >= 8 {
                    seen.remove(0);
                }
                seen.push(uri);
                Ok(())
            })),
            &mut Default::default(),
        );
        let _ = core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |sender, args| {
                let (Some(core), Some(args)) = (sender, args) else { return Ok(()) };
                let Ok(request) = args.Request() else { return Ok(()) };
                let mut context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
                let _ = args.ResourceContext(&mut context);
                let url = text(|v| request.Uri(v)).unwrap_or_default();
                let referer = request.Headers().ok().and_then(|headers| text(|v| headers.GetHeader(w!("Referer"), v))).unwrap_or_default();
                let subframe = context == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT && is_subframe(&url, &referer, &navigations.borrow());
                let kind = kind_of(context, subframe);
                if kind == Kind::Document {
                    return Ok(());
                }
                let source = text(|v| core.Source(v)).unwrap_or_default();
                let from_reader = crate::reader::is_reader(&crate::protocol::from_webview_url(&source)) && security::is_filterable_source(&url);
                if !(security::is_filterable_source(&source) || from_reader) || !decide(&url, kind) {
                    return Ok(());
                }
                if let Ok(response) = environment.CreateWebResourceResponse(None::<&IStream>, 403, w!("Blocked"), w!("")) {
                    let _ = args.SetResponse(&response);
                }
                Ok(())
            })),
            &mut Default::default(),
        );
    });
}

#[derive(Clone, Copy, Debug, Default, serde::Deserialize)]
pub struct Data {
    pub history: bool,
    pub cookies: bool,
    pub cache: bool,
}

fn kinds_of(data: Data) -> COREWEBVIEW2_BROWSING_DATA_KINDS {
    let mut kinds = 0;
    if data.history {
        kinds |= COREWEBVIEW2_BROWSING_DATA_KINDS_BROWSING_HISTORY.0;
    }
    if data.cookies {
        kinds |= COREWEBVIEW2_BROWSING_DATA_KINDS_COOKIES.0 | COREWEBVIEW2_BROWSING_DATA_KINDS_ALL_DOM_STORAGE.0;
    }
    if data.cache {
        kinds |= COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE.0 | COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE.0;
    }
    COREWEBVIEW2_BROWSING_DATA_KINDS(kinds)
}

pub async fn clear_cache(webview: &Webview) -> Result<(), String> {
    clear_data(webview, Data { cache: true, ..Data::default() }, None).await
}

pub async fn clear_data(webview: &Webview, data: Data, range: Option<(i64, i64)>) -> Result<(), String> {
    let (tx, mut rx) = tauri::async_runtime::channel::<Result<(), String>>(1);
    let failed = tx.clone();
    webview
        .with_webview(move |platform| unsafe {
            let started = platform
                .controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_13>())
                .and_then(|core| core.Profile())
                .and_then(|profile| profile.cast::<ICoreWebView2Profile2>())
                .and_then(|profile| {
                    let kinds = kinds_of(data);
                    let done = ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
                        let _ = tx.try_send(result.map_err(|e| e.to_string()));
                        Ok(())
                    }));
                    match range {
                        Some((from, to)) => profile.ClearBrowsingDataInTimeRange(kinds, from as f64 / 1000.0, to as f64 / 1000.0 + 60.0, &done),
                        None => profile.ClearBrowsingData(kinds, &done),
                    }
                });
            if let Err(e) = started {
                let _ = failed.try_send(Err(e.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;
    rx.recv().await.unwrap_or_else(|| Err("data clearing was cancelled".into()))
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resource_contexts_map_to_filter_kinds() {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        let cases = [
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT, Kind::Document),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT, Kind::Script),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE, Kind::Image),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET, Kind::Stylesheet),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST, Kind::Xhr),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH, Kind::Xhr),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA, Kind::Media),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT, Kind::Font),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_OTHER, Kind::Other),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING, Kind::Other),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_WEBSOCKET, Kind::Other),
            (COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, Kind::Other),
        ];
        for (context, kind) in cases {
            assert_eq!(kind_of(context, false), kind, "{context:?}");
        }
    }

    #[test]
    fn a_document_is_a_subdocument_only_for_a_frame() {
        let document = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT;
        assert_eq!(kind_of(document, true), Kind::Subdocument);
        assert_eq!(kind_of(document, false), Kind::Document);
        assert_eq!(kind_of(COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT, true), Kind::Script);
    }

    #[test]
    fn frames_are_told_from_top_navigations_by_referer() {
        let top = vec!["http://a.test/".to_string()];
        assert!(!is_subframe("http://a.test/", "", &top));
        assert!(!is_subframe("http://a.test/", "http://b.test/", &top));
        assert!(is_subframe("http://ads.test/frame", "http://a.test/", &top));
        assert!(!is_subframe("http://ads.test/frame", "", &top));
    }
}
