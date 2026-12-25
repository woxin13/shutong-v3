//! Preferences persistence under `%APPDATA%/数统/v3` (overridable via SHUTONG_PREFS_DIR).

use crate::model::{CustomAlgo, CustomMetric, Settings};
use std::path::{Path, PathBuf};

pub fn prefs_dir() -> PathBuf {
    if let Ok(d) = std::env::var("SHUTONG_PREFS_DIR") {
        if !d.trim().is_empty() {
            return PathBuf::from(d);
        }
    }
    let base = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(base).join("数统").join("v3")
}

pub(crate) fn atomic_write(path: &Path, data: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, data)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

pub fn load_settings(dir: &Path) -> Settings {
    let path = dir.join("prefs.json");
    match std::fs::read_to_string(&path) {
        Ok(s) => serde_json::from_str::<Settings>(&s).unwrap_or_default(),
        Err(_) => Settings::default(),
    }
}

pub fn save_settings(dir: &Path, s: &Settings) -> std::io::Result<()> {
    let path = dir.join("prefs.json");
    let data = serde_json::to_string_pretty(s).unwrap_or_else(|_| "{}".into());
    atomic_write(&path, &data)
}

pub fn load_custom_metrics(dir: &Path) -> Vec<CustomMetric> {
    let path = dir.join("custom_metrics.json");
    match std::fs::read_to_string(&path) {
        Ok(s) => serde_json::from_str::<Vec<CustomMetric>>(&s).unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

pub fn save_custom_metrics(dir: &Path, list: &[CustomMetric]) -> std::io::Result<()> {
    let path = dir.join("custom_metrics.json");
    let data = serde_json::to_string_pretty(list).unwrap_or_else(|_| "[]".into());
    atomic_write(&path, &data)
}

pub fn load_custom_algos(dir: &Path) -> Vec<CustomAlgo> {
    let path = dir.join("custom_algorithms.json");
    match std::fs::read_to_string(&path) {
        Ok(s) => serde_json::from_str::<Vec<CustomAlgo>>(&s).unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

pub fn save_custom_algos(dir: &Path, list: &[CustomAlgo]) -> std::io::Result<()> {
    let path = dir.join("custom_algorithms.json");
    let data = serde_json::to_string_pretty(list).unwrap_or_else(|_| "[]".into());
    atomic_write(&path, &data)
}
