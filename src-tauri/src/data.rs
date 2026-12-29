// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use crate::history::now_ms;
use crate::state::AppState;
use crate::webview2::{self, Data};
use tauri::{AppHandle, Emitter, Manager, Webview};

const HOUR: i64 = 3_600_000;

pub fn cutoff(period: &str, now: i64) -> Result<Option<i64>, String> {
    let span = match period {
        "hour" => HOUR,
        "day" => 24 * HOUR,
        "week" => 7 * 24 * HOUR,
        "month" => 28 * 24 * HOUR,
        "all" => return Ok(None),
        _ => return Err("unknown period".into()),
    };
    Ok(Some((now - span).max(0)))
}

pub async fn clear(app: &AppHandle, webview: &Webview, data: Data, period: &str) -> Result<(), String> {
    let now = now_ms();
    let since = cutoff(period, now)?;
    if !(data.history || data.cookies || data.cache) {
        return Err("nothing to clear".into());
    }
    webview2::clear_data(webview, data, since.map(|from| (from, now))).await?;
    if data.history {
        app.state::<AppState>().history.clear_since(since.unwrap_or(0));
        let _ = app.emit("history:changed", ());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn periods_give_the_start_of_the_range() {
        let now = 100 * 24 * HOUR;
        assert_eq!(cutoff("hour", now), Ok(Some(now - HOUR)));
        assert_eq!(cutoff("month", now), Ok(Some(now - 28 * 24 * HOUR)));
        assert_eq!(cutoff("week", HOUR), Ok(Some(0)));
        assert_eq!(cutoff("all", now), Ok(None));
        assert!(cutoff("year", now).is_err());
    }
}
