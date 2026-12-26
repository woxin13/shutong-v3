// V6.0 Excel geometry helpers (pure functions; no DOM, no editor state).
// Hidden rows/columns contribute zero to visible geometry while keeping 1-based logical indices.

/** Default column widths used when meta.col_w is absent (geometry contract X-1). */
export const COL_W_DEFAULT = [160, 96, 96, 96, 96];
export const ROW_H = 30;
export const HEAD_H = 30;
export const ROWNUM_W = 46;
export const MAX_PAGE = 5000;
export const WRAP_LINE_H = 18;
export const WRAP_MAX_LINES = 6;

/** Normalize a hidden row/column list to a Set of 1-based numbers. */
export function hiddenSet(list = []) {
  const out = new Set();
  for (const v of Array.isArray(list) ? list : []) {
    const n = Number(v);
    if (Number.isInteger(n) && n > 0) out.add(n);
  }
  return out;
}

export function isHiddenRow(hidden, r) { return hiddenSet(hidden).has(Number(r)); }
export function isHiddenCol(hidden, c) { return hiddenSet(hidden).has(Number(c)); }

/** Column widths with hidden columns replaced by 0 (same index layout as widths). */
export function visWidths(widths = [], hiddenCols = []) {
  const hs = hiddenSet(hiddenCols);
  return widths.map((w, i) => (hs.has(i + 1) ? 0 : Number(w) || 96));
}

/** Visible width of a 1-based column. */
export function visWidth(widths = [], c, hiddenCols = []) {
  const hs = hiddenSet(hiddenCols);
  return hs.has(Number(c)) ? 0 : (Number(widths[Number(c) - 1]) || 96);
}

/** Prefix offsets for rows 1..n (offsets[r] is the visible Y of row r+1). */
export function visOffsets(n, heightFn = () => ROW_H, hiddenRows = []) {
  const hs = hiddenSet(hiddenRows);
  const offsets = new Array(Math.max(1, Number(n) || 0) + 1).fill(0);
  for (let r = 1; r <= (Number(n) || 0); r++) {
    offsets[r] = offsets[r - 1] + (hs.has(r) ? 0 : Math.max(0, Number(heightFn(r)) || ROW_H));
  }
  return offsets;
}

/**
 * Row height for E8 wrap text. Explicit row height always wins; caller passes `explicitHeight`
 * as a positive number when the user set one. Result is bounded by 6 wrapped lines.
 */
export function wrapRowHeight(text = '', colWidth = 96, baseH = ROW_H, fontSize = 13, explicitHeight = 0) {
  if (Number(explicitHeight) > 0) return Number(explicitHeight);
  const lines = String(text ?? '').split(/\r?\n/);
  const maxChars = Math.max(4, Math.floor((Number(colWidth) - 12) / (Number(fontSize) * 0.62)));
  let count = 0;
  for (const line of lines) count += Math.max(1, Math.ceil(line.length / maxChars));
  const capped = Math.min(WRAP_MAX_LINES, Math.max(1, count));
  return Math.max(Number(baseH) || ROW_H, capped * WRAP_LINE_H + 6);
}

/** 1-based visible indices in [1..total]. */
export function visibleIndices(hidden, total) {
  const hs = hiddenSet(hidden);
  const out = [];
  for (let i = 1; i <= Math.max(0, Number(total) || 0); i++) if (!hs.has(i)) out.push(i);
  return out;
}

/** Next visible index strictly after `from` in direction `dir` (+1 or -1), clamped to bounds. */
export function nextVisible(hidden, from, max, dir = 1) {
  const hs = hiddenSet(hidden);
  let i = Number(from) || 1;
  const limit = Math.max(1, Number(max) || 1);
  for (let guard = 0; guard < limit + 1; guard++) {
    i += dir;
    if (i < 1 || i > limit) return dir > 0 ? limit : 1;
    if (!hs.has(i)) return i;
  }
  return dir > 0 ? limit : 1;
}

export function nextVisibleRow(hidden, from, total, dir = 1) { return nextVisible(hidden, from, total, dir); }
export function nextVisibleCol(hidden, from, colsCount, dir = 1) { return nextVisible(hidden, from, colsCount, dir); }

/** Parse an A1-style cell reference to 1-based {r,c}; returns null on invalid input. */
export function cellRefToRC(ref) {
  const m = /^\$?([A-Za-z]{1,3})\$?([0-9]+)$/.exec(String(ref || '').trim());
  if (!m) return null;
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
  const r = Number(m[2]);
  return r > 0 && c > 0 ? { r, c } : null;
}
