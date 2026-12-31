//! Shared serde data model: field names are the API contract with the frontend.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ColumnType {
    Numeric,
    Categorical,
    Datetime,
    Bool,
    Empty,
}

impl ColumnType {
    pub fn as_str(&self) -> &'static str {
        match self {
            ColumnType::Numeric => "numeric",
            ColumnType::Categorical => "categorical",
            ColumnType::Datetime => "datetime",
            ColumnType::Bool => "bool",
            ColumnType::Empty => "empty",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DistSource {
    Auto,
    Manual,
    Empirical,
    Pert,
}

impl Default for DistSource {
    fn default() -> Self {
        DistSource::Auto
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Fit,
    Formula,
    Algorithm,
}

impl Default for Mode {
    fn default() -> Self {
        Mode::Fit
    }
}

/// One column of a dataset. Numeric/bool columns fill `num`; text columns fill `text`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Column {
    pub name: String,
    pub dtype: Option<ColumnType>,
    pub num: Vec<f64>,
    pub text: Vec<String>,
}

impl Column {
    pub fn n(&self) -> usize {
        self.num.len().max(self.text.len())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Dataset {
    pub id: String,
    pub name: String,
    pub sheet: String,
    pub source_path: String,
    pub n_rows: usize,
    pub mtime: f64,
    pub size: u64,
    #[serde(skip)]
    pub columns: Vec<Column>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DistSpec {
    pub dist: String,
    pub params: Option<Vec<f64>>,
    pub source: DistSource,
    pub label: String,
}

impl Default for DistSpec {
    fn default() -> Self {
        Self { dist: "auto".into(), params: None, source: DistSource::Auto, label: "自动拟合".into() }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ColumnStats {
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub mean: Option<f64>,
    pub std: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ColumnProfile {
    pub index: usize,
    pub name: String,
    pub dtype: ColumnType,
    pub confidence: f32,
    pub enabled: bool,
    pub is_output: bool,
    pub user_override: Option<ColumnType>,
    pub missing: usize,
    pub outliers: usize,
    pub dist: DistSpec,
    pub stats: ColumnStats,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Counts {
    pub enabled: usize,
    pub output: usize,
    pub missing: usize,
    pub outliers: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SchemaView {
    pub dataset: String,
    pub rows: usize,
    pub cols: usize,
    pub missing_pct: f64,
    pub active_dataset: String,
    pub counts: Counts,
    pub columns: Vec<ColumnProfile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatasetBrief {
    pub id: String,
    pub name: String,
    pub sheet: String,
    pub rows: usize,
    pub cols: usize,
    pub memory_bytes: u64,
    pub missing_pct: f64,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportResult {
    pub source_path: String,
    pub file_name: String,
    pub size: u64,
    pub mtime: f64,
    pub datasets: Vec<DatasetBrief>,
    pub active: String,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewColumn {
    pub name: String,
    pub dtype: ColumnType,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewPage {
    pub offset: usize,
    pub total: usize,
    pub columns: Vec<PreviewColumn>,
    pub rows: Vec<Vec<Option<String>>>,
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BindingView {
    pub var: String,
    #[serde(rename = "kind")]
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub params: Option<Vec<f64>>,
    pub ok: bool,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct FormulaCheck {
    pub ok: bool,
    pub pos: Option<usize>,
    pub message: String,
    pub n_vars: usize,
    pub undefined: Vec<String>,
    pub bindings: Vec<BindingView>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct FormulaView {
    pub expr: String,
    pub bindings: Vec<String>,
    pub check: FormulaCheck,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Top3Item {
    pub name: String,
    pub aic: f64,
    pub gof: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct FitPreview {
    pub column: String,
    pub dist: String,
    pub params: Vec<f64>,
    pub kind: String,
    pub aic: f64,
    pub failed: bool,
    pub fail_reason: String,
    pub top3: Vec<Top3Item>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct FitView {
    pub outputs: Vec<String>,
    pub recommendations: Vec<FitPreview>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AlgoSelView {
    pub name: String,
    pub params: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelView {
    pub mode: Mode,
    pub fit: FitView,
    pub formula: FormulaView,
    pub algorithm: AlgoSelView,
    pub algorithm_memory: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParamItem {
    pub key: String,
    pub kind: String,
    pub basic: bool,
    pub default: serde_json::Value,
    pub choices: Option<Vec<String>>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    pub label_key: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlgoMeta {
    pub name: String,
    pub name_en: String,
    pub group: String,
    pub group_label_key: String,
    pub icon: String,
    pub desc_key: String,
    pub desc: String,
    pub min_inputs: usize,
    pub output_roles: Vec<String>,
    pub example: String,
    pub defaults: serde_json::Value,
    pub params: Vec<ParamItem>,
    /// True for user-built (custom) algorithms (group = "custom").
    #[serde(default)]
    pub custom: bool,
    /// Raw script for custom algorithms (empty for built-ins).
    #[serde(default)]
    pub script: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AlgoCheck {
    pub ok: bool,
    pub errors: Vec<KeyMsg>,
    pub warnings: Vec<KeyMsg>,
    pub normalized: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct KeyMsg {
    pub key: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arg: Option<String>,
}

impl KeyMsg {
    pub fn new(key: impl Into<String>, message: impl Into<String>) -> Self {
        Self { key: key.into(), message: message.into(), arg: None }
    }
}

// ---------------------------------------------------------------------------
// Params
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RiskCfg {
    pub enabled: bool,
    pub threshold: f64,
    pub direction: String,
}

impl Default for RiskCfg {
    fn default() -> Self {
        Self { enabled: true, threshold: 0.0, direction: "gt".into() }
    }
}

fn default_engine() -> String {
    "mc".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParamsView {
    pub n_trials: u64,
    pub seed: Option<u64>,
    /// Sampling engine: mc | lhs | halton | mcmc | is
    #[serde(default = "default_engine")]
    pub sampling_engine: String,
    pub percentiles: Vec<f64>,
    pub confidence: f64,
    pub risk: RiskCfg,
    pub target_rel_pct: f64,
    pub metrics: Vec<String>,
    /// Per-algorithm selection of algorithm-specific metrics (keys from `algo_metrics::catalog`).
    /// An algorithm absent from the map computes all of its metrics (backward-compatible default).
    #[serde(default)]
    pub algo_metrics: BTreeMap<String, Vec<String>>,
    pub show_histogram: bool,
    #[serde(default)]
    pub errors: Vec<KeyMsg>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CustomMetric {
    pub name: String,
    pub expr: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub key: String,
}

/// One user-defined parameter of a custom algorithm.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CustomParam {
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub label: String,
    /// "number" | "int" | "bool"
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub default: serde_json::Value,
}

/// A user-built algorithm: safe multi-line expression script evaluated per sample.
/// Inputs are exposed as `x1..xN` (sampled columns in order); parameters are referenced by key.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CustomAlgo {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub output_name: String,
    pub expr: String,
    #[serde(default)]
    pub params: Vec<CustomParam>,
}

/// Result of test-running a custom algorithm on a mock sample.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CustomAlgoCheck {
    pub ok: bool,
    pub message: String,
    pub pos: Option<usize>,
    pub required_inputs: usize,
    pub sample: Vec<f64>,
    pub used_params: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ExprCheck {
    pub ok: bool,
    pub value: Option<f64>,
    pub pos: Option<usize>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MetricMeta {
    pub key: String,
    pub label: String,
    pub label_en: String,
    pub label_key: String,
    pub group: String,
    pub desc_key: String,
    pub default_on: bool,
}

/// Selectable algorithm-specific metric descriptor (returned to the 统计指标 panel).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AlgoMetricMeta {
    pub key: String,
    pub label: String,
    pub label_en: String,
    pub group: String,
}

/// Catalog of algorithm-specific metrics for the currently selected algorithm.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AlgoMetricsCatalog {
    pub algo: String,
    pub items: Vec<AlgoMetricMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Precheck {
    pub peak_memory_bytes: u64,
    pub outputs: usize,
    pub metrics_selected: usize,
    pub mode_ok: bool,
    pub messages: Vec<LevelMsg>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LevelMsg {
    pub level: String,
    pub message: String,
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RunMeta {
    pub run_id: u64,
    pub status: String,
    pub mode: String,
    pub algorithm: String,
    pub n_trials: u64,
    pub seed_used: u64,
    pub elapsed_ms: u64,
    pub ran_at: String,
    pub stale: bool,
    /// formula expression used for this run (empty unless mode == formula); written into XLSX doc props
    #[serde(default)]
    pub formula_expr: String,
    /// algorithm params used for this run (None unless mode == algorithm); written into XLSX doc props
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub algorithm_params: Option<serde_json::Value>,
    /// Sampling engine used for this run (`mc`, `lhs`, `halton`, `mcmc`, `is`).
    #[serde(default)]
    pub sampling_engine: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RunSummary {
    pub run_id: u64,
    pub status: String,
    pub elapsed_ms: u64,
    pub mode: String,
    pub algorithm: String,
    pub n_trials: u64,
    pub seed_used: u64,
    pub variables: Vec<String>,
    pub dist_source: String,
    pub warnings: Vec<String>,
    pub stale: bool,
    pub n_rows: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ResultRowView {
    pub variable: String,
    pub metric_key: String,
    pub label: String,
    pub label_en: String,
    pub value: Option<f64>,
    pub display: String,
    pub num: Option<f64>,
    pub group: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Kpi {
    pub variable: String,
    pub kind: String,
    pub label: String,
    pub display: String,
    pub value: Option<f64>,
}

/// One algorithm-specific statistical indicator shown on the results page.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AlgoMetric {
    pub key: String,
    pub label: String,
    pub label_en: String,
    pub value: Option<f64>,
    pub display: String,
    pub note: String,
    pub note_en: String,
    pub group: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MiniHist {
    pub lo: f64,
    pub hi: f64,
    pub counts: Vec<u32>,
    pub mean: Option<f64>,
    pub var_lower: Option<f64>,
    pub var_upper: Option<f64>,
    pub threshold: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EditedInfo {
    pub applied: bool,
    pub n_manual: usize,
    pub n_formula: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResultsView {
    pub meta: RunMeta,
    pub variables: Vec<String>,
    pub rows: Vec<ResultRowView>,
    pub kpis: Vec<Kpi>,
    pub mini_hist: BTreeMap<String, MiniHist>,
    pub edited: EditedInfo,
    #[serde(default)]
    pub algo_metrics: Vec<AlgoMetric>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SensRow {
    pub input: String,
    pub rho: Option<f64>,
    pub src: Option<f64>,
    pub rank: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Sensitivity {
    pub output: String,
    pub mode: String,
    pub n: usize,
    pub r2: Option<f64>,
    pub rows: Vec<SensRow>,
    pub notes: Vec<KeyMsg>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ConvSeries {
    pub points: Vec<u64>,
    pub mc_se: Vec<f64>,
    pub half: Vec<f64>,
    pub rel: Vec<f64>,
    pub mean: Vec<f64>,
    pub lo: Vec<f64>,
    pub hi: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Convergence {
    pub variable: String,
    pub n: u64,
    pub mc_se: f64,
    pub half_width: f64,
    pub rel_precision_pct: f64,
    pub target_rel_pct: f64,
    pub reached: bool,
    pub required_n: Option<u64>,
    pub series: ConvSeries,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Diagnostics {
    pub sensitivity: Option<Sensitivity>,
    pub convergence: Vec<Convergence>,
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowCfg {
    pub w: u32,
    pub h: u32,
    pub maximized: bool,
}

impl Default for WindowCfg {
    fn default() -> Self {
        Self { w: 1320, h: 840, maximized: false }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditorCfg {
    pub col_w: f64,
    pub first_col_w: f64,
    pub row_h: f64,
}

impl Default for EditorCfg {
    fn default() -> Self {
        Self { col_w: 96.0, first_col_w: 160.0, row_h: 30.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub theme: String,
    pub lang: String,
    pub sidebar_collapsed: bool,
    pub window: WindowCfg,
    pub last_export_dir: String,
    pub last_open_dir: String,
    pub editor: EditorCfg,
    #[serde(default)]
    pub last_boot_ms: f64,
    /// User-promoted default algorithm (empty = built-in 加权求和).
    #[serde(default)]
    pub default_algorithm: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "ink".into(),
            lang: "zh".into(),
            sidebar_collapsed: false,
            window: WindowCfg::default(),
            last_export_dir: String::new(),
            last_open_dir: String::new(),
            editor: EditorCfg::default(),
            last_boot_ms: 0.0,
            default_algorithm: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SettingsPatch {
    pub theme: Option<String>,
    pub lang: Option<String>,
    pub sidebar_collapsed: Option<bool>,
    pub window: Option<WindowCfg>,
    pub last_export_dir: Option<String>,
    pub last_open_dir: Option<String>,
    pub editor: Option<EditorCfg>,
    pub last_boot_ms: Option<f64>,
    pub default_algorithm: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub engine: String,
    pub webview: String,
    pub exe_dir: String,
    pub prefs_dir: String,
    pub selftest: bool,
    pub guismoke: bool,
    /// Currently opened / saved `.stproj` path (empty when no project is bound).
    #[serde(default)]
    pub project_path: String,
}

/// Number of frozen leading rows / columns (counts, not indices).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct EditorFreeze {
    #[serde(default)]
    pub rows: usize,
    #[serde(default)]
    pub cols: usize,
}

/// One conditional-formatting rule. `range` is a 0-based inclusive `[r0,c0,r1,c1]`.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct CfRule {
    #[serde(default)]
    pub id: u32,
    /// databar | color2 | color3 | cell | topn | formula | iconset (V5.4 M4 adds the last three)
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub range: [usize; 4],
    /// Cell rule operator: gt | lt | between | eq | dup (empty for non-cell rules).
    #[serde(default)]
    pub op: String,
    #[serde(default)]
    pub v1: Option<f64>,
    #[serde(default)]
    pub v2: Option<f64>,
    /// Highlight / bar colour (`#RRGGBB`); empty for colour scales.
    #[serde(default)]
    pub color: String,
    /// Colour-scale stops (`#RRGGBB`), only for color2 / color3.
    #[serde(default)]
    pub colors: Vec<String>,
    /// V5.4 M4: topn rank (`> 0` top N, `< 0` bottom N). Serde-default keeps old `.stproj` loading.
    #[serde(default)]
    pub n: Option<i32>,
    /// V5.4 M4: formula rule text without the leading `=` (validated by `parse_formula_with_names`).
    #[serde(default)]
    pub formula: Option<String>,
    /// V5.4 M4: iconset optional icons (up to 3 hex colours or glyph labels, high → low).
    #[serde(default)]
    pub icons: Option<Vec<String>>,
}

/// V5.4 M6: one floating in-sheet chart object. Kinds are a subset of `ui/js/charts/render.js`:
/// bar | line | area | pie | scatter | histogram | doughnut.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct SheetChart {
    #[serde(default)]
    pub id: u32,
    /// 0-based anchor row / column (cell whose top-left corner hosts the chart).
    #[serde(default)]
    pub anchor_row: usize,
    #[serde(default)]
    pub anchor_col: usize,
    #[serde(default = "default_chart_w")]
    pub w: f64,
    #[serde(default = "default_chart_h")]
    pub h: f64,
    #[serde(default)]
    pub kind: String,
    /// Data source range: `A1:C5`, `Sheet!A1:C5` or `'My Sheet'!A1:C5`.
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub title: String,
    /// Optional palette / accent colour hint (empty = default palette).
    #[serde(default)]
    pub palette: String,
}

fn default_chart_w() -> f64 { 420.0 }
fn default_chart_h() -> f64 { 260.0 }

fn default_spark_axis_label() -> String { "none".into() }

/// V6.0 E7: inline in-cell sparkline. `r` / `c` are **1-based** (matching frontend
/// `data-r` / `data-c`); `range` is a single row or column of this sheet (`A1:A5` / `B2:F2`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SheetSpark {
    #[serde(default)]
    pub id: u32,
    #[serde(default)]
    pub r: usize,
    #[serde(default)]
    pub c: usize,
    #[serde(default)]
    pub range: String,
    /// `line` | `column`
    #[serde(default)]
    pub kind: String,
    /// `#RRGGBB`
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub markers: bool,
    /// V6.2 E3: draw horizontal / vertical axes (additive).
    #[serde(default)]
    pub show_axes: bool,
    /// V6.2 E3: highlight highest / lowest points (additive).
    #[serde(default)]
    pub high_low: bool,
    /// V6.3 E3: axis tick label mode (`"none"` | `"minmax"` | `"firstlast"`).
    #[serde(default = "default_spark_axis_label")]
    pub axis_label: String,
    /// V6.3 E3: 6 palette theme id (`""` | `"blue"` | `"green"` | `"orange"` | `"red"` | `"gray"` | `"gradient"`).
    #[serde(default)]
    pub theme: String,
}

impl Default for SheetSpark {
    fn default() -> Self {
        Self {
            id: 0, r: 0, c: 0, range: String::new(), kind: String::new(), color: String::new(),
            markers: false, show_axes: false, high_low: false,
            axis_label: default_spark_axis_label(), theme: String::new(),
        }
    }
}

/// V6.2 E3 / V6.3 E3: `editor_spark_add` command input only (not persisted as a separate object).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct SparkOpts {
    #[serde(default)]
    pub show_axes: bool,
    #[serde(default)]
    pub high_low: bool,
    /// V6.3 E3 trailing additive field; `None` defaults to `"none"`.
    #[serde(default)]
    pub axis_label: Option<String>,
    /// V6.3 E3 trailing additive field; `None` defaults to `""` (use `sp.color`).
    #[serde(default)]
    pub theme: Option<String>,
}

/// V6.3 E2: one persisted slicer card bound to a 1-based column.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct SlicerSpec {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub col: usize,
    #[serde(default)]
    pub title: String,
    /// Selected display values; empty means all values of the column.
    #[serde(default)]
    pub selected: Vec<String>,
}

/// V6.3 E1: one session-only undo history entry (query response, never persisted).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct HistoryEntry {
    #[serde(default)]
    pub idx: u32,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub icon: String,
}

/// V6.1 E1: 1-based hidden row / column indices (deduplicated, ascending).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct HiddenDims {
    #[serde(default)]
    pub rows: Vec<u32>,
    #[serde(default)]
    pub cols: Vec<u32>,
}

/// V6.1 E2: one table-style band over a 0-based inclusive `[r0, c0, r1, c1]` rectangle.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct TableFormat {
    #[serde(default)]
    pub range: [usize; 4],
    /// Preset id `0..=11` (Light / Medium / Dark, 4 each).
    #[serde(default)]
    pub style: u32,
}

/// One entry of the "recent projects" list (derived fields are not persisted).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RecentProject {
    pub path: String,
    pub name: String,
    pub opened_at: String,
    pub exists: bool,
}

/// Result of opening (or focusing) the standalone chart-studio window.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StudioWindowInfo {
    pub created: bool,
    pub label: String,
    pub title: String,
}

// ---------------------------------------------------------------------------
// Export / project
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ExportOut {
    pub files: Vec<String>,
    pub bytes: u64,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SavedPath {
    pub path: String,
    pub saved_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DrawProject {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DrawImage {
    pub name: String,
    pub data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RelocationInfo {
    pub path: String,
    pub file_name: String,
    pub size: u64,
    pub mtime: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProjectOpen {
    pub ok: bool,
    pub path: String,
    pub warnings: Vec<String>,
    pub relocation: Option<RelocationInfo>,
}

// ---------------------------------------------------------------------------
// Editor (sheet)
// ---------------------------------------------------------------------------

// V6.2 E1: sheet protection allow-operation bitmask. Default `0b0011` equals the
// V6.1 all-read-only semantics; `PROTECT_ALLOW_PROTECT_UNDO` is a synthetic internal
// bit only OR-ed in when `editor_sheet_protect` explicitly receives `allow` (D-62-04).
pub const PROTECT_ALLOW_SELECT_LOCKED: u32 = 0b000_0001;
pub const PROTECT_ALLOW_SELECT_UNLOCKED: u32 = 0b000_0010;
pub const PROTECT_ALLOW_FORMAT_CELLS: u32 = 0b000_0100;
pub const PROTECT_ALLOW_INSERT: u32 = 0b000_1000;
pub const PROTECT_ALLOW_DELETE: u32 = 0b001_0000;
pub const PROTECT_ALLOW_SORT: u32 = 0b010_0000;
pub const PROTECT_ALLOW_AUTOFILTER: u32 = 0b100_0000;
pub const PROTECT_ALLOW_PROTECT_UNDO: u32 = 0b1000_0000;
pub const PROTECT_ALLOW_DEFAULT: u32 = PROTECT_ALLOW_SELECT_LOCKED | PROTECT_ALLOW_SELECT_UNLOCKED;

/// FNV-1a 32-bit checksum as 8 lowercase hex digits; empty password returns "".
/// This is only a mistype guard, **not** cryptographic password protection.
pub fn protect_hash_of(password: &str) -> String {
    if password.is_empty() {
        return String::new();
    }
    let mut h: u32 = 0x811c_9dc5;
    for b in password.as_bytes() {
        h ^= *b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    format!("{:08x}", h)
}

/// FIPS 180-4 SHA-256 constants (first 32 bits of the fractional parts of cube roots of primes).
const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let mut padded = bytes.to_vec();
    let bit_len = (bytes.len() as u64).wrapping_mul(8);
    padded.push(0x80);
    while padded.len() % 64 != 56 { padded.push(0); }
    padded.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in padded.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(SHA256_K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1);
            d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a); h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c); h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e); h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g); h[7] = h[7].wrapping_add(hh);
    }
    let mut out = String::with_capacity(64);
    for v in h { out.push_str(&format!("{:08x}", v)); }
    out
}

/// V6.4 E3: deterministic SHA-256 as 64 lowercase hex digits; empty password returns `""`.
/// This is a mistype guard, **not** a salted KDF or cryptographic password protection.
pub fn protect_hash_sha256(password: &str) -> String {
    if password.is_empty() { return String::new(); }
    sha256_hex(password.as_bytes())
}

/// V6.4 E3: password check by stored-hash length (8 = legacy FNV-1a, 64 = SHA-256).
/// Empty stored + empty password passes; any other length or uppercase hex is rejected.
pub fn protect_hash_verify(password: &str, stored: &str) -> bool {
    if stored.is_empty() { return password.is_empty(); }
    if stored.len() != 8 && stored.len() != 64 { return false; }
    if !stored.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) { return false; }
    match stored.len() {
        8 => protect_hash_of(password) == stored,
        64 => protect_hash_sha256(password) == stored,
        _ => false,
    }
}

/// V6.2 E2: `-45` is allowed for diagonal text, everything else clamps to `0..=180`.
pub fn normalize_rotation(v: i32) -> i32 {
    if v == -45 { -45 } else { v.clamp(0, 180) }
}

/// Default border state: no borders (top / right / bottom / left).
pub fn default_borders() -> [bool; 4] {
    [false; 4]
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct CellStyle {
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub italic: bool,
    #[serde(default)]
    pub align: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub bg: String,
    #[serde(default)]
    pub numfmt: String,
    /// Borders of the cell: `[top, right, bottom, left]`.
    #[serde(default = "default_borders")]
    pub borders: [bool; 4],
    /// Border colour (`#RRGGBB`); empty means the default foreground colour.
    #[serde(default)]
    pub border_color: String,
    /// Border line style: `solid` | `dashed` | `dotted`.
    #[serde(default)]
    pub border_style: String,
    /// V6.1 E3: border width in pt (`0.0` = default 1pt; effective range `0.5..=4.0`).
    #[serde(default)]
    pub border_width: f32,
    // V6.0 E8 / E9: typography and layout extras (all serde-default for V1.4 compat).
    #[serde(default)]
    pub wrap: bool,
    #[serde(default)]
    pub underline: bool,
    /// Indent level, clamped to `0..=5`.
    #[serde(default)]
    pub indent: u8,
    /// `""` | `"top"` | `"middle"` | `"bottom"`.
    #[serde(default)]
    pub valign: String,
    /// Font from the safe list, `""` = default.
    #[serde(default)]
    pub font: String,
    /// `0.0` = default; otherwise clamped to `8.0..=36.0`.
    #[serde(default)]
    pub font_size: f32,
    /// V6.2 E2: `-45` or `0..=180` degrees (additive).
    #[serde(default)]
    pub text_rotation: i32,
    /// V6.2 E2: `true` → `writing-mode:vertical-rl` (additive).
    #[serde(default)]
    pub vertical_text: bool,
}

/// V5.2 M5: one cell hyperlink.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct CellLink {
    #[serde(default)]
    pub display: Option<String>,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub tooltip: Option<String>,
}

/// V5.2 M6: one sort key (`col` is 1-based; `asc` selects ascending order).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq, Eq)]
pub struct SortKey {
    #[serde(default)]
    pub col: u32,
    #[serde(default)]
    pub asc: bool,
}

/// V5.3 M4: workbook-level defined name (命名区域).
/// `ref_text` accepts `A1`, `A1:B5`, `Sheet!A1:B5` or `'My Sheet'!A1`.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct DefinedName {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub sheet: Option<String>,
    #[serde(default)]
    pub ref_text: String,
}

/// One data-validation rule. `range` is a 0-based inclusive `[r0,c0,r1,c1]`.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct ValidationRule {
    #[serde(default)]
    pub range: [usize; 4],
    /// `list` | `number` | `date`
    #[serde(default)]
    pub kind: String,
    /// Candidate values when `kind == "list"`.
    #[serde(default)]
    pub items: Vec<String>,
    /// Lower bound for number / date rules (dates are day counts).
    #[serde(default)]
    pub min: Option<f64>,
    /// Upper bound for number / date rules.
    #[serde(default)]
    pub max: Option<f64>,
    #[serde(default)]
    pub allow_blank: bool,
    #[serde(default)]
    pub message: String,
    /// V5.3 M6: optional cell/range source for `list` rules (e.g. `D1:D10`, `Data!A1:A10`).
    #[serde(default)]
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EditorMeta {
    pub cols: Vec<String>,
    pub row_count: usize,
    pub col_w: Vec<f64>,
    pub row_h: f64,
    pub n_edits: usize,
    pub dirty: bool,
    pub source: String,
    pub undo_depth: usize,
    pub redo_depth: usize,
    #[serde(default)]
    pub freeze: EditorFreeze,
    #[serde(default)]
    pub cf_rules: Vec<CfRule>,
    #[serde(default)]
    pub validations: Vec<ValidationRule>,
    /// V5.1 M6: optional workbook shell view (additive; old callers ignore).
    #[serde(default)]
    pub workbook: Option<WorkbookView>,
    /// V5.2 M5: cell comments keyed by `"r:c"` (1-based).
    #[serde(default)]
    pub comments: HashMap<String, String>,
    /// V5.2 M5: cell hyperlinks keyed by `"r:c"` (1-based).
    #[serde(default)]
    pub links: HashMap<String, CellLink>,
    /// V5.3 M4: workbook-level defined names (additive).
    #[serde(default)]
    pub defined_names: Vec<DefinedName>,
    /// V5.3 M5: explicit column widths (0-based col → px, additive).
    #[serde(default)]
    pub col_widths: HashMap<usize, f64>,
    /// V5.3 M5: explicit row heights (0-based row → px, additive).
    #[serde(default)]
    pub row_heights: HashMap<usize, f64>,
    /// V5.4 M5: persisted pivot configuration for the active sheet (additive).
    #[serde(default)]
    pub pivot: Option<serde_json::Value>,
    /// V5.4 M6: floating in-sheet charts for the active sheet (additive).
    #[serde(default)]
    pub charts: Vec<SheetChart>,
    /// V6.0 E6: active sheet protection state (additive).
    #[serde(default)]
    pub protected: bool,
    /// V6.2 E1: FNV-1a hex checksum of the protection password (`""` = none).
    #[serde(default)]
    pub protect_hash: String,
    /// V6.2 E1: allowed operations bitmask (`PROTECT_ALLOW_DEFAULT` when absent).
    #[serde(default)]
    pub protect_allow: u32,
    /// V6.0 E7: inline sparklines for the active sheet (additive).
    #[serde(default)]
    pub sparklines: Vec<SheetSpark>,
    /// V6.1 E1: hidden rows / columns (1-based, additive).
    #[serde(default)]
    pub hidden: HiddenDims,
    /// V6.1 E2: table-style bands (additive).
    #[serde(default)]
    pub table_formats: Vec<TableFormat>,
    /// V6.3 E2: slicer cards for the active sheet (additive).
    #[serde(default)]
    pub slicers: Vec<SlicerSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EditorRow {
    pub r: usize,
    pub cells: Vec<String>,
    pub marks: Vec<u8>,
    pub raws: Vec<Option<String>>,
    #[serde(default)]
    pub styles: Vec<CellStyle>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EditorPage {
    pub offset: usize,
    pub total: usize,
    pub rows: Vec<EditorRow>,
    pub cols: Vec<String>,
    #[serde(default)]
    pub merges: Vec<[usize; 4]>,
    #[serde(default)]
    pub freeze: EditorFreeze,
    #[serde(default)]
    pub cf_rules: Vec<CfRule>,
    #[serde(default)]
    pub validations: Vec<ValidationRule>,
    /// V5.1: optional source workbook sheet name.
    #[serde(default)]
    pub sheet: Option<String>,
    /// V5.2 M5: cell comments keyed by `"r:c"` (1-based).
    #[serde(default)]
    pub comments: HashMap<String, String>,
    /// V5.2 M5: cell hyperlinks keyed by `"r:c"` (1-based).
    #[serde(default)]
    pub links: HashMap<String, CellLink>,
    /// V5.3 M5: explicit column widths (0-based col → px, additive).
    #[serde(default)]
    pub col_widths: HashMap<usize, f64>,
    /// V5.3 M5: explicit row heights (0-based row → px, additive).
    #[serde(default)]
    pub row_heights: HashMap<usize, f64>,
    /// V5.4 M5: persisted pivot configuration for this sheet (additive).
    #[serde(default)]
    pub pivot: Option<serde_json::Value>,
    /// V5.4 M6: floating in-sheet charts for this sheet (additive).
    #[serde(default)]
    pub charts: Vec<SheetChart>,
    /// V6.0 E6: active sheet protection state (additive).
    #[serde(default)]
    pub protected: bool,
    /// V6.2 E1: protection password hash (`""` = none, additive).
    #[serde(default)]
    pub protect_hash: String,
    /// V6.2 E1: allowed operations bitmask (additive).
    #[serde(default)]
    pub protect_allow: u32,
    /// V6.0 E7: inline sparklines for this sheet (additive).
    #[serde(default)]
    pub sparklines: Vec<SheetSpark>,
    /// V6.1 E1: hidden rows / columns (1-based, additive).
    #[serde(default)]
    pub hidden: HiddenDims,
    /// V6.1 E2: table-style bands (additive).
    #[serde(default)]
    pub table_formats: Vec<TableFormat>,
    /// V6.3 E2: slicer cards for the active sheet (additive).
    #[serde(default)]
    pub slicers: Vec<SlicerSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EditorCellChange {
    pub r: usize,
    pub c: usize,
    pub display: String,
    pub mark: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EditorErr {
    pub pos: usize,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EditorPatch {
    pub ok: bool,
    pub error: Option<EditorErr>,
    pub changed: Vec<EditorCellChange>,
    pub n_edits: usize,
    pub undo_depth: usize,
    pub redo_depth: usize,
    pub selection: String,
    pub cleared: bool,
    #[serde(default)]
    pub freeze: EditorFreeze,
    #[serde(default)]
    pub cf_rules: Vec<CfRule>,
    /// Number of conditional-formatting rules removed by the last `cf_clear` call.
    #[serde(default)]
    pub cf_removed: usize,
    #[serde(default)]
    pub validations: Vec<ValidationRule>,
    /// Number of validation rules removed by the last `editor_validation_clear` call.
    #[serde(default)]
    pub validations_removed: usize,
    /// V5.1: optional source workbook sheet name.
    #[serde(default)]
    pub sheet: Option<String>,
    /// V5.2 M5: cell comments keyed by `"r:c"` (1-based).
    #[serde(default)]
    pub comments: HashMap<String, String>,
    /// V5.2 M5: cell hyperlinks keyed by `"r:c"` (1-based).
    #[serde(default)]
    pub links: HashMap<String, CellLink>,
    /// V5.3 M4: workbook-level defined names (additive).
    #[serde(default)]
    pub defined_names: Vec<DefinedName>,
    /// V5.3 M5: explicit column widths / row heights (additive).
    #[serde(default)]
    pub col_widths: HashMap<usize, f64>,
    #[serde(default)]
    pub row_heights: HashMap<usize, f64>,
    /// V5.4 M6: floating in-sheet charts echoed after chart add / update / remove (additive).
    #[serde(default)]
    pub charts: Vec<SheetChart>,
    /// V6.0 E6: active sheet protection state echoed on every patch.
    #[serde(default)]
    pub protected: bool,
    /// V6.2 E1: protection password hash echoed on every patch (additive).
    #[serde(default)]
    pub protect_hash: String,
    /// V6.2 E1: allowed operations bitmask echoed on every patch (additive).
    #[serde(default)]
    pub protect_allow: u32,
    /// V6.0 E7: inline sparklines echoed on every patch.
    #[serde(default)]
    pub sparklines: Vec<SheetSpark>,
    /// V6.0 E1: number of duplicate rows removed by the last `remove_duplicates` call.
    #[serde(default)]
    pub duplicates_removed: u32,
    /// V6.1 E1: hidden rows / columns echoed on every patch (additive).
    #[serde(default)]
    pub hidden: HiddenDims,
    /// V6.1 E2: table-style bands echoed on every patch (additive).
    #[serde(default)]
    pub table_formats: Vec<TableFormat>,
    /// V6.3 E2: slicer cards echoed on every patch (additive).
    #[serde(default)]
    pub slicers: Vec<SlicerSpec>,
    /// V6.3 E1: undo history entries (only populated by `editor_undo_history`; session-only).
    #[serde(default)]
    pub history: Vec<HistoryEntry>,
}

/// V5.1: read-only workbook shell view returned by the sheet_* commands.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WorkbookView {
    pub names: Vec<String>,
    pub active: usize,
    pub sheet: String,
    /// V6.0 E3: tab colours parallel to `names`; `""` = no colour.
    #[serde(default)]
    pub colors: Vec<String>,
}

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChartAxis {
    pub label: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub log: bool,
    pub ticks: Option<Vec<f64>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChartSeries {
    pub name: String,
    pub kind: String,
    pub values: Vec<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub axis: Option<String>,
    pub color_index: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChartRef {
    pub kind: String,
    pub value: f64,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChartData {
    #[serde(rename = "type")]
    pub kind: String,
    pub title_key: String,
    pub subtitle: String,
    pub x: ChartAxis,
    pub y: ChartAxis,
    pub categories: Option<Vec<String>>,
    pub series: Vec<ChartSeries>,
    pub matrix: Option<Vec<Vec<f64>>>,
    pub refs: Vec<ChartRef>,
    pub meta: serde_json::Value,
    pub notes: Vec<KeyMsg>,
}

/// V4.0: read-only source enumeration for the standalone draw window.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ChartSourceMeta {
    pub has_result: bool,
    pub result_variables: Vec<String>,
    pub columns: Vec<String>,
    pub default_variable: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChartRequest {
    #[serde(rename = "type")]
    pub kind: String,
    /// V4.0: optional external numeric samples (CSV import); takes priority over AppState.
    #[serde(default)]
    pub values: Option<Vec<f64>>,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub variable: Option<String>,
    #[serde(default)]
    pub x_variable: Option<String>,
    #[serde(default)]
    pub column: Option<String>,
    #[serde(default)]
    pub bins: Option<usize>,
    #[serde(default)]
    pub kde: Option<bool>,
    #[serde(default)]
    pub cumulative: Option<bool>,
    #[serde(default)]
    pub sort: Option<String>,
    #[serde(default)]
    pub top_n: Option<usize>,
    #[serde(default)]
    pub palette: Option<String>,
    #[serde(default)]
    pub log_x: Option<bool>,
    #[serde(default)]
    pub log_y: Option<bool>,
    #[serde(default)]
    pub refs: Option<Vec<ChartRefReq>>,
    #[serde(default)]
    pub series_filter: Option<Vec<String>>,
    #[serde(default)]
    pub metric: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChartRefReq {
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub value: Option<f64>,
    #[serde(default)]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChartTypeInfo {
    pub label_key: String,
    pub sources: Vec<String>,
    pub options: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChartFamily {
    pub id: String,
    pub label_key: String,
    pub types: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChartSource {
    pub id: String,
    pub label_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChartCatalog {
    pub sources: Vec<ChartSource>,
    pub families: Vec<ChartFamily>,
    pub types: BTreeMap<String, ChartTypeInfo>,
    pub palettes: BTreeMap<String, Vec<String>>,
}
