// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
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

impl From<reqwest::Error> for Failure {
    fn from(error: reqwest::Error) -> Self {
        if error.is_timeout() {
            Self::Timeout
        } else if error.is_connect() || error.is_request() {
            Self::Offline
        } else if error.is_body() || error.is_decode() {
            Self::Interrupted
        } else {
            Self::Other(first_line(&error.to_string()))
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
        error.into()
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
    fn other_errors_keep_their_first_line_cut_to_120_characters() {
        let failure = Failure::Other("boom".into());
        assert_eq!((failure.kind(), failure.is_quiet()), ("other", false));
        assert_eq!(Failure::Other("\u{e9}".repeat(300)).detail().chars().count(), 120);
        assert_eq!(Failure::Other(String::new()).detail(), "error");
        assert_eq!(Failure::Other("first\nsecond".into()).detail(), "first");
    }
}
