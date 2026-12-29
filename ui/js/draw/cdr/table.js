// V6.1 D1: CorelDRAW-style table object — single-source geometry, Canvas/SVG render,
// hit testing, cell editing, table operations and insert-table dialog.
// Document state lives only in draw.js; this module never stores shapes/selection.

const HEADER_PRESETS = {
  none: { bg: '', fg: '', bold: false },
  light: { bg: '#e2e8f0', fg: '#0f172a', bold: true },
  dark: { bg: '#1e293b', fg: '#f8fafc', bold: true },
  accent: { bg: '#2563eb', fg: '#ffffff', bold: true },
};
const DEFAULT_FONT = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif';

/** Clamp helper local to this module (draw.js ctx.clamp is also usable). */
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function num(v, fallback) { const n = Number(v); return Number.isFinite(n) ? n : fallback; }
function hex(v, fallback) { const s = String(v === undefined || v === null ? '' : v).trim(); return /^#[0-9a-f]{6}$/i.test(s) ? s : fallback; }
function f(v) { return Number(v || 0).toFixed(2); }
function esc(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function keyOf(r, c) { return `${r}:${c}`; }
function rectsOverlap(a, b) {
  return a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1;
}

/** Normalize one cell; every field is optional so legacy .sdraw files load cleanly. */
export function normalizeCell(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const bs = Array.isArray(c.borders) && c.borders.length === 4
    ? c.borders.map((v) => v !== false && v !== 0)
    : null;
  const st = c.style && typeof c.style === 'object' ? c.style : {};
  return {
    text: String(c.text === undefined || c.text === null ? '' : c.text).slice(0, 2000),
    fill: c.fill === 'none' ? 'none' : hex(c.fill, ''),
    borders: bs,
    borderColor: c.borderColor === 'none' ? 'none' : hex(c.borderColor, ''),
    borderWidth: clamp(num(c.borderWidth, 0) || 0, 0.5, 8),
    borderStyle: ['solid', 'dashed', 'dotted'].includes(c.borderStyle) ? c.borderStyle : '',
    style: {
      bold: !!st.bold,
      italic: !!st.italic,
      color: hex(st.color, ''),
      align: ['left', 'center', 'right'].includes(st.align) ? st.align : '',
      size: clamp(num(st.size, 0) || 0, 7, 96),
      font: String(st.font || ''),
    },
  };
}

/** Normalize a table payload with all optional keys defaulted; sizes are logical px. */
export function normalizeTable(raw) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const rows = clamp(Math.round(num(t.rows, 3)), 1, 50);
  const cols = clamp(Math.round(num(t.cols, 4)), 1, 50);
  const rawW = clamp(num(t.width, 0) || cols * 80, 20, 8000);
  const rawH = clamp(num(t.height, 0) || rows * 50, 20, 8000);
  const colWidths = Array.from({ length: cols }, (_, c) => clamp(num(t.colWidths && t.colWidths[c], 0) || rawW / cols, 4, 8000));
  const rowHeights = Array.from({ length: rows }, (_, r) => clamp(num(t.rowHeights && t.rowHeights[r], 0) || rawH / rows, 4, 8000));
  const width = colWidths.reduce((a, b) => a + b, 0);
  const height = rowHeights.reduce((a, b) => a + b, 0);
  const cells = Array.from({ length: rows * cols }, (_, i) =>
    normalizeCell(Array.isArray(t.cells) ? t.cells[i] : null));
  const merges = [];
  if (Array.isArray(t.merges)) {
    const used = new Set();
    for (const m of t.merges) {
      if (!m || typeof m !== 'object') continue;
      const r0 = clamp(Math.round(num(m.r0, 0)), 0, rows - 1);
      const r1 = clamp(Math.round(num(m.r1, r0)), r0, rows - 1);
      const c0 = clamp(Math.round(num(m.c0, 0)), 0, cols - 1);
      const c1 = clamp(Math.round(num(m.c1, c0)), c0, cols - 1);
      const box = { r0, c0, r1, c1 };
      let clash = false;
      for (let r = r0; r <= r1 && !clash; r++) {
        for (let c = c0; c <= c1; c++) if (used.has(keyOf(r, c))) { clash = true; break; }
      }
      if (clash) continue;
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) used.add(keyOf(r, c));
      merges.push(box);
    }
  }
  const border = {
    color: t.border && t.border.color === 'none' ? 'none' : hex(t.border && t.border.color, '#334155'),
    width: clamp(num(t.border && t.border.width, 0) || 1, 0.5, 8),
    style: ['solid', 'dashed', 'dotted'].includes(t.border && t.border.style) ? t.border.style : 'solid',
  };
  return {
    rows, cols, width, height, colWidths, rowHeights, cells, merges,
    headerStyle: HEADER_PRESETS[t.headerStyle] ? t.headerStyle : 'none',
    border,
    fill: t.fill === 'none' ? 'none' : hex(t.fill, '#ffffff'),
  };
}

/** Validity guard for draw.js validShape(). */
export function validTable(sh) {
  const t = sh && sh.table;
  if (!t || typeof t !== 'object') return false;
  const rows = num(t.rows, 0), cols = num(t.cols, 0);
  if (rows < 1 || rows > 50 || cols < 1 || cols > 50) return false;
  if (Array.isArray(t.cells) && t.cells.length && t.cells.length < rows * cols) return false;
  return num(sh.w, 0) > 0 && num(sh.h, 0) > 0;
}

/** Find the merge whose anchor is (r,c), or the merge covering (r,c). */
export function mergeAt(t, r, c, anchorOnly = false) {
  const ms = (t && t.merges) || [];
  if (anchorOnly) return ms.find((m) => m.r0 === r && m.c0 === c) || null;
  return ms.find((m) => r >= m.r0 && r <= m.r1 && c >= m.c0 && c <= m.c1) || null;
}
/** Anchor cell for any (r,c) including merged-over cells. */
export function anchorOf(t, r, c) {
  const m = (t.merges || []).find((q) => r >= q.r0 && r <= q.r1 && c >= q.c0 && c <= q.c1);
  return m ? { r: m.r0, c: m.c0 } : { r, c };
}

/** Shared geometry: only visible anchor cells with merge spans. */
export function tableLayout(sh) {
  const t = normalizeTable(sh && sh.table);
  const xs = [num(sh.x, 0)];
  for (let c = 0; c < t.cols; c++) xs.push(xs[c] + t.colWidths[c]);
  const ys = [num(sh.y, 0)];
  for (let r = 0; r < t.rows; r++) ys.push(ys[r] + t.rowHeights[r]);
  const covered = new Set();
  for (const m of t.merges) {
    for (let r = m.r0; r <= m.r1; r++) {
      for (let c = m.c0; c <= m.c1; c++) {
        if (r !== m.r0 || c !== m.c0) covered.add(keyOf(r, c));
      }
    }
  }
  const out = [];
  for (let r = 0; r < t.rows; r++) {
    for (let c = 0; c < t.cols; c++) {
      if (covered.has(keyOf(r, c))) continue;
      const m = (t.merges || []).find((q) => q.r0 === r && q.c0 === c);
      const spanR = m ? m.r1 - m.r0 + 1 : 1;
      const spanC = m ? m.c1 - m.c0 + 1 : 1;
      out.push({
        r, c, spanR, spanC, anchor: true,
        x: xs[c], y: ys[r],
        w: xs[Math.min(t.cols, c + spanC)] - xs[c],
        h: ys[Math.min(t.rows, r + spanR)] - ys[r],
      });
    }
  }
  return out;
}

/** Geometry of the anchor cell (r,c) including its merge span. */
export function cellGeometry(sh, r, c) {
  const lay = tableLayout(sh);
  return lay.find((q) => q.r === r && q.c === c) || null;
}

/** V6.2 D3: cell.* > headerStyle > TABLE_PRESETS[styleId] > t.fill/#ffffff. */
export function effectiveCellStyle(sh, r, c, ctx = null) {
  const t = normalizeTable(sh && sh.table);
  const a = anchorOf(t, r, c);
  const cell = t.cells[a.r * t.cols + a.c] || normalizeCell(null);
  const isHeader = a.r === 0 || !!(sh && sh.flowPart && sh.flowPart.headerRepeat);
  const hdr = isHeader ? (HEADER_PRESETS[t.headerStyle] || HEADER_PRESETS.none) : HEADER_PRESETS.none;
  const preset = ctx && ctx.presetOf ? ctx.presetOf(sh && sh.styleId) : null;
  const bandBg = (!isHeader && a.r % 2 === 1 && preset) ? preset.bandBg : '';
  const presetHeaderBg = isHeader && preset ? preset.headerBg : '';
  const presetHeaderFg = isHeader && preset ? preset.headerFg : '';
  const cs = cell.style;
  return {
    fill: cell.fill || hdr.bg || presetHeaderBg || bandBg || (preset ? preset.cellBg : '') || t.fill || '#ffffff',
    color: cs.color || hdr.fg || presetHeaderFg || '#0f172a',
    bold: cs.bold || !!hdr.bold || (isHeader && !!preset),
    italic: !!cs.italic,
    align: cs.align || 'left',
    size: cs.size || 12,
    font: cs.font || '',
    text: cell.text,
    borders: cell.borders || [true, true, true, true],
    borderColor: cell.borderColor === 'none' ? 'none' : (cell.borderColor || (preset && preset.borderColor ? preset.borderColor : t.border.color)),
    borderWidth: cell.borderWidth || t.border.width || 1,
    borderStyle: cell.borderStyle || t.border.style || 'solid',
  };
}

/** Single paint specification consumed by both Canvas and SVG renderers. */
export function cellPaintSpec(sh, r, c, ctx = null) {
  const st = effectiveCellStyle(sh, r, c, ctx);
  const fontKey = st.font || (ctx && ctx.styleRef && ctx.styleRef.font) || 'msyh';
  const family = ctx && ctx.fontStack ? ctx.fontStack(fontKey) : DEFAULT_FONT;
  return {
    ...st,
    fontCss: `${st.italic ? 'italic ' : ''}${st.bold ? '700 ' : ''}${st.size}px ${family}`,
    fontFamily: family,
    dash: st.borderStyle === 'dashed' ? [6, 4] : st.borderStyle === 'dotted' ? [2, 3] : [],
    svgDash: st.borderStyle === 'dashed' ? ' stroke-dasharray="6 4"' : st.borderStyle === 'dotted' ? ' stroke-dasharray="2 3"' : '',
  };
}

/** Plain text wrapper for table cells (no canvas dependency, so SVG/Canvas match). */
export function cellTextLines(spec, boxW, measure) {
  const raw = String(spec.text || '');
  if (!raw) return [];
  const maxW = Math.max(12, boxW - 10);
  const out = [];
  for (const hard of raw.split('\n')) {
    if (!hard) { out.push(''); continue; }
    if (measure(hard) <= maxW) { out.push(hard); continue; }
    let cur = '';
    for (const ch of Array.from(hard)) {
      if (cur && measure(cur + ch) > maxW) { out.push(cur); cur = ch; }
      else cur += ch;
    }
    if (cur) out.push(cur);
  }
  return out;
}

/** Inverse of draw.js applyCanvasTransform so hit testing works on rotated/skewed tables. */
function inverseTransformPoint(sh, x, y) {
  const a = num(sh.rotate, 0), sx = num(sh.skewX, 0), sy = num(sh.skewY, 0);
  if (!a && !sx && !sy) return { x, y };
  const cx = num(sh.x, 0) + num(sh.w, 0) / 2;
  const cy = num(sh.y, 0) + num(sh.h, 0) / 2;
  let dx = x - cx, dy = y - cy;
  if (sy) dy -= Math.tan(sy * Math.PI / 180) * dx;
  if (sx) dx -= Math.tan(sx * Math.PI / 180) * dy;
  if (a) {
    const r = -a * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
    const nx = dx * cs - dy * sn, ny = dx * sn + dy * cs;
    dx = nx; dy = ny;
  }
  return { x: cx + dx, y: cy + dy };
}

/** Return the anchor cell {r,c} at a logical point, or null. */
export function hitTableCell(sh, x, y) {
  if (!sh || sh.type !== 'table') return null;
  const p = inverseTransformPoint(sh, x, y);
  const lay = tableLayout(sh);
  for (const cell of lay) {
    if (p.x >= cell.x && p.x <= cell.x + cell.w && p.y >= cell.y && p.y <= cell.y + cell.h) {
      return { r: cell.r, c: cell.c };
    }
  }
  return null;
}

/** Canvas renderer — consumes tableLayout() and cellPaintSpec(), never SVG-specific state. */
export function renderCanvas(c, sh, ctx = null) {
  if (!sh || sh.type !== 'table') return;
  c.save();
  c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetX = 0; c.shadowOffsetY = 0;
  c.setLineDash([]);
  for (const cell of tableLayout(sh)) {
    const spec = cellPaintSpec(sh, cell.r, cell.c, ctx);
    const x = cell.x, y = cell.y, w = cell.w, h = cell.h;
    if (spec.fill && spec.fill !== 'none') {
      c.fillStyle = spec.fill;
      c.fillRect(x, y, w, h);
    }
    if (spec.borderColor && spec.borderColor !== 'none') {
      c.strokeStyle = spec.borderColor;
      c.lineWidth = spec.borderWidth;
      c.setLineDash(spec.dash);
      c.beginPath();
      if (spec.borders[0]) { c.moveTo(x, y); c.lineTo(x + w, y); }
      if (spec.borders[1]) { c.moveTo(x + w, y); c.lineTo(x + w, y + h); }
      if (spec.borders[2]) { c.moveTo(x + w, y + h); c.lineTo(x, y + h); }
      if (spec.borders[3]) { c.moveTo(x, y + h); c.lineTo(x, y); }
      c.stroke();
      c.setLineDash([]);
    }
    if (spec.text) {
      c.save();
      c.beginPath(); c.rect(x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2)); c.clip();
      c.font = spec.fontCss;
      c.fillStyle = spec.color;
      c.textBaseline = 'middle';
      c.textAlign = spec.align;
      const lines = cellTextLines(spec, w, (s) => c.measureText(s).width);
      const lh = Math.max(10, spec.size * 1.25);
      let ty = y + h / 2 - ((lines.length - 1) * lh) / 2;
      const tx = spec.align === 'center' ? x + w / 2 : (spec.align === 'right' ? x + w - 5 : x + 5);
      for (const ln of lines) { c.fillText(ln, tx, ty); ty += lh; }
      c.restore();
    }
  }
  c.restore();
}

/** SVG renderer — same tableLayout()/cellPaintSpec() as renderCanvas(). */
export function renderSvg(sh, ctx = null, opts = {}) {
  if (!sh || sh.type !== 'table') return '';
  const opAttr = opts.opAttr || (num(sh.opacity, 1) < 0.999 ? ` opacity="${f(num(sh.opacity, 1))}"` : '');
  const tf = opts.tf !== undefined ? opts.tf : (ctx && ctx.transformAttr ? ctx.transformAttr(sh) : '');
  const filterAttr = opts.filterAttr || '';
  const parts = [`<g${opAttr}${tf}${filterAttr}>`];
  const mCtx = (typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null);
  for (const cell of tableLayout(sh)) {
    const spec = cellPaintSpec(sh, cell.r, cell.c, ctx);
    const x = f(cell.x), y = f(cell.y), w = f(cell.w), h = f(cell.h);
    const fill = spec.fill && spec.fill !== 'none' ? spec.fill : 'none';
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${esc(fill)}" stroke="none"/>`);
    if (spec.borderColor && spec.borderColor !== 'none') {
      const b = spec.borders;
      const sw = f(spec.borderWidth), col = esc(spec.borderColor), dash = spec.svgDash;
      const x2 = f(cell.x + cell.w), y2 = f(cell.y + cell.h);
      if (b[0]) parts.push(`<line x1="${x}" y1="${y}" x2="${x2}" y2="${y}" stroke="${col}" stroke-width="${sw}"${dash}/>`);
      if (b[1]) parts.push(`<line x1="${x2}" y1="${y}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="${sw}"${dash}/>`);
      if (b[2]) parts.push(`<line x1="${x2}" y1="${y2}" x2="${x}" y2="${y2}" stroke="${col}" stroke-width="${sw}"${dash}/>`);
      if (b[3]) parts.push(`<line x1="${x}" y1="${y2}" x2="${x}" y2="${y}" stroke="${col}" stroke-width="${sw}"${dash}/>`);
    }
    if (spec.text) {
      if (mCtx) mCtx.font = spec.fontCss;
      const lines = cellTextLines(spec, cell.w, (s) => (mCtx ? mCtx.measureText(s).width : s.length * spec.size * 0.6));
      const lh = Math.max(10, spec.size * 1.25);
      const anchor = spec.align === 'center' ? 'middle' : (spec.align === 'right' ? 'end' : 'start');
      const tx = spec.align === 'center' ? f(cell.x + cell.w / 2) : (spec.align === 'right' ? f(cell.x + cell.w - 5) : f(cell.x + 5));
      const startY = cell.y + cell.h / 2 - ((lines.length - 1) * lh) / 2;
      const weight = spec.bold ? '700' : '400';
      const style = spec.italic ? 'italic' : 'normal';
      const tspans = lines.map((ln, i) =>
        `<tspan x="${tx}" y="${f(startY + i * lh + spec.size * 0.35)}">${esc(ln)}</tspan>`).join('');
      parts.push(`<text fill="${esc(spec.color)}" font-family="${esc(spec.fontFamily)}" font-size="${f(spec.size)}" font-weight="${weight}" font-style="${style}" text-anchor="${anchor}" dominant-baseline="middle">${tspans}</text>`);
    }
  }
  parts.push('</g>');
  return parts.join('');
}

/* ------------------------------------------------------------------ atomic document ops */

/** Insert a new table shape; returns the shape or null on invalid options. */
export function insertTable(opts = {}, ctx = null) {
  if (!ctx) return null;
  const o = opts && typeof opts === 'object' ? opts : {};
  const rows = Math.round(num(o.rows, 3)), cols = Math.round(num(o.cols, 4));
  if (!Number.isFinite(rows) || !Number.isFinite(cols) || rows < 1 || rows > 50 || cols < 1 || cols > 50) {
    ctx.flash(ctx.t('cdr.table_invalid_rc'), true);
    return null;
  }
  const uFactor = ctx.unitFactor ? ctx.unitFactor() : 1;
  const u = o.unit || (ctx.docUnit || 'px');
  const factor = (ctx.unitToPx && ctx.unitToPx[u]) || uFactor;
  const width = clamp(Math.round(num(o.width, 0) * factor || cols * 80), 40, 6000);
  const height = clamp(Math.round(num(o.height, 0) * factor || rows * 50), 30, 6000);
  const colWidths = Array.from({ length: cols }, (_, c) =>
    clamp(num(o.colWidths && o.colWidths[c], 0) || width / cols, 4, 6000));
  const rowHeights = Array.from({ length: rows }, (_, r) =>
    clamp(num(o.rowHeights && o.rowHeights[r], 0) || height / rows, 4, 6000));
  const t = normalizeTable({
    rows, cols, colWidths, rowHeights,
    headerStyle: o.headerStyle || 'none',
    border: o.border || { color: '#334155', width: 1, style: 'solid' },
    fill: o.fill || '#ffffff',
    cells: Array.isArray(o.cells) ? o.cells : [],
  });
  const dims = ctx.dimensions;
  const x = o.x !== undefined ? num(o.x, 0) : Math.round((dims.W - t.width) / 2);
  const y = o.y !== undefined ? num(o.y, 0) : Math.round((dims.H - t.height) / 2);
  const before = ctx.snapshot();
  const sh = {
    type: 'table', name: o.name || `${ctx.t('cdr.table_object')} ${ctx.shapesRef.length + 1}`,
    x, y, w: t.width, h: t.height, layerId: ctx.activeLayerRef || 'l1',
    visible: true, locked: false, opacity: 1,
    table: t,
  };
  ctx.shapesRef.push(sh);
  ctx.selection = [sh];
  ctx.tableSelection = { r0: 0, c0: 0, r1: 0, c1: 0 };
  ctx.commitHistory(before);
  ctx.redraw();
  ctx.updatePanels();
  ctx.flash(ctx.t('cdr.table_inserted'));
  return sh;
}

function currentTable(ctx) {
  const sel = ctx.selection || [];
  let sh = sel.length === 1 ? sel[0] : (ctx.primary && ctx.primary());
  if (!sh || sh.type !== 'table') {
    // Fallback: after undo/redo selection is cleared; operate on the active page's table.
    sh = (ctx.shapesRef || []).find((s) => s && s.type === 'table' && s.visible !== false);
  }
  if (!sh || sh.type !== 'table') return null;
  sh.table = normalizeTable(sh.table);
  return sh;
}
function currentRange(ctx, sh) {
  const sel = ctx.tableSelection;
  if (sel && sel.r0 >= 0 && sel.c0 >= 0 && sel.r1 < sh.table.rows && sel.c1 < sh.table.cols) {
    return {
      r0: Math.min(sel.r0, sel.r1), r1: Math.max(sel.r0, sel.r1),
      c0: Math.min(sel.c0, sel.c1), c1: Math.max(sel.c0, sel.c1),
    };
  }
  return { r0: 0, c0: 0, r1: 0, c1: 0 };
}
function finish(ctx, before) {
  ctx.commitHistory(before);
  ctx.redraw();
  ctx.updatePanels();
}
function cellAt(t, r, c) { return t.cells[r * t.cols + c]; }

/** Public table operations (each is exactly one undo step). */
export const tableOps = {
  mergeCells(r0 = null, c0 = null, r1 = null, c1 = null, ctx = null) {
    ctx = ctx || (typeof window !== 'undefined' && window.__cdrTableCtx) || null;
    const sh = currentTable(ctx);
    if (!sh) { ctx.flash(ctx.t('cdr.table_select_first'), true); return false; }
    const t = sh.table, rng = currentRange(ctx, sh);
    const a = r0 === null ? rng.r0 : clamp(Math.round(num(r0, 0)), 0, t.rows - 1);
    const b = c0 === null ? rng.c0 : clamp(Math.round(num(c0, 0)), 0, t.cols - 1);
    const d = r1 === null ? rng.r1 : clamp(Math.round(num(r1, a)), 0, t.rows - 1);
    const e = c1 === null ? rng.c1 : clamp(Math.round(num(c1, b)), 0, t.cols - 1);
    const box = { r0: Math.min(a, d), c0: Math.min(b, e), r1: Math.max(a, d), c1: Math.max(b, e) };
    if (box.r0 === box.r1 && box.c0 === box.c1) { ctx.flash(ctx.t('cdr.table_merge_invalid'), true); return false; }
    for (const m of t.merges) if (rectsOverlap(m, box)) { ctx.flash(ctx.t('cdr.table_merge_overlap'), true); return false; }
    const before = ctx.snapshot();
    t.merges.push(box);
    ctx.tableSelection = { ...box };
    finish(ctx, before);
    return true;
  },
  splitCell(r = null, c = null, ctx = null) {
    ctx = ctx || (typeof window !== 'undefined' && window.__cdrTableCtx) || null;
    const sh = currentTable(ctx);
    if (!sh) { ctx.flash(ctx.t('cdr.table_select_first'), true); return false; }
    const t = sh.table, rng = currentRange(ctx, sh);
    const rr = r === null ? rng.r0 : clamp(Math.round(num(r, 0)), 0, t.rows - 1);
    const cc = c === null ? rng.c0 : clamp(Math.round(num(c, 0)), 0, t.cols - 1);
    const idx = t.merges.findIndex((m) => rr >= m.r0 && rr <= m.r1 && cc >= m.c0 && cc <= m.c1);
    if (idx < 0) { ctx.flash(ctx.t('cdr.table_split_invalid'), true); return false; }
    const before = ctx.snapshot();
    const [removed] = t.merges.splice(idx, 1);
    ctx.tableSelection = { r0: removed.r0, c0: removed.c0, r1: removed.r0, c1: removed.c0 };
    finish(ctx, before);
    return true;
  },
  insertRow(at = null, ctx = null) {
    ctx = ctx || (typeof window !== 'undefined' && window.__cdrTableCtx) || null;
    const sh = currentTable(ctx);
    if (!sh) { ctx.flash(ctx.t('cdr.table_select_first'), true); return false; }
    const t = sh.table;
    if (t.rows >= 50) { ctx.flash(ctx.t('cdr.table_limit'), true); return false; }
    const rng = currentRange(ctx, sh);
    const idx = clamp(at === null ? rng.r1 + 1 : Math.round(num(at, t.rows)), 0, t.rows);
    const before = ctx.snapshot();
    const template = idx > 0 ? t.cells.slice((idx - 1) * t.cols, idx * t.cols) : [];
    const fresh = Array.from({ length: t.cols }, (_, c) => {
      const src = template[c] || normalizeCell(null);
      return normalizeCell({ ...src, text: '' });
    });
    t.cells.splice(idx * t.cols, 0, ...fresh);
    t.rowHeights.splice(idx, 0, t.rowHeights[Math.max(0, idx - 1)] || 50);
    for (const m of t.merges) {
      if (m.r0 >= idx) { m.r0++; m.r1++; }
      else if (m.r1 >= idx) m.r1++;
    }
    t.rows++;
    sh.h = t.rowHeights.reduce((a, b) => a + b, 0);
    ctx.tableSelection = { r0: idx, c0: 0, r1: idx, c1: t.cols - 1 };
    finish(ctx, before);
    return true;
  },
  deleteRow(at = null, ctx = null) {
    ctx = ctx || (typeof window !== 'undefined' && window.__cdrTableCtx) || null;
    const sh = currentTable(ctx);
    if (!sh) { ctx.flash(ctx.t('cdr.table_select_first'), true); return false; }
    const t = sh.table;
    if (t.rows <= 1) { ctx.flash(ctx.t('cdr.table_limit'), true); return false; }
    const rng = currentRange(ctx, sh);
    const idx = clamp(at === null ? rng.r0 : Math.round(num(at, 0)), 0, t.rows - 1);
    const before = ctx.snapshot();
    t.cells.splice(idx * t.cols, t.cols);
    t.rowHeights.splice(idx, 1);
    t.merges = t.merges.filter((m) => !(m.r0 >= idx && m.r1 <= idx)).map((m) => {
      const n = { ...m };
      if (n.r0 > idx) n.r0--;
      if (n.r1 >= idx) n.r1--;
      return n;
    });
    t.rows--;
    sh.h = t.rowHeights.reduce((a, b) => a + b, 0);
    ctx.tableSelection = { r0: Math.min(idx, t.rows - 1), c0: 0, r1: Math.min(idx, t.rows - 1), c1: t.cols - 1 };
    finish(ctx, before);
    return true;
  },
  insertCol(at = null, ctx = null) {
    ctx = ctx || (typeof window !== 'undefined' && window.__cdrTableCtx) || null;
    const sh = currentTable(ctx);
    if (!sh) { ctx.flash(ctx.t('cdr.table_select_first'), true); return false; }
    const t = sh.table;
    if (t.cols >= 50) { ctx.flash(ctx.t('cdr.table_limit'), true); return false; }
    const rng = currentRange(ctx, sh);
    const idx = clamp(at === null ? rng.c1 + 1 : Math.round(num(at, t.cols)), 0, t.cols);
    const before = ctx.snapshot();
    const fresh = Array.from({ length: t.rows }, (_, r) => {
      const src = idx > 0 ? cellAt(t, r, idx - 1) : normalizeCell(null);
      return normalizeCell({ ...src, text: '' });
    });
    for (let r = 0; r < t.rows; r++) t.cells.splice(r * (t.cols + 1) + idx, 0, fresh[r]);
    t.colWidths.splice(idx, 0, t.colWidths[Math.max(0, idx - 1)] || 80);
    for (const m of t.merges) {
      if (m.c0 >= idx) { m.c0++; m.c1++; }
      else if (m.c1 >= idx) m.c1++;
    }
    t.cols++;
    sh.w = t.colWidths.reduce((a, b) => a + b, 0);
    ctx.tableSelection = { r0: 0, c0: idx, r1: t.rows - 1, c1: idx };
    finish(ctx, before);
    return true;
  },
  deleteCol(at = null, ctx = null) {
    ctx = ctx || (typeof window !== 'undefined' && window.__cdrTableCtx) || null;
    const sh = currentTable(ctx);
    if (!sh) { ctx.flash(ctx.t('cdr.table_select_first'), true); return false; }
    const t = sh.table;
    if (t.cols <= 1) { ctx.flash(ctx.t('cdr.table_limit'), true); return false; }
    const rng = currentRange(ctx, sh);
    const idx = clamp(at === null ? rng.c0 : Math.round(num(at, 0)), 0, t.cols - 1);
    const before = ctx.snapshot();
    for (let r = t.rows - 1; r >= 0; r--) t.cells.splice(r * t.cols + idx, 1);
    t.colWidths.splice(idx, 1);
    t.merges = t.merges.filter((m) => !(m.c0 >= idx && m.c1 <= idx)).map((m) => {
      const n = { ...m };
      if (n.c0 > idx) n.c0--;
      if (n.c1 >= idx) n.c1--;
      return n;
    });
    t.cols--;
    sh.w = t.colWidths.reduce((a, b) => a + b, 0);
    ctx.tableSelection = { r0: 0, c0: Math.min(idx, t.cols - 1), r1: t.rows - 1, c1: Math.min(idx, t.cols - 1) };
    finish(ctx, before);
    return true;
  },
  setCellText(r, c, text, ctx = null) {
    ctx = ctx || (typeof window !== 'undefined' && window.__cdrTableCtx) || null;
    const sh = currentTable(ctx);
    if (!sh) return false;
    const t = sh.table;
    const a = anchorOf(t, clamp(Math.round(num(r, 0)), 0, t.rows - 1), clamp(Math.round(num(c, 0)), 0, t.cols - 1));
    const val = String(text === undefined || text === null ? '' : text).slice(0, 2000);
    if (cellAt(t, a.r, a.c).text === val) return true;
    const before = ctx.snapshot();
    cellAt(t, a.r, a.c).text = val;
    finish(ctx, before);
    return true;
  },
  setCellStyle(r = null, c = null, patch = {}, ctx = null) {
    ctx = ctx || (typeof window !== 'undefined' && window.__cdrTableCtx) || null;
    // Tolerate tableOps.setCellStyle({fill:'#...'}) as a single-argument call.
    if (r && typeof r === 'object' && (c === null || c === undefined)) {
      ctx = (c && typeof c === 'object') ? c : ctx;
      patch = r; r = null; c = null;
    }
    if (c && typeof c === 'object' && (patch === null || patch === undefined)) {
      patch = c; c = null;
    }
    patch = patch || {};
    const sh = currentTable(ctx);
    if (!sh) { ctx.flash(ctx.t('cdr.table_select_first'), true); return false; }
    const t = sh.table, p = patch || {};
    const rng = r === null || c === null
      ? currentRange(ctx, sh)
      : { r0: clamp(Math.round(num(r, 0)), 0, t.rows - 1), r1: clamp(Math.round(num(r, 0)), 0, t.rows - 1),
          c0: clamp(Math.round(num(c, 0)), 0, t.cols - 1), c1: clamp(Math.round(num(c, 0)), 0, t.cols - 1) };
    const before = ctx.snapshot();
    for (let rr = rng.r0; rr <= rng.r1; rr++) {
      for (let cc = rng.c0; cc <= rng.c1; cc++) {
        const cell = cellAt(t, rr, cc);
        if (!cell) continue;
        if (p.fill !== undefined) cell.fill = p.fill === 'none' ? 'none' : hex(p.fill, cell.fill);
        if (p.borders !== undefined && Array.isArray(p.borders) && p.borders.length === 4) cell.borders = p.borders.map((v) => !!v);
        if (p.borderColor !== undefined) cell.borderColor = p.borderColor === 'none' ? 'none' : hex(p.borderColor, cell.borderColor);
        if (p.borderWidth !== undefined) cell.borderWidth = clamp(num(p.borderWidth, 1), 0.5, 8);
        if (p.borderStyle !== undefined) cell.borderStyle = String(p.borderStyle);
        if (p.style && typeof p.style === 'object') Object.assign(cell.style, p.style);
      }
    }
    if (p.headerStyle !== undefined && HEADER_PRESETS[p.headerStyle]) t.headerStyle = p.headerStyle;
    if (p.border && typeof p.border === 'object') Object.assign(t.border, p.border);
    if (p.fillAll !== undefined) t.fill = p.fillAll;
    finish(ctx, before);
    return true;
  },
};

/* ------------------------------------------------------------------ independent cell text session */

/** Double-click entry: uses #draw-text-editor with Enter=commit / Esc=cancel. */
export function beginCellEdit(ctx, p) {
  if (!ctx || !p) return false;
  const sh = ctx.topShapeAt(p);
  if (!sh || sh.type !== 'table') return false;
  const hit = hitTableCell(sh, p.x, p.y);
  if (!hit) return false;
  const a = anchorOf(normalizeTable(sh.table), hit.r, hit.c);
  const geom = cellGeometry(sh, a.r, a.c);
  const editor = ctx.qs('#draw-text-editor');
  if (!geom || !editor) return false;
  const sc = ctx.viewScaleRef || 0.6;
  const spec = cellPaintSpec(sh, a.r, a.c, ctx);
  ctx.selection = [sh];
  ctx.tableSelection = { r0: a.r, c0: a.c, r1: a.r, c1: a.c };
  ctx.editingTableCell = { shape: sh, r: a.r, c: a.c, before: ctx.snapshot() };
  editor.hidden = false;
  editor.value = String(spec.text || '');
  editor.style.left = (geom.x * sc + 2) + 'px';
  editor.style.top = (geom.y * sc + 2) + 'px';
  editor.style.width = Math.max(40, (geom.w * sc - 4)) + 'px';
  editor.style.height = Math.max(22, (geom.h * sc - 4)) + 'px';
  editor.style.font = spec.fontCss.replace(/(\d+(?:\.\d+)?)px/, (_, px) => (Number(px) * sc) + 'px');
  editor.style.lineHeight = '1.25';
  editor.style.textAlign = spec.align;
  editor.style.whiteSpace = 'pre-wrap';
  editor.style.color = spec.color;
  ctx.redraw();
  setTimeout(() => { editor.focus(); editor.select(); }, 0);
  return true;
}

/** Commit or cancel the active cell edit session (one undo step on commit). */
export function commitCellEdit(cancel = false, ctx = null) {
  if (!ctx) return false;
  const session = ctx.editingTableCell;
  if (!session) return false;
  const editor = ctx.qs('#draw-text-editor');
  ctx.editingTableCell = null;
  if (editor) editor.hidden = true;
  const val = cancel ? null : String((editor && editor.value) || '').replace(/\s+$/, '');
  if (!cancel && val !== null) {
    const before = session.before;
    const t = normalizeTable(session.shape.table);
    const cell = t.cells[session.r * t.cols + session.c];
    if (cell && cell.text !== val) {
      cell.text = val.slice(0, 2000);
      session.shape.table = t;
      ctx.commitHistory(before);
    }
  }
  ctx.redraw();
  ctx.updatePanels();
  return true;
}

/* ------------------------------------------------------------------ pointer interaction */

/** Returns true when the pointer event was consumed by the table tool. */
export function pointerDown(ctx, e, p) {
  if (!ctx || !p || ctx.editingTableCell) return false;
  if (ctx.tool !== 'table') return false;
  const sh = ctx.topShapeAt(p);
  if (sh && sh.type === 'table') {
    const hit = hitTableCell(sh, p.x, p.y);
    if (!hit) return false;
    ctx.selection = [sh];
    ctx.tableSelection = { r0: hit.r, c0: hit.c, r1: hit.r, c1: hit.c };
    ctx.setAction({ type: 'table-select', shape: sh, start: p });
    ctx.redraw();
    ctx.updatePanels();
    return true;
  }
  if (ctx.shapesRef && ctx.shapesRef.some((s) => s.type === 'table')) {
    openInsertTable(ctx);
    return true;
  }
  return false;
}
export function pointerMove(ctx, e, p) {
  if (!ctx || !p) return false;
  const a = ctx.actionRef;
  if (!a || a.type !== 'table-select') return false;
  const hit = hitTableCell(a.shape, p.x, p.y);
  if (hit) {
    const s = a.startCell || (hitTableCell(a.shape, a.start.x, a.start.y) || hit);
    a.startCell = s;
    ctx.tableSelection = {
      r0: Math.min(s.r, hit.r), c0: Math.min(s.c, hit.c),
      r1: Math.max(s.r, hit.r), c1: Math.max(s.c, hit.c),
    };
    ctx.redraw();
  }
  return true;
}
export function pointerUp(ctx, e) {
  if (!ctx) return false;
  const a = ctx.actionRef;
  if (!a || a.type !== 'table-select') return false;
  ctx.setAction(null);
  ctx.updatePanels();
  ctx.redraw();
  return true;
}

/** Begin editing the anchor cell of the current table cell selection (menu entry). */
export function editSelectedCell(ctx = null) {
  if (!ctx) return false;
  const sh = currentTable(ctx);
  if (!sh) { ctx.flash(ctx.t('cdr.table_select_first'), true); return false; }
  const rng = currentRange(ctx, sh);
  const a = anchorOf(sh.table, rng.r0, rng.c0);
  const geom = cellGeometry(sh, a.r, a.c);
  if (!geom) return false;
  return beginCellEdit(ctx, { x: geom.x + geom.w / 2, y: geom.y + geom.h / 2 });
}

/** Table properties dialog: header style + border color/width. */
let propsEl = null;
export function closeTableProps() {
  if (propsEl && propsEl.parentNode) propsEl.parentNode.removeChild(propsEl);
  propsEl = null;
}
export function openTableProps(ctx = null) {
  // Menu tableOps.tableProps() is called with no args from chrome.js; fall back to mount ctx.
  ctx = ctx || (typeof window !== 'undefined' && window.__cdrTableCtx) || null;
  if (!ctx) return null;
  const sh = currentTable(ctx);
  if (!sh) { ctx.flash(ctx.t('cdr.table_select_first'), true); return null; }
  closeTableProps();
  const h = ctx.h, t = ctx.t;
  const tdata = sh.table;
  const hdr = h('select', { id: 'v61-tp-header', class: 'draw-sel' },
    h('option', { value: 'none' }, t('cdr.table_header_none')),
    h('option', { value: 'light' }, t('cdr.table_header_light')),
    h('option', { value: 'dark' }, t('cdr.table_header_dark')),
    h('option', { value: 'accent' }, t('cdr.table_header_accent')));
  hdr.value = tdata.headerStyle;
  const col = h('input', { type: 'color', id: 'v61-tp-border-color', class: 'draw-color', value: tdata.border.color === 'none' ? '#334155' : tdata.border.color });
  const bw = h('input', { type: 'number', id: 'v61-tp-border-width', class: 'draw-num', min: '0.5', max: '8', step: '0.5', value: String(tdata.border.width) });
  const ok = h('button', { class: 'dbtn dbtn--sm dbtn--primary', id: 'v61-tp-ok', type: 'button' }, t('cdr.ok'));
  const cancel = h('button', { class: 'dbtn dbtn--sm', id: 'v61-tp-cancel', type: 'button' }, t('cdr.cancel'));
  cancel.addEventListener('click', closeTableProps);
  ok.addEventListener('click', () => {
    tableOps.setCellStyle(null, null, {
      headerStyle: hdr.value,
      border: { color: col.value, width: clamp(num(bw.value, 1), 0.5, 8) },
    }, ctx);
    closeTableProps();
  });
  // V6.2 D3: 12 table style presets + clear + cross-page flow controls.
  const presets = Array.isArray(ctx.tableStylePresets) ? ctx.tableStylePresets : [];
  const grid = h('div', { class: 'v62-tbl-style-grid', id: 'v62-tbl-style-grid' });
  for (const p of presets) {
    const sw = h('span', { class: 'v62-tbl-style-swatch' });
    sw.style.background = p.cellBg || '#ffffff';
    sw.style.borderColor = p.borderColor || '#334155';
    const top = h('span', { class: 'v62-tbl-style-head' });
    top.style.background = p.headerBg || '#e2e8f0';
    top.style.color = p.headerFg || '#0f172a';
    top.textContent = 'Aa';
    sw.appendChild(top);
    const btn = h('button', {
      class: `v62-tbl-style-btn ${Number(sh.styleId) === p.id ? 'is-on' : ''}`,
      type: 'button', dataset: { styleId: String(p.id) },
      title: p.name || (p.nameKey ? t(p.nameKey) : ''),
    }, sw, h('span', {}, p.name || (p.nameKey ? t(p.nameKey) : '')));
    btn.addEventListener('click', () => {
      if (ctx.setTableStyle) ctx.setTableStyle(p.id);
      grid.querySelectorAll('.v62-tbl-style-btn').forEach((b) => b.classList.toggle('is-on', b === btn));
    });
    grid.appendChild(btn);
  }
  const clearBtn = h('button', { class: 'dbtn dbtn--sm', id: 'v62-tbl-style-clear', type: 'button' }, t('cdr.tbl_style_clear'));
  clearBtn.addEventListener('click', () => {
    if (ctx.setTableStyle) ctx.setTableStyle(null);
    grid.querySelectorAll('.v62-tbl-style-btn').forEach((b) => b.classList.remove('is-on'));
  });
  const flowOn = h('input', { type: 'checkbox', id: 'v62-tbl-flow-on' });
  flowOn.checked = !!(sh.flow && sh.flow.enabled);
  const flowPage = h('input', { type: 'number', id: 'v62-tbl-flow-page', class: 'draw-num', min: '0',
    max: String(Math.max(0, (ctx.pagesRef || []).length - 1)), step: '1', value: String(sh.flow && sh.flow.startPage || 0) });
  flowPage.disabled = !flowOn.checked;
  flowOn.addEventListener('change', () => {
    flowPage.disabled = !flowOn.checked;
    if (ctx.setTableFlow) ctx.setTableFlow(flowOn.checked, Number(flowPage.value) || 0);
    closeTableProps();
  });
  const flowApply = h('button', { class: 'dbtn dbtn--sm', id: 'v62-tbl-flow-reflow', type: 'button' }, t('cdr.tbl_flow_reflow'));
  flowApply.addEventListener('click', () => {
    if (ctx.setTableFlow) ctx.setTableFlow(flowOn.checked, Number(flowPage.value) || 0);
    closeTableProps();
  });
  propsEl = h('div', { class: 'v61-tbl-backdrop v62-table-props', id: 'v61-table-props' },
    h('div', { class: 'v61-tbl-modal v62-tbl-modal', role: 'dialog', 'aria-label': t('cdr.table_props_title') },
      h('div', { class: 'v61-tbl-head' }, h('b', {}, t('cdr.table_props_title')),
        h('button', { class: 'dbtn dbtn--sm', type: 'button', onclick: closeTableProps }, '×')),
      h('div', { class: 'v61-tbl-grid' },
        h('label', { class: 'v61-tbl-field' }, h('span', {}, t('cdr.table_header')), hdr),
        h('label', { class: 'v61-tbl-field' }, h('span', {}, t('cdr.table_border_color')), col),
        h('label', { class: 'v61-tbl-field' }, h('span', {}, t('cdr.table_border_width')), bw)),
      h('div', { class: 'v62-tbl-section' },
        h('div', { class: 'v62-tbl-section-head' },
          h('span', {}, t('cdr.tbl_style_title')), clearBtn),
        grid),
      h('div', { class: 'v62-tbl-flow' },
        h('label', { class: 'draw-check' }, flowOn, h('span', {}, t('cdr.tbl_flow_enable'))),
        h('span', {}, t('cdr.tbl_flow_page')), flowPage, flowApply),
      h('div', { class: 'v61-tbl-foot' }, cancel, ok)));
  (ctx.qs('#v50-float-host') || document.body).appendChild(propsEl);
  return propsEl;
}

tableOps.editSelectedCell = editSelectedCell;
tableOps.tableProps = openTableProps;

/* ------------------------------------------------------------------ insert-table dialog */

let dialogEl = null;
export function closeInsertTable() {
  if (dialogEl && dialogEl.parentNode) dialogEl.parentNode.removeChild(dialogEl);
  dialogEl = null;
}
/** CorelDRAW-style insert table modal; validates rows/cols 1..50, W/H in px/mm/in, 4 header styles. */
export function openInsertTable(ctx = null) {
  closeInsertTable();
  const make = ctx && ctx.h;
  if (!make) return null;
  const q = ctx.qs;
  const unit = ctx.docUnit || 'px';
  const factor = (ctx.unitToPx && ctx.unitToPx[unit]) || 1;
  const wDef = Math.round(320 / factor * 10) / 10;
  const hDef = Math.round(180 / factor * 10) / 10;
  const field = (label, input) => make('label', { class: 'v61-tbl-field' }, make('span', {}, label), input);
  const rowsIn = make('input', { type: 'number', id: 'v61-tbl-rows', class: 'draw-num', min: '1', max: '50', step: '1', value: '3' });
  const colsIn = make('input', { type: 'number', id: 'v61-tbl-cols', class: 'draw-num', min: '1', max: '50', step: '1', value: '4' });
  const wIn = make('input', { type: 'number', id: 'v61-tbl-width', class: 'draw-num', min: '1', step: 'any', value: String(wDef) });
  const hIn = make('input', { type: 'number', id: 'v61-tbl-height', class: 'draw-num', min: '1', step: 'any', value: String(hDef) });
  const unitSel = make('select', { id: 'v61-tbl-unit', class: 'draw-sel' },
    make('option', { value: 'px' }, 'px'), make('option', { value: 'mm' }, 'mm'), make('option', { value: 'in' }, 'in'));
  unitSel.value = unit;
  const headerSel = make('select', { id: 'v61-tbl-header', class: 'draw-sel' },
    make('option', { value: 'none' }, ctx.t('cdr.table_header_none')),
    make('option', { value: 'light' }, ctx.t('cdr.table_header_light')),
    make('option', { value: 'dark' }, ctx.t('cdr.table_header_dark')),
    make('option', { value: 'accent' }, ctx.t('cdr.table_header_accent')));
  const unitSync = () => {
    const f = (ctx.unitToPx && ctx.unitToPx[unitSel.value]) || 1;
    wIn.value = String(Math.round(320 / f * 10) / 10);
    hIn.value = String(Math.round(180 / f * 10) / 10);
  };
  unitSel.addEventListener('change', unitSync);
  const ok = make('button', { class: 'dbtn dbtn--sm dbtn--primary', id: 'v61-tbl-ok', type: 'button' }, ctx.t('cdr.ok'));
  const cancel = make('button', { class: 'dbtn dbtn--sm', id: 'v61-tbl-cancel', type: 'button' }, ctx.t('cdr.cancel'));
  cancel.addEventListener('click', () => closeInsertTable());
  ok.addEventListener('click', () => {
    const res = insertTable({
      rows: Number(rowsIn.value), cols: Number(colsIn.value),
      width: Number(wIn.value), height: Number(hIn.value),
      unit: unitSel.value, headerStyle: headerSel.value,
    }, ctx);
    if (res) { closeInsertTable(); ctx.setTool('select'); }
  });
  const panel = make('div', { class: 'v61-tbl-modal', role: 'dialog', 'aria-label': ctx.t('cdr.table_insert_title') },
    make('div', { class: 'v61-tbl-head' },
      make('b', {}, ctx.t('cdr.table_insert_title')),
      make('button', { class: 'dbtn dbtn--sm', id: 'v61-tbl-close', type: 'button', title: ctx.t('cdr.cancel') }, '×')),
    make('div', { class: 'v61-tbl-grid' },
      field(ctx.t('cdr.table_rows'), rowsIn), field(ctx.t('cdr.table_cols'), colsIn),
      field(ctx.t('cdr.table_width'), wIn), field(ctx.t('cdr.table_height'), hIn),
      field(ctx.t('cdr.table_unit'), unitSel), field(ctx.t('cdr.table_header'), headerSel)),
    make('div', { class: 'v61-tbl-foot' }, cancel, ok));
  panel.querySelector('#v61-tbl-close').addEventListener('click', () => closeInsertTable());
  dialogEl = make('div', { class: 'v61-tbl-backdrop', id: 'v61-insert-table' }, panel);
  dialogEl.addEventListener('click', (e) => { if (e.target === dialogEl) closeInsertTable(); });
  (q('#v50-float-host') || document.body).appendChild(dialogEl);
  setTimeout(() => { try { rowsIn.focus(); rowsIn.select(); } catch { /* ignore */ } }, 0);
  return dialogEl;
}

/* ------------------------------------------------------------------ mount */

export function mount(ctx) {
  if (!ctx) return;
  window.__cdrTableCtx = ctx;
  const editor = ctx.qs('#draw-text-editor');
  if (editor) {
    editor.addEventListener('keydown', (e) => {
      if (!ctx.editingTableCell) return;
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitCellEdit(false, ctx); }
      else if (e.key === 'Escape') { e.preventDefault(); commitCellEdit(true, ctx); }
    });
    editor.addEventListener('blur', () => { if (ctx.editingTableCell) commitCellEdit(false, ctx); });
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (dialogEl || propsEl)) {
      closeInsertTable(); closeTableProps(); e.stopPropagation();
    }
  });
}

export { HEADER_PRESETS };
