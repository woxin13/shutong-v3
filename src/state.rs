//! Application state (`AppInner`) and the state transitions used by the command layer.

use crate::algo_meta;
use crate::conv;
use crate::custom_algo;
use crate::dist;
use crate::engine::{self, PlanVar, RunOutput, RunPlan, VarSource};
use crate::error::{AppError, AppResult};
use crate::formula;
use crate::io;
use crate::model::*;
use crate::sheet::SheetModel;
use crate::stats::{self, StatOpts};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone)]
pub struct FormulaState {
    pub expr: String,
    pub bindings: Vec<String>,
    pub check: FormulaCheck,
}

#[derive(Debug, Clone)]
pub struct ModelState {
    pub mode: Mode,
    pub formula: FormulaState,
    pub algo_name: String,
    pub algo_params: Value,
    pub algo_memory: BTreeMap<String, Value>,
}

#[derive(Debug, Clone)]
pub struct RunResult {
    pub meta: RunMeta,
    pub variables: Vec<String>,
    pub samples: Vec<(String, Vec<f64>)>,
    pub outputs: Vec<(String, Vec<f64>)>,
    pub rows: Vec<ResultRowView>,
    pub kpis: Vec<Kpi>,
    pub mini_hist: BTreeMap<String, MiniHist>,
    pub sens: Option<Sensitivity>,
    pub conv: Vec<Convergence>,
    pub dist_source: String,
    pub warnings: Vec<String>,
    pub algo_metrics: Vec<AlgoMetric>,
}

#[derive(Debug, Clone)]
pub struct PendingProject {
    pub doc: Value,
    pub project_path: String,
}

/// V5.1: progressive workbook shell; `edit` remains a shortcut pointer to `sheets[active]`.
#[derive(Debug, Clone, Default)]
pub struct WorkbookModel {
    pub sheets: Vec<SheetModel>,
    pub names: Vec<String>,
    pub active: usize,
    /// V6.0 E3: tab colours parallel to `names`; `""` = no colour.
    pub colors: Vec<String>,
}

impl WorkbookModel {
    pub fn view(&self) -> crate::model::WorkbookView {
        let mut colors = self.colors.clone();
        while colors.len() < self.names.len() {
            colors.push(String::new());
        }
        colors.truncate(self.names.len());
        crate::model::WorkbookView {
            names: self.names.clone(),
            active: self.active,
            sheet: self.names.get(self.active).cloned().unwrap_or_default(),
            colors,
        }
    }
}

pub struct AppInner {
    pub workbook: WorkbookModel,
    pub datasets: Vec<Dataset>,
    pub active: Option<String>,
    pub columns: Vec<ColumnProfile>,
    pub model: ModelState,
    pub params: ParamsView,
    pub custom_metrics: Vec<CustomMetric>,
    pub custom_algos: Vec<CustomAlgo>,
    pub result: Option<RunResult>,
    pub edit: Option<SheetModel>,
    /// Editable copy of the active dataset's raw table (data-configuration editor).
    pub raw_edit: Option<SheetModel>,
    pub edited_applied: bool,
    pub fit_cache: HashMap<String, Vec<FitPreview>>,
    pub pending_project: Option<PendingProject>,
    pub result_sheet_passthrough: Option<Value>,
    /// V5.2 M5: single-sheet comments/links restored from `.stproj` before `edit` exists.
    pub pending_comments: std::collections::HashMap<(usize, usize), String>,
    pub pending_links: std::collections::HashMap<(usize, usize), crate::model::CellLink>,
    /// V5.3 M4: workbook-level defined names (命名区域).
    pub defined_names: Vec<crate::model::DefinedName>,
    /// V5.3 M5: single-sheet dimensions restored from `.stproj` before `edit` exists.
    pub pending_col_widths: HashMap<usize, f64>,
    pub pending_row_heights: HashMap<usize, f64>,
    /// V5.4 M5/M6: single-sheet pivot / charts restored from `.stproj` before `edit` exists.
    pub pending_pivot: Option<Value>,
    pub pending_charts: Vec<crate::model::SheetChart>,
    /// V6.0 E6/E7: single-sheet protection / sparklines staged before `edit` exists.
    pub pending_protected: bool,
    /// V6.2 E1: single-sheet protection password hash / allow mask staged with pending_protected.
    pub pending_protect_hash: String,
    pub pending_protect_allow: u32,
    pub pending_sparklines: Vec<crate::model::SheetSpark>,
    /// V6.3 E2: single-sheet slicer cards staged before `edit` exists.
    pub pending_slicers: Vec<crate::model::SlicerSpec>,
    /// V6.1 E1/E2: single-sheet hidden dims / table styles staged before `edit` exists.
    pub pending_hidden: crate::model::HiddenDims,
    pub pending_table_formats: Vec<crate::model::TableFormat>,
    /// V6.1 E1/E2: raw-drawer hidden dims / table styles staged before `raw_edit` exists.
    pub pending_raw_hidden: crate::model::HiddenDims,
    pub pending_raw_table_formats: Vec<crate::model::TableFormat>,
    /// V6.4 E1: XLSX style sidecars staged by `read_file` / `import_path`.
    pub pending_xlsx_styles: Vec<crate::io::XlsxStyleSheet>,
    pub project_path: String,
    pub dirty: bool,
    pub stale: bool,
    pub run_id: u64,
    pub settings: Settings,
    pub warnings: Vec<String>,
    pub last_dir: std::path::PathBuf,
}

pub struct AppState {
    pub inner: Arc<Mutex<AppInner>>,
    pub cancel: Arc<AtomicBool>,
    pub running: Arc<AtomicBool>,
    pub prefs_dir: std::path::PathBuf,
    pub selftest: bool,
    pub guismoke: bool,
}

impl AppInner {
    /// V5.2 M5 / V5.3 M5: apply single-sheet comments/links/dimensions staged during `open_from_doc`.
    pub fn apply_pending_sheet_annotations(&mut self) {
        let empty = self.pending_comments.is_empty() && self.pending_links.is_empty()
            && self.pending_col_widths.is_empty() && self.pending_row_heights.is_empty()
            && self.pending_pivot.is_none() && self.pending_charts.is_empty()
            && !self.pending_protected && self.pending_sparklines.is_empty()
            && self.pending_slicers.is_empty()
            && self.pending_protect_hash.is_empty()
            && self.pending_protect_allow == crate::model::PROTECT_ALLOW_DEFAULT
            && self.pending_hidden.rows.is_empty() && self.pending_hidden.cols.is_empty()
            && self.pending_table_formats.is_empty();
        if empty { return; }
        let has_v61 = !self.pending_hidden.rows.is_empty()
            || !self.pending_hidden.cols.is_empty()
            || !self.pending_table_formats.is_empty();
        let ph = self.pending_hidden.clone();
        let ptf = self.pending_table_formats.clone();
        if let Some(sm) = self.edit.as_mut() {
            sm.comments.extend(self.pending_comments.clone());
            sm.links.extend(self.pending_links.clone());
            sm.col_widths.extend(self.pending_col_widths.clone());
            sm.row_heights.extend(self.pending_row_heights.clone());
            if let Some(p) = &self.pending_pivot { sm.pivot = Some(p.clone()); }
            if !self.pending_charts.is_empty() { sm.charts = self.pending_charts.clone(); }
            if self.pending_protected { sm.protected = true; }
            if !self.pending_protect_hash.is_empty() { sm.protect_hash = self.pending_protect_hash.clone(); }
            if self.pending_protect_allow != crate::model::PROTECT_ALLOW_DEFAULT {
                sm.protect_allow = self.pending_protect_allow;
            }
            if !self.pending_sparklines.is_empty() { sm.sparklines = self.pending_sparklines.clone(); }
            if !self.pending_slicers.is_empty() {
                sm.slicers = self.pending_slicers.iter()
                    .filter(|s| s.col > 0 && s.col <= sm.n_cols())
                    .cloned().collect();
            }
            if has_v61 {
                if let Ok(h) = sm.normalize_hidden(&ph.rows, &ph.cols) { sm.hidden = h; }
                sm.table_formats = sm.normalize_table_formats(&ptf);
            }
        }
        if let Some(first) = self.workbook.sheets.first_mut() {
            first.comments.extend(self.pending_comments.clone());
            first.links.extend(self.pending_links.clone());
            first.col_widths.extend(self.pending_col_widths.clone());
            first.row_heights.extend(self.pending_row_heights.clone());
            if let Some(p) = &self.pending_pivot { first.pivot = Some(p.clone()); }
            if !self.pending_charts.is_empty() { first.charts = self.pending_charts.clone(); }
            if self.pending_protected { first.protected = true; }
            if !self.pending_protect_hash.is_empty() { first.protect_hash = self.pending_protect_hash.clone(); }
            if self.pending_protect_allow != crate::model::PROTECT_ALLOW_DEFAULT {
                first.protect_allow = self.pending_protect_allow;
            }
            if !self.pending_sparklines.is_empty() { first.sparklines = self.pending_sparklines.clone(); }
            if !self.pending_slicers.is_empty() {
                first.slicers = self.pending_slicers.iter()
                    .filter(|s| s.col > 0 && s.col <= first.n_cols())
                    .cloned().collect();
            }
            if has_v61 {
                if let Ok(h) = first.normalize_hidden(&ph.rows, &ph.cols) { first.hidden = h; }
                first.table_formats = first.normalize_table_formats(&ptf);
            }
        }
        self.pending_comments.clear();
        self.pending_links.clear();
        self.pending_col_widths.clear();
        self.pending_row_heights.clear();
        self.pending_pivot = None;
        self.pending_charts.clear();
        self.pending_protected = false;
        self.pending_protect_hash.clear();
        self.pending_protect_allow = crate::model::PROTECT_ALLOW_DEFAULT;
        self.pending_sparklines.clear();
        self.pending_slicers.clear();
        self.pending_hidden = crate::model::HiddenDims::default();
        self.pending_table_formats.clear();
    }

    /// V6.4 E1 (D-64-03): apply staged XLSX style sidecars at the **lowest priority**.
    /// Only unoccupied cell slots are filled; formulas, CF, validations, sparkline hosts,
    /// table formats, protection state, slicers, pivot and session dimensions are untouched.
    pub fn apply_pending_xlsx_styles(&mut self) {
        if self.pending_xlsx_styles.is_empty() { return; }
        let sidecars = self.pending_xlsx_styles.clone();
        self.pending_xlsx_styles.clear();
        let active_name = self.workbook.names.get(self.workbook.active).cloned().unwrap_or_default();
        let sc = sidecars.iter()
            .find(|s| !active_name.is_empty() && s.sheet == active_name)
            .or_else(|| sidecars.first());
        let Some(sc) = sc else { return; };
        let targets: Vec<&mut SheetModel> = {
            let mut v: Vec<&mut SheetModel> = Vec::new();
            if let Some(sm) = self.edit.as_mut() { v.push(sm); }
            if let Some(sm) = self.workbook.sheets.get_mut(self.workbook.active) { v.push(sm); }
            v
        };
        let hit = |range: &[usize; 4], r: usize, c: usize| {
            r >= range[0] && r <= range[2] && c >= range[1] && c <= range[3]
        };
        for sm in targets {
            for r in 0..sm.rows.min(sc.styles.len()) {
                let row_styles = &sc.styles[r];
                for c in 0..sm.n_cols().min(row_styles.len()) {
                    let default_style = CellStyle::default();
                    if sm.styles[r][c] != default_style { continue; }
                    if sm.cells[r][c].kind == crate::sheet::CellKind::Formula { continue; }
                    if sm.cf_rules.iter().any(|rule| hit(&rule.range, r, c)) { continue; }
                    if sm.validations.iter().any(|rule| hit(&rule.range, r, c)) { continue; }
                    if sm.table_formats.iter().any(|tf| hit(&tf.range, r, c)) { continue; }
                    if sm.sparklines.iter().any(|sp| sp.r == r + 1 && sp.c == c + 1) { continue; }
                    sm.styles[r][c] = row_styles[c].clone();
                }
            }
            if sm.merges.is_empty() {
                sm.merges = sc.merges.iter()
                    .filter(|m| m[0] <= m[2] && m[1] <= m[3] && m[2] < sm.rows && m[3] < sm.n_cols())
                    .cloned().collect();
            }
            for (c, &w) in sc.col_widths.iter().enumerate() {
                if !sm.col_widths.contains_key(&c) && w > 0.0 && w.is_finite() {
                    sm.col_widths.insert(c, w.clamp(48.0, 480.0));
                }
            }
            for (r, &h) in sc.row_heights.iter().enumerate() {
                if !sm.row_heights.contains_key(&r) && h > 0.0 && h.is_finite() {
                    sm.row_heights.insert(r, h.clamp(24.0, 160.0));
                }
            }
        }
    }

    pub fn new(settings: Settings, custom_metrics: Vec<CustomMetric>, custom_algos: Vec<CustomAlgo>, prefs_dir: std::path::PathBuf) -> Self {
        let metrics: Vec<String> = stats::metric_meta().iter().filter(|m| m.default_on).map(|m| m.key.clone()).collect();
        let promoted = settings.default_algorithm.trim();
        let promoted_ok = !promoted.is_empty()
            && (algo_meta::meta_of(promoted).is_some() || custom_algos.iter().any(|c| c.name == promoted));
        let algo_name = if promoted_ok { promoted.to_string() } else { algo_meta::default_algo().to_string() };
        let algo_params = if let Some(m) = algo_meta::meta_of(&algo_name) {
            m.defaults
        } else if let Some(c) = custom_algos.iter().find(|c| c.name == algo_name) {
            custom_algo::to_meta(c).defaults
        } else {
            Value::Object(Default::default())
        };
        Self {
            datasets: Vec::new(),
            active: None,
            columns: Vec::new(),
            model: ModelState {
                mode: Mode::Fit,
                formula: FormulaState { expr: String::new(), bindings: Vec::new(), check: FormulaCheck::default() },
                algo_name,
                algo_params,
                algo_memory: BTreeMap::new(),
            },
            params: ParamsView {
                n_trials: 10000,
                seed: Some(42),
                sampling_engine: "mc".into(),
                percentiles: vec![5.0, 25.0, 50.0, 75.0, 95.0],
                confidence: 95.0,
                risk: RiskCfg { enabled: false, threshold: 0.0, direction: "gt".into() },
                target_rel_pct: 1.0,
                metrics,
                algo_metrics: BTreeMap::new(),
                show_histogram: true,
                errors: Vec::new(),
            },
            custom_metrics,
            custom_algos,
            result: None,
            workbook: WorkbookModel { sheets: Vec::new(), names: Vec::new(), active: 0, colors: Vec::new() },
            edit: None,
            raw_edit: None,
            edited_applied: false,
            fit_cache: HashMap::new(),
            pending_project: None,
            result_sheet_passthrough: None,
            pending_comments: std::collections::HashMap::new(),
            pending_links: std::collections::HashMap::new(),
            defined_names: Vec::new(),
            pending_col_widths: HashMap::new(),
            pending_row_heights: HashMap::new(),
            pending_pivot: None,
            pending_charts: Vec::new(),
            pending_protected: false,
            pending_protect_hash: String::new(),
            pending_protect_allow: crate::model::PROTECT_ALLOW_DEFAULT,
            pending_sparklines: Vec::new(),
            pending_slicers: Vec::new(),
            pending_hidden: crate::model::HiddenDims::default(),
            pending_table_formats: Vec::new(),
            pending_raw_hidden: crate::model::HiddenDims::default(),
            pending_raw_table_formats: Vec::new(),
            pending_xlsx_styles: Vec::new(),
            project_path: String::new(),
            dirty: false,
            stale: false,
            run_id: 0,
            settings,
            warnings: Vec::new(),
            last_dir: prefs_dir,
        }
    }

    pub fn active_dataset(&self) -> Option<&Dataset> {
        let id = self.active.as_ref()?;
        self.datasets.iter().find(|d| &d.id == id)
    }

    pub fn column_names(&self) -> Vec<String> {
        self.columns.iter().map(|c| c.name.clone()).collect()
    }

    pub fn schema_view(&self) -> SchemaView {
        let ds = self.active_dataset();
        let name = ds.map(|d| d.name.clone()).unwrap_or_default();
        let rows = ds.map(|d| d.n_rows).unwrap_or(0);
        let mut counts = Counts::default();
        let mut total_cells = 0u64;
        for c in &self.columns {
            if c.enabled {
                counts.enabled += 1;
            }
            if c.is_output {
                counts.output += 1;
            }
            counts.missing += c.missing;
            counts.outliers += c.outliers;
            total_cells += rows as u64;
        }
        SchemaView {
            dataset: name,
            rows,
            cols: self.columns.len(),
            missing_pct: if total_cells > 0 { counts.missing as f64 / total_cells as f64 } else { 0.0 },
            active_dataset: self.active.clone().unwrap_or_default(),
            counts,
            columns: self.columns.clone(),
        }
    }

    /// Switch active dataset: rebuild profiles, clear results & fit cache.
    pub fn set_active(&mut self, id: &str) -> AppResult<()> {
        if !self.datasets.iter().any(|d| d.id == id) {
            return Err(AppError::validation(format!("数据集不存在：{}", id)));
        }
        self.active = Some(id.to_string());
        let mut warnings = Vec::new();
        let cols = {
            let ds = self.datasets.iter().find(|d| d.id == id).ok_or_else(|| AppError::state("数据集不存在"))?;
            let mut v = Vec::new();
            for (i, c) in ds.columns.iter().enumerate() {
                v.push(io::profile_column(i, c, &mut warnings));
            }
            v
        };
        self.columns = cols;
        for p in self.columns.iter_mut() {
            if p.dtype == ColumnType::Numeric && p.dist.dist == "auto" {
                p.is_output = false;
            }
        }
        self.warnings = warnings;
        self.result = None;
        self.edit = None;
        self.raw_edit = None;
        self.edited_applied = false;
        self.fit_cache.clear();
        self.stale = false;
        self.dirty = true;
        if self.result_sheet_passthrough.is_none() {
            // keep passthrough until a new run
        }
        Ok(())
    }

    /// Auto-enable numeric columns as outputs after import (nice default for the demo data).
    pub fn auto_outputs(&mut self) {
        for p in self.columns.iter_mut() {
            if p.dtype == ColumnType::Numeric {
                p.is_output = true;
            }
        }
    }

    pub fn find_profile_mut(&mut self, name: &str) -> Option<&mut ColumnProfile> {
        self.columns.iter_mut().find(|c| c.name == name)
    }

    pub fn find_profile(&self, name: &str) -> Option<&ColumnProfile> {
        self.columns.iter().find(|c| c.name == name)
    }

    pub fn column_values(&self, name: &str) -> Option<Vec<f64>> {
        let ds = self.active_dataset()?;
        let col = ds.columns.iter().find(|c| c.name == name)?;
        let vals: Vec<f64> = col.num.iter().copied().collect();
        Some(vals)
    }

    pub fn column_obs(&self, name: &str) -> Option<Vec<f64>> {
        let vals = self.column_values(name)?;
        Some(vals.into_iter().filter(|v| v.is_finite()).collect())
    }

    pub fn clear_result(&mut self) {
        self.result = None;
        self.edit = None;
        self.edited_applied = false;
    }

    pub fn invalidate(&mut self) {
        if self.result.is_some() {
            self.stale = true;
        }
        self.dirty = true;
    }

    // -----------------------------------------------------------------------
    // Fit preview / cache
    // -----------------------------------------------------------------------

    fn cache_key(&self, col: &str) -> String {
        let ds_id = self.active.clone().unwrap_or_default();
        let fp = self
            .active_dataset()
            .and_then(|d| d.columns.iter().find(|c| c.name == col).map(|c| format!("{}:{:.3}", c.num.len(), d.mtime)))
            .unwrap_or_default();
        format!("{}|{}|{}", ds_id, col, fp)
    }

    pub fn ensure_fit(&mut self, col: &str, force: bool) -> Option<FitPreview> {
        let key = self.cache_key(col);
        if !force {
            if let Some(list) = self.fit_cache.get(&key) {
                if let Some(f) = list.iter().find(|f| f.column == col) {
                    return Some(f.clone());
                }
            }
        }
        let obs = self.column_obs(col)?;
        let f = dist::fit_column(col, &obs);
        let entry = self.fit_cache.entry(key).or_default();
        entry.retain(|x| x.column != col);
        entry.push(f.clone());
        Some(f)
    }

    pub fn fit_outputs(&mut self, columns: Option<Vec<String>>, force: bool) -> Vec<FitPreview> {
        let cols: Vec<String> = match columns {
            Some(c) => c,
            None => self
                .columns
                .iter()
                .filter(|c| c.is_output && matches!(c.dtype, ColumnType::Numeric | ColumnType::Bool))
                .map(|c| c.name.clone())
                .collect(),
        };
        let mut out = Vec::new();
        for c in cols {
            if let Some(f) = self.ensure_fit(&c, force) {
                out.push(f);
            }
        }
        out
    }

    // -----------------------------------------------------------------------
    // Model
    // -----------------------------------------------------------------------

    pub fn model_view(&self) -> ModelView {
        let outputs: Vec<String> = self
            .columns
            .iter()
            .filter(|c| c.is_output && matches!(c.dtype, ColumnType::Numeric | ColumnType::Bool))
            .map(|c| c.name.clone())
            .collect();
        let mut recs: Vec<FitPreview> = Vec::new();
        for c in &outputs {
            let key = self.cache_key(c);
            if let Some(list) = self.fit_cache.get(&key) {
                if let Some(f) = list.iter().find(|f| &f.column == c) {
                    recs.push(f.clone());
                }
            }
        }
        ModelView {
            mode: self.model.mode,
            fit: FitView { outputs, recommendations: recs },
            formula: FormulaView {
                expr: self.model.formula.expr.clone(),
                bindings: self.model.formula.bindings.clone(),
                check: self.model.formula.check.clone(),
            },
            algorithm: AlgoSelView { name: self.model.algo_name.clone(), params: self.model.algo_params.clone() },
            algorithm_memory: self.model.algo_memory.clone(),
        }
    }

    pub fn set_formula(&mut self, expr: Option<String>, bindings: Option<Vec<String>>) {
        if let Some(e) = expr {
            self.model.formula.expr = e;
        }
        if let Some(b) = bindings {
            self.model.formula.bindings = b;
        }
        self.revalidate_formula();
        self.invalidate();
    }

    pub fn revalidate_formula(&mut self) {
        let cols = self.column_names();
        self.model.formula.check = formula::validate(&self.model.formula.expr, &self.model.formula.bindings, &cols);
    }

    /// All algorithm metadata: 1359 built-ins followed by user-built custom algorithms.
    pub fn all_algo_metas(&self) -> Vec<AlgoMeta> {
        let mut list = algo_meta::list_all();
        list.extend(self.custom_algos.iter().map(custom_algo::to_meta));
        list
    }

    pub fn custom_algo(&self, name: &str) -> Option<&CustomAlgo> {
        self.custom_algos.iter().find(|c| c.name == name)
    }

    pub fn algo_meta(&self, name: &str) -> Option<AlgoMeta> {
        if let Some(m) = algo_meta::meta_of(name) {
            return Some(m);
        }
        self.custom_algo(name).map(custom_algo::to_meta)
    }

    pub fn validate_algo(&self, name: &str, params: &Value) -> AlgoCheck {
        match self.custom_algo(name) {
            Some(c) => custom_algo::validate_params(c, params),
            None => algo_meta::validate(name, params),
        }
    }

    pub fn select_algorithm(&mut self, name: &str, params: Option<Value>) -> AppResult<()> {
        let meta = self.algo_meta(name).ok_or_else(|| AppError::validation(format!("未知算法：{}", name)))?;
        if self.model.algo_name != name {
            self.model.algo_memory.insert(self.model.algo_name.clone(), self.model.algo_params.clone());
            self.model.algo_name = name.to_string();
            let mem = self.model.algo_memory.get(name).cloned();
            self.model.algo_params = match mem {
                Some(v) => v,
                None => meta.defaults.clone(),
            };
        }
        if let Some(p) = params {
            let c = self.validate_algo(name, &p);
            if !c.ok {
                return Err(AppError::validation(c.errors.iter().map(|e| e.message.clone()).collect::<Vec<_>>().join("；")));
            }
            self.model.algo_params = c.normalized;
        }
        self.invalidate();
        Ok(())
    }

    /// Promote an algorithm as the startup default (persisted in prefs).
    pub fn set_default_algorithm(&mut self, name: &str) -> AppResult<()> {
        let name = name.trim();
        if name.is_empty() || self.algo_meta(name).is_none() {
            return Err(AppError::validation(format!("未知算法：{}", name)));
        }
        self.settings.default_algorithm = name.to_string();
        Ok(())
    }

    // -----------------------------------------------------------------------
    // Column configuration
    // -----------------------------------------------------------------------

    pub fn update_column(&mut self, col: &str, patch: &Value) -> AppResult<()> {
        let idx = self.columns.iter().position(|c| c.name == col).ok_or_else(|| AppError::validation(format!("列「{}」不存在", col)))?;
        let mut new_dtype: Option<ColumnType> = None;
        if let Some(t) = patch.get("type_override") {
            if t.is_null() {
                self.columns[idx].user_override = None;
            } else if let Some(s) = t.as_str() {
                let dt = match s {
                    "numeric" => ColumnType::Numeric,
                    "categorical" => ColumnType::Categorical,
                    "datetime" => ColumnType::Datetime,
                    "bool" => ColumnType::Bool,
                    "empty" => ColumnType::Empty,
                    _ => return Err(AppError::validation(format!("未知列类型：{}", s))),
                };
                new_dtype = Some(dt);
            }
        }
        if let Some(dt) = new_dtype {
            self.retype_column(idx, dt)?;
        }
        if let Some(e) = patch.get("enabled").and_then(|v| v.as_bool()) {
            self.columns[idx].enabled = e;
            if !e {
                self.columns[idx].is_output = false;
            }
        }
        if let Some(o) = patch.get("is_output").and_then(|v| v.as_bool()) {
            if o && !matches!(self.columns[idx].dtype, ColumnType::Numeric | ColumnType::Bool) {
                return Err(AppError::validation("只有数值列或布尔列可以作为输出变量"));
            }
            if o && !self.columns[idx].enabled {
                return Err(AppError::validation("列已禁用，无法设为输出变量"));
            }
            self.columns[idx].is_output = o;
        }
        if let Some(d) = patch.get("dist") {
            self.set_column_dist(idx, d)?;
        }
        self.invalidate();
        Ok(())
    }

    fn retype_column(&mut self, idx: usize, dt: ColumnType) -> AppResult<()> {
        let name = self.columns[idx].name.clone();
        let ds = self.datasets.iter_mut().find(|d| Some(&d.id) == self.active.as_ref()).ok_or_else(|| AppError::state("没有活动数据集"))?;
        let col = ds.columns.iter_mut().find(|c| c.name == name).ok_or_else(|| AppError::state("列不存在"))?;
        let n = col.n();
        let text: Vec<String> = if col.text.len() == n && n > 0 {
            col.text.clone()
        } else {
            (0..n)
                .map(|i| {
                    let v = col.num.get(i).copied().unwrap_or(f64::NAN);
                    if v.is_finite() {
                        io::fmt_plain(v)
                    } else {
                        String::new()
                    }
                })
                .collect()
        };
        match dt {
            ColumnType::Numeric => {
                let num: Vec<f64> = text.iter().map(|s| s.trim().parse::<f64>().ok().filter(|x| x.is_finite()).unwrap_or(f64::NAN)).collect();
                col.num = num;
                col.text = text;
            }
            ColumnType::Bool => {
                let num: Vec<f64> = text
                    .iter()
                    .map(|s| match s.trim() {
                        "是" | "true" | "True" | "TRUE" | "yes" | "1" => 1.0,
                        "否" | "false" | "False" | "FALSE" | "no" | "0" => 0.0,
                        _ => f64::NAN,
                    })
                    .collect();
                col.num = num;
                col.text = text;
            }
            _ => {
                col.num = vec![f64::NAN; n];
                col.text = text;
            }
        }
        col.dtype = Some(dt);
        let p = &mut self.columns[idx];
        p.dtype = dt;
        p.user_override = Some(dt);
        p.enabled = dt != ColumnType::Empty;
        if !matches!(dt, ColumnType::Numeric | ColumnType::Bool) {
            p.is_output = false;
        }
        // recompute stats / missing
        let colv = col.num.clone();
        let textv = col.text.clone();
        if dt == ColumnType::Numeric {
            let vals: Vec<f64> = colv.iter().copied().filter(|v| v.is_finite()).collect();
            p.missing = colv.len() - vals.len();
            if !vals.is_empty() {
                let mean_v = crate::mathx::mean(&vals);
                let std_v = crate::mathx::std_dev(&vals, 1);
                p.stats = ColumnStats {
                    min: Some(vals.iter().cloned().fold(f64::INFINITY, f64::min)),
                    max: Some(vals.iter().cloned().fold(f64::NEG_INFINITY, f64::max)),
                    mean: Some(mean_v),
                    std: Some(std_v),
                };
                p.outliers = if std_v > 0.0 { vals.iter().filter(|v| ((*v - mean_v) / std_v).abs() > 3.0).count() } else { 0 };
            }
        } else if dt == ColumnType::Bool {
            p.missing = colv.iter().filter(|v| v.is_nan()).count();
            p.stats = ColumnStats::default();
        } else {
            p.missing = textv.iter().filter(|s| s.is_empty()).count();
            p.stats = ColumnStats::default();
        }
        // dist resets when switching to non-numeric
        if !matches!(dt, ColumnType::Numeric | ColumnType::Bool) {
            p.dist = DistSpec::default();
        }
        Ok(())
    }

    fn set_column_dist(&mut self, idx: usize, d: &Value) -> AppResult<()> {
        if d.is_null() {
            self.columns[idx].dist = DistSpec::default();
            return Ok(());
        }
        let dname = d.get("dist").and_then(|v| v.as_str()).unwrap_or("auto");
        if dname == "auto" {
            self.columns[idx].dist = DistSpec::default();
            return Ok(());
        }
        let resolved = dist::resolve_name(dname).ok_or_else(|| AppError::validation(format!("未知分布：{}", dname)))?;
        if resolved == "empirical" {
            self.columns[idx].dist = DistSpec { dist: "empirical".into(), params: None, source: DistSource::Empirical, label: "经验分布".into() };
            return Ok(());
        }
        let params_v = d.get("params").cloned().unwrap_or(Value::Null);
        let params: Option<Vec<f64>> = if params_v.is_null() {
            None
        } else if let Some(arr) = params_v.as_array() {
            let v: Vec<f64> = arr.iter().filter_map(|x| x.as_f64()).collect();
            if v.len() != arr.len() {
                return Err(AppError::validation("分布参数必须为数字"));
            }
            Some(v)
        } else {
            return Err(AppError::validation("分布参数格式不正确"));
        };
        let params = match params {
            Some(p) => {
                let np = dist::normalize_params(&resolved, &p)
                    .ok_or_else(|| AppError::validation(format!("分布「{}」的参数不合法（需要 {} 个参数）", dist::label_zh(&resolved), dist::param_count(&resolved).unwrap_or(0))))?;
                // if the column is numeric, check that this distribution can produce its data? (skip; manual override allowed)
                np
            }
            None => {
                // auto-fit this distribution to the column data
                let obs = self.column_obs(&self.columns[idx].name.clone()).unwrap_or_default();
                let mean_v = crate::mathx::mean(&obs);
                let std_v = crate::mathx::std_dev(&obs, 0);
                dist::fit_params(&resolved, &obs, mean_v, std_v).ok_or_else(|| AppError::validation(format!("无法为该列数据估计「{}」的参数，请手动输入参数", dist::label_zh(&resolved))))?
            }
        };
        let source = if resolved == "pert" { DistSource::Pert } else { DistSource::Manual };
        let label = dist::chip_label(&resolved, Some(&params));
        self.columns[idx].dist = DistSpec { dist: resolved, params: Some(params), source, label };
        Ok(())
    }

    pub fn rename_column(&mut self, col: &str, new_name: &str) -> AppResult<()> {
        let name = new_name.trim();
        if name.is_empty() {
            return Err(AppError::validation("列名不能为空"));
        }
        if name.chars().count() > 40 {
            return Err(AppError::validation("列名不能超过 40 个字符"));
        }
        if self.columns.iter().any(|c| c.name == name) {
            return Err(AppError::validation(format!("列名「{}」已存在", name)));
        }
        if self.find_profile(col).is_none() {
            return Err(AppError::validation(format!("列「{}」不存在", col)));
        }
        if let Some(ds) = self.datasets.iter_mut().find(|d| Some(&d.id) == self.active.as_ref()) {
            if let Some(c) = ds.columns.iter_mut().find(|c| c.name == col) {
                c.name = name.to_string();
            }
        }
        if let Some(p) = self.columns.iter_mut().find(|c| c.name == col) {
            p.name = name.to_string();
        }
        // rewrite formula bindings (`var = oldcol`)
        for line in self.model.formula.bindings.iter_mut() {
            if let Some(eq) = line.find('=') {
                let rhs = line[eq + 1..].trim();
                if rhs == col {
                    *line = format!("{} = {}", line[..eq].trim(), name);
                }
            }
        }
        // rewrite algorithm params / memory string references
        rewrite_algo_refs(&mut self.model.algo_params, col, name);
        for (_, v) in self.model.algo_memory.iter_mut() {
            rewrite_algo_refs(v, col, name);
        }
        self.revalidate_formula();
        self.clear_result();
        self.stale = false;
        self.dirty = true;
        Ok(())
    }

    pub fn delete_column(&mut self, col: &str) -> AppResult<()> {
        if self.columns.len() <= 1 {
            return Err(AppError::validation("至少需要保留一列"));
        }
        let idx = self.columns.iter().position(|c| c.name == col).ok_or_else(|| AppError::validation(format!("列「{}」不存在", col)))?;
        self.columns.remove(idx);
        if let Some(ds) = self.datasets.iter_mut().find(|d| Some(&d.id) == self.active.as_ref()) {
            ds.columns.retain(|c| c.name != col);
        }
        self.revalidate_formula();
        self.clear_result();
        self.stale = false;
        self.dirty = true;
        Ok(())
    }

    pub fn bulk_columns(&mut self, op: &str) -> AppResult<()> {
        match op {
            "enable_all" => {
                for p in self.columns.iter_mut() {
                    p.enabled = p.dtype != ColumnType::Empty;
                }
            }
            "disable_all" => {
                for p in self.columns.iter_mut() {
                    p.enabled = false;
                    p.is_output = false;
                }
            }
            "clear_output" => {
                for p in self.columns.iter_mut() {
                    p.is_output = false;
                }
            }
            "outputs_from_dist" => {
                for p in self.columns.iter_mut() {
                    p.is_output = matches!(p.dtype, ColumnType::Numeric | ColumnType::Bool) && p.enabled && p.dist.dist != "auto";
                }
            }
            other => return Err(AppError::validation(format!("未知批量操作：{}", other))),
        }
        self.invalidate();
        Ok(())
    }

    // -----------------------------------------------------------------------
    // Params
    // -----------------------------------------------------------------------

    pub fn set_params(&mut self, patch: &Value) -> ParamsView {
        let mut errors: Vec<KeyMsg> = Vec::new();
        if let Some(v) = patch.get("n_trials") {
            match v.as_f64() {
                Some(n) if n >= 1.0 && n <= 1e9 => {
                    // only mark results stale when the value actually changes (re-committing on blur is a no-op)
                    let nv = n.round() as u64;
                    if self.params.n_trials != nv {
                        self.params.n_trials = nv;
                        self.invalidate();
                    }
                }
                _ => errors.push(KeyMsg::new("n_trials", "迭代次数需为 1 ~ 1,000,000,000 的整数")),
            }
        }
        if let Some(v) = patch.get("sampling_engine").or_else(|| patch.get("engine")) {
            if let Some(s) = v.as_str() {
                let eng = crate::sampler::normalize_engine(s).to_string();
                if self.params.sampling_engine != eng {
                    self.params.sampling_engine = eng;
                    self.invalidate();
                }
            } else {
                errors.push(KeyMsg::new("sampling_engine", "抽样引擎不受支持（可选 21 种经典抽样引擎，如 mc / lhs / halton / sobol / hmc）"));
            }
        }
        if let Some(v) = patch.get("seed") {
            if v.is_null() {
                if self.params.seed.is_some() {
                    self.params.seed = None;
                    self.invalidate();
                }
            } else if let Some(n) = v.as_f64() {
                if n >= 0.0 && n <= 1.8e19 {
                    let nv = Some(n as u64);
                    if self.params.seed != nv {
                        self.params.seed = nv;
                        self.invalidate();
                    }
                } else {
                    errors.push(KeyMsg::new("seed", "随机种子需为非负整数"));
                }
            } else {
                errors.push(KeyMsg::new("seed", "随机种子需为非负整数"));
            }
        }
        if let Some(v) = patch.get("percentiles") {
            match v.as_array() {
                Some(arr) => {
                    let mut vals: Vec<f64> = Vec::new();
                    let mut bad = false;
                    for x in arr {
                        match x.as_f64() {
                            Some(p) if p > 0.0 && p < 100.0 && p.is_finite() => vals.push((p * 1000.0).round() / 1000.0),
                            _ => {
                                bad = true;
                                break;
                            }
                        }
                    }
                    if bad || vals.is_empty() {
                        errors.push(KeyMsg::new("percentiles", "分位数需在 (0,100) 内，且至少一个"));
                    } else {
                        vals.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                        vals.dedup_by(|a, b| (*a - *b).abs() < 1e-9);
                        if vals.len() != self.params.percentiles.len()
                            || vals.iter().zip(self.params.percentiles.iter()).any(|(a, b)| (*a - *b).abs() > 1e-12)
                        {
                            self.params.percentiles = vals;
                            self.invalidate();
                        }
                    }
                }
                None => errors.push(KeyMsg::new("percentiles", "分位数需为数字列表")),
            }
        }
        if let Some(v) = patch.get("confidence") {
            match v.as_f64() {
                Some(c) if c > 0.0 && c < 100.0 => {
                    if (self.params.confidence - c).abs() > 1e-12 {
                        self.params.confidence = c;
                        self.invalidate();
                    }
                }
                _ => errors.push(KeyMsg::new("confidence", "置信水平需在 (0,100) 内")),
            }
        }
        if let Some(v) = patch.get("target_rel_pct") {
            match v.as_f64() {
                Some(t) if t >= 0.01 && t <= 100.0 => {
                    let changed = (self.params.target_rel_pct - t).abs() > 1e-12;
                    self.params.target_rel_pct = t;
                    if changed {
                        if let Some(r) = self.result.as_mut() {
                            for c in r.conv.iter_mut() {
                                conv::retarget(c, t);
                            }
                        }
                    }
                    self.invalidate();
                }
                _ => errors.push(KeyMsg::new("target_rel_pct", "目标相对精度需在 [0.01, 100] 内")),
            }
        }
        if let Some(v) = patch.get("risk") {
            if let Some(obj) = v.as_object() {
                if let Some(e) = obj.get("enabled").and_then(|x| x.as_bool()) {
                    self.params.risk.enabled = e;
                }
                if let Some(t) = obj.get("threshold") {
                    match t.as_f64() {
                        Some(x) if x.is_finite() => self.params.risk.threshold = x,
                        _ => errors.push(KeyMsg::new("risk.threshold", "阈值需为有限数字")),
                    }
                }
                if let Some(d) = obj.get("direction").and_then(|x| x.as_str()) {
                    if d == "gt" || d == "lt" {
                        self.params.risk.direction = d.to_string();
                    } else {
                        errors.push(KeyMsg::new("risk.direction", "方向需为 gt 或 lt"));
                    }
                }
                self.invalidate();
            }
        }
        if let Some(v) = patch.get("metrics") {
            if let Some(arr) = v.as_array() {
                let mut ms: Vec<String> = Vec::new();
                let known: Vec<String> = stats::metric_meta().iter().map(|m| m.key.clone()).collect();
                let customs: Vec<String> = self.custom_metrics.iter().map(|c| format!("custom:{}", c.name)).collect();
                for x in arr {
                    if let Some(s) = x.as_str() {
                        if (known.contains(&s.to_string()) || customs.contains(&s.to_string())) && !ms.contains(&s.to_string()) {
                            ms.push(s.to_string());
                        }
                    }
                }
                self.params.metrics = ms;
                self.invalidate();
            }
        }
        if let Some(v) = patch.get("algo_metrics") {
            if let Some(obj) = v.as_object() {
                let mut next: BTreeMap<String, Vec<String>> = BTreeMap::new();
                for (algo, val) in obj {
                    let is_custom = self.custom_algo(algo).is_some();
                    if !is_custom && self.algo_meta(algo).is_none() {
                        continue;
                    }
                    let arr = match val.as_array() {
                        Some(a) => a,
                        None => continue,
                    };
                    let cat = crate::algo_metrics::catalog(algo, is_custom);
                    let all_keys: Vec<String> = cat.iter().map(|m| m.key.clone()).collect();
                    let wanted: Vec<String> = arr.iter().filter_map(|x| x.as_str()).map(|s| s.to_string()).collect();
                    // keep catalog order, drop unknown keys; an explicit full selection equals the default (all on)
                    let ordered: Vec<String> = all_keys.iter().filter(|k| wanted.iter().any(|w| w == *k)).cloned().collect();
                    if ordered.len() != all_keys.len() {
                        next.insert(algo.clone(), ordered);
                    }
                }
                if next != self.params.algo_metrics {
                    self.params.algo_metrics = next;
                    self.invalidate();
                }
            }
        }
        if let Some(v) = patch.get("show_histogram").and_then(|x| x.as_bool()) {
            self.params.show_histogram = v;
        }
        self.params.errors = errors;
        self.params.clone()
    }

    // -----------------------------------------------------------------------
    // Run planning
    // -----------------------------------------------------------------------

    fn source_for_profile(&mut self, name: &str) -> AppResult<(VarSource, String)> {
        let prof = self.find_profile(name).cloned().ok_or_else(|| AppError::validation(format!("列「{}」不存在", name)))?;
        let obs = self.column_obs(name).unwrap_or_default();
        if obs.is_empty() {
            return Err(AppError::validation(format!("列「{}」没有有效数值", name)));
        }
        match prof.dist.source {
            DistSource::Empirical => Ok((VarSource::Empirical { obs }, "经验分布".to_string())),
            DistSource::Manual | DistSource::Pert => {
                if prof.dist.dist == "empirical" {
                    return Ok((VarSource::Empirical { obs }, "经验分布".to_string()));
                }
                match &prof.dist.params {
                    Some(p) => {
                        if dist::normalize_params(&prof.dist.dist, p).is_none() {
                            return Err(AppError::validation(format!("列「{}」的分布参数不合法", name)));
                        }
                        Ok((VarSource::Dist { dist: prof.dist.dist.clone(), params: p.clone() }, format!("手动指定（{}）", dist::label_zh(&prof.dist.dist))))
                    }
                    None => {
                        let mean_v = crate::mathx::mean(&obs);
                        let std_v = crate::mathx::std_dev(&obs, 0);
                        let p = dist::fit_params(&prof.dist.dist, &obs, mean_v, std_v)
                            .ok_or_else(|| AppError::validation(format!("列「{}」无法估计「{}」的参数", name, dist::label_zh(&prof.dist.dist))))?;
                        Ok((VarSource::Dist { dist: prof.dist.dist.clone(), params: p }, format!("指定分布（{}）", dist::label_zh(&prof.dist.dist))))
                    }
                }
            }
            DistSource::Auto => {
                if prof.dist.dist != "auto" && prof.dist.params.is_some() {
                    let p = prof.dist.params.clone().unwrap_or_default();
                    return Ok((VarSource::Dist { dist: prof.dist.dist.clone(), params: p }, format!("手动指定（{}）", dist::label_zh(&prof.dist.dist))));
                }
                let fit = self.ensure_fit(name, false).ok_or_else(|| AppError::validation(format!("列「{}」无法拟合分布", name)))?;
                if fit.failed || fit.dist == "empirical" {
                    Ok((VarSource::Empirical { obs }, "经验分布".to_string()))
                } else {
                    Ok((VarSource::Dist { dist: fit.dist.clone(), params: fit.params.clone() }, format!("自动拟合（{}）", dist::label_zh(&fit.dist))))
                }
            }
        }
    }

    /// Build the immutable plan consumed by the simulation engine.
    pub fn build_plan(&mut self) -> AppResult<RunPlan> {
        if self.active_dataset().is_none() {
            return Err(AppError::state("请先导入数据"));
        }
        let seed = self.params.seed.unwrap_or_else(rand::random::<u64>);
        let stat_opts = StatOpts {
            percentiles: self.params.percentiles.clone(),
            confidence: self.params.confidence / 100.0,
            risk_threshold: if self.params.risk.enabled { Some(self.params.risk.threshold) } else { None },
            risk_direction: self.params.risk.direction.clone(),
            seed: Some(seed),
            custom: self.custom_metrics.clone(),
        };
        let mut vars: Vec<PlanVar> = Vec::new();
        let mut dist_labels: Vec<String> = Vec::new();
        let mut warnings: Vec<String> = Vec::new();
        let mode = self.model.mode;
        match mode {
            Mode::Fit => {
                let outs: Vec<String> = self
                    .columns
                    .iter()
                    .filter(|c| c.is_output && c.enabled && matches!(c.dtype, ColumnType::Numeric | ColumnType::Bool))
                    .map(|c| c.name.clone())
                    .collect();
                if outs.is_empty() {
                    return Err(AppError::validation("请至少选择一个输出变量（在「数据配置」中开启「输出」）"));
                }
                for name in outs {
                    let (src, lab) = self.source_for_profile(&name)?;
                    vars.push(PlanVar { name, source: src });
                    dist_labels.push(lab);
                }
            }
            Mode::Formula => {
                self.revalidate_formula();
                let check = self.model.formula.check.clone();
                if !check.ok {
                    let pos = check.pos.unwrap_or(0);
                    return Err(AppError::formula(check.message.clone(), pos));
                }
                let mut seen: Vec<String> = Vec::new();
                for line in self.model.formula.bindings.clone() {
                    let b = match formula::parse_binding(&line, &self.column_names()) {
                        Some(b) => b,
                        None => continue,
                    };
                    if !b.ok {
                        return Err(AppError::validation(format!("变量绑定错误：{}", b.note)));
                    }
                    if b.kind == "column" {
                        let cname = b.column.clone().unwrap_or_default();
                        let (src, lab) = self.source_for_profile(&cname)?;
                        if !seen.contains(&b.var) {
                            vars.push(PlanVar { name: b.var.clone(), source: src });
                            dist_labels.push(lab);
                            seen.push(b.var.clone());
                        }
                    } else {
                        let d = b.dist.clone().unwrap_or_default();
                        let params = match &b.params {
                            Some(p) => p.clone(),
                            None => {
                                // auto-fit this distribution on the column named like the variable (if any)
                                if let Some(obs) = self.column_obs(&b.var) {
                                    let mean_v = crate::mathx::mean(&obs);
                                    let std_v = crate::mathx::std_dev(&obs, 0);
                                    dist::fit_params(&d, &obs, mean_v, std_v)
                                        .ok_or_else(|| AppError::validation(format!("变量「{}」：无法估计「{}」的参数，请显式指定", b.var, dist::label_zh(&d))))?
                                } else {
                                    return Err(AppError::validation(format!("变量「{}」：请为「{}」指定参数", b.var, dist::label_zh(&d))));
                                }
                            }
                        };
                        if dist::normalize_params(&d, &params).is_none() {
                            return Err(AppError::validation(format!("变量「{}」：分布参数不合法", b.var)));
                        }
                        vars.push(PlanVar { name: b.var.clone(), source: VarSource::Dist { dist: d.clone(), params } });
                        dist_labels.push(format!("指定分布（{}）", dist::label_zh(&d)));
                        seen.push(b.var.clone());
                    }
                }
                if vars.is_empty() {
                    return Err(AppError::validation("公式模式至少需要一个变量绑定（如 price = 售价）"));
                }
            }
            Mode::Algorithm => {
                let check = self.validate_algo(&self.model.algo_name, &self.model.algo_params);
                if !check.ok {
                    return Err(AppError::validation(format!("算法参数错误：{}", check.errors.iter().map(|e| e.message.clone()).collect::<Vec<_>>().join("；"))));
                }
                let algo_meta_now = self.algo_meta(&self.model.algo_name);
                if self.custom_algo(&self.model.algo_name).is_none() && algo_meta_now.is_none() {
                    return Err(AppError::validation(format!("未知算法：{}", self.model.algo_name)));
                }
                let inputs: Vec<String> = self
                    .columns
                    .iter()
                    .filter(|c| c.enabled && matches!(c.dtype, ColumnType::Numeric | ColumnType::Bool))
                    .map(|c| c.name.clone())
                    .collect();
                if inputs.is_empty() {
                    return Err(AppError::validation("算法模式至少需要一个启用且为数值/布尔的输入列"));
                }
                if let Some(meta) = &algo_meta_now {
                    if inputs.len() < meta.min_inputs {
                        warnings.push(format!("算法「{}」建议至少 {} 个输入变量，当前 {} 个", meta.name, meta.min_inputs, inputs.len()));
                    }
                }
                for name in inputs {
                    let (src, lab) = self.source_for_profile(&name)?;
                    vars.push(PlanVar { name, source: src });
                    dist_labels.push(lab);
                }
                // normalise params (rounded ints etc.)
                self.model.algo_params = check.normalized;
            }
        }
        let dist_source = dist_labels.first().cloned().unwrap_or_default();
        Ok(RunPlan {
            mode,
            n_trials: self.params.n_trials.min(50_000_000) as usize,
            seed,
            vars,
            algo_name: self.model.algo_name.clone(),
            algo_params: self.model.algo_params.clone(),
            custom_algo: self.custom_algo(&self.model.algo_name).cloned(),
            sampling_engine: self.params.sampling_engine.clone(),
            formula_expr: self.model.formula.expr.clone(),
            metrics: self.params.metrics.clone(),
            algo_metrics: self.params.algo_metrics.get(&self.model.algo_name).cloned(),
            stat_opts,
            target_rel_pct: self.params.target_rel_pct,
            show_histogram: self.params.show_histogram,
            dist_source,
            warnings,
        })
    }

    pub fn commit_run(&mut self, out: RunOutput, meta: RunMeta) {
        self.run_id = meta.run_id;
        self.result = Some(RunResult {
            meta,
            variables: out.variables,
            samples: out.samples,
            outputs: out.outputs,
            rows: out.rows,
            kpis: out.kpis,
            mini_hist: out.mini_hist,
            sens: out.sens,
            conv: out.conv,
            dist_source: out.dist_source,
            warnings: out.warnings,
            algo_metrics: out.algo_metrics,
        });
        self.edit = None;
        self.edited_applied = false;
        self.stale = false;
        self.dirty = true;
    }

    pub fn results_view(&self) -> AppResult<ResultsView> {
        let r = self.result.as_ref().ok_or_else(|| AppError::state("尚未运行模拟，暂无结果"))?;
        let mut meta = r.meta.clone();
        meta.stale = self.stale;
        let (rows, edited) = if self.edited_applied {
            if let Some(sm) = &self.edit {
                let rows = sm.to_result_rows();
                let info = EditedInfo { applied: true, n_manual: sm.n_manual(), n_formula: sm.n_formula() };
                (rows, info)
            } else {
                (r.rows.clone(), EditedInfo::default())
            }
        } else {
            (r.rows.clone(), EditedInfo::default())
        };
        Ok(ResultsView {
            meta,
            variables: r.variables.clone(),
            rows,
            kpis: r.kpis.clone(),
            mini_hist: r.mini_hist.clone(),
            edited,
            algo_metrics: r.algo_metrics.clone(),
        })
    }

    pub fn diagnostics(&self) -> Diagnostics {
        match &self.result {
            Some(r) => Diagnostics { sensitivity: r.sens.clone(), convergence: r.conv.clone() },
            None => Diagnostics::default(),
        }
    }

    pub fn precheck(&mut self) -> Precheck {
        let n_trials = self.params.n_trials as f64;
        let (outputs, mode_ok, mut messages) = match self.model.mode {
            Mode::Fit => {
                let outs = self.columns.iter().filter(|c| c.is_output && c.enabled && matches!(c.dtype, ColumnType::Numeric | ColumnType::Bool)).count();
                let ok = outs > 0;
                let mut msgs = Vec::new();
                if !ok {
                    msgs.push(LevelMsg { level: "warning".into(), message: "未选择输出变量：请在「数据配置」中开启至少一个数值列的「输出」".into() });
                }
                (outs, ok, msgs)
            }
            Mode::Formula => {
                self.revalidate_formula();
                let c = self.model.formula.check.clone();
                let mut msgs = Vec::new();
                if !c.ok {
                    msgs.push(LevelMsg { level: "error".into(), message: format!("公式校验未通过：{}", c.message) });
                }
                (1usize, c.ok, msgs)
            }
            Mode::Algorithm => {
                let c = self.validate_algo(&self.model.algo_name, &self.model.algo_params);
                let inputs = self.columns.iter().filter(|c| c.enabled && matches!(c.dtype, ColumnType::Numeric | ColumnType::Bool)).count();
                let mut msgs = Vec::new();
                for e in &c.errors {
                    msgs.push(LevelMsg { level: "error".into(), message: e.message.clone() });
                }
                if let Some(meta) = self.algo_meta(&self.model.algo_name) {
                    if inputs < meta.min_inputs {
                        msgs.push(LevelMsg { level: "warning".into(), message: format!("算法建议至少 {} 个输入变量，当前 {} 个", meta.min_inputs, inputs) });
                    }
                }
                (1usize, c.ok && inputs > 0, msgs)
            }
        };
        let peak = (n_trials * (outputs.max(1) as f64) * 2.0 * 8.0 * 1.5) as u64;
        if n_trials > 1_000_000.0 {
            messages.push(LevelMsg { level: "warning".into(), message: "迭代次数较大（>100 万），运行可能需要数秒".into() });
        }
        Precheck { peak_memory_bytes: peak, outputs, metrics_selected: self.params.metrics.len(), mode_ok, messages }
    }
}

fn rewrite_algo_refs(v: &mut Value, old: &str, new: &str) {
    match v {
        Value::String(s) => {
            if s == old {
                *s = new.to_string();
            }
        }
        Value::Array(a) => {
            for x in a.iter_mut() {
                rewrite_algo_refs(x, old, new);
            }
        }
        Value::Object(m) => {
            for (_, x) in m.iter_mut() {
                rewrite_algo_refs(x, old, new);
            }
        }
        _ => {}
    }
}

pub fn now_string() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

pub fn make_meta(run_id: u64, plan_mode: Mode, algorithm: String, n_trials: u64, seed_used: u64, elapsed_ms: u64) -> RunMeta {
    RunMeta {
        run_id,
        status: "done".into(),
        mode: match plan_mode {
            Mode::Fit => "fit".into(),
            Mode::Formula => "formula".into(),
            Mode::Algorithm => "algorithm".into(),
        },
        algorithm,
        n_trials,
        seed_used,
        elapsed_ms,
        ran_at: now_string(),
        stale: false,
        formula_expr: String::new(),
        algorithm_params: None,
        sampling_engine: String::new(),
    }
}

/// Count of enabled numeric/bool columns (used by several commands).
pub fn numeric_input_count(inner: &AppInner) -> usize {
    inner.columns.iter().filter(|c| c.enabled && matches!(c.dtype, ColumnType::Numeric | ColumnType::Bool)).count()
}

pub fn _unused_engine_ref() -> Option<fn(&RunPlan, &AtomicBool, &(dyn Fn(&str, f64) + Send + Sync)) -> AppResult<RunOutput>> {
    Some(engine::run)
}

impl AppInner {
    /// Replace the active dataset's data with an edited/cleaned raw table.
    ///
    /// The edited table is persisted under `<prefs>/datasets/<dataset id>/<name>.csv` and the
    /// active dataset is re-pointed at that managed file, so saving/reopening a project
    /// (`.stproj` stores the data path) keeps the edits without touching the user's source file.
    pub fn apply_raw_table(&mut self, raw: &crate::clean::RawData, prefs_dir: &std::path::Path) -> AppResult<()> {
        use crate::io::{build_dataset, profile_column, RawTable};
        let id = self.active.clone().ok_or_else(|| AppError::state("请先导入数据"))?;
        let old = self
            .datasets
            .iter()
            .find(|d| d.id == id)
            .cloned()
            .ok_or_else(|| AppError::state("数据集不存在"))?;
        if raw.rows.is_empty() {
            return Err(AppError::validation("清洗/编辑后没有数据行，无法应用"));
        }
        if raw.headers.is_empty() {
            return Err(AppError::validation("至少需要保留一列"));
        }
        let old_profiles = self.columns.clone();
        // File stem must equal the dataset name so reopening the managed CSV re-derives the
        // same dataset name (project open matches `data.dataset`).
        let name = sanitize_dataset_file_name(&old.name);
        let dir = prefs_dir.join("datasets").join(&id);
        std::fs::create_dir_all(&dir).map_err(|e| AppError::io(format!("无法创建数据目录：{}", e)))?;
        let path = dir.join(format!("{}.csv", name));
        {
            let mut wtr = csv::WriterBuilder::new()
                .from_path(&path)
                .map_err(|e| AppError::io(format!("无法写入数据文件：{}", e)))?;
            wtr.write_record(raw.headers.iter().map(|h| h.as_str()))
                .map_err(|e| AppError::io(format!("写入表头失败：{}", e)))?;
            for row in &raw.rows {
                let mut norm: Vec<String> = Vec::with_capacity(raw.headers.len());
                for c in 0..raw.headers.len() {
                    norm.push(row.get(c).cloned().unwrap_or_default());
                }
                wtr.write_record(norm.iter().map(|s| s.as_str()))
                    .map_err(|e| AppError::io(format!("写入数据失败：{}", e)))?;
            }
            wtr.flush().map_err(|e| AppError::io(format!("写入数据失败：{}", e)))?;
        }
        let meta = std::fs::metadata(&path).ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let mtime = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0);
        let table = RawTable {
            name: name.clone(),
            sheet: old.sheet.clone(),
            headers: raw.headers.clone(),
            rows: raw.rows.clone(),
        };
        // Keep the managed file's stem in sync with the rebuilt dataset name.
        let mut warnings: Vec<String> = Vec::new();
        let new_ds = build_dataset(id.clone(), &table, &path.to_string_lossy().to_string(), size, mtime, &mut warnings);
        let mut profiles: Vec<ColumnProfile> = Vec::new();
        for (i, c) in new_ds.columns.iter().enumerate() {
            let mut p = profile_column(i, c, &mut warnings);
            if let Some(op) = old_profiles.iter().find(|x| x.name == c.name) {
                p.enabled = op.enabled;
                p.is_output = op.is_output;
                p.user_override = op.user_override;
                if op.dist.source == DistSource::Empirical || (!op.dist.dist.is_empty() && op.dist.dist != "auto") {
                    p.dist = op.dist.clone();
                }
            } else if matches!(c.dtype, Some(ColumnType::Numeric)) && p.user_override.is_none() {
                p.is_output = true;
            }
            profiles.push(p);
        }
        if let Some(d) = self.datasets.iter_mut().find(|d| d.id == id) {
            *d = new_ds;
        }
        self.columns = profiles;
        self.warnings = warnings;
        self.edit = None;
        self.raw_edit = None;
        self.edited_applied = false;
        self.fit_cache.clear();
        self.result_sheet_passthrough = None;
        self.invalidate();
        Ok(())
    }

    /// Import a data file (CSV/XLSX/JSON) and activate the first resulting dataset.
    pub fn import_path(&mut self, path: &std::path::Path) -> AppResult<ImportResult> {
        let mut warnings: Vec<String> = Vec::new();
        let tables = crate::io::read_file(path, &mut warnings)?;
        self.pending_xlsx_styles = crate::io::take_pending_xlsx_styles();
        if tables.is_empty() {
            return Err(AppError::import("文件中没有可用的数据表"));
        }
        let meta = std::fs::metadata(path).ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let mtime = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0);
        let src = path.to_string_lossy().to_string();
        let base = self.datasets.len();
        let mut new_ids = Vec::new();
        for (i, t) in tables.iter().enumerate() {
            let id = format!("ds{}", base + i);
            let ds = crate::io::build_dataset(id.clone(), t, &src, size, mtime, &mut warnings);
            self.datasets.push(ds);
            new_ids.push(id);
        }
        let active = new_ids.first().cloned().ok_or_else(|| AppError::import("没有可用数据集"))?;
        self.set_active(&active)?;
        self.auto_outputs();
        self.result_sheet_passthrough = None;
        let mut all = warnings;
        all.extend(self.warnings.clone());
        self.warnings = all.clone();
        let ds_list: Vec<DatasetBrief> = self
            .datasets
            .iter()
            .map(|d| crate::io::dataset_brief(d, Some(&d.id) == self.active.as_ref()))
            .collect();
        let file_name = path.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        Ok(ImportResult { source_path: src, file_name, size, mtime, datasets: ds_list, active, warnings: all })
    }
}

fn sanitize_dataset_file_name(s: &str) -> String {
    let out: String = s
        .chars()
        .map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    let trimmed = out.trim().trim_end_matches('.').trim();
    if trimmed.is_empty() {
        "数据集".to_string()
    } else {
        trimmed.chars().take(80).collect()
    }
}
