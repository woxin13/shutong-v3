// Chart Studio: full-screen overlay with data source / chart type / canvas / properties.

import { h, qs, clear, debounce, fmt } from '../dom.js';
import { state, on } from '../store.js';
import { t, getLang, distLabel } from '../i18n.js';
import { icon, CHART_ICONS } from '../icons.js';
import { badge, switchEl } from '../widgets.js';
import { toast, pushLayer, closePopover, openModal } from '../layers.js';
import { call, currentWindow } from '../api.js';
import * as A from '../actions.js';
import { ChartView, getTheme } from '../charts/render.js';
import { palette, paletteNames } from '../charts/palettes.js';

let overlay = null;
let offs = [];
let curTitleText = '';
let curSubtitleText = '';

/* Research-grade font stacks (Latin + CJK). Keys match the studio font selector. */
const FONT_STACKS = [
  ['msyh', '微软雅黑 / Microsoft YaHei', '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif'],
  ['simsun', '宋体 / SimSun', '"Times New Roman","SimSun","Songti SC","Noto Serif CJK SC",serif'],
  ['simhei', '黑体 / SimHei', '"Arial","SimHei","Heiti SC","Microsoft YaHei",sans-serif'],
  ['kaiti', '楷体 / KaiTi', '"KaiTi","Kaiti SC","STKaiti","Microsoft YaHei",serif'],
  ['fangsong', '仿宋 / FangSong', '"FangSong","STFangsong","SimSun",serif'],
  ['dengxian', '等线 / DengXian', '"DengXian","Microsoft YaHei",sans-serif'],
  ['sourcehan', '思源宋体 / Noto Serif SC', '"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif'],
  ['times', 'Times New Roman', '"Times New Roman","Liberation Serif",Georgia,serif'],
  ['georgia', 'Georgia', 'Georgia,"Times New Roman",serif'],
  ['cambria', 'Cambria', 'Cambria,Georgia,"Times New Roman",serif'],
  ['garamond', 'Garamond', 'Garamond,"Times New Roman",serif'],
  ['palatino', 'Palatino', '"Palatino Linotype","Book Antiqua",Palatino,serif'],
  ['arial', 'Arial / Helvetica', 'Arial,Helvetica,"Microsoft YaHei",sans-serif'],
  ['segoe', 'Segoe UI', '"Segoe UI","Microsoft YaHei",sans-serif'],
  ['calibri', 'Calibri', 'Calibri,"Segoe UI","Microsoft YaHei",sans-serif'],
  ['verdana', 'Verdana', 'Verdana,Geneva,"Microsoft YaHei",sans-serif'],
  ['consolas', 'Consolas / 等宽', 'Consolas,"Cascadia Mono","Microsoft YaHei",monospace'],
  ['courier', 'Courier New', '"Courier New",Consolas,monospace'],
];
function fontStackOf(key) {
  const f = FONT_STACKS.find((x) => x[0] === key);
  if (f) return f[2];
  if (key === 'serif' || key === 'mono' || key === 'sans') return key;
  return FONT_STACKS[0][2];
}

/* One-click journal-style presets (palette + typography + grid/axis styling). */
const STYLE_PRESETS = {
  nature: { palette: 'npg', font: 'arial', fontScale: 100, tick: 10, titleSize: 18, subSize: 11, axisSize: 10, legendSize: 10, titleBold: true, gridStyle: 'solid', gridOpacity: 55, axisWidth: 1, lineWidth: 2.2, showPoints: true, tickCount: 6, xTickRotate: 0, legendPos: 'top' },
  science: { palette: 'aaas', font: 'times', fontScale: 100, tick: 10, titleSize: 19, subSize: 11, axisSize: 11, legendSize: 10, titleBold: true, gridStyle: 'solid', gridOpacity: 45, axisWidth: 1, lineWidth: 2.0, showPoints: true, tickCount: 6, xTickRotate: 0, legendPos: 'top' },
  ieee: { palette: 'mono', font: 'times', fontScale: 100, tick: 10, titleSize: 17, subSize: 10, axisSize: 10, legendSize: 10, titleBold: true, gridStyle: 'dashed', gridOpacity: 50, axisWidth: 1, lineWidth: 1.8, showPoints: true, tickCount: 6, xTickRotate: 0, legendPos: 'bottom' },
  colorblind: { palette: 'okabe_ito', font: 'msyh', fontScale: 100, tick: 11, titleSize: 20, subSize: 12, axisSize: 11, legendSize: 11, titleBold: true, gridStyle: 'solid', gridOpacity: 55, axisWidth: 1, lineWidth: 2.4, showPoints: true, tickCount: 6, xTickRotate: 0, legendPos: 'bottom' },
};

const st = {
  type: 'histogram', source: 'result', variable: null, xVariable: null, palette: 'aurora',
  bins: 30, kde: true, cumulative: false, refs: { mean: true, var_lower: false, threshold: false, median: false },
  hidden: new Set(), zoom: 1,
  legend: { show: true, pos: 'bottom', layout: 'row', size: 12 },
  style: { showGrid: true, gridX: false, gridOpacity: 100, gridStyle: 'solid', lineWidth: 2.2, showPoints: true, gridWidth: 1, axisWidth: 1, zeroLine: true, barRadius: 3, barGap: 22, barOpacity: 90, smooth: true, lineDash: 'solid', markerShape: 'circle', markerSize: 2.6, areaOpacity: 16, dataLabels: false, dataLabelSize: 10, dataLabelDecimals: 2, axisTitleX: '', axisTitleY: '', tickCount: 6, xTickRotate: 0 },
  font: { family: 'msyh', scale: 100, tick: 11, titleSize: 20, subSize: 12, axisSize: 11, titleBold: true, titleItalic: false },
  title: '', subtitle: '', figure: { showTitle: true, showSubtitle: true },
  labels: {}, annotations: [], annSeq: 0,
  customTheme: { on: false, bg: '', text1: '', text2: '', text3: '', grid: '', axis: '' },
  series: { on: false, colors: [] },
  exportCfg: { format: 'png', preset: 'a4_300', width: 3508, height: 2480, transparent: false, includeTitle: true, includeLegend: true },
};
function toHex(c) {
  c = String(c || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + c.slice(1).split('').map((x) => x + x).join('');
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (m) { const p = m[1].split(',').map((x) => Math.max(0, Math.min(255, Math.round(Number(x) || 0)))); return '#' + p.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join(''); }
  return '#888888';
}

/* Algorithm-aware recommended charts */
const RECOMMEND_MAP = {
  fit: ['histogram', 'density', 'cdf', 'qq', 'pp', 'box', 'violin', 'ridgeline'],
  formula: ['histogram', 'density', 'cdf', 'qq', 'pp', 'line', 'box', 'errorbar'],
  regression: ['residual', 'scatter', 'qq', 'pp', 'density', 'histogram', 'errorbar', 'corr'],
  classification: ['roc', 'histogram', 'density', 'bar', 'corr', 'box', 'violin', 'heatmap'],
  spectral: ['spectrum', 'scalogram', 'line', 'area', 'bar', 'density', 'histogram', 'cdf'],
  wavelet: ['scalogram', 'spectrum', 'line', 'area', 'density', 'histogram', 'cdf', 'box'],
  time: ['line', 'step', 'area', 'spectrum', 'scalogram', 'residual', 'stackarea', 'density'],
  finance: ['histogram', 'density', 'cdf', 'box', 'waterfall', 'errorbar', 'qq', 'dumbbell'],
  evaluation: ['radar', 'bar', 'barh', 'lollipop', 'dumbbell', 'bullet', 'pareto', 'rose'],
  general: ['histogram', 'density', 'box', 'violin', 'line', 'bar', 'cdf', 'scatter'],
};
function algoFamily() {
  const m = state.model || {};
  if (m.mode === 'formula') return 'formula';
  if (m.mode !== 'algorithm') return 'fit';
  const name = (m.algorithm && m.algorithm.name) || '';
  const a = (state.algorithms || []).find((x) => x.name === name);
  const nm = a ? name : name;
  if (/小波|Morlet|Haar|DWT|CWT/.test(nm)) return 'wavelet';
  if (/FFT|傅里叶|频谱|功率谱|倒谱|DCT|希尔伯特|包络|滤波|陷波|全通|RC |IIR|维纳|谱减|EMD|IMF|小波去噪/.test(nm)) return 'spectral';
  if (/自回归|AR\(|ARMA|移动平均模型|灰色|卡尔曼|Holt|霍尔特|指数平滑|布朗|阻尼|CUSUM|累积和/.test(nm)) return 'time';
  if (/分类|逻辑回归|判别|贝叶斯|支持向量|感知机|AdaBoost|XGBoost|OneR|ZeroR|决策树（C4|熵决策|PNN|概率神经网络/.test(nm)) return 'classification';
  if (/回归|OLS|Ridge|Lasso|弹性网|MLP|多层感知机|RBF|网络|森林|提升|GPR|SVR|KNN|K近邻|预测|SVM|SGD|OMP|PCR|PLS|分位数|感知机|神经元/.test(nm)) return 'regression';
  if (/夏普|索提诺|卡玛|回撤|VaR|CVaR|收益|期权|债券|利率|久期|凸性|折现|永续|年金|复利|月供|利润|盈亏|税后|比率|Delta|Gamma|Vega|Theta|Rho|隐含波动率|二叉树|价差|策略|股息|市盈|市净|市销|PEG|ROE|GGM|现金流|NPV|IRR|PI）/.test(nm)) return 'finance';
  if (/熵权|TOPSIS|VIKOR|GRA|灰色关联|模糊综合|主成分综合|CRITIC|RSR|秩和比|密切|余弦|兰伯特|贝塞尔|贝塔函数|斐波那契|最大公约数/.test(nm)) return 'evaluation';
  return 'regression';
}
/** Recommended chart order for the current algorithm family (shared with the PDF report). */
export function recommendOrder() {
  return RECOMMEND_MAP[algoFamily()] || RECOMMEND_MAP.general;
}
export { RECOMMEND_MAP, algoFamily };

function recommendedList(avail) {
  const list = RECOMMEND_MAP[algoFamily()] || RECOMMEND_MAP.general;
  const out = [];
  for (const ty of list) { if (avail.find((x) => x.type === ty && x.ok)) out.push(ty); }
  return out;
}
const curTheme = () => (document.documentElement.getAttribute('data-theme') === 'paper' ? 'paper' : 'ink');
let cur = null;
let curReq = null;

function chartTs() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

function availableTypes() {
  const cat = state.catalog;
  const out = [];
  if (!cat) return out;
  const hasResult = !!state.results;
  const hasSens = !!(state.diagnostics && state.diagnostics.sensitivity);
  const hasConv = !!(state.diagnostics && state.diagnostics.convergence && state.diagnostics.convergence.length);
  const hasCols = !!(state.schema && state.schema.columns && state.schema.columns.some((c) => c.dtype === 'numeric'));
  for (const fam of (cat.families || [])) {
    for (const ty of (fam.types || [])) {
      const info = cat.types[ty] || { sources: [] };
      const ok = (info.sources || []).some((s) => {
        if (s === 'result' || s === 'samples') return hasResult;
        if (s === 'sensitivity') return hasSens;
        if (s === 'convergence') return hasConv;
        if (s === 'column') return hasCols;
        return false;
      });
      out.push({ type: ty, family: fam.id, ok, info });
    }
  }
  return out;
}

function sourcesFor(type) {
  const info = (state.catalog && state.catalog.types[type]) || { sources: ['result'] };
  return info.sources || [];
}

export function openStudio() {
  if (overlay) return;
  if (!state.results && !(state.schema && state.schema.cols)) { toast(t('studio.no_result'), 'warn'); return; }
  st.variable = (state.results && state.results.variables[0]) || (state.schema && state.schema.columns.find((c) => c.dtype === 'numeric') || {}).name || null;
  st.xVariable = (state.results && state.results.variables[1]) || null;
  st.hidden = new Set();
  st.zoom = 1;
  // ensure current type is available
  const types = availableTypes();
  if (!types.find((x) => x.type === st.type && x.ok)) {
    const rec = recommendedList(types);
    const first = rec[0] ? types.find((x) => x.type === rec[0]) : types.find((x) => x.ok);
    st.type = first ? first.type : 'histogram';
  }
  const srcs = sourcesFor(st.type);
  if (!srcs.includes(st.source)) st.source = srcs.find((s) => s === 'result' && state.results) || srcs[0] || 'result';

  const titleEl = h('div', { class: 'studio__title', html: icon('chart', 18) + `<span>${t('studio.title')}</span><span class="studio__mode">${t('studio.autotitle_badge')}</span>` });
  const badgeEl = h('span', { class: 'studio__badge' });
  const top = h('div', { class: 'studio__top' }, titleEl, badgeEl, h('span', { class: 'grow' }),
    h('button', { class: 'btn btn--primary btn--sm', html: icon('download', 14) + `<span>${t('studio.export')}</span>`, title: t('studio.export_hint'), onclick: () => openExportModal() }),
    h('button', { class: 'btn btn--ghost btn--sm', html: icon('download', 14) + '<span>CSV</span>', title: t('studio.export_csv'), onclick: () => doExport('csv') }),
    h('span', { class: 'divider-v' }),
    h('button', { class: 'btn btn--secondary btn--sm', html: icon('close', 14) + `<span>${getLang() === 'en' ? 'Exit' : '退出'}</span>`, title: 'Esc', onclick: () => closeStudio() }));

  const left = h('div', { class: 'studio__left' });
  const stage = h('div', { class: 'studio-stage' });
  const tip = h('div', { class: 'chart-tip' });
  stage.appendChild(tip);
  const noteEl = h('div', { class: 'chart-note', hidden: true });
  stage.appendChild(noteEl);
  const headTitle = h('div', { class: 'chart-head__t' });
  const headSub = h('div', { class: 'chart-head__s' });
  const zoomVal = h('span', { class: 'small dim mono', style: { minWidth: '42px', textAlign: 'center' } }, '100%');
  const tools = h('div', { class: 'chart-tools' },
    h('button', { class: 'icon-btn', title: t('studio.zoom_in'), html: icon('zoomIn', 16), onclick: () => setZoom(st.zoom * 1.25) }),
    zoomVal,
    h('button', { class: 'icon-btn', title: t('studio.zoom_out'), html: icon('zoomOut', 16), onclick: () => setZoom(st.zoom / 1.25) }),
    h('button', { class: 'icon-btn', title: t('studio.reset'), html: icon('reset', 16), onclick: () => setZoom(1) }));
  const chartHead = h('div', { class: 'chart-head' }, h('div', { style: { minWidth: '0' } }, headTitle, headSub), tools);
  const legendEl = h('div', { class: 'chart-legend' });
  const center = h('div', { class: 'studio__center' }, chartHead, stage, legendEl);
  const right = h('div', { class: 'studio__right' });

  overlay = h('div', { class: 'studio', role: 'dialog', 'aria-modal': 'true' }, top, h('div', { class: 'studio__body' }, left, center, right));
  (qs('#layers') || document.body).appendChild(overlay);
  pushLayer(() => closeStudio(true));

  const view = new ChartView(stage, tip);
  overlay._view = view;
  overlay._st = st;
  window.__studioOverlay = overlay;
  // labels hint header (the real title/subtitle/legend are drawn on the canvas and draggable)
  headTitle.textContent = `${t('chart.t.' + st.type)} · ${t('studio.autotitle_badge')}`;
  headSub.textContent = t('studio.labels_drag_hint');
  legendEl.style.display = 'none';

  function applyViewOpts() {
    const base = palette(st.palette, curTheme());
    view.opt.colors = st.series.on && st.series.colors.length ? st.series.colors.slice() : base;
    view.opt.fontFamily = fontStackOf(st.font.family);
    view.opt.fontScale = st.font.scale / 100;
    view.opt.tickScale = st.font.tick / 11;
    view.opt.axisSize = st.font.axisSize || 11;
    view.opt.figure = {
      title: (st.title || '').trim() || curTitleText || '',
      subtitle: (st.subtitle || '').trim() || curSubtitleText || '',
      showTitle: st.figure.showTitle !== false,
      showSubtitle: st.figure.showSubtitle !== false,
      titleSize: st.font.titleSize || 20,
      subSize: st.font.subSize || 12,
      titleBold: st.font.titleBold !== false,
      titleItalic: !!st.font.titleItalic,
      legend: currentLegend(),
      showLegend: !!st.legend.show,
      legendPos: st.legend.pos || 'bottom',
      legendLayout: st.legend.layout || 'row',
      legendSize: st.legend.size || 12,
    };
    view.opt.labelOffsets = st.labels || {};
    view.opt.annotations = st.annotations || [];
    view.opt.xTickRotate = st.style.xTickRotate || 0;
    view.opt.showGrid = st.style.showGrid;
    view.opt.gridX = st.style.gridX;
    view.opt.gridOpacity = st.style.gridOpacity / 100;
    view.opt.gridStyle = st.style.gridStyle;
    view.opt.gridWidth = st.style.gridWidth;
    view.opt.axisWidth = st.style.axisWidth;
    view.opt.zeroLine = st.style.zeroLine;
    view.opt.lineWidth = st.style.lineWidth;
    view.opt.showPoints = st.style.showPoints;
    view.opt.barRadius = st.style.barRadius;
    view.opt.barGap = st.style.barGap;
    view.opt.barOpacity = st.style.barOpacity / 100;
    view.opt.smooth = !!st.style.smooth;
    view.opt.lineDash = st.style.lineDash;
    view.opt.markerShape = st.style.markerShape;
    view.opt.markerSize = st.style.markerSize;
    view.opt.areaOpacity = st.style.areaOpacity / 100;
    view.opt.dataLabels = !!st.style.dataLabels;
    view.opt.dataLabelSize = st.style.dataLabelSize;
    view.opt.dataLabelDecimals = st.style.dataLabelDecimals;
    view.opt.axisTitleX = st.style.axisTitleX || '';
    view.opt.axisTitleY = st.style.axisTitleY || '';
    view.opt.tickCount = st.style.tickCount;
    view.opt.customTheme = st.customTheme.on
      ? { bg: st.customTheme.bg, text1: st.customTheme.text1, text2: st.customTheme.text2, text3: st.customTheme.text3, grid: st.customTheme.grid, axis: st.customTheme.axis }
      : null;
    view.opt.bgColor = st.customTheme.on ? st.customTheme.bg : undefined;
    view.opt.theme = undefined;
  }
  function repaintAll() { applyViewOpts(); view.paint(); }
  function layoutLegend() { /* legend is drawn inside the canvas (WYSIWYG & draggable) */ }

  function setZoom(z) { st.zoom = Math.max(1, Math.min(16, z)); zoomVal.textContent = Math.round(st.zoom * 100) + '%'; view.opt.zoom = st.zoom; view.paint(); }

  function closeStudio(fromLayer = false) {
    if (!overlay) return;
    offs.forEach((f) => f()); offs = [];
    try { view.destroy(); } catch { /* ignore */ }
    overlay.remove();
    overlay = null;
    cur = null;
    curTitleText = '';
    curSubtitleText = '';
    window.__studioOverlay = null;
  }

  function pickType(ty) {
    if (!overlay) return;
    const info = availableTypes().find((x) => x.type === ty);
    if (!info || !info.ok) return;
    st.type = ty; st.hidden = new Set(); st.zoom = 1; zoomVal.textContent = '100%'; view.opt.zoom = 1;
    const srcs = sourcesFor(ty);
    if (!srcs.includes(st.source)) st.source = srcs.find((s) => s === 'result' && state.results) || srcs[0] || 'result';
    paintLeft(); paintRight(); load();
  }

  /* ------------- left panel ------------- */
  function paintLeft() {
    clear(left);
    const types = availableTypes();
    const recList = recommendedList(types);
    if (recList.length) {
      left.appendChild(h('div', { class: 'panel-title', html: icon('sparkle', 13) + `<span>${t('studio.recommended')}</span>` }));
      const rgrid = h('div', { class: 'ctype-grid ctype-grid--rec' });
      for (const ty of recList.slice(0, 8)) {
        rgrid.appendChild(h('button', { class: `ctype ctype--rec ${st.type === ty ? 'is-active' : ''}`, title: t('chart.t.' + ty), dataset: { type: ty, rec: '1' }, onclick: () => pickType(ty) },
          h('span', { html: icon(CHART_ICONS[ty] || 'chart', 15) }), h('span', {}, t('chart.t.' + ty))));
      }
      left.appendChild(rgrid);
    }
    for (const fam of (state.catalog.families || [])) {
      left.appendChild(h('div', { class: 'panel-title', html: icon('chart', 13) + `<span>${t(fam.label_key)}</span>` }));
      const grid = h('div', { class: 'ctype-grid' });
      for (const ty of fam.types) {
        const info = types.find((x) => x.type === ty);
        const btn = h('button', { class: `ctype ${st.type === ty ? 'is-active' : ''} ${recList.includes(ty) ? 'is-rec' : ''}`, disabled: !(info && info.ok), title: t('chart.t.' + ty), dataset: { type: ty },
          onclick: () => pickType(ty) },
          h('span', { html: icon(CHART_ICONS[ty] || 'chart', 16) }), h('span', {}, t('chart.t.' + ty)));
        grid.appendChild(btn);
      }
      left.appendChild(grid);
    }
    // source
    left.appendChild(h('div', { class: 'panel-title', style: { marginTop: '4px' }, html: icon('database', 13) + `<span>${t('studio.source')}</span>` }));
    const srcWrap = h('div', { class: 'col', style: { gap: '4px' } });
    for (const s of sourcesFor(st.type)) {
      srcWrap.appendChild(h('button', { class: `src-btn ${st.source === s ? 'is-active' : ''}`, onclick: () => { st.source = s; paintLeft(); load(); } },
        h('span', { html: icon(s === 'column' ? 'table' : s === 'convergence' ? 'target' : s === 'sensitivity' ? 'tornado' : 'results', 14) }), h('span', {}, t('chart.src.' + s))));
    }
    left.appendChild(srcWrap);
    // variable list
    const vars = st.source === 'column'
      ? (state.schema ? state.schema.columns.filter((c) => c.dtype === 'numeric').map((c) => c.name) : [])
      : (state.results ? state.results.variables : []);
    if (vars.length) {
      left.appendChild(h('div', { class: 'panel-title', style: { marginTop: '4px' }, html: icon('hash', 13) + `<span>${t('studio.variable')}</span>` }));
      const vWrap = h('div', { class: 'vars-list' });
      for (const v of vars) {
        vWrap.appendChild(h('button', { class: `var-btn ${st.variable === v ? 'is-active' : ''}`, onclick: () => { st.variable = v; paintLeft(); paintRight(); load(); } },
          h('span', { class: 'dot' }), h('span', { class: 'trunc' }, v)));
      }
      left.appendChild(vWrap);
    }
  }

  /* ------------- right panel ------------- */
  function paintRight() {
    clear(right);
    const pal = paletteNames();
    const pb = h('div', { class: 'prop-block' },
      h('div', { class: 'prop-label' }, t('studio.palette')),
      h('div', { class: 'palette-row' }, pal.map((name) => {
        const cols = palette(name, curTheme());
        return h('button', { class: `palette-btn ${st.palette === name ? 'is-active' : ''}`, title: name, dataset: { pal: name }, onclick: () => {
          st.palette = name; if (st.series.on) st.series.colors = palette(name, curTheme()).slice(); repaintAll(); paintRight(); legend();
        } }, cols.slice(0, 5).map((c) => h('i', { style: { background: c } })));
      })));
    right.appendChild(pb);

    /* ---- journal-style presets ---- */
    const applyPreset = (id) => {
      if (id === 'reset') {
        st.palette = 'aurora';
        st.font = { family: 'msyh', scale: 100, tick: 11, titleSize: 20, subSize: 12, axisSize: 11, titleBold: true, titleItalic: false };
        st.legend = { show: true, pos: 'bottom', layout: 'row', size: 12 };
        st.style = { ...st.style, showGrid: true, gridX: false, gridOpacity: 100, gridStyle: 'solid', lineWidth: 2.2, showPoints: true, gridWidth: 1, axisWidth: 1, zeroLine: true, xTickRotate: 0 };
        st.labels = {};
        st.series.on = false;
      } else {
        const pr = STYLE_PRESETS[id];
        if (!pr) return;
        st.palette = pr.palette;
        st.series.on = false;
        st.font.family = pr.font;
        st.font.scale = pr.fontScale;
        st.font.tick = pr.tick;
        st.font.titleSize = pr.titleSize;
        st.font.subSize = pr.subSize;
        st.font.axisSize = pr.axisSize;
        st.font.titleBold = pr.titleBold;
        st.legend.size = pr.legendSize;
        st.legend.pos = pr.legendPos;
        st.legend.show = true;
        st.style.gridStyle = pr.gridStyle;
        st.style.gridOpacity = pr.gridOpacity;
        st.style.axisWidth = pr.axisWidth;
        st.style.lineWidth = pr.lineWidth;
        st.style.showPoints = pr.showPoints;
        st.style.tickCount = pr.tickCount;
        st.style.xTickRotate = pr.xTickRotate;
        st.labels = {};
      }
      repaintAll();
      paintRight();
    };
    const presetBlock = h('div', { class: 'prop-block' },
      h('div', { class: 'prop-label' }, t('studio.preset')),
      h('div', { class: 'preset-row' },
        [['nature', t('studio.preset_nature')], ['science', t('studio.preset_science')], ['ieee', t('studio.preset_ieee')], ['colorblind', t('studio.preset_colorblind')]].map(([id, lab]) =>
          h('button', { class: 'preset-btn', type: 'button', dataset: { preset: id }, onclick: () => applyPreset(id) }, lab))),
      h('button', { class: 'btn btn--sm btn--ghost', type: 'button', style: { alignSelf: 'flex-start' }, onclick: () => applyPreset('reset') }, t('studio.preset_reset')));
    right.appendChild(presetBlock);

    /* ---- chart style / font / legend customization ---- */
    const mkSlider = (label, min, max, step, value, fmt, onInput) => {
      const valEl = h('span', { class: 'range-val' }, fmt(value));
      const inp = h('input', { type: 'range', min, max, step, value: String(value), 'aria-label': label });
      inp.addEventListener('input', () => { valEl.textContent = fmt(Number(inp.value)); onInput(Number(inp.value)); });
      return h('div', { class: 'prop-block' }, h('div', { class: 'prop-label' }, h('span', {}, label)), h('div', { class: 'range-row' }, inp, valEl));
    };
    const rowSel = (label, options, value, onChange) => {
      const sel = h('select', { class: 'select', style: { width: '100%' } }, options.map(([v, lab]) => h('option', { value: v, selected: v === value }, lab)));
      sel.addEventListener('change', () => onChange(sel.value));
      return h('div', { class: 'prop-block' }, h('div', { class: 'prop-label' }, t(label)), sel);
    };
    const styleBlock = h('div', { class: 'prop-block' },
      h('div', { class: 'prop-label' }, t('studio.style')),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.style_grid')), switchEl(st.style.showGrid, (v) => { st.style.showGrid = v; repaintAll(); })),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.style_grid_x')), switchEl(st.style.gridX, (v) => { st.style.gridX = v; repaintAll(); })),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.style_grid_style')), h('select', { class: 'select', style: { width: '104px' }, onchange: (e) => { st.style.gridStyle = e.target.value; repaintAll(); } },
        [['solid', t('studio.style_grid_solid')], ['dashed', t('studio.style_grid_dashed')], ['dotted', t('studio.style_grid_dotted')]].map(([v, lab]) => h('option', { value: v, selected: st.style.gridStyle === v }, lab)))),
      h('div', { class: 'range-row' }, h('span', { class: 'small dim', style: { minWidth: '64px' } }, t('studio.style_grid_opacity')), h('input', { type: 'range', min: 0, max: 100, step: 5, value: String(st.style.gridOpacity), 'aria-label': t('studio.style_grid_opacity'), oninput: (e) => { st.style.gridOpacity = Number(e.target.value); repaintAll(); } })),
      h('div', { class: 'range-row' }, h('span', { class: 'small dim', style: { minWidth: '64px' } }, t('studio.style_line_width')), h('input', { type: 'range', min: 1, max: 5, step: 0.5, value: String(st.style.lineWidth), 'aria-label': t('studio.style_line_width'), oninput: (e) => { st.style.lineWidth = Number(e.target.value); repaintAll(); } })),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.style_points')), switchEl(st.style.showPoints, (v) => { st.style.showPoints = v; repaintAll(); })));
    right.appendChild(styleBlock);

    /* ---- extended style: grid width / axis width / zero line ---- */
    const mkRangeRow = (label, min, max, step, value, onInput) => {
      const val = h('span', { class: 'small dim mono', style: { minWidth: '34px', textAlign: 'right' } }, String(value));
      const inp = h('input', { type: 'range', min, max, step, value: String(value), 'aria-label': label });
      inp.addEventListener('input', () => { val.textContent = String(inp.value); onInput(Number(inp.value)); });
      return h('div', { class: 'range-row' }, h('span', { class: 'small dim', style: { minWidth: '64px' } }, label), inp, val);
    };
    const styleExtra = h('div', { class: 'prop-block' },
      mkRangeRow(t('studio.style_grid_width'), 0.5, 3, 0.25, st.style.gridWidth, (v) => { st.style.gridWidth = v; repaintAll(); }),
      mkRangeRow(t('studio.style_axis_width'), 0.5, 3, 0.25, st.style.axisWidth, (v) => { st.style.axisWidth = v; repaintAll(); }),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.style_zero')), switchEl(st.style.zeroLine, (v) => { st.style.zeroLine = v; repaintAll(); })));
    right.appendChild(styleExtra);

    /* ---- advanced style: bars / smooth / dashes / markers / data labels / axis titles ---- */
    const axisXInp = h('input', { class: 'input', style: { height: '28px', fontSize: '12px' }, value: st.style.axisTitleX, placeholder: t('studio.style_axis_x'), oninput: (e) => { st.style.axisTitleX = e.target.value; repaintAll(); } });
    const axisYInp = h('input', { class: 'input', style: { height: '28px', fontSize: '12px' }, value: st.style.axisTitleY, placeholder: t('studio.style_axis_y'), oninput: (e) => { st.style.axisTitleY = e.target.value; repaintAll(); } });
    const advBlock = h('div', { class: 'prop-block' },
      h('div', { class: 'prop-label' }, t('studio.style_adv')),
      mkRangeRow(t('studio.style_bar_radius'), 0, 12, 1, st.style.barRadius, (v) => { st.style.barRadius = v; repaintAll(); }),
      mkRangeRow(t('studio.style_bar_gap'), 0, 60, 2, st.style.barGap, (v) => { st.style.barGap = v; repaintAll(); }),
      mkRangeRow(t('studio.style_bar_opacity'), 20, 100, 5, st.style.barOpacity, (v) => { st.style.barOpacity = v; repaintAll(); }),
      mkRangeRow(t('studio.style_area_opacity'), 0, 60, 2, st.style.areaOpacity, (v) => { st.style.areaOpacity = v; repaintAll(); }),
      mkRangeRow(t('studio.style_marker_size'), 1, 8, 0.2, st.style.markerSize, (v) => { st.style.markerSize = v; repaintAll(); }),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.style_smooth')), switchEl(!!st.style.smooth, (v) => { st.style.smooth = v; repaintAll(); })),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.style_line_dash')), h('select', { class: 'select', style: { width: '104px' }, onchange: (e) => { st.style.lineDash = e.target.value; repaintAll(); } },
        [['solid', t('studio.style_dash_solid')], ['dashed', t('studio.style_dash_dashed')], ['dotted', t('studio.style_dash_dotted')], ['dashdot', t('studio.style_dash_dashdot')]].map(([v, lab]) => h('option', { value: v, selected: st.style.lineDash === v }, lab)))),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.style_marker')), h('select', { class: 'select', style: { width: '104px' }, onchange: (e) => { st.style.markerShape = e.target.value; repaintAll(); } },
        [['circle', t('studio.style_mk_circle')], ['square', t('studio.style_mk_square')], ['diamond', t('studio.style_mk_diamond')], ['triangle', t('studio.style_mk_triangle')], ['none', t('studio.style_mk_none')]].map(([v, lab]) => h('option', { value: v, selected: st.style.markerShape === v }, lab)))),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.style_data_labels')), switchEl(!!st.style.dataLabels, (v) => { st.style.dataLabels = v; repaintAll(); })),
      mkRangeRow(t('studio.style_label_size'), 8, 16, 1, st.style.dataLabelSize, (v) => { st.style.dataLabelSize = v; repaintAll(); }),
      mkRangeRow(t('studio.style_label_decimals'), 0, 4, 1, st.style.dataLabelDecimals, (v) => { st.style.dataLabelDecimals = v; repaintAll(); }),
      mkRangeRow(t('studio.style_tick_count'), 2, 10, 1, st.style.tickCount, (v) => { st.style.tickCount = v; repaintAll(); }),
      h('div', { class: 'prop-label', style: { marginTop: '4px' } }, h('span', {}, t('studio.style_axis_titles'))),
      h('div', { class: 'row', style: { gap: '6px' } }, axisXInp, axisYInp));
    right.appendChild(advBlock);

    /* ---- research typography: rich fonts, title/subtitle, sizes, tick rotation, label reset ---- */
    const fontSel = h('select', { class: 'select', style: { width: '100%' }, 'aria-label': t('studio.font_family_rich') },
      FONT_STACKS.map(([key, label]) => h('option', { value: key, selected: st.font.family === key }, label)));
    fontSel.addEventListener('change', () => { st.font.family = fontSel.value; repaintAll(); });
    const titleInp = h('input', { class: 'input', style: { height: '28px', fontSize: '12px' }, value: st.title, placeholder: t('studio.title_ph'), oninput: (e) => { st.title = e.target.value; repaintAll(); } });
    const subInp = h('input', { class: 'input', style: { height: '28px', fontSize: '12px' }, value: st.subtitle, placeholder: t('studio.subtitle_ph'), oninput: (e) => { st.subtitle = e.target.value; repaintAll(); } });
    const typoBlock = h('div', { class: 'prop-block' },
      h('div', { class: 'prop-label' }, t('studio.research')),
      h('div', { class: 'small dim' }, t('studio.font_family_rich')), fontSel,
      h('div', { class: 'prop-label', style: { marginTop: '4px' } }, t('studio.title_block')), titleInp, subInp,
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.show_title')), switchEl(st.figure.showTitle !== false, (v) => { st.figure.showTitle = v; repaintAll(); })),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.show_subtitle')), switchEl(st.figure.showSubtitle !== false, (v) => { st.figure.showSubtitle = v; repaintAll(); })),
      mkRangeRow(t('studio.title_size'), 12, 40, 1, st.font.titleSize, (v) => { st.font.titleSize = v; repaintAll(); }),
      mkRangeRow(t('studio.subtitle_size'), 8, 24, 1, st.font.subSize, (v) => { st.font.subSize = v; repaintAll(); }),
      mkRangeRow(t('studio.axis_size'), 8, 22, 1, st.font.axisSize, (v) => { st.font.axisSize = v; repaintAll(); }),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.title_bold')), switchEl(st.font.titleBold !== false, (v) => { st.font.titleBold = v; repaintAll(); })),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.title_italic')), switchEl(!!st.font.titleItalic, (v) => { st.font.titleItalic = v; repaintAll(); })),
      mkRangeRow(t('studio.font_scale'), 70, 150, 5, st.font.scale, (v) => { st.font.scale = v; repaintAll(); }),
      mkRangeRow(t('studio.font_tick'), 8, 16, 0.5, st.font.tick, (v) => { st.font.tick = v; repaintAll(); }),
      mkRangeRow(t('studio.tick_rotate'), 0, 90, 15, st.style.xTickRotate || 0, (v) => { st.style.xTickRotate = v; repaintAll(); }),
      h('div', { class: 'small dim', style: { lineHeight: '17px' } }, t('studio.labels_hint')),
      h('button', { class: 'btn btn--sm btn--ghost', type: 'button', style: { alignSelf: 'flex-start' }, onclick: () => { st.labels = {}; repaintAll(); toast(t('studio.reset_labels_done'), 'info'); } }, t('studio.reset_labels')));
    right.appendChild(typoBlock);

    /* ---- full custom colors: theme surfaces & text ---- */
    const themeNow = getTheme();
    const colorRow = (label, key) => {
      const cur = st.customTheme[key] || toHex(themeNow[key] || '#888888');
      const inp = h('input', { type: 'color', class: 'color-in', value: cur, 'aria-label': label });
      inp.addEventListener('input', () => { st.customTheme.on = true; st.customTheme[key] = inp.value; repaintAll(); });
      return h('label', { class: 'color-row' }, h('span', {}, label), inp);
    };
    const cthBlock = h('div', { class: 'prop-block' },
      h('div', { class: 'prop-label' }, t('studio.custom_colors')),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.custom_colors_on')), switchEl(st.customTheme.on, (v) => {
        st.customTheme.on = v;
        if (v) { const th = getTheme(); for (const k of ['bg', 'text1', 'text2', 'text3', 'grid', 'axis']) if (!st.customTheme[k] || !/^#[0-9a-f]{6}$/i.test(st.customTheme[k])) st.customTheme[k] = toHex(th[k] || '#888888'); }
        repaintAll(); paintRight();
      })),
      st.customTheme.on ? h('div', { class: 'color-grid' }, colorRow(t('studio.c_bg'), 'bg'), colorRow(t('studio.c_text1'), 'text1'), colorRow(t('studio.c_text2'), 'text2'), colorRow(t('studio.c_text3'), 'text3'), colorRow(t('studio.c_grid'), 'grid'), colorRow(t('studio.c_axis'), 'axis')) : null,
      h('div', { class: 'small dim', style: { lineHeight: '17px' } }, t('studio.custom_colors_hint')));
    right.appendChild(cthBlock);

    /* ---- series palette customisation ---- */
    if (!st.series.colors || !st.series.colors.length) st.series.colors = palette(st.palette, curTheme()).slice();
    const serBlock = h('div', { class: 'prop-block' },
      h('div', { class: 'prop-label' }, t('studio.series_colors')),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.series_colors_on')), switchEl(st.series.on, (v) => {
        st.series.on = v; if (v) st.series.colors = palette(st.palette, curTheme()).slice();
        repaintAll(); paintRight(); legend();
      })),
      st.series.on ? h('div', { class: 'color-grid color-grid--4' }, st.series.colors.map((c, i) => {
        const inp = h('input', { type: 'color', class: 'color-in', value: toHex(c), 'aria-label': t('studio.series_color_n', { n: i + 1 }) });
        inp.addEventListener('input', () => { st.series.on = true; st.series.colors[i] = inp.value; repaintAll(); legend(); });
        return h('label', { class: 'color-row color-row--mini', title: t('studio.series_color_n', { n: i + 1 }) }, h('span', {}, String(i + 1)), inp);
      })) : null);
    right.appendChild(serBlock);

    const seriesChips = [];
    if (cur && cur.series) {
      const colsNow = view.opt.colors && view.opt.colors.length ? view.opt.colors : palette(st.palette, curTheme());
      cur.series.forEach((sr, i) => {
        if (!sr.name) return;
        seriesChips.push(h('button', { class: `chip chip--btn ${st.hidden.has(i) ? '' : 'is-on'}`, type: 'button', onclick: () => {
          if (st.hidden.has(i)) st.hidden.delete(i); else st.hidden.add(i);
          repaintAll(); paintRight();
        } }, h('span', { class: 'dot', style: { width: '7px', height: '7px', borderRadius: '50%', background: colsNow[i % colsNow.length], display: 'inline-block', marginRight: '4px' } }), sr.name));
      });
    }
    const legendBlock = h('div', { class: 'prop-block' },
      h('div', { class: 'prop-label' }, t('studio.legend')),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.legend_show')), switchEl(st.legend.show, (v) => { st.legend.show = v; repaintAll(); })),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.legend_pos')), h('select', { class: 'select', style: { width: '104px' }, onchange: (e) => { st.legend.pos = e.target.value; repaintAll(); } },
        [['bottom', t('studio.legend_bottom')], ['top', t('studio.legend_top')]].map(([v, lab]) => h('option', { value: v, selected: st.legend.pos === v }, lab)))),
      h('div', { class: 'ref-row' }, h('span', {}, t('studio.legend_layout')), h('select', { class: 'select', style: { width: '104px' }, onchange: (e) => { st.legend.layout = e.target.value; repaintAll(); } },
        [['row', t('studio.legend_row')], ['col', t('studio.legend_col')]].map(([v, lab]) => h('option', { value: v, selected: st.legend.layout === v }, lab)))),
      h('div', { class: 'range-row' }, h('span', { class: 'small dim', style: { minWidth: '64px' } }, t('studio.legend_size')), h('input', { type: 'range', min: 8, max: 20, step: 1, value: String(st.legend.size), 'aria-label': t('studio.legend_size'), oninput: (e) => { st.legend.size = Number(e.target.value); repaintAll(); } })),
      seriesChips.length ? h('div', { class: 'prop-label', style: { marginTop: '4px' } }, t('studio.series_show')) : null,
      seriesChips.length ? h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '4px' } }, seriesChips) : null);
    right.appendChild(legendBlock);

    /* ---- research annotations (draggable text labels, kept in exports) ---- */
    const annWrap = h('div', { class: 'ann-list' });
    const paintAnn = () => {
      clear(annWrap);
      if (!st.annotations.length) { annWrap.appendChild(h('div', { class: 'small dim' }, t('studio.ann_hint'))); return; }
      st.annotations.forEach((a, idx) => {
        const txt = h('input', { class: 'input', style: { height: '26px', fontSize: '12px', flex: '1 1 auto', minWidth: '0' }, value: a.text, placeholder: t('studio.ann_placeholder') });
        txt.addEventListener('input', () => { a.text = txt.value; repaintAll(); });
        const sz = h('input', { class: 'input num', type: 'number', min: '8', max: '48', step: '1', value: String(a.size || 14), style: { width: '50px', height: '26px' }, title: t('studio.ann_size') });
        sz.addEventListener('change', () => { a.size = Math.max(8, Math.min(48, Number(sz.value) || 14)); repaintAll(); });
        const col = h('input', { type: 'color', class: 'color-in', value: toHex(a.color || '#e6edf7'), title: t('studio.ann_color') });
        col.addEventListener('input', () => { a.color = col.value; repaintAll(); });
        const bBtn = h('button', { class: `ed-tb ${a.bold ? 'is-on' : ''}`, type: 'button', title: t('studio.ann_bold'), onclick: () => { a.bold = !a.bold; repaintAll(); paintAnn(); } }, 'B');
        const iBtn = h('button', { class: `ed-tb ${a.italic ? 'is-on' : ''}`, type: 'button', style: { fontStyle: 'italic' }, title: t('studio.ann_italic'), onclick: () => { a.italic = !a.italic; repaintAll(); paintAnn(); } }, 'I');
        const del = h('button', { class: 'icon-btn', type: 'button', title: t('studio.ann_delete'), html: icon('trash', 13), onclick: () => { st.annotations.splice(idx, 1); repaintAll(); paintAnn(); } });
        annWrap.appendChild(h('div', { class: 'ann-row' }, txt, h('div', { class: 'ann-row__ops' }, sz, col, bBtn, iBtn, del)));
      });
    };
    paintAnn();
    const annBlock = h('div', { class: 'prop-block' },
      h('div', { class: 'prop-label' }, t('studio.annotations')),
      h('button', { class: 'btn btn--sm btn--ghost', type: 'button', style: { alignSelf: 'flex-start' }, onclick: () => {
        st.annSeq = (st.annSeq || 0) + 1;
        st.annotations.push({ id: 'a' + st.annSeq, text: t('studio.ann_default'), x: 0.62, y: 0.2, size: 14, bold: false, italic: false, color: '' });
        repaintAll(); paintAnn();
      } }, t('studio.add_annotation')),
      annWrap,
      h('div', { class: 'small dim', style: { lineHeight: '17px' } }, t('studio.ann_hint')));
    right.appendChild(annBlock);

    if (st.type === 'histogram') {
      const binsVal = h('span', { class: 'range-val' }, String(st.bins));
      const slider = h('input', { type: 'range', min: 4, max: 80, step: 1, value: String(st.bins) });
      slider.addEventListener('input', () => { binsVal.textContent = slider.value; st.bins = Number(slider.value); scheduleLoad(); });
      right.appendChild(h('div', { class: 'prop-block' }, h('div', { class: 'prop-label' }, t('studio.bins')), h('div', { class: 'range-row' }, slider, binsVal)));
      right.appendChild(h('div', { class: 'prop-block' },
        h('div', { class: 'ref-row' }, h('span', {}, t('studio.kde')), switchEl(st.kde, (v) => { st.kde = v; load(); })),
        h('div', { class: 'ref-row' }, h('span', {}, t('studio.cumulative')), switchEl(st.cumulative, (v) => { st.cumulative = v; load(); }))));
      const refsBlock = h('div', { class: 'prop-block' }, h('div', { class: 'prop-label' }, t('studio.refs')));
      for (const [k, label] of [['mean', t('studio.ref_mean')], ['median', t('studio.ref_median')], ['var_lower', t('studio.ref_var')], ['threshold', t('studio.ref_threshold')]]) {
        refsBlock.appendChild(h('div', { class: 'ref-row' }, h('span', {}, label), switchEl(!!st.refs[k], (v) => { st.refs[k] = v; load(); })));
      }
      right.appendChild(refsBlock);
    }
    if (st.type === 'scatter' || st.type === 'bubble') {
      const xs = (state.results ? state.results.variables : []).filter((v) => v !== st.variable);
      if (!st.xVariable || !xs.includes(st.xVariable)) st.xVariable = xs[0] || null;
      const sel = h('select', { class: 'select', style: { width: '100%' } }, xs.map((v) => h('option', { value: v, selected: v === st.xVariable }, v)));
      sel.addEventListener('change', () => { st.xVariable = sel.value; load(); });
      right.appendChild(h('div', { class: 'prop-block' }, h('div', { class: 'prop-label' }, 'Y'), sel));
    }
    if (['histogram', 'bar', 'barh', 'line', 'area', 'stacked', 'combo', 'waterfall', 'pie', 'doughnut'].includes(st.type)) {
      right.appendChild(h('div', { class: 'prop-block' },
        h('div', { class: 'prop-label' }, t('studio.sort')),
        h('select', { class: 'select', style: { width: '100%' }, onchange: (e) => { st.sort = e.target.value; load(); } },
          [['none', t('studio.sort_none')], ['desc', t('studio.sort_desc')], ['asc', t('studio.sort_asc')]].map(([v, lab]) => h('option', { value: v, selected: st.sort === v }, lab)))));
    }
  }

  /* ------------- legend ------------- */
  function legend() {
    if (!overlay || !view.data) return;
    applyViewOpts();
    view.paint();
  }

  /* ------------- data ------------- */
  function buildReq() {
    const refs = [];
    if (st.type === 'histogram') {
      for (const k of ['mean', 'median', 'var_lower', 'threshold']) if (st.refs[k]) refs.push({ kind: k });
    }
    return {
      type: st.type, source: st.source, variable: st.variable || null,
      x_variable: (st.type === 'scatter' || st.type === 'bubble') ? st.xVariable : null,
      column: st.source === 'column' ? st.variable : null,
      bins: st.bins, kde: st.kde, cumulative: st.cumulative, sort: st.sort || 'none', top_n: 0,
      palette: st.palette, log_x: false, log_y: false, refs: refs.length ? refs : null, series_filter: null, metric: null,
    };
  }

  let loadSeq = 0;
  async function load(animate = true) {
    const seq = ++loadSeq;
    curReq = buildReq();
    try {
      const data = await call('chart_data', { req: curReq });
      if (seq !== loadSeq || !overlay) return;
      cur = data;
      curTitleText = t(data.title_key || ('chart.t.' + st.type));
      curSubtitleText = data.subtitle || '';
      headTitle.textContent = `${t('chart.t.' + st.type)} · ${t('studio.autotitle_badge')}`;
      headSub.textContent = t('studio.labels_drag_hint');
      const nseries = cur.series ? cur.series.length : 0;
      const npts = fmt.int((data.meta && data.meta.n) || 0);
      badgeEl.textContent = getLang() === 'en' ? `${nseries} series · n=${npts}` : `${nseries} 个系列 · 样本 ${npts}`;
      if (data.notes && data.notes.length) {
        noteEl.hidden = false;
        noteEl.innerHTML = icon('warn', 30) + `<div>${(data.notes[0].message || '').replace(/</g, '&lt;')}</div>`;
        view.setData(null);
      } else {
        noteEl.hidden = true;
        applyViewOpts();
        view.opt.zoom = st.zoom;
        view.opt.hidden = st.hidden;
        view.setData(data, { colors: palette(st.palette, curTheme()), hidden: st.hidden, zoom: st.zoom }, animate);
      }
      legend();
    } catch (e) {
      if (seq !== loadSeq) return;
      toast(A.errText(e), 'err');
    }
  }
  const scheduleLoad = debounce(() => load(false), 60);

  /* ------------- export (scientific resolution presets) ------------- */
  function currentLegend() {
    if (!cur || !cur.series) return [];
    const cols = view.opt.colors || [];
    const out = [];
    cur.series.forEach((s, i) => { if (!s.name || st.hidden.has(i)) return; out.push({ name: s.name, color: cols[i % Math.max(1, cols.length)] }); });
    return out;
  }

  function openExportModal() {
    if (!cur) { toast(t('studio.no_result'), 'warn'); return; }
    const PRESETS = [
      ['screen', t('export.p_screen'), 1280, 800, 96],
      ['hd', t('export.p_hd'), 2560, 1600, 192],
      ['uhd', t('export.p_uhd'), 3840, 2400, 288],
      ['a4_300', t('export.p_a4_300'), 3508, 2480, 300],
      ['a4_600', t('export.p_a4_600'), 7016, 4960, 600],
      ['a4_1200', t('export.p_a4_1200'), 14032, 9920, 1200],
      ['custom', t('export.p_custom'), st.exportCfg.width || 4000, st.exportCfg.height || 2500, st.exportCfg.dpi || 300],
    ];
    let fmt = st.exportCfg.format || 'png';
    let presetId = PRESETS.some((p) => p[0] === st.exportCfg.preset) ? st.exportCfg.preset : 'a4_300';
    const curPreset = PRESETS.find((p) => p[0] === presetId);
    const wIn = h('input', { class: 'input num', type: 'number', min: 320, max: 16000, step: 1, value: String(curPreset[2]) });
    const hIn = h('input', { class: 'input num', type: 'number', min: 240, max: 16000, step: 1, value: String(curPreset[3]) });
    const dpiHint = h('span', { class: 'small dim mono' }, `${curPreset[2]} × ${curPreset[3]} px · ${curPreset[4]} DPI`);
    const fmtSeg = h('div', { class: 'segmented segmented--sm' });
    const drawFmt = () => {
      clear(fmtSeg);
      for (const [id, lab] of [['png', 'PNG'], ['jpg', 'JPEG'], ['svg', 'SVG 矢量']]) {
        if (id === 'svg' && fmt === 'svg') fmtSeg.appendChild(h('button', { class: 'segmented__item is-active', type: 'button', onclick: () => { fmt = id; drawFmt(); } }, lab));
        else if (id !== 'svg') fmtSeg.appendChild(h('button', { class: `segmented__item ${fmt === id ? 'is-active' : ''}`, type: 'button', onclick: () => { fmt = id; drawFmt(); } }, lab));
        else fmtSeg.appendChild(h('button', { class: `segmented__item ${fmt === id ? 'is-active' : ''}`, type: 'button', onclick: () => { fmt = id; drawFmt(); } }, lab));
      }
    };
    drawFmt();
    const presetSel = h('select', { class: 'select', style: { width: '100%' } }, PRESETS.map((p) => h('option', { value: p[0], selected: p[0] === presetId }, p[1])));
    const syncHint = () => { const p = PRESETS.find((x) => x[0] === presetSel.value); dpiHint.textContent = `${wIn.value || 0} × ${hIn.value || 0} px${p && p[0] !== 'custom' ? ' · ' + p[4] + ' DPI' : ''}`; };
    presetSel.addEventListener('change', () => { const p = PRESETS.find((x) => x[0] === presetSel.value); presetId = p[0]; if (p[0] !== 'custom') { wIn.value = String(p[2]); hIn.value = String(p[3]); } syncHint(); });
    wIn.addEventListener('input', () => { presetId = 'custom'; presetSel.value = 'custom'; syncHint(); });
    hIn.addEventListener('input', () => { presetId = 'custom'; presetSel.value = 'custom'; syncHint(); });
    const swTrans = switchEl(!!st.exportCfg.transparent, (v) => { st.exportCfg.transparent = v; });
    const swTitle = switchEl(st.exportCfg.includeTitle !== false, (v) => { st.exportCfg.includeTitle = v; });
    const swLegend = switchEl(st.exportCfg.includeLegend !== false, (v) => { st.exportCfg.includeLegend = v; });
    const body = h('div', { class: 'col', style: { gap: '12px' } },
      h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('export.format'))), fmtSeg),
      h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('export.preset'))), h('div', { class: 'field__box' }, presetSel)),
      h('div', { class: 'calgo-grid' },
        h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('export.width'))), h('div', { class: 'field__box' }, wIn)),
        h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('export.height'))), h('div', { class: 'field__box' }, hIn))),
      dpiHint,
      h('div', { class: 'alert alert--info', html: icon('info', 14) + `<span>${t('export.tip')}</span>` }),
      h('div', { class: 'ref-row' }, h('span', {}, t('export.include_title')), swTitle),
      h('div', { class: 'ref-row' }, h('span', {}, t('export.include_legend')), swLegend),
      h('div', { class: 'ref-row' }, h('span', {}, t('export.transparent')), swTrans));
    openModal({
      title: t('export.title'), body, size: 'sm',
      buttons: [
        { label: t('common.cancel'), kind: 'ghost' },
        { label: t('export.go'), kind: 'primary', onClick: async () => {
          const wpx = Math.max(320, Math.min(16000, Math.round(Number(wIn.value) || 0)));
          const hpx = Math.max(240, Math.min(16000, Math.round(Number(hIn.value) || 0)));
          const p = PRESETS.find((x) => x[0] === presetId);
          st.exportCfg = { ...st.exportCfg, format: fmt, preset: presetId, width: wpx, height: hpx, dpi: p ? p[4] : 300 };
          await runExport(fmt, wpx, hpx);
        } },
      ],
    });
  }

  async function runExport(fmt, wpx, hpx) {
    if (!cur) { toast(t('studio.no_result'), 'warn'); return; }
    const base = `数统图表_${st.type}_${chartTs()}`;
    try {
      if (fmt === 'csv') {
        const r = await call('export_chart_csv', { req: curReq || buildReq(), dir: null, base_name: base });
        toast(t('studio.exported', { path: r.path }), 'ok');
        return;
      }
      const titleOn = st.exportCfg.includeTitle !== false;
      const legendOn = st.exportCfg.includeLegend !== false;
      applyViewOpts();
      let payload;
      if (fmt === 'svg') {
        payload = view.exportSVG({ width: 1600, height: 1000, transparent: !!st.exportCfg.transparent, includeTitle: titleOn, includeLegend: legendOn });
      } else {
        const cfg = {
          width: wpx, height: hpx, mime: fmt === 'jpg' ? 'image/jpeg' : 'image/png',
          transparent: !!st.exportCfg.transparent, includeTitle: titleOn, includeLegend: legendOn,
        };
        const dataUrl = view.exportImage(cfg);
        payload = dataUrl.replace(/^data:image\/(png|jpeg);base64,/, '');
      }
      const name = fmt === 'svg' ? `${base}_矢量` : `${base}_${wpx}x${hpx}`;
      const r = await call('save_chart_export', { ext: fmt, payload, dir: null, base_name: name });
      toast(t('studio.exported', { path: r.path }), 'ok');
    } catch (e) { toast(A.errText(e), 'err'); }
  }

  async function doExport(ext) {
    if (ext === 'csv') return runExport('csv', 0, 0);
    openExportModal();
  }

  // theme change while open → repaint with new theme
  offs.push(on('theme:changed', () => { applyViewOpts(); view.setData(cur, { colors: palette(st.palette, curTheme()), hidden: st.hidden, zoom: st.zoom }, false); paintRight(); legend(); }));
  const onKey = (e) => { if (e.key === 'Escape' && overlay) { e.stopPropagation(); closeStudio(); } };
  window.addEventListener('keydown', onKey, true);
  offs.push(() => window.removeEventListener('keydown', onKey, true));
  offs.push(on('state:results', () => { if (overlay) load(false); }));
  offs.push(on('state:diagnostics', () => { if (overlay) load(false); }));

  /* ---------------- draggable labels, legend & annotations (WYSIWYG) ---------------- */
  const labelBox = h('div', { class: 'chart-label-box', hidden: true });
  stage.appendChild(labelBox);
  let draggingLabel = null;
  const hitLabel = (x, y) => {
    const L = view.layout && view.layout.labels;
    if (!L) return null;
    const hit = (k) => {
      const r = L[k];
      return r && x >= r.x - 4 && x <= r.x + r.w + 4 && y >= r.y - 4 && y <= r.y + r.h + 4 ? { key: k, rect: r } : null;
    };
    for (const k of Object.keys(L)) { if (k.startsWith('ann:')) { const h1 = hit(k); if (h1) return h1; } }
    for (const k of ['legend', 'title', 'subtitle', 'axisX', 'axisY', 'xTicks', 'yTicks', 'dataLabels']) { const h1 = hit(k); if (h1) return h1; }
    return null;
  };
  const showLabelBox = (rect) => {
    if (!rect) { labelBox.hidden = true; return; }
    labelBox.hidden = false;
    labelBox.style.left = rect.x + 'px'; labelBox.style.top = rect.y + 'px';
    labelBox.style.width = rect.w + 'px'; labelBox.style.height = rect.h + 'px';
  };
  view.canvas.addEventListener('pointermove', (e) => {
    if (draggingLabel) return;
    const rr = view.canvas.getBoundingClientRect();
    const hit = hitLabel(e.clientX - rr.left, e.clientY - rr.top);
    view.canvas.style.cursor = hit ? 'move' : '';
    showLabelBox(hit ? hit.rect : null);
  });
  view.canvas.addEventListener('pointerleave', () => { if (!draggingLabel) { showLabelBox(null); view.canvas.style.cursor = ''; } });
  view.canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const rr = view.canvas.getBoundingClientRect();
    const hit = hitLabel(e.clientX - rr.left, e.clientY - rr.top);
    if (!hit) return;
    e.preventDefault(); e.stopPropagation();
    const key = hit.key;
    const isAnn = key.startsWith('ann:');
    const ann = isAnn ? st.annotations.find((a) => 'ann:' + String(a.id) === key) : null;
    const baseOff = isAnn ? null : { dx: (st.labels[key] && st.labels[key].dx) || 0, dy: (st.labels[key] && st.labels[key].dy) || 0 };
    const baseAnn = ann ? { x: ann.x, y: ann.y } : null;
    const W = Math.max(60, view.W || 1), H = Math.max(60, view.H || 1);
    const startX = e.clientX, startY = e.clientY;
    let moved = false;
    draggingLabel = key;
    showLabelBox(hit.rect);
    const mv = (ev) => {
      const ddx = (ev.clientX - startX) / W, ddy = (ev.clientY - startY) / H;
      if (Math.abs(ev.clientX - startX) > 2 || Math.abs(ev.clientY - startY) > 2) moved = true;
      if (isAnn && ann) {
        ann.x = Math.max(-0.2, Math.min(1.2, baseAnn.x + ddx));
        ann.y = Math.max(-0.2, Math.min(1.2, baseAnn.y + ddy));
      } else {
        st.labels[key] = { dx: baseOff.dx + ddx, dy: baseOff.dy + ddy };
      }
      repaintAll();
      const L = view.layout && view.layout.labels;
      if (L && L[key]) showLabelBox(L[key]);
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      draggingLabel = null;
      view.canvas.style.cursor = '';
      if (moved) { showLabelBox(null); if (isAnn) paintRight(); }
      else { const rr2 = view.canvas.getBoundingClientRect(); const hitNow = hitLabel(lastX - rr2.left, lastY - rr2.top); showLabelBox(hitNow ? hitNow.rect : null); }
    };
    let lastX = e.clientX, lastY = e.clientY;
    const track = (ev) => { lastX = ev.clientX; lastY = ev.clientY; };
    window.addEventListener('pointermove', track);
    window.addEventListener('pointermove', mv);
    const cleanupTrack = () => window.removeEventListener('pointermove', track);
    window.addEventListener('pointerup', cleanupTrack, { once: true });
    window.addEventListener('pointerup', up);
  });
  view.canvas.addEventListener('dblclick', (e) => {
    const rr = view.canvas.getBoundingClientRect();
    const hit = hitLabel(e.clientX - rr.left, e.clientY - rr.top);
    if (hit && !hit.key.startsWith('ann:')) {
      delete st.labels[hit.key];
      repaintAll();
      showLabelBox(null);
    }
  });

  paintLeft();
  paintRight();
  view.resize();
  load(true);
  setTimeout(() => { view.resize(); view.paint(); }, 150);
}
