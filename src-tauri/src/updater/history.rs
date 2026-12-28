// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::app_feed::client;
use super::config::CHECK_TIMEOUT_MS;
use serde::{Deserialize, Serialize};
use std::time::Duration;

const RELEASES: &str = "https://api.github.com/repos/MaitrePoisson/Guppy/releases?per_page=100";

#[derive(Deserialize)]
struct Published {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    body: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct PastRelease {
    pub version: String,
    pub date: String,
    pub notes: String,
    pub translated: bool,
    pub installed: bool,
}

fn section(body: &str, title: &str) -> Option<String> {
    let mut lines = body.lines();
    lines.find(|line| line.trim() == title)?;
    let kept: Vec<&str> = lines.take_while(|line| !line.starts_with("## ")).collect();
    Some(kept.join("\n").trim().to_string())
}

fn notes(body: &str, language: &str) -> (String, bool) {
    let wanted = if language == "fr" { "## Fran\u{e7}ais" } else { "## English" };
    if let Some(found) = section(body, wanted) {
        return (found, true);
    }
    let fallback = section(body, "## English").unwrap_or_else(|| {
        let kept: Vec<&str> = body
            .lines()
            .take_while(|line| line.trim() != "## SHA-256")
            .filter(|line| !["# ", "Download ", "T\u{e9}l\u{e9}chargez "].iter().any(|start| line.starts_with(start)))
            .collect();
        kept.join("\n").trim().to_string()
    });
    (fallback, language != "fr")
}

fn past(published: Vec<Published>, language: &str, current: &str) -> Vec<PastRelease> {
    published
        .into_iter()
        .filter(|release| !release.draft && !release.prerelease)
        .map(|release| {
            let (notes, translated) = notes(release.body.as_deref().unwrap_or_default(), language);
            let version = release.tag_name.strip_prefix('v').unwrap_or(&release.tag_name).to_string();
            let date = release.published_at.unwrap_or_default();
            let installed = version == current;
            PastRelease { version, date, notes, translated, installed }
        })
        .collect()
}

pub async fn history(language: &str, current: &str) -> Result<Vec<PastRelease>, String> {
    let fail = |error: reqwest::Error| error.to_string();
    let response = client()
        .map_err(|_| "no client".to_string())?
        .get(RELEASES)
        .header("Accept", "application/vnd.github+json")
        .timeout(Duration::from_millis(CHECK_TIMEOUT_MS))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(fail)?;
    let published = serde_json::from_slice(&response.bytes().await.map_err(fail)?).map_err(|error| error.to_string())?;
    Ok(past(published, language, current))
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOTH: &str = "# Guppy 2.0.0\n\nDownload `x`\n\n## English\n\n### Added\n- Tiles\n\n## Fran\u{e7}ais\n\n### Ajout\u{e9}\n- Tuiles\n\n## SHA-256\nabc";

    #[test]
    fn only_the_section_of_the_language_is_kept() {
        assert_eq!(notes(BOTH, "fr"), ("### Ajout\u{e9}\n- Tuiles".into(), true));
        assert_eq!(notes(BOTH, "en"), ("### Added\n- Tiles".into(), true));
    }

    #[test]
    fn a_release_without_french_falls_back_to_english_and_says_so() {
        let old = "# Guppy 1.0.0\n\nDownload `x` below.\n\n### Added\n- First\n\n## SHA-256\nabc";
        assert_eq!(notes(old, "fr"), ("### Added\n- First".into(), false));
        assert_eq!(notes(old, "en"), ("### Added\n- First".into(), true));
    }

    #[test]
    fn drafts_and_prereleases_are_left_out() {
        let list = serde_json::from_value(serde_json::json!([
            { "tag_name": "v2.0.0", "published_at": "2026-12-28T00:00:00Z", "body": BOTH },
            { "tag_name": "v3.0.0", "draft": true },
            { "tag_name": "v3.0.1", "prerelease": true }
        ]))
        .unwrap();
        let kept = past(list, "fr", "2.0.0");
        assert_eq!((kept.len(), kept[0].version.as_str(), kept[0].installed), (1, "2.0.0", true));
    }
}
