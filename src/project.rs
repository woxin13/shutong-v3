//! `.stproj` project files — **V1.4-compatible schema** (read v1/v2, write v2).
//!
//! V1.4 `app/core/project.py` layout (authoritative for both directions):
//! ```json
//! { "format":"shutong-project", "version":2, "app":"数统 v1.4", "saved_at":"…",
//!   "data": {"path","file_name","size","mtime","dataset"},
//!   "columns": { name: {"type_override": null|str, "enabled": bool, "is_output": bool, "dist": {"dist","params":[..]|null}|null } },
//!   "mode": "fit|formula|algorithm",
//!   "formula": {"expr": str, "vars": { var: {"column": str} | {"dist": str, "params": [..]} } },
//!   "algorithm": {"name": str, "params": {…}},
//!   "custom_metrics": [{"name","expr","description"}],
//!   "sampling": {"n_trials": int, "seed": int|null},
//!   "metrics": [str], "percentiles": [f64],
//!   "risk": {"threshold_enabled": bool, "threshold": f64, "direction": "gt|lt", "confidence": 0-100},
//!   "convergence": {"target_rel_pct": f64},
//!   "ui": {"show_histogram": bool},
//!   "result_sheet": {…}   // optional v2
//! }
//! ```
//! Readers accept both this schema and the older V3 draft layout (formula.bindings,
//! sampling.metrics/percentiles/risk/confidence/target_rel_pct/show_histogram, data.name,
//! risk.enabled). Writers always emit the V1.4-compatible layout above.

use crate::error::{AppError, AppResult};
use crate::formula;
use crate::model::*;
use crate::sheet;
use crate::state::{now_string, AppInner};
use serde_json::{json, Map, Value};
use std::path::Path;

/// V5.2 M5: serialize 0-based comment/link maps into a compact, V1.4-ignorable JSON array.
fn comments_json(comments: &std::collections::HashMap<(usize, usize), String>) -> Value {
    let mut arr: Vec<Value> = comments.iter()
        .map(|(&(r, c), text)| json!([r, c, text]))
        .collect();
    arr.sort_by(|a, b| a[0].as_u64().cmp(&b[0].as_u64()).then(a[1].as_u64().cmp(&b[1].as_u64())));
    json!(arr)
}

fn links_json(links: &std::collections::HashMap<(usize, usize), crate::model::CellLink>) -> Value {
    let mut arr: Vec<Value> = links.iter()
        .map(|(&(r, c), l)| json!([r, c, l.url, l.display, l.tooltip]))
        .collect();
    arr.sort_by(|a, b| a[0].as_u64().cmp(&b[0].as_u64()).then(a[1].as_u64().cmp(&b[1].as_u64())));
    json!(arr)
}

fn parse_comments(v: &Value) -> std::collections::HashMap<(usize, usize), String> {
    let mut out = std::collections::HashMap::new();
    let Some(arr) = v.as_array() else { return out };
    for item in arr {
        let Some(a) = item.as_array() else { continue };
        if let (Some(r), Some(c), Some(text)) = (
            a.first().and_then(|x| x.as_u64()),
            a.get(1).and_then(|x| x.as_u64()),
            a.get(2).and_then(|x| x.as_str()),
        ) {
            if !text.is_empty() {
                out.insert((r as usize, c as usize), text.to_string());
            }
        }
    }
    out
}

fn parse_links(v: &Value) -> std::collections::HashMap<(usize, usize), crate::model::CellLink> {
    let mut out = std::collections::HashMap::new();
    let Some(arr) = v.as_array() else { return out };
    for item in arr {
        let Some(a) = item.as_array() else { continue };
        if let (Some(r), Some(c), Some(url)) = (
            a.first().and_then(|x| x.as_u64()),
            a.get(1).and_then(|x| x.as_u64()),
            a.get(2).and_then(|x| x.as_str()),
        ) {
            if !url.is_empty() {
                out.insert((r as usize, c as usize), crate::model::CellLink {
                    display: a.get(3).and_then(|x| x.as_str()).map(|s| s.to_string()),
                    url: url.to_string(),
                    tooltip: a.get(4).and_then(|x| x.as_str()).map(|s| s.to_string()),
                });
            }
        }
    }
    out
}

/// V6.1 E1: lenient parse of a hidden-dimension object (`{"rows":[..],"cols":[..]}`).
/// Values are 1-based; deduplicated and sorted ascending, no dimension clamping here
/// (done by `SheetModel::normalize_hidden` when the target sheet is known).
fn parse_hidden(v: &Value) -> HiddenDims {
    let mut out = HiddenDims::default();
    let Some(obj) = v.as_object() else { return out };
    let clean = |key: &str| -> Vec<u32> {
        let mut list: Vec<u32> = obj.get(key)
            .and_then(|x| x.as_array())
            .map(|arr| arr.iter().filter_map(|x| x.as_u64())
                .filter(|&n| n >= 1 && n <= u32::MAX as u64)
                .map(|n| n as u32).collect())
            .unwrap_or_default();
        list.sort_unstable();
        list.dedup();
        list
    };
    out.rows = clean("rows");
    out.cols = clean("cols");
    out
}

/// V6.1 E2: lenient parse of table-style bands. Accepts both the serialized object form
/// `{"range":[r0,c0,r1,c1],"style":id}` and a compact `[r0,c0,r1,c1,style]` array.
fn parse_table_formats(v: &Value) -> Vec<TableFormat> {
    let Some(arr) = v.as_array() else { return Vec::new() };
    let mut out = Vec::new();
    for item in arr {
        let (range, style) = if let Some(obj) = item.as_object() {
            let Some(r) = obj.get("range").and_then(|x| x.as_array()) else { continue };
            if r.len() < 4 { continue; }
            let Some(nums) = (0..4).map(|i| r[i].as_u64()).collect::<Option<Vec<u64>>>() else { continue };
            let style = obj.get("style").and_then(|x| x.as_u64()).unwrap_or(0).min(11) as u32;
            ([nums[0] as usize, nums[1] as usize, nums[2] as usize, nums[3] as usize], style)
        } else if let Some(a) = item.as_array() {
            if a.len() < 5 { continue; }
            let Some(nums) = (0..4).map(|i| a[i].as_u64()).collect::<Option<Vec<u64>>>() else { continue };
            let style = a[4].as_u64().unwrap_or(0).min(11) as u32;
            ([nums[0] as usize, nums[1] as usize, nums[2] as usize, nums[3] as usize], style)
        } else {
            continue;
        };
        out.push(TableFormat { range, style });
    }
    out
}

fn sampling_json(inner: &AppInner) -> Value {
    let mut v = json!({ "n_trials": inner.params.n_trials, "seed": inner.params.seed });
    if inner.params.sampling_engine != "mc" {
        v["engine"] = json!(inner.params.sampling_engine);
    }
    v
}

/// V6.3 E3: serialize sparklines omitting default `axis_label="none"` / `theme=""`,
/// so `.stproj` roundtrip never writes empty additive keys (V1.4 compat).
fn sparklines_for_save(sparks: &[crate::model::SheetSpark]) -> Value {
    let arr: Vec<Value> = sparks.iter().map(|sp| {
        let mut v = serde_json::to_value(sp).unwrap_or(Value::Null);
        if let Some(obj) = v.as_object_mut() {
            if sp.axis_label.is_empty() || sp.axis_label == "none" { obj.remove("axis_label"); }
            if sp.theme.is_empty() { obj.remove("theme"); }
        }
        v
    }).collect();
    json!(arr)
}

/// V6.3 E2: lenient slicer parse; invalid / out-of-range / duplicate-column cards are dropped.
fn parse_slicers(v: Option<&Value>, n_cols: usize) -> Vec<crate::model::SlicerSpec> {
    let Some(v) = v else { return Vec::new(); };
    let Ok(list) = serde_json::from_value::<Vec<crate::model::SlicerSpec>>(v.clone()) else {
        return Vec::new();
    };
    let mut out: Vec<crate::model::SlicerSpec> = Vec::new();
    for mut sp in list {
        if sp.id.is_empty() || sp.col == 0 || sp.col > n_cols { continue; }
        if out.len() >= 8 || out.iter().any(|x| x.col == sp.col || x.id == sp.id) { continue; }
        if sp.title.trim().is_empty() { sp.title = format!("列{}", sp.col); }
        out.push(sp);
    }
    out
}

/// Build the V1.4-compatible project document (version 2) from the current state.
pub fn build_doc(inner: &AppInner) -> Value {
    let ds = inner.active_dataset();
    let mut cols = Map::new();
    for p in &inner.columns {
        let dist: Value = if p.dist.source == DistSource::Empirical || p.dist.dist == "empirical" {
            json!({"dist": "empirical", "params": Value::Null})
        } else if p.dist.dist.is_empty() || p.dist.dist == "auto" {
            Value::Null
        } else {
            json!({"dist": p.dist.dist, "params": p.dist.params})
        };
        cols.insert(
            p.name.clone(),
            json!({
                "type_override": p.user_override.map(|t| t.as_str()),
                "enabled": p.enabled,
                "is_output": p.is_output,
                "dist": dist
            }),
        );
    }

    // formula vars from the binding lines (`var = col` / `var : dist, p1, p2`)
    let col_names = inner.column_names();
    let mut vars = Map::new();
    for line in &inner.model.formula.bindings {
        if let Some(b) = formula::parse_binding(line, &col_names) {
            if !b.ok {
                continue;
            }
            if b.kind == "column" {
                vars.insert(b.var.clone(), json!({ "column": b.column.clone().unwrap_or_default() }));
            } else {
                let d = b.dist.clone().unwrap_or_else(|| "norm".to_string());
                match &b.params {
                    Some(p) if !p.is_empty() => {
                        vars.insert(b.var.clone(), json!({ "dist": d, "params": p }));
                    }
                    _ => {
                        vars.insert(b.var.clone(), json!({ "dist": d }));
                    }
                }
            }
        }
    }

    let data = json!({
        "path": ds.map(|d| d.source_path.clone()).unwrap_or_default(),
        "file_name": ds.and_then(|d| Path::new(&d.source_path).file_name().map(|s| s.to_string_lossy().to_string())).unwrap_or_default(),
        "size": ds.map(|d| d.size).unwrap_or(0),
        "mtime": ds.map(|d| d.mtime).unwrap_or(0.0),
        "dataset": ds.map(|d| d.name.clone()).unwrap_or_default(),
    });
    let mode = match inner.model.mode {
        Mode::Fit => "fit",
        Mode::Formula => "formula",
        Mode::Algorithm => "algorithm",
    };
    let custom: Vec<Value> = inner
        .custom_metrics
        .iter()
        .map(|c| json!({"name": c.name, "expr": c.expr, "description": c.description}))
        .collect();
    let custom_algos: Vec<Value> = inner
        .custom_algos
        .iter()
        .map(|c| json!({"name": c.name, "description": c.description, "output_name": c.output_name, "expr": c.expr, "params": c.params}))
        .collect();
    let mut doc = json!({
        "format": "shutong-project",
        "version": 2,
        "app": "数统 v3.6",
        "saved_at": now_string(),
        "data": data,
        "columns": Value::Object(cols),
        "mode": mode,
        "formula": { "expr": inner.model.formula.expr, "vars": Value::Object(vars) },
        "algorithm": { "name": inner.model.algo_name, "params": inner.model.algo_params },
        "custom_metrics": custom,
        "custom_algorithms": custom_algos,
        "sampling": sampling_json(inner),
        "metrics": inner.params.metrics,
        "percentiles": inner.params.percentiles,
        "risk": {
            "threshold_enabled": inner.params.risk.enabled,
            "threshold": inner.params.risk.threshold,
            "direction": inner.params.risk.direction,
            "confidence": inner.params.confidence
        },
        "convergence": { "target_rel_pct": inner.params.target_rel_pct },
        "ui": { "show_histogram": inner.params.show_histogram },
    });
    if !inner.params.algo_metrics.is_empty() {
        if let Some(obj) = doc.as_object_mut() {
            obj.insert("algo_metrics".to_string(), json!(inner.params.algo_metrics));
        }
    }
    // V5.1: optional workbook shell (V1.4-compatible readers ignore unknown keys).
    if !inner.workbook.names.is_empty() {
        let sheets: Vec<Value> = inner.workbook.names.iter().enumerate().map(|(i, name)| {
            let sm = inner.workbook.sheets.get(i);
            let mut sv = json!({
                "name": name,
                "cols": sm.map(|s| &s.cols).unwrap_or(&Vec::new()),
                "rows": sm.map(|s| s.rows).unwrap_or(0),
                "raws": sm.map(|s| &s.raws).unwrap_or(&Vec::new()),
                "styles": sm.map(|s| &s.styles).unwrap_or(&Vec::new()),
                "merges": sm.map(|s| &s.merges).unwrap_or(&Vec::new()),
                "freeze": sm.map(|s| &s.freeze),
                "cf_rules": sm.map(|s| &s.cf_rules).unwrap_or(&Vec::new()),
                "validations": sm.map(|s| &s.validations).unwrap_or(&Vec::new()),
                "comments": comments_json(sm.map(|s| &s.comments).unwrap_or(&std::collections::HashMap::new())),
                "links": links_json(sm.map(|s| &s.links).unwrap_or(&std::collections::HashMap::new())),
                "col_widths": sm.map(|s| &s.col_widths).unwrap_or(&std::collections::HashMap::new()),
                "row_heights": sm.map(|s| &s.row_heights).unwrap_or(&std::collections::HashMap::new()),
            });
            // V5.4 M5/M6: per-sheet pivot config and chart objects (optional, additive keys).
            // V6.0 E3/E6/E7: tab color, protection state and inline sparklines.
            if let Some(s) = sm {
                if let Some(p) = &s.pivot { sv["pivot"] = p.clone(); }
                if !s.charts.is_empty() { sv["charts"] = json!(s.charts); }
                if s.protected { sv["protected"] = json!(true); }
                // V6.2 E1: additive password checksum / allow-operation bitmask.
                if !s.protect_hash.is_empty() { sv["protect_hash"] = json!(s.protect_hash); }
                if s.protect_allow != crate::model::PROTECT_ALLOW_DEFAULT {
                    sv["protect_allow"] = json!(s.protect_allow);
                }
                if !s.sparklines.is_empty() { sv["sparklines"] = sparklines_for_save(&s.sparklines); }
                // V6.3 E2: slicer cards (only when non-empty; V1.4 projects never get this key).
                if !s.slicers.is_empty() { sv["slicers"] = json!(s.slicers); }
                // V6.1 E1/E2: per-sheet hidden dims and table styles (only when non-empty).
                if !s.hidden.rows.is_empty() || !s.hidden.cols.is_empty() {
                    sv["hidden"] = json!(s.hidden);
                }
                if !s.table_formats.is_empty() {
                    sv["table_formats"] = json!(s.table_formats);
                }
                let color = inner.workbook.colors.get(i).cloned().unwrap_or_default();
                if !color.is_empty() { sv["color"] = json!(color); }
            }
            sv
        }).collect();
        if let Some(obj) = doc.as_object_mut() {
            obj.insert("workbook".to_string(), json!({ "activeSheet": inner.workbook.active, "sheets": sheets }));
            // V6.4 E3: mirror active-sheet protection at the top level so single-sheet-style
            // readers and round-trip checks see the same 8/64-digit hash.
            if let Some(sm) = inner.workbook.sheets.get(inner.workbook.active) {
                if sm.protected { obj.insert("protected".to_string(), json!(true)); }
                if !sm.protect_hash.is_empty() { obj.insert("protect_hash".to_string(), json!(sm.protect_hash)); }
                if sm.protect_allow != crate::model::PROTECT_ALLOW_DEFAULT {
                    obj.insert("protect_allow".to_string(), json!(sm.protect_allow));
                }
            }
        }
    } else {
        // Single-sheet path: only emit additive sheet annotation / V5.4+ blocks when non-empty.
        if let Some(sm) = &inner.edit {
            let has_ann = !sm.comments.is_empty() || !sm.links.is_empty() || !sm.col_widths.is_empty() || !sm.row_heights.is_empty();
            let has_pivot = sm.pivot.is_some();
            let has_charts = !sm.charts.is_empty();
            let has_v60 = sm.protected || !sm.sparklines.is_empty();
            let has_v61 = !sm.hidden.rows.is_empty() || !sm.hidden.cols.is_empty() || !sm.table_formats.is_empty();
            let has_v62_prot = !sm.protect_hash.is_empty() || sm.protect_allow != crate::model::PROTECT_ALLOW_DEFAULT;
            let has_v63_slicer = !sm.slicers.is_empty();
            if has_ann || has_pivot || has_charts || has_v60 || has_v61 || has_v62_prot || has_v63_slicer {
                if let Some(obj) = doc.as_object_mut() {
                    if has_ann {
                        obj.insert("comments".to_string(), comments_json(&sm.comments));
                        obj.insert("links".to_string(), links_json(&sm.links));
                        obj.insert("col_widths".to_string(), json!(sm.col_widths));
                        obj.insert("row_heights".to_string(), json!(sm.row_heights));
                    }
                    // V5.4 M5: single-sheet top-level `pivot` (only when a pivot config exists).
                    if let Some(p) = &sm.pivot {
                        obj.insert("pivot".to_string(), p.clone());
                    }
                    // V5.4 M6: single-sheet top-level `charts` (only when non-empty).
                    if has_charts {
                        obj.insert("charts".to_string(), json!(sm.charts));
                    }
                    // V6.0 E6/E7: single-sheet protection / sparklines (additive).
                    if sm.protected { obj.insert("protected".to_string(), json!(true)); }
                    // V6.2 E1: write only non-empty password hash / non-default allow mask.
                    if !sm.protect_hash.is_empty() { obj.insert("protect_hash".to_string(), json!(sm.protect_hash)); }
                    if has_v62_prot && sm.protect_allow != crate::model::PROTECT_ALLOW_DEFAULT {
                        obj.insert("protect_allow".to_string(), json!(sm.protect_allow));
                    }
                    if !sm.sparklines.is_empty() { obj.insert("sparklines".to_string(), sparklines_for_save(&sm.sparklines)); }
                    // V6.3 E2: single-sheet top-level slicers (only when non-empty).
                    if has_v63_slicer { obj.insert("slicers".to_string(), json!(sm.slicers)); }
                    // V6.1 E1/E2: single-sheet hidden dims / table formats (additive).
                    if !sm.hidden.rows.is_empty() || !sm.hidden.cols.is_empty() {
                        obj.insert("hidden".to_string(), json!(sm.hidden));
                    }
                    if !sm.table_formats.is_empty() {
                        obj.insert("table_formats".to_string(), json!(sm.table_formats));
                    }
                }
            }
        }
    }
    // V6.1 D-61-11: raw drawer persists its own hidden dims / table formats as
    // top-level keys in both workbook and single-sheet project documents.
    if let Some(rm) = &inner.raw_edit {
        let has_raw_hidden = !rm.hidden.rows.is_empty() || !rm.hidden.cols.is_empty();
        let has_raw_tf = !rm.table_formats.is_empty();
        if has_raw_hidden || has_raw_tf {
            if let Some(obj) = doc.as_object_mut() {
                if has_raw_hidden { obj.insert("raw_hidden".to_string(), json!(rm.hidden)); }
                if has_raw_tf { obj.insert("raw_table_formats".to_string(), json!(rm.table_formats)); }
            }
        }
    }
    // V5.3 M4: optional workbook-level defined names (V1.4-ignorable).
    if !inner.defined_names.is_empty() {
        if let Some(obj) = doc.as_object_mut() {
            obj.insert("defined_names".to_string(), json!(inner.defined_names));
        }
    }
    if let Some(rs) = &inner.result_sheet_passthrough {
        if let Some(obj) = doc.as_object_mut() {
            obj.insert("result_sheet".to_string(), rs.clone());
        }
    }
    doc
}

/// Read and validate a project file.
pub fn read_doc(path: &Path) -> AppResult<Value> {
    let text = std::fs::read_to_string(path).map_err(|e| AppError::project(format!("无法读取项目文件：{}", e)))?;
    let doc: Value = serde_json::from_str(&text).map_err(|e| AppError::project(format!("项目文件已损坏：{}", e)))?;
    let format = doc.get("format").and_then(|v| v.as_str()).unwrap_or("");
    if format != "shutong-project" {
        return Err(AppError::project("不是有效的数统项目文件（缺少 format 标记）"));
    }
    let ver = doc.get("version").and_then(|v| v.as_u64()).unwrap_or(0);
    if ver != 1 && ver != 2 {
        return Err(AppError::project(format!("不支持的项目版本：{}", ver)));
    }
    Ok(doc)
}

pub fn doc_data_path(doc: &Value) -> String {
    doc.pointer("/data/path").and_then(|v| v.as_str()).unwrap_or("").to_string()
}

/// V1.4 stores the dataset name under `data.dataset`; older V3 drafts used `data.name`.
fn doc_dataset_name(doc: &Value) -> String {
    doc.pointer("/data/dataset")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| doc.pointer("/data/name").and_then(|v| v.as_str()))
        .unwrap_or("")
        .to_string()
}

/// Convert V1.4 `formula.vars` object into V3 binding lines (`var = col` / `var : dist, p1, p2`).
fn vars_to_bindings(vars: &Map<String, Value>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for (var, spec) in vars {
        let Some(obj) = spec.as_object() else { continue };
        if let Some(col) = obj.get("column").and_then(|v| v.as_str()) {
            if !col.is_empty() {
                out.push(format!("{} = {}", var, col));
                continue;
            }
        }
        let dist = obj.get("dist").and_then(|v| v.as_str()).unwrap_or("norm");
        let params: Vec<String> = obj
            .get("params")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_f64()).map(crate::stats::fmt_g).collect())
            .unwrap_or_default();
        if params.is_empty() {
            out.push(format!("{} : {}", var, dist));
        } else {
            out.push(format!("{} : {}, {}", var, dist, params.join(", ")));
        }
    }
    out
}

/// Save the project atomically (tmp + rename).
pub fn save_project(inner: &mut AppInner, path: &Path) -> AppResult<SavedPath> {
    let doc = build_doc(inner);
    let data = serde_json::to_string_pretty(&doc).map_err(|e| AppError::project(format!("序列化失败：{}", e)))?;
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, data.as_bytes()).map_err(|e| AppError::io(format!("写入失败：{}", e)))?;
    std::fs::rename(&tmp, path).map_err(|e| AppError::io(format!("保存失败：{}", e)))?;
    let p = path.to_string_lossy().to_string();
    inner.project_path = p.clone();
    inner.dirty = false;
    Ok(SavedPath { path: p, saved_at: doc.get("saved_at").and_then(|v| v.as_str()).unwrap_or("").to_string() })
}

fn confidence_pct(c: f64) -> f64 {
    // accept both 0–100 percentages and (0,1) fractions
    if c > 0.0 && c < 1.0 {
        (c * 100.0 * 1000.0).round() / 1000.0
    } else {
        c
    }
}

/// Import the data file and apply the project configuration (V1.4 schema, plus legacy V3 draft keys).
/// V5.1 M6: reconstruct a SheetModel from the optional workbook serialization.
fn sheet_from_doc(v: &Value) -> Option<sheet::SheetModel> {
    let cols: Vec<String> = serde_json::from_value(v.get("cols")?.clone()).ok()?;
    if cols.is_empty() { return None; }
    let rows = v.get("rows").and_then(|x| x.as_u64()).unwrap_or(0) as usize;
    let raws: Vec<Vec<Option<String>>> = serde_json::from_value(v.get("raws")?.clone()).ok()?;
    let string_rows: Vec<Vec<String>> = (0..rows).map(|r| {
        (0..cols.len()).map(|c| raws.get(r).and_then(|row| row.get(c)).and_then(|x| x.clone()).unwrap_or_default()).collect()
    }).collect();
    let mut sm = sheet::SheetModel::from_raw(cols, &string_rows);
    if let Some(styles) = v.get("styles") {
        if let Ok(parsed) = serde_json::from_value::<Vec<Vec<crate::model::CellStyle>>>(styles.clone()) {
            for (r, row) in parsed.iter().enumerate().take(sm.rows) {
                for (c, st) in row.iter().enumerate().take(sm.cols.len()) {
                    sm.styles[r][c] = st.clone();
                }
            }
            sm.recalculate();
        }
    }
    if let Some(merges) = v.get("merges") { if let Ok(x) = serde_json::from_value(merges.clone()) { sm.merges = x; } }
    if let Some(freeze) = v.get("freeze") { if let Ok(x) = serde_json::from_value(freeze.clone()) { sm.freeze = x; } }
    if let Some(cf) = v.get("cf_rules") { if let Ok(x) = serde_json::from_value(cf.clone()) { sm.cf_rules = x; } }
    if let Some(val) = v.get("validations") { if let Ok(x) = serde_json::from_value(val.clone()) { sm.validations = x; } }
    if let Some(c) = v.get("comments") { sm.comments = parse_comments(c); }
    if let Some(l) = v.get("links") { sm.links = parse_links(l); }
    if let Some(cw) = v.get("col_widths") {
        if let Ok(x) = serde_json::from_value::<std::collections::HashMap<usize, f64>>(cw.clone()) { sm.col_widths = x; }
    }
    if let Some(rh) = v.get("row_heights") {
        if let Ok(x) = serde_json::from_value::<std::collections::HashMap<usize, f64>>(rh.clone()) { sm.row_heights = x; }
    }
    // V5.4 M5/M6: optional per-sheet pivot config and chart objects.
    if let Some(p) = v.get("pivot") {
        if !p.is_null() { sm.pivot = Some(p.clone()); }
    }
    if let Some(ch) = v.get("charts") {
        if let Ok(x) = serde_json::from_value::<Vec<crate::model::SheetChart>>(ch.clone()) { sm.charts = x; }
    }
    // V6.0 E6/E7: protection state and inline sparklines (V1.4 projects have neither).
    if let Some(p) = v.get("protected").and_then(|x| x.as_bool()) { sm.protected = p; }
    sm.protect_hash = parse_protect_hash(v.get("protect_hash"));
    sm.protect_allow = parse_protect_allow(v.get("protect_allow"));
    if let Some(sp) = v.get("sparklines") {
        if let Ok(x) = serde_json::from_value::<Vec<crate::model::SheetSpark>>(sp.clone()) { sm.sparklines = x; }
    }
    // V6.3 E2: lenient slicers read (V1.4 projects have no `slicers` key).
    sm.slicers = parse_slicers(v.get("slicers"), sm.n_cols());
    // V6.1 E1/E2: hidden dimensions and table-style bands (lenient, clamped to sheet bounds).
    if let Some(h) = v.get("hidden") {
        let h = parse_hidden(h);
        if let Ok(x) = sm.normalize_hidden(&h.rows, &h.cols) { sm.hidden = x; }
    }
    if let Some(tf) = v.get("table_formats") {
        sm.table_formats = sm.normalize_table_formats(&parse_table_formats(tf));
    }
    Some(sm)
}

/// V6.2 E1 / V6.4 E3: accept 8-digit FNV-1a or 64-digit SHA-256 lowercase hex;
/// anything else means "no password". Length is resolved by `protect_hash_verify`.
fn parse_protect_hash(v: Option<&Value>) -> String {
    let s = v.and_then(|x| x.as_str()).unwrap_or("");
    if (s.len() == 8 || s.len() == 64)
        && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        s.to_string()
    } else {
        String::new()
    }
}

/// V6.2 E1: clamp a persisted allow mask to the 8 defined bits, default `0b0011`.
fn parse_protect_allow(v: Option<&Value>) -> u32 {
    match v.and_then(|x| x.as_u64()) {
        Some(bits) => (bits as u32).clamp(0, 0xFF),
        None => crate::model::PROTECT_ALLOW_DEFAULT,
    }
}

/// V6.0 E3: normalise a persisted tab colour (empty or `#RRGGBB`).
fn parse_tab_color(v: &Value) -> String {
    let s = v.as_str().unwrap_or("").trim();
    if s.is_empty() || sheet::is_hex_color(s) { s.to_string() } else { String::new() }
}

pub fn open_from_doc(inner: &mut AppInner, doc: &Value, project_path: &str, data_path: &Path) -> AppResult<ProjectOpen> {
    let mut warnings: Vec<String> = Vec::new();
    let imp = inner.import_path(data_path)?;
    warnings.extend(imp.warnings.clone());

    // pick dataset matching the project's recorded name (data.dataset | data.name)
    let want_name = doc_dataset_name(doc);
    if !want_name.is_empty() {
        if let Some(ds) = inner.datasets.iter().find(|d| Some(&d.id) != inner.active.as_ref() && d.name == want_name) {
            let id = ds.id.clone();
            let _ = inner.set_active(&id);
            inner.auto_outputs();
        }
    }

    // ---- columns ----
    if let Some(cols) = doc.get("columns").and_then(|v| v.as_object()) {
        let names: Vec<String> = inner.columns.iter().map(|c| c.name.clone()).collect();
        for (name, cfg) in cols {
            if !names.contains(name) {
                warnings.push(format!("列「{}」不在数据中，已忽略", name));
                continue;
            }
            if let Some(t) = cfg.get("type_override").and_then(|v| v.as_str()) {
                let cur = inner.find_profile(name).map(|p| p.dtype);
                let want = match t {
                    "numeric" => Some(ColumnType::Numeric),
                    "categorical" => Some(ColumnType::Categorical),
                    "datetime" => Some(ColumnType::Datetime),
                    "bool" => Some(ColumnType::Bool),
                    _ => None,
                };
                if let Some(w) = want {
                    if cur != Some(w) {
                        let _ = inner.update_column(name, &json!({"type_override": t}));
                    } else if let Some(p) = inner.find_profile_mut(name) {
                        p.user_override = Some(w);
                    }
                }
            }
            if let Some(d) = cfg.get("dist") {
                if d.is_null() {
                    let _ = inner.update_column(name, &json!({"dist": Value::Null}));
                } else if let Some(dn) = d.get("dist").and_then(|v| v.as_str()) {
                    if dn == "auto" {
                        let _ = inner.update_column(name, &json!({"dist": Value::Null}));
                    } else if dn == "empirical" {
                        let _ = inner.update_column(name, &json!({"dist": {"dist": "empirical"}}));
                    } else {
                        let params = d.get("params").cloned().unwrap_or(Value::Null);
                        if inner.update_column(name, &json!({"dist": {"dist": dn, "params": params}})).is_err() {
                            warnings.push(format!("列「{}」的分布配置无效，已使用自动拟合", name));
                            let _ = inner.update_column(name, &json!({"dist": Value::Null}));
                        }
                    }
                }
            }
            if let Some(e) = cfg.get("enabled").and_then(|v| v.as_bool()) {
                let _ = inner.update_column(name, &json!({"enabled": e}));
            }
            if let Some(o) = cfg.get("is_output").and_then(|v| v.as_bool()) {
                if o {
                    let _ = inner.update_column(name, &json!({"is_output": true}));
                } else if let Some(p) = inner.find_profile_mut(name) {
                    p.is_output = false;
                }
            }
        }
    }

    // ---- mode ----
    if let Some(m) = doc.get("mode").and_then(|v| v.as_str()) {
        if let Ok(mode) = serde_json::from_value::<Mode>(Value::String(m.to_string())) {
            inner.model.mode = mode;
        }
    }

    // ---- formula (V1.4: expr + vars object; legacy V3 draft: expr + bindings array) ----
    if let Some(f) = doc.get("formula") {
        if let Some(e) = f.get("expr").and_then(|v| v.as_str()) {
            inner.model.formula.expr = e.to_string();
        }
        let from_vars = f
            .get("vars")
            .and_then(|v| v.as_object())
            .filter(|m| !m.is_empty())
            .map(vars_to_bindings);
        let bindings = match from_vars {
            Some(b) if !b.is_empty() => b,
            _ => f
                .get("bindings")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect::<Vec<String>>())
                .unwrap_or_default(),
        };
        if f.get("vars").is_some() || f.get("bindings").is_some() {
            inner.model.formula.bindings = bindings;
        }
        inner.revalidate_formula();
        if !inner.model.formula.bindings.is_empty() && !inner.model.formula.check.ok {
            warnings.push(format!("公式校验未通过：{}", inner.model.formula.check.message));
        }
    }

    // ---- custom algorithms (must be merged before the algorithm section resolves the name) ----
    if let Some(arr) = doc.get("custom_algorithms").and_then(|v| v.as_array()) {
        for v in arr {
            if let Ok(raw) = serde_json::from_value::<CustomAlgo>(v.clone()) {
                if let Ok(ca) = crate::custom_algo::normalize(&raw) {
                    if crate::custom_algo::check(&ca).ok && !inner.custom_algos.iter().any(|c| c.name == ca.name) {
                        inner.custom_algos.push(ca);
                    }
                }
            }
        }
    }

    // ---- algorithm (empty name → keep current silently) ----
    if let Some(a) = doc.get("algorithm") {
        let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        if !name.is_empty() {
            let params = a.get("params").cloned().unwrap_or(Value::Null);
            if inner.algo_meta(&name).is_none() {
                warnings.push(format!("项目中的算法「{}」不存在，已回退到「{}」", name, crate::algo_meta::default_algo()));
                inner.model.algo_name = crate::algo_meta::default_algo().to_string();
                inner.model.algo_params = inner.algo_meta(inner.model.algo_name.as_str()).map(|m| m.defaults).unwrap_or(json!({}));
            } else if params.is_null() {
                let _ = inner.select_algorithm(&name, None);
            } else if let Err(e) = inner.select_algorithm(&name, Some(params)) {
                warnings.push(format!("算法「{}」的参数无效，已使用默认值：{}", name, e.message));
                inner.model.algo_params = inner.algo_meta(&name).map(|m| m.defaults).unwrap_or(json!({}));
            }
        }
    }

    // ---- custom metrics (must be applied before params so `custom:*` keys survive validation) ----
    if let Some(arr) = doc.get("custom_metrics").and_then(|v| v.as_array()) {
        for v in arr {
            if let Ok(mut cm) = serde_json::from_value::<CustomMetric>(v.clone()) {
                cm.name = cm.name.trim().to_string();
                cm.expr = cm.expr.trim().to_string();
                if cm.key.is_empty() {
                    cm.key = format!("custom:{}", cm.name);
                }
                if !cm.name.is_empty() && !cm.expr.is_empty() && !inner.custom_metrics.iter().any(|c| c.name == cm.name) {
                    inner.custom_metrics.push(cm);
                }
            }
        }
    }

    // ---- parameters: legacy V3 nested layout first, then V1.4 top-level keys override ----
    let mut patch = Map::new();
    if let Some(s) = doc.get("sampling").and_then(|v| v.as_object()) {
        for k in ["n_trials", "seed"] {
            if let Some(v) = s.get(k) {
                patch.insert(k.to_string(), v.clone());
            }
        }
        // legacy V3 draft nested extras (kept for backward compatibility)
        for k in ["metrics", "percentiles", "target_rel_pct", "show_histogram"] {
            if let Some(v) = s.get(k) {
                patch.insert(k.to_string(), v.clone());
            }
        }
        if let Some(c) = s.get("confidence").and_then(|v| v.as_f64()) {
            patch.insert("confidence".to_string(), json!(confidence_pct(c)));
        }
        if let Some(r) = s.get("risk").and_then(|v| v.as_object()) {
            let mut m = Map::new();
            if let Some(e) = r.get("enabled").and_then(|v| v.as_bool()) {
                m.insert("enabled".to_string(), json!(e));
            }
            if let Some(t) = r.get("threshold").and_then(|v| v.as_f64()) {
                m.insert("threshold".to_string(), json!(t));
            }
            if let Some(d) = r.get("direction").and_then(|v| v.as_str()) {
                m.insert("direction".to_string(), json!(d));
            }
            if !m.is_empty() {
                patch.insert("risk".to_string(), Value::Object(m));
            }
        }
    }
    // V1.4 top-level (authoritative)
    if let Some(v) = doc.get("metrics").and_then(|v| v.as_array()) {
        patch.insert("metrics".to_string(), Value::Array(v.clone()));
    }
    if let Some(arr) = doc.get("percentiles").and_then(|v| v.as_array()) {
        let vals: Vec<f64> = arr.iter().filter_map(|x| x.as_f64()).filter(|p| *p > 0.0 && *p < 100.0).collect();
        if !vals.is_empty() {
            patch.insert("percentiles".to_string(), json!(vals));
        }
    }
    if let Some(r) = doc.get("risk").and_then(|v| v.as_object()) {
        let mut m = Map::new();
        let enabled = r
            .get("threshold_enabled")
            .and_then(|v| v.as_bool())
            .or_else(|| r.get("enabled").and_then(|v| v.as_bool()));
        if let Some(e) = enabled {
            m.insert("enabled".to_string(), json!(e));
        }
        if let Some(t) = r.get("threshold").and_then(|v| v.as_f64()) {
            m.insert("threshold".to_string(), json!(t));
        }
        if let Some(d) = r.get("direction").and_then(|v| v.as_str()) {
            m.insert("direction".to_string(), json!(d));
        }
        if !m.is_empty() {
            patch.insert("risk".to_string(), Value::Object(m));
        }
        if let Some(c) = r.get("confidence").and_then(|v| v.as_f64()) {
            patch.insert("confidence".to_string(), json!(confidence_pct(c)));
        }
    }
    if let Some(e) = doc.pointer("/sampling/engine").and_then(|v| v.as_str()) {
        patch.insert("sampling_engine".to_string(), json!(e));
    }
    if let Some(t) = doc.pointer("/convergence/target_rel_pct").and_then(|v| v.as_f64()) {
        patch.insert("target_rel_pct".to_string(), json!(t));
    }
    if let Some(h) = doc.pointer("/ui/show_histogram").and_then(|v| v.as_bool()) {
        patch.insert("show_histogram".to_string(), json!(h));
    }
    // Per-algorithm metric selection (V3.3+ extension; V1.4 documents have none → reset to default all-on)
    let algo_sel = doc.get("algo_metrics").and_then(|v| v.as_object()).cloned().unwrap_or_default();
    patch.insert("algo_metrics".to_string(), Value::Object(algo_sel));
    if !patch.is_empty() {
        let pv = inner.set_params(&Value::Object(patch));
        for e in &pv.errors {
            warnings.push(format!("项目参数「{}」无效，已保留上次有效值：{}", e.key, e.message));
        }
    }

    // V5.1 M6: restore optional workbook shell (V1.4 projects without this key stay single-sheet).
    if let Some(wb) = doc.get("workbook") {
        let sheets = wb.get("sheets").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        if !sheets.is_empty() {
            let mut models = Vec::new();
            let mut names = Vec::new();
            for sv in &sheets {
                let name = sv.get("name").and_then(|v| v.as_str()).unwrap_or("Sheet1").to_string();
                if let Some(sm) = sheet_from_doc(sv) {
                    models.push(sm);
                    names.push(name);
                }
            }
            if !models.is_empty() {
                let active = wb.get("activeSheet").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                let active = active.min(models.len() - 1);
                let colors: Vec<String> = if let Some(arr) = wb.get("colors").and_then(|v| v.as_array()) {
                    (0..models.len()).map(|i| arr.get(i).map(parse_tab_color).unwrap_or_default()).collect()
                } else {
                    sheets.iter().take(models.len())
                        .map(|sv| sv.get("color").map(parse_tab_color).unwrap_or_default())
                        .collect()
                };
                inner.workbook = crate::state::WorkbookModel { sheets: models, names, active, colors };
                // V6.4 E3: projects may carry single-sheet protection keys at the top level
                // alongside a `workbook` block; apply them to the active sheet when absent there.
                if let Some(first) = inner.workbook.sheets.get_mut(active) {
                    if !first.protected && first.protect_hash.is_empty() {
                        if let Some(p) = doc.get("protected").and_then(|v| v.as_bool()) {
                            first.protected = p;
                        }
                        let ph = parse_protect_hash(doc.get("protect_hash"));
                        if !ph.is_empty() { first.protect_hash = ph; }
                        let pa = parse_protect_allow(doc.get("protect_allow"));
                        if pa != crate::model::PROTECT_ALLOW_DEFAULT { first.protect_allow = pa; }
                    }
                }
                inner.edit = Some(inner.workbook.sheets[active].clone());
            }
        }
    }

    // V5.3 M4: restore optional workbook-level defined names (V1.4 projects have none).
    inner.defined_names = match doc.get("defined_names") {
        Some(v) => serde_json::from_value::<Vec<DefinedName>>(v.clone()).unwrap_or_default(),
        None => Vec::new(),
    };
    for sm in &mut inner.workbook.sheets { sm.sync_defined_names(&inner.defined_names); }
    if let Some(sm) = inner.edit.as_mut() { sm.sync_defined_names(&inner.defined_names); }

    // V5.2 M5 / V5.3 M5: single-sheet path (projects saved without an optional `workbook` block).
    // `edit` may not exist yet at open time; stage annotations until `editor_open` creates it.
    inner.pending_comments.clear();
    inner.pending_links.clear();
    inner.pending_col_widths.clear();
    inner.pending_row_heights.clear();
    inner.pending_pivot = None;
    inner.pending_charts.clear();
    inner.pending_protected = false;
    inner.pending_protect_hash.clear();
    inner.pending_protect_allow = crate::model::PROTECT_ALLOW_DEFAULT;
    inner.pending_sparklines.clear();
    inner.pending_slicers.clear();
    inner.pending_hidden = HiddenDims::default();
    inner.pending_table_formats.clear();
    inner.pending_raw_hidden = HiddenDims::default();
    inner.pending_raw_table_formats.clear();
    // V6.1 D-61-11: raw drawer keys are top-level in both workbook and single-sheet docs.
    if let Some(h) = doc.get("raw_hidden") { inner.pending_raw_hidden = parse_hidden(h); }
    if let Some(tf) = doc.get("raw_table_formats") { inner.pending_raw_table_formats = parse_table_formats(tf); }
    if doc.get("workbook").is_none() {
        if let Some(c) = doc.get("comments") { inner.pending_comments = parse_comments(c); }
        if let Some(l) = doc.get("links") { inner.pending_links = parse_links(l); }
        if let Some(cw) = doc.get("col_widths") {
            inner.pending_col_widths = serde_json::from_value(cw.clone()).unwrap_or_default();
        }
        if let Some(rh) = doc.get("row_heights") {
            inner.pending_row_heights = serde_json::from_value(rh.clone()).unwrap_or_default();
        }
        // V5.4 M5/M6: single-sheet pivot / charts (staged for `editor_open`).
        if let Some(p) = doc.get("pivot") {
            if !p.is_null() { inner.pending_pivot = Some(p.clone()); }
        }
        if let Some(ch) = doc.get("charts") {
            inner.pending_charts = serde_json::from_value::<Vec<crate::model::SheetChart>>(ch.clone()).unwrap_or_default();
        }
        // V6.0 E6/E7: single-sheet protection / sparklines (staged for `editor_open`).
        if let Some(p) = doc.get("protected").and_then(|v| v.as_bool()) {
            inner.pending_protected = p;
        }
        // V6.2 E1: password hash / allow mask (lenient; additive).
        inner.pending_protect_hash = parse_protect_hash(doc.get("protect_hash"));
        inner.pending_protect_allow = parse_protect_allow(doc.get("protect_allow"));
        if let Some(sp) = doc.get("sparklines") {
            inner.pending_sparklines = serde_json::from_value::<Vec<crate::model::SheetSpark>>(sp.clone()).unwrap_or_default();
        }
        // V6.3 E2: single-sheet slicers staged for `editor_open` (and applied to an existing edit).
        inner.pending_slicers = parse_slicers(doc.get("slicers"), usize::MAX);
        // V6.1 E1/E2: result-drawer and raw-drawer hidden dims / table styles.
        if let Some(h) = doc.get("hidden") { inner.pending_hidden = parse_hidden(h); }
        if let Some(tf) = doc.get("table_formats") { inner.pending_table_formats = parse_table_formats(tf); }
        let pp = inner.pending_pivot.clone();
        let pc = inner.pending_charts.clone();
        let pprot = inner.pending_protected;
        let phash = inner.pending_protect_hash.clone();
        let pallow = inner.pending_protect_allow;
        let psp = inner.pending_sparklines.clone();
        let ph = inner.pending_hidden.clone();
        let ptf = inner.pending_table_formats.clone();
        if let Some(sm) = inner.edit.as_mut() {
            sm.comments.extend(inner.pending_comments.clone());
            sm.links.extend(inner.pending_links.clone());
            sm.col_widths.extend(inner.pending_col_widths.clone());
            sm.row_heights.extend(inner.pending_row_heights.clone());
            if let Some(p) = pp { sm.pivot = Some(p); }
            if !pc.is_empty() { sm.charts = pc; }
            if pprot { sm.protected = true; }
            if !phash.is_empty() { sm.protect_hash = phash; }
            if pallow != crate::model::PROTECT_ALLOW_DEFAULT { sm.protect_allow = pallow; }
            if !psp.is_empty() { sm.sparklines = psp; }
            if !inner.pending_slicers.is_empty() {
                sm.slicers = parse_slicers(Some(&json!(inner.pending_slicers)), sm.n_cols());
            }
            if !ph.rows.is_empty() || !ph.cols.is_empty() {
                if let Ok(x) = sm.normalize_hidden(&ph.rows, &ph.cols) { sm.hidden = x; }
            }
            if !ptf.is_empty() { sm.table_formats = sm.normalize_table_formats(&ptf); }
        }
    }
    inner.result_sheet_passthrough = match doc.get("result_sheet") {
        Some(v) if !v.is_null() => Some(v.clone()),
        _ => None,
    };
    inner.project_path = project_path.to_string();
    inner.dirty = false;
    inner.stale = false;
    Ok(ProjectOpen { ok: true, path: project_path.to_string(), warnings, relocation: None })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn doc_shape_is_valid() {
        let dir = std::env::temp_dir().join("shutong_test_prefs");
        let inner = AppInner::new(Settings::default(), Vec::new(), Vec::new(), dir);
        let doc = build_doc(&inner);
        assert_eq!(doc["format"], "shutong-project");
        assert_eq!(doc["version"], 2);
        assert_eq!(doc["app"], "数统 v3.6");
        assert!(doc.get("result_sheet").is_none(), "result_sheet omitted when unused");
        assert!(doc["formula"]["vars"].is_object());
        assert!(doc["metrics"].is_array());
        assert!(doc["percentiles"].is_array());
        assert_eq!(doc["risk"]["threshold_enabled"], json!(false));
        assert_eq!(doc["risk"]["confidence"], json!(95.0));
        assert!(doc["convergence"]["target_rel_pct"].is_number());
        assert_eq!(doc["ui"]["show_histogram"], json!(true));
        assert!(doc["data"]["dataset"].is_string());
    }

    #[test]
    fn bindings_convert_to_v14_vars() {
        let mut m = Map::new();
        m.insert("price".into(), json!({"column": "售价"}));
        m.insert("qty".into(), json!({"dist": "norm", "params": [30.0, 5.0]}));
        m.insert("fee".into(), json!({"dist": "pert"}));
        let lines = vars_to_bindings(&m);
        assert!(lines.iter().any(|l| l == "price = 售价"));
        assert!(lines.iter().any(|l| l == "qty : norm, 30, 5"));
        assert!(lines.iter().any(|l| l == "fee : pert"));
    }

    #[test]
    fn custom_algos_roundtrip_through_project() {
        let dir = std::env::temp_dir().join(format!("shutong_proj_custom_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let csv = dir.join("data.csv");
        let mut txt = String::from("a,b,c\n");
        for i in 0..12 {
            txt.push_str(&format!("{},{},{}\n", 10 + i, 3 + i % 4, 2 + i % 3));
        }
        std::fs::write(&csv, txt).unwrap();
        let ca = CustomAlgo {
            name: "自建利润".into(),
            description: "project roundtrip".into(),
            output_name: "利润".into(),
            expr: "(x1 - x2) * x3 - fixed".into(),
            params: vec![CustomParam { key: "fixed".into(), label: "固定".into(), kind: "number".into(), default: json!(10.0) }],
        };
        let mut inner = AppInner::new(Settings::default(), Vec::new(), vec![ca], dir.join("prefs"));
        inner.import_path(&csv).unwrap();
        inner.select_algorithm("自建利润", None).unwrap();
        let doc = build_doc(&inner);
        assert_eq!(doc["custom_algorithms"][0]["name"], "自建利润");
        assert_eq!(doc["algorithm"]["name"], "自建利润");
        let mut inner2 = AppInner::new(Settings::default(), Vec::new(), Vec::new(), dir.join("prefs2"));
        open_from_doc(&mut inner2, &doc, "", &csv).unwrap();
        assert_eq!(inner2.custom_algos.len(), 1);
        assert_eq!(inner2.custom_algos[0].name, "自建利润");
        assert_eq!(inner2.model.algo_name, "自建利润");
        assert_eq!(inner2.model.algo_params["fixed"], json!(10.0));
        let plan = inner2.build_plan().unwrap();
        assert!(plan.custom_algo.is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn confidence_accepts_fraction_and_percent() {
        assert!((confidence_pct(0.99) - 99.0).abs() < 1e-9);
        assert!((confidence_pct(99.0) - 99.0).abs() < 1e-9);
        assert!((confidence_pct(97.5) - 97.5).abs() < 1e-9);
    }
}
