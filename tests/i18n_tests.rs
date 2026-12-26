//! D4 — i18n dictionary parity + every statically referenced key must exist (zh & en).

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read(rel: &str) -> String {
    let p = root().join(rel);
    std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("read {}: {}", p.display(), e))
}

/// Extract `'key.with.dots':` keys from a text block.
fn extract_keys(block: &str) -> BTreeSet<String> {
    let bytes: Vec<char> = block.chars().collect();
    let mut out = BTreeSet::new();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == '\'' {
            let start = i + 1;
            let mut j = start;
            while j < bytes.len() && bytes[j] != '\'' && bytes[j] != '\n' {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == '\'' {
                let key: String = bytes[start..j].iter().collect();
                // must be followed by optional spaces then ':'
                let mut k = j + 1;
                while k < bytes.len() && (bytes[k] == ' ' || bytes[k] == '\t') {
                    k += 1;
                }
                if k < bytes.len() && bytes[k] == ':' && is_key(&key) {
                    out.insert(key);
                }
                i = j + 1;
                continue;
            }
        }
        i += 1;
    }
    out
}

fn is_key(s: &str) -> bool {
    if s.is_empty() || !s.contains('.') || s.starts_with('.') || s.ends_with('.') || s.contains("..") {
        return false;
    }
    s.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_') && s.chars().next().map(|c| c.is_ascii_alphabetic()).unwrap_or(false)
}

fn dictionaries() -> (BTreeSet<String>, BTreeSet<String>) {
    let mut zh = BTreeSet::new();
    let mut en = BTreeSet::new();
    for rel in ["ui/js/i18n.js", "ui/js/i18n_xl.js", "ui/js/i18n_cdr.js"] {
        let p = root().join(rel);
        if !p.exists() { continue; } // fragment may be absent after flatten
        let src = std::fs::read_to_string(&p).unwrap();
        let zh_at = src.find("zh: {").unwrap_or(0);
        let en_at = src.find("en: {").unwrap_or(src.len());
        zh.extend(extract_keys(&src[zh_at..en_at]));
        en.extend(extract_keys(&src[en_at..]));
    }
    (zh, en)
}

fn walk_js(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).unwrap() {
        let p = e.unwrap().path();
        if p.is_dir() {
            walk_js(&p, out);
        } else if p.extension().and_then(|x| x.to_str()) == Some("js") {
            let name = p.file_name().and_then(|x| x.to_str()).unwrap_or("");
            if name != "i18n.js" && name != "preview-mock.js" {
                out.push(p);
            }
        }
    }
}

/// `t('literal.key')` occurrences in JS sources.
fn static_t_keys(src: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes: Vec<char> = src.chars().collect();
    let mut i = 0usize;
    while i + 3 < bytes.len() {
        if bytes[i] == 't' && bytes[i + 1] == '(' && bytes[i + 2] == '\'' {
            // ensure not part of a longer identifier (e.g. `alert('...')`)
            let prev_ok = i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == '_' || bytes[i - 1] == '.');
            if prev_ok {
                let start = i + 3;
                let mut j = start;
                while j < bytes.len() && bytes[j] != '\'' && bytes[j] != '\n' {
                    j += 1;
                }
                let key: String = bytes[start..j].iter().collect();
                if is_key(&key) {
                    out.push(key);
                }
                i = j + 1;
                continue;
            }
        }
        i += 1;
    }
    out
}

#[test]
fn zh_and_en_dictionaries_have_the_same_keys() {
    let (zh, en) = dictionaries();
    assert!(zh.len() > 250, "zh dict unexpectedly small: {}", zh.len());
    let only_zh: Vec<&String> = zh.difference(&en).collect();
    let only_en: Vec<&String> = en.difference(&zh).collect();
    assert!(only_zh.is_empty(), "keys only in zh: {:?}", only_zh);
    assert!(only_en.is_empty(), "keys only in en: {:?}", only_en);
}

#[test]
fn every_static_t_key_exists_in_both_languages() {
    let (zh, en) = dictionaries();
    let mut files = Vec::new();
    walk_js(&root().join("ui").join("js"), &mut files);
    files.sort();
    let mut missing: BTreeSet<String> = BTreeSet::new();
    let mut checked = 0usize;
    for f in &files {
        let src = std::fs::read_to_string(f).unwrap();
        for k in static_t_keys(&src) {
            checked += 1;
            if !zh.contains(&k) || !en.contains(&k) {
                missing.insert(format!("{} ({})", k, f.file_name().unwrap().to_string_lossy()));
            }
        }
    }
    assert!(checked > 150, "static t() scan too small: {}", checked);
    assert!(missing.is_empty(), "missing i18n keys: {:?}", missing);
}

#[test]
fn html_data_i18n_keys_exist() {
    let (zh, en) = dictionaries();
    let mut missing = Vec::new();
    for file in ["ui/index.html", "ui/preview.html"] {
        let html = read(file);
        let mut rest = html.as_str();
        while let Some(pos) = rest.find("data-i18n") {
            let after = &rest[pos + "data-i18n".len()..];
            if let Some(eq) = after.find('=') {
                let val = &after[eq + 1..];
                let val = val.trim_start();
                if let Some(stripped) = val.strip_prefix('"') {
                    if let Some(end) = stripped.find('"') {
                        let key = &stripped[..end];
                        if is_key(key) && (!zh.contains(key) || !en.contains(key)) {
                            missing.push(format!("{}: {}", file, key));
                        }
                    }
                }
            }
            rest = &after[1..];
        }
    }
    assert!(missing.is_empty(), "missing data-i18n keys: {:?}", missing);
}

/// D4 regression: every catalog source id (`chart.src.<id>`) and chart type (`chart.t.<type>`),
/// plus families / groups / modes, must be present in both dictionaries.
#[test]
fn dynamic_chart_keys_exist_in_both_languages() {
    let (zh, en) = dictionaries();
    let mut needed: Vec<String> = Vec::new();
    // must match src/chart.rs `catalog()`
    for s in ["result", "samples", "sensitivity", "convergence", "column"] {
        needed.push(format!("chart.src.{}", s));
    }
    for t in [
        "histogram", "bar", "barh", "stacked", "line", "area", "pie", "doughnut", "scatter", "bubble", "radar", "combo", "box",
        "heatmap", "waterfall", "fan", "tornado", "convergence", "cdf",
    ] {
        needed.push(format!("chart.t.{}", t));
    }
    for f in ["general", "mc"] {
        needed.push(format!("chart.fam.{}", f));
    }
    for g in ["common", "ml", "nn"] {
        needed.push(format!("model.algo_{}", g));
    }
    for m in ["fit", "formula", "algorithm"] {
        needed.push(format!("model.{}", m));
    }
    for g in ["center", "dispersion", "range_shape", "interval_risk", "custom"] {
        needed.push(format!("params.metric_group_{}", g));
    }
    for dt in ["numeric", "categorical", "datetime", "bool", "empty"] {
        needed.push(format!("type.{}", dt));
    }
    for prof in ["ink", "paper"] {
        let _ = prof;
    }
    let missing: Vec<&String> = needed.iter().filter(|k| !zh.contains(*k) || !en.contains(*k)).collect();
    assert!(missing.is_empty(), "dynamic i18n keys missing: {:?}", missing);
    // legacy aliases kept for older preview links
    for k in ["chart.src.sens", "chart.src.conv"] {
        assert!(zh.contains(k) && en.contains(k), "legacy alias {} missing", k);
    }
}

/// The zh dictionary must not leak raw keys as values (e.g. `'model.algo_common': 'model.algo_common'`).
#[test]
fn no_dictionary_value_equals_its_key() {
    let src = read("ui/js/i18n.js");
    let zh_at = src.find("zh: {").unwrap();
    let en_at = src.find("en: {").unwrap();
    let block = &src[zh_at..en_at];
    let mut bad = Vec::new();
    for line in block.lines() {
        let mut rest = line;
        while let Some(q) = rest.find('\'') {
            let after = &rest[q + 1..];
            let Some(end) = after.find('\'') else { break };
            let key = &after[..end];
            let tail = after[end + 1..].trim_start();
            if is_key(key) && tail.starts_with(':') {
                let val_part = tail[1..].trim_start();
                if val_part.starts_with('\'') {
                    let v = &val_part[1..];
                    if let Some(ve) = v.find('\'') {
                        let val = &v[..ve];
                        if val == key {
                            bad.push(key.to_string());
                        }
                    }
                }
            }
            rest = &after[end + 1..];
        }
    }
    assert!(bad.is_empty(), "raw keys used as values: {:?}", bad);
}
