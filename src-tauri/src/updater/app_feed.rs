// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::failure::Failure;
use super::machine::Feed;
use super::model::Event;
use super::now_ms;
use tauri::Manager;

pub struct AppFeed {
    pub(super) app: Option<tauri::AppHandle>,
    pub(super) fake: bool,
    ready: Option<(tauri_plugin_updater::Update, Vec<u8>)>,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
}

impl AppFeed {
    pub fn new() -> Self {
        Self { app: None, fake: false, ready: None, task: None }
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
        let (update, bytes) = self.ready.as_ref().ok_or_else(|| Failure::Install("no update downloaded".into()))?;
        update.install(bytes).map_err(|e| Failure::Install(e.to_string()))?;
        if let Some(app) = &self.app {
            app.restart();
        }
        Ok(())
    }
}

fn report(app: &tauri::AppHandle, run: u64, event: Event) {
    app.state::<crate::state::AppState>().updater().event_of(run, event);
}

async fn run_check(app: &tauri::AppHandle, run: u64) -> Result<Vec<Event>, Failure> {
    use tauri_plugin_updater::UpdaterExt;
    let (url, (check_timeout, download_timeout)) = {
        let state = app.state::<crate::state::AppState>();
        let updater = state.updater();
        (updater.feed_url().map(str::to_string), updater.timeouts())
    };
    let mut builder = app.updater_builder().timeout(check_timeout);
    if let Some(url) = url {
        builder = builder.endpoints(vec![url.parse().map_err(|e: url::ParseError| Failure::Other(e.to_string()))?])?;
    }
    let Some(mut update) = builder.build()?.check().await? else {
        return Ok(vec![Event::NotAvailable]);
    };
    update.timeout = Some(download_timeout);
    let version = update.version.clone();
    report(app, run, Event::Available(Some(version.clone())));
    let mut received = 0u64;
    let bytes = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                if let Some(total) = total.filter(|t| *t > 0) {
                    report(app, run, Event::Progress(received as f64 * 100.0 / total as f64));
                }
            },
            || {},
        )
        .await?;
    let state = app.state::<crate::state::AppState>();
    let mut updater = state.updater();
    if updater.is_current(run) {
        updater.feed.ready = Some((update, bytes));
    }
    Ok(vec![Event::Downloaded(Some(version))])
}
