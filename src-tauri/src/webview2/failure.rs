// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::Mutex;


const OPERATION_CANCELED: i32 = 14;

const VALID_AUTHENTICATION_CREDENTIALS_REQUIRED: i32 = 17;

pub(super) fn error_code(status: i32) -> Option<&'static str> {
    match status {
        OPERATION_CANCELED | VALID_AUTHENTICATION_CREDENTIALS_REQUIRED => None,
        1 => Some("net::ERR_CERT_COMMON_NAME_INVALID"),
        2 => Some("net::ERR_CERT_DATE_INVALID"),
        3 => Some("net::ERR_BAD_SSL_CLIENT_AUTH_CERT"),
        4 => Some("net::ERR_CERT_REVOKED"),
        5 => Some("net::ERR_CERT_INVALID"),
        6 => Some("net::ERR_ADDRESS_UNREACHABLE"),
        7 => Some("net::ERR_CONNECTION_TIMED_OUT"),
        8 => Some("net::ERR_INVALID_HTTP_RESPONSE"),
        9 => Some("net::ERR_CONNECTION_ABORTED"),
        10 => Some("net::ERR_CONNECTION_RESET"),
        11 => Some("net::ERR_INTERNET_DISCONNECTED"),
        0 | 12 => Some("net::ERR_CONNECTION_REFUSED"),
        13 => Some("net::ERR_NAME_NOT_RESOLVED"),
        15 => Some("net::ERR_TOO_MANY_REDIRECTS"),
        16 => Some("net::ERR_UNEXPECTED"),
        18 => Some("net::ERR_PROXY_AUTH_REQUESTED"),
        _ => Some("net::ERR_FAILED"),
    }
}

static FAILURES: Mutex<BTreeMap<u64, String>> = Mutex::new(BTreeMap::new());

static DOWNLOAD_NAVS: Mutex<std::collections::BTreeSet<u64>> = Mutex::new(std::collections::BTreeSet::new());

pub fn note_download_nav(id: u64) {
    DOWNLOAD_NAVS.lock().unwrap_or_else(|e| e.into_inner()).insert(id);
}

pub fn forget_tab(id: u64) {
    take_failure(id);
    take_download_nav(id);
}

pub(super) fn take_download_nav(id: u64) -> bool {
    DOWNLOAD_NAVS.lock().unwrap_or_else(|e| e.into_inner()).remove(&id)
}

pub(super) fn failure_text(json: &str) -> Option<String> {
    let event: Value = serde_json::from_str(json).ok()?;
    let text = event["errorText"].as_str()?;
    (event["type"] == "Document" && text.starts_with("net::") && !text.contains("ERR_ABORTED")).then(|| text.to_string())
}

pub(super) fn note_failure(id: u64, json: &str) {
    if let Some(text) = failure_text(json) {
        FAILURES.lock().unwrap_or_else(|e| e.into_inner()).insert(id, text);
    }
}

pub(super) fn take_failure(id: u64) -> Option<String> {
    FAILURES.lock().unwrap_or_else(|e| e.into_inner()).remove(&id)
}

pub(super) fn load_error(success: bool, status: i32, http_status: i32) -> Option<&'static str> {
    if success || http_status >= 400 {
        None
    } else {
        error_code(status)
    }
}

pub(super) const CONNECTION_ABORTED: i32 = 9;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_statuses_and_cancellations_are_not_load_errors() {
        assert_eq!(load_error(false, 0, 404), None);
        assert_eq!(load_error(false, 0, 503), None);
        assert_eq!(load_error(true, 0, 200), None);
        assert_eq!(load_error(false, 14, 0), None);
        assert_eq!(load_error(false, 0, 0), Some("net::ERR_CONNECTION_REFUSED"));
        assert_eq!(load_error(false, 13, 0), Some("net::ERR_NAME_NOT_RESOLVED"));
        assert_eq!(load_error(false, 16, 0), Some("net::ERR_UNEXPECTED"));
        assert_eq!(load_error(false, 2, 0), Some("net::ERR_CERT_DATE_INVALID"));
        assert_eq!(load_error(false, 4, 0), Some("net::ERR_CERT_REVOKED"));
        assert_eq!(load_error(false, 99, 0), Some("net::ERR_FAILED"));
    }

    #[test]
    fn the_browser_reported_failure_of_a_document_gives_its_exact_code() {
        let event = |kind: &str, text: &str| format!("{{\"type\":\"{kind}\",\"errorText\":\"{text}\"}}");
        assert_eq!(failure_text(&event("Document", "net::ERR_SSL_PROTOCOL_ERROR")).as_deref(), Some("net::ERR_SSL_PROTOCOL_ERROR"));
        assert_eq!(failure_text(&event("Image", "net::ERR_CONNECTION_REFUSED")), None);
        assert_eq!(failure_text(&event("Document", "net::ERR_ABORTED")), None);
        assert_eq!(failure_text(&event("Document", "boom")), None);
        assert_eq!(failure_text("not json"), None);
    }

    #[test]
    fn web_errors_map_to_chromium_codes() {
        assert_eq!(error_code(13), Some("net::ERR_NAME_NOT_RESOLVED"));
        assert_eq!(error_code(12), Some("net::ERR_CONNECTION_REFUSED"));
        assert_eq!(error_code(1), Some("net::ERR_CERT_COMMON_NAME_INVALID"));
        assert_eq!(error_code(7), Some("net::ERR_CONNECTION_TIMED_OUT"));
        assert_eq!(error_code(0), Some("net::ERR_CONNECTION_REFUSED"));
        assert_eq!(error_code(16), Some("net::ERR_UNEXPECTED"));
        assert_eq!(error_code(99), Some("net::ERR_FAILED"));
    }

    #[test]
    fn a_cancelled_navigation_is_not_an_error() {
        assert_eq!(error_code(14), None);
    }
}
