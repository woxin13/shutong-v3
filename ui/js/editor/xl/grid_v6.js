// V6.0 Excel grid rendering extras: E4 show-formulas, E7 sparklines, E8 text layout, E9 font.
// Pure DOM helpers driven entirely by ctx data; never imports editor.js.

import { h } from '../../dom.js';
import { parseCellRef, expandRef } from '../gridkit.js';
import { hiddenSet } from './geom.js';

export const SAFE_FONTS = ['等线', '微软雅黑', '宋体', '黑体', 'Consolas'];

/** Parse a single-row or single-column sparkline range into 1-based bounds. */
export function parseSparkRange(range = '') {
  const txt = String(range || '').trim();
  const hit = /^([A-Za-z$0-9]+):([A-Za-z$0-9]+)$/.exec(txt);
  if (!hit) return null;
  const a = parseCellRef(hit[1]);
  const b = parseCellRef(hit[2]);
  if (!a || !b) return null;
  return { r0: Math.min(a.r0, b.r0), c0: Math.min(a.c0, b.c0), r1: Math.max(a.r0, b.r0), c1: Math.max(a.c0, b.c0) };
}

/** Extract numeric evaluated values from the sheet's current display rows for a sparkline range. */
export function sparkValues(rowsData = [], range = '') {
  const b = parseSparkRange(range);
  if (!b) return [];
  const out = [];
  for (let r = b.r0; r <= b.r1; r++) {
    for (let c = b.c0; c <= b.c1; c++) {
      const row = rowsData[r - 1];
      const raw = row && row.cells ? row.cells[c - 1] : '';
      const v = Number(String(raw ?? '').replace(/,/g, ''));
      out.push(Number.isFinite(v) ? v : 0);
    }
  }
  return out;
}

/** V6.2 E2: single source for cell text rotation / vertical writing mode. */
export function cellTextStyle(st = {}) {
  const vertical = !!st.vertical_text;
  let rotation = Math.trunc(Number(st.text_rotation) || 0);
  if (!Number.isFinite(rotation)) rotation = 0;
  if (rotation !== -45) rotation = Math.max(0, Math.min(180, rotation));
  return { rotation: vertical ? 0 : rotation, vertical };
}

/** V6.2 E3: single-source inline SVG sparkline (line | column | winloss | stacked). */
export function sparkSvg(sp, values = []) {
  if (!sp) return null;
  const vals = values.length ? values.slice(0, 64) : [0, 0];
  const color = /^#[0-9a-fA-F]{6}$/.test(sp.color || '') ? sp.color : '#107C41';
  const kind = ['line', 'column', 'winloss', 'stacked'].includes(sp.kind) ? sp.kind : 'line';
  const showAxes = !!sp.show_axes;
  const highLow = !!(sp.high_low || sp.markers);
  const series = kind === 'stacked'
    ? vals.reduce((acc, v) => { acc.push((acc.length ? acc[acc.length - 1] : 0) + v); return acc; }, [])
    : vals.slice();
  const min = Math.min(...series, 0);
  const max = Math.max(...series, (kind === 'line' || kind === 'column') ? 1 : 0) || 1;
  const span = max - min || 1;
  const W = 100, H = 24, pad = showAxes ? 4 : 2;
  const yOf = (v) => H - pad - ((v - min) / span) * (H - pad * 2);
  const xOf = (i) => pad + (vals.length > 1 ? (i / (vals.length - 1)) * (W - pad * 2) : (W - pad * 2) / 2);
  const bxOf = (i) => pad + ((i + 0.5) / vals.length) * (W - pad * 2);
  const svg = h('svg', {
    class: 'xl-spark', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none',
    'aria-hidden': 'true', style: 'pointer-events:none',
    dataset: { spark: String(sp.id || ''), kind, ...(showAxes ? { axes: '1' } : {}), ...(highLow ? { highlow: '1' } : {}) },
  });
  if (kind === 'line') {
    const points = vals.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
    svg.appendChild(h('polyline', { points, fill: 'none', stroke: color, 'stroke-width': '1.6', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  } else {
    const bw = Math.max(1.5, (W - pad * 2) / vals.length - 1);
    const base = yOf(0);
    vals.forEach((v, i) => {
      const top = yOf(series[i]);
      const from = kind === 'stacked' ? yOf(i ? series[i - 1] : 0) : base;
      const y = Math.min(top, from);
      const hh = Math.max(1, Math.abs(top - from));
      const neg = kind === 'winloss' ? v < 0 : series[i] < 0;
      svg.appendChild(h('rect', {
        x: String(Math.max(pad, bxOf(i) - bw / 2)), y: String(y.toFixed(1)),
        width: String(bw.toFixed(1)), height: String(hh.toFixed(1)),
        fill: neg ? '#C83E3E' : color, opacity: '0.88',
      }));
    });
  }
  if (showAxes) {
    svg.appendChild(h('line', { x1: String(pad), y1: String(H - pad), x2: String(W - pad), y2: String(H - pad), stroke: '#9CA3AF', 'stroke-width': '0.8' }));
    svg.appendChild(h('line', { x1: String(pad), y1: String(pad), x2: String(pad), y2: String(H - pad), stroke: '#9CA3AF', 'stroke-width': '0.8' }));
  }
  if (highLow && vals.length) {
    let hi = 0, lo = 0;
    vals.forEach((v, i) => { if (v > vals[hi]) hi = i; if (v < vals[lo]) lo = i; });
    for (const idx of new Set([hi, lo])) {
      const cx = kind === 'line' ? xOf(idx) : bxOf(idx);
      svg.appendChild(h('circle', {
        cx: String(cx.toFixed(1)), cy: String(yOf(series[idx]).toFixed(1)),
        r: '2.2', fill: idx === hi ? color : '#C83E3E', stroke: '#FFFFFF', 'stroke-width': '0.7',
      }));
    }
  }
  return svg;
}

/**
 * Apply all V6.0 extras to an already constructed `.eg-cell` element.
 * `opts`: { r, c, display, raw, style, showFormulas, sparklines, rowsData }
 * Returns true when a sparkline was appended (callers may need to skip other trailing overlays).
 */
export function applyCellExtras(cellEl, opts = {}) {
  if (!cellEl) return false;
  const st = opts.style || {};
  const txt = opts.display;
  const raw = opts.raw;
  const span = cellEl.querySelector('.eg-txt');
  if (span && opts.showFormulas && typeof raw === 'string' && raw.startsWith('=')) {
    span.textContent = raw;
  }
  if (st.wrap) {
    cellEl.dataset.wrap = '1';
    cellEl.style.whiteSpace = 'normal';
  }
  if (st.underline) cellEl.dataset.underline = '1';
  const valign = ['top', 'middle', 'bottom'].includes(st.valign) ? st.valign : '';
  if (valign) cellEl.dataset.valign = valign;
  const indent = Math.max(0, Math.min(5, Number(st.indent) || 0));
  if (indent > 0) {
    cellEl.dataset.indent = String(indent);
    cellEl.style.setProperty('--xl-indent', String(indent));
  }
  const font = SAFE_FONTS.includes(st.font) ? st.font : '';
  if (font) cellEl.style.fontFamily = `"${font}","Segoe UI","Microsoft YaHei",sans-serif`;
  const fs = Number(st.font_size) || 0;
  if (fs >= 8 && fs <= 36) cellEl.style.fontSize = (fs * 1.333).toFixed(1) + 'px';

  const { rotation, vertical } = cellTextStyle(st);
  if (vertical) {
    cellEl.dataset.vertical = '1';
    delete cellEl.dataset.rotation;
    cellEl.style.removeProperty('--xl-rotation');
  } else if (rotation) {
    cellEl.dataset.rotation = String(rotation);
    delete cellEl.dataset.vertical;
    cellEl.style.setProperty('--xl-rotation', rotation + 'deg');
  } else {
    delete cellEl.dataset.rotation;
    delete cellEl.dataset.vertical;
    cellEl.style.removeProperty('--xl-rotation');
  }

  const sparks = Array.isArray(opts.sparklines) ? opts.sparklines : [];
  const sp = sparks.find((s) => Number(s.r) === Number(opts.r) && Number(s.c) === Number(opts.c));
  if (sp) {
    cellEl.appendChild(sparkSvg(sp, sparkValues(opts.rowsData || [], sp.range)));
    return true;
  }
  return false;
}

/** Iterate 1-based row numbers that are neither filtered out nor hidden. */
export function* visibleRows(filterState, hidden, total) {
  const hs = hiddenSet(hidden);
  for (let r = 1; r <= Math.max(0, Number(total) || 0); r++) {
    if (hs.has(r)) continue;
    if (filterState && typeof filterState.isVisible === 'function' && !filterState.isVisible(r)) continue;
    yield r;
  }
}

/** Compute dynamic wrap-aware row height (0 when hidden, explicit height wins). */
export function rowHeightForRow(r, opts = {}) {
  const hs = hiddenSet(opts.hidden);
  if (hs.has(r)) return 0;
  const explicit = Number(opts.explicitHeight) > 0 ? Number(opts.explicitHeight) : 0;
  if (!opts.styles || !opts.rowsData) return explicit || Number(opts.baseH) || 30;
  const row = opts.rowsData[r - 1];
  if (!row) return explicit || Number(opts.baseH) || 30;
  let maxH = explicit || Number(opts.baseH) || 30;
  const widths = opts.widths || [];
  const colW = widths.length ? widths : [96];
  if (explicit) return explicit;
  for (let c = 1; c <= (row.cells ? row.cells.length : 0); c++) {
    const st = (row.styles || [])[c - 1] || {};
    if (!st.wrap) continue;
    const w = Number(colW[c - 1]) || colW[0] || 96;
    const fs = Number(st.font_size) || 13;
    const s = opts.showFormulas && typeof row.raws?.[c - 1] === 'string' && row.raws[c - 1].startsWith('=')
      ? row.raws[c - 1] : String(row.cells[c - 1] ?? '');
    const lines = s.split(/\r?\n/);
    const perLine = Math.max(4, Math.floor((w - 12) / (fs * 0.62)));
    let count = 0;
    for (const ln of lines) count += Math.max(1, Math.ceil(ln.length / perLine));
    const h = Math.max(30, Math.min(6, count) * 18 + 6);
    if (h > maxH) maxH = h;
  }
  return maxH;
}

export { expandRef };
