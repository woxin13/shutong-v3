// PDF report model + page rasteriser (F2b).
//
// Pure-ish module: `pickReportCharts` / `buildReportModel` only read `state` (no commands, no store
// writes); `renderReportPages` renders one A4 page per canvas and only calls `chart_data`.
// MUST NOT import `actions.js` (that would create a module cycle).

import { t, getLang } from '../i18n.js';
import { call } from '../api.js';
import { chartToCanvas } from '../charts/render.js';
import { recommendOrder } from '../studio/studio.js';

/* ------------------------------------------------------------------ page geometry */
export const PAGE_W = 1240;
export const PAGE_H = 1754;
export const MARGIN = 106;                                   // A4 150DPI + 18mm
export const CONTENT_W = PAGE_W - 2 * MARGIN;                // 1028
export const CONTENT_H = PAGE_H - 2 * MARGIN;                // 1542
export const FONT_BODY = 20;                                 // 10pt @150DPI (minimum body size)
export const TABLE_HEAD_H = 26;
export const TABLE_ROW_H = 22;
export const SECTION_H = 64;
export const FOOTER_H = 44;
export const ROWS_PER_PAGE = Math.floor((CONTENT_H - SECTION_H - TABLE_HEAD_H - FOOTER_H) / TABLE_ROW_H); // 64
export const CHART_W = CONTENT_W;
export const CHART_H = Math.round((CHART_W * 10) / 16);      // 643 (16:10)
export const CHARTS_PER_PAGE = 2;
export const MAX_PAGES = 30;

/** Print theme: a fixed light ("paper") theme so the PDF looks the same in ink and paper UI modes. */
export const PRINT_THEME = {
  bg: '#FFFFFF', text1: '#111827', text2: '#374151', text3: '#6B7280',
  grid: 'rgba(17,24,39,0.10)', axis: 'rgba(17,24,39,0.35)', elev: '#FFFFFF', canvas: '#FFFFFF',
  teal: '#0D9488', indigo: '#4F46E5', sky: '#0284C7', warning: '#B45309', danger: '#BE123C', success: '#047857',
  isPaper: true, font: '"Microsoft YaHei UI","Segoe UI",system-ui,sans-serif', mono: '"Cascadia Mono",Consolas,monospace',
};
/** First four colours of `palette('aurora', 'paper')`. */
export const PRINT_COLORS = ['#0D9488', '#4F46E5', '#0284C7', '#D97706'];

/* ------------------------------------------------------------------ small helpers */
function fmtInt(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  return Math.round(v).toLocaleString('en-US');
}

function truncate(s, n) {
  const str = String(s === undefined || s === null ? '' : s);
  const chars = Array.from(str);
  if (chars.length <= n) return str;
  return chars.slice(0, Math.max(0, n - 1)).join('') + '…';
}

function stem(path) {
  const s = String(path || '').trim();
  if (!s) return '';
  const base = s.split(/[\\/]/).pop() || '';
  return base.toLowerCase().endsWith('.stproj') ? base.slice(0, -7) : base;
}

function localDate() {
  const d = new Date();
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function engineDisplay(e) {
  const key = 'engine.' + (e || '');
  const v = t(key);
  return v === key ? (e || '') : v;
}

function ellipsize(ctx, text, maxW) {
  const s = String(text === undefined || text === null ? '' : text);
  if (!(maxW > 0)) return '';
  if (ctx.measureText(s).width <= maxW) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(s.slice(0, mid) + '…').width <= maxW) lo = mid; else hi = mid - 1;
  }
  return s.slice(0, lo) + '…';
}

/* ------------------------------------------------------------------ model */
/** Pick up to 4 result-backed chart types in recommendation order (always ≥ 1). */
export function pickReportCharts(state) {
  const s = state || {};
  const r = s.results || {};
  const variable = (r.variables && r.variables[0]) || '';
  const types = (s.catalog && s.catalog.types) || {};
  const out = [];
  for (const ty of recommendOrder() || []) {
    if (out.length >= 4) break;
    const info = types[ty];
    if (!info) continue;
    if (!(info.sources || []).includes('result')) continue;
    if (out.some((x) => x.type === ty)) continue;
    out.push({ type: ty, title: t('chart.t.' + ty), variable });
  }
  if (!out.length) out.push({ type: 'histogram', title: t('chart.t.histogram'), variable });
  return out;
}

/** Synchronous, read-only snapshot of everything the report prints. */
export function buildReportModel(state) {
  const s = state || {};
  const r = s.results || {};
  const meta = r.meta || {};
  const info = s.info || {};
  const schema = s.schema || {};
  const params = s.params || {};
  const en = getLang() === 'en';

  const dataset = schema.dataset || '';
  const project = stem(s.projectPath || '');
  const title = project || dataset;

  const rows = (r.rows || [])
    .filter((x) => !String((x && x.metric_key) || '').startsWith('algo:'))
    .map((x) => ({
      variable: x.variable || '',
      label: en ? (x.label_en || x.label || '') : (x.label || ''),
      display: x.display === undefined || x.display === null ? '' : String(x.display),
    }));

  const charts = pickReportCharts(s);

  const algo = (r.algo_metrics && r.algo_metrics.length)
    ? {
      name: meta.algorithm || '',
      rows: r.algo_metrics.map((m) => ({
        label: en ? (m.label_en || m.label) : (m.label || ''),
        group: m.group || '',
        display: m.display === undefined || m.display === null ? '' : String(m.display),
        note: en ? (m.note_en || m.note || '') : (m.note || ''),
      })),
    }
    : null;

  const mode = meta.mode || 'fit';
  const modeKey = 'pdf.mode_' + mode;
  const modeLabel = t(modeKey);
  const p = [{ label: t('pdf.params_mode'), value: modeLabel === modeKey ? mode : modeLabel }];
  if (mode === 'algorithm') p.push({ label: t('pdf.params_algorithm'), value: meta.algorithm || '' });
  if (mode === 'formula') p.push({ label: t('pdf.params_formula'), value: truncate(meta.formula_expr || '', 80) });
  p.push({ label: t('pdf.params_iters'), value: fmtInt(meta.n_trials) });
  p.push({ label: t('pdf.params_seed'), value: meta.seed_used === undefined || meta.seed_used === null ? '' : String(meta.seed_used) });
  p.push({ label: t('pdf.params_engine'), value: engineDisplay(meta.sampling_engine) });
  p.push({ label: t('pdf.params_confidence'), value: `${params.confidence === undefined || params.confidence === null ? '' : params.confidence}%` });
  p.push({ label: t('pdf.params_elapsed'), value: `${fmtInt(meta.elapsed_ms)} ms` });
  if (meta.ran_at) p.push({ label: t('pdf.params_ran_at'), value: String(meta.ran_at) });

  const summaryPages = rows.length ? Math.ceil(rows.length / ROWS_PER_PAGE) : 0;
  const chartPages = Math.ceil(charts.length / CHARTS_PER_PAGE);
  const algoPages = algo ? Math.max(1, Math.ceil(algo.rows.length / ROWS_PER_PAGE)) : 0;

  return {
    version: info.version || '',
    dataset,
    project,
    title,
    date: localDate(),
    params: p,
    rows,
    charts,
    algo,
    counts: { summaryPages, chartPages, algoPages },
    pageCount: 1 + summaryPages + chartPages + algoPages,
  };
}

/* ------------------------------------------------------------------ drawing primitives */
function drawCover(ctx, model) {
  const th = PRINT_THEME;
  const ff = th.font;
  const x = MARGIN;
  let y = MARGIN + 40;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  // brand line
  ctx.save();
  ctx.fillStyle = th.teal;
  ctx.font = `600 28px ${ff}`;
  ctx.fillText(`${t('app.name')} V${model.version}`, x, y);
  ctx.restore();
  y += Math.round(28 * 1.5);

  // main title (wraps to at most 2 lines)
  ctx.save();
  ctx.fillStyle = th.text1;
  ctx.font = `700 44px ${ff}`;
  for (const ln of wrapLines(ctx, model.title || '', CONTENT_W, 2)) {
    ctx.fillText(ln, x, y);
    y += Math.round(44 * 1.35);
  }
  ctx.restore();
  y += 8;

  // subtitle
  ctx.save();
  ctx.fillStyle = th.text2;
  ctx.font = `400 28px ${ff}`;
  ctx.fillText(t('pdf.cover_subtitle'), x, y);
  ctx.restore();
  y += Math.round(28 * 1.5);

  // divider
  ctx.save();
  ctx.fillStyle = th.grid;
  ctx.fillRect(x, y, CONTENT_W, 2);
  ctx.restore();
  y += 26;

  ctx.save();
  ctx.fillStyle = th.text1;
  ctx.font = `400 22px ${ff}`;
  ctx.fillText(`${t('pdf.label_dataset')}：${ellipsize(ctx, model.dataset, CONTENT_W - 140)}`, x, y);
  ctx.restore();
  y += Math.round(22 * 1.5);

  ctx.save();
  ctx.fillStyle = th.text3;
  ctx.font = `400 20px ${ff}`;
  ctx.fillText(`${t('pdf.label_date')}：${model.date}`, x, y);
  ctx.restore();
  y += Math.round(20 * 1.5) + 10;

  ctx.save();
  ctx.fillStyle = th.text1;
  ctx.font = `700 22px ${ff}`;
  ctx.fillText(t('pdf.label_params'), x, y);
  ctx.restore();
  y += Math.round(22 * 1.5);

  for (const row of model.params) {
    if (y > PAGE_H - MARGIN - 26) break;
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `400 ${FONT_BODY}px ${ff}`;
    const labelTxt = `${row.label}：`;
    ctx.fillStyle = th.text3;
    ctx.fillText(labelTxt, x, y);
    const lw = ctx.measureText(labelTxt).width;
    ctx.fillStyle = th.text1;
    ctx.fillText(ellipsize(ctx, row.value, CONTENT_W - lw), x + lw, y);
    ctx.restore();
    y += Math.round(FONT_BODY * 1.5);
  }
}

/** Greedy character wrap into at most `maxLines` lines; the last line is ellipsized when cut. */
function wrapLines(ctx, text, maxW, maxLines) {
  const s = String(text === undefined || text === null ? '' : text);
  const out = [];
  let cur = '';
  let cut = false;
  for (const ch of s) {
    const next = cur + ch;
    if (cur && ctx.measureText(next).width > maxW) {
      out.push(cur);
      cur = ch;
      if (out.length >= maxLines) { cut = true; break; }
    } else {
      cur = next;
    }
  }
  if (!cut && cur) out.push(cur);
  if (out.length > maxLines) { out.length = maxLines; cut = true; }
  if (cut && out.length) out[out.length - 1] = ellipsize(ctx, out[out.length - 1] + '…', maxW);
  return out;
}

function drawSectionTitle(ctx, text, y) {
  ctx.save();
  ctx.fillStyle = PRINT_THEME.text1;
  ctx.font = `700 26px ${PRINT_THEME.font}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(text, MARGIN, y);
  ctx.restore();
  return y + SECTION_H;
}

/**
 * Draw a table. `cols`: [{ label, w }]; `rows`: string[][].
 * Returns the y coordinate just below the last drawn row.
 */
function drawTable(ctx, x, y, cols, rows, opts = {}) {
  const th = PRINT_THEME;
  const ff = th.font;
  const totalW = cols.reduce((a, c) => a + c.w, 0);

  ctx.save();
  ctx.fillStyle = 'rgba(17,24,39,0.06)';
  ctx.fillRect(x, y, totalW, TABLE_HEAD_H);
  ctx.fillStyle = th.text2;
  ctx.font = `700 ${FONT_BODY}px ${ff}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  let cx = x;
  for (const c of cols) {
    ctx.fillText(ellipsize(ctx, c.label, c.w - 16), cx + 8, y + TABLE_HEAD_H / 2);
    cx += c.w;
  }
  ctx.restore();
  y += TABLE_HEAD_H;

  for (let ri = 0; ri < rows.length; ri++) {
    const r = rows[ri];
    ctx.save();
    if (ri % 2 === 1) {
      ctx.fillStyle = 'rgba(17,24,39,0.03)';
      ctx.fillRect(x, y, totalW, TABLE_ROW_H);
    }
    ctx.fillStyle = th.text1;
    ctx.font = `400 ${FONT_BODY}px ${ff}`;
    ctx.textBaseline = 'middle';
    let cx2 = x;
    for (let i = 0; i < cols.length; i++) {
      const w = cols[i].w;
      const alignRight = Array.isArray(opts.rightCols) && opts.rightCols.includes(i);
      ctx.textAlign = alignRight ? 'right' : 'left';
      const tx = alignRight ? cx2 + w - 8 : cx2 + 8;
      const cell = r[i] === undefined || r[i] === null ? '' : String(r[i]);
      ctx.fillText(ellipsize(ctx, cell, w - 16), tx, y + TABLE_ROW_H / 2);
      cx2 += w;
    }
    ctx.restore();
    y += TABLE_ROW_H;
  }
  return y;
}

function drawAlgoBadge(ctx, name) {
  if (!name) return;
  const th = PRINT_THEME;
  ctx.save();
  ctx.font = `600 ${FONT_BODY}px ${th.font}`;
  const label = ellipsize(ctx, name, 280);
  const tw = ctx.measureText(label).width;
  const w = tw + 24;
  const x = MARGIN + CONTENT_W - w;
  const y = MARGIN + 2;
  ctx.fillStyle = 'rgba(13,148,136,0.12)';
  ctx.beginPath();
  ctx.moveTo(x + 8, y);
  ctx.lineTo(x + w - 8, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + 8);
  ctx.lineTo(x + w, y + 30);
  ctx.lineTo(x, y + 30);
  ctx.lineTo(x, y + 8);
  ctx.quadraticCurveTo(x, y, x + 8, y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = th.text1;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + 12, y + 16);
  ctx.restore();
}

function printOpt() {
  return {
    theme: PRINT_THEME, colors: PRINT_COLORS, bgColor: '#FFFFFF', fontFamily: 'sans',
    showGrid: true, gridOpacity: 1, showPoints: true, lineWidth: 2.2, barGap: 22, barOpacity: 1, dataLabels: false,
  };
}

function reqOf(c) {
  return {
    type: c.type, source: 'result', variable: c.variable, bins: 30, kde: true,
    cumulative: c.type === 'cdf', sort: 'none', top_n: 0, palette: 'aurora', refs: null,
  };
}

/* ------------------------------------------------------------------ rasterise */
/**
 * Render the whole report into JPEG (base64, no `data:` prefix) pages.
 * @returns {Promise<{pages: string[], width: number, height: number}>}
 */
export async function renderReportPages(model) {
  // Fetch + render the chart images first (a failing chart is simply skipped).
  const images = [];
  for (const c of model.charts || []) {
    try {
      const data = await call('chart_data', { req: reqOf(c) });
      images.push(chartToCanvas(data, printOpt(), { width: CHART_W, height: CHART_H }));
    } catch (e) { images.push(null); }
  }

  const canv = document.createElement('canvas');
  canv.width = PAGE_W;
  canv.height = PAGE_H;
  const ctx = canv.getContext('2d');
  const ff = PRINT_THEME.font;
  const pages = [];
  const total = model.pageCount;

  const startPage = () => {
    ctx.save();
    ctx.fillStyle = PRINT_THEME.bg;
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.restore();
  };
  const drawFooter = (i) => {
    ctx.save();
    ctx.fillStyle = PRINT_THEME.text3;
    ctx.font = `400 ${FONT_BODY}px ${ff}`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(`${t('app.name')} V${model.version} · ${model.dataset}`, MARGIN, PAGE_H - MARGIN + 14);
    ctx.textAlign = 'right';
    ctx.fillText(t('pdf.page_n', { i: i + 1, n: total }), PAGE_W - MARGIN, PAGE_H - MARGIN + 14);
    ctx.restore();
  };
  const emit = async (i, withFooter) => {
    if (withFooter) drawFooter(i);
    pages.push(canv.toDataURL('image/jpeg', 0.9).split(',')[1]);
    // Yield so the UI can repaint between pages (large page counts stay responsive).
    await new Promise((r) => setTimeout(r, 0));
  };

  /* ---- cover (page 1, no footer) ---- */
  startPage();
  drawCover(ctx, model);
  await emit(0, false);

  /* ---- summary table pages ---- */
  const sumCols = [
    { label: t('pdf.col_variable'), w: 240 },
    { label: t('pdf.col_metric'), w: 460 },
    { label: t('pdf.col_value'), w: 328 },
  ];
  for (let p = 0; p < model.counts.summaryPages; p++) {
    const i = pages.length;
    startPage();
    let y = drawSectionTitle(ctx, t('pdf.sec_summary') + (p > 0 ? ' ' + t('pdf.cont') : ''), MARGIN);
    const slice = model.rows.slice(p * ROWS_PER_PAGE, (p + 1) * ROWS_PER_PAGE);
    drawTable(ctx, MARGIN, y, sumCols, slice.map((r) => [r.variable, r.label, r.display]), { rightCols: [2] });
    await emit(i, true);
  }

  /* ---- chart pages ---- */
  for (let p = 0; p < model.counts.chartPages; p++) {
    const i = pages.length;
    startPage();
    let y = drawSectionTitle(ctx, t('pdf.sec_charts') + (p > 0 ? ' ' + t('pdf.cont') : ''), MARGIN);
    for (let k = 0; k < CHARTS_PER_PAGE; k++) {
      const ci = p * CHARTS_PER_PAGE + k;
      if (ci >= model.charts.length) break;
      const img = images[ci];
      if (!img) continue;                       // failed chart → no empty frame
      const chart = model.charts[ci];
      const titleTxt = `${chart.title} · ${chart.variable}`;
      ctx.save();
      ctx.fillStyle = PRINT_THEME.text1;
      ctx.font = `700 ${FONT_BODY}px ${ff}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(ellipsize(ctx, titleTxt, CONTENT_W), MARGIN, y);
      ctx.restore();
      y += FONT_BODY + 10;
      if (y + CHART_H > PAGE_H - MARGIN) break;
      ctx.drawImage(img, MARGIN, y, CHART_W, CHART_H);
      y += CHART_H + 24;
    }
    await emit(i, true);
  }

  /* ---- algorithm metrics pages ---- */
  if (model.algo) {
    const algoCols = [
      { label: t('pdf.col_metric'), w: 300 },
      { label: t('pdf.col_group'), w: 150 },
      { label: t('pdf.col_value'), w: 180 },
      { label: t('pdf.col_note'), w: 398 },
    ];
    for (let p = 0; p < model.counts.algoPages; p++) {
      const i = pages.length;
      startPage();
      let y = drawSectionTitle(ctx, t('pdf.sec_algo') + (p > 0 ? ' ' + t('pdf.cont') : ''), MARGIN);
      drawAlgoBadge(ctx, model.algo.name);
      const slice = model.algo.rows.slice(p * ROWS_PER_PAGE, (p + 1) * ROWS_PER_PAGE);
      drawTable(ctx, MARGIN, y, algoCols, slice.map((m) => [m.label, m.group, m.display, truncate(m.note, 24)]), { rightCols: [2] });
      await emit(i, true);
    }
  }

  return { pages, width: PAGE_W, height: PAGE_H };
}
