// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::failure::Failure;
use super::model::{Event, Feed};
use super::now_ms;
use super::release::{Package, Release, INSTALLER, LATEST_RELEASE};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::time::Duration;
use tauri::Manager;

pub struct AppFeed {
    pub(super) app: Option<tauri::AppHandle>,
    pub(super) fake: bool,
    found: Option<Package>,
    ready: Option<PathBuf>,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
}

impl AppFeed {
    pub fn new() -> Self {
        Self { app: None, fake: false, found: None, ready: None, task: None }
    }
}

pub fn fake_requested() -> bool {
    cfg!(feature = "e2e") && std::env::var("GUPPY_TEST_UPDATER").is_ok_and(|v| v == "fake")
}

impl Feed for AppFeed {
    fn start_check(&mut self, run: u64) {
        let Some(app) = self.app.clone() else { return };
        let fake = self.fake;
        self.task = Some(tauri::async_runtime::spawn(async move {
            let result = if fake { Ok(Vec::new()) } else { run_check(&app, run).await };
            app.state::<crate::state::AppState>().updater().finish_run(run, result, now_ms());
        }));
    }

    fn download(&mut self, run: u64) {
        if self.fake {
            #[cfg(feature = "e2e")]
            crate::e2e::note("update-download", serde_json::json!(true));
            return;
        }
        let (Some(app), Some(package)) = (self.app.clone(), self.found.clone()) else { return };
        self.task = Some(tauri::async_runtime::spawn(async move {
            let result = run_download(&app, run, &package).await;
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || handle.state::<crate::state::AppState>().updater().finish_run(run, result, now_ms()));
        }));
    }

    fn cancel(&mut self) {
        if let Some(task) = self.task.take() {
            task.abort();
        }
        self.ready = None;
    }

    fn install(&mut self) -> Result<(), Failure> {
        if self.fake {
            #[cfg(feature = "e2e")]
            crate::e2e::note("update-install", serde_json::json!(true));
            return Ok(());
        }
        let installer = self.ready.as_ref().ok_or_else(|| Failure::Install("no update downloaded".into()))?;
        std::process::Command::new(installer).args(["/P", "/R", "/UPDATE"]).spawn().map_err(|e| Failure::Install(e.to_string()))?;
        if let Some(app) = &self.app {
            app.cleanup_before_exit();
        }
        std::process::exit(0);
    }
}

#[allow(deprecated)]
pub(super) fn client() -> Result<reqwest::Client, Failure> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    Ok(reqwest::Client::builder().user_agent("Guppy").build()?)
}

async fn run_check(app: &tauri::AppHandle, run: u64) -> Result<Vec<Event>, Failure> {
    let (url, check_timeout) = {
        let state = app.state::<crate::state::AppState>();
        let updater = state.updater();
        (updater.feed_url().unwrap_or(LATEST_RELEASE).to_string(), updater.timeouts().0)
    };
    let response = client()?.get(url).header("Accept", "application/vnd.github+json").timeout(check_timeout).send().await?;
    if !response.status().is_success() {
        return Err(Failure::NoRelease);
    }
    let release: Release = serde_json::from_slice(&response.bytes().await?).map_err(|_| Failure::Interrupted)?;
    let package = release.newer_than(&app.package_info().version.to_string());
    let state = app.state::<crate::state::AppState>();
    let mut updater = state.updater();
    if !updater.is_current(run) {
        return Ok(Vec::new());
    }
    updater.feed.found = package;
    Ok(vec![match &updater.feed.found {
        Some(package) => Event::Available(Some(package.version.clone())),
        None => Event::NotAvailable,
    }])
}

async fn run_download(app: &tauri::AppHandle, run: u64, package: &Package) -> Result<Vec<Event>, Failure> {
    let timeout: Duration = app.state::<crate::state::AppState>().updater().timeouts().1;
    let mut response = client()?.get(&package.url).timeout(timeout).send().await?;
    if !response.status().is_success() {
        return Err(Failure::Server);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() as u64 > package.size {
            return Err(Failure::Signature);
        }
        let percent = bytes.len() as f64 * 100.0 / package.size as f64;
        app.state::<crate::state::AppState>().updater().event_of(run, Event::Progress(percent));
    }
    if bytes.len() as u64 != package.size {
        return Err(Failure::Interrupted);
    }
    let sum: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    if sum != package.sha256 {
        return Err(Failure::Signature);
    }
    let folder = std::env::temp_dir().join("guppy-update");
    let installer = folder.join(INSTALLER);
    std::fs::create_dir_all(&folder).and_then(|()| std::fs::write(&installer, &bytes)).map_err(|e| Failure::Install(e.to_string()))?;
    let state = app.state::<crate::state::AppState>();
    let mut updater = state.updater();
    if updater.is_current(run) {
        updater.feed.ready = Some(installer);
    }
    Ok(vec![Event::Downloaded(Some(package.version.clone()))])
}
