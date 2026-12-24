// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use tauri_plugin_updater::Error;

const DETAIL_CHARS: usize = 120;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Failure {
    Offline,
    Timeout,
    Server,
    NoRelease,
    Signature,
    Interrupted,
    Install(String),
    Other(String),
}

impl Failure {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Offline => "offline",
            Self::Timeout => "timeout",
            Self::Server => "server",
            Self::NoRelease => "no_release",
            Self::Signature => "signature",
            Self::Interrupted => "interrupted",
            Self::Install(_) => "install",
            Self::Other(_) => "other",
        }
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn is_quiet(&self) -> bool {
        matches!(self, Self::Offline | Self::Timeout)
    }

    pub fn detail(&self) -> String {
        match self {
            Self::Offline => "offline".into(),
            Self::Timeout => "timed out".into(),
            Self::Server => "server error".into(),
            Self::NoRelease => "no release".into(),
            Self::Signature => "invalid signature".into(),
            Self::Interrupted => "interrupted".into(),
            Self::Install(message) | Self::Other(message) => first_line(message),
        }
    }
}

fn first_line(message: &str) -> String {
    let line = message.lines().next().filter(|line| !line.is_empty()).unwrap_or("error");
    line.chars().take(DETAIL_CHARS).collect()
}

impl From<Error> for Failure {
    fn from(error: Error) -> Self {
        match error {
            Error::ReleaseNotFound => Self::NoRelease,
            Error::Reqwest(e) if e.is_timeout() => Self::Timeout,
            Error::Reqwest(e) if e.is_connect() || e.is_request() => Self::Offline,
            Error::Reqwest(e) if e.is_body() || e.is_decode() => Self::Interrupted,
            Error::Network(_) => Self::Server,
            Error::Minisign(_) | Error::Base64(_) | Error::SignatureUtf8(_) | Error::SignedVersionMismatch { .. } | Error::MissingSignedVersion => Self::Signature,
            Error::FailedToDetermineExtractPath
            | Error::TempDirNotOnSameMountPoint
            | Error::PreviousAppNotRestored(_)
            | Error::BinaryNotFoundInArchive
            | Error::TempDirNotFound
            | Error::InvalidUpdaterFormat => Self::Install(error.to_string()),
            other => Self::Other(other.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::time::Duration;

    fn serve(reply: &'static str, hold: bool) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten().take(1) {
                let mut stream = stream;
                let mut buffer = [0u8; 1024];
                let _ = stream.read(&mut buffer);
                let _ = stream.write_all(reply.as_bytes());
                if hold {
                    std::thread::sleep(Duration::from_secs(3));
                }
            }
        });
        url
    }

    fn client(timeout: u64) -> reqwest::Client {
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
        reqwest::Client::builder().timeout(Duration::from_millis(timeout)).build().unwrap()
    }

    fn failure_of(url: &str, body: bool, timeout: u64) -> Failure {
        let url = url.to_string();
        let error = tauri::async_runtime::block_on(async move {
            let response = client(timeout).get(url).send().await?;
            if body {
                response.bytes().await.map(|_| ())
            } else {
                response.json::<serde_json::Value>().await.map(|_| ())
            }
        })
        .unwrap_err();
        Error::from(error).into()
    }

    #[test]
    fn a_refused_connection_is_offline_and_quiet() {
        let closed = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let failure = failure_of(&format!("http://{closed}/"), false, 20000);
        assert_eq!(failure, Failure::Offline);
        assert_eq!((failure.kind(), failure.is_quiet()), ("offline", true));
    }

    #[test]
    fn a_silent_server_is_a_timeout_and_quiet() {
        let failure = failure_of(&serve("", true), false, 300);
        assert_eq!(failure, Failure::Timeout);
        assert_eq!((failure.kind(), failure.is_quiet()), ("timeout", true));
    }

    #[test]
    fn a_cut_body_is_interrupted() {
        let failure = failure_of(&serve("HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nabc", false), true, 2000);
        assert_eq!(failure, Failure::Interrupted);
        assert_eq!((failure.kind(), failure.is_quiet()), ("interrupted", false));
    }

    #[test]
    fn an_unreadable_manifest_is_interrupted() {
        let reply = "HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nnot j";
        assert_eq!(failure_of(&serve(reply, false), false, 2000), Failure::Interrupted);
    }

    #[test]
    fn a_non_2xx_download_is_a_server_failure() {
        let failure = Failure::from(Error::Network("Download request failed with status: 500".into()));
        assert_eq!((failure.kind(), failure.is_quiet()), ("server", false));
    }

    #[test]
    fn a_missing_release_is_no_release_and_no_text_is_read() {
        assert_eq!(Failure::from(Error::ReleaseNotFound), Failure::NoRelease);
        assert_eq!(Failure::from(Error::Network("port 404 error 404".into())), Failure::Server);
        assert_eq!(Failure::from(Error::Io(std::io::Error::other("Could not fetch a valid release JSON from the remote"))).kind(), "other");
        assert_eq!(Failure::NoRelease.kind(), "no_release");
    }

    #[test]
    fn every_signature_error_is_a_signature_failure() {
        let minisign = minisign_verify::PublicKey::decode("garbage").unwrap_err();
        for error in [Error::Minisign(minisign), Error::SignatureUtf8("x".into()), Error::MissingSignedVersion, Error::SignedVersionMismatch { signed: "1".into(), announced: "2".into() }] {
            let failure = Failure::from(error);
            assert_eq!((failure.kind(), failure.is_quiet()), ("signature", false));
        }
    }

    #[test]
    fn installation_errors_carry_their_message() {
        assert_eq!(Failure::from(Error::TempDirNotFound), Failure::Install("failed to create temporary directory".into()));
        assert_eq!(Failure::Install("x".into()).kind(), "install");
    }

    #[test]
    fn other_errors_keep_their_first_line_cut_to_120_characters() {
        let failure = Failure::from(Error::EmptyEndpoints);
        assert_eq!((failure.kind(), failure.is_quiet()), ("other", false));
        assert_eq!(Failure::Other("\u{e9}".repeat(300)).detail().chars().count(), 120);
        assert_eq!(Failure::Other(String::new()).detail(), "error");
        assert_eq!(Failure::Other("first\nsecond".into()).detail(), "first");
    }
}
