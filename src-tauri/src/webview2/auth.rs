// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::main_thread::text;
use tauri::Webview;
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_10;
use webview2_com::BasicAuthenticationRequestedEventHandler;
use windows_core::{Interface, HSTRING};

pub(super) type Credentials = (String, String);

pub fn watch_auth<R>(webview: &Webview, resolve: R)
where
    R: Fn(&str, &str) -> Option<Credentials> + Send + Sync + 'static,
{
    let _ = webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let Ok(core) = core.cast::<ICoreWebView2_10>() else { return };
        let _ = core.add_BasicAuthenticationRequested(
            &BasicAuthenticationRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let uri = text(|v| args.Uri(v)).unwrap_or_default();
                let challenge = text(|v| args.Challenge(v)).unwrap_or_default();
                match resolve(&uri, &challenge) {
                    Some((user, password)) => {
                        let response = args.Response()?;
                        response.SetUserName(&HSTRING::from(user.as_str()))?;
                        response.SetPassword(&HSTRING::from(password.as_str()))
                    }
                    None => args.SetCancel(true),
                }
            })),
            &mut Default::default(),
        );
    });
}

pub fn challenge_field(challenge: &str, name: &str) -> Option<String> {
    let lower = challenge.to_ascii_lowercase();
    let start = lower.find(&format!("{name}="))? + name.len() + 1;
    let rest = &challenge[start..];
    match rest.strip_prefix('"') {
        Some(quoted) => quoted.split('"').next().map(str::to_string),
        None => Some(rest.split([',', ' ']).next().unwrap_or_default().to_string()),
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_challenge_gives_its_scheme_and_realm() {
        let basic = "Basic realm=\"Guppy Test Realm\"";
        assert_eq!(challenge_field(basic, "realm").as_deref(), Some("Guppy Test Realm"));
        let digest = "Digest realm=\"Zone, privee\", qop=\"auth\", nonce=\"abc\", algorithm=MD5";
        assert_eq!(challenge_field(digest, "realm").as_deref(), Some("Zone, privee"));
        assert_eq!(challenge_field(digest, "algorithm").as_deref(), Some("MD5"));
        assert_eq!(challenge_field("Negotiate", "realm"), None);
    }
}
