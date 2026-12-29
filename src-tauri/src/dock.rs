// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use crate::storage::JsonStore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const MAX_SITES: usize = 8;
const MAX_TITLE: usize = 80;
const MAX_URL: usize = 2048;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Site {
    pub title: String,
    pub url: String,
}

fn checked(sites: Vec<Site>) -> Option<Vec<Site>> {
    if sites.len() > MAX_SITES {
        return None;
    }
    sites
        .into_iter()
        .map(|site| {
            let url = url::Url::parse(&site.url).ok().filter(|u| matches!(u.scheme(), "http" | "https") && site.url.len() <= MAX_URL)?;
            Some(Site { title: site.title.trim().chars().take(MAX_TITLE).collect(), url: url.into() })
        })
        .collect()
}

pub struct Dock {
    store: JsonStore,
}

impl Dock {
    pub fn new(store: JsonStore) -> Self {
        Self { store }
    }

    pub fn get(&self) -> Option<Vec<Value>> {
        let sites: Vec<Site> = serde_json::from_value(self.store.read()["sites"].clone()).ok()?;
        Some(checked(sites)?.iter().map(|s| json!({"title": s.title, "url": s.url})).collect())
    }

    pub fn set(&self, sites: Option<Vec<Site>>) -> bool {
        let sites = match sites {
            Some(list) => match checked(list) {
                Some(list) => Some(list),
                None => return false,
            },
            None => None,
        };
        self.store.update(|_| (Some(json!({"sites": sites})), ())).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn site(url: &str) -> Site {
        Site { title: " Name ".into(), url: url.into() }
    }

    #[test]
    fn the_chosen_sites_are_web_addresses_and_can_go_back_to_automatic() {
        let dock = Dock::new(JsonStore::ephemeral(json!({})));
        assert!(dock.get().is_none());
        assert!(!dock.set(Some(vec![site("javascript:alert(1)")])));
        assert!(!dock.set(Some(vec![site("https://a.example"); MAX_SITES + 1])));
        assert!(dock.set(Some(vec![site("https://a.example")])));
        assert_eq!(dock.get().unwrap(), vec![json!({"title": "Name", "url": "https://a.example/"})]);
        assert!(dock.set(Some(Vec::new())));
        assert_eq!(dock.get().unwrap().len(), 0);
        assert!(dock.set(None));
        assert!(dock.get().is_none());
    }
}
