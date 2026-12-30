//! Result editor sheet: A1-style grid, formula subset (9 functions), error propagation,
//! dependency recalculation, undo/redo.

use crate::error::{AppError, AppResult};
use crate::model::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CellKind {
    Blank,
    Num,
    Text,
    Formula,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CellErr {
    Div0,
    Value,
    Ref,
    Name,
    Circ,
}

impl CellErr {
    pub fn text(&self) -> &'static str {
        match self {
            CellErr::Div0 => "#DIV/0!",
            CellErr::Value => "#VALUE!",
            CellErr::Ref => "#REF!",
            CellErr::Name => "#NAME?",
            CellErr::Circ => "#CIRC!",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Cell {
    pub raw: String,
    pub display: String,
    pub value: f64,
    pub err: Option<CellErr>,
    pub kind: CellKind,
}

impl Default for Cell {
    fn default() -> Self {
        Self { raw: String::new(), display: String::new(), value: f64::NAN, err: None, kind: CellKind::Blank }
    }
}

#[derive(Debug, Clone, Default)]
pub struct Snapshot {
    pub cols: Vec<String>,
    pub rows: usize,
    pub cells: Vec<Vec<Cell>>,
    pub marks: Vec<Vec<u8>>,
    pub raws: Vec<Vec<Option<String>>>,
    pub styles: Vec<Vec<CellStyle>>,
    pub merges: Vec<[usize; 4]>,
    pub n_edits: usize,
    pub freeze: EditorFreeze,
    pub cf_rules: Vec<CfRule>,
    pub validations: Vec<ValidationRule>,
    pub comments: HashMap<(usize, usize), String>,
    pub links: HashMap<(usize, usize), CellLink>,
    /// V5.3 M5: explicit column widths / row heights for undo/redo.
    pub col_widths: HashMap<usize, f64>,
    pub row_heights: HashMap<usize, f64>,
    /// V6.0 E6 / E7: protection state, sparklines and chart anchors restored on undo/redo.
    pub protected: bool,
    /// V6.2 E1: password checksum / allow mask / undo-transition flag restored on undo/redo.
    pub protect_hash: String,
    pub protect_allow: u32,
    pub protect_transition_undo: bool,
    pub sparklines: Vec<SheetSpark>,
    pub charts: Vec<SheetChart>,
    /// V6.1 E1 / E2: hidden dimensions and table-style bands restored on undo/redo.
    pub hidden: HiddenDims,
    pub table_formats: Vec<TableFormat>,
    /// V6.3 E2: slicer cards restored on undo/redo.
    pub slicers: Vec<SlicerSpec>,
}

/// V6.3 E1: session-only undo record. `before`/`after` are skipped by serde so `Hist`
/// never leaks full snapshots into `.stproj`; only the history description is serializable.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Hist {
    #[serde(skip)]
    pub before: Snapshot,
    #[serde(skip)]
    pub after: Snapshot,
    /// i18n key such as `xl.hist_set`; empty falls back to `xl.hist_generic`.
    #[serde(default)]
    pub label: String,
    /// One of the 82 `WPS_ICONS` keys; empty falls back to `"settings"`.
    #[serde(default)]
    pub icon: String,
}

impl Hist {
    /// Build a labelled history record (used by `finish_core` and `tag_history`).
    pub fn tagged(before: Snapshot, after: Snapshot, label: &str, icon: &str) -> Self {
        Self { before, after, label: label.to_string(), icon: icon.to_string() }
    }
}

#[derive(Debug, Clone)]
pub struct SheetModel {
    pub cols: Vec<String>,
    pub rows: usize,
    pub cells: Vec<Vec<Cell>>,
    pub marks: Vec<Vec<u8>>,
    pub raws: Vec<Vec<Option<String>>>,
    pub styles: Vec<Vec<CellStyle>>,
    pub merges: Vec<[usize; 4]>,
    pub undo: Vec<Hist>,
    pub redo: Vec<Hist>,
    pub n_edits: usize,
    pub source: String,
    pub freeze: EditorFreeze,
    pub cf_rules: Vec<CfRule>,
    pub validations: Vec<ValidationRule>,
    /// V5.2 M5: cell comments (0-based coordinates).
    pub comments: HashMap<(usize, usize), String>,
    /// V5.2 M5: cell hyperlinks (0-based coordinates).
    pub links: HashMap<(usize, usize), CellLink>,
    /// V5.3 M4: workbook-level defined names synced from `AppInner` for formula evaluation.
    pub defined_names: Vec<DefinedName>,
    /// V5.3 M5: explicit column widths (0-based col → px).
    pub col_widths: HashMap<usize, f64>,
    /// V5.3 M5: explicit row heights (0-based row → px).
    pub row_heights: HashMap<usize, f64>,
    /// V5.4 M5: persisted pivot configuration for this sheet (`None` = no pivot).
    pub pivot: Option<Value>,
    /// V5.4 M6: floating in-sheet chart objects.
    pub charts: Vec<SheetChart>,
    /// V6.0 E6: sheet protection state (protected sheets are read-only).
    pub protected: bool,
    /// V6.2 E1: FNV-1a 32-bit hex checksum of the protection password (`""` = no password).
    pub protect_hash: String,
    /// V6.2 E1: allowed operations bitmask (default `PROTECT_ALLOW_DEFAULT` = `0b0011`).
    pub protect_allow: u32,
    /// V6.2 E1 (D-62-04): session-only flag, true while a protected-with-allow transition
    /// can be undone in one step; never written to `.stproj`.
    pub protect_transition_undo: bool,
    /// V6.0 E7: inline in-cell sparklines (≤ 200 per sheet).
    pub sparklines: Vec<SheetSpark>,
    /// V6.1 E1: hidden rows / columns (1-based indices).
    pub hidden: HiddenDims,
    /// V6.1 E2: table-style bands (0-based inclusive rects).
    pub table_formats: Vec<TableFormat>,
    /// V6.3 E2: slicer cards bound to columns (session + `.stproj`, in undo/redo).
    pub slicers: Vec<SlicerSpec>,
}

const MAX_UNDO: usize = 200;

/// V5.2 M5: encode 0-based internal coordinates as `"r:c"` (1-based) for the frontend.
fn rc_key(r: usize, c: usize) -> String {
    format!("{}:{}", r + 1, c + 1)
}

fn map_keys<T: Clone>(m: &HashMap<(usize, usize), T>) -> HashMap<String, T> {
    m.iter().map(|(&(r, c), v)| (rc_key(r, c), v.clone())).collect()
}

/// Remap 0-based `(r,c)` keys after row/column insertion or deletion.
fn remap_keys<T>(m: &mut HashMap<(usize, usize), T>, axis: usize, at: usize, delta: isize) {
    let old = std::mem::take(m);
    for ((r, c), v) in old {
        let pos = if axis == 0 { r } else { c };
        let new_pos = if delta > 0 {
            if pos >= at { pos + delta as usize } else { pos }
        } else if pos < at {
            pos
        } else if pos < at + (-delta as usize) {
            continue;
        } else {
            pos - (-delta as usize)
        };
        let (nr, nc) = if axis == 0 { (new_pos, c) } else { (r, new_pos) };
        m.insert((nr, nc), v);
    }
}

/// V6.0 D-14: map one 0-based coordinate after insertion (`delta > 0`) or deletion
/// (`delta < 0`) at `at`. `None` means the coordinate was deleted.
fn remap_pos(pos: usize, at: usize, delta: isize) -> Option<usize> {
    if delta >= 0 {
        Some(if pos >= at { pos + delta as usize } else { pos })
    } else {
        let n = (-delta) as usize;
        if pos < at { Some(pos) }
        else if pos < at + n { None }
        else { Some(pos - n) }
    }
}

/// V6.0 D-14: map a 0-based inclusive span after insertion/deletion on one axis.
/// `None` means the entire span was deleted; an insertion inside the span expands it.
fn remap_range_span(start: usize, end: usize, at: usize, delta: isize) -> Option<(usize, usize)> {
    if delta >= 0 {
        let d = delta as usize;
        if start >= at { Some((start + d, end + d)) }
        else if end >= at { Some((start, end + d)) }
        else { Some((start, end)) }
    } else {
        let mut kept = (start..=end).filter_map(|p| remap_pos(p, at, delta));
        let first = kept.next()?;
        let last = kept.last().unwrap_or(first);
        Some((first, last))
    }
}

/// Add thousands separators to an already-formatted numeric string.
fn comma_group(s: &str) -> String {
    let neg = s.starts_with('-');
    let body = if neg { &s[1..] } else { s };
    let (int_part, dec_part) = match body.split_once('.') {
        Some((a, b)) => (a, Some(b)),
        None => (body, None),
    };
    let mut out = String::new();
    let n = int_part.len();
    for (i, ch) in int_part.chars().enumerate() {
        if i > 0 && (n - i) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    if let Some(d) = dec_part {
        out.push('.');
        out.push_str(d);
    }
    if neg { format!("-{}", out) } else { out }
}

/// Normalise an exponent produced by Rust's `{:E}` (`1.23E4`) to `E+04` form.
fn normalize_exp(s: &str) -> String {
    if let Some(pos) = s.find('E') {
        let mant = &s[..pos];
        let exp = &s[pos + 1..];
        let (sign, digits) = if let Some(d) = exp.strip_prefix('-') {
            ("-", d)
        } else if let Some(d) = exp.strip_prefix('+') {
            ("+", d)
        } else {
            ("+", exp)
        };
        let digits = if digits.len() < 2 { format!("0{}", digits) } else { digits.to_string() };
        format!("{}E{}{}", mant, sign, digits)
    } else {
        s.to_string()
    }
}

/// Excel serial date (`1899-12-30` epoch) → ISO date / datetime text.
fn excel_date_fmt(v: f64, fmt: &str) -> Option<String> {
    use chrono::{Datelike, Duration, NaiveDate};
    if !v.is_finite() || v < 0.0 || v > 2_958_465.0 {
        return Some("####".to_string());
    }
    let base = NaiveDate::from_ymd_opt(1899, 12, 30)?;
    let days = v.floor() as i64;
    let date = base.checked_add_signed(Duration::days(days))?;
    if fmt == "yyyy-mm-dd" {
        Some(format!("{:04}-{:02}-{:02}", date.year(), date.month(), date.day()))
    } else {
        // `yyyy-mm-dd hh:mm` — fractional part of the serial is the time of day.
        let frac = v - v.floor();
        let mins = (frac * 1440.0).round() as i64;
        let (hh, mm) = (mins / 60, mins % 60);
        Some(format!("{:04}-{:02}-{:02} {:02}:{:02}", date.year(), date.month(), date.day(), hh, mm))
    }
}

/// Structurally validate a custom number-format string (independent of any value).
fn validate_numfmt(fmt: &str) -> bool {
    let f = fmt.trim();
    if f.is_empty() {
        return true;
    }
    if matches!(f,
        "0" | "int" | "0.0" | "0.00" | "0.000" | "0.0%" | "0.00%" |
        "#,##0" | "#,##0.00" | "sci" | "¥#,##0.00" | "$#,##0.00" |
        "0.00E+00" | "yyyy-mm-dd" | "yyyy-mm-dd hh:mm")
    {
        return true;
    }
    let mut core = String::new();
    let mut in_quote = false;
    for ch in f.chars() {
        if ch == '"' {
            in_quote = !in_quote;
            continue;
        }
        if !in_quote {
            core.push(ch);
        }
    }
    if in_quote {
        return false; // unterminated quote
    }
    if core.chars().any(|c| !matches!(c, '0' | '#' | '.' | ',' | '%' | '¥' | '$' | 'E' | '+' | '-' | ' ')) {
        return false;
    }
    // Once a '#' appears after the decimal point, a later '0' is illegal (e.g. `0.##0`).
    if let Some((_, dec)) = core.split_once('.') {
        let mut seen_hash = false;
        for c in dec.chars() {
            if c == '#' {
                seen_hash = true;
            }
            if c == '0' && seen_hash {
                return false;
            }
        }
    }
    core.chars().any(|c| c == '0' || c == '#')
}

/// Apply a simple custom number pattern. Quoted text is a literal suffix; supports
/// currency prefixes, thousands separators, percent, scientific and fixed precision.
fn custom_pattern(v: f64, fmt: &str) -> Option<String> {
    if !validate_numfmt(fmt) {
        return None;
    }
    let mut quoted = String::new();
    let mut core = String::new();
    let mut in_quote = false;
    for ch in fmt.chars() {
        if ch == '"' {
            in_quote = !in_quote;
            continue;
        }
        if in_quote {
            quoted.push(ch);
        } else {
            core.push(ch);
        }
    }
    let core = core.trim();
    let prefix = if core.starts_with('¥') { "¥" } else if core.starts_with('$') { "$" } else { "" };
    let pct = core.contains('%');
    let sci = core.contains('E');
    let use_comma = core.contains(',');
    let skel = core.replace(['¥', '$', ',', '%', ' '], "");
    let precision = if let Some((_, dec)) = skel.split_once('.') {
        dec.chars().filter(|c| *c == '0' || *c == '#').count()
    } else {
        0
    };
    let scaled = if pct { v * 100.0 } else { v };
    let num = if sci {
        normalize_exp(&format!("{:.*E}", precision, scaled))
    } else {
        let raw = format!("{:.*}", precision, scaled);
        if use_comma { comma_group(&raw) } else { raw }
    };
    Some(format!("{}{}{}{}", prefix, num, if pct { "%" } else { "" }, quoted))
}

fn fmt_numfmt(v: f64, fmt: &str) -> Option<String> {
    if !v.is_finite() {
        return None;
    }
    Some(match fmt {
        // V3.6 common formats — behaviour unchanged.
        "0" | "int" => format!("{:.0}", v),
        "0.0" => format!("{:.1}", v),
        "0.00" => format!("{:.2}", v),
        "0.000" => format!("{:.3}", v),
        "0.0%" => format!("{:.1}%", v * 100.0),
        "0.00%" => format!("{:.2}%", v * 100.0),
        "#,##0" => comma_group(&format!("{:.0}", v)),
        "#,##0.00" => comma_group(&format!("{:.2}", v)),
        "sci" => format!("{:.3e}", v),
        // V3.8 additions.
        "¥#,##0.00" | "$#,##0.00" => {
            let cur = fmt.chars().next().unwrap_or('¥');
            let sign = if v < 0.0 { "-" } else { "" };
            format!("{}{}{}", sign, cur, comma_group(&format!("{:.2}", v.abs())))
        }
        "0.00E+00" => normalize_exp(&format!("{:.*E}", 2, v)),
        "yyyy-mm-dd" | "yyyy-mm-dd hh:mm" => return excel_date_fmt(v, fmt),
        _ => return custom_pattern(v, fmt),
    })
}

fn disp_of(cell: &Cell, st: &CellStyle) -> String {
    if cell.err.is_some() {
        return cell.display.clone();
    }
    if !st.numfmt.is_empty() && cell.value.is_finite() && matches!(cell.kind, CellKind::Num | CellKind::Formula) {
        if let Some(s) = fmt_numfmt(cell.value, &st.numfmt) {
            return s;
        }
    }
    cell.display.clone()
}

impl SheetModel {
    pub fn from_result(rows: &[ResultRowView], cols: Vec<String>) -> Self {
        let n_rows = rows.len().max(1);
        let n_cols = cols.len();
        let mut cells = vec![vec![Cell::default(); n_cols]; n_rows];
        for (i, rr) in rows.iter().enumerate() {
            if n_cols > 0 {
                cells[i][0] = Cell { raw: rr.variable.clone(), display: rr.variable.clone(), value: f64::NAN, err: None, kind: CellKind::Text };
            }
            if n_cols > 1 {
                cells[i][1] = Cell { raw: rr.label.clone(), display: rr.label.clone(), value: f64::NAN, err: None, kind: CellKind::Text };
            }
            if n_cols > 2 {
                let val = rr.value.unwrap_or(f64::NAN);
                cells[i][2] = Cell {
                    raw: rr.display.clone(),
                    display: rr.display.clone(),
                    value: val,
                    err: None,
                    kind: if rr.display == "—" { CellKind::Text } else { CellKind::Num },
                };
            }
        }
        SheetModel {
            cols,
            rows: n_rows,
            cells,
            marks: vec![vec![0u8; n_cols]; n_rows],
            raws: vec![vec![None; n_cols]; n_rows],
            styles: vec![vec![CellStyle::default(); n_cols]; n_rows],
            merges: Vec::new(),
            undo: Vec::new(),
            redo: Vec::new(),
            n_edits: 0,
            source: "result".into(),
            freeze: EditorFreeze::default(),
            cf_rules: Vec::new(),
            validations: Vec::new(),
            comments: HashMap::new(),
            links: HashMap::new(),
            defined_names: Vec::new(),
            col_widths: HashMap::new(),
            row_heights: HashMap::new(),
            pivot: None,
            charts: Vec::new(),
            protected: false,
            protect_hash: String::new(),
            protect_allow: PROTECT_ALLOW_DEFAULT,
            protect_transition_undo: false,
            sparklines: Vec::new(),
            hidden: HiddenDims::default(),
            table_formats: Vec::new(),
            slicers: Vec::new(),
        }
    }

    /// Build an editable sheet from a raw table (headers + text rows). Used by the
    /// raw-data editor in the data-configuration step.
    pub fn from_raw(cols: Vec<String>, rows: &[Vec<String>]) -> Self {
        let n_rows = rows.len().max(1);
        let n_cols = cols.len().max(1);
        let mut cols = cols;
        while cols.len() < n_cols {
            cols.push(format!("列{}", cols.len() + 1));
        }
        let mut cells = vec![vec![Cell::default(); n_cols]; n_rows];
        let mut marks = vec![vec![0u8; n_cols]; n_rows];
        let mut raws = vec![vec![None; n_cols]; n_rows];
        let mut m = SheetModel {
            cols,
            rows: n_rows,
            cells: vec![vec![Cell::default(); n_cols]; n_rows],
            marks: vec![vec![0u8; n_cols]; n_rows],
            raws: vec![vec![None; n_cols]; n_rows],
            styles: vec![vec![CellStyle::default(); n_cols]; n_rows],
            merges: Vec::new(),
            undo: Vec::new(),
            redo: Vec::new(),
            n_edits: 0,
            source: "raw".into(),
            freeze: EditorFreeze::default(),
            cf_rules: Vec::new(),
            validations: Vec::new(),
            comments: HashMap::new(),
            links: HashMap::new(),
            defined_names: Vec::new(),
            col_widths: HashMap::new(),
            row_heights: HashMap::new(),
            pivot: None,
            charts: Vec::new(),
            protected: false,
            protect_hash: String::new(),
            protect_allow: PROTECT_ALLOW_DEFAULT,
            protect_transition_undo: false,
            sparklines: Vec::new(),
            hidden: HiddenDims::default(),
            table_formats: Vec::new(),
            slicers: Vec::new(),
        };
        for (r, row) in rows.iter().enumerate() {
            for c in 0..n_cols {
                let txt = row.get(c).map(|s| s.as_str()).unwrap_or("");
                if txt.trim().is_empty() {
                    continue;
                }
                // Bad formula syntax is kept as plain text in raw tables (never fails to open).
                if m.assign_cell(r, c, txt, false).is_err() {
                    let t = txt.trim().to_string();
                    m.cells[r][c] = Cell { raw: t.clone(), display: t.clone(), value: f64::NAN, err: None, kind: CellKind::Text };
                    m.marks[r][c] = 1;
                    m.raws[r][c] = Some(t);
                }
            }
        }
        cells = m.cells.clone();
        marks = m.marks.clone();
        raws = m.raws.clone();
        m.cells = cells;
        m.marks = marks;
        m.raws = raws;
        m
    }

    /// Materialise the sheet as display-value rows (formulas are evaluated; numeric
    /// formats that are not set in the raw editor leave the original text intact).
    pub fn to_raw_rows(&self) -> Vec<Vec<String>> {
        let mut out = Vec::with_capacity(self.rows);
        for r in 0..self.rows {
            let mut row = Vec::with_capacity(self.n_cols());
            for c in 0..self.n_cols() {
                row.push(self.styled_display(r, c));
            }
            out.push(row);
        }
        out
    }

    /// Rename a column (undoable). Empty or duplicate names are rejected.
    pub fn rename_col_at(&mut self, c: usize, name: &str) -> EditorPatch {
        if c >= self.n_cols() {
            return self.patch_err(String::new(), "列超出范围".into(), 0);
        }
        let nm = name.trim();
        if nm.is_empty() {
            return self.patch_err(cell_name(0, c), "列名不能为空".into(), 0);
        }
        if nm.chars().count() > 60 {
            return self.patch_err(cell_name(0, c), "列名过长（最多 60 字）".into(), 0);
        }
        if self.cols.iter().enumerate().any(|(i, x)| i != c && x == nm) {
            return self.patch_err(cell_name(0, c), format!("列名重复：{}", nm), 0);
        }
        if self.cols[c] == nm {
            return self.patch_ok(cell_name(0, c), false);
        }
        let before = self.snapshot();
        self.cols[c] = nm.to_string();
        // Column names are not part of diff_changes; report the header cell as changed.
        let mut p = self.finish(before, cell_name(0, c), false);
        if !p.changed.iter().any(|ch| ch.r == 1 && ch.c == c + 1) {
            p.changed.push(EditorCellChange { r: 1, c: c + 1, display: nm.to_string(), mark: 0 });
        }
        p
    }

    pub fn n_cols(&self) -> usize {
        self.cols.len()
    }

    pub fn n_manual(&self) -> usize {
        self.marks.iter().flat_map(|r| r.iter()).filter(|m| **m == 1).count()
    }

    pub fn n_formula(&self) -> usize {
        self.marks.iter().flat_map(|r| r.iter()).filter(|m| **m == 2).count()
    }

    fn snapshot(&self) -> Snapshot {
        Snapshot {
            cols: self.cols.clone(),
            rows: self.rows,
            cells: self.cells.clone(),
            marks: self.marks.clone(),
            raws: self.raws.clone(),
            styles: self.styles.clone(),
            merges: self.merges.clone(),
            n_edits: self.n_edits,
            freeze: self.freeze,
            cf_rules: self.cf_rules.clone(),
            validations: self.validations.clone(),
            comments: self.comments.clone(),
            links: self.links.clone(),
            col_widths: self.col_widths.clone(),
            row_heights: self.row_heights.clone(),
            protected: self.protected,
            protect_hash: self.protect_hash.clone(),
            protect_allow: self.protect_allow,
            protect_transition_undo: self.protect_transition_undo,
            sparklines: self.sparklines.clone(),
            charts: self.charts.clone(),
            hidden: self.hidden.clone(),
            table_formats: self.table_formats.clone(),
            slicers: self.slicers.clone(),
        }
    }

    fn restore(&mut self, s: &Snapshot) {
        self.cols = s.cols.clone();
        self.rows = s.rows;
        self.cells = s.cells.clone();
        self.marks = s.marks.clone();
        self.raws = s.raws.clone();
        self.styles = s.styles.clone();
        self.merges = s.merges.clone();
        self.n_edits = s.n_edits;
        self.freeze = s.freeze;
        self.cf_rules = s.cf_rules.clone();
        self.validations = s.validations.clone();
        self.comments = s.comments.clone();
        self.links = s.links.clone();
        self.col_widths = s.col_widths.clone();
        self.row_heights = s.row_heights.clone();
        self.protected = s.protected;
        self.protect_hash = s.protect_hash.clone();
        self.protect_allow = s.protect_allow;
        self.protect_transition_undo = s.protect_transition_undo;
        self.sparklines = s.sparklines.clone();
        self.charts = s.charts.clone();
        self.hidden = s.hidden.clone();
        self.table_formats = s.table_formats.clone();
        self.slicers = s.slicers.clone();
    }

    pub fn meta(&self, col_w: Vec<f64>, row_h: f64) -> EditorMeta {
        let mut col_w = col_w;
        if col_w.is_empty() { col_w.push(96.0); }
        while col_w.len() < self.cols.len() {
            let last = *col_w.last().unwrap_or(&96.0);
            col_w.push(last);
        }
        col_w.truncate(self.cols.len());
        for (&c, &w) in &self.col_widths {
            if c < col_w.len() { col_w[c] = w; }
        }
        EditorMeta {
            cols: self.cols.clone(),
            row_count: self.rows,
            col_w,
            row_h,
            n_edits: self.n_edits,
            dirty: self.n_edits > 0 || self.n_manual() > 0 || self.n_formula() > 0,
            source: self.source.clone(),
            undo_depth: self.undo.len(),
            redo_depth: self.redo.len(),
            freeze: self.freeze,
            cf_rules: self.cf_rules.clone(),
            validations: self.validations.clone(),
            workbook: None,
            comments: map_keys(&self.comments),
            links: map_keys(&self.links),
            defined_names: self.defined_names.clone(),
            col_widths: self.col_widths.clone(),
            row_heights: self.row_heights.clone(),
            pivot: self.pivot.clone(),
            charts: self.charts.clone(),
            protected: self.protected,
            protect_hash: self.protect_hash.clone(),
            protect_allow: self.protect_allow,
            sparklines: self.sparklines.clone(),
            hidden: self.hidden.clone(),
            table_formats: self.table_formats.clone(),
            slicers: self.slicers.clone(),
        }
    }

    pub fn styled_display(&self, r: usize, c: usize) -> String {
        if r >= self.rows || c >= self.n_cols() {
            return String::new();
        }
        disp_of(&self.cells[r][c], &self.styles[r][c])
    }

    pub fn page(&self, offset: usize, limit: usize) -> EditorPage {
        let total = self.rows;
        let start = offset.min(total);
        let end = (start + limit.min(5000)).min(total);
        let mut rows = Vec::new();
        for r in start..end {
            rows.push(EditorRow {
                r: r + 1,
                cells: (0..self.n_cols()).map(|c| self.styled_display(r, c)).collect(),
                marks: self.marks[r].clone(),
                raws: self.raws[r].clone(),
                styles: self.styles[r].clone(),
            });
        }
        EditorPage {
            offset: start,
            total,
            rows,
            cols: self.cols.clone(),
            merges: self.merges.clone(),
            freeze: self.freeze,
            cf_rules: self.cf_rules.clone(),
            validations: self.validations.clone(),
            sheet: None,
            comments: map_keys(&self.comments),
            links: map_keys(&self.links),
            col_widths: self.col_widths.clone(),
            row_heights: self.row_heights.clone(),
            pivot: self.pivot.clone(),
            charts: self.charts.clone(),
            protected: self.protected,
            protect_hash: self.protect_hash.clone(),
            protect_allow: self.protect_allow,
            sparklines: self.sparklines.clone(),
            hidden: self.hidden.clone(),
            table_formats: self.table_formats.clone(),
            slicers: self.slicers.clone(),
        }
    }

    fn diff_changes(&self, old: &Snapshot, new: &Snapshot) -> Vec<EditorCellChange> {
        let mut out = Vec::new();
        let rows = old.rows.max(new.rows);
        let cols = old.cols.len().max(new.cols.len());
        for r in 0..rows {
            for c in 0..cols {
                let old_disp = if r < old.rows && c < old.cols.len() { disp_of(&old.cells[r][c], &old.styles[r][c]) } else { String::new() };
                let new_disp = if r < new.rows && c < new.cols.len() { disp_of(&new.cells[r][c], &new.styles[r][c]) } else { String::new() };
                let old_mark = if r < old.rows && c < old.cols.len() { old.marks[r][c] } else { 0 };
                let new_mark = if r < new.rows && c < new.cols.len() { new.marks[r][c] } else { 0 };
                let style_diff = if r < old.rows && c < old.cols.len() && r < new.rows && c < new.cols.len() {
                    old.styles[r][c] != new.styles[r][c]
                } else { false };
                let raw_diff = if r < old.rows && c < old.cols.len() && r < new.rows && c < new.cols.len() {
                    old.raws[r][c] != new.raws[r][c]
                } else { false };
                if old_disp != new_disp || old_mark != new_mark || style_diff || raw_diff {
                    out.push(EditorCellChange { r: r + 1, c: c + 1, display: new_disp, mark: new_mark });
                }
            }
        }
        out
    }

    /// Base success patch that always echoes the current `freeze` / `cf_rules` state.
    ///
    /// Every `EditorPatch` produced by the model must go through `patch_ok` / `patch_err` (or
    /// `finish`) so that no early return can silently drop freeze/CF state.
    fn patch_ok(&self, selection: String, cleared: bool) -> EditorPatch {
        EditorPatch {
            ok: true,
            error: None,
            changed: Vec::new(),
            n_edits: self.n_edits,
            undo_depth: self.undo.len(),
            redo_depth: self.redo.len(),
            selection,
            cleared,
            freeze: self.freeze,
            cf_rules: self.cf_rules.clone(),
            cf_removed: 0,
            validations: self.validations.clone(),
            validations_removed: 0,
            duplicates_removed: 0,
            sheet: None,
            comments: map_keys(&self.comments),
            links: map_keys(&self.links),
            defined_names: self.defined_names.clone(),
            col_widths: self.col_widths.clone(),
            row_heights: self.row_heights.clone(),
            charts: self.charts.clone(),
            protected: self.protected,
            protect_hash: self.protect_hash.clone(),
            protect_allow: self.protect_allow,
            sparklines: self.sparklines.clone(),
            hidden: self.hidden.clone(),
            table_formats: self.table_formats.clone(),
            slicers: self.slicers.clone(),
            history: Vec::new(),
        }
    }

    /// Base failure patch (same echo guarantees as `patch_ok`).
    fn patch_err(&self, selection: String, message: String, pos: usize) -> EditorPatch {
        EditorPatch {
            ok: false,
            error: Some(EditorErr { pos, message }),
            changed: Vec::new(),
            n_edits: self.n_edits,
            undo_depth: self.undo.len(),
            redo_depth: self.redo.len(),
            selection,
            cleared: false,
            freeze: self.freeze,
            cf_rules: self.cf_rules.clone(),
            cf_removed: 0,
            validations: self.validations.clone(),
            validations_removed: 0,
            duplicates_removed: 0,
            sheet: None,
            comments: map_keys(&self.comments),
            links: map_keys(&self.links),
            defined_names: self.defined_names.clone(),
            col_widths: self.col_widths.clone(),
            row_heights: self.row_heights.clone(),
            charts: self.charts.clone(),
            protected: self.protected,
            protect_hash: self.protect_hash.clone(),
            protect_allow: self.protect_allow,
            sparklines: self.sparklines.clone(),
            hidden: self.hidden.clone(),
            table_formats: self.table_formats.clone(),
            slicers: self.slicers.clone(),
            history: Vec::new(),
        }
    }

    fn finish(&mut self, before: Snapshot, selection: String, cleared: bool) -> EditorPatch {
        self.finish_core(before, selection, cleared, false)
    }

    /// Commit one undoable mutation. `keep_transition` is only true for the
    /// `set_protected` transition; every other mutation clears the session flag.
    fn finish_core(
        &mut self,
        before: Snapshot,
        selection: String,
        cleared: bool,
        keep_transition: bool,
    ) -> EditorPatch {
        self.recalculate();
        self.n_edits = before.n_edits + 1;
        let after = self.snapshot();
        let changed = self.diff_changes(&before, &after);
        self.undo.push(Hist::tagged(before, after, "xl.hist_generic", "settings"));
        if self.undo.len() > MAX_UNDO {
            self.undo.remove(0);
        }
        self.redo.clear();
        let mut p = self.patch_ok(selection, cleared);
        p.changed = changed;
        self.protect_transition_undo = keep_transition;
        p
    }

    fn err_patch(&self, selection: String, message: String, pos: usize) -> EditorPatch {
        self.patch_err(selection, message, pos)
    }

    /// V5.2 M5: set or remove a cell comment (empty text removes). Undoable.
    pub fn set_comment(&mut self, r: usize, c: usize, text: &str) -> EditorPatch {
        if r >= self.rows || c >= self.n_cols() {
            return self.err_patch(String::new(), "单元格超出范围".into(), 0);
        }
        let before = self.snapshot();
        let t = text.trim().to_string();
        if t.is_empty() {
            self.comments.remove(&(r, c));
        } else {
            self.comments.insert((r, c), t);
        }
        self.finish(before, cell_name(r, c), false)
    }

    /// V5.2 M5: set or remove a cell hyperlink (empty URL removes). Undoable.
    pub fn set_link(&mut self, r: usize, c: usize, url: &str, display: Option<String>) -> EditorPatch {
        if r >= self.rows || c >= self.n_cols() {
            return self.err_patch(String::new(), "单元格超出范围".into(), 0);
        }
        let before = self.snapshot();
        let u = url.trim().to_string();
        if u.is_empty() {
            self.links.remove(&(r, c));
        } else {
            let disp = display.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
            let tooltip = disp.clone().filter(|d| d != &u);
            self.links.insert((r, c), CellLink { display: disp, url: u, tooltip });
        }
        self.finish(before, cell_name(r, c), false)
    }

    /// Validate `text` against every data-validation rule covering `(r, c)`.
    /// Multiple intersecting rules are combined with strict AND (all must pass).
    fn validate_text(&self, r: usize, c: usize, text: &str) -> Result<(), EditorErr> {
        let t = text.trim();
        for rule in &self.validations {
            if !(r >= rule.range[0] && r <= rule.range[2] && c >= rule.range[1] && c <= rule.range[3]) {
                continue;
            }
            let err = || EditorErr { pos: 0, message: rule.message.clone() };
            if t.is_empty() {
                if rule.allow_blank {
                    continue;
                }
                return Err(err());
            }
            let ok = match rule.kind.as_str() {
                "list" => rule.items.iter().any(|x| x == t),
                "number" => t.parse::<f64>().ok().map(|v| {
                    v >= rule.min.unwrap_or(f64::NEG_INFINITY) && v <= rule.max.unwrap_or(f64::INFINITY)
                }).unwrap_or(false),
                "date" => {
                    // Accept ISO `YYYY-MM-DD` or a numeric Excel serial; compare as day counts.
                    let day = parse_date_days(t);
                    match day {
                        Some(d) => d >= rule.min.unwrap_or(f64::NEG_INFINITY) && d <= rule.max.unwrap_or(f64::INFINITY),
                        None => false,
                    }
                }
                _ => true,
            };
            if !ok {
                return Err(err());
            }
        }
        Ok(())
    }

    fn assign_cell(&mut self, r: usize, c: usize, text: &str, force_text: bool) -> Result<(), EditorErr> {
        // V3.8: validation is the single write gate — every write path (set, paste, fill,
        // replace) funnels through here, so batch rollback is guaranteed by the caller's
        // existing `before = snapshot()` / `restore()` skeleton.
        self.validate_text(r, c, text)?;
        let t = text.trim();
        if t.is_empty() {
            self.cells[r][c] = Cell::default();
            self.marks[r][c] = 0;
            self.raws[r][c] = None;
            return Ok(());
        }
        if let Some(rest) = t.strip_prefix('=') {
            match parse_formula_with_names(rest, &self.defined_names) {
                Err(e) => return Err(EditorErr { pos: e.pos, message: e.message }),
                Ok(_) => {
                    self.cells[r][c] = Cell { raw: t.to_string(), display: String::new(), value: f64::NAN, err: None, kind: CellKind::Formula };
                    self.marks[r][c] = 2;
                    self.raws[r][c] = Some(t.to_string());
                }
            }
        } else if let Some(v) = (if force_text { None } else { t.parse::<f64>().ok() }).filter(|v| v.is_finite()) {
            self.cells[r][c] = Cell { raw: t.to_string(), display: t.to_string(), value: v, err: None, kind: CellKind::Num };
            self.marks[r][c] = 1;
            self.raws[r][c] = Some(t.to_string());
        } else {
            self.cells[r][c] = Cell { raw: t.to_string(), display: t.to_string(), value: f64::NAN, err: None, kind: CellKind::Text };
            self.marks[r][c] = 1;
            self.raws[r][c] = Some(t.to_string());
        }
        Ok(())
    }

    /// Set one cell to `text` (0-based r,c). On formula compile error nothing is written.
    pub fn set(&mut self, r: usize, c: usize, text: &str) -> EditorPatch {
        if r >= self.rows || c >= self.n_cols() {
            return self.err_patch(String::new(), "单元格超出范围".into(), 0);
        }
        let before = self.snapshot();
        let sel = cell_name(r, c);
        if let Err(e) = self.assign_cell(r, c, text, false) {
            return self.err_patch(sel, e.message, e.pos);
        }
        self.finish(before, sel, false)
    }

    fn norm_rect(r0: usize, c0: usize, r1: usize, c1: usize) -> (usize, usize, usize, usize) {
        (r0.min(r1), c0.min(c1), r0.max(r1), c0.max(c1))
    }

    /// Paste a rectangular block of raw texts starting at (r0,c0) (0-based).
    pub fn set_range(&mut self, r0: usize, c0: usize, block: &[Vec<String>]) -> EditorPatch {
        self.set_range_shift(r0, c0, block, None, false)
    }

    /// V3.9 SH2: paste a rectangular block forcing all non-formula tokens to `CellKind::Text`.
    pub fn set_range_as_text(&mut self, r0: usize, c0: usize, block: &[Vec<String>]) -> EditorPatch {
        self.set_range_shift(r0, c0, block, None, true)
    }

    /// Paste a rectangular block; when `src` (0-based top-left of the copied block) is given,
    /// formula cells are rewritten with relative references shifted by the paste offset.
    /// `force_text` keeps numeric-looking strings as text (SH2 "import all as text").
    pub fn set_range_shift(&mut self, r0: usize, c0: usize, block: &[Vec<String>], src: Option<(usize, usize)>, force_text: bool) -> EditorPatch {
        let before = self.snapshot();
        let sel = cell_name(r0, c0);
        for (i, row) in block.iter().enumerate() {
            let rr = r0 + i;
            if rr >= self.rows {
                break;
            }
            for (j, text) in row.iter().enumerate() {
                let cc = c0 + j;
                if cc >= self.n_cols() {
                    break;
                }
                let tt = text.trim();
                let shifted: String;
                let out_text: &str = match src {
                    Some((sr, sc)) if tt.starts_with('=') => {
                        shifted = shift_formula_text(tt, rr as i64 - sr as i64, cc as i64 - sc as i64);
                        &shifted
                    }
                    _ => text.as_str(),
                };
                if let Err(e) = self.assign_cell(rr, cc, out_text, force_text) {
                    self.restore(&before);
                    return self.patch_err(sel, e.message, e.pos);
                }
            }
        }
        self.finish(before, sel, false)
    }

    pub fn clear_range(&mut self, r0: usize, c0: usize, r1: usize, c1: usize) -> EditorPatch {
        let (r0, c0, r1, c1) = Self::norm_rect(r0, c0, r1, c1);
        let before = self.snapshot();
        let sel = cell_name(r0, c0);
        let r1 = r1.min(self.rows.saturating_sub(1));
        let c1 = c1.min(self.n_cols().saturating_sub(1));
        for r in r0..=r1 {
            for c in c0..=c1 {
                self.cells[r][c] = Cell::default();
                self.marks[r][c] = 0;
                self.raws[r][c] = None;
            }
        }
        self.finish(before, sel, true)
    }

    fn copy_cell(&mut self, sr: usize, sc: usize, dr: usize, dc: usize) {
        let cell = self.cells[sr][sc].clone();
        let mark = self.marks[sr][sc];
        let raw = self.raws[sr][sc].clone();
        let style = self.styles[sr][sc].clone();
        if raw.is_none() && cell.kind == CellKind::Blank {
            self.cells[dr][dc] = Cell::default();
            self.marks[dr][dc] = 0;
            self.raws[dr][dc] = None;
        } else {
            self.cells[dr][dc] = cell;
            self.marks[dr][dc] = mark;
            self.raws[dr][dc] = raw;
        }
        self.styles[dr][dc] = style;
    }

    /// Copy one cell for the fill/tile path: formulas are re-written with shifted references,
    /// everything else takes the plain `copy_cell` route.
    fn copy_cell_shifted(&mut self, sr: usize, sc: usize, dr: usize, dc: usize) {
        if self.cells[sr][sc].kind == CellKind::Formula {
            if let Some(raw) = self.raws[sr][sc].clone() {
                let shifted = shift_formula_text(&raw, dr as i64 - sr as i64, dc as i64 - sc as i64);
                let _ = self.assign_cell(dr, dc, &shifted, false);
                self.styles[dr][dc] = self.styles[sr][sc].clone();
                return;
            }
        }
        self.copy_cell(sr, sc, dr, dc);
    }

    /// Fill handle: extend `src` rectangle into `dst` rectangle (0-based, inclusive).
    /// `mode`: "copy" tiles the source block; "series" extrapolates numeric progression;
    /// "auto" uses series when extending a single numeric row/column, otherwise copy.
    pub fn fill(&mut self, sr0: usize, sc0: usize, sr1: usize, sc1: usize, dr0: usize, dc0: usize, dr1: usize, dc1: usize, mode: &str) -> EditorPatch {
        let (sr0, sc0, sr1, sc1) = Self::norm_rect(sr0, sc0, sr1, sc1);
        let (dr0, dc0, dr1, dc1) = Self::norm_rect(dr0, dc0, dr1, dc1);
        let before = self.snapshot();
        let sel = cell_name(sr0, sc0);
        let sh = sr1 - sr0 + 1;
        let sw = sc1 - sc0 + 1;
        let mut use_series = mode == "series";
        if mode == "auto" {
            let vertical = dc0 == sc0 && dc1 == sc1 && dr1 > sr1;
            let horiz = dr0 == sr0 && dr1 == sr1 && dc1 > sc1;
            if (vertical && sw == 1) || (horiz && sh == 1) {
                use_series = (sr0..=sr1).all(|r| self.cells[r][sc0].kind == CellKind::Num);
            }
        }
        if use_series && sw == 1 && dc0 == sc0 && dc1 == sc1 && dr1 > sr1 {
            let vals: Vec<f64> = (sr0..=sr1).map(|r| self.cells[r][sc0].value).collect();
            let step = if vals.len() >= 2 { vals[vals.len() - 1] - vals[vals.len() - 2] } else { 1.0 };
            let last = vals[vals.len() - 1];
            for r in (sr1 + 1)..=dr1.min(self.rows.saturating_sub(1)) {
                let v = last + step * (r - sr1) as f64;
                let _ = self.assign_cell(r, sc0, &format!("{}", v), false);
                self.styles[r][sc0] = self.styles[sr1][sc0].clone();
            }
        } else if use_series && sh == 1 && dr0 == sr0 && dr1 == sr1 && dc1 > sc1 {
            let vals: Vec<f64> = (sc0..=sc1).map(|c| self.cells[sr0][c].value).collect();
            let step = if vals.len() >= 2 { vals[vals.len() - 1] - vals[vals.len() - 2] } else { 1.0 };
            let last = vals[vals.len() - 1];
            for c in (sc1 + 1)..=dc1.min(self.n_cols().saturating_sub(1)) {
                let v = last + step * (c - sc1) as f64;
                let _ = self.assign_cell(sr0, c, &format!("{}", v), false);
                self.styles[sr0][c] = self.styles[sr0][sc1].clone();
            }
        } else {
            let r1 = dr1.min(self.rows.saturating_sub(1));
            let c1 = dc1.min(self.n_cols().saturating_sub(1));
            for r in dr0..=r1 {
                for c in dc0..=c1 {
                    if r >= sr0 && r <= sr1 && c >= sc0 && c <= sc1 {
                        continue;
                    }
                    let sr = sr0 + (r.saturating_sub(dr0) % sh);
                    let sc = sc0 + (c.saturating_sub(dc0) % sw);
                    self.copy_cell_shifted(sr, sc, r, c);
                }
            }
        }
        self.finish(before, sel, false)
    }

    /// Apply style attributes to a rectangular range. Only keys present in `patch` change.
    pub fn style_range(&mut self, r0: usize, c0: usize, r1: usize, c1: usize, patch: &Value) -> EditorPatch {
        let (r0, c0, r1, c1) = Self::norm_rect(r0, c0, r1, c1);
        let sel = cell_name(r0, c0);
        // V3.8: reject an illegal custom number format before any write / undo entry (U32).
        if let Some(fmt) = patch.get("numfmt").and_then(|x| x.as_str()) {
            if !fmt.is_empty() && !validate_numfmt(fmt) {
                return self.patch_err(sel, "数字格式无效".into(), 0);
            }
        }
        let before = self.snapshot();
        let r1 = r1.min(self.rows.saturating_sub(1));
        let c1 = c1.min(self.n_cols().saturating_sub(1));
        let mut any = false;
        for r in r0..=r1 {
            for c in c0..=c1 {
                let st = &mut self.styles[r][c];
                if let Some(v) = patch.get("bold").and_then(|x| x.as_bool()) { st.bold = v; any = true; }
                if let Some(v) = patch.get("italic").and_then(|x| x.as_bool()) { st.italic = v; any = true; }
                if let Some(v) = patch.get("align").and_then(|x| x.as_str()) { st.align = v.to_string(); any = true; }
                if let Some(v) = patch.get("color").and_then(|x| x.as_str()) { st.color = v.to_string(); any = true; }
                if let Some(v) = patch.get("bg").and_then(|x| x.as_str()) { st.bg = v.to_string(); any = true; }
                if let Some(v) = patch.get("numfmt").and_then(|x| x.as_str()) { st.numfmt = v.to_string(); any = true; }
                // V6.0 E8/E9: typography / layout extras — invalid values clamp or fall back silently.
                if let Some(v) = patch.get("wrap").and_then(|x| x.as_bool()) { st.wrap = v; any = true; }
                if let Some(v) = patch.get("underline").and_then(|x| x.as_bool()) { st.underline = v; any = true; }
                if let Some(v) = patch.get("indent").and_then(|x| x.as_u64()) { st.indent = v.min(5) as u8; any = true; }
                if let Some(v) = patch.get("valign").and_then(|x| x.as_str()) {
                    st.valign = match v { "top" | "middle" | "bottom" => v.to_string(), _ => String::new() };
                    any = true;
                }
                if let Some(v) = patch.get("font").and_then(|x| x.as_str()) {
                    st.font = if FONT_SAFE_LIST.contains(&v) { v.to_string() } else { String::new() };
                    any = true;
                }
                if let Some(v) = patch.get("font_size").and_then(|x| x.as_f64()) {
                    st.font_size = if v.is_finite() && v > 0.0 { (v as f32).clamp(8.0, 36.0) } else { 0.0 };
                    any = true;
                }
                // V6.2 E2: text rotation (`-45` or `0..=180`) and vertical text.
                if let Some(v) = patch.get("text_rotation").and_then(|x| x.as_i64()) {
                    st.text_rotation = normalize_rotation(v as i32);
                    any = true;
                }
                if let Some(v) = patch.get("vertical_text").and_then(|x| x.as_bool()) {
                    st.vertical_text = v;
                    any = true;
                }
            }
        }
        if !any {
            return self.patch_ok(sel, false);
        }
        self.finish(before, sel, false)
    }

    pub fn merge_range(&mut self, r0: usize, c0: usize, r1: usize, c1: usize, unmerge: bool) -> EditorPatch {
        let (r0, c0, r1, c1) = Self::norm_rect(r0, c0, r1, c1);
        let before = self.snapshot();
        let sel = cell_name(r0, c0);
        let hit = |m: &[usize; 4]| !(m[2] < r0 || m[0] > r1 || m[3] < c0 || m[1] > c1);
        self.merges.retain(|m| !hit(m));
        if !unmerge && (r1 > r0 || c1 > c0) {
            self.merges.push([r0, c0, r1, c1]);
        }
        self.finish(before, sel, false)
    }

    /// Freeze the first `rows` rows / `cols` columns. Idempotent (no undo when unchanged).
    /// Counts are clamped so that at least one row / column stays scrollable.
    pub fn set_freeze(&mut self, rows: usize, cols: usize) -> EditorPatch {
        let nf = EditorFreeze {
            rows: rows.min(self.rows.saturating_sub(1)),
            cols: cols.min(self.n_cols().saturating_sub(1)),
        };
        if nf == self.freeze {
            return self.patch_ok(String::new(), false);
        }
        let before = self.snapshot();
        self.freeze = nf;
        self.finish(before, String::new(), false)
    }

    /// V5.3 M4: sync workbook defined names into this sheet's evaluation context.
    pub fn sync_defined_names(&mut self, names: &[DefinedName]) {
        self.defined_names = names.to_vec();
    }

    /// V5.3 M5: explicit width for one column (0-based). Undoable.
    pub fn set_col_width(&mut self, c: usize, width: f64) -> EditorPatch {
        if c >= self.n_cols() {
            return self.err_patch(String::new(), "列超出范围".into(), 0);
        }
        let w = width.clamp(48.0, 480.0);
        if self.col_widths.get(&c).copied() == Some(w) {
            return self.patch_ok(String::new(), false);
        }
        let before = self.snapshot();
        self.col_widths.insert(c, w);
        self.finish(before, String::new(), false)
    }

    /// V5.3 M5: explicit height for one row (0-based). Undoable.
    pub fn set_row_height(&mut self, r: usize, height: f64) -> EditorPatch {
        if r >= self.rows {
            return self.err_patch(String::new(), "行超出范围".into(), 0);
        }
        let h = height.clamp(24.0, 160.0);
        if self.row_heights.get(&r).copied() == Some(h) {
            return self.patch_ok(String::new(), false);
        }
        let before = self.snapshot();
        self.row_heights.insert(r, h);
        self.finish(before, String::new(), false)
    }

    /// V5.3 M5: fit column width to its displayed contents (clamped 48..420). Undoable.
    pub fn autofit_col(&mut self, c: usize) -> EditorPatch {
        if c >= self.n_cols() {
            return self.err_patch(String::new(), "列超出范围".into(), 0);
        }
        let mut units = 4.0f64;
        for r in 0..self.rows {
            let txt = self.styled_display(r, c);
            for ln in txt.split('\n') {
                units = units.max(display_units(ln));
            }
        }
        let w = (units * 7.5 + 26.0).clamp(48.0, 420.0).round();
        self.set_col_width(c, w)
    }

    /// V5.3 M5: fit row height to wrapped cell content (clamped 24..160). Undoable.
    pub fn autofit_row(&mut self, r: usize) -> EditorPatch {
        if r >= self.rows {
            return self.err_patch(String::new(), "行超出范围".into(), 0);
        }
        let mut lines = 1usize;
        for c in 0..self.n_cols() {
            let col_px = self.col_widths.get(&c).copied().unwrap_or(96.0);
            let cap = (col_px - 16.0).max(40.0) / 7.5;
            for ln in self.styled_display(r, c).split('\n') {
                let n = (display_units(ln) / cap).ceil().max(1.0) as usize;
                lines = lines.max(n);
            }
        }
        let h = (24.0 + (lines.saturating_sub(1) as f64) * 18.0).clamp(24.0, 160.0).round();
        self.set_row_height(r, h)
    }

    /// V5.3 M5: clear all explicit column widths / row heights (back to defaults). Undoable.
    pub fn reset_dimensions(&mut self) -> EditorPatch {
        if self.col_widths.is_empty() && self.row_heights.is_empty() {
            return self.patch_ok(String::new(), false);
        }
        let before = self.snapshot();
        self.col_widths.clear();
        self.row_heights.clear();
        self.finish(before, String::new(), false)
    }

    /// Add one conditional-formatting rule (0-based inclusive `range`).
    #[allow(clippy::too_many_arguments)]
    pub fn cf_add(
        &mut self,
        kind: &str,
        range: [usize; 4],
        op: Option<&str>,
        v1: Option<f64>,
        v2: Option<f64>,
        color: Option<&str>,
        colors: Option<&[String]>,
    ) -> AppResult<EditorPatch> {
        if !["databar", "color2", "color3", "cell"].contains(&kind) {
            return Err(AppError::validation(format!("未知的条件格式类型：{}", kind)));
        }
        let (nr0, nc0, mut nr1, mut nc1) = Self::norm_rect(range[0], range[1], range[2], range[3]);
        if self.rows == 0 || nr0 >= self.rows || self.n_cols() == 0 || nc0 >= self.n_cols() {
            return Err(AppError::validation("区域超出表格范围"));
        }
        nr1 = nr1.min(self.rows - 1);
        nc1 = nc1.min(self.n_cols() - 1);
        let rg = [nr0, nc0, nr1.max(nr0), nc1.max(nc0)];

        // colour (single, used by databar / cell rules)
        let color_given = color.map(|s| s.trim()).filter(|s| !s.is_empty());
        if let Some(c) = color_given {
            if !is_hex_color(c) {
                return Err(AppError::validation("颜色格式无效（应为 #RRGGBB）"));
            }
        }
        // colour-scale stops
        let stops_given = colors.filter(|v| !v.is_empty());
        if let Some(stops) = stops_given {
            let want = if kind == "color3" { 3 } else { 2 };
            if (kind == "color2" || kind == "color3") && stops.len() != want {
                return Err(AppError::validation("色阶颜色数量不符"));
            }
            for s in stops {
                if !is_hex_color(s.trim()) {
                    return Err(AppError::validation("颜色格式无效（应为 #RRGGBB）"));
                }
            }
        }

        let mut rule = CfRule {
            id: self.cf_rules.iter().map(|r| r.id).max().unwrap_or(0) + 1,
            kind: kind.to_string(),
            range: rg,
            op: String::new(),
            v1: None,
            v2: None,
            color: String::new(),
            colors: Vec::new(),
            n: None,
            formula: None,
            icons: None,
        };
        match kind {
            "databar" => {
                rule.color = color_given.unwrap_or("#2DD4BF").to_string();
            }
            "color2" => {
                rule.colors = match stops_given {
                    Some(v) => v.iter().map(|s| s.trim().to_string()).collect(),
                    None => vec!["#F8696B".to_string(), "#63BE7B".to_string()],
                };
            }
            "color3" => {
                rule.colors = match stops_given {
                    Some(v) => v.iter().map(|s| s.trim().to_string()).collect(),
                    None => vec!["#F8696B".to_string(), "#FFEB84".to_string(), "#63BE7B".to_string()],
                };
            }
            _ => {
                // cell rule
                let o = op.unwrap_or("");
                if !["gt", "lt", "between", "eq", "dup"].contains(&o) {
                    return Err(AppError::validation(format!("未知的单元格规则：{}", o)));
                }
                rule.op = o.to_string();
                rule.color = color_given.unwrap_or("#F59E0B").to_string();
                match o {
                    "gt" | "lt" | "eq" => {
                        let x = match v1 {
                            Some(x) if x.is_finite() => x,
                            _ => return Err(AppError::validation("需要数值")),
                        };
                        rule.v1 = Some(x);
                    }
                    "between" => {
                        let a = match v1 {
                            Some(x) if x.is_finite() => x,
                            _ => return Err(AppError::validation("需要数值")),
                        };
                        let b = match v2 {
                            Some(x) if x.is_finite() => x,
                            _ => return Err(AppError::validation("需要数值")),
                        };
                        if a > b {
                            return Err(AppError::validation("下界不能大于上界"));
                        }
                        rule.v1 = Some(a);
                        rule.v2 = Some(b);
                    }
                    _ => {}
                }
            }
        }

        let before = self.snapshot();
        let anchor = cell_name(rg[0], rg[1]);
        self.cf_rules.push(rule);
        Ok(self.finish(before, anchor, false))
    }

    /// Remove every conditional-formatting rule intersecting the given range.
    /// No intersection → `cf_removed == 0` and no undo entry.
    pub fn cf_clear(&mut self, r0: usize, c0: usize, r1: usize, c1: usize) -> AppResult<EditorPatch> {
        let (r0, c0, r1, c1) = Self::norm_rect(r0, c0, r1, c1);
        let hit = |m: &[usize; 4]| !(m[2] < r0 || m[0] > r1 || m[3] < c0 || m[1] > c1);
        if !self.cf_rules.iter().any(|r| hit(&r.range)) {
            return Ok(self.patch_ok(String::new(), false));
        }
        let before = self.snapshot();
        let old = self.cf_rules.len();
        self.cf_rules.retain(|r| !hit(&r.range));
        let removed = old - self.cf_rules.len();
        let mut p = self.finish(before, String::new(), false);
        p.cf_removed = removed;
        Ok(p)
    }

    /// V4.3 X3: remove one conditional-formatting rule by its id (atomic rejection).
    pub fn cf_remove_by_id(&mut self, id: u32) -> AppResult<EditorPatch> {
        let pos = self.cf_rules.iter().position(|r| r.id == id)
            .ok_or_else(|| AppError::validation("规则不存在"))?;
        let before = self.snapshot();
        let sel = cell_name(0, 0);
        self.cf_rules.remove(pos);
        let mut p = self.finish(before, sel, false);
        p.cf_removed = 1;
        Ok(p)
    }

    /// V4.3 X3: move one conditional-formatting rule up or down in priority order.
    pub fn cf_move(&mut self, id: u32, dir: &str) -> AppResult<EditorPatch> {
        let pos = self.cf_rules.iter().position(|r| r.id == id)
            .ok_or_else(|| AppError::validation("规则不存在"))?;
        let target = match dir {
            "up" => pos.checked_sub(1),
            "down" => if pos + 1 < self.cf_rules.len() { Some(pos + 1) } else { None },
            _ => return Err(AppError::validation("方向无效")),
        }.ok_or_else(|| AppError::validation("已在边界"))?;
        let before = self.snapshot();
        let sel = cell_name(0, 0);
        self.cf_rules.swap(pos, target);
        Ok(self.finish(before, sel, false))
    }

    /// V5.4 M4: add one conditional-formatting rule of any supported kind.
    ///
    /// In addition to the four V3.6 kinds (delegated to `cf_add`, behaviour unchanged) this
    /// accepts the three V5.4 kinds:
    /// - `topn`: requires `n != Some(0)` (`> 0` top N, `< 0` bottom N); optional `color`.
    /// - `formula`: requires a non-empty formula that parses with `parse_formula_with_names`
    ///   (a leading `=` is stripped; the stored `formula` never carries it); optional `color`.
    /// - `iconset`: `icons` is an optional list (up to 3 entries, high → low; hex colours or
    ///   glyph labels).
    ///
    /// Evaluation of `topn` / `formula` / `iconset` happens in the frontend render layer
    /// (`gridkit.js computeCfAdv`, called from `editor.js rebuildCfView`) because it needs the
    /// displayed cell text of the visible page; the backend owns storage, validation, undo and
    /// `.stproj` persistence, and every `EditorPatch` echoes `cf_rules`.
    #[allow(clippy::too_many_arguments)]
    pub fn cf_add_adv(
        &mut self,
        kind: &str,
        range: [usize; 4],
        color: Option<&str>,
        color2: Option<&str>,
        color3: Option<&str>,
        n: Option<i32>,
        formula: Option<&str>,
        icons: Option<&[String]>,
    ) -> AppResult<EditorPatch> {
        let clean = |s: Option<&str>| s.map(|x| x.trim().to_string()).filter(|x| !x.is_empty());
        let c1 = clean(color);
        let c2 = clean(color2);
        let c3 = clean(color3);
        match kind {
            "databar" => return self.cf_add("databar", range, None, None, None, c1.as_deref(), None),
            "color2" => {
                let stops = match (&c1, &c2) { (Some(a), Some(b)) => Some(vec![a.clone(), b.clone()]), _ => None };
                return self.cf_add("color2", range, None, None, None, None, stops.as_deref());
            }
            "color3" => {
                let stops = match (&c1, &c2, &c3) { (Some(a), Some(b), Some(c)) => Some(vec![a.clone(), b.clone(), c.clone()]), _ => None };
                return self.cf_add("color3", range, None, None, None, None, stops.as_deref());
            }
            "cell" => return self.cf_add("cell", range, None, None, None, c1.as_deref(), None),
            "topn" | "formula" | "iconset" => {}
            _ => return Err(AppError::validation(format!("未知的条件格式类型：{}", kind))),
        }
        let (nr0, nc0, mut nr1, mut nc1) = Self::norm_rect(range[0], range[1], range[2], range[3]);
        if self.rows == 0 || nr0 >= self.rows || self.n_cols() == 0 || nc0 >= self.n_cols() {
            return Err(AppError::validation("区域超出表格范围"));
        }
        nr1 = nr1.min(self.rows - 1);
        nc1 = nc1.min(self.n_cols() - 1);
        let rg = [nr0, nc0, nr1.max(nr0), nc1.max(nc0)];

        if let Some(c) = &c1 {
            if !is_hex_color(c) {
                return Err(AppError::validation("颜色格式无效（应为 #RRGGBB）"));
            }
        }
        let mut rule = CfRule {
            id: self.cf_rules.iter().map(|r| r.id).max().unwrap_or(0) + 1,
            kind: kind.to_string(),
            range: rg,
            ..CfRule::default()
        };
        match kind {
            "topn" => {
                let raw_n = match n {
                    Some(x) if x != 0 => x,
                    _ => return Err(AppError::validation("前/后 N 项需要非零整数 N")),
                };
                if raw_n.abs() > 100_000 {
                    return Err(AppError::validation("N 超出范围（绝对值不超过 100000）"));
                }
                rule.n = Some(raw_n);
                rule.op = if raw_n > 0 { "top".into() } else { "bottom".into() };
                rule.color = c1.unwrap_or_else(|| "#F59E0B".to_string());
            }
            "formula" => {
                let raw = clean(formula).ok_or_else(|| AppError::validation("公式不能为空"))?;
                let body = raw.strip_prefix('=').map(|s| s.trim()).unwrap_or(raw.as_str());
                if body.is_empty() {
                    return Err(AppError::validation("公式不能为空"));
                }
                if let Err(e) = parse_formula_with_names(body, &self.defined_names) {
                    return Err(AppError::validation(format!("公式无效：{}", e.message)));
                }
                rule.formula = Some(body.to_string());
                rule.color = c1.unwrap_or_else(|| "#F59E0B".to_string());
            }
            _ => {
                // iconset
                let list: Vec<String> = icons
                    .map(|v| v.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect::<Vec<_>>())
                    .unwrap_or_default();
                if list.len() > 3 {
                    return Err(AppError::validation("图标集最多 3 个阈值项（高/中/低）"));
                }
                for s in &list {
                    if s.starts_with('#') && !is_hex_color(s) {
                        return Err(AppError::validation("颜色格式无效（应为 #RRGGBB）"));
                    }
                }
                if !list.is_empty() {
                    rule.icons = Some(list);
                }
                rule.color = c1.unwrap_or_default();
            }
        }

        let before = self.snapshot();
        let anchor = cell_name(rg[0], rg[1]);
        self.cf_rules.push(rule);
        Ok(self.finish(before, anchor, false))
    }

    /// V5.4 M5: store (or clear, when `None` / JSON null) the persisted pivot spec of this
    /// sheet. View-only contract preserved: no cells are written. Not undoable.
    pub fn pivot_set(&mut self, spec: Option<Value>) {
        self.pivot = spec.filter(|v| !v.is_null());
    }

    /// V5.4 M6: add one floating chart. `anchor_row` / `anchor_col` are 0-based.
    #[allow(clippy::too_many_arguments)]
    pub fn chart_add(
        &mut self,
        anchor_row: usize,
        anchor_col: usize,
        w: f64,
        h: f64,
        kind: &str,
        source: &str,
        title: &str,
    ) -> AppResult<EditorPatch> {
        let k = kind.trim();
        if !chart_kind_ok(k) {
            return Err(AppError::validation(format!("不支持的图表类型：{}", k)));
        }
        let src = source.trim();
        if !chart_source_ok(src) {
            return Err(AppError::validation("图表数据源无效（应为 A1:C5 或 Sheet!A1:C5）"));
        }
        let id = self.charts.iter().map(|c| c.id).max().unwrap_or(0) + 1;
        let ch = SheetChart {
            id,
            anchor_row: anchor_row.min(1_000_000),
            anchor_col: anchor_col.min(100_000),
            w: norm_chart_dim(w, 420.0, 160.0, 2000.0),
            h: norm_chart_dim(h, 260.0, 120.0, 1500.0),
            kind: k.to_string(),
            source: src.to_string(),
            title: title.trim().chars().take(120).collect(),
            palette: String::new(),
        };
        self.charts.push(ch);
        Ok(self.patch_ok(String::new(), false))
    }

    /// V5.4 M6: patch one floating chart (`anchor_row`, `anchor_col`, `w`, `h`, `kind`,
    /// `source`, `title`, `palette`). Unknown keys are ignored; invalid values are rejected.
    pub fn chart_update(&mut self, id: u32, patch: &Value) -> AppResult<EditorPatch> {
        let pos = self.charts.iter().position(|c| c.id == id)
            .ok_or_else(|| AppError::validation("图表不存在"))?;
        let mut next = self.charts[pos].clone();
        let Some(obj) = patch.as_object() else {
            return Err(AppError::validation("图表更新参数无效"));
        };
        if let Some(v) = obj.get("anchor_row").and_then(|v| v.as_u64()) {
            next.anchor_row = (v as usize).min(1_000_000);
        }
        if let Some(v) = obj.get("anchor_col").and_then(|v| v.as_u64()) {
            next.anchor_col = (v as usize).min(100_000);
        }
        if let Some(v) = obj.get("w").and_then(|v| v.as_f64()) {
            next.w = norm_chart_dim(v, next.w, 160.0, 2000.0);
        }
        if let Some(v) = obj.get("h").and_then(|v| v.as_f64()) {
            next.h = norm_chart_dim(v, next.h, 120.0, 1500.0);
        }
        if let Some(v) = obj.get("kind").and_then(|v| v.as_str()) {
            let k = v.trim();
            if !chart_kind_ok(k) {
                return Err(AppError::validation(format!("不支持的图表类型：{}", k)));
            }
            next.kind = k.to_string();
        }
        if let Some(v) = obj.get("source").and_then(|v| v.as_str()) {
            let s = v.trim();
            if !chart_source_ok(s) {
                return Err(AppError::validation("图表数据源无效（应为 A1:C5 或 Sheet!A1:C5）"));
            }
            next.source = s.to_string();
        }
        if let Some(v) = obj.get("title").and_then(|v| v.as_str()) {
            next.title = v.trim().chars().take(120).collect();
        }
        if let Some(v) = obj.get("palette").and_then(|v| v.as_str()) {
            next.palette = v.trim().to_string();
        }
        self.charts[pos] = next;
        Ok(self.patch_ok(String::new(), false))
    }

    /// V5.4 M6: remove one floating chart by id.
    pub fn chart_remove(&mut self, id: u32) -> AppResult<EditorPatch> {
        let pos = self.charts.iter().position(|c| c.id == id)
            .ok_or_else(|| AppError::validation("图表不存在"))?;
        self.charts.remove(pos);
        Ok(self.patch_ok(String::new(), false))
    }

    /// V6.1 E1: normalise 1-based hidden row / column indices against this sheet's
    /// dimensions (clamped, deduplicated, ascending). Rejects hiding every row or
    /// every column so at least one visible row/column always remains.
    pub fn normalize_hidden(&self, rows: &[u32], cols: &[u32]) -> AppResult<HiddenDims> {
        let clean = |list: &[u32], max: usize| -> Vec<u32> {
            let mut v: Vec<u32> = list.iter().copied().filter(|&x| x >= 1)
                .map(|x| (x as usize).clamp(1, max.max(1)) as u32)
                .collect();
            v.sort_unstable();
            v.dedup();
            v
        };
        let rows = clean(rows, self.rows);
        let cols = clean(cols, self.n_cols());
        if rows.len() >= self.rows || cols.len() >= self.n_cols() {
            return Err(AppError::validation("至少保留 1 可见行/列"));
        }
        Ok(HiddenDims { rows, cols })
    }

    /// V6.1 E2: clamp persisted / staged table-style bands to this sheet's bounds.
    pub fn normalize_table_formats(&self, formats: &[TableFormat]) -> Vec<TableFormat> {
        let max_r = self.rows.saturating_sub(1);
        let max_c = self.n_cols().saturating_sub(1);
        let mut out = Vec::new();
        for tf in formats {
            if tf.style > 11 { continue; }
            let (r0, r1) = if tf.range[0] <= tf.range[2] {
                (tf.range[0], tf.range[2])
            } else {
                (tf.range[2], tf.range[0])
            };
            let (c0, c1) = if tf.range[1] <= tf.range[3] {
                (tf.range[1], tf.range[3])
            } else {
                (tf.range[3], tf.range[1])
            };
            out.push(TableFormat {
                range: [r0.min(max_r), c0.min(max_c), r1.min(max_r), c1.min(max_c)],
                style: tf.style,
            });
        }
        out
    }

    /// V6.1 E1: apply hidden rows / columns as one undoable step (idempotent).
    pub fn set_hidden(&mut self, rows: &[u32], cols: &[u32]) -> AppResult<EditorPatch> {
        let hidden = self.normalize_hidden(rows, cols)?;
        if hidden == self.hidden {
            return Ok(self.patch_ok(String::new(), false));
        }
        let before = self.snapshot();
        self.hidden = hidden;
        Ok(self.finish(before, String::new(), false))
    }

    /// V6.1 E2: apply or clear a table-style band over a 0-based inclusive rectangle.
    /// Only `table_formats` changes — explicit `styles`, `numfmt`, `cf_rules` and
    /// `filterState` are never touched. Overlapping bands are replaced, not stacked.
    pub fn set_table_style(&mut self, r0: usize, c0: usize, r1: usize, c1: usize,
                           style: Option<u32>) -> AppResult<EditorPatch> {
        if let Some(id) = style {
            if id > 11 {
                return Err(AppError::validation("表格样式不存在"));
            }
        }
        let (r0, c0, r1, c1) = Self::norm_rect(r0, c0, r1, c1);
        if self.rows == 0 || self.n_cols() == 0 {
            return Err(AppError::validation("表格区域超出范围"));
        }
        let r1 = r1.min(self.rows - 1);
        let c1 = c1.min(self.n_cols() - 1);
        let overlaps = |m: &[usize; 4]| !(m[2] < r0 || m[0] > r1 || m[3] < c0 || m[1] > c1);
        if style.is_some() && self.merges.iter().any(overlaps) {
            return Err(AppError::validation("表格样式不能与合并单元格相交"));
        }
        let before = self.snapshot();
        let old_len = self.table_formats.len();
        self.table_formats.retain(|tf| !overlaps(&tf.range));
        if let Some(id) = style {
            self.table_formats.push(TableFormat { range: [r0, c0, r1, c1], style: id });
        }
        if self.table_formats.len() == old_len && style.is_none() {
            return Ok(self.patch_ok(String::new(), false));
        }
        Ok(self.finish(before, cell_name(r0, c0), false))
    }

    /// Apply borders to a rectangular range. `edges` is a preset name.
    /// Merge-aware: hidden (non-anchor) cells get no borders; the anchor cell gets the
    /// visual rectangle's outer edges. No-op selection (`r0 > r1`) is a clean success.
    /// `width` is in pt: `0.0` = default 1pt (V6.0 equivalent), positive values clamp
    /// to `0.5..=4.0`.
    pub fn style_border(&mut self, r0: usize, c0: usize, r1: usize, c1: usize,
                        edges: &str, color: &str, style: &str, width: f32) -> EditorPatch {
        if r0 > r1 || c0 > c1 {
            return self.patch_ok(String::new(), false);
        }
        let (r0, c0, r1, c1) = Self::norm_rect(r0, c0, r1, c1);
        let before = self.snapshot();
        let sel = cell_name(r0, c0);
        let er = r1.min(self.rows.saturating_sub(1));
        let ec = c1.min(self.n_cols().saturating_sub(1));
        // DEF-03: only `#RRGGBB` is accepted; invalid colours fall back to the default ink.
        let border_color = if is_hex_color(color) {
            color.to_string()
        } else {
            "#334155".to_string()
        };
        for r in r0..=er {
            for c in c0..=ec {
                let st = &mut self.styles[r][c];
                // A cell inside a merge but not its top-left anchor is hidden: clear all edges.
                let is_hidden = self.merges.iter().any(|m|
                    r >= m[0] && r <= m[2] && c >= m[1] && c <= m[3] && !(r == m[0] && c == m[1]));
                let borders = if is_hidden {
                    [false; 4]
                } else {
                    // Visual rectangle of the merge (or the cell itself). For "outer",
                    // only the four sides of the selection rectangle carry borders;
                    // a merge anchor inherits the outer sides its visual rect reaches.
                    let [vr0, vc0, vr1, vc1] = merge_visual_rect(&self.merges, r, c);
                    let top = vr0 == r0;
                    let left = vc0 == c0;
                    let bottom = vr1 >= er;
                    let right = vc1 >= ec;
                    match edges {
                        "none" => [false; 4],
                        "all" => [true; 4],
                        "top" => [true, false, false, false],
                        "right" => [false, true, false, false],
                        "bottom" => [false, false, true, false],
                        "left" => [false, false, false, true],
                        "outer" => [top, right, bottom, left],
                        _ => [false; 4],
                    }
                };
                st.borders = borders;
                st.border_color = border_color.clone();
                st.border_style = style.to_string();
                st.border_width = if width.is_finite() && width > 0.0 {
                    width.clamp(0.5, 4.0)
                } else {
                    0.0
                };
            }
        }
        self.finish(before, sel, false)
    }

    /// Append a data-validation rule (0-based inclusive `range`). No-op when the
    /// sheet is empty; the rule is still stored so it can validate future writes.
    pub fn validation_add(&mut self, rule: ValidationRule) -> EditorPatch {
        let before = self.snapshot();
        self.validations.push(rule);
        self.finish(before, String::new(), false)
    }

    /// Remove every validation rule intersecting the given rectangle (0-based inclusive).
    /// No intersection → `validations_removed == 0` and no undo entry.
    pub fn validation_clear(&mut self, r0: usize, c0: usize, r1: usize, c1: usize) -> EditorPatch {
        let (r0, c0, r1, c1) = Self::norm_rect(r0, c0, r1, c1);
        let hit = |m: &ValidationRule| !(m.range[2] < r0 || m.range[0] > r1 || m.range[3] < c0 || m.range[1] > c1);
        if !self.validations.iter().any(|v| hit(v)) {
            return self.patch_ok(String::new(), false);
        }
        let before = self.snapshot();
        let old = self.validations.len();
        self.validations.retain(|v| !hit(v));
        let removed = old - self.validations.len();
        let mut p = self.finish(before, String::new(), false);
        p.validations_removed = removed;
        p
    }

    /// Format painter: tile the source block's cell styles over the destination block.
    /// Only `styles` change — values, marks, raws and merges are untouched.
    pub fn format_painter(&mut self, src: [usize; 4], dst: [usize; 4]) -> AppResult<EditorPatch> {
        let (sr0, sc0, sr1, sc1) = Self::norm_rect(src[0], src[1], src[2], src[3]);
        let (dr0, dc0, dr1, dc1) = Self::norm_rect(dst[0], dst[1], dst[2], dst[3]);
        if self.rows == 0 || sr0 >= self.rows || self.n_cols() == 0 || sc0 >= self.n_cols() {
            return Err(AppError::validation("源区域超出表格范围"));
        }
        if dr0 >= self.rows || dc0 >= self.n_cols() {
            return Err(AppError::validation("目标区域超出表格范围"));
        }
        let sr1 = sr1.min(self.rows - 1);
        let sc1 = sc1.min(self.n_cols() - 1);
        let dr1 = dr1.min(self.rows - 1);
        let dc1 = dc1.min(self.n_cols() - 1);
        let sh = sr1 - sr0 + 1;
        let sw = sc1 - sc0 + 1;
        let before = self.snapshot();
        let mut any = false;
        for r in dr0..=dr1 {
            for c in dc0..=dc1 {
                let s = self.styles[sr0 + (r - dr0) % sh][sc0 + (c - dc0) % sw].clone();
                if self.styles[r][c] != s {
                    self.styles[r][c] = s;
                    any = true;
                }
            }
        }
        let anchor = cell_name(dr0, dc0);
        if !any {
            return Ok(self.patch_ok(anchor, false));
        }
        Ok(self.finish(before, anchor, false))
    }

    fn blank_row(&self) -> (Vec<Cell>, Vec<u8>, Vec<Option<String>>, Vec<CellStyle>) {
        let n = self.n_cols();
        (vec![Cell::default(); n], vec![0u8; n], vec![None; n], vec![CellStyle::default(); n])
    }

    pub fn insert_rows(&mut self, at: usize, count: usize) -> EditorPatch {
        let before = self.snapshot();
        let at = at.min(self.rows);
        let count = count.clamp(1, 2000);
        for _ in 0..count {
            let (c, m, r, s) = self.blank_row();
            self.cells.insert(at, c);
            self.marks.insert(at, m);
            self.raws.insert(at, r);
            self.styles.insert(at, s);
        }
        self.rows += count;
        self.remap_after_dim_change(0, at, count as isize);
        self.finish(before, format!("{}", at + 1), false)
    }

    pub fn delete_rows(&mut self, at: usize, count: usize) -> EditorPatch {
        let before = self.snapshot();
        let count = count.clamp(1, self.rows.max(1));
        let at = at.min(self.rows.saturating_sub(1));
        let end = (at + count).min(self.rows);
        let n = end - at;
        let mut removed = 0usize;
        for _ in 0..n {
            if self.rows <= 1 {
                break;
            }
            self.cells.remove(at);
            self.marks.remove(at);
            self.raws.remove(at);
            self.styles.remove(at);
            self.rows -= 1;
            removed += 1;
        }
        if self.rows == 0 {
            let (c, m, r, s) = self.blank_row();
            self.cells.push(c); self.marks.push(m); self.raws.push(r); self.styles.push(s);
            self.rows = 1;
        }
        self.remap_after_dim_change(0, at, -(removed as isize));
        self.finish(before, format!("{}", at + 1), false)
    }

    /// Delete a batch of duplicate 0-based row indices in a single pass:
    /// one remap and one `finish()` (one undo step).
    fn delete_rows_batch(&mut self, targets: &[usize]) {
        let mut rows: Vec<usize> = targets.to_vec();
        rows.sort_unstable();
        rows.dedup();
        rows.retain(|&r| r < self.rows);
        if rows.is_empty() { return; }
        let drop: HashSet<usize> = rows.iter().copied().collect();
        let old_rows = self.rows;
        let mut old_cells = std::mem::take(&mut self.cells).into_iter();
        let mut old_marks = std::mem::take(&mut self.marks).into_iter();
        let mut old_raws = std::mem::take(&mut self.raws).into_iter();
        let mut old_styles = std::mem::take(&mut self.styles).into_iter();
        self.cells = Vec::with_capacity(old_rows - drop.len());
        self.marks = Vec::with_capacity(old_rows - drop.len());
        self.raws = Vec::with_capacity(old_rows - drop.len());
        self.styles = Vec::with_capacity(old_rows - drop.len());
        for r in 0..old_rows {
            let c = old_cells.next().unwrap_or_default();
            let m = old_marks.next().unwrap_or_default();
            let rw = old_raws.next().unwrap_or_default();
            let s = old_styles.next().unwrap_or_default();
            if !drop.contains(&r) {
                self.cells.push(c);
                self.marks.push(m);
                self.raws.push(rw);
                self.styles.push(s);
            }
        }
        let keep = self.cells.len();
        if keep == 0 {
            let (c, m, r, s) = self.blank_row();
            self.cells.push(c); self.marks.push(m); self.raws.push(r); self.styles.push(s);
            self.rows = 1;
        } else {
            self.rows = keep;
        }
        // Descending contiguous runs keep every remap in original coordinate space.
        let mut runs: Vec<(usize, isize)> = Vec::new();
        for &r in rows.iter().rev() {
            if let Some(last) = runs.last_mut() {
                if last.0 == r + 1 {
                    last.0 = r;
                    last.1 -= 1;
                    continue;
                }
            }
            runs.push((r, -1));
        }
        for (at, delta) in runs {
            self.remap_after_dim_change(0, at, delta);
        }
    }

    pub fn insert_cols(&mut self, at: usize, count: usize) -> EditorPatch {
        let before = self.snapshot();
        let at = at.min(self.n_cols());
        let count = count.clamp(1, 50);
        for k in 0..count {
            self.cols.insert(at + k, format!("列{}", self.cols.len() + k + 1));
            for r in 0..self.rows {
                self.cells[r].insert(at + k, Cell::default());
                self.marks[r].insert(at + k, 0);
                self.raws[r].insert(at + k, None);
                self.styles[r].insert(at + k, CellStyle::default());
            }
        }
        self.remap_after_dim_change(1, at, count as isize);
        self.finish(before, cell_name(0, at), false)
    }

    pub fn delete_cols(&mut self, at: usize, count: usize) -> EditorPatch {
        let before = self.snapshot();
        let ncols = self.n_cols();
        let at = at.min(ncols.saturating_sub(1));
        let count = count.clamp(1, ncols.max(1)).min(ncols.saturating_sub(1).max(0));
        let count = if ncols <= 1 { 0 } else { count.min(ncols - 1) };
        let end = (at + count).min(ncols);
        let n = end - at;
        for _ in 0..n {
            self.cols.remove(at);
            for r in 0..self.rows {
                self.cells[r].remove(at);
                self.marks[r].remove(at);
                self.raws[r].remove(at);
                self.styles[r].remove(at);
            }
        }
        self.remap_after_dim_change(1, at, -(n as isize));
        self.finish(before, cell_name(0, at.min(self.n_cols().saturating_sub(1))), false)
    }

    /// V6.0 D-14: the single coordinate-remapping entry point after any row/column
    /// insertion or deletion (`axis`: 0 = row, 1 = column; `delta > 0` inserts, `< 0` deletes).
    /// Covers merges, comments, links, CF rules, validations, charts and sparklines.
    fn remap_after_dim_change(&mut self, axis: usize, at: usize, delta: isize) {
        if delta == 0 { return; }
        let n = if delta < 0 { (-delta) as usize } else { 0 };
        let d = if delta > 0 { delta as usize } else { 0 };
        let del_end = at + n;
        let max_r = self.rows.max(1);
        let max_c = self.n_cols().max(1);

        // 1. merges: match the historical insert/delete rules exactly.
        self.merges.retain_mut(|m| {
            let (s, e) = if axis == 0 { (m[0], m[2]) } else { (m[1], m[3]) };
            if delta > 0 {
                if s >= at {
                    if axis == 0 { m[0] += d; m[2] += d; } else { m[1] += d; m[3] += d; }
                } else if e >= at {
                    if axis == 0 { m[2] += d; } else { m[3] += d; }
                }
                true
            } else if e < at {
                true
            } else if s >= del_end {
                if axis == 0 { m[0] -= n; m[2] -= n; } else { m[1] -= n; m[3] -= n; }
                true
            } else {
                false
            }
        });

        // 2. comments / links (0-based `(r,c)` keys).
        remap_keys(&mut self.comments, axis, at, delta);
        remap_keys(&mut self.links, axis, at, delta);

        // 3. conditional formatting and validation ranges.
        self.cf_rules.retain_mut(|rule| match remap_range_span(
            if axis == 0 { rule.range[0] } else { rule.range[1] },
            if axis == 0 { rule.range[2] } else { rule.range[3] },
            at, delta,
        ) {
            Some((s, e)) => {
                if axis == 0 { rule.range[0] = s; rule.range[2] = e; }
                else { rule.range[1] = s; rule.range[3] = e; }
                true
            }
            None => false,
        });
        self.validations.retain_mut(|rule| match remap_range_span(
            if axis == 0 { rule.range[0] } else { rule.range[1] },
            if axis == 0 { rule.range[2] } else { rule.range[3] },
            at, delta,
        ) {
            Some((s, e)) => {
                if axis == 0 { rule.range[0] = s; rule.range[2] = e; }
                else { rule.range[1] = s; rule.range[3] = e; }
                true
            }
            None => false,
        });

        // 4. floating chart anchors: anchors falling in a deleted area remove the chart.
        self.charts.retain_mut(|ch| {
            let pos = if axis == 0 { ch.anchor_row } else { ch.anchor_col };
            match remap_pos(pos, at, delta) {
                Some(np) => {
                    if axis == 0 { ch.anchor_row = np; } else { ch.anchor_col = np; }
                    true
                }
                None => false,
            }
        });

        // 5. sparklines: 1-based placement and canonical single-row/column range.
        self.sparklines.retain_mut(|sp| {
            let pr = sp.r.saturating_sub(1);
            let pc = sp.c.saturating_sub(1);
            let pos = if axis == 0 { pr } else { pc };
            let Some(new_pos) = remap_pos(pos, at, delta) else { return false; };
            let (nr, nc) = if axis == 0 { (new_pos, pc) } else { (pr, new_pos) };
            sp.r = (nr + 1).min(max_r);
            sp.c = (nc + 1).min(max_c);
            let Some((_, (r0, c0), Some((r1, c1)))) = parse_named_ref(&sp.range) else {
                return false;
            };
            let (r0, r1) = if r0 <= r1 { (r0, r1) } else { (r1, r0) };
            let (c0, c1) = if c0 <= c1 { (c0, c1) } else { (c1, c0) };
            let (s, e) = if axis == 0 { (r0, r1) } else { (c0, c1) };
            let Some((ns, ne)) = remap_range_span(s, e, at, delta) else { return false; };
            let (nr0, nr1, nc0, nc1) = if axis == 0 { (ns, ne, c0, c1) } else { (r0, r1, ns, ne) };
            sp.range = if nr0 == nr1 && nc0 == nc1 {
                cell_name(nr0, nc0)
            } else {
                format!("{}:{}", cell_name(nr0, nc0), cell_name(nr1, nc1))
            };
            true
        });

        // 6. hidden row / column indices: 1-based → 0-based, remap, then 1-based again.
        // Hidden items inside a deleted run disappear; insertion at/before shifts them.
        let hidden_list = if axis == 0 { &self.hidden.rows } else { &self.hidden.cols };
        let bound = if axis == 0 { max_r } else { max_c };
        let mut mapped: Vec<u32> = hidden_list.iter().filter_map(|&idx| {
            remap_pos(idx.saturating_sub(1) as usize, at, delta)
                .map(|np| (np + 1).min(bound) as u32)
        }).collect();
        mapped.sort_unstable();
        mapped.dedup();
        if axis == 0 { self.hidden.rows = mapped; } else { self.hidden.cols = mapped; }

        // 7. table-style bands: remap the corresponding axis span; drop fully deleted bands.
        self.table_formats.retain_mut(|tf| match remap_range_span(
            if axis == 0 { tf.range[0] } else { tf.range[1] },
            if axis == 0 { tf.range[2] } else { tf.range[3] },
            at, delta,
        ) {
            Some((s, e)) => {
                if axis == 0 { tf.range[0] = s; tf.range[2] = e; }
                else { tf.range[1] = s; tf.range[3] = e; }
                true
            }
            None => false,
        });
    }

    /// V6.0 E1: delete duplicate rows inside a 1-based-inclusive selection expressed as
    /// 0-based `(r0,c0,r1,c1)`, comparing `key_cols` (0-based) via `styled_display`.
    /// The first occurrence is kept; one undo step restores values, styles, comments and
    /// object coordinates.
    pub fn remove_duplicates(
        &mut self,
        r0: usize,
        c0: usize,
        r1: usize,
        c1: usize,
        key_cols: &[usize],
        has_header: bool,
    ) -> AppResult<EditorPatch> {
        if key_cols.is_empty() {
            return Err(AppError::validation("请至少选择一列作为判定依据"));
        }
        let (r0, c0, r1, c1) = Self::norm_rect(r0, c0, r1, c1);
        let r1 = r1.min(self.rows.saturating_sub(1));
        let c1 = c1.min(self.n_cols().saturating_sub(1));
        if r0 > r1 || c0 > c1 || key_cols.iter().any(|&kc| kc < c0 || kc > c1) {
            return Err(AppError::validation("判定列超出选区范围"));
        }
        let sel = cell_name(r0, c0);
        let start = r0 + if has_header && r1 > r0 { 1 } else { 0 };
        let mut seen: HashSet<String> = HashSet::new();
        let mut drop_rows: Vec<usize> = Vec::new();
        for r in start..=r1 {
            let key = key_cols.iter()
                .map(|&kc| self.styled_display(r, kc))
                .collect::<Vec<String>>()
                .join("\u{1f}");
            if !seen.insert(key) {
                drop_rows.push(r);
            }
        }
        if drop_rows.is_empty() {
            let mut p = self.patch_ok(sel, false);
            p.duplicates_removed = 0;
            return Ok(p);
        }
        let before = self.snapshot();
        let removed = drop_rows.len() as u32;
        self.delete_rows_batch(&drop_rows);
        let mut p = self.finish(before, sel, false);
        p.duplicates_removed = removed;
        Ok(p)
    }

    /// V6.0 E7 / V6.2 E3: add an inline sparkline at 1-based `(r, c)` sourced from a
    /// single row/column of this sheet (`A1:A5` / `B2:F2`). Four kinds are supported.
    pub fn spark_add(
        &mut self,
        r: usize,
        c: usize,
        range: &str,
        kind: &str,
        color: &str,
        markers: bool,
        opts: Option<SparkOpts>,
    ) -> AppResult<EditorPatch> {
        let k = kind.trim();
        if !matches!(k, "line" | "column" | "winloss" | "stacked") {
            return Err(AppError::validation("不支持的迷你图类型（line/column/winloss/stacked）"));
        }
        let col = color.trim();
        if !is_hex_color(col) {
            return Err(AppError::validation("迷你图颜色无效（应为 #RRGGBB）"));
        }
        let o = opts.unwrap_or_default();
        let axis = o.axis_label.unwrap_or_else(|| "none".into());
        if !matches!(axis.as_str(), "" | "none" | "minmax" | "firstlast") {
            return Err(AppError::validation("迷你图坐标轴标签非法"));
        }
        let axis_label = if axis.is_empty() { "none".to_string() } else { axis };
        let theme = o.theme.unwrap_or_default();
        if !matches!(theme.as_str(), "" | "blue" | "green" | "orange" | "red" | "gray" | "gradient") {
            return Err(AppError::validation("迷你图主题非法"));
        }
        let bad_range = || AppError::validation("迷你图数据范围无效（仅支持本表单行或单列，如 B2:B13）");
        let (sheet, (r0, c0), Some((r1, c1))) = parse_named_ref(range.trim()).ok_or_else(bad_range)? else {
            return Err(bad_range());
        };
        if sheet.is_some() { return Err(bad_range()); }
        let (r0, r1) = if r0 <= r1 { (r0, r1) } else { (r1, r0) };
        let (c0, c1) = if c0 <= c1 { (c0, c1) } else { (c1, c0) };
        if (r0 == r1) == (c0 == c1) { return Err(bad_range()); }
        let n_points = if r0 == r1 { c1 - c0 + 1 } else { r1 - r0 + 1 };
        if n_points > 64 {
            return Err(AppError::validation("迷你图数据范围不能超过 64 个点"));
        }
        if r1 >= self.rows || c1 >= self.n_cols() { return Err(bad_range()); }
        if r == 0 || c == 0 || r > self.rows || c > self.n_cols() {
            return Err(AppError::validation("迷你图放置单元格超出范围"));
        }
        let pr = r - 1;
        let pc = c - 1;
        if pr >= r0 && pr <= r1 && pc >= c0 && pc <= c1 {
            return Err(AppError::validation("迷你图数据范围与放置单元格重叠"));
        }
        if self.sparklines.len() >= 200 {
            return Err(AppError::validation("迷你图数量超过上限 200"));
        }
        let canonical = if r0 == r1 && c0 == c1 {
            cell_name(r0, c0)
        } else {
            format!("{}:{}", cell_name(r0, c0), cell_name(r1, c1))
        };
        let id = self.sparklines.iter().map(|s| s.id).max().unwrap_or(0) + 1;
        let before = self.snapshot();
        self.sparklines.push(SheetSpark {
            id, r, c, range: canonical, kind: k.to_string(), color: col.to_string(), markers,
            show_axes: o.show_axes, high_low: o.high_low, axis_label, theme,
        });
        Ok(self.finish(before, cell_name(pr, pc), false))
    }

    /// V6.0 E7: remove one sparkline by id.
    pub fn spark_remove(&mut self, id: u32) -> AppResult<EditorPatch> {
        let pos = self.sparklines.iter().position(|s| s.id == id)
            .ok_or_else(|| AppError::validation("迷你图不存在"))?;
        let before = self.snapshot();
        self.sparklines.remove(pos);
        Ok(self.finish(before, String::new(), false))
    }

    /// V6.0 E6 / V6.2 E1: toggle sheet protection, recording password hash and allowed
    /// operations. Goes through `finish_core` so protecting/unprotecting is one undo step.
    pub fn set_protected(&mut self, on: bool, hash: String, allow: u32) -> EditorPatch {
        let before = self.snapshot();
        let transition = on && (allow & PROTECT_ALLOW_PROTECT_UNDO) != 0;
        self.protected = on;
        self.protect_hash = hash;
        self.protect_allow = allow;
        self.finish_core(before, String::new(), false, transition)
    }

    /// Single-key sort (V5.1 signature preserved; delegates to `sort_multi`).
    pub fn sort_range(&mut self, r0: usize, c0: usize, r1: usize, c1: usize, col: usize, asc: bool) -> EditorPatch {
        self.sort_multi(r0, c0, r1, c1, &[(col, asc)], false)
    }

    /// V5.2 M6: stable multi-key sort with optional header row preservation.
    /// `keys` are 0-based `(col, asc)` tuples evaluated in priority order.
    pub fn sort_multi(&mut self, r0: usize, c0: usize, r1: usize, c1: usize, keys: &[(usize, bool)], has_header: bool) -> EditorPatch {
        let (r0, _, r1, c1) = Self::norm_rect(r0, c0, r1, c1);
        let before = self.snapshot();
        let r1 = r1.min(self.rows.saturating_sub(1));
        let keys: Vec<(usize, bool)> = keys.iter()
            .map(|&(col, asc)| (col.min(self.n_cols().saturating_sub(1)), asc))
            .collect();
        let sel = cell_name(r0, keys.first().map(|(c, _)| *c).unwrap_or(c0));
        let start = if has_header && r1 > r0 { r0 + 1 } else { r0 };
        let mut order: Vec<usize> = (start..=r1).collect();
        let key_of = |m: &SheetModel, r: usize, col: usize| -> (f64, String) {
            let cell = &m.cells[r][col];
            let num = if cell.value.is_finite() { cell.value } else { f64::NAN };
            (num, m.styled_display(r, col).to_lowercase())
        };
        order.sort_by(|&a, &b| {
            for &(col, asc) in &keys {
                let (na, sa) = key_of(self, a, col);
                let (nb, sb) = key_of(self, b, col);
                let ord = match (na.is_finite(), nb.is_finite()) {
                    (true, true) => na.partial_cmp(&nb).unwrap_or(std::cmp::Ordering::Equal),
                    (true, false) => std::cmp::Ordering::Less,
                    (false, true) => std::cmp::Ordering::Greater,
                    _ => sa.cmp(&sb),
                };
                let ord = if asc { ord } else { ord.reverse() };
                if ord != std::cmp::Ordering::Equal { return ord; }
            }
            std::cmp::Ordering::Equal
        });
        let old_cells: Vec<Vec<Cell>> = (start..=r1).map(|r| self.cells[r].clone()).collect();
        let old_marks: Vec<Vec<u8>> = (start..=r1).map(|r| self.marks[r].clone()).collect();
        let old_raws: Vec<Vec<Option<String>>> = (start..=r1).map(|r| self.raws[r].clone()).collect();
        let old_styles: Vec<Vec<CellStyle>> = (start..=r1).map(|r| self.styles[r].clone()).collect();
        let old_comments: Vec<HashMap<usize, String>> = (start..=r1).map(|r| {
            self.comments.iter().filter(|((rr, _), _)| *rr == r).map(|((_, c), v)| (*c, v.clone())).collect()
        }).collect();
        let old_links: Vec<HashMap<usize, CellLink>> = (start..=r1).map(|r| {
            self.links.iter().filter(|((rr, _), _)| *rr == r).map(|((_, c), v)| (*c, v.clone())).collect()
        }).collect();
        for (idx, &src) in order.iter().enumerate() {
            let dst = start + idx;
            let oi = src - start;
            self.cells[dst] = old_cells[oi].clone();
            self.marks[dst] = old_marks[oi].clone();
            self.raws[dst] = old_raws[oi].clone();
            self.styles[dst] = old_styles[oi].clone();
            self.comments.retain(|(rr, _), _| *rr != dst);
            for (&c, v) in &old_comments[oi] { self.comments.insert((dst, c), v.clone()); }
            self.links.retain(|(rr, _), _| *rr != dst);
            for (&c, v) in &old_links[oi] { self.links.insert((dst, c), v.clone()); }
        }
        self.finish(before, sel, false)
    }

    pub fn find_all(&self, query: &str, match_case: bool) -> Vec<[usize; 2]> {
        self.find_all_adv(query, match_case, "text", true)
    }

    /// V5.2 M6: advanced find supporting `text` | `regex` | `wildcard` and formula-text search.
    pub fn find_all_adv(&self, query: &str, match_case: bool, mode: &str, include_formulas: bool) -> Vec<[usize; 2]> {
        let mut out = Vec::new();
        if query.is_empty() { return out; }
        let rx = match mode {
            "regex" => match compile_rx(query, !match_case) {
                Ok(p) => Some(p),
                Err(_) => return out,
            },
            "wildcard" => match compile_rx(&wildcard_to_regex(query), !match_case) {
                Ok(p) => Some(p),
                Err(_) => return out,
            },
            _ => None,
        };
        let q = if match_case { query.to_string() } else { query.to_lowercase() };
        for r in 0..self.rows {
            for c in 0..self.n_cols() {
                let is_formula = self.cells[r][c].kind == CellKind::Formula;
                if is_formula && !include_formulas { continue; }
                let hay = if is_formula {
                    self.cells[r][c].raw.clone()
                } else {
                    raw_or_display(self, r, c)
                };
                let hit = if let Some(ref prog) = rx {
                    find_rx(prog, &hay).is_some()
                } else if match_case {
                    hay.contains(&q)
                } else {
                    hay.to_lowercase().contains(&q)
                };
                if hit { out.push([r + 1, c + 1]); }
            }
        }
        out
    }

    pub fn replace_all(&mut self, query: &str, replace: &str, match_case: bool) -> EditorPatch {
        self.replace_all_adv(query, replace, match_case, "text", false)
    }

    /// V5.2 M6: advanced replace supporting `text` | `regex` | `wildcard` and formula text.
    pub fn replace_all_adv(&mut self, query: &str, replace: &str, match_case: bool, mode: &str, include_formulas: bool) -> EditorPatch {
        let before = self.snapshot();
        if query.is_empty() {
            return self.patch_ok(String::new(), false);
        }
        let rx = match mode {
            "regex" => match compile_rx(query, !match_case) {
                Ok(p) => Some(p),
                Err(e) => return self.err_patch(String::new(), e.message, 0),
            },
            "wildcard" => match compile_rx(&wildcard_to_regex(query), !match_case) {
                Ok(p) => Some(p),
                Err(e) => return self.err_patch(String::new(), e.message, 0),
            },
            _ => None,
        };
        let q = if match_case { query.to_string() } else { query.to_lowercase() };
        let rows = self.rows;
        let cols = self.n_cols();
        let mut any = false;
        for r in 0..rows {
            for c in 0..cols {
                let is_formula = self.cells[r][c].kind == CellKind::Formula;
                if is_formula && !include_formulas { continue; }
                let orig = if is_formula {
                    self.cells[r][c].raw.clone()
                } else {
                    self.raws[r][c].clone().unwrap_or_else(|| self.styled_display(r, c))
                };
                let next = if let Some(ref prog) = rx {
                    replace_rx(prog, &orig, replace)
                } else if match_case {
                    orig.replace(query, replace)
                } else {
                    replace_ci(&orig, query, replace)
                };
                if next != orig {
                    if let Err(e) = self.assign_cell(r, c, &next, false) {
                        self.restore(&before);
                        return self.err_patch(String::new(), e.message, e.pos);
                    }
                    any = true;
                }
            }
        }
        if !any {
            return self.patch_ok(String::new(), false);
        }
        self.finish(before, String::new(), false)
    }

    fn restore_and_mark(&mut self, cur: Snapshot, target: Snapshot) -> EditorPatch {
        self.restore(&target);
        let changed = self.diff_changes(&cur, &target);
        let mut p = self.patch_ok(String::new(), false);
        p.changed = changed;
        p
    }

    pub fn undo(&mut self) -> EditorPatch {
        if let Some(h) = self.undo.pop() {
            let cur = self.snapshot();
            let patch = self.restore_and_mark(cur, h.before.clone());
            self.redo.push(h);
            let mut p = patch;
            p.undo_depth = self.undo.len();
            p.redo_depth = self.redo.len();
            p.n_edits = self.n_edits;
            return p;
        }
        self.patch_ok(String::new(), false)
    }

    pub fn redo(&mut self) -> EditorPatch {
        if let Some(h) = self.redo.pop() {
            let cur = self.snapshot();
            let patch = self.restore_and_mark(cur, h.after.clone());
            self.undo.push(h);
            let mut p = patch;
            p.undo_depth = self.undo.len();
            p.redo_depth = self.redo.len();
            p.n_edits = self.n_edits;
            return p;
        }
        self.patch_ok(String::new(), false)
    }

    /// V6.3 E1: jump to a 1-based undo stack position without pushing a new `Hist`.
    /// Tail histories are moved into `redo` in their original order so consecutive
    /// `redo()` calls walk forward to the latest state (D-63-05).
    pub fn jump_history(&mut self, idx: u32) -> AppResult<EditorPatch> {
        let n = self.undo.len();
        if idx == 0 || idx as usize > n {
            return Err(AppError::validation("历史索引越界"));
        }
        let pos = idx as usize - 1;
        let cur = self.snapshot();
        let target = self.undo[pos].before.clone();
        // Keep `redo.top()` as the earliest undone step (`undo[pos]`) so that consecutive
        // `editor_redo()` calls advance one state at a time up to the latest `Hist.after`,
        // preserving the standard `editor_undo`/`editor_redo` stack contract.
        let tail: Vec<Hist> = self.undo.split_off(pos);
        for h in tail.into_iter().rev() {
            self.redo.push(h);
        }
        let mut patch = self.restore_and_mark(cur, target);
        self.protect_transition_undo = (self.protect_allow & PROTECT_ALLOW_PROTECT_UNDO) != 0;
        patch.undo_depth = self.undo.len();
        patch.redo_depth = self.redo.len();
        patch.n_edits = self.n_edits;
        Ok(patch)
    }

    /// V6.3 E2: distinct display values of a 1-based column (stable first-seen order).
    pub fn slicer_unique_values(&self, col: usize) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        if col == 0 || col > self.n_cols() { return out; }
        for r in 0..self.rows {
            let v = self.styled_display(r, col - 1);
            if !out.contains(&v) { out.push(v); }
        }
        out
    }

    fn next_slicer_id(&self) -> String {
        for k in 1..=8 {
            let id = format!("sl_{}", k);
            if !self.slicers.iter().any(|s| s.id == id) { return id; }
        }
        let mut k = self.slicers.len() + 1;
        loop {
            let id = format!("sl_{}", k);
            if !self.slicers.iter().any(|s| s.id == id) { return id; }
            k += 1;
        }
    }

    /// V6.3 E2: create one slicer card (one undo step). Limits: ≤8 cards, ≤200 unique values.
    pub fn slicer_add(&mut self, col: usize, title: Option<String>) -> AppResult<EditorPatch> {
        if col == 0 || col > self.n_cols() {
            return Err(AppError::validation("切片器列号越界"));
        }
        let title = title.unwrap_or_else(|| self.cols[col - 1].clone());
        let title = title.trim().to_string();
        if title.is_empty() {
            return Err(AppError::validation("切片器标题不能为空"));
        }
        if self.slicers.len() >= 8 {
            return Err(AppError::validation("切片器数量超过上限 8"));
        }
        if self.slicers.iter().any(|s| s.col == col) {
            return Err(AppError::validation("该列已存在切片器"));
        }
        let all = self.slicer_unique_values(col);
        if all.len() > 200 {
            return Err(AppError::validation("切片器唯一值超过上限 200"));
        }
        let before = self.snapshot();
        self.slicers.push(SlicerSpec {
            id: self.next_slicer_id(),
            col,
            title,
            selected: all,
        });
        Ok(self.finish(before, String::new(), false))
    }

    /// V6.3 E2: remove one slicer card by id (one undo step).
    pub fn slicer_remove(&mut self, id: &str) -> AppResult<EditorPatch> {
        let pos = self.slicers.iter().position(|s| s.id == id)
            .ok_or_else(|| AppError::validation("切片器不存在"))?;
        let before = self.snapshot();
        self.slicers.remove(pos);
        Ok(self.finish(before, String::new(), false))
    }

    /// V6.3 E2: update the selected values of one slicer (one undo step).
    /// Empty `selected` is equivalent to all values of the column.
    pub fn slicer_select(&mut self, id: &str, selected: Vec<String>) -> AppResult<EditorPatch> {
        let pos = self.slicers.iter().position(|s| s.id == id)
            .ok_or_else(|| AppError::validation("切片器不存在"))?;
        let col = self.slicers[pos].col;
        let all = self.slicer_unique_values(col);
        let mut clean: Vec<String> = Vec::new();
        for v in selected {
            if !all.contains(&v) {
                return Err(AppError::validation("切片器选中值不属于该列"));
            }
            if !clean.contains(&v) { clean.push(v); }
        }
        let before = self.snapshot();
        self.slicers[pos].selected = clean;
        Ok(self.finish(before, String::new(), false))
    }

    /// Re-evaluate all formula cells on the sheet (single-sheet context).
    pub fn recalculate(&mut self) {
        self.recalculate_ctx(None, 0);
    }

    /// V5.1: re-evaluate formulas using the workbook for cross-sheet references.
    pub fn recalculate_with_book(&mut self, book: &crate::state::WorkbookModel) {
        self.recalculate_ctx(Some(book), book.active);
    }

    /// V5.1: re-evaluate a specific sheet in the workbook (correct cache/visiting index).
    pub fn recalculate_in_workbook(&mut self, book: &crate::state::WorkbookModel, sheet_idx: usize) {
        self.recalculate_ctx(Some(book), sheet_idx);
    }

    fn recalculate_ctx(&mut self, book: Option<&crate::state::WorkbookModel>, sheet_idx: usize) {
        let rows = self.rows;
        let cols = self.n_cols();
        let mut computed: HashMap<(usize, usize, usize), V> = HashMap::new();
        for r in 0..rows {
            for c in 0..cols {
                if self.cells[r][c].kind == CellKind::Formula {
                    let mut visiting: HashSet<(usize, usize, usize)> = HashSet::new();
                    let ast = match parse_formula_with_names(self.cells[r][c].raw.trim_start_matches('='), &self.defined_names) {
                        Ok(a) => a,
                        Err(_) => {
                            computed.insert((sheet_idx, r, c), V::Err(CellErr::Value));
                            continue;
                        }
                    };
                    let v = eval_ast(&ast, r, c, self, book, sheet_idx, &mut computed, &mut visiting);
                    computed.insert((sheet_idx, r, c), v);
                }
            }
        }
        for r in 0..rows {
            for c in 0..cols {
                if self.cells[r][c].kind == CellKind::Formula {
                    if let Some(v) = computed.get(&(sheet_idx, r, c)).cloned() {
                        match v {
                            V::Num(n) => {
                                self.cells[r][c].value = n;
                                self.cells[r][c].err = None;
                                self.cells[r][c].display = fmt_cell_num(n);
                            }
                            V::Text(s) => {
                                self.cells[r][c].value = f64::NAN;
                                self.cells[r][c].err = None;
                                self.cells[r][c].display = s;
                            }
                            V::Bool(b) => {
                                self.cells[r][c].value = if b { 1.0 } else { 0.0 };
                                self.cells[r][c].err = None;
                                self.cells[r][c].display = if b { "TRUE".into() } else { "FALSE".into() };
                            }
                            V::Err(e) => {
                                self.cells[r][c].value = f64::NAN;
                                self.cells[r][c].err = Some(e);
                                self.cells[r][c].display = e.text().to_string();
                            }
                            V::Blank => {
                                self.cells[r][c].value = 0.0;
                                self.cells[r][c].display = "0".into();
                            }
                        }
                    }
                }
            }
        }
    }

    /// Convert the sheet into result-style rows (used when the edit copy is applied).
    pub fn to_result_rows(&self) -> Vec<ResultRowView> {
        let mut out = Vec::with_capacity(self.rows);
        for r in 0..self.rows {
            let variable = if self.n_cols() > 0 { self.styled_display(r, 0) } else { String::new() };
            let label = if self.n_cols() > 1 { self.styled_display(r, 1) } else { String::new() };
            let display = if self.n_cols() > 2 { self.styled_display(r, 2) } else { String::new() };
            if variable.is_empty() && label.is_empty() && display.is_empty() {
                continue;
            }
            let numcell = self.cells[r].get(2);
            let val = numcell.and_then(|c| if c.err.is_none() && c.value.is_finite() { Some(c.value) } else { None });
            out.push(ResultRowView {
                variable,
                metric_key: "edited".into(),
                label: label.clone(),
                label_en: label,
                value: val,
                display: display.clone(),
                num: val,
                group: "edited".into(),
            });
        }
        out
    }
}

fn raw_or_display(m: &SheetModel, r: usize, c: usize) -> String {
    if let Some(raw) = m.raws[r][c].as_ref() {
        return raw.clone();
    }
    m.styled_display(r, c)
}

fn replace_ci(hay: &str, needle: &str, rep: &str) -> String {
    let lower = hay.to_lowercase();
    let nl = needle.to_lowercase();
    let mut out = String::new();
    let mut pos = 0usize;
    while let Some(idx) = lower[pos..].find(&nl) {
        let abs = pos + idx;
        out.push_str(&hay[pos..abs]);
        out.push_str(rep);
        pos = abs + nl.len();
        if nl.is_empty() { break; }
    }
    out.push_str(&hay[pos..]);
    out
}

/* ------------------------------------------------------------------ V5.2 M6: safe regex engine (no new crates) */
#[derive(Debug, Clone)]
enum RxChar {
    Any,
    Lit(char),
    Set { neg: bool, ranges: Vec<(char, char)> },
    Digit(bool),
    Word(bool),
    Space(bool),
}

impl RxChar {
    fn matches(&self, c: char, ci: bool) -> bool {
        let hit = match self {
            RxChar::Any => c != '\n',
            RxChar::Lit(x) => if ci {
                c.to_lowercase().eq(x.to_lowercase())
            } else {
                c == *x
            },
            RxChar::Set { neg, ranges } => {
                let in_set = ranges.iter().any(|(a, b)| c >= *a && c <= *b)
                    || (ci && c.is_ascii_alphabetic() && ranges.iter().any(|(a, b)| {
                        let lo = a.to_ascii_lowercase();
                        let hi = b.to_ascii_lowercase();
                        let cc = c.to_ascii_lowercase();
                        cc >= lo && cc <= hi
                    }));
                if *neg { !in_set } else { in_set }
            }
            RxChar::Digit(pos) => c.is_ascii_digit() == *pos,
            RxChar::Word(pos) => (c.is_alphanumeric() || c == '_') == *pos,
            RxChar::Space(pos) => c.is_whitespace() == *pos,
        };
        hit
    }
}

#[derive(Debug, Clone)]
enum RxNode {
    Empty,
    Ch(RxChar),
    Seq(Vec<RxNode>),
    Alt(Vec<RxNode>),
    Repeat(Box<RxNode>, usize, Option<usize>),
    Group(usize, Box<RxNode>),
    Start,
    End,
}

struct RxParser {
    cs: Vec<char>,
    pos: usize,
    groups: usize,
}

impl RxParser {
    fn err() -> AppError {
        AppError::validation("正则表达式无效")
    }
    fn peek(&self) -> Option<char> {
        self.cs.get(self.pos).copied()
    }
    fn alt(&mut self) -> Result<RxNode, AppError> {
        let mut parts = vec![self.seq()?];
        while self.peek() == Some('|') {
            self.pos += 1;
            parts.push(self.seq()?);
        }
        Ok(if parts.len() == 1 { parts.remove(0) } else { RxNode::Alt(parts) })
    }
    fn seq(&mut self) -> Result<RxNode, AppError> {
        let mut parts = Vec::new();
        while let Some(c) = self.peek() {
            if c == '|' || c == ')' { break; }
            parts.push(self.quant()?);
        }
        Ok(if parts.is_empty() { RxNode::Empty } else { RxNode::Seq(parts) })
    }
    fn quant(&mut self) -> Result<RxNode, AppError> {
        let mut node = self.atom()?;
        match self.peek() {
            Some('*') => { self.pos += 1; node = RxNode::Repeat(Box::new(node), 0, None); }
            Some('+') => { self.pos += 1; node = RxNode::Repeat(Box::new(node), 1, None); }
            Some('?') => { self.pos += 1; node = RxNode::Repeat(Box::new(node), 0, Some(1)); }
            Some('{') => {
                let save = self.pos;
                self.pos += 1;
                let mut lo = String::new();
                while let Some(c) = self.peek() {
                    if c.is_ascii_digit() { lo.push(c); self.pos += 1; } else { break; }
                }
                if lo.is_empty() { return Err(Self::err()); }
                let min: usize = lo.parse().map_err(|_| Self::err())?;
                let max = if self.peek() == Some(',') {
                    self.pos += 1;
                    let mut hi = String::new();
                    while let Some(c) = self.peek() {
                        if c.is_ascii_digit() { hi.push(c); self.pos += 1; } else { break; }
                    }
                    if hi.is_empty() { None } else { Some(hi.parse::<usize>().map_err(|_| Self::err())?) }
                } else {
                    Some(min)
                };
                if self.peek() != Some('}') { self.pos = save; return Err(Self::err()); }
                self.pos += 1;
                if max.map(|m| m < min).unwrap_or(false) || min > 1000 || max.unwrap_or(0) > 1000 {
                    return Err(Self::err());
                }
                node = RxNode::Repeat(Box::new(node), min, max);
            }
            _ => {}
        }
        Ok(node)
    }
    fn atom(&mut self) -> Result<RxNode, AppError> {
        let c = self.peek().ok_or_else(Self::err)?;
        self.pos += 1;
        match c {
            '.' => Ok(RxNode::Ch(RxChar::Any)),
            '^' => Ok(RxNode::Start),
            '$' => Ok(RxNode::End),
            '(' => {
                self.groups += 1;
                let id = self.groups;
                if self.peek() == Some('?') && self.cs.get(self.pos + 1) == Some(&':') {
                    self.pos += 2;
                    let inner = self.alt()?;
                    if self.peek() != Some(')') { return Err(Self::err()); }
                    self.pos += 1;
                    return Ok(inner);
                }
                let inner = self.alt()?;
                if self.peek() != Some(')') { return Err(Self::err()); }
                self.pos += 1;
                Ok(RxNode::Group(id, Box::new(inner)))
            }
            '[' => self.class(),
            '\\' => {
                let e = self.peek().ok_or_else(Self::err)?;
                self.pos += 1;
                Ok(RxNode::Ch(match e {
                    'd' => RxChar::Digit(true),
                    'D' => RxChar::Digit(false),
                    'w' => RxChar::Word(true),
                    'W' => RxChar::Word(false),
                    's' => RxChar::Space(true),
                    'S' => RxChar::Space(false),
                    'n' => RxChar::Lit('\n'),
                    't' => RxChar::Lit('\t'),
                    other => RxChar::Lit(other),
                }))
            }
            '*' | '+' | '?' | ')' | '{' | '}' => Err(Self::err()),
            other => Ok(RxNode::Ch(RxChar::Lit(other))),
        }
    }
    fn class(&mut self) -> Result<RxNode, AppError> {
        let neg = if self.peek() == Some('^') { self.pos += 1; true } else { false };
        let mut ranges: Vec<(char, char)> = Vec::new();
        let mut first = true;
        loop {
            let c = self.peek().ok_or_else(Self::err)?;
            if c == ']' && !first { self.pos += 1; break; }
            first = false;
            self.pos += 1;
            let a = if c == '\\' {
                let e = self.peek().ok_or_else(Self::err)?;
                self.pos += 1;
                match e {
                    'd' | 'w' | 's' | 'D' | 'W' | 'S' => {
                        let cc = match e {
                            'd' => RxChar::Digit(true), 'D' => RxChar::Digit(false),
                            'w' => RxChar::Word(true), 'W' => RxChar::Word(false),
                            's' => RxChar::Space(true), _ => RxChar::Space(false),
                        };
                        // shorthand classes inside [...] are emitted as separate alternation via literal fallback
                        ranges.push(('0', '9'));
                        let _ = cc;
                        continue;
                    }
                    'n' => '\n', 't' => '\t', other => other,
                }
            } else { c };
            if self.peek() == Some('-') && self.cs.get(self.pos + 1) != Some(&']') {
                self.pos += 1;
                let b = self.peek().ok_or_else(Self::err)?;
                self.pos += 1;
                let b = if b == '\\' {
                    let e = self.peek().ok_or_else(Self::err)?;
                    self.pos += 1;
                    match e { 'n' => '\n', 't' => '\t', other => other }
                } else { b };
                if b < a { return Err(Self::err()); }
                ranges.push((a, b));
            } else {
                ranges.push((a, a));
            }
        }
        if ranges.is_empty() { return Err(Self::err()); }
        Ok(RxNode::Ch(RxChar::Set { neg, ranges }))
    }
}

#[derive(Debug, Clone)]
enum RxInst {
    Ch(RxChar, bool),
    Split(usize, usize),
    Jmp(usize),
    Save(usize),
    Start,
    End,
    Match,
}

fn rgx_emit(node: &RxNode, prog: &mut Vec<RxInst>, ci: bool) -> Result<(), AppError> {
    match node {
        RxNode::Empty => {}
        RxNode::Ch(c) => prog.push(RxInst::Ch(c.clone(), ci)),
        RxNode::Start => prog.push(RxInst::Start),
        RxNode::End => prog.push(RxInst::End),
        RxNode::Seq(v) => for n in v { rgx_emit(n, prog, ci)?; },
        RxNode::Group(id, inner) => {
            prog.push(RxInst::Save(id * 2));
            rgx_emit(inner, prog, ci)?;
            prog.push(RxInst::Save(id * 2 + 1));
        }
        RxNode::Alt(alts) => {
            let mut jmps = Vec::new();
            for (i, a) in alts.iter().enumerate() {
                if i + 1 < alts.len() {
                    let sp = prog.len();
                    prog.push(RxInst::Split(sp + 1, 0));
                    rgx_emit(a, prog, ci)?;
                    let jp = prog.len();
                    prog.push(RxInst::Jmp(0));
                    jmps.push(jp);
                    let next = prog.len();
                    if let RxInst::Split(_, ref mut b) = prog[sp] { *b = next; }
                } else {
                    rgx_emit(a, prog, ci)?;
                }
            }
            let done = prog.len();
            for jp in jmps { prog[jp] = RxInst::Jmp(done); }
        }
        RxNode::Repeat(inner, min, max) => {
            for _ in 0..*min { rgx_emit(inner, prog, ci)?; }
            match max {
                None => {
                    let sp = prog.len();
                    prog.push(RxInst::Split(sp + 1, 0));
                    rgx_emit(inner, prog, ci)?;
                    prog.push(RxInst::Jmp(sp));
                    let next = prog.len();
                    if let RxInst::Split(_, ref mut b) = prog[sp] { *b = next; }
                }
                Some(m) => {
                    for _ in *min..*m {
                        let sp = prog.len();
                        prog.push(RxInst::Split(sp + 1, 0));
                        rgx_emit(inner, prog, ci)?;
                        let next = prog.len();
                        if let RxInst::Split(_, ref mut b) = prog[sp] { *b = next; }
                    }
                }
            }
        }
    }
    Ok(())
}

fn compile_rx(pattern: &str, ci: bool) -> Result<Vec<RxInst>, AppError> {
    let mut p = RxParser { cs: pattern.chars().collect(), pos: 0, groups: 0 };
    let ast = p.alt()?;
    if p.pos != p.cs.len() { return Err(AppError::validation("正则表达式无效")); }
    let mut prog = Vec::new();
    rgx_emit(&ast, &mut prog, ci)?;
    prog.push(RxInst::Match);
    Ok(prog)
}

fn wildcard_to_regex(pat: &str) -> String {
    let mut out = String::new();
    for c in pat.chars() {
        match c {
            '*' => out.push_str(".*"),
            '?' => out.push('.'),
            other => {
                if "\\.^$|()[]{}*+?".contains(other) { out.push('\\'); }
                out.push(other);
            }
        }
    }
    out
}

/// Backtracking VM with a step budget (never hangs on catastrophic patterns).
fn rx_run(prog: &[RxInst], cs: &[char], start: usize) -> Option<(usize, Vec<Option<usize>>)> {
    let mut slots = vec![None; 20];
    let mut stack: Vec<(usize, usize, Vec<Option<usize>>)> = vec![(0, start, slots.clone())];
    let mut steps = 0usize;
    while let Some((mut pc, mut pos, mut caps)) = stack.pop() {
        steps += 1;
        if steps > 200_000 { return None; }
        loop {
            match &prog[pc] {
                RxInst::Match => {
                    slots = caps;
                    return Some((pos, slots));
                }
                RxInst::Ch(cc, ci) => {
                    if pos < cs.len() && cc.matches(cs[pos], *ci) {
                        pc += 1;
                        pos += 1;
                    } else {
                        break;
                    }
                }
                RxInst::Split(a, b) => {
                    let (a, b) = (*a, *b);
                    stack.push((b, pos, caps.clone()));
                    pc = a;
                }
                RxInst::Jmp(t) => pc = *t,
                RxInst::Save(i) => {
                    let i = *i;
                    if i < caps.len() { caps[i] = Some(pos); }
                    pc += 1;
                }
                RxInst::Start => { if pos == 0 { pc += 1; } else { break; } }
                RxInst::End => { if pos == cs.len() { pc += 1; } else { break; } }
            }
        }
    }
    None
}

fn find_rx(prog: &[RxInst], text: &str) -> Option<(usize, usize, Vec<Option<usize>>)> {
    let cs: Vec<char> = text.chars().collect();
    for start in 0..=cs.len() {
        if let Some((end, caps)) = rx_run(prog, &cs, start) {
            return Some((start, end, caps));
        }
    }
    None
}

fn replace_rx(prog: &[RxInst], text: &str, rep: &str) -> String {
    let cs: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut pos = 0usize;
    while pos < cs.len() {
        if let Some((end, caps)) = rx_run(prog, &cs, pos) {
            let mut i = 0usize;
            let rc: Vec<char> = rep.chars().collect();
            while i < rc.len() {
                if rc[i] == '$' && i + 1 < rc.len() && rc[i + 1].is_ascii_digit() {
                    let g = rc[i + 1].to_digit(10).unwrap_or(0) as usize;
                    let span = if g == 0 { Some((pos, end)) } else {
                        match (caps.get(g * 2), caps.get(g * 2 + 1)) {
                            (Some(Some(a)), Some(Some(b))) => Some((*a, *b)),
                            _ => None,
                        }
                    };
                    if let Some((a, b)) = span {
                        if b >= a && b <= cs.len() { for ch in &cs[a..b] { out.push(*ch); } }
                    }
                    i += 2;
                } else {
                    out.push(rc[i]);
                    i += 1;
                }
            }
            pos = end.max(pos + 1);
        } else {
            out.push(cs[pos]);
            pos += 1;
        }
    }
    out
}

/// V5.3 M5: approximate character width (CJK counts as 2 half-width units).
fn display_units(s: &str) -> f64 {
    s.chars().map(|c| if c as u32 > 255 { 2.0 } else { 1.0 }).sum()
}

fn fmt_cell_num(n: f64) -> String {
    if !n.is_finite() {
        return "#NUM!".into();
    }
    let s = format!("{:.6}", n);
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s.is_empty() || s == "-0" {
        "0".into()
    } else {
        s.to_string()
    }
}

/// True for `#RRGGBB` colour strings.
pub fn is_hex_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

/// V6.0 E8/E9: allow-listed font families (anything else falls back to default `""`).
pub const FONT_SAFE_LIST: [&str; 5] = ["等线", "微软雅黑", "宋体", "黑体", "Consolas"];

/// V5.4 M6: chart kinds supported by `ui/js/charts/render.js` for in-sheet objects.
pub const CHART_KINDS: [&str; 7] = ["bar", "line", "area", "pie", "scatter", "histogram", "doughnut"];

fn chart_kind_ok(kind: &str) -> bool {
    CHART_KINDS.contains(&kind)
}

/// V5.4 M6: source must be a real range: `A1:C5`, `Sheet!A1:C5` or `'My Sheet'!A1:C5`.
fn chart_source_ok(src: &str) -> bool {
    if src.is_empty() || src.len() > 160 { return false; }
    match parse_named_ref(src) {
        Some((_, _, Some(_))) => true,
        _ => false,
    }
}

fn norm_chart_dim(v: f64, fallback: f64, lo: f64, hi: f64) -> f64 {
    if v.is_finite() && v > 0.0 { v.clamp(lo, hi) } else { fallback }
}

/// Parse a date text (ISO `YYYY-MM-DD` or an Excel serial) into a day count for validation.
fn parse_date_days(s: &str) -> Option<f64> {
    use chrono::{Datelike, NaiveDate};
    let t = s.trim();
    if let Some(d) = NaiveDate::parse_from_str(t, "%Y-%m-%d").ok() {
        let base = NaiveDate::from_ymd_opt(1899, 12, 30)?;
        return Some((d - base).num_days() as f64);
    }
    if let Ok(v) = t.parse::<f64>() {
        if v.is_finite() && v >= 0.0 {
            return Some(v.floor());
        }
    }
    None
}

/// Visual (outer) rectangle of the merge containing `(r, c)`, or the cell itself.
fn merge_visual_rect(merges: &[[usize; 4]], r: usize, c: usize) -> [usize; 4] {
    for m in merges {
        if r >= m[0] && r <= m[2] && c >= m[1] && c <= m[3] {
            return *m;
        }
    }
    [r, c, r, c]
}

/// 0-based column index → spreadsheet letters (`0 → A`, `26 → AA`).
pub fn col_letters(c: usize) -> String {
    let mut col = c;
    let mut s = String::new();
    loop {
        s.insert(0, (b'A' + (col % 26) as u8) as char);
        if col < 26 {
            break;
        }
        col = col / 26 - 1;
    }
    s
}

/// Convert (row, col) 0-based into A1 notation.
pub fn cell_name(r: usize, c: usize) -> String {
    format!("{}{}", col_letters(c), r + 1)
}

/// Shift a single reference token (`[$]?[A-Za-z]{1,3}[$]?[0-9]+`) by `(dr, dc)`.
///
/// Returns `None` when `tok` is not a pure reference (so callers keep it verbatim), and
/// `Some("#REF!")` when the shifted reference would fall outside the sheet.
fn shift_ref_token(tok: &str, dr: i64, dc: i64) -> Option<String> {
    let cs: Vec<char> = tok.chars().collect();
    let mut i = 0usize;
    let col_abs = cs.first() == Some(&'$');
    if col_abs {
        i += 1;
    }
    let lstart = i;
    while i < cs.len() && cs[i].is_ascii_alphabetic() {
        i += 1;
    }
    let letters: String = cs[lstart..i].iter().collect();
    if letters.is_empty() || letters.len() > 3 {
        return None;
    }
    let row_abs = cs.get(i) == Some(&'$');
    if row_abs {
        i += 1;
    }
    let dstart = i;
    while i < cs.len() && cs[i].is_ascii_digit() {
        i += 1;
    }
    if dstart == i || i != cs.len() {
        return None;
    }
    let digits: String = cs[dstart..i].iter().collect();
    let row_n: i64 = digits.parse().ok()?;
    if row_n < 1 {
        return None;
    }
    let mut col: i64 = 0;
    for ch in letters.to_uppercase().chars() {
        col = col * 26 + (ch as u8 - b'A' + 1) as i64;
    }
    let col0 = col - 1;
    let row0 = row_n - 1;
    let nr = if row_abs { row0 } else { row0 + dr };
    let nc = if col_abs { col0 } else { col0 + dc };
    if nr < 0 || nc < 0 || nr > 1_048_575 || nc > 16383 {
        return Some("#REF!".to_string());
    }
    Some(format!(
        "{}{}{}{}",
        if col_abs { "$" } else { "" },
        col_letters(nc as usize),
        if row_abs { "$" } else { "" },
        nr + 1
    ))
}

/// Rewrite relative A1 references inside a formula text by `(dr, dc)` rows / columns.
///
/// Rules: zero shift is a no-op (text returned verbatim); non-formula text is returned as-is;
/// string literals are copied through untouched; identifiers immediately followed by `(` are
/// treated as function names; `#REF!` is emitted when a shifted reference leaves the sheet.
pub fn shift_formula_text(text: &str, dr: i64, dc: i64) -> String {
    if dr == 0 && dc == 0 {
        return text.to_string();
    }
    if !text.starts_with('=') {
        return text.to_string();
    }
    let cs: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0usize;
    while i < cs.len() {
        let c = cs[i];
        if c == '"' {
            out.push(c);
            i += 1;
            while i < cs.len() && cs[i] != '"' {
                out.push(cs[i]);
                i += 1;
            }
            if i < cs.len() {
                out.push(cs[i]);
                i += 1;
            }
            continue;
        }
        if c.is_ascii_alphabetic() || c == '_' || c == '$' {
            let start = i;
            while i < cs.len() && (cs[i].is_ascii_alphanumeric() || cs[i] == '_' || cs[i] == '$') {
                i += 1;
            }
            let tok: String = cs[start..i].iter().collect();
            // Look ahead past whitespace: `NAME(` is a function call, keep it verbatim.
            let mut j = i;
            while j < cs.len() && cs[j].is_whitespace() {
                j += 1;
            }
            let is_func = j < cs.len() && cs[j] == '(';
            if is_func {
                out.push_str(&tok);
            } else {
                match shift_ref_token(&tok, dr, dc) {
                    Some(nt) => out.push_str(&nt),
                    None => out.push_str(&tok),
                }
            }
            continue;
        }
        out.push(c);
        i += 1;
    }
    out
}

// ---------------------------------------------------------------------------
// Formula parser / evaluator
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct SErr {
    pub pos: usize,
    pub message: String,
}

#[derive(Debug, Clone)]
enum SExpr {
    Num(f64),
    Text(String),
    Bool(bool),
    Err(CellErr),
    Ref(Option<String>, usize, usize),
    Range(Option<String>, usize, usize, usize, usize),
    Unary(char, Box<SExpr>),
    Bin(String, Box<SExpr>, Box<SExpr>),
    Call(String, Vec<SExpr>),
}

#[derive(Debug, Clone, PartialEq)]
enum T {
    Num(f64),
    Str(String),
    Ident(String),
    /// Error literal such as `#REF!` / `#DIV/0!`.
    ErrLit(CellErr),
    Op(String),
    LParen,
    RParen,
    Comma,
    Colon,
    Bang,
    End,
}

fn lex(src: &str) -> Result<Vec<(T, usize)>, SErr> {
    let cs: Vec<char> = src.chars().collect();
    let mut i = 0usize;
    let mut out = Vec::new();
    while i < cs.len() {
        let c = cs[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c.is_ascii_digit() || c == '.' {
            let start = i;
            let mut s = String::new();
            while i < cs.len() && (cs[i].is_ascii_digit() || cs[i] == '.') {
                s.push(cs[i]);
                i += 1;
            }
            let v: f64 = s.parse().map_err(|_| SErr { pos: start, message: format!("非法数字 {}", s) })?;
            out.push((T::Num(v), start));
            continue;
        }
        if c == '"' {
            let start = i;
            i += 1;
            let mut s = String::new();
            while i < cs.len() && cs[i] != '"' {
                s.push(cs[i]);
                i += 1;
            }
            if i >= cs.len() {
                return Err(SErr { pos: start, message: "字符串缺少右引号".into() });
            }
            i += 1;
            out.push((T::Str(s), start));
            continue;
        }
        if c == '#' {
            // Error literals (#DIV/0!, #VALUE!, #REF!, #NAME?, #CIRC!, #NUM!).
            let rest: String = cs[i..].iter().take(8).collect();
            let mut matched = false;
            for (lit, e) in [
                ("#DIV/0!", CellErr::Div0),
                ("#VALUE!", CellErr::Value),
                ("#REF!", CellErr::Ref),
                ("#NAME?", CellErr::Name),
                ("#CIRC!", CellErr::Circ),
                ("#NUM!", CellErr::Value),
            ] {
                if rest.starts_with(lit) {
                    out.push((T::ErrLit(e), i));
                    i += lit.chars().count();
                    matched = true;
                    break;
                }
            }
            if matched {
                continue;
            }
            return Err(SErr { pos: i, message: format!("无法识别的字符 '{}'", c) });
        }
        if c == '\'' {
            // Quoted sheet name: 'My Sheet'!A1
            let start = i;
            i += 1;
            let mut s = String::new();
            while i < cs.len() && cs[i] != '\'' {
                s.push(cs[i]);
                i += 1;
            }
            if i >= cs.len() {
                return Err(SErr { pos: start, message: "工作表名称缺少右引号".into() });
            }
            i += 1;
            if i < cs.len() && cs[i] == '!' {
                out.push((T::Ident(s), start));
                out.push((T::Bang, i));
                i += 1;
                continue;
            }
            out.push((T::Str(s), start));
            continue;
        }
        if c.is_ascii_alphabetic() || c == '_' || c == '$' {
            let start = i;
            let mut s = String::new();
            while i < cs.len() && (cs[i].is_ascii_alphanumeric() || cs[i] == '_' || cs[i] == '$') {
                s.push(cs[i]);
                i += 1;
            }
            out.push((T::Ident(s), start));
            if i < cs.len() && cs[i] == '!' {
                out.push((T::Bang, i));
                i += 1;
            }
            continue;
        }
        let start = i;
        let two: String = cs[i..(i + 2).min(cs.len())].iter().collect();
        match two.as_str() {
            "<=" | ">=" | "<>" => {
                out.push((T::Op(two.clone()), start));
                i += 2;
                continue;
            }
            _ => {}
        }
        match c {
            '+' | '-' | '*' | '/' | '^' | '=' | '<' | '>' | '&' => {
                out.push((T::Op(c.to_string()), start));
                i += 1;
            }
            '(' => {
                out.push((T::LParen, start));
                i += 1;
            }
            ')' => {
                out.push((T::RParen, start));
                i += 1;
            }
            ',' => {
                out.push((T::Comma, start));
                i += 1;
            }
            ':' => {
                out.push((T::Colon, start));
                i += 1;
            }
            other => return Err(SErr { pos: start, message: format!("无法识别的字符 '{}'", other) }),
        }
    }
    out.push((T::End, cs.len()));
    Ok(out)
}

struct SParser {
    toks: Vec<(T, usize)>,
    pos: usize,
    names: Vec<DefinedName>,
}

/// V5.3 M4: split an optional `SheetName!` / `'My Sheet'!` prefix from a reference.
pub fn split_sheet_prefix(s: &str) -> Option<(String, &str)> {
    let s = s.trim();
    if let Some(rest) = s.strip_prefix('\'') {
        let end = rest.find('\'')?;
        let sheet = &rest[..end];
        let after = rest[end + 1..].strip_prefix('!')?;
        if sheet.is_empty() || sheet.contains('\n') { return None; }
        return Some((sheet.to_string(), after));
    }
    let pos = s.find('!')?;
    let sheet = &s[..pos];
    if sheet.is_empty() || sheet.contains('\'') { return None; }
    Some((sheet.to_string(), &s[pos + 1..]))
}

/// V5.3 M4: parse `A1` / `$A$1:$B$5` / `Sheet!A1:B3` / `'My Sheet'!A1`
/// → `(sheet, (r1,c1), Option<(r2,c2)>)`.
pub fn parse_named_ref(text: &str) -> Option<(Option<String>, (usize, usize), Option<(usize, usize)>)> {
    let (sheet, rest) = match split_sheet_prefix(text) {
        Some((sh, r)) => (Some(sh), r),
        None => (None, text.trim()),
    };
    let parts: Vec<&str> = rest.split(':').collect();
    if parts.is_empty() || parts.len() > 2 { return None; }
    let a = parse_ref(parts[0])?;
    let b = if parts.len() == 2 { Some(parse_ref(parts[1])?) } else { None };
    Some((sheet, a, b))
}

/// V5.3 M4: look up a defined name case-insensitively.
fn find_defined_name<'a>(names: &'a [DefinedName], name: &str) -> Option<&'a DefinedName> {
    names.iter().find(|d| d.name.eq_ignore_ascii_case(name))
}

/// V5.3 M4: build an `SExpr` for a defined name's reference (with optional sheet qualifier).
fn defined_name_expr(d: &DefinedName) -> Option<SExpr> {
    let (ref_sheet, a, b) = parse_named_ref(&d.ref_text)?;
    let sheet = ref_sheet.or_else(|| d.sheet.clone());
    Some(match b {
        Some(b) => SExpr::Range(sheet, a.0.min(b.0), a.1.min(b.1), a.0.max(b.0), a.1.max(b.1)),
        None => SExpr::Ref(sheet, a.0, a.1),
    })
}

impl SParser {
    fn peek(&self) -> &T {
        &self.toks[self.pos].0
    }
    fn peek_pos(&self) -> usize {
        self.toks[self.pos].1
    }
    fn next(&mut self) -> (T, usize) {
        let t = self.toks[self.pos].clone();
        if self.pos + 1 < self.toks.len() {
            self.pos += 1;
        }
        t
    }
    fn expr(&mut self) -> Result<SExpr, SErr> {
        let mut l = self.concat()?;
        loop {
            if let T::Op(op) = self.peek().clone() {
                if ["=", "<>", "<", "<=", ">", ">="].contains(&op.as_str()) {
                    self.next();
                    let r = self.concat()?;
                    l = SExpr::Bin(op, Box::new(l), Box::new(r));
                    continue;
                }
            }
            break;
        }
        Ok(l)
    }
    /// V5.2 M6: `&` string concatenation (lower precedence than `+`/`-`, higher than comparisons).
    fn concat(&mut self) -> Result<SExpr, SErr> {
        let mut l = self.add()?;
        loop {
            if let T::Op(op) = self.peek().clone() {
                if op == "&" {
                    self.next();
                    let r = self.add()?;
                    l = SExpr::Bin(op, Box::new(l), Box::new(r));
                    continue;
                }
            }
            break;
        }
        Ok(l)
    }
    fn add(&mut self) -> Result<SExpr, SErr> {
        let mut l = self.mul()?;
        loop {
            match self.peek() {
                T::Op(op) if op == "+" || op == "-" => {
                    let op = op.clone();
                    self.next();
                    let r = self.mul()?;
                    l = SExpr::Bin(op, Box::new(l), Box::new(r));
                }
                _ => break,
            }
        }
        Ok(l)
    }
    fn mul(&mut self) -> Result<SExpr, SErr> {
        let mut l = self.unary()?;
        loop {
            match self.peek() {
                T::Op(op) if op == "*" || op == "/" => {
                    let op = op.clone();
                    self.next();
                    let r = self.unary()?;
                    l = SExpr::Bin(op, Box::new(l), Box::new(r));
                }
                _ => break,
            }
        }
        Ok(l)
    }
    fn unary(&mut self) -> Result<SExpr, SErr> {
        match self.peek().clone() {
            T::Op(op) if op == "-" || op == "+" => {
                self.next();
                let e = self.unary()?;
                Ok(SExpr::Unary(op.chars().next().unwrap_or('+'), Box::new(e)))
            }
            _ => self.power(),
        }
    }
    fn power(&mut self) -> Result<SExpr, SErr> {
        let base = self.atom()?;
        if let T::Op(op) = self.peek() {
            if op == "^" {
                self.next();
                let e = self.unary()?;
                return Ok(SExpr::Bin("^".into(), Box::new(base), Box::new(e)));
            }
        }
        Ok(base)
    }
    fn atom(&mut self) -> Result<SExpr, SErr> {
        let (t, pos) = self.next();
        match t {
            T::Num(v) => Ok(SExpr::Num(v)),
            T::Str(s) => Ok(SExpr::Text(s)),
            T::ErrLit(e) => Ok(SExpr::Err(e)),
            T::LParen => {
                let e = self.expr()?;
                match self.next() {
                    (T::RParen, _) => Ok(e),
                    _ => Err(SErr { pos, message: "缺少右括号".into() }),
                }
            }
            T::Ident(name) => {
                if *self.peek() == T::LParen {
                    self.next();
                    let mut args = Vec::new();
                    if *self.peek() == T::RParen {
                        self.next();
                    } else {
                        loop {
                            args.push(self.expr()?);
                            match self.peek() {
                                T::Comma => {
                                    self.next();
                                }
                                T::RParen => {
                                    self.next();
                                    break;
                                }
                                _ => return Err(SErr { pos: self.peek_pos(), message: "缺少右括号".into() }),
                            }
                        }
                    }
                    let up = name.to_uppercase();
                    let known = ["SUM", "AVERAGE", "MIN", "MAX", "COUNT", "ROUND", "ABS", "IF", "IFERROR", "COUNTA", "PRODUCT", "MEDIAN", "STDEV", "VAR", "POWER", "SQRT", "MOD", "INT", "SIGN", "EXP", "LN", "LOG10", "AND", "OR", "NOT", "LEN", "LEFT", "RIGHT", "MID", "UPPER", "LOWER", "CONCAT", "CONCATENATE", "COUNTIF", "COUNTIFS", "SUMIF", "INDEX", "MATCH", "HLOOKUP", "VLOOKUP",
                        // V5.3 M6: 17 additional functions (58 total).
                        "SUMIFS", "AVERAGEIF", "MAXIFS", "MINIFS", "IFS", "SWITCH", "SUBTOTAL",
                        "ROUNDUP", "ROUNDDOWN", "CEILING", "FLOOR", "TEXT", "VALUE",
                        "ISNUMBER", "ISBLANK", "ISERROR", "COUNTBLANK",
                        // V5.4 M4: ROW / COLUMN for CF formula rules (and ordinary formulas).
                        "ROW", "COLUMN"];
                    if !known.contains(&up.as_str()) {
                        return Err(SErr { pos, message: format!("未知函数 {}", name) });
                    }
                    return Ok(SExpr::Call(up, args));
                }
                // V5.1: cross-sheet reference `SheetName!A1` or `SheetName!A1:B3`
                if *self.peek() == T::Bang {
                    self.next();
                    let (t2, pos2) = self.next();
                    if let T::Ident(n2) = t2 {
                        if let Some((r, c)) = parse_ref(&n2) {
                            if *self.peek() == T::Colon {
                                self.next();
                                let (t3, pos3) = self.next();
                                if let T::Ident(n3) = t3 {
                                    if let Some((r2, c2)) = parse_ref(&n3) {
                                        return Ok(SExpr::Range(Some(name), r.min(r2), c.min(c2), r.max(r2), c.max(c2)));
                                    }
                                }
                                return Err(SErr { pos: pos3, message: "非法区域引用".into() });
                            }
                            return Ok(SExpr::Ref(Some(name), r, c));
                        }
                    }
                    return Err(SErr { pos: pos2, message: "非法跨表引用".into() });
                }
                if let Some((r, c)) = parse_ref(&name) {
                    if *self.peek() == T::Colon {
                        self.next();
                        let (t2, pos2) = self.next();
                        if let T::Ident(n2) = t2 {
                            if let Some((r2, c2)) = parse_ref(&n2) {
                                return Ok(SExpr::Range(None, r.min(r2), c.min(c2), r.max(r2), c.max(c2)));
                            }
                        }
                        return Err(SErr { pos: pos2, message: "非法区域引用".into() });
                    }
                    return Ok(SExpr::Ref(None, r, c));
                }
                // V5.3 M4: resolve defined names (case-insensitive) before TRUE/FALSE.
                if let Some(d) = find_defined_name(&self.names, &name) {
                    if let Some(expr) = defined_name_expr(d) {
                        return Ok(expr);
                    }
                }
                match name.to_uppercase().as_str() {
                    "TRUE" => Ok(SExpr::Bool(true)),
                    "FALSE" => Ok(SExpr::Bool(false)),
                    _ => Ok(SExpr::Err(CellErr::Name)),
                }
            }
            T::End => Err(SErr { pos, message: "公式不完整".into() }),
            _ => Err(SErr { pos, message: "此处需要数字、文本或引用".into() }),
        }
    }
}

/// Parse "A1", "$C$3", "AA12" → (row0, col0).
fn parse_ref(s: &str) -> Option<(usize, usize)> {
    let mut letters = String::new();
    let mut digits = String::new();
    for ch in s.chars() {
        if ch == '$' {
            continue;
        }
        if ch.is_ascii_alphabetic() && digits.is_empty() {
            letters.push(ch.to_ascii_uppercase());
        } else if ch.is_ascii_digit() {
            digits.push(ch);
        } else {
            return None;
        }
    }
    if letters.is_empty() || digits.is_empty() {
        return None;
    }
    let mut col = 0usize;
    for ch in letters.chars() {
        col = col * 26 + (ch as u8 - b'A' + 1) as usize;
    }
    let row: usize = digits.parse().ok()?;
    if row == 0 {
        return None;
    }
    Some((row - 1, col - 1))
}

#[allow(dead_code)]
fn parse_formula(src: &str) -> Result<SExpr, SErr> {
    parse_formula_with_names(src, &[])
}

/// V5.3 M4: parse with workbook defined names available for identifier resolution.
fn parse_formula_with_names(src: &str, names: &[DefinedName]) -> Result<SExpr, SErr> {
    if src.trim().is_empty() {
        return Err(SErr { pos: 0, message: "公式不能为空".into() });
    }
    let toks = lex(src)?;
    let mut p = SParser { toks, pos: 0, names: names.to_vec() };
    let e = p.expr()?;
    if *p.peek() != T::End {
        return Err(SErr { pos: p.peek_pos(), message: "多余的输入".into() });
    }
    Ok(e)
}

/// Runtime value.
#[derive(Debug, Clone)]
enum V {
    Num(f64),
    Text(String),
    Bool(bool),
    Err(CellErr),
    Blank,
}

fn to_num(v: &V) -> Result<f64, CellErr> {
    match v {
        V::Num(n) => Ok(*n),
        V::Bool(b) => Ok(if *b { 1.0 } else { 0.0 }),
        V::Text(s) => s.trim().parse::<f64>().map_err(|_| CellErr::Value),
        V::Err(e) => Err(*e),
        V::Blank => Ok(0.0),
    }
}

fn truthy(v: &V) -> Result<bool, CellErr> {
    match v {
        V::Bool(b) => Ok(*b),
        V::Num(n) => Ok(*n != 0.0),
        V::Text(s) => Ok(!s.is_empty()),
        V::Err(e) => Err(*e),
        V::Blank => Ok(false),
    }
}

fn resolve_sheet<'a>(name: &Option<String>, model: &'a SheetModel, book: Option<&'a crate::state::WorkbookModel>, sheet_idx: usize) -> Option<(&'a SheetModel, usize)> {
    match name {
        None => Some((model, sheet_idx)),
        Some(n) => {
            let b = book?;
            let idx = b.names.iter().position(|x| x == n)?;
            Some((&b.sheets[idx], idx))
        }
    }
}

fn cell_value(r: usize, c: usize, model: &SheetModel, book: Option<&crate::state::WorkbookModel>, sheet_idx: usize,
              cache: &mut HashMap<(usize, usize, usize), V>, visiting: &mut HashSet<(usize, usize, usize)>) -> V {
    if r >= model.rows || c >= model.n_cols() {
        return V::Err(CellErr::Ref);
    }
    let key = (sheet_idx, r, c);
    if let Some(v) = cache.get(&key) {
        return v.clone();
    }
    let cell = &model.cells[r][c];
    match cell.kind {
        CellKind::Blank => V::Blank,
        CellKind::Num => V::Num(cell.value),
        CellKind::Text => V::Text(cell.raw.clone()),
        CellKind::Formula => {
            if visiting.contains(&key) {
                return V::Err(CellErr::Circ);
            }
            visiting.insert(key);
            let ast = match parse_formula_with_names(cell.raw.trim_start_matches('='), &model.defined_names) {
                Ok(a) => a,
                Err(_) => {
                    visiting.remove(&key);
                    return V::Err(CellErr::Value);
                }
            };
            let v = eval_ast(&ast, r, c, model, book, sheet_idx, cache, visiting);
            visiting.remove(&key);
            if let V::Err(CellErr::Circ) = v {
                cache.insert(key, V::Err(CellErr::Circ));
            } else {
                cache.insert(key, v.clone());
            }
            v
        }
    }
}

fn flatten_range(a: (usize, usize), b: (usize, usize), model: &SheetModel, book: Option<&crate::state::WorkbookModel>, sheet_idx: usize,
                 cache: &mut HashMap<(usize, usize, usize), V>, visiting: &mut HashSet<(usize, usize, usize)>) -> Vec<V> {
    let mut out = Vec::new();
    for r in a.0..=b.0 {
        for c in a.1..=b.1 {
            out.push(cell_value(r, c, model, book, sheet_idx, cache, visiting));
        }
    }
    out
}

fn vtext(v: &V) -> Result<String, CellErr> {
    match v {
        V::Err(e) => Err(*e),
        V::Text(s) => Ok(s.clone()),
        V::Num(n) => Ok(fmt_cell_num(*n)),
        V::Bool(b) => Ok(if *b { "TRUE".into() } else { "FALSE".into() }),
        V::Blank => Ok(String::new()),
    }
}

fn split_criteria(s: &str) -> Option<(&str, &str)> {
    let t = s.trim();
    for op in [">=", "<=", "<>", ">", "<", "="] {
        if let Some(rest) = t.strip_prefix(op) {
            return Some((op, rest.trim()));
        }
    }
    None
}

/// Case-insensitive wildcard match (`*` any run, `?` any one char).
fn wildcard_match_ci(text: &str, pat: &str) -> bool {
    let t: Vec<char> = text.chars().collect();
    let p: Vec<char> = pat.chars().collect();
    let mut prev = vec![false; p.len() + 1];
    prev[0] = true;
    for ch in t {
        let mut cur = vec![false; p.len() + 1];
        for (j, pc) in p.iter().enumerate() {
            if *pc == '*' {
                cur[j + 1] = cur[j] || prev[j + 1];
            } else if *pc == '?' || ch.to_lowercase().eq(pc.to_lowercase()) {
                cur[j + 1] = prev[j];
            }
        }
        prev = cur;
    }
    prev[p.len()]
}

/// V5.2 M6: shared COUNTIF / SUMIF / COUNTIFS criteria matcher
/// (comparison operators `> < >= <= <> =`, wildcards `*` / `?`, numbers, booleans).
fn criteria_match(v: &V, crit: &V) -> bool {
    match crit {
        V::Text(cs) => {
            let (op, rhs) = match split_criteria(cs) {
                Some((o, r)) => (o, r),
                None => ("=", cs.trim()),
            };
            let rhs_num = rhs.parse::<f64>().ok();
            let v_num = match v {
                V::Num(n) => Some(*n),
                V::Text(s) => s.trim().parse::<f64>().ok(),
                _ => None,
            };
            if op == "=" {
                if let (Some(a), Some(b)) = (v_num, rhs_num) {
                    return (a - b).abs() < 1e-9;
                }
                let t = vtext(v).unwrap_or_default();
                if rhs.contains('*') || rhs.contains('?') {
                    return wildcard_match_ci(&t, rhs);
                }
                return t.eq_ignore_ascii_case(rhs);
            }
            if op == "<>" {
                if let (Some(a), Some(b)) = (v_num, rhs_num) {
                    return (a - b).abs() >= 1e-9;
                }
                let t = vtext(v).unwrap_or_default();
                if rhs.contains('*') || rhs.contains('?') {
                    return !wildcard_match_ci(&t, rhs);
                }
                return !t.eq_ignore_ascii_case(rhs);
            }
            let ord = match (v_num, rhs_num) {
                (Some(a), Some(b)) => a.partial_cmp(&b),
                (None, None) => Some(vtext(v).unwrap_or_default().to_lowercase().cmp(&rhs.to_lowercase())),
                (Some(_), None) => return matches!(op, ">" | ">="),
                (None, Some(_)) => return matches!(op, "<" | "<="),
            };
            match (op, ord) {
                (">", Some(std::cmp::Ordering::Greater)) => true,
                (">=", Some(std::cmp::Ordering::Greater | std::cmp::Ordering::Equal)) => true,
                ("<", Some(std::cmp::Ordering::Less)) => true,
                ("<=", Some(std::cmp::Ordering::Less | std::cmp::Ordering::Equal)) => true,
                _ => false,
            }
        }
        V::Num(cn) => match to_num(v) {
            Ok(n) => (n - cn).abs() < 1e-9,
            Err(_) => false,
        },
        V::Bool(b) => truthy(v).map(|x| x == *b).unwrap_or(false),
        V::Blank => match v {
            V::Blank => true,
            V::Text(s) => s.is_empty(),
            _ => false,
        },
        V::Err(_) => false,
    }
}

fn cmp_vals(a: &V, b: &V) -> Option<std::cmp::Ordering> {
    match (a, b) {
        (V::Num(x), V::Num(y)) => x.partial_cmp(y),
        (V::Text(x), V::Text(y)) => x.to_lowercase().partial_cmp(&y.to_lowercase()),
        (V::Text(x), V::Num(y)) => x.trim().parse::<f64>().ok().and_then(|v| v.partial_cmp(y)),
        (V::Num(x), V::Text(y)) => y.trim().parse::<f64>().ok().and_then(|v| x.partial_cmp(&v)),
        _ => None,
    }
}

/// V5.3 M6: collect numeric values, propagating errors like `SUM`/`AVERAGE`.
fn agg_nums(vals: &[V]) -> Result<Vec<f64>, CellErr> {
    let mut out = Vec::new();
    for v in vals {
        if let V::Err(e) = v { return Err(*e); }
        if matches!(v, V::Blank | V::Text(_) | V::Bool(_)) { continue; }
        if let Ok(n) = to_num(v) { out.push(n); }
    }
    Ok(out)
}

/// V5.3 M6: SUBTOTAL aggregation core (codes 1..=11, 101..=111).
fn subtotal_agg(code: i32, vals: &[V]) -> V {
    match code {
        1 => {
            let nums = match agg_nums(vals) { Ok(n) => n, Err(e) => return V::Err(e) };
            if nums.is_empty() { V::Err(CellErr::Div0) } else { V::Num(nums.iter().sum::<f64>() / nums.len() as f64) }
        }
        2 => {
            for v in vals { if let V::Err(e) = v { return V::Err(*e); } }
            V::Num(vals.iter().filter(|v| match v {
                V::Num(_) => true,
                V::Text(s) => s.trim().parse::<f64>().is_ok(),
                _ => false,
            }).count() as f64)
        }
        3 => {
            for v in vals { if let V::Err(e) = v { return V::Err(*e); } }
            V::Num(vals.iter().filter(|v| !matches!(v, V::Blank) && !matches!(v, V::Text(s) if s.is_empty())).count() as f64)
        }
        4 | 5 => {
            let nums = match agg_nums(vals) { Ok(n) => n, Err(e) => return V::Err(e) };
            if nums.is_empty() { V::Num(0.0) } else {
                V::Num(if code == 4 { nums.iter().cloned().fold(f64::NEG_INFINITY, f64::max) } else { nums.iter().cloned().fold(f64::INFINITY, f64::min) })
            }
        }
        6 => {
            let nums = match agg_nums(vals) { Ok(n) => n, Err(e) => return V::Err(e) };
            V::Num(if nums.is_empty() { 0.0 } else { nums.iter().product() })
        }
        7 | 8 => {
            let nums = match agg_nums(vals) { Ok(n) => n, Err(e) => return V::Err(e) };
            if nums.len() < 2 { V::Err(CellErr::Div0) } else {
                let m = nums.iter().sum::<f64>() / nums.len() as f64;
                let var = nums.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / (nums.len() - 1) as f64;
                V::Num(if code == 8 { var } else { var.sqrt() })
            }
        }
        9 => {
            let nums = match agg_nums(vals) { Ok(n) => n, Err(e) => return V::Err(e) };
            V::Num(nums.iter().sum())
        }
        10 => {
            let mut nums = match agg_nums(vals) { Ok(n) => n, Err(e) => return V::Err(e) };
            if nums.is_empty() { V::Err(CellErr::Value) } else {
                nums.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                let n = nums.len();
                V::Num(if n % 2 == 1 { nums[n / 2] } else { (nums[n / 2 - 1] + nums[n / 2]) / 2.0 })
            }
        }
        11 => {
            // MODE: most frequent numeric value.
            let nums = match agg_nums(vals) { Ok(n) => n, Err(e) => return V::Err(e) };
            let mut best: Option<(f64, usize)> = None;
            for x in &nums {
                let cnt = nums.iter().filter(|y| (*y - x).abs() < 1e-9).count();
                if cnt > 1 && best.map(|(_, b)| cnt > b).unwrap_or(true) {
                    best = Some((*x, cnt));
                }
            }
            match best { Some((x, _)) => V::Num(x), None => V::Err(CellErr::Value) }
        }
        _ => V::Err(CellErr::Value),
    }
}

fn eval_arg(a: &SExpr, cr: usize, cc: usize, model: &SheetModel, book: Option<&crate::state::WorkbookModel>, sheet_idx: usize,
            cache: &mut HashMap<(usize, usize, usize), V>, visiting: &mut HashSet<(usize, usize, usize)>) -> Vec<V> {
    match a {
        SExpr::Range(sname, r1, c1, r2, c2) => {
            match resolve_sheet(sname, model, book, sheet_idx) {
                Some((tm, ti)) => flatten_range((*r1, *c1), (*r2, *c2), tm, book, ti, cache, visiting),
                None => vec![V::Err(CellErr::Ref)],
            }
        }
        other => vec![eval_ast(other, cr, cc, model, book, sheet_idx, cache, visiting)],
    }
}

fn eval_ast(ast: &SExpr, cr: usize, cc: usize, model: &SheetModel, book: Option<&crate::state::WorkbookModel>, sheet_idx: usize,
            cache: &mut HashMap<(usize, usize, usize), V>, visiting: &mut HashSet<(usize, usize, usize)>) -> V {
    match ast {
        SExpr::Num(n) => V::Num(*n),
        SExpr::Text(s) => V::Text(s.clone()),
        SExpr::Bool(b) => V::Bool(*b),
        SExpr::Err(e) => V::Err(*e),
        SExpr::Ref(sname, r, c) => {
            if sname.is_none() && (*r, *c) == (cr, cc) {
                return V::Err(CellErr::Circ);
            }
            let (tm, ti) = match resolve_sheet(sname, model, book, sheet_idx) {
                Some(v) => v,
                None => return V::Err(CellErr::Ref),
            };
            cell_value(*r, *c, tm, book, ti, cache, visiting)
        }
        SExpr::Range(sname, a, b, c, d) => {
            let (tm, ti) = match resolve_sheet(sname, model, book, sheet_idx) {
                Some(v) => v,
                None => return V::Err(CellErr::Ref),
            };
            let vals = flatten_range((*a, *b), (*c, *d), tm, book, ti, cache, visiting);
            V::Num(vals.iter().filter_map(|v| to_num(v).ok()).sum())
        }
        SExpr::Unary(op, e) => {
            let v = eval_ast(e, cr, cc, model, book, sheet_idx, cache, visiting);
            match to_num(&v) {
                Ok(n) => V::Num(if *op == '-' { -n } else { n }),
                Err(er) => V::Err(er),
            }
        }
        SExpr::Bin(op, l, r) => {
            let lv = eval_ast(l, cr, cc, model, book, sheet_idx, cache, visiting);
            let rv = eval_ast(r, cr, cc, model, book, sheet_idx, cache, visiting);
            if let V::Err(e) = lv {
                return V::Err(e);
            }
            if let V::Err(e) = rv {
                return V::Err(e);
            }
            if op == "&" {
                let a = match vtext(&lv) { Ok(s) => s, Err(e) => return V::Err(e) };
                let b = match vtext(&rv) { Ok(s) => s, Err(e) => return V::Err(e) };
                return V::Text(format!("{}{}", a, b));
            }
            if matches!(op.as_str(), "=" | "<>" | "<" | "<=" | ">" | ">=") {
                // comparisons support numbers and text
                let ord = match (&lv, &rv) {
                    (V::Text(a), V::Text(b)) => a.partial_cmp(b),
                    _ => {
                        let a = match to_num(&lv) {
                            Ok(v) => v,
                            Err(e) => return V::Err(e),
                        };
                        let b = match to_num(&rv) {
                            Ok(v) => v,
                            Err(e) => return V::Err(e),
                        };
                        a.partial_cmp(&b)
                    }
                };
                let o = match ord {
                    Some(o) => o,
                    None => return V::Bool(false),
                };
                use std::cmp::Ordering::*;
                let res = match op.as_str() {
                    "=" => o == Equal,
                    "<>" => o != Equal,
                    "<" => o == Less,
                    "<=" => o == Less || o == Equal,
                    ">" => o == Greater,
                    _ => o == Greater || o == Equal,
                };
                return V::Bool(res);
            }
            let a = match to_num(&lv) {
                Ok(v) => v,
                Err(e) => return V::Err(e),
            };
            let b = match to_num(&rv) {
                Ok(v) => v,
                Err(e) => return V::Err(e),
            };
            match op.as_str() {
                "+" => V::Num(a + b),
                "-" => V::Num(a - b),
                "*" => V::Num(a * b),
                "/" => {
                    if b == 0.0 {
                        V::Err(CellErr::Div0)
                    } else {
                        V::Num(a / b)
                    }
                }
                "^" => V::Num(a.powf(b)),
                _ => V::Err(CellErr::Value),
            }
        }
        SExpr::Call(name, args) => {
            // lazy functions first
            if name == "IF" {
                if args.len() < 2 || args.len() > 3 {
                    return V::Err(CellErr::Value);
                }
                let cond = eval_ast(&args[0], cr, cc, model, book, sheet_idx, cache, visiting);
                let b = match truthy(&cond) {
                    Ok(b) => b,
                    Err(e) => return V::Err(e),
                };
                return if b {
                    eval_ast(&args[1], cr, cc, model, book, sheet_idx, cache, visiting)
                } else if args.len() == 3 {
                    eval_ast(&args[2], cr, cc, model, book, sheet_idx, cache, visiting)
                } else {
                    V::Bool(false)
                };
            }
            if name == "IFERROR" {
                if args.len() != 2 {
                    return V::Err(CellErr::Value);
                }
                let v = eval_ast(&args[0], cr, cc, model, book, sheet_idx, cache, visiting);
                if matches!(v, V::Err(_)) {
                    return eval_ast(&args[1], cr, cc, model, book, sheet_idx, cache, visiting);
                }
                return v;
            }
            // V5.4 M4: ROW() / COLUMN() — no-arg → current cell; optional ref → that reference's row/col.
            if name == "ROW" || name == "COLUMN" {
                let is_row = name == "ROW";
                if args.is_empty() {
                    return V::Num(if is_row { (cr + 1) as f64 } else { (cc + 1) as f64 });
                }
                if args.len() != 1 {
                    return V::Err(CellErr::Value);
                }
                match &args[0] {
                    SExpr::Ref(_, r, c) => return V::Num(if is_row { (*r + 1) as f64 } else { (*c + 1) as f64 }),
                    SExpr::Range(_, r0, c0, _, _) => return V::Num(if is_row { (*r0 + 1) as f64 } else { (*c0 + 1) as f64 }),
                    _ => {
                        return match eval_ast(&args[0], cr, cc, model, book, sheet_idx, cache, visiting) {
                            V::Err(e) => V::Err(e),
                            _ => V::Err(CellErr::Value),
                        };
                    }
                }
            }
            if name == "COUNTIF" {
                if args.len() != 2 {
                    return V::Err(CellErr::Value);
                }
                let rvals = eval_arg(&args[0], cr, cc, model, book, sheet_idx, cache, visiting);
                let crit = eval_ast(&args[1], cr, cc, model, book, sheet_idx, cache, visiting);
                if let V::Err(e) = &crit { return V::Err(*e); }
                let cnt = rvals.iter().filter(|v| criteria_match(v, &crit)).count();
                return V::Num(cnt as f64);
            }
            if name == "SUMIF" {
                if args.len() != 2 && args.len() != 3 {
                    return V::Err(CellErr::Value);
                }
                let rvals = eval_arg(&args[0], cr, cc, model, book, sheet_idx, cache, visiting);
                let crit = eval_ast(&args[1], cr, cc, model, book, sheet_idx, cache, visiting);
                if let V::Err(e) = &crit { return V::Err(*e); }
                let svals = if args.len() == 3 {
                    eval_arg(&args[2], cr, cc, model, book, sheet_idx, cache, visiting)
                } else {
                    rvals.clone()
                };
                let mut sum = 0.0;
                for (i, v) in rvals.iter().enumerate() {
                    if !criteria_match(v, &crit) { continue; }
                    match svals.get(i) {
                        Some(sv) => match to_num(sv) {
                            Ok(n) => sum += n,
                            Err(e) => return V::Err(e),
                        },
                        None => return V::Err(CellErr::Ref),
                    }
                }
                return V::Num(sum);
            }
            if name == "COUNTIFS" {
                if args.len() < 2 || args.len() % 2 != 0 {
                    return V::Err(CellErr::Value);
                }
                let mut pairs: Vec<(Vec<V>, V)> = Vec::new();
                for i in (0..args.len()).step_by(2) {
                    let vals = eval_arg(&args[i], cr, cc, model, book, sheet_idx, cache, visiting);
                    let crit = eval_ast(&args[i + 1], cr, cc, model, book, sheet_idx, cache, visiting);
                    if let V::Err(e) = &crit { return V::Err(*e); }
                    pairs.push((vals, crit));
                }
                let len = pairs[0].0.len();
                let mut cnt = 0usize;
                for i in 0..len {
                    if pairs.iter().all(|(vals, crit)| vals.get(i).map(|v| criteria_match(v, crit)).unwrap_or(false)) {
                        cnt += 1;
                    }
                }
                return V::Num(cnt as f64);
            }
            // V5.3 M6: IFS / SWITCH / IS* are lazy (or non-error-propagating).
            if name == "IFS" {
                if args.len() < 2 || args.len() % 2 != 0 {
                    return V::Err(CellErr::Value);
                }
                for i in (0..args.len()).step_by(2) {
                    let cond = eval_ast(&args[i], cr, cc, model, book, sheet_idx, cache, visiting);
                    let b = match truthy(&cond) { Ok(b) => b, Err(e) => return V::Err(e) };
                    if b {
                        return eval_ast(&args[i + 1], cr, cc, model, book, sheet_idx, cache, visiting);
                    }
                }
                return V::Err(CellErr::Value);
            }
            if name == "SWITCH" {
                if args.len() < 3 {
                    return V::Err(CellErr::Value);
                }
                let sw = eval_ast(&args[0], cr, cc, model, book, sheet_idx, cache, visiting);
                if let V::Err(e) = &sw { return V::Err(*e); }
                let pair_end = if args.len() % 2 == 1 { args.len() } else { args.len() - 1 };
                for i in (1..pair_end).step_by(2) {
                    let case = eval_ast(&args[i], cr, cc, model, book, sheet_idx, cache, visiting);
                    if let V::Err(e) = &case { return V::Err(*e); }
                    if criteria_match(&sw, &case) {
                        return eval_ast(&args[i + 1], cr, cc, model, book, sheet_idx, cache, visiting);
                    }
                }
                if args.len() % 2 == 0 {
                    return eval_ast(&args[args.len() - 1], cr, cc, model, book, sheet_idx, cache, visiting);
                }
                return V::Err(CellErr::Value);
            }
            if matches!(name.as_str(), "ISNUMBER" | "ISBLANK" | "ISERROR") {
                if args.len() != 1 { return V::Err(CellErr::Value); }
                let v = eval_ast(&args[0], cr, cc, model, book, sheet_idx, cache, visiting);
                return V::Bool(match name.as_str() {
                    "ISERROR" => matches!(v, V::Err(_)),
                    "ISNUMBER" => matches!(v, V::Num(_)),
                    _ => matches!(v, V::Blank),
                });
            }
            if name == "INDEX" {
                if args.len() != 2 && args.len() != 3 {
                    return V::Err(CellErr::Value);
                }
                let rn = match to_num(&eval_ast(&args[1], cr, cc, model, book, sheet_idx, cache, visiting)) {
                    Ok(n) if n >= 1.0 && n.fract() == 0.0 => n as usize,
                    _ => return V::Err(CellErr::Value),
                };
                let cn = if args.len() == 3 {
                    match to_num(&eval_ast(&args[2], cr, cc, model, book, sheet_idx, cache, visiting)) {
                        Ok(n) if n >= 1.0 && n.fract() == 0.0 => n as usize,
                        _ => return V::Err(CellErr::Value),
                    }
                } else { 1 };
                if let SExpr::Range(sname, r1, c1, r2, c2) = &args[0] {
                    let (tm, ti) = match resolve_sheet(sname, model, book, sheet_idx) { Some(v) => v, None => return V::Err(CellErr::Ref) };
                    let (tr, tc) = (r1 + rn - 1, c1 + cn - 1);
                    return if tr <= *r2 && tc <= *c2 {
                        cell_value(tr, tc, tm, book, ti, cache, visiting)
                    } else {
                        V::Err(CellErr::Ref)
                    };
                }
                let vals = eval_arg(&args[0], cr, cc, model, book, sheet_idx, cache, visiting);
                return if cn == 1 {
                    vals.get(rn - 1).cloned().unwrap_or(V::Err(CellErr::Ref))
                } else {
                    V::Err(CellErr::Ref)
                };
            }
            if name == "MATCH" {
                if args.len() != 2 && args.len() != 3 {
                    return V::Err(CellErr::Value);
                }
                let key = eval_ast(&args[0], cr, cc, model, book, sheet_idx, cache, visiting);
                if let V::Err(e) = &key { return V::Err(*e); }
                let mt = if args.len() == 3 {
                    match to_num(&eval_ast(&args[2], cr, cc, model, book, sheet_idx, cache, visiting)) {
                        Ok(n) if n == 0.0 => 0i32,
                        Ok(n) if n > 0.0 => 1,
                        Ok(n) if n < 0.0 => -1,
                        _ => return V::Err(CellErr::Value),
                    }
                } else { 1 };
                let vals = eval_arg(&args[1], cr, cc, model, book, sheet_idx, cache, visiting);
                if mt == 0 {
                    for (i, v) in vals.iter().enumerate() {
                        let hit = if let V::Text(cs) = &key {
                            let exact = criteria_match(v, &key);
                            exact || (cs.contains('*') || cs.contains('?')) && wildcard_match_ci(&vtext(v).unwrap_or_default(), cs)
                        } else {
                            criteria_match(v, &key)
                        };
                        if hit { return V::Num((i + 1) as f64); }
                    }
                    return V::Err(CellErr::Value);
                }
                let mut best: Option<(usize, std::cmp::Ordering)> = None;
                for (i, v) in vals.iter().enumerate() {
                    let Some(ord) = cmp_vals(v, &key) else { continue };
                    let ok = if mt == 1 { ord != std::cmp::Ordering::Greater } else { ord != std::cmp::Ordering::Less };
                    if !ok { continue; }
                    let better = match best {
                        None => true,
                        Some((_, prev)) => if mt == 1 { ord == std::cmp::Ordering::Greater || prev == std::cmp::Ordering::Equal } else { ord == std::cmp::Ordering::Less || prev == std::cmp::Ordering::Equal },
                    };
                    if better { best = Some((i, ord)); }
                }
                return match best {
                    Some((i, _)) => V::Num((i + 1) as f64),
                    None => V::Err(CellErr::Value),
                };
            }
            if name == "HLOOKUP" || name == "VLOOKUP" {
                if args.len() != 3 && args.len() != 4 {
                    return V::Err(CellErr::Value);
                }
                let key = eval_ast(&args[0], cr, cc, model, book, sheet_idx, cache, visiting);
                if let V::Err(e) = &key { return V::Err(*e); }
                let (sname, r1, c1, r2, c2) = match &args[1] {
                    SExpr::Range(sn, a, b, c, d) => (sn.clone(), *a, *b, *c, *d),
                    _ => return V::Err(CellErr::Ref),
                };
                let (tm, ti) = match resolve_sheet(&sname, model, book, sheet_idx) { Some(v) => v, None => return V::Err(CellErr::Ref) };
                let idx = match to_num(&eval_ast(&args[2], cr, cc, model, book, sheet_idx, cache, visiting)) {
                    Ok(n) if n >= 1.0 && n.fract() == 0.0 => n as usize,
                    _ => return V::Err(CellErr::Value),
                };
                let approx = if args.len() == 4 {
                    let av = eval_ast(&args[3], cr, cc, model, book, sheet_idx, cache, visiting);
                    if let V::Err(e) = av { return V::Err(e); }
                    truthy(&av).unwrap_or(false)
                } else { true };
                let is_h = name == "HLOOKUP";
                let last = if is_h { c2 } else { r2 };
                let mut exact_hit = None;
                let mut approx_hit = None;
                for pos in if is_h { c1 } else { r1 }..=last {
                    let probe = if is_h { cell_value(r1, pos, tm, book, ti, cache, visiting) }
                                else { cell_value(pos, c1, tm, book, ti, cache, visiting) };
                    if exact_hit.is_none() && criteria_match(&probe, &key) {
                        exact_hit = Some(pos);
                        break;
                    }
                    if approx {
                        if let Some(ord) = cmp_vals(&probe, &key) {
                            if ord != std::cmp::Ordering::Greater {
                                let better = match approx_hit {
                                    None => true,
                                    Some(prev) => {
                                        let prev_probe = if is_h { cell_value(r1, prev, tm, book, ti, cache, visiting) }
                                                         else { cell_value(prev, c1, tm, book, ti, cache, visiting) };
                                        matches!(cmp_vals(&probe, &prev_probe), Some(std::cmp::Ordering::Greater))
                                    }
                                };
                                if better { approx_hit = Some(pos); }
                            }
                        }
                    }
                }
                let found = exact_hit.or(approx_hit).ok_or(CellErr::Value);
                let found = match found { Ok(p) => p, Err(e) => return V::Err(e) };
                return if is_h {
                    let tr = r1 + idx - 1;
                    if tr <= r2 { cell_value(tr, found, tm, book, ti, cache, visiting) } else { V::Err(CellErr::Ref) }
                } else {
                    let tc = c1 + idx - 1;
                    if tc <= c2 { cell_value(found, tc, tm, book, ti, cache, visiting) } else { V::Err(CellErr::Ref) }
                };
            }
            // eager functions: flatten ranges
            let mut vals: Vec<V> = Vec::new();
            for a in args {
                match a {
                    SExpr::Range(sname, r1, c1, r2, c2) => {
                        let (tm, ti) = match resolve_sheet(sname, model, book, sheet_idx) { Some(v) => v, None => return V::Err(CellErr::Ref) };
                        vals.extend(flatten_range((*r1, *c1), (*r2, *c2), tm, book, ti, cache, visiting))
                    }
                    other => vals.push(eval_ast(other, cr, cc, model, book, sheet_idx, cache, visiting)),
                }
            }
            match name.as_str() {
                "SUM" | "AVERAGE" | "MIN" | "MAX" | "COUNT" => {
                    let mut nums: Vec<f64> = Vec::new();
                    for v in &vals {
                        if let V::Err(e) = v {
                            return V::Err(*e);
                        }
                        if let Ok(n) = to_num(v) {
                            if !matches!(v, V::Blank) {
                                nums.push(n);
                            }
                        }
                    }
                    match name.as_str() {
                        "SUM" => V::Num(nums.iter().sum()),
                        "AVERAGE" => {
                            if nums.is_empty() {
                                V::Err(CellErr::Div0)
                            } else {
                                V::Num(nums.iter().sum::<f64>() / nums.len() as f64)
                            }
                        }
                        "MIN" => V::Num(nums.iter().cloned().fold(f64::INFINITY, f64::min)).normalize(),
                        "MAX" => V::Num(nums.iter().cloned().fold(f64::NEG_INFINITY, f64::max)).normalize(),
                        _ => {
                            // COUNT counts numeric values only
                            let cnt = vals
                                .iter()
                                .filter(|v| match v {
                                    V::Num(_) => true,
                                    V::Text(s) => s.trim().parse::<f64>().is_ok(),
                                    _ => false,
                                })
                                .count();
                            V::Num(cnt as f64)
                        }
                    }
                }
                "ROUND" => {
                    if vals.is_empty() || vals.len() > 2 {
                        return V::Err(CellErr::Value);
                    }
                    let x = match to_num(&vals[0]) {
                        Ok(v) => v,
                        Err(e) => return V::Err(e),
                    };
                    let d = if vals.len() == 2 {
                        match to_num(&vals[1]) {
                            Ok(v) => v.round() as i32,
                            Err(e) => return V::Err(e),
                        }
                    } else {
                        0
                    };
                    let f = 10f64.powi(d);
                    V::Num((x * f).round() / f)
                }
                "ABS" => {
                    if vals.len() != 1 {
                        return V::Err(CellErr::Value);
                    }
                    match to_num(&vals[0]) {
                        Ok(v) => V::Num(v.abs()),
                        Err(e) => V::Err(e),
                    }
                }
                "COUNTA" => {
                    let mut cnt = 0usize;
                    for v in &vals {
                        if let V::Err(e) = v { return V::Err(*e); }
                        match v {
                            V::Num(_) | V::Bool(_) => cnt += 1,
                            V::Text(t) if !t.is_empty() => cnt += 1,
                            _ => {}
                        }
                    }
                    V::Num(cnt as f64)
                }
                "PRODUCT" | "MEDIAN" | "STDEV" | "VAR" => {
                    let mut nums: Vec<f64> = Vec::new();
                    for v in &vals {
                        if let V::Err(e) = v { return V::Err(*e); }
                        if let Ok(n) = to_num(v) {
                            if !matches!(v, V::Blank | V::Text(_) | V::Bool(_)) { nums.push(n); }
                        }
                    }
                    match name.as_str() {
                        "PRODUCT" => V::Num(if nums.is_empty() { 0.0 } else { nums.iter().product() }),
                        "MEDIAN" => {
                            if nums.is_empty() { V::Err(CellErr::Value) } else {
                                nums.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                                let n = nums.len();
                                V::Num(if n % 2 == 1 { nums[n / 2] } else { (nums[n / 2 - 1] + nums[n / 2]) / 2.0 })
                            }
                        }
                        _ => {
                            if nums.len() < 2 { V::Err(CellErr::Div0) } else {
                                let m = nums.iter().sum::<f64>() / nums.len() as f64;
                                let var = nums.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / (nums.len() - 1) as f64;
                                if name == "VAR" { V::Num(var) } else { V::Num(var.sqrt()) }
                            }
                        }
                    }
                }
                "POWER" | "MOD" => {
                    if vals.len() != 2 { return V::Err(CellErr::Value); }
                    let a = match to_num(&vals[0]) { Ok(v) => v, Err(e) => return V::Err(e) };
                    let b = match to_num(&vals[1]) { Ok(v) => v, Err(e) => return V::Err(e) };
                    if name == "POWER" { V::Num(a.powf(b)) } else if b == 0.0 { V::Err(CellErr::Div0) } else { V::Num(a - b * (a / b).floor()) }
                }
                "SQRT" | "INT" | "SIGN" | "EXP" | "LN" | "LOG10" => {
                    if vals.len() != 1 { return V::Err(CellErr::Value); }
                    let a = match to_num(&vals[0]) { Ok(v) => v, Err(e) => return V::Err(e) };
                    match name.as_str() {
                        "SQRT" => if a >= 0.0 { V::Num(a.sqrt()) } else { V::Err(CellErr::Value) },
                        "INT" => V::Num(a.floor()),
                        "SIGN" => V::Num(if a > 0.0 { 1.0 } else if a < 0.0 { -1.0 } else { 0.0 }),
                        "EXP" => V::Num(a.exp()),
                        "LN" => if a > 0.0 { V::Num(a.ln()) } else { V::Err(CellErr::Value) },
                        _ => if a > 0.0 { V::Num(a.log10()) } else { V::Err(CellErr::Value) },
                    }
                }
                "AND" | "OR" => {
                    let mut acc = name == "AND";
                    for v in &vals {
                        if let V::Err(e) = v { return V::Err(*e); }
                        let b = match truthy(v) { Ok(b) => b, Err(e) => return V::Err(e) };
                        if name == "AND" { acc = acc && b; } else { acc = acc || b; }
                    }
                    V::Bool(acc)
                }
                "NOT" => {
                    if vals.len() != 1 { return V::Err(CellErr::Value); }
                    match truthy(&vals[0]) {
                        Ok(b) => V::Bool(!b),
                        Err(e) => V::Err(e),
                    }
                }
                "LEN" | "LEFT" | "RIGHT" | "MID" | "UPPER" | "LOWER" | "CONCAT" | "CONCATENATE" => {
                    let vtext = |v: &V| -> Result<String, CellErr> {
                        match v {
                            V::Err(e) => Err(*e),
                            V::Text(s) => Ok(s.clone()),
                            V::Num(n) => Ok(fmt_cell_num(*n)),
                            V::Bool(b) => Ok(if *b { "TRUE".into() } else { "FALSE".into() }),
                            V::Blank => Ok(String::new()),
                        }
                    };
                    match name.as_str() {
                        "CONCAT" | "CONCATENATE" => {
                            let mut out = String::new();
                            for v in &vals {
                                match vtext(v) { Ok(s) => out.push_str(&s), Err(e) => return V::Err(e) }
                            }
                            V::Text(out)
                        }
                        "LEN" => {
                            if vals.len() != 1 { return V::Err(CellErr::Value); }
                            match vtext(&vals[0]) { Ok(s) => V::Num(s.chars().count() as f64), Err(e) => V::Err(e) }
                        }
                        "UPPER" | "LOWER" => {
                            if vals.len() != 1 { return V::Err(CellErr::Value); }
                            match vtext(&vals[0]) {
                                Ok(s) => V::Text(if name == "UPPER" { s.to_uppercase() } else { s.to_lowercase() }),
                                Err(e) => V::Err(e),
                            }
                        }
                        "LEFT" | "RIGHT" => {
                            if vals.is_empty() || vals.len() > 2 { return V::Err(CellErr::Value); }
                            let s = match vtext(&vals[0]) { Ok(s) => s, Err(e) => return V::Err(e) };
                            let n = if vals.len() == 2 { match to_num(&vals[1]) { Ok(v) => v.max(0.0).round() as usize, Err(e) => return V::Err(e) } } else { 1 };
                            let chars: Vec<char> = s.chars().collect();
                            let take = n.min(chars.len());
                            let out: String = if name == "LEFT" { chars[..take].iter().collect() } else { chars[chars.len() - take..].iter().collect() };
                            V::Text(out)
                        }
                        _ => {
                            if vals.len() != 3 { return V::Err(CellErr::Value); }
                            let s = match vtext(&vals[0]) { Ok(s) => s, Err(e) => return V::Err(e) };
                            let st = match to_num(&vals[1]) { Ok(v) => v.max(1.0).round() as usize, Err(e) => return V::Err(e) };
                            let ln = match to_num(&vals[2]) { Ok(v) => v.max(0.0).round() as usize, Err(e) => return V::Err(e) };
                            let chars: Vec<char> = s.chars().collect();
                            let start = (st - 1).min(chars.len());
                            let end = (start + ln).min(chars.len());
                            V::Text(chars[start..end].iter().collect())
                        }
                    }
                }
                "COUNTIF" => {
                    if vals.len() != 2 { return V::Err(CellErr::Value); }
                    let crit = &vals[1];
                    let cnt = vals[..1].iter().filter(|v| criteria_match(v, crit)).count();
                    V::Num(cnt as f64)
                }
                // V5.3 M6: 17 new functions.
                "SUMIFS" | "MAXIFS" | "MINIFS" => {
                    if args.len() < 3 || args.len() % 2 == 0 {
                        return V::Err(CellErr::Value);
                    }
                    let tvals = eval_arg(&args[0], cr, cc, model, book, sheet_idx, cache, visiting);
                    let mut pairs: Vec<(Vec<V>, V)> = Vec::new();
                    for i in (1..args.len()).step_by(2) {
                        let rv = eval_arg(&args[i], cr, cc, model, book, sheet_idx, cache, visiting);
                        let crit = eval_ast(&args[i + 1], cr, cc, model, book, sheet_idx, cache, visiting);
                        if let V::Err(e) = &crit { return V::Err(*e); }
                        pairs.push((rv, crit));
                    }
                    let mut hits = Vec::new();
                    for (i, tv) in tvals.iter().enumerate() {
                        if !pairs.iter().all(|(rv, crit)| rv.get(i).map(|v| criteria_match(v, crit)).unwrap_or(false)) {
                            continue;
                        }
                        if let V::Err(e) = tv { return V::Err(*e); }
                        if matches!(tv, V::Blank | V::Bool(_)) { continue; }
                        if let Ok(n) = to_num(tv) { hits.push(n); }
                    }
                    match name.as_str() {
                        "SUMIFS" => V::Num(hits.iter().sum()),
                        "MAXIFS" => V::Num(if hits.is_empty() { 0.0 } else { hits.iter().cloned().fold(f64::NEG_INFINITY, f64::max) }),
                        _ => V::Num(if hits.is_empty() { 0.0 } else { hits.iter().cloned().fold(f64::INFINITY, f64::min) }),
                    }
                }
                "AVERAGEIF" => {
                    if args.len() < 2 || args.len() > 3 {
                        return V::Err(CellErr::Value);
                    }
                    let rvals = eval_arg(&args[0], cr, cc, model, book, sheet_idx, cache, visiting);
                    let crit = eval_ast(&args[1], cr, cc, model, book, sheet_idx, cache, visiting);
                    if let V::Err(e) = &crit { return V::Err(*e); }
                    let svals = if args.len() == 3 {
                        eval_arg(&args[2], cr, cc, model, book, sheet_idx, cache, visiting)
                    } else { rvals.clone() };
                    let mut nums = Vec::new();
                    for (i, rv) in rvals.iter().enumerate() {
                        if !criteria_match(rv, &crit) { continue; }
                        let sv = match svals.get(i) { Some(v) => v, None => return V::Err(CellErr::Ref) };
                        if let V::Err(e) = sv { return V::Err(*e); }
                        if matches!(sv, V::Blank | V::Bool(_)) { continue; }
                        if let Ok(n) = to_num(sv) { nums.push(n); }
                    }
                    if nums.is_empty() { V::Err(CellErr::Div0) } else { V::Num(nums.iter().sum::<f64>() / nums.len() as f64) }
                }
                "ROUNDUP" | "ROUNDDOWN" => {
                    if vals.is_empty() || vals.len() > 2 { return V::Err(CellErr::Value); }
                    let x = match to_num(&vals[0]) { Ok(v) => v, Err(e) => return V::Err(e) };
                    let d = if vals.len() == 2 {
                        match to_num(&vals[1]) { Ok(v) => v.round() as i32, Err(e) => return V::Err(e) }
                    } else { 0 };
                    let f = 10f64.powi(d);
                    let scaled = x * f;
                    V::Num(if name == "ROUNDUP" {
                        if scaled >= 0.0 { scaled.ceil() / f } else { scaled.floor() / f }
                    } else {
                        scaled.trunc() / f
                    })
                }
                "CEILING" | "FLOOR" => {
                    if vals.is_empty() || vals.len() > 2 { return V::Err(CellErr::Value); }
                    let x = match to_num(&vals[0]) { Ok(v) => v, Err(e) => return V::Err(e) };
                    let sig = if vals.len() == 2 {
                        match to_num(&vals[1]) { Ok(v) => v, Err(e) => return V::Err(e) }
                    } else { 1.0 };
                    if sig == 0.0 { return V::Err(CellErr::Div0); }
                    if (x < 0.0 && sig > 0.0) || (x > 0.0 && sig < 0.0) { return V::Err(CellErr::Value); }
                    V::Num(if name == "CEILING" { (x / sig).ceil() * sig } else { (x / sig).floor() * sig })
                }
                "TEXT" => {
                    if vals.len() != 2 { return V::Err(CellErr::Value); }
                    let fmt = match vtext(&vals[1]) { Ok(s) => s, Err(e) => return V::Err(e) };
                    if fmt.is_empty() {
                        match vtext(&vals[0]) { Ok(s) => V::Text(s), Err(e) => V::Err(e) }
                    } else if matches!(vals[0], V::Num(_) | V::Bool(_) | V::Blank) {
                        let n = match to_num(&vals[0]) { Ok(v) => v, Err(e) => return V::Err(e) };
                        if !validate_numfmt(&fmt) { V::Err(CellErr::Value) }
                        else { V::Text(fmt_numfmt(n, &fmt).unwrap_or_else(|| fmt_cell_num(n))) }
                    } else {
                        match vtext(&vals[0]) { Ok(s) => V::Text(s), Err(e) => V::Err(e) }
                    }
                }
                "VALUE" => {
                    if vals.len() != 1 { return V::Err(CellErr::Value); }
                    if let V::Err(e) = &vals[0] { return V::Err(*e); }
                    if let V::Num(n) = vals[0] { return V::Num(n); }
                    let s = match vtext(&vals[0]) { Ok(s) => s.trim().to_string(), Err(e) => return V::Err(e) };
                    let cleaned: String = s.chars().filter(|c| !matches!(c, ',' | '¥' | '￥' | '$' | ' ')).collect();
                    let parsed = if let Some(pct) = cleaned.strip_suffix('%') {
                        pct.parse::<f64>().ok().map(|n| n / 100.0)
                    } else {
                        cleaned.parse::<f64>().ok().or_else(|| parse_date_days(&s))
                    };
                    match parsed { Some(n) if n.is_finite() => V::Num(n), _ => V::Err(CellErr::Value) }
                }
                "COUNTBLANK" => {
                    let cnt = vals.iter().filter(|v| matches!(v, V::Blank) || matches!(v, V::Text(s) if s.trim().is_empty())).count();
                    V::Num(cnt as f64)
                }
                "SUBTOTAL" => {
                    if vals.len() < 2 { return V::Err(CellErr::Value); }
                    let code = match to_num(&vals[0]) { Ok(v) => v.round() as i32, Err(e) => return V::Err(e) };
                    let code = if (101..=111).contains(&code) { code - 100 } else { code };
                    if !(1..=11).contains(&code) { return V::Err(CellErr::Value); }
                    subtotal_agg(code, &vals[1..])
                }
                _ => V::Err(CellErr::Name),
            }
        }
    }
}

trait Normalize {
    fn normalize(self) -> V;
}

impl Normalize for V {
    fn normalize(self) -> V {
        match self {
            V::Num(n) if !n.is_finite() => V::Err(CellErr::Value),
            other => other,
        }
    }
}

/// Open the editor sheet from the current result rows.
pub fn open_sheet(rows: &[ResultRowView]) -> SheetModel {
    let cols = vec!["变量".to_string(), "指标".to_string(), "数值".to_string(), "调整后".to_string(), "备注".to_string()];
    SheetModel::from_result(rows, cols)
}

pub fn _unused_err() -> AppError {
    AppError::validation("unused")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model() -> SheetModel {
        let rows = vec![
            make_row("售价", "均值", "10"),
            make_row("售价", "标准差", "2"),
            make_row("售价", "方差", "4"),
        ];
        SheetModel::from_result(&rows, vec!["变量".into(), "指标".into(), "数值".into(), "调整后".into(), "备注".into()])
    }

    fn make_row(v: &str, m: &str, d: &str) -> ResultRowView {
        ResultRowView {
            variable: v.into(),
            metric_key: "x".into(),
            label: m.into(),
            label_en: m.into(),
            value: d.parse().ok(),
            display: d.into(),
            num: d.parse().ok(),
            group: "center".into(),
        }
    }

    #[test]
    fn arithmetic_and_refs() {
        let mut m = model();
        let p = m.set(1, 3, "=C1*1.1");
        assert!(p.ok);
        assert!((m.cells[1][3].value - 11.0).abs() < 1e-9);
        assert_eq!(m.marks[1][3], 2);
    }

    #[test]
    fn sum_range_and_functions() {
        let mut m = model();
        assert!(m.set(2, 3, "=SUM(C1:C3)").ok);
        assert!((m.cells[2][3].value - 16.0).abs() < 1e-9);
        assert!(m.set(2, 4, "=AVERAGE(C1:C3)").ok);
        assert!((m.cells[2][4].value - 16.0 / 3.0).abs() < 1e-9);
        assert!(m.set(0, 4, "=MAX(C1:C3)").ok);
        assert!((m.cells[0][4].value - 10.0).abs() < 1e-9);
        assert!(m.set(0, 3, "=COUNT(A1:A3)").ok);
        assert_eq!(m.cells[0][3].value, 0.0);
        assert!(m.set(1, 4, "=ROUND(10.567, 2)").ok);
        assert!((m.cells[1][4].value - 10.57).abs() < 1e-9);
        assert!(m.set(2, 4, "=ABS(-3)").ok);
        assert_eq!(m.cells[2][4].value, 3.0);
    }

    #[test]
    fn div_zero_propagates() {
        let mut m = model();
        assert!(m.set(0, 3, "=C1/0").ok);
        assert_eq!(m.cells[0][3].display, "#DIV/0!");
        assert!(m.set(0, 4, "=D1+1").ok);
        assert_eq!(m.cells[0][4].display, "#DIV/0!");
        assert!(m.set(1, 4, "=IFERROR(D1+1, 99)").ok);
        assert_eq!(m.cells[1][4].value, 99.0);
    }

    #[test]
    fn if_is_lazy_and_comparisons() {
        let mut m = model();
        assert!(m.set(0, 3, "=IF(C1>5, 1, 0)").ok);
        assert_eq!(m.cells[0][3].value, 1.0);
        assert!(m.set(1, 3, "=IF(C2>5, 1/0, 7)").ok);
        assert_eq!(m.cells[1][3].value, 7.0);
        assert!(m.set(2, 3, "=IF(C3=4, \"yes\", \"no\")").ok);
        assert_eq!(m.cells[2][3].display, "yes");
    }

    #[test]
    fn circular_reference_detected() {
        let mut m = model();
        assert!(m.set(0, 3, "=E1+1").ok);
        assert!(m.set(0, 4, "=D1+1").ok);
        assert_eq!(m.cells[0][3].display, "#CIRC!");
        assert_eq!(m.cells[0][4].display, "#CIRC!");
    }

    #[test]
    fn ref_and_name_errors() {
        let mut m = model();
        assert!(m.set(0, 3, "=ZZ999").ok);
        assert_eq!(m.cells[0][3].display, "#REF!");
        assert!(m.set(0, 4, "=NOPE(1)").ok == false);
        // compile error keeps the previous value
        assert_eq!(m.cells[0][4].display, "");
    }

    #[test]
    fn undo_redo_restore_state() {
        let mut m = model();
        assert!(m.set(1, 3, "=C1*2").ok);
        assert!((m.cells[1][3].value - 20.0).abs() < 1e-9);
        let u = m.undo();
        assert!(u.ok);
        assert_eq!(m.cells[1][3].display, "");
        let r = m.redo();
        assert!(r.ok);
        assert!((m.cells[1][3].value - 20.0).abs() < 1e-9);
        assert_eq!(m.n_edits, 1);
    }

    #[test]
    fn dependency_recalculation() {
        let mut m = model();
        assert!(m.set(1, 3, "=C1*2").ok);
        assert!((m.cells[1][3].value - 20.0).abs() < 1e-9);
        // change C1 (10 -> 20) via direct set
        assert!(m.set(0, 2, "20").ok);
        assert!((m.cells[1][3].value - 40.0).abs() < 1e-9);
    }

    #[test]
    fn cell_name_format() {
        assert_eq!(cell_name(0, 0), "A1");
        assert_eq!(cell_name(1, 3), "D2");
        assert_eq!(cell_name(9, 26), "AA10");
    }

    #[test]
    fn range_paste_clear_and_fill_series() {
        let mut m = model();
        let p = m.set_range(0, 3, &vec![vec!["10".into(), "20".into()], vec!["30".into(), "40".into()]]);
        assert!(p.ok);
        assert_eq!(m.page(0, 10).rows[0].cells[3], "10");
        assert_eq!(m.page(0, 10).rows[1].cells[4], "40");
        // series fill from rows 0..1 (10, 20) into rows 0..3 -> 10, 20, 30, 40
        let p = m.fill(0, 3, 1, 3, 0, 3, 3, 3, "series");
        assert!(p.ok);
        let pg = m.page(0, 10);
        assert_eq!(pg.rows[2].cells[3], "50");
        // copy fill from a source cell propagates formula text
        assert!(m.set(0, 4, "=$C$1*2").ok);
        let p = m.fill(0, 4, 0, 4, 0, 4, 2, 4, "copy");
        assert!(p.ok);
        assert_eq!(m.page(0, 10).rows[2].raws[4].as_deref(), Some("=$C$1*2"));
        // clear range + undo chain
        let p = m.clear_range(0, 3, 0, 4);
        assert!(p.ok && p.cleared);
        assert_eq!(m.page(0, 10).rows[0].cells[3], "");
        m.undo();
        assert_eq!(m.page(0, 10).rows[0].cells[3], "10");
        // bad formula inside a pasted block is rejected atomically
        let before = m.page(0, 10).rows[0].cells[3].clone();
        let p = m.set_range(0, 3, &vec![vec!["99".into()], vec!["=BADFN(1)".into()]]);
        assert!(!p.ok);
        assert_eq!(m.page(0, 10).rows[0].cells[3], before);
    }

    #[test]
    fn styles_merge_numfmt_and_columns() {
        let mut m = model();
        let p = m.style_range(0, 2, 0, 2, &serde_json::json!({"bold": true, "numfmt": "0.00", "bg": "#112233"}));
        assert!(p.ok);
        let row = &m.page(0, 5).rows[0];
        assert!(row.styles[2].bold);
        assert_eq!(row.cells[2], "10.00");
        assert_eq!(row.styles[2].bg, "#112233");
        // numfmt percent / thousands
        m.style_range(1, 2, 1, 2, &serde_json::json!({"numfmt": "0.0%"}));
        assert_eq!(m.page(0, 5).rows[1].cells[2], "200.0%");
        // merge + undo
        let p = m.merge_range(0, 0, 1, 1, false);
        assert!(p.ok);
        assert_eq!(m.page(0, 10).merges, vec![[0, 0, 1, 1]]);
        m.undo();
        assert!(m.page(0, 10).merges.is_empty());
        m.redo();
        assert_eq!(m.page(0, 10).merges.len(), 1);
        m.merge_range(0, 0, 1, 1, true);
        assert!(m.page(0, 10).merges.is_empty());
        // insert / delete rows shift cells
        let p = m.insert_rows(0, 1);
        assert!(p.ok);
        assert_eq!(m.rows, 4);
        assert_eq!(m.page(0, 10).rows[1].cells[0], "售价");
        let p = m.delete_rows(0, 1);
        assert!(p.ok);
        assert_eq!(m.rows, 3);
        assert_eq!(m.page(0, 10).rows[0].cells[0], "售价");
        // insert / delete columns
        let p = m.insert_cols(1, 1);
        assert!(p.ok);
        assert_eq!(m.n_cols(), 6);
        assert_eq!(m.page(0, 10).rows[0].cells[1], "");
        let p = m.delete_cols(1, 1);
        assert!(p.ok);
        assert_eq!(m.n_cols(), 5);
        assert_eq!(m.page(0, 10).rows[0].cells[1], "均值");
    }

    #[test]
    fn sort_find_replace_and_new_functions() {
        let mut m = model();
        // sort column C descending: 10, 4, 2 -> 10, 4, 2 already; ascending -> 2, 4, 10
        let p = m.sort_range(0, 0, 2, 4, 2, true);
        assert!(p.ok);
        let pg = m.page(0, 10);
        assert_eq!(pg.rows[0].cells[2], "2");
        assert_eq!(pg.rows[2].cells[2], "10");
        // find + replace
        let hits = m.find_all("售价", true);
        assert_eq!(hits.len(), 3);
        let p = m.replace_all("售价", "单价", true);
        assert!(p.ok);
        assert_eq!(m.page(0, 10).rows[0].cells[0], "单价");
        m.undo();
        assert_eq!(m.page(0, 10).rows[0].cells[0], "售价");
        // new formula functions
        assert!(m.set(0, 3, "=MEDIAN(C1:C3)").ok);
        assert!(m.set(0, 4, "=STDEV(C1:C3)").ok);
        assert!(m.set(1, 3, "=COUNTIF(C1:C3, \"4\")").ok);
        assert!(m.set(1, 4, "=CONCAT(\"a\",LEFT(\"xyz\",2),LEN(\"hello\"))").ok);
        assert!(m.set(2, 3, "=IF(AND(C1=2,OR(C2=4,C3=3)),POWER(C1,2),0)").ok);
        assert!(m.set(2, 4, "=ROUND(SQRT(16)+MOD(7,3)+ABS(-1),0)").ok);
        let pg = m.page(0, 10);
        assert_eq!(pg.rows[0].cells[3], "4");
        assert_eq!(pg.rows[0].cells[4], "4.163332");
        assert_eq!(pg.rows[1].cells[3], "1");
        assert_eq!(pg.rows[1].cells[4], "axy5");
        assert_eq!(pg.rows[2].cells[3], "4");
        assert_eq!(pg.rows[2].cells[4], "6");
        // absolute refs work
        assert!(m.set(0, 4, "=$C$1+$C2").ok);
        assert_eq!(m.page(0, 10).rows[0].cells[4], "6");
    }

    // -----------------------------------------------------------------------
    // V3.6: freeze panes / conditional formatting / format painter / formula shift
    // -----------------------------------------------------------------------

    fn big_model(n: usize) -> SheetModel {
        let rows: Vec<ResultRowView> = (0..n).map(|i| make_row("变量", &format!("指标{}", i), &format!("{}", i + 1))).collect();
        SheetModel::from_result(
            &rows,
            vec!["变量".into(), "指标".into(), "数值".into(), "调整后".into(), "备注".into()],
        )
    }

    fn no_freeze() -> EditorFreeze {
        EditorFreeze { rows: 0, cols: 0 }
    }

    fn all_displays(m: &SheetModel) -> Vec<String> {
        let mut out = Vec::new();
        for r in 0..m.rows {
            for c in 0..m.n_cols() {
                out.push(m.styled_display(r, c));
            }
        }
        out
    }

    #[test]
    fn freeze_clamp_and_undo() {
        let mut m = big_model(20);
        let p = m.set_freeze(50, 50);
        assert!(p.ok);
        assert_eq!(m.freeze, EditorFreeze { rows: 19, cols: 4 });
        assert_eq!(p.freeze, m.freeze);
        assert_eq!(p.undo_depth, 1);
        // undo / redo round trip
        let p = m.undo();
        assert_eq!(m.freeze, no_freeze());
        assert_eq!(p.freeze, m.freeze);
        let p = m.redo();
        assert_eq!(m.freeze, EditorFreeze { rows: 19, cols: 4 });
        assert_eq!(p.freeze, m.freeze);

        let depth = m.undo.len();
        let p = m.set_freeze(1, 0);
        assert!(p.ok);
        assert_eq!(m.freeze, EditorFreeze { rows: 1, cols: 0 });
        assert_eq!(p.freeze, m.freeze);
        assert_eq!(m.undo.len(), depth + 1);
        // idempotent: no undo entry
        let p = m.set_freeze(1, 0);
        assert!(p.ok);
        assert_eq!(m.undo.len(), depth + 1);
        assert_eq!(m.page(0, 3).freeze, EditorFreeze { rows: 1, cols: 0 });
        m.undo();
        assert_eq!(m.freeze, EditorFreeze { rows: 19, cols: 4 });
        m.redo();
        assert_eq!(m.freeze, EditorFreeze { rows: 1, cols: 0 });

        // clearing when already unfrozen does not add an undo entry
        let mut m2 = big_model(20);
        let p = m2.set_freeze(0, 0);
        assert!(p.ok);
        assert_eq!(p.undo_depth, 0);
        assert_eq!(m2.undo.len(), 0);
        assert_eq!(m2.freeze, no_freeze());
    }

    #[test]
    fn freeze_snapshot_keeps_after_row_ops() {
        let mut m = big_model(20);
        assert!(m.set_freeze(1, 0).ok);
        let p = m.insert_rows(0, 1);
        assert!(p.ok);
        assert_eq!(m.freeze, EditorFreeze { rows: 1, cols: 0 });
        assert_eq!(p.freeze, EditorFreeze { rows: 1, cols: 0 });
        assert_eq!(m.page(0, 5).freeze, EditorFreeze { rows: 1, cols: 0 });
        assert_eq!(m.meta(vec![100.0; 5], 30.0).freeze, EditorFreeze { rows: 1, cols: 0 });
        // undo restores the snapshot (freeze unchanged by insert_rows, still {1,0})
        m.undo();
        assert_eq!(m.freeze, EditorFreeze { rows: 1, cols: 0 });
    }

    #[test]
    fn patch_echo_carries_freeze_and_cf() {
        let mut m = big_model(20);
        assert!(m.set_freeze(1, 1).ok);
        let p = m.cf_add("databar", [0, 2, 3, 2], None, None, None, None, None).unwrap();
        assert!(p.ok);
        assert_eq!(p.cf_rules.len(), 1);
        assert_eq!(p.freeze, EditorFreeze { rows: 1, cols: 1 });

        // style_range with an empty patch → early return, still echoes state
        let p = m.style_range(0, 0, 0, 0, &serde_json::json!({}));
        assert!(p.ok);
        assert_eq!(p.freeze, EditorFreeze { rows: 1, cols: 1 });
        assert_eq!(p.cf_rules.len(), 1);
        assert_eq!(p.undo_depth, m.undo.len());

        // replace_all with an empty query / no hit → early return, still echoes state
        let p = m.replace_all("", "x", false);
        assert!(p.ok);
        assert_eq!(p.freeze, EditorFreeze { rows: 1, cols: 1 });
        assert_eq!(p.cf_rules.len(), 1);
        let p = m.replace_all("不存在的内容", "x", false);
        assert!(p.ok);
        assert_eq!(p.freeze, EditorFreeze { rows: 1, cols: 1 });
        assert_eq!(p.cf_rules.len(), 1);

        // undo of the cf_add restores to the freeze-only state and echoes it
        let p = m.undo();
        assert!(p.ok);
        assert_eq!(p.freeze, EditorFreeze { rows: 1, cols: 1 });
        assert!(p.cf_rules.is_empty());
        let p = m.redo();
        assert_eq!(p.cf_rules.len(), 1);

        // empty undo stack → still echoes current state
        let mut m2 = big_model(10);
        assert!(m2.set_freeze(1, 1).ok);
        assert!(m2.cf_add("databar", [0, 2, 3, 2], None, None, None, None, None).unwrap().ok);
        assert!(m2.undo().ok);
        assert!(m2.undo().ok);
        assert!(m2.undo().ok);
        assert!(m2.undo().ok);
        let p = m2.undo();
        assert!(p.ok);
        assert_eq!(p.freeze, m2.freeze);
        assert_eq!(p.cf_rules.len(), m2.cf_rules.len());
        let p = m2.redo();
        assert_eq!(p.freeze, m2.freeze);
        assert_eq!(p.cf_rules.len(), m2.cf_rules.len());
    }

    #[test]
    fn cf_add_validation() {
        let mut m = big_model(20);
        let e = m.cf_add("bad", [0, 0, 1, 1], None, None, None, None, None).unwrap_err();
        assert!(e.message.contains("未知的条件格式类型"), "{}", e.message);
        let e = m.cf_add("databar", [0, 2, 1, 2], None, None, None, Some("red"), None).unwrap_err();
        assert!(e.message.contains("颜色格式无效"), "{}", e.message);
        let one = vec!["#FF0000".to_string()];
        let e = m.cf_add("color2", [0, 2, 1, 2], None, None, None, None, Some(one.as_slice())).unwrap_err();
        assert_eq!(e.message, "色阶颜色数量不符");
        let e = m.cf_add("cell", [0, 2, 1, 2], None, None, None, None, None).unwrap_err();
        assert!(e.message.contains("未知的单元格规则"), "{}", e.message);
        let e = m.cf_add("cell", [0, 2, 1, 2], Some("gt"), None, None, None, None).unwrap_err();
        assert_eq!(e.message, "需要数值");
        let e = m.cf_add("cell", [0, 2, 1, 2], Some("between"), Some(1.0), None, None, None).unwrap_err();
        assert_eq!(e.message, "需要数值");
        let e = m.cf_add("cell", [0, 2, 1, 2], Some("between"), Some(2000.0), Some(1000.0), None, None).unwrap_err();
        assert_eq!(e.message, "下界不能大于上界");
        let e = m.cf_add("databar", [30, 0, 31, 1], None, None, None, None, None).unwrap_err();
        assert_eq!(e.message, "区域超出表格范围");
        // nothing was stored by any failing call
        assert!(m.cf_rules.is_empty());
        assert_eq!(m.undo.len(), 0);
        // dup stores the default highlight colour and ignores values
        let p = m.cf_add("cell", [0, 2, 2, 2], Some("dup"), Some(1.0), Some(2.0), None, None).unwrap();
        assert!(p.ok);
        let r = &m.cf_rules[0];
        assert_eq!(r.op, "dup");
        assert_eq!(r.color, "#F59E0B");
        assert_eq!(r.v1, None);
        assert_eq!(r.v2, None);
        assert_eq!(r.range, [0, 2, 2, 2]);
    }

    #[test]
    fn cf_add_defaults_and_order() {
        let mut m = big_model(20);
        let d0 = m.undo.len();
        let p = m.cf_add("databar", [0, 2, 9, 2], None, None, None, None, None).unwrap();
        assert!(p.ok);
        assert_eq!(m.undo.len(), d0 + 1);
        let r0 = &m.cf_rules[0];
        assert_eq!(r0.kind, "databar");
        assert_eq!(r0.color, "#2DD4BF");
        assert_eq!(r0.range, [0, 2, 9, 2]);
        assert_eq!(r0.id, 1);
        assert_eq!(r0.op, "");
        assert_eq!(r0.v1, None);
        assert!(r0.colors.is_empty());

        let p = m.cf_add("cell", [0, 2, 9, 2], Some("gt"), Some(1000.0), None, None, None).unwrap();
        assert!(p.ok);
        assert_eq!(m.undo.len(), d0 + 2);
        assert_eq!(m.cf_rules[1].id, 2);
        assert_eq!(m.cf_rules[1].op, "gt");
        assert_eq!(m.cf_rules[1].v1, Some(1000.0));
        assert_eq!(m.cf_rules[1].color, "#F59E0B");

        let p = m.cf_add("color2", [0, 2, 9, 2], None, None, None, None, None).unwrap();
        assert!(p.ok);
        assert_eq!(p.cf_rules.len(), 3);
        assert_eq!(m.cf_rules[2].kind, "color2");
        assert_eq!(m.cf_rules[2].colors, vec!["#F8696B".to_string(), "#63BE7B".to_string()]);
        assert_eq!(m.cf_rules[2].color, "");
        assert_eq!(m.cf_rules[2].id, 3);
        assert_eq!(m.cf_rules.iter().map(|r| r.kind.as_str()).collect::<Vec<_>>(), vec!["databar", "cell", "color2"]);

        // custom stops
        let stops = vec!["#000000".to_string(), "#888888".to_string(), "#FFFFFF".to_string()];
        let p = m.cf_add("color3", [1, 3, 2, 4], None, None, None, None, Some(stops.as_slice())).unwrap();
        assert!(p.ok);
        assert_eq!(m.cf_rules[3].colors, stops);
        assert_eq!(m.cf_rules[3].id, 4);

        // editor_page returns the full rule list for any offset / limit
        assert_eq!(m.page(0, 1).cf_rules.len(), 4);
        assert_eq!(m.page(5, 2).cf_rules.len(), 4);
        assert_eq!(m.page(0, 1).cf_rules, m.page(5, 2).cf_rules);
        assert_eq!(m.meta(vec![100.0; 5], 30.0).cf_rules.len(), 4);
    }

    #[test]
    fn cf_clear_intersection() {
        let mut m = big_model(20);
        m.cf_add("databar", [0, 2, 4, 2], None, None, None, None, None).unwrap();
        m.cf_add("color2", [10, 2, 14, 2], None, None, None, None, None).unwrap();
        let d = m.undo.len();
        // intersects only rule 1
        let p = m.cf_clear(0, 2, 4, 2).unwrap();
        assert!(p.ok);
        assert_eq!(p.cf_removed, 1);
        assert_eq!(p.cf_rules.len(), 1);
        assert_eq!(m.cf_rules.len(), 1);
        assert_eq!(m.cf_rules[0].kind, "color2");
        assert_eq!(m.undo.len(), d + 1);
        // non-intersecting selection → no undo, cf_removed 0
        let d = m.undo.len();
        let p = m.cf_clear(5, 0, 9, 1).unwrap();
        assert!(p.ok);
        assert_eq!(p.cf_removed, 0);
        assert_eq!(p.cf_rules.len(), 1);
        assert_eq!(m.cf_rules.len(), 1);
        assert_eq!(m.undo.len(), d);
        // one undo restores the cleared rule
        let p = m.undo();
        assert_eq!(m.cf_rules.len(), 2);
        assert_eq!(p.cf_rules.len(), 2);
    }

    #[test]
    fn cf_clear_undo() {
        let mut m = big_model(20);
        m.cf_add("databar", [0, 2, 4, 2], None, None, None, None, None).unwrap();
        m.cf_add("cell", [0, 2, 4, 2], Some("gt"), Some(1.0), None, None, None).unwrap();
        let p = m.cf_clear(0, 0, 19, 4).unwrap();
        assert_eq!(p.cf_removed, 2);
        assert!(m.cf_rules.is_empty());
        // clearing again → no rule, no undo
        let d = m.undo.len();
        let p = m.cf_clear(0, 0, 19, 4).unwrap();
        assert_eq!(p.cf_removed, 0);
        assert_eq!(m.undo.len(), d);
        // one undo brings both rules back
        let p = m.undo();
        assert_eq!(m.cf_rules.len(), 2);
        assert_eq!(p.cf_rules.len(), 2);
        assert_eq!(m.cf_rules[0].kind, "databar");
        assert_eq!(m.cf_rules[1].kind, "cell");
    }

    #[test]
    fn format_painter_tiles_and_noop() {
        let mut m = big_model(8);
        // distinct styles on the 2×2 source block A1:B2
        m.style_range(0, 0, 0, 0, &serde_json::json!({"bold": true, "bg": "#111111"}));
        m.style_range(0, 1, 0, 1, &serde_json::json!({"italic": true, "color": "#222222"}));
        m.style_range(1, 0, 1, 0, &serde_json::json!({"align": "center"}));
        m.style_range(1, 1, 1, 1, &serde_json::json!({"numfmt": "0.00"}));
        let src_style = |r: usize, c: usize| m.styles[r][c].clone();
        let a = src_style(0, 0);
        let b = src_style(0, 1);
        let c0 = src_style(1, 0);
        let d = src_style(1, 1);
        let displays_before = all_displays(&m);
        let raws_before = m.raws.clone();
        let marks_before = m.marks.clone();

        let depth = m.undo.len();
        let p = m.format_painter([0, 0, 1, 1], [2, 0, 5, 2]).unwrap();
        assert!(p.ok);
        assert_eq!(m.undo.len(), depth + 1);
        for r in 2..=5usize {
            for c in 0..=2usize {
                let exp = match ((r - 2) % 2, c % 2) {
                    (0, 0) => &a,
                    (0, 1) => &b,
                    (1, 0) => &c0,
                    _ => &d,
                };
                assert_eq!(&m.styles[r][c], exp, "style mismatch at {}:{}", r, c);
            }
        }
        // values / raws / marks untouched
        let displays_after = all_displays(&m);
        assert_eq!(displays_before, displays_after);
        assert_eq!(raws_before, m.raws);
        assert_eq!(marks_before, m.marks);
        assert!(m.merges.is_empty());

        // no-op: same src → dst produces no undo entry
        let depth = m.undo.len();
        let p = m.format_painter([0, 0, 1, 1], [2, 0, 5, 2]).unwrap();
        assert!(p.ok);
        assert_eq!(m.undo.len(), depth);
        // undo restores the styles in one step
        m.undo();
        assert_eq!(m.styles[2][0], CellStyle::default());
        // out of range
        let e = m.format_painter([0, 0, 1, 1], [9, 0, 9, 1]).unwrap_err();
        assert_eq!(e.message, "目标区域超出表格范围");
        let e = m.format_painter([30, 0, 31, 1], [0, 0, 0, 1]).unwrap_err();
        assert_eq!(e.message, "源区域超出表格范围");
    }

    #[test]
    fn shift_formula_text_matrix() {
        // relative / absolute / mixed
        assert_eq!(shift_formula_text("=A1+B1", 1, 0), "=A2+B2");
        assert_eq!(shift_formula_text("=A$1+$A2+$A$1", 1, 1), "=B$1+$A3+$A$1");
        assert_eq!(shift_formula_text("=$A$1+100", 1, 1), "=$A$1+100");
        // ranges
        assert_eq!(shift_formula_text("=SUM(A1:B2)", 1, 1), "=SUM(B2:C3)");
        // string literals untouched, function names untouched
        assert_eq!(shift_formula_text("=COUNTIF(A1:A5,\"A1\")", 1, 0), "=COUNTIF(A2:A6,\"A1\")");
        assert_eq!(shift_formula_text("=LOG10(A1)", 1, 0), "=LOG10(A2)");
        // #REF! when leaving the sheet
        assert_eq!(shift_formula_text("=A1+1", -1, 0), "=#REF!+1");
        assert_eq!(shift_formula_text("=A1", 0, -1), "=#REF!");
        assert_eq!(shift_formula_text("=XFD1", 0, 1), "=#REF!");
        // zero shift = verbatim (case preserved)
        assert_eq!(shift_formula_text("=a1+b1", 0, 0), "=a1+b1");
        // non formula text
        assert_eq!(shift_formula_text("hello", 1, 1), "hello");
        assert_eq!(shift_formula_text("A1", 1, 1), "A1");
        // output is upper-cased
        assert_eq!(shift_formula_text("=a1+b1", 1, 0), "=A2+B2");
        // whole-token matching: A1X / AB12C are not references
        assert_eq!(shift_formula_text("=A1X", 1, 0), "=A1X");
        assert_eq!(shift_formula_text("=AB12C", 1, 0), "=AB12C");
        // 2-letter columns
        assert_eq!(shift_formula_text("=AB12", 1, 0), "=AB13");
        assert_eq!(shift_formula_text("=Z1", 0, 1), "=AA1");
        // multiple refs incl. function args
        assert_eq!(shift_formula_text("=IF(A1>0,SUM(B1:C1),0)", 1, 1), "=IF(B2>0,SUM(C2:D2),0)");
        assert_eq!(cell_name(0, 26), "AA1");
        assert_eq!(col_letters(0), "A");
        assert_eq!(col_letters(25), "Z");
        assert_eq!(col_letters(27), "AB");
    }

    #[test]
    fn ref_error_literal_eval() {
        let mut m = big_model(5);
        let p = m.set(0, 2, "=#REF!+1");
        assert!(p.ok);
        assert_eq!(m.marks[0][2], 2);
        assert_eq!(m.cells[0][2].display, "#REF!");
        assert_eq!(m.cells[0][2].err, Some(CellErr::Ref));
        assert!(m.set(1, 2, "=SUM(#REF!,C1)").ok);
        assert_eq!(m.cells[1][2].display, "#REF!");
        assert!(m.set(2, 2, "=IFERROR(#REF!, 5)").ok);
        assert_eq!(m.cells[2][2].display, "5");
        // other error literals parse and evaluate
        assert!(m.set(3, 2, "=#DIV/0!+1").ok);
        assert_eq!(m.cells[3][2].display, "#DIV/0!");
        // unknown '#' sequence is still a compile error (previous value kept)
        let p = m.set(4, 2, "=#NOPE!");
        assert!(!p.ok);
        assert_eq!(m.cells[4][2].display, "5");
    }

    #[test]
    fn set_range_shift_and_no_shift() {
        let mut m = big_model(10);
        let p = m.set_range(0, 3, &vec![vec!["=C1*2".into()]]);
        assert!(p.ok);
        assert_eq!(m.raws[0][3].as_deref(), Some("=C1*2"));
        // with src → shifted (dr = 2, dc = 1)
        let p = m.set_range_shift(2, 3, &vec![vec!["=C1*2".into()]], Some((0, 2)), false);
        assert!(p.ok);
        assert_eq!(m.raws[2][3].as_deref(), Some("=D3*2"));
        // without src → verbatim
        let p = m.set_range_shift(4, 3, &vec![vec!["=C1*2".into()]], None, false);
        assert!(p.ok);
        assert_eq!(m.raws[4][3].as_deref(), Some("=C1*2"));
        // #REF! inside a block does not fail the whole paste
        let p = m.set_range_shift(0, 4, &vec![vec!["=A1+1".into()], vec!["=C1".into()]], Some((1, 0)), false);
        assert!(p.ok);
        assert_eq!(m.raws[0][4].as_deref(), Some("=#REF!+1"));
        assert_eq!(m.raws[1][4].as_deref(), Some("=G1"));
        assert_eq!(m.cells[0][4].display, "#REF!");
        // non-formula text never shifts
        let p = m.set_range_shift(6, 3, &vec![vec!["A1".into()]], Some((0, 0)), false);
        assert!(p.ok);
        assert_eq!(m.raws[6][3].as_deref(), Some("A1"));
    }

    #[test]
    fn fill_shifts_formulas() {
        let mut m = big_model(6);
        assert!(m.set(0, 1, "=C1*2").ok);
        // vertical copy fill → refs shift down
        let p = m.fill(0, 1, 0, 1, 0, 1, 3, 1, "copy");
        assert!(p.ok);
        assert_eq!(m.raws[1][1].as_deref(), Some("=C2*2"));
        assert_eq!(m.raws[2][1].as_deref(), Some("=C3*2"));
        assert_eq!(m.raws[3][1].as_deref(), Some("=C4*2"));
        // horizontal auto fill from a formula source shifts too (not all numeric → tile path)
        assert!(m.set(0, 3, "=C1*2").ok);
        let p = m.fill(0, 3, 0, 3, 0, 3, 0, 4, "auto");
        assert!(p.ok);
        assert_eq!(m.raws[0][4].as_deref(), Some("=D1*2"));
        // absolute refs stay put
        assert!(m.set(0, 0, "=$C$1").ok);
        let p = m.fill(0, 0, 0, 0, 0, 0, 0, 0, "copy");
        assert!(p.ok);
        // numeric series regression (auto mode on a numeric column still extrapolates)
        assert!(m.set(0, 4, "1").ok);
        assert!(m.set(1, 4, "2").ok);
        let p = m.fill(0, 4, 1, 4, 0, 4, 3, 4, "auto");
        assert!(p.ok);
        let pg = m.page(0, 10);
        assert_eq!(pg.rows[2].cells[4], "3");
        assert_eq!(pg.rows[3].cells[4], "4");
    }

    #[test]
    fn undo_then_shift_back() {
        let mut m = big_model(10);
        assert!(m.set(0, 3, "=C1*2").ok);
        let p = m.set_range_shift(2, 3, &vec![vec!["=C1*2".into()]], Some((0, 3)), false);
        assert!(p.ok);
        assert_eq!(m.raws[2][3].as_deref(), Some("=C3*2"));
        let p = m.undo();
        assert!(p.ok);
        assert_eq!(m.raws[2][3], None);
        assert!(m.cells[2][3].kind == CellKind::Blank);
    }

    // ---- V3.8 number formats ----
    #[test]
    fn numfmt_currency_percent_sci() {
        assert_eq!(fmt_numfmt(1234.5, "¥#,##0.00"), Some("¥1,234.50".into()));
        assert_eq!(fmt_numfmt(1234.5, "$#,##0.00"), Some("$1,234.50".into()));
        assert_eq!(fmt_numfmt(-1234.5, "¥#,##0.00"), Some("-¥1,234.50".into()));
        assert_eq!(fmt_numfmt(0.125, "0.00%"), Some("12.50%".into()));
        let sci = fmt_numfmt(12345.0, "0.00E+00").unwrap();
        assert!(sci.contains("E+"), "sci={}", sci);
        assert!(sci.len() >= 6, "sci={}", sci);
    }

    #[test]
    fn numfmt_excel_date_and_out_of_range() {
        assert_eq!(fmt_numfmt(45000.0, "yyyy-mm-dd"), Some("2023-03-15".into()));
        assert_eq!(fmt_numfmt(-1.0, "yyyy-mm-dd"), Some("####".into()));
        assert_eq!(fmt_numfmt(3_000_000.0, "yyyy-mm-dd"), Some("####".into()));
        // ISO text cells do not go through fmt_numfmt (dispatched only for Num/Formula).
        let dt = fmt_numfmt(45000.5, "yyyy-mm-dd hh:mm").unwrap();
        assert!(dt.starts_with("2023-03-15 "), "dt={}", dt);
    }

    #[test]
    fn numfmt_custom_pattern_valid_invalid() {
        assert_eq!(fmt_numfmt(12.3, "0.00\"kg\""), Some("12.30kg".into()));
        assert_eq!(fmt_numfmt(12.34, "0.00"), Some("12.34".into()));
        assert!(validate_numfmt("0.##0") == false);
        assert!(fmt_numfmt(12.3, "0.##0").is_none());
    }

    #[test]
    fn illegal_numfmt_no_undo_entry() {
        let mut m = model();
        let before = m.undo.len();
        let p = m.style_range(0, 2, 0, 2, &serde_json::json!({"numfmt": "0.##0"}));
        assert!(!p.ok);
        assert_eq!(m.undo.len(), before);
        assert_eq!(p.undo_depth, before);
        assert!(p.validations.is_empty());
    }

    // ---- V3.8 borders ----
    #[test]
    fn cell_style_borders_default() {
        let st = CellStyle::default();
        assert_eq!(st.borders, [false; 4]);
        let v: CellStyle = serde_json::from_str("{\"bold\":true}").unwrap();
        assert_eq!(v.borders, [false; 4]);
        assert!(v.border_color.is_empty());
    }

    #[test]
    fn border_outer_and_all_not_double() {
        let mut m = model();
        let p = m.style_border(0, 0, 2, 2, "outer", "#ff0000", "solid", 0.0);
        assert!(p.ok);
        // top-left cell: top + left
        assert_eq!(m.styles[0][0].borders, [true, false, false, true]);
        // top-right (col index 2): top + right
        assert_eq!(m.styles[0][2].borders, [true, true, false, false]);
        // center: no edges
        assert_eq!(m.styles[1][1].borders, [false; 4]);
        let p = m.style_border(0, 0, 2, 2, "all", "#00ff00", "dashed", 0.0);
        assert!(p.ok);
        assert_eq!(m.styles[1][2].borders, [true; 4]);
        assert_eq!(m.styles[0][0].border_style, "dashed");
    }

    #[test]
    fn border_merged_visual_rect() {
        let mut m = model();
        m.merge_range(0, 2, 1, 3, false); // merge C1:D2
        let p = m.style_border(0, 2, 1, 3, "outer", "#000000", "solid", 0.0);
        assert!(p.ok);
        // anchor cell gets the visual rectangle outer edges
        assert_eq!(m.styles[0][2].borders, [true, true, true, true]);
        // hidden cells get no borders
        assert_eq!(m.styles[0][3].borders, [false; 4]);
        assert_eq!(m.styles[1][2].borders, [false; 4]);
        assert_eq!(m.styles[1][3].borders, [false; 4]);
    }

    // ---- V3.8 data validation ----
    fn list_rule(m: &SheetModel) -> ValidationRule {
        let _ = m;
        ValidationRule {
            range: [0, 0, 2, 0], // rows 1-3, col A
            kind: "list".into(),
            items: vec!["甲".into(), "乙".into(), "丙".into()],
            allow_blank: true,
            message: "请从下拉列表选择".into(),
            ..Default::default()
        }
    }

    #[test]
    fn validation_list_reject_and_allow_blank() {
        let mut m = model();
        let rule = list_rule(&m);
        let p = m.validation_add(rule);
        assert!(p.ok);
        assert_eq!(p.validations.len(), 1);
        assert!(m.set(0, 0, "甲").ok);
        assert!(!m.set(0, 0, "丁").ok);
        assert!(m.set(0, 0, "").ok); // allow_blank
    }

    #[test]
    fn validation_number_range_and_date() {
        let mut m = model();
        m.validation_add(ValidationRule {
            range: [0, 2, 2, 2],
            kind: "number".into(),
            min: Some(0.0),
            max: Some(100.0),
            message: "超出范围".into(),
            ..Default::default()
        });
        assert!(m.set(0, 2, "50").ok);
        assert!(!m.set(0, 2, "101").ok);
        assert!(!m.set(0, 2, "abc").ok);

        m.validation_add(ValidationRule {
            range: [0, 3, 2, 3],
            kind: "date".into(),
            min: Some(parse_date_days("2023-01-01").unwrap()),
            max: Some(parse_date_days("2023-12-31").unwrap()),
            message: "日期超出范围".into(),
            ..Default::default()
        });
        assert!(m.set(0, 3, "2023-06-15").ok);
        assert!(!m.set(0, 3, "2022-06-15").ok);
    }

    #[test]
    fn validation_paste_atomic_rollback() {
        let mut m = model();
        m.validation_add(ValidationRule {
            range: [0, 2, 3, 3], // rows 1-4, cols C-D (covers the whole pasted block)
            kind: "number".into(),
            min: Some(0.0),
            max: Some(100.0),
            message: "超出范围".into(),
            ..Default::default()
        });
        let before = m.undo.len();
        let block = vec![vec!["1".into(), "2".into()], vec!["3".into(), "101".into()]];
        let p = m.set_range(0, 2, &block);
        assert!(!p.ok, "paste with 101 must fail");
        assert_eq!(m.undo.len(), before, "no half-batch undo entry");
        // Everything rolled back to original values.
        assert!((m.cells[0][2].value - 10.0).abs() < 1e-9);
        assert!((m.cells[1][2].value - 2.0).abs() < 1e-9);
    }

    #[test]
    fn validation_clear_intersection_undo() {
        let mut m = model();
        m.validation_add(ValidationRule {
            range: [0, 0, 0, 0], kind: "list".into(), items: vec!["x".into()], ..Default::default()
        });
        m.validation_add(ValidationRule {
            range: [1, 0, 2, 0], kind: "list".into(), items: vec!["y".into()], ..Default::default()
        });
        let p = m.validation_clear(0, 0, 0, 0);
        assert!(p.ok);
        assert_eq!(p.validations_removed, 1);
        assert_eq!(m.validations.len(), 1);
        let p = m.undo();
        assert!(p.ok);
        assert_eq!(m.validations.len(), 2);
    }

    #[test]
    fn patch_echoes_validations_after_error() {
        let mut m = model();
        m.validation_add(list_rule(&m));
        let p = m.set(0, 0, "丁"); // invalid -> error patch
        assert!(!p.ok);
        assert_eq!(p.validations.len(), 1, "error patches echo validations");
        assert_eq!(p.validations_removed, 0);
    }

    #[test]
    fn vlookup_exact_hit_and_cross_column() {
        let mut m = SheetModel::from_raw(
            vec!["A".into(), "B".into(), "C".into(), "D".into()],
            &vec![
                vec!["甲".into(), "10".into(), "100".into(), "x".into()],
                vec!["乙".into(), "20".into(), "200".into(), "y".into()],
                vec!["丙".into(), "30".into(), "300".into(), "z".into()],
                vec!["丁".into(), "40".into(), "400".into(), "w".into()],
            ],
        );
        let p = m.set(0, 3, r#"=VLOOKUP("乙", A1:C3, 2, 0)"#);
        assert!(p.ok, "{:?}", p.error.map(|e| e.message));
        assert_eq!(m.cells[0][3].display, "20");
        // Cross-column: 3rd column of the table.
        let p = m.set(1, 3, r#"=VLOOKUP("丙", A1:C3, 3, 0)"#);
        assert!(p.ok);
        assert_eq!(m.cells[1][3].display, "300");
        // THREE-argument form is also exact match.
        let p = m.set(2, 3, r#"=VLOOKUP("甲", A1:C3, 3)"#);
        assert!(p.ok);
        assert_eq!(m.cells[2][3].display, "100");
        // IFERROR wraps a miss cleanly.
        let p = m.set(3, 3, r#"=IFERROR(VLOOKUP("丁", A1:C3, 2, 0), "NONE")"#);
        assert!(p.ok);
        assert_eq!(m.cells[3][3].display, "NONE");
    }

    #[test]
    fn vlookup_miss_and_argument_errors() {
        let mut m = SheetModel::from_raw(
            vec!["A".into(), "B".into(), "C".into()],
            &vec![
                vec!["甲".into(), "10".into(), "100".into()],
                vec!["乙".into(), "20".into(), "200".into()],
                vec!["丙".into(), "30".into(), "300".into()],
            ],
        );
        let p = m.set(0, 2, r#"=VLOOKUP("丁", A1:B2, 2, 0)"#);
        assert!(p.ok);
        assert_eq!(m.cells[0][2].display, "#VALUE!", "miss must be #VALUE!");
        let p = m.set(0, 2, "=VLOOKUP(A1, B1, 2, 0)");
        assert!(p.ok);
        assert_eq!(m.cells[0][2].display, "#REF!", "non-range argument must be #REF!");
        let p = m.set(0, 2, r#"=VLOOKUP("甲", A1:B2, 3, 0)"#);
        assert!(p.ok);
        assert_eq!(m.cells[0][2].display, "#REF!", "out-of-range column must be #REF!");
        let p = m.set(0, 2, r#"=VLOOKUP("甲", A1:B2, 2, 1)"#);
        assert!(p.ok);
        assert_eq!(m.cells[0][2].display, "10", "V5.2: approximate match supported");
        let p = m.set(0, 2, r#"=VLOOKUP("甲", A1:B2)"#);
        assert!(p.ok);
        assert_eq!(m.cells[0][2].display, "#VALUE!", "wrong argument count");
    }

    #[test]
    fn set_range_as_text_preserves_leading_zeros_and_still_parses_formulas() {
        let mut m = SheetModel::from_raw(
            vec!["A".into(), "B".into(), "C".into()],
            &vec![
                vec!["old".into(), "old".into(), "old".into()],
                vec!["old".into(), "old".into(), "old".into()],
            ],
        );
        let block = vec![
            vec!["0012".into(), "3.00".into()],
            vec!["=1+2".into(), "007".into()],
        ];
        let p = m.set_range_as_text(0, 0, &block);
        assert!(p.ok, "{:?}", p.error.map(|e| e.message));
        assert_eq!(m.cells[0][0].kind, CellKind::Text);
        assert_eq!(m.cells[0][0].display, "0012");
        assert_eq!(m.cells[0][1].kind, CellKind::Text);
        assert_eq!(m.cells[0][1].display, "3.00");
        assert_eq!(m.cells[1][0].kind, CellKind::Formula);
        assert_eq!(m.cells[1][0].value, 3.0);
        assert_eq!(m.cells[1][1].kind, CellKind::Text);
        assert_eq!(m.cells[1][1].display, "007");
        // A failing batch rolls back everything.
        m.validation_add(ValidationRule {
            range: [0, 0, 1, 1], kind: "number".into(), min: Some(0.0), max: Some(10.0),
            message: "too big".into(), ..Default::default()
        });
        let p = m.set_range_as_text(0, 0, &vec![vec!["1".into()], vec!["999".into()]]);
        assert!(!p.ok);
        assert_eq!(m.cells[0][0].display, "0012", "atomic rollback on failed as_text batch");
        assert!(m.undo().ok);
    }
}
