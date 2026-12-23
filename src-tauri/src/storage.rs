// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
use serde_json::Value;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub struct JsonStore {
    file: PathBuf,
    memory: Option<Mutex<Value>>,
    defaults: Value,
    lock: Mutex<()>,
}

fn same_kind(a: &Value, b: &Value) -> bool {
    std::mem::discriminant(a) == std::mem::discriminant(b)
}

impl JsonStore {
    pub fn new(file: impl Into<PathBuf>, defaults: Value) -> Self {
        Self {
            file: file.into(),
            memory: None,
            defaults,
            lock: Mutex::new(()),
        }
    }

    pub fn ephemeral(defaults: Value) -> Self {
        Self {
            file: PathBuf::new(),
            memory: Some(Mutex::new(defaults.clone())),
            defaults,
            lock: Mutex::new(()),
        }
    }

    fn read_locked(&self) -> Value {
        if let Some(memory) = &self.memory {
            return memory.lock().unwrap_or_else(|e| e.into_inner()).clone();
        }
        let Ok(raw) = fs::read_to_string(&self.file) else {
            return self.defaults.clone();
        };
        match serde_json::from_str::<Value>(&raw) {
            Ok(value) if same_kind(&value, &self.defaults) => value,
            Ok(_) => self.defaults.clone(),
            Err(_) => {
                let mut backup = self.file.clone().into_os_string();
                backup.push(".bak");
                let _ = fs::copy(&self.file, backup);
                self.defaults.clone()
            }
        }
    }

    fn write_locked(&self, data: &Value) -> io::Result<()> {
        if let Some(memory) = &self.memory {
            *memory.lock().unwrap_or_else(|e| e.into_inner()) = data.clone();
            return Ok(());
        }
        if let Some(dir) = self.file.parent() {
            fs::create_dir_all(dir)?;
        }
        let mut tmp = self.file.clone().into_os_string();
        tmp.push(".tmp");
        let tmp = PathBuf::from(tmp);
        let text = serde_json::to_string_pretty(data).map_err(io::Error::other)?;
        fs::write(&tmp, text)?;
        fs::rename(&tmp, &self.file).inspect_err(|_| {
            let _ = fs::remove_file(&tmp);
        })
    }

    pub fn read(&self) -> Value {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        self.read_locked()
    }

    pub fn write(&self, data: &Value) -> io::Result<()> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        self.write_locked(data)
    }

    pub fn update<R>(&self, change: impl FnOnce(Value) -> (Option<Value>, R)) -> io::Result<R> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let (next, result) = change(self.read_locked());
        if let Some(next) = next {
            self.write_locked(&next)?;
        }
        Ok(result)
    }
}

const LEGACY_FILES: [&str; 5] = [
    "bookmarks.json",
    "history.json",
    "settings.json",
    "downloads.json",
    "session.json",
];

pub fn migrate_legacy(legacy: &Path, dest: &Path) -> io::Result<Vec<&'static str>> {
    let mut copied = Vec::new();
    if !legacy.is_dir() {
        return Ok(copied);
    }
    fs::create_dir_all(dest)?;
    for name in LEGACY_FILES {
        let (from, to) = (legacy.join(name), dest.join(name));
        if from.is_file() && !to.exists() {
            fs::copy(&from, &to)?;
            copied.push(name);
        }
    }
    Ok(copied)
}

#[cfg(test)]
pub mod testutil {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    pub fn tmp() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "guppy-test-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
}

#[cfg(test)]
mod tests {
    use super::testutil::tmp;
    use super::*;
    use serde_json::json;
    use std::sync::Arc;

    fn fixture() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/profile-1.2.0")
    }

    #[test]
    fn an_ephemeral_store_keeps_values_in_memory_and_never_touches_the_disk() {
        let dir = tmp();
        let store = JsonStore::ephemeral(json!({"x": 1}));
        assert_eq!(store.read(), json!({"x": 1}));
        store.write(&json!({"x": 2})).unwrap();
        assert_eq!(store.read(), json!({"x": 2}));
        assert_eq!(store.update(|v| (Some(json!({"x": v["x"].as_i64().unwrap() + 1})), ())).map(|_| store.read()).unwrap(), json!({"x": 3}));
        assert_eq!(JsonStore::ephemeral(json!({"x": 1})).read(), json!({"x": 1}), "two stores share nothing");
        assert_eq!(std::fs::read_dir(dir).unwrap().count(), 0);
    }

    #[test]
    fn missing_file_gives_an_independent_default() {
        let store = JsonStore::new(tmp().join("a.json"), json!({"x": 1}));
        assert_eq!(store.read(), json!({"x": 1}));
        store.write(&json!({"x": 2})).unwrap();
        assert_eq!(store.read(), json!({"x": 2}));
        let other = JsonStore::new(tmp().join("b.json"), json!({"x": 1}));
        assert_eq!(other.read(), json!({"x": 1}));
    }

    #[test]
    fn write_then_read_back_without_tmp_leftover_and_creates_the_folder() {
        let dir = tmp();
        let store = JsonStore::new(dir.join("sub").join("a.json"), json!([]));
        store.write(&json!([{"a": 1}])).unwrap();
        assert_eq!(store.read(), json!([{"a": 1}]));
        let names: Vec<_> = fs::read_dir(dir.join("sub"))
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(names, vec!["a.json"]);
    }

    #[test]
    fn corrupt_file_gives_the_default_and_a_bak_copy() {
        let file = tmp().join("a.json");
        fs::write(&file, "{not json").unwrap();
        let store = JsonStore::new(&file, json!({"ok": true}));
        assert_eq!(store.read(), json!({"ok": true}));
        let backup = PathBuf::from(format!("{}.bak", file.display()));
        assert_eq!(fs::read_to_string(backup).unwrap(), "{not json");
    }

    #[test]
    fn null_wrong_type_and_empty_file_give_the_default() {
        let file = tmp().join("a.json");
        let store = JsonStore::new(&file, json!([]));
        for text in ["null", "{\"a\":1}", "42", "\"x\"", ""] {
            fs::write(&file, text).unwrap();
            assert_eq!(store.read(), json!([]), "{text}");
        }
        fs::write(&file, "[1]").unwrap();
        assert_eq!(store.read(), json!([1]));
    }

    #[test]
    fn unreadable_path_gives_the_default() {
        let dir = tmp();
        let store = JsonStore::new(&dir, json!({"d": 1}));
        assert_eq!(store.read(), json!({"d": 1}));
        assert!(store.write(&json!({})).is_err());
    }

    #[test]
    fn update_is_atomic_across_threads() {
        let store = Arc::new(JsonStore::new(tmp().join("n.json"), json!({"n": 0})));
        let threads: Vec<_> = (0..8)
            .map(|_| {
                let store = Arc::clone(&store);
                std::thread::spawn(move || {
                    for _ in 0..20 {
                        store
                            .update(|v| {
                                let n = v["n"].as_i64().unwrap();
                                (Some(json!({"n": n + 1})), ())
                            })
                            .unwrap();
                    }
                })
            })
            .collect();
        for t in threads {
            t.join().unwrap();
        }
        assert_eq!(store.read(), json!({"n": 160}));
    }

    #[test]
    fn update_without_a_change_writes_nothing() {
        let file = tmp().join("a.json");
        let store = JsonStore::new(&file, json!([]));
        assert_eq!(store.update(|_| (None, 7)).unwrap(), 7);
        assert!(!file.exists());
    }

    #[test]
    fn migration_copies_the_1_2_0_profile_without_overwriting() {
        let dest = tmp().join("new");
        let copied = migrate_legacy(&fixture(), &dest).unwrap();
        assert_eq!(copied, LEGACY_FILES.to_vec());
        for name in LEGACY_FILES {
            assert_eq!(fs::read(fixture().join(name)).unwrap(), fs::read(dest.join(name)).unwrap(), "{name}");
        }
        fs::write(dest.join("settings.json"), "{\"language\":\"en\"}").unwrap();
        fs::remove_file(dest.join("history.json")).unwrap();
        assert_eq!(migrate_legacy(&fixture(), &dest).unwrap(), vec!["history.json"]);
        assert_eq!(fs::read_to_string(dest.join("settings.json")).unwrap(), "{\"language\":\"en\"}");
    }

    #[test]
    fn migration_without_a_legacy_folder_does_nothing() {
        let dest = tmp().join("new");
        assert!(migrate_legacy(&tmp().join("absent"), &dest).unwrap().is_empty());
        assert!(!dest.exists());
    }
}
