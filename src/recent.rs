//! Recent-projects persistence: `recent_projects.json` next to `prefs.json`.
//!
//! Pure file IO — this module never touches `AppInner` or the application mutex, so it can be
//! called from any command (including while the state lock is held). All failures are swallowed:
//! a broken/unreadable file simply yields an empty list.

use crate::model::RecentProject;
use std::path::Path;

/// Maximum number of remembered projects.
pub const MAX_RECENT: usize = 10;
const FILE: &str = "recent_projects.json";

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
struct RecentItem {
    #[serde(default)]
    path: String,
    #[serde(default)]
    opened_at: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
struct RecentFile {
    #[serde(default)]
    items: Vec<RecentItem>,
}

/// Normalised lookup key: Windows paths are case-insensitive and accept both separators.
fn norm_key(path: &str) -> String {
    path.trim().replace('/', "\\").to_lowercase()
}

fn now_minute() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M").to_string()
}

/// Display name of a project path: file name without a trailing `.stproj` (case-insensitive).
pub fn file_stem(path: &str) -> String {
    let p = path.trim();
    let base = p.rsplit(|c| c == '\\' || c == '/').next().unwrap_or("").trim();
    let lower = base.to_lowercase();
    let stem = if lower.ends_with(".stproj") { &base[..base.len() - 7] } else { base };
    stem.trim().to_string()
}

/// Read the stored items; any IO / JSON problem yields an empty list.
fn load(dir: &Path) -> Vec<RecentItem> {
    let path = dir.join(FILE);
    let txt = match std::fs::read_to_string(&path) {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };
    let file: RecentFile = match serde_json::from_str(&txt) {
        Ok(f) => f,
        Err(_) => return Vec::new(),
    };
    let mut items: Vec<RecentItem> = file.items.into_iter().filter(|it| !it.path.trim().is_empty()).collect();
    items.truncate(MAX_RECENT);
    items
}

fn save(dir: &Path, items: &[RecentItem]) -> std::io::Result<()> {
    let file = RecentFile { items: items.to_vec() };
    let s = serde_json::to_string(&file).unwrap_or_else(|_| "{\"items\":[]}".to_string());
    crate::prefs::atomic_write(&dir.join(FILE), &s)
}

/// Public list of recent projects (newest first) with live `exists` / derived `name`.
pub fn list(dir: &Path) -> Vec<RecentProject> {
    load(dir)
        .into_iter()
        .map(|it| RecentProject {
            name: file_stem(&it.path),
            exists: Path::new(&it.path).exists(),
            path: it.path,
            opened_at: it.opened_at,
        })
        .collect()
}

/// Record `path` as the most recent project. Returns `false` when nothing was stored.
pub fn record(dir: &Path, path: &str) -> bool {
    let p = path.trim();
    if p.is_empty() {
        return false;
    }
    let key = norm_key(p);
    let mut items = load(dir);
    items.retain(|it| norm_key(&it.path) != key);
    items.insert(0, RecentItem { path: p.to_string(), opened_at: now_minute() });
    items.truncate(MAX_RECENT);
    save(dir, &items).is_ok()
}

/// Remove every entry matching `path` (idempotent). Returns the updated list.
pub fn remove(dir: &Path, path: &str) -> Vec<RecentProject> {
    let key = norm_key(path);
    let mut items = load(dir);
    let before = items.len();
    items.retain(|it| norm_key(&it.path) != key);
    if items.len() != before {
        let _ = save(dir, &items);
    }
    list(dir)
}

/// Forget the whole list. Returns an empty list.
pub fn clear(dir: &Path) -> Vec<RecentProject> {
    let _ = save(dir, &[]);
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("shutong_recent_test_{}_{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).expect("create temp dir");
        d
    }

    #[test]
    fn record_inserts_newest_first_and_caps_at_10() {
        let d = tmpdir("cap");
        for i in 0..12 {
            assert!(record(&d, &format!("C:\\x\\p{}.stproj", i)));
        }
        let l = list(&d);
        assert_eq!(l.len(), MAX_RECENT);
        assert_eq!(l[0].path, "C:\\x\\p11.stproj");
        assert!(l.iter().all(|r| r.path != "C:\\x\\p0.stproj" && r.path != "C:\\x\\p1.stproj"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn record_dedupes_case_and_separator() {
        let d = tmpdir("dedupe");
        record(&d, "C:/x/A.stproj");
        record(&d, "c:\\X\\a.stproj");
        let l = list(&d);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].path, "c:\\X\\a.stproj");
        assert!(!l[0].opened_at.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn name_and_exists_are_derived() {
        let d = tmpdir("derive");
        let file = d.join("demo_a.stproj");
        std::fs::write(&file, "{}").unwrap();
        record(&d, &file.to_string_lossy());
        let l = list(&d);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].name, "demo_a");
        assert!(l[0].exists);
        std::fs::remove_file(&file).unwrap();
        let l = list(&d);
        assert!(!l[0].exists);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn corrupt_file_returns_empty() {
        let d = tmpdir("corrupt");
        std::fs::write(d.join(FILE), "{bad json").unwrap();
        assert!(list(&d).is_empty());
        // recording over a broken file must still work
        assert!(record(&d, "C:\\x\\ok.stproj"));
        assert_eq!(list(&d).len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn remove_and_clear_persist() {
        let d = tmpdir("remove");
        record(&d, "C:\\x\\a.stproj");
        record(&d, "C:\\x\\b.stproj");
        let l = remove(&d, "C:\\x\\a.stproj");
        assert_eq!(l.len(), 1);
        assert_eq!(list(&d).len(), 1);
        assert!(clear(&d).is_empty());
        assert!(list(&d).is_empty());
        let txt = std::fs::read_to_string(d.join(FILE)).unwrap();
        assert!(txt.contains("\"items\":[]"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn remove_unknown_is_noop() {
        let d = tmpdir("noop");
        record(&d, "C:\\x\\a.stproj");
        let l = remove(&d, "C:\\x\\nope.stproj");
        assert_eq!(l.len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn missing_fields_default() {
        let d = tmpdir("missing");
        std::fs::write(d.join(FILE), "{\"items\":[{\"path\":\"C:\\\\a\\\\b.stproj\"}]}").unwrap();
        let l = list(&d);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].opened_at, "");
        assert_eq!(l[0].name, "b");
        let _ = std::fs::remove_dir_all(&d);
    }
}
