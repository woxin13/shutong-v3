//! File import: CSV (encoding + delimiter sniffing), XLSX/XLSM (calamine), JSON (records / columnar).
//! Also handles column type inference and profiling.

use crate::error::{AppError, AppResult};
use crate::model::{CellStyle, Column, ColumnProfile, ColumnStats, ColumnType, Dataset, DatasetBrief, DistSpec};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::Path;

pub struct RawTable {
    pub name: String,
    pub sheet: String,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

/// V6.4 E1: in-memory style sidecar aligned with `RawTable.rows` / `RawTable.headers`.
/// Never serialised into `.stproj` or `.xlsx`; only applied at lowest priority in `editor_open`.
#[derive(Debug, Clone, Default)]
pub struct XlsxStyleSheet {
    pub sheet: String,
    pub styles: Vec<Vec<CellStyle>>,
    /// 0-based inclusive `[r0,c0,r1,c1]` merges in data coordinates.
    pub merges: Vec<[usize; 4]>,
    /// Column widths in px (parallel to `RawTable.headers`).
    pub col_widths: Vec<f64>,
    /// Row heights in px (parallel to `RawTable.rows`).
    pub row_heights: Vec<f64>,
    pub unsupported: Vec<String>,
}

thread_local! {
    static PENDING_XLSX_STYLES: RefCell<Vec<XlsxStyleSheet>> = const { RefCell::new(Vec::new()) };
}

/// Drain style sidecars staged by the most recent `read_file` on this thread.
pub fn take_pending_xlsx_styles() -> Vec<XlsxStyleSheet> {
    PENDING_XLSX_STYLES.with(|slot| slot.borrow_mut().drain(..).collect())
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

// ---------------------------------------------------------------------------
// V6.4 E1: zip + pure-Rust XML attribute scanner for the finite style sidecar.
// No new crate: `zip` / `serde_json` are already dependencies; every malformed
// node is skipped atomically and the whole sidecar degrades to empty on failure.
// ---------------------------------------------------------------------------

const UNSUPPORTED_KEYS: [&str; 5] = ["vba", "pivot_cache", "cf_icon_set", "protect_password", "custom_theme"];

#[derive(Debug, Clone)]
enum XmlEvent {
    Open { name: String, attrs: Vec<(String, String)> },
    Close { name: String },
}

fn local_xml_name(raw: &str) -> &str {
    raw.rsplit(':').next().unwrap_or(raw)
}

fn decode_xml_entities(s: &str) -> String {
    if !s.contains('&') { return s.to_string(); }
    let mut out = String::with_capacity(s.len());
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'&' {
            let ch = s[i..].chars().next().unwrap_or(' ');
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }
        let end = i + 1 + s[i + 1..].find(';').unwrap_or(0);
        if end >= b.len() || b[end] != b';' {
            out.push('&');
            i += 1;
            continue;
        }
        let ent = &s[i + 1..end];
        let decoded = match ent {
            "amp" => Some("&".to_string()), "lt" => Some("<".to_string()), "gt" => Some(">".to_string()),
            "quot" => Some("\"".to_string()), "apos" => Some("'".to_string()),
            _ if ent.starts_with("#x") || ent.starts_with("#X") => {
                u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32).map(|c| c.to_string())
            }
            _ if ent.starts_with('#') => ent[1..].parse::<u32>().ok().and_then(char::from_u32).map(|c| c.to_string()),
            _ => None,
        };
        match decoded {
            Some(v) => out.push_str(&v),
            None => out.push_str(&s[i..=end]),
        }
        i = end + 1;
    }
    out
}

fn find_tag_end(xml: &str, start: usize) -> Option<usize> {
    let b = xml.as_bytes();
    let mut quote = 0u8;
    let mut i = start;
    while i < b.len() {
        match b[i] {
            b'"' | b'\'' if quote == 0 => quote = b[i],
            c if c == quote => quote = 0,
            b'>' if quote == 0 => return Some(i),
            _ => {}
        }
        i += 1;
    }
    None
}

fn parse_xml_attrs(s: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() { i += 1; }
        let k0 = i;
        while i < bytes.len() && bytes[i] != b'=' && !bytes[i].is_ascii_whitespace() { i += 1; }
        let key = &s[k0..i];
        while i < bytes.len() && bytes[i].is_ascii_whitespace() { i += 1; }
        if i >= bytes.len() || bytes[i] != b'=' { break; }
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() { i += 1; }
        if i >= bytes.len() || (bytes[i] != b'"' && bytes[i] != b'\'') { break; }
        let q = bytes[i];
        i += 1;
        let v0 = i;
        while i < bytes.len() && bytes[i] != q { i += 1; }
        if i >= bytes.len() { break; }
        if !key.is_empty() {
            out.push((decode_xml_entities(local_xml_name(key)), decode_xml_entities(&s[v0..i])));
        }
        i += 1;
    }
    out
}

fn scan_xml(xml: &str) -> Vec<XmlEvent> {
    let mut events = Vec::new();
    let mut i = 0;
    while i < xml.len() {
        let rest = &xml[i..];
        let lt = match rest.find('<') {
            Some(p) => i + p,
            None => break,
        };
        if xml[lt..].starts_with("<!--") {
            i = lt + 4 + xml[lt + 4..].find("-->").map(|p| p + 3).unwrap_or(xml.len() - lt);
            continue;
        }
        if xml[lt..].starts_with("<![CDATA[") {
            i = lt + 9 + xml[lt + 9..].find("]]>").map(|p| p + 3).unwrap_or(xml.len() - lt);
            continue;
        }
        let gt = match find_tag_end(xml, lt + 1) {
            Some(g) => g,
            None => break,
        };
        let raw = xml[lt + 1..gt].trim();
        i = gt + 1;
        if raw.starts_with('?') || raw.starts_with('!') || raw.is_empty() { continue; }
        if let Some(close) = raw.strip_prefix('/') {
            events.push(XmlEvent::Close { name: local_xml_name(close.trim()).to_string() });
            continue;
        }
        let empty = raw.ends_with('/');
        let body = raw.trim_end_matches('/').trim_end();
        let split = body.find(|c: char| c.is_whitespace()).unwrap_or(body.len());
        let name = local_xml_name(&body[..split]).to_string();
        events.push(XmlEvent::Open { name: name.clone(), attrs: parse_xml_attrs(&body[split..]) });
        if empty { events.push(XmlEvent::Close { name }); }
    }
    events
}

fn attr<'a>(attrs: &'a [(String, String)], key: &str) -> &'a str {
    attrs.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v.as_str()).unwrap_or("")
}

fn parse_ooxml_color(attrs: &[(String, String)]) -> Option<String> {
    let rgb = attr(attrs, "rgb").trim().trim_start_matches('#').to_string();
    let hex = if rgb.len() == 8 { &rgb[2..] } else if rgb.len() == 6 { rgb.as_str() } else { return None; };
    if !hex.bytes().all(|b| b.is_ascii_hexdigit()) { return None; }
    Some(format!("#{}", hex.to_ascii_uppercase()))
}

fn has_theme_color(attrs: &[(String, String)]) -> bool {
    !attr(attrs, "theme").is_empty() || !attr(attrs, "indexed").is_empty()
}

fn parse_bool_attr(s: &str) -> bool {
    matches!(s.trim().to_ascii_lowercase().as_str(), "1" | "true" | "on")
}

/// Reverse-map OOXML border style to the finite `(border_style, border_width_pt)` pair.
fn ooxml_border_style(style: &str) -> Option<(&'static str, f32)> {
    match style {
        "hair" => Some(("solid", 0.5)),
        "thin" => Some(("solid", 0.75)),
        "medium" => Some(("solid", 1.5)),
        "thick" => Some(("solid", 2.5)),
        "dashed" => Some(("dashed", 0.75)),
        "mediumDashed" => Some(("dashed", 1.5)),
        "dotted" | "dashDotDot" => Some(("dotted", 0.75)),
        _ => None,
    }
}

fn ooxml_numfmt(id: u32, code: &str) -> Option<String> {
    if !code.is_empty() && code.len() <= 255 { return Some(code.to_string()); }
    let builtin = match id {
        0 => "General", 1 => "0", 2 => "0.00", 3 => "#,##0", 4 => "#,##0.00",
        9 => "0%", 10 => "0.00%", 11 => "0.00E+00", 12 => "# ?/?", 13 => "# ??/??",
        14 => "yyyy-mm-dd", 15 => "d-mmm-yy", 16 => "d-mmm", 17 => "mmm-yy",
        22 => "yyyy-mm-dd h:mm", 37 => "#,##0 ;(#,##0)", 38 => "#,##0 ;[Red](#,##0)",
        39 => "#,##0.00;(#,##0.00)", 40 => "#,##0.00;[Red](#,##0.00)",
        45 => "mm:ss", 46 => "[h]:mm:ss", 47 => "mmss.0", 48 => "##0.0E+0", 49 => "@",
        _ => return None,
    };
    Some(builtin.to_string())
}

#[derive(Debug, Clone, Default)]
struct XmlFont {
    name: String,
    size: f32,
    bold: bool,
    italic: bool,
    underline: bool,
    color: String,
}

#[derive(Debug, Clone, Default)]
struct StyleTables {
    cellxfs: Vec<CellStyle>,
    flags: [bool; 5],
}

fn parse_styles_xml(xml: &str) -> StyleTables {
    let mut flags = [false; 5];
    let mut numfmts: HashMap<u32, String> = HashMap::new();
    let mut fonts: Vec<XmlFont> = Vec::new();
    let mut fills: Vec<String> = Vec::new();
    let mut borders: Vec<(String, String)> = Vec::new();
    let mut cellxfs: Vec<CellStyle> = Vec::new();
    let mut stack: Vec<String> = Vec::new();
    let mut cur_font: Option<XmlFont> = None;
    let mut cur_fill: Option<String> = None;
    let mut cur_border: Option<(String, String)> = None;
    let mut cur_xf: Option<CellStyle> = None;
    let mut cur_border_side: Option<(String, String)> = None;

    for ev in scan_xml(xml) {
        match ev {
            XmlEvent::Open { name, attrs } => {
                let parent = stack.last().cloned().unwrap_or_default();
                match name.as_str() {
                    "numFmt" if parent == "numFmts" => {
                        if let Ok(id) = attr(&attrs, "numFmtId").parse::<u32>() {
                            let code = attr(&attrs, "formatCode");
                            if !code.is_empty() && code.len() <= 255 { numfmts.insert(id, code.to_string()); }
                        }
                    }
                    "font" if parent == "fonts" => cur_font = Some(XmlFont::default()),
                    "name" | "sz" | "b" | "i" | "u" | "color" if cur_font.is_some() && parent == "font" => {
                        if let Some(f) = cur_font.as_mut() {
                            match name.as_str() {
                                "name" => {
                                    let v = attr(&attrs, "val");
                                    if !v.is_empty() && v.len() <= 255 { f.name = v.to_string(); }
                                }
                                "sz" => {
                                    if let Ok(v) = attr(&attrs, "val").parse::<f32>() {
                                        if (8.0..=36.0).contains(&v) { f.size = v; }
                                    }
                                }
                                "b" => f.bold = attr(&attrs, "val").is_empty() || parse_bool_attr(attr(&attrs, "val")),
                                "i" => f.italic = attr(&attrs, "val").is_empty() || parse_bool_attr(attr(&attrs, "val")),
                                "u" => {
                                    let v = attr(&attrs, "val");
                                    f.underline = v.is_empty() || (!v.eq_ignore_ascii_case("none") && v != "0");
                                }
                                "color" => {
                                    if let Some(c) = parse_ooxml_color(&attrs) { f.color = c; }
                                    else if has_theme_color(&attrs) && fonts.len() > 0 { flags[4] = true; }
                                }
                                _ => {}
                            }
                        }
                    }
                    "fill" if parent == "fills" => cur_fill = None,
                    "fgColor" if stack.iter().any(|x| x == "fill") && parent == "patternFill" => {
                        let pt = attr(&attrs, "patternType");
                        if pt.is_empty() || pt == "solid" {
                            if let Some(c) = parse_ooxml_color(&attrs) { cur_fill = Some(c); }
                            else if has_theme_color(&attrs) { flags[4] = true; }
                        }
                    }
                    "border" if parent == "borders" => cur_border = None,
                    "left" | "right" | "top" | "bottom" if parent == "border" => {
                        cur_border_side = Some((attr(&attrs, "style").to_string(), String::new()));
                    }
                    "color" if stack.iter().any(|x| x == "border") => {
                        if let Some(c) = parse_ooxml_color(&attrs) {
                            if let Some(side) = cur_border_side.as_mut() { side.1 = c; }
                        } else if has_theme_color(&attrs) {
                            flags[4] = true;
                        }
                    }
                    "xf" if parent == "cellXfs" => {
                        let mut st = CellStyle::default();
                        let fid = attr(&attrs, "fontId").parse::<usize>().unwrap_or(0);
                        if let Some(f) = fonts.get(fid) {
                            st.font = f.name.clone();
                            st.font_size = f.size;
                            st.bold = f.bold;
                            st.italic = f.italic;
                            st.underline = f.underline;
                            st.color = f.color.clone();
                        }
                        let fill_id = attr(&attrs, "fillId").parse::<usize>().unwrap_or(0);
                        st.bg = fills.get(fill_id).cloned().unwrap_or_default();
                        let bid = attr(&attrs, "borderId").parse::<usize>().unwrap_or(0);
                        if let Some((style, color)) = borders.get(bid) {
                            if let Some((bs, bw)) = ooxml_border_style(style) {
                                st.border_style = bs.to_string();
                                st.border_width = bw;
                                st.borders = [true; 4];
                                st.border_color = color.clone();
                            }
                        }
                        let nfid = attr(&attrs, "numFmtId").parse::<u32>().unwrap_or(0);
                        let custom = numfmts.get(&nfid).cloned().unwrap_or_default();
                        if let Some(fmt) = ooxml_numfmt(nfid, &custom) { st.numfmt = fmt; }
                        cur_xf = Some(st);
                    }
                    "alignment" if parent == "xf" => {
                        if let Some(st) = cur_xf.as_mut() {
                            match attr(&attrs, "horizontal") {
                                "left" | "center" | "right" | "fill" | "justify" => st.align = attr(&attrs, "horizontal").to_string(),
                                "centerContinuous" => st.align = "center".to_string(),
                                _ => {}
                            }
                            match attr(&attrs, "vertical") {
                                "top" => st.valign = "top".to_string(),
                                "center" => st.valign = "middle".to_string(),
                                "bottom" => st.valign = "bottom".to_string(),
                                _ => {}
                            }
                            st.wrap = parse_bool_attr(attr(&attrs, "wrapText"));
                            if let Ok(rot) = attr(&attrs, "textRotation").parse::<i32>() {
                                if rot == 255 { st.vertical_text = true; }
                                else if rot > 90 && rot <= 135 { st.text_rotation = -(rot - 90); }
                                else if rot == -45 || (0..=180).contains(&rot) { st.text_rotation = rot; }
                            }
                        }
                    }
                    "iconSet" => flags[2] = true,
                    "sheetProtection" => {
                        if !attr(&attrs, "password").is_empty() || !attr(&attrs, "algorithmName").is_empty() {
                            flags[3] = true;
                        }
                    }
                    _ => {}
                }
                stack.push(name);
            }
            XmlEvent::Close { name } => {
                match name.as_str() {
                    "font" if stack.last().map(|x| x == "font").unwrap_or(false) => {
                        if let Some(f) = cur_font.take() { fonts.push(f); }
                    }
                    "fill" if stack.last().map(|x| x == "fill").unwrap_or(false) => {
                        fills.push(cur_fill.take().unwrap_or_default());
                    }
                    "border" if stack.last().map(|x| x == "border").unwrap_or(false) => {
                        let side = cur_border_side.take().unwrap_or_default();
                        let chosen = cur_border.take().unwrap_or(side);
                        borders.push(chosen);
                    }
                    "xf" if stack.last().map(|x| x == "xf").unwrap_or(false) => {
                        if let Some(st) = cur_xf.take() { cellxfs.push(st); }
                    }
                    _ => {}
                }
                stack.pop();
            }
        }
    }
    StyleTables { cellxfs, flags }
}

#[derive(Debug, Clone)]
struct SheetRowXml {
    excel_row: usize,
    ht: Option<f64>,
    cells: Vec<(usize, usize, bool)>, // (1-based col, xf index, has value)
}

fn col_ref_to_num(ref_text: &str) -> Option<usize> {
    let mut n = 0usize;
    for ch in ref_text.chars().take_while(|c| c.is_ascii_alphabetic()) {
        n = n * 26 + (ch.to_ascii_uppercase() as usize - 'A' as usize + 1);
    }
    if n > 0 { Some(n) } else { None }
}

fn parse_cell_ref(ref_text: &str) -> Option<(usize, usize)> {
    let digits = ref_text.find(|c: char| c.is_ascii_digit())?;
    let col = col_ref_to_num(&ref_text[..digits])?;
    let row = ref_text[digits..].parse::<usize>().ok()?;
    Some((row, col))
}

fn parse_sheet_xml(xml: &str, table: &RawTable, tables: &StyleTables) -> XlsxStyleSheet {
    let nrows = table.rows.len();
    let ncols = table.headers.len();
    let mut out = XlsxStyleSheet {
        sheet: table.sheet.clone(),
        styles: vec![vec![CellStyle::default(); ncols]; nrows],
        merges: Vec::new(),
        col_widths: vec![0.0; ncols],
        row_heights: vec![0.0; nrows],
        unsupported: Vec::new(),
    };
    let mut stack: Vec<String> = Vec::new();
    let mut all_rows: Vec<SheetRowXml> = Vec::new();
    let mut cur_row: Option<SheetRowXml> = None;
    let mut cur_cell_col: Option<usize> = None;
    let mut cur_cell_xf: usize = 0;
    let mut cur_cell_val: bool = false;
    let mut next_auto_row = 1usize;

    for ev in scan_xml(xml) {
        match ev {
            XmlEvent::Open { name, attrs } => {
                let parent = stack.last().cloned().unwrap_or_default();
                match name.as_str() {
                    "iconSet" => out.unsupported.push("cf_icon_set".into()),
                    "sheetProtection" if !attr(&attrs, "password").is_empty() || !attr(&attrs, "algorithmName").is_empty() => {
                        out.unsupported.push("protect_password".into());
                    }
                    "col" if parent == "cols" => {
                        let min = attr(&attrs, "min").parse::<usize>().unwrap_or(1);
                        let max = attr(&attrs, "max").parse::<usize>().unwrap_or(min).min(ncols);
                        if let Ok(w) = attr(&attrs, "width").parse::<f64>() {
                            if w > 0.0 && w.is_finite() {
                                let px = (w * crate::export::PX_PER_CHAR_WIDTH).clamp(48.0, 480.0);
                                for c in min..=max {
                                    if c >= 1 && c <= ncols { out.col_widths[c - 1] = px; }
                                }
                            }
                        }
                    }
                    "row" if parent == "sheetData" => {
                        let r = attr(&attrs, "r").parse::<usize>().unwrap_or(next_auto_row);
                        next_auto_row = r + 1;
                        let ht = attr(&attrs, "ht").parse::<f64>().ok().filter(|h| *h > 0.0 && h.is_finite());
                        cur_row = Some(SheetRowXml { excel_row: r, ht, cells: Vec::new() });
                    }
                    "c" if parent == "row" => {
                        let auto_col = cur_row.as_ref().map(|r| r.cells.len() + 1).unwrap_or(1);
                        let col = parse_cell_ref(attr(&attrs, "r")).map(|(_, c)| c).unwrap_or(auto_col);
                        cur_cell_col = Some(col);
                        cur_cell_xf = attr(&attrs, "s").parse::<usize>().unwrap_or(0);
                        cur_cell_val = false;
                    }
                    "v" | "f" | "is" | "t" if stack.iter().any(|x| x == "c") => cur_cell_val = true,
                    "mergeCell" if parent == "mergeCells" => {
                        let mut parts = attr(&attrs, "ref").split(':');
                        let a = parts.next().and_then(parse_cell_ref);
                        let b = parts.next().and_then(parse_cell_ref).or(a);
                        if let (Some((r0, c0)), Some((r1, c1))) = (a, b) {
                            let header_offset = if table.headers.is_empty() { 0 } else { 1 };
                            if r0 > header_offset && r1 >= r0 && c0 >= 1 && c1 >= c0 && c1 <= ncols {
                                out.merges.push([r0 - header_offset - 1, c0 - 1, r1 - header_offset - 1, c1 - 1]);
                            }
                        }
                    }
                    _ => {}
                }
                stack.push(name);
            }
            XmlEvent::Close { name } => {
                match name.as_str() {
                    "c" if stack.last().map(|x| x == "c").unwrap_or(false) => {
                        if let (Some(row), Some(col)) = (cur_row.as_mut(), cur_cell_col.take()) {
                            row.cells.push((col, cur_cell_xf, cur_cell_val));
                        }
                        cur_cell_val = false;
                    }
                    "row" if stack.last().map(|x| x == "row").unwrap_or(false) => {
                        if let Some(row) = cur_row.take() { all_rows.push(row); }
                    }
                    _ => {}
                }
                stack.pop();
            }
        }
    }

    // `read_xlsx` drops row 1 (headers) and skips all-empty data rows; mirror that mapping.
    if let Some((first, rest)) = all_rows.split_first() {
        let header_row = first.excel_row;
        let mut data_idx = 0usize;
        for row in rest {
            if row.excel_row <= header_row { continue; }
            let nonempty = row.cells.iter().any(|&(_, _, has)| has);
            if !nonempty { continue; }
            if let Some(&px_ht) = row.ht.as_ref() {
                if data_idx < nrows {
                    out.row_heights[data_idx] = (px_ht / crate::export::PT_PER_PX).clamp(24.0, 160.0);
                }
            }
            for &(col, xf, _) in &row.cells {
                if col >= 1 && col <= ncols && data_idx < nrows {
                    if let Some(st) = tables.cellxfs.get(xf) {
                        out.styles[data_idx][col - 1] = st.clone();
                    }
                }
            }
            data_idx += 1;
        }
    }
    let flags = tables.flags;
    for (i, label) in UNSUPPORTED_KEYS.iter().enumerate() {
        if flags[i] && !out.unsupported.iter().any(|x| x == *label) {
            out.unsupported.push((*label).to_string());
        }
    }
    out
}

/// Read a ZIP member (capped at 24 MiB) as UTF-8 text; errors degrade gracefully.
fn zip_entry_text<R: std::io::Read + std::io::Seek>(zip: &mut zip::ZipArchive<R>, name: &str) -> Option<String> {
    use std::io::Read;
    let mut entry = zip.by_name(name).ok()?;
    let mut buf = Vec::new();
    entry.take(24 * 1024 * 1024).read_to_end(&mut buf).ok()?;
    String::from_utf8(buf).ok()
}

fn sidecar_sheet_map(path: &Path) -> AppResult<HashMap<String, String>> {
    use zip::ZipArchive;
    let file = std::fs::File::open(path).map_err(|e| AppError::io(e.to_string()))?;
    let mut archive = ZipArchive::new(file).map_err(|e| AppError::io(e.to_string()))?;
    let mut rels: HashMap<String, String> = HashMap::new();
    if let Some(xml) = zip_entry_text(&mut archive, "xl/_rels/workbook.xml.rels") {
        for ev in scan_xml(&xml) {
            if let XmlEvent::Open { name, attrs } = ev {
                if name == "Relationship" {
                    let id = attr(&attrs, "Id").to_string();
                    let mut target = attr(&attrs, "Target").to_string();
                    if target.starts_with('/') { target = target.trim_start_matches('/').to_string(); }
                    else if !target.starts_with("xl/") { target = format!("xl/{}", target); }
                    if !id.is_empty() { rels.insert(id, target); }
                }
            }
        }
    }
    let mut map = HashMap::new();
    if let Some(xml) = zip_entry_text(&mut archive, "xl/workbook.xml") {
        for ev in scan_xml(&xml) {
            if let XmlEvent::Open { name, attrs } = ev {
                if name == "sheet" {
                    let sheet = attr(&attrs, "name").to_string();
                    let rid = attr(&attrs, "id").to_string();
                    if !sheet.is_empty() {
                        if let Some(target) = rels.get(&rid) { map.insert(sheet, target.clone()); }
                    }
                }
            }
        }
    }
    Ok(map)
}

fn read_xlsx_style_sidecar(path: &Path, tables: &[RawTable]) -> AppResult<Vec<XlsxStyleSheet>> {
    use zip::ZipArchive;
    let file = std::fs::File::open(path).map_err(|e| AppError::io(e.to_string()))?;
    let mut archive = ZipArchive::new(file).map_err(|e| AppError::io(e.to_string()))?;
    let mut flags = [false; 5];
    for i in 0..archive.len() {
        if let Ok(entry) = archive.by_index(i) {
            let n = entry.name();
            if n.contains("vbaProject.bin") { flags[0] = true; }
            if n.starts_with("xl/pivotCache/") || n.starts_with("xl/pivotTables/") { flags[1] = true; }
        }
    }
    let styles_xml = zip_entry_text(&mut archive, "xl/styles.xml").unwrap_or_default();
    let style_tables = if styles_xml.is_empty() { StyleTables::default() } else { parse_styles_xml(&styles_xml) };
    for i in 0..5 { flags[i] |= style_tables.flags[i]; }
    let sheet_map = sidecar_sheet_map(path).unwrap_or_default();
    let mut out = Vec::with_capacity(tables.len());
    for (idx, t) in tables.iter().enumerate() {
        let mut sc = XlsxStyleSheet {
            sheet: t.sheet.clone(),
            styles: vec![vec![CellStyle::default(); t.headers.len()]; t.rows.len()],
            col_widths: vec![0.0; t.headers.len()],
            row_heights: vec![0.0; t.rows.len()],
            unsupported: Vec::new(),
            merges: Vec::new(),
        };
        let member = sheet_map.get(&t.sheet).cloned()
            .or_else(|| Some(format!("xl/worksheets/sheet{}.xml", idx + 1)))
            .unwrap_or_default();
        if let Some(xml) = zip_entry_text(&mut archive, &member) {
            sc = parse_sheet_xml(&xml, t, &style_tables);
        }
        for (i, label) in UNSUPPORTED_KEYS.iter().enumerate() {
            if flags[i] && !sc.unsupported.iter().any(|x| x == *label) {
                sc.unsupported.push((*label).to_string());
            }
        }
        out.push(sc);
    }
    Ok(out)
}

/// V6.4 E1: value chain (`read_xlsx`) stays untouched; the style sidecar is scanned
/// independently and degrades to empty styles on any XML/ZIP failure.
pub fn read_xlsx_styled(path: &Path) -> AppResult<(Vec<RawTable>, Vec<XlsxStyleSheet>)> {
    let tables = read_xlsx(path)?;
    let sidecars = read_xlsx_style_sidecar(path, &tables).unwrap_or_default();
    Ok((tables, sidecars))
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
    PENDING_XLSX_STYLES.with(|slot| slot.borrow_mut().clear());
    match ext.as_str() {
        "csv" | "tsv" | "txt" => Ok(vec![read_csv(path, &file_name)?]),
        "xlsx" | "xlsm" | "xlsb" => {
            let (tables, sidecars) = read_xlsx_styled(path)?;
            let unsupported: Vec<String> = sidecars.iter()
                .flat_map(|s| s.unsupported.iter().cloned())
                .collect::<std::collections::BTreeSet<_>>()
                .into_iter().collect();
            if !unsupported.is_empty() {
                warnings.push(format!("部分 XLSX 样式不支持往返：{}", unsupported.join(", ")));
            }
            PENDING_XLSX_STYLES.with(|slot| *slot.borrow_mut() = sidecars);
            Ok(tables)
        }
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
