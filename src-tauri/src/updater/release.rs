// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use super::config::valid_feed_url;
use serde::Deserialize;

pub const LATEST_RELEASE: &str = "https://api.github.com/repos/MaitrePoisson/Guppy/releases/latest";
pub const INSTALLER: &str = "GuppySetup.exe";
pub const MAX_PACKAGE: u64 = 100 * 1024 * 1024;

#[derive(Deserialize)]
pub struct Release {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    digest: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Package {
    pub version: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
}

fn numbers(version: &str) -> Option<[u64; 3]> {
    let mut parts = version.split('.').map(|p| p.parse::<u64>().ok().filter(|_| p.bytes().all(|b| b.is_ascii_digit())));
    let numbers = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(numbers)
}

impl Release {
    pub fn newer_than(&self, current: &str) -> Option<Package> {
        let version = self.tag_name.strip_prefix('v').unwrap_or(&self.tag_name);
        if self.draft || self.prerelease || numbers(version)? <= numbers(current)? {
            return None;
        }
        let asset = self.assets.iter().find(|a| a.name == INSTALLER)?;
        let sha256 = asset.digest.as_deref()?.strip_prefix("sha256:")?.to_ascii_lowercase();
        if sha256.len() != 64 || !sha256.bytes().all(|b| b.is_ascii_hexdigit()) || asset.size == 0 || asset.size > MAX_PACKAGE {
            return None;
        }
        let url = valid_feed_url(&asset.browser_download_url)?;
        Some(Package { version: version.to_string(), url, size: asset.size, sha256 })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SUM: &str = "392273efe9f0892f0b8ab33ef9c06bff5e1c2a72df5d9bc1293bea575356d034";

    fn release(tag: &str, name: &str, digest: &str, url: &str) -> Release {
        serde_json::from_value(serde_json::json!({ "tag_name": tag, "assets": [{ "name": name, "browser_download_url": url, "size": 10, "digest": digest }] })).unwrap()
    }

    fn good(tag: &str) -> Release {
        release(tag, INSTALLER, &format!("sha256:{SUM}"), "https://github.com/x/GuppySetup.exe")
    }

    #[test]
    fn only_a_higher_version_is_offered_and_numbers_are_compared() {
        assert_eq!(good("v1.100.0").newer_than("1.16.0").map(|p| p.version), Some("1.100.0".into()));
        for tag in ["v1.9.0", "v1.16.0", "v1.16", "nightly", "v1.17.0-beta"] {
            assert_eq!(good(tag).newer_than("1.16.0"), None, "{tag}");
        }
    }

    #[test]
    fn a_release_without_a_checked_https_installer_is_not_offered() {
        let digest = format!("sha256:{SUM}");
        for bad in [
            release("v2.0.0", "other.exe", &digest, "https://github.com/x"),
            release("v2.0.0", INSTALLER, "md5:abc", "https://github.com/x"),
            release("v2.0.0", INSTALLER, "sha256:abc", "https://github.com/x"),
            release("v2.0.0", INSTALLER, &digest, "http://example.org/x"),
        ] {
            assert_eq!(bad.newer_than("1.0.0"), None);
        }
    }
}
