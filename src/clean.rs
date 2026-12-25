//! Automatic data cleaning for the active dataset: whitespace / placeholder normalisation,
//! duplicate-row removal, missing-value imputation, IQR outlier handling and empty-column
//! pruning. Works on the string table representation so type re-inference stays consistent
//! with the import pipeline (`io::build_dataset`).

use crate::io;
use crate::model::{Column, ColumnType, Dataset};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RawData {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanOptions {
    /// Trim leading/trailing whitespace in every cell.
    #[serde(default = "d_true")]
    pub trim_whitespace: bool,
    /// Convert placeholder tokens (NA / N/A / null / NaN / - / --) into missing cells.
    #[serde(default = "d_true")]
    pub normalize_missing: bool,
    /// Remove exact duplicate rows (after trimming), keeping the first occurrence.
    #[serde(default = "d_true")]
    pub remove_duplicates: bool,
    /// keep | drop | median | mean | mode | ffill
    #[serde(default = "d_modestr")]
    pub missing_strategy: String,
    /// none | winsorize | remove
    #[serde(default = "d_outlier")]
    pub outlier_strategy: String,
    /// IQR multiplier (default 1.5).
    #[serde(default = "d_k")]
    pub outlier_k: f64,
    /// Remove columns that are completely empty after cleaning.
    #[serde(default)]
    pub drop_empty_cols: bool,
}

fn d_true() -> bool {
    true
}
fn d_modestr() -> String {
    "median".into()
}
fn d_outlier() -> String {
    "winsorize".into()
}
fn d_k() -> f64 {
    1.5
}

impl Default for CleanOptions {
    fn default() -> Self {
        Self {
            trim_whitespace: true,
            normalize_missing: true,
            remove_duplicates: true,
            missing_strategy: "median".into(),
            outlier_strategy: "winsorize".into(),
            outlier_k: 1.5,
            drop_empty_cols: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CleanColumnReport {
    pub name: String,
    /// "numeric" | "text"
    pub kind: String,
    pub missing: usize,
    pub filled: usize,
    pub outliers: usize,
    pub winsorized: usize,
    pub trimmed: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CleanReport {
    pub before_rows: usize,
    pub after_rows: usize,
    pub before_cols: usize,
    pub after_cols: usize,
    pub missing_total: usize,
    pub missing_filled: usize,
    pub missing_dropped_rows: usize,
    pub duplicates_removed: usize,
    pub trimmed_cells: usize,
    pub placeholders_normalized: usize,
    pub outliers_detected: usize,
    pub outliers_winsorized: usize,
    pub outliers_removed_rows: usize,
    pub empty_cols_removed: usize,
    pub columns: Vec<CleanColumnReport>,
    /// Human-readable summary of each action (Simplified Chinese, shown in the UI).
    pub actions: Vec<String>,
    /// Non-fatal notes (e.g. missing values left untouched because strategy = keep).
    pub notes: Vec<String>,
}

fn is_placeholder(s: &str) -> bool {
    let t = s.trim().to_ascii_lowercase();
    matches!(t.as_str(), "na" | "n/a" | "null" | "nan" | "none" | "-" | "--" | "?" | "#n/a")
}

fn is_missing(s: &str) -> bool {
    s.trim().is_empty()
}

fn parse_num(s: &str) -> Option<f64> {
    let t = s.trim();
    if t.is_empty() {
        return None;
    }
    t.parse::<f64>().ok().filter(|v| v.is_finite())
}

/// True when at least 90 % of non-empty cells parse as numbers (same rule as io::build_column).
fn is_numeric_col(col: &[String]) -> bool {
    let mut non_empty = 0usize;
    let mut nums = 0usize;
    for s in col {
        if is_missing(s) {
            continue;
        }
        non_empty += 1;
        if parse_num(s).is_some() {
            nums += 1;
        }
    }
    non_empty > 0 && (nums as f64) / (non_empty as f64) >= 0.9
}

fn median(sorted: &[f64]) -> f64 {
    let n = sorted.len();
    if n == 0 {
        return f64::NAN;
    }
    if n % 2 == 1 {
        sorted[n / 2]
    } else {
        (sorted[n / 2 - 1] + sorted[n / 2]) / 2.0
    }
}

fn quantile_sorted(sorted: &[f64], p: f64) -> f64 {
    let n = sorted.len();
    if n == 0 {
        return f64::NAN;
    }
    if n == 1 {
        return sorted[0];
    }
    let pos = (n as f64 - 1.0) * p.clamp(0.0, 1.0);
    let lo = pos.floor() as usize;
    let hi = pos.ceil() as usize;
    if lo == hi {
        sorted[lo]
    } else {
        sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo as f64)
    }
}

fn fmt_num(v: f64) -> String {
    if !v.is_finite() {
        return String::new();
    }
    if v.fract().abs() < 1e-12 && v.abs() < 1e15 {
        return format!("{}", v as i64);
    }
    // Keep up to 6 significant decimals without trailing zeros.
    let s = format!("{:.6}", v);
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn text_mode(vals: &[String]) -> Option<String> {
    let mut counts: Vec<(String, usize)> = Vec::new();
    for v in vals {
        if is_missing(v) {
            continue;
        }
        if let Some(e) = counts.iter_mut().find(|(s, _)| s == v) {
            e.1 += 1;
        } else {
            counts.push((v.clone(), 1));
        }
    }
    counts.into_iter().max_by_key(|(_, c)| *c).map(|(s, _)| s)
}

fn numeric_stat_ignore_missing(col: &[String]) -> Option<(String, String)> {
    let mut vals: Vec<f64> = col.iter().filter_map(|s| parse_num(s)).filter(|v| v.is_finite()).collect();
    if vals.is_empty() {
        return None;
    }
    vals.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mean = vals.iter().sum::<f64>() / vals.len() as f64;
    Some((fmt_num(median(&vals)), fmt_num(mean)))
}

/// Convert a dataset into its plain-text table (missing values become empty cells).
pub fn dataset_to_raw(ds: &Dataset) -> RawData {
    let n_cols = ds.columns.len();
    let headers: Vec<String> = ds.columns.iter().map(|c| c.name.clone()).collect();
    let mut rows = Vec::with_capacity(ds.n_rows);
    for r in 0..ds.n_rows {
        let mut row = Vec::with_capacity(n_cols);
        for c in &ds.columns {
            row.push(io::cell_display(c, r).unwrap_or_default());
        }
        rows.push(row);
    }
    RawData { headers, rows }
}

/// Column kind used to pick an imputation strategy for text columns.
fn is_bool_like(col: &[String]) -> bool {
    let mut ne = 0usize;
    let mut b = 0usize;
    for s in col {
        if is_missing(s) {
            continue;
        }
        ne += 1;
        let t = s.trim();
        if matches!(t, "是" | "否" | "true" | "false" | "True" | "False" | "TRUE" | "FALSE" | "yes" | "no" | "Yes" | "No" | "YES" | "NO" | "Y" | "N") {
            b += 1;
        }
    }
    ne > 0 && b == ne
}

/// Clean a raw table according to `opt`, returning the cleaned table and a report.
pub fn clean_raw(raw: &RawData, opt: &CleanOptions) -> (RawData, CleanReport) {
    let headers = raw.headers.clone();
    let n_cols0 = headers.len();
    let mut rows: Vec<Vec<String>> = raw.rows.iter().map(|r| {
        let mut v = r.clone();
        v.resize(n_cols0, String::new());
        v
    }).collect();
    let mut rep = CleanReport {
        before_rows: rows.len(),
        before_cols: n_cols0,
        after_cols: n_cols0,
        ..Default::default()
    };
    let mut col_rep: Vec<CleanColumnReport> = headers.iter().map(|h| CleanColumnReport { name: h.clone(), ..Default::default() }).collect();

    // 1. trim / placeholder normalisation
    if opt.trim_whitespace || opt.normalize_missing {
        for row in rows.iter_mut() {
            for (ci, cell) in row.iter_mut().enumerate() {
                let before = cell.clone();
                if opt.normalize_missing && is_placeholder(cell) {
                    *cell = String::new();
                    if !is_missing(&before) {
                        rep.placeholders_normalized += 1;
                    }
                } else if opt.trim_whitespace {
                    let t = cell.trim();
                    if t != cell.as_str() {
                        *cell = t.to_string();
                        rep.trimmed_cells += 1;
                        if ci < col_rep.len() {
                            col_rep[ci].trimmed += 1;
                        }
                    }
                }
            }
        }
    }

    // 2. duplicate rows
    if opt.remove_duplicates {
        let mut seen: Vec<Vec<String>> = Vec::with_capacity(rows.len());
        let mut kept: Vec<Vec<String>> = Vec::with_capacity(rows.len());
        for row in rows.into_iter() {
            if seen.contains(&row) {
                rep.duplicates_removed += 1;
            } else {
                seen.push(row.clone());
                kept.push(row);
            }
        }
        rows = kept;
    }

    // classify columns
    let mut col_vals: Vec<Vec<String>> = (0..n_cols0).map(|c| rows.iter().map(|r| r[c].clone()).collect()).collect();
    let kinds: Vec<bool> = col_vals.iter().map(|v| is_numeric_col(v)).collect();
    for (i, k) in kinds.iter().enumerate() {
        col_rep[i].kind = if *k { "numeric".into() } else { "text".into() };
    }

    // 3. missing values
    let strat = opt.missing_strategy.trim().to_ascii_lowercase();
    let mut row_remove = vec![false; rows.len()];
    let mut col_stats: Vec<(Option<String>, Option<String>)> = vec![(None, None); n_cols0]; // (median/mean, mode/ffill)
    for c in 0..n_cols0 {
        let col = &col_vals[c];
        let miss = col.iter().filter(|s| is_missing(s)).count();
        col_rep[c].missing = miss;
        rep.missing_total += miss;
        if miss == 0 || strat == "keep" {
            continue;
        }
        if strat == "drop" {
            for (ri, row) in rows.iter().enumerate() {
                if is_missing(&row[c]) {
                    row_remove[ri] = true;
                }
            }
            continue;
        }
        match strat.as_str() {
            "ffill" => {
                let mut last: Option<String> = None;
                for ri in 0..rows.len() {
                    if is_missing(&rows[ri][c]) {
                        if let Some(v) = &last {
                            rows[ri][c] = v.clone();
                            col_rep[c].filled += 1;
                            rep.missing_filled += 1;
                        }
                    } else {
                        last = Some(rows[ri][c].clone());
                    }
                }
            }
            _ => {
                let fill = if kinds[c] {
                    match numeric_stat_ignore_missing(col) {
                        Some((med, mean)) => match strat.as_str() {
                            "mean" => Some(mean),
                            "mode" => {
                                // most frequent numeric value; fall back to median
                                let mut best: Option<(String, usize)> = None;
                                for v in col.iter().filter(|s| !is_missing(s)) {
                                    let n = col.iter().filter(|x| x.as_str() == v.as_str()).count();
                                    if best.as_ref().map(|(_, b)| n > *b).unwrap_or(true) {
                                        best = Some((v.clone(), n));
                                    }
                                }
                                best.map(|(v, _)| v).or(Some(med))
                            }
                            _ => Some(med),
                        },
                        None => None,
                    }
                } else {
                    text_mode(col)
                };
                if let Some(val) = fill {
                    for ri in 0..rows.len() {
                        if is_missing(&rows[ri][c]) {
                            rows[ri][c] = val.clone();
                            col_rep[c].filled += 1;
                            rep.missing_filled += 1;
                        }
                    }
                    col_stats[c].0 = Some(val);
                }
            }
        }
    }

    // Apply row drops from missing strategy
    if strat == "drop" && row_remove.iter().any(|b| *b) {
        let before = rows.len();
        let mut new_rows = Vec::new();
        for (ri, row) in rows.into_iter().enumerate() {
            if !row_remove[ri] {
                new_rows.push(row);
            }
        }
        rep.missing_dropped_rows = before - new_rows.len();
        rows = new_rows;
    }

    // refresh column values after imputation/drops
    if !rows.is_empty() {
        col_vals = (0..n_cols0).map(|c| rows.iter().map(|r| r[c].clone()).collect()).collect();
    } else {
        col_vals = vec![Vec::new(); n_cols0];
    }

    // 4. outliers (IQR) on numeric columns
    let ostrat = opt.outlier_strategy.trim().to_ascii_lowercase();
    let k = if opt.outlier_k.is_finite() && opt.outlier_k > 0.0 { opt.outlier_k } else { 1.5 };
    let mut row_outlier = vec![false; rows.len()];
    if ostrat != "none" && ostrat != "keep" && !rows.is_empty() {
        for c in 0..n_cols0 {
            if !kinds[c] {
                continue;
            }
            let mut vals: Vec<f64> = col_vals[c].iter().filter_map(|s| parse_num(s)).collect();
            if vals.len() < 4 {
                continue;
            }
            vals.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let q1 = quantile_sorted(&vals, 0.25);
            let q3 = quantile_sorted(&vals, 0.75);
            let iqr = q3 - q1;
            if !(iqr > 1e-12) {
                continue;
            }
            let lo = q1 - k * iqr;
            let hi = q3 + k * iqr;
            for (ri, row) in rows.iter_mut().enumerate() {
                let v = match parse_num(&row[c]) {
                    Some(v) => v,
                    None => continue,
                };
                if v < lo || v > hi {
                    col_rep[c].outliers += 1;
                    rep.outliers_detected += 1;
                    if ostrat == "winsorize" {
                        let clamped = v.clamp(lo, hi);
                        row[c] = fmt_num(clamped);
                        col_rep[c].winsorized += 1;
                        rep.outliers_winsorized += 1;
                    } else if ostrat == "remove" {
                        row_outlier[ri] = true;
                    }
                }
            }
        }
        if ostrat == "remove" && row_outlier.iter().any(|b| *b) {
            let before = rows.len();
            let mut new_rows = Vec::new();
            for (ri, row) in rows.into_iter().enumerate() {
                if !row_outlier[ri] {
                    new_rows.push(row);
                }
            }
            rep.outliers_removed_rows = before - new_rows.len();
            rows = new_rows;
        }
    }

    // 5. drop empty columns
    let mut keep_cols: Vec<bool> = vec![true; n_cols0];
    if opt.drop_empty_cols {
        for c in 0..n_cols0 {
            let empty = rows.iter().all(|r| is_missing(&r[c]));
            if empty {
                keep_cols[c] = false;
                rep.empty_cols_removed += 1;
            }
        }
    }
    let kept_idx: Vec<usize> = (0..n_cols0).filter(|&c| keep_cols[c]).collect();
    let new_headers: Vec<String> = kept_idx.iter().map(|&c| headers[c].clone()).collect();
    let new_rows: Vec<Vec<String>> = rows.iter().map(|r| kept_idx.iter().map(|&c| r[c].clone()).collect()).collect();
    let new_cols_rep: Vec<CleanColumnReport> = kept_idx.iter().map(|&c| col_rep[c].clone()).collect();

    rep.after_rows = new_rows.len();
    rep.after_cols = new_headers.len();
    rep.columns = new_cols_rep;

    // human-readable actions
    if rep.trimmed_cells > 0 {
        rep.actions.push(format!("去除首尾空白：{} 个单元格", rep.trimmed_cells));
    }
    if rep.placeholders_normalized > 0 {
        rep.actions.push(format!("缺失标记归一化：{} 处", rep.placeholders_normalized));
    }
    if rep.duplicates_removed > 0 {
        rep.actions.push(format!("删除完全重复行：{} 行", rep.duplicates_removed));
    }
    if rep.missing_dropped_rows > 0 {
        rep.actions.push(format!("删除含缺失值的行：{} 行", rep.missing_dropped_rows));
    }
    if rep.missing_filled > 0 {
        let label = match strat.as_str() {
            "mean" => "均值/众数",
            "mode" => "众数",
            "ffill" => "前向填充",
            _ => "中位数/众数",
        };
        rep.actions.push(format!("缺失值填充（{}）：{} 处", label, rep.missing_filled));
    }
    if rep.missing_total > 0 && strat == "keep" {
        rep.notes.push(format!("检测到 {} 处缺失值，按「保留」设置未处理", rep.missing_total));
    }
    if strat == "ffill" {
        let left: usize = rows.iter().flat_map(|r| r.iter()).filter(|s| is_missing(s)).count();
        if left > 0 {
            rep.notes.push(format!("前向填充后仍有 {} 处缺失（通常位于列首）", left));
        }
    }
    if rep.outliers_winsorized > 0 {
        rep.actions.push(format!("异常值 IQR 缩尾（k={}）：{} 处", k, rep.outliers_winsorized));
    }
    if rep.outliers_removed_rows > 0 {
        rep.actions.push(format!("删除含异常值的行（IQR，k={}）：{} 行", k, rep.outliers_removed_rows));
    }
    if rep.outliers_detected > 0 && ostrat == "none" {
        rep.notes.push(format!("检测到 {} 处 IQR 异常值，按「不处理」设置保留", rep.outliers_detected));
    }
    if rep.empty_cols_removed > 0 {
        rep.actions.push(format!("删除全空列：{} 列", rep.empty_cols_removed));
    }
    if rows.is_empty() {
        rep.notes.push("清洗后没有数据行，已取消应用（未修改数据集）".into());
    }

    // Make sure a dataset always has at least one row and one column.
    let mut out_rows = new_rows;
    let mut out_headers = new_headers;
    if out_headers.is_empty() {
        out_headers = headers.clone();
        out_rows = rows;
    }
    (RawData { headers: out_headers, rows: out_rows }, rep)
}

/// Convenience scan on a dataset (returns the report of applying `opt` without mutating).
pub fn scan_dataset(ds: &Dataset, opt: &CleanOptions) -> CleanReport {
    let raw = dataset_to_raw(ds);
    let (_, rep) = clean_raw(&raw, opt);
    rep
}

/// True if any column of the dataset has numeric dtype.
pub fn dataset_numeric_count(ds: &Dataset) -> usize {
    ds.columns.iter().filter(|c: &&Column| matches!(c.dtype, Some(ColumnType::Numeric))).count()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanApplyResult {
    pub report: CleanReport,
    pub schema: crate::model::SchemaView,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table() -> RawData {
        RawData {
            headers: vec!["a".into(), "b".into(), "c".into()],
            rows: vec![
                vec![" 1 ".into(), "x".into(), "".into()],
                vec!["2".into(), "y".into(), "NA".into()],
                vec!["3".into(), "x".into(), "10".into()],
                vec!["100".into(), "x".into(), "11".into()],
                vec!["2".into(), "y".into(), "".into()],
                vec!["4".into(), "x".into(), "12".into()],
                vec!["5".into(), "x".into(), "13".into()],
                vec![" 2 ".into(), "y".into(), "".into()],
            ],
        }
    }

    #[test]
    fn trims_and_normalizes_placeholders() {
        let (out, rep) = clean_raw(&table(), &CleanOptions { remove_duplicates: false, missing_strategy: "keep".into(), outlier_strategy: "none".into(), drop_empty_cols: false, ..Default::default() });
        assert_eq!(out.rows[0][0], "1");
        assert_eq!(out.rows[1][2], "");
        assert!(rep.trimmed_cells >= 2);
        assert_eq!(rep.placeholders_normalized, 1);
        assert_eq!(rep.duplicates_removed, 0);
    }

    #[test]
    fn duplicate_rows_removed_after_trim() {
        let (out, rep) = clean_raw(&table(), &CleanOptions { missing_strategy: "keep".into(), outlier_strategy: "none".into(), ..Default::default() });
        // after trim/normalise, ("2","y","") appears three times → the 2 later ones are removed
        assert_eq!(rep.duplicates_removed, 2);
        assert_eq!(rep.after_rows, 6);
        assert_eq!(out.rows.len(), 6);
    }

    #[test]
    fn missing_median_mode_fill() {
        let (out, rep) = clean_raw(&table(), &CleanOptions {
            remove_duplicates: true,
            missing_strategy: "median".into(),
            outlier_strategy: "none".into(),
            ..Default::default()
        });
        // column c numeric: missing filled with median of (10,11,12,13) = 11.5 → fmt 11.5
        assert!(rep.missing_filled >= 2);
        let c_idx = out.headers.iter().position(|h| h == "c").unwrap();
        assert!(out.rows.iter().all(|r| !r[c_idx].trim().is_empty()));
        assert!(out.rows.iter().any(|r| r[c_idx] == "10" || r[c_idx] == "11.5"));
        // column b is text missing none
        assert_eq!(rep.columns.iter().find(|c| c.name == "b").unwrap().kind, "text");
    }

    #[test]
    fn missing_drop_rows() {
        let (out, rep) = clean_raw(&table(), &CleanOptions { missing_strategy: "drop".into(), outlier_strategy: "none".into(), ..Default::default() });
        assert!(rep.missing_dropped_rows >= 1);
        assert!(out.rows.iter().all(|r| r.iter().all(|c| !c.trim().is_empty())));
    }

    #[test]
    fn outlier_winsorize_and_remove() {
        let opts = CleanOptions { remove_duplicates: true, missing_strategy: "median".into(), outlier_strategy: "winsorize".into(), outlier_k: 1.5, drop_empty_cols: false, ..Default::default() };
        let (out, rep) = clean_raw(&table(), &opts);
        assert!(rep.outliers_detected >= 1);
        assert!(rep.outliers_winsorized >= 1);
        assert_eq!(rep.outliers_detected, rep.outliers_winsorized);
        // 100 should be clamped down
        let a_idx = out.headers.iter().position(|h| h == "a").unwrap();
        assert!(out.rows.iter().all(|r| r[a_idx].parse::<f64>().map(|v| v < 100.0).unwrap_or(true)));
        let opts2 = CleanOptions { outlier_strategy: "remove".into(), ..opts };
        let (_, rep2) = clean_raw(&table(), &opts2);
        assert!(rep2.outliers_removed_rows >= 1);
    }

    #[test]
    fn ffill_and_empty_cols() {
        let t = RawData {
            headers: vec!["m".into(), "e".into()],
            rows: vec![vec!["".into(), "".into()], vec!["5".into(), "".into()], vec!["".into(), "".into()]],
        };
        let opt = CleanOptions { normalize_missing: false, remove_duplicates: false, missing_strategy: "ffill".into(), outlier_strategy: "none".into(), drop_empty_cols: true, ..Default::default() };
        let (out, rep) = clean_raw(&t, &opt);
        assert_eq!(out.headers, vec!["m".to_string()]);
        assert_eq!(rep.empty_cols_removed, 1);
        assert_eq!(out.rows[1][0], "5");
        assert_eq!(out.rows[2][0], "5");
        assert_eq!(out.rows[0][0], "");
    }

    #[test]
    fn dataset_roundtrip_to_raw() {
        let table = io::RawTable { name: "t".into(), sheet: "t".into(), headers: vec!["x".into(), "y".into()], rows: vec![vec!["1".into(), "a".into()], vec!["".into(), "b".into()]] };
        let mut w = Vec::new();
        let ds = io::build_dataset("ds0".into(), &table, "p", 0, 0.0, &mut w);
        let raw = dataset_to_raw(&ds);
        assert_eq!(raw.headers, vec!["x".to_string(), "y".to_string()]);
        assert_eq!(raw.rows[0][0], "1");
        assert_eq!(raw.rows[1][0], "");
        assert_eq!(raw.rows[1][1], "b");
    }
}
