// Shared pure helpers for the two grid editors (result editor + raw-data editor).
// V3.8 T1/T5/T6: filtering, function library, number-format presets, name-box
// reference parsing, go-to conditions. No DOM, no state — safe to import from both
// editors and to call directly from CDP for assertions.

/** V5.3 M6: 58 real functions from `src/sheet.rs` `known` array, grouped into four categories. */
export const FUNC_LIBRARY = [
  {
    cat: 'math', items: [
      { name: 'SUM', sig: 'SUM(number1, [number2], …)', ex: '=SUM(A1:A10)' },
      { name: 'AVERAGE', sig: 'AVERAGE(number1, [number2], …)', ex: '=AVERAGE(B1:B8)' },
      { name: 'MIN', sig: 'MIN(number1, [number2], …)', ex: '=MIN(C1:C5)' },
      { name: 'MAX', sig: 'MAX(number1, [number2], …)', ex: '=MAX(C1:C5)' },
      { name: 'COUNT', sig: 'COUNT(value1, [value2], …)', ex: '=COUNT(A1:A20)' },
      { name: 'COUNTA', sig: 'COUNTA(value1, [value2], …)', ex: '=COUNTA(A1:A20)' },
      { name: 'COUNTIF', sig: 'COUNTIF(range, criteria)', ex: '=COUNTIF(B1:B10, ">5")',
        desc: { zh: '按条件统计数量，支持 > < >= <= <> = 与 * ? 通配符', en: 'Count cells matching a criterion (operators and wildcards)' } },
      { name: 'COUNTIFS', sig: 'COUNTIFS(range1, criteria1, …)', ex: '=COUNTIFS(A1:A10, ">5", B1:B10, "已付")',
        desc: { zh: '按多组条件同时统计数量', en: 'Count cells matching multiple criteria' } },
      { name: 'SUMIF', sig: 'SUMIF(range, criteria, [sum_range])', ex: '=SUMIF(A1:A10, ">5", C1:C10)',
        desc: { zh: '按条件求和，可指定独立的求和区域', en: 'Sum cells meeting a criterion' } },
      { name: 'INDEX', sig: 'INDEX(array, row_num, [col_num])', ex: '=INDEX(A1:C5, 2, 3)',
        desc: { zh: '返回区域中指定行列位置的单元格值', en: 'Return the value at a given row/col in a range' } },
      { name: 'MATCH', sig: 'MATCH(lookup_value, array, [match_type])', ex: '=MATCH("乙", A1:A10, 0)',
        desc: { zh: '返回查找值在区域中的相对位置（0 精确 / 1 升序 / -1 降序）', en: 'Return the relative position of a lookup value' } },
      { name: 'HLOOKUP', sig: 'HLOOKUP(lookup_value, table, row_num, [approx])', ex: '=HLOOKUP("Q2", A1:D3, 2, 0)',
        desc: { zh: '在表格首行水平查找并返回指定行的数据', en: 'Horizontal lookup in the first row of a table' } },
      { name: 'VLOOKUP', sig: 'VLOOKUP(lookup_value, table_array, col_index_num, [0])', ex: '=VLOOKUP("乙",A1:C5,2,0)', descKey: 'editor.func_vlookup_desc',
        desc: { zh: '在表格首列垂直查找（0 精确 / TRUE 或省略为升序近似）', en: 'Vertical lookup in the first column of a table' } },
      { name: 'ROUND', sig: 'ROUND(number, digits)', ex: '=ROUND(C1, 2)' },
      { name: 'ABS', sig: 'ABS(number)', ex: '=ABS(-3)' },
      { name: 'PRODUCT', sig: 'PRODUCT(number1, [number2], …)', ex: '=PRODUCT(A1:A3)' },
      { name: 'MEDIAN', sig: 'MEDIAN(number1, [number2], …)', ex: '=MEDIAN(C1:C9)' },
      { name: 'STDEV', sig: 'STDEV(number1, [number2], …)', ex: '=STDEV(C1:C9)' },
      { name: 'VAR', sig: 'VAR(number1, [number2], …)', ex: '=VAR(C1:C9)' },
      { name: 'POWER', sig: 'POWER(number, exponent)', ex: '=POWER(2, 10)' },
      { name: 'SQRT', sig: 'SQRT(number)', ex: '=SQRT(16)' },
      { name: 'MOD', sig: 'MOD(number, divisor)', ex: '=MOD(10, 3)' },
      { name: 'INT', sig: 'INT(number)', ex: '=INT(3.7)' },
      { name: 'SIGN', sig: 'SIGN(number)', ex: '=SIGN(-5)' },
      { name: 'EXP', sig: 'EXP(number)', ex: '=EXP(1)' },
      { name: 'LN', sig: 'LN(number)', ex: '=LN(2.718)' },
      { name: 'LOG10', sig: 'LOG10(number)', ex: '=LOG10(100)' },
      { name: 'SUMIFS', sig: 'SUMIFS(sum_range, criteria_range1, criteria1, …)', ex: '=SUMIFS(C1:C10, A1:A10, ">5", B1:B10, "已付")',
        desc: { zh: '按多组条件对求和区域求和', en: 'Sum a range meeting multiple criteria' } },
      { name: 'AVERAGEIF', sig: 'AVERAGEIF(range, criteria, [average_range])', ex: '=AVERAGEIF(A1:A10, ">5", C1:C10)',
        desc: { zh: '按条件计算平均值', en: 'Average cells meeting a criterion' } },
      { name: 'MAXIFS', sig: 'MAXIFS(max_range, criteria_range1, criteria1, …)', ex: '=MAXIFS(C1:C10, A1:A10, ">5")',
        desc: { zh: '按多组条件取最大值', en: 'Maximum value meeting multiple criteria' } },
      { name: 'MINIFS', sig: 'MINIFS(min_range, criteria_range1, criteria1, …)', ex: '=MINIFS(C1:C10, A1:A10, ">5")',
        desc: { zh: '按多组条件取最小值', en: 'Minimum value meeting multiple criteria' } },
      { name: 'SUBTOTAL', sig: 'SUBTOTAL(function_num, ref1, [ref2], …)', ex: '=SUBTOTAL(9, C1:C10)',
        desc: { zh: '分类汇总（1 平均/2 计数/3 非空计数/4 最大/5 最小/6 乘积/7 标准差/8 方差/9 求和/10 中位数/11 众数）', en: 'Subtotal aggregation (1..11, 101..111)' } },
      { name: 'COUNTBLANK', sig: 'COUNTBLANK(range)', ex: '=COUNTBLANK(A1:C10)',
        desc: { zh: '统计区域中空白单元格数量', en: 'Count blank cells in a range' } },
      { name: 'ROUNDUP', sig: 'ROUNDUP(number, [digits])', ex: '=ROUNDUP(3.141, 2)',
        desc: { zh: '向远离零的方向四舍五入', en: 'Round away from zero' } },
      { name: 'ROUNDDOWN', sig: 'ROUNDDOWN(number, [digits])', ex: '=ROUNDDOWN(3.149, 2)',
        desc: { zh: '向零的方向截位', en: 'Round toward zero' } },
      { name: 'CEILING', sig: 'CEILING(number, [significance])', ex: '=CEILING(4.3, 0.5)',
        desc: { zh: '向上舍入到指定倍数值', en: 'Round up to the nearest significance' } },
      { name: 'FLOOR', sig: 'FLOOR(number, [significance])', ex: '=FLOOR(4.3, 0.5)',
        desc: { zh: '向下舍入到指定倍数值', en: 'Round down to the nearest significance' } },
      // V5.4 M4: 2 helpers used by conditional-formatting formula rules (and plain formulas).
      { name: 'ROW', sig: 'ROW([reference])', ex: '=ROW()',
        desc: { zh: '返回当前行号（或引用所在行号）', en: 'Row number of the current cell or a reference' } },
      { name: 'COLUMN', sig: 'COLUMN([reference])', ex: '=COLUMN()',
        desc: { zh: '返回当前列号（或引用所在列号）', en: 'Column number of the current cell or a reference' } },
    ],
  },
  {
    cat: 'text', items: [
      { name: 'LEN', sig: 'LEN(text)', ex: '=LEN(A1)' },
      { name: 'LEFT', sig: 'LEFT(text, [n])', ex: '=LEFT(A1, 3)' },
      { name: 'RIGHT', sig: 'RIGHT(text, [n])', ex: '=RIGHT(A1, 2)' },
      { name: 'MID', sig: 'MID(text, start, n)', ex: '=MID(A1, 2, 3)' },
      { name: 'UPPER', sig: 'UPPER(text)', ex: '=UPPER(A1)' },
      { name: 'LOWER', sig: 'LOWER(text)', ex: '=LOWER(A1)' },
      { name: 'CONCAT', sig: 'CONCAT(text1, [text2], …)', ex: '=CONCAT(A1, B1)' },
      { name: 'CONCATENATE', sig: 'CONCATENATE(text1, [text2], …)', ex: '=CONCATENATE(A1, B1)' },
      { name: 'TEXT', sig: 'TEXT(value, format_text)', ex: '=TEXT(C1, "0.00")',
        desc: { zh: '按数字/日期格式转为文本', en: 'Format a value as text' } },
      { name: 'VALUE', sig: 'VALUE(text)', ex: '=VALUE("1,234.5")',
        desc: { zh: '将文本转换为数值或日期序列', en: 'Convert text to a number or date serial' } },
    ],
  },
  {
    cat: 'logic', items: [
      { name: 'IF', sig: 'IF(condition, true_value, false_value)', ex: '=IF(C1>0, "盈利", "亏损")' },
      { name: 'IFERROR', sig: 'IFERROR(value, fallback)', ex: '=IFERROR(1/0, 0)' },
      { name: 'AND', sig: 'AND(logical1, [logical2], …)', ex: '=AND(A1>0, B1<10)' },
      { name: 'OR', sig: 'OR(logical1, [logical2], …)', ex: '=OR(A1>0, B1<10)' },
      { name: 'NOT', sig: 'NOT(logical)', ex: '=NOT(A1>0)' },
      { name: 'IFS', sig: 'IFS(cond1, value1, [cond2, value2], …)', ex: '=IFS(C1>90,"优",C1>60,"及格",TRUE,"不及格")',
        desc: { zh: '按顺序返回首个满足条件的结果', en: 'Return the value for the first true condition' } },
      { name: 'SWITCH', sig: 'SWITCH(expr, value1, result1, …, [default])', ex: '=SWITCH(A1, "甲", 1, "乙", 2, 0)',
        desc: { zh: '按表达式匹配并返回对应结果', en: 'Match an expression against values and return a result' } },
      { name: 'ISNUMBER', sig: 'ISNUMBER(value)', ex: '=ISNUMBER(C1)',
        desc: { zh: '判断是否为数值', en: 'Check whether a value is numeric' } },
      { name: 'ISBLANK', sig: 'ISBLANK(value)', ex: '=ISBLANK(A1)',
        desc: { zh: '判断是否为空白单元格', en: 'Check whether a cell is blank' } },
      { name: 'ISERROR', sig: 'ISERROR(value)', ex: '=ISERROR(1/0)',
        desc: { zh: '判断是否为公式错误值', en: 'Check whether a value is an error' } },
    ],
  },
  {
    cat: 'info', items: [
      { name: 'TRUE', sig: 'TRUE()', ex: '=TRUE()' },
      { name: 'FALSE', sig: 'FALSE()', ex: '=FALSE()' },
    ],
  },
];

/** Grouped number-format presets with example previews (value 12345.678). */
export const NUMFMT_PRESETS = [
  { group: 'general', items: [['', '12345.678']] },
  { group: 'int', items: [['0', '12346'], ['#,##0', '12,346']] },
  { group: 'decimal', items: [['0.0', '12345.7'], ['0.00', '12345.68'], ['0.000', '12345.678'], ['#,##0.00', '12,345.68']] },
  { group: 'percent', items: [['0.0%', '1234567.8%'], ['0.00%', '1234567.80%']] },
  { group: 'currency', items: [['¥#,##0.00', '¥12,345.68'], ['$#,##0.00', '$12,345.68']] },
  { group: 'date', items: [['yyyy-mm-dd', '2023-10-19'], ['yyyy-mm-dd hh:mm', '2023-10-19 16:16']] },
  { group: 'sci', items: [['0.00E+00', '1.23E+04'], ['sci', '1.235e4']] },
  { group: 'custom', items: [['0.00"kg"', '12345.68kg']] },
];

/** 1-based column index → letters (1 → A, 27 → AA). */
export function colLetter(i) {
  let c = Math.max(1, Math.floor(Number(i) || 1));
  let s = '';
  while (c > 0) {
    const rem = (c - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    c = Math.floor((c - 1) / 26);
  }
  return s;
}

/** Parse `'A1'` or `'C3:E8'` → 1-based `{r0,c0,r1,c1}` or `null`. */
export function parseCellRef(text) {
  const m = String(text || '').trim().toUpperCase().match(/^([A-Z]{1,3})(\d+)(?::([A-Z]{1,3})(\d+))?$/);
  if (!m) return null;
  const col = (s) => { let v = 0; for (const ch of s) v = v * 26 + (ch.charCodeAt(0) - 64); return v; };
  const c0 = col(m[1]), r0 = Number(m[2]);
  const c1 = m[3] ? col(m[3]) : c0, r1 = m[4] ? Number(m[4]) : r0;
  return { r0: Math.max(1, r0), c0: Math.max(1, c0), r1: Math.max(1, r1), c1: Math.max(1, c1) };
}

/** V5.3 M4/M6: parse `A1`, `$D$1:$D$10`, `Data!A1:A10` or `'My Sheet'!A1` → 1-based range + sheet. */
export function parseValidationRef(text) {
  const s = String(text || '').trim();
  let sheet = null;
  let rest = s;
  const q = s.match(/^'([^']+)'!(.+)$/);
  if (q) { sheet = q[1]; rest = q[2]; }
  else {
    // V5.4 M6: unquoted sheet names may contain CJK characters (e.g. 透视_1!A1:C5).
    const u = s.match(/^([A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_.\u4e00-\u9fa5]*)!(.+)$/);
    if (u) { sheet = u[1]; rest = u[2]; }
  }
  const p = parseCellRef(rest.replace(/\$/g, ''));
  return p ? { sheet, ...p } : null;
}

/** V5.3 M6: resolve a validation `list` source into dropdown options from rowsData. */
export function resolveValidationItems(rule, rowsData = [], backendItems = null) {
  if (!rule) return [];
  const src = rule.source;
  if (!src) return Array.isArray(rule.items) ? rule.items.slice() : [];
  const p = parseValidationRef(src);
  if (!p) return [src];
  if (p.sheet) {
    const items = Array.isArray(backendItems) ? backendItems : [];
    // A single item equal to the source text means "source kept, no resolved values".
    return items.length === 1 && items[0] === src ? [] : items.slice();
  }
  const out = [];
  const rows = rowsData || [];
  for (let r = p.r0; r <= p.r1 && r <= rows.length; r++) {
    const cells = (rows[r - 1] && rows[r - 1].cells) || [];
    for (let c = p.c0; c <= p.c1 && c <= cells.length; c++) {
      const txt = String(cells[c - 1] ?? '');
      if (txt !== '' && !out.includes(txt)) out.push(txt);
    }
  }
  return out;
}

/** V5.3 M4: F4 cycle for a cell reference: A1 → $A$1 → A$1 → $A1 → A1. */
function cycleRefFlags(tok) {
  const colAbs = tok.startsWith('$');
  const rowAbs = tok.slice(1).includes('$');
  if (!colAbs && !rowAbs) return { colAbs: true, rowAbs: true };
  if (colAbs && rowAbs) return { colAbs: false, rowAbs: true };
  if (rowAbs) return { colAbs: true, rowAbs: false };
  return { colAbs: false, rowAbs: false };
}

function applyRefFlags(tok, flags) {
  const body = tok.replace(/\$/g, '');
  const letters = body.replace(/\d+$/, '');
  const digits = body.slice(letters.length);
  return (flags.colAbs ? '$' : '') + letters + (flags.rowAbs ? '$' : '') + digits;
}

/** V5.3 M4: toggle `$` absolute/relative markers at the caret (or first reference). */
export function toggleAbsRefInFormula(text, caret = 0) {
  const src = String(text || '');
  const re = /\$?[A-Za-z]{1,3}\$?\d+/g;
  const hits = [];
  let m;
  while ((m = re.exec(src)) !== null) {
    const prev = m.index > 0 ? src[m.index - 1] : '';
    const next = src[m.index + m[0].length] || '';
    if (/[A-Za-z0-9_!]/.test(prev) || /[A-Za-z0-9_]/.test(next)) continue;
    hits.push({ start: m.index, end: m.index + m[0].length, tok: m[0] });
  }
  if (!hits.length) return { text: src, start: caret, end: caret, changed: false };
  let idx = hits.findIndex((x) => caret >= x.start && caret <= x.end);
  if (idx < 0) idx = 0;
  let pair = [hits[idx]];
  if (hits[idx + 1] && src.slice(hits[idx].end, hits[idx + 1].start) === ':') pair.push(hits[idx + 1]);
  else if (hits[idx - 1] && src.slice(hits[idx - 1].end, hits[idx].start) === ':') pair = [hits[idx - 1], hits[idx]];
  const flags = cycleRefFlags(pair[0].tok);
  let out = src;
  for (let k = pair.length - 1; k >= 0; k--) {
    const h = pair[k];
    const next = applyRefFlags(h.tok, flags);
    out = out.slice(0, h.start) + next + out.slice(h.end);
  }
  const end = pair[pair.length - 1].start + applyRefFlags(pair[pair.length - 1].tok, flags).length;
  return { text: out, start: pair[0].start, end, changed: true };
}

/** V5.3 M5: Ctrl+Arrow jump from (r,c) to the next/previous data boundary (1-based). */
export function dataBoundary(r, c, dr, dc, hasData, maxR, maxC) {
  const inside = (rr, cc) => rr >= 1 && rr <= maxR && cc >= 1 && cc <= maxC;
  let nr = r + dr, nc = c + dc;
  if (!inside(nr, nc)) return { r, c };
  if (hasData(nr, nc)) {
    while (inside(nr + dr, nc + dc) && hasData(nr + dr, nc + dc)) { nr += dr; nc += dc; }
    return { r: nr, c: nc };
  }
  while (inside(nr, nc)) {
    if (hasData(nr, nc)) return { r: nr, c: nc };
    nr += dr; nc += dc;
  }
  return { r, c };
}

/** Front-end pre-validation for custom number formats (mirrors Rust `validate_numfmt`). */
export function isValidNumfmt(fmt) {
  const f = String(fmt || '').trim();
  if (!f) return true;
  const builtins = ['0', 'int', '0.0', '0.00', '0.000', '0.0%', '0.00%', '#,##0', '#,##0.00',
    'sci', '¥#,##0.00', '$#,##0.00', '0.00E+00', 'yyyy-mm-dd', 'yyyy-mm-dd hh:mm'];
  if (builtins.includes(f)) return true;
  let core = '', inQuote = false;
  for (const ch of f) {
    if (ch === '"') { inQuote = !inQuote; continue; }
    if (!inQuote) core += ch;
  }
  if (inQuote) return false;
  if (/[^0#,.\%¥$E+\- ]/.test(core)) return false;
  if (core.includes('.')) {
    const dec = core.split('.').slice(1).join('.');
    let seenHash = false;
    for (const ch of dec) {
      if (ch === '#') seenHash = true;
      if (ch === '0' && seenHash) return false;
    }
  }
  return /[0#]/.test(core);
}

/** Match one cell's display text against a single-column filter rule. */
export function matchFilters(txt, rule) {
  const s = String(txt ?? '');
  if (!rule) return true;
  if (rule.mode === 'values') {
    const allowed = rule.values.has(s);
    return rule.emptyIncluded && s === '' ? true : allowed;
  }
  const n = Number(String(s).replace(/,/g, ''));
  switch (rule.op) {
    case 'eq': return s === String(rule.v1 ?? '');
    case 'ne': return s !== String(rule.v1 ?? '');
    case 'gt': return Number.isFinite(n) && n > Number(rule.v1);
    case 'lt': return Number.isFinite(n) && n < Number(rule.v1);
    case 'between': return Number.isFinite(n) && n >= Number(rule.v1) && n <= Number(rule.v2);
    case 'contains': return s.includes(String(rule.v1 ?? ''));
    case 'empty': return s === '';
    case 'notempty': return s !== '';
    default: return true;
  }
}

/** Return the original row numbers that pass every column filter (all columns AND). */
export function visibleRowNumbers(rowsData, filters) {
  const out = [];
  for (const row of rowsData) {
    let ok = true;
    for (const [cStr, rule] of filters) {
      if (!matchFilters(row.cells[Number(cStr) - 1] ?? '', rule)) { ok = false; break; }
    }
    if (ok) out.push(row.r);
  }
  return out;
}

/** 0-based inclusive range `[r0,c0,r1,c1]` → 1-based containment check. */
export function inRange(r, c, range) {
  if (!range || range.length < 4) return false;
  return r >= range[0] + 1 && r <= range[2] + 1 && c >= range[1] + 1 && c <= range[3] + 1;
}

/** Detect cells matching a go-to condition; returns the minimal bounding range or null. */
export function detectGoTo(rowsData, kind, ctx = {}) {
  const hits = [];
  for (const row of rowsData) {
    const r = row.r;
    (row.cells || []).forEach((txt, i) => {
      const c = i + 1, mark = (row.marks || [])[i] || 0, s = String(txt ?? '');
      let hit = false;
      if (kind === 'constant') hit = mark === 1;
      else if (kind === 'formula') hit = mark === 2;
      else if (kind === 'blank') hit = s === '';
      else if (kind === 'error') hit = /^#(DIV\/0!|VALUE!|REF!|NAME\?|CIRC!|NUM!)$/.test(s);
      else if (kind === 'cf') hit = (ctx.cfRules || []).some((x) => inRange(r, c, x.range));
      else if (kind === 'validation') hit = (ctx.validations || []).some((x) => inRange(r, c, x.range));
      if (hit) hits.push([r, c]);
    });
  }
  if (!hits.length) return null;
  return {
    r0: Math.min(...hits.map((h) => h[0])), c0: Math.min(...hits.map((h) => h[1])),
    r1: Math.max(...hits.map((h) => h[0])), c1: Math.max(...hits.map((h) => h[1])),
    count: hits.length,
  };
}

/** Preset delimiter characters for SH2 Text to Columns. */
export const SPLIT_DELIMITERS = { comma: ',', tab: '\t', semicolon: ';', space: ' ' };

/**
 * V3.9 SH2: pure delimiter-based column splitter shared by both editors.
 * @param {string} text Multi-line source text (one line per row).
 * @param {{kind?:string, delimiter?:string, mergeAdjacent?:boolean, asText?:boolean}} opts
 * @returns {{rows:string[][], cols:number, asText:boolean, error?:string}}
 */
export function splitDelimited(text, opts = {}) {
  const kind = opts.kind || 'comma';
  const d = kind === 'custom'
    ? String(opts.delimiter ?? '')
    : (SPLIT_DELIMITERS[kind] !== undefined ? SPLIT_DELIMITERS[kind] : String(opts.delimiter ?? ','));
  if (Array.from(d).length !== 1) {
    return { rows: [], cols: 0, asText: !!opts.asText, error: 'invalid_delimiter' };
  }
  const merge = opts.mergeAdjacent !== false;
  const esc = d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const collapse = merge ? new RegExp(`${esc}{2,}`, 'g') : null;
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const rows = lines.map((line) => {
    const normalized = collapse ? line.replace(collapse, d) : line;
    return normalized.split(d).map((tok) => {
      const s = String(tok).trim();
      // V3.9 §5: escape formula-looking tokens so split results never execute formulas.
      return s.startsWith('=') ? `'${s}` : s;
    });
  });
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  return { rows, cols, asText: !!opts.asText };
}

/* ------------------------------------------------------------------ V4.1 R6 series fill (pure) */
function dateSerialLocal(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null;
  return (dt.getTime() - Date.UTC(1899, 11, 30)) / 86400000;
}
function serialToDate(serial) {
  const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000);
  return dt.toISOString().slice(0, 10);
}
function isWeekendSerial(serial) {
  const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000);
  const day = dt.getUTCDay();
  return day === 0 || day === 6;
}
/** Returns an i18n error key, or null when opts are valid. */
export function validateSeriesOpts(opts = {}) {
  const type = opts.type || 'linear';
  const start = String(opts.start ?? '').trim();
  if (!start) return 'editor.fill_err_empty';
  const step = Number(opts.step);
  if (!Number.isFinite(step) || step === 0) return 'editor.fill_err_step';
  const count = opts.count !== undefined && opts.count !== '' ? Math.round(Number(opts.count)) : null;
  if (count !== null && (!Number.isFinite(count) || count < 1 || count > 10000)) return 'editor.fill_err_count';
  const stop = opts.stop !== undefined && opts.stop !== '' ? Number(opts.stop) : null;
  const startVal = (type === 'date' || type === 'weekday') ? dateSerialLocal(start) : Number(start);
  if ((type === 'date' || type === 'weekday') && startVal === null) return 'editor.fill_err_date';
  if (!Number.isFinite(startVal)) return 'editor.fill_err_empty';
  if (type === 'geometric' && startVal === 0) return 'editor.fill_err_step';
  if (stop !== null && Number.isFinite(stop)) {
    const stopVal = (type === 'date' || type === 'weekday') ? dateSerialLocal(String(opts.stop)) : stop;
    if (stopVal !== null && Number.isFinite(stopVal) && (stopVal - startVal) * step < 0) return 'editor.fill_err_stop';
  }
  return null;
}
/** Generate series strings (linear / geometric / date / weekday); preview uses the same source. */
export function generateSeriesValues(opts = {}) {
  if (validateSeriesOpts(opts)) return [];
  const type = opts.type || 'linear';
  const step = Number(opts.step);
  const start = String(opts.start).trim();
  const stop = opts.stop !== undefined && opts.stop !== '' ? Number(opts.stop) : null;
  let cur = (type === 'date' || type === 'weekday') ? dateSerialLocal(start) : Number(start);
  let count = opts.count !== undefined && opts.count !== '' ? Math.round(Number(opts.count)) : 5;
  const stopVal = (type === 'date' || type === 'weekday') ? (stop !== null ? dateSerialLocal(String(opts.stop)) : null) : stop;
  if (stopVal !== null && Number.isFinite(stopVal) && type !== 'weekday') {
    count = Math.min(10000, Math.max(1, Math.floor(((stopVal - cur) / step) + 1e-9) + 1));
  }
  count = Math.max(1, Math.min(10000, count));
  const out = [];
  for (let i = 0; i < count; i++) {
    if (type === 'date') {
      out.push(serialToDate(cur));
      cur += step;
    } else if (type === 'weekday') {
      const dir = step > 0 ? 1 : -1;
      while (isWeekendSerial(cur)) cur += dir;
      out.push(serialToDate(cur));
      cur += dir;
    } else if (type === 'geometric') {
      out.push(String(Number(cur.toPrecision(12))));
      cur *= step;
    } else {
      out.push(String(Number(cur.toPrecision(12))));
      cur += step;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ V4.4 F2/F3 pure helpers */
/** Transpose a ragged string matrix (ragged rows padded with empty strings). */
export function transposeBlock(block) {
  if (!Array.isArray(block) || !block.length) return [];
  const cols = block.reduce((m, row) => Math.max(m, Array.isArray(row) ? row.length : 0), 0);
  if (!cols) return [];
  const out = [];
  for (let c = 0; c < cols; c++) {
    const row = [];
    for (let r = 0; r < block.length; r++) row.push(String((block[r] && block[r][c]) ?? ''));
    out.push(row);
  }
  return out;
}
/** Extract A1 / A1:B3 references from a formula (strips quoted string literals first). */
export function extractFormulaRefs(formulaText) {
  const s = String(formulaText ?? '');
  if (!s.trim().startsWith('=')) return [];
  const stripped = s.replace(/"(?:[^"]|"")*"/g, '""');
  const re = /(?<![A-Z0-9_$])\$?[A-Z]{1,3}\$?[1-9][0-9]*(\s*:\s*\$?[A-Z]{1,3}\$?[1-9][0-9]*)?(?![A-Z0-9_])/g;
  const out = [];
  let m;
  while ((m = re.exec(stripped)) !== null) {
    const ref = m[0].replace(/\s+/g, '');
    if (!out.includes(ref)) out.push(ref);
  }
  return out;
}
/** Expand an A1 or A1:B3 reference into 1-based cell coordinates via parseCellRef. */
export function expandRef(refText) {
  const parsed = parseCellRef(String(refText ?? '').replace(/\$/g, ''));
  if (!parsed) return [];
  const out = [];
  for (let r = parsed.r0; r <= parsed.r1; r++) {
    for (let c = parsed.c0; c <= parsed.c1; c++) out.push({ r, c });
  }
  return out;
}

/** V5.1 M6: extract A1 references including `SheetName!A1` / `'My Sheet'!A1:C3` prefixes. */
export function extractSheetRefs(formulaText) {
  const s = String(formulaText ?? '');
  if (!s.trim().startsWith('=')) return [];
  const stripped = s.replace(/"(?:[^"]|"")*"/g, '""');
  const re = /(?:(?:'([^']+)'|([A-Za-z0-9_\u4e00-\u9fa5]+))!)?(\$?[A-Z]{1,3}\$?[1-9][0-9]*(\s*:\s*\$?[A-Z]{1,3}\$?[1-9][0-9]*)?)/g;
  const out = [];
  let m;
  while ((m = re.exec(stripped)) !== null) {
    const sheet = m[1] || m[2] || null;
    const ref = m[3].replace(/\s+/g, '');
    if (!out.some((x) => x.sheet === sheet && x.ref === ref)) out.push({ sheet, ref });
  }
  return out;
}

/** V5.1 M6 pivot aggregation (pure function; Rust std-equivalent semantics). */
export const PIVOT_AGGS = ['SUM', 'COUNT', 'AVERAGE', 'MIN', 'MAX'];

export function pivotNumber(s) {
  const raw = String(s ?? '').trim();
  if (!raw) return null;
  const clean = raw.replace(/,/g, '').replace(/%$/, '');
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(clean)) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

export function aggregate(values, agg = 'SUM') {
  const kind = String(agg || 'SUM').toUpperCase();
  const nums = values.map(pivotNumber).filter((x) => x !== null);
  const nonEmpty = values.filter((x) => String(x ?? '').trim() !== '');
  if (kind === 'COUNT') return nonEmpty.length;
  if (!nums.length) return null;
  switch (kind) {
    case 'SUM': return nums.reduce((a, b) => a + b, 0);
    case 'AVERAGE': return nums.reduce((a, b) => a + b, 0) / nums.length;
    case 'MIN': return Math.min(...nums);
    case 'MAX': return Math.max(...nums);
    default: return null;
  }
}

function fmtAggNum(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '';
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
}

function pivotFilterMatch(cellText, rule) {
  if (!rule) return true;
  const s = String(cellText ?? '');
  const want = String(rule.value ?? '');
  const op = String(rule.op || 'contains');
  const n = pivotNumber(s), w = pivotNumber(want);
  if (op === 'empty') return s.trim() === '';
  if (op === 'notempty') return s.trim() !== '';
  if (op === 'contains') return s.toLowerCase().includes(want.toLowerCase());
  if (op === 'eq') return n !== null && w !== null ? n === w : s === want;
  if (op === 'ne') return n !== null && w !== null ? n !== w : s !== want;
  if (op === 'gt') return n !== null && w !== null && n > w;
  if (op === 'lt') return n !== null && w !== null && n < w;
  return true;
}

/**
 * V5.4 M5: normalise pivot value fields. Accepts
 * - `spec.valueFields: [{field, agg}, ...]` (array, preferred; multi-value)
 * - `spec.valueFields: {field, agg}` (legacy single object)
 * - `spec.valueField: 3` (legacy single 1-based index / name) with optional `spec.valueAgg` / `spec.agg`
 * `field` may be a 1-based column index or a header label (resolved against `headers`).
 */
function normalizePivotValueFields(spec, headers) {
  const s = spec || {};
  let raw = [];
  if (Array.isArray(s.valueFields)) raw = s.valueFields.slice();
  else if (s.valueFields && typeof s.valueFields === 'object') raw = [s.valueFields];
  if (!raw.length && s.valueField !== undefined && s.valueField !== null && s.valueField !== '') {
    if (typeof s.valueField === 'object') raw = [s.valueField];
    else raw = [{ field: s.valueField, agg: s.valueAgg || s.agg || 'SUM' }];
  }
  const head = Array.isArray(headers) ? headers : [];
  const out = [];
  for (const item of raw) {
    if (item === null || item === undefined) continue;
    const obj = typeof item === 'object' ? item : { field: item, agg: 'SUM' };
    let f = obj.field;
    const n = Number(f);
    if (Number.isFinite(n)) f = n;
    else {
      const idx = head.findIndex((h) => String(h ?? '').trim() === String(f ?? '').trim());
      f = idx >= 0 ? idx + 1 : NaN;
    }
    if (!Number.isFinite(f) || f < 1) continue;
    out.push({ field: f, agg: String(obj.agg || 'SUM').toUpperCase() });
  }
  return out;
}

/** Resolve a field reference (1-based index or header label) → 1-based index, or NaN. */
function resolvePivotField(f, headers) {
  if (f === null || f === undefined || f === '') return NaN;
  const n = Number(f);
  if (Number.isFinite(n)) return n;
  const head = Array.isArray(headers) ? headers : [];
  const idx = head.findIndex((h) => String(h ?? '').trim() === String(f ?? '').trim());
  return idx >= 0 ? idx + 1 : NaN;
}

/**
 * V5.1 M6 / V5.4 M5: build a read-only pivot view from a single-sheet rectangular source.
 * `spec = { source:{r0,c0,r1,c1}, rowFields:[1..], colFields:[1..],
 *           valueFields:[{field:1..,agg:'SUM'|'COUNT'|'AVERAGE'|'MIN'|'MAX'}, ...],
 *           filters:[{field,op,value}] }` (1-based column indices or header labels).
 * `valueFields` may hold several entries (V5.4 M5): output columns are emitted per
 * (colKey × valueField) and the grand-total columns per valueField. A single value field
 * produces exactly the V5.1 column layout. Legacy `valueField` / object `valueFields` are
 * normalised to the same array shape.
 * Returns `{ ok, cols, rows, buckets, error }` where rows are `{cells:[string]}`.
 */
export function buildPivot(rowsData, cols, spec) {
  const rows = Array.isArray(rowsData) ? rowsData : [];
  const nCols = Array.isArray(cols) ? cols.length : 0;
  const src = (spec && spec.source) || { r0: 1, c0: 1, r1: rows.length, c1: nCols };
  const r0 = Math.max(1, Number(src.r0) || 1);
  const r1 = Math.min(rows.length, Number(src.r1) || rows.length);
  const c0 = Math.max(1, Number(src.c0) || 1);
  const c1 = Math.min(nCols, Number(src.c1) || nCols);
  const headers = rows[0] ? rows[0].cells || [] : [];
  const cellOf = (row, c) => String((row && row.cells && row.cells[c - 1]) ?? '');
  const rowFields = Array.isArray(spec && spec.rowFields) ? spec.rowFields.map((f) => resolvePivotField(f, headers)).filter(Number.isFinite) : [];
  const colFields = Array.isArray(spec && spec.colFields) ? spec.colFields.map((f) => resolvePivotField(f, headers)).filter(Number.isFinite) : [];
  const valueFields = normalizePivotValueFields(spec, headers);
  const filters = Array.isArray(spec && spec.filters) ? spec.filters.map((f) => ({ ...f, field: resolvePivotField(f && f.field, headers) })).filter((f) => Number.isFinite(f.field)) : [];
  if (!rows.length || r1 <= r0 || c1 < c0) return { ok: false, error: 'editor.pivot_no_source', cols: [], rows: [] };
  if (!valueFields.length) return { ok: false, error: 'editor.pivot_no_source', cols: [], rows: [] };

  const buckets = new Map();
  const rowKeys = new Set(), colKeys = new Set();
  for (let r = r0 + 1; r <= r1; r++) {
    const row = rows[r - 1];
    if (!row) continue;
    if (filters.some((f) => !pivotFilterMatch(cellOf(row, f.field), f))) continue;
    const rk = rowFields.length ? rowFields.map((f) => cellOf(row, f)).join(' | ') : '全部';
    const ck = colFields.length ? colFields.map((f) => cellOf(row, f)).join(' | ') : '全部';
    rowKeys.add(rk); colKeys.add(ck);
    const key = rk + '\u0001' + ck;
    if (!buckets.has(key)) buckets.set(key, []);
    for (let vi = 0; vi < valueFields.length; vi++) buckets.get(key).push({ vi, val: cellOf(row, valueFields[vi].field) });
  }
  const sortedRows = Array.from(rowKeys).sort();
  const sortedCols = Array.from(colKeys).sort();
  const labelOf = (f) => headers[f - 1] || colLetter(f);
  const outCols = [
    ...rowFields.map(labelOf),
    ...sortedCols.flatMap((ck) => valueFields.map((vf) => `${ck} · ${labelOf(Number(vf.field))} (${vf.agg || 'SUM'})`)),
    ...valueFields.map((vf) => `总计 · ${labelOf(Number(vf.field))} (${vf.agg || 'SUM'})`),
  ];
  const outRows = [];
  for (const rk of sortedRows) {
    const parts = rowFields.length ? rk.split(' | ') : ['全部'];
    const cells = parts.slice();
    const allVals = valueFields.map(() => []);
    for (const ck of sortedCols) {
      const b = buckets.get(rk + '\u0001' + ck) || [];
      for (const item of b) if (allVals[item.vi]) allVals[item.vi].push(item.val);
      for (let vi = 0; vi < valueFields.length; vi++) {
        const v = b.filter((it) => it.vi === vi).map((it) => it.val);
        cells.push(fmtAggNum(aggregate(v, valueFields[vi].agg)));
      }
    }
    for (let vi = 0; vi < valueFields.length; vi++) cells.push(fmtAggNum(aggregate(allVals[vi], valueFields[vi].agg)));
    outRows.push({ cells, pivot: true });
  }
  // grand total row
  const grand = rowFields.length ? ['总计'] : [];
  for (const ck of sortedCols) {
    for (let vi = 0; vi < valueFields.length; vi++) {
      const vals = [];
      for (const rk of sortedRows) {
        const b = buckets.get(rk + '\u0001' + ck) || [];
        for (const it of b) if (it.vi === vi) vals.push(it.val);
      }
      grand.push(fmtAggNum(aggregate(vals, valueFields[vi].agg)));
    }
  }
  for (let vi = 0; vi < valueFields.length; vi++) {
    const vals = [];
    for (const rk of sortedRows) for (const ck of sortedCols) {
      const b = buckets.get(rk + '\u0001' + ck) || [];
      for (const it of b) if (it.vi === vi) vals.push(it.val);
    }
    grand.push(fmtAggNum(aggregate(vals, valueFields[vi].agg)));
  }
  outRows.push({ cells: grand, pivotTotal: true });
  return { ok: true, cols: outCols, rows: outRows, buckets, rowKeys: sortedRows, colKeys: sortedCols };
}

/** Cheap fingerprint of the pivot source range used to detect stale results. */
export function pivotFingerprint(rowsData, src) {
  const rows = Array.isArray(rowsData) ? rowsData : [];
  const r0 = Math.max(1, Number(src && src.r0) || 1);
  const r1 = Math.min(rows.length, Number(src && src.r1) || rows.length);
  const c0 = Math.max(1, Number(src && src.c0) || 1);
  const c1 = Number(src && src.c1) || 0;
  const parts = [];
  for (let r = r0; r <= r1; r++) {
    const cells = (rows[r - 1] && rows[r - 1].cells) || [];
    parts.push(cells.slice(c0 - 1, c1 || undefined).join('\u0001'));
  }
  return parts.join('\n');
}

/* =====================================================================================
 * V5.4 M4: advanced conditional-formatting helpers (topn / formula / iconset)
 * Pure functions shared with editor.js `rebuildCfView`; storage + validation live in Rust
 * (`SheetModel::cf_add_adv`). `computeCf` (cf.js) keeps handling the 4 V5.3 kinds unchanged.
 * ===================================================================================== */

function cfNumOf(txt) {
  const s = String(txt === undefined || txt === null ? '' : txt).trim().replace(/,/g, '');
  if (!s || /^#/.test(s) || /%$/.test(s)) return null;
  return /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s) ? Number(s) : null;
}

function cfHexRgb(hex) {
  let s = String(hex === undefined || hex === null ? '' : hex).trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s);
  if (!m) return [136, 136, 136];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

function cfRgba(hex, alpha) {
  const c = cfHexRgb(hex);
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
}

/* ---- tiny formula evaluator (comparisons, arithmetic, ROW/COLUMN, MOD/ABS, refs, names) ---- */
const CF_RE = /\s+|"((?:[^"]|"")*)"|(?:'([^']+)'|([A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_.\u4e00-\u9fa5]*))!(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d*)|(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d*)(?![A-Za-z0-9_($])|(\d+\.?\d*|\.\d+)(?:[eE]([-+]?\d+))?|([A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_.\u4e00-\u9fa5]*)|(<>|<=|>=|[-+=<>*/^&%(),:])/g;

function cfLex(src) {
  const s = String(src || '');
  const re = new RegExp(CF_RE.source, 'g');
  const out = [];
  let pos = 0, m;
  const colNum = (letters) => { let v = 0; for (const ch of letters.toUpperCase()) v = v * 26 + (ch.charCodeAt(0) - 64); return v; };
  while ((m = re.exec(s)) !== null) {
    if (m.index !== pos) throw new Error('bad char');
    pos = re.lastIndex;
    if (m[0].trim() === '') continue;
    if (m[1] !== undefined) { out.push({ t: 'str', v: m[1].replace(/""/g, '"') }); continue; }
    if (m[5] !== undefined && (m[2] !== undefined || m[3] !== undefined)) {
      out.push({ t: 'ref', sheet: m[2] !== undefined ? m[2] : m[3], ca: m[4] === '$', c: colNum(m[5]), ra: m[6] === '$', r: Number(m[7]) });
      continue;
    }
    if (m[9] !== undefined) {
      out.push({ t: 'ref', sheet: null, ca: m[8] === '$', c: colNum(m[9]), ra: m[10] === '$', r: Number(m[11]) });
      continue;
    }
    if (m[12] !== undefined) { out.push({ t: 'num', v: Number(m[0]) }); continue; }
    if (m[14] !== undefined) { out.push({ t: 'id', v: m[14] }); continue; }
    if (m[15] !== undefined) { out.push({ t: 'op', v: m[15] }); continue; }
  }
  if (pos !== s.length) throw new Error('bad tail');
  return out;
}

/** Recursive-descent parser for CF formulas → plain-object AST. Throws on syntax errors. */
function cfParse(src) {
  const toks = cfLex(src);
  let i = 0;
  const isOp = (v) => { const t = toks[i]; return !!t && t.t === 'op' && t.v === v; };
  const eatOp = (v) => { if (isOp(v)) { i++; return true; } return false; };
  const primary = () => {
    const t = toks[i];
    if (!t) throw new Error('unexpected end');
    if (t.t === 'num') { i++; return { k: 'num', v: t.v }; }
    if (t.t === 'str') { i++; return { k: 'str', v: t.v }; }
    if (t.t === 'ref') {
      i++;
      if (isOp(':')) {
        i++;
        const t2 = toks[i];
        if (!t2 || t2.t !== 'ref') throw new Error('bad range');
        i++;
        return { k: 'range', a: t, b: t2 };
      }
      return { k: 'ref', ref: t };
    }
    if (t.t === 'id') {
      i++;
      if (isOp('(')) {
        i++;
        const args = [];
        if (!isOp(')')) {
          for (;;) { args.push(cmp()); if (eatOp(',')) continue; break; }
        }
        if (!eatOp(')')) throw new Error('missing )');
        return { k: 'call', name: String(t.v).toUpperCase(), args };
      }
      const up = String(t.v).toUpperCase();
      if (up === 'TRUE') return { k: 'bool', v: true };
      if (up === 'FALSE') return { k: 'bool', v: false };
      return { k: 'name', v: t.v };
    }
    if (t.t === 'op' && t.v === '(') { i++; const e = cmp(); if (!eatOp(')')) throw new Error('missing )'); return e; }
    throw new Error('unexpected token');
  };
  const postfix = () => { let e = primary(); while (isOp('%')) { i++; e = { k: 'un', op: '%', e }; } return e; };
  const unary = () => { if (isOp('-') || isOp('+')) { const op = toks[i].v; i++; return { k: 'un', op, e: unary() }; } return postfix(); };
  const power = () => { const l = unary(); if (isOp('^')) { i++; return { k: 'bin', op: '^', l, r: power() }; } return l; };
  const mul = () => { let l = power(); for (;;) { if (isOp('*') || isOp('/')) { const op = toks[i].v; i++; l = { k: 'bin', op, l, r: power() }; } else break; } return l; };
  const add = () => { let l = mul(); for (;;) { if (isOp('+') || isOp('-')) { const op = toks[i].v; i++; l = { k: 'bin', op, l, r: mul() }; } else break; } return l; };
  const concat = () => { let l = add(); for (;;) { if (isOp('&')) { i++; l = { k: 'bin', op: '&', l, r: add() }; } else break; } return l; };
  const cmp = () => {
    let l = concat();
    for (;;) {
      if (isOp('=') || isOp('<>') || isOp('<') || isOp('<=') || isOp('>') || isOp('>=')) {
        const op = toks[i].v; i++;
        l = { k: 'bin', op, l, r: concat() };
      } else break;
    }
    return l;
  };
  const ast = cmp();
  if (i < toks.length) throw new Error('extra tokens');
  return ast;
}

function cfToNum(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v).trim().replace(/,/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
function cfToStr(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e12) / 1e12);
  return String(v);
}
function cfToBool(v) {
  if (v === null || v === undefined) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return String(v) !== '';
}
function cfCellValue(rows, r, c) {
  if (r < 1 || c < 1) return null;
  const row = rows[r - 1];
  if (!row) return null;
  const raw = row.cells ? row.cells[c - 1] : undefined;
  const s = raw === undefined || raw === null ? '' : String(raw);
  if (s === '') return null;
  const n = cfNumOf(s);
  return n === null ? s : n;
}
function cfRangeValues(rg, env) {
  const out = [];
  if (!rg) return out;
  const r1 = Math.min(env.rows.length, rg.r1);
  for (let r = Math.max(1, rg.r0); r <= r1; r++) {
    for (let c = Math.max(1, rg.c0); c <= rg.c1; c++) out.push(cfCellValue(env.rows, r, c));
  }
  return out;
}
function cfScalar(v, env) {
  if (v && typeof v === 'object' && 'rg' in v) return v.rg ? cfCellValue(env.rows, v.rg.r0, v.rg.c0) : null;
  return v;
}
function cfCompare(op, lv, rv) {
  const num = (v) => (v === null || v === undefined || v === '' ? 0 : typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : cfNumOf(v));
  const ln = num(lv), rn = num(rv);
  let a, b;
  if (ln !== null && rn !== null) { a = ln; b = rn; }
  else { a = cfToStr(lv).toLowerCase(); b = cfToStr(rv).toLowerCase(); }
  switch (op) {
    case '=': return a === b;
    case '<>': return a !== b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
    default: return false;
  }
}
function cfCall(name, args, env) {
  const ev = (n) => cfEval(n, env);
  const sc = (n) => cfScalar(ev(n), env);
  const flat = (nodes) => {
    const out = [];
    for (const n of nodes) {
      const v = ev(n);
      if (v && typeof v === 'object' && 'rg' in v) { if (v.rg) out.push(...cfRangeValues(v.rg, env)); }
      else out.push(v);
    }
    return out;
  };
  const nums = (nodes) => flat(nodes).map((x) => (typeof x === 'number' ? x : cfNumOf(x))).filter((x) => x !== null && Number.isFinite(x));
  switch (name) {
    case 'TRUE': return true;
    case 'FALSE': return false;
    case 'ROW': {
      if (args.length) {
        const a = ev(args[0]);
        if (a && a.rg) return a.rg.r0;
        if (args[0] && args[0].k === 'ref') { const rf = args[0].ref; return rf.ra ? rf.r : rf.r + env.dr; }
      }
      return env.row;
    }
    case 'COLUMN': {
      if (args.length) {
        const a = ev(args[0]);
        if (a && a.rg) return a.rg.c0;
        if (args[0] && args[0].k === 'ref') { const rf = args[0].ref; return rf.ca ? rf.c : rf.c + env.dc; }
      }
      return env.col;
    }
    case 'MOD': { const a = cfToNum(sc(args[0])), b = cfToNum(sc(args[1])); return b === 0 ? NaN : a - b * Math.floor(a / b); }
    case 'ABS': return Math.abs(cfToNum(sc(args[0])));
    case 'INT': return Math.floor(cfToNum(sc(args[0])));
    case 'SIGN': { const x = cfToNum(sc(args[0])); return x > 0 ? 1 : x < 0 ? -1 : 0; }
    case 'SQRT': { const x = cfToNum(sc(args[0])); return x < 0 ? NaN : Math.sqrt(x); }
    case 'EXP': return Math.exp(cfToNum(sc(args[0])));
    case 'LN': return Math.log(cfToNum(sc(args[0])));
    case 'LOG10': return Math.log10(cfToNum(sc(args[0])));
    case 'POWER': return Math.pow(cfToNum(sc(args[0])), cfToNum(sc(args[1])));
    case 'ROUND': case 'ROUNDUP': case 'ROUNDDOWN': {
      const x = cfToNum(sc(args[0]));
      const d = args.length > 1 ? Math.trunc(cfToNum(sc(args[1]))) : 0;
      const f = Math.pow(10, d);
      const ax = Math.abs(x);
      if (name === 'ROUND') return Math.sign(x) * Math.round(ax * f + 1e-9) / f;
      if (name === 'ROUNDUP') return Math.sign(x) * Math.ceil(ax * f - 1e-9) / f;
      return Math.sign(x) * Math.floor(ax * f + 1e-9) / f;
    }
    case 'CEILING': { const x = cfToNum(sc(args[0])); const s = args.length > 1 ? cfToNum(sc(args[1])) : 1; return s === 0 ? 0 : Math.ceil(x / s) * s; }
    case 'FLOOR': { const x = cfToNum(sc(args[0])); const s = args.length > 1 ? cfToNum(sc(args[1])) : 1; return s === 0 ? NaN : Math.floor(x / s) * s; }
    case 'SUM': return nums(args).reduce((a, b) => a + b, 0);
    case 'PRODUCT': return nums(args).reduce((a, b) => a * b, 1);
    case 'AVERAGE': { const v = nums(args); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; }
    case 'MIN': { const v = nums(args); return v.length ? Math.min(...v) : 0; }
    case 'MAX': { const v = nums(args); return v.length ? Math.max(...v) : 0; }
    case 'COUNT': return nums(args).length;
    case 'COUNTA': return flat(args).filter((x) => x !== null && x !== undefined && x !== '').length;
    case 'MEDIAN': {
      const v = nums(args).sort((a, b) => a - b);
      if (!v.length) return NaN;
      const m = Math.floor(v.length / 2);
      return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
    }
    case 'IF': return cfToBool(sc(args[0])) ? ev(args[1]) : (args.length > 2 ? ev(args[2]) : false);
    case 'AND': return args.every((n) => cfToBool(sc(n)));
    case 'OR': return args.some((n) => cfToBool(sc(n)));
    case 'NOT': return !cfToBool(sc(args[0]));
    case 'IFERROR': { const v = sc(args[0]); return (typeof v === 'number' && !Number.isFinite(v)) ? ev(args[1]) : v; }
    case 'ISBLANK': { const v = sc(args[0]); return v === null || v === undefined || v === ''; }
    case 'ISNUMBER': { const v = sc(args[0]); return typeof v === 'number' && Number.isFinite(v); }
    case 'ISTEXT': { const v = sc(args[0]); return typeof v === 'string' && v !== ''; }
    case 'LEN': return cfToStr(sc(args[0])).length;
    case 'LEFT': return cfToStr(sc(args[0])).slice(0, args.length > 1 ? Math.max(0, Math.trunc(cfToNum(sc(args[1])))) : 1);
    case 'RIGHT': { const s = cfToStr(sc(args[0])); const n = args.length > 1 ? Math.max(0, Math.trunc(cfToNum(sc(args[1])))) : 1; return n === 0 ? '' : s.slice(-n); }
    case 'MID': { const s = cfToStr(sc(args[0])); const st = Math.max(1, Math.trunc(cfToNum(sc(args[1])))); const n = Math.max(0, Math.trunc(cfToNum(sc(args[2])))); return s.substr(st - 1, n); }
    case 'UPPER': return cfToStr(sc(args[0])).toUpperCase();
    case 'LOWER': return cfToStr(sc(args[0])).toLowerCase();
    case 'TRIM': return cfToStr(sc(args[0])).trim();
    case 'CONCAT': case 'CONCATENATE': return flat(args).map(cfToStr).join('');
    case 'VALUE': { const n = cfNumOf(cfToStr(sc(args[0]))); return n === null ? NaN : n; }
    case 'TEXT': return cfToStr(sc(args[0]));
    default: return null;
  }
}
function cfEval(node, env) {
  if (!node) return null;
  switch (node.k) {
    case 'num': return node.v;
    case 'str': return node.v;
    case 'bool': return node.v;
    case 'ref': {
      const rf = node.ref;
      if (rf.sheet && env.sheetName && String(rf.sheet).toLowerCase() !== String(env.sheetName).toLowerCase()) return null;
      return cfCellValue(env.rows, rf.ra ? rf.r : rf.r + env.dr, rf.ca ? rf.c : rf.c + env.dc);
    }
    case 'range': {
      const a = node.a, b = node.b;
      if (a.sheet && env.sheetName && String(a.sheet).toLowerCase() !== String(env.sheetName).toLowerCase()) return { rg: null };
      const ra = a.ra ? a.r : a.r + env.dr, ca = a.ca ? a.c : a.c + env.dc;
      const rb = b.ra ? b.r : b.r + env.dr, cb = b.ca ? b.c : b.c + env.dc;
      return { rg: { r0: Math.min(ra, rb), r1: Math.max(ra, rb), c0: Math.min(ca, cb), c1: Math.max(ca, cb) } };
    }
    case 'name': {
      const list = Array.isArray(env.names) ? env.names : [];
      const hit = list.find((d) => d && String(d.name || '').toLowerCase() === String(node.v).toLowerCase());
      if (!hit) return null;
      const p = parseValidationRef(hit.ref_text || '');
      if (!p) return null;
      if (p.sheet && env.sheetName && String(p.sheet).toLowerCase() !== String(env.sheetName).toLowerCase()) return null;
      const r0 = Math.min(p.r0, p.r1), r1 = Math.max(p.r0, p.r1), c0 = Math.min(p.c0, p.c1), c1 = Math.max(p.c0, p.c1);
      if (r0 === r1 && c0 === c1) return cfCellValue(env.rows, r0, c0);
      return { rg: { r0, r1, c0, c1 } };
    }
    case 'un': {
      const v = cfToNum(cfScalar(cfEval(node.e, env), env));
      if (node.op === '-') return -v;
      if (node.op === '%') return v / 100;
      return v;
    }
    case 'bin': {
      const op = node.op;
      if (op === '&') return cfToStr(cfScalar(cfEval(node.l, env), env)) + cfToStr(cfScalar(cfEval(node.r, env), env));
      const lv = cfScalar(cfEval(node.l, env), env);
      const rv = cfScalar(cfEval(node.r, env), env);
      if (op === '=' || op === '<>' || op === '<' || op === '<=' || op === '>' || op === '>=') return cfCompare(op, lv, rv);
      const a = cfToNum(lv), b = cfToNum(rv);
      switch (op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return b === 0 ? NaN : a / b;
        case '^': return Math.pow(a, b);
        default: return NaN;
      }
    }
    case 'call': return cfCall(node.name, node.args, env);
    default: return null;
  }
}

/**
 * V5.4 M4: evaluate a conditional-format formula for one cell.
 * `env = { rows, sheetName, names, dr, dc, row, col }` where `dr/dc` are offsets from the
 * rule range's top-left cell (Excel relative-reference semantics).
 * Returns boolean | number | string | null; never throws.
 */
export function cfEvalFormula(formula, env) {
  try {
    const src = String(formula || '').trim().replace(/^=/, '').trim();
    if (!src) return null;
    return cfEval(cfParse(src), env);
  } catch (e) { return null; }
}

/**
 * V5.4 M4: evaluate `topn` / `formula` / `iconset` rules into render patches keyed by
 * `"r:c"` (1-based). Returned entries only carry the keys they set (`kind`, `bg`, `bold`,
 * `icon`, `iconColor`) so `editor.js` can merge them over `computeCf`'s V5.3 entries.
 */
export function computeCfAdv(rules, rowsData, opts = {}) {
  const out = new Map();
  const rows = Array.isArray(rowsData) ? rowsData : [];
  const names = Array.isArray(opts.definedNames) ? opts.definedNames : [];
  const sheetName = opts.sheetName || '';
  const cellAt = (r, c) => {
    const row = rows[r - 1];
    if (!row || !row.cells) return '';
    const v = row.cells[c - 1];
    return v === undefined || v === null ? '' : v;
  };
  const put = (r, c, patch) => {
    const k = r + ':' + c;
    out.set(k, { ...(out.get(k) || {}), ...patch });
  };
  for (const rule of rules || []) {
    if (!rule || !Array.isArray(rule.range) || rule.range.length !== 4) continue;
    const kind = rule.kind;
    if (kind !== 'topn' && kind !== 'formula' && kind !== 'iconset') continue;
    const [r0, c0, r1, c1] = rule.range;
    const top = r0 + 1, left = c0 + 1, bot = r1 + 1, right = c1 + 1;

    if (kind === 'topn') {
      const n = Math.trunc(Number(rule.n) || 0);
      if (!n) continue;
      const vals = [];
      for (let r = top; r <= bot; r++) for (let c = left; c <= right; c++) {
        const v = cfNumOf(cellAt(r, c));
        if (v !== null) vals.push({ r, c, v });
      }
      if (!vals.length) continue;
      const sorted = vals.slice().sort((a, b) => b.v - a.v);
      const k = Math.min(Math.abs(n), sorted.length);
      // Excel ties: every value equal to the Nth value is highlighted.
      const th = n > 0 ? sorted[k - 1].v : sorted[sorted.length - k].v;
      const bg = cfRgba(rule.color || '#F59E0B', 0.32);
      for (const it of vals) {
        if (n > 0 ? it.v >= th : it.v <= th) put(it.r, it.c, { kind: 'topn', bg, bold: true });
      }
      continue;
    }

    if (kind === 'formula') {
      const src = String(rule.formula || '').trim().replace(/^=/, '').trim();
      if (!src) continue;
      let ast = null;
      try { ast = cfParse(src); } catch (e) { continue; }
      const bg = cfRgba(rule.color || '#F59E0B', 0.3);
      for (let r = top; r <= bot; r++) for (let c = left; c <= right; c++) {
        let v = null;
        try { v = cfEval(ast, { rows, sheetName, names, dr: r - top, dc: c - left, row: r, col: c }); } catch (e) { v = null; }
        if (v === true || (typeof v === 'number' && Number.isFinite(v) && v !== 0)) put(r, c, { kind: 'formula', bg });
      }
      continue;
    }

    // iconset: thirds of min..max; higher value → higher icon (Excel semantics).
    const vals = [];
    for (let r = top; r <= bot; r++) for (let c = left; c <= right; c++) {
      const v = cfNumOf(cellAt(r, c));
      if (v !== null) vals.push({ r, c, v });
    }
    if (!vals.length) continue;
    let mn = Infinity, mx = -Infinity;
    for (const it of vals) { if (it.v < mn) mn = it.v; if (it.v > mx) mx = it.v; }
    const glyphs = ['▲', '●', '▼'];
    const colors = ['#16A34A', '#F59E0B', '#DC2626'];
    if (Array.isArray(rule.icons)) {
      for (let i = 0; i < Math.min(3, rule.icons.length); i++) {
        const s = String(rule.icons[i] ?? '').trim();
        if (!s) continue;
        if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(s)) colors[i] = s; else glyphs[i] = s;
      }
    }
    const t1 = mn + (mx - mn) / 3, t2 = mn + (2 * (mx - mn)) / 3;
    for (const it of vals) {
      const lvl = mx === mn ? 1 : (it.v >= t2 ? 0 : it.v >= t1 ? 1 : 2);
      put(it.r, it.c, { kind: 'iconset', icon: glyphs[lvl], iconColor: colors[lvl] });
    }
  }
  return out;
}

/* =====================================================================================
 * V5.4 M6: in-sheet floating chart helpers
 * ===================================================================================== */
/** Kinds supported by `ui/js/charts/render.js` for in-sheet chart objects (same whitelist as Rust). */
export const CHART_KINDS = ['bar', 'line', 'area', 'pie', 'scatter', 'histogram', 'doughnut'];
export const CHART_PALETTE = ['#2DD4BF', '#6366F1', '#38BDF8', '#F59E0B', '#FB7185', '#34D399', '#A78BFA', '#FBBF24'];

/**
 * V5.4 M6: turn a sheet range (`A1:C5`, `Sheet!A1:C5`, `'My Sheet'!A1:C5`) into chart data
 * `{ kind, series:[{name, values, kind?, extra?}], categories }` for `chartToCanvas`.
 * Layout rules: a text row 0 above numeric columns is the header row (series names); a fully
 * textual first column becomes the category labels; remaining numeric columns become series.
 * Never throws; invalid source / empty data yields `series: []`.
 */
export function buildSheetChartData(rowsData, cols, source, opts = {}) {
  const kind = CHART_KINDS.includes(opts.kind) ? opts.kind : 'bar';
  const out = { kind, series: [], categories: [], x: { min: null, max: null, label: '' }, y: { label: '' }, refs: [] };
  const p = parseValidationRef(String(source || ''));
  if (!p) return out;
  let rs = Array.isArray(rowsData) ? rowsData : [];
  const books = opts.books;
  const curSheet = opts.sheetName || '';
  if (p.sheet && curSheet && p.sheet.toLowerCase() !== curSheet.toLowerCase()) {
    let b = books && typeof books.get === 'function' ? books.get(p.sheet) : null;
    if (!b && books && typeof books.forEach === 'function') {
      // case-insensitive / renamed sheet fallback: reuse cached rows of the other sheet if visited.
      books.forEach((val, key) => { if (!b && String(key).toLowerCase() === String(p.sheet).toLowerCase()) b = val; });
    }
    rs = b && Array.isArray(b.rowsData) ? b.rowsData : [];
  }
  if (!rs.length) return out;
  const r0 = Math.min(p.r0, p.r1), r1 = Math.max(p.r0, p.r1);
  const c0 = Math.min(p.c0, p.c1), c1 = Math.max(p.c0, p.c1);
  const cell = (r, c) => String((rs[r - 1] && rs[r - 1].cells && rs[r - 1].cells[c - 1]) ?? '');
  // 1) header row: a text label above at least one numeric column
  let hasHeader = false;
  for (let c = c0; c <= c1 && !hasHeader; c++) {
    if (cell(r0, c).trim() !== '' && cfNumOf(cell(r0, c)) === null) {
      for (let r = r0 + 1; r <= r1; r++) if (cfNumOf(cell(r, c)) !== null) { hasHeader = true; break; }
    }
  }
  const d0 = hasHeader ? r0 + 1 : r0;
  if (d0 > r1) return out;
  const colNumeric = (c) => { let k = 0; for (let r = d0; r <= r1; r++) if (cfNumOf(cell(r, c)) !== null) k++; return k; };
  const numericCols = [];
  for (let c = c0; c <= c1; c++) if (colNumeric(c) > 0) numericCols.push(c);
  if (!numericCols.length) return out;
  const labelCol = (c1 > c0 && colNumeric(c0) === 0) ? c0 : null;
  const categories = [];
  if (labelCol !== null) { for (let r = d0; r <= r1; r++) categories.push(cell(r, labelCol)); }
  else { for (let r = d0; r <= r1; r++) categories.push(String(r - d0 + 1)); }
  const seriesCols = numericCols.filter((c) => c !== labelCol);
  const colName = (c) => {
    if (hasHeader && cell(r0, c).trim() !== '') return cell(r0, c).trim();
    if (Array.isArray(cols) && cols[c - 1]) return String(cols[c - 1]);
    return colLetter(c);
  };
  const valuesOf = (c) => {
    const a = [];
    for (let r = d0; r <= r1; r++) { const n = cfNumOf(cell(r, c)); a.push(n === null ? 0 : n); }
    return a;
  };
  if (kind === 'scatter') {
    const xs = seriesCols.length >= 2 ? valuesOf(seriesCols[0]) : categories.map((_, i) => i + 1);
    const ys = valuesOf(seriesCols.length >= 2 ? seriesCols[1] : seriesCols[0]);
    const nm = seriesCols.length >= 2 ? `${colName(seriesCols[0])} / ${colName(seriesCols[1])}` : colName(seriesCols[0]);
    out.series = [{ name: nm, kind: 'scatter', values: xs, extra: { lo: ys } }];
    out.categories = [];
    return out;
  }
  if (kind === 'pie' || kind === 'doughnut' || kind === 'histogram') {
    const c = seriesCols[0];
    out.series = [{ name: colName(c), values: valuesOf(c) }];
    out.categories = categories;
    return out;
  }
  out.series = seriesCols.map((c) => ({ name: colName(c), values: valuesOf(c) }));
  out.categories = categories;
  return out;
}
