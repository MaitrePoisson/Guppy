// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::machine::{Event, Feed};
use super::now_ms;
use tauri::Manager;

pub struct AppFeed {
    pub(super) app: Option<tauri::AppHandle>,
    pub(super) fake: bool,
    ready: Option<(tauri_plugin_updater::Update, Vec<u8>)>,
}

impl AppFeed {
    pub fn new() -> Self {
        Self { app: None, fake: false, ready: None }
    }
}

pub fn fake_requested() -> bool {
    cfg!(feature = "e2e") && std::env::var("GUPPY_TEST_UPDATER").is_ok_and(|v| v == "fake")
}

impl Feed for AppFeed {
    fn check(&mut self) -> Result<Vec<Event>, String> {
        if let (false, Some(app)) = (self.fake, self.app.clone()) {
            tauri::async_runtime::spawn(async move {
                let result = run_check(&app).await;
                app.state::<crate::state::AppState>().updater().finish_check(result, now_ms());
            });
        }
        Ok(Vec::new())
    }

    fn deferred(&self) -> bool {
        !self.fake && self.app.is_some()
    }

    fn install(&mut self) -> Result<(), String> {
        if self.fake {
            #[cfg(feature = "e2e")]
            crate::e2e::note("update-install", serde_json::json!(true));
            return Ok(());
        }
        let (update, bytes) = self.ready.take().ok_or("no update downloaded")?;
        update.install(bytes).map_err(|e| e.to_string())?;
        if let Some(app) = &self.app {
            app.restart();
        }
        Ok(())
    }
}

fn report(app: &tauri::AppHandle, event: Event) {
    app.state::<crate::state::AppState>().updater().event(event, now_ms());
}

async fn run_check(app: &tauri::AppHandle) -> Result<Vec<Event>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let url = app.state::<crate::state::AppState>().updater().feed_url().map(str::to_string);
    let mut builder = app.updater_builder();
    if let Some(url) = url {
        builder = builder.endpoints(vec![url.parse().map_err(|e: url::ParseError| e.to_string())?]).map_err(|e| e.to_string())?;
    }
    let Some(update) = builder.build().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())? else {
        return Ok(vec![Event::NotAvailable]);
    };
    let version = update.version.clone();
    report(app, Event::Available(Some(version.clone())));
    let mut received = 0u64;
    let bytes = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                if let Some(total) = total.filter(|t| *t > 0) {
                    report(app, Event::Progress(received as f64 * 100.0 / total as f64));
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    app.state::<crate::state::AppState>().updater().feed.ready = Some((update, bytes));
    Ok(vec![Event::Downloaded(Some(version))])
}
