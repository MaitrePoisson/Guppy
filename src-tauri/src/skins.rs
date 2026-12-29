// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.

use crate::storage::JsonStore;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;

pub const MAX_THEMES: usize = 30;
pub const MAX_IMAGE: usize = 2 * 1024 * 1024;
const MAX_FILE: u64 = 3 * 1024 * 1024;
const MAX_NAME: usize = 40;
const FORMAT: u32 = 1;
const RASTER: [&str; 3] = ["data:image/jpeg;base64,", "data:image/png;base64,", "data:image/webp;base64,"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Skin {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub mode: String,
    pub accent: String,
    pub veil: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    #[serde(default)]
    pub builtin: bool,
}

#[derive(Default, Serialize, Deserialize)]
struct Stored {
    #[serde(default)]
    active: Option<String>,
    #[serde(default)]
    themes: Vec<Skin>,
}

fn scene(sky: &str, sun: &str, hills: [&str; 3]) -> String {
    let wave = |y: i32, fill: &str| format!("<path d='M0 {y}C200 {up} 380 {down} 620 {y}S1000 {high} 1200 {y}V760H0Z' fill='{fill}'/>", up = y - 70, down = y + 60, high = y - 60);
    let svg = format!("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 760' width='1200' height='760'><path d='M0 0H1200V760H0Z' fill='{sky}'/><circle cx='930' cy='170' r='80' fill='{sun}'/>{}{}{}</svg>", wave(430, hills[0]), wave(530, hills[1]), wave(640, hills[2]));
    format!("data:image/svg+xml;base64,{}", base64::engine::general_purpose::STANDARD.encode(svg))
}

pub fn builtins() -> Vec<Skin> {
    let make = |id: &str, mode: &str, accent: &str, veil: u8, image: String| Skin { id: format!("builtin-{id}"), name: id.into(), mode: mode.into(), accent: accent.into(), veil, image: Some(image), builtin: true };
    vec![
        make("ocean", "dark", "#2bb3bb", 45, scene("#0b2742", "#ffe3a3", ["#10466b", "#146a86", "#1c8f95"])),
        make("dunes", "light", "#a94f2c", 55, scene("#f7c59f", "#fff0d9", ["#e8925f", "#c96a43", "#8f4632"])),
        make("forest", "dark", "#6fbf8b", 40, scene("#13261f", "#e9f0c9", ["#1f4535", "#2d6049", "#3b7a5a"])),
        make("dusk", "dark", "#ff8d6b", 40, scene("#3b1d5a", "#ffc15e", ["#8a2f6b", "#c24b68", "#2a1240"])),
    ]
}

fn is_color(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn is_picture(value: &str) -> bool {
    value.len() <= MAX_IMAGE && RASTER.iter().any(|p| value.strip_prefix(p).is_some_and(|data| !data.is_empty() && data.chars().all(|c| c.is_ascii_alphanumeric() || "+/=".contains(c))))
}

fn checked(mut skin: Skin) -> Option<Skin> {
    skin.name = skin.name.trim().chars().take(MAX_NAME).collect();
    skin.builtin = false;
    let valid = !skin.name.is_empty()
        && matches!(skin.mode.as_str(), "light" | "dark")
        && is_color(&skin.accent)
        && (20..=95).contains(&skin.veil)
        && skin.image.as_deref().is_none_or(is_picture);
    valid.then_some(skin)
}

pub struct Skins {
    store: JsonStore,
}

impl Skins {
    pub fn new(store: JsonStore) -> Self {
        Self { store }
    }

    fn stored(&self) -> Stored {
        serde_json::from_value(self.store.read()).unwrap_or_default()
    }

    fn change<R>(&self, change: impl FnOnce(&mut Stored) -> Option<R>) -> Option<R> {
        self.store
            .update(|raw| {
                let mut stored: Stored = serde_json::from_value(raw).unwrap_or_default();
                let done = change(&mut stored);
                (done.is_some().then(|| serde_json::to_value(&stored).unwrap_or_default()), done)
            })
            .ok()
            .flatten()
    }

    pub fn list(&self) -> Value {
        let stored = self.stored();
        let themes: Vec<Skin> = builtins().into_iter().chain(stored.themes).collect();
        json!({"active": stored.active, "themes": themes})
    }

    pub fn find(&self, id: &str) -> Option<Skin> {
        builtins().into_iter().chain(self.stored().themes).find(|s| s.id == id)
    }

    pub fn active(&self) -> Option<Skin> {
        self.stored().active.and_then(|id| self.find(&id))
    }

    pub fn save(&self, skin: Skin) -> Option<Skin> {
        let mut skin = checked(skin)?;
        self.change(|stored| {
            match stored.themes.iter().position(|s| s.id == skin.id) {
                Some(at) => stored.themes[at] = skin.clone(),
                None if stored.themes.len() < MAX_THEMES => {
                    skin.id = uuid::Uuid::new_v4().to_string();
                    stored.themes.push(skin.clone());
                }
                None => return None,
            }
            Some(skin.clone())
        })
    }

    pub fn remove(&self, id: &str) -> bool {
        self.change(|stored| {
            let before = stored.themes.len();
            stored.themes.retain(|s| s.id != id);
            if stored.active.as_deref() == Some(id) {
                stored.active = None;
            }
            (stored.themes.len() != before).then_some(())
        })
        .is_some()
    }

    pub fn apply(&self, id: Option<&str>) -> Option<Option<Skin>> {
        let skin = match id {
            Some(id) => Some(self.find(id)?),
            None => None,
        };
        self.change(|stored| {
            stored.active = id.map(String::from);
            Some(())
        })?;
        Some(skin)
    }

    pub fn import_file(&self, path: &Path) -> Value {
        let skin = std::fs::metadata(path)
            .ok()
            .filter(|m| m.len() <= MAX_FILE)
            .and_then(|_| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .filter(|file| file["guppyTheme"] == json!(FORMAT))
            .and_then(|file| serde_json::from_value::<Skin>(file).ok());
        match skin.and_then(|s| self.save(Skin { id: String::new(), ..s })) {
            Some(saved) => json!({"status": "ok", "id": saved.id}),
            None => json!({"status": "invalid"}),
        }
    }

    pub fn export_file(&self, id: &str, path: &Path) -> Value {
        let Some(skin) = self.find(id).filter(|s| !s.builtin) else { return json!({"status": "error"}) };
        let file = json!({"guppyTheme": FORMAT, "name": skin.name, "mode": skin.mode, "accent": skin.accent, "veil": skin.veil, "image": skin.image});
        match std::fs::write(path, file.to_string()) {
            Ok(()) => json!({"status": "ok"}),
            Err(_) => json!({"status": "error"}),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::testutil::tmp;

    fn mine(name: &str) -> Skin {
        Skin { id: String::new(), name: name.into(), mode: "light".into(), accent: "#123abc".into(), veil: 60, image: Some("data:image/png;base64,iVBOR".into()), builtin: false }
    }

    fn make() -> Skins {
        Skins::new(JsonStore::ephemeral(json!({})))
    }

    #[test]
    fn a_theme_is_only_colors_and_a_raster_picture() {
        let skins = make();
        for bad in [
            Skin { accent: "red;}body{".into(), ..mine("a") },
            Skin { mode: "blue".into(), ..mine("a") },
            Skin { veil: 5, ..mine("a") },
            Skin { image: Some("data:image/svg+xml;base64,AAAA".into()), ..mine("a") },
            Skin { image: Some("https://a.example/x.png".into()), ..mine("a") },
            Skin { image: Some("data:image/png;base64,AA\")".into()), ..mine("a") },
            mine("   "),
        ] {
            assert!(skins.save(bad).is_none());
        }
        assert!(skins.save(mine("ok")).is_some());
    }

    #[test]
    fn applying_editing_and_removing_keep_the_active_theme_coherent() {
        let skins = make();
        let saved = skins.save(mine("First")).unwrap();
        assert_eq!(skins.apply(Some(&saved.id)).unwrap().unwrap().name, "First");
        assert_eq!(skins.save(Skin { name: "Renamed".into(), ..saved.clone() }).unwrap().id, saved.id);
        assert_eq!(skins.active().unwrap().name, "Renamed");
        assert!(skins.apply(Some("unknown")).is_none());
        assert!(skins.remove(&saved.id));
        assert!(skins.active().is_none());
        assert!(!skins.remove("builtin-ocean"));
        assert_eq!(skins.apply(Some("builtin-ocean")).unwrap().unwrap().mode, "dark");
    }

    #[test]
    fn a_theme_travels_through_a_file_and_foreign_files_are_refused() {
        let dir = tmp();
        let file = dir.join("a.guppytheme");
        let skins = make();
        let saved = skins.save(mine("Shared")).unwrap();
        assert_eq!(skins.export_file(&saved.id, &file), json!({"status": "ok"}));
        let other = make();
        assert_eq!(other.import_file(&file)["status"], "ok");
        assert_eq!(other.list()["themes"].as_array().unwrap().last().unwrap()["name"], "Shared");
        std::fs::write(&file, r##"{"name":"x","mode":"light","accent":"#000000","veil":50}"##).unwrap();
        assert_eq!(other.import_file(&file)["status"], "invalid");
    }
}
