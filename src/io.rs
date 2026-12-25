//! File import: CSV (encoding + delimiter sniffing), XLSX/XLSM (calamine), JSON (records / columnar).
//! Also handles column type inference and profiling.

use crate::error::{AppError, AppResult};
use crate::model::{Column, ColumnProfile, ColumnStats, ColumnType, Dataset, DatasetBrief, DistSpec};
use std::path::Path;

pub struct RawTable {
    pub name: String,
    pub sheet: String,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

fn ts_now() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

pub fn now_unix() -> f64 {
    chrono::Local::now().timestamp() as f64
}

/// Read a CSV file, sniffing encoding (UTF-8 BOM → UTF-8 → GB18030) and delimiter.
fn read_csv(path: &Path, file_name: &str) -> AppResult<RawTable> {
    let bytes = std::fs::read(path).map_err(|e| AppError::io(format!("无法读取文件：{}", e)))?;
    if bytes.is_empty() {
        return Err(AppError::import("文件为空"));
    }
    let (text, _enc, _bom) = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        (String::from_utf8_lossy(&bytes[3..]).to_string(), "utf-8", true)
    } else {
        match std::str::from_utf8(&bytes) {
            Ok(s) => (s.to_string(), "utf-8", false),
            Err(_) => {
                let (cow, _, had_err) = encoding_rs::GB18030.decode(&bytes);
                if had_err {
                    (String::from_utf8_lossy(&bytes).to_string(), "utf-8-lossy", false)
                } else {
                    (cow.to_string(), "gb18030", false)
                }
            }
        }
    };
    let first_line = text.lines().next().unwrap_or("");
    let delim = sniff_delimiter(first_line);
    let mut rdr = csv::ReaderBuilder::new()
        .delimiter(delim)
        .has_headers(false)
        .flexible(true)
        .from_reader(text.as_bytes());
    let mut headers: Vec<String> = Vec::new();
    let mut rows: Vec<Vec<String>> = Vec::new();
    for (i, rec) in rdr.records().enumerate() {
        let rec = rec.map_err(|e| AppError::import(format!("CSV 解析失败（第 {} 行）：{}", i + 1, e)))?;
        let vals: Vec<String> = rec.iter().map(|s| s.trim().to_string()).collect();
        if i == 0 {
            headers = vals;
        } else if vals.iter().all(|v| v.is_empty()) {
            continue;
        } else {
            rows.push(vals);
        }
    }
    if headers.is_empty() {
        return Err(AppError::import("CSV 缺少表头行"));
    }
    if rows.is_empty() {
        return Err(AppError::import("CSV 只有表头，没有数据行"));
    }
    // normalise row width
    let ncol = headers.len();
    for r in rows.iter_mut() {
        if r.len() < ncol {
            r.resize(ncol, String::new());
        } else if r.len() > ncol {
            r.truncate(ncol);
        }
    }
    let name = file_name.trim_end_matches(".csv").to_string();
    Ok(RawTable { name: name.clone(), sheet: name, headers, rows })
}

fn sniff_delimiter(line: &str) -> u8 {
    let mut best = (b',', 0usize);
    for d in [b',', b';', b'\t'] {
        let dc = d as char;
        let mut count = 0usize;
        let mut in_q = false;
        for ch in line.chars() {
            if ch == '"' {
                in_q = !in_q;
            } else if ch == dc && !in_q {
                count += 1;
            }
        }
        if count > best.1 {
            best = (d, count);
        }
    }
    best.0
}

fn cell_to_string(d: &calamine::Data) -> String {
    use calamine::Data;
    match d {
        Data::Empty => String::new(),
        Data::String(s) => s.trim().to_string(),
        Data::Float(f) => {
            if (f.fract()).abs() < 1e-12 && f.abs() < 1e15 {
                format!("{}", *f as i64)
            } else {
                format!("{}", f)
            }
        }
        Data::Int(i) => format!("{}", i),
        Data::Bool(b) => {
            if *b {
                "是".into()
            } else {
                "否".into()
            }
        }
        Data::DateTime(dt) => {
            let serial = dt.as_f64();
            let secs = ((serial - 25569.0) * 86400.0).round() as i64;
            chrono::DateTime::from_timestamp(secs, 0).map(|d| d.format("%Y-%m-%d %H:%M:%S").to_string()).unwrap_or_default()
        }
        Data::DateTimeIso(s) => s.clone(),
        Data::DurationIso(s) => s.clone(),
        Data::Error(e) => format!("{:?}", e),
    }
}

fn read_xlsx(path: &Path) -> AppResult<Vec<RawTable>> {
    use calamine::{open_workbook_auto, Reader};
    let mut wb = open_workbook_auto(path).map_err(|e| AppError::import(format!("无法打开 Excel 文件：{}", e)))?;
    let names = wb.sheet_names().to_vec();
    let mut out = Vec::new();
    for sname in names {
        let range = match wb.worksheet_range(&sname) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let mut iter = range.rows();
        let headers_row = match iter.next() {
            Some(r) => r,
            None => continue,
        };
        let headers: Vec<String> = headers_row.iter().map(cell_to_string).collect();
        if headers.iter().all(|h| h.is_empty()) {
            continue;
        }
        let mut rows: Vec<Vec<String>> = Vec::new();
        for r in iter {
            let vals: Vec<String> = r.iter().map(cell_to_string).collect();
            if vals.iter().all(|v| v.is_empty()) {
                continue;
            }
            rows.push(vals);
        }
        if rows.is_empty() {
            continue;
        }
        let ncol = headers.len();
        for r in rows.iter_mut() {
            if r.len() < ncol {
                r.resize(ncol, String::new());
            } else if r.len() > ncol {
                r.truncate(ncol);
            }
        }
        out.push(RawTable { name: sname.clone(), sheet: sname, headers, rows });
    }
    if out.is_empty() {
        return Err(AppError::import("Excel 文件中没有可用的数据表"));
    }
    Ok(out)
}

fn read_json(path: &Path, file_name: &str) -> AppResult<Vec<RawTable>> {
    let text = std::fs::read_to_string(path).map_err(|e| AppError::io(format!("无法读取文件：{}", e)))?;
    let v: serde_json::Value = serde_json::from_str(&text).map_err(|e| AppError::import(format!("JSON 解析失败：{}", e)))?;
    let mut headers: Vec<String> = Vec::new();
    let mut rows: Vec<Vec<String>> = Vec::new();
    let jval_to_str = |x: &serde_json::Value| -> String {
        match x {
            serde_json::Value::Null => String::new(),
            serde_json::Value::String(s) => s.clone(),
            serde_json::Value::Number(n) => n.to_string(),
            serde_json::Value::Bool(b) => {
                if *b {
                    "是".into()
                } else {
                    "否".into()
                }
            }
            other => other.to_string(),
        }
    };
    match &v {
        serde_json::Value::Array(items) if !items.is_empty() && items.iter().all(|x| x.is_object()) => {
            // records
            let mut keys: Vec<String> = Vec::new();
            for it in items {
                if let Some(o) = it.as_object() {
                    for k in o.keys() {
                        if !keys.contains(k) {
                            keys.push(k.clone());
                        }
                    }
                }
            }
            headers = keys.clone();
            for it in items {
                let o = it.as_object().ok_or_else(|| AppError::import("JSON 记录格式不正确"))?;
                let row: Vec<String> = headers.iter().map(|k| o.get(k).map(jval_to_str).unwrap_or_default()).collect();
                rows.push(row);
            }
        }
        serde_json::Value::Object(map) => {
            // table form {columns:[], rows:[[]]}
            if let (Some(cols), Some(rws)) = (map.get("columns"), map.get("rows")) {
                if let (Some(ca), Some(ra)) = (cols.as_array(), rws.as_array()) {
                    headers = ca.iter().map(jval_to_str).collect();
                    for r in ra {
                        if let Some(arr) = r.as_array() {
                            rows.push(arr.iter().map(jval_to_str).collect());
                        }
                    }
                }
            }
            if rows.is_empty() {
                // columnar
                headers = map.keys().cloned().collect();
                let n = map
                    .values()
                    .filter_map(|x| x.as_array().map(|a| a.len()))
                    .max()
                    .unwrap_or(0);
                for i in 0..n {
                    let row: Vec<String> = headers
                        .iter()
                        .map(|k| {
                            map.get(k)
                                .and_then(|x| x.as_array())
                                .and_then(|a| a.get(i))
                                .map(jval_to_str)
                                .unwrap_or_default()
                        })
                        .collect();
                    rows.push(row);
                }
            }
        }
        _ => return Err(AppError::import("不支持的 JSON 结构（需要记录数组或列式对象）")),
    }
    if headers.is_empty() || rows.is_empty() {
        return Err(AppError::import("JSON 中没有可用数据"));
    }
    let ncol = headers.len();
    for r in rows.iter_mut() {
        if r.len() < ncol {
            r.resize(ncol, String::new());
        } else if r.len() > ncol {
            r.truncate(ncol);
        }
    }
    let name = file_name.rsplit_once('.').map(|(a, _)| a.to_string()).unwrap_or_else(|| file_name.to_string());
    Ok(vec![RawTable { name: name.clone(), sheet: name, headers, rows }])
}

/// Read any supported file into raw tables.
pub fn read_file(path: &Path, warnings: &mut Vec<String>) -> AppResult<Vec<RawTable>> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let file_name = path.file_name().and_then(|s| s.to_str()).unwrap_or("数据").to_string();
    match ext.as_str() {
        "csv" | "tsv" | "txt" => Ok(vec![read_csv(path, &file_name)?]),
        "xlsx" | "xlsm" | "xlsb" => read_xlsx(path),
        "xls" => Err(AppError::import("暂不支持旧版 .xls 格式，请另存为 .xlsx 后重试")),
        "json" => read_json(path, &file_name),
        _ => Err(AppError::import(format!("不支持的文件类型「.{}」，支持 CSV / XLSX / JSON", ext))),
    }
    .map(|mut v| {
        for t in v.iter_mut() {
            dedup_headers(&mut t.headers, warnings);
        }
        v
    })
}

fn dedup_headers(headers: &mut Vec<String>, warnings: &mut Vec<String>) {
    for i in 0..headers.len() {
        if headers[i].trim().is_empty() {
            headers[i] = format!("列{}", i + 1);
        }
    }
    let mut seen: Vec<String> = Vec::new();
    for h in headers.iter_mut() {
        let mut name = h.clone();
        let mut k = 2;
        while seen.contains(&name) {
            name = format!("{}_{}", h, k);
            k += 1;
        }
        if &name != h {
            warnings.push(format!("列名重复，已重命名为「{}」", name));
        }
        seen.push(name.clone());
        *h = name;
    }
}

fn truthy(s: &str) -> Option<bool> {
    match s {
        "是" | "true" | "True" | "TRUE" | "yes" | "Yes" | "YES" | "Y" => Some(true),
        "否" | "false" | "False" | "FALSE" | "no" | "No" | "NO" | "N" => Some(false),
        _ => None,
    }
}

fn looks_datetime(s: &str) -> bool {
    if s.len() < 8 || s.len() > 32 {
        return false;
    }
    let has_digit = s.chars().any(|c| c.is_ascii_digit());
    if !has_digit {
        return false;
    }
    let has_sep = s.contains('-') || s.contains('/');
    if !has_sep {
        return false;
    }
    chrono::NaiveDate::parse_from_str(&s[..s.len().min(10)], "%Y-%m-%d").is_ok()
        || chrono::NaiveDate::parse_from_str(&s[..s.len().min(10)], "%Y/%m/%d").is_ok()
        || chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S").is_ok()
        || chrono::NaiveDateTime::parse_from_str(s, "%Y/%m/%d %H:%M:%S").is_ok()
        || chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S").is_ok()
        || s.len() == 19 && chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M").is_ok()
}

pub fn is_missing(s: &str) -> bool {
    let t = s.trim();
    t.is_empty()
}

struct ColBuild {
    dtype: ColumnType,
    confidence: f32,
    num: Vec<f64>,
    text: Vec<String>,
    missing: usize,
}

fn build_column(name: &str, values: &[&str], warnings: &mut Vec<String>, idx: usize) -> ColBuild {
    let n = values.len();
    let non_empty: Vec<&str> = values.iter().copied().filter(|v| !is_missing(v)).collect();
    let missing = n - non_empty.len();
    if non_empty.is_empty() {
        return ColBuild { dtype: ColumnType::Empty, confidence: 1.0, num: vec![f64::NAN; n], text: Vec::new(), missing };
    }
    let mut n_num = 0usize;
    let mut n_bool = 0usize;
    let mut n_dt = 0usize;
    for v in &non_empty {
        let t = v.trim();
        if t.parse::<f64>().is_ok() {
            n_num += 1;
        }
        if truthy(t).is_some() {
            n_bool += 1;
        }
        if looks_datetime(t) {
            n_dt += 1;
        }
    }
    let ne = non_empty.len() as f32;
    let r_num = n_num as f32 / ne;
    let r_bool = n_bool as f32 / ne;
    let r_dt = n_dt as f32 / ne;
    let (dtype, confidence) = if r_num >= 0.9 {
        if n_num == non_empty.len() {
            (ColumnType::Numeric, r_num)
        } else {
            warnings.push(format!("「{}」列包含非数值文本（{} 个缺失），已识别为数值列", name, non_empty.len() - n_num));
            (ColumnType::Numeric, r_num)
        }
    } else if r_bool >= 0.9 && n_num < non_empty.len() {
        (ColumnType::Bool, r_bool)
    } else if r_dt >= 0.9 {
        (ColumnType::Datetime, r_dt)
    } else {
        (ColumnType::Categorical, 1.0 - r_num.max(r_bool).max(r_dt) + 0.5)
    };
    let _ = idx;
    match dtype {
        ColumnType::Numeric => {
            let num: Vec<f64> = values
                .iter()
                .map(|v| v.trim().parse::<f64>().ok().filter(|x| x.is_finite()).unwrap_or(f64::NAN))
                .collect();
            ColBuild { dtype, confidence: confidence.min(1.0), num, text: Vec::new(), missing }
        }
        ColumnType::Bool => {
            let num: Vec<f64> = values
                .iter()
                .map(|v| truthy(v.trim()).map(|b| if b { 1.0 } else { 0.0 }).unwrap_or(f64::NAN))
                .collect();
            ColBuild { dtype, confidence: confidence.min(1.0), num, text: Vec::new(), missing }
        }
        _ => {
            let text: Vec<String> = values.iter().map(|v| v.trim().to_string()).collect();
            ColBuild { dtype, confidence: confidence.clamp(0.3, 1.0), num: vec![f64::NAN; n], text, missing }
        }
    }
}

/// Build a dataset from a raw table.
pub fn build_dataset(id: String, table: &RawTable, source_path: &str, size: u64, mtime: f64, warnings: &mut Vec<String>) -> Dataset {
    let n_rows = table.rows.len();
    let n_cols = table.headers.len();
    let mut columns: Vec<Column> = Vec::with_capacity(n_cols);
    for c in 0..n_cols {
        let vals: Vec<&str> = table.rows.iter().map(|r| r.get(c).map(|s| s.as_str()).unwrap_or("")).collect();
        let cb = build_column(&table.headers[c], &vals, warnings, c);
        columns.push(Column { name: table.headers[c].clone(), dtype: Some(cb.dtype), num: cb.num, text: cb.text });
    }
    Dataset {
        id,
        name: table.name.clone(),
        sheet: table.sheet.clone(),
        source_path: source_path.to_string(),
        n_rows,
        mtime,
        size,
        columns,
    }
}

/// Compute the profile (dtype, stats, outliers, dist spec) for one column.
pub fn profile_column(index: usize, col: &Column, warnings: &mut Vec<String>) -> ColumnProfile {
    let mut cb_warn: Vec<String> = Vec::new();
    let n = col.n();
    let (dtype, confidence, missing) = match col.dtype {
        Some(d) => {
            let missing = if matches!(d, ColumnType::Numeric | ColumnType::Bool) {
                col.num.iter().filter(|v| v.is_nan()).count()
            } else {
                col.text.iter().filter(|s| s.is_empty()).count()
            };
            (d, 1.0f32, missing)
        }
        None => {
            let vals: Vec<&str> = (0..n)
                .map(|i| {
                    if col.text.is_empty() {
                        ""
                    } else {
                        col.text.get(i).map(|s| s.as_str()).unwrap_or("")
                    }
                })
                .collect();
            let cb = build_column(&col.name, &vals, &mut cb_warn, index);
            (cb.dtype, cb.confidence, cb.missing)
        }
    };
    warnings.extend(cb_warn);
    let mut stats = ColumnStats::default();
    let mut outliers = 0usize;
    if dtype == ColumnType::Numeric {
        let vals: Vec<f64> = col.num.iter().copied().filter(|v| v.is_finite()).collect();
        if !vals.is_empty() {
            let mean_v = crate::mathx::mean(&vals);
            let std_v = crate::mathx::std_dev(&vals, 1);
            let min_v = vals.iter().cloned().fold(f64::INFINITY, f64::min);
            let max_v = vals.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
            stats = ColumnStats {
                min: Some(round4(min_v)),
                max: Some(round4(max_v)),
                mean: Some(round4(mean_v)),
                std: Some(round4(std_v)),
            };
            if std_v > 0.0 {
                outliers = vals.iter().filter(|v| ((*v - mean_v) / std_v).abs() > 3.0).count();
            }
        }
    }
    ColumnProfile {
        index,
        name: col.name.clone(),
        dtype,
        confidence,
        enabled: dtype != ColumnType::Empty,
        is_output: false,
        user_override: None,
        missing,
        outliers,
        dist: DistSpec::default(),
        stats,
    }
}

fn round4(v: f64) -> f64 {
    (v * 1e4).round() / 1e4
}

/// Dataset summary for the data list.
pub fn dataset_brief(ds: &Dataset, active: bool) -> DatasetBrief {
    let mut memory: u64 = 0;
    let mut missing = 0u64;
    let mut total = 0u64;
    for c in &ds.columns {
        let is_num = matches!(c.dtype, Some(ColumnType::Numeric) | Some(ColumnType::Bool));
        if is_num {
            memory += (ds.n_rows * 8) as u64;
            missing += c.num.iter().filter(|v| v.is_nan()).count() as u64;
        } else {
            let bytes: usize = c.text.iter().map(|s| s.len()).sum();
            memory += bytes as u64;
            missing += c.text.iter().filter(|s| s.is_empty()).count() as u64;
        }
        total += ds.n_rows as u64;
    }
    let memory_bytes = (memory as f64 * 1.15) as u64;
    let missing_pct = if total > 0 { missing as f64 / total as f64 } else { 0.0 };
    DatasetBrief {
        id: ds.id.clone(),
        name: ds.name.clone(),
        sheet: ds.sheet.clone(),
        rows: ds.n_rows,
        cols: ds.columns.len(),
        memory_bytes,
        missing_pct,
        active,
    }
}

/// Format one cell for preview output.
pub fn cell_display(col: &Column, row: usize) -> Option<String> {
    match col.dtype.unwrap_or(ColumnType::Categorical) {
        ColumnType::Numeric => {
            let v = col.num.get(row).copied().unwrap_or(f64::NAN);
            if v.is_nan() {
                None
            } else {
                Some(fmt_plain(v))
            }
        }
        ColumnType::Bool => {
            let v = col.num.get(row).copied().unwrap_or(f64::NAN);
            if v.is_nan() {
                None
            } else {
                Some(if v > 0.5 { "是".into() } else { "否".into() })
            }
        }
        _ => {
            let s = col.text.get(row).cloned().unwrap_or_default();
            if s.is_empty() {
                None
            } else {
                Some(s)
            }
        }
    }
}

/// Plain number formatting without trailing zeros (up to 6 decimals).
pub fn fmt_plain(v: f64) -> String {
    if !v.is_finite() {
        return String::new();
    }
    if (v.fract()).abs() < 1e-12 && v.abs() < 1e15 {
        return format!("{}", v.round() as i64);
    }
    let s = format!("{:.6}", v);
    let s = s.trim_end_matches('0').trim_end_matches('.');
    s.to_string()
}

pub fn _unused_ts() -> String {
    ts_now()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delimiter_sniffing() {
        assert_eq!(sniff_delimiter("a,b,c"), b',');
        assert_eq!(sniff_delimiter("a;b;c"), b';');
        assert_eq!(sniff_delimiter("a\tb\tc"), b'\t');
        assert_eq!(sniff_delimiter("abc"), b',');
    }

    #[test]
    fn type_inference_basic() {
        let mut w = Vec::new();
        let cb = build_column("售价", &["1.5", "2.5", ""], &mut w, 0);
        assert_eq!(cb.dtype, ColumnType::Numeric);
        assert_eq!(cb.missing, 1);
        let cb = build_column("备注", &["a", "b", "c"], &mut w, 1);
        assert_eq!(cb.dtype, ColumnType::Categorical);
        let cb = build_column("达标", &["是", "否", "是"], &mut w, 2);
        assert_eq!(cb.dtype, ColumnType::Bool);
        let cb = build_column("日期", &["2024-01-01", "2024-01-02", "2024-01-03"], &mut w, 3);
        assert_eq!(cb.dtype, ColumnType::Datetime);
    }

    #[test]
    fn dataset_profiling_and_preview() {
        let table = RawTable {
            name: "t".into(),
            sheet: "t".into(),
            headers: vec!["a".into(), "b".into()],
            rows: vec![vec!["1".into(), "x".into()], vec!["2".into(), "y".into()], vec!["3".into(), "".into()]],
        };
        let mut w = Vec::new();
        let ds = build_dataset("ds0".into(), &table, "p", 10, 0.0, &mut w);
        assert_eq!(ds.n_rows, 3);
        assert_eq!(ds.columns.len(), 2);
        let p0 = profile_column(0, &ds.columns[0], &mut w);
        assert_eq!(p0.dtype, ColumnType::Numeric);
        assert_eq!(p0.stats.mean, Some(2.0));
        let p1 = profile_column(1, &ds.columns[1], &mut w);
        assert_eq!(p1.dtype, ColumnType::Categorical);
        assert_eq!(p1.missing, 1);
    }
}
