//! Export results to CSV (UTF-8-SIG, formula-injection safe) and XLSX (3 sheets).

use crate::error::{AppError, AppResult};
use crate::model::*;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

/// Escape text cells against spreadsheet formula injection.
pub fn safe_cell(s: &str) -> String {
    let t = s.trim_start();
    if t.starts_with('=') || t.starts_with('+') || t.starts_with('-') || t.starts_with('@') || t.starts_with('\t') {
        format!("'{}", s)
    } else {
        s.to_string()
    }
}

/// Sanitise a file base name (removes path separators and reserved chars).
pub fn sanitize_name(base: &str) -> String {
    let s: String = base
        .chars()
        .map(|c| if "\\/:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    let s = s.trim().trim_matches('.').to_string();
    if s.is_empty() {
        "数统结果".into()
    } else {
        s
    }
}

/// Version shown in document properties (`3.5.0` → `3.5`, keeping the historical `数统 V3.5`).
fn short_version() -> String {
    let v = crate::APP_VERSION;
    match v.strip_suffix(".0") {
        Some(s) => s.to_string(),
        None => v.to_string(),
    }
}

/// Default export base name: `数统结果_<var>_<YYYYMMDD_HHMM>` / `数统图表_<type>_<...>`.
/// `report` (PDF report) uses `报告_<dataset>_<YYYYMMDD>` / `报告_<YYYYMMDD>`.
pub fn default_name(kind: &str, what: &str) -> String {
    let w = what.trim();
    if kind == "report" {
        let day = chrono::Local::now().format("%Y%m%d").to_string();
        return if w.is_empty() {
            format!("报告_{}", day)
        } else {
            format!("报告_{}_{}", sanitize_name(w), day)
        };
    }
    let ts = chrono::Local::now().format("%Y%m%d_%H%M").to_string();
    let prefix = match kind {
        "chart" => "数统图表",
        "edited" => "数统结果_编辑",
        _ => "数统结果",
    };
    if w.is_empty() {
        format!("{}_{}", prefix, ts)
    } else {
        format!("{}_{}_{}", prefix, sanitize_name(w), ts)
    }
}

pub fn ensure_dir(dir: &str) -> AppResult<PathBuf> {
    let p = PathBuf::from(dir);
    if !p.exists() {
        std::fs::create_dir_all(&p).map_err(|e| AppError::io(format!("无法创建导出目录：{}", e)))?;
    }
    Ok(p)
}

fn write_summary_csv(path: &Path, rows: &[ResultRowView]) -> AppResult<u64> {
    let f = File::create(path)?;
    let mut w = BufWriter::new(f);
    w.write_all(&[0xEF, 0xBB, 0xBF])?;
    let mut wtr = csv::Writer::from_writer(w);
    wtr.write_record(["变量", "指标", "指标(EN)", "数值", "显示值", "分组"]).map_err(|e| AppError::io(e.to_string()))?;
    for r in rows {
        let num = r.num.map(|v| format!("{}", v)).unwrap_or_default();
        wtr.write_record([safe_cell(&r.variable), safe_cell(&r.label), safe_cell(&r.label_en), num, safe_cell(&r.display), safe_cell(&r.group)])
            .map_err(|e| AppError::io(e.to_string()))?;
    }
    wtr.flush().map_err(|e| AppError::io(e.to_string()))?;
    Ok(std::fs::metadata(path).map(|m| m.len()).unwrap_or(0))
}

fn write_samples_csv(path: &Path, samples: &[(String, Vec<f64>)]) -> AppResult<u64> {
    let f = File::create(path)?;
    let mut w = BufWriter::new(f);
    w.write_all(&[0xEF, 0xBB, 0xBF])?;
    let mut wtr = csv::Writer::from_writer(w);
    let names: Vec<String> = samples.iter().map(|(n, _)| safe_cell(n)).collect();
    wtr.write_record(&names).map_err(|e| AppError::io(e.to_string()))?;
    let max_len = samples.iter().map(|(_, v)| v.len()).max().unwrap_or(0);
    for i in 0..max_len {
        let row: Vec<String> = samples
            .iter()
            .map(|(_, v)| match v.get(i) {
                Some(x) if x.is_finite() => format!("{}", x),
                _ => String::new(),
            })
            .collect();
        wtr.write_record(&row).map_err(|e| AppError::io(e.to_string()))?;
    }
    wtr.flush().map_err(|e| AppError::io(e.to_string()))?;
    Ok(std::fs::metadata(path).map(|m| m.len()).unwrap_or(0))
}

/// Write XLSX document properties (Title/Subject/Description/Keywords/Creator) following the
/// V1.4 `_apply_run_meta_props` semantics: mode, algorithm + params, formula, n_trials, seed.
fn write_doc_props(wb: &mut rust_xlsxwriter::Workbook, view: &ResultsView, title: &str) {
    use rust_xlsxwriter::DocProperties;
    let m = &view.meta;
    let mode = if m.mode.is_empty() { "fit".to_string() } else { m.mode.clone() };
    let ver = short_version();
    let mut kw = format!("数统 V{}; mode={}; n={}; seed={}", ver, mode, m.n_trials, m.seed_used);
    let (subject, desc): (String, String) = match mode.as_str() {
        "algorithm" => {
            let name = if m.algorithm.is_empty() { "未记录".to_string() } else { m.algorithm.clone() };
            kw.push_str(&format!("; algorithm={}", name));
            let params = m
                .algorithm_params
                .as_ref()
                .map(|v| v.to_string())
                .unwrap_or_else(|| "{}".to_string());
            (format!("算法：{}", name), format!("算法参数：{}", params))
        }
        "formula" => (
            format!("公式：{}", if m.formula_expr.is_empty() { "未记录".to_string() } else { m.formula_expr.clone() }),
            format!("模式：公式；n={}；seed={}", m.n_trials, m.seed_used),
        ),
        _ => ("模式：数据拟合".to_string(), format!("模式：数据拟合；n={}；seed={}", m.n_trials, m.seed_used)),
    };
    let props = DocProperties::new()
        .set_title(title.to_string())
        .set_subject(subject)
        .set_keywords(kw)
        .set_comment(desc)
        .set_author(format!("数统 V{}", ver))
        .set_category(format!("数统 V{}", ver));
    wb.set_properties(&props);
}

fn export_xlsx(path: &Path, view: &ResultsView, samples: Option<&[(String, Vec<f64>)]>, sens: Option<&Sensitivity>, title: &str) -> AppResult<u64> {
    use rust_xlsxwriter::{Color, Format, Workbook};
    let mut wb = Workbook::new();
    write_doc_props(&mut wb, view, title);
    let header = Format::new().set_bold().set_font_color(Color::White).set_background_color(Color::RGB(0x2563EB));
    {
        let ws = wb.add_worksheet();
        ws.set_name("统计汇总").map_err(|e| AppError::io(e.to_string()))?;
        let headers = ["变量", "指标", "指标(EN)", "数值", "显示值", "分组"];
        for (c, h) in headers.iter().enumerate() {
            ws.write_string_with_format(0, c as u16, *h, &header).map_err(|e| AppError::io(e.to_string()))?;
        }
        for (i, r) in view.rows.iter().enumerate() {
            let row = (i + 1) as u32;
            ws.write_string(row, 0, safe_cell(&r.variable)).map_err(|e| AppError::io(e.to_string()))?;
            ws.write_string(row, 1, safe_cell(&r.label)).map_err(|e| AppError::io(e.to_string()))?;
            ws.write_string(row, 2, safe_cell(&r.label_en)).map_err(|e| AppError::io(e.to_string()))?;
            if let Some(v) = r.num {
                ws.write_number(row, 3, v).map_err(|e| AppError::io(e.to_string()))?;
            } else {
                ws.write_string(row, 3, safe_cell(&r.display)).map_err(|e| AppError::io(e.to_string()))?;
            }
            ws.write_string(row, 4, safe_cell(&r.display)).map_err(|e| AppError::io(e.to_string()))?;
            ws.write_string(row, 5, safe_cell(&r.group)).map_err(|e| AppError::io(e.to_string()))?;
        }
        ws.set_freeze_panes(1, 0).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(0, 16).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(1, 22).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(2, 24).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(3, 18).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(4, 18).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(5, 14).map_err(|e| AppError::io(e.to_string()))?;
    }
    if let Some(sm) = samples {
        let ws = wb.add_worksheet();
        ws.set_name("抽样明细").map_err(|e| AppError::io(e.to_string()))?;
        for (c, (name, _)) in sm.iter().enumerate() {
            ws.write_string_with_format(0, c as u16, safe_cell(name), &header).map_err(|e| AppError::io(e.to_string()))?;
            ws.set_column_width(c as u16, 14).map_err(|e| AppError::io(e.to_string()))?;
        }
        let n = sm.iter().map(|(_, v)| v.len()).max().unwrap_or(0);
        for i in 0..n {
            for (c, (_, v)) in sm.iter().enumerate() {
                if let Some(x) = v.get(i) {
                    if x.is_finite() {
                        ws.write_number((i + 1) as u32, c as u16, *x).map_err(|e| AppError::io(e.to_string()))?;
                    }
                }
            }
        }
        ws.set_freeze_panes(1, 0).map_err(|e| AppError::io(e.to_string()))?;
    }
    if !view.algo_metrics.is_empty() {
        let ws = wb.add_worksheet();
        ws.set_name("算法指标").map_err(|e| AppError::io(e.to_string()))?;
        let headers = ["指标", "指标(EN)", "分组", "数值", "显示值", "说明"];
        for (c, h) in headers.iter().enumerate() {
            ws.write_string_with_format(0, c as u16, *h, &header).map_err(|e| AppError::io(e.to_string()))?;
        }
        for (i, m) in view.algo_metrics.iter().enumerate() {
            let row = (i + 1) as u32;
            ws.write_string(row, 0, safe_cell(&m.label)).map_err(|e| AppError::io(e.to_string()))?;
            ws.write_string(row, 1, safe_cell(&m.label_en)).map_err(|e| AppError::io(e.to_string()))?;
            ws.write_string(row, 2, safe_cell(&m.group)).map_err(|e| AppError::io(e.to_string()))?;
            match m.value {
                Some(v) => ws.write_number(row, 3, v).map_err(|e| AppError::io(e.to_string()))?,
                None => ws.write_string(row, 3, safe_cell(&m.display)).map_err(|e| AppError::io(e.to_string()))?,
            };
            ws.write_string(row, 4, safe_cell(&m.display)).map_err(|e| AppError::io(e.to_string()))?;
            ws.write_string(row, 5, safe_cell(&m.note)).map_err(|e| AppError::io(e.to_string()))?;
        }
        ws.set_freeze_panes(1, 0).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(0, 22).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(1, 26).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(2, 14).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(3, 14).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(4, 16).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(5, 40).map_err(|e| AppError::io(e.to_string()))?;
    }
    if let Some(s) = sens {
        let ws = wb.add_worksheet();
        ws.set_name("敏感性分析").map_err(|e| AppError::io(e.to_string()))?;
        let headers = ["输入变量", "Spearman ρ", "SRC", "排名"];
        for (c, h) in headers.iter().enumerate() {
            ws.write_string_with_format(0, c as u16, *h, &header).map_err(|e| AppError::io(e.to_string()))?;
        }
        for (i, r) in s.rows.iter().enumerate() {
            let row = (i + 1) as u32;
            ws.write_string(row, 0, safe_cell(&r.input)).map_err(|e| AppError::io(e.to_string()))?;
            if let Some(v) = r.rho {
                ws.write_number(row, 1, v).map_err(|e| AppError::io(e.to_string()))?;
            }
            if let Some(v) = r.src {
                ws.write_number(row, 2, v).map_err(|e| AppError::io(e.to_string()))?;
            }
            ws.write_number(row, 3, r.rank as f64).map_err(|e| AppError::io(e.to_string()))?;
        }
        ws.set_column_width(0, 20).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(1, 14).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_column_width(2, 14).map_err(|e| AppError::io(e.to_string()))?;
        ws.set_freeze_panes(1, 0).map_err(|e| AppError::io(e.to_string()))?;
    }
    wb.save(path).map_err(|e| AppError::io(format!("保存 XLSX 失败：{}", e)))?;
    Ok(std::fs::metadata(path).map(|m| m.len()).unwrap_or(0))
}

/// Export the results view. `fmt` is "csv" or "xlsx".
pub fn export_results(
    fmt: &str,
    dir: &str,
    base_name: &str,
    view: &ResultsView,
    samples: Option<&[(String, Vec<f64>)]>,
    sens: Option<&Sensitivity>,
) -> AppResult<ExportOut> {
    let t0 = std::time::Instant::now();
    let d = ensure_dir(dir)?;
    let base = sanitize_name(base_name);
    let mut files: Vec<String> = Vec::new();
    let mut bytes: u64 = 0;
    match fmt {
        "csv" => {
            let p1 = d.join(format!("{}.csv", base));
            bytes += write_summary_csv(&p1, &view.rows)?;
            files.push(p1.to_string_lossy().to_string());
            if let Some(sm) = samples {
                if !sm.is_empty() {
                    let p2 = d.join(format!("{}_samples.csv", base));
                    bytes += write_samples_csv(&p2, sm)?;
                    files.push(p2.to_string_lossy().to_string());
                }
            }
        }
        "xlsx" => {
            let p = d.join(format!("{}.xlsx", base));
            bytes += export_xlsx(&p, view, samples, sens, &base)?;
            files.push(p.to_string_lossy().to_string());
        }
        other => return Err(AppError::validation(format!("不支持的导出格式：{}", other))),
    }
    Ok(ExportOut { files, bytes, elapsed_ms: t0.elapsed().as_millis() as u64 })
}

/// Write raw bytes (used for chart png/svg export).
pub fn write_bytes(dir: &str, base_name: &str, ext: &str, data: &[u8]) -> AppResult<SavedPath> {
    let d = ensure_dir(dir)?;
    let base = sanitize_name(base_name);
    let p = d.join(format!("{}.{}", base, ext));
    std::fs::write(&p, data)?;
    Ok(SavedPath { path: p.to_string_lossy().to_string(), saved_at: crate::state::now_string() })
}

/// Write chart data as a wide CSV (UTF-8-SIG).
pub fn write_chart_csv(dir: &str, base_name: &str, data: &ChartData) -> AppResult<SavedPath> {
    let d = ensure_dir(dir)?;
    let p = d.join(format!("{}.csv", sanitize_name(base_name)));
    let f = File::create(&p)?;
    let mut w = BufWriter::new(f);
    w.write_all(&[0xEF, 0xBB, 0xBF])?;
    let mut wtr = csv::Writer::from_writer(w);
    if let Some(m) = &data.matrix {
        let mut head: Vec<String> = vec!["".into()];
        if let Some(cats) = &data.categories {
            head.extend(cats.iter().cloned());
        }
        wtr.write_record(&head).map_err(|e| AppError::io(e.to_string()))?;
        for (i, row) in m.iter().enumerate() {
            let mut r: Vec<String> = vec![data.categories.as_ref().and_then(|c| c.get(i)).cloned().unwrap_or_else(|| format!("{}", i + 1))];
            r.extend(row.iter().map(|v| format!("{}", v)));
            wtr.write_record(&r).map_err(|e| AppError::io(e.to_string()))?;
        }
    } else {
        let mut head: Vec<String> = Vec::new();
        if let Some(cats) = &data.categories {
            head.push(data.x.label.clone());
            head.extend(cats.iter().cloned());
        } else {
            head.push(data.x.label.clone());
            for s in &data.series {
                head.push(s.name.clone());
            }
        }
        wtr.write_record(&head).map_err(|e| AppError::io(e.to_string()))?;
        let max_len = data.series.iter().map(|s| s.values.len()).chain(data.categories.as_ref().map(|c| c.len())).max().unwrap_or(0);
        for i in 0..max_len {
            let mut row: Vec<String> = Vec::new();
            if let Some(cats) = &data.categories {
                row.push(cats.get(i).cloned().unwrap_or_default());
                for s in &data.series {
                    row.push(s.values.get(i).map(|v| format!("{}", v)).unwrap_or_default());
                }
            } else {
                row.push(format!("{}", i + 1));
                for s in &data.series {
                    row.push(s.values.get(i).map(|v| format!("{}", v)).unwrap_or_default());
                }
            }
            wtr.write_record(&row).map_err(|e| AppError::io(e.to_string()))?;
        }
    }
    wtr.flush().map_err(|e| AppError::io(e.to_string()))?;
    Ok(SavedPath { path: p.to_string_lossy().to_string(), saved_at: crate::state::now_string() })
}

pub fn _unused(_: &std::path::Path) {}

/// V5.2 M4: typed cell value for multi-sheet XLSX export.
#[derive(Debug, Clone, PartialEq)]
pub enum XlsxValue {
    Blank,
    Num(f64),
    Text(String),
    Bool(bool),
    /// Formula expression WITHOUT the leading '=' plus an optional cached result.
    Formula { expr: String, cached: Option<String> },
}

impl XlsxValue {
    /// Infer a typed value from a plain string (injection-safe for text).
    pub fn from_string(s: &str) -> Self {
        let t = s.trim();
        if t.is_empty() {
            return Self::Blank;
        }
        if let Some(expr) = t.strip_prefix('=') {
            if formula_supported(expr) {
                return Self::Formula { expr: expr.to_string(), cached: None };
            }
            return Self::Text(s.to_string());
        }
        if t.eq_ignore_ascii_case("TRUE") { return Self::Bool(true); }
        if t.eq_ignore_ascii_case("FALSE") { return Self::Bool(false); }
        if let Ok(n) = t.parse::<f64>() {
            if n.is_finite() { return Self::Num(n); }
        }
        Self::Text(s.to_string())
    }
}

/// Conservative check for formula syntax accepted by rust_xlsxwriter / Excel.
fn formula_supported(expr: &str) -> bool {
    if expr.trim().is_empty() { return false; }
    let mut depth = 0i32;
    for ch in expr.chars() {
        match ch {
            '(' => depth += 1,
            ')' => { depth -= 1; if depth < 0 { return false; } }
            '#' | '{' | '}' | '\n' | '\r' => return false,
            c if c.is_alphanumeric() || "+-*/^=<>&,:\"$%_.! ()".contains(c) => {}
            _ => return false,
        }
    }
    depth == 0
}

/// V6.4 E1: finite XLSX style set. Original 5 fields keep their order; all new fields
/// are trailing `#[serde(default)]` so older serialised payloads remain compatible.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct XlsxStyle {
    pub bold: bool,
    pub italic: bool,
    pub color: String,
    pub bg: String,
    pub numfmt: String,
    #[serde(default)]
    pub font: String,
    #[serde(default)]
    pub font_size: f32,
    #[serde(default)]
    pub underline: bool,
    #[serde(default)]
    pub align: String,
    #[serde(default)]
    pub valign: String,
    #[serde(default)]
    pub wrap: bool,
    #[serde(default)]
    pub rotation: i32,
    #[serde(default)]
    pub border_style: String,
    #[serde(default)]
    pub border_width: f32,
    #[serde(default)]
    pub border_color: String,
}

impl XlsxStyle {
    pub fn is_plain(&self) -> bool {
        !self.bold && !self.italic && !self.underline && !self.wrap
            && self.color.is_empty() && self.bg.is_empty() && self.numfmt.is_empty()
            && self.font.is_empty() && self.font_size == 0.0
            && self.align.is_empty() && self.valign.is_empty() && self.rotation == 0
            && self.border_style.is_empty() && self.border_width == 0.0 && self.border_color.is_empty()
    }
}

/// V5.2 M4: one worksheet with typed cells, styles, freeze, merges, comments and links.
#[derive(Debug, Clone, Default)]
pub struct XlsxSheet {
    pub name: String,
    /// Optional styled header row (column names).
    pub header: Vec<String>,
    /// Data rows (0-based; Excel row = index + 1 when `header` is present).
    pub rows: Vec<Vec<XlsxValue>>,
    pub styles: Vec<Vec<XlsxStyle>>,
    /// Number of frozen leading data rows / columns (0 = none).
    pub freeze: (u32, u16),
    /// 0-based inclusive `[r0,c0,r1,c1]` merges in data coordinates.
    pub merges: Vec<[usize; 4]>,
    pub col_widths: Vec<f64>,
    /// V6.4 E1: row heights in pt parallel to `rows` (0.0 = default).
    pub row_heights: Vec<f64>,
    /// `(data_row, col, text)` cell notes.
    pub comments: Vec<(usize, usize, String)>,
    /// `(data_row, col, url, display)` hyperlinks.
    pub links: Vec<(usize, usize, String, Option<String>)>,
}

/// Conversion constants shared with `io.rs` style sidecar (px ↔ Excel char / pt).
pub const PX_PER_CHAR_WIDTH: f64 = 7.0;
pub const PT_PER_PX: f64 = 0.75;

fn rgb_color(s: &str) -> Option<rust_xlsxwriter::Color> {
    let t = s.trim().trim_start_matches('#');
    if t.len() != 6 || !t.bytes().all(|b| b.is_ascii_hexdigit()) { return None; }
    let v = u32::from_str_radix(t, 16).ok()?;
    Some(rust_xlsxwriter::Color::RGB(v))
}

/// D-64-02: OOXML `<border>` has no width attribute; bucket `0.5..=4.0pt` into `FormatBorder`.
fn border_kind(style: &str, width: f32) -> Option<rust_xlsxwriter::FormatBorder> {
    use rust_xlsxwriter::FormatBorder as B;
    let w = if width <= 0.0 { 0.75 } else { width.clamp(0.5, 4.0) };
    match style {
        "dashed" => Some(if w >= 1.5 { B::MediumDashed } else { B::Dashed }),
        "dotted" => Some(B::Dotted),
        "solid" | _ if !style.is_empty() => Some(
            if w <= 0.6 { B::Hair } else if w <= 1.0 { B::Thin }
            else if w <= 2.0 { B::Medium } else { B::Thick }),
        _ => None,
    }
}

/// V6.4 E1: map the finite style set into a `rust_xlsxwriter::Format`.
fn xlsx_format(st: &XlsxStyle) -> rust_xlsxwriter::Format {
    use rust_xlsxwriter::{Format, FormatAlign, FormatUnderline};
    let mut f = Format::new();
    if st.bold { f = f.set_bold(); }
    if st.italic { f = f.set_italic(); }
    if st.underline { f = f.set_underline(FormatUnderline::Single); }
    if !st.font.is_empty() && st.font.len() <= 255 { f = f.set_font_name(&st.font); }
    if (8.0..=36.0).contains(&st.font_size) { f = f.set_font_size(st.font_size); }
    if let Some(c) = rgb_color(&st.color) { f = f.set_font_color(c); }
    if let Some(c) = rgb_color(&st.bg) { f = f.set_background_color(c); }
    if !st.numfmt.is_empty() && st.numfmt.len() <= 255 { f = f.set_num_format(&st.numfmt); }
    match st.align.as_str() {
        "left" => f = f.set_align(FormatAlign::Left),
        "center" => f = f.set_align(FormatAlign::Center),
        "right" => f = f.set_align(FormatAlign::Right),
        "fill" => f = f.set_align(FormatAlign::Fill),
        "justify" => f = f.set_align(FormatAlign::Justify),
        _ => {}
    }
    match st.valign.as_str() {
        "top" => f = f.set_align(FormatAlign::Top),
        "middle" => f = f.set_align(FormatAlign::VerticalCenter),
        "bottom" => f = f.set_align(FormatAlign::Bottom),
        _ => {}
    }
    if st.wrap { f = f.set_text_wrap(); }
    if st.rotation == -45 || (0..=180).contains(&st.rotation) { f = f.set_rotation(st.rotation as i16); }
    if let Some(b) = border_kind(&st.border_style, st.border_width) {
        let bc = rgb_color(&st.border_color).unwrap_or_else(|| rust_xlsxwriter::Color::Black);
        f = f.set_border(b).set_border_color(bc);
    }
    f
}

/// V5.2 M4: multi-sheet XLSX export with real typed values, styles, freeze and merges.
pub fn export_workbook_sheets_typed(path: &Path, sheets: &[XlsxSheet], title: &str) -> AppResult<u64> {
    use rust_xlsxwriter::{Color, Formula, Format, Note, Url, Workbook};
    let mut wb = Workbook::new();
    let props = rust_xlsxwriter::DocProperties::new()
        .set_title(title)
        .set_author(format!("数统 V{}", env!("CARGO_PKG_VERSION")));
    wb.set_properties(&props);
    let header = Format::new().set_bold().set_font_color(Color::White).set_background_color(Color::RGB(0x2563EB));
    for sh in sheets {
        let ws = wb.add_worksheet();
        let safe = sanitize_name(&sh.name);
        ws.set_name(&safe).map_err(|e| AppError::io(e.to_string()))?;
        let offset = if sh.header.is_empty() { 0 } else { 1 };
        for (c, h) in sh.header.iter().enumerate() {
            ws.write_string_with_format(0, c as u16, safe_cell(h), &header).map_err(|e| AppError::io(e.to_string()))?;
        }
        for (c, w) in sh.col_widths.iter().enumerate() {
            if *w > 0.0 && w.is_finite() { let _ = ws.set_column_width(c as u16, *w); }
        }
        for m in &sh.merges {
            if m[0] <= m[2] && m[1] <= m[3] {
                let _ = ws.merge_range((m[0] + offset) as u32, m[1] as u16, (m[2] + offset) as u32, m[3] as u16, "", &Format::new());
            }
        }
        let plain = Format::new();
        for (r, row) in sh.rows.iter().enumerate() {
            let er = (r + offset) as u32;
            if let Some(&h) = sh.row_heights.get(r) {
                if h > 0.0 && h.is_finite() { let _ = ws.set_row_height(er, h); }
            }
            for (c, cell) in row.iter().enumerate() {
                let ec = c as u16;
                let st = sh.styles.get(r).and_then(|x| x.get(c)).cloned().unwrap_or_default();
                let fmt = if st.is_plain() { None } else { Some(xlsx_format(&st)) };
                let fm = fmt.as_ref().unwrap_or(&plain);
                let res = match cell {
                    XlsxValue::Blank => Ok(()),
                    XlsxValue::Num(n) if n.is_finite() => {
                        if fmt.is_some() { ws.write_number_with_format(er, ec, *n, fm).map(|_| ()) }
                        else { ws.write_number(er, ec, *n).map(|_| ()) }
                    }
                    XlsxValue::Bool(b) => {
                        if fmt.is_some() { ws.write_boolean_with_format(er, ec, *b, fm).map(|_| ()) }
                        else { ws.write_boolean(er, ec, *b).map(|_| ()) }
                    }
                    XlsxValue::Formula { expr, cached } => {
                        let mut f = Formula::new(expr.as_str());
                        if let Some(v) = cached {
                            if v.starts_with('#') {
                                // cached Excel error literals are omitted; Excel recalculates on open
                            } else if let Ok(n) = v.parse::<f64>() {
                                if n.is_finite() { f = f.set_result(n.to_string()); }
                            } else {
                                f = f.set_result(format!("\"{}\"", v.replace('"', "\"\"")));
                            }
                        }
                        let ok = if fmt.is_some() { ws.write_formula_with_format(er, ec, f, fm) } else { ws.write_formula(er, ec, f) };
                        match ok {
                            Ok(_) => Ok(()),
                            Err(_) => {
                                let raw = format!("={}", expr);
                                if fmt.is_some() { ws.write_string_with_format(er, ec, &safe_cell(&raw), fm).map(|_| ()) }
                                else { ws.write_string(er, ec, &safe_cell(&raw)).map(|_| ()) }
                            }
                        }
                    }
                    _ => {
                        let txt = match cell {
                            XlsxValue::Text(s) => s.clone(),
                            XlsxValue::Num(_) => String::new(),
                            _ => String::new(),
                        };
                        if fmt.is_some() { ws.write_string_with_format(er, ec, &safe_cell(&txt), fm).map(|_| ()) }
                        else { ws.write_string(er, ec, &safe_cell(&txt)).map(|_| ()) }
                    }
                };
                res.map_err(|e| AppError::io(e.to_string()))?;
            }
        }
        for (r, c, url, disp) in &sh.links {
            let er = (*r + offset) as u32;
            let ec = *c as u16;
            let link = Url::new(url.as_str());
            let res = match disp {
                Some(d) => ws.write_url_with_text(er, ec, link, safe_cell(d)),
                None => ws.write_url(er, ec, link),
            };
            let _ = res;
        }
        for (r, c, text) in &sh.comments {
            let er = (*r + offset) as u32;
            let ec = *c as u16;
            if !text.is_empty() {
                let _ = ws.insert_note(er, ec, &Note::new(text.as_str()));
            }
        }
        let fr = sh.freeze.0.saturating_add(if sh.header.is_empty() { 0 } else { 1 });
        let _ = ws.set_freeze_panes(fr, sh.freeze.1);
        if !sh.header.is_empty() { let _ = ws.set_repeat_rows(0, 0); }
    }
    wb.save(path).map_err(|e| AppError::io(format!("保存 XLSX 失败：{}", e)))?;
    Ok(std::fs::metadata(path).map(|m| m.len()).unwrap_or(0))
}

/// V5.1: multi-sheet XLSX export (one worksheet per workbook sheet).
/// Retains the original signature; now writes typed values instead of all strings.
pub fn export_workbook_sheets(path: &Path, sheets: &[(String, Vec<Vec<String>>)], title: &str) -> AppResult<u64> {
    let typed: Vec<XlsxSheet> = sheets.iter().map(|(name, rows)| {
        let (header, body) = if rows.is_empty() { (Vec::new(), Vec::new()) } else {
            (rows[0].clone(), rows[1..].to_vec())
        };
        XlsxSheet {
            name: name.clone(),
            header,
            rows: body.iter().map(|r| r.iter().map(|s| XlsxValue::from_string(s)).collect()).collect(),
            freeze: (1, 0),
            ..Default::default()
        }
    }).collect();
    export_workbook_sheets_typed(path, &typed, title)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn injection_is_neutralised() {
        assert_eq!(safe_cell("=1+1"), "'=1+1");
        assert_eq!(safe_cell("@cmd"), "'@cmd");
        assert_eq!(safe_cell("-3.5"), "'-3.5");
        assert_eq!(safe_cell("正常文本"), "正常文本");
    }

    #[test]
    fn names_are_sanitised() {
        assert_eq!(sanitize_name("a/b:c"), "a_b_c");
        let n = default_name("result", "售价");
        assert!(n.starts_with("数统结果_售价_"));
        let n = default_name("chart", "histogram");
        assert!(n.starts_with("数统图表_histogram_"));
    }

    /// `report` uses `报告_<dataset>_<YYYYMMDD>` (no time-of-day).
    #[test]
    fn report_name() {
        let day = chrono::Local::now().format("%Y%m%d").to_string();
        assert_eq!(default_name("report", "示例数据"), format!("报告_示例数据_{}", day));
        assert_eq!(default_name("report", ""), format!("报告_{}", day));
        assert_eq!(default_name("report", "   "), format!("报告_{}", day));
        assert_eq!(default_name("report", "a/b:c"), format!("报告_a_b_c_{}", day));
    }
}
