// Canvas chart engine: high-DPI, animated entrance, hover tooltip data, SVG export via a recording context.

import { palette } from './palettes.js';

/* ------------------------------------------------------------------ theme */
export function getTheme() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n, fb) => (cs.getPropertyValue(n) || fb).trim() || fb;
  return {
    text1: v('--text-1', '#E8EEF9'), text2: v('--text-2', '#A3B3C9'), text3: v('--text-3', '#6F8199'),
    grid: v('--chart-grid', 'rgba(148,163,184,.10)'), axis: v('--chart-axis', 'rgba(148,163,184,.24)'),
    elev: v('--bg-elev-1', '#101A2E'), canvas: v('--bg-canvas', '#070C16'),
    teal: v('--accent-teal', '#2DD4BF'), indigo: v('--accent-indigo', '#6366F1'), sky: v('--accent-sky', '#38BDF8'),
    warning: v('--warning', '#FBBF24'), danger: v('--danger', '#FB7185'), success: v('--success', '#34D399'),
    isPaper: document.documentElement.getAttribute('data-theme') === 'paper',
    font: '"Microsoft YaHei UI","Segoe UI",system-ui,sans-serif',
    mono: '"Cascadia Mono",Consolas,monospace',
  };
}

/* ------------------------------------------------------------------ helpers */
function niceNum(range, round) {
  if (!(range > 0)) return 1;
  const exp = Math.floor(Math.log10(range));
  const f = range / Math.pow(10, exp);
  let nf;
  if (round) nf = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
  else nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * Math.pow(10, exp);
}
function niceTicks(min, max, n = 6) {
  if (!isFinite(min) || !isFinite(max)) return [0, 1];
  if (max <= min) max = min + 1;
  const range = niceNum(max - min, false);
  const step = niceNum(range / Math.max(1, n - 1), true);
  const start = Math.ceil(min / step - 1e-9) * step;
  const out = [];
  for (let v = start; v <= max + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  if (out.length < 2) out.push(max);
  return out;
}
function fmtTick(v) {
  if (!isFinite(v)) return '';
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 1e6 || a < 1e-3) return v.toExponential(1);
  if (a >= 1000) return (v / 1000).toFixed(a >= 10000 ? 1 : 2) + 'k';
  if (Number.isInteger(v)) return String(v);
  return String(Number(v.toPrecision(4)));
}
export function fmtValue(v) {
  if (v === null || v === undefined || !isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 1e7 || a < 1e-4) return v.toExponential(3);
  if (a >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (a >= 10) return v.toFixed(2);
  if (a >= 1) return v.toFixed(3);
  return v.toFixed(4);
}
function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
function hexToRgb(c) {
  if (!c) return [128, 140, 160];
  if (c[0] === '#') { let h = c.slice(1); if (h.length === 3) h = h.split('').map((x) => x + x).join(''); const n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (m) { const a = m[1].split(',').map(Number); return [a[0] || 0, a[1] || 0, a[2] || 0]; }
  return [128, 140, 160];
}
function rgba(c, a) { const [r, g, b] = hexToRgb(c); return `rgba(${r},${g},${b},${a})`; }
function mixHex(a, b, t) { const A = hexToRgb(a), B = hexToRgb(b); const k = Math.max(0, Math.min(1, t)); return `rgb(${Math.round(A[0] + (B[0] - A[0]) * k)},${Math.round(A[1] + (B[1] - A[1]) * k)},${Math.round(A[2] + (B[2] - A[2]) * k)})`; }

/* ------------------------------------------------------------------ SvgCtx (recording context) */
class SvgCtx {
  constructor(w, h) {
    this.w = w; this.h = h; this.parts = []; this.path = [];
    this.state = { fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, font: '12px sans-serif', textAlign: 'left', textBaseline: 'alphabetic', globalAlpha: 1, tx: 0, ty: 0, rot: 0 };
    this.stack = []; this.dash = []; this.fontSize = 12; this.family = 'Microsoft YaHei UI'; this.weight = 400; this.italic = false;
  }
  get fillStyle() { return this.state.fillStyle; } set fillStyle(v) { this.state.fillStyle = v; }
  get strokeStyle() { return this.state.strokeStyle; } set strokeStyle(v) { this.state.strokeStyle = v; }
  get lineWidth() { return this.state.lineWidth; } set lineWidth(v) { this.state.lineWidth = v; }
  get globalAlpha() { return this.state.globalAlpha; } set globalAlpha(v) { this.state.globalAlpha = v; }
  get textAlign() { return this.state.textAlign; } set textAlign(v) { this.state.textAlign = v; }
  get textBaseline() { return this.state.textBaseline; } set textBaseline(v) { this.state.textBaseline = v; }
  set font(v) {
    this.state.font = v;
    const m = /([\d.]+)px/.exec(v); this.fontSize = m ? parseFloat(m[1]) : 12;
    const fm = /px\s+(.+)$/.exec(v);
    this.family = fm ? fm[1].replace(/["']/g, '').split(',')[0].trim() : 'Microsoft YaHei UI';
    const wm = /\b(900|800|700|600|500)\b/.exec(v);
    this.weight = wm ? parseInt(wm[1], 10) : 400;
    this.italic = /\bitalic\b/i.test(v);
  }
  get font() { return this.state.font; }
  setLineDash(d) { this.dash = d || []; }
  translate(x, y) { this.state.tx = (this.state.tx || 0) + x; this.state.ty = (this.state.ty || 0) + y; }
  rotate(a) { this.state.rot = (this.state.rot || 0) + a; }
  save() { this.stack.push({ ...this.state, dash: this.dash.slice() }); }
  restore() { const s = this.stack.pop(); if (s) { const d = s.dash; delete s.dash; this.state = s; this.dash = d; } }
  beginPath() { this.path = []; }
  moveTo(x, y) { this.path.push([x + (this.state.tx || 0), y + (this.state.ty || 0), 0]); }
  lineTo(x, y) { this.path.push([x + (this.state.tx || 0), y + (this.state.ty || 0), 1]); }
  closePath() { this.path.push([0, 0, 2]); }
  rect(x, y, w, h) { this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath(); }
  circle(x, y, r) {
    const a = this.state.globalAlpha;
    this.parts.push(`<circle cx="${(x + (this.state.tx || 0)).toFixed(2)}" cy="${(y + (this.state.ty || 0)).toFixed(2)}" r="${r.toFixed(2)}" fill="${this.state.fillStyle}" fill-opacity="${a}"/>`);
  }
  _d() {
    let d = '';
    for (const [x, y, t] of this.path) {
      d += t === 0 ? `M${x.toFixed(1)} ${y.toFixed(1)}` : t === 1 ? `L${x.toFixed(1)} ${y.toFixed(1)}` : 'Z';
    }
    return d;
  }
  fill() {
    const d = this._d();
    if (!d) return;
    this.parts.push(`<path d="${d}" fill="${this.state.fillStyle}" fill-opacity="${this.state.globalAlpha}"/>`);
  }
  stroke() {
    const d = this._d();
    if (!d) return;
    const dash = this.dash && this.dash.length ? ` stroke-dasharray="${this.dash.join(' ')}"` : '';
    this.parts.push(`<path d="${d}" fill="none" stroke="${this.state.strokeStyle}" stroke-width="${this.state.lineWidth}" stroke-opacity="${this.state.globalAlpha}" stroke-linejoin="round" stroke-linecap="round"${dash}/>`);
  }
  fillRect(x, y, w, h) {
    if (w <= 0 || h <= 0) return;
    const tx = (this.state.tx || 0), ty = (this.state.ty || 0);
    this.parts.push(`<rect x="${(x + tx).toFixed(1)}" y="${(y + ty).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${this.state.fillStyle}" fill-opacity="${this.state.globalAlpha}"/>`);
  }
  fillText(text, x, y) {
    const st = this.state;
    const px = x + (st.tx || 0), py = y + (st.ty || 0);
    const anchor = st.textAlign === 'center' ? 'middle' : st.textAlign === 'right' ? 'end' : 'start';
    const base = st.textBaseline === 'middle' ? 'central' : st.textBaseline === 'top' ? 'hanging' : st.textBaseline === 'bottom' ? 'text-after-edge' : 'auto';
    const fam = /mono|Consolas/i.test(this.state.font) ? 'Consolas,monospace' : (this.family || 'Microsoft YaHei UI');
    const esc = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const rot = st.rot ? ` transform="rotate(${(st.rot * 180 / Math.PI).toFixed(2)} ${px.toFixed(1)} ${py.toFixed(1)})"` : '';
    const it = this.italic ? ' font-style="italic"' : '';
    this.parts.push(`<text x="${px.toFixed(1)}" y="${py.toFixed(1)}" fill="${st.fillStyle}" fill-opacity="${st.globalAlpha}" font-size="${this.fontSize}" font-family="${fam}, &quot;Microsoft YaHei UI&quot;, sans-serif" font-weight="${this.weight}"${it} text-anchor="${anchor}" dominant-baseline="${base}"${rot}>${esc}</text>`);
  }
  measureText(text) { return { width: String(text).length * this.fontSize * 0.58 }; }
  finish() {
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}">\n<rect width="${this.w}" height="${this.h}" fill="${this.bg || 'none'}"/>\n${this.parts.join('\n')}\n</svg>`;
  }
}

/* ------------------------------------------------------------------ canvas painter wrapper */
function canvasPainter(ctx) {
  ctx.circle = (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2); ctx.fill(); };
  return ctx;
}

/* ------------------------------------------------------------------ chart drawing */
function seriesColor(opt, i) { const p = opt.colors || []; return p[i % Math.max(1, p.length)] || '#2DD4BF'; }
function visibleSeries(data, opt) { return (data.series || []).filter((s, i) => !(opt.hidden && opt.hidden.has(i))); }

function collectRange(data) {
  let min = Infinity, max = -Infinity;
  const eat = (v) => { if (isFinite(v)) { if (v < min) min = v; if (v > max) max = v; } };
  for (const s of (data.series || [])) {
    if (s.kind === 'pie' || s.kind === 'radar' || s.kind === 'waterfall' || s.kind === 'funnel' || s.kind === 'treemap' || s.kind === 'gauge') continue;
    if (s.axis === 'right') continue;
    if (s.kind === 'scatter' || s.kind === 'bubble') {
      const ex = s.extra || {};
      if (ex.lo) for (const v of ex.lo) eat(v);
      continue;
    }
    if (s.kind === 'box') {
      const five = (s.extra && s.extra.five) || [];
      for (const f of five) { eat(f.min); eat(f.max); for (const o of (f.outliers || [])) eat(o); }
      continue;
    }
    for (const v of (s.values || [])) eat(v);
    const ex = s.extra || {};
    if (ex.lo) for (const v of ex.lo) eat(v);
    if (ex.hi) for (const v of ex.hi) eat(v);
    if (ex.kde && ex.kde.y) for (const v of ex.kde.y) eat(v);
  }
  if (min === Infinity) { min = 0; max = 1; }
  if (max === min) { max = min + 1; }
  return [min, max];
}

const PAD = { l: 58, r: 20, t: 22, b: 46 };

/**
 * Draw the chart onto a canvas-like context.
 * @param {object} p painter (Canvas2D or SvgCtx)
 * @param {number} W css width
 * @param {number} H css height
 * @param {object} data ChartData
 * @param {object} opt {colors, hidden:Set, title, subtitle, showGrid}
 * @param {number} prog animation progress 0..1
 * @param {object|null} hover {x, y} in css pixels
 */
function resolveFam(opt, baseTh) {
  const f = opt && opt.fontFamily;
  if (!f || f === 'sans') return baseTh.font;
  if (f === 'serif') return '"Times New Roman","SimSun","Songti SC",serif';
  if (f === 'mono') return baseTh.mono || '"Cascadia Mono",Consolas,monospace';
  return f;
}

function drawChartBody(p, W, H, data, opt, prog = 1, hover = null) {
  const baseTh = opt.theme || getTheme();
  const fam = resolveFam(opt, baseTh);
  const custom = opt.customTheme || {};
  const th = { ...baseTh, font: fam };
  for (const k of ['bg', 'text1', 'text2', 'text3', 'grid', 'axis']) if (typeof custom[k] === 'string' && custom[k]) th[k] = custom[k];
  const fontScale = opt.fontScale || 1;
  const tickScale = opt.tickScale || 1;
  const axisW = opt.axisWidth || 1;
  const gridW = opt.gridWidth || 1;
  const zeroLine = opt.zeroLine !== false;
  const showGrid = opt.showGrid !== false;
  const gridOpacity = opt.gridOpacity === undefined ? 1 : opt.gridOpacity;
  const gridDash = opt.gridStyle === 'dashed' ? [5, 4] : opt.gridStyle === 'dotted' ? [2, 4] : [];
  const lineW = opt.lineWidth || 2.2;
  const showPoints = opt.showPoints !== false;
  const lineDash = opt.lineDash === 'dashed' ? [8, 5] : opt.lineDash === 'dotted' ? [2, 4] : opt.lineDash === 'dashdot' ? [8, 4, 2, 4] : [];
  const markerShape = opt.markerShape || 'circle';
  const markerSize = opt.markerSize || 2.4;
  const barRadius = opt.barRadius || 0;
  const barGapPct = opt.barGap === undefined ? 22 : Math.max(0, Math.min(80, opt.barGap));
  const barAlpha = opt.barOpacity === undefined ? 0.9 : opt.barOpacity;
  const smoothLines = !!opt.smooth;
  const areaAlpha = opt.areaOpacity === undefined ? 0.16 : opt.areaOpacity;
  const showLabels = !!opt.dataLabels;
  const labelSize = opt.dataLabelSize || 10;
  const labelDecimals = opt.dataLabelDecimals === undefined ? 2 : opt.dataLabelDecimals;
  const axisTitleX = opt.axisTitleX || '';
  const axisTitleY = opt.axisTitleY || '';
  const tickCount = Math.max(2, Math.min(10, opt.tickCount || 6));
  const barColor0 = (opt.colors && opt.colors[0]) || '#2DD4BF';
  const fmtDataLabel = (v) => {
    if (!Number.isFinite(v)) return '';
    const a = Math.abs(v);
    if (a >= 1e6 || (a > 0 && a < 1e-3)) return v.toExponential(1);
    return (+v.toFixed(labelDecimals)).toLocaleString('en-US', { maximumFractionDigits: labelDecimals });
  };
  const fillBarRect = (x, y, w, h, color, alpha) => {
    if (!(w > 0) || !(h > 0)) return;
    p.save(); p.fillStyle = color; p.globalAlpha = alpha === undefined ? barAlpha : alpha;
    if (barRadius > 0) {
      const r = Math.min(barRadius, w / 2, h / 2);
      const k = 2;
      p.beginPath();
      p.moveTo(x + r, y);
      p.lineTo(x + w - r, y);
      for (let j = 1; j <= k; j++) { const a = -Math.PI / 2 + (Math.PI / 2) * (j / k); p.lineTo(x + w - r + Math.cos(a) * r, y + r + Math.sin(a) * r); }
      p.lineTo(x + w, y + h - r);
      for (let j = 1; j <= k; j++) { const a = (Math.PI / 2) * (j / k); p.lineTo(x + w - r + Math.cos(a) * r, y + h - r + Math.sin(a) * r); }
      p.lineTo(x + r, y + h);
      for (let j = 1; j <= k; j++) { const a = Math.PI / 2 + (Math.PI / 2) * (j / k); p.lineTo(x + r + Math.cos(a) * r, y + h - r + Math.sin(a) * r); }
      p.lineTo(x, y + r);
      for (let j = 1; j <= k; j++) { const a = Math.PI + (Math.PI / 2) * (j / k); p.lineTo(x + r + Math.cos(a) * r, y + r + Math.sin(a) * r); }
      p.closePath(); p.fill();
    } else {
      p.fillRect(x, y, w, h);
    }
    p.restore();
  };
  const markerPoint = (x, y, r, color) => {
    if (markerShape === 'none') return;
    p.save(); p.fillStyle = color;
    if (markerShape === 'square') p.fillRect(x - r, y - r, 2 * r, 2 * r);
    else if (markerShape === 'diamond') { p.beginPath(); p.moveTo(x, y - r * 1.35); p.lineTo(x + r * 1.35, y); p.lineTo(x, y + r * 1.35); p.lineTo(x - r * 1.35, y); p.closePath(); p.fill(); }
    else if (markerShape === 'triangle') { p.beginPath(); p.moveTo(x, y - r * 1.35); p.lineTo(x + r * 1.25, y + r); p.lineTo(x - r * 1.25, y + r); p.closePath(); p.fill(); }
    else p.circle(x, y, r);
    p.restore();
  };
  if (!opt._wrapperSkipClear) { p.clearRect ? p.clearRect(0, 0, W, H) : null; }
  if (!data) return null;
  const bgFill = opt.bgColor || custom.bg || '';
  if (bgFill && !opt._wrapperSkipClear) { p.save(); p.fillStyle = bgFill; p.fillRect(0, 0, W, H); p.restore(); }
  const kind = data.kind || data.type;
  const layout = { kind, W, H };
  const labels = {};
  layout.labels = labels;
  const LO = opt.labelOffsets || {};
  const refW = opt._refW || W, refH = opt._refH || H;
  const offPx = (key) => { const o = LO[key] || {}; return [(Number(o.dx) || 0) * refW, (Number(o.dy) || 0) * refH]; };
  const boxAdd = (key, x, y, w, h) => {
    const r = { x, y, w: Math.max(1, w), h: Math.max(1, h) };
    const cur = labels[key];
    if (!cur) { labels[key] = r; return; }
    const x0 = Math.min(cur.x, r.x), y0 = Math.min(cur.y, r.y);
    const x1 = Math.max(cur.x + cur.w, r.x + r.w), y1 = Math.max(cur.y + cur.h, r.y + r.h);
    labels[key] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  const font = (px, weight = 400, mono = false) => `${weight} ${(px * fontScale).toFixed(2)}px ${mono ? th.mono : th.font}`;
  const drawTitle = () => {};
  const visible = visibleSeries(data, opt);
  const drawDataLabel = (x, y, v, color, align) => {
    if (!showLabels || !Number.isFinite(v)) return;
    const [ox, oy] = offPx('dataLabels');
    const txt = fmtDataLabel(v);
    p.save(); p.font = font(labelSize * tickScale, 600); p.fillStyle = color || th.text2; p.textAlign = align || 'center'; p.textBaseline = 'bottom';
    p.fillText(txt, x + ox, y + oy);
    const mw = p.measureText(txt).width;
    const tx = align === 'left' ? x + ox : align === 'right' ? x + ox - mw : x + ox - mw / 2;
    boxAdd('dataLabels', tx - 3, y + oy - labelSize * tickScale - 3, mw + 6, labelSize * tickScale + 5);
    p.restore();
  };

  const drawRefs = (xScale, yScale, plot) => {
    for (const r of (data.refs || [])) {
      if (!isFinite(r.value)) continue;
      if (Math.abs(r.value) <= 1 && yScale && !r.forceY) {
        // value refs (rho/target) are handled by caller
      }
      if (xScale) {
        const x = xScale(r.value);
        if (x < plot.x0 - 1 || x > plot.x1 + 1) continue;
        p.save(); p.strokeStyle = r.kind === 'threshold' ? th.warning : r.kind === 'target' ? th.warning : r.kind === 'mean' ? th.indigo : th.danger;
        p.lineWidth = 1.2; p.setLineDash([4, 4]);
        p.beginPath(); p.moveTo(x, plot.y0); p.lineTo(x, plot.y1); p.stroke(); p.restore();
        p.save(); p.font = font(10.5, 600); p.fillStyle = p.strokeStyle; p.textAlign = x > plot.x1 - 90 ? 'right' : 'left'; p.textBaseline = 'top';
        p.fillText(r.label || r.kind, x + (x > plot.x1 - 90 ? -4 : 4), plot.y0 + 2); p.restore();
      }
    }
  };

  /* ---------------- cartesian-style charts ---------------- */
  const cartesian = ['histogram', 'bar', 'barh', 'stacked', 'line', 'area', 'step', 'combo', 'scatter', 'bubble', 'waterfall', 'tornado', 'fan', 'convergence', 'box', 'cdf', 'lollipop', 'pareto', 'qq', 'pp', 'roc', 'residual', 'density'];
  if (cartesian.includes(kind)) {
    const plot = { x0: PAD.l, y0: PAD.t, x1: W - PAD.r, y1: H - PAD.b };
    // ---- y range
    let [yMin, yMax] = collectRange(data);
    if (kind === 'residual') { yMin = Math.min(0, yMin); yMax = Math.max(0, yMax); }
    if (kind === 'pp' || kind === 'roc') { yMin = 0; yMax = 1; }
    if (kind === 'density') { yMin = Math.min(0, yMin); }
    if (kind === 'convergence') {
      const rel = (visible[1] && visible[1].values) || [];
      const left = (visible[0] && visible[0].values) || [];
      const lm = Math.max(...left, 0), rm = Math.max(...rel, 0);
      yMin = 0; yMax = lm || 1;
      layout.maxRight = rm || 1;
    }
    if (kind === 'fan' || kind === 'convergence' || kind === 'cdf' || kind === 'box') { if (yMin > 0 && yMin < (yMax - yMin) * 2) yMin = 0; }
    if (kind === 'histogram' || kind === 'stacked' || kind === 'bar' || kind === 'pareto' || kind === 'combo' || kind === 'waterfall') yMin = Math.min(0, yMin);
    if (kind === 'waterfall' || kind === 'tornado') { const s0 = visible[0]; if (s0) { let run = 0, lo = 0, hi = 0, ti = s0.extra && s0.extra.total_index; (s0.values || []).forEach((v, i) => { if (i === ti) return; run += v; lo = Math.min(lo, run); hi = Math.max(hi, run); }); if (ti !== null && ti !== undefined) { const tv = (s0.values || [])[ti] || 0; lo = Math.min(lo, tv, 0); hi = Math.max(hi, tv); } yMin = Math.min(0, lo); yMax = Math.max(hi, 1e-9); } }
    const pad = (yMax - yMin) * 0.08 || 1;
    const yTicks = niceTicks(yMin, yMax, kind === 'box' ? 6 : Math.max(3, tickCount));
    let y0 = yMin, y1 = yMax;
    if (yTicks.length) { y0 = Math.min(yMin, yTicks[0]); y1 = Math.max(yMax, yTicks[yTicks.length - 1]); }
    if (kind === 'bar' || kind === 'pareto' || kind === 'histogram' || kind === 'combo' || kind === 'stacked' || kind === 'waterfall' || kind === 'tornado' || kind === 'line' || kind === 'area' || kind === 'step' || kind === 'fan' || kind === 'convergence' || kind === 'cdf' || kind === 'qq') y0 = kind === 'qq' ? y0 : Math.min(0, y0);
    const yScale = (v) => plot.y1 - ((v - y0) / (y1 - y0 || 1)) * (plot.y1 - plot.y0);
    layout.yScale = yScale;

    // ---- x domain
    const cats = data.categories || null;
    const isBarh = kind === 'barh' || kind === 'lollipop';
    const s0v = visible[0];
    const hasXvals = !!(s0v && s0v.extra && (s0v.extra.x || s0v.extra.xvals));
    const isCat = !!cats && !isBarh && !['histogram', 'fan', 'convergence', 'cdf', 'scatter', 'bubble', 'qq'].includes(kind) && !hasXvals;
    let n = 0;
    if (isCat || isBarh) n = cats.length;
    else if (kind === 'histogram') n = (s0v && s0v.values.length) || 0;
    else {
      const xs = s0v && s0v.extra && (s0v.extra.x || s0v.extra.xvals);
      n = Math.max(xs ? xs.length : 0, s0v ? (s0v.values || []).length : 0);
    }
    let xMin = 0, xMax = 1;
    let band = 0;
    if (kind === 'histogram') { xMin = data.x.min !== null && data.x.min !== undefined ? data.x.min : 0; xMax = data.x.max !== null && data.x.max !== undefined ? data.x.max : n; }
    else if (isBarh) {
      const vv = ((s0v && s0v.values) || []).filter(isFinite);
      xMin = Math.min(0, ...vv, 0); xMax = Math.max(1e-9, ...vv, 0);
      band = 0; // vertical band computed below
    } else if (!isCat) {
      const xs = s0v && s0v.extra && (s0v.extra.x || s0v.extra.xvals);
      if (xs && xs.length) { xMin = Math.min(...xs); xMax = Math.max(...xs); }
      else if (kind === 'pp' || kind === 'roc') { xMin = 0; xMax = 1; }
      else if (kind === 'residual') { const vv = ((s0v && s0v.values) || []).filter(isFinite); xMin = Math.min(...vv); xMax = Math.max(...vv); }
      else if (kind === 'scatter' || kind === 'bubble' || kind === 'qq') { const vv = ((s0v && s0v.values) || []).filter(isFinite); xMin = Math.min(...vv, kind === 'qq' ? Math.min(...vv) : 0); xMax = Math.max(...vv, kind === 'qq' ? Math.max(...vv) : 1); }
      else if (kind === 'cdf' && data.x.min !== null && data.x.min !== undefined) { xMin = data.x.min; xMax = data.x.max; }
      else { xMin = 0; xMax = Math.max(1, (s0v ? (s0v.values || []).length : 1) - 1); }
    }
    const z = opt.zoom || 1;
    if (z !== 1 && !isCat && !isBarh && kind !== 'histogram' && xMax > xMin) { const c = (xMin + xMax) / 2, half = (xMax - xMin) / 2 / z; xMin = c - half; xMax = c + half; }
    if (isCat) band = (plot.x1 - plot.x0) / Math.max(1, n);
    if (isBarh) band = (plot.y1 - plot.y0) / Math.max(1, n);
    const xScale = isCat ? (v) => plot.x0 + band * (v + 0.5) : (v) => plot.x0 + ((v - xMin) / (xMax - xMin || 1)) * (plot.x1 - plot.x0);
    layout.xScale = xScale; layout.band = band; layout.isCat = isCat; layout.isBarh = isBarh; layout.plot = plot;

    // ---- grid + y axis
    const drawVGrid = (x) => {
      if (!(showGrid && opt.gridX)) return;
      p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = 1; p.setLineDash(gridDash);
      p.beginPath(); p.moveTo(x, plot.y0); p.lineTo(x, plot.y1); p.stroke(); p.restore();
    };
    p.save();
    p.font = font(11 * tickScale, 400, true); p.textAlign = 'right'; p.textBaseline = 'middle';
    const [ytx, yty] = offPx('yTicks');
    for (const tv of yTicks) {
      if (tv < y0 - 1e-9 || tv > y1 + 1e-9) continue;
      const y = yScale(tv);
      if (showGrid) { p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = 1; p.setLineDash(gridDash); p.beginPath(); p.moveTo(plot.x0, y + 0.5); p.lineTo(plot.x1, y + 0.5); p.stroke(); p.restore(); }
      const _yt = fmtTick(tv);
      p.fillStyle = th.text3; p.fillText(_yt, plot.x0 - 8 + ytx, y + yty);
      const _ymw = p.measureText(_yt).width;
      boxAdd('yTicks', plot.x0 - 8 + ytx - _ymw - 4, y + yty - 8, _ymw + 8, 16);
    }
    p.strokeStyle = th.axis; p.lineWidth = 1;
    p.beginPath(); p.moveTo(plot.x0 + 0.5, plot.y0); p.lineTo(plot.x0 + 0.5, plot.y1 + 0.5); p.lineTo(plot.x1, plot.y1 + 0.5); p.stroke();
    p.restore();

    // ---- x ticks / category labels (draggable group + optional rotation)
    const [xtx, xty] = offPx('xTicks');
    const xRot = ((Number(opt.xTickRotate) || 0) * Math.PI) / 180;
    const drawXT = (text, x, y, align) => {
      const txt = String(text);
      p.save(); p.font = font(11 * tickScale); p.fillStyle = th.text3;
      if (xRot) {
        p.translate(x + xtx, y + xty); p.rotate(xRot);
        p.textAlign = 'right'; p.textBaseline = 'middle'; p.fillText(txt, 0, 0);
        const mw = p.measureText(txt).width;
        boxAdd('xTicks', x + xtx - mw - 2, y + 8 + xty - mw * 0.5 - 2, mw + 4, mw + 4);
      } else {
        p.textAlign = align || 'center'; p.textBaseline = 'top'; p.fillText(txt, x + xtx, y + xty);
        const mw = p.measureText(txt).width;
        const bx = align === 'right' ? x + xtx - mw : align === 'left' ? x + xtx : x + xtx - mw / 2;
        boxAdd('xTicks', bx - 4, y + xty - 2, mw + 8, 16);
      }
      p.restore();
    };
    if (isBarh) {
      const step = Math.max(1, Math.ceil(cats.length / Math.max(1, Math.floor((plot.y1 - plot.y0) / 24))));
      for (let i = 0; i < cats.length; i += step) {
        const label = String(cats[i]);
        drawXT(label.length > 8 ? label.slice(0, 7) + '…' : label, plot.x0 - 8, plot.y0 + band * (i + 0.5), 'right');
      }
      for (const tv of niceTicks(xMin, xMax, tickCount)) {
        const x = xScale(tv);
        if (x < plot.x0 - 1 || x > plot.x1 + 1) continue;
        drawXT(fmtTick(tv), x, plot.y1 + 8, 'center');
      }
    } else if (isCat) {
      const maxLabels = Math.floor((plot.x1 - plot.x0) / 46);
      const step = Math.max(1, Math.ceil(cats.length / Math.max(1, maxLabels)));
      for (let i = 0; i < cats.length; i += step) {
        const cx = plot.x0 + band * (i + 0.5);
        drawVGrid(cx);
        const label = String(cats[i]);
        const short = label.length > 8 ? label.slice(0, 7) + '…' : label;
        p.save(); p.font = font(11 * tickScale);
        const mw = p.measureText(short).width; p.restore();
        const lx = xRot ? cx : Math.min(Math.max(cx, plot.x0 + mw / 2), plot.x1 - mw / 2);
        drawXT(short, lx, plot.y1 + 8, 'center');
      }
    } else {
      for (const tv of niceTicks(xMin, xMax, tickCount)) {
        const x = xScale(tv);
        if (x < plot.x0 - 1 || x > plot.x1 + 1) continue;
        drawVGrid(x);
        drawXT(fmtTick(tv), x, plot.y1 + 8, 'center');
      }
    }
    const axX = axisTitleX || (data.x && data.x.label) || '';
    const axY = axisTitleY || (data.y && data.y.label) || '';
    if (axX || axY) {
      const axPx = (opt.axisSize || 11) * tickScale;
      const [axx, axy] = offPx('axisX');
      const [ayx, ayy] = offPx('axisY');
      p.save(); p.font = font(axPx, 500); p.fillStyle = th.text2;
      if (axX) {
        p.textAlign = 'center'; p.textBaseline = 'bottom';
        const tx = (plot.x0 + plot.x1) / 2 + axx, ty = H - 8 + axy;
        p.fillText(axX, tx, ty);
        const mw = p.measureText(axX).width;
        boxAdd('axisX', tx - mw / 2 - 4, ty - axPx - 2, mw + 8, axPx + 6);
      }
      if (axY) {
        p.textAlign = 'left'; p.textBaseline = 'bottom';
        const tx = plot.x0 + ayx, ty = plot.y0 - 8 + ayy;
        p.fillText(axY, tx, ty);
        const mw = p.measureText(axY).width;
        boxAdd('axisY', tx - 4, ty - axPx - 2, mw + 8, axPx + 6);
      }
      p.restore();
    }

    // ---- marks
    const clipPlot = () => { p.save(); p.beginPath(); p.rect(plot.x0, plot.y0, plot.x1 - plot.x0, plot.y1 - plot.y0); p.clip && p.clip(); };
    if (kind === 'histogram') {
      const s0 = visible[0];
      if (s0) {
        const bw = (plot.x1 - plot.x0) / Math.max(1, s0.values.length);
        const yZero = yScale(0);
        for (let i = 0; i < s0.values.length; i++) {
          const v = s0.values[i];
          const hgt = ((yZero - yScale(v)) * prog);
          if (hgt <= 0) continue;
          const barW = Math.max(1, bw * (1 - barGapPct / 100));
          fillBarRect(plot.x0 + i * bw + (bw - barW) / 2 + 1, yZero - hgt, Math.max(1, barW - 1), hgt, barColor0, 0.9);
          if (showLabels && bw > 14) drawDataLabel(plot.x0 + i * bw + bw / 2, yZero - hgt - 3, v, th.text2);
        }
        const ex = s0.extra || {};
        if (ex.kde && ex.kde.x && ex.kde.y) {
          p.save(); p.strokeStyle = seriesColor(opt, 1); p.lineWidth = lineW; p.beginPath();
          ex.kde.x.forEach((x, i) => { const px = xScale(x), py = yScale(ex.kde.y[i] * prog); if (i === 0) p.moveTo(px, py); else p.lineTo(px, py); });
          p.stroke(); p.restore();
        }
      }
      drawRefs(xScale, null, plot);
    } else if (kind === 'bar' || kind === 'barh' || kind === 'lollipop' || kind === 'pareto') {
      const s0 = visible[0];
      if (s0) {
        const gap = Math.min(band * 0.85, band * (barGapPct / 100));
        for (let i = 0; i < s0.values.length; i++) {
          const v = s0.values[i];
          const yZero = yScale(0);
          if (kind === 'bar' || kind === 'pareto') {
            const cx = plot.x0 + band * (i + 0.5);
            const bw = Math.max(2, band - gap);
            const yv = yScale(v);
            const top = Math.min(yv, yZero), hgt = Math.abs(yZero - yv) * prog;
            const bcol = kind === 'pareto' ? seriesColor(opt, 0) : seriesColor(opt, opt.singleColor ? 0 : i);
            fillBarRect(cx - bw / 2, v >= 0 ? yZero - hgt : yZero, bw, hgt, bcol, barAlpha);
            if (showLabels && band > 30) drawDataLabel(cx, (v >= 0 ? yZero - hgt : yZero + hgt) - 3, v, th.text2);
          } else if (kind === 'lollipop') {
            const cy = plot.y0 + band * (i + 0.5);
            const xv = xScale(v);
            const xZero = plot.x0;
            p.save(); p.strokeStyle = seriesColor(opt, 0); p.lineWidth = Math.max(1.5, lineW * 0.7); p.globalAlpha = 0.75;
            p.beginPath(); p.moveTo(xZero, cy); p.lineTo(xZero + (xv - xZero) * prog, cy); p.stroke();
            p.fillStyle = seriesColor(opt, 0); p.globalAlpha = 0.95; p.circle(xZero + (xv - xZero) * prog, cy, 4.2); p.restore();
          } else {
            const rowH = band;
            const cy = plot.y0 + rowH * (i + 0.5);
            const bh = Math.max(2, rowH - gap);
            const xv = xScale(v);
            const xZero = plot.x0;
            const wdt = Math.abs(xv - xZero) * prog;
            fillBarRect(v >= 0 ? xZero : xZero - wdt, cy - bh / 2, wdt, bh, seriesColor(opt, opt.singleColor ? 0 : i), barAlpha);
            if (showLabels) drawDataLabel(v >= 0 ? xZero + wdt + 4 : xZero - wdt - 4, cy + 3, v, th.text2, v >= 0 ? 'left' : 'right');
          }
        }
        if (kind === 'pareto' && visible[1]) {
          const s1 = visible[1];
          const rs = (v) => plot.y1 - (v / 100) * (plot.y1 - plot.y0) * 0.92;
          p.save();
          p.strokeStyle = seriesColor(opt, 1); p.lineWidth = lineW; p.beginPath();
          const m = Math.max(1, Math.floor(s1.values.length * prog));
          for (let i = 0; i < m; i++) { const px = plot.x0 + band * (i + 0.5), py = rs(s1.values[i]); if (i === 0) p.moveTo(px, py); else p.lineTo(px, py); }
          p.stroke();
          for (let i = 0; i < m; i++) { p.fillStyle = seriesColor(opt, 1); p.circle(plot.x0 + band * (i + 0.5), rs(s1.values[i]), 3.0); }
          p.restore();
          p.save(); p.font = font(10, 500, true); p.fillStyle = seriesColor(opt, 1); p.textAlign = 'left'; p.textBaseline = 'middle';
          for (const tv of [0, 25, 50, 75, 100]) p.fillText(tv + '%', plot.x1 + 4, rs(tv));
          p.restore();
        }
      }
    } else if (kind === 'stacked') {
      const sums = new Array(n).fill(0);
      const yZero = yScale(0);
      visible.forEach((s, si) => {
        for (let i = 0; i < n; i++) {
          const v = s.values[i] || 0;
          const prev = sums[i];
          const yv0 = yScale(prev), yv1 = yScale(prev + v);
          const top = Math.min(yv0, yv1);
          const hgt = Math.abs(yv1 - yv0) * prog;
          const bw = Math.max(2, band * 0.62);
          fillBarRect(plot.x0 + band * (i + 0.5) - bw / 2, v >= 0 ? yv0 - hgt : yv0, bw, hgt, seriesColor(opt, si), barAlpha);
          if (showLabels && si === visible.length - 1) drawDataLabel(plot.x0 + band * (i + 0.5), (v >= 0 ? yv0 - hgt : yv0 + hgt) - 3, prev + v, th.text2);
          sums[i] = prev + v;
        }
      });
      void yZero;
    } else if (kind === 'line' || kind === 'area' || kind === 'step' || kind === 'fan' || kind === 'cdf' || kind === 'density') {
      const drawLine = (xs, ys, color, width, fill, alpha, step = false) => {
        if (!ys || !ys.length) return;
        const m = Math.max(1, Math.floor(ys.length * prog));
        p.save(); p.strokeStyle = color; p.lineWidth = width; p.globalAlpha = alpha === undefined ? 1 : alpha;
        if (fill) {
          p.beginPath(); p.moveTo(xScale(xs[0]), yScale(kind === 'fan' ? ys[0] : 0));
          for (let i = 0; i < m; i++) p.lineTo(xScale(xs[i]), yScale(ys[i]));
          p.lineTo(xScale(xs[m - 1]), yScale(kind === 'fan' ? ys[m - 1] : 0)); p.closePath();
          p.globalAlpha = areaAlpha; p.fillStyle = color; p.fill();
          p.globalAlpha = alpha === undefined ? 1 : alpha;
        }
        p.setLineDash(lineDash);
        p.beginPath();
        let prevY = 0;
        if (smoothLines && !step && m > 2) {
          // smooth cubic interpolation sampled as short polylines (SVG/Canvas compatible)
          const pts = [];
          for (let i = 0; i < m; i++) pts.push([xScale(xs[i]), yScale(ys[i])]);
          p.moveTo(pts[0][0], pts[0][1]);
          for (let i = 0; i < m - 1; i++) {
            const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
            for (let j = 1; j <= 6; j++) {
              const t = j / 6, t2 = t * t, t3 = t2 * t;
              const xx = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
              const yy = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
              if (yy >= plot.y0 - 2 && yy <= plot.y1 + 2) p.lineTo(xx, Math.max(plot.y0, Math.min(plot.y1, yy)));
            }
          }
        } else {
          for (let i = 0; i < m; i++) {
            const px = xScale(xs[i]), py = yScale(ys[i]);
            if (i === 0) p.moveTo(px, py);
            else { if (step) p.lineTo(px, prevY); p.lineTo(px, py); }
            prevY = py;
          }
        }
        p.stroke();
        p.setLineDash([]);
        if (showPoints && m <= 220) {
          for (let i = 0; i < m; i++) markerPoint(xScale(xs[i]), yScale(ys[i]), markerSize, color);
        }
        if (showLabels && m <= 80) {
          for (let i = 0; i < m; i++) drawDataLabel(xScale(xs[i]), yScale(ys[i]) - 6, ys[i], color);
        }
        p.restore();
      };
      if (kind === 'fan') {
        const s0 = visible[0];
        if (s0) {
          const xs = (s0.extra && s0.extra.x) || s0.values.map((_, i) => i);
          const lo = (s0.extra && s0.extra.lo) || [], hi = (s0.extra && s0.extra.hi) || [];
          if (lo.length && hi.length) {
            p.save(); p.beginPath();
            xs.forEach((x, i) => { const px = xScale(x), py = yScale(hi[i]); if (i === 0) p.moveTo(px, py); else p.lineTo(px, py); });
            for (let i = xs.length - 1; i >= 0; i--) p.lineTo(xScale(xs[i]), yScale(lo[i]));
            p.closePath(); p.globalAlpha = 0.18; p.fillStyle = seriesColor(opt, 0); p.fill(); p.restore();
          }
          drawLine(xs, s0.values, seriesColor(opt, 0), lineW, false, 1);
        }
      } else if (kind === 'cdf') {
        const s0 = visible[0];
        if (s0) {
          const xs = (s0.extra && s0.extra.xvals) || s0.values.map((_, i) => i);
          drawLine(xs, s0.values, seriesColor(opt, 0), lineW + 0.2, false, 1);
        }
      } else {
        visible.forEach((s, si) => {
          const xs = (s.extra && s.extra.xvals) || s.values.map((_, i) => i);
          drawLine(xs, s.values, seriesColor(opt, si), lineW, kind === 'area' || kind === 'density' || !!(s.extra && s.extra.fill), 1, kind === 'step' || s.kind === 'step');
        });
      }
      drawRefs(kind === 'cdf' ? null : xScale, null, plot);
    } else if (kind === 'combo') {
      const s0 = visible[0], s1 = visible[1];
      const yZero = yScale(0);
      if (s0) {
        const bw = Math.max(2, band * 0.5);
        for (let i = 0; i < s0.values.length; i++) {
          const yv = yScale(s0.values[i]);
          const hgt = Math.abs(yZero - yv) * prog;
          fillBarRect(plot.x0 + band * (i + 0.5) - bw / 2, yv >= yZero ? yZero - hgt : yZero, bw, hgt, seriesColor(opt, 0), barAlpha);
          if (showLabels) drawDataLabel(plot.x0 + band * (i + 0.5), (yv >= yZero ? yZero - hgt : yZero + hgt) - 3, s0.values[i], th.text2);
        }
      }
      if (s1) {
        const rmax = layout.maxRight || Math.max(1, ...s1.values);
        const rs = (v) => plot.y1 - (v / (rmax || 1)) * (plot.y1 - plot.y0) * 0.92;
        p.save(); p.strokeStyle = seriesColor(opt, 1); p.lineWidth = lineW; p.beginPath();
        const m = Math.max(1, Math.floor(s1.values.length * prog));
        for (let i = 0; i < m; i++) { const px = plot.x0 + band * (i + 0.5), py = rs(s1.values[i]); if (i === 0) p.moveTo(px, py); else p.lineTo(px, py); }
        p.stroke();
        for (let i = 0; i < m; i++) { p.fillStyle = seriesColor(opt, 1); p.circle(plot.x0 + band * (i + 0.5), rs(s1.values[i]), 3.2); }
        p.restore();
      }
    } else if (kind === 'scatter' || kind === 'bubble' || kind === 'qq' || kind === 'pp' || kind === 'roc' || kind === 'residual') {
      const s0 = visible[0];
      if (s0) {
        const ys = (s0.extra && s0.extra.lo) || [];
        const sz = (s0.extra && s0.extra.size) || [];
        let smin = Infinity, smax = -Infinity;
        for (const v of sz) { if (isFinite(v)) { smin = Math.min(smin, v); smax = Math.max(smax, v); } }
        const ysc = (v) => yScale(v);
        if (kind === 'scatter' || kind === 'qq' || kind === 'pp' || kind === 'roc' || kind === 'residual') {
          p.save(); p.fillStyle = seriesColor(opt, 0); p.globalAlpha = kind === 'qq' || kind === 'pp' || kind === 'roc' || kind === 'residual' ? 0.9 : 0.55;
          const step = Math.max(1, Math.floor(s0.values.length / 1200));
          for (let i = 0; i < s0.values.length; i += step) {
            if (!isFinite(s0.values[i]) || !isFinite(ys[i])) continue;
            p.circle(xScale(s0.values[i]), ysc(ys[i]), 2.6);
          }
          p.restore();
        } else {
          p.save(); p.fillStyle = seriesColor(opt, 0); p.globalAlpha = 0.45;
          const rng = (smax - smin) || 1;
          for (let i = 0; i < s0.values.length; i++) {
            const r = 3 + 11 * ((sz[i] - smin) / rng);
            p.circle(xScale(s0.values[i]), ysc(ys[i]), Math.max(1.5, r));
          }
          p.restore();
        }
        if (kind === 'qq' && s0.extra && s0.extra.line) {
          const ln = s0.extra.line;
          const xs = s0.values;
          const x0 = Math.min(...xs), x1 = Math.max(...xs);
          p.save(); p.strokeStyle = seriesColor(opt, 1); p.lineWidth = 1.6; p.setLineDash([6, 4]); p.beginPath();
          p.moveTo(xScale(x0), ysc(ln.slope * x0 + ln.intercept)); p.lineTo(xScale(x1), ysc(ln.slope * x1 + ln.intercept)); p.stroke(); p.restore();
        }
        if (kind === 'pp' || kind === 'roc') {
          p.save(); p.strokeStyle = th.text3; p.globalAlpha = 0.55; p.lineWidth = Math.max(1, axisW); p.setLineDash([6, 4]); p.beginPath();
          p.moveTo(xScale(0), ysc(0)); p.lineTo(xScale(1), ysc(1)); p.stroke(); p.restore();
        }
        if (kind === 'roc' && s0.extra && s0.extra.line) {
          p.save(); p.strokeStyle = seriesColor(opt, 0); p.lineWidth = lineW; p.beginPath();
          for (let i = 0; i < s0.values.length; i++) { const px = xScale(s0.values[i]), py = ysc(ys[i]); if (i === 0) p.moveTo(px, py); else p.lineTo(px, py); }
          p.stroke(); p.restore();
          p.save(); p.fillStyle = seriesColor(opt, 0); for (let i = 0; i < s0.values.length; i += Math.max(1, Math.floor(s0.values.length / 80))) p.circle(xScale(s0.values[i]), ysc(ys[i]), 2.4); p.restore();
        }
        if (kind === 'residual') {
          p.save(); p.strokeStyle = th.warning; p.globalAlpha = 0.85; p.lineWidth = Math.max(1.2, axisW); p.setLineDash([5, 4]); p.beginPath();
          p.moveTo(plot.x0, ysc(0)); p.lineTo(plot.x1, ysc(0)); p.stroke(); p.restore();
        }
        layout.yScatter = ysc;
      }
    } else if (kind === 'waterfall' || kind === 'tornado') {
      const s0 = visible[0];
      const isTornado = kind === 'tornado';
      if (s0) {
        const ti = s0.extra && s0.extra.total_index;
        let run = 0;
        for (let i = 0; i < s0.values.length; i++) {
          const v = s0.values[i];
          const isTotal = !isTornado && ti !== null && ti !== undefined && i === ti;
          let start = isTotal ? 0 : run;
          let end = isTotal ? v : run + v;
          if (isTornado) { start = 0; end = v; }
          if (!isTotal && !isTornado) run = end;
          const yv0 = yScale(start), yv1 = yScale(end);
          const top = Math.min(yv0, yv1), hgt = Math.abs(yv1 - yv0) * prog;
          const bw = Math.max(2, band * 0.55);
          fillBarRect(plot.x0 + band * (i + 0.5) - bw / 2, top, bw, Math.max(1, hgt), isTotal ? th.sky : (v >= 0 ? seriesColor(opt, 0) : th.danger), barAlpha);
          if (showLabels) drawDataLabel(plot.x0 + band * (i + 0.5), top - 3, v, th.text2);
        }
      }
    } else if (kind === 'box') {
      const s0 = visible[0];
      const five = (s0 && s0.extra && s0.extra.five) || [];
      const bw = Math.min(46, band * 0.5);
      five.forEach((f, i) => {
        const cx = plot.x0 + band * (i + 0.5);
        const col = seriesColor(opt, i);
        p.save();
        p.strokeStyle = col; p.lineWidth = 1.6; p.fillStyle = col;
        const pv = [f.min, f.q1, f.med, f.q3, f.max];
        let lo = Math.min(...pv), hi = Math.max(...pv);
        const yMinS = yScale(lo), yMaxS = yScale(hi);
        p.beginPath(); p.moveTo(cx, yScale(f.max)); p.lineTo(cx, yScale(f.q3)); p.moveTo(cx, yScale(f.q1)); p.lineTo(cx, yScale(f.min)); p.stroke();
        p.beginPath(); p.moveTo(cx - bw / 4, yScale(f.max)); p.lineTo(cx + bw / 4, yScale(f.max)); p.moveTo(cx - bw / 4, yScale(f.min)); p.lineTo(cx + bw / 4, yScale(f.min)); p.stroke();
        p.globalAlpha = 0.35; p.fillStyle = col;
        p.fillRect(cx - bw / 2, yScale(f.q3), bw, Math.max(2, yScale(f.q1) - yScale(f.q3)));
        p.globalAlpha = 1; p.strokeStyle = col; p.lineWidth = 2.2;
        p.beginPath(); p.moveTo(cx - bw / 2, yScale(f.med)); p.lineTo(cx + bw / 2, yScale(f.med)); p.stroke();
        p.fillStyle = col; p.globalAlpha = 0.8;
        for (const o of (f.outliers || [])) p.circle(cx, yScale(o), 2.2);
        p.restore();
        void yMinS; void yMaxS;
      });
    } else if (kind === 'convergence') {
      const s0 = visible[0], s1 = visible[1];
      const xs = (s0 && s0.extra && s0.extra.x) || [];
      if (s0) {
        const m = Math.max(1, Math.floor(s0.values.length * prog));
        p.save(); p.strokeStyle = seriesColor(opt, 0); p.lineWidth = lineW; p.beginPath();
        for (let i = 0; i < m; i++) { const px = xScale(xs[i] ?? i), py = yScale(s0.values[i]); if (i === 0) p.moveTo(px, py); else p.lineTo(px, py); }
        p.stroke(); p.restore();
      }
      if (s1) {
        const rmax = layout.maxRight || Math.max(1, ...s1.values);
        const rs = (v) => plot.y1 - (v / (rmax || 1)) * (plot.y1 - plot.y0) * 0.92;
        p.save(); p.strokeStyle = seriesColor(opt, 1); p.lineWidth = lineW; p.setLineDash([5, 3]); p.beginPath();
        const m = Math.max(1, Math.floor(s1.values.length * prog));
        for (let i = 0; i < m; i++) { const px = xScale(xs[i] ?? i), py = rs(s1.values[i]); if (i === 0) p.moveTo(px, py); else p.lineTo(px, py); }
        p.stroke(); p.restore();
      }
      for (const r of (data.refs || [])) {
        const y = yScale(r.value);
        if (y < plot.y0 || y > plot.y1) continue;
        p.save(); p.strokeStyle = th.warning; p.lineWidth = 1.2; p.setLineDash([4, 4]);
        p.beginPath(); p.moveTo(plot.x0, y); p.lineTo(plot.x1, y); p.stroke();
        p.font = font(10.5, 600); p.fillStyle = th.warning; p.textAlign = 'right'; p.textBaseline = 'bottom'; p.fillText(r.label || '', plot.x1 - 4, y - 3);
        p.restore();
      }
    }
    void clipPlot;

    // x axis title
    if (data.x && data.x.label && !axisTitleX) {
      p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'center'; p.textBaseline = 'bottom';
      p.fillText(data.x.label, (plot.x0 + plot.x1) / 2, H - 8); p.restore();
    }
    if (data.y && data.y.label && !axisTitleY) {
      p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'left'; p.textBaseline = 'top';
      p.fillText(data.y.label, plot.x0, 4); p.restore();
    }
    // crosshair
    if (hover && hover.x >= plot.x0 && hover.x <= plot.x1 && hover.y >= plot.y0 && hover.y <= plot.y1) {
      p.save(); p.strokeStyle = th.text3; p.globalAlpha = 0.55; p.lineWidth = 1; p.setLineDash([3, 3]);
      p.beginPath(); p.moveTo(hover.x, plot.y0); p.lineTo(hover.x, plot.y1); p.stroke(); p.restore();
      if (kind === 'scatter' || kind === 'bubble' || kind === 'line' || kind === 'area') {
        p.save(); p.strokeStyle = th.text3; p.globalAlpha = 0.4; p.lineWidth = 1; p.setLineDash([3, 3]);
        p.beginPath(); p.moveTo(plot.x0, hover.y); p.lineTo(plot.x1, hover.y); p.stroke(); p.restore();
      }
    }
    return layout;
  }

  /* ---------------- pie / doughnut ---------------- */
  if (kind === 'pie' || kind === 'doughnut') {
    const s0 = visible[0] || (data.series || [])[0];
    const cats = data.categories || [];
    const vals = (s0 && s0.values) || [];
    const total = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const cx = W / 2, cy = H / 2 + 4;
    const R = Math.min(W, H) / 2 - 34;
    const r0 = kind === 'doughnut' ? R * 0.6 : 0;
    let a0 = -Math.PI / 2;
    layout.slices = [];
    for (let i = 0; i < vals.length; i++) {
      const frac = Math.max(0, vals[i]) / total;
      const a1 = a0 + frac * Math.PI * 2 * prog;
      const color = seriesColor(opt, i);
      p.save(); p.fillStyle = color; p.beginPath();
      const steps = Math.max(2, Math.ceil((a1 - a0) / 0.1));
      for (let s = 0; s <= steps; s++) {
        const a = a0 + (a1 - a0) * (s / steps);
        const x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R;
        if (s === 0) p.moveTo(x, y); else p.lineTo(x, y);
      }
      if (r0 > 0) {
        for (let s = steps; s >= 0; s--) {
          const a = a0 + (a1 - a0) * (s / steps);
          p.lineTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        }
      } else p.lineTo(cx, cy);
      p.closePath(); p.fill(); p.restore();
      layout.slices.push({ a0, a1, i, frac, color });
      // labels for big slices
      if (frac > 0.06 && prog > 0.9) {
        const mid = (a0 + a1) / 2;
        const lr = r0 > 0 ? (R + r0) / 2 : R * 0.68;
        p.save(); p.fillStyle = th.canvas; p.globalAlpha = 0.95; p.font = font(11, 600); p.textAlign = 'center'; p.textBaseline = 'middle';
        p.fillText(Math.round(frac * 100) + '%', cx + Math.cos(mid) * lr, cy + Math.sin(mid) * lr);
        p.restore();
      }
      a0 = a0 + frac * Math.PI * 2;
    }
    if (kind === 'doughnut') {
      p.save(); p.fillStyle = th.elev; p.circle(cx, cy, r0 * 0.985); p.restore();
      p.save(); p.fillStyle = th.text1; p.font = font(15, 700); p.textAlign = 'center'; p.textBaseline = 'middle';
      p.fillText(String(vals.length), cx, cy - 6); p.font = font(10.5); p.fillStyle = th.text3; p.fillText('series', cx, cy + 12);
      p.restore();
    }
    layout.cx = cx; layout.cy = cy; layout.R = R; layout.r0 = r0;
    return layout;
  }

  /* ---------------- radar ---------------- */
  if (kind === 'radar') {
    const cats = data.categories || [];
    const k = Math.max(3, cats.length);
    const cx = W / 2, cy = H / 2 + 2;
    const R = Math.min(W, H) / 2 - 40;
    const ang = (i) => -Math.PI / 2 + (i / k) * Math.PI * 2;
    p.save();
    // grid rings
    if (showGrid) {
      for (let ring = 1; ring <= 4; ring++) {
        const rr = (R * ring) / 4;
        p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = 1; p.beginPath();
        for (let i = 0; i <= k; i++) { const a = ang(i); const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr; if (i === 0) p.moveTo(x, y); else p.lineTo(x, y); }
        p.closePath(); p.stroke();
      }
      p.globalAlpha = 1;
    }
    for (let i = 0; i < k; i++) {
      const a = ang(i); if (showGrid) { p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.beginPath(); p.moveTo(cx, cy); p.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); p.stroke(); p.globalAlpha = 1; }
      p.fillStyle = th.text3; p.font = font(10.5); p.textAlign = Math.cos(a) > 0.1 ? 'left' : Math.cos(a) < -0.1 ? 'right' : 'center'; p.textBaseline = 'middle';
      p.fillText(String(cats[i]).slice(0, 8), cx + Math.cos(a) * (R + 10), cy + Math.sin(a) * (R + 10));
    }
    visible.forEach((s, si) => {
      const col = seriesColor(opt, si);
      p.save(); p.beginPath();
      for (let i = 0; i <= k; i++) {
        const v = Math.max(0, Math.min(1, s.values[i % s.values.length] || 0));
        const rr = R * v * prog;
        const a = ang(i);
        const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
        if (i === 0) p.moveTo(x, y); else p.lineTo(x, y);
      }
      p.closePath(); p.globalAlpha = 0.16; p.fillStyle = col; p.fill();
      p.globalAlpha = 0.95; p.strokeStyle = col; p.lineWidth = 2; p.stroke(); p.restore();
    });
    p.restore();
    layout.cx = cx; layout.cy = cy; layout.R = R; layout.k = k;
    return layout;
  }

  /* ---------------- heatmap ---------------- */
  if (kind === 'heatmap') {
    const m = data.matrix || [];
    const k = m.length || 1;
    const cats = data.categories || [];
    const labelW = 74, labelH = 64;
    const plot = { x0: PAD.l + labelW * 0.35, y0: PAD.t + 4, x1: W - PAD.r, y1: H - labelH };
    const cellW = (plot.x1 - plot.x0) / k, cellH = (plot.y1 - plot.y0) / k;
    const cNeg = th.danger, cPos = opt.colors[0], cMid = th.elev;
    const mix = (a, b, t) => {
      const pa = a.match(/\w\w\w\w?\w?\w?/g) || ['00', '00', '00'];
      // parse hex #rrggbb
      const parse = (c) => { const h = c.replace('#', ''); if (h.length === 3) return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)]; return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; };
      const A = parse(a), B = parse(b);
      const r = Math.round(A[0] + (B[0] - A[0]) * t), g = Math.round(A[1] + (B[1] - A[1]) * t), bb = Math.round(A[2] + (B[2] - A[2]) * t);
      return `rgb(${r},${g},${bb})`;
    };
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) {
        const v = Math.max(-1, Math.min(1, m[i][j] || 0));
        const t = Math.abs(v) * prog;
        const col = v >= 0 ? mix(cMid, cPos, t) : mix(cMid, cNeg, t);
        const x = plot.x0 + j * cellW, y = plot.y0 + i * cellH;
        p.save(); p.fillStyle = col; p.fillRect(x + 1, y + 1, cellW - 2, cellH - 2);
        if (cellW > 34 && cellH > 16) {
          p.fillStyle = Math.abs(v) > 0.55 ? th.canvas : th.text2;
          p.font = font(Math.min(11, cellW / 3.4), 600, true); p.textAlign = 'center'; p.textBaseline = 'middle';
          p.fillText(v.toFixed(2), x + cellW / 2, y + cellH / 2);
        }
        p.restore();
      }
      p.save(); p.fillStyle = th.text3; p.font = font(11); p.textAlign = 'right'; p.textBaseline = 'middle';
      p.fillText(String(cats[i] || i).slice(0, 6), plot.x0 - 8, plot.y0 + (i + 0.5) * cellH); p.restore();
    }
    for (let j = 0; j < k; j++) {
      p.save(); p.fillStyle = th.text3; p.font = font(11); p.textAlign = 'left'; p.textBaseline = 'top';
      p.save(); p.translate(plot.x0 + (j + 0.5) * cellW, plot.y1 + 8); p.rotate(-Math.PI / 5);
      p.fillText(String(cats[j] || j).slice(0, 8), 0, 0); p.restore(); p.restore();
    }
    layout.plot = plot; layout.cellW = cellW; layout.cellH = cellH; layout.k = k;
    return layout;
  }

  /* ---------------- funnel ---------------- */
  if (kind === 'funnel') {
    const s0 = visible[0] || (data.series || [])[0];
    const cats = data.categories || [];
    const vals = (s0 && s0.values) || [];
    if (!vals.length || !cats.length) return layout;
    const maxV = Math.max(...vals.map((v) => Math.abs(v)), 1e-12);
    const top = 26, bottom = H - 22;
    const rowH = (bottom - top) / vals.length;
    const maxW = W * 0.56, cx = W / 2;
    layout.segs = [];
    for (let i = 0; i < vals.length; i++) {
      const prevW = i === 0 ? (Math.abs(vals[0]) / maxV) * maxW : (Math.abs(vals[i - 1]) / maxV) * maxW;
      const curW = Math.max(16, (Math.abs(vals[i]) / maxV) * maxW);
      const topW = i === 0 ? curW : prevW;
      const y0 = top + i * rowH + 2, y1 = top + (i + 1) * rowH - 3;
      const col = seriesColor(opt, i);
      p.save(); p.fillStyle = col; p.globalAlpha = 0.82 * prog;
      p.beginPath(); p.moveTo(cx - topW / 2, y0); p.lineTo(cx + topW / 2, y0); p.lineTo(cx + curW / 2, y1); p.lineTo(cx - curW / 2, y1); p.closePath(); p.fill();
      p.restore();
      const pct = (Math.abs(vals[i]) / Math.max(1e-12, Math.abs(vals[0]))) * 100;
      p.save(); p.fillStyle = th.canvas; p.globalAlpha = 0.96; p.font = font(11.5, 600); p.textAlign = 'center'; p.textBaseline = 'middle';
      const label = String(cats[i] || '').slice(0, 12);
      if (curW > 120) p.fillText(`${label}  ${fmtTick(vals[i])}`, cx, (y0 + y1) / 2);
      else { p.fillStyle = th.text2; p.textAlign = 'left'; p.fillText(`${label}  ${fmtTick(vals[i])}`, cx + Math.max(topW, curW) / 2 + 8, (y0 + y1) / 2); }
      p.restore();
      p.save(); p.fillStyle = th.text3; p.font = font(10.5, 500, true); p.textAlign = 'right'; p.textBaseline = 'middle';
      p.fillText(i === 0 ? '100%' : pct.toFixed(1) + '%', 44 + Math.max(0, (W * 0.56 - topW) / 2) - 4 + 20, (y0 + y1) / 2);
      p.restore();
      layout.segs.push({ y0, y1, topW, curW, i, cx, value: vals[i] });
    }
    return layout;
  }

  /* ---------------- treemap ---------------- */
  if (kind === 'treemap') {
    const s0 = visible[0] || (data.series || [])[0];
    const cats = data.categories || [];
    const vals = ((s0 && s0.values) || []).map((v) => Math.max(0, Math.abs(v)));
    const total = vals.reduce((a, b) => a + b, 0);
    if (!(total > 0) || !vals.length) return layout;
    layout.rects = [];
    const items = vals.map((v, i) => ({ v, i })).filter((o) => o.v > 0);
    const draw = (list, x0, y0, x1, y1) => {
      if (!list.length) return;
      if (list.length === 1) {
        const it = list[0];
        const w = x1 - x0, h = y1 - y0;
        if (w < 2 || h < 2) return;
        const col = seriesColor(opt, it.i);
        p.save(); p.fillStyle = col; p.globalAlpha = 0.82 * prog; p.fillRect(x0 + 1, y0 + 1, w - 2, h - 2); p.restore();
        layout.rects.push({ x: x0, y: y0, w, h, i: it.i, v: it.v, color: col });
        if (w > 54 && h > 26) {
          p.save(); p.fillStyle = th.canvas; p.font = font(Math.min(12, Math.max(9, w / 8)), 600); p.textAlign = 'left'; p.textBaseline = 'top';
          const label = String(cats[it.i] || '').slice(0, Math.max(2, Math.floor((w - 10) / 8)));
          p.fillText(label, x0 + 6, y0 + 5);
          p.font = font(10, 500, true); p.globalAlpha = 0.85;
          p.fillText((it.v / total * 100).toFixed(1) + '%', x0 + 6, y0 + 20);
          p.restore();
        }
        return;
      }
      const sum = list.reduce((a, b) => a + b.v, 0);
      let acc = 0, k = 0;
      for (let i = 0; i < list.length; i++) { if (acc + list[i].v / 2 > sum / 2 && i > 0) break; acc += list[i].v; k = i + 1; }
      k = Math.max(1, Math.min(list.length - 1, k));
      const left = list.slice(0, k), right = list.slice(k);
      const frac = left.reduce((a, b) => a + b.v, 0) / sum;
      if ((x1 - x0) >= (y1 - y0)) {
        const xm = x0 + (x1 - x0) * frac;
        draw(left, x0, y0, xm, y1); draw(right, xm, y0, x1, y1);
      } else {
        const ym = y0 + (y1 - y0) * frac;
        draw(left, x0, y0, x1, ym); draw(right, x0, ym, x1, y1);
      }
    };
    draw(items, 14, 14, W - 14, H - 14);
    return layout;
  }

  /* ---------------- candlestick ---------------- */
  if (kind === 'candlestick') {
    const s0 = visible[0] || (data.series || [])[0];
    const ex = (s0 && s0.extra) || {};
    const o = ex.o || [], h = ex.h || [], l = ex.l || [], c = ex.c || [];
    const cats = data.categories || [];
    const k = Math.min(o.length, h.length, l.length, c.length);
    if (!k) return layout;
    const plot = { x0: 62, y0: 22, x1: W - 24, y1: H - 42 };
    let lo = Math.min(...l.slice(0, k)), hi = Math.max(...h.slice(0, k));
    if (!(hi > lo)) { hi = lo + 1; }
    const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    const yS = (v) => plot.y1 - ((v - lo) / (hi - lo)) * (plot.y1 - plot.y0);
    const band = (plot.x1 - plot.x0) / k;
    p.save(); p.font = font(11, 400, true); p.fillStyle = th.text3; p.textAlign = 'right'; p.textBaseline = 'middle';
    for (const tv of niceTicks(lo, hi, 6)) {
      if (tv < lo - 1e-9 || tv > hi + 1e-9) continue;
      const y = yS(tv);
      if (showGrid) { p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = 1; p.setLineDash(gridDash); p.beginPath(); p.moveTo(plot.x0, y); p.lineTo(plot.x1, y); p.stroke(); p.restore(); }
      p.fillStyle = th.text3; p.fillText(fmtTick(tv), plot.x0 - 8, y);
    }
    p.restore();
    for (let i = 0; i < k; i++) {
      const cx = plot.x0 + band * (i + 0.5);
      const up = c[i] >= o[i];
      const col = up ? seriesColor(opt, 0) : seriesColor(opt, 1);
      const bw = Math.max(3, Math.min(18, band * 0.6));
      p.save(); p.strokeStyle = col; p.fillStyle = col; p.lineWidth = 1.4;
      p.beginPath(); p.moveTo(cx, yS(h[i])); p.lineTo(cx, yS(l[i])); p.stroke();
      const y1 = yS(Math.max(o[i], c[i])), y2 = yS(Math.min(o[i], c[i]));
      p.globalAlpha = 0.88 * prog; p.fillRect(cx - bw / 2, Math.min(y1, y2), bw, Math.max(2, Math.abs(y2 - y1))); p.restore();
    }
    p.save(); p.fillStyle = th.text3; p.font = font(10.5, 400, true); p.textAlign = 'center'; p.textBaseline = 'top';
    const stepX = Math.max(1, Math.ceil(k / Math.max(1, Math.floor((plot.x1 - plot.x0) / 36))));
    for (let i = 0; i < k; i += stepX) p.fillText(String(cats[i] || (i + 1)), plot.x0 + band * (i + 0.5), plot.y1 + 8);
    p.restore();
    p.save(); p.strokeStyle = th.axis; p.lineWidth = 1; p.beginPath(); p.moveTo(plot.x0, plot.y0); p.lineTo(plot.x0, plot.y1); p.lineTo(plot.x1, plot.y1); p.stroke(); p.restore();
    if (data.y && data.y.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'left'; p.textBaseline = 'top'; p.fillText(data.y.label, plot.x0, 4); p.restore(); }
    return layout;
  }

  /* ---------------- gauge ---------------- */
  if (kind === 'gauge') {
    const s0 = visible[0] || (data.series || [])[0];
    const pct = Math.max(0, Math.min(100, (s0 && s0.values && s0.values[0]) || 0));
    const ex = (s0 && s0.extra) || {};
    const cx = W / 2, cy = H * 0.62;
    const R = Math.max(50, Math.min(W / 2 - 70, H * 0.52));
    const a0 = Math.PI * 0.78, a1 = Math.PI * 2.22;
    const arc = (from, to, color, width, alpha) => {
      p.save(); p.strokeStyle = color; p.lineWidth = width; p.globalAlpha = alpha === undefined ? 1 : alpha; p.beginPath();
      const n = Math.max(2, Math.ceil(Math.abs(to - from) / 0.04));
      for (let i = 0; i <= n; i++) {
        const a = from + (to - from) * (i / n);
        const x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R;
        if (i === 0) p.moveTo(x, y); else p.lineTo(x, y);
      }
      p.stroke(); p.restore();
    };
    arc(a0, a1, th.grid, 20, 0.9);
    const end = a0 + (a1 - a0) * (pct / 100) * prog;
    arc(a0, end, seriesColor(opt, 0), 20, 1);
    for (let t = 0; t <= 100; t += 10) {
      const a = a0 + (a1 - a0) * (t / 100);
      const r1 = R - 16, r2 = R + 16;
      p.save(); p.strokeStyle = th.text3; p.globalAlpha = 0.7; p.lineWidth = 1; p.beginPath();
      p.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); p.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); p.stroke(); p.restore();
      if (t % 25 === 0) {
        p.save(); p.fillStyle = th.text3; p.font = font(10.5, 500, true); p.textAlign = 'center'; p.textBaseline = 'middle';
        p.fillText(t + '%', cx + Math.cos(a) * (R + 34), cy + Math.sin(a) * (R + 34)); p.restore();
      }
    }
    p.save(); p.fillStyle = th.text1; p.font = font(34, 700); p.textAlign = 'center'; p.textBaseline = 'middle';
    p.fillText((pct * prog).toFixed(1) + '%', cx, cy - 6);
    p.fillStyle = th.text3; p.font = font(12, 500);
    const sub = ex.reached ? '已达成目标精度' : `当前相对精度 ${ex.value !== undefined ? Number(ex.value).toFixed(3) : '—'}% · 目标 ≤ ${ex.target !== undefined ? ex.target : '—'}%`;
    p.fillText(sub, cx, cy + 32);
    p.restore();
    return layout;
  }

  /* ---------------- violin ---------------- */
  if (kind === 'violin') {
    const s0 = visible[0] || (data.series || [])[0];
    const violins = (s0 && s0.extra && s0.extra.violins) || [];
    const cats = data.categories || [];
    if (!violins.length) return layout;
    let lo = Infinity, hi = -Infinity;
    for (const v of violins) { if (!v.y || !v.y.length) continue; lo = Math.min(lo, v.y[0]); hi = Math.max(hi, v.y[v.y.length - 1]); }
    if (!(hi > lo)) hi = lo + 1;
    const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
    const plot = { x0: 60, y0: 20, x1: W - 20, y1: H - 42 };
    const yS = (v) => plot.y1 - ((v - lo) / (hi - lo)) * (plot.y1 - plot.y0);
    const band = (plot.x1 - plot.x0) / Math.max(1, violins.length);
    p.save(); p.font = font(11 * tickScale, 400, true); p.textAlign = 'right'; p.textBaseline = 'middle';
    for (const tv of niceTicks(lo, hi, 5)) {
      if (tv < lo || tv > hi) continue; const y = yS(tv);
      if (showGrid) { p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = gridW; p.setLineDash(gridDash); p.beginPath(); p.moveTo(plot.x0, y + 0.5); p.lineTo(plot.x1, y + 0.5); p.stroke(); p.restore(); }
      p.fillStyle = th.text3; p.fillText(fmtTick(tv), plot.x0 - 8, y);
    }
    p.strokeStyle = th.axis; p.lineWidth = axisW; p.beginPath(); p.moveTo(plot.x0, plot.y0); p.lineTo(plot.x0, plot.y1); p.lineTo(plot.x1, plot.y1); p.stroke();
    p.restore();
    violins.forEach((v, i) => {
      const cx = plot.x0 + band * (i + 0.5); const half = Math.min(band * 0.36, 52); const col = seriesColor(opt, i);
      p.save(); p.beginPath();
      for (let k = 0; k < v.y.length; k++) { const px = cx - v.w[k] * half, py = yS(v.y[k]); if (k === 0) p.moveTo(px, py); else p.lineTo(px, py); }
      for (let k = v.y.length - 1; k >= 0; k--) { const px = cx + v.w[k] * half, py = yS(v.y[k]); p.lineTo(px, py); }
      p.closePath(); p.fillStyle = rgba(col, 0.32); p.fill(); p.strokeStyle = col; p.lineWidth = Math.max(1.2, lineW * 0.7); p.globalAlpha = 0.9; p.stroke();
      p.globalAlpha = 1;
      const bw = Math.max(4, half * 0.22);
      p.fillStyle = rgba(col, 0.55); p.fillRect(cx - bw / 2, yS(v.q3), bw, Math.max(2, (yS(v.q1) - yS(v.q3)) * prog));
      p.strokeStyle = th.text1; p.lineWidth = 2; p.beginPath(); p.moveTo(cx - bw / 2, yS(v.med)); p.lineTo(cx + bw / 2, yS(v.med)); p.stroke();
      p.restore();
      p.save(); p.fillStyle = th.text2; p.font = font(11 * tickScale); p.textAlign = 'center'; p.textBaseline = 'top';
      const label = String(cats[i] || v.name || ''); p.fillText(label.length > 8 ? label.slice(0, 7) + '…' : label, cx, plot.y1 + 8); p.restore();
    });
    layout.plot = plot; layout.band = band; layout.isCat = true;
    if (data.y && data.y.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'left'; p.textBaseline = 'top'; p.fillText(data.y.label, plot.x0, 4); p.restore(); }
    return layout;
  }

  /* ---------------- ridgeline ---------------- */
  if (kind === 'ridgeline') {
    const s0 = visible[0] || (data.series || [])[0];
    const ridges = (s0 && s0.extra && s0.extra.ridges) || [];
    if (!ridges.length) return layout;
    const lo = (s0.extra && s0.extra.lo) ?? Math.min(...ridges.map((r) => r.x[0]));
    const hi = (s0.extra && s0.extra.hi) ?? Math.max(...ridges.map((r) => r.x[r.x.length - 1]));
    const n = ridges.length;
    const plot = { x0: 78, y0: 14, x1: W - 20, y1: H - 40 };
    const rowH = (plot.y1 - plot.y0) / n;
    const xS = (v) => plot.x0 + ((v - lo) / ((hi - lo) || 1)) * (plot.x1 - plot.x0);
    p.save(); p.font = font(11 * tickScale, 400, true); p.textAlign = 'center'; p.textBaseline = 'top';
    for (const tv of niceTicks(lo, hi, 6)) {
      if (tv < lo || tv > hi) continue; const x = xS(tv);
      if (showGrid) { p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = gridW; p.setLineDash(gridDash); p.beginPath(); p.moveTo(x, plot.y0); p.lineTo(x, plot.y1); p.stroke(); p.restore(); }
      p.fillStyle = th.text3; p.fillText(fmtTick(tv), x, plot.y1 + 6);
    }
    p.restore();
    ridges.forEach((r, i) => {
      const base = plot.y0 + rowH * (i + 0.86); const amp = rowH * 0.85; const col = seriesColor(opt, i);
      p.save(); p.beginPath(); p.moveTo(xS(r.x[0]), base);
      for (let k = 0; k < r.x.length; k++) p.lineTo(xS(r.x[k]), base - r.y[k] * amp * prog);
      p.lineTo(xS(r.x[r.x.length - 1]), base); p.closePath();
      p.fillStyle = rgba(col, 0.42); p.fill(); p.strokeStyle = col; p.lineWidth = Math.max(1.3, lineW * 0.7); p.stroke(); p.restore();
      p.save(); p.fillStyle = th.text2; p.font = font(11, 600); p.textAlign = 'right'; p.textBaseline = 'middle';
      const label = String(r.name || ''); p.fillText(label.length > 8 ? label.slice(0, 7) + '…' : label, plot.x0 - 8, base - 8); p.restore();
    });
    p.save(); p.strokeStyle = th.axis; p.lineWidth = axisW; p.beginPath(); p.moveTo(plot.x0, plot.y1); p.lineTo(plot.x1, plot.y1); p.stroke(); p.restore();
    layout.plot = plot;
    if (data.x && data.x.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'center'; p.textBaseline = 'bottom'; p.fillText(data.x.label, (plot.x0 + plot.x1) / 2, H - 6); p.restore(); }
    return layout;
  }

  /* ---------------- errorbar ---------------- */
  if (kind === 'errorbar') {
    const s0 = visible[0] || (data.series || [])[0];
    const cats = data.categories || [];
    const vals = (s0 && s0.values) || [];
    const ex = (s0 && s0.extra) || {}; const lo = ex.lo || [], hi = ex.hi || [];
    if (!vals.length) return layout;
    let yMin = Infinity, yMax = -Infinity;
    vals.forEach((v, i) => { yMin = Math.min(yMin, v, lo[i] ?? v); yMax = Math.max(yMax, v, hi[i] ?? v); });
    if (!(yMax > yMin)) yMax = yMin + 1;
    const pad = (yMax - yMin) * 0.12; yMin -= pad; yMax += pad;
    const plot = { x0: 60, y0: 20, x1: W - 20, y1: H - 42 };
    const yS = (v) => plot.y1 - ((v - yMin) / (yMax - yMin)) * (plot.y1 - plot.y0);
    const band = (plot.x1 - plot.x0) / Math.max(1, vals.length);
    p.save(); p.font = font(11 * tickScale, 400, true); p.textAlign = 'right'; p.textBaseline = 'middle';
    for (const tv of niceTicks(yMin, yMax, 5)) {
      if (tv < yMin || tv > yMax) continue; const y = yS(tv);
      if (showGrid) { p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = gridW; p.setLineDash(gridDash); p.beginPath(); p.moveTo(plot.x0, y + 0.5); p.lineTo(plot.x1, y + 0.5); p.stroke(); p.restore(); }
      p.fillStyle = th.text3; p.fillText(fmtTick(tv), plot.x0 - 8, y);
    }
    p.strokeStyle = th.axis; p.lineWidth = axisW; p.beginPath(); p.moveTo(plot.x0, plot.y0); p.lineTo(plot.x0, plot.y1); p.lineTo(plot.x1, plot.y1); p.stroke();
    p.restore();
    vals.forEach((v, i) => {
      const cx = plot.x0 + band * (i + 0.5); const col = seriesColor(opt, i);
      const l = lo[i] ?? v, h = hi[i] ?? v;
      p.save(); p.strokeStyle = col; p.lineWidth = Math.max(1.8, lineW); p.globalAlpha = 0.9;
      p.beginPath(); p.moveTo(cx, yS(l)); p.lineTo(cx, yS(h)); p.stroke();
      const cap = Math.min(12, band * 0.22);
      p.beginPath(); p.moveTo(cx - cap, yS(l)); p.lineTo(cx + cap, yS(l)); p.moveTo(cx - cap, yS(h)); p.lineTo(cx + cap, yS(h)); p.stroke();
      p.fillStyle = col; p.circle(cx, yS(v), 4.2); p.restore();
      p.save(); p.fillStyle = th.text2; p.font = font(11 * tickScale); p.textAlign = 'center'; p.textBaseline = 'top';
      const label = String(cats[i] || ''); p.fillText(label.length > 8 ? label.slice(0, 7) + '…' : label, cx, plot.y1 + 8); p.restore();
    });
    layout.plot = plot; layout.band = band; layout.isCat = true;
    if (data.y && data.y.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'left'; p.textBaseline = 'top'; p.fillText(data.y.label, plot.x0, 4); p.restore(); }
    return layout;
  }

  /* ---------------- stackarea ---------------- */
  if (kind === 'stackarea') {
    const series = visible;
    if (!series.length) return layout;
    const xs = (series[0].extra && series[0].extra.xvals) || series[0].values.map((_, i) => i);
    const n = xs.length;
    const totals = new Array(n).fill(0);
    let neg = 0;
    for (const se of series) for (let i = 0; i < n; i++) { totals[i] += (se.values[i] || 0); neg = Math.min(neg, totals[i]); }
    const yMax = Math.max(1e-9, ...totals), yMin = Math.min(0, neg);
    const plot = { x0: 60, y0: 20, x1: W - 20, y1: H - 42 };
    const xS = (v) => plot.x0 + ((v - xs[0]) / ((xs[n - 1] - xs[0]) || 1)) * (plot.x1 - plot.x0);
    const yS = (v) => plot.y1 - ((v - yMin) / ((yMax - yMin) || 1)) * (plot.y1 - plot.y0);
    p.save(); p.font = font(11 * tickScale, 400, true); p.textAlign = 'right'; p.textBaseline = 'middle';
    for (const tv of niceTicks(yMin, yMax, 5)) {
      if (tv < yMin || tv > yMax) continue; const y = yS(tv);
      if (showGrid) { p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = gridW; p.setLineDash(gridDash); p.beginPath(); p.moveTo(plot.x0, y + 0.5); p.lineTo(plot.x1, y + 0.5); p.stroke(); p.restore(); }
      p.fillStyle = th.text3; p.fillText(fmtTick(tv), plot.x0 - 8, y);
    }
    p.fillStyle = th.text3; p.textAlign = 'center'; p.textBaseline = 'top';
    for (const tv of niceTicks(xs[0], xs[n - 1], 6)) { const x = xS(tv); if (x < plot.x0 - 1 || x > plot.x1 + 1) continue; p.fillText(fmtTick(tv), x, plot.y1 + 8); }
    p.strokeStyle = th.axis; p.lineWidth = axisW; p.beginPath(); p.moveTo(plot.x0, plot.y0); p.lineTo(plot.x0, plot.y1); p.lineTo(plot.x1, plot.y1); p.stroke();
    p.restore();
    const acc = new Array(n).fill(0);
    series.forEach((se, si) => {
      const col = seriesColor(opt, si);
      p.save(); p.beginPath();
      for (let i = 0; i < n; i++) { const v = acc[i] + (se.values[i] || 0); const px = xS(xs[i]), py = yS(yMin + (v - yMin) * prog); if (i === 0) p.moveTo(px, py); else p.lineTo(px, py); }
      for (let i = n - 1; i >= 0; i--) { const v = acc[i]; const px = xS(xs[i]), py = yS(yMin + (v - yMin) * prog); p.lineTo(px, py); }
      p.closePath(); p.fillStyle = rgba(col, 0.55); p.fill();
      p.strokeStyle = col; p.lineWidth = Math.max(1.4, lineW * 0.75); p.beginPath();
      for (let i = 0; i < n; i++) { const v = acc[i] + (se.values[i] || 0); const px = xS(xs[i]), py = yS(yMin + (v - yMin) * prog); if (i === 0) p.moveTo(px, py); else p.lineTo(px, py); }
      p.stroke(); p.restore();
      for (let i = 0; i < n; i++) acc[i] += (se.values[i] || 0);
    });
    layout.plot = plot;
    if (data.x && data.x.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'center'; p.textBaseline = 'bottom'; p.fillText(data.x.label, (plot.x0 + plot.x1) / 2, H - 6); p.restore(); }
    return layout;
  }

  /* ---------------- rose ---------------- */
  if (kind === 'rose') {
    const s0 = visible[0] || (data.series || [])[0];
    const cats = data.categories || [];
    const vals = (s0 && s0.values) || [];
    if (!vals.length) return layout;
    const maxV = Math.max(...vals.map(Math.abs), 1e-12);
    const cx = W / 2, cy = H / 2 + 4; const R = Math.max(30, Math.min(W, H) / 2 - 62);
    const n = vals.length;
    for (let i = 0; i < n; i++) {
      const a0 = -Math.PI / 2 + (i * 2 * Math.PI) / n; const a1 = a0 + (2 * Math.PI / n) * 0.9;
      const r = Math.max(0.5, Math.max(6, R * (Math.abs(vals[i]) / maxV)) * Math.max(0, prog));
      const col = seriesColor(opt, i);
      p.save(); p.beginPath(); p.moveTo(cx, cy); p.arc(cx, cy, r, a0, a1); p.closePath();
      p.fillStyle = rgba(col, 0.55); p.fill(); p.strokeStyle = col; p.lineWidth = Math.max(1.2, axisW * 1.2); p.globalAlpha = 0.9; p.stroke();
      p.globalAlpha = 1;
      const am = (a0 + a1) / 2; const lx = cx + Math.cos(am) * (R + 18), ly = cy + Math.sin(am) * (R + 18);
      p.fillStyle = th.text2; p.font = font(10.5 * tickScale); p.textAlign = Math.cos(am) >= 0 ? 'left' : 'right'; p.textBaseline = 'middle';
      const label = String(cats[i] || ''); p.fillText(label.length > 9 ? label.slice(0, 8) + '…' : label, lx, ly);
      p.restore();
    }
    p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = gridW; p.setLineDash(gridDash);
    for (const f of [0.25, 0.5, 0.75, 1]) { p.beginPath(); p.arc(cx, cy, R * f, 0, Math.PI * 2); p.stroke(); }
    p.restore();
    p.save(); p.fillStyle = th.text3; p.font = font(10.5 * tickScale, 500, true); p.textAlign = 'center'; p.textBaseline = 'bottom';
    p.fillText(fmtTick(maxV), cx, cy - R - 6); p.restore();
    layout.cx = cx; layout.cy = cy; layout.R = R; layout.k = n;
    return layout;
  }

  /* ---------------- dumbbell ---------------- */
  if (kind === 'dumbbell') {
    const s0 = visible[0] || (data.series || [])[0];
    const cats = data.categories || [];
    const med = (s0 && s0.values) || [];
    const ex = (s0 && s0.extra) || {}; const lo = ex.lo || [], hi = ex.hi || [];
    const n = med.length; if (!n) return layout;
    const vmin = Math.min(...lo, ...hi, ...med), vmax = Math.max(...lo, ...hi, ...med);
    const pad = ((vmax - vmin) || 1) * 0.07;
    const plot = { x0: 88, y0: 20, x1: W - 24, y1: H - 42 };
    const band = (plot.y1 - plot.y0) / n;
    const xS = (v) => plot.x0 + ((v - (vmin - pad)) / ((vmax + pad) - (vmin - pad))) * (plot.x1 - plot.x0);
    p.save(); p.font = font(11 * tickScale, 400, true); p.textAlign = 'center'; p.textBaseline = 'top';
    for (const tv of niceTicks(vmin, vmax, 6)) {
      const x = xS(tv); if (x < plot.x0 - 1 || x > plot.x1 + 1) continue;
      if (showGrid) { p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = gridW; p.setLineDash(gridDash); p.beginPath(); p.moveTo(x, plot.y0); p.lineTo(x, plot.y1); p.stroke(); p.restore(); }
      p.fillStyle = th.text3; p.fillText(fmtTick(tv), x, plot.y1 + 8);
    }
    p.restore();
    med.forEach((m, i) => {
      const cy = plot.y0 + band * (i + 0.5);
      p.save();
      p.strokeStyle = rgba(th.text3, 0.55); p.lineWidth = 3; p.beginPath(); p.moveTo(xS(lo[i] ?? m), cy); p.lineTo(xS(hi[i] ?? m), cy); p.stroke();
      p.fillStyle = seriesColor(opt, 1); p.circle(xS(lo[i] ?? m), cy, 5.2);
      p.fillStyle = seriesColor(opt, 0); p.circle(xS(hi[i] ?? m), cy, 5.2);
      p.strokeStyle = th.text1; p.lineWidth = 2; p.beginPath(); p.moveTo(xS(m), cy - 6); p.lineTo(xS(m), cy + 6); p.stroke();
      p.fillStyle = th.text2; p.font = font(11 * tickScale); p.textAlign = 'right'; p.textBaseline = 'middle';
      const label = String(cats[i] || ''); p.fillText(label.length > 9 ? label.slice(0, 8) + '…' : label, plot.x0 - 10, cy);
      p.restore();
    });
    p.save(); p.strokeStyle = th.axis; p.lineWidth = axisW; p.beginPath(); p.moveTo(plot.x0, plot.y1); p.lineTo(plot.x1, plot.y1); p.stroke(); p.restore();
    layout.plot = plot; layout.band = band; layout.isBarh = true;
    if (data.x && data.x.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'center'; p.textBaseline = 'bottom'; p.fillText(data.x.label, (plot.x0 + plot.x1) / 2, H - 6); p.restore(); }
    return layout;
  }

  /* ---------------- bullet ---------------- */
  if (kind === 'bullet') {
    const s0 = visible[0] || (data.series || [])[0];
    const cats = data.categories || [];
    const vals = (s0 && s0.values) || [];
    const ex = (s0 && s0.extra) || {}; const ranges = ex.ranges || []; const targets = ex.targets || [];
    const n = vals.length; if (!n) return layout;
    const vmax = Math.max(1e-9, ...ranges.map((r) => r[r.length - 1][1]), ...vals, ...targets);
    const plot = { x0: 88, y0: 20, x1: W - 24, y1: H - 42 };
    const band = (plot.y1 - plot.y0) / n;
    const xS = (v) => plot.x0 + (v / (vmax * 1.04)) * (plot.x1 - plot.x0);
    p.save(); p.font = font(11 * tickScale, 400, true); p.textAlign = 'center'; p.textBaseline = 'top';
    for (const tv of niceTicks(0, vmax, 6)) {
      const x = xS(tv); if (x < plot.x0 - 1 || x > plot.x1 + 1) continue;
      if (showGrid) { p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = gridW; p.setLineDash(gridDash); p.beginPath(); p.moveTo(x, plot.y0); p.lineTo(x, plot.y1); p.stroke(); p.restore(); }
      p.fillStyle = th.text3; p.fillText(fmtTick(tv), x, plot.y1 + 8);
    }
    p.restore();
    vals.forEach((v, i) => {
      const cy = plot.y0 + band * (i + 0.5); const bh = band * 0.52;
      const rg = ranges[i] || [[0, vmax]];
      const alphas = [0.16, 0.3, 0.46];
      p.save();
      rg.forEach((seg, si) => { p.fillStyle = rgba(th.text3, alphas[Math.min(si, 2)]); p.fillRect(xS(seg[0]), cy - bh / 2, Math.max(1, xS(seg[1]) - xS(seg[0])), bh); });
      p.fillStyle = seriesColor(opt, 0); p.globalAlpha = 0.9; p.fillRect(xS(0), cy - bh * 0.24, Math.max(1, xS(Math.abs(v)) - xS(0)), bh * 0.48);
      p.globalAlpha = 1;
      const tx = xS(targets[i] ?? v); p.strokeStyle = th.danger; p.lineWidth = 3; p.beginPath(); p.moveTo(tx, cy - bh * 0.5); p.lineTo(tx, cy + bh * 0.5); p.stroke();
      p.fillStyle = th.text2; p.font = font(11 * tickScale); p.textAlign = 'right'; p.textBaseline = 'middle';
      const label = String(cats[i] || ''); p.fillText(label.length > 9 ? label.slice(0, 8) + '…' : label, plot.x0 - 10, cy);
      p.restore();
    });
    p.save(); p.strokeStyle = th.axis; p.lineWidth = axisW; p.beginPath(); p.moveTo(plot.x0, plot.y1); p.lineTo(plot.x1, plot.y1); p.stroke(); p.restore();
    layout.plot = plot; layout.band = band; layout.isBarh = true;
    if (data.x && data.x.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'center'; p.textBaseline = 'bottom'; p.fillText(data.x.label, (plot.x0 + plot.x1) / 2, H - 6); p.restore(); }
    return layout;
  }

  /* ---------------- hexbin ---------------- */
  if (kind === 'hexbin') {
    const s0 = visible[0] || (data.series || [])[0];
    const ex = (s0 && s0.extra) || {}; const cx = ex.cx || [], cy = ex.cy || []; const counts = (s0 && s0.values) || [];
    if (!cx.length) return layout;
    const xmin = Math.min(...cx) - ex.s * 2, xmax = Math.max(...cx) + ex.s * 2;
    const ymin = Math.min(...cy) - ex.s * 2, ymax = Math.max(...cy) + ex.s * 2;
    const plot = { x0: 60, y0: 20, x1: W - 24, y1: H - 42 };
    const xS = (v) => plot.x0 + ((v - xmin) / ((xmax - xmin) || 1)) * (plot.x1 - plot.x0);
    const yS = (v) => plot.y1 - ((v - ymin) / ((ymax - ymin) || 1)) * (plot.y1 - plot.y0);
    const vmax = Math.max(1, ...counts);
    p.save(); p.font = font(11 * tickScale, 400, true); p.textAlign = 'right'; p.textBaseline = 'middle';
    for (const tv of niceTicks(ymin, ymax, 5)) {
      if (tv < ymin || tv > ymax) continue; const y = yS(tv);
      if (showGrid) { p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = gridW; p.setLineDash(gridDash); p.beginPath(); p.moveTo(plot.x0, y + 0.5); p.lineTo(plot.x1, y + 0.5); p.stroke(); p.restore(); }
      p.fillStyle = th.text3; p.fillText(fmtTick(tv), plot.x0 - 8, y);
    }
    p.textAlign = 'center'; p.textBaseline = 'top';
    for (const tv of niceTicks(xmin, xmax, 6)) { const x = xS(tv); if (x < plot.x0 - 1 || x > plot.x1 + 1) continue; p.fillStyle = th.text3; p.fillText(fmtTick(tv), x, plot.y1 + 8); }
    p.strokeStyle = th.axis; p.lineWidth = axisW; p.beginPath(); p.moveTo(plot.x0, plot.y0); p.lineTo(plot.x0, plot.y1); p.lineTo(plot.x1, plot.y1); p.stroke(); p.restore();
    const Rpx = Math.max(2, Math.min(48, ex.s * ((plot.x1 - plot.x0) / (xmax - xmin || 1)) * 0.95));
    p.save(); p.beginPath(); p.rect(plot.x0, plot.y0, plot.x1 - plot.x0, plot.y1 - plot.y0); p.clip && p.clip();
    const baseC = seriesColor(opt, 0), hotC = seriesColor(opt, 1);
    for (let i = 0; i < cx.length; i++) {
      const px = xS(cx[i]), py = yS(cy[i]); const t = Math.pow(counts[i] / vmax, 0.6);
      p.save(); p.beginPath();
      for (let k = 0; k < 6; k++) { const a = Math.PI / 2 + k * Math.PI / 3; const vx = px + Math.cos(a) * Rpx, vy = py + Math.sin(a) * Rpx; if (k === 0) p.moveTo(vx, vy); else p.lineTo(vx, vy); }
      p.closePath(); p.fillStyle = mixHex(baseC, hotC, t); p.globalAlpha = (0.2 + 0.72 * t) * prog; p.fill();
      p.restore();
    }
    p.restore();
    layout.plot = plot;
    if (data.x && data.x.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'center'; p.textBaseline = 'bottom'; p.fillText(data.x.label, (plot.x0 + plot.x1) / 2, H - 6); p.restore(); }
    if (data.y && data.y.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'left'; p.textBaseline = 'top'; p.fillText(data.y.label, plot.x0, 4); p.restore(); }
    return layout;
  }

  /* ---------------- contour ---------------- */
  if (kind === 'contour') {
    const m = data.matrix || []; const meta = data.meta || {};
    const nx = meta.nx || 0, ny = meta.ny || 0;
    if (!m.length || !nx || !ny) return layout;
    const plot = { x0: 60, y0: 20, x1: W - 24, y1: H - 42 };
    const xS = (v) => plot.x0 + ((v - meta.xmin) / ((meta.xmax - meta.xmin) || 1)) * (plot.x1 - plot.x0);
    p.save(); p.font = font(11 * tickScale, 400, true); p.textAlign = 'right'; p.textBaseline = 'middle';
    for (const tv of niceTicks(meta.ymin, meta.ymax, 5)) { if (tv < meta.ymin || tv > meta.ymax) continue; p.fillStyle = th.text3; p.fillText(fmtTick(tv), plot.x0 - 8, plot.y1 - ((tv - meta.ymin) / ((meta.ymax - meta.ymin) || 1)) * (plot.y1 - plot.y0)); }
    p.textAlign = 'center'; p.textBaseline = 'top';
    for (const tv of niceTicks(meta.xmin, meta.xmax, 6)) { const x = xS(tv); if (x < plot.x0 - 1 || x > plot.x1 + 1) continue; p.fillStyle = th.text3; p.fillText(fmtTick(tv), x, plot.y1 + 8); }
    p.strokeStyle = th.axis; p.lineWidth = axisW; p.beginPath(); p.moveTo(plot.x0, plot.y0); p.lineTo(plot.x0, plot.y1); p.lineTo(plot.x1, plot.y1); p.stroke(); p.restore();
    const cw = (plot.x1 - plot.x0) / nx, ch = (plot.y1 - plot.y0) / ny;
    const vmax = Math.max(1e-12, meta.vmax || 1);
    const stops = [seriesColor(opt, 1), seriesColor(opt, 0), seriesColor(opt, 3), seriesColor(opt, 5)];
    const colorAt = (t) => { const f = Math.max(0, Math.min(0.999, t)) * (stops.length - 1); const i = Math.floor(f); return mixHex(stops[i], stops[i + 1], f - i); };
    p.save(); p.beginPath(); p.rect(plot.x0, plot.y0, plot.x1 - plot.x0, plot.y1 - plot.y0); p.clip && p.clip();
    for (let j = 0; j < ny && j < m.length; j++) {
      for (let i = 0; i < nx && i < m[j].length; i++) {
        const v = m[j][i] / vmax; if (v < 0.008) continue;
        p.fillStyle = colorAt(v); p.globalAlpha = Math.min(1, 0.25 + 0.75 * Math.sqrt(v)) * prog;
        p.fillRect(plot.x0 + i * cw - 0.5, plot.y1 - (j + 1) * ch - 0.5, cw + 1, ch + 1);
      }
    }
    p.restore();
    const levels = [0.2, 0.4, 0.6, 0.8];
    p.save(); p.strokeStyle = rgba(th.text1, 0.35); p.lineWidth = Math.max(1, axisW * 0.9);
    for (const lv of levels) {
      for (let j = 0; j < ny - 1 && j + 1 < m.length; j++) {
        for (let i = 0; i < nx - 1 && i + 1 < m[j].length; i++) {
          const v00 = m[j][i] / vmax, v10 = m[j][i + 1] / vmax, v01 = m[j + 1][i] / vmax, v11 = m[j + 1][i + 1] / vmax;
          const pts = [];
          const px = (ii) => plot.x0 + (ii + 0.5) * cw;
          const py = (jj) => plot.y1 - (jj + 0.5) * ch;
          const edge = (a, b, x0, y0, x1, y1) => { if ((a < lv) !== (b < lv)) { const t = (lv - a) / (b - a || 1e-12); pts.push([x0 + t * (x1 - x0), y0 + t * (y1 - y0)]); } };
          edge(v00, v10, px(i), py(j), px(i + 1), py(j));
          edge(v10, v11, px(i + 1), py(j), px(i + 1), py(j + 1));
          edge(v11, v01, px(i + 1), py(j + 1), px(i), py(j + 1));
          edge(v01, v00, px(i), py(j + 1), px(i), py(j));
          if (pts.length >= 2) { p.beginPath(); p.moveTo(pts[0][0], pts[0][1]); p.lineTo(pts[1][0], pts[1][1]); p.stroke(); }
        }
      }
    }
    p.restore();
    layout.plot = plot;
    if (data.x && data.x.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'center'; p.textBaseline = 'bottom'; p.fillText(data.x.label, (plot.x0 + plot.x1) / 2, H - 6); p.restore(); }
    if (data.y && data.y.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'left'; p.textBaseline = 'top'; p.fillText(data.y.label, plot.x0, 4); p.restore(); }
    return layout;
  }

  /* ---------------- corr ---------------- */
  if (kind === 'corr') {
    const m = data.matrix || []; const cats = data.categories || []; const k = m.length;
    if (!k) return layout;
    const side = Math.max(60, Math.min(W - 150, H - 92)); const x0 = 96, y0 = 18; const cell = side / k;
    const pos = seriesColor(opt, 0), neg = seriesColor(opt, 4);
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) {
        const r = m[i][j] || 0; const x = x0 + j * cell, y = y0 + i * cell;
        p.save(); p.fillStyle = r >= 0 ? pos : neg; p.globalAlpha = 0.1 + 0.8 * Math.min(1, Math.abs(r)); p.fillRect(x + 1, y + 1, cell - 2, cell - 2); p.restore();
        p.save(); p.fillStyle = Math.abs(r) > 0.55 ? th.elev : th.text1; p.font = font(Math.max(8, Math.min(12, cell * 0.32)), 600, true); p.textAlign = 'center'; p.textBaseline = 'middle';
        p.fillText(r.toFixed(2), x + cell / 2, y + cell / 2); p.restore();
      }
      p.save(); p.fillStyle = th.text2; p.font = font(11 * tickScale); p.textAlign = 'right'; p.textBaseline = 'middle';
      const lab = String(cats[i] || ''); p.fillText(lab.length > 9 ? lab.slice(0, 8) + '…' : lab, x0 - 8, y0 + (i + 0.5) * cell); p.restore();
      p.save(); p.fillStyle = th.text2; p.font = font(10.5 * tickScale); p.textAlign = 'center'; p.textBaseline = 'top';
      const lab2 = String(cats[i] || ''); p.fillText(lab2.length > 6 ? lab2.slice(0, 5) + '…' : lab2, x0 + (i + 0.5) * cell, y0 + side + 8); p.restore();
    }
    p.save(); const bx = x0 + side + 16, by = y0, bh = side, bw = 12;
    for (let t = 0; t < 40; t++) { const f = t / 39; const r = -1 + 2 * f; p.fillStyle = r >= 0 ? pos : neg; p.globalAlpha = 0.1 + 0.8 * Math.abs(r); p.fillRect(bx, by + bh - (t + 1) * (bh / 40), bw, bh / 40 + 1); }
    p.globalAlpha = 1; p.fillStyle = th.text3; p.font = font(10 * tickScale, 500, true); p.textAlign = 'left'; p.textBaseline = 'middle';
    p.fillText('+1', bx + bw + 4, by); p.fillText('0', bx + bw + 4, by + bh / 2); p.fillText('-1', bx + bw + 4, by + bh);
    p.restore();
    layout.plot = { x0, y0, x1: x0 + side, y1: y0 + side }; layout.k = k; layout.cellW = cell; layout.cellH = cell;
    return layout;
  }

  /* ---------------- spectrum ---------------- */
  if (kind === 'spectrum') {
    const s0 = visible[0] || (data.series || [])[0];
    const cats = data.categories || []; const vals = (s0 && s0.values) || [];
    if (!vals.length) return layout;
    const plot = { x0: 60, y0: 20, x1: W - 20, y1: H - 42 };
    let vmax = Math.max(1e-12, ...vals); vmax *= 1.08;
    const n = vals.length; const band = (plot.x1 - plot.x0) / n;
    const yS = (v) => plot.y1 - (v / vmax) * (plot.y1 - plot.y0);
    const peak = (s0.extra && s0.extra.peak) ?? -1;
    p.save(); p.font = font(11 * tickScale, 400, true); p.textAlign = 'right'; p.textBaseline = 'middle';
    for (const tv of niceTicks(0, vmax, 5)) { const y = yS(tv); if (showGrid) { p.save(); p.strokeStyle = th.grid; p.globalAlpha = gridOpacity; p.lineWidth = gridW; p.setLineDash(gridDash); p.beginPath(); p.moveTo(plot.x0, y + 0.5); p.lineTo(plot.x1, y + 0.5); p.stroke(); p.restore(); } p.fillStyle = th.text3; p.fillText(fmtTick(tv), plot.x0 - 8, y); }
    p.textAlign = 'center'; p.textBaseline = 'top';
    const labStep = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((plot.x1 - plot.x0) / 46))));
    for (let i = 0; i < n; i += labStep) { p.fillStyle = th.text3; p.fillText(String(cats[i] ?? i), plot.x0 + band * (i + 0.5), plot.y1 + 8); }
    p.strokeStyle = th.axis; p.lineWidth = axisW; p.beginPath(); p.moveTo(plot.x0, plot.y0); p.lineTo(plot.x0, plot.y1); p.lineTo(plot.x1, plot.y1); p.stroke(); p.restore();
    const c0 = seriesColor(opt, 0), c1 = seriesColor(opt, 1);
    for (let i = 0; i < n; i++) {
      const h = (plot.y1 - yS(vals[i])) * prog; if (h <= 0) continue;
      p.save(); p.fillStyle = mixHex(c0, c1, vals[i] / vmax); p.globalAlpha = i === peak ? 1 : 0.85;
      p.fillRect(plot.x0 + band * i + Math.min(1, band * 0.12), plot.y1 - h, Math.max(1, band - Math.min(2, band * 0.24)), h); p.restore();
    }
    layout.plot = plot;
    if (data.x && data.x.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'center'; p.textBaseline = 'bottom'; p.fillText(data.x.label, (plot.x0 + plot.x1) / 2, H - 6); p.restore(); }
    if (data.y && data.y.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'left'; p.textBaseline = 'top'; p.fillText(data.y.label, plot.x0, 4); p.restore(); }
    return layout;
  }

  /* ---------------- scalogram ---------------- */
  if (kind === 'scalogram') {
    const m = data.matrix || []; const meta = data.meta || {}; const rows = meta.rows || m.length; const cols = meta.cols || (m[0] ? m[0].length : 0);
    if (!rows || !cols) return layout;
    const plot = { x0: 64, y0: 20, x1: W - 28, y1: H - 42 };
    const cw = (plot.x1 - plot.x0) / cols, ch = (plot.y1 - plot.y0) / rows;
    const vmax = Math.max(1e-12, meta.vmax || 1);
    const stops = [th.grid, seriesColor(opt, 0), seriesColor(opt, 2), seriesColor(opt, 1), seriesColor(opt, 3)];
    const colorAt = (t) => { const f = Math.max(0, Math.min(0.999, t)) * (stops.length - 1); const i = Math.floor(f); return mixHex(stops[i], stops[i + 1], f - i); };
    p.save(); p.beginPath(); p.rect(plot.x0, plot.y0, plot.x1 - plot.x0, plot.y1 - plot.y0); p.clip && p.clip();
    for (let r = 0; r < rows && r < m.length; r++) {
      for (let i = 0; i < cols && i < m[r].length; i++) {
        const t = Math.pow(Math.min(1, Math.abs(m[r][i]) / vmax), 0.75);
        p.fillStyle = colorAt(t); p.globalAlpha = prog;
        p.fillRect(plot.x0 + i * cw - 0.3, plot.y1 - (r + 1) * ch - 0.3, cw + 0.8, ch + 0.8);
      }
    }
    p.restore();
    p.save(); p.font = font(11 * tickScale, 400, true); p.fillStyle = th.text3;
    p.textAlign = 'right'; p.textBaseline = 'middle';
    p.fillText('小', plot.x0 - 8, plot.y1 - ch * 0.5); p.fillText('大', plot.x0 - 8, plot.y0 + ch * 0.5);
    p.textAlign = 'center'; p.textBaseline = 'top';
    for (const tv of niceTicks(1, cols, 6)) { const x = plot.x0 + ((tv - 1) / Math.max(1, cols - 1)) * (plot.x1 - plot.x0); if (x < plot.x0 - 1 || x > plot.x1 + 1) continue; p.fillText(String(Math.round(tv)), x, plot.y1 + 8); }
    p.strokeStyle = th.axis; p.lineWidth = axisW; p.beginPath(); p.moveTo(plot.x0, plot.y0); p.lineTo(plot.x0, plot.y1); p.lineTo(plot.x1, plot.y1); p.stroke(); p.restore();
    layout.plot = plot;
    if (data.x && data.x.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'center'; p.textBaseline = 'bottom'; p.fillText(data.x.label, (plot.x0 + plot.x1) / 2, H - 6); p.restore(); }
    if (data.y && data.y.label) { p.save(); p.font = font(11, 500); p.fillStyle = th.text3; p.textAlign = 'left'; p.textBaseline = 'top'; p.fillText(data.y.label, plot.x0, 4); p.restore(); }
    return layout;
  }

  // no layout
  return layout;
}

/** Public chart entry: optionally renders figure chrome (title/subtitle/legend), draggable
 *  label offsets and free annotations; falls back to the plain body when none are present. */
export function drawChart(p, W, H, data, opt, prog = 1, hover = null) {
  const fig = opt && opt.figure;
  const anns = Array.isArray(opt && opt.annotations) ? opt.annotations : [];
  const hasFig = !!(fig && (fig.title || fig.subtitle || (fig.legend && fig.legend.length && fig.showLegend !== false)));
  if ((!hasFig && !anns.length) || !data) return drawChartBody(p, W, H, data, opt, prog, hover);
  const baseTh = opt.theme || getTheme();
  const custom = opt.customTheme || {};
  const th = { ...baseTh, font: resolveFam(opt, baseTh) };
  for (const k of ['bg', 'text1', 'text2', 'text3', 'grid', 'axis']) if (typeof custom[k] === 'string' && custom[k]) th[k] = custom[k];
  const fontScale = opt.fontScale || 1;
  const fam = th.font;
  const f = fig || {};
  const title = f.title || '';
  const subtitle = f.subtitle || '';
  const showTitle = f.showTitle !== false && !!title;
  const showSubtitle = f.showSubtitle !== false && !!subtitle;
  const legend = Array.isArray(f.legend) ? f.legend : [];
  const showLegend = f.showLegend !== false && legend.length > 0;
  const titlePx = (f.titleSize || 22) * fontScale;
  const subPx = (f.subSize || 12) * fontScale;
  const legendPx = (f.legendSize || 12) * fontScale;
  const titleBold = f.titleBold !== false;
  const titleItalic = !!f.titleItalic;
  const legendPos = f.legendPos === 'top' ? 'top' : 'bottom';
  const legendLayout = f.legendLayout === 'col' ? 'col' : 'row';
  // full-canvas background
  const bgFill = opt.bgColor || custom.bg || '';
  p.clearRect ? p.clearRect(0, 0, W, H) : null;
  if (bgFill) { p.save(); p.fillStyle = bgFill; p.fillRect(0, 0, W, H); p.restore(); }
  // reserve bands for title / subtitle / legend
  const titleBand = showTitle ? Math.round(titlePx * 1.32 + 6) : 0;
  const subBand = showSubtitle ? Math.round(subPx * 1.5 + 2) : 0;
  let legendLines = 1;
  if (showLegend && legendLayout === 'row') {
    p.save(); p.font = `500 ${legendPx}px ${fam}`;
    let lx = 28;
    for (const it of legend) {
      const w = 17 + p.measureText(String(it.name || '')).width + 20;
      if (lx + w > W - 24 && lx > 28) { legendLines++; lx = 28; }
      lx += w;
    }
    p.restore();
  }
  const legendBlockH = showLegend ? Math.round((legendLayout === 'col' ? legend.length * (legendPx + 8) : legendLines * (legendPx + 10)) + 10) : 0;
  const topBand = (titleBand || subBand ? 10 + titleBand + subBand : 0) + (showLegend && legendPos === 'top' ? legendBlockH : 0);
  const bottomBand = showLegend && legendPos !== 'top' ? legendBlockH : 0;
  const bodyH = Math.max(80, H - topBand - bottomBand);
  const bodyOpt = { ...opt, _wrapperSkipClear: true, _refW: W, _refH: H };
  const hoverBody = hover ? { x: hover.x, y: hover.y - topBand } : null;
  const layout = (() => {
    p.save();
    p.translate(0, topBand);
    const l = drawChartBody(p, W, bodyH, data, bodyOpt, prog, hoverBody);
    p.restore();
    return l;
  })();
  const labels = {};
  if (layout && layout.labels) {
    for (const k of Object.keys(layout.labels)) { const r = layout.labels[k]; labels[k] = { ...r, y: r.y + topBand }; }
  }
  // ---- figure chrome: title / subtitle / legend (all draggable via labelOffsets)
  const LO = opt.labelOffsets || {};
  const offPx = (key) => { const o = LO[key] || {}; return [(Number(o.dx) || 0) * W, (Number(o.dy) || 0) * H]; };
  p.save();
  if (showTitle) {
    const [ox, oy] = offPx('title');
    const x = 28 + ox, y = 14 + oy;
    p.font = `${titleItalic ? 'italic ' : ''}${titleBold ? 700 : 500} ${titlePx.toFixed(1)}px ${fam}`;
    p.fillStyle = th.text1; p.textAlign = 'left'; p.textBaseline = 'top';
    p.fillText(title, x, y);
    const mw = p.measureText(title).width;
    labels.title = { x: x - 4, y: y - 3, w: mw + 8, h: titlePx * 1.25 + 6 };
  }
  if (showSubtitle) {
    const [ox, oy] = offPx('subtitle');
    const x = 28 + ox, y = 14 + (showTitle ? titleBand : 0) + oy;
    p.font = `500 ${subPx.toFixed(1)}px ${fam}`;
    p.fillStyle = th.text2; p.textAlign = 'left'; p.textBaseline = 'top';
    p.fillText(subtitle, x, y);
    const mw = p.measureText(subtitle).width;
    labels.subtitle = { x: x - 4, y: y - 3, w: mw + 8, h: subPx * 1.3 + 6 };
  }
  if (showLegend) {
    const [ox, oy] = offPx('legend');
    const colors = opt.colors || [];
    p.font = `500 ${legendPx.toFixed(1)}px ${fam}`;
    const baseX = 28 + ox;
    let lx = baseX;
    let ly = legendPos === 'top' ? (14 + titleBand + subBand + 6 + oy) : (H - bottomBand + 8 + oy);
    const bx = baseX, by = ly - 2;
    let maxX = baseX, maxY = ly + legendPx + 2;
    if (legendLayout === 'col') {
      for (let i = 0; i < legend.length; i++) {
        const it = legend[i];
        const col = it.color || colors[i % Math.max(1, colors.length)] || '#2DD4BF';
        p.fillStyle = col; p.fillRect(lx, ly + legendPx * 0.3, 12, Math.max(8, legendPx * 0.78));
        p.fillStyle = th.text2; p.textAlign = 'left'; p.textBaseline = 'top';
        const nm = String(it.name || '');
        p.fillText(nm, lx + 17, ly);
        maxX = Math.max(maxX, lx + 17 + p.measureText(nm).width);
        ly += legendPx + 8;
      }
      maxY = ly + 2;
    } else {
      for (let i = 0; i < legend.length; i++) {
        const it = legend[i];
        const nm = String(it.name || '');
        const w = 17 + p.measureText(nm).width + 20;
        if (lx + w > W - 24 && lx > baseX) { lx = baseX; ly += legendPx + 10; }
        const col = it.color || colors[i % Math.max(1, colors.length)] || '#2DD4BF';
        p.fillStyle = col; p.fillRect(lx, ly + legendPx * 0.3, 12, Math.max(8, legendPx * 0.78));
        p.fillStyle = th.text2; p.textAlign = 'left'; p.textBaseline = 'top';
        p.fillText(nm, lx + 17, ly);
        maxX = Math.max(maxX, lx + 17 + p.measureText(nm).width);
        maxY = Math.max(maxY, ly + legendPx + 2);
        lx += w;
      }
    }
    labels.legend = { x: bx - 4, y: by, w: Math.max(24, maxX - bx + 8), h: Math.max(18, maxY - by + 2) };
  }
  p.restore();
  // ---- free research annotations (draggable text labels, normalized coordinates)
  if (anns.length) {
    p.save();
    for (let i = 0; i < anns.length; i++) {
      const a = anns[i];
      if (!a || a.text === undefined || a.text === null || String(a.text) === '') continue;
      const txt = String(a.text);
      const size = (Number(a.size) || 14) * fontScale;
      const x = (Number(a.x) || 0.5) * W;
      const y = (Number(a.y) || 0.1) * H;
      p.font = `${a.italic ? 'italic ' : ''}${a.bold ? 700 : 600} ${size.toFixed(1)}px ${fam}`;
      p.fillStyle = a.color || th.text1; p.textAlign = 'left'; p.textBaseline = 'top';
      p.fillText(txt, x, y);
      const mw = p.measureText(txt).width;
      labels['ann:' + (a.id !== undefined && a.id !== null ? a.id : i)] = { x: x - 4, y: y - 3, w: mw + 8, h: size * 1.3 + 6 };
    }
    p.restore();
  }
  if (layout) { layout.labels = labels; layout._offY = topBand; }
  return layout;
}

/* ------------------------------------------------------------------ ChartView */
export class ChartView {
  constructor(stageEl, tipEl) {
    this.stage = stageEl;
    this.tip = tipEl;
    this.canvas = document.createElement('canvas');
    stageEl.appendChild(this.canvas);
    this.ctx = canvasPainter(this.canvas.getContext('2d'));
    this.data = null;
    this.opt = { colors: palette('aurora'), hidden: new Set(), theme: getTheme() };
    this.hover = null;
    this.layout = null;
    this.raf = 0;
    this.anim = 0;
    this.animStart = 0;
    this.ro = new ResizeObserver(() => this.schedule());
    this.ro.observe(stageEl);
    this._onMove = (e) => this.handleMove(e);
    this._onLeave = () => { this.hover = null; this.hideTip(); this.schedule(); };
    this.canvas.addEventListener('pointermove', this._onMove);
    this.canvas.addEventListener('pointerleave', this._onLeave);
    this.bindDrag();
  }
  destroy() { this.ro.disconnect(); this.canvas.remove(); cancelAnimationFrame(this.raf); this.canvas.removeEventListener('pointermove', this._onMove); }
  resize() {
    const r = this.stage.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = Math.max(50, Math.floor(r.width));
    this.H = Math.max(50, Math.floor(r.height));
    this.canvas.width = Math.round(this.W * dpr);
    this.canvas.height = Math.round(this.H * dpr);
    this.canvas.style.width = this.W + 'px';
    this.canvas.style.height = this.H + 'px';
    this.dpr = dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  setData(data, opt = {}, animate = true) {
    this.data = data;
    this.opt = { ...this.opt, ...opt };
    this.opt.theme = getTheme();
    if (!this.opt.hidden || !(this.opt.hidden instanceof Set)) this.opt.hidden = new Set();
    this.hover = null;
    this.hideTip();
    this.resize();
    this.anim = 1;
    this.paint();
    if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.animStart = performance.now();
      this.anim = 0;
      this._animating = true;
      if (this._animRaf) cancelAnimationFrame(this._animRaf);
      const tick = (now) => {
        const t = Math.max(0, Math.min(1, (now - this.animStart) / 340));
        this.anim = easeOutCubic(t);
        if (t >= 1) this._animating = false;
        this.paint();
        if (t < 1) this._animRaf = requestAnimationFrame(tick);
      };
      this._animRaf = requestAnimationFrame(tick);
      // safety: always land on the final frame even if rAF is throttled
      clearTimeout(this._animTimer);
      this._animTimer = setTimeout(() => { if (this.data) { this.anim = 1; this._animating = false; this.paint(); } }, 460);
    } else {
      this.anim = 1;
      this._animating = false;
      this.paint();
    }
  }
  setColors(colors) { this.opt.colors = colors; this.paint(); }
  schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.resize(); this.paint(); });
  }
  paint() {
    if (!this.data) return;
    if (this.anim < 1 && this.animStart && performance.now() - this.animStart > 420) { this.anim = 1; this._animating = false; }
    const ctx = this.ctx;
    ctx.save();
    ctx.clearRect(0, 0, this.W, this.H);
    this.layout = drawChart(ctx, this.W, this.H, this.data, this.opt, this.anim, this.hover);
    ctx.restore();
  }
  bindDrag() { /* zoom/pan handled by studio buttons for simplicity */ }
  handleMove(e) {
    const r = this.canvas.getBoundingClientRect();
    this.hover = { x: e.clientX - r.left, y: e.clientY - r.top };
    this.paint();
    const info = this.hitTest(this.hover.x, this.hover.y);
    if (info) this.showTip(info, this.hover.x, this.hover.y); else this.hideTip();
  }
  showTip(info, x, y) {
    if (!this.tip) return;
    const th = this.opt.theme;
    let html = `<div class="chart-tip__t"></div>`;
    for (const row of info.rows) html += `<div class="chart-tip__row"><span class="chart-tip__sw" style="background:${row.color || th.teal}"></span><span></span><span class="chart-tip__v"></span></div>`;
    this.tip.innerHTML = html;
    this.tip.querySelector('.chart-tip__t').textContent = info.title || '';
    const rowsEls = this.tip.querySelectorAll('.chart-tip__row');
    info.rows.forEach((row, i) => {
      const el = rowsEls[i]; if (!el) return;
      el.children[1].textContent = row.name;
      el.children[2].textContent = row.value;
    });
    this.tip.classList.add('is-on');
    const tw = this.tip.offsetWidth, thh = this.tip.offsetHeight;
    let left = x + 16, top = y + 14;
    if (left + tw > this.W - 6) left = x - tw - 14;
    if (top + thh > this.H - 6) top = y - thh - 12;
    this.tip.style.left = Math.max(4, left) + 'px';
    this.tip.style.top = Math.max(4, top) + 'px';
  }
  hideTip() { if (this.tip) this.tip.classList.remove('is-on'); }
  hitTest(x, y) {
    const d = this.data, L = this.layout;
    if (!d || !L) return null;
    y -= L._offY || 0;
    const kind = d.kind || d.type;
    const cats = d.categories || [];
    const hidden = this.opt.hidden || new Set();
    const visible = (d.series || []).filter((s, i) => !hidden.has(i));
    const colorOf = (idx) => (this.opt.colors || [])[idx % (this.opt.colors || ['#2DD4BF']).length];
    if (kind === 'pie' || kind === 'doughnut') {
      if (!L.slices) return null;
      const dx = x - L.cx, dy = y - L.cy;
      const dist = Math.hypot(dx, dy);
      if (dist > L.R || dist < L.r0) return null;
      let a = Math.atan2(dy, dx);
      if (a < -Math.PI / 2) a += Math.PI * 2;
      const s = L.slices.find((sl) => a >= sl.a0 && a <= sl.a1);
      if (!s) return null;
      return { title: String(cats[s.i] || ''), rows: [{ name: (visible[0] && visible[0].name) || '', value: `${fmtValue(visible[0].values[s.i])} (${(s.frac * 100).toFixed(1)}%)`, color: s.color }] };
    }
    if (kind === 'heatmap') {
      const p = L.plot; if (!p) return null;
      const j = Math.floor((x - p.x0) / L.cellW), i = Math.floor((y - p.y0) / L.cellH);
      if (i < 0 || j < 0 || i >= L.k || j >= L.k) return null;
      return { title: `${cats[i]} × ${cats[j]}`, rows: [{ name: 'Pearson r', value: (d.matrix[i][j]).toFixed(3), color: d.matrix[i][j] >= 0 ? colorOf(0) : this.opt.theme.danger }] };
    }
    if (kind === 'funnel') {
      if (!L.segs) return null;
      const s = L.segs.find((g) => y >= g.y0 && y <= g.y1);
      if (!s) return null;
      return { title: String(cats[s.i] || ''), rows: [{ name: (visible[0] && visible[0].name) || '', value: fmtValue(s.value), color: colorOf(s.i) }] };
    }
    if (kind === 'treemap') {
      if (!L.rects) return null;
      const r = L.rects.find((g) => x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h);
      if (!r) return null;
      return { title: String(cats[r.i] || ''), rows: [{ name: (visible[0] && visible[0].name) || '', value: `${fmtValue(r.v)} (${(r.v / Math.max(1e-12, (visible[0] ? visible[0].values.reduce((a, b) => a + Math.abs(b), 0) : 1)) * 100).toFixed(1)}%)`, color: r.color }] };
    }
    if (kind === 'gauge' || kind === 'candlestick') return null;
    if (kind === 'radar') {
      if (!L.cx) return null;
      const dx = x - L.cx, dy = y - L.cy;
      if (Math.hypot(dx, dy) > L.R + 20) return null;
      let a = Math.atan2(dy, dx) + Math.PI / 2; if (a < 0) a += Math.PI * 2;
      const idx = Math.round((a / (Math.PI * 2)) * L.k) % L.k;
      return { title: String(cats[idx] || ''), rows: visible.map((s, si) => ({ name: s.name, value: (s.values[idx] ?? 0).toFixed(3), color: colorOf(si) })) };
    }
    if (kind === 'scatter' || kind === 'bubble') {
      const s0 = visible[0]; if (!s0 || !L.plot) return null;
      const px = L.xScale, py = L.yScatter;
      const ys = (s0.extra && s0.extra.lo) || [];
      let best = -1, bd = 14 * 14;
      for (let i = 0; i < s0.values.length; i++) {
        const ddx = px(s0.values[i]) - x, ddy = py(ys[i]) - y;
        const dd = ddx * ddx + ddy * ddy;
        if (dd < bd) { bd = dd; best = i; }
      }
      if (best < 0) return null;
      return { title: `${d.meta && d.meta.x ? d.meta.x : 'x'} / ${d.meta && d.meta.y ? d.meta.y : 'y'}`, rows: [{ name: d.meta.x || 'x', value: fmtValue(s0.values[best]), color: colorOf(0) }, { name: d.meta.y || 'y', value: fmtValue(ys[best]), color: colorOf(1) }] };
    }
    if (kind === 'histogram') {
      const p = L.plot; if (!p || !L.xScale) return null;
      const vx = (x - p.x0) / (p.x1 - p.x0) * ((this.data.x.max - this.data.x.min) || 1) + (this.data.x.min || 0);
      const s0 = visible[0]; if (!s0) return null;
      const bw = d.meta && d.meta.bin_width ? d.meta.bin_width : 1;
      const i = Math.max(0, Math.min(s0.values.length - 1, Math.floor((vx - (d.meta.lo || 0)) / (bw || 1))));
      return { title: `${fmtValue((d.meta.lo || 0) + i * bw)} ~ ${fmtValue((d.meta.lo || 0) + (i + 1) * bw)}`, rows: [{ name: d.meta.cumulative ? 'cumulative' : (d.y.label || 'count'), value: fmtValue(s0.values[i]), color: colorOf(0) }] };
    }
    if (kind === 'box') {
      const s0 = visible[0]; const five = (s0 && s0.extra && s0.extra.five) || [];
      const p = L.plot; if (!p || !L.band) return null;
      const i = Math.floor((x - p.x0) / L.band);
      if (i < 0 || i >= five.length) return null;
      const f = five[i];
      return { title: String(cats[i] || ''), rows: [
        { name: 'max', value: fmtValue(f.max), color: colorOf(i) }, { name: 'Q3', value: fmtValue(f.q3), color: colorOf(i) },
        { name: 'median', value: fmtValue(f.med), color: colorOf(i) }, { name: 'Q1', value: fmtValue(f.q1), color: colorOf(i) }, { name: 'min', value: fmtValue(f.min), color: colorOf(i) },
      ] };
    }
    // generic cartesian: locate x index
    const p = L.plot; if (!p) return null;
    if (x < p.x0 - 10 || x > p.x1 + 10) return null;
    let idx = -1, title = '';
    if (L.isCat && cats.length) {
      idx = Math.floor((x - p.x0) / L.band);
      if (idx < 0 || idx >= cats.length) return null;
      title = String(cats[idx]);
    } else if (kind === 'fan' || kind === 'convergence' || kind === 'cdf' || (kind === 'line' || kind === 'area')) {
      const s0 = visible[0]; if (!s0) return null;
      const xs = (s0.extra && (s0.extra.x || s0.extra.xvals)) || s0.values.map((_, i) => i);
      const xv = L.isCat ? 0 : (() => {
        const xsMin = Math.min(...xs), xsMax = Math.max(...xs);
        return xsMin + ((x - p.x0) / (p.x1 - p.x0)) * (xsMax - xsMin || 1);
      })();
      let bi = 0, bd = Infinity;
      xs.forEach((v, i) => { const dd = Math.abs(v - xv); if (dd < bd) { bd = dd; bi = i; } });
      idx = bi; title = `x = ${fmtTick(xs[bi])}`;
    } else if (kind === 'barh' || kind === 'lollipop') {
      idx = Math.floor((y - p.y0) / ((p.y1 - p.y0) / Math.max(1, (visible[0] ? visible[0].values.length : 1))));
      if (idx < 0 || idx >= cats.length) return null;
      title = String(cats[idx]);
    } else {
      idx = Math.floor((x - p.x0) / Math.max(1e-6, (p.x1 - p.x0) / Math.max(1, (visible[0] ? visible[0].values.length : 1))));
      if (idx < 0) idx = 0;
      title = (d.x && d.x.label) || '';
    }
    const rows = [];
    if (kind === 'combo') {
      const rmax = L.maxRight;
      visible.forEach((s, si) => rows.push({ name: s.name, value: fmtValue(s.values[idx]), color: colorOf(si) }));
    } else {
      visible.forEach((s, si) => {
        const v = s.values[idx];
        if (v !== undefined) rows.push({ name: s.name, value: fmtValue(v), color: colorOf(si) });
      });
    }
    if (!rows.length) return null;
    return { title, rows };
  }
  /** Build an offscreen canvas at target pixel resolution (logical layout scaled by k). */
  exportCanvas(cfg = {}) {
    const opt = this.opt || {};
    const targetW = Math.max(320, Math.round(cfg.width || 1920));
    const targetH = Math.max(240, Math.round(cfg.height || 1080));
    const logicalW = 1280;
    const k = targetW / logicalW;
    const LW = logicalW;
    const LH = targetH / k;
    const c = document.createElement('canvas');
    c.width = targetW; c.height = targetH;
    const ctx = canvasPainter(c.getContext('2d'));
    ctx.scale(k, k);
    const base = opt.theme || getTheme();
    const th = { ...base };
    const custom = opt.customTheme || {};
    for (const key of ['bg', 'text1', 'text2', 'text3', 'grid', 'axis']) if (custom[key]) th[key] = custom[key];
    const bg = cfg.transparent ? null : (opt.bgColor || th.bg || th.elev || '#0B1220');
    if (bg) { ctx.save(); ctx.fillStyle = bg; ctx.fillRect(0, 0, LW, LH); ctx.restore(); } else { ctx.clearRect(0, 0, LW, LH); }
    let fig = opt.figure ? { ...opt.figure } : null;
    if (!fig && (cfg.title || cfg.subtitle || (cfg.legend && cfg.legend.length))) {
      fig = {
        title: cfg.title || '', subtitle: cfg.subtitle || '', legend: cfg.legend || [],
        showLegend: cfg.legendShow !== false, legendPos: cfg.legendPos || 'bottom', legendLayout: cfg.legendLayout || 'row',
        legendSize: cfg.legendSize || 12, titleSize: cfg.titleSize || 24, subSize: cfg.subSize || 13,
      };
    }
    if (fig) {
      if (cfg.includeTitle === false) { fig.showTitle = false; fig.showSubtitle = false; }
      if (cfg.includeLegend === false) fig.showLegend = false;
    }
    // keep figure chrome inside logical bounds even when export height is smaller than the screen layout
    if (this.data) drawChart(ctx, LW, LH, this.data, { ...opt, figure: fig, theme: th, zoom: 1, hidden: new Set() }, 1, null);
    return c;
  }
  /** Export PNG or JPEG at a custom pixel resolution (scientific presets). */
  exportImage(cfg = {}) {
    const c = this.exportCanvas(cfg);
    const mime = cfg.mime || 'image/png';
    return mime === 'image/jpeg' ? c.toDataURL('image/jpeg', 0.95) : c.toDataURL('image/png');
  }
  /** legacy PNG export (2x, min 2000x1200) */
  exportPNG() { return this.exportImage({ width: Math.max(2000, (this.W || 800) * 2), height: Math.max(1200, (this.H || 520) * 2) }); }
  /** export SVG text using the same scene (vector, resolution independent) */
  exportSVG(cfg = {}) {
    const base = this.opt.theme || getTheme();
    const th = { ...base };
    const custom = this.opt.customTheme || {};
    for (const k of ['bg', 'text1', 'text2', 'text3', 'grid', 'axis']) if (custom[k]) th[k] = custom[k];
    let W = this.W || 800, H = this.H || 520;
    if (cfg.width) { W = cfg.width; H = cfg.height || Math.round(cfg.width * (H / (this.W || 800))); }
    const sctx = new SvgCtx(W, H);
    sctx.bg = cfg.transparent ? 'none' : (this.opt.bgColor || th.bg || th.elev);
    let fig = this.opt.figure ? { ...this.opt.figure } : null;
    if (fig) {
      if (cfg.includeTitle === false) { fig.showTitle = false; fig.showSubtitle = false; }
      if (cfg.includeLegend === false) fig.showLegend = false;
    }
    drawChart(sctx, W, H, this.data, { ...this.opt, theme: th, figure: fig, zoom: 1, hidden: new Set() }, 1, null);
    return sctx.finish();
  }
}

/**
 * Offscreen render of the chart body only (no title / legend), on the given background colour.
 * Pure function: reuses `drawChart` on a detached canvas; none of the ChartView export paths
 * (`exportCanvas` / `exportImage` / `exportSVG`) are touched.
 * @param {object} data ChartData
 * @param {object} opt draw options (theme, colors, bgColor, ...)
 * @param {{width?:number,height?:number}} cfg target pixel size (default 1200×750)
 */
export function chartToCanvas(data, opt = {}, cfg = {}) {
  const w = Math.max(160, Math.round(cfg.width || 1200));
  const h = Math.max(100, Math.round(cfg.height || Math.round(w * 0.625)));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = canvasPainter(c.getContext('2d'));
  const k = w / 1280;
  ctx.scale(k, k);
  drawChart(ctx, 1280, h / k, data, { ...opt, zoom: 1, hidden: new Set() }, 1, null);
  return c;
}
