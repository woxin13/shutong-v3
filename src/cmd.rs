//! Tauri command layer: thin wrappers over `state` / domain modules.

use crate::algo_meta;
use crate::chart;
use crate::engine;
use crate::error::{AppError, AppResult};
use crate::export;
use crate::model::*;
use crate::prefs;
use crate::project;
use crate::sheet;
use crate::state::{self, AppState};
use crate::stats;
use base64::Engine as _;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Emitter, State};

fn lock_err() -> AppError {
    AppError::internal("状态锁异常")
}

/// V6.0 E6 / V6.2 E1: central guard for every write command on the active result sheet.
/// `op` is the required allow-operation bitmask; `0` always denies on a protected sheet.
/// Read-only queries, sheet switching/zooming/view state and `raw_*` are exempt.
fn ensure_editable(g: &crate::state::AppInner, op: u32) -> AppResult<()> {
    let Some(sm) = &g.edit else { return Ok(()); };
    if !sm.protected { return Ok(()); }
    // D-62-04: one-step undo of a protection transition explicitly allowed via `allow`.
    if op == PROTECT_ALLOW_PROTECT_UNDO && sm.protect_transition_undo { return Ok(()); }
    if op != 0 && (sm.protect_allow & op) == op { return Ok(()); }
    Err(AppError::validation("工作表受保护"))
}

/// V6.3 E1: label the newest undo record with a localized i18n key and a `WPS_ICONS` key.
fn tag_history(g: &mut crate::state::AppInner, label: &str, icon: &str) {
    if let Some(sm) = g.edit.as_mut() {
        if let Some(h) = sm.undo.last_mut() {
            h.label = label.into();
            h.icon = icon.into();
        }
    }
}

/// Central command-name → `(label_key, icon_key)` mapping for undo history descriptions.
fn tag_history_cmd(g: &mut crate::state::AppInner, cmd: &str) {
    let (label, icon) = match cmd {
        "editor_set" => ("xl.hist_set", "clipboard"),
        "editor_set_range" => ("xl.hist_set", "paste"),
        "editor_clear_range" => ("xl.hist_clear", "clear"),
        "editor_style" => ("xl.hist_style", "bold"),
        "editor_border" => ("xl.hist_border", "border"),
        "editor_merge" => ("xl.hist_format", "merge"),
        "editor_fill" => ("xl.hist_fill", "fill_down"),
        "editor_format_painter" => ("xl.hist_style", "painter"),
        "editor_insert_rows" | "editor_insert_cols" => ("xl.hist_insert", "insert_row"),
        "editor_delete_rows" | "editor_delete_cols" => ("xl.hist_delete", "delete_row"),
        "editor_sort" | "editor_sort_multi" => ("xl.hist_sort", "sort_asc"),
        "editor_remove_duplicates" => ("xl.hist_delete", "dedup"),
        "editor_col_width" | "editor_row_height" | "editor_autofit_col" | "editor_autofit_row"
        | "editor_dimensions_reset" | "editor_freeze" => ("xl.hist_format", "format_cells"),
        "editor_hidden_set" => ("xl.hist_format", "hide_rows"),
        "editor_table_style_set" => ("xl.hist_style", "table_style"),
        "editor_validation_add" | "editor_validation_clear" => ("xl.hist_format", "validation"),
        "editor_cf_add" | "editor_cf_add_adv" | "editor_cf_clear" | "editor_cf_remove" | "editor_cf_move" => ("xl.hist_style", "conditional"),
        "editor_sheet_protect" => ("xl.hist_protect", "validation"),
        "editor_spark_add" | "editor_spark_remove" => ("xl.hist_spark", "spark"),
        "editor_slicer_add" | "editor_slicer_remove" | "editor_slicer_select" => ("xl.hist_slicer", "filter"),
        _ => ("xl.hist_generic", "settings"),
    };
    tag_history(g, label, icon);
}

/// Apply a history tag to the just-produced patch and return it.
fn tag_ok(g: &mut crate::state::AppInner, cmd: &str, pt: EditorPatch) -> AppResult<EditorPatch> {
    tag_history_cmd(g, cmd);
    Ok(pt)
}

fn default_dir(state: &AppState) -> String {
    let g = state.inner.lock().ok();
    let last = g.as_ref().map(|i| i.settings.last_export_dir.clone()).unwrap_or_default();
    if !last.is_empty() {
        return last;
    }
    let home = std::env::var("USERPROFILE").unwrap_or_else(|_| ".".into());
    home
}

// ---------------------------------------------------------------------------
// Meta & settings
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub fn app_info(state: State<'_, AppState>) -> AppResult<AppInfo> {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_string_lossy().to_string()))
        .unwrap_or_default();
    let project_path = state.inner.lock().map(|g| g.project_path.clone()).unwrap_or_default();
    Ok(AppInfo {
        name: "数统 V3".into(),
        version: crate::APP_VERSION.into(),
        engine: "Rust 1.100 · Tauri 2".into(),
        webview: tauri::webview_version().unwrap_or_default(),
        exe_dir,
        prefs_dir: state.prefs_dir.to_string_lossy().to_string(),
        selftest: false,
        guismoke: state.guismoke,
        project_path,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn get_settings(state: State<'_, AppState>) -> AppResult<Settings> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(g.settings.clone())
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_settings(state: State<'_, AppState>, patch: SettingsPatch) -> AppResult<Settings> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    if let Some(t) = patch.theme {
        let t = if t == "paper" { "paper" } else { "ink" };
        g.settings.theme = t.to_string();
    }
    if let Some(l) = patch.lang {
        let l = if l == "en" { "en" } else { "zh" };
        g.settings.lang = l.to_string();
    }
    if let Some(c) = patch.sidebar_collapsed {
        g.settings.sidebar_collapsed = c;
    }
    if let Some(w) = patch.window {
        g.settings.window = w;
    }
    if let Some(d) = patch.last_export_dir {
        g.settings.last_export_dir = d;
    }
    if let Some(d) = patch.last_open_dir {
        g.settings.last_open_dir = d;
    }
    if let Some(e) = patch.editor {
        g.settings.editor = e;
    }
    if let Some(b) = patch.last_boot_ms {
        g.settings.last_boot_ms = b;
    }
    if let Some(a) = patch.default_algorithm {
        let a = a.trim().to_string();
        if a.is_empty() {
            g.settings.default_algorithm = String::new();
        } else if g.algo_meta(&a).is_some() {
            g.settings.default_algorithm = a;
        } else {
            return Err(AppError::validation(format!("未知算法：{}", a)));
        }
    }
    let s = g.settings.clone();
    let _ = prefs::save_settings(&state.prefs_dir, &s);
    Ok(s)
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub async fn import_file(state: State<'_, AppState>, path: Option<String>) -> AppResult<ImportResult> {
    let chosen = match path {
        Some(p) if !p.trim().is_empty() => p,
        _ => {
            let picked = rfd::AsyncFileDialog::new()
                .add_filter("数据文件", &["csv", "xlsx", "xlsm", "json", "tsv"])
                .set_title("选择数据文件")
                .pick_file()
                .await;
            match picked {
                Some(f) => f.path().to_string_lossy().to_string(),
                None => return Err(AppError::cancelled()),
            }
        }
    };
    let inner = state.inner.clone();
    let res = tauri::async_runtime::spawn_blocking(move || -> AppResult<ImportResult> {
        let mut g = inner.lock().map_err(|_| lock_err())?;
        let r = g.import_path(std::path::Path::new(&chosen))?;
        Ok(r)
    })
    .await
    .map_err(|e| AppError::internal(format!("导入线程失败：{}", e)))??;
    Ok(res)
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_datasets(state: State<'_, AppState>) -> AppResult<Vec<DatasetBrief>> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(g.datasets.iter().map(|d| crate::io::dataset_brief(d, Some(&d.id) == g.active.as_ref())).collect())
}

#[tauri::command(rename_all = "snake_case")]
pub fn select_dataset(state: State<'_, AppState>, id: String) -> AppResult<DatasetBrief> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    g.set_active(&id)?;
    g.auto_outputs();
    let ds = g.active_dataset().cloned().ok_or_else(|| AppError::state("数据集不存在"))?;
    Ok(crate::io::dataset_brief(&ds, true))
}

#[tauri::command(rename_all = "snake_case")]
pub fn get_schema(state: State<'_, AppState>) -> AppResult<SchemaView> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(g.schema_view())
}

#[tauri::command(rename_all = "snake_case")]
pub fn update_column(state: State<'_, AppState>, col: String, patch: Value) -> AppResult<SchemaView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    g.update_column(&col, &patch)?;
    Ok(g.schema_view())
}

#[tauri::command(rename_all = "snake_case")]
pub fn rename_column(state: State<'_, AppState>, col: String, new_name: String) -> AppResult<SchemaView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    g.rename_column(&col, &new_name)?;
    Ok(g.schema_view())
}

#[tauri::command(rename_all = "snake_case")]
pub fn delete_column(state: State<'_, AppState>, col: String) -> AppResult<SchemaView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    g.delete_column(&col)?;
    Ok(g.schema_view())
}

#[tauri::command(rename_all = "snake_case")]
pub fn bulk_columns(state: State<'_, AppState>, op: String) -> AppResult<SchemaView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    g.bulk_columns(&op)?;
    Ok(g.schema_view())
}

#[tauri::command(rename_all = "snake_case")]
pub fn get_preview(state: State<'_, AppState>, offset: Option<u32>, limit: Option<u32>) -> AppResult<PreviewPage> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    let ds = g.active_dataset().ok_or_else(|| AppError::state("请先导入数据"))?;
    let total = ds.n_rows;
    let mut off = offset.unwrap_or(0) as usize;
    let lim = (limit.unwrap_or(200) as usize).max(1);
    if off > 1000 {
        off = 1000;
    }
    let end = (off + lim).min(1000).min(total);
    let start = off.min(end);
    let mut rows = Vec::new();
    for r in start..end {
        let mut row = Vec::with_capacity(ds.columns.len());
        for c in &ds.columns {
            row.push(crate::io::cell_display(c, r));
        }
        rows.push(row);
    }
    let columns = g.columns.iter().map(|c| PreviewColumn { name: c.name.clone(), dtype: c.dtype }).collect();
    Ok(PreviewPage { offset: start, total, columns, rows })
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub fn get_model(state: State<'_, AppState>) -> AppResult<ModelView> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(g.model_view())
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_model(state: State<'_, AppState>, patch: Value) -> AppResult<ModelView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    if let Some(m) = patch.get("mode").and_then(|v| v.as_str()) {
        let mode = match m {
            "fit" => Mode::Fit,
            "formula" => Mode::Formula,
            "algorithm" => Mode::Algorithm,
            other => return Err(AppError::validation(format!("未知模式：{}", other))),
        };
        g.model.mode = mode;
    }
    if let Some(f) = patch.get("formula") {
        let expr = f.get("expr").and_then(|v| v.as_str()).map(|s| s.to_string());
        let bindings = f.get("bindings").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect::<Vec<String>>());
        g.set_formula(expr, bindings);
    }
    if let Some(a) = patch.get("algorithm") {
        if let Some(name) = a.get("name").and_then(|v| v.as_str()) {
            let params = a.get("params").cloned();
            g.select_algorithm(name, params)?;
        } else if let Some(p) = a.get("params").cloned() {
            let name = g.model.algo_name.clone();
            g.select_algorithm(&name, Some(p))?;
        }
    }
    g.dirty = true;
    Ok(g.model_view())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn fit_preview(state: State<'_, AppState>, columns: Option<Vec<String>>, force: Option<bool>) -> AppResult<Vec<FitPreview>> {
    let inner = state.inner.clone();
    let res = tauri::async_runtime::spawn_blocking(move || -> AppResult<Vec<FitPreview>> {
        let mut g = inner.lock().map_err(|_| lock_err())?;
        Ok(g.fit_outputs(columns, force.unwrap_or(false)))
    })
    .await
    .map_err(|e| AppError::internal(format!("拟合线程失败：{}", e)))??;
    Ok(res)
}

#[tauri::command(rename_all = "snake_case")]
pub fn validate_formula(state: State<'_, AppState>, expr: String, bindings: Vec<String>) -> AppResult<FormulaCheck> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    g.model.formula.expr = expr;
    g.model.formula.bindings = bindings;
    g.revalidate_formula();
    Ok(g.model.formula.check.clone())
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_algorithms(state: State<'_, AppState>) -> AppResult<Vec<AlgoMeta>> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(g.all_algo_metas())
}

#[tauri::command(rename_all = "snake_case")]
pub fn get_algorithm_meta(state: State<'_, AppState>, name: String) -> AppResult<AlgoMeta> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    g.algo_meta(&name).ok_or_else(|| AppError::validation(format!("未知算法：{}", name)))
}

#[tauri::command(rename_all = "snake_case")]
pub fn validate_algorithm(state: State<'_, AppState>, name: String, params: Value) -> AppResult<AlgoCheck> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    let mut c = g.validate_algo(&name, &params);
    let inputs = state::numeric_input_count(&g);
    if let Some(meta) = g.algo_meta(&name) {
        if inputs < meta.min_inputs {
            c.warnings.push(KeyMsg::new("min_inputs", format!("至少需要 {} 个输入变量，当前 {} 个", meta.min_inputs, inputs)));
        }
    }
    Ok(c)
}

// ---------------------------------------------------------------------------
// Custom (user-built) algorithms
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub fn test_custom_algorithm(algo: CustomAlgo) -> AppResult<CustomAlgoCheck> {
    Ok(crate::custom_algo::check(&algo))
}

#[tauri::command(rename_all = "snake_case")]
pub fn save_custom_algorithm(state: State<'_, AppState>, algo: CustomAlgo, original_name: Option<String>) -> AppResult<Vec<AlgoMeta>> {
    let norm = crate::custom_algo::normalize(&algo).map_err(|(_, m)| AppError::validation(m))?;
    let check = crate::custom_algo::check(&norm);
    if !check.ok {
        return Err(AppError::validation(format!("算法脚本校验未通过：{}", check.message)));
    }
    if algo_meta::meta_of(&norm.name).is_some() {
        return Err(AppError::validation(format!("算法名称「{}」与内置算法重名，请换一个名称", norm.name)));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let orig = original_name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let existing_by_name = g.custom_algos.iter().position(|c| c.name == norm.name);
    let target_idx: Option<usize> = match (&orig, existing_by_name) {
        (Some(o), _) if o != &norm.name => {
            if existing_by_name.is_some() {
                return Err(AppError::validation(format!("已存在名为「{}」的自建算法", norm.name)));
            }
            let idx = g.custom_algos.iter().position(|c| &c.name == o).ok_or_else(|| AppError::validation(format!("要编辑的自建算法「{}」不存在", o)))?;
            Some(idx)
        }
        (_, Some(idx)) => Some(idx),
        _ => None,
    };
    if target_idx.is_none() && g.custom_algos.len() >= 100 {
        return Err(AppError::validation("自建算法数量已达上限（100 个）"));
    }
    let old_name = target_idx.map(|i| g.custom_algos[i].name.clone());
    match target_idx {
        Some(idx) => g.custom_algos[idx] = norm.clone(),
        None => g.custom_algos.push(norm.clone()),
    }
    // keep algorithm memory / selection consistent when renaming
    if let Some(old) = &old_name {
        if old != &norm.name {
            let mem = g.model.algo_memory.remove(old);
            if let Some(m) = mem {
                g.model.algo_memory.insert(norm.name.clone(), m);
            }
            if g.model.algo_name == *old {
                g.model.algo_name = norm.name.clone();
            }
        }
    }
    if g.model.algo_name == norm.name {
        // The algorithm definition (script / parameters) changed: apply the new defaults.
        g.model.algo_params = crate::custom_algo::to_meta(&norm).defaults;
        g.model.algo_memory.remove(&norm.name);
        g.invalidate();
    }
    let _ = prefs::save_custom_algos(&state.prefs_dir, &g.custom_algos);
    Ok(g.all_algo_metas())
}

#[tauri::command(rename_all = "snake_case")]
pub fn delete_custom_algorithm(state: State<'_, AppState>, name: String) -> AppResult<Vec<AlgoMeta>> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let before = g.custom_algos.len();
    g.custom_algos.retain(|c| c.name != name);
    if g.custom_algos.len() == before {
        return Err(AppError::validation(format!("自建算法「{}」不存在", name)));
    }
    g.model.algo_memory.remove(&name);
    if g.model.algo_name == name {
        let promoted = g.settings.default_algorithm.clone();
        let fallback = if !promoted.is_empty() && promoted != name && g.algo_meta(&promoted).is_some() {
            promoted
        } else {
            algo_meta::default_algo().to_string()
        };
        let defaults = g.algo_meta(&fallback).map(|m| m.defaults).unwrap_or_else(|| json!({}));
        g.model.algo_name = fallback;
        g.model.algo_params = defaults;
        g.invalidate();
    }
    if g.settings.default_algorithm == name {
        g.settings.default_algorithm.clear();
        let s = g.settings.clone();
        let _ = prefs::save_settings(&state.prefs_dir, &s);
    }
    let _ = prefs::save_custom_algos(&state.prefs_dir, &g.custom_algos);
    Ok(g.all_algo_metas())
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_default_algorithm(state: State<'_, AppState>, name: String) -> AppResult<Settings> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    g.set_default_algorithm(&name)?;
    let s = g.settings.clone();
    let _ = prefs::save_settings(&state.prefs_dir, &s);
    Ok(s)
}

// ---------------------------------------------------------------------------
// Params & custom metrics
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub fn list_metrics() -> AppResult<Vec<MetricMeta>> {
    Ok(stats::metric_meta())
}

/// Selectable algorithm-specific metrics for the active (or queried) algorithm.
#[tauri::command(rename_all = "snake_case")]
pub fn algo_metrics_catalog(state: State<'_, AppState>, algo: Option<String>) -> AppResult<AlgoMetricsCatalog> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    let name = algo
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| g.model.algo_name.clone());
    let is_custom = g.custom_algo(&name).is_some();
    if !is_custom && g.algo_meta(&name).is_none() {
        return Err(AppError::validation(format!("未知算法：{}", name)));
    }
    let items = crate::algo_metrics::catalog(&name, is_custom);
    Ok(AlgoMetricsCatalog { algo: name, items })
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_params(state: State<'_, AppState>, patch: Value) -> AppResult<ParamsView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(g.set_params(&patch))
}

#[tauri::command(rename_all = "snake_case")]
pub fn list_custom_metrics(state: State<'_, AppState>) -> AppResult<Vec<CustomMetric>> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(g.custom_metrics.clone())
}

#[tauri::command(rename_all = "snake_case")]
pub fn validate_custom_metric(expr: String) -> AppResult<ExprCheck> {
    // accepts the V1.4 aggregate dialect (mean(), std(), quantile(95), prob_gt(100), …) and V3 x-expressions
    match crate::formula::parse_custom(&expr) {
        Err(e) => Ok(ExprCheck { ok: false, value: None, pos: Some(e.pos), message: e.message }),
        Ok(_) => {
            use rand::SeedableRng;
            let mut rng = rand::rngs::StdRng::seed_from_u64(12345);
            let sample = crate::dist::sample("norm", &[0.0, 1.0], 1000, &mut rng).unwrap_or_default();
            match crate::formula::eval_custom_over(&expr, &sample) {
                Ok(v) => Ok(ExprCheck { ok: true, value: if v.is_finite() { Some(v) } else { None }, pos: None, message: String::new() }),
                Err(m) => Ok(ExprCheck { ok: false, value: None, pos: None, message: m }),
            }
        }
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn save_custom_metric(state: State<'_, AppState>, m: CustomMetric) -> AppResult<Vec<CustomMetric>> {
    let name = m.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::validation("指标名称不能为空"));
    }
    if name.chars().count() > 24 {
        return Err(AppError::validation("指标名称不能超过 24 个字符"));
    }
    if name.contains(':') {
        return Err(AppError::validation("指标名称不能包含冒号"));
    }
    if m.expr.chars().count() > 400 {
        return Err(AppError::validation("表达式不能超过 400 个字符"));
    }
    crate::formula::parse(&m.expr).map_err(|e| AppError::formula(e.message, e.pos))?;
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    if g.custom_metrics.iter().any(|c| c.name == name) {
        return Err(AppError::validation(format!("自定义指标「{}」已存在", name)));
    }
    let key = format!("custom:{}", name);
    let cm = CustomMetric { name: name.clone(), expr: m.expr.trim().to_string(), description: m.description.trim().to_string(), key: key.clone() };
    g.custom_metrics.push(cm);
    if !g.params.metrics.contains(&key) {
        g.params.metrics.push(key);
    }
    g.invalidate();
    let _ = prefs::save_custom_metrics(&state.prefs_dir, &g.custom_metrics);
    Ok(g.custom_metrics.clone())
}

#[tauri::command(rename_all = "snake_case")]
pub fn delete_custom_metric(state: State<'_, AppState>, name: String) -> AppResult<Vec<CustomMetric>> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    g.custom_metrics.retain(|c| c.name != name);
    let key = format!("custom:{}", name);
    g.params.metrics.retain(|m| m != &key);
    g.invalidate();
    let _ = prefs::save_custom_metrics(&state.prefs_dir, &g.custom_metrics);
    Ok(g.custom_metrics.clone())
}

#[tauri::command(rename_all = "snake_case")]
pub fn precheck(state: State<'_, AppState>) -> AppResult<Precheck> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(g.precheck())
}

// ---------------------------------------------------------------------------
// Run & results
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub async fn run_simulation(app: AppHandle, state: State<'_, AppState>) -> AppResult<RunSummary> {
    if state.running.swap(true, Ordering::SeqCst) {
        return Err(AppError::state("已有模拟正在运行"));
    }
    state.cancel.store(false, Ordering::SeqCst);
    let inner = state.inner.clone();
    let cancel = state.cancel.clone();
    let running = state.running.clone();
    let res = tauri::async_runtime::spawn_blocking(move || -> AppResult<RunSummary> {
        let plan = {
            let mut g = inner.lock().map_err(|_| lock_err())?;
            g.build_plan()?
        };
        let t0 = Instant::now();
        let app_cb = app.clone();
        let last_emit = std::sync::Mutex::new(std::time::Instant::now() - std::time::Duration::from_secs(1));
        let cb = move |phase: &str, pct: f64| {
            let now = std::time::Instant::now();
            let fire = if phase == "conv" {
                true
            } else if let Ok(mut le) = last_emit.lock() {
                if now.duration_since(*le).as_millis() >= 50 {
                    *le = now;
                    true
                } else {
                    false
                }
            } else {
                false
            };
            if fire {
                let _ = app_cb.emit("run_progress", json!({"phase": phase, "pct": pct}));
            }
        };
        let out = match engine::run(&plan, &cancel, &cb) {
            Ok(o) => o,
            Err(e) => {
                running.store(false, Ordering::SeqCst);
                cancel.store(false, Ordering::SeqCst);
                return Err(e);
            }
        };
        let elapsed = t0.elapsed().as_millis() as u64;
        let mut g = inner.lock().map_err(|_| lock_err())?;
        g.run_id += 1;
        let run_id = g.run_id;
        let algo_name = if plan.mode == Mode::Algorithm { plan.algo_name.clone() } else { String::new() };
        let mut meta = state::make_meta(run_id, plan.mode, algo_name.clone(), plan.n_trials as u64, plan.seed, elapsed);
        meta.sampling_engine = plan.sampling_engine.clone();
        if plan.mode == Mode::Formula {
            meta.formula_expr = plan.formula_expr.clone();
        }
        if plan.mode == Mode::Algorithm {
            meta.algorithm_params = Some(plan.algo_params.clone());
        }
        let summary = RunSummary {
            run_id,
            status: "done".into(),
            elapsed_ms: elapsed,
            mode: meta.mode.clone(),
            algorithm: algo_name,
            n_trials: plan.n_trials as u64,
            seed_used: plan.seed,
            variables: out.variables.clone(),
            dist_source: out.dist_source.clone(),
            warnings: out.warnings.clone(),
            stale: false,
            n_rows: out.rows.len(),
        };
        g.params.seed = Some(plan.seed);
        g.commit_run(out, meta);
        running.store(false, Ordering::SeqCst);
        cancel.store(false, Ordering::SeqCst);
        let _ = app.emit("state_stale", json!({"stale": false, "reason": "done"}));
        Ok(summary)
    })
    .await
    .map_err(|e| {
        state.running.store(false, Ordering::SeqCst);
        AppError::internal(format!("运行线程失败：{}", e))
    })?;
    res
}

#[tauri::command(rename_all = "snake_case")]
pub fn cancel_run(state: State<'_, AppState>) -> AppResult<bool> {
    let was = state.running.load(Ordering::SeqCst);
    state.cancel.store(true, Ordering::SeqCst);
    Ok(was)
}

#[tauri::command(rename_all = "snake_case")]
pub fn get_results(state: State<'_, AppState>) -> AppResult<ResultsView> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    g.results_view()
}

#[tauri::command(rename_all = "snake_case")]
pub fn get_diagnostics(state: State<'_, AppState>) -> AppResult<Diagnostics> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(g.diagnostics())
}

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub async fn save_project(state: State<'_, AppState>, path: Option<String>) -> AppResult<SavedPath> {
    let chosen = match path {
        Some(p) if !p.trim().is_empty() => p,
        _ => {
            let picked = rfd::AsyncFileDialog::new()
                .add_filter("数统项目", &["stproj"])
                .set_file_name("项目.stproj")
                .set_title("保存项目")
                .save_file()
                .await;
            match picked {
                Some(f) => {
                    let mut p = f.path().to_string_lossy().to_string();
                    if !p.to_lowercase().ends_with(".stproj") {
                        p.push_str(".stproj");
                    }
                    p
                }
                None => return Err(AppError::cancelled()),
            }
        }
    };
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    sync_active_sheet(&mut g); // V5.1 M6: persist latest edits into the active workbook sheet
    let r = project::save_project(&mut g, std::path::Path::new(&chosen))?;
    // Recent-projects bookkeeping never affects the save result.
    let _ = crate::recent::record(&state.prefs_dir, &r.path);
    Ok(r)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn open_project(state: State<'_, AppState>, path: Option<String>) -> AppResult<ProjectOpen> {
    let chosen = match path {
        Some(p) if !p.trim().is_empty() => p,
        _ => {
            let picked = rfd::AsyncFileDialog::new()
                .add_filter("数统项目", &["stproj"])
                .set_title("打开项目")
                .pick_file()
                .await;
            match picked {
                Some(f) => f.path().to_string_lossy().to_string(),
                None => return Err(AppError::cancelled()),
            }
        }
    };
    let doc = project::read_doc(std::path::Path::new(&chosen))?;
    let data_path = project::doc_data_path(&doc);
    let exists = !data_path.is_empty() && std::path::Path::new(&data_path).exists();
    if !exists {
        let mut g = state.inner.lock().map_err(|_| lock_err())?;
        g.pending_project = Some(state::PendingProject { doc: doc.clone(), project_path: chosen.clone() });
        let p = std::path::Path::new(&data_path);
        return Ok(ProjectOpen {
            ok: false,
            path: chosen,
            warnings: Vec::new(),
            relocation: Some(RelocationInfo {
                path: data_path.clone(),
                file_name: p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default(),
                size: doc.pointer("/data/size").and_then(|v| v.as_u64()).unwrap_or(0),
                mtime: doc.pointer("/data/mtime").and_then(|v| v.as_f64()).unwrap_or(0.0),
            }),
        });
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let r = project::open_from_doc(&mut g, &doc, &chosen, std::path::Path::new(&data_path))?;
    // Only the branch that actually opened the project is remembered (relocation returns above).
    let _ = crate::recent::record(&state.prefs_dir, &chosen);
    Ok(r)
}

#[tauri::command(rename_all = "snake_case")]
pub fn relocate_data(state: State<'_, AppState>, path: String) -> AppResult<ProjectOpen> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let pending = g.pending_project.clone().ok_or_else(|| AppError::project("没有待重定位的项目"))?;
    let p = std::path::Path::new(&path);
    if !p.exists() {
        return Err(AppError::io(format!("文件不存在：{}", path)));
    }
    match project::open_from_doc(&mut g, &pending.doc, &pending.project_path, p) {
        Ok(mut r) => {
            g.pending_project = None;
            let _ = crate::recent::record(&state.prefs_dir, &pending.project_path);
            // size / mtime mismatch → warning only
            let rec_size = pending.doc.pointer("/data/size").and_then(|v| v.as_u64()).unwrap_or(0);
            let cur_size = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
            if rec_size > 0 && rec_size != cur_size {
                r.warnings.push("重定位的数据文件大小与原项目记录不一致，请核对数据".into());
            }
            Ok(r)
        }
        Err(e) => Err(e),
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn abort_open_project(state: State<'_, AppState>) -> AppResult<bool> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    g.pending_project = None;
    Ok(true)
}

// ---------------------------------------------------------------------------
// Recent projects (F1)
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub fn recent_projects(state: State<'_, AppState>) -> AppResult<Vec<RecentProject>> {
    Ok(crate::recent::list(&state.prefs_dir))
}

#[tauri::command(rename_all = "snake_case")]
pub fn recent_remove(state: State<'_, AppState>, path: String) -> AppResult<Vec<RecentProject>> {
    Ok(crate::recent::remove(&state.prefs_dir, &path))
}

#[tauri::command(rename_all = "snake_case")]
pub fn recent_clear(state: State<'_, AppState>) -> AppResult<Vec<RecentProject>> {
    Ok(crate::recent::clear(&state.prefs_dir))
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

fn collect_samples(state: &AppState) -> Option<Vec<(String, Vec<f64>)>> {
    // V1.4 semantics: exported sample detail = OUTPUT samples (one column per result variable)
    let g = state.inner.lock().ok()?;
    g.result.as_ref().map(|r| r.outputs.clone())
}

fn collect_sens(state: &AppState) -> Option<Sensitivity> {
    let g = state.inner.lock().ok()?;
    g.result.as_ref().and_then(|r| r.sens.clone())
}

#[tauri::command(rename_all = "snake_case")]
pub fn export_results(state: State<'_, AppState>, fmt: String, dir: Option<String>, base_name: Option<String>) -> AppResult<ExportOut> {
    let d = dir.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| default_dir(&state));
    let view = {
        let g = state.inner.lock().map_err(|_| lock_err())?;
        let mut v = g.results_view()?;
        if v.edited.applied {
            // export original results unless edited
            if let Some(r) = &g.result {
                v.rows = r.rows.clone();
            }
        }
        v
    };
    let samples = collect_samples(&state);
    let sens = collect_sens(&state);
    let base = base_name.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| export::default_name("result", view.variables.first().map(|s| s.as_str()).unwrap_or("")));
    let out = export::export_results(&fmt, &d, &base, &view, samples.as_deref(), sens.as_ref())?;
    if let Ok(mut g) = state.inner.lock() {
        g.settings.last_export_dir = d;
    }
    Ok(out)
}

#[tauri::command(rename_all = "snake_case")]
pub fn export_edited(state: State<'_, AppState>, fmt: String, dir: Option<String>, base_name: Option<String>) -> AppResult<ExportOut> {
    let d = dir.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| default_dir(&state));
    let (rows, vars, meta) = {
        let g = state.inner.lock().map_err(|_| lock_err())?;
        let meta = g.result.as_ref().map(|r| r.meta.clone()).unwrap_or_default();
        match &g.edit {
            Some(sm) => (sm.to_result_rows(), sm.to_result_rows().first().map(|r| r.variable.clone()).unwrap_or_else(|| "编辑".into()), meta),
            None => {
                let v = g.results_view()?;
                let first = v.variables.first().cloned().unwrap_or_else(|| "统计".into());
                (v.rows, first, meta)
            }
        }
    };
    let view = ResultsView {
        meta,
        variables: vec![vars.clone()],
        rows,
        kpis: Vec::new(),
        mini_hist: Default::default(),
        edited: EditedInfo { applied: true, ..Default::default() },
        algo_metrics: Vec::new(),
    };
    let base = base_name.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| export::default_name("edited", &vars));
    let out = export::export_results(&fmt, &d, &base, &view, None, None)?;
    if let Ok(mut g) = state.inner.lock() {
        g.settings.last_export_dir = d;
    }
    Ok(out)
}

/// V5.2 M4: export ALL workbook sheets to one typed XLSX file.
#[tauri::command(rename_all = "snake_case")]
pub fn export_workbook_xlsx(state: State<'_, AppState>, dir: Option<String>, base_name: Option<String>) -> AppResult<ExportOut> {
    let t0 = Instant::now();
    let d = dir.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| default_dir(&state));
    let sheets = {
        let mut g = state.inner.lock().map_err(|_| lock_err())?;
        sync_active_sheet(&mut g);
        // Refresh cached formula results across all sheets before writing cached values.
        if !g.workbook.sheets.is_empty() {
            let names = g.defined_names.clone();
            for sm in &mut g.workbook.sheets { sm.sync_defined_names(&names); }
            for _ in 0..2 {
                for i in 0..g.workbook.sheets.len() {
                    let mut sm = g.workbook.sheets[i].clone();
                    sm.recalculate_in_workbook(&g.workbook, i);
                    g.workbook.sheets[i] = sm;
                }
            }
        }
        let mut out: Vec<export::XlsxSheet> = Vec::new();
        if g.workbook.sheets.is_empty() {
            if let Some(sm) = &g.edit {
                out.push(xlsx_sheet_from_model(sm, "Sheet1"));
            }
        } else {
            for (i, sm) in g.workbook.sheets.iter().enumerate() {
                let name = g.workbook.names.get(i).cloned().unwrap_or_else(|| format!("Sheet{}", i + 1));
                out.push(xlsx_sheet_from_model(sm, &name));
            }
        }
        out
    };
    if sheets.is_empty() {
        return Err(AppError::state("编辑副本未打开"));
    }
    let base = base_name.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| export::default_name("edited", "工作簿"));
    let d = export::ensure_dir(&d)?;
    let path = d.join(format!("{}.xlsx", export::sanitize_name(&base)));
    // V5.4 M6: floating in-sheet chart objects are intentionally NOT embedded in the XLSX
    // export (xlsxwriter chart embedding is out of scope); cells, styles and CF rules export
    // as before. Pivot view state is view-only and never exported as cells either.
    let bytes = export::export_workbook_sheets_typed(&path, &sheets, &base)?;
    if let Ok(mut g) = state.inner.lock() {
        g.settings.last_export_dir = d.to_string_lossy().to_string();
    }
    Ok(ExportOut {
        files: vec![path.to_string_lossy().to_string()],
        bytes,
        elapsed_ms: t0.elapsed().as_millis() as u64,
    })
}

fn xlsx_sheet_from_model(sm: &sheet::SheetModel, name: &str) -> export::XlsxSheet {
    use crate::sheet::CellKind;
    use export::{XlsxStyle, XlsxValue};
    let mut rows = Vec::with_capacity(sm.rows);
    let mut styles = Vec::with_capacity(sm.rows);
    for r in 0..sm.rows {
        let mut rv = Vec::with_capacity(sm.n_cols());
        let mut sv = Vec::with_capacity(sm.n_cols());
        for c in 0..sm.n_cols() {
            let cell = &sm.cells[r][c];
            let val = match cell.kind {
                CellKind::Blank => XlsxValue::Blank,
                CellKind::Num => XlsxValue::Num(cell.value),
                CellKind::Text => XlsxValue::Text(cell.raw.clone()),
                CellKind::Formula => XlsxValue::Formula {
                    expr: cell.raw.trim_start_matches('=').to_string(),
                    cached: Some(cell.display.clone()),
                },
            };
            let st = &sm.styles[r][c];
            rv.push(val);
            sv.push(XlsxStyle {
                bold: st.bold,
                italic: st.italic,
                color: st.color.clone(),
                bg: st.bg.clone(),
                numfmt: st.numfmt.clone(),
                font: st.font.clone(),
                font_size: st.font_size,
                underline: st.underline,
                align: st.align.clone(),
                valign: st.valign.clone(),
                wrap: st.wrap,
                rotation: st.text_rotation,
                border_style: st.border_style.clone(),
                border_width: st.border_width,
                border_color: st.border_color.clone(),
            });
        }
        rows.push(rv);
        styles.push(sv);
    }
    let n_cols = sm.n_cols();
    let mut col_widths = vec![0.0; n_cols];
    for (&c, &w) in &sm.col_widths {
        if c < n_cols && w > 0.0 && w.is_finite() {
            col_widths[c] = w / export::PX_PER_CHAR_WIDTH;
        }
    }
    // SheetModel row_heights are 0-based px; XlsxSheet.row_heights are pt parallel to `rows`.
    let mut row_heights = vec![0.0; sm.rows];
    for (&r, &h) in &sm.row_heights {
        if r < sm.rows && h > 0.0 && h.is_finite() {
            row_heights[r] = h * export::PT_PER_PX;
        }
    }
    export::XlsxSheet {
        name: name.to_string(),
        header: sm.cols.clone(),
        rows,
        styles,
        freeze: (sm.freeze.rows as u32, sm.freeze.cols as u16),
        merges: sm.merges.clone(),
        col_widths,
        row_heights,
        comments: sm.comments.iter().map(|(&(r, c), t)| (r, c, t.clone())).collect(),
        links: sm.links.iter().map(|(&(r, c), l)| (r, c, l.url.clone(), l.display.clone())).collect(),
    }
}

#[tauri::command(rename_all = "snake_case")]
pub async fn pick_directory(current: Option<String>) -> AppResult<Option<String>> {
    let mut dlg = rfd::AsyncFileDialog::new().set_title("选择目录");
    if let Some(c) = &current {
        if !c.trim().is_empty() {
            dlg = dlg.set_directory(c);
        }
    }
    let picked = dlg.pick_folder().await;
    Ok(picked.map(|f| f.path().to_string_lossy().to_string()))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn pick_file(current: Option<String>) -> AppResult<Option<String>> {
    let mut dlg = rfd::AsyncFileDialog::new().set_title("选择文件");
    if let Some(c) = &current {
        if let Ok(p) = std::fs::canonicalize(c) {
            if let Some(dir) = p.parent() {
                dlg = dlg.set_directory(dir);
            }
        }
    }
    let picked = dlg.pick_file().await;
    Ok(picked.map(|f| f.path().to_string_lossy().to_string()))
}

#[tauri::command(rename_all = "snake_case")]
pub fn default_export_name(kind: String, what: Option<String>) -> AppResult<String> {
    Ok(export::default_name(&kind, what.as_deref().unwrap_or("")))
}

/// Export the rasterised report pages (JPEG base64, one per page) as an image-only PDF.
#[tauri::command(rename_all = "snake_case")]
pub fn export_pdf_report(
    state: State<'_, AppState>,
    dir: Option<String>,
    base_name: Option<String>,
    title: Option<String>,
    pages: Vec<String>,
) -> AppResult<ExportOut> {
    let t0 = Instant::now();
    if pages.is_empty() {
        return Err(AppError::validation("报告内容为空"));
    }
    if pages.len() > 30 {
        return Err(AppError::validation("报告页数超出上限（30）"));
    }
    let mut imgs: Vec<crate::pdf::PdfPageImage> = Vec::with_capacity(pages.len());
    for (i, p) in pages.iter().enumerate() {
        let raw = p.trim();
        let raw = raw
            .strip_prefix("data:image/jpeg;base64,")
            .or_else(|| raw.strip_prefix("data:image/jpg;base64,"))
            .unwrap_or(raw);
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(raw)
            .map_err(|_| AppError::validation(format!("第 {} 页图像数据无效", i + 1)))?;
        let (w, h) = crate::pdf::jpeg_size(&bytes).ok_or_else(|| AppError::validation(format!("第 {} 页图像数据无效", i + 1)))?;
        imgs.push(crate::pdf::PdfPageImage { jpeg: bytes, width: w, height: h });
    }
    let d = dir.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| default_dir(&state));
    let dataset = state.inner.lock().ok().map(|g| g.schema_view().dataset).unwrap_or_default();
    let d = export::ensure_dir(&d)?;
    let base = base_name.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| export::default_name("report", &dataset));
    let base = export::sanitize_name(&base);
    let path = d.join(format!("{}.pdf", base));
    let title_s = title.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| base.clone());
    let bytes = crate::pdf::write_pdf(&path, &title_s, crate::APP_VERSION, &imgs)?;
    if let Ok(mut g) = state.inner.lock() {
        g.settings.last_export_dir = d.to_string_lossy().to_string();
    }
    Ok(ExportOut {
        files: vec![path.to_string_lossy().to_string()],
        bytes,
        elapsed_ms: t0.elapsed().as_millis() as u64,
    })
}

// ---------------------------------------------------------------------------
// Standalone chart-studio window (F3)
// ---------------------------------------------------------------------------

/// Open (or focus) the single standalone free-drawing window（独立窗口做图，手动绘图）.
///
/// This is intentionally a different product from 做图工坊 (automatic charting): the window
/// hosts `draw.html`, a manual scientific drawing board where the user draws shapes/text.
///
/// IMPORTANT: this command MUST be `async`. `WebviewWindowBuilder::build()` has to be driven by
/// the main event loop; calling it from a *synchronous* command deadlocks (see V3.6 D1).
#[tauri::command(rename_all = "snake_case")]
pub async fn open_draw_window(app: AppHandle) -> AppResult<StudioWindowInfo> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    const LABEL: &str = "draw";
    const TITLE: &str = "数统 · 独立窗口做图";
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(StudioWindowInfo { created: false, label: LABEL.into(), title: TITLE.into() });
    }
    let w = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("draw.html".into()))
        .title(TITLE)
        .inner_size(1280.0, 860.0)
        .min_inner_size(1000.0, 680.0)
        .resizable(true)
        .center()
        .build()
        .map_err(|e| AppError::internal(format!("打开独立绘图窗口失败：{}", e)))?;
    let _ = w.set_focus();
    Ok(StudioWindowInfo { created: true, label: LABEL.into(), title: TITLE.into() })
}

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub fn chart_catalog() -> AppResult<ChartCatalog> {
    Ok(chart::catalog())
}

/// V4.0: read-only source enumeration for the standalone draw window.
#[tauri::command(rename_all = "snake_case")]
pub fn chart_source_meta(state: State<'_, AppState>) -> AppResult<ChartSourceMeta> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(chart::source_meta(&g))
}

#[tauri::command(rename_all = "snake_case")]
pub fn chart_data(state: State<'_, AppState>, req: ChartRequest) -> AppResult<ChartData> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    chart::chart_data(&g, &req)
}

#[tauri::command(rename_all = "snake_case")]
pub fn save_chart_export(state: State<'_, AppState>, ext: String, payload: String, dir: Option<String>, base_name: Option<String>) -> AppResult<SavedPath> {
    let d = dir.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| default_dir(&state));
    let base = base_name.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| export::default_name("chart", "chart"));
    let ext_norm = ext.trim_start_matches('.').to_ascii_lowercase();
    let bytes: Vec<u8> = if matches!(ext_norm.as_str(), "png" | "jpg" | "jpeg") {
        let raw = payload.strip_prefix("data:image/png;base64,").or_else(|| payload.strip_prefix("data:image/jpeg;base64,")).unwrap_or(&payload);
        base64::engine::general_purpose::STANDARD.decode(raw).map_err(|e| AppError::validation(format!("图片数据无效：{}", e)))?
    } else {
        payload.into_bytes()
    };
    let saved = export::write_bytes(&d, &base, &ext_norm, &bytes)?;
    if let Ok(mut g) = state.inner.lock() {
        g.settings.last_export_dir = d;
    }
    Ok(saved)
}

#[tauri::command(rename_all = "snake_case")]
pub fn export_chart_csv(state: State<'_, AppState>, req: ChartRequest, dir: Option<String>, base_name: Option<String>) -> AppResult<SavedPath> {
    let d = dir.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| default_dir(&state));
    let data = {
        let g = state.inner.lock().map_err(|_| lock_err())?;
        chart::chart_data(&g, &req)?
    };
    let base = base_name.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| export::default_name("chart", &req.kind));
    let saved = export::write_chart_csv(&d, &base, &data)?;
    if let Ok(mut g) = state.inner.lock() {
        g.settings.last_export_dir = d;
    }
    Ok(saved)
}

// ---------------------------------------------------------------------------
// Editor (sheet)
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub fn editor_open(state: State<'_, AppState>) -> AppResult<EditorMeta> {
    // NOTE: everything must be read from the single MutexGuard held here — calling another
    // helper that locks `state.inner` again would deadlock (std::sync::Mutex is not re-entrant).
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    if g.edit.is_none() {
        let rows = g.results_view()?.rows;
        let sm = sheet::open_sheet(&rows);
        if g.workbook.sheets.is_empty() {
            g.workbook.sheets.push(sm.clone());
            g.workbook.names.push("Sheet1".into());
            g.workbook.active = 0;
        }
        while g.workbook.colors.len() < g.workbook.names.len() { g.workbook.colors.push(String::new()); }
        g.edit = Some(sm);
    }
    // V5.2 M5: apply single-sheet comments/links staged by `open_from_doc`.
    g.apply_pending_sheet_annotations();
    // V6.4 E1: apply XLSX style sidecar at the lowest priority (D-64-03).
    g.apply_pending_xlsx_styles();
    let cfg = g.settings.editor.clone();
    let col_w = vec![cfg.first_col_w, cfg.col_w, cfg.col_w, cfg.col_w, cfg.col_w];
    let wb = if g.workbook.names.is_empty() {
        Some(crate::model::WorkbookView { names: vec!["Sheet1".into()], active: 0, sheet: "Sheet1".into(), colors: vec![String::new()] })
    } else { Some(g.workbook.view()) };
    let sm = g.edit.as_ref().ok_or_else(|| AppError::internal("编辑副本创建失败"))?;
    let mut meta = sm.meta(col_w, cfg.row_h);
    meta.workbook = wb;
    meta.defined_names = g.defined_names.clone();
    Ok(meta)
}

/// V5.1 M6: sync the active edit shortcut into the workbook and re-evaluate cross-sheet
/// formulas across all sheets (two passes cover chained cross-sheet references).
/// V5.3 M4: sync workbook defined names into every sheet before recalculation.
fn sync_and_recalc_workbook(g: &mut crate::state::AppInner) {
    sync_active_sheet(g);
    if g.workbook.sheets.is_empty() { return; }
    for sm in &mut g.workbook.sheets { sm.sync_defined_names(&g.defined_names); }
    for _ in 0..2 {
        for i in 0..g.workbook.sheets.len() {
            let mut sm = g.workbook.sheets[i].clone();
            sm.recalculate_in_workbook(&g.workbook, i);
            g.workbook.sheets[i] = sm;
        }
    }
    g.edit = Some(g.workbook.sheets[g.workbook.active].clone());
}

/// V5.3 M6: resolve validation `list` sources (`D1:D10`, `Data!A1:A10`) into options
/// using the same sheet-resolution rules as cross-sheet formulas.
fn expand_validation_sources(pg: &mut EditorPage, g: &crate::state::AppInner, active_idx: usize) {
    for rule in &mut pg.validations {
        if rule.kind != "list" { continue; }
        let src = match rule.source.as_deref() {
            Some(s) if !s.trim().is_empty() => s.trim(),
            _ => continue,
        };
        let Some((sh, a, b)) = sheet::parse_named_ref(src) else { continue };
        let (tm, found) = match sh {
            None => (g.workbook.sheets.get(active_idx), true),
            Some(name) => match g.workbook.names.iter().position(|n| n.eq_ignore_ascii_case(&name)) {
                Some(i) => (g.workbook.sheets.get(i), true),
                None => (None, false),
            },
        };
        if !found { continue; }
        let Some(tm) = tm else { continue };
        let (r1, c1) = a;
        let (r2, c2) = b.unwrap_or(a);
        let mut items = Vec::new();
        for r in r1..=r2 {
            for c in c1..=c2 {
                if r >= tm.rows || c >= tm.n_cols() { continue; }
                let txt = tm.styled_display(r, c);
                if !txt.is_empty() && !items.contains(&txt) { items.push(txt); }
            }
        }
        rule.items = items;
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_page(state: State<'_, AppState>, offset: Option<u32>, limit: Option<u32>) -> AppResult<EditorPage> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    if g.edit.is_none() { return Err(AppError::state("编辑副本未打开")); }
    sync_and_recalc_workbook(&mut g);
    let sm = g.edit.as_ref().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    let mut pg = sm.page(offset.unwrap_or(0) as usize, limit.unwrap_or(40) as usize);
    let active = g.workbook.active;
    expand_validation_sources(&mut pg, &g, active);
    Ok(pg)
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_set(state: State<'_, AppState>, row: u32, col: u32, text: String) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, 0)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    if row == 0 || col == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    { let pt = sm.set((row - 1) as usize, (col - 1) as usize, &text); tag_ok(&mut g, "editor_set", pt) }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_undo(state: State<'_, AppState>) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_PROTECT_UNDO)?;
    let pt = {
        let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
        sm.undo()
    };
    sync_active_sheet(&mut g);
    Ok(pt)
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_redo(state: State<'_, AppState>) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_PROTECT_UNDO)?;
    let pt = {
        let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
        sm.redo()
    };
    sync_active_sheet(&mut g);
    Ok(pt)
}

fn rc1(v: u32) -> usize {
    if v == 0 { 0 } else { (v - 1) as usize }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_set_range(
    state: State<'_, AppState>,
    row: u32,
    col: u32,
    block: Vec<Vec<String>>,
    src_row: Option<u32>,
    src_col: Option<u32>,
    as_text: Option<bool>,
) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, 0)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    if row == 0 || col == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    // Relative-reference shifting only happens for internal copy/paste (both source coords given).
    let src = match (src_row.filter(|v| *v >= 1), src_col.filter(|v| *v >= 1)) {
        (Some(sr), Some(sc)) => Some(((sr - 1) as usize, (sc - 1) as usize)),
        _ => None,
    };
    { let pt = sm.set_range_shift(rc1(row), rc1(col), &block, src, as_text.unwrap_or(false)); tag_ok(&mut g, "editor_set_range", pt) }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_freeze(state: State<'_, AppState>, rows: u32, cols: u32) -> AppResult<EditorPatch> {
    if rows > 50 || cols > 50 {
        return Err(AppError::validation("冻结行列数需在 0–50 之间"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    Ok(sm.set_freeze(rows as usize, cols as usize))
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_cf_add(
    state: State<'_, AppState>,
    kind: String,
    r0: u32,
    c0: u32,
    r1: u32,
    c1: u32,
    op: Option<String>,
    v1: Option<f64>,
    v2: Option<f64>,
    color: Option<String>,
    colors: Option<Vec<String>>,
) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    sm.cf_add(&kind, [rc1(r0), rc1(c0), rc1(r1), rc1(c1)], op.as_deref(), v1, v2, color.as_deref(), colors.as_deref())
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_cf_clear(state: State<'_, AppState>, r0: u32, c0: u32, r1: u32, c1: u32) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    sm.cf_clear(rc1(r0), rc1(c0), rc1(r1), rc1(c1))
}

/// V4.3 X3: remove one conditional-formatting rule by id.
#[tauri::command(rename_all = "snake_case")]
pub fn editor_cf_remove(state: State<'_, AppState>, id: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    sm.cf_remove_by_id(id)
}

/// V4.3 X3: move one conditional-formatting rule up/down in priority order.
#[tauri::command(rename_all = "snake_case")]
pub fn editor_cf_move(state: State<'_, AppState>, id: u32, dir: String) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    sm.cf_move(id, &dir)
}

/// V5.4 M4: add a conditional-formatting rule of any kind (`topn` / `formula` / `iconset`
/// in addition to the 4 existing kinds; see `SheetModel::cf_add_adv`).
#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::too_many_arguments)]
pub fn editor_cf_add_adv(
    state: State<'_, AppState>,
    r0: u32,
    c0: u32,
    r1: u32,
    c1: u32,
    kind: String,
    color: Option<String>,
    color2: Option<String>,
    color3: Option<String>,
    n: Option<i32>,
    formula: Option<String>,
    icons: Option<Vec<String>>,
) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let names = g.defined_names.clone();
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    // formula 规则可能引用工作簿级名称区域。
    sm.sync_defined_names(&names);
    sm.cf_add_adv(
        &kind,
        [rc1(r0), rc1(c0), rc1(r1), rc1(c1)],
        color.as_deref(),
        color2.as_deref(),
        color3.as_deref(),
        n,
        formula.as_deref(),
        icons.as_deref(),
    )
}

/// V5.4 M5: persist (or clear, when `null`) the pivot configuration of the active sheet.
/// Stored per sheet in `.stproj`; never materialises view cells into the sheet.
#[tauri::command(rename_all = "snake_case")]
pub fn editor_pivot_set(state: State<'_, AppState>, spec: Option<Value>) -> AppResult<()> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    sm.pivot_set(spec);
    Ok(())
}

/// V5.4 M6: add a floating in-sheet chart anchored at 1-based `(row, col)`.
#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::too_many_arguments)]
pub fn editor_chart_add(
    state: State<'_, AppState>,
    row: u32,
    col: u32,
    w: f64,
    h: f64,
    kind: String,
    source: String,
    title: String,
) -> AppResult<EditorPatch> {
    if row == 0 || col == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    sm.chart_add((row - 1) as usize, (col - 1) as usize, w, h, &kind, &source, &title)
}

/// V5.4 M6: patch one floating chart (`anchor_row`, `anchor_col`, `w`, `h`, `kind`,
/// `source`, `title`, `palette`).
#[tauri::command(rename_all = "snake_case")]
pub fn editor_chart_update(state: State<'_, AppState>, id: u32, patch: Value) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    sm.chart_update(id, &patch)
}

/// V5.4 M6: remove one floating chart by id.
#[tauri::command(rename_all = "snake_case")]
pub fn editor_chart_remove(state: State<'_, AppState>, id: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    sm.chart_remove(id)
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_format_painter(state: State<'_, AppState>, src: Vec<u32>, dst: Vec<u32>) -> AppResult<EditorPatch> {
    if src.len() != 4 || dst.len() != 4 {
        return Err(AppError::validation("区域需为 4 个坐标"));
    }
    if src.iter().chain(dst.iter()).any(|v| *v == 0) {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    sm.format_painter(
        [rc1(src[0]), rc1(src[1]), rc1(src[2]), rc1(src[3])],
        [rc1(dst[0]), rc1(dst[1]), rc1(dst[2]), rc1(dst[3])],
    )
}

/// V6.1 E3: convert the optional `width` argument (pt) into `CellStyle.border_width`.
/// `None` / `<= 0` maps to `0.0` (default 1pt, V6.0-equivalent rendering); positive
/// values clamp to `0.5..=4.0`.
fn border_width_arg(width: Option<f64>) -> f32 {
    match width {
        Some(w) if w.is_finite() && w > 0.0 => (w as f32).clamp(0.5, 4.0),
        _ => 0.0,
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_border(
    state: State<'_, AppState>,
    r0: u32, c0: u32, r1: u32, c1: u32,
    edges: String, color: String, style: String,
    width: Option<f64>,
) -> AppResult<EditorPatch> {
    if !matches!(edges.as_str(), "none" | "outer" | "all" | "top" | "bottom" | "left" | "right") {
        return Err(AppError::validation("不支持的边框预设"));
    }
    if !matches!(style.as_str(), "solid" | "dashed" | "dotted") {
        return Err(AppError::validation("不支持的边框线型"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    { let pt = sm.style_border(rc1(r0), rc1(c0), rc1(r1), rc1(c1), &edges, &color, &style, border_width_arg(width)); tag_ok(&mut g, "editor_border", pt) }
}

/// V6.1 E1: persist hidden rows / columns (1-based) for the active result sheet.
#[tauri::command(rename_all = "snake_case")]
pub fn editor_hidden_set(
    state: State<'_, AppState>,
    rows: Vec<u32>,
    cols: Vec<u32>,
) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let pt = {
        let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
        sm.set_hidden(&rows, &cols)?
    };
    sync_active_sheet(&mut g);
    Ok(pt)
}

/// V6.1 E2: apply (`Some(0..=11)`) or clear (`None`) a table-style band (1-based rect).
#[tauri::command(rename_all = "snake_case")]
pub fn editor_table_style_set(
    state: State<'_, AppState>,
    r0: u32, c0: u32, r1: u32, c1: u32,
    style: Option<u32>,
) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let pt = {
        let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
        sm.set_table_style(rc1(r0), rc1(c0), rc1(r1), rc1(c1), style)?
    };
    sync_active_sheet(&mut g);
    Ok(pt)
}

#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::too_many_arguments)]
pub fn editor_validation_add(
    state: State<'_, AppState>,
    r0: u32, c0: u32, r1: u32, c1: u32,
    kind: String, items: Vec<String>, min: Option<f64>, max: Option<f64>,
    allow_blank: bool, message: String, source: Option<String>,
) -> AppResult<EditorPatch> {
    if !matches!(kind.as_str(), "list" | "number" | "date") {
        return Err(AppError::validation("不支持的验证类型"));
    }
    if kind == "list" && items.is_empty() {
        return Err(AppError::validation("列表候选值不能为空"));
    }
    if let (Some(a), Some(b)) = (min, max) {
        if a > b {
            return Err(AppError::validation("下界不能大于上界"));
        }
    }
    let source = source.filter(|s| !s.trim().is_empty()).map(|s| s.trim().to_string());
    if let Some(rt) = &source {
        if sheet::parse_named_ref(rt).is_none() {
            return Err(AppError::validation("候选区域引用无效"));
        }
    }
    let rule = ValidationRule {
        range: [rc1(r0), rc1(c0), rc1(r1), rc1(c1)],
        kind, items, min, max, allow_blank, message, source,
    };
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    Ok(sm.validation_add(rule))
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_validation_clear(state: State<'_, AppState>, r0: u32, c0: u32, r1: u32, c1: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    Ok(sm.validation_clear(rc1(r0), rc1(c0), rc1(r1), rc1(c1)))
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_clear_range(state: State<'_, AppState>, r0: u32, c0: u32, r1: u32, c1: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, 0)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    { let pt = sm.clear_range(rc1(r0), rc1(c0), rc1(r1), rc1(c1)); tag_ok(&mut g, "editor_clear_range", pt) }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_fill(state: State<'_, AppState>, src: Vec<u32>, dst: Vec<u32>, mode: Option<String>) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, 0)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    if src.len() != 4 || dst.len() != 4 {
        return Err(AppError::validation("区域需为 4 个坐标"));
    }
    let m = mode.unwrap_or_else(|| "auto".into());
    { let pt = sm.fill(rc1(src[0]), rc1(src[1]), rc1(src[2]), rc1(src[3]), rc1(dst[0]), rc1(dst[1]), rc1(dst[2]), rc1(dst[3]), &m); tag_ok(&mut g, "editor_fill", pt) }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_style(state: State<'_, AppState>, r0: u32, c0: u32, r1: u32, c1: u32, patch: Value) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    { let pt = sm.style_range(rc1(r0), rc1(c0), rc1(r1), rc1(c1), &patch); tag_ok(&mut g, "editor_style", pt) }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_merge(state: State<'_, AppState>, r0: u32, c0: u32, r1: u32, c1: u32, unmerge: bool) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, 0)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    { let pt = sm.merge_range(rc1(r0), rc1(c0), rc1(r1), rc1(c1), unmerge); tag_ok(&mut g, "editor_merge", pt) }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_insert_rows(state: State<'_, AppState>, at: u32, count: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_INSERT)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    { let pt = sm.insert_rows(rc1(at), count.max(1) as usize); tag_ok(&mut g, "editor_insert_rows", pt) }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_delete_rows(state: State<'_, AppState>, at: u32, count: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_DELETE)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    { let pt = sm.delete_rows(rc1(at), count.max(1) as usize); tag_ok(&mut g, "editor_delete_rows", pt) }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_insert_cols(state: State<'_, AppState>, at: u32, count: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_INSERT)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    { let pt = sm.insert_cols(rc1(at), count.max(1) as usize); tag_ok(&mut g, "editor_insert_cols", pt) }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_delete_cols(state: State<'_, AppState>, at: u32, count: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_DELETE)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    { let pt = sm.delete_cols(rc1(at), count.max(1) as usize); tag_ok(&mut g, "editor_delete_cols", pt) }
}

/// V5.2 M5: set or remove a cell comment (empty `text` removes).
#[tauri::command(rename_all = "snake_case")]
pub fn editor_comment_set(state: State<'_, AppState>, row: u32, col: u32, text: String) -> AppResult<EditorPatch> {
    if row == 0 || col == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    Ok(sm.set_comment(rc1(row), rc1(col), &text))
}

/// V5.2 M5: set or remove a cell hyperlink (empty `url` removes).
#[tauri::command(rename_all = "snake_case")]
pub fn editor_link_set(
    state: State<'_, AppState>,
    row: u32,
    col: u32,
    url: String,
    display: Option<String>,
) -> AppResult<EditorPatch> {
    if row == 0 || col == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    Ok(sm.set_link(rc1(row), rc1(col), &url, display))
}

// ---------------------------------------------------------------------------
// V5.3 M4 — workbook-level defined names (命名区域)
// ---------------------------------------------------------------------------

fn valid_defined_name(name: &str) -> bool {
    let mut cs = name.chars();
    match cs.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' => {}
        _ => return false,
    }
    cs.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.')
}

#[tauri::command(rename_all = "snake_case")]
pub fn name_add(
    state: State<'_, AppState>,
    name: String,
    ref_text: String,
    sheet: Option<String>,
) -> AppResult<Vec<DefinedName>> {
    let nm = name.trim();
    if !valid_defined_name(nm) {
        return Err(AppError::validation("名称须以字母或下划线开头，仅含字母、数字、下划线或点"));
    }
    if sheet::parse_named_ref(nm).is_some() {
        return Err(AppError::validation("名称不能与单元格引用冲突"));
    }
    let rt = ref_text.trim();
    let Some((ref_sheet, a, b)) = sheet::parse_named_ref(rt) else {
        return Err(AppError::validation("引用须为 A1、A1:B5、SheetName!A1:B5 或 'My Sheet'!A1"));
    };
    let (r2, c2) = b.unwrap_or(a);
    if r2 >= 1_000_000 || c2 >= 16_384 {
        return Err(AppError::validation("引用区域超出上限"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    if g.defined_names.iter().any(|d| d.name.eq_ignore_ascii_case(nm)) {
        return Err(AppError::validation(format!("名称已存在：{}", nm)));
    }
    let target_sheet = ref_sheet.or_else(|| sheet.clone().filter(|s| !s.trim().is_empty()).map(|s| s.trim().to_string()));
    let canonical = |sh: &str| -> Option<String> {
        if g.workbook.names.is_empty() { return Some(sh.to_string()); }
        g.workbook.names.iter().find(|n| n.eq_ignore_ascii_case(sh)).cloned()
    };
    let target_sheet = match &target_sheet {
        Some(sh) => Some(canonical(sh).ok_or_else(|| AppError::validation(format!("工作表不存在：{}", sh)))?),
        None => None,
    };
    let ref_text = match sheet::split_sheet_prefix(rt) {
        Some((sh, rest)) => format!("{}!{}", canonical(&sh).ok_or_else(|| AppError::validation(format!("工作表不存在：{}", sh)))?, rest),
        None => rt.to_string(),
    };
    g.defined_names.push(DefinedName { name: nm.to_string(), sheet: target_sheet, ref_text });
    sync_and_recalc_workbook(&mut g);
    Ok(g.defined_names.clone())
}

#[tauri::command(rename_all = "snake_case")]
pub fn name_remove(state: State<'_, AppState>, name: String) -> AppResult<Vec<DefinedName>> {
    let nm = name.trim();
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let before = g.defined_names.len();
    g.defined_names.retain(|d| !d.name.eq_ignore_ascii_case(nm));
    if g.defined_names.len() == before {
        return Err(AppError::validation(format!("名称不存在：{}", nm)));
    }
    sync_and_recalc_workbook(&mut g);
    Ok(g.defined_names.clone())
}

#[tauri::command(rename_all = "snake_case")]
pub fn name_list(state: State<'_, AppState>) -> AppResult<Vec<DefinedName>> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(g.defined_names.clone())
}

// ---------------------------------------------------------------------------
// V5.3 M5 — explicit column widths / row heights (undoable)
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub fn editor_col_width(state: State<'_, AppState>, col: u32, width: f64) -> AppResult<EditorPatch> {
    if col == 0 || !width.is_finite() {
        return Err(AppError::validation("列宽参数无效"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    let p = sm.set_col_width(rc1(col), width);
    sync_active_sheet(&mut g);
    Ok(p)
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_row_height(state: State<'_, AppState>, row: u32, height: f64) -> AppResult<EditorPatch> {
    if row == 0 || !height.is_finite() {
        return Err(AppError::validation("行高参数无效"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    let p = sm.set_row_height(rc1(row), height);
    sync_active_sheet(&mut g);
    Ok(p)
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_autofit_col(state: State<'_, AppState>, col: u32) -> AppResult<EditorPatch> {
    if col == 0 { return Err(AppError::validation("行列从 1 开始")); }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    let p = sm.autofit_col(rc1(col));
    sync_active_sheet(&mut g);
    Ok(p)
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_autofit_row(state: State<'_, AppState>, row: u32) -> AppResult<EditorPatch> {
    if row == 0 { return Err(AppError::validation("行列从 1 开始")); }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    let p = sm.autofit_row(rc1(row));
    sync_active_sheet(&mut g);
    Ok(p)
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_dimensions_reset(state: State<'_, AppState>) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    let p = sm.reset_dimensions();
    sync_active_sheet(&mut g);
    Ok(p)
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_sort(state: State<'_, AppState>, r0: u32, c0: u32, r1: u32, c1: u32, col: u32, asc: bool) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_SORT)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    { let pt = sm.sort_range(rc1(r0), rc1(c0), rc1(r1), rc1(c1), rc1(col), asc); tag_ok(&mut g, "editor_sort", pt) }
}

/// V5.2 M6: stable multi-key sort with optional header row preservation.
#[tauri::command(rename_all = "snake_case")]
pub fn editor_sort_multi(
    state: State<'_, AppState>,
    r0: u32,
    c0: u32,
    r1: u32,
    c1: u32,
    keys: Vec<SortKey>,
    has_header: bool,
) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let keys: Vec<(usize, bool)> = keys.iter().map(|k| (rc1(k.col), k.asc)).collect();
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_SORT)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    { let pt = sm.sort_multi(rc1(r0), rc1(c0), rc1(r1), rc1(c1), &keys, has_header); tag_ok(&mut g, "editor_sort_multi", pt) }
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_find(state: State<'_, AppState>, query: String, match_case: bool) -> AppResult<Vec<[usize; 2]>> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.edit.as_ref().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    Ok(sm.find_all(&query, match_case))
}

/// V5.2 M6: advanced find (`mode`: "text" | "regex" | "wildcard").
#[tauri::command(rename_all = "snake_case")]
pub fn editor_find_adv(
    state: State<'_, AppState>,
    query: String,
    match_case: bool,
    mode: String,
    include_formulas: bool,
) -> AppResult<Vec<[usize; 2]>> {
    if !matches!(mode.as_str(), "text" | "regex" | "wildcard") {
        return Err(AppError::validation("不支持的查找模式"));
    }
    let g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.edit.as_ref().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    Ok(sm.find_all_adv(&query, match_case, &mode, include_formulas))
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_replace_all(state: State<'_, AppState>, query: String, replace: String, match_case: bool) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, 0)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    Ok(sm.replace_all(&query, &replace, match_case))
}

/// V5.2 M6: advanced replace (`mode`: "text" | "regex" | "wildcard").
#[tauri::command(rename_all = "snake_case")]
pub fn editor_replace_adv(
    state: State<'_, AppState>,
    query: String,
    replace: String,
    match_case: bool,
    mode: String,
    include_formulas: bool,
) -> AppResult<EditorPatch> {
    if !matches!(mode.as_str(), "text" | "regex" | "wildcard") {
        return Err(AppError::validation("不支持的查找模式"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, 0)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    Ok(sm.replace_all_adv(&query, &replace, match_case, &mode, include_formulas))
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_apply(state: State<'_, AppState>) -> AppResult<ResultsView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, 0)?;
    if g.edit.is_none() {
        return Err(AppError::state("编辑副本未打开"));
    }
    g.edited_applied = true;
    g.results_view()
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_revert(state: State<'_, AppState>) -> AppResult<ResultsView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    g.edited_applied = false;
    g.edit = None;
    g.results_view()
}

#[tauri::command(rename_all = "snake_case")]
pub fn editor_close(state: State<'_, AppState>, discard: bool) -> AppResult<bool> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    if let Some(sm) = &g.edit {
        let dirty = sm.n_edits > 0 || sm.n_manual() > 0 || sm.n_formula() > 0;
        if dirty && !discard {
            return Err(AppError::validation("编辑副本有未应用的修改，请先应用或确认放弃"));
        }
    }
    g.edit = None;
    g.edited_applied = false;
    Ok(true)
}

// ---------------------------------------------------------------------------
// Raw-data Excel-style editor (data configuration step)
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub fn raw_open(state: State<'_, AppState>) -> AppResult<EditorMeta> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    if g.raw_edit.is_none() {
        let ds = g.active_dataset().cloned().ok_or_else(|| AppError::state("请先导入数据"))?;
        let cols: Vec<String> = ds.columns.iter().map(|c| c.name.clone()).collect();
        let mut rows: Vec<Vec<String>> = Vec::with_capacity(ds.n_rows);
        for r in 0..ds.n_rows {
            let mut row = Vec::with_capacity(ds.columns.len());
            for c in &ds.columns {
                row.push(crate::io::cell_display(c, r).unwrap_or_default());
            }
            rows.push(row);
        }
        g.raw_edit = Some(sheet::SheetModel::from_raw(cols, &rows));
    }
    // V6.1 E1/E2: apply raw-drawer hidden dims / table styles staged by `open_from_doc`.
    let rh = g.pending_raw_hidden.clone();
    let rtf = g.pending_raw_table_formats.clone();
    if !rh.rows.is_empty() || !rh.cols.is_empty() || !rtf.is_empty() {
        if let Some(sm) = g.raw_edit.as_mut() {
            if let Ok(h) = sm.normalize_hidden(&rh.rows, &rh.cols) { sm.hidden = h; }
            sm.table_formats = sm.normalize_table_formats(&rtf);
        }
        g.pending_raw_hidden = HiddenDims::default();
        g.pending_raw_table_formats.clear();
    }
    let cfg = g.settings.editor.clone();
    let sm = g.raw_edit.as_ref().ok_or_else(|| AppError::internal("原始数据编辑副本创建失败"))?;
    let ncol = sm.n_cols();
    let col_w: Vec<f64> = (0..ncol).map(|i| if i == 0 { 150.0 } else { cfg.col_w.max(96.0) }).collect();
    Ok(sm.meta(col_w, 28.0))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_page(state: State<'_, AppState>, offset: Option<u32>, limit: Option<u32>) -> AppResult<EditorPage> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_ref().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.page(offset.unwrap_or(0) as usize, limit.unwrap_or(200) as usize))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_set(state: State<'_, AppState>, row: u32, col: u32, text: String) -> AppResult<EditorPatch> {
    if row == 0 || col == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.set(rc1(row), rc1(col), &text))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_set_range(state: State<'_, AppState>, row: u32, col: u32, block: Vec<Vec<String>>, as_text: Option<bool>) -> AppResult<EditorPatch> {
    if row == 0 || col == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(if as_text.unwrap_or(false) {
        sm.set_range_as_text(rc1(row), rc1(col), &block)
    } else {
        sm.set_range(rc1(row), rc1(col), &block)
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_clear_range(state: State<'_, AppState>, r0: u32, c0: u32, r1: u32, c1: u32) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.clear_range(rc1(r0), rc1(c0), rc1(r1), rc1(c1)))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_fill(state: State<'_, AppState>, src: Vec<u32>, dst: Vec<u32>, mode: Option<String>) -> AppResult<EditorPatch> {
    if src.len() != 4 || dst.len() != 4 {
        return Err(AppError::validation("区域需为 4 个坐标"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    let m = mode.unwrap_or_else(|| "auto".into());
    Ok(sm.fill(rc1(src[0]), rc1(src[1]), rc1(src[2]), rc1(src[3]), rc1(dst[0]), rc1(dst[1]), rc1(dst[2]), rc1(dst[3]), &m))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_insert_rows(state: State<'_, AppState>, at: u32, count: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.insert_rows(rc1(at), count.max(1) as usize))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_delete_rows(state: State<'_, AppState>, at: u32, count: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.delete_rows(rc1(at), count.max(1) as usize))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_insert_cols(state: State<'_, AppState>, at: u32, count: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.insert_cols(rc1(at), count.max(1) as usize))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_delete_cols(state: State<'_, AppState>, at: u32, count: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.delete_cols(rc1(at), count.max(1) as usize))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_rename_col(state: State<'_, AppState>, col: u32, name: String) -> AppResult<EditorPatch> {
    if col == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.rename_col_at(rc1(col), &name))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_sort(state: State<'_, AppState>, r0: u32, c0: u32, r1: u32, c1: u32, col: u32, asc: bool) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 || col == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.sort_range(rc1(r0), rc1(c0), rc1(r1), rc1(c1), rc1(col), asc))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_find(state: State<'_, AppState>, query: String, match_case: bool) -> AppResult<Vec<[usize; 2]>> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_ref().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.find_all(&query, match_case))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_replace_all(state: State<'_, AppState>, query: String, replace: String, match_case: bool) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.replace_all(&query, &replace, match_case))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_undo(state: State<'_, AppState>) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.undo())
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_redo(state: State<'_, AppState>) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.redo())
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_apply(state: State<'_, AppState>) -> AppResult<SchemaView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let raw = {
        let sm = g.raw_edit.as_ref().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
        crate::clean::RawData { headers: sm.cols.clone(), rows: sm.to_raw_rows() }
    };
    g.apply_raw_table(&raw, &state.prefs_dir)?;
    Ok(g.schema_view())
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_close(state: State<'_, AppState>) -> AppResult<bool> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    g.raw_edit = None;
    Ok(true)
}

// V3.9 SH1: thin raw_* mirrors of the editor_* style / border / validation / freeze commands.
// raw_style deliberately excludes numfmt: raw_apply -> to_raw_rows -> styled_display would
// rewrite the original dataset text with formatted display strings.

fn check_raw_style_patch(patch: &Value) -> AppResult<()> {
    if let Some(obj) = patch.as_object() {
        if obj.contains_key("numfmt") {
            return Err(AppError::validation("raw 抽屉暂不支持数字格式"));
        }
        // V6.0 D-09 / V6.2 E2: allow layout extras + text direction, still reject
        // `numfmt`, `font` / `font_size` (U259).
        for key in obj.keys() {
            if !matches!(key.as_str(),
                "bold" | "italic" | "align" | "color" | "bg"
                | "wrap" | "underline" | "indent" | "valign"
                | "text_rotation" | "vertical_text"
            ) {
                return Err(AppError::validation("raw 抽屉不支持该样式属性"));
            }
        }
    }
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_style(
    state: State<'_, AppState>,
    r0: u32, c0: u32, r1: u32, c1: u32,
    patch: Value,
) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    check_raw_style_patch(&patch)?;
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.style_range(rc1(r0), rc1(c0), rc1(r1), rc1(c1), &patch))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_border(
    state: State<'_, AppState>,
    r0: u32, c0: u32, r1: u32, c1: u32,
    edges: String, color: String, style: String,
    width: Option<f64>,
) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    if !matches!(edges.as_str(), "none" | "outer" | "all" | "top" | "bottom" | "left" | "right") {
        return Err(AppError::validation("不支持的边框预设"));
    }
    if !matches!(style.as_str(), "solid" | "dashed" | "dotted") {
        return Err(AppError::validation("不支持的边框线型"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.style_border(rc1(r0), rc1(c0), rc1(r1), rc1(c1), &edges, &color, &style, border_width_arg(width)))
}

/// V6.1 E1: persist hidden rows / columns (1-based) for the raw-data drawer.
#[tauri::command(rename_all = "snake_case")]
pub fn raw_hidden_set(
    state: State<'_, AppState>,
    rows: Vec<u32>,
    cols: Vec<u32>,
) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    sm.set_hidden(&rows, &cols)
}

/// V6.1 E2: apply (`Some(0..=11)`) or clear (`None`) a table-style band on the raw drawer.
#[tauri::command(rename_all = "snake_case")]
pub fn raw_table_style_set(
    state: State<'_, AppState>,
    r0: u32, c0: u32, r1: u32, c1: u32,
    style: Option<u32>,
) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    sm.set_table_style(rc1(r0), rc1(c0), rc1(r1), rc1(c1), style)
}

#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::too_many_arguments)]
pub fn raw_validation_add(
    state: State<'_, AppState>,
    r0: u32, c0: u32, r1: u32, c1: u32,
    kind: String, items: Vec<String>, min: Option<f64>, max: Option<f64>,
    allow_blank: bool, message: String,
) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    if !matches!(kind.as_str(), "list" | "number" | "date") {
        return Err(AppError::validation("不支持的验证类型"));
    }
    if kind == "list" && items.is_empty() {
        return Err(AppError::validation("列表候选值不能为空"));
    }
    if let (Some(a), Some(b)) = (min, max) {
        if a > b {
            return Err(AppError::validation("下界不能大于上界"));
        }
    }
    let rule = ValidationRule {
        range: [rc1(r0), rc1(c0), rc1(r1), rc1(c1)],
        kind, items, min, max, allow_blank, message, source: None,
    };
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.validation_add(rule))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_validation_clear(state: State<'_, AppState>, r0: u32, c0: u32, r1: u32, c1: u32) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.validation_clear(rc1(r0), rc1(c0), rc1(r1), rc1(c1)))
}

#[tauri::command(rename_all = "snake_case")]
pub fn raw_freeze(state: State<'_, AppState>, rows: u32, cols: u32) -> AppResult<EditorPatch> {
    if rows > 50 || cols > 50 {
        return Err(AppError::validation("冻结行列数需在 0–50 之间"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    Ok(sm.set_freeze(rows as usize, cols as usize))
}

/// V4.3 X3: raw-drawer counterpart of `editor_cf_add`.
#[tauri::command(rename_all = "snake_case")]
pub fn raw_cf_add(
    state: State<'_, AppState>,
    kind: String,
    r0: u32,
    c0: u32,
    r1: u32,
    c1: u32,
    op: Option<String>,
    v1: Option<f64>,
    v2: Option<f64>,
    color: Option<String>,
    colors: Option<Vec<String>>,
) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    sm.cf_add(&kind, [rc1(r0), rc1(c0), rc1(r1), rc1(c1)], op.as_deref(), v1, v2, color.as_deref(), colors.as_deref())
}

/// V4.3 X3: raw-drawer counterpart of `editor_cf_clear` (intersection-based).
#[tauri::command(rename_all = "snake_case")]
pub fn raw_cf_clear(state: State<'_, AppState>, r0: u32, c0: u32, r1: u32, c1: u32) -> AppResult<EditorPatch> {
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    sm.cf_clear(rc1(r0), rc1(c0), rc1(r1), rc1(c1))
}

/// V4.4 F1: raw-drawer counterpart of `editor_cf_remove` (single rule by id).
#[tauri::command(rename_all = "snake_case")]
pub fn raw_cf_remove(state: State<'_, AppState>, id: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    sm.cf_remove_by_id(id)
}

/// V4.4 F1: raw-drawer counterpart of `editor_cf_move` (priority up/down).
#[tauri::command(rename_all = "snake_case")]
pub fn raw_cf_move(state: State<'_, AppState>, id: u32, dir: String) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    sm.cf_move(id, &dir)
}

/* ---------------------------------------------------------------------------
 * V5.1 M6 — progressive workbook shell commands (existing 117 single-sheet commands unchanged)
 * --------------------------------------------------------------------------- */

fn sync_active_sheet(g: &mut crate::state::AppInner) {
    if let Some(sm) = g.edit.clone() {
        if g.workbook.active < g.workbook.sheets.len() {
            g.workbook.sheets[g.workbook.active] = sm;
        }
    }
}

/// V6.0 E3: keep `workbook.colors` strictly parallel to `workbook.names`.
fn sync_workbook_colors(wb: &mut crate::state::WorkbookModel) {
    while wb.colors.len() < wb.names.len() { wb.colors.push(String::new()); }
    wb.colors.truncate(wb.names.len());
}
fn unique_sheet_name(names: &[String], want: &str) -> String {
    let base = want.trim();
    let base = if base.is_empty() { "Sheet" } else { base };
    if !names.iter().any(|n| n == base) { return base.to_string(); }
    let mut k = 2usize;
    loop {
        let cand = format!("{}{}", base, k);
        if !names.iter().any(|n| n == &cand) { return cand; }
        k += 1;
    }
}
fn rewrite_sheet_refs_in_model(sm: &mut sheet::SheetModel, old: &str, new: &str) {
    let from = format!("{}!", old);
    let to = format!("{}!", new);
    let rows = sm.rows;
    let cols = sm.n_cols();
    for r in 0..rows {
        for c in 0..cols {
            if sm.cells[r][c].kind == sheet::CellKind::Formula && sm.cells[r][c].raw.contains(&from) {
                sm.cells[r][c].raw = sm.cells[r][c].raw.replace(&from, &to);
                if let Some(raw) = sm.raws[r][c].as_mut() {
                    if raw.contains(&from) { *raw = raw.replace(&from, &to); }
                }
            }
        }
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn sheet_add(state: State<'_, AppState>, name: String) -> AppResult<WorkbookView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    sync_active_sheet(&mut g);
    if g.workbook.sheets.is_empty() {
        let sm = g.edit.clone().unwrap_or_else(|| sheet::SheetModel::from_raw(vec!["A".into()], &vec![]));
        g.workbook.sheets.push(sm);
        g.workbook.names.push("Sheet1".into());
    }
    let nm = unique_sheet_name(&g.workbook.names, &name);
    g.workbook.sheets.push(sheet::SheetModel::from_raw(vec!["A".into()], &vec![]));
    g.workbook.names.push(nm);
    sync_workbook_colors(&mut g.workbook);
    g.workbook.colors.push(String::new());
    g.workbook.active = g.workbook.sheets.len() - 1;
    g.edit = Some(g.workbook.sheets[g.workbook.active].clone());
    Ok(g.workbook.view())
}

#[tauri::command(rename_all = "snake_case")]
pub fn sheet_remove(state: State<'_, AppState>, idx: u32) -> AppResult<WorkbookView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    sync_active_sheet(&mut g);
    if g.workbook.sheets.is_empty() {
        let sm = g.edit.clone().unwrap_or_else(|| sheet::SheetModel::from_raw(vec!["A".into()], &vec![]));
        g.workbook.sheets.push(sm);
        g.workbook.names.push("Sheet1".into());
    }
    let i = (idx as usize).min(g.workbook.sheets.len() - 1);
    if g.workbook.sheets.len() <= 1 {
        return Err(AppError::validation("至少保留 1 个工作表"));
    }
    g.workbook.sheets.remove(i);
    g.workbook.names.remove(i);
    sync_workbook_colors(&mut g.workbook);
    if i < g.workbook.colors.len() { g.workbook.colors.remove(i); }
    if g.workbook.active >= g.workbook.sheets.len() {
        g.workbook.active = g.workbook.sheets.len() - 1;
    } else if i < g.workbook.active {
        g.workbook.active -= 1;
    }
    g.edit = Some(g.workbook.sheets[g.workbook.active].clone());
    Ok(g.workbook.view())
}

#[tauri::command(rename_all = "snake_case")]
pub fn sheet_rename(state: State<'_, AppState>, idx: u32, name: String) -> AppResult<WorkbookView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    sync_active_sheet(&mut g);
    if g.workbook.sheets.is_empty() {
        let sm = g.edit.clone().unwrap_or_else(|| sheet::SheetModel::from_raw(vec!["A".into()], &vec![]));
        g.workbook.sheets.push(sm);
        g.workbook.names.push("Sheet1".into());
    }
    let i = idx as usize;
    if i >= g.workbook.names.len() { return Err(AppError::validation("工作表不存在")); }
    let want = name.trim();
    if want.is_empty() { return Err(AppError::validation("工作表名称不能为空")); }
    let old = g.workbook.names[i].clone();
    let new = unique_sheet_name(&g.workbook.names.iter().enumerate().filter(|(k, _)| *k != i).map(|(_, n)| n.clone()).collect::<Vec<_>>(), want);
    g.workbook.names[i] = new.clone();
    if old != new {
        for sm in &mut g.workbook.sheets { rewrite_sheet_refs_in_model(sm, &old, &new); }
        // V5.3 M4: keep defined names pointing at the renamed sheet.
        let from = format!("{}!", old);
        let to = format!("{}!", new);
        for dn in &mut g.defined_names {
            if dn.sheet.as_deref().map(|s| s.eq_ignore_ascii_case(&old)).unwrap_or(false) {
                dn.sheet = Some(new.clone());
            }
            if dn.ref_text.starts_with(&from) {
                dn.ref_text = dn.ref_text.replacen(&from, &to, 1);
            } else if let Some((sh, rest)) = sheet::split_sheet_prefix(&dn.ref_text) {
                if sh.eq_ignore_ascii_case(&old) {
                    dn.ref_text = format!("'{}'!{}", new, rest);
                }
            }
        }
    }
    if let Some(sm) = g.edit.as_mut() { rewrite_sheet_refs_in_model(sm, &old, &new); }
    sync_workbook_colors(&mut g.workbook);
    Ok(g.workbook.view())
}

#[tauri::command(rename_all = "snake_case")]
pub fn sheet_switch(state: State<'_, AppState>, idx: u32) -> AppResult<WorkbookView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    sync_active_sheet(&mut g);
    if g.workbook.sheets.is_empty() {
        let sm = g.edit.clone().unwrap_or_else(|| sheet::SheetModel::from_raw(vec!["A".into()], &vec![]));
        g.workbook.sheets.push(sm);
        g.workbook.names.push("Sheet1".into());
    }
    let i = idx as usize;
    if i >= g.workbook.sheets.len() { return Err(AppError::validation("工作表不存在")); }
    g.workbook.active = i;
    g.edit = Some(g.workbook.sheets[i].clone());
    sync_workbook_colors(&mut g.workbook);
    Ok(g.workbook.view())
}

/// V5.1 M6: duplicate a worksheet (deep clone via SheetModel::Clone), insert right after it.
#[tauri::command(rename_all = "snake_case")]
pub fn sheet_copy(state: State<'_, AppState>, idx: u32) -> AppResult<WorkbookView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    sync_and_recalc_workbook(&mut g);
    let i = (idx as usize).min(g.workbook.sheets.len().saturating_sub(1));
    let base_name = g.workbook.names.get(i).cloned().unwrap_or_else(|| "Sheet1".into());
    let stem = match base_name.rfind(" (") {
        Some(pos) if base_name.ends_with(')') && base_name[pos + 2..base_name.len() - 1].chars().all(|c| c.is_ascii_digit()) => &base_name[..pos],
        _ => base_name.as_str(),
    };
    let nm = unique_sheet_name(&g.workbook.names, &format!("{} (2)", stem));
    let sm = g.workbook.sheets[i].clone();
    g.workbook.sheets.insert(i + 1, sm);
    g.workbook.names.insert(i + 1, nm);
    sync_workbook_colors(&mut g.workbook);
    let color = g.workbook.colors.get(i).cloned().unwrap_or_default();
    g.workbook.colors.insert(i + 1, color);
    g.workbook.active = i + 1;
    g.edit = Some(g.workbook.sheets[g.workbook.active].clone());
    Ok(g.workbook.view())
}

/// V5.1 M6: reorder worksheets by moving `idx` to `to`.
#[tauri::command(rename_all = "snake_case")]
pub fn sheet_move(state: State<'_, AppState>, idx: u32, to: u32) -> AppResult<WorkbookView> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    sync_active_sheet(&mut g);
    let n = g.workbook.sheets.len();
    let from = idx as usize;
    let dest = (to as usize).min(n.saturating_sub(1));
    if from >= n || from == dest { return Ok(g.workbook.view()); }
    let active_name = g.workbook.names.get(g.workbook.active).cloned();
    let sm = g.workbook.sheets.remove(from);
    let nm = g.workbook.names.remove(from);
    sync_workbook_colors(&mut g.workbook);
    let color = if from < g.workbook.colors.len() { g.workbook.colors.remove(from) } else { String::new() };
    let insert_at = if from < dest { dest - 1 } else { dest };
    g.workbook.sheets.insert(insert_at, sm);
    g.workbook.names.insert(insert_at, nm);
    g.workbook.colors.insert(insert_at, color);
    g.workbook.active = active_name.and_then(|n| g.workbook.names.iter().position(|x| *x == n)).unwrap_or(0);
    g.edit = Some(g.workbook.sheets[g.workbook.active].clone());
    Ok(g.workbook.view())
}

// ---------------------------------------------------------------------------
// V6.0 Excel capability commands (E1 / E3 / E6 / E7)
// ---------------------------------------------------------------------------

/// V6.0 E1: delete duplicate rows from the result editor selection.
/// Coordinates are 1-based inclusive; `key_cols` are 1-based column numbers.
#[tauri::command(rename_all = "snake_case")]
pub fn editor_remove_duplicates(
    state: State<'_, AppState>,
    r0: u32,
    c0: u32,
    r1: u32,
    c1: u32,
    key_cols: Vec<u32>,
    has_header: bool,
) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, 0)?;
    let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let kc: Vec<usize> = key_cols.iter().map(|&v| rc1(v)).collect();
    sm.remove_duplicates(rc1(r0), rc1(c0), rc1(r1), rc1(c1), &kc, has_header)
}

/// V6.0 E1: raw-drawer counterpart of `editor_remove_duplicates` (no protection guard).
#[tauri::command(rename_all = "snake_case")]
pub fn raw_remove_duplicates(
    state: State<'_, AppState>,
    r0: u32,
    c0: u32,
    r1: u32,
    c1: u32,
    key_cols: Vec<u32>,
    has_header: bool,
) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let sm = g.raw_edit.as_mut().ok_or_else(|| AppError::state("原始数据编辑副本未打开"))?;
    if r0 == 0 || c0 == 0 || r1 == 0 || c1 == 0 {
        return Err(AppError::validation("行列从 1 开始"));
    }
    let kc: Vec<usize> = key_cols.iter().map(|&v| rc1(v)).collect();
    sm.remove_duplicates(rc1(r0), rc1(c0), rc1(r1), rc1(c1), &kc, has_header)
}

/// V6.0 E3: set (or clear with `""`) the colour of worksheet tab `idx` (0-based).
#[tauri::command(rename_all = "snake_case")]
pub fn sheet_set_color(state: State<'_, AppState>, idx: u32, color: String) -> AppResult<WorkbookView> {
    let c = color.trim();
    if !c.is_empty() && !sheet::is_hex_color(c) {
        return Err(AppError::validation("工作表标签颜色无效（应为 #RRGGBB 或空串）"));
    }
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    sync_active_sheet(&mut g);
    if g.workbook.sheets.is_empty() {
        let sm = g.edit.clone().unwrap_or_else(|| sheet::SheetModel::from_raw(vec!["A".into()], &vec![]));
        g.workbook.sheets.push(sm);
        g.workbook.names.push("Sheet1".into());
    }
    sync_workbook_colors(&mut g.workbook);
    let i = idx as usize;
    if i >= g.workbook.names.len() {
        return Err(AppError::validation("工作表不存在"));
    }
    g.workbook.colors[i] = c.to_string();
    Ok(g.workbook.view())
}

/// V6.0 E6 / V6.2 E1 / V6.4 E3: toggle protection on the active result sheet with an optional
/// checksum password, allowed-operations mask and opt-in `algo='sha256'` (additive trailing args;
/// legacy 1/2/3-arg calls keep FNV-1a, `protect_allow = 0b0011` and full read-only semantics).
/// This command itself is always allowed so the user can unprotect.
#[tauri::command(rename_all = "snake_case")]
pub fn editor_sheet_protect(
    state: State<'_, AppState>,
    on: bool,
    password: Option<String>,
    allow: Option<u32>,
    algo: Option<String>,
) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    if g.edit.is_none() {
        return Err(AppError::validation("工作表不存在"));
    }
    let pwd = password.unwrap_or_default();
    let (hash, allow_bits) = if on {
        let bits = allow.unwrap_or(PROTECT_ALLOW_DEFAULT)
            | if allow.is_some() { PROTECT_ALLOW_PROTECT_UNDO } else { 0 };
        let h = if algo.as_deref() == Some("sha256") { protect_hash_sha256(&pwd) }
                else { protect_hash_of(&pwd) };
        (h, bits)
    } else {
        let existing = g.edit.as_ref().map(|sm| sm.protect_hash.clone()).unwrap_or_default();
        if !protect_hash_verify(&pwd, &existing) {
            return Err(AppError::validation("密码错误"));
        }
        (String::new(), PROTECT_ALLOW_DEFAULT)
    };
    let patch = g.edit.as_mut().map(|sm| sm.set_protected(on, hash, allow_bits))
        .ok_or_else(|| AppError::validation("工作表不存在"))?;
    sync_active_sheet(&mut g);
    tag_history_cmd(&mut g, "editor_sheet_protect");
    Ok(patch)
}

/// V6.0 E7 / V6.2 E3 / V6.3 E3: add an inline sparkline at 1-based `(r, c)` for a single
/// row/column range. Trailing `opts` expands kinds with `show_axes` / `high_low` /
/// `axis_label` / `theme` while keeping the V6.2 8-argument signature unchanged (D-63-09).
#[tauri::command(rename_all = "snake_case")]
pub fn editor_spark_add(
    state: State<'_, AppState>,
    r: u32,
    c: u32,
    range: String,
    kind: String,
    color: String,
    markers: Option<bool>,
    opts: Option<SparkOpts>,
) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let pt = {
        let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
        sm.spark_add(r as usize, c as usize, &range, &kind, &color, markers.unwrap_or(false), opts)?
    };
    tag_ok(&mut g, "editor_spark_add", pt)
}

/// V6.0 E7: remove one inline sparkline by id.
#[tauri::command(rename_all = "snake_case")]
pub fn editor_spark_remove(state: State<'_, AppState>, id: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_FORMAT_CELLS)?;
    let pt = {
        let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
        sm.spark_remove(id)?
    };
    tag_ok(&mut g, "editor_spark_remove", pt)
}

/* ---------------------------------------------------------------------------
 * V6.3 E1 / E2 — undo history and slicer cards
 * --------------------------------------------------------------------------- */

/// V6.3 E1: read-only session undo history query (never blocked by sheet protection).
#[tauri::command(rename_all = "snake_case")]
pub fn editor_undo_history(state: State<'_, AppState>) -> AppResult<Vec<HistoryEntry>> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    Ok(g.edit.as_ref().map(|sm| sm.undo.iter().enumerate().map(|(i, h)| HistoryEntry {
        idx: (i + 1) as u32,
        label: if h.label.is_empty() { "xl.hist_generic".into() } else { h.label.clone() },
        icon: if h.icon.is_empty() { "settings".into() } else { h.icon.clone() },
    }).collect()).unwrap_or_default())
}

/// V6.3 E1: jump to a 1-based undo stack position; never pushes a new `Hist`.
#[tauri::command(rename_all = "snake_case")]
pub fn editor_jump_history(state: State<'_, AppState>, idx: u32) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_PROTECT_UNDO)?;
    let pt = {
        let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
        sm.jump_history(idx)?
    };
    sync_active_sheet(&mut g);
    Ok(pt)
}

/// V6.3 E2: create one slicer card on a 1-based column (first backend use of AUTOFILTER).
#[tauri::command(rename_all = "snake_case")]
pub fn editor_slicer_add(
    state: State<'_, AppState>,
    col: u32,
    title: Option<String>,
) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_AUTOFILTER)?;
    let pt = {
        let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
        sm.slicer_add(col as usize, title)?
    };
    sync_active_sheet(&mut g);
    tag_ok(&mut g, "editor_slicer_add", pt)
}

/// V6.3 E2: remove one slicer card by id.
#[tauri::command(rename_all = "snake_case")]
pub fn editor_slicer_remove(state: State<'_, AppState>, id: String) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_AUTOFILTER)?;
    let pt = {
        let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
        sm.slicer_remove(&id)?
    };
    sync_active_sheet(&mut g);
    tag_ok(&mut g, "editor_slicer_remove", pt)
}

/// V6.3 E2: update selected values of one slicer card (empty = all values).
#[tauri::command(rename_all = "snake_case")]
pub fn editor_slicer_select(
    state: State<'_, AppState>,
    id: String,
    selected: Vec<String>,
) -> AppResult<EditorPatch> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    ensure_editable(&g, PROTECT_ALLOW_AUTOFILTER)?;
    let pt = {
        let sm = g.edit.as_mut().ok_or_else(|| AppError::state("编辑副本未打开"))?;
        sm.slicer_select(&id, selected)?
    };
    sync_active_sheet(&mut g);
    tag_ok(&mut g, "editor_slicer_select", pt)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_style_patch_guard_allows_only_visual_keys() {
        assert!(check_raw_style_patch(&json!({"bold": true, "italic": false, "align": "center", "color": "#f00", "bg": "#0f0"})).is_ok());
        assert!(check_raw_style_patch(&json!({"wrap": true, "underline": true, "indent": 2, "valign": "middle"})).is_ok());
        assert!(check_raw_style_patch(&json!({"numfmt": "0.00"})).is_err());
        assert!(check_raw_style_patch(&json!({"bold": true, "numfmt": "0"})).is_err());
        assert!(check_raw_style_patch(&json!({"font": "宋体"})).is_err());
        assert!(check_raw_style_patch(&json!({"font_size": 12})).is_err());
        assert!(check_raw_style_patch(&json!({"merges": true})).is_err());
    }
}

// ---------------------------------------------------------------------------
// Automatic cleaning (data configuration step)
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub fn clean_scan(state: State<'_, AppState>, options: Option<crate::clean::CleanOptions>) -> AppResult<crate::clean::CleanReport> {
    let g = state.inner.lock().map_err(|_| lock_err())?;
    let ds = g.active_dataset().ok_or_else(|| AppError::state("请先导入数据"))?;
    let opt = options.unwrap_or_default();
    Ok(crate::clean::scan_dataset(ds, &opt))
}

#[tauri::command(rename_all = "snake_case")]
pub fn clean_apply(state: State<'_, AppState>, options: Option<crate::clean::CleanOptions>) -> AppResult<crate::clean::CleanApplyResult> {
    let mut g = state.inner.lock().map_err(|_| lock_err())?;
    let ds = g.active_dataset().cloned().ok_or_else(|| AppError::state("请先导入数据"))?;
    let opt = options.unwrap_or_default();
    let raw0 = crate::clean::dataset_to_raw(&ds);
    let (out, mut report) = crate::clean::clean_raw(&raw0, &opt);
    if out.rows.is_empty() {
        return Err(AppError::validation("清洗后没有可用数据行，已取消（请调整缺失/异常值策略）"));
    }
    if out.headers.is_empty() {
        return Err(AppError::validation("清洗后没有可用列，已取消"));
    }
    report.before_rows = raw0.rows.len();
    report.before_cols = raw0.headers.len();
    g.apply_raw_table(&out, &state.prefs_dir)?;
    let schema = g.schema_view();
    Ok(crate::clean::CleanApplyResult { report, schema })
}

// ---------------------------------------------------------------------------
// Standalone drawing board project files（独立窗口做图 · 手动绘图工程）
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub async fn save_draw_project(path: Option<String>, content: String) -> AppResult<SavedPath> {
    let chosen = match path {
        Some(p) if !p.trim().is_empty() => p,
        _ => {
            let picked = rfd::AsyncFileDialog::new()
                .add_filter("数统绘图工程", &["sdraw"])
                .set_file_name("绘图.sdraw")
                .set_title("保存绘图工程")
                .save_file()
                .await;
            match picked {
                Some(f) => {
                    let mut p = f.path().to_string_lossy().to_string();
                    if !p.to_lowercase().ends_with(".sdraw") {
                        p.push_str(".sdraw");
                    }
                    p
                }
                None => return Err(AppError::cancelled()),
            }
        }
    };
    let p = std::path::Path::new(&chosen);
    if let Some(parent) = p.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
    std::fs::write(p, content.as_bytes()).map_err(|e| AppError::io(format!("保存绘图工程失败：{}", e)))?;
    let saved_at = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    Ok(SavedPath { path: chosen, saved_at })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn open_draw_project(path: Option<String>) -> AppResult<DrawProject> {
    let chosen = match path {
        Some(p) if !p.trim().is_empty() => p,
        _ => {
            let picked = rfd::AsyncFileDialog::new()
                .add_filter("数统绘图工程", &["sdraw", "json"])
                .set_title("打开绘图工程")
                .pick_file()
                .await;
            match picked {
                Some(f) => f.path().to_string_lossy().to_string(),
                None => return Err(AppError::cancelled()),
            }
        }
    };
    let content = std::fs::read_to_string(&chosen).map_err(|e| AppError::io(format!("读取绘图工程失败：{}", e)))?;
    Ok(DrawProject { path: chosen, content })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn draw_pick_image(path: Option<String>) -> AppResult<DrawImage> {
    let chosen = match path {
        Some(p) if !p.trim().is_empty() => p,
        _ => {
            let picked = rfd::AsyncFileDialog::new()
                .add_filter("图片", &["png", "jpg", "jpeg", "webp", "bmp", "gif"])
                .set_title("插入图片")
                .pick_file()
                .await;
            match picked {
                Some(f) => f.path().to_string_lossy().to_string(),
                None => return Err(AppError::cancelled()),
            }
        }
    };
    let ext = std::path::Path::new(&chosen)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "gif" => "image/gif",
        _ => return Err(AppError::validation("不支持的图片格式（支持 PNG / JPG / WebP / BMP / GIF）")),
    };
    let bytes = std::fs::read(&chosen).map_err(|e| AppError::io(format!("读取图片失败：{}", e)))?;
    if bytes.is_empty() {
        return Err(AppError::validation("图片文件为空"));
    }
    if bytes.len() > 16 * 1024 * 1024 {
        return Err(AppError::validation("图片过大（上限 16 MB）"));
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let name = std::path::Path::new(&chosen)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    Ok(DrawImage { name, data_url: format!("data:{};base64,{}", mime, b64) })
}

// ---------------------------------------------------------------------------
// Smoke test
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub fn smoke_report(app: AppHandle, ok: bool, detail: String) -> AppResult<()> {
    use std::io::Write;
    let mut out = std::io::stdout();
    if ok {
        let _ = writeln!(out, "GUISMOKE OK");
    } else {
        let _ = writeln!(out, "GUISMOKE FAIL: {}", detail);
    }
    let _ = out.flush();
    let code = if ok { 0 } else { 2 };
    app.exit(code);
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        std::process::exit(code);
    });
    Ok(())
}

pub fn _keep(_: &Arc<crate::state::AppInner>) {}

// ---------------------------------------------------------------------------
// Application lifecycle
// ---------------------------------------------------------------------------

/// Exit the application cleanly (used after the unsaved-changes confirmation).
#[tauri::command(rename_all = "snake_case")]
pub fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}
