// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use crate::storage::JsonStore;
use base64::Engine;
use serde_json::{Map, Value};

pub const MAX_ICON_BYTES: usize = 32 * 1024;
const PREFIX: &str = "data:image/";

pub fn data_uri(bytes: &[u8]) -> Option<String> {
    let kind = match bytes {
        [0x89, b'P', b'N', b'G', ..] => "png",
        [0xff, 0xd8, ..] => "jpeg",
        [b'G', b'I', b'F', ..] => "gif",
        [0, 0, 1, 0, ..] => "x-icon",
        _ => return None,
    };
    (bytes.len() <= MAX_ICON_BYTES).then(|| format!("{PREFIX}{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

pub struct Favicons {
    store: JsonStore,
}

impl Favicons {
    pub fn new(store: JsonStore) -> Self {
        Self { store }
    }

    fn all(&self) -> Map<String, Value> {
        match self.store.read() {
            Value::Object(map) => map,
            _ => Map::new(),
        }
    }

    pub fn set(&self, icons: Vec<(String, String)>) -> usize {
        self.store
            .update(|raw| {
                let mut map = match raw {
                    Value::Object(map) => map,
                    _ => Map::new(),
                };
                let mut changed = 0;
                for (url, icon) in &icons {
                    if icon.starts_with(PREFIX) && map.get(url).and_then(Value::as_str) != Some(icon) {
                        map.insert(url.clone(), Value::String(icon.clone()));
                        changed += 1;
                    }
                }
                ((changed > 0).then_some(Value::Object(map)), changed)
            })
            .unwrap_or(0)
    }

    pub fn of(&self, url: &str) -> Option<String> {
        self.all().get(url).and_then(Value::as_str).map(String::from)
    }

    pub fn decorate(&self, nodes: &mut [Value]) {
        decorate(&self.all(), nodes);
    }
}

fn decorate(icons: &Map<String, Value>, nodes: &mut [Value]) {
    for node in nodes {
        if let Some(icon) = node["url"].as_str().and_then(|url| icons.get(url)).cloned() {
            node["icon"] = icon;
        }
        if let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) {
            decorate(icons, children);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_images_become_icons_and_they_follow_their_address_into_folders() {
        let icon = data_uri(&[0x89, b'P', b'N', b'G', 1]).unwrap();
        assert!(icon.starts_with("data:image/png;base64,"));
        assert!(data_uri(b"<svg/>").is_none());
        assert!(data_uri(&vec![0xff; MAX_ICON_BYTES + 1]).is_none());
        let favicons = Favicons::new(JsonStore::ephemeral(json!({})));
        assert_eq!(favicons.set(vec![("https://a.example/".into(), icon.clone()), ("https://b.example/".into(), "javascript:1".into())]), 1);
        let mut nodes = vec![json!({"children": [{"url": "https://a.example/"}, {"url": "https://b.example/"}]})];
        favicons.decorate(&mut nodes);
        assert_eq!(nodes[0]["children"][0]["icon"], json!(icon));
        assert!(nodes[0]["children"][1].get("icon").is_none());
    }
}
