// 独立窗口做图 (standalone manual drawing board) — V3.7 enhanced:
// 11 drawing tools + image insert, multi-select & marquee, resize handles, move/resize snapping
// with smart alignment guides, copy/cut/paste/duplicate, z-order, zoom & pan (scroll),
// grid snap, opacity, richer fonts, configurable PNG/JPEG/SVG export (.sdraw project v2).

import { qs, clear } from '../dom.js';
import { t, setLang, applyI18n } from '../i18n.js';
import { call } from '../api.js';
import { drawChart, chartToCanvas, getTheme } from '../charts/render.js';
import { palette } from '../charts/palettes.js';
import { openShortcutModal } from '../editor/gridui.js';
import { booleanOp } from './boolean.js';
import * as CdrChrome from './cdr/chrome.js';
import * as CdrPalette from './cdr/palette.js';
import * as CdrXform from './cdr/xform.js';
import * as CdrOutlinePen from './cdr/outline_pen.js';
import * as CdrObjMgr from './cdr/objmgr_search.js';
import * as CdrPageBg from './cdr/page_bg.js';
import * as CdrMetrics from './cdr/metrics.js';
import * as CdrCopyProps from './cdr/copy_props.js';
import * as CdrTools from './cdr/tools_small.js';
import * as CdrTable from './cdr/table.js';
import * as CdrTransformDocker from './cdr/transform_docker.js';
import * as CdrGuides from './cdr/guides.js';
import * as CdrPageSort from './cdr/page_sort.js';
import * as CdrStyles from './cdr/styles.js';
import * as CdrEffects from './cdr/effects.js';
import * as CdrTableStyles from './cdr/table_styles.js';
import * as CdrCallouts from './cdr/callouts.js';
import * as CdrFillDialog from './cdr/fill_dialog.js';
import * as CdrPrintPreview from './cdr/print_preview.js';
import * as CdrPowerClip from './cdr/powerclip.js';
import * as CdrMenuSpec from './cdr/menu_spec.js';
import * as CdrPropbar from './cdr/propbar.js';
import * as CdrToolIcons from './cdr/tool_icons.js';
import * as CdrRulers from './cdr/rulers.js';
import * as CdrDockerChrome from './cdr/docker_chrome.js';
import * as CdrPaletteV65 from './cdr/palette_v65.js';
import * as CdrStatusBar from './cdr/statusbar.js';
import * as CdrDialogsV65 from './cdr/dialogs_v65.js';
import * as CdrShortcutsV65 from './cdr/shortcuts_v65.js';

// V5.2 M3: W/H/PAPER_BG are the active page's geometry (dynamic per page).
const DEFAULT_W = 1600;
const DEFAULT_H = 1000;
const UNIT_TO_PX = { px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72 };
const PAGE_PRESETS = {
  a4: [794, 1123], a3: [1123, 1587], a5: [559, 794],
  letter: [816, 1056], legal: [816, 1344], business: [420, 240],
};
let W = DEFAULT_W;
let H = DEFAULT_H;
let PAPER_BG = '#ffffff';
const doc = { unit: 'px', dpi: 96, colorMode: 'CMYK' };
const RATIO = 2;
const ACCENT = '#2563eb';
const GUIDE = '#db2777';
const GRID_MINOR = 25;
const GRID_MAJOR = 100;
const MIN_SIZE = 4;

const FONTS = [
  ['msyh', '微软雅黑', '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif'],
  ['simsun', '宋体 SimSun', '"Times New Roman","SimSun","Songti SC",serif'],
  ['simhei', '黑体 SimHei', '"Arial","SimHei","Heiti SC","Microsoft YaHei",sans-serif'],
  ['kaiti', '楷体 KaiTi', '"KaiTi","Kaiti SC","STKaiti","Microsoft YaHei",serif'],
  ['fangsong', '仿宋 FangSong', '"FangSong","STFangsong","SimSun",serif'],
  ['dengxian', '等线 DengXian', '"DengXian","Microsoft YaHei",sans-serif'],
  ['sourcehan', '思源宋体 Noto Serif', '"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif'],
  ['times', 'Times New Roman', '"Times New Roman","Liberation Serif",serif'],
  ['georgia', 'Georgia', 'Georgia,"Times New Roman",serif'],
  ['cambria', 'Cambria', 'Cambria,Georgia,"Times New Roman",serif'],
  ['garamond', 'Garamond', 'Garamond,"Times New Roman",serif'],
  ['palatino', 'Palatino', '"Palatino Linotype","Book Antiqua",Palatino,serif'],
  ['arial', 'Arial / Helvetica', 'Arial,Helvetica,"Microsoft YaHei",sans-serif'],
  ['segoe', 'Segoe UI', '"Segoe UI","Microsoft YaHei",sans-serif'],
  ['calibri', 'Calibri', 'Calibri,"Segoe UI","Microsoft YaHei",sans-serif'],
  ['consolas', 'Consolas', 'Consolas,"Cascadia Mono",monospace'],
  ['courier', 'Courier New', '"Courier New",Consolas,monospace'],
];
function fontStack(key) { const f = FONTS.find((x) => x[0] === key); return f ? f[2] : FONTS[0][2]; }
function fontCss(f) { return `${f.italic ? 'italic ' : ''}${f.bold ? '700 ' : ''}${Number(f.size) || 26}px ${fontStack(f.font)}`; }

try { const lg = localStorage.getItem('st.lang'); if (lg === 'en' || lg === 'zh') setLang(lg); } catch { /* ignore */ }
try { const th = localStorage.getItem('st.theme'); if (th === 'paper' || th === 'ink') document.documentElement.setAttribute('data-theme', th); } catch { /* ignore */ }
applyI18n(document);

/* ------------------------------------------------------------------ state */
let shapes = [];
let selection = [];
let clip = [];
let tool = 'pen';
// V3.8: layers, flat groups, node editing, shape parameters
let layers = [];
let activeLayer = 'l1';
let nextGroup = 1;
let shapeParams = { n: 6, inner: 0.45 };
let nodeMode = null; // null | { shape, index, handle:'node'|'in'|'out' }
let gridOn = true;
let snapOn = true;
let undoStack = [];
let redoStack = [];
const style = { stroke: '#0f172a', fill: '#bfdbfe', fillOn: false, width: 3, dash: 'solid', opacity: 100, font: 'msyh', fontSize: 26, bold: false, italic: false, gradient: null, shadow: null,
  lineCap: 'round', lineJoin: 'round', miterLimit: 4, startArrow: 'none', endArrow: 'none', pattern: null, patternOn: false,
  textAlign: 'left', letterSpacing: 0, lineHeight: 1.3, wrapWidth: 0, vertical: false };
const PATTERN_KINDS = ['hatch', 'crosshatch', 'dots', 'checker', 'brick'];
const LINE_CAPS = ['butt', 'round', 'square'];
const LINE_JOINS = ['miter', 'round', 'bevel'];
const ARROW_KINDS = ['none', 'arrow', 'triangle', 'dot', 'diamond'];
let svgDefToken = 0;   // V3.9: monotonically increasing token for SVG defs IDs
let lastSvgDefs = '';  // V3.9: defs fragment from the most recent buildSvg()

// V4.0: distribution chart data channel & single-source render cache
const MAX_POINTS = 100000;
const CHART_TYPES = [
  'histogram', 'density', 'cdf', 'box', 'violin', 'qq', 'pp', 'ridgeline',
  'bar', 'barh', 'stacked', 'line', 'area', 'step', 'pie', 'doughnut',
  'scatter', 'bubble', 'radar', 'combo', 'heatmap', 'waterfall',
  'lollipop', 'pareto', 'funnel', 'treemap', 'candlestick', 'roc',
  'residual', 'errorbar', 'stackarea', 'rose', 'dumbbell', 'bullet',
  'hexbin', 'contour', 'corr', 'spectrum', 'scalogram',
];
const chartCanvasCache = new Map();
const chartObjIds = new WeakMap();
let chartObjSeq = 0;
let csvValues = [];
let csvRawText = '';
let dataSourceMeta = { hasResult: false, resultVariables: [], columns: [], defaultVariable: '' };
let chartSpec = { kind: 'histogram', source: 'result', variable: '', column: null, bins: 30, kde: true, cumulative: false, refs: [], palette: 'aurora' };

// V4.1 CorelDRAW-style UI state (session/view state; never written to .stproj)
// NOTE: `userGuides` is strictly separate from `guides` (V3.8 transient smart-alignment lines).
let userGuides = [];       // Array<{axis:'x'|'y', pos:number}>
let showRulers = true;
let showGuides = true;     // V5.3 M3: distinct guide visibility (menu_guides), independent of rulers
let activeDocker = 'object';
let dockerCollapsed = false;
let copiedStyle = null;    // {fill,stroke,width,gradient,shadow,opacity,fontSize}
// V5.2 M2: 10 legacy tabs stay intact (qa_v44/v50 contract); objectmgr is the 11th tab.
const DOCKER_TABS = ['object', 'layers', 'properties', 'style', 'effects', 'align', 'data', 'charts', 'stats', 'history'];
const DOCKER_TABS_ALL = [...DOCKER_TABS, 'objectmgr'];
let renamingShape = null;  // non-null while inline-renaming an object manager row
let objMgrSig = '';        // DOM rebuild signature guard
let omDrag = null;         // dragged object manager row
let penSession = null;     // V5.2 M1: active true Bezier pen path

// V4.2 V1: physically separated transform handles (never reuse the 8 resize handle positions)
const V42_HANDLE_IDS = ['rotate', 'skewH', 'skewV'];
const ROTATE_OFFSET = 28;
const SKEW_OFFSET = 14;
let rotateSnap = { enabled: true, angle: 0, snapped: false };
const PALETTE_COLORS = [
  '#000000', '#1a1a1a', '#333333', '#4d4d4d', '#666666', '#808080', '#999999', '#b3b3b3', '#cccccc', '#e6e6e6', '#ffffff',
  '#7f0000', '#ff0000', '#ff6600', '#ff9900', '#ffcc00', '#ffff00', '#99cc00', '#339900', '#008000', '#00cc99',
  '#00ffff', '#0099ff', '#0066cc', '#0000ff', '#3333cc', '#6600cc', '#9900cc', '#cc00cc', '#ff00cc', '#ff6699', '#cc9999',
];
// V5.4 M2: user-added swatches (#rrggbb, deduped, capped) shown after PALETTE_COLORS and saved as `.sdraw` top-level `palette`.
const CUSTOM_PALETTE_MAX = 24;
let customPalette = [];
// V5.4 M3: snap sub-settings (grid / objects / nodes / guides + grid step). Saved as `.sdraw` top-level `snap`.
let snapCfg = { grid: true, objects: true, nodes: true, guides: true, gridSize: 10, calloutAvoidRadius: 0 };

// V4.3 D1: effect presets combine only existing opacity/gradient/shadow fields (single-source rendering).
const EFFECT_PRESETS = [
  { id: 'none', labelKey: 'draw.effect_preset_none', opacity: 1, gradient: null, shadow: null },
  { id: 'softshadow', labelKey: 'draw.effect_preset_soft', opacity: 1, gradient: null,
    shadow: { color: '#334155', blur: 8, offsetX: 2, offsetY: 3 } },
  { id: 'strongshadow', labelKey: 'draw.effect_preset_strong', opacity: 1, gradient: null,
    shadow: { color: '#0f172a', blur: 16, offsetX: 5, offsetY: 7 } },
  { id: 'linearglow', labelKey: 'draw.effect_preset_linear_glow', opacity: 1,
    gradient: { type: 'linear', from: '#bfdbfe', to: '#2563eb', angle: 90 }, shadow: null },
  { id: 'radialhalo', labelKey: 'draw.effect_preset_radial_halo', opacity: 1,
    gradient: { type: 'radial', from: '#fef08a', to: '#f59e0b', angle: 0,
      stops: [{ offset: 0, color: '#fef08a' }, { offset: 0.55, color: '#fbbf24' }, { offset: 1, color: '#f59e0b' }], center: [0, 0] },
    shadow: null },
  { id: 'translucent', labelKey: 'draw.effect_preset_translucent', opacity: 0.55, gradient: null, shadow: null },
  { id: 'glass', labelKey: 'draw.effect_preset_glass', opacity: 0.78,
    gradient: { type: 'linear', from: '#e0f2fe', to: '#93c5fd', angle: 45 },
    shadow: { color: '#334155', blur: 10, offsetX: 2, offsetY: 4 } },
  { id: 'softdrop', labelKey: 'draw.effect_preset_soft_drop', opacity: 0.9, gradient: null,
    shadow: { color: '#64748b', blur: 12, offsetX: 0, offsetY: 6 } },
];
let activeEffectPreset = 'none';

// V4.3 D2: 24 generic vector symbols mapped strictly to existing shape types (no new type/field).
const SYMBOL_PRESETS = [
  { id: 'process', cat: 'flow', labelKey: 'draw.sym_process', glyph: '▭', shape: 'roundrect', w: 120, h: 60, r: 8 },
  { id: 'decision', cat: 'flow', labelKey: 'draw.sym_decision', glyph: '◇', shape: 'diamond', w: 110, h: 80 },
  { id: 'terminator', cat: 'flow', labelKey: 'draw.sym_terminator', glyph: '▢', shape: 'roundrect', w: 120, h: 50, r: 24 },
  { id: 'data', cat: 'flow', labelKey: 'draw.sym_data', glyph: '▱', shape: 'polygon', w: 120, h: 60, n: 4 },
  { id: 'document', cat: 'flow', labelKey: 'draw.sym_document', glyph: '▤', shape: 'rect', w: 110, h: 70 },
  { id: 'delay', cat: 'flow', labelKey: 'draw.sym_delay', glyph: '◯', shape: 'ellipse', w: 100, h: 60 },
  { id: 'arrow_right', cat: 'callout', labelKey: 'draw.sym_arrow_right', glyph: '➤', shape: 'arrow', x1: -60, y1: 0, x2: 60, y2: 0 },
  { id: 'arrow_left', cat: 'callout', labelKey: 'draw.sym_arrow_left', glyph: '⬅', shape: 'arrow', x1: 60, y1: 0, x2: -60, y2: 0 },
  { id: 'arrow_both', cat: 'callout', labelKey: 'draw.sym_arrow_both', glyph: '⇄', shape: 'darrow', x1: -60, y1: 0, x2: 60, y2: 0 },
  { id: 'callout', cat: 'callout', labelKey: 'draw.sym_callout', glyph: '▢', shape: 'roundrect', w: 120, h: 60, r: 6 },
  { id: 'callout_round', cat: 'callout', labelKey: 'draw.sym_callout_round', glyph: '◉', shape: 'ellipse', w: 110, h: 70 },
  { id: 'badge', cat: 'callout', labelKey: 'draw.sym_badge', glyph: '✦', shape: 'star', w: 90, h: 90, n: 8, inner: 0.7 },
  { id: 'tag', cat: 'decor', labelKey: 'draw.sym_tag', glyph: '△', shape: 'triangle', w: 100, h: 80 },
  { id: 'note', cat: 'decor', labelKey: 'draw.sym_note', glyph: '▣', shape: 'roundrect', w: 100, h: 70, r: 4 },
  { id: 'burst', cat: 'decor', labelKey: 'draw.sym_burst', glyph: '✹', shape: 'star', w: 100, h: 100, n: 12, inner: 0.55 },
  { id: 'star', cat: 'decor', labelKey: 'draw.sym_star', glyph: '☆', shape: 'star', w: 100, h: 100, n: 5, inner: 0.45 },
  { id: 'hex', cat: 'decor', labelKey: 'draw.sym_hex', glyph: '⬡', shape: 'polygon', w: 100, h: 90, n: 6 },
  { id: 'diamond', cat: 'decor', labelKey: 'draw.sym_diamond', glyph: '◆', shape: 'diamond', w: 90, h: 90 },
  { id: 'circle', cat: 'axis', labelKey: 'draw.sym_circle', glyph: '◯', shape: 'ellipse', w: 90, h: 90 },
  { id: 'ring', cat: 'axis', labelKey: 'draw.sym_ring', glyph: '◎', shape: 'ellipse', w: 100, h: 100 },
  { id: 'wave', cat: 'axis', labelKey: 'draw.sym_wave', glyph: '∿', shape: 'path',
    points: [[-60, 0], [-30, -25], [0, 0], [30, 25], [60, 0]] },
  { id: 'axis_x', cat: 'axis', labelKey: 'draw.sym_axis_x', glyph: '⟶', shape: 'arrow', x1: -60, y1: 0, x2: 60, y2: 0 },
  { id: 'axis_y', cat: 'axis', labelKey: 'draw.sym_axis_y', glyph: '⟶', shape: 'arrow', x1: 0, y1: 60, x2: 0, y2: -60, rotate: 0 },
  { id: 'cross', cat: 'axis', labelKey: 'draw.sym_cross', glyph: '＋', shape: 'line', x1: -45, y1: 0, x2: 45, y2: 0 },
];
let activeSymbolCat = 'flow';

// V5.0 M1: object filter chain (single-source offscreen ctx.filter → PNG dataURL)
const FILTER_ORDER = ['blur', 'brightness', 'contrast', 'saturate', 'hue-rotate', 'sepia', 'invert'];
const FILTER_SPECS = {
  blur: { min: 0, max: 20, unit: 'px', def: 6, key: 'draw.filter_blur' },
  brightness: { min: 0.5, max: 1.5, unit: '', def: 1.2, key: 'draw.filter_brightness' },
  contrast: { min: 0.5, max: 1.5, unit: '', def: 1.2, key: 'draw.filter_contrast' },
  saturate: { min: 0, max: 2, unit: '', def: 1.3, key: 'draw.filter_saturate' },
  'hue-rotate': { min: 0, max: 360, unit: 'deg', def: 30, key: 'draw.filter_hue_rotate' },
  sepia: { min: 0, max: 1, unit: '', def: 0.3, key: 'draw.filter_sepia' },
  invert: { min: 0, max: 1, unit: '', def: 0.3, key: 'draw.filter_invert' },
};
const offscreenCache = new Map();
const patternTileCache = new Map();  // V5.3 M1: cached offscreen pattern tiles keyed by pattern params
let filterSupported = null;

// V5.0 M2: floating docker session state (never written to disk)
let floaters = [];
let zSeq = 10;
let dockSide = 'right';

// V5.0 M3: multi-page document state (active page mirrored by top-level globals)
const SDRAW_VERSION = 3;
let pages = [];
let activePage = 0;
let exportAllPages = false;
let pageSeq = 1;
const SAMPLE_CHART_TYPES = new Set(['histogram', 'density', 'cdf', 'box', 'violin', 'qq', 'pp', 'ridgeline', 'spectrum', 'scalogram']);
let baseScale = 0.6;
let zoom = 1;
let viewScale = 0.6;
let action = null;
// V6.0 view/session state (never written to .sdraw)
let showPageFx = true;
let sceneBgGrad = null;
let cdrCtx = null;
// V6.4 D1/D2/D3: session-only view state (never in snapshot() / projectJson() / undoStack).
let printPreviewState = { open: false, imposition: 1, range: 'all', zoom: 100,
  pages: [], tableRows: 0, headerRepeated: false };
let editingPowerClip = null;
let editingPowerClipBefore = null;
let calloutLastAnchor = { x: 0, y: 0, kind: 'none' };
let calloutLastAvoidPoints = [];
// V6.2 D1: document-level object/color style libraries (top-level optional .sdraw keys).
let objectStyles = CdrStyles.normalizeObjectStyles();
let colorStyles = CdrStyles.normalizeColorStyles();
let editingText = null;
let editBefore = null;
let editIsNew = false;
// V6.1 D1: independent cell-text session (does not alter global text Enter semantics).
let editingTableCell = null;
let tableSelection = null;
let styleSnap = null;
let clearArmed = false;
let clearTimer = null;
let guides = [];
let marquee = null;
let cursorPt = { x: 0, y: 0 };
// V6.5: 8 view-session fields — memory only, NEVER in snapshot() / projectJson() / undoStack.
const v65Session = {
  appearance: 'gray', paletteMode: 'cmyk', paletteOffset: 0,
  dockerPinned: true, rulerOrigin: { x: 0, y: 0 }, flyoutOpen: null,
  spaceHeldTool: null, optionsTab: 'general',
};

const canvas = qs('#draw-canvas');
const paper = qs('#draw-paper');
const stage = qs('#draw-stage');
const editor = qs('#draw-text-editor');
const ctx = canvas.getContext('2d');
canvas.width = W * RATIO;
canvas.height = H * RATIO;

const imageCache = new Map();
function getImage(src) {
  let im = imageCache.get(src);
  if (!im) {
    im = new Image();
    im.addEventListener('load', () => { redraw(); });
    im.src = src;
    imageCache.set(src, im);
  }
  return im;
}
function ensureImagesLoaded() {
  const imgs = shapes.filter((s) => s.type === 'image');
  return Promise.all(imgs.map((s) => new Promise((res) => {
    const im = getImage(s.src);
    if (im.complete) return res();
    let done = false;
    const fin = () => { if (!done) { done = true; res(); } };
    im.addEventListener('load', fin, { once: true });
    im.addEventListener('error', fin, { once: true });
    setTimeout(fin, 4000);
  })));
}

/* ------------------------------------------------------------------ DOM helper (self-contained page) */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

/* ------------------------------------------------------------------ history */
function snapshot() {
  syncPageFromState();
  return JSON.stringify({ shapes, layers, activeLayer, nextGroup, userGuides, showRulers, pages, activePage,
    objectStyles, colorStyles, calloutAvoidRadius: snapCfg.calloutAvoidRadius || 0 });
}
function restoreSnapshot(str) {
  let d;
  try { d = JSON.parse(str); } catch { return; }
  if (Array.isArray(d)) {
    // V3.7 legacy snapshot: shapes only.
    shapes = d;
    layers = defaultLayers();
    activeLayer = 'l1';
    nextGroup = 1;
    userGuides = [];
    showRulers = true;
    objectStyles = CdrStyles.normalizeObjectStyles();
    colorStyles = CdrStyles.normalizeColorStyles();
  } else {
    shapes = Array.isArray(d.shapes) ? d.shapes : [];
    objectStyles = CdrStyles.normalizeObjectStyles(d.objectStyles);
    colorStyles = CdrStyles.normalizeColorStyles(d.colorStyles);
    layers = Array.isArray(d.layers) && d.layers.length ? d.layers : defaultLayers();
    activeLayer = d.activeLayer || layers[0].id;
    nextGroup = Number(d.nextGroup) || 1;
    // V6.1 D3: preserve optional `visible` flag through undo/redo snapshots.
    userGuides = Array.isArray(d.userGuides) ? d.userGuides.filter((g) => g && (g.axis === 'x' || g.axis === 'y') && Number.isFinite(Number(g.pos))).map((g) => ({
      axis: g.axis, pos: Number(g.pos),
      ...(g.visible === undefined ? {} : { visible: g.visible !== false }),
    })) : [];
    showRulers = d.showRulers !== false;
    if (d.calloutAvoidRadius !== undefined) {
      const ar = Number(d.calloutAvoidRadius);
      snapCfg.calloutAvoidRadius = Number.isFinite(ar) ? clamp(Math.round(ar), 0, 80) : 0;
      syncSnapUi();
    }
  }
  if (Array.isArray(d.pages) && d.pages.length) {
    pages = JSON.parse(JSON.stringify(d.pages));
    activePage = clamp(Number(d.activePage) || 0, 0, pages.length - 1);
  } else if (pages.length) {
    syncPageFromState();
  }
  nodeMode = null;
  penSession = null;
  syncPageGeometry();
  paintRulers();
  syncRulerToggle();
  renderPageBar();
  renderPageThumbs();
  syncPageSetupInputs();
  if (cdrCtx && cdrCtx.refreshGuideList) cdrCtx.refreshGuideList();
  if (cdrCtx) { CdrStyles.syncPanels(cdrCtx); CdrEffects.syncPanels(cdrCtx); CdrTableStyles.syncPanels(cdrCtx); }
}
function commitHistory(before) {
  if (!before || before === snapshot()) return;
  undoStack.push(before);
  if (undoStack.length > 80) undoStack.shift();
  redoStack = [];
  const dirty = qs('#cdr-dirty');
  if (dirty) dirty.hidden = false;
  renderHistory();
}

/* ------------------------------------------------------------------ V3.8 layers / grouping helpers */
function defaultLayers() {
  return [{ id: 'l1', name: 'draw.layer_default', visible: true, locked: false }];
}
function layerOf(sh) {
  const id = sh.layerId || 'l1';
  return layers.find((l) => l.id === id) || layers[0];
}
function isEditable(sh) {
  if (!sh || sh.visible === false || sh.locked === true) return false;
  const l = layerOf(sh);
  return !!l && l.visible && !l.locked;
}
function visibleShapes(includeHidden = false) {
  const rank = new Map(layers.map((l, i) => [l.id, i]));
  return shapes.filter((sh) => {
    if (!includeHidden && sh.visible === false) return false;
    const l = layerOf(sh);
    return !!l && (includeHidden || l.visible);
  }).sort((a, b) => (rank.get(a.layerId || 'l1') ?? 0) - (rank.get(b.layerId || 'l1') ?? 0));
}
function editableSelection() { return selection.filter(isEditable); }
/** V5.2 M1: closed paths accept fill/gradient like other closed shapes. */
function canFillShape(sh) {
  return !!sh && !['image', 'text', 'line', 'arrow', 'darrow'].includes(sh.type) && (sh.type !== 'path' || !!sh.closed);
}
/** V6.3 D1: callout bounds come from single-source geometry (box + lead endpoint). */
function calloutBounds(sh) {
  const g = CdrCallouts.geometry(sh);
  const xs = g.hull.map((p) => p.x), ys = g.hull.map((p) => p.y);
  const x0 = Math.min(...xs) - 4, y0 = Math.min(...ys) - 4;
  const x1 = Math.max(...xs) + 4, y1 = Math.max(...ys) + 4;
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
function groups() {
  const g = new Map();
  for (const sh of shapes) if (sh.groupId) {
    if (!g.has(sh.groupId)) g.set(sh.groupId, []);
    g.get(sh.groupId).push(sh);
  }
  return g;
}
function selectWithGroup(hit) {
  if (!hit) return [];
  return hit.groupId ? shapes.filter((s) => s.groupId === hit.groupId && isEditable(s)) : [hit];
}
function polygonPoints(sh) {
  const b = geomBox(sh);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const rx = b.w / 2, ry = b.h / 2;
  const n = clamp(Math.round(Number(sh.n) || 6), 3, 24);
  const count = sh.type === 'star' ? n * 2 : n;
  const inner = clamp(Number(sh.inner ?? 0.45), 0.10, 0.95);
  const pts = [];
  for (let i = 0; i < count; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI * 2) / count;
    const k = sh.type === 'star' && i % 2 === 1 ? inner : 1;
    pts.push([cx + Math.cos(ang) * rx * k, cy + Math.sin(ang) * ry * k]);
  }
  return pts;
}
function transformAttr(sh) {
  const a = Number(sh.rotate) || 0, sx = Number(sh.skewX) || 0, sy = Number(sh.skewY) || 0;
  if (!a && !sx && !sy) return '';
  const b = boxOf(sh), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const f = (v) => Number(v).toFixed(2);
  return ` transform="translate(${f(cx)} ${f(cy)}) rotate(${f(a)}) skewX(${f(sx)}) skewY(${f(sy)}) translate(${f(-cx)} ${f(-cy)})"`;
}
function applyCanvasTransform(c, sh) {
  const a = Number(sh.rotate) || 0, sx = Number(sh.skewX) || 0, sy = Number(sh.skewY) || 0;
  if (!a && !sx && !sy) return;
  const b = boxOf(sh), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  c.translate(cx, cy);
  if (a) c.rotate(a * Math.PI / 180);
  if (sx) c.transform(1, 0, Math.tan(sx * Math.PI / 180), 1, 0, 0);
  if (sy) c.transform(1, Math.tan(sy * Math.PI / 180), 0, 1, 0, 0);
  c.translate(-cx, -cy);
}
function applyTransform(fn) {
  const items = editableSelection();
  if (!items.length) return;
  const before = snapshot();
  for (const sh of items) fn(sh);
  commitHistory(before);
  redraw();
}
function scaleShapeToBox(sh, ob, nb) {
  const sx = ob.w > 1e-6 ? nb.w / ob.w : 1, sy = ob.h > 1e-6 ? nb.h / ob.h : 1;
  const mx = (x) => nb.x + (x - ob.x) * sx, my = (y) => nb.y + (y - ob.y) * sy;
  switch (sh.type) {
    case 'path':
      if (sh.nodes) sh.nodes = sh.nodes.map((n) => ({ ...n, x: mx(n.x), y: my(n.y),
        in: n.in ? [n.in[0] * sx, n.in[1] * sy] : undefined,
        out: n.out ? [n.out[0] * sx, n.out[1] * sy] : undefined }));
      sh.points = (sh.points || []).map((p) => [mx(p[0]), my(p[1])]);
      break;
    case 'line': case 'arrow': case 'darrow':
      sh.x1 = mx(sh.x1); sh.y1 = my(sh.y1); sh.x2 = mx(sh.x2); sh.y2 = my(sh.y2); break;
    case 'ellipse':
      sh.cx = mx(sh.cx); sh.cy = my(sh.cy); sh.rx *= sx; sh.ry *= sy; break;
    case 'text':
      sh.x = mx(sh.x); sh.y = my(sh.y); sh.size = Math.max(6, Math.round((Number(sh.size) || 26) * Math.max(sx, sy))); break;
    case 'table':
      sh.x = mx(sh.x); sh.y = my(sh.y); sh.w *= sx; sh.h *= sy;
      if (sh.table && Array.isArray(sh.table.colWidths)) sh.table.colWidths = sh.table.colWidths.map((v) => v * sx);
      if (sh.table && Array.isArray(sh.table.rowHeights)) sh.table.rowHeights = sh.table.rowHeights.map((v) => v * sy);
      if (sh.table) { sh.table.width = (sh.table.width || 0) * sx; sh.table.height = (sh.table.height || 0) * sy; }
      break;
    case 'powerclip':
      CdrPowerClip.transform(sh, ob, nb);
      break;
    default: // rect/roundrect/diamond/triangle/image/polygon/star
      sh.x = mx(sh.x); sh.y = my(sh.y); sh.w *= sx; sh.h *= sy;
  }
}

/* ------------------------------------------------------------------ V3.8 node helpers */
function ensureNodes(sh) {
  if (Array.isArray(sh.nodes) && sh.nodes.length) return sh.nodes;
  sh.nodes = (sh.points || []).map((p) => ({ x: p[0], y: p[1], type: 'corner' }));
  return sh.nodes;
}
function syncPoints(sh) {
  if (Array.isArray(sh.nodes)) sh.points = sh.nodes.map((n) => [n.x, n.y]);
}
function smoothHandles(nodes, i) {
  const n = nodes[i], prev = nodes[i - 1] || n, next = nodes[i + 1] || n;
  return {
    in: [(prev.x - n.x) / 3, (prev.y - n.y) / 3],
    out: [(next.x - n.x) / 3, (next.y - n.y) / 3],
  };
}
function pathFromNodes(c, sh) {
  const ns = sh.nodes || [];
  if (!ns.length) return false;
  const seg = (a, b) => {
    const c1 = a.out ? [a.x + a.out[0], a.y + a.out[1]] : null;
    const c2 = b.in ? [b.x + b.in[0], b.y + b.in[1]] : null;
    if (c1 && c2) c.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], b.x, b.y);
    else if (c1 || c2) { const q = c1 || c2; c.quadraticCurveTo(q[0], q[1], b.x, b.y); }
    else c.lineTo(b.x, b.y);
  };
  c.beginPath(); c.moveTo(ns[0].x, ns[0].y);
  for (let i = 1; i < ns.length; i++) seg(ns[i - 1], ns[i]);
  if (sh.closed && ns.length > 2) seg(ns[ns.length - 1], ns[0]);
  if (sh.closed) c.closePath();
  return true;
}
function svgPathFromNodes(sh) {
  const ns = sh.nodes || [];
  if (!ns.length) return '';
  const f = (v) => Number(v).toFixed(2);
  const seg = (a, b) => {
    const c1 = a.out ? [a.x + a.out[0], a.y + a.out[1]] : null;
    const c2 = b.in ? [b.x + b.in[0], b.y + b.in[1]] : null;
    if (c1 && c2) return ` C ${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(b.x)} ${f(b.y)}`;
    if (c1 || c2) { const q = c1 || c2; return ` Q ${f(q[0])} ${f(q[1])} ${f(b.x)} ${f(b.y)}`; }
    return ` L ${f(b.x)} ${f(b.y)}`;
  };
  let d = `M ${f(ns[0].x)} ${f(ns[0].y)}`;
  for (let i = 1; i < ns.length; i++) d += seg(ns[i - 1], ns[i]);
  if (sh.closed && ns.length > 2) d += seg(ns[ns.length - 1], ns[0]);
  if (sh.closed) d += ' Z';
  return d;
}
function flash(msg, err = false) {
  const el = qs('#st-msg');
  el.textContent = msg || '';
  el.style.color = err ? 'var(--danger)' : '';
}
function ts() {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function dashArr(kind) { return kind === 'dashed' ? [12, 7] : kind === 'dotted' ? [2, 6] : []; }

/* ------------------------------------------------------------------ V5.2 M3 page size & units */
function pageSizeOf(page) {
  const p = page || {};
  return {
    width: clamp(Math.round(Number(p.width) || DEFAULT_W), 100, 10000),
    height: clamp(Math.round(Number(p.height) || DEFAULT_H), 100, 10000),
    background: p.background === 'none' ? 'none' : (/^#[0-9a-f]{6}$/i.test(String(p.background || '')) ? p.background : '#ffffff'),
  };
}
function unitFactor() { return UNIT_TO_PX[doc.unit] || 1; }
function toUnit(px) { return (Number(px) || 0) / unitFactor(); }
function fromUnit(v) { return (Number(v) || 0) * unitFactor(); }
function fmtUnit(px) {
  const v = toUnit(px);
  return doc.unit === 'px' ? String(Math.round(v)) : (Math.round(v * 10) / 10).toFixed(1);
}
function syncPageGeometry() {
  const sz = pageSizeOf(pages[activePage]);
  W = sz.width; H = sz.height; PAPER_BG = sz.background;
  const cw = Math.round(W * RATIO), ch = Math.round(H * RATIO);
  if (canvas.width !== cw) canvas.width = cw;
  if (canvas.height !== ch) canvas.height = ch;
  paper.style.background = PAPER_BG === 'none' ? 'transparent' : PAPER_BG;
  sceneBgGrad = CdrPageBg.normalizeBgGrad(pages[activePage] && pages[activePage].bgGrad);
  if (cdrCtx) CdrPageBg.paintPaper(cdrCtx);
  return { width: W, height: H, background: PAPER_BG, unit: doc.unit };
}

/* ------------------------------------------------------------------ geometry helpers */
const measureCtx = document.createElement('canvas').getContext('2d');
function textLines(sh) { return String(sh.text || '').split('\n'); }
function textTypographyOf(sh) {
  const q = sh || {};
  return {
    textAlign: ['left', 'center', 'right'].includes(q.textAlign) ? q.textAlign : 'left',
    letterSpacing: clamp(Number(q.letterSpacing) || 0, -10, 80),
    lineHeight: clamp(Number(q.lineHeight) || 1.3, 0.6, 4),
    wrapWidth: Math.max(0, Number(q.wrapWidth) || 0),
    vertical: !!q.vertical,
  };
}
function measureLineWidth(c, str, ls) {
  if (!str) return 0;
  if (!ls) return c.measureText(str).width;
  const chars = Array.from(str);
  let w = 0;
  for (const ch of chars) w += c.measureText(ch).width;
  return w + Math.max(0, chars.length - 1) * ls;
}
function wrapTextLine(c, line, maxW, ls) {
  if (!maxW || maxW <= 0 || !line) return [line];
  if (measureLineWidth(c, line, ls) <= maxW) return [line];
  const tokens = line.match(/(\s+|[^\s]+)/g) || [line];
  const out = [];
  let cur = '';
  for (const tk of tokens) {
    if (!cur && /^\s+$/.test(tk)) continue;
    const cand = cur + tk;
    if (measureLineWidth(c, cand, ls) <= maxW) { cur = cand; continue; }
    if (measureLineWidth(c, tk, ls) > maxW && !/^\s+$/.test(tk)) {
      if (cur) { out.push(cur.trimEnd()); cur = ''; }
      let chunk = '';
      for (const ch of Array.from(tk)) {
        if (chunk && measureLineWidth(c, chunk + ch, ls) > maxW) { out.push(chunk); chunk = ch; }
        else chunk += ch;
      }
      cur = chunk;
    } else {
      if (cur) out.push(cur.trimEnd());
      cur = /^\s+$/.test(tk) ? '' : tk;
    }
  }
  if (cur) out.push(cur.trimEnd());
  return out.length ? out : [''];
}
/** Shared text layout for Canvas, SVG, hit-test box and inline editor. */
function textLayout(sh) {
  const c = measureCtx;
  const ty = textTypographyOf(sh);
  const size = Number(sh.size) || 26;
  c.save(); c.font = fontCss(sh);
  const lines = [];
  for (const hard of textLines(sh)) lines.push(...wrapTextLine(c, hard, ty.wrapWidth, ty.letterSpacing));
  const lineWidths = lines.map((ln) => measureLineWidth(c, ln, ty.letterSpacing));
  c.restore();
  const maxW = Math.max(1, ...lineWidths, size * 0.5);
  const boxW = ty.wrapWidth > 0 ? Math.max(ty.wrapWidth, ...lineWidths) : maxW;
  const lh = size * ty.lineHeight;
  const boxH = ty.vertical ? Math.max(1, lines.length) * lh : Math.max(1, lines.length) * lh;
  return { lines, lineWidths, maxW, boxW, boxH, size, lh, ...ty };
}
function textMetrics(sh) {
  const lay = textLayout(sh);
  return { w: lay.boxW + 4, h: lay.boxH + 2, lines: lay.lines, size: lay.size };
}
function geomBox(sh) {
  if (sh.type === 'callout') return calloutBounds(sh);
  if (sh.type === 'ellipse') {
    const rx = Math.abs(sh.rx), ry = Math.abs(sh.ry);
    return { x: sh.cx - rx, y: sh.cy - ry, w: rx * 2, h: ry * 2 };
  }
  const x0 = Math.min(sh.x, sh.x + sh.w), x1 = Math.max(sh.x, sh.x + sh.w);
  const y0 = Math.min(sh.y, sh.y + sh.h), y1 = Math.max(sh.y, sh.y + sh.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function boxOf(sh) {
  if (!sh) return { x: 0, y: 0, w: 0, h: 0 };
  switch (sh.type) {
    case 'path': {
      const pts = sh.points || [];
      if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
      const pad = (Number(sh.width) || 2) / 2;
      return { x: x0 - pad, y: y0 - pad, w: Math.max(1e-6, x1 - x0 + pad * 2), h: Math.max(1e-6, y1 - y0 + pad * 2) };
    }
    case 'line': case 'arrow': case 'darrow': {
      const pad = (Number(sh.width) || 2) / 2 + (sh.type === 'line' ? 0 : 12);
      const x0 = Math.min(sh.x1, sh.x2), y0 = Math.min(sh.y1, sh.y2);
      return { x: x0 - pad, y: y0 - pad, w: Math.abs(sh.x2 - sh.x1) + pad * 2, h: Math.abs(sh.y2 - sh.y1) + pad * 2 };
    }
    case 'rect': case 'roundrect': case 'diamond': case 'triangle': case 'image':
    case 'polygon': case 'star': case 'chart': case 'textOnPath': case 'table':
    case 'powerclip':
      return geomBox(sh);
    case 'ellipse':
      return geomBox(sh);
    case 'text': { const m = textMetrics(sh); return { x: sh.x - 2, y: sh.y - 2, w: m.w + 4, h: m.h + 4 }; }
    case 'callout': return calloutBounds(sh);
    default: return { x: 0, y: 0, w: 0, h: 0 };
  }
}
function unionBox(boxes) {
  if (!boxes.length) return { x: 0, y: 0, w: 0, h: 0 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}
function rectsOverlap(a, b) { return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; }

/* ------------------------------------------------------------------ V3.9 DR2/DR3 shared effect parameters */
/** Shared gradient endpoint formula for Canvas and SVG (angle 0° left→right, 90° top→bottom). */
function gradientEndpoints(sh) {
  const g = sh && sh.gradient;
  if (!g || (sh.fill !== undefined && sh.fill === 'none')) return null;
  const b = boxOf(sh);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const rad = ((Number(g.angle) || 0) * Math.PI) / 180;
  const dx = Math.cos(rad), dy = Math.sin(rad);
  const extent = Math.abs(b.w * dx) + Math.abs(b.h * dy);
  return { x0: cx - (dx * extent) / 2, y0: cy - (dy * extent) / 2, x1: cx + (dx * extent) / 2, y1: cy + (dy * extent) / 2 };
}
/** V4.2 V2: shared normalized stop list for Canvas and SVG (V3.9 two-color fallback). */
function gradientStops(sh) {
  const g = sh && sh.gradient;
  if (!g) return [];
  const raw = Array.isArray(g.stops) && g.stops.length >= 2
    ? g.stops.slice(0, 8)
    : [{ offset: 0, color: g.from || '#bfdbfe' }, { offset: 1, color: g.to || '#2563eb' }];
  return raw.map((s) => ({
    offset: clamp(Number(s && s.offset) || 0, 0, 1),
    color: /^#[0-9a-f]{6}$/i.test(String((s && s.color) || '')) ? s.color : '#bfdbfe',
  })).sort((a, b) => a.offset - b.offset);
}
/** V4.2 V2: radial geometry shared by Canvas createRadialGradient and SVG <radialGradient>. */
function radialGradientGeom(sh) {
  const g = sh && sh.gradient;
  if (!g || g.type !== 'radial' || (sh.fill !== undefined && sh.fill === 'none')) return null;
  const b = boxOf(sh);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const r = Math.hypot(b.w, b.h) / 2;
  const c = Array.isArray(g.center) ? g.center : [0, 0];
  const fx = cx + clamp(Number(c[0]) || 0, -1, 1) * b.w / 2;
  const fy = cy + clamp(Number(c[1]) || 0, -1, 1) * b.h / 2;
  return { cx, cy, r, fx, fy };
}
/** Normalize a single-color shadow so Canvas and SVG consume identical parameters. */
function shadowOf(sh) {
  const s = sh && sh.shadow;
  if (!s) return null;
  let color = String(s.color || '#334155').trim();
  let alpha = null;
  if (/^#[0-9a-f]{8}$/i.test(color)) {
    alpha = parseInt(color.slice(7, 9), 16) / 255;
    color = color.slice(0, 7);
  } else if (!/^#[0-9a-f]{6}$/i.test(color)) {
    color = '#334155';
  }
  const op = alpha !== null
    ? alpha
    : (sh.opacity === undefined ? 1 : clamp(Number(sh.opacity), 0.05, 1));
  const r = parseInt(color.slice(1, 3), 16), g = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
  return {
    color,
    canvasColor: op < 0.999 ? `rgba(${r},${g},${b},${op.toFixed(3)})` : color,
    blur: Math.max(0, Number(s.blur) || 0),
    offsetX: Number(s.offsetX) || 0,
    offsetY: Number(s.offsetY) || 0,
    opacity: op,
    stdDeviation: Math.max(0, (Number(s.blur) || 0) / 2),
  };
}
/** Unique SVG defs ID within one buildSvg() export. */
function svgDefId(prefix, index, token) { return `${prefix}-${token}-${index}`; }

/* ------------------------------------------------------------------ V5.3 M1 pattern / hatch fill (Canvas + SVG single geometry) */
function hexColor(v, fallback = '') {
  return /^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : fallback;
}
function normalizePattern(p) {
  const q = p && typeof p === 'object' ? p : {};
  return {
    kind: PATTERN_KINDS.includes(q.kind) ? q.kind : 'hatch',
    angle: clamp(Math.round(Number(q.angle) || 0), -360, 360),
    spacing: clamp(Number(q.spacing) || 10, 3, 80),
    color: hexColor(q.color, '#64748b'),
    bg: hexColor(q.bg, ''),
    scale: clamp(Number(q.scale) || 1, 0.25, 4),
  };
}
/** Primitive list shared by Canvas tile and SVG <pattern> so both render identically. */
function patternTileSpec(p) {
  const q = normalizePattern(p);
  const u = clamp(q.spacing * q.scale, 3, 80);
  const lw = Math.max(0.8, u * 0.14);
  const items = [];
  let w = u, h = u;
  if (q.kind === 'hatch' || q.kind === 'crosshatch') {
    items.push({ type: 'line', x1: 0, y1: 0, x2: 0, y2: h, width: lw });
    if (q.kind === 'crosshatch') items.push({ type: 'line', x1: 0, y1: 0, x2: w, y2: 0, width: lw });
  } else if (q.kind === 'dots') {
    items.push({ type: 'circle', cx: u / 2, cy: u / 2, r: Math.max(0.8, u * 0.16) });
  } else if (q.kind === 'checker') {
    const half = u / 2;
    items.push({ type: 'rect', x: 0, y: 0, w: half, h: half });
    items.push({ type: 'rect', x: half, y: half, w: half, h: half });
  } else if (q.kind === 'brick') {
    w = u * 2; h = u;
    const m = Math.max(0.6, u * 0.07);
    const bh = h / 2;
    items.push({ type: 'rect', x: m, y: m, w: u - 2 * m, h: bh - 2 * m });
    items.push({ type: 'rect', x: u + m, y: bh + m, w: u - 2 * m, h: bh - 2 * m });
    items.push({ type: 'rect', x: m, y: bh + m, w: u - 2 * m, h: bh - 2 * m });
  }
  return { w, h, color: q.color, bg: q.bg, angle: q.angle, items };
}
function patternTileFor(p) {
  const q = normalizePattern(p);
  const key = JSON.stringify(q);
  if (patternTileCache.has(key)) return patternTileCache.get(key);
  const spec = patternTileSpec(q);
  const tile = document.createElement('canvas');
  tile.width = Math.max(1, Math.ceil(spec.w));
  tile.height = Math.max(1, Math.ceil(spec.h));
  const x = tile.getContext('2d');
  if (spec.bg) { x.fillStyle = spec.bg; x.fillRect(0, 0, tile.width, tile.height); }
  x.fillStyle = spec.color;
  x.strokeStyle = spec.color;
  x.lineCap = 'butt';
  for (const it of spec.items) {
    if (it.type === 'line') {
      x.lineWidth = it.width; x.beginPath(); x.moveTo(it.x1, it.y1); x.lineTo(it.x2, it.y2); x.stroke();
    } else if (it.type === 'circle') {
      x.beginPath(); x.arc(it.cx, it.cy, it.r, 0, Math.PI * 2); x.fill();
    } else if (it.type === 'rect') {
      x.fillRect(it.x, it.y, it.w, it.h);
    }
  }
  const out = { canvas: tile, spec, key };
  patternTileCache.set(key, out);
  if (patternTileCache.size > 64) patternTileCache.delete(patternTileCache.keys().next().value);
  return out;
}
/** Rotated Pattern about the shape bounds center (matches SVG rotate(angle cx cy)). */
function patternCanvasFill(c, sh, b) {
  const q = normalizePattern(sh.pattern);
  const tile = patternTileFor(q);
  const pat = c.createPattern(tile.canvas, 'repeat');
  if (pat && typeof pat.setTransform === 'function' && typeof DOMMatrix !== 'undefined') {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    pat.setTransform(new DOMMatrix().translate(cx, cy).rotate(q.angle).translate(-cx, -cy));
  }
  return pat;
}
function patternSvgDef(p, id, b) {
  const spec = patternTileSpec(p);
  const f = (v) => Number(v).toFixed(2);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const body = [];
  if (spec.bg) body.push(`<rect x="0" y="0" width="${f(spec.w)}" height="${f(spec.h)}" fill="${spec.bg}"/>`);
  for (const it of spec.items) {
    if (it.type === 'line') body.push(`<line x1="${f(it.x1)}" y1="${f(it.y1)}" x2="${f(it.x2)}" y2="${f(it.y2)}" stroke="${spec.color}" stroke-width="${f(it.width)}" stroke-linecap="butt"/>`);
    else if (it.type === 'circle') body.push(`<circle cx="${f(it.cx)}" cy="${f(it.cy)}" r="${f(it.r)}" fill="${spec.color}"/>`);
    else if (it.type === 'rect') body.push(`<rect x="${f(it.x)}" y="${f(it.y)}" width="${f(it.w)}" height="${f(it.h)}" fill="${spec.color}"/>`);
  }
  return `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${f(spec.w)}" height="${f(spec.h)}" patternTransform="rotate(${spec.angle} ${f(cx)} ${f(cy)})">${body.join('')}</pattern>`;
}

/* ------------------------------------------------------------------ V4.0 single-source chart rendering */
/** Serializable theme snapshot embedded in chart objects so reopening preserves appearance. */
function themeSnap() {
  const th = getTheme();
  return {
    text1: th.text1, text2: th.text2, text3: th.text3, grid: th.grid, axis: th.axis,
    elev: th.elev, canvas: th.canvas, isPaper: th.isPaper, font: th.font, mono: th.mono,
  };
}
function chartObjId(sh) {
  let id = chartObjIds.get(sh);
  if (!id) { id = 'c' + (++chartObjSeq); chartObjIds.set(sh, id); }
  return id;
}
/** Unified render options for chartToCanvas (Canvas / PNG / JPEG / SVG / PDF single source). */
function chartRenderOpts(sh) {
  const opts = sh.opts || {};
  const th = opts.themeSnap || themeSnap();
  const cname = (sh.chart && sh.chart.palette) || 'aurora';
  const colors = Array.isArray(opts.colors) && opts.colors.length
    ? opts.colors : palette(cname, th.isPaper ? 'paper' : 'ink');
  return {
    theme: th,
    colors,
    customTheme: th,
    bgColor: th.isPaper ? '#FFFFFF' : '#101A2E',
    figure: opts.figure || {},
  };
}
/** Cache key includes target size, data revision and a per-object namespace (duplicate-safe). */
function chartImageFor(sh) {
  const b = geomBox(sh);
  const w = Math.max(40, Math.round(b.w)), h = Math.max(40, Math.round(b.h));
  const rev = Number(sh.rev) || 1;
  const key = `${w}x${h}|${rev}|${chartObjId(sh)}`;
  if (chartCanvasCache.has(key)) return chartCanvasCache.get(key);
  if (!sh.data || !Array.isArray(sh.data.series)) {
    return sh.thumb || null;
  }
  let c = null;
  try {
    c = chartToCanvas(sh.data, chartRenderOpts(sh), { width: w, height: h });
  } catch {
    return sh.thumb || null;
  }
  chartCanvasCache.set(key, c);
  if (chartCanvasCache.size > 32) chartCanvasCache.delete(chartCanvasCache.keys().next().value);
  return c;
}
function chartDataUrlFor(sh) {
  const img = chartImageFor(sh);
  if (typeof img === 'string') return img;
  return img ? img.toDataURL('image/png') : null;
}

/* ------------------------------------------------------------------ V5.0 M1 single-source object filter chain */
function isFilterSupported() {
  if (filterSupported === null) filterSupported = 'filter' in ctx;
  return filterSupported;
}
function normalizeFilterChain(chain) {
  return (Array.isArray(chain) ? chain : [])
    .map((f) => {
      const kind = f && (f.kind || f.type);
      const spec = FILTER_SPECS[kind];
      if (!spec) return null;
      return { kind, value: clamp(Number(f.value) || 0, spec.min, spec.max), enabled: f.enabled !== false };
    })
    .filter(Boolean);
}
/** Fixed order: blur → brightness → contrast → saturate → hue-rotate → sepia → invert. */
function filterCss(chain) {
  const list = normalizeFilterChain(chain).filter((f) => f.enabled);
  const byKind = new Map(list.map((f) => [f.kind, f.value]));
  return FILTER_ORDER.filter((k) => byKind.has(k)).map((k) => {
    const spec = FILTER_SPECS[k], v = byKind.get(k);
    return `${k}(${Number(v.toFixed(3))}${spec.unit})`;
  }).join(' ');
}
function filterKey(sh) {
  return JSON.stringify({ css: filterCss(sh && sh.filterChain), opacity: sh && sh.opacity,
    gradient: sh && sh.gradient, shadow: sh && sh.shadow });
}
/** Offscreen once → PNG dataURL shared by Canvas, SVG and all four export paths. */
function filteredShapeImageFor(sh) {
  if (!sh || sh.visible === false) return null;
  const css = filterCss(sh && sh.filterChain);
  if (!css || !isFilterSupported()) return null;
  const b = geomBox(sh);
  const w = Math.max(1, Math.round(b.w)), h = Math.max(1, Math.round(b.h));
  const blur = (normalizeFilterChain(sh.filterChain).find((f) => f.kind === 'blur' && f.enabled) || {}).value || 0;
  const pad = Math.ceil(blur) + 8;
  const ss = Math.max(1, Math.min(2, viewScale));
  const key = `${w}x${h}|${pad}|${ss}|${Number(sh.rev) || 1}|${filterKey(sh)}|${chartObjId(sh)}`;
  if (offscreenCache.has(key)) return offscreenCache.get(key);
  try {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil((w + 2 * pad) * ss));
    c.height = Math.max(1, Math.ceil((h + 2 * pad) * ss));
    const x = c.getContext('2d');
    x.setTransform(ss, 0, 0, ss, (pad - b.x) * ss, (pad - b.y) * ss);
    x.filter = css;
    drawShape(x, sh, false, true, true);
    const out = { url: c.toDataURL('image/png'), pad, css };
    offscreenCache.set(key, out);
    if (offscreenCache.size > 32) offscreenCache.delete(offscreenCache.keys().next().value);
    return out;
  } catch { return null; }
}
/* ------------------------------------------------------------------ V5.1 M5 text on path (single-source offscreen) */
function samplePathNodes(nodes, closed = false, step = 0.5) {
  const pts = [];
  const list = (nodes || []).filter((n) => n && Number.isFinite(n.x) && Number.isFinite(n.y));
  if (list.length < 2) return pts;
  const pushCubic = (p0, p1, p2, p3) => {
    const n = Math.max(2, Math.min(200, Math.ceil(Math.hypot(p3.x - p0.x, p3.y - p0.y) / step)));
    for (let k = 1; k <= n; k++) {
      const t = k / n, u = 1 - t;
      pts.push({ x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y });
    }
  };
  pts.push({ x: list[0].x, y: list[0].y });
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1], b = list[i];
    if (a.out || b.in) {
      const c1 = a.out ? { x: a.x + a.out[0], y: a.y + a.out[1] } : a;
      const c2 = b.in ? { x: b.x + b.in[0], y: b.y + b.in[1] } : b;
      pushCubic(a, c1, c2, b);
    } else pushCubic(a, a, b, b);
  }
  if (closed && list.length > 2) {
    const a = list[list.length - 1], b = list[0];
    const c1 = a.out ? { x: a.x + a.out[0], y: a.y + a.out[1] } : a;
    const c2 = b.in ? { x: b.x + b.in[0], y: b.y + b.in[1] } : b;
    pushCubic(a, c1, c2, b);
  }
  return pts;
}
function cumulativeArc(samples) {
  const cum = [0];
  for (let i = 1; i < samples.length; i++) cum.push(cum[i - 1] + Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y));
  return cum;
}
function pointAndTangentAt(samples, cum, s) {
  if (samples.length < 2) return null;
  const L = cum[cum.length - 1];
  if (L < 1e-6) return null;
  const d = clamp(s, 0, L);
  let lo = 0, hi = cum.length - 1;
  while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; }
  const seg = Math.max(1e-9, cum[hi] - cum[lo]);
  const t = (d - cum[lo]) / seg;
  const a = samples[lo], b = samples[hi];
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, theta: Math.atan2(b.y - a.y, b.x - a.x) };
}
function drawTextOnPathBody(c, sh) {
  const tp = sh.textPath || {};
  const samples = samplePathNodes(sh.nodes || sh.pathNodes, !!sh.closed);
  if (samples.length < 2) return;
  const cum = cumulativeArc(samples), L = cum[cum.length - 1];
  const text = String(sh.text || '');
  if (!text || L < 1e-6) return;
  const size = Number(tp.size || sh.size || 20);
  const font = tp.font || sh.font || 'msyh';
  c.save();
  c.font = `${tp.bold ? '700 ' : ''}${tp.italic ? 'italic ' : ''}${size}px ${fontStack(font)}`;
  c.fillStyle = sh.stroke || '#0f172a';
  c.textAlign = 'left'; c.textBaseline = 'middle';
  const chars = Array.from(text);
  const widths = chars.map((ch) => c.measureText(ch).width);
  const totalW = widths.reduce((a, b) => a + b, 0);
  const scale = tp.fit === false ? 1 : Math.min(1.5, Math.max(0.5, L / Math.max(1, totalW)));
  const offset = clamp(Number(tp.startOffset) || 0, 0, 1);
  const rtl = tp.direction === 'rtl';
  let acc = 0;
  for (let i = 0; i < chars.length; i++) {
    const w = widths[i] * scale;
    const s = rtl ? L - offset * L - acc - w / 2 : offset * L + acc + w / 2;
    acc += w;
    if (s < 0 || s > L) continue;
    const pos = pointAndTangentAt(samples, cum, s);
    if (!pos) continue;
    c.save();
    c.translate(pos.x, pos.y);
    c.rotate(pos.theta + (tp.side === 'below' ? Math.PI : 0));
    const dy = tp.side === 'below' ? size / 2 : -size / 2;
    c.fillText(chars[i], -widths[i] / 2, dy);
    c.restore();
  }
  c.restore();
}
function textPathKey(sh) {
  return JSON.stringify({ text: sh.text, textPath: sh.textPath, nodes: sh.nodes || sh.pathNodes, font: sh.font, size: sh.size });
}
function textOnPathImageFor(sh) {
  if (!sh || sh.type !== 'textOnPath' || sh.visible === false) return null;
  const b = geomBox(sh);
  const w = Math.max(1, Math.round(b.w)), h = Math.max(1, Math.round(b.h));
  const size = Number((sh.textPath && sh.textPath.size) || sh.size || 20);
  const pad = Math.ceil(size) + 8;
  const ss = Math.max(1, Math.min(2, viewScale));
  const key = `${w}x${h}|${pad}|${ss}|${Number(sh.rev) || 1}|${textPathKey(sh)}|${chartObjId(sh)}`;
  if (offscreenCache.has(key)) return offscreenCache.get(key);
  try {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil((w + 2 * pad) * ss));
    c.height = Math.max(1, Math.ceil((h + 2 * pad) * ss));
    const x = c.getContext('2d');
    x.setTransform(ss, 0, 0, ss, (pad - b.x) * ss, (pad - b.y) * ss);
    drawTextOnPathBody(x, sh);
    const out = { url: c.toDataURL('image/png'), pad, css: '' };
    offscreenCache.set(key, out);
    if (offscreenCache.size > 32) offscreenCache.delete(offscreenCache.keys().next().value);
    return out;
  } catch { return null; }
}
function insertTextOnPath(text = '', pathSpec = null) {
  let src = pathSpec;
  if (!src) {
    const items = editableSelection();
    src = items.find((s) => s.type === 'path' || s.type === 'line' || s.type === 'arrow') || shapes.find((s) => s.type === 'path');
  }
  if (!src) { flash(t('draw.textpath_need_path'), true); return null; }
  const nodes = src.nodes ? JSON.parse(JSON.stringify(src.nodes)) : (src.points || [[src.x1, src.y1], [src.x2, src.y2]]).map((p) => ({ x: p[0], y: p[1], type: 'corner' }));
  const samples = samplePathNodes(nodes, !!src.closed);
  if (samples.length < 2) { flash(t('draw.textpath_need_path'), true); return null; }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of samples) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const before = snapshot();
  const sh = {
    type: 'textOnPath', x: x0, y: y0 - 24, w: Math.max(40, x1 - x0), h: Math.max(40, y1 - y0 + 48),
    name: t('draw.textpath_title'), opacity: 1, layerId: src.layerId || activeLayer, groupId: 0,
    rotate: 0, skewX: 0, skewY: 0, stroke: style.stroke,
    text: String(text || qs('#v50-tp-text')?.value || '数统科研示意图'),
    nodes, closed: !!src.closed,
    textPath: {
      direction: qs('#v50-tp-dir')?.value || 'ltr',
      startOffset: (Number(qs('#v50-tp-offset')?.value) || 0) / 100,
      side: qs('#v50-tp-side')?.value || 'above',
      fit: qs('#v50-tp-fit') ? qs('#v50-tp-fit').checked : true,
      font: style.font, size: style.fontSize, bold: style.bold, italic: style.italic,
    },
  };
  shapes.push(sh); selection = [sh];
  commitHistory(before); redraw(); updatePanels();
  flash(t('draw.textpath_inserted'));
  return sh;
}
function doBoolean(kind) {
  const items = editableSelection();
  if (items.some((s) => s.type === 'table')) { flash(t('cdr.table_bool_reject'), true); return null; }
  if (items.some((s) => s.type === 'powerclip')) { flash(t('cdr.powerclip_bool_reject'), true); return null; }
  if (items.length < 2) { flash(t('draw.boolean_need_two'), true); return null; }
  const ordered = shapes.filter((s) => items.includes(s));
  const res = booleanOp(kind, ordered[0], ordered[1]);
  if (!res.ok) { flash(t('draw.boolean_degenerate'), true); return null; }
  const before = snapshot();
  for (const s of [ordered[0], ordered[1]]) { const i = shapes.indexOf(s); if (i >= 0) shapes.splice(i, 1); }
  shapes.push(res.shape);
  selection = [res.shape];
  commitHistory(before); redraw(); updatePanels();
  return res.shape;
}

function activeFilterTargets() {
  const items = editableSelection();
  return items.length ? items : [];
}
function currentFilterChain() {
  const items = editableSelection();
  if (items.length === 1) return normalizeFilterChain(items[0].filterChain);
  return normalizeFilterChain(style.filterChain);
}
function writeFilterChain(chain) {
  if (!isFilterSupported()) { flash(t('draw.filter_unsupported'), true); return false; }
  const before = snapshot();
  const norm = normalizeFilterChain(chain);
  style.filterChain = norm.map((x) => ({ ...x }));
  const targets = activeFilterTargets();
  if (targets.length) {
    for (const sh of targets) {
      if (norm.length) sh.filterChain = norm.map((x) => ({ ...x }));
      else delete sh.filterChain;
    }
  }
  commitHistory(before);
  renderFilterChain(); redraw(); updatePanels();
  return true;
}
function renderFilterChain() {
  const list = qs('#v50-filter-chain');
  if (!list) return;
  clear(list);
  const chain = currentFilterChain();
  if (!chain.length) { list.appendChild(h('div', { class: 'small dim' }, t('draw.filter_empty'))); return; }
  chain.forEach((f, i) => {
    const spec = FILTER_SPECS[f.kind];
    list.appendChild(h('div', { class: `v50-filter-row ${f.enabled ? '' : 'is-off'}`, dataset: { index: String(i) } },
      h('input', { type: 'checkbox', class: 'v50-filter-enable', checked: !!f.enabled, dataset: { index: String(i) }, title: t('draw.filter_enable') }),
      h('span', { class: 'v50-filter-name' }, t(spec.key)),
      h('span', { class: 'v50-filter-row-val' }, `${Number(f.value.toFixed(2))}${spec.unit}`),
      h('button', { class: 'v50-filter-up', type: 'button', dataset: { index: String(i) }, title: t('draw.filter_up') }, '↑'),
      h('button', { class: 'v50-filter-down', type: 'button', dataset: { index: String(i) }, title: t('draw.filter_down') }, '↓'),
      h('button', { class: 'v50-filter-del', type: 'button', dataset: { index: String(i) }, title: t('draw.filter_remove') }, '×')));
  });
}

/** Pure CSV parser: header optional, comma-separated, invalid rows skipped, capped at MAX_POINTS. */
function parseCsvValues(text, colIndex = 0) {
  const lines = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const rows = lines.map((ln) => ln.split(',')).filter((cells) => cells.some((c) => String(c || '').trim() !== ''));
  if (!rows.length) return { values: [], skipped: 0, truncated: false };
  const isNum = (s) => { const raw = String(s ?? '').trim(); return raw !== '' && Number.isFinite(Number(raw)); };
  let start = rows[0].some((c) => !isNum(c)) ? 1 : 0;
  const values = [];
  let skipped = 0;
  for (let i = start; i < rows.length; i++) {
    const cells = rows[i];
    let idx = colIndex > 0 ? colIndex - 1 : -1;
    if (idx < 0 || idx >= cells.length) idx = cells.findIndex((c) => isNum(c));
    if (idx < 0 || !isNum(cells[idx])) { skipped++; continue; }
    values.push(Number(String(cells[idx]).trim()));
    if (values.length >= MAX_POINTS) break;
  }
  const truncated = values.length >= MAX_POINTS;
  return { values: truncated ? values.slice(0, MAX_POINTS) : values, skipped, truncated };
}

/** Build a ChartRequest for the Rust chart_data command. */
function buildChartReq(spec, valuesOverride = null) {
  const values = valuesOverride !== null ? valuesOverride : csvValues;
  const req = {
    type: spec.kind,
    source: spec.source || 'result',
    refs: Array.isArray(spec.refs) ? spec.refs.map((r) => ({ ...r })) : [],
    palette: spec.palette || 'aurora',
  };
  if (req.source === 'csv') {
    req.values = values.slice(0, MAX_POINTS);
  } else {
    if (spec.variable) req.variable = spec.variable;
    if (req.source === 'column') req.column = spec.variable || spec.column || undefined;
  }
  if (req.type === 'histogram') {
    req.bins = clamp(Math.round(Number(spec.bins) || 30), 4, 120);
    req.kde = !!spec.kde;
    req.cumulative = !!spec.cumulative;
  }
  return req;
}

/** Create a self-contained chart shape; data is the source of truth, thumb is a fallback. */
function makeChartShape(spec, data, geom = null) {
  const w = geom && geom.w ? Math.max(40, Math.round(geom.w)) : 720;
  const h = geom && geom.h ? Math.max(40, Math.round(geom.h)) : 440;
  const x = geom && geom.x !== undefined ? Math.round(geom.x) : Math.round((W - w) / 2);
  const y = geom && geom.y !== undefined ? Math.round(geom.y) : Math.round((H - h) / 2);
  const th = themeSnap();
  const cname = spec.palette || 'aurora';
  const cs = palette(cname, th.isPaper ? 'paper' : 'ink');
  const label = t(`chart.t.${spec.kind}`);
  const fig = { title: label, subtitle: data.subtitle || '', showLegend: true, legend: [] };
  const shape = {
    type: 'chart', x, y, w, h, name: label, opacity: 1,
    layerId: activeLayer, groupId: 0, rotate: 0, skewX: 0, skewY: 0,
    chart: {
      kind: spec.kind,
      source: spec.source || 'result',
      variable: spec.source === 'csv' ? null : (spec.variable || null),
      column: spec.source === 'column' ? (spec.variable || spec.column || null) : null,
      bins: spec.kind === 'histogram' ? clamp(Math.round(Number(spec.bins) || 30), 4, 120) : null,
      kde: spec.kind === 'histogram' ? !!spec.kde : null,
      cumulative: spec.kind === 'histogram' ? !!spec.cumulative : null,
      refs: Array.isArray(spec.refs) ? spec.refs.map((r) => ({ ...r })) : [],
      palette: cname,
    },
    opts: { colors: cs.slice(), themeSnap: th, figure: fig },
    data,
    rev: 1,
  };
  if (shape.chart.kind === 'qq' && shape.data && shape.data.series && shape.data.series[0]
      && shape.data.series[0].extra && shape.data.series[0].extra.line) {
    shape.data.meta = shape.data.meta || {};
    shape.data.meta.fitLine = shape.data.series[0].extra.line;
  }
  return shape;
}

async function refreshSourceMeta() {
  try {
    const m = await call('chart_source_meta');
    if (m && typeof m === 'object') dataSourceMeta = m;
  } catch {
    dataSourceMeta = { hasResult: false, resultVariables: [], columns: [], defaultVariable: '' };
  }
  if (!chartSpec.variable) chartSpec.variable = dataSourceMeta.defaultVariable || '';
  renderSourcePanel();
  return dataSourceMeta;
}
function hasUsableData() {
  if (chartSpec.source === 'csv') return csvValues.length > 0;
  if (chartSpec.source === 'column') return !!chartSpec.variable && dataSourceMeta.columns.includes(chartSpec.variable);
  return !!chartSpec.variable && !!dataSourceMeta.hasResult && dataSourceMeta.resultVariables.includes(chartSpec.variable);
}
function chartSupportsSource(kind, source = chartSpec.source) {
  // The remaining chart families are metric/series charts and require a
  // completed result. Sample-only sources should not present buttons that the
  // backend cannot populate with category/metric rows.
  if (source === 'csv' || source === 'column') return SAMPLE_CHART_TYPES.has(kind);
  return true;
}
function renderSourcePanel() {
  const sel = qs('#data-source'), varSel = qs('#data-variable'), csvCtl = qs('#csv-controls');
  const prev = qs('#data-preview'), hint = qs('#data-hint');
  if (!sel) return;
  const canResult = !!dataSourceMeta.hasResult && dataSourceMeta.resultVariables.length > 0;
  const canColumn = dataSourceMeta.columns.length > 0;
  for (const opt of sel.options) {
    if (opt.value === 'result') opt.disabled = !canResult;
    if (opt.value === 'column') opt.disabled = !canColumn;
  }
  if (sel.value === 'result' && !canResult) sel.value = canColumn ? 'column' : 'csv';
  if (sel.value === 'column' && !canColumn) sel.value = 'csv';
  chartSpec.source = sel.value;
  if (csvCtl) csvCtl.hidden = sel.value !== 'csv';
  const opts = sel.value === 'column' ? dataSourceMeta.columns : dataSourceMeta.resultVariables;
  if (varSel) {
    clear(varSel);
    for (const name of opts) varSel.appendChild(h('option', { value: name }, name));
    varSel.disabled = !opts.length || sel.value === 'csv';
    if (opts.length) {
      if (!opts.includes(chartSpec.variable)) chartSpec.variable = opts[0];
      varSel.value = chartSpec.variable;
    } else {
      chartSpec.variable = '';
    }
    const dflt = dataSourceMeta.defaultVariable;
    if (dflt && !chartSpec.variable && sel.value !== 'csv') { chartSpec.variable = dflt; varSel.value = dflt; }
  }
  if (sel.value !== 'csv') csvValues = [];
  if (prev) {
    prev.textContent = sel.value === 'csv'
      ? (csvValues.length ? `n=${csvValues.length} · [${csvValues.slice(0, 5).join(', ')}]` : 'n=0')
      : (chartSpec.variable ? `n=? · ${chartSpec.variable}` : 'n=0');
  }
  if (hint) hint.textContent = (sel.value !== 'csv' && !canResult && !canColumn) ? t('draw.data_no_source') : '';
  document.querySelectorAll('.chart-type-btn').forEach((b) => { b.disabled = !hasUsableData() || !chartSupportsSource(b.dataset.chart); });
  const ins = qs('#btn-chart-insert'); if (ins) ins.disabled = !hasUsableData() || !chartSupportsSource(chartSpec.kind);
}

/** Insert one chart object from the current panel state or an explicit spec. */
async function insertChart(spec = null) {
  if (editingText) commitTextEdit(false);
  const cfg = { ...chartSpec };
  const pass = spec || {};
  if (pass.chartType) cfg.kind = pass.chartType;
  for (const k of ['kind', 'source', 'variable', 'column', 'bins', 'kde', 'cumulative', 'refs', 'palette', 'values']) {
    if (pass[k] !== undefined) cfg[k] = pass[k];
  }
  if (Array.isArray(pass.values) && pass.source === undefined) cfg.source = 'csv';
  if (!CHART_TYPES.includes(cfg.kind) || !chartSupportsSource(cfg.kind, cfg.source)) { flash(t('draw.data_no_source'), true); return null; }
  const values = Array.isArray(cfg.values) ? cfg.values : csvValues;
  if (cfg.source === 'csv' && !values.length) { flash(t('draw.data_no_source'), true); return null; }
  if (cfg.source !== 'csv' && !cfg.variable) {
    cfg.variable = dataSourceMeta.defaultVariable
      || (cfg.source === 'column' ? dataSourceMeta.columns[0] : dataSourceMeta.resultVariables[0]) || '';
  }
  if (cfg.source !== 'csv' && !cfg.variable) { flash(t('draw.data_no_source'), true); return null; }
  let data = null;
  try {
    data = await call('chart_data', { req: buildChartReq(cfg, values) });
  } catch (e) {
    flash((e && e.message) || String(e), true);
    return null;
  }
  if (!data || (data.notes && data.notes.length) || !Array.isArray(data.series) || !data.series.length) {
    flash(t('draw.data_no_source'), true);
    return null;
  }
  const geom = (pass.x !== undefined || pass.y !== undefined || pass.w !== undefined || pass.h !== undefined)
    ? { x: pass.x, y: pass.y, w: pass.w, h: pass.h } : null;
  const before = snapshot();
  const sh = makeChartShape(cfg, data, geom);
  const thumb = chartDataUrlFor(sh);
  if (thumb) sh.thumb = thumb;
  shapes.push(sh);
  selection = [sh];
  commitHistory(before);
  redraw(); updatePanels();
  flash(t('draw.chart_insert'));
  return sh;
}

function resolveChartTarget(target) {
  if (target && typeof target === 'object') {
    // Object identity first: two charts may share the same name.
    const exact = shapes.find((s) => s === target);
    if (exact) return exact;
    return shapes.find((s) => s.type === 'chart' && s.name === target.name) || null;
  }
  const sel = primary();
  if (target === undefined || target === null) return sel && sel.type === 'chart' ? sel : null;
  if (typeof target === 'number') return shapes[target] && shapes[target].type === 'chart' ? shapes[target] : null;
  return shapes.find((s) => s.type === 'chart' && (s.name === target || String(shapes.indexOf(s)) === String(target))) || null;
}

/** Refresh one chart object in place (x/y/w/h/layerId preserved, rev++ for one undo step). */
async function refreshChart(target, patch = null) {
  const sh = resolveChartTarget(target);
  if (!sh || sh.type !== 'chart') { flash(t('draw.chart_no_sel'), true); return null; }
  const spec = { ...(sh.chart || {}), ...(patch || {}) };
  if (spec.source === 'csv') {
    // CSV is a local snapshot: explicit refresh only bumps rev/redraw, never re-fetches.
    const before = snapshot();
    sh.rev = (Number(sh.rev) || 0) + 1;
    const thumb = chartDataUrlFor(sh);
    if (thumb) sh.thumb = thumb;
    commitHistory(before);
    redraw(); updatePanels();
    flash(t('draw.chart_csv_snapshot'));
    return sh;
  }
  if (!spec.variable && !spec.column) spec.variable = dataSourceMeta.defaultVariable || '';
  if (!spec.variable && !spec.column) { flash(t('draw.data_no_source'), true); return null; }
  let data = null;
  try {
    data = await call('chart_data', { req: buildChartReq({ ...spec, source: spec.source || 'result' }) });
  } catch (e) {
    flash((e && e.message) || String(e), true);
    return null;
  }
  if (!data || (data.notes && data.notes.length) || !Array.isArray(data.series) || !data.series.length) {
    flash(t('draw.data_no_source'), true);
    return null;
  }
  const before = snapshot();
  sh.chart = spec;
  sh.data = data;
  if (spec.kind === 'qq' && data.series[0] && data.series[0].extra && data.series[0].extra.line) {
    data.meta = data.meta || {};
    data.meta.fitLine = data.series[0].extra.line;
  }
  sh.name = t(`chart.t.${spec.kind}`);
  if (sh.opts && sh.opts.figure) {
    sh.opts.figure.title = sh.name;
    sh.opts.figure.subtitle = data.subtitle || '';
  }
  sh.rev = (Number(sh.rev) || 0) + 1;
  const thumb = chartDataUrlFor(sh);
  if (thumb) sh.thumb = thumb;
  commitHistory(before);
  redraw(); updatePanels();
  return sh;
}

function syncChartPanels() {
  const items = editableSelection();
  const sh = items.length === 1 ? items[0] : null;
  const isChart = !!(sh && sh.type === 'chart');
  const stats = isChart && sh.data && sh.data.meta ? sh.data.meta.stats : null;
  for (const k of ['n', 'mean', 'median', 'sd', 'q1', 'q3', 'min', 'max']) {
    const el = qs('#stats-' + k);
    const v = stats && stats[k];
    if (el) el.textContent = (v !== null && v !== undefined && Number.isFinite(Number(v))) ? String(v) : t('draw.stats_no_data');
  }
  const refs = isChart && sh.chart && Array.isArray(sh.chart.refs) ? sh.chart.refs : [];
  document.querySelectorAll('.chart-ref').forEach((cb) => {
    cb.checked = refs.some((r) => r.kind === cb.dataset.ref);
    cb.disabled = !isChart || (isChart && sh.chart.source === 'csv');
  });
  const cust = refs.find((r) => r.kind === 'custom');
  const custIn = qs('#chart-ref-custom');
  if (custIn) {
    if (cust && Number.isFinite(Number(cust.value))) custIn.value = String(cust.value);
    custIn.disabled = !isChart || (isChart && sh.chart.source === 'csv');
  }
  const fitRow = qs('#chart-fit-row'), fitIn = qs('#chart-fit-line');
  const isQQ = isChart && sh.chart && sh.chart.kind === 'qq';
  if (fitRow) fitRow.hidden = !isQQ;
  if (fitIn && isQQ) {
    const line = sh.data && sh.data.series && sh.data.series[0] && sh.data.series[0].extra && sh.data.series[0].extra.line;
    fitIn.checked = !!line;
  }
  const sm = qs('#chart-summary'), hint = qs('#chart-hint'), rbtn = qs('#btn-chart-refresh');
  if (sm) sm.textContent = isChart
    ? t('draw.chart_summary', { type: t(`chart.t.${sh.chart.kind}`), n: stats && stats.n !== undefined ? stats.n : '—' })
    : '—';
  if (hint) hint.textContent = isChart
    ? (sh.chart.source === 'csv' ? t('draw.chart_csv_snapshot') : '') : t('draw.chart_no_sel');
  if (rbtn) rbtn.disabled = !isChart || sh.chart.source === 'csv';
  document.querySelectorAll('.chart-type-btn').forEach((b) => {
    b.classList.toggle('is-on', !!(isChart && sh.chart.kind === b.dataset.chart));
    b.disabled = !hasUsableData() || !chartSupportsSource(b.dataset.chart);
  });
  const ins = qs('#btn-chart-insert'); if (ins) ins.disabled = !hasUsableData() || !chartSupportsSource(chartSpec.kind);
  if (isChart && sh.chart.kind === 'histogram') {
    const bins = qs('#chart-bins'), kde = qs('#chart-kde'), cum = qs('#chart-cumulative');
    if (bins && sh.chart.bins !== null && sh.chart.bins !== undefined) bins.value = String(sh.chart.bins);
    if (kde && sh.chart.kde !== null && sh.chart.kde !== undefined) kde.checked = !!sh.chart.kde;
    if (cum && sh.chart.cumulative !== null && sh.chart.cumulative !== undefined) cum.checked = !!sh.chart.cumulative;
  }
  const histOpts = qs('#chart-hist-opts');
  if (histOpts) histOpts.hidden = !(isChart && sh.chart.kind === 'histogram');
  if (isChart && sh.chart.palette) {
    const pal = qs('#chart-palette'); if (pal) pal.value = sh.chart.palette;
  }
}

function applyChartRefs() {
  const sh = primary();
  if (!sh || sh.type !== 'chart' || sh.chart.source === 'csv') return;
  const custIn = qs('#chart-ref-custom');
  const cv = Number(custIn ? custIn.value : 0) || 0;
  const refs = [];
  document.querySelectorAll('.chart-ref').forEach((cb) => {
    if (!cb.checked) return;
    if (cb.dataset.ref === 'custom') refs.push({ kind: 'custom', value: cv, label: `${t('draw.stats_ref_custom')} ${cv}` });
    else refs.push({ kind: cb.dataset.ref });
  });
  refreshChart(sh, { refs });
}
function toggleChartFitLine(on) {
  const sh = primary();
  if (!sh || sh.type !== 'chart' || sh.chart.kind !== 'qq' || !sh.data) return;
  const before = snapshot();
  const ser = sh.data.series && sh.data.series[0];
  sh.data.meta = sh.data.meta || {};
  if (ser && ser.extra && typeof ser.extra === 'object') {
    if (on) {
      if (!ser.extra.line && sh.data.meta.fitLine) ser.extra.line = sh.data.meta.fitLine;
    } else {
      if (ser.extra.line) sh.data.meta.fitLine = ser.extra.line;
      delete ser.extra.line;
    }
  }
  sh.rev = (Number(sh.rev) || 0) + 1;
  commitHistory(before);
  redraw(); updatePanels();
}

/* geometry extraction for cheap move / resize originals */
function geomOf(sh) {
  if (sh && sh.type === 'callout') return CdrCallouts.normalizeCallout(sh);
  switch (sh.type) {
    case 'path': return {
      points: (sh.points || []).map((p) => [p[0], p[1]]),
      nodes: Array.isArray(sh.nodes) ? sh.nodes.map((n) => ({ ...n, in: n.in ? n.in.slice() : undefined, out: n.out ? n.out.slice() : undefined })) : null,
    };
    case 'line': case 'arrow': case 'darrow': return { x1: sh.x1, y1: sh.y1, x2: sh.x2, y2: sh.y2 };
    case 'ellipse': return { cx: sh.cx, cy: sh.cy, rx: sh.rx, ry: sh.ry };
    case 'text': return { x: sh.x, y: sh.y };
    case 'image': case 'rect': case 'roundrect': case 'diamond': case 'triangle':
    case 'polygon': case 'star': case 'chart': case 'textOnPath': case 'table':
    case 'powerclip': return { x: sh.x, y: sh.y, w: sh.w, h: sh.h };
    default: return {};
  }
}
function setGeom(sh, g, dx = 0, dy = 0) {
  if (sh.type === 'callout') { CdrCallouts.translateFrom(sh, g, dx, dy); return; }
  switch (sh.type) {
    case 'path':
      if (sh.nodes && g.nodes) {
        sh.nodes = g.nodes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }));
        syncPoints(sh);
      } else sh.points = (g.points || []).map((p) => [p[0] + dx, p[1] + dy]);
      break;
    case 'line': case 'arrow': case 'darrow': sh.x1 = g.x1 + dx; sh.y1 = g.y1 + dy; sh.x2 = g.x2 + dx; sh.y2 = g.y2 + dy; break;
    case 'ellipse': sh.cx = g.cx + dx; sh.cy = g.cy + dy; sh.rx = g.rx; sh.ry = g.ry; break;
    case 'text': sh.x = g.x + dx; sh.y = g.y + dy; break;
    case 'rect': case 'roundrect': case 'diamond': case 'triangle': case 'image':
    case 'polygon': case 'star': case 'chart': case 'textOnPath': case 'table':
    case 'powerclip':
      sh.x = g.x + dx; sh.y = g.y + dy; sh.w = g.w; sh.h = g.h; break;
    default: break;
  }
}
function normalizeShape(sh) {
  if (sh.type === 'callout') {
    const co = CdrCallouts.normalizeCallout(sh);
    sh.x = co.kind === 'line' || co.kind === 'arrow' ? co.lead.x1 : co.box.x;
    sh.y = co.kind === 'line' || co.kind === 'arrow' ? co.lead.y1 : co.box.y;
    sh.w = Math.max(1, co.box.w); sh.h = Math.max(1, co.box.h);
    return;
  }
  if (['rect', 'roundrect', 'diamond', 'triangle', 'image', 'polygon', 'star', 'chart', 'textOnPath', 'table', 'powerclip'].includes(sh.type)) {
    if (sh.w < 0) { sh.x += sh.w; sh.w = -sh.w; }
    if (sh.h < 0) { sh.y += sh.h; sh.h = -sh.h; }
    if (sh.w < 1) sh.w = 1;
    if (sh.h < 1) sh.h = 1;
  } else if (sh.type === 'ellipse') {
    sh.rx = Math.abs(sh.rx); sh.ry = Math.abs(sh.ry);
  }
}
function validShape(sh) {
  if (sh.type === 'callout') return !!(sh.callout && CdrCallouts.CALLOUT_KINDS.includes(sh.callout.kind));
  if (sh.type === 'powerclip') return !!(sh.powerclip && CdrPowerClip.CLIP_KINDS.includes(sh.powerclip.shape));
  if (sh.type === 'table') return CdrTable.validTable(sh);
  if (sh.type === 'path') return (sh.points || []).length >= 2;
  if (sh.type === 'line' || sh.type === 'arrow' || sh.type === 'darrow') return Math.hypot(sh.x2 - sh.x1, sh.y2 - sh.y1) >= 3;
  if (sh.type === 'ellipse') return Math.abs(sh.rx) >= 2.5 && Math.abs(sh.ry) >= 2.5;
  if (['rect', 'roundrect', 'diamond', 'triangle', 'polygon', 'star'].includes(sh.type)) return Math.abs(sh.w) >= 4 && Math.abs(sh.h) >= 4;
  // V4.0: unknown types (including 'chart' in V3.9) are accepted and silently skipped by drawShape/buildSvg.
  return true;
}

/* ------------------------------------------------------------------ hit testing & handles */
function distSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t0 = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t0 = clamp(t0, 0, 1);
  return Math.hypot(px - (x1 + t0 * dx), py - (y1 + t0 * dy));
}
function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function hitShape(sh, x, y) {
  if (!sh || sh.visible === false || sh.locked === true) return false;
  if (sh.type === 'callout') return CdrCallouts.hitTest(sh, x, y);
  if (sh.type === 'path') {
    const pts = sh.points || [];
    const tol = Math.max(7, (Number(sh.width) || 2) / 2 + 5);
    const outline = (sh.nodes && sh.nodes.length > 1)
      ? samplePathNodes(sh.nodes, !!sh.closed, 2)
      : pts.map((p) => ({ x: p[0], y: p[1] }));
    if (!outline.length) return false;
    if (outline.length === 1) return Math.hypot(x - outline[0].x, y - outline[0].y) <= tol;
    // V5.2 M1: closed Bezier/boolean paths are hit-testable by their filled interior.
    if (sh.closed && sh.nodes && sh.nodes.length >= 3) {
      const poly = samplePathNodes(sh.nodes, true, 2);
      if (poly.length >= 3 && pointInPolygon(x, y, poly)) return true;
    }
    for (let i = 1; i < outline.length; i++) {
      if (distSeg(x, y, outline[i - 1].x, outline[i - 1].y, outline[i].x, outline[i].y) <= tol) return true;
    }
    if (sh.closed && outline.length > 2) {
      const a = outline[outline.length - 1], b = outline[0];
      if (distSeg(x, y, a.x, a.y, b.x, b.y) <= tol) return true;
    }
    return false;
  }
  if (sh.type === 'line' || sh.type === 'arrow' || sh.type === 'darrow') {
    return distSeg(x, y, sh.x1, sh.y1, sh.x2, sh.y2) <= Math.max(8, (Number(sh.width) || 2) / 2 + 5);
  }
  // V4.0: chart objects share the default rectangular hit test via boxOf().
  const b = boxOf(sh);
  const pad = 5;
  return x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;
}
function boxHandles(b) {
  return [
    { id: 'nw', x: b.x, y: b.y }, { id: 'n', x: b.x + b.w / 2, y: b.y }, { id: 'ne', x: b.x + b.w, y: b.y },
    { id: 'e', x: b.x + b.w, y: b.y + b.h / 2 }, { id: 'se', x: b.x + b.w, y: b.y + b.h }, { id: 's', x: b.x + b.w / 2, y: b.y + b.h },
    { id: 'sw', x: b.x, y: b.y + b.h }, { id: 'w', x: b.x, y: b.y + b.h / 2 },
  ];
}
/** V4.2 V1: three transform handles offset from the 8 resize handles (V3.8 D2 unchanged). */
function v42TransformHandles(sh) {
  if (!sh || ['line', 'arrow', 'darrow', 'text', 'callout'].includes(sh.type)) return [];
  const b = boxOf(sh);
  return [
    { id: 'rotate', x: b.x + b.w / 2, y: b.y - ROTATE_OFFSET },
    { id: 'skewH', x: b.x + b.w / 2, y: b.y - SKEW_OFFSET },
    { id: 'skewV', x: b.x + b.w + SKEW_OFFSET, y: b.y + b.h / 2 },
  ];
}
function getHandles(sh) {
  if (!sh) return [];
  // A single selected group shows the union box handles.
  if (sh.groupId && selection.length === 1) {
    const members = shapes.filter((s) => s.groupId === sh.groupId && isEditable(s));
    if (members.length > 1) return boxHandles(unionBox(members.map(boxOf)));
  }
  if (sh.type === 'line' || sh.type === 'arrow' || sh.type === 'darrow') {
    return [{ id: 'p1', x: sh.x1, y: sh.y1 }, { id: 'p2', x: sh.x2, y: sh.y2 }];
  }
  if (sh.type === 'text') return [];
  if (sh.type === 'callout') {
    return boxHandles(boxOf(sh)).concat([{ id: 'callout-lead', ...CdrCallouts.geometry(sh).leadHandle }]);
  }
  return boxHandles(boxOf(sh)).concat(v42TransformHandles(sh));
}
function handleCursor(id) {
  return { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', p1: 'crosshair', p2: 'crosshair', rotate: 'grab', skewH: 'ew-resize', skewV: 'ns-resize', 'callout-lead': 'crosshair' }[id] || 'move';
}
/** 45° snap within ±5°; Alt temporarily disables snapping. */
function snapAngle45(deg, alt = false) {
  const a = ((Number(deg) || 0) % 360 + 540) % 360 - 180;
  if (!alt) {
    const nearest = Math.round(a / 45) * 45;
    if (Math.abs(a - nearest) <= 5) {
      rotateSnap = { enabled: true, angle: nearest, snapped: true };
      return nearest;
    }
  }
  rotateSnap = { enabled: !alt, angle: Math.round(a * 10) / 10, snapped: false };
  return rotateSnap.angle;
}
function primary() { return selection[selection.length - 1] || null; }

/* ------------------------------------------------------------------ rendering */
function roundRectPath(c, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + rr, y);
  c.lineTo(x + w - rr, y); c.quadraticCurveTo(x + w, y, x + w, y + rr);
  c.lineTo(x + w, y + h - rr); c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  c.lineTo(x + rr, y + h); c.quadraticCurveTo(x, y + h, x, y + h - rr);
  c.lineTo(x, y + rr); c.quadraticCurveTo(x, y, x + rr, y);
  c.closePath();
}
function arrowHead(c, tipX, tipY, fromX, fromY, size, color) {
  const ang = Math.atan2(tipY - fromY, tipX - fromX);
  c.save(); c.setLineDash([]); c.beginPath();
  c.moveTo(tipX, tipY);
  c.lineTo(tipX - size * Math.cos(ang - 0.42), tipY - size * Math.sin(ang - 0.42));
  c.lineTo(tipX - size * Math.cos(ang + 0.42), tipY - size * Math.sin(ang + 0.42));
  c.closePath(); c.fillStyle = color; c.fill();
  c.restore();
}
/* ------------------------------------------------------------------ V5.3 M1 advanced stroke & arrow heads */
function strokeCapOf(sh) { return LINE_CAPS.includes(sh && sh.lineCap) ? sh.lineCap : 'round'; }
function strokeJoinOf(sh) { return LINE_JOINS.includes(sh && sh.lineJoin) ? sh.lineJoin : 'round'; }
function strokeMiterOf(sh) { return clamp(Number(sh && sh.miterLimit) || 4, 1, 20); }
function strokeAttrs(sh) {
  return ` stroke-linecap="${strokeCapOf(sh)}" stroke-linejoin="${strokeJoinOf(sh)}" stroke-miterlimit="${strokeMiterOf(sh)}"`;
}
/** Effective arrow kind: explicit startArrow/endArrow wins, legacy arrow/darrow behavior preserved. */
function effectiveArrowKind(sh, which) {
  const explicit = sh && sh[which + 'Arrow'];
  if (ARROW_KINDS.includes(explicit)) return explicit;
  if (sh && (sh.type === 'arrow' || sh.type === 'darrow')) {
    if (which === 'end') return 'arrow';
    if (sh.type === 'darrow') return 'arrow';
  }
  return 'none';
}
function arrowMarkerPoints(tipX, tipY, fromX, fromY, size, kind) {
  const ang = Math.atan2(tipY - fromY, tipX - fromX);
  const back = (d, off = 0) => [tipX - size * Math.cos(ang + off) * d, tipY - size * Math.sin(ang + off) * d];
  if (kind === 'arrow') return [back(1, -0.42), back(1, 0.42)];
  if (kind === 'triangle') return [back(1, -0.48), back(1, 0.48)];
  return [];
}
function drawArrowMarker(c, tipX, tipY, fromX, fromY, size, color, kind) {
  if (!kind || kind === 'none') return;
  c.save(); c.setLineDash([]); c.fillStyle = color; c.strokeStyle = color; c.shadowColor = 'transparent';
  if (kind === 'dot') {
    c.beginPath(); c.arc(tipX, tipY, Math.max(2, size * 0.28), 0, Math.PI * 2); c.fill();
  } else if (kind === 'diamond') {
    const ang = Math.atan2(tipY - fromY, tipX - fromX);
    const r = Math.max(3, size * 0.42);
    c.beginPath();
    c.moveTo(tipX, tipY);
    c.lineTo(tipX - r * Math.cos(ang) + r * 0.55 * Math.cos(ang + Math.PI / 2), tipY - r * Math.sin(ang) + r * 0.55 * Math.sin(ang + Math.PI / 2));
    c.lineTo(tipX - r * 2 * Math.cos(ang), tipY - r * 2 * Math.sin(ang));
    c.lineTo(tipX - r * Math.cos(ang) - r * 0.55 * Math.cos(ang + Math.PI / 2), tipY - r * Math.sin(ang) - r * 0.55 * Math.sin(ang + Math.PI / 2));
    c.closePath(); c.fill();
  } else {
    const pts = arrowMarkerPoints(tipX, tipY, fromX, fromY, size, kind);
    if (pts.length === 2) {
      c.beginPath(); c.moveTo(tipX, tipY); c.lineTo(pts[0][0], pts[0][1]); c.lineTo(pts[1][0], pts[1][1]);
      c.closePath(); c.fill();
    }
  }
  c.restore();
}
function svgArrowMarker(tipX, tipY, fromX, fromY, size, color, kind, opAttr = '') {
  const f = (v) => Number(v).toFixed(2);
  if (!kind || kind === 'none') return '';
  if (kind === 'dot') return `<circle cx="${f(tipX)}" cy="${f(tipY)}" r="${f(Math.max(2, size * 0.28))}" fill="${color}"${opAttr}/>`;
  if (kind === 'diamond') {
    const ang = Math.atan2(tipY - fromY, tipX - fromX);
    const r = Math.max(3, size * 0.42);
    const p1 = [tipX - r * Math.cos(ang) + r * 0.55 * Math.cos(ang + Math.PI / 2), tipY - r * Math.sin(ang) + r * 0.55 * Math.sin(ang + Math.PI / 2)];
    const p2 = [tipX - r * 2 * Math.cos(ang), tipY - r * 2 * Math.sin(ang)];
    const p3 = [tipX - r * Math.cos(ang) - r * 0.55 * Math.cos(ang + Math.PI / 2), tipY - r * Math.sin(ang) - r * 0.55 * Math.sin(ang + Math.PI / 2)];
    return `<polygon points="${f(tipX)},${f(tipY)} ${f(p1[0])},${f(p1[1])} ${f(p2[0])},${f(p2[1])} ${f(p3[0])},${f(p3[1])}" fill="${color}"${opAttr}/>`;
  }
  const pts = arrowMarkerPoints(tipX, tipY, fromX, fromY, size, kind);
  if (pts.length !== 2) return '';
  return `<polygon points="${f(tipX)},${f(tipY)} ${f(pts[0][0])},${f(pts[0][1])} ${f(pts[1][0])},${f(pts[1][1])}" fill="${color}"${opAttr}/>`;
}
function openPathEndpoints(sh) {
  const ns = Array.isArray(sh.nodes) && sh.nodes.length >= 2 ? sh.nodes : null;
  const pts = ns || (Array.isArray(sh.points) && sh.points.length >= 2 ? sh.points.map((p) => ({ x: p[0], y: p[1] })) : null);
  if (!pts || pts.length < 2) return null;
  const s = pts[0], sNext = pts[1], e = pts[pts.length - 1], ePrev = pts[pts.length - 2];
  const sFrom = (sNext.in && sNext.in[0] !== 0) ? { x: sNext.x + sNext.in[0], y: sNext.y + sNext.in[1] } : sNext;
  const eFrom = (ePrev.out && ePrev.out[0] !== 0) ? { x: ePrev.x + ePrev.out[0], y: ePrev.y + ePrev.out[1] } : ePrev;
  return { start: { x: s.x, y: s.y, fx: sFrom.x, fy: sFrom.y }, end: { x: e.x, y: e.y, fx: eFrom.x, fy: eFrom.y } };
}
function drawShape(c, sh, hideText = false, transparent = true, noFilter = false) {
  if (!sh || sh.visible === false) return;
  const op = sh.opacity === undefined ? 1 : clamp(Number(sh.opacity), 0.05, 1);
  c.save();
  c.globalAlpha = op;
  if (!noFilter) applyCanvasTransform(c, sh);
  const width = Math.max(0.5, Number(sh.width) || 1);
  c.lineWidth = width;
  // V6.2 D1: resolve document-level colorStyle:<name> for Canvas, keeping sh refs intact.
  const resolvedStroke = cdrCtx && cdrCtx.resolveColor ? cdrCtx.resolveColor(sh, 'stroke') : sh.stroke;
  const resolvedFill = cdrCtx && cdrCtx.resolveColor ? cdrCtx.resolveColor(sh, 'fill') : sh.fill;
  const strokeCol = resolvedStroke === 'none' || resolvedStroke === '' ? '' : (resolvedStroke || '#0f172a');
  c.strokeStyle = strokeCol || 'rgba(0,0,0,0)';
  const patternActive = resolvedFill === 'pattern' && canFillShape(sh) && !!sh.pattern;
  const fill = patternActive ? 'none' : (resolvedFill && resolvedFill !== 'none' ? resolvedFill : 'none');
  const doFill = fill !== 'none' || patternActive;
  const rg = radialGradientGeom(sh);
  const gp = rg ? null : gradientEndpoints(sh);
  if (rg || gp) {
    const grad = rg
      ? c.createRadialGradient(rg.fx, rg.fy, 0, rg.cx, rg.cy, Math.max(0.1, rg.r))
      : c.createLinearGradient(gp.x0, gp.y0, gp.x1, gp.y1);
    for (const st of gradientStops(sh)) grad.addColorStop(st.offset, st.color);
    c.fillStyle = grad;
  } else if (patternActive) {
    c.fillStyle = patternCanvasFill(c, sh, boxOf(sh)) || fill;
  } else {
    c.fillStyle = fill;
  }
  const shd = shadowOf(sh);
  if (shd) {
    c.shadowColor = shd.canvasColor;
    c.shadowBlur = shd.blur;
    c.shadowOffsetX = shd.offsetX;
    c.shadowOffsetY = shd.offsetY;
  }
  c.setLineDash(dashArr(sh.dash));
  c.lineCap = strokeCapOf(sh); c.lineJoin = strokeJoinOf(sh); c.miterLimit = strokeMiterOf(sh);
  const T = sh.type;
  // V5.0 M1 (front branch): filtered objects must bypass all standard shape branches.
  if (!noFilter && isFilterSupported() && Array.isArray(sh.filterChain) && sh.filterChain.length) {
    const b = geomBox(sh);
    const fimg = filteredShapeImageFor(sh);
    c.setLineDash([]);
    if (fimg) {
      const im = getImage(fimg.url);
      if (im.complete && im.naturalWidth > 0) c.drawImage(im, b.x - fimg.pad, b.y - fimg.pad, b.w + 2 * fimg.pad, b.h + 2 * fimg.pad);
      else drawShape(c, sh, hideText, transparent, true);
    } else drawShape(c, sh, hideText, transparent, true);
    c.restore();
    return;
  }
  // V5.1 M5: textOnPath consumes the unified offscreenCache dataURL (single source).
  if (T === 'textOnPath' && !noFilter) {
    const b = geomBox(sh);
    const img = textOnPathImageFor(sh);
    c.setLineDash([]);
    if (img) {
      const im = getImage(img.url);
      if (im.complete && im.naturalWidth > 0) c.drawImage(im, b.x - img.pad, b.y - img.pad, b.w + 2 * img.pad, b.h + 2 * img.pad);
      else drawTextOnPathBody(c, sh);
    } else drawTextOnPathBody(c, sh);
    c.restore();
    return;
  }
  // V6.1 D1: table objects share cdr/table.js single-source layout with SVG.
  if (T === 'table') {
    CdrTable.renderCanvas(c, sh, cdrCtx);
    c.restore();
    return;
  }
  // V6.3 D1: callout objects render from CdrCallouts.geometry() (Canvas/SVG single source).
  if (T === 'callout') {
    CdrCallouts.renderCanvas(c, sh, cdrCtx);
    c.restore();
    return;
  }
  // V6.4 D2: PowerClip renders via CdrPowerClip.geometry() (Canvas clip / SVG clipPath single source).
  if (T === 'powerclip') {
    const geo = CdrPowerClip.geometry(sh);
    const pc = CdrPowerClip.normalizePowerClip(sh);
    const ct = geo.contentTransform;
    c.save();
    c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetX = 0; c.shadowOffsetY = 0;
    c.setLineDash([]);
    CdrPowerClip.canvasClip(c, geo);
    c.translate(ct.tx, ct.ty); c.scale(ct.sx, ct.sy);
    for (const ch of pc.children) {
      if (!ch || ch.visible === false) continue;
      drawShape(c, ch, hideText, transparent, noFilter);
    }
    c.restore();
    c.save();
    c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetX = 0; c.shadowOffsetY = 0;
    c.setLineDash(dashArr(sh.dash)); c.lineWidth = width;
    c.strokeStyle = strokeCol || 'rgba(0,0,0,0)';
    CdrPowerClip.canvasTrace(c, geo);
    c.stroke();
    c.restore();
    c.restore();
    return;
  }
  if (T === 'path') {
    const fillPath = sh.closed && doFill;
    if (sh.nodes && sh.nodes.length && pathFromNodes(c, sh)) {
      if (fillPath) c.fill();
      c.stroke();
    } else {
      const pts = sh.points || [];
      if (pts.length) {
        c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
        if (pts.length === 1) c.lineTo(pts[0][0] + 0.01, pts[0][1] + 0.01);
        for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
        if (sh.closed) c.closePath();
        if (fillPath) c.fill();
        c.stroke();
      }
    }
    if (!sh.closed) {
      const ep = openPathEndpoints(sh);
      const size = 11 + width * 2.2;
      const col = strokeCol || '#0f172a';
      if (ep && strokeCol) {
        const sk = effectiveArrowKind(sh, 'start'), ek = effectiveArrowKind(sh, 'end');
        if (sk !== 'none') drawArrowMarker(c, ep.start.x, ep.start.y, ep.start.fx, ep.start.fy, size, col, sk);
        if (ek !== 'none') drawArrowMarker(c, ep.end.x, ep.end.y, ep.end.fx, ep.end.fy, size, col, ek);
      }
    }
  } else if (T === 'polygon' || T === 'star') {
    const pts = polygonPoints(sh);
    if (pts.length >= 2) {
      c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
      c.closePath();
      if (doFill) c.fill();
      c.stroke();
    }
  } else if (T === 'line' || T === 'arrow' || T === 'darrow') {
    c.beginPath(); c.moveTo(sh.x1, sh.y1); c.lineTo(sh.x2, sh.y2); c.stroke();
    const size = 11 + width * 2.2;
    const col = strokeCol || '#0f172a';
    const sk = effectiveArrowKind(sh, 'start'), ek = effectiveArrowKind(sh, 'end');
    if (strokeCol && sk !== 'none') drawArrowMarker(c, sh.x1, sh.y1, sh.x2, sh.y2, size, col, sk);
    if (strokeCol && ek !== 'none') drawArrowMarker(c, sh.x2, sh.y2, sh.x1, sh.y1, size, col, ek);
  } else if (T === 'rect' || T === 'roundrect') {
    const b = geomBox(sh);
    if (sh.cornerType) {
      const p2d = new Path2D(CdrPropbar.cornerPath(b, sh));
      if (doFill) c.fill(p2d);
      c.stroke(p2d);
    } else if (doFill) {
      if (T === 'roundrect') { roundRectPath(c, b.x, b.y, b.w, b.h, sh.r === undefined ? 28 : sh.r); c.fill(); c.stroke(); }
      else { c.fillRect(b.x, b.y, b.w, b.h); c.strokeRect(b.x, b.y, b.w, b.h); }
    } else {
      if (T === 'roundrect') { roundRectPath(c, b.x, b.y, b.w, b.h, sh.r === undefined ? 28 : sh.r); c.stroke(); }
      else c.strokeRect(b.x, b.y, b.w, b.h);
    }
  } else if (T === 'ellipse') {
    if (sh.pieType) {
      const p2d = new Path2D(CdrPropbar.ellipseArcPath(sh));
      if (doFill) c.fill(p2d);
      c.stroke(p2d);
    } else {
      const rx = Math.abs(sh.rx), ry = Math.abs(sh.ry);
      c.beginPath(); c.ellipse(sh.cx, sh.cy, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
      if (doFill) c.fill();
      c.stroke();
    }
  } else if (T === 'diamond' || T === 'triangle') {
    const b = geomBox(sh);
    c.beginPath();
    if (T === 'diamond') {
      c.moveTo(b.x + b.w / 2, b.y); c.lineTo(b.x + b.w, b.y + b.h / 2); c.lineTo(b.x + b.w / 2, b.y + b.h); c.lineTo(b.x, b.y + b.h / 2);
    } else {
      c.moveTo(b.x + b.w / 2, b.y); c.lineTo(b.x + b.w, b.y + b.h); c.lineTo(b.x, b.y + b.h);
    }
    c.closePath();
    if (doFill) c.fill();
    c.stroke();
  } else if (T === 'image') {
    const b = geomBox(sh);
    const im = getImage(sh.src);
    c.setLineDash([]);
    if (im.complete && im.naturalWidth > 0) {
      c.drawImage(im, b.x, b.y, b.w, b.h);
    } else {
      c.fillStyle = '#e2e8f0'; c.fillRect(b.x, b.y, b.w, b.h);
      c.fillStyle = '#64748b'; c.font = '20px "Microsoft YaHei UI",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(t('draw.img_loading'), b.x + b.w / 2, b.y + b.h / 2);
    }
  } else if (T === 'chart') {
    // V4.0: single-source rendering via chartToCanvas (cache key w|h|rev), thumb only as fallback.
    const b = geomBox(sh);
    const img = chartImageFor(sh);
    c.setLineDash([]);
    if (typeof img === 'string' && img) {
      const im = getImage(img);
      if (im.complete && im.naturalWidth > 0) c.drawImage(im, b.x, b.y, b.w, b.h);
      else { c.fillStyle = '#e2e8f0'; c.fillRect(b.x, b.y, b.w, b.h); }
    } else if (img) {
      c.drawImage(img, b.x, b.y, b.w, b.h);
    } else {
      c.fillStyle = '#e2e8f0'; c.fillRect(b.x, b.y, b.w, b.h);
      c.fillStyle = '#64748b'; c.font = '20px "Microsoft YaHei UI",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(t('draw.data_no_source'), b.x + b.w / 2, b.y + b.h / 2);
    }
  } else if (T === 'text' && !hideText) {
    const txt = String(sh.text || '');
    if (txt) {
      c.setLineDash([]);
      const lay = textLayout(sh);
      c.font = fontCss(sh); c.fillStyle = strokeCol || '#0f172a';
      c.textBaseline = 'top';
      if (lay.vertical) {
        c.textAlign = 'center';
        lay.lines.forEach((ln, i) => {
          const colX = sh.x + (lay.lines.length - 1 - i) * lay.lh + lay.lh / 2;
          let cy = sh.y;
          for (const ch of Array.from(ln)) {
            c.fillText(ch, colX, cy);
            cy += c.measureText(ch).width + lay.letterSpacing;
          }
        });
      } else {
        c.textAlign = 'left';
        const anchorW = lay.wrapWidth > 0 ? lay.boxW : lay.maxW;
        lay.lines.forEach((ln, i) => {
          const lw = lay.lineWidths[i];
          let x = sh.x;
          if (lay.textAlign === 'center') x = sh.x + anchorW / 2 - lw / 2;
          else if (lay.textAlign === 'right') x = sh.x + anchorW - lw;
          const y = sh.y + i * lay.lh;
          if (lay.letterSpacing) {
            let cx = x;
            for (const ch of Array.from(ln)) { c.fillText(ch, cx, y); cx += c.measureText(ch).width + lay.letterSpacing; }
          } else c.fillText(ln, x, y);
        });
      }
    }
  }
  c.restore();
}
/** V5.2 M1: live Bezier control lines + handles for an in-progress pen path. */
function drawPenOverlay(c) {
  if (!penSession) return;
  const ns = penSession.shape.nodes || [];
  if (!ns.length) return;
  c.save();
  c.setLineDash([]);
  c.lineWidth = 1.2;
  c.strokeStyle = '#0ea5e9';
  c.fillStyle = '#ffffff';
  for (let i = 0; i < ns.length; i++) {
    const n = ns[i];
    for (const key of ['in', 'out']) {
      const off = n[key];
      if (!off || (!off[0] && !off[1])) continue;
      const hx = n.x + off[0], hy = n.y + off[1];
      c.beginPath(); c.moveTo(n.x, n.y); c.lineTo(hx, hy); c.stroke();
      c.beginPath(); c.arc(hx, hy, 3.5, 0, Math.PI * 2); c.fill(); c.stroke();
    }
  }
  for (let i = 0; i < ns.length; i++) {
    const n = ns[i], first = i === 0;
    c.strokeStyle = first ? '#16a34a' : ACCENT;
    c.fillStyle = first ? '#dcfce7' : '#ffffff';
    const r = first ? 5 : 3.5;
    c.beginPath(); c.arc(n.x, n.y, r, 0, Math.PI * 2); c.fill(); c.stroke();
  }
  c.restore();
}
function drawOverlay(c, opts) {
  const sel = opts.selection || [];
  const hide = opts.hideEditing || null;
  // alignment guides (V5.3 M3: toggleable via showGuides, independent of rulers)
  if (showGuides && opts.guides && opts.guides.length) {
    c.save(); c.strokeStyle = GUIDE; c.lineWidth = 1.2; c.setLineDash([6, 5]);
    for (const g of opts.guides) {
      c.beginPath();
      if (g.x !== undefined || g.axis === 'x') { const px = g.x !== undefined ? g.x : g.pos; c.moveTo(px, 0); c.lineTo(px, H); }
      if (g.y !== undefined || g.axis === 'y') { const py = g.y !== undefined ? g.y : g.pos; c.moveTo(0, py); c.lineTo(W, py); }
      c.stroke();
    }
    c.restore();
  }
  // marquee
  if (opts.marquee) {
    const m = opts.marquee;
    c.save(); c.fillStyle = 'rgba(37,99,235,.10)'; c.strokeStyle = ACCENT; c.lineWidth = 1.4; c.setLineDash([6, 4]);
    c.fillRect(m.x, m.y, m.w, m.h); c.strokeRect(m.x, m.y, m.w, m.h); c.restore();
  }
  // V6.1 D1: highlight the active table cell range (overlay only, never exported).
  if (tableSelection && sel.length === 1 && sel[0] && sel[0].type === 'table' && !editingTableCell) {
    const sh = sel[0], t = sh.table || {};
    const xs = [sh.x], ys = [sh.y];
    for (const w of (t.colWidths || [])) xs.push(xs[xs.length - 1] + w);
    for (const hh of (t.rowHeights || [])) ys.push(ys[ys.length - 1] + hh);
    const r0 = clamp(Math.min(tableSelection.r0, tableSelection.r1), 0, (t.rows || 1) - 1);
    const r1 = clamp(Math.max(tableSelection.r0, tableSelection.r1), 0, (t.rows || 1) - 1);
    const c0 = clamp(Math.min(tableSelection.c0, tableSelection.c1), 0, (t.cols || 1) - 1);
    const c1 = clamp(Math.max(tableSelection.c0, tableSelection.c1), 0, (t.cols || 1) - 1);
    if (xs[c0] !== undefined && xs[c1 + 1] !== undefined && ys[r0] !== undefined && ys[r1 + 1] !== undefined) {
      c.save(); applyCanvasTransform(c, sh);
      c.fillStyle = 'rgba(37,99,235,.12)'; c.strokeStyle = ACCENT; c.lineWidth = 2; c.setLineDash([]);
      const rx = xs[c0], ry = ys[r0], rw = xs[c1 + 1] - xs[c0], rh = ys[r1 + 1] - ys[r0];
      c.fillRect(rx, ry, rw, rh); c.strokeRect(rx, ry, rw, rh);
      c.restore();
    }
  }
  // V6.0 D8: live freehand / polyline draft path
  if (action && (action.type === 'freehand' || action.type === 'polyline') && action.pts && action.pts.length) {
    c.save(); c.strokeStyle = (style.stroke && style.stroke !== 'none') ? style.stroke : ACCENT;
    c.lineWidth = Math.max(1, Number(style.width) || 3); c.lineCap = 'round'; c.lineJoin = 'round'; c.setLineDash([]);
    c.beginPath(); c.moveTo(action.pts[0][0], action.pts[0][1]);
    for (let i = 1; i < action.pts.length; i++) c.lineTo(action.pts[i][0], action.pts[i][1]);
    c.stroke(); c.restore();
  }
  if (opts.showHandles === false) return;
  for (const sh of sel) {
    if (!sh || sh === hide) continue;
    const b = boxOf(sh);
    c.save();
    c.strokeStyle = ACCENT; c.lineWidth = 1.6; c.setLineDash([7, 5]);
    c.strokeRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6);
    c.restore();
  }
  if (sel.length === 1 && sel[0] && sel[0] !== hide) {
    const hs = getHandles(sel[0]);
    c.save(); c.setLineDash([]); c.fillStyle = '#ffffff'; c.strokeStyle = ACCENT; c.lineWidth = 1.8;
    for (const hd of hs) {
      if (V42_HANDLE_IDS.includes(hd.id)) continue;
      c.fillRect(hd.x - 5, hd.y - 5, 10, 10); c.strokeRect(hd.x - 5, hd.y - 5, 10, 10);
    }
    c.restore();
    drawV42TransformHandles(c, sel[0]);
  }
  drawPenOverlay(c);
}
/** V4.2 V1: generic vector rotate (circle + connector) and skew (square + arrows) handles. */
function drawV42TransformHandles(c, sh) {
  const hs = v42TransformHandles(sh);
  if (!hs.length) return;
  const b = boxOf(sh);
  c.save(); c.setLineDash([]); c.strokeStyle = ACCENT; c.fillStyle = '#ffffff'; c.lineWidth = 1.6;
  for (const hd of hs) {
    if (hd.id === 'rotate') {
      c.beginPath(); c.moveTo(hd.x, hd.y + 7); c.lineTo(b.x + b.w / 2, b.y); c.stroke();
      c.beginPath(); c.arc(hd.x, hd.y, 7, 0, Math.PI * 2); c.fill(); c.stroke();
      c.fillStyle = ACCENT; c.font = '11px "Microsoft YaHei UI",sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('↻', hd.x, hd.y + 0.5);
      c.fillStyle = '#ffffff';
    } else {
      c.fillRect(hd.x - 4, hd.y - 4, 8, 8); c.strokeRect(hd.x - 4, hd.y - 4, 8, 8);
      c.fillStyle = ACCENT; c.font = '10px "Microsoft YaHei UI",sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(hd.id === 'skewH' ? '↔' : '↕', hd.id === 'skewH' ? hd.x : hd.x + 12, hd.id === 'skewH' ? hd.y - 10 : hd.y);
      c.fillStyle = '#ffffff';
    }
  }
  if (rotateSnap.snapped) {
    const rot = hs[0];
    const label = t('draw.handle_rotate_snap', { n: rotateSnap.angle });
    c.font = '11px "Microsoft YaHei UI",sans-serif';
    const w = c.measureText(label).width + 10;
    c.fillStyle = ACCENT; c.fillRect(rot.x + 10, rot.y - 10, w, 18);
    c.fillStyle = '#ffffff'; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText(label, rot.x + 15, rot.y - 1);
  }
  c.restore();
}
function drawScene(c, opts = {}) {
  c.save();
  c.globalAlpha = 1;
  if (!opts.transparent) {
    if (sceneBgGrad) {
      c.fillStyle = CdrPageBg.canvasPageGradient(c, sceneBgGrad, W, H) || PAPER_BG;
      c.fillRect(0, 0, W, H);
    } else if (PAPER_BG !== 'none') {
      c.fillStyle = PAPER_BG;
      c.fillRect(0, 0, W, H);
    }
  }
  if (opts.grid !== false) {
    c.save();
    c.lineWidth = 1;
    for (let x = 0; x <= W; x += GRID_MINOR) {
      c.strokeStyle = x % GRID_MAJOR === 0 ? '#dbe3ee' : '#eef2f7';
      c.beginPath(); c.moveTo(x + 0.5, 0); c.lineTo(x + 0.5, H); c.stroke();
    }
    for (let y = 0; y <= H; y += GRID_MINOR) {
      c.strokeStyle = y % GRID_MAJOR === 0 ? '#dbe3ee' : '#eef2f7';
      c.beginPath(); c.moveTo(0, y + 0.5); c.lineTo(W, y + 0.5); c.stroke();
    }
    c.restore();
  }
  // V6.2 D2 (D-62-09): effects are expanded BEFORE the filterChain/textOnPath early-exit
  // branches so Canvas and all four export formats render the identical geometry.
  for (const sh of visibleShapes()) {
    const cmds = CdrEffects.expand(sh, cdrCtx);
    if (cmds.isPlain) { drawShape(c, sh, opts.hideEditing === sh, opts.transparent !== false); continue; }
    for (const cmd of cmds.slice().sort((a, b) => a.zRank - b.zRank)) CdrEffects.drawEffectCommand(c, cmd);
  }
  if (!opts.forExport) {
    // V4.1 R4: user guides are edit-only and never enter PNG/SVG/JPEG/PDF exports.
    drawUserGuides(c);
    drawOverlay(c, opts);
  }
  c.restore();
}
/* ------------------------------------------------------------------ V5.3 M2/M3 panel echo helpers */
function syncTextOnPathPanel() {
  const sh = primary();
  if (!sh || sh.type !== 'textOnPath') return;
  const tp = sh.textPath || {};
  const set = (sel, val) => { const el = qs(sel); if (el && document.activeElement !== el && val !== undefined && val !== null) el.value = String(val); };
  set('#v50-tp-text', sh.text || '');
  set('#v50-tp-dir', tp.direction || 'ltr');
  set('#v50-tp-side', tp.side || 'above');
  const pct = Math.round(clamp(Number(tp.startOffset) || 0, 0, 1) * 100);
  set('#v50-tp-offset', pct);
  const ov = qs('#v50-tp-offset-val'); if (ov) ov.textContent = pct + '%';
  const fit = qs('#v50-tp-fit'); if (fit && document.activeElement !== fit) fit.checked = tp.fit !== false;
  set('#v50-tp-font', tp.font || sh.font || style.font);
  set('#v50-tp-size', Math.round(Number(tp.size || sh.size) || 20));
}
function syncV53Inputs(sh = null) {
  const items = editableSelection();
  const one = sh !== null ? sh : (items.length === 1 ? items[0] : null);
  const set = (sel, val, checked) => {
    const el = qs(sel); if (!el || document.activeElement === el) return;
    if (checked !== undefined) el.checked = !!checked;
    else if (val !== undefined && val !== null) el.value = String(val);
  };
  const pat = normalizePattern(one && one.pattern ? one.pattern : (style.pattern || {}));
  const patOn = one ? one.fill === 'pattern' : !!style.patternOn;
  set('#v53-pattern-on', undefined, patOn);
  set('#v53-pattern-kind', pat.kind);
  set('#v53-pattern-angle', pat.angle);
  set('#v53-pattern-spacing', pat.spacing);
  set('#v53-pattern-color', pat.color);
  set('#v53-pattern-bg', pat.bg || '#ffffff');
  set('#v53-pattern-bg-on', undefined, !!pat.bg);
  set('#v53-linecap', one ? strokeCapOf(one) : style.lineCap);
  set('#v53-linejoin', one ? strokeJoinOf(one) : style.lineJoin);
  set('#v53-miterlimit', one ? strokeMiterOf(one) : style.miterLimit);
  set('#v53-start-arrow', one ? effectiveArrowKind(one, 'start') : style.startArrow);
  set('#v53-end-arrow', one ? effectiveArrowKind(one, 'end') : style.endArrow);
  const ty = one && one.type === 'text' ? textTypographyOf(one) : { textAlign: style.textAlign, letterSpacing: style.letterSpacing, lineHeight: style.lineHeight, wrapWidth: style.wrapWidth, vertical: style.vertical };
  set('#v53-text-align', ty.textAlign);
  set('#v53-letter-spacing', ty.letterSpacing);
  set('#v53-line-height', ty.lineHeight);
  set('#v53-wrap-width', ty.wrapWidth);
  set('#v53-text-vertical', undefined, ty.vertical);
  const b = one ? boxOf(one) : null;
  set('#v53-xf-x', b ? Math.round(b.x) : '');
  set('#v53-xf-y', b ? Math.round(b.y) : '');
  set('#v53-xf-w', b ? Math.round(b.w) : '');
  set('#v53-xf-h', b ? Math.round(b.h) : '');
  set('#v53-xf-rotate', one ? Math.round(Number(one.rotate) || 0) : '');
  set('#v53-xf-skewx', one ? Math.round(Number(one.skewX) || 0) : '');
  set('#v53-xf-skewy', one ? Math.round(Number(one.skewY) || 0) : '');
}
function redraw() {
  ctx.setTransform(RATIO, 0, 0, RATIO, 0, 0);
  ctx.clearRect(0, 0, W, H);
  drawScene(ctx, {
    grid: gridOn,
    selection: editingText ? [] : selection,
    hideEditing: editingText,
    showHandles: true,
    guides,
    marquee,
  });
  qs('#draw-empty').hidden = shapes.length > 0;
  updateStatus();
  syncPropertyBar();
  syncTextOnPathPanel();
  syncV53Inputs();
  renderObjectManager();
}

/* ------------------------------------------------------------------ view (zoom / pan) */
function computeBaseScale() {
  const r = stage.getBoundingClientRect();
  const aw = Math.max(200, r.width - 44), ah = Math.max(150, r.height - 52);
  baseScale = Math.max(0.05, Math.min(aw / W, ah / H));
}
function applyScale() {
  viewScale = baseScale * zoom;
  paper.style.width = (W * viewScale) + 'px';
  paper.style.height = (H * viewScale) + 'px';
  qs('#zoom-val').textContent = Math.round(zoom * 100) + '%';
  paintRulers();
  redraw();
}
function fitView() {
  computeBaseScale();
  zoom = 1;
  applyScale();
}
function setZoom(z) {
  zoom = clamp(z, 0.25, 4);
  applyScale();
}
function zoomAt(z, clientX, clientY) {
  const r = stage.getBoundingClientRect();
  const sx = (stage.scrollLeft + clientX - r.left) / Math.max(1, W * viewScale);
  const sy = (stage.scrollTop + clientY - r.top) / Math.max(1, H * viewScale);
  setZoom(z);
  stage.scrollLeft = Math.max(0, sx * W * viewScale - (clientX - r.left));
  stage.scrollTop = Math.max(0, sy * H * viewScale - (clientY - r.top));
}

/* ------------------------------------------------------------------ status / tips */
const TOOLS = ['select', 'pen', 'line', 'arrow', 'darrow', 'rect', 'roundrect', 'ellipse', 'diamond', 'triangle', 'polygon', 'star', 'text', 'node', 'eyedropper', 'painter', 'table'];
const TOOL_KEYS = {
  select: 'draw.tool_select', pen: 'draw.tool_pen', line: 'draw.tool_line', arrow: 'draw.tool_arrow', darrow: 'draw.tool_darrow',
  rect: 'draw.tool_rect', roundrect: 'draw.tool_roundrect', ellipse: 'draw.tool_ellipse', diamond: 'draw.tool_diamond', triangle: 'draw.tool_triangle',
  polygon: 'draw.tool_polygon', star: 'draw.tool_star', text: 'draw.tool_text', node: 'draw.tool_node',
  eyedropper: 'draw.tool_eyedropper', painter: 'draw.tool_painter',
  ...CdrChrome.TOOL_KEYS_CDR,
};
const TOOL_GLYPHS = {
  select: '↖', pen: '✎', line: '╱', arrow: '➤', darrow: '⇄', rect: '□', roundrect: '▢', ellipse: '◯',
  diamond: '◇', triangle: '△', polygon: '⬡', star: '☆', text: 'T', node: '◉', eyedropper: '⌖', painter: '▣',
  ...CdrChrome.TOOL_GLYPHS_CDR,
};
const TOOL_SHORTCUT = { v: 'select', p: 'pen', l: 'line', a: 'arrow', b: 'darrow', r: 'rect', u: 'roundrect', o: 'ellipse', d: 'diamond', g: 'triangle', m: 'polygon', s: 'star', t: 'text', n: 'node', i: 'eyedropper', k: 'painter', c: 'crop', z: 'zoom', h: 'pan', f: 'freehand', y: 'polyline', q: 'transparency', e: 'fill' };
function typeKey(sh) { return sh && sh.type === 'callout' ? 'cdr.callout_type' : (sh ? 'draw.obj_' + sh.type : ''); }
/** V4.4 F5: single source from TOOL_SHORTCUT + modifier keydown semantics. */
function drawShortcutGroups() {
  return [
    { labelKey: 'editor.shortcuts_cat_tools', items: Object.entries(TOOL_SHORTCUT).map(([k, name]) => ({ keys: k.toUpperCase(), labelKey: TOOL_KEYS[name] })) },
    { labelKey: 'editor.shortcuts_cat_edit', items: [
      { keys: 'Ctrl+Z', labelKey: 'draw.menu_undo' }, { keys: 'Ctrl+Y', labelKey: 'draw.menu_redo' },
      { keys: 'Ctrl+Shift+Z', labelKey: 'draw.menu_redo' }, { keys: 'Ctrl+C', labelKey: 'draw.menu_copy' },
      { keys: 'Ctrl+X', labelKey: 'draw.menu_cut' }, { keys: 'Ctrl+V', labelKey: 'draw.menu_paste' },
      { keys: 'Ctrl+D', labelKey: 'draw.menu_duplicate' }, { keys: 'Ctrl+G', labelKey: 'draw.menu_group' },
      { keys: 'Ctrl+Shift+G', labelKey: 'draw.menu_ungroup' }, { keys: 'Ctrl+A', labelKey: 'draw.menu_select_all' },
      { keys: 'Ctrl+S', labelKey: 'draw.menu_save' }, { keys: 'Ctrl+O', labelKey: 'draw.menu_open' },
      { keys: 'Delete', labelKey: 'draw.menu_delete' }, { keys: 'Esc', labelKey: 'common.close' },
      { keys: 'Arrow', labelKey: 'draw.menu_object' },
    ] },
  ];
}
function updateStatus() {
  qs('#st-tool').textContent = t(TOOL_KEYS[tool] || 'draw.tool_select');
  const pageEl = qs('#st-page'); if (pageEl) pageEl.textContent = t('draw.status_page');
  const layerEl = qs('#st-layer'); if (layerEl) layerEl.textContent = `${t('draw.status_layer_prefix')} ${activeLayer}`;
  qs('#st-count').textContent = t('draw.status_count', { n: shapes.length });
  const sel = qs('#st-sel');
  const gids = new Set(selection.filter((s) => s.groupId).map((s) => s.groupId));
  if (nodeMode) {
    sel.textContent = t('draw.status_node', { n: (nodeMode.shape.nodes || []).length });
  } else if (!selection.length) sel.textContent = '';
  else if (gids.size === 1 && selection.every((s) => s.groupId)) {
    sel.textContent = t('draw.status_group', { n: selection.length });
  } else if (selection.length === 1) {
    const sh = primary();
    const label = sh.type === 'chart'
      ? `${t('draw.obj_chart')}（${t('chart.t.' + (sh.chart && sh.chart.kind))}）`
      : t(typeKey(sh));
    sel.textContent = t('draw.status_sel', { name: label });
  }
  else sel.textContent = t('draw.status_sel_n', { n: selection.length });
  qs('#st-zoom').textContent = Math.round(zoom * 100) + '%';
  const unitEl = qs('#cdr-ruler-unit'); if (unitEl) unitEl.textContent = doc.unit;
  const stCoord = qs('#st-coord');
  if (stCoord) stCoord.textContent = `${fmtUnit(cursorPt.x)}, ${fmtUnit(cursorPt.y)}`;
  const met = qs('#st-metrics');
  if (met && cdrCtx) met.textContent = CdrMetrics.metricsInfo(cdrCtx);
  if (cdrCtx) CdrStatusBar.update(cdrCtx);
}
function showSizeTip(e, text) {
  const tip = qs('#draw-size-tip');
  tip.hidden = false; tip.textContent = text;
  tip.style.left = Math.min(window.innerWidth - 140, e.clientX + 16) + 'px';
  tip.style.top = Math.min(window.innerHeight - 36, e.clientY + 16) + 'px';
}
function hideSizeTip() { qs('#draw-size-tip').hidden = true; }

/* ------------------------------------------------------------------ snapping & smart guides */
function gridStep() { return gridOn ? GRID_MINOR : 10; }
/** V5.4 M3: effective grid snap step (snapCfg.gridSize clamp 2..100, falls back to legacy gridStep()). */
function snapGridSize() {
  const n = Number(snapCfg.gridSize);
  return Number.isFinite(n) && n >= 2 && n <= 100 ? n : gridStep();
}
function snapPoint(p, alt = false) {
  if (!snapOn || alt) return p;
  if (!snapCfg.grid) return p;
  const st = snapGridSize();
  return { x: Math.round(p.x / st) * st, y: Math.round(p.y / st) * st };
}
/** V5.4 M3: normalize any persisted/partial snap settings into a complete snapCfg. */
function normalizeSnapCfg(src) {
  const s = src && typeof src === 'object' ? src : {};
  const gs = Number(s.gridSize);
  const ar = Number(s.calloutAvoidRadius);
  return {
    grid: s.grid !== false, objects: s.objects !== false, nodes: s.nodes !== false, guides: s.guides !== false,
    gridSize: Number.isFinite(gs) ? clamp(Math.round(gs), 2, 100) : 10,
    calloutAvoidRadius: Number.isFinite(ar) ? clamp(Math.round(ar), 0, 80) : 0,
  };
}
/** V5.4 M3 / V6.4 D3: serializable snap settings for `.sdraw` (keeps the legacy `enabled` = snapOn flag). */
function snapCfgJson() {
  const gs = Number(snapCfg.gridSize);
  const out = {
    grid: !!snapCfg.grid, objects: !!snapCfg.objects, nodes: !!snapCfg.nodes, guides: !!snapCfg.guides,
    gridSize: Number.isFinite(gs) ? clamp(Math.round(gs), 2, 100) : 10, enabled: snapOn,
  };
  // Only write the new key when non-zero so V6.3 `.sdraw` snapshots stay byte-compatible.
  if (snapCfg.calloutAvoidRadius > 0) out.calloutAvoidRadius = clamp(Math.round(snapCfg.calloutAvoidRadius), 0, 80);
  return out;
}
function syncSnapUi() {
  const map = [['#v54-snap-grid', 'grid'], ['#v54-snap-objects', 'objects'], ['#v54-snap-nodes', 'nodes'], ['#v54-snap-guides', 'guides']];
  for (const [sel, key] of map) { const el = qs(sel); if (el && document.activeElement !== el) el.checked = !!snapCfg[key]; }
  const sizeEl = qs('#v54-snap-size');
  if (sizeEl && document.activeElement !== sizeEl) sizeEl.value = String(snapCfg.gridSize);
  const avoidEl = qs('#v64-callout-avoid');
  if (avoidEl && document.activeElement !== avoidEl) avoidEl.value = String(snapCfg.calloutAvoidRadius || 0);
}
/** V5.4 M3: apply a partial snap settings patch live and reflect it in the panel. */
function setSnapCfg(patch = {}, opts = {}) {
  const p = patch && typeof patch === 'object' ? patch : {};
  for (const k of ['grid', 'objects', 'nodes', 'guides']) if (p[k] !== undefined) snapCfg[k] = !!p[k];
  if (p.gridSize !== undefined) {
    const n = Number(p.gridSize);
    if (Number.isFinite(n)) snapCfg.gridSize = clamp(Math.round(n), 2, 100);
  }
  if (p.calloutAvoidRadius !== undefined) {
    const n = Number(p.calloutAvoidRadius);
    if (Number.isFinite(n)) snapCfg.calloutAvoidRadius = clamp(Math.round(n), 0, 80);
  }
  syncSnapUi();
  if (!opts || opts.redraw !== false) redraw();
  return { ...snapCfg };
}
/** V6.4 D3: read-only context bundle for pure CdrCallouts.anchorSnap / avoidLead / geometry. */
function calloutCtx(alt = false, excludeId = null) {
  return {
    snapCfg: { ...snapCfg },
    snapEnabled: snapOn,
    alt: !!alt,
    calloutAvoidRadius: snapCfg.calloutAvoidRadius || 0,
    shapesRef: shapes,
    userGuidesRef: userGuides,
    dimensions: { W, H },
    boxOf, polygonPoints,
    excludeId,
  };
}
function setCalloutAvoidRadius(r, opts = {}) {
  const n = Number(r);
  if (!Number.isFinite(n)) { flash(t('cdr.callout_avoid_bad'), true); return snapCfg.calloutAvoidRadius; }
  const before = snapshot();
  snapCfg.calloutAvoidRadius = clamp(Math.round(n), 0, 80);
  syncSnapUi();
  if (opts.history !== false) commitHistory(before);
  redraw();
  return snapCfg.calloutAvoidRadius;
}
/** V6.4 D1: apply print preview options atomically; pure view state, no history/disk writes. */
function applyPrintPreview(opts = {}) {
  syncPageFromState();
  const p = opts && typeof opts === 'object' ? opts : {};
  const next = {
    open: p.open !== undefined ? !!p.open : printPreviewState.open,
    imposition: p.imposition !== undefined ? p.imposition : printPreviewState.imposition,
    range: p.range !== undefined ? p.range : printPreviewState.range,
    zoom: p.zoom !== undefined ? p.zoom : printPreviewState.zoom,
  };
  const built = CdrPrintPreview.build(next, cdrCtx);
  if (!built) { flash(t('cdr.print_preview_bad_range'), true); return false; }
  printPreviewState = {
    open: next.open, imposition: built.imposition, range: built.range, zoom: built.zoom,
    pages: built.pages.slice(), tableRows: built.tableRows, headerRepeated: built.headerRepeated,
  };
  if (printPreviewState.open) {
    CdrPrintPreview.open(true, printPreviewState, cdrCtx);
    const imp = qs('#v64-pp-imposition'), rng = qs('#v64-pp-range'), zm = qs('#v64-pp-zoom');
    if (imp && document.activeElement !== imp) imp.value = String(printPreviewState.imposition);
    if (rng && document.activeElement !== rng) rng.value = printPreviewState.range;
    if (zm && document.activeElement !== zm) zm.value = String(printPreviewState.zoom);
  } else {
    CdrPrintPreview.open(false, printPreviewState, cdrCtx);
  }
  return true;
}
function openPrintPreview(isOpen = true) {
  return applyPrintPreview({ open: !!isOpen });
}
/** V6.4 D2: enter/exit PowerClip content edit with one merged history entry. */
function doEnterPowerClipEdit(id) {
  const desc = CdrPowerClip.enterEdit(id, cdrCtx);
  if (desc) editingPowerClipBefore = snapshot();
  return desc;
}
function doExitPowerClipEdit() {
  if (!editingPowerClip) return false;
  editingPowerClip = null;
  const before = editingPowerClipBefore;
  editingPowerClipBefore = null;
  redraw();
  updatePanels();
  if (before) commitHistory(before);
  return true;
}
function restoreSnapSettings(src) {
  if (!src || typeof src !== 'object') return false;
  Object.assign(snapCfg, normalizeSnapCfg(src));
  syncSnapUi();
  return true;
}
/** V5.4 M3: bar button jumps to the docker's 吸附设置 block and flashes it. */
function openSnapSettings() {
  if (dockerCollapsed) toggleDockerCollapse(false);
  switchDocker('properties');
  syncSnapUi();
  const g = qs('#grp-snap');
  if (g) {
    if (g.scrollIntoView) { try { g.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ } }
    g.classList.add('is-flash');
    setTimeout(() => g.classList.remove('is-flash'), 950);
  }
  return { ...snapCfg };
}
/** V5.3 M3 + V5.4 M3: object/node/guide snapping governed by snapCfg; Alt bypasses snapping. */
function snapMoveDelta(box, dx0, dy0, exclude, opts = {}) {
  const res = { dx: dx0, dy: dy0, guides: [] };
  if (!snapOn || opts.alt) return res;
  const tol = clamp(7 / Math.max(0.25, viewScale), 4, 18);
  const xs = [{ p: 0, kind: 'page' }, { p: W / 2, kind: 'page' }, { p: W, kind: 'page' }];
  const ys = [{ p: 0, kind: 'page' }, { p: H / 2, kind: 'page' }, { p: H, kind: 'page' }];
  // V5.4 M3: static user guides become snap targets (reported with kind 'userguide' in `guides`).
  if (snapCfg.guides) {
    for (const g of userGuides) {
      if (g.visible === false) continue;
      const pos = Number(g && g.pos);
      if (!Number.isFinite(pos)) continue;
      if (g.axis === 'x') xs.push({ p: pos, kind: 'userguide' });
      else if (g.axis === 'y') ys.push({ p: pos, kind: 'userguide' });
    }
  }
  if (snapCfg.objects || snapCfg.nodes) for (const sh of shapes) {
    if (sh.visible === false || (exclude && exclude.has(sh))) continue;
    if (snapCfg.objects) {
      const b = boxOf(sh);
      xs.push({ p: b.x, kind: 'edge' }, { p: b.x + b.w / 2, kind: 'center' }, { p: b.x + b.w, kind: 'edge' });
      ys.push({ p: b.y, kind: 'edge' }, { p: b.y + b.h / 2, kind: 'center' }, { p: b.y + b.h, kind: 'edge' });
    }
    if (!snapCfg.nodes) continue;
    // Path / polygon node coordinates become snap targets.
    if (Array.isArray(sh.nodes)) {
      for (const n of sh.nodes) if (n && Number.isFinite(n.x) && Number.isFinite(n.y)) {
        xs.push({ p: n.x, kind: 'node' }); ys.push({ p: n.y, kind: 'node' });
      }
    }
    if (sh.type === 'polygon' || sh.type === 'star') {
      for (const pt of polygonPoints(sh)) { xs.push({ p: pt[0], kind: 'node' }); ys.push({ p: pt[1], kind: 'node' }); }
    } else if (sh.type === 'path' && Array.isArray(sh.points)) {
      for (const pt of sh.points) { xs.push({ p: pt[0], kind: 'node' }); ys.push({ p: pt[1], kind: 'node' }); }
    }
  }
  let bx = null, by = null;
  for (const off of [0, box.w / 2, box.w]) {
    const m = box.x + off + dx0;
    for (const tg of xs) { const diff = tg.p - m; if (Math.abs(diff) <= tol && (!bx || Math.abs(diff) < Math.abs(bx.diff) - 1e-6)) bx = { diff, t: tg.p, kind: tg.kind }; }
  }
  if (bx) { res.dx = dx0 + bx.diff; res.guides.push({ axis: 'x', pos: bx.t, x: bx.t, kind: bx.kind }); }
  else if (snapCfg.grid) { const st = snapGridSize(); const target = Math.round((box.x + dx0) / st) * st; res.dx = dx0 + (target - (box.x + dx0)); }
  for (const off of [0, box.h / 2, box.h]) {
    const m = box.y + off + dy0;
    for (const tg of ys) { const diff = tg.p - m; if (Math.abs(diff) <= tol && (!by || Math.abs(diff) < Math.abs(by.diff) - 1e-6)) by = { diff, t: tg.p, kind: tg.kind }; }
  }
  if (by) { res.dy = dy0 + by.diff; res.guides.push({ axis: 'y', pos: by.t, y: by.t, kind: by.kind }); }
  else if (snapCfg.grid) { const st = snapGridSize(); const target = Math.round((box.y + dy0) / st) * st; res.dy = dy0 + (target - (box.y + dy0)); }
  // V4.1 R4: static user guides take priority within a 4px logical threshold (V5.4: gated by snapCfg.guides).
  if (snapCfg.guides) {
    const ugTol = clamp(4 / Math.max(0.25, viewScale), 3, 8);
    for (const g of userGuides) {
      if (g.visible === false) continue;
      if (g.axis === 'x') {
        for (const off of [0, box.w / 2, box.w]) {
          const diff = g.pos - (box.x + off + dx0);
          if (Math.abs(diff) <= ugTol) {
            res.dx = dx0 + diff; bx = { diff, t: g.pos, kind: 'userguide' };
            res.guides = res.guides.filter((q) => q.axis !== 'x');
            res.guides.push({ axis: 'x', pos: g.pos, x: g.pos, kind: 'userguide' });
          }
        }
      } else {
        for (const off of [0, box.h / 2, box.h]) {
          const diff = g.pos - (box.y + off + dy0);
          if (Math.abs(diff) <= ugTol) {
            res.dy = dy0 + diff; by = { diff, t: g.pos, kind: 'userguide' };
            res.guides = res.guides.filter((q) => q.axis !== 'y');
            res.guides.push({ axis: 'y', pos: g.pos, y: g.pos, kind: 'userguide' });
          }
        }
      }
    }
  }
  return res;
}

/* ------------------------------------------------------------------ tool & style UI */
let styleSnapArmed = false;
function beginStyleEdit() { if (selection.length && !styleSnapArmed) { styleSnap = snapshot(); styleSnapArmed = true; } }
function endStyleEdit() {
  if (styleSnapArmed) {
    if (styleSnap) commitHistory(styleSnap);
    styleSnap = null; styleSnapArmed = false;
  }
}
function applyStyle(fn) {
  if (!selection.length) { redraw(); return; }
  beginStyleEdit();
  for (const sh of selection) fn(sh);
  redraw();
}
function buildTools() {
  CdrChrome.buildToolbox(cdrCtx);
  if (cdrCtx && cdrCtx.ensureCalloutFlyout) cdrCtx.ensureCalloutFlyout();
}
function setTool(name) {
  if (editingTableCell) CdrTable.commitCellEdit(true, cdrCtx);
  if (name !== 'table') CdrTable.closeInsertTable();
  if (penSession && name !== 'pen') finishPenPath(false);
  if (CdrCopyProps.getCopyPropsMode()) {
    CdrCopyProps.resetMode();
    canvas.style.cursor = 'crosshair';
  }
  if (action && CdrTools.isSmallAction(action.type)) { action = null; marquee = null; }
  // V3.8 node tool requires a selected editable path.
  if (name === 'node') {
    const sh = primary();
    if (!sh || sh.type !== 'path' || !isEditable(sh)) {
      flash(t('draw.node_need_path'), true);
      return;
    }
    enterNodeMode(sh);
  } else if (nodeMode) {
    syncPoints(nodeMode.shape);
    nodeMode = null;
  }
  tool = name;
  CdrChrome.syncToolbox(cdrCtx);
  canvas.style.cursor = name === 'select' ? 'default' : name === 'text' ? 'text' : name === 'node' ? 'pointer'
    : name === 'pan' ? 'grab' : 'crosshair';
  CdrChrome.syncPropertyBarState(cdrCtx);
  updatePanels();
  updateStatus();
  redraw();
  // V6.1 D1: activating the table tool opens the insert-table dialog.
  if (name === 'table') CdrTable.openInsertTable(cdrCtx);
}
function enterNodeMode(sh) {
  if (sh && sh.type === 'table') { flash(t('cdr.table_node_reject'), true); return; }
  if (sh && sh.type === 'powerclip') { flash(t('cdr.powerclip_node_reject'), true); return; }
  ensureNodes(sh);
  nodeMode = { shape: sh, index: 0, handle: 'node' };
  selection = [sh];
  updateStatus();
  updatePanels();
  redraw();
}
function buildFonts() {
  const sel = qs('#font-sel');
  clear(sel);
  const tpFont = qs('#v50-tp-font');
  if (tpFont) clear(tpFont);
  for (const [k, label] of FONTS) {
    const o = document.createElement('option'); o.value = k; o.textContent = label;
    if (k === style.font) o.selected = true;
    sel.appendChild(o);
    if (tpFont) {
      const to = document.createElement('option'); to.value = k; to.textContent = label;
      if (k === style.font) to.selected = true;
      tpFont.appendChild(to);
    }
  }
}
const STROKE_SWATCHES = ['#0f172a', '#1d4ed8', '#dc2626', '#047857', '#b45309', '#7c3aed', '#db2777', '#475569', '#0f766e', '#ffffff'];
function buildSwatches() {
  const host = qs('#stroke-swatches');
  clear(host);
  for (const c of STROKE_SWATCHES) {
    host.appendChild(h('button', { class: 'swatch', type: 'button', title: c, style: { background: c }, onclick: () => {
      const inp = qs('#stroke-color'); inp.value = c; style.stroke = c;
      if (selection.length) { applyStyle((s) => { s.stroke = c; }); endStyleEdit(); }
    } }));
  }
}

/* ------------------------------------------------------------------ pointer helpers */
function toLogical(e) {
  const r = canvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / Math.max(1, r.width)) * W, y: ((e.clientY - r.top) / Math.max(1, r.height)) * H };
}
function baseProps() {
  const p = { stroke: style.stroke, fill: style.fillOn ? style.fill : 'none', width: style.width, dash: style.dash, opacity: style.opacity / 100 };
  if (style.gradient) p.gradient = { ...style.gradient };
  if (style.shadow) p.shadow = { ...style.shadow };
  if (style.lineCap !== 'round') p.lineCap = style.lineCap;
  if (style.lineJoin !== 'round') p.lineJoin = style.lineJoin;
  if (Number(style.miterLimit) && Number(style.miterLimit) !== 4) p.miterLimit = style.miterLimit;
  if (ARROW_KINDS.includes(style.startArrow) && style.startArrow !== 'none') p.startArrow = style.startArrow;
  if (ARROW_KINDS.includes(style.endArrow) && style.endArrow !== 'none') p.endArrow = style.endArrow;
  if (style.patternOn) { p.fill = 'pattern'; p.pattern = normalizePattern(style.pattern); }
  return p;
}
function newShapeAt(p, e) {
  const layer = activeLayer;
  if (tool === 'pen') return { type: 'path', nodes: [{ x: p.x, y: p.y, type: 'corner', in: [0, 0], out: [0, 0] }], points: [[p.x, p.y]], closed: false, layerId: layer, ...baseProps() };
  if (tool === 'line' || tool === 'arrow' || tool === 'darrow') return { type: tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, layerId: layer, ...baseProps() };
  if (tool === 'rect') return { type: 'rect', x: p.x, y: p.y, w: 0, h: 0, layerId: layer, ...baseProps() };
  if (tool === 'roundrect') return { type: 'roundrect', x: p.x, y: p.y, w: 0, h: 0, r: 28, layerId: layer, ...baseProps() };
  if (tool === 'ellipse') return { type: 'ellipse', cx: p.x, cy: p.y, rx: 0, ry: 0, layerId: layer, ...baseProps() };
  if (tool === 'diamond') return { type: 'diamond', x: p.x, y: p.y, w: 0, h: 0, layerId: layer, ...baseProps() };
  if (tool === 'triangle') return { type: 'triangle', x: p.x, y: p.y, w: 0, h: 0, layerId: layer, ...baseProps() };
  if (tool === 'polygon' || tool === 'star') return { type: tool, x: p.x, y: p.y, w: 0, h: 0, n: shapeParams.n, ...(tool === 'star' ? { inner: shapeParams.inner } : {}), layerId: layer, ...baseProps() };
  if (tool === 'text') return { type: 'text', x: p.x, y: p.y, text: '', size: style.fontSize, font: style.font, bold: style.bold, italic: style.italic, stroke: style.stroke, opacity: style.opacity / 100, layerId: layer };
  return null;
}
function updateDrawShape(sh, p, e) {
  const shift = !!(e && e.shiftKey);
  if (sh.type === 'path') {
    // V5.2 M1: true Bezier pen handles are driven by pen-handle action, not freehand points.
    const last = sh.points[sh.points.length - 1];
    if (!last || Math.hypot(p.x - last[0], p.y - last[1]) >= 1.5) {
      sh.nodes.push({ x: p.x, y: p.y, type: 'corner', in: [0, 0], out: [0, 0] });
      syncPoints(sh);
    }
    return;
  }
  const sp = snapOn && !shift && !(e && e.altKey) ? snapPoint(p) : p;
  if (sh.type === 'line' || sh.type === 'arrow' || sh.type === 'darrow') {
    let x2 = sp.x, y2 = sp.y;
    if (shift) {
      let ang = Math.atan2(p.y - sh.y1, p.x - sh.x1);
      ang = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(p.x - sh.x1, p.y - sh.y1);
      x2 = sh.x1 + Math.cos(ang) * len; y2 = sh.y1 + Math.sin(ang) * len;
    }
    sh.x2 = x2; sh.y2 = y2;
    return;
  }
  if (sh.type === 'ellipse') {
    let rx = sp.x - sh.cx, ry = sp.y - sh.cy;
    if (shift) { const s = Math.max(Math.abs(rx), Math.abs(ry)); rx = Math.sign(rx || 1) * s; ry = Math.sign(ry || 1) * s; }
    sh.rx = rx; sh.ry = ry;
    return;
  }
  let dx = sp.x - sh.x, dy = sp.y - sh.y;
  if (shift) { const s = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * s; dy = Math.sign(dy || 1) * s; }
  sh.w = dx; sh.h = dy;
}

/* ------------------------------------------------------------------ V5.2 M1 true Bezier pen session */
function penCloseTolerance() { return clamp(10 / Math.max(0.25, viewScale), 10, 26); }
function beginPenPath(p) {
  const before = snapshot();
  const node = { x: p.x, y: p.y, type: 'corner', in: [0, 0], out: [0, 0] };
  const sh = { type: 'path', nodes: [node], points: [[p.x, p.y]], closed: false, layerId: activeLayer, ...baseProps() };
  shapes.push(sh);
  selection = [];
  penSession = { shape: sh, before, node };
  action = { type: 'pen-handle', shape: sh, node, anchor: { x: p.x, y: p.y } };
  return sh;
}
function addPenAnchor(p) {
  const sh = penSession.shape;
  const node = { x: p.x, y: p.y, type: 'corner', in: [0, 0], out: [0, 0] };
  sh.nodes.push(node);
  syncPoints(sh);
  penSession.node = node;
  action = { type: 'pen-handle', shape: sh, node, anchor: { x: p.x, y: p.y } };
  return node;
}
function finishPenPath(closed = false) {
  if (!penSession) return null;
  const { shape: sh, before } = penSession;
  action = null;
  penSession = null;
  if (sh.nodes.length < 2) {
    const i = shapes.indexOf(sh); if (i >= 0) shapes.splice(i, 1);
    redraw(); updatePanels();
    return null;
  }
  if (closed && sh.nodes.length >= 3) {
    sh.closed = true;
    if (sh.fill === undefined) sh.fill = style.fillOn ? style.fill : 'none';
  }
  syncPoints(sh);
  selection = [sh];
  commitHistory(before);
  redraw(); updatePanels();
  return sh;
}
function closePenPath() { return finishPenPath(true); }
function cancelPenSession() { penSession = null; }

/* ------------------------------------------------------------------ text editing */
function startTextEdit(sh, isNew = false) {
  editingText = sh;
  editIsNew = isNew;
  editBefore = snapshot();
  const sc = viewScale;
  editor.hidden = false;
  if (sh.type === 'callout') {
    // V6.3 D1: inline callout editing reuses the dedicated editor textarea and editBefore snapshot.
    const g = CdrCallouts.geometry(sh);
    const pos = g.textPos;
    const size = Number(pos.size) || 14;
    const box = pos.box || calloutBounds(sh);
    editor.value = CdrCallouts.textOf(sh);
    editor.style.left = (box.x * sc - 3) + 'px';
    editor.style.top = (box.y * sc - 2) + 'px';
    editor.style.font = `${pos.bold ? '700 ' : ''}${size * sc}px ${fontStack(pos.font)}`;
    editor.style.lineHeight = '1.3';
    editor.style.textAlign = pos.align === 'left' ? 'left' : 'center';
    editor.style.whiteSpace = 'pre-wrap';
    editor.style.width = Math.max(140, Math.min(760, box.w * sc)) + 'px';
    editor.style.height = Math.max(36, box.h * sc) + 'px';
    redraw();
    setTimeout(() => { editor.focus(); editor.select(); }, 0);
    return;
  }
  const lay = textLayout(sh);
  editor.value = String(sh.text || '');
  editor.style.left = (sh.x * sc - 3) + 'px';
  editor.style.top = (sh.y * sc - 2) + 'px';
  editor.style.font = `${sh.italic ? 'italic ' : ''}${sh.bold ? '700 ' : ''}${(Number(sh.size) || 26) * sc}px ${fontStack(sh.font)}`;
  editor.style.lineHeight = String(lay.lineHeight);
  editor.style.textAlign = lay.textAlign;
  editor.style.whiteSpace = lay.wrapWidth > 0 ? 'pre-wrap' : 'pre';
  editor.style.width = Math.max(140, Math.min(760, (textMetrics(sh).w + 40) * sc)) + 'px';
  editor.style.height = Math.max(36, (lay.lines.length * lay.lh + 16) * sc) + 'px';
  redraw();
  setTimeout(() => { editor.focus(); editor.select(); }, 0);
}
function commitTextEdit(cancel = false) {
  if (!editingText) return;
  const sh = editingText, before = editBefore, isNew = editIsNew;
  editingText = null; editBefore = null; editIsNew = false;
  editor.hidden = true;
  const oldText = sh.type === 'callout' ? CdrCallouts.textOf(sh) : String(sh.text || '');
  const val = cancel ? oldText : editor.value.replace(/\s+$/, '');
  if (!cancel) {
    if (!val.trim()) {
      const i = shapes.indexOf(sh); if (i >= 0) shapes.splice(i, 1);
      selection = selection.filter((s) => s !== sh);
      if (!isNew) commitHistory(before);
    } else if (val !== oldText) {
      if (sh.type === 'callout') CdrCallouts.setTextOf(sh, val);
      else sh.text = val;
      commitHistory(before);
    }
  }
  redraw();
}
function autoGrowEditor() {
  if (!editingText) return;
  if (editingText.type === 'callout') {
    const sc = viewScale;
    const pos = CdrCallouts.geometry(editingText).textPos;
    const size = Number(pos.size) || 14;
    const lines = editor.value.split('\n');
    editor.style.height = Math.max(36, (lines.length * size * 1.3 + 18) * sc) + 'px';
    return;
  }
  const sc = viewScale;
  const lay = textTypographyOf(editingText);
  const size = Number(editingText.size) || 26;
  const lh = size * lay.lineHeight;
  const lines = editor.value.split('\n');
  editor.style.height = Math.max(36, (lines.length * lh + 18) * sc) + 'px';
  editor.style.width = Math.max(140, Math.min(780, (lay.wrapWidth || Math.max(...lines.map((l) => l.length)) * size * 0.72 + 44) * sc)) + 'px';
}
editor.addEventListener('input', autoGrowEditor);
editor.addEventListener('keydown', (e) => {
  e.stopPropagation();
  const isCallout = !!(editingText && editingText.type === 'callout');
  if (e.key === 'Enter' && (isCallout || e.ctrlKey || e.metaKey)) { e.preventDefault(); commitTextEdit(false); canvas.focus(); }
  else if (e.key === 'Escape') { e.preventDefault(); commitTextEdit(true); canvas.focus(); }
});
editor.addEventListener('blur', () => { if (editingText) commitTextEdit(false); });

/* ------------------------------------------------------------------ edit commands */
function doUndo() {
  if (editingTableCell) CdrTable.commitCellEdit(true, cdrCtx);
  if (editingText) commitTextEdit(false);
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  restoreSnapshot(undoStack.pop());
  selection = []; guides = []; redraw(); updatePanels();
}
function doRedo() {
  if (editingTableCell) CdrTable.commitCellEdit(true, cdrCtx);
  if (editingText) commitTextEdit(false);
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  restoreSnapshot(redoStack.pop());
  selection = []; guides = []; redraw(); updatePanels();
}
function deleteSelection() {
  if (editingTableCell) CdrTable.commitCellEdit(true, cdrCtx);
  if (editingText) commitTextEdit(false);
  const items = editableSelection();
  if (!items.length) return;
  const before = snapshot();
  const set = new Set(items);
  const editingContainer = editingPowerClip
    ? shapes.find((s) => s && s.type === 'powerclip' && s.id === editingPowerClip.id)
    : null;
  if (editingContainer && editingContainer.powerclip && Array.isArray(editingContainer.powerclip.children)) {
    editingContainer.powerclip.children = editingContainer.powerclip.children.filter((s) => !set.has(s));
    if (editingPowerClip) editingPowerClip.childCount = editingContainer.powerclip.children.length;
  } else shapes = shapes.filter((s) => !set.has(s));
  selection = [];
  if (nodeMode && set.has(nodeMode.shape)) nodeMode = null;
  commitHistory(before);
  redraw();
  updatePanels();
}
function clearAll() {
  if (editingText) commitTextEdit(false);
  const btn = qs('#btn-clear');
  if (!clearArmed) {
    clearArmed = true; btn.textContent = t('draw.clear_confirm'); btn.classList.add('is-on');
    clearTimer = setTimeout(() => { clearArmed = false; btn.textContent = t('draw.clear'); btn.classList.remove('is-on'); }, 2600);
    return;
  }
  clearTimeout(clearTimer); clearArmed = false; btn.textContent = t('draw.clear'); btn.classList.remove('is-on');
  if (!shapes.length) return;
  const before = snapshot();
  shapes = []; selection = []; clip = [];
  commitHistory(before);
  redraw();
  flash(t('draw.cleared'));
}
function cloneByOffset(s, dx, dy, gid) {
  const c = JSON.parse(JSON.stringify(s));
  if (c.x !== undefined) { c.x += dx; c.y += dy; }
  if (c.x1 !== undefined) { c.x1 += dx; c.y1 += dy; c.x2 += dx; c.y2 += dy; }
  if (c.cx !== undefined) { c.cx += dx; c.cy += dy; }
  if (c.points) c.points = c.points.map((p) => [p[0] + dx, p[1] + dy]);
  if (c.nodes) c.nodes = c.nodes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }));
  if (c.groupId && gid) c.groupId = gid;
  else if (gid) c.groupId = gid;
  return c;
}
function cloneOffset(s, gid) { return cloneByOffset(s, 24, 24, gid); }
/** V5.3 M3: mirror selection geometry/nodes about the selection center ('h'|'v'), undoable. */
function mirrorSelection(axis = 'h') {
  const a = axis === 'v' ? 'v' : 'h';
  const items = editableSelection();
  if (!items.length) return [];
  const u = unionBox(items.map(boxOf));
  const cx = u.x + u.w / 2, cy = u.y + u.h / 2;
  const before = snapshot();
  const flipX = (x) => 2 * cx - x;
  const flipY = (y) => 2 * cy - y;
  const mirrorNodes = (arr) => (arr || []).map((n) => {
    const o = { ...n, x: a === 'h' ? flipX(n.x) : n.x, y: a === 'v' ? flipY(n.y) : n.y };
    const oldIn = n.in ? n.in.slice() : undefined, oldOut = n.out ? n.out.slice() : undefined;
    if (a === 'h') {
      o.in = oldOut ? [-oldOut[0], oldOut[1]] : undefined;
      o.out = oldIn ? [-oldIn[0], oldIn[1]] : undefined;
    } else if (a === 'v') {
      o.in = oldOut ? [oldOut[0], -oldOut[1]] : undefined;
      o.out = oldIn ? [oldIn[0], -oldIn[1]] : undefined;
    }
    return o;
  });
  for (const sh of items) {
    if (sh.type === 'path' || sh.type === 'textOnPath') {
      if (Array.isArray(sh.nodes) && sh.nodes.length) {
        sh.nodes = mirrorNodes(sh.nodes);
        if (sh.type === 'path') syncPoints(sh);
      } else if (sh.type === 'path' && Array.isArray(sh.points)) {
        sh.points = sh.points.map((p) => [a === 'h' ? flipX(p[0]) : p[0], a === 'v' ? flipY(p[1]) : p[1]]);
      }
      if (sh.type === 'textOnPath') {
        if (a === 'h') sh.x = flipX(sh.x + sh.w);
        if (a === 'v') sh.y = flipY(sh.y + sh.h);
      }
    } else if (sh.type === 'line' || sh.type === 'arrow' || sh.type === 'darrow') {
      if (a === 'h') { sh.x1 = flipX(sh.x1); sh.x2 = flipX(sh.x2); [sh.startArrow, sh.endArrow] = [sh.endArrow, sh.startArrow]; }
      else { sh.y1 = flipY(sh.y1); sh.y2 = flipY(sh.y2); }
    } else if (sh.type === 'ellipse') {
      if (a === 'h') sh.cx = flipX(sh.cx); else sh.cy = flipY(sh.cy);
    } else if (sh.type === 'text') {
      if (a === 'h') { sh.x = flipX(sh.x); if (sh.textAlign === 'left') sh.textAlign = 'right'; else if (sh.textAlign === 'right') sh.textAlign = 'left'; }
      else sh.y = flipY(sh.y);
    } else if (sh.x !== undefined && sh.w !== undefined) {
      if (a === 'h') sh.x = flipX(sh.x + sh.w);
      if (a === 'v') sh.y = flipY(sh.y + sh.h);
      normalizeShape(sh);
    }
  }
  commitHistory(before);
  redraw(); updatePanels();
  return items.slice();
}
/** V5.3 M3: step-and-repeat selection with cumulative offsets, undoable. */
function stepRepeat(count, dx, dy) {
  const items = editableSelection();
  const n = clamp(Math.round(Number(count) || 0), 0, 50);
  const ox = Number(dx) || 0, oy = Number(dy) || 0;
  if (!items.length || !n) return [];
  const before = snapshot();
  const added = [];
  for (let i = 1; i <= n; i++) {
    const gid = freshGroupId();
    for (const s of items) {
      const c = cloneByOffset(s, ox * i, oy * i, s.groupId ? gid : null);
      added.push(c);
    }
  }
  shapes.push(...added);
  selection = added;
  commitHistory(before);
  redraw(); updatePanels();
  return added;
}
function freshGroupId() { return 'g' + (nextGroup++); }
function copySelection(cut = false) {
  if (editingText) commitTextEdit(false);
  const items = editableSelection();
  if (!items.length) return;
  clip = items.map((s) => JSON.parse(JSON.stringify(s)));
  flash(t('draw.copied', { n: clip.length }));
  if (cut) deleteSelection();
}
function pasteClip() {
  if (!clip.length) return;
  const before = snapshot();
  // Grouped clones get a fresh groupId so they never share with the original group.
  const groupIds = new Map();
  const added = clip.map((s) => {
    let gid = null;
    if (s.groupId) {
      if (!groupIds.has(s.groupId)) groupIds.set(s.groupId, freshGroupId());
      gid = groupIds.get(s.groupId);
    }
    return cloneOffset(s, gid);
  });
  shapes.push(...added);
  selection = added;
  commitHistory(before);
  redraw();
  flash(t('draw.pasted', { n: added.length }));
}
function duplicateSelection() {
  if (editingText) commitTextEdit(false);
  const items = editableSelection();
  if (!items.length) return;
  const before = snapshot();
  const gid = freshGroupId();
  const added = items.map((s) => cloneOffset(s, s.groupId ? gid : null));
  shapes.push(...added);
  selection = added;
  commitHistory(before);
  redraw();
}
function zOrder(mode) {
  if (editingText) commitTextEdit(false);
  if (!selection.length) return;
  const before = snapshot();
  const set = new Set(selection);
  const sel = shapes.filter((s) => set.has(s));
  const rest = shapes.filter((s) => !set.has(s));
  if (mode === 'top') shapes = rest.concat(sel);
  else if (mode === 'bottom') shapes = sel.concat(rest);
  else if (mode === 'up') {
    const arr = shapes.slice();
    for (let i = arr.length - 2; i >= 0; i--) { if (set.has(arr[i]) && !set.has(arr[i + 1])) { const tmp = arr[i]; arr[i] = arr[i + 1]; arr[i + 1] = tmp; } }
    shapes = arr;
  } else if (mode === 'down') {
    const arr = shapes.slice();
    for (let i = 1; i < arr.length; i++) { if (set.has(arr[i]) && !set.has(arr[i - 1])) { const tmp = arr[i]; arr[i] = arr[i - 1]; arr[i - 1] = tmp; } }
    shapes = arr;
  }
  commitHistory(before);
  redraw();
}
function nudgeSelection(dx, dy) {
  const items = editableSelection();
  if (!items.length) return;
  const before = snapshot();
  const geoms = items.map((sh) => ({ sh, geom: geomOf(sh) }));
  for (const it of geoms) setGeom(it.sh, it.geom, dx, dy);
  commitHistory(before);
  redraw();
}

/* ------------------------------------------------------------------ pointer interactions */
function findHandle(p) {
  if (selection.length !== 1) return null;
  const sh = selection[0];
  const tol = clamp(9 / Math.max(0.25, viewScale), 5, 22);
  // V4.2 V1: nearest-handle wins (rotate/skewH are only 14px apart, so sequential
  // fixed-radius hits would shadow skewH at default viewScale). Transform handles
  // win ties; exact clicks on the 8 original resize handles still hit themselves.
  let bestId = null, bestD = Infinity, bestIsV42 = false;
  const consider = (hd, isV42) => {
    const d = Math.hypot(p.x - hd.x, p.y - hd.y);
    if (d > tol + 3) return;
    if (d < bestD - 1e-6 || (Math.abs(d - bestD) <= 1e-6 && isV42 && !bestIsV42)) {
      bestD = d; bestId = hd.id; bestIsV42 = isV42;
    }
  };
  for (const hd of v42TransformHandles(sh)) consider(hd, true);
  for (const hd of getHandles(sh)) {
    if (V42_HANDLE_IDS.includes(hd.id)) continue;
    consider(hd, false);
  }
  return bestId;
}
function topShapeAt(p, includeHidden = false) {
  const vshapes = includeHidden ? shapes.slice().sort((a, b) => (layerOf(a) === layerOf(b) ? 0 : layers.indexOf(layerOf(a)) - layers.indexOf(layerOf(b)))) : visibleShapes();
  for (let i = vshapes.length - 1; i >= 0; i--) if (isEditable(vshapes[i]) && hitShape(vshapes[i], p.x, p.y)) return vshapes[i];
  return null;
}
function computeMoveSnap(box, dx0, dy0, e, exclude) {
  const alt = !!(e && e.altKey);
  if (alt) return { dx: dx0, dy: dy0, guides: [] };
  const shift = !!(e && e.shiftKey);
  let dx = dx0, dy = dy0;
  if (shift) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
  const s = snapMoveDelta(box, dx, dy, exclude, { alt });
  if (shift) {
    if (Math.abs(dx0) >= Math.abs(dy0)) { return { dx: s.dx, dy: 0, guides: s.guides.filter((g) => g.axis === 'x' || g.x !== undefined) }; }
    return { dx: 0, dy: s.dy, guides: s.guides.filter((g) => g.axis === 'y' || g.y !== undefined) };
  }
  return s;
}
function nodeHitTest(p) {
  if (!nodeMode || !nodeMode.shape) return null;
  const ns = nodeMode.shape.nodes || [];
  const rad = clamp(9 / Math.max(0.25, viewScale), 6, 16);
  // control handles first (they are smaller / offset)
  for (let i = 0; i < ns.length; i++) {
    const n = ns[i];
    for (const key of ['in', 'out']) {
      if (!n[key]) continue;
      const hx = n.x + n[key][0], hy = n.y + n[key][1];
      if (Math.hypot(p.x - hx, p.y - hy) <= rad) return { index: i, handle: key };
    }
  }
  for (let i = 0; i < ns.length; i++) {
    if (Math.hypot(p.x - ns[i].x, p.y - ns[i].y) <= rad + 2) return { index: i, handle: 'node' };
  }
  return null;
}
function startPointerAction(e, p) {
  // V6.4 D2: clicking outside the editing PowerClip container commits and exits content edit.
  if (editingPowerClip) {
    const host = shapes.find((s) => s && s.type === 'powerclip' && s.id === editingPowerClip.id);
    const b = host ? boxOf(host) : null;
    if (!b || p.x < b.x || p.x > b.x + b.w || p.y < b.y || p.y > b.y + b.h) {
      doExitPowerClipEdit();
    }
  }
  // V6.0 D7: Copy Properties From source pick (one undo step, never enters painter).
  if (CdrCopyProps.getCopyPropsMode()) {
    const src = topShapeAt(p);
    if (src) CdrCopyProps.applyCopiedFields(cdrCtx, src);
    else { CdrCopyProps.resetMode(); canvas.style.cursor = 'crosshair'; }
    return;
  }
  // V6.1 D1: table cell range selection (table tool only).
  if (CdrTable.pointerDown(cdrCtx, e, p)) return;
  // V6.0 D8: 7 new toolbox tools.
  if (CdrTools.startSmallTool(cdrCtx, e, p)) return;
  // V4.1 R5: eyedropper samples canvas pixels; Shift+click sets outline color.
  if (tool === 'eyedropper') {
    pickColorAt(p, e.shiftKey);
    return;
  }
  // V4.1 R5: format painter copies style from source, or applies to clicked / marquee targets.
  if (tool === 'painter') {
    if (!copiedStyle) {
      const src = topShapeAt(p);
      if (!src) { flash(t('draw.painter_hint')); return; }
      copiedStyle = styleSnapshot(src);
      selection = [src];
      flash(t('draw.painter_copied'));
      redraw(); updatePanels();
      return;
    }
    action = { type: 'painter-marquee', start: { x: p.x, y: p.y }, moved: false };
    canvas.setPointerCapture(e.pointerId);
    return;
  }
  // V5.2 M1: true Bezier pen — click places anchor, drag pulls symmetric handles.
  if (tool === 'pen') {
    const anchorPt = snapOn && !e.shiftKey && !e.altKey ? snapPoint(p) : p;
    if (penSession && penSession.shape.nodes.length >= 3) {
      const first = penSession.shape.nodes[0];
      if (Math.hypot(anchorPt.x - first.x, anchorPt.y - first.y) <= penCloseTolerance()) {
        closePenPath();
        return;
      }
    }
    if (penSession) addPenAnchor(anchorPt);
    else beginPenPath(anchorPt);
    canvas.setPointerCapture(e.pointerId);
    redraw();
    return;
  }
  // V4.1 R4: user guide drag/move (distinct from smart-alignment guides).
  if (tool === 'select') {
    const g = guideHitTest(p);
    if (g && !findHandle(p)) {
      action = { type: 'guide-move', guide: g, before: snapshot(), start: { x: p.x, y: p.y }, moved: false };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
  }
  if (tool === 'node') {
    if (!nodeMode) return;
    const hit = nodeHitTest(p);
    if (hit) {
      nodeMode.index = hit.index;
      nodeMode.handle = hit.handle;
      for (const sh of selection) ensureNodes(sh);
      action = { type: 'node-drag', start: { x: p.x, y: p.y }, before: snapshot(), moved: false };
      canvas.setPointerCapture(e.pointerId);
      redraw();
      return;
    }
    // Alt+click a segment → insert a node at its midpoint.
    if (e.altKey) {
      const sh = nodeMode.shape;
      ensureNodes(sh);
      const ns = sh.nodes;
      let best = -1, bestD = Infinity, bx = 0, by = 0;
      for (let i = 1; i < ns.length; i++) {
        const a = ns[i - 1], b = ns[i];
        const d = distSeg(p.x, p.y, a.x, a.y, b.x, b.y);
        if (d < bestD && d <= clamp(14 / Math.max(0.25, viewScale), 8, 24)) {
          bestD = d; best = i; bx = (a.x + b.x) / 2; by = (a.y + b.y) / 2;
        }
      }
      if (best > 0) {
        const before = snapshot();
        ns.splice(best, 0, { x: bx, y: by, type: 'corner' });
        syncPoints(sh);
        nodeMode.index = best;
        commitHistory(before);
        redraw();
      }
    }
    return;
  }
  if (tool === 'select') {
    // 0) V4.2 V1: rotate / skew transform handles (physically separated from resize handles)
    const hd = findHandle(p);
    if (hd && V42_HANDLE_IDS.includes(hd)) {
      const sh = selection[0];
      const b = boxOf(sh);
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      action = {
        type: hd === 'rotate' ? 'rotate' : 'skew', handle: hd, sh,
        start: { x: p.x, y: p.y },
        startAngle: Math.atan2(p.y - cy, p.x - cx) * 180 / Math.PI,
        startRotate: Number(sh.rotate) || 0,
        startSkewX: Number(sh.skewX) || 0,
        startSkewY: Number(sh.skewY) || 0,
        before: snapshot(), moved: false,
      };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    // 1) resize handle (single selection or a whole group)
    if (hd) {
      const sh = selection[0];
      if (sh.groupId && selection.length === 1) {
        const members = shapes.filter((s) => s.groupId === sh.groupId && isEditable(s));
        const oldBox = unionBox(members.map(boxOf));
        action = { type: 'resize-group', handle: hd, members, oldBox, start: { x: p.x, y: p.y }, before: snapshot(), moved: false };
      } else {
        action = { type: 'resize', handle: hd, sh, orig: Object.assign({}, sh, geomOf(sh)), start: { x: p.x, y: p.y }, before: snapshot(), moved: false };
      }
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    const hit = topShapeAt(p);
    if (hit) {
      const group = selectWithGroup(hit);
      if (e.shiftKey) {
        for (const s of group) {
          if (selection.includes(s)) selection = selection.filter((x) => x !== s);
          else selection = selection.concat([s]);
        }
      } else if (!selection.includes(hit)) {
        // 点击未选对象（或组内成员）：选中它所在的整组
        selection = group;
      }
      // 已在 selection 中且非 shift：保持 selection 不变，支持整体拖动（V3.7 语义）
      const items = editableSelection().map((sh) => ({ sh, geom: geomOf(sh), box: boxOf(sh) }));
      const startBox = unionBox(items.map((it) => it.box));
      action = { type: 'move', start: { x: p.x, y: p.y }, items, startBox, before: snapshot(), moved: false };
      canvas.setPointerCapture(e.pointerId);
      redraw();
      return;
    }
    // empty → marquee
    const base = e.shiftKey ? selection.slice() : [];
    if (!e.shiftKey) selection = [];
    action = { type: 'marquee', start: { x: p.x, y: p.y }, base, moved: false };
    canvas.setPointerCapture(e.pointerId);
    redraw();
    return;
  }
  if (tool === 'text') {
    const before = snapshot();
    const sh = newShapeAt(p, e);
    shapes.push(sh);
    selection = [sh];
    redraw();
    startTextEdit(sh, true);
    editBefore = before;
    return;
  }
  // drawing tools
  const start = snapOn && tool !== 'pen' ? snapPoint(p) : p;
  const before = snapshot();
  const sh = newShapeAt(start, e);
  if (!sh) return;
  shapes.push(sh);
  selection = [];
  action = { type: 'draw', shape: sh, before, start };
  canvas.setPointerCapture(e.pointerId);
  hideSizeTip();
  redraw();
}
function onPointerMove(e) {
  const p = toLogical(e);
  cursorPt = p;
  qs('#st-coord').textContent = `${fmtUnit(p.x)}, ${fmtUnit(p.y)}`;
  if (CdrTable.pointerMove(cdrCtx, e, p)) return;
  if (CdrTools.moveSmallTool(cdrCtx, e, p)) return;
  if (!action) {
    if (tool === 'select' && !editingText) {
      const hd = findHandle(p);
      const g = guideHitTest(p);
      if (hd) canvas.style.cursor = handleCursor(hd);
      else if (g) canvas.style.cursor = g.axis === 'x' ? 'ew-resize' : 'ns-resize';
      else canvas.style.cursor = topShapeAt(p) ? 'move' : 'default';
    }
    return;
  }
  if (action.type === 'rotate') {
    const b = boxOf(action.sh);
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const ang = Math.atan2(p.y - cy, p.x - cx) * 180 / Math.PI;
    action.sh.rotate = snapAngle45(action.startRotate + (ang - action.startAngle), e.altKey);
    action.moved = true;
    redraw(); updatePanels();
    return;
  }
  if (action.type === 'skew') {
    if (action.handle === 'skewH') {
      action.sh.skewX = clamp(Math.round((action.startSkewX + (p.x - action.start.x) * 0.35) * 10) / 10, -45, 45);
    } else {
      action.sh.skewY = clamp(Math.round((action.startSkewY + (p.y - action.start.y) * 0.35) * 10) / 10, -45, 45);
    }
    action.moved = true;
    redraw(); updatePanels();
    return;
  }
  if (action.type === 'guide-drag' || action.type === 'guide-move') {
    const g = action.guide;
    const delta = g.axis === 'x' ? p.x - action.start.x : p.y - action.start.y;
    const next = clamp(Math.round((action.origPos !== undefined ? action.origPos : g.pos) + delta), 0, g.axis === 'x' ? W : H);
    if (next !== g.pos) { g.pos = next; action.moved = true; paintRulers(); redraw(); }
    return;
  }
  if (action.type === 'painter-marquee') {
    const s = action.start;
    marquee = { x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) };
    action.moved = true;
    redraw();
    return;
  }
  if (action.type === 'pen-handle') {
    const dx = p.x - action.anchor.x, dy = p.y - action.anchor.y;
    const n = action.node;
    if (Math.hypot(dx, dy) >= 2 && !e.shiftKey) {
      n.type = 'smooth';
      n.out = [dx, dy];
      n.in = [-dx, -dy];
    } else {
      n.type = 'corner';
      n.out = [0, 0]; n.in = [0, 0];
    }
    syncPoints(action.shape);
    showSizeTip(e, `${fmtUnit(dx)}, ${fmtUnit(dy)}`);
    redraw();
    return;
  }
  if (action.type === 'draw') {
    updateDrawShape(action.shape, p, e);
    const b = boxOf(action.shape);
    showSizeTip(e, `${fmtUnit(b.w)} × ${fmtUnit(b.h)}`);
    redraw();
    return;
  }
  if (action.type === 'move') {
    const rawDx = p.x - action.start.x, rawDy = p.y - action.start.y;
    const exclude = new Set(action.items.map((it) => it.sh));
    const s = computeMoveSnap(action.startBox, rawDx, rawDy, e, exclude);
    for (const it of action.items) setGeom(it.sh, it.geom, s.dx, s.dy);
    guides = s.guides;
    if (Math.abs(s.dx) > 0.4 || Math.abs(s.dy) > 0.4) action.moved = true;
    showSizeTip(e, `Δ ${fmtUnit(s.dx)}, ${fmtUnit(s.dy)}`);
    redraw();
    return;
  }
  if (action.type === 'resize') {
    applyResize(p, e);
    const b = boxOf(action.sh);
    showSizeTip(e, `${fmtUnit(b.w)} × ${fmtUnit(b.h)}`);
    redraw();
    return;
  }
  if (action.type === 'resize-group') {
    const ob = action.oldBox, handle = action.handle;
    let l = ob.x, t = ob.y, r = ob.x + ob.w, b = ob.y + ob.h;
    const dx = p.x - action.start.x, dy = p.y - action.start.y;
    const hasN = handle.includes('n'), hasS = handle.includes('s'), hasW = handle.includes('w'), hasE = handle.includes('e');
    if (hasW) l = Math.min(r - MIN_SIZE, ob.x + dx);
    if (hasE) r = Math.max(l + MIN_SIZE, ob.x + ob.w + dx);
    if (hasN) t = Math.min(b - MIN_SIZE, ob.y + dy);
    if (hasS) b = Math.max(t + MIN_SIZE, ob.y + ob.h + dy);
    const nb = { x: l, y: t, w: r - l, h: b - t };
    for (const sh of action.members) scaleShapeToBox(sh, ob, nb);
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) action.moved = true;
    showSizeTip(e, `${fmtUnit(nb.w)} × ${fmtUnit(nb.h)}`);
    redraw();
    return;
  }
  if (action.type === 'node-drag') {
    const sh = nodeMode.shape, ns = sh.nodes || [];
    const n = ns[nodeMode.index];
    if (!n) return;
    const sp = snapOn ? snapPoint(p) : p;
    if (nodeMode.handle === 'node') {
      n.x = sp.x; n.y = sp.y;
      // move attached handles with the node
    } else {
      const off = [sp.x - n.x, sp.y - n.y];
      n[nodeMode.handle] = off;
      // symmetric handle for smooth nodes
      if (n.type === 'smooth') {
        const other = nodeMode.handle === 'in' ? 'out' : 'in';
        if (n[other]) n[other] = [-off[0], -off[1]];
      }
    }
    action.moved = true;
    syncPoints(sh);
    redraw();
    return;
  }
  if (action.type === 'marquee') {
    const x0 = Math.min(action.start.x, p.x), y0 = Math.min(action.start.y, p.y);
    marquee = { x: x0, y: y0, w: Math.abs(p.x - action.start.x), h: Math.abs(p.y - action.start.y) };
    if (marquee.w > 3 || marquee.h > 3) action.moved = true;
    redraw();
  }
}
function applyResize(p, e) {
  const sh = action.sh, orig = action.orig, handle = action.handle;
  const shift = !!e.shiftKey;
  // V6.3 D1: draggable callout leader endpoint (single undo step at pointerUp).
  if (orig.type === 'callout' && handle === 'callout-lead') {
    let tx = p.x, ty = p.y;
    if (snapOn && !e.altKey) {
      const a = CdrCallouts.anchorSnap({ x: tx, y: ty }, calloutCtx(false, orig.id));
      calloutLastAnchor = a;
      if (a.kind !== 'none') { tx = a.x; ty = a.y; }
      else { const sp = snapPoint({ x: tx, y: ty }); tx = sp.x; ty = sp.y; }
    } else {
      calloutLastAnchor = { x: p.x, y: p.y, kind: 'none' };
    }
    if (!sh.callout || typeof sh.callout !== 'object') sh.callout = CdrCallouts.normalizeCallout(orig);
    sh.callout.lead.x2 = tx; sh.callout.lead.y2 = ty;
    sh.callout.tail = { x: tx, y: ty };
    const g = CdrCallouts.geometry(sh, calloutCtx(!!e.altKey, orig.id));
    calloutLastAvoidPoints = g.avoidPoints ? g.avoidPoints.map((q) => ({ x: q.x, y: q.y })) : [];
    if (Math.abs(p.x - action.start.x) > 0.5 || Math.abs(p.y - action.start.y) > 0.5) action.moved = true;
    return;
  }
  if (orig.type === 'callout') {
    const ob = boxOf(orig);
    let l = ob.x, t = ob.y, r = ob.x + ob.w, b = ob.y + ob.h;
    const dx = p.x - action.start.x, dy = p.y - action.start.y;
    const hasN = handle.includes('n'), hasS = handle.includes('s'), hasW = handle.includes('w'), hasE = handle.includes('e');
    if (hasW) l = Math.min(r - MIN_SIZE, ob.x + dx);
    if (hasE) r = Math.max(l + MIN_SIZE, ob.x + ob.w + dx);
    if (hasN) t = Math.min(b - MIN_SIZE, ob.y + dy);
    if (hasS) b = Math.max(t + MIN_SIZE, ob.y + ob.h + dy);
    CdrCallouts.scaleToBox(sh, orig, ob, { x: l, y: t, w: r - l, h: b - t });
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) action.moved = true;
    return;
  }
  if (orig.type === 'line' || orig.type === 'arrow' || orig.type === 'darrow') {
    let tx = p.x, ty = p.y;
    if (shift) {
      const ax = handle === 'p1' ? orig.x2 : orig.x1;
      const ay = handle === 'p1' ? orig.y2 : orig.y1;
      let ang = Math.atan2(ty - ay, tx - ax);
      ang = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(tx - ax, ty - ay);
      tx = ax + Math.cos(ang) * len; ty = ay + Math.sin(ang) * len;
    } else if (snapOn) { const sp = snapPoint({ x: tx, y: ty }); tx = sp.x; ty = sp.y; }
    if (handle === 'p1') { sh.x1 = tx; sh.y1 = ty; } else { sh.x2 = tx; sh.y2 = ty; }
    return;
  }
  const ob = boxOf(orig);
  let l = ob.x, t = ob.y, r = ob.x + ob.w, b = ob.y + ob.h;
  const dx = p.x - action.start.x, dy = p.y - action.start.y;
  const hasN = handle.includes('n'), hasS = handle.includes('s'), hasW = handle.includes('w'), hasE = handle.includes('e');
  if (hasW) l = Math.min(r - MIN_SIZE, ob.x + dx);
  if (hasE) r = Math.max(l + MIN_SIZE, ob.x + ob.w + dx);
  if (hasN) t = Math.min(b - MIN_SIZE, ob.y + dy);
  if (hasS) b = Math.max(t + MIN_SIZE, ob.y + ob.h + dy);
  const corner = (hasW || hasE) && (hasN || hasS);
  const keepAspect = corner && ((orig.type === 'image' || orig.type === 'chart') ? !shift : shift);
  if (keepAspect && ob.w > 1e-6 && ob.h > 1e-6) {
    const ratio = ob.w / ob.h;
    let w = r - l, h = b - t;
    if (w / Math.max(h, 1e-6) > ratio) w = h * ratio; else h = w / ratio;
    if (hasW) l = r - w; else r = l + w;
    if (hasN) t = b - h; else b = t + h;
  }
  if (snapOn && !corner && snapCfg.grid) {
    const step = snapGridSize();
    if (hasW) l = Math.round(l / step) * step;
    if (hasE) r = Math.round(r / step) * step;
    if (hasN) t = Math.round(t / step) * step;
    if (hasS) b = Math.round(b / step) * step;
    if (r - l < MIN_SIZE) r = l + MIN_SIZE;
    if (b - t < MIN_SIZE) b = t + MIN_SIZE;
  }
  if (orig.type === 'path') {
    const sx = ob.w > 1e-6 ? (r - l) / ob.w : 1, sy = ob.h > 1e-6 ? (b - t) / ob.h : 1;
    sh.points = orig.points.map((pt) => [l + (pt[0] - ob.x) * sx, t + (pt[1] - ob.y) * sy]);
    if (orig.nodes) {
      sh.nodes = orig.nodes.map((n) => ({ ...n, x: l + (n.x - ob.x) * sx, y: t + (n.y - ob.y) * sy,
        in: n.in ? [n.in[0] * sx, n.in[1] * sy] : undefined,
        out: n.out ? [n.out[0] * sx, n.out[1] * sy] : undefined }));
      syncPoints(sh);
    }
  } else if (orig.type === 'ellipse') {
    sh.cx = (l + r) / 2; sh.cy = (t + b) / 2; sh.rx = (r - l) / 2; sh.ry = (b - t) / 2;
  } else if (['rect', 'roundrect', 'diamond', 'triangle', 'image', 'polygon', 'star', 'chart'].includes(orig.type)) {
    // V4.0: resizing a chart only changes w/h; data and rev stay untouched (no re-fetch).
    sh.x = l; sh.y = t; sh.w = r - l; sh.h = b - t;
  }
  if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) action.moved = true;
}
function endPointer(e) {
  if (!action) { hideSizeTip(); return; }
  if (CdrTable.pointerUp(cdrCtx, e)) return;
  if (CdrTools.isSmallAction(action.type)) {
    CdrTools.endSmallTool(cdrCtx, e);
    hideSizeTip();
    return;
  }
  const a = action; action = null;
  hideSizeTip();
  if (a.type === 'pen-handle') {
    // Keep penSession alive for the next anchor; handles stay on the node.
    return;
  }
  if (a.type === 'guide-drag') {
    if (a.guide && !userGuides.includes(a.guide)) userGuides.push(a.guide);
    if (a.moved || a.created) commitHistory(a.before);
    paintRulers(); redraw();
  } else if (a.type === 'guide-move') {
    if (a.moved) commitHistory(a.before);
    paintRulers(); redraw();
  } else if (a.type === 'painter-marquee') {
    const m = marquee;
    marquee = null;
    let targets = [];
    if (m && m.w > 3 && m.h > 3) {
      targets = visibleShapes().filter((sh) => isEditable(sh) && rectsOverlap(boxOf(sh), m));
    } else {
      const hit = topShapeAt(a.start);
      if (hit) targets = [hit];
    }
    if (targets.length) applyCopiedStyle(targets);
    copiedStyle = null;
    setTool('select');
    redraw();
  } else if (a.type === 'draw') {
    if (validShape(a.shape)) {
      normalizeShape(a.shape);
      commitHistory(a.before);
      selection = [a.shape];
    } else {
      const i = shapes.indexOf(a.shape); if (i >= 0) shapes.splice(i, 1);
    }
    redraw();
  } else if (a.type === 'move') {
    if (a.moved) commitHistory(a.before);
    guides = [];
    redraw();
  } else if (a.type === 'resize' || a.type === 'resize-group') {
    if (a.moved) commitHistory(a.before);
    guides = [];
    redraw();
  } else if (a.type === 'rotate' || a.type === 'skew') {
    if (a.moved) commitHistory(a.before);
    redraw(); updatePanels();
  } else if (a.type === 'node-drag') {
    if (a.moved) commitHistory(a.before);
    redraw();
  } else if (a.type === 'marquee') {
    const m = marquee;
    marquee = null;
    if (m && m.w > 3 && m.h > 3) {
      const hits = visibleShapes().filter((sh) => isEditable(sh) && rectsOverlap(boxOf(sh), m));
      const merged = a.base.slice();
      for (const s of hits) {
        const group = selectWithGroup(s);
        for (const g of group) if (!merged.includes(g)) merged.push(g);
      }
      selection = merged;
    } else if (!e.shiftKey) {
      selection = a.base.slice();
    }
    redraw();
  }
}
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  if (editingTableCell) CdrTable.commitCellEdit(false, cdrCtx);
  if (editingText) commitTextEdit(false);
  const p = toLogical(e);
  try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  startPointerAction(e, p);
});
canvas.addEventListener('pointermove', onPointerMove);
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('pointerleave', () => { if (!action) hideSizeTip(); });
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (tool === 'zoom') { setZoom(zoom / 1.25); return; }
  if (tool === 'pan') return;
});
canvas.addEventListener('dblclick', (e) => {
  const p = toLogical(e);
  // V6.0 D8: double-click finishes a polyline.
  if (action && action.type === 'polyline') { CdrTools.finishPolyline(cdrCtx); return; }
  // V5.2 M1: double-click finishes the pen path as an open path.
  if (penSession) { finishPenPath(false); return; }
  if (removeGuideAt(p)) return;
  if (CdrTable.beginCellEdit(cdrCtx, p)) return;
  const hit = [...shapes].reverse().find((s) => (s.type === 'text' || s.type === 'callout') && hitShape(s, p.x, p.y));
  if (hit) {
    selection = [hit];
    if (hit.type === 'callout') CdrCallouts.beginEdit(hit, cdrCtx);
    else startTextEdit(hit, false);
  }
});
stage.addEventListener('wheel', (e) => {
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomAt(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX, e.clientY); }
}, { passive: false });

/* ------------------------------------------------------------------ V3.8 D3 align / distribute */
function alignSelection(kind) {
  const items = editableSelection();
  if (items.length < 2) return;
  const before = snapshot();
  const boxes = items.map(boxOf), u = unionBox(boxes);
  items.forEach((sh, i) => {
    const b = boxes[i];
    let dx = 0, dy = 0;
    if (kind === 'left') dx = u.x - b.x;
    else if (kind === 'hcenter') dx = u.x + u.w / 2 - (b.x + b.w / 2);
    else if (kind === 'right') dx = u.x + u.w - (b.x + b.w);
    else if (kind === 'top') dy = u.y - b.y;
    else if (kind === 'vcenter') dy = u.y + u.h / 2 - (b.y + b.h / 2);
    else if (kind === 'bottom') dy = u.y + u.h - (b.y + b.h);
    setGeom(sh, geomOf(sh), dx, dy);
  });
  commitHistory(before); redraw();
}
function distributeSelection(axis) {
  const items = editableSelection().slice().sort((a, b) =>
    axis === 'h' ? boxOf(a).x - boxOf(b).x : boxOf(a).y - boxOf(b).y);
  if (items.length < 3) return;
  const before = snapshot();
  const boxes = items.map(boxOf);
  const first = boxes[0], last = boxes[boxes.length - 1];
  // Equal distribution means equal gaps between object edges, matching
  // CorelDRAW/Illustrator behavior rather than equal origin coordinates.
  const span = axis === 'h' ? (last.x + last.w - first.x) : (last.y + last.h - first.y);
  const occupied = boxes.reduce((sum, b) => sum + (axis === 'h' ? b.w : b.h), 0);
  const gap = Math.max(0, (span - occupied) / (items.length - 1));
  let cursor = axis === 'h' ? first.x + first.w : first.y + first.h;
  items.forEach((sh, i) => {
    if (i === 0 || i === items.length - 1) return;
    const target = cursor + gap;
    setGeom(sh, geomOf(sh), axis === 'h' ? target - boxes[i].x : 0,
      axis === 'v' ? target - boxes[i].y : 0);
    cursor = target + (axis === 'h' ? boxes[i].w : boxes[i].h);
  });
  commitHistory(before); redraw();
}

function alignToPage(kind) {
  const items = editableSelection();
  if (!items.length) return;
  const before = snapshot();
  const u = unionBox(items.map(boxOf));
  let dx = 0, dy = 0;
  if (kind === 'left') dx = -u.x;
  else if (kind === 'hcenter') dx = (W - u.w) / 2 - u.x;
  else if (kind === 'right') dx = W - u.w - u.x;
  else if (kind === 'top') dy = -u.y;
  else if (kind === 'vcenter') dy = (H - u.h) / 2 - u.y;
  else if (kind === 'bottom') dy = H - u.h - u.y;
  items.forEach((sh) => setGeom(sh, geomOf(sh), dx, dy));
  commitHistory(before); redraw(); updatePanels();
}

/* ------------------------------------------------------------------ V3.8 D4 group / ungroup */
function groupSelection() {
  const items = editableSelection();
  if (items.length < 2) return false;
  if (items.some((s) => s.groupId)) { flash(t('draw.group_nested'), true); return false; }
  const before = snapshot();
  const gid = freshGroupId();
  items.forEach((s) => { s.groupId = gid; });
  commitHistory(before); redraw();
  flash(t('draw.group_done', { n: items.length }));
  return true;
}
function ungroupSelection() {
  const items = shapes.filter((s) => s.groupId && selection.includes(s));
  if (!items.length) return false;
  const before = snapshot();
  items.forEach((s) => { delete s.groupId; });
  commitHistory(before); redraw();
  flash(t('draw.ungroup_done'));
  return true;
}

/* ------------------------------------------------------------------ V3.8 D5 layers */
function layerCount(id) { return shapes.filter((s) => (s.layerId || 'l1') === id).length; }
function addLayer() {
  const before = snapshot();
  let i = layers.length + 1;
  let id = 'l' + i;
  while (layers.some((l) => l.id === id)) { i++; id = 'l' + i; }
  layers.push({ id, name: 'draw.layer_name', idx: i, visible: true, locked: false });
  activeLayer = id;
  commitHistory(before); redraw(); updatePanels();
  flash(t('draw.layer_new') + ': ' + id);
}
function layerName(l) { return l.name === 'draw.layer_name' ? t('draw.layer_name', { n: l.idx || 1 }) : t(l.name); }
function renameLayer(id) {
  const l = layers.find((x) => x.id === id);
  if (!l) return;
  const name = window.prompt(t('draw.layer_rename'), layerName(l));
  if (name === null || !name.trim()) return;
  const before = snapshot();
  l.name = name.trim();
  commitHistory(before); updatePanels();
}
function toggleLayerVisible(id) {
  const l = layers.find((x) => x.id === id);
  if (!l) return;
  const before = snapshot();
  l.visible = !l.visible;
  commitHistory(before); redraw(); updatePanels();
}
function toggleLayerLock(id) {
  const l = layers.find((x) => x.id === id);
  if (!l) return;
  const before = snapshot();
  l.locked = !l.locked;
  commitHistory(before); redraw(); updatePanels();
}
function moveLayer(id, dir) {
  const i = layers.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= layers.length) return;
  const before = snapshot();
  const tmp = layers[i]; layers[i] = layers[j]; layers[j] = tmp;
  commitHistory(before); redraw(); updatePanels();
}
function deleteLayer(id) {
  if (layers.length <= 1) return;
  const l = layers.find((x) => x.id === id);
  if (!l) return;
  if (!window.confirm(t('draw.layer_confirm', { name: layerName(l) }))) return;
  const before = snapshot();
  layers = layers.filter((x) => x.id !== id);
  shapes = shapes.filter((s) => (s.layerId || 'l1') !== id);
  if (activeLayer === id) activeLayer = layers[0].id;
  selection = [];
  commitHistory(before); redraw(); updatePanels();
}

/* ------------------------------------------------------------------ V3.8 D6 node operations */
function setNodeSmooth(smooth) {
  if (!nodeMode || !nodeMode.shape) return;
  const sh = nodeMode.shape, ns = sh.nodes || [];
  const n = ns[nodeMode.index];
  if (!n) return;
  const mode = smooth === true ? 'smooth' : smooth === false ? 'cusp' : (smooth || 'smooth');
  const before = snapshot();
  if (mode === 'cusp' || mode === 'corner') {
    delete n.in; delete n.out;
    n.type = 'cusp';
  } else {
    Object.assign(n, smoothHandles(ns, nodeMode.index));
    if (mode === 'symmetric') {
      const out = n.out || [0, 0];
      n.in = [-out[0], -out[1]];
    }
    n.type = mode;
  }
  syncPoints(sh);
  commitHistory(before); redraw(); updatePanels();
}
function insertNode() {
  if (!nodeMode || !nodeMode.shape) return;
  const sh = nodeMode.shape, ns = sh.nodes || [];
  if (!ns.length) return;
  const i = clamp(Number(nodeMode.index) || 0, 0, ns.length - 1);
  const a = ns[i], b = ns[(i + 1) % ns.length];
  if (a === b) return;
  const before = snapshot();
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, type: 'cusp' };
  ns.splice(i + 1, 0, mid);
  nodeMode.index = i + 1;
  syncPoints(sh);
  commitHistory(before); redraw(); updatePanels();
}
function reversePath() {
  if (!nodeMode || !nodeMode.shape) return;
  const sh = nodeMode.shape;
  const before = snapshot();
  if (Array.isArray(sh.nodes)) {
    sh.nodes.reverse();
    for (const n of sh.nodes) {
      if (n.in || n.out) { const tmp = n.in; n.in = n.out; n.out = tmp; }
    }
    syncPoints(sh);
  } else if (Array.isArray(sh.points)) {
    sh.points.reverse();
  }
  commitHistory(before); redraw(); updatePanels();
}
function closePath() {
  const items = editableSelection();
  if (!items.length) return;
  const before = snapshot();
  for (const sh of items) {
    if (sh.type === 'path' || sh.type === 'line' || sh.type === 'arrow' || sh.type === 'darrow') {
      sh.closed = true;
      ensureNodes(sh);
      syncPoints(sh);
    }
  }
  commitHistory(before); redraw(); updatePanels();
}
function deleteNode() {
  if (!nodeMode || !nodeMode.shape) return;
  const sh = nodeMode.shape, ns = sh.nodes || [];
  if (ns.length <= 2) { flash(t('draw.node_min'), true); return; }
  const before = snapshot();
  ns.splice(nodeMode.index, 1);
  nodeMode.index = Math.min(nodeMode.index, ns.length - 1);
  syncPoints(sh);
  commitHistory(before); redraw(); updatePanels();
}

/* ------------------------------------------------------------------ V3.8 panel enablement */
function updatePanels() {
  const items = editableSelection();
  const hasSel = items.length > 0;
  const oneShape = items.length === 1 ? items[0] : null;
  const paramSh = oneShape && (oneShape.type === 'polygon' || oneShape.type === 'star') ? oneShape : null;
  const nIn = qs('#shape-n'), innerIn = qs('#shape-inner');
  if (nIn) { nIn.disabled = !paramSh; if (paramSh) nIn.value = String(paramSh.n || 6); }
  if (innerIn) { innerIn.disabled = !(paramSh && paramSh.type === 'star'); if (paramSh) innerIn.value = String(paramSh.inner ?? 0.45); }
  const trRot = qs('#tr-rotate'), trSx = qs('#tr-skewx'), trSy = qs('#tr-skewy');
  for (const inp of [trRot, trSx, trSy]) if (inp) inp.disabled = !hasSel;
  if (trRot && oneShape) trRot.value = String(Number(oneShape.rotate) || 0);
  if (trSx && oneShape) trSx.value = String(Number(oneShape.skewX) || 0);
  if (trSy && oneShape) trSy.value = String(Number(oneShape.skewY) || 0);
  document.querySelectorAll('.tr-step').forEach((b) => { b.disabled = !hasSel; });
  document.querySelectorAll('.align-btn').forEach((b) => { b.disabled = items.length < 2; });
  document.querySelectorAll('.dist-btn').forEach((b) => { b.disabled = items.length < 3; });
  document.querySelectorAll('.page-align-btn').forEach((b) => { b.disabled = !hasSel; });
  const gb = qs('#btn-group'), ub = qs('#btn-ungroup');
  if (gb) gb.disabled = items.length < 2;
  if (ub) ub.disabled = !items.some((s) => s.groupId);
  const pb = oneShape ? boxOf(oneShape) : null;
  const propText = (v) => pb ? String(Math.round(Number(v) || 0)) : '';
  const propType = qs('#draw-prop-type');
  if (propType) propType.textContent = oneShape ? t(typeKey(oneShape)) : (items.length > 1 ? '多对象' : '—');
  const px = qs('#draw-prop-x'), py = qs('#draw-prop-y'), pw = qs('#draw-prop-w'), ph = qs('#draw-prop-h'), pr = qs('#draw-prop-rotate'), pc = qs('#draw-prop-count');
  for (const inp of [px, py, pw, ph, pr]) if (inp) inp.disabled = !hasSel;
  if (px) px.value = propText(pb && pb.x);
  if (py) py.value = propText(pb && pb.y);
  if (pw) pw.value = propText(pb && pb.w);
  if (ph) ph.value = propText(pb && pb.h);
  if (pr) pr.value = oneShape ? String(Number(oneShape.rotate) || 0) : '';
  if (pc) pc.textContent = String(selection.length);
  const nc = qs('#btn-node-corner'), ns = qs('#btn-node-smooth');
  if (nc) nc.disabled = !nodeMode;
  if (ns) ns.disabled = !nodeMode;
  syncEffectInputs(oneShape);
  syncChartPanels();
  syncPropertyBar();
  renderLayerList();
  renderObjectManager();
  renderHistory();
  renderFilterChain();
  const boolContext = editableSelection().length < 2 || editableSelection().some((s) => s.type === 'powerclip');
  document.querySelectorAll('.v50-bool-btn').forEach((b) => { b.disabled = boolContext; });
  if (cdrCtx) { CdrStyles.syncPanels(cdrCtx); CdrEffects.syncPanels(cdrCtx); CdrTableStyles.syncPanels(cdrCtx); }
}

// CorelDRAW-style precise placement from the property bar. X/Y move the
// current selection; W/H resize a single object where its geometry supports
// direct sizing. Every change is undoable.
function applyPropertyField(key, value) {
  const items = editableSelection();
  const n = Number(value);
  if (!items.length || !Number.isFinite(n)) return;
  const before = snapshot();
  if (key === 'x' || key === 'y') {
    const u = unionBox(items.map(boxOf));
    const delta = key === 'x' ? n - u.x : n - u.y;
    items.forEach((sh) => setGeom(sh, geomOf(sh), key === 'x' ? delta : 0, key === 'y' ? delta : 0));
  } else if (key === 'rotate' && items.length === 1) {
    items[0].rotate = clamp(n, -360, 360);
  } else if (items.length === 1) {
    const sh = items[0], g = geomOf(sh), b = boxOf(sh);
    if (key === 'w' && b.w > 0) {
      if (sh.type === 'ellipse') sh.rx = Math.max(1, n / 2);
      else if (Object.hasOwn(g, 'w')) sh.w = Math.max(1, n);
      const lock = qs('#draw-prop-lock');
      if (lock && lock.checked && b.w > 0 && b.h > 0 && sh.type !== 'ellipse' && Object.hasOwn(g, 'h')) sh.h = Math.max(1, n * b.h / b.w);
      if (sh.type === 'powerclip') CdrPowerClip.transform(sh, b, boxOf(sh));
    } else if (key === 'h' && b.h > 0) {
      if (sh.type === 'ellipse') sh.ry = Math.max(1, n / 2);
      else if (Object.hasOwn(g, 'h')) sh.h = Math.max(1, n);
      const lock = qs('#draw-prop-lock');
      if (lock && lock.checked && b.w > 0 && b.h > 0 && sh.type !== 'ellipse' && Object.hasOwn(g, 'w')) sh.w = Math.max(1, n * b.w / b.h);
      if (sh.type === 'powerclip') CdrPowerClip.transform(sh, b, boxOf(sh));
    }
    normalizeShape(sh);
  }
  if (before !== snapshot()) { commitHistory(before); redraw(); updatePanels(); }
}
function renderLayerList() {
  const host = qs('#layer-list');
  if (!host) return;
  clear(host);
  for (const l of layers.slice().reverse()) {
    const row = h('div', { class: `layer-row ${l.id === activeLayer ? 'is-active' : ''}`, onclick: () => { activeLayer = l.id; updatePanels(); } },
      h('span', { class: `layer-row__ic ${l.visible ? '' : 'is-off'}`, title: t('draw.layer_show') }, l.visible ? '◉' : '○'),
      h('span', { class: `layer-row__ic ${l.locked ? '' : 'is-off'}`, title: t('draw.layer_lock') }, l.locked ? '🔒' : '🔓'),
      h('span', { class: 'layer-row__name' }, l.name === 'draw.layer_name' ? t('draw.layer_name', { n: l.idx || 1 }) : t(l.name)),
      h('span', { class: 'layer-row__badge' }, String(layerCount(l.id))));
    host.appendChild(row);
  }
}

/* ------------------------------------------------------------------ V5.2 M2 Object Manager docker */
function objDisplayName(sh) {
  if (sh.name) return String(sh.name);
  if (sh.type === 'text' && sh.text) return String(sh.text).slice(0, 24);
  const label = t(typeKey(sh));
  return (label && !label.startsWith('draw.')) ? label : (sh.type || '对象');
}
function objectManagerGroups() {
  const out = layers.slice().reverse().map((l) => ({ id: l.id, name: layerName(l) }));
  const known = new Set(out.map((g) => g.id));
  for (const sh of shapes) {
    const id = sh.layerId || 'l1';
    if (!known.has(id)) { known.add(id); out.push({ id, name: id }); }
  }
  return out;
}
function objectManagerRows() {
  const out = [];
  for (const l of objectManagerGroups()) {
    for (let i = shapes.length - 1; i >= 0; i--) {
      const sh = shapes[i];
      if ((sh.layerId || 'l1') !== l.id) continue;
      out.push({ name: objDisplayName(sh), type: sh.type, layerId: sh.layerId || 'l1',
        visible: sh.visible !== false, locked: sh.locked === true, index: i });
    }
  }
  return out;
}
function toggleObjectVisible(sh) {
  const before = snapshot();
  sh.visible = sh.visible === false;
  if (sh.visible === false) selection = selection.filter((x) => x !== sh);
  commitHistory(before); redraw(); updatePanels();
}
function toggleObjectLocked(sh) {
  const before = snapshot();
  sh.locked = sh.locked === true ? false : true;
  if (sh.locked) selection = selection.filter((x) => x !== sh);
  commitHistory(before); redraw(); updatePanels();
}
function renameObject(sh, name) {
  const val = String(name || '').trim();
  if (!val || val === sh.name) return;
  const before = snapshot();
  sh.name = val;
  commitHistory(before); redraw(); updatePanels();
}
function moveObjectZ(sh, dir) {
  const i = shapes.indexOf(sh), j = i + dir;
  if (i < 0 || j < 0 || j >= shapes.length) return;
  const before = snapshot();
  const [item] = shapes.splice(i, 1);
  shapes.splice(j, 0, item);
  commitHistory(before); redraw(); updatePanels();
}
function objectManagerDrop(fromIdx, targetIdx, targetLayerId) {
  if (fromIdx < 0 || fromIdx >= shapes.length) return;
  const before = snapshot();
  const [sh] = shapes.splice(fromIdx, 1);
  const dest = targetIdx > fromIdx ? targetIdx - 1 : targetIdx;
  if (targetLayerId) sh.layerId = targetLayerId;
  shapes.splice(clamp(dest, 0, shapes.length), 0, sh);
  commitHistory(before); redraw(); updatePanels();
}
function beginObjectRename(sh, nameEl) {
  if (renamingShape) return;
  renamingShape = sh;
  const inp = h('input', { class: 'om-rename', type: 'text', value: sh.name || objDisplayName(sh) });
  nameEl.textContent = ''; nameEl.appendChild(inp);
  inp.focus(); inp.select();
  let done = false;
  const commit = (save) => {
    if (done) return; done = true;
    renamingShape = null;
    if (save) renameObject(sh, inp.value);
    objMgrSig = '';
    renderObjectManager(); updatePanels();
  };
  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); commit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
  });
  inp.addEventListener('blur', () => commit(true), { once: true });
}
function renderObjectManager() {
  const host = qs('#v52-objmgr');
  if (!host || renamingShape) return;
  const sig = JSON.stringify([
    layers.map((l) => [l.id, l.name, l.visible, l.locked]),
    shapes.map((s, i) => [i, s.type, s.layerId || 'l1', s.name || '', s.visible !== false, s.locked === true, s.text ? String(s.text).slice(0, 20) : '']),
    selection.map((s) => shapes.indexOf(s)),
  ]);
  if (sig !== objMgrSig) {
  objMgrSig = sig;
  clear(host);
  for (const l of objectManagerGroups()) {
    const members = [];
    for (let i = shapes.length - 1; i >= 0; i--) if ((shapes[i].layerId || 'l1') === l.id) members.push(i);
    host.appendChild(h('div', { class: 'om-layer' },
      h('span', {}, layerName(l)), h('span', { class: 'om-layer__badge' }, String(members.length))));
    for (const idx of members) {
      const sh = shapes[idx];
      const selected = selection.includes(sh);
      const row = h('div', {
        class: `om-row ${selected ? 'is-selected' : ''} ${sh.visible === false ? 'is-hidden' : ''} ${sh.locked === true ? 'is-locked' : ''}`,
        draggable: 'true', dataset: { omIndex: String(idx), omLayer: l.id }, title: `${objDisplayName(sh)} (#${idx + 1})`,
      });
      const eye = h('button', { class: 'om-ic', type: 'button', title: sh.visible === false ? '显示' : '隐藏',
        onclick: (e) => { e.stopPropagation(); toggleObjectVisible(sh); } }, sh.visible === false ? '◌' : '👁');
      const lock = h('button', { class: 'om-ic', type: 'button', title: sh.locked === true ? '解锁' : '锁定',
        onclick: (e) => { e.stopPropagation(); toggleObjectLocked(sh); } }, sh.locked === true ? '🔒' : '🔓');
      const glyph = h('span', { class: 'om-glyph' }, TOOL_GLYPHS[sh.type] || '•');
      const nameEl = h('span', { class: 'om-name' }, objDisplayName(sh));
      nameEl.addEventListener('dblclick', (e) => { e.stopPropagation(); beginObjectRename(sh, nameEl); });
      const badge = h('span', { class: 'om-z' }, String(shapes.length - idx));
      row.append(eye, lock, glyph, nameEl, badge);
      row.addEventListener('click', (e) => {
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          if (selection.includes(sh)) selection = selection.filter((x) => x !== sh);
          else selection = selection.concat([sh]);
        } else selection = [sh];
        redraw(); updatePanels();
      });
      row.addEventListener('dragstart', (e) => {
        omDrag = { index: idx, shape: sh };
        if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/v52-objmgr', String(idx)); }
      });
      row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('is-drop'); });
      row.addEventListener('dragleave', () => row.classList.remove('is-drop'));
      row.addEventListener('drop', (e) => {
        e.preventDefault(); row.classList.remove('is-drop');
        if (!omDrag) return;
        const from = shapes.indexOf(omDrag.shape); omDrag = null;
        if (from < 0 || from === idx) return;
        objectManagerDrop(from, idx, l.id);
      });
      host.appendChild(row);
    }
  }
  if (!shapes.length) host.appendChild(h('div', { class: 'om-empty' }, '无对象'));
  }
  CdrObjMgr.applyOmFilter(cdrCtx);
}

function setParam(key, value) {
  const sh = nodeMode ? null : primary();
  if (!sh || !['polygon', 'star'].includes(sh.type)) return;
  const before = snapshot();
  if (key === 'n') sh.n = clamp(Math.round(Number(value) || 6), 3, 24);
  else if (key === 'inner') sh.inner = clamp(Number(value) || 0.45, 0.10, 0.95);
  commitHistory(before); redraw(); updatePanels();
}
function applyTransformField(key, value) {
  const items = editableSelection();
  if (!items.length) return;
  const limits = { rotate: [-360, 360], skewX: [-45, 45], skewY: [-45, 45] };
  const [lo, hi] = limits[key] || [-360, 360];
  const v = clamp(Number(value) || 0, lo, hi);
  applyTransform((sh) => { sh[key] = v; });
  updatePanels();
}

/* ------------------------------------------------------------------ image insert */
async function insertImage(path = null) {
  if (editingText) commitTextEdit(false);
  try {
    const r = await call('draw_pick_image', { path });
    const im = new Image();
    const loaded = new Promise((res) => { im.addEventListener('load', () => res(true), { once: true }); im.addEventListener('error', () => res(false), { once: true }); setTimeout(() => res(im.complete && im.naturalWidth > 0), 5000); });
    im.src = r.data_url;
    const ok = await loaded;
    if (!ok || !im.naturalWidth) { flash(t('draw.img_failed'), true); return; }
    imageCache.set(r.data_url, im);
    const maxW = 760, maxH = 560;
    const sc = Math.min(1, maxW / im.naturalWidth, maxH / im.naturalHeight);
    const w = Math.round(im.naturalWidth * sc), h = Math.round(im.naturalHeight * sc);
    const before = snapshot();
    const sh = { type: 'image', x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h, src: r.data_url, name: r.name || 'image', opacity: style.opacity / 100 };
    shapes.push(sh);
    selection = [sh];
    commitHistory(before);
    redraw();
    flash(t('draw.img_inserted', { name: r.name || 'image' }));
  } catch (e) {
    if (e && (e.code === 'E_CANCELLED' || /cancel/i.test(String(e.message || '')))) return;
    flash((e && e.message) || String(e), true);
  }
}

/* ------------------------------------------------------------------ project save / load */
function projectJson() {
  // nodes are the source of truth; points is the derived compatibility value.
  for (const sh of shapes) if (sh.type === 'path' && sh.nodes) syncPoints(sh);
  syncPageFromState();
  const cur = pages[activePage] || {};
  return JSON.stringify({
    format: 'shutong-draw', version: SDRAW_VERSION, width: W, height: H,
    background: PAPER_BG, unit: doc.unit,
    // V5.4 M3: `snap` is now the snapCfg object (carries `enabled` = snapOn for V3–V5.3 readers).
    grid: gridOn, snap: snapCfgJson(), activePage, pages,
    showRulers,
    // V5.4 M1/M2: optional document presets; older files simply omit them.
    exportPreset: exportPresetOf(), palette: customPalette.slice(),
    // V6.2 D1 optional document style libraries (old readers ignore unknown keys).
    objectStyles: JSON.parse(JSON.stringify(objectStyles)),
    colorStyles: JSON.parse(JSON.stringify(colorStyles)),
    // V4.x compatibility mirror: top-level shapes/layers/userGuides = pages[activePage]
    userGuides: JSON.parse(JSON.stringify(cur.userGuides || userGuides)),
    shapes: JSON.parse(JSON.stringify(cur.shapes || shapes)),
    layers: JSON.parse(JSON.stringify(cur.layers || layers)),
  }, null, 1);
}
async function saveProject() {
  if (editingTableCell) CdrTable.commitCellEdit(false, cdrCtx);
  if (editingText) commitTextEdit(false);
  try {
    const r = await call('save_draw_project', { path: null, content: projectJson() });
    const dirty = qs('#cdr-dirty'); if (dirty) dirty.hidden = true;
    flash(t('draw.saved', { path: r.path }));
  } catch (e) { flash((e && e.message) || String(e), true); }
}
async function openProject() {
  if (editingTableCell) CdrTable.commitCellEdit(false, cdrCtx);
  if (editingText) commitTextEdit(false);
  try {
    const r = await call('open_draw_project', { path: null });
    let d;
    try { d = JSON.parse(r.content); } catch { throw new Error(t('draw.invalid')); }
    if (!d || (!Array.isArray(d.shapes) && !Array.isArray(d.pages))) throw new Error(t('draw.invalid'));
    const before = snapshot();
    if (Number(d.version) >= 3 && Array.isArray(d.pages) && d.pages.length) {
      // V5.0 v3: pages[] is the source of truth (top-level mirror also present for V4.x).
      pages = d.pages.map((p, i) => ({
        id: p.id || 'p' + (pageSeq++), name: p.name || `页面 ${i + 1}`,
        width: Number(p.width) || Number(d.width) || DEFAULT_W,
        height: Number(p.height) || Number(d.height) || DEFAULT_H,
        background: p.background === 'none' ? 'none' : (/^#[0-9a-f]{6}$/i.test(String(p.background || '')) ? p.background : (d.background || '#ffffff')),
        bgGrad: CdrPageBg.normalizeBgGrad(p.bgGrad) || undefined,
        shapes: Array.isArray(p.shapes) ? p.shapes : [],
        layers: Array.isArray(p.layers) && p.layers.length ? p.layers : defaultLayers(),
        activeLayer: p.activeLayer || 'l1', nextGroup: Number(p.nextGroup) || 1,
        userGuides: Array.isArray(p.userGuides) ? p.userGuides.map((g) => ({ ...g })) : [],
        showRulers: p.showRulers !== false,
      }));
      activePage = clamp(Number(d.activePage) || 0, 0, pages.length - 1);
    } else {
      // V2 / legacy: upgrade to a single-page v3 document.
      const p = makePage('页面 1');
      Object.assign(p, {
        width: Number(d.width) || DEFAULT_W, height: Number(d.height) || DEFAULT_H,
        background: d.background === 'none' ? 'none' : (/^#[0-9a-f]{6}$/i.test(String(d.background || '')) ? d.background : '#ffffff'),
        shapes: Array.isArray(d.shapes) ? d.shapes : [],
        layers: Array.isArray(d.layers) && d.layers.length ? d.layers : defaultLayers(),
        activeLayer: d.activeLayer || 'l1', nextGroup: Number(d.nextGroup) || 1,
        userGuides: Array.isArray(d.userGuides) ? d.userGuides.map((g) => ({ ...g })) : [],
        showRulers: d.showRulers !== false,
      });
      pages = [p]; activePage = 0;
    }
    doc.unit = UNIT_TO_PX[d.unit] ? d.unit : 'px';
    gridOn = d.grid !== false;
    // V5.4 M3: `snap` is the snapCfg object in new files and a plain boolean in V3–V5.3 files.
    if (d.snap && typeof d.snap === 'object') snapOn = d.snap.enabled !== false;
    else snapOn = d.snap !== false;
    qs('#grid-toggle').checked = gridOn;
    qs('#snap-toggle').checked = snapOn;
    // V5.4 M1/M2/M3: restore optional per-document presets (old files keep current defaults).
    restoreSnapSettings(d.snap);
    restoreExportPreset(d.exportPreset);
    restorePalette(d.palette);
    // V6.2 D1: optional style libraries; old .sdraw files keep current defaults.
    objectStyles = CdrStyles.normalizeObjectStyles(d.objectStyles);
    colorStyles = CdrStyles.normalizeColorStyles(d.colorStyles);
    for (const pg of pages) {
      for (const sh of pg.shapes) {
        if (!sh.width && sh.type !== 'text' && sh.type !== 'image') sh.width = 2;
        if (sh.type === 'path' && !sh.nodes) ensureNodes(sh);
        if (!sh.layerId) sh.layerId = pg.layers[0].id;
      }
    }
    penSession = null;
    loadPage(activePage);
    commitHistory(before);
    const dirty = qs('#cdr-dirty'); if (dirty) dirty.hidden = true;
    flash(t('draw.opened', { path: r.path }));
  } catch (e) { flash((e && e.message) || String(e), true); }
}

/* ------------------------------------------------------------------ export */
/** V5.4 M1: effective export settings incl. derived DPI (96 × scale) and export scope. */
function exportSettings() {
  const scaleEl = qs('#export-scale');
  const scale = clamp(Math.round(Number(scaleEl && scaleEl.value) || 2), 1, 4);
  const scopeEl = qs('#export-scope');
  const scopeRaw = scopeEl ? scopeEl.value : 'page';
  const scope = ['page', 'selection', 'all'].includes(scopeRaw) ? scopeRaw : 'page';
  const gridEl = qs('#export-grid'), transEl = qs('#export-transparent');
  return {
    scale,
    dpi: Math.round(96 * scale),
    scope,
    grid: gridEl ? gridEl.checked : false,
    transparent: transEl ? transEl.checked : false,
  };
}
/** V5.4 M1: persistable subset of the export preset. */
function exportPresetOf() {
  const e = exportSettings();
  return { scale: e.scale, grid: e.grid, transparent: e.transparent };
}
/** V5.4 M1: echo `96 × scale DPI` into the export panel. */
function syncExportDpi() {
  const el = qs('#export-dpi');
  if (!el) return null;
  const s = exportSettings();
  el.textContent = `${s.dpi} DPI`;
  el.dataset.dpi = String(s.dpi);
  el.dataset.scale = String(s.scale);
  return s.dpi;
}
/** V5.4 M1: apply a saved/exported preset to the export panel; returns the effective settings. */
function setExportPreset(preset = {}) {
  const p = preset && typeof preset === 'object' ? preset : {};
  const selS = qs('#export-scale'), eg = qs('#export-grid'), et = qs('#export-transparent'), es = qs('#export-scope');
  if (p.scale !== undefined && selS) selS.value = String(clamp(Math.round(Number(p.scale) || 2), 1, 4));
  if (p.grid !== undefined && eg) eg.checked = !!p.grid;
  if (p.transparent !== undefined && et) et.checked = !!p.transparent;
  if (p.scope !== undefined && es && ['page', 'selection', 'all'].includes(p.scope)) es.value = p.scope;
  syncExportDpi();
  return exportSettings();
}
function restoreExportPreset(src) {
  if (!src || typeof src !== 'object') return false;
  setExportPreset(src);
  return true;
}
/**
 * V5.4 M1: tight region around the editable selection, expanded by `max stroke width + 4`
 * and clamped to the page bounds. Returns null when nothing editable is selected.
 */
function selectionExportRegion() {
  const items = editableSelection();
  if (!items.length) return null;
  const box = unionBox(items.map((s) => boxOf(s)));
  let maxStroke = 0;
  for (const s of items) { const w = Number(s.width); if (Number.isFinite(w)) maxStroke = Math.max(maxStroke, w); }
  const pad = maxStroke + 4;
  const x0 = clamp(Math.floor(box.x - pad), 0, W);
  const y0 = clamp(Math.floor(box.y - pad), 0, H);
  const x1 = clamp(Math.ceil(box.x + box.w + pad), 0, W);
  const y1 = clamp(Math.ceil(box.y + box.h + pad), 0, H);
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
/** V5.4 M1: QA helper — region that would be exported for a scope ('page' | 'selection' | 'all'). */
function exportRegionFor(scope = null) {
  const sc = scope === null || scope === undefined ? exportSettings().scope : scope;
  if (sc === 'selection') return selectionExportRegion();
  return { x: 0, y: 0, w: W, h: H };
}
function renderOffscreen(scale, grid, transparent) {
  const c = document.createElement('canvas');
  c.width = W * scale; c.height = H * scale;
  const x = c.getContext('2d');
  x.setTransform(scale, 0, 0, scale, 0, 0);
  drawScene(x, { grid, transparent, selection: [], showHandles: false, forExport: true });
  return c;
}
/** V5.4 M1: render only `region` (page-space rect) at `scale`; content stays in page coordinates. */
function renderOffscreenRegion(scale, grid, transparent, region) {
  const r = region && Number.isFinite(Number(region.w)) && Number.isFinite(Number(region.h))
    ? { x: Number(region.x) || 0, y: Number(region.y) || 0, w: Math.max(1, Number(region.w)), h: Math.max(1, Number(region.h)) }
    : { x: 0, y: 0, w: W, h: H };
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(r.w * scale));
  c.height = Math.max(1, Math.round(r.h * scale));
  const x = c.getContext('2d');
  x.setTransform(scale, 0, 0, scale, -r.x * scale, -r.y * scale);
  drawScene(x, { grid, transparent, selection: [], showHandles: false, forExport: true });
  return c;
}
function svgEscape(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function svgDash(kind) { return kind === 'dashed' ? ' stroke-dasharray="12 7"' : kind === 'dotted' ? ' stroke-dasharray="2 6"' : ''; }
/**
 * V3.9–V5.4 SVG export. V5.4 M1: optional `region = {x,y,w,h}` (page coordinates) crops the
 * document via viewBox while every shape keeps its page-space coordinates. Accepts the region
 * either as the 3rd or the 4th argument so `buildSvg(grid, transparent)` stays unchanged.
 */
function buildSvg(grid, transparent, arg3 = null, arg4 = null) {
  let region = null;
  for (const a of [arg4, arg3]) {
    if (a && typeof a === 'object' && Number.isFinite(Number(a.w)) && Number.isFinite(Number(a.h)) && Number(a.w) > 0 && Number(a.h) > 0) { region = a; break; }
  }
  const parts = [];
  const defs = [];
  const token = ++svgDefToken;
  if (!transparent) {
    if (sceneBgGrad) parts.push(CdrPageBg.svgPageBackground(sceneBgGrad, W, H, defs));
    else if (PAPER_BG !== 'none') parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${PAPER_BG}"/>`);
  }
  if (grid) {
    parts.push('<g stroke-width="1">');
    for (let x = 0; x <= W; x += GRID_MINOR) parts.push(`<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${x % GRID_MAJOR === 0 ? '#dbe3ee' : '#eef2f7'}"/>`);
    for (let y = 0; y <= H; y += GRID_MINOR) parts.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${y % GRID_MAJOR === 0 ? '#dbe3ee' : '#eef2f7'}"/>`);
    parts.push('</g>');
  }
  const f = (v) => Number(v).toFixed(2);
  // V6.4 D2: single-shape emitter so PowerClip children reuse the exact same SVG pipeline.
  const emitShape = (sh, index) => {
    const out = [];
    const op = sh.opacity === undefined ? 1 : clamp(Number(sh.opacity), 0.05, 1);
    const sw = Math.max(0.5, Number(sh.width) || 1);
    const resolvedStroke = cdrCtx && cdrCtx.resolveColor ? cdrCtx.resolveColor(sh, 'stroke') : sh.stroke;
    const resolvedFill = cdrCtx && cdrCtx.resolveColor ? cdrCtx.resolveColor(sh, 'fill') : sh.fill;
    const st = resolvedStroke === 'none' || resolvedStroke === '' ? 'none' : (resolvedStroke || '#0f172a');
    const patternActive = resolvedFill === 'pattern' && canFillShape(sh) && !!sh.pattern;
    const fill = patternActive ? 'none' : (resolvedFill && resolvedFill !== 'none' ? resolvedFill : 'none');
    const dash = svgDash(sh.dash);
    const sattr = strokeAttrs(sh);
    const opAttr = op < 0.999 ? ` opacity="${f(op)}"` : '';
    const tf = transformAttr(sh);
    // V5.0 M1 (front check): filtered objects bypass all standard branches & defs assembly.
    if (isFilterSupported() && Array.isArray(sh.filterChain) && sh.filterChain.length) {
      const b = geomBox(sh);
      const fimg = filteredShapeImageFor(sh);
      if (fimg) {
        parts.push(`<image x="${f(b.x - fimg.pad)}" y="${f(b.y - fimg.pad)}" width="${f(b.w + 2 * fimg.pad)}" height="${f(b.h + 2 * fimg.pad)}" href="${fimg.url}" preserveAspectRatio="none"${opAttr}${tf}/>`);
        return;
      }
    }
    if (sh.type === 'textOnPath') {
      const b = geomBox(sh);
      const img = textOnPathImageFor(sh);
      if (img) {
        parts.push(`<image x="${f(b.x - img.pad)}" y="${f(b.y - img.pad)}" width="${f(b.w + 2 * img.pad)}" height="${f(b.h + 2 * img.pad)}" href="${img.url}" preserveAspectRatio="none"${opAttr}${tf}/>`);
        return;
      }
    }
    // V6.1 D1: table SVG uses the same tableLayout()/cellPaintSpec() as Canvas.
    if (sh.type === 'table') {
      let tfilter = '';
      const tshd = shadowOf(sh);
      if (tshd) {
        const tsid = svgDefId('s', index, token);
        defs.push(`<filter id="${tsid}" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="${f(tshd.offsetX)}" dy="${f(tshd.offsetY)}" stdDeviation="${f(tshd.stdDeviation)}" flood-color="${tshd.color}" flood-opacity="${f(tshd.opacity)}"/></filter>`);
        tfilter = ` filter="url(#${tsid})"`;
      }
      parts.push(CdrTable.renderSvg(sh, cdrCtx, { opAttr, tf, filterAttr: tfilter }));
      return;
    }
    // DR2 / V4.2 V2: linear & radial gradients share gradientStops()/geometry with Canvas.
    const rg = radialGradientGeom(sh);
    const gp = rg ? null : gradientEndpoints(sh);
    let fillAttr = fill;
    if (rg || gp) {
      const stopsXml = gradientStops(sh).map((s) => `<stop offset="${(s.offset * 100).toFixed(1)}%" stop-color="${svgEscape(s.color)}"/>`).join('');
      if (rg) {
        const gid = svgDefId('rg', index, token);
        defs.push(`<radialGradient id="${gid}" gradientUnits="userSpaceOnUse" cx="${f(rg.cx)}" cy="${f(rg.cy)}" r="${f(rg.r)}" fx="${f(rg.fx)}" fy="${f(rg.fy)}">${stopsXml}</radialGradient>`);
        fillAttr = `url(#${gid})`;
      } else {
        const gid = svgDefId('g', index, token);
        defs.push(`<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${f(gp.x0)}" y1="${f(gp.y0)}" x2="${f(gp.x1)}" y2="${f(gp.y1)}">${stopsXml}</linearGradient>`);
        fillAttr = `url(#${gid})`;
      }
    } else if (patternActive) {
      // V5.3 M1: pattern takes precedence over plain fill, below gradient.
      const pid = svgDefId('p', index, token);
      defs.push(patternSvgDef(sh.pattern, pid, boxOf(sh)));
      fillAttr = `url(#${pid})`;
    }
    // V6.3 D1: callouts share CdrCallouts.geometry() with Canvas for all four export formats.
    if (sh.type === 'callout') {
      const coBody = CdrCallouts.renderSvg(sh, cdrCtx, { fillAttr, st, sw, dash, sattr });
      out.push((opAttr || tf) ? `<g${opAttr}${tf}>${coBody}</g>` : coBody);
    }
    // DR3: single-color drop shadow parameters are shared with Canvas via shadowOf().
    let filterAttr = '';
    const shd = shadowOf(sh);
    if (shd) {
      const sid = svgDefId('s', index, token);
      defs.push(`<filter id="${sid}" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="${f(shd.offsetX)}" dy="${f(shd.offsetY)}" stdDeviation="${f(shd.stdDeviation)}" flood-color="${shd.color}" flood-opacity="${f(shd.opacity)}"/></filter>`);
      filterAttr = ` filter="url(#${sid})"`;
    }
    if (sh.type === 'path') {
      if (sh.nodes && sh.nodes.length) {
        out.push(`<path d="${svgPathFromNodes(sh)}" fill="${sh.closed ? fillAttr : 'none'}" stroke="${st}" stroke-width="${sw}"${dash}${opAttr}${tf}${sattr}/>`);
      } else {
        const pts = (sh.points || []).map((p) => `${f(p[0])},${f(p[1])}`).join(' ');
        out.push(`<polyline points="${pts}" fill="none" stroke="${st}" stroke-width="${sw}"${dash}${opAttr}${tf}${sattr}/>`);
      }
      if (!sh.closed) {
        const ep = openPathEndpoints(sh);
        if (ep) {
          const size = 11 + sw * 2.2;
          const sk = effectiveArrowKind(sh, 'start'), ek = effectiveArrowKind(sh, 'end');
          const heads = [];
          if (st !== 'none' && sk !== 'none') heads.push(svgArrowMarker(ep.start.x, ep.start.y, ep.start.fx, ep.start.fy, size, st, sk, opAttr));
          if (st !== 'none' && ek !== 'none') heads.push(svgArrowMarker(ep.end.x, ep.end.y, ep.end.fx, ep.end.fy, size, st, ek, opAttr));
          if (heads.length) out.push(tf ? `<g${tf}>${heads.join('')}</g>` : heads.join(''));
        }
      }
    } else if (sh.type === 'polygon' || sh.type === 'star') {
      const pts = polygonPoints(sh).map((p) => `${f(p[0])},${f(p[1])}`).join(' ');
      out.push(`<polygon points="${pts}" fill="${fillAttr}" stroke="${st}" stroke-width="${sw}"${dash}${opAttr}${tf}${sattr}/>`);
    } else if (sh.type === 'line' || sh.type === 'arrow' || sh.type === 'darrow') {
      const heads = [];
      const size = 11 + sw * 2.2;
      const sk = effectiveArrowKind(sh, 'start'), ek = effectiveArrowKind(sh, 'end');
      if (st !== 'none' && sk !== 'none') heads.push(svgArrowMarker(sh.x1, sh.y1, sh.x2, sh.y2, size, st, sk, opAttr));
      if (st !== 'none' && ek !== 'none') heads.push(svgArrowMarker(sh.x2, sh.y2, sh.x1, sh.y1, size, st, ek, opAttr));
      const body = `<line x1="${f(sh.x1)}" y1="${f(sh.y1)}" x2="${f(sh.x2)}" y2="${f(sh.y2)}" stroke="${st}" stroke-width="${sw}"${dash}${opAttr}${sattr}/>`;
      if (tf) out.push(`<g${tf}>${body}${heads.join('')}</g>`);
      else { out.push(body); for (const hd of heads) out.push(hd); }
    } else if (sh.type === 'rect' || sh.type === 'roundrect') {
      const b = geomBox(sh);
      if (sh.cornerType) {
        out.push(`<path d="${CdrPropbar.cornerPath(b, sh)}" fill="${fillAttr}" stroke="${st}" stroke-width="${sw}"${dash}${opAttr}${tf}${sattr}/>`);
      } else if (sh.type === 'roundrect') {
        const r = Math.max(0, Math.min(sh.r === undefined ? 28 : sh.r, b.w / 2, b.h / 2));
        out.push(`<rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" rx="${f(r)}" ry="${f(r)}" fill="${fillAttr}" stroke="${st}" stroke-width="${sw}"${dash}${opAttr}${tf}${sattr}/>`);
      } else {
        out.push(`<rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" fill="${fillAttr}" stroke="${st}" stroke-width="${sw}"${dash}${opAttr}${tf}${sattr}/>`);
      }
    } else if (sh.type === 'ellipse') {
      if (sh.pieType) {
        out.push(`<path d="${CdrPropbar.ellipseArcPath(sh)}" fill="${fillAttr}" stroke="${st}" stroke-width="${sw}"${dash}${opAttr}${tf}${sattr}/>`);
      } else {
        out.push(`<ellipse cx="${f(sh.cx)}" cy="${f(sh.cy)}" rx="${f(Math.abs(sh.rx))}" ry="${f(Math.abs(sh.ry))}" fill="${fillAttr}" stroke="${st}" stroke-width="${sw}"${dash}${opAttr}${tf}${sattr}/>`);
      }
    } else if (sh.type === 'diamond' || sh.type === 'triangle') {
      const b = geomBox(sh);
      let pts;
      if (sh.type === 'diamond') pts = `${f(b.x + b.w / 2)},${f(b.y)} ${f(b.x + b.w)},${f(b.y + b.h / 2)} ${f(b.x + b.w / 2)},${f(b.y + b.h)} ${f(b.x)},${f(b.y + b.h / 2)}`;
      else pts = `${f(b.x + b.w / 2)},${f(b.y)} ${f(b.x + b.w)},${f(b.y + b.h)} ${f(b.x)},${f(b.y + b.h)}`;
      out.push(`<polygon points="${pts}" fill="${fillAttr}" stroke="${st}" stroke-width="${sw}"${dash}${opAttr}${tf}${sattr}/>`);
    } else if (sh.type === 'image') {
      const b = geomBox(sh);
      out.push(`<image x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" href="${sh.src}" preserveAspectRatio="none"${opAttr}${tf}/>`);
    } else if (sh.type === 'chart') {
      // V4.0: single-source chartToCanvas -> PNG dataURL embedded as a valid SVG <image>.
      const b = geomBox(sh);
      const url = chartDataUrlFor(sh);
      if (url) out.push(`<image x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" href="${url}" preserveAspectRatio="none"${opAttr}${tf}/>`);
    } else if (sh.type === 'text') {
      // V5.3 M2: shared text layout (wrap, letter-spacing, align, line-height, vertical).
      const fam = fontStack(sh.font).replace(/"/g, "'");
      const lay = textLayout(sh);
      const common = `fill="${st}" font-family="${fam}" font-size="${lay.size}" font-weight="${sh.bold ? 700 : 400}" font-style="${sh.italic ? 'italic' : 'normal'}" letter-spacing="${lay.letterSpacing}"${opAttr}`;
      let body;
      if (lay.vertical) {
        body = lay.lines.map((ln, i) =>
          `<text x="${f(sh.x + (lay.lines.length - 1 - i) * lay.lh)}" y="${f(sh.y)}" ${common} writing-mode="tb" text-anchor="start" dominant-baseline="hanging">${svgEscape(ln)}</text>`).join('');
      } else {
        const anchor = lay.textAlign === 'center' ? 'middle' : lay.textAlign === 'right' ? 'end' : 'start';
        const anchorW = lay.wrapWidth > 0 ? lay.boxW : lay.maxW;
        const tx = lay.textAlign === 'center' ? sh.x + anchorW / 2 : lay.textAlign === 'right' ? sh.x + anchorW : sh.x;
        const tspans = lay.lines.map((ln, i) => `<tspan x="${f(tx)}" y="${f(sh.y + i * lay.lh)}">${svgEscape(ln)}</tspan>`).join('');
        body = `<text ${common} text-anchor="${anchor}" dominant-baseline="hanging">${tspans}</text>`;
      }
      if (tf) out.push(`<g${tf}>${body}</g>`);
      else out.push(body);
    }
    if (filterAttr) {
      for (let k = 0; k < out.length; k++) {
        out[k] = out[k].replace(/(<(?:path|polyline|polygon|line|rect|ellipse|image|text|g)\b[^>]*?)(\/?>)/, `$1${filterAttr}$2`);
      }
    }
    // V6.4 D2: inline <clipPath> from CdrPowerClip.geometry() — single source with Canvas clip().
    if (sh.type === 'powerclip') {
      const geo = CdrPowerClip.geometry(sh);
      const cid = `v64_pc_${String(sh.id || index).replace(/[^a-z0-9_-]/gi, '')}_${token}`;
      defs.push(CdrPowerClip.svgClipPath(sh, geo, cid));
      const pc = CdrPowerClip.normalizePowerClip(sh);
      const ct = geo.contentTransform;
      parts.push(`<g${opAttr}${tf} clip-path="url(#${cid})"${filterAttr}>`);
      for (const [ci, ch] of pc.children.entries()) {
        if (!ch || ch.visible === false) continue;
        emitShape(ch, index * 100 + ci + 1);
      }
      parts.push('</g>');
      parts.push(`<g${opAttr}${tf}${filterAttr} fill="none" stroke="${svgEscape(st)}" stroke-width="${f(sw)}"${dash}${sattr}>${geo.outlinePath}</g>`);
      return;
    }
    for (const s of out) parts.push(s);
  };
  for (const [index, sh] of visibleShapes().entries()) {
    // V6.2 D2 (D-62-09): pre-expand effects before filterChain/textOnPath early exits.
    const cmds = CdrEffects.expand(sh, cdrCtx);
    if (!cmds.isPlain) {
      for (const cmd of cmds.slice().sort((a, b) => a.zRank - b.zRank)) parts.push(CdrEffects.effectCommandSvg(cmd));
      continue;
    }
    emitShape(sh, index);
  }
  lastSvgDefs = defs.length ? `<defs>\n${defs.join('\n')}\n</defs>` : '';
  const defsBlock = lastSvgDefs ? `${lastSvgDefs}\n` : '';
  if (region) {
    const rx = Number(region.x) || 0, ry = Number(region.y) || 0;
    const rw = Number(region.w), rh = Number(region.h);
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${rw}" height="${rh}" viewBox="${rx} ${ry} ${rw} ${rh}">\n${defsBlock}${parts.join('\n')}\n</svg>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n${defsBlock}${parts.join('\n')}\n</svg>`;
}
async function exportImage(ext, scope = null) {
  if (editingText) commitTextEdit(false);
  try {
    const cfg = exportSettings();
    await ensureImagesLoaded();
    const base = `数统绘图_${ts()}`;
    // V5.4 M1: an explicit scope argument wins; otherwise the export panel's `#export-scope` supplies it.
    // Legacy `exportAllPages` still upgrades scope 'page' to all pages (and scope null keeps its old meaning).
    const wantScope = scope === null || scope === undefined ? (cfg.scope || 'page') : scope;
    const all = wantScope === 'all' || (wantScope === 'page' && exportAllPages && pages.length > 1);
    if (wantScope === 'selection') {
      // V5.4 M1: selection-only export; PNG/JPG/PDF/SVG all render just the padded selection region.
      const region = selectionExportRegion();
      if (!region) { flash('请先选择要导出的对象', true); return; }
      if (ext === 'pdf') {
        const c = renderOffscreenRegion(cfg.scale, cfg.grid, false, region);
        const dataUrl = c.toDataURL('image/jpeg', 0.95);
        const r = await call('export_pdf_report', {
          dir: null, base_name: `${base}_选区_${cfg.scale}x_pdf`, title: t('draw.title'), pages: [dataUrl],
        });
        flash(t('draw.exported', { path: (r && r.files && r.files[0]) || '' }));
        return;
      }
      if (ext === 'svg') {
        const payload = buildSvg(cfg.grid, cfg.transparent, region);
        const r = await call('save_chart_export', { ext: 'svg', payload, dir: null, base_name: `${base}_选区_矢量` });
        flash(t('draw.exported', { path: r.path }));
        return;
      }
      const mime = ext === 'jpg' ? 'image/jpeg' : 'image/png';
      const c = renderOffscreenRegion(cfg.scale, cfg.grid, ext === 'jpg' ? false : cfg.transparent, region);
      const payload = c.toDataURL(mime, 0.95).replace(/^data:image\/(png|jpeg);base64,/, '');
      const r = await call('save_chart_export', { ext, payload, dir: null, base_name: `${base}_选区_${cfg.scale}x` });
      flash(t('draw.exported', { path: r.path }));
      return;
    }
    if (all) {
      // V5.0 M3: export all pages (PDF via existing export_pdf_report pages Vec<String>, ≤30).
      syncPageFromState();
      const saved = activePage;
      const pdfPages = [];
      for (let i = 0; i < pages.length; i++) {
        loadPage(i);
        await ensureImagesLoaded();
        if (ext === 'pdf') {
          pdfPages.push(renderOffscreen(cfg.scale, cfg.grid, false).toDataURL('image/jpeg', 0.95));
          if (pdfPages.length >= 30) { flash(t('draw.page_limit'), true); break; }
        } else if (ext === 'svg') {
          await call('save_chart_export', { ext: 'svg', payload: buildSvg(cfg.grid, cfg.transparent), dir: null, base_name: `${base}_p${i + 1}_矢量` });
        } else {
          const mime = ext === 'jpg' ? 'image/jpeg' : 'image/png';
          const c = renderOffscreen(cfg.scale, cfg.grid, ext === 'jpg' ? false : cfg.transparent);
          const payload = c.toDataURL(mime, 0.95).replace(/^data:image\/(png|jpeg);base64,/, '');
          await call('save_chart_export', { ext, payload, dir: null, base_name: `${base}_p${i + 1}_${cfg.scale}x` });
        }
      }
      loadPage(saved);
      if (ext === 'pdf') {
        const r = await call('export_pdf_report', {
          dir: null, base_name: `${base}_all_pdf`, title: t('draw.title'), pages: pdfPages,
        });
        flash(t('draw.exported', { path: (r && r.files && r.files[0]) || '' }));
      } else {
        flash(t('draw.exported', { path: t('draw.page_export_all') }));
      }
      return;
    }
    if (ext === 'pdf') {
      // DR1: single-page bitmap PDF via the existing report command; A4 letterbox is accepted.
      const c = renderOffscreen(cfg.scale, cfg.grid, false);
      const dataUrl = c.toDataURL('image/jpeg', 0.95);
      const r = await call('export_pdf_report', {
        dir: null, base_name: `${base}_${cfg.scale}x_pdf`, title: t('draw.title'), pages: [dataUrl],
      });
      flash(t('draw.exported', { path: (r && r.files && r.files[0]) || '' }));
      return;
    }
    let payload, name, extNorm = ext;
    if (ext === 'svg') {
      payload = buildSvg(cfg.grid, cfg.transparent);
      name = `${base}_矢量`;
    } else {
      const mime = ext === 'jpg' ? 'image/jpeg' : 'image/png';
      const c = renderOffscreen(cfg.scale, cfg.grid, ext === 'jpg' ? false : cfg.transparent);
      payload = c.toDataURL(mime, 0.95).replace(/^data:image\/(png|jpeg);base64,/, '');
      name = `${base}_${cfg.scale}x`;
    }
    const r = await call('save_chart_export', { ext: extNorm, payload, dir: null, base_name: name });
    flash(t('draw.exported', { path: r.path }));
  } catch (e) { flash((e && e.message) || String(e), true); }
}

/* ------------------------------------------------------------------ V3.9 DR2/DR3 effect controls */
function renderStopList(g) {
  const host = qs('#v42-stops-list');
  if (!host) return;
  clear(host);
  const stops = g ? gradientStops({ gradient: g }) : [{ offset: 0, color: '#bfdbfe' }, { offset: 1, color: '#2563eb' }];
  stops.forEach((st, i) => {
    host.appendChild(h('div', { class: 'v42-stop-row', dataset: { index: String(i) } },
      h('input', { type: 'color', class: 'draw-color v42-stop-color', value: st.color, dataset: { index: String(i) } }),
      h('input', { type: 'number', class: 'draw-num v42-stop-offset', min: '0', max: '100', step: '1', value: String(Math.round(st.offset * 100)), dataset: { index: String(i) } }),
      h('span', { class: 'mono draw-val' }, '%'),
      h('button', { class: 'dbtn dbtn--sm v42-stop-del', type: 'button', dataset: { index: String(i) }, title: t('draw.gradient_remove_stop') }, '×')));
  });
}
function currentGradientSpec() {
  const items = editableSelection();
  const sh = items.length === 1 ? items[0] : null;
  return sh ? (sh.gradient || style.gradient) : style.gradient;
}
function syncEffectInputs(sh = null) {
  const g = sh ? (sh.gradient || null) : style.gradient;
  const s = sh ? (sh.shadow || null) : style.shadow;
  const mode = qs('#effect-fill-mode');
  if (mode) mode.value = g ? 'gradient' : 'solid';
  const gType = qs('#v42-gradient-type');
  if (gType) gType.value = g && g.type === 'radial' ? 'radial' : 'linear';
  const radialRow = qs('#v42-radial-center');
  if (radialRow) radialRow.hidden = !(g && g.type === 'radial');
  const c = g && Array.isArray(g.center) ? g.center : [0, 0];
  const fx = qs('#v42-gradient-fx'), fy = qs('#v42-gradient-fy');
  if (fx) fx.value = String(Number(c[0]) || 0);
  if (fy) fy.value = String(Number(c[1]) || 0);
  renderStopList(g);
  const gFrom = qs('#gradient-from'), gTo = qs('#gradient-to'), gAngle = qs('#gradient-angle'), gAngleVal = qs('#gradient-angle-val');
  const angle = g ? clamp(Math.round(Number(g.angle) || 0), 0, 360) : 0;
  if (gFrom) gFrom.value = (g && g.from) || '#bfdbfe';
  if (gTo) gTo.value = (g && g.to) || '#2563eb';
  if (gAngle) gAngle.value = String(angle);
  if (gAngleVal) gAngleVal.textContent = angle + '°';
  document.querySelectorAll('.grad-dir').forEach((b) => b.classList.toggle('is-on', !!g && Number(b.dataset.angle) === angle));
  const on = qs('#shadow-on');
  if (on) on.checked = !!s;
  const sc = qs('#shadow-color'), sb = qs('#shadow-blur'), sx = qs('#shadow-ox'), sy = qs('#shadow-oy');
  if (sc) sc.value = (s && /^#[0-9a-f]{6}$/i.test(s.color || '') && s.color) || '#334155';
  const blur = s ? Math.max(0, Number(s.blur) || 0) : 8;
  const ox = s ? Number(s.offsetX) || 0 : 2;
  const oy = s ? Number(s.offsetY) || 0 : 3;
  if (sb) sb.value = String(blur);
  if (sx) sx.value = String(ox);
  if (sy) sy.value = String(oy);
  const bv = qs('#shadow-blur-val'), xv = qs('#shadow-ox-val'), yv = qs('#shadow-oy-val');
  if (bv) bv.textContent = String(blur);
  if (xv) xv.textContent = String(ox);
  if (yv) yv.textContent = String(oy);
}
function setEffect(kind, patch = {}, skipSync = false) {
  if (kind === 'gradient') {
    if (patch === null || patch === false) {
      style.gradient = null;
      applyStyle((s) => { delete s.gradient; });
    } else {
      const items = editableSelection();
      const sh = items.length === 1 ? items[0] : null;
      const prev = sh ? (sh.gradient || null) : style.gradient;
      const type = patch.type !== undefined ? (patch.type === 'radial' ? 'radial' : 'linear') : (prev && prev.type === 'radial' ? 'radial' : 'linear');
      let stops = patch.stops !== undefined ? patch.stops : (prev ? gradientStops(prev) : [{ offset: 0, color: '#bfdbfe' }, { offset: 1, color: '#2563eb' }]);
      if (!Array.isArray(stops) || stops.length < 2 || stops.length > 8 || stops.some((st) => !/^#[0-9a-f]{6}$/i.test(String((st && st.color) || '')))) {
        flash(stops.length < 2 ? t('draw.gradient_min_stops') : stops.length > 8 ? t('draw.gradient_max_stops') : t('draw.gradient_invalid_color'), true);
        return;
      }
      stops = stops.map((st) => ({ offset: clamp(Number(st.offset) || 0, 0, 1), color: st.color })).sort((a, b) => a.offset - b.offset);
      const center = patch.center !== undefined ? patch.center : (prev && prev.center ? prev.center : [0, 0]);
      const g = {
        type,
        from: patch.from || (prev && prev.from) || stops[0].color,
        to: patch.to || (prev && prev.to) || stops[stops.length - 1].color,
        angle: clamp(Math.round(Number(patch.angle !== undefined ? patch.angle : (prev && prev.angle) || 0) || 0), 0, 360),
        stops,
        center: [clamp(Number(center[0]) || 0, -1, 1), clamp(Number(center[1]) || 0, -1, 1)],
      };
      style.gradient = g;
      applyStyle((s) => {
        if (!['image', 'text', 'path', 'line', 'arrow', 'darrow'].includes(s.type)) {
          if (s.fill === 'none') s.fill = style.fill;
          s.gradient = { ...g, stops: stops.map((st) => ({ ...st })), center: g.center.slice() };
        }
      });
    }
  } else if (kind === 'shadow') {
    if (patch === null || patch === false) {
      style.shadow = null;
      applyStyle((s) => { delete s.shadow; });
    } else {
      const s = {
        color: patch.color || '#334155',
        blur: Math.max(0, Number(patch.blur) || 0),
        offsetX: Number(patch.offsetX) || 0,
        offsetY: Number(patch.offsetY) || 0,
      };
      style.shadow = s;
      applyStyle((sh) => { sh.shadow = { ...s }; });
    }
  } else {
    return;
  }
  endStyleEdit();
  if (!skipSync) syncEffectInputs();
  redraw();
  updatePanels();
}

/* ------------------------------------------------------------------ V4.1 CorelDRAW-style UI */
function switchDocker(tab) {
  const alias = CdrChrome.DOCKER_ALIASES[tab];
  if (alias) {
    activeDocker = tab;
    document.querySelectorAll('.v41-docker-tab').forEach((b) => b.classList.toggle('is-on', b.dataset.dockerAlias === tab));
    document.querySelectorAll('.v41-docker-page').forEach((p) => p.classList.toggle('is-on', p.dataset.dockerPage === alias.page));
    const body = qs('#docker-body'), anchor = qs(alias.anchor);
    if (body && anchor) body.scrollTop = Math.max(0, anchor.offsetTop - body.offsetTop);
    if (anchor) { anchor.classList.add('is-flash'); setTimeout(() => anchor.classList.remove('is-flash'), 450); }
    return;
  }
  if (!DOCKER_TABS_ALL.includes(tab)) return;
  const f = floaterByTab(tab);
  if (f) {
    f.z = ++zSeq; f.el.style.zIndex = String(f.z);
    if (f.minimized) minimizeFloater(tab);
    return;
  }
  activeDocker = tab;
  document.querySelectorAll('.v41-docker-tab').forEach((b) => b.classList.toggle('is-on', b.dataset.dockerTab === tab));
  document.querySelectorAll('.v41-docker-page').forEach((p) => p.classList.toggle('is-on', p.dataset.dockerPage === tab));
  const body = qs('#docker-body'); if (body) body.scrollTop = 0;
}
function toggleDockerCollapse(force = null) {
  dockerCollapsed = force === null ? !dockerCollapsed : !!force;
  const d = qs('#draw-dockers'), m = qs('.draw-main'), btn = qs('#btn-docker-collapse');
  if (d) d.classList.toggle('is-collapsed', dockerCollapsed);
  if (m) m.classList.toggle('is-docker-collapsed', dockerCollapsed);
  if (btn) { btn.textContent = dockerCollapsed ? '«' : '»'; btn.title = t(dockerCollapsed ? 'draw.docker_expand' : 'draw.docker_collapse'); }
  requestAnimationFrame(() => { computeBaseScale(); applyScale(); });
}
function renderHistory() {
  const host = qs('#v41-history-list');
  if (!host) return;
  clear(host);
  const n = Math.min(undoStack.length, 12);
  if (!n) { host.appendChild(h('div', { class: 'v41-history-row' }, t('draw.history_empty'))); return; }
  for (let i = n - 1; i >= 0; i--) {
    let label = `#${undoStack.length - i}`;
    try { const d = JSON.parse(undoStack[i]); const count = Array.isArray(d) ? d.length : (Array.isArray(d.shapes) ? d.shapes.length : 0); label += ` · ${count}`; } catch { /* ignore */ }
    // V5.4 M2: every row is a button that jumps the document to that snapshot.
    host.appendChild(h('button', {
      class: 'v41-history-row', type: 'button', dataset: { historyIndex: String(i) },
      title: `点击跳转到历史状态 ${label}`,
      onclick: () => jumpHistory(i),
    }, label));
  }
}
/**
 * V5.4 M2: restore the snapshot stored at `undoStack[k]` (k = index into undoStack, 0 = oldest).
 * States newer than k, plus the live state, are pushed onto redoStack so doRedo can walk forward again.
 * `k === undoStack.length` is accepted as "current state" (no-op refresh).
 */
function jumpHistory(k) {
  if (editingText) commitTextEdit(false);
  const idx = Math.floor(Number(k));
  if (!Number.isFinite(idx)) return false;
  if (idx === undoStack.length) { redraw(); updatePanels(); return true; }
  if (idx < 0 || idx >= undoStack.length) return false;
  const cur = snapshot();
  const target = undoStack[idx];
  const skipped = undoStack.slice(idx + 1).reverse(); // newest → nearest-behind, so pop() yields idx+1 first
  redoStack = [...redoStack, cur, ...skipped];
  undoStack = undoStack.slice(0, idx);
  restoreSnapshot(target);
  selection = []; guides = []; nodeMode = null; penSession = null;
  redraw();
  updatePanels();
  renderHistory();
  updateStatus();
  return true;
}
function syncRulerToggle() {
  const btn = qs('#v41-prop-rulers');
  if (btn) btn.classList.toggle('is-on', showRulers);
}
function setShowRulers(on) {
  showRulers = !!on;
  syncRulerToggle();
  paintRulers();
  buildMenu();
}
/** V5.3 M3: guide visibility toggle distinct from rulers (draw.menu_guides). */
function toggleShowGuides(on) {
  showGuides = on === undefined ? !showGuides : !!on;
  paintRulers();
  redraw();
  buildMenu();
  return showGuides;
}
function paintRulers() {
  const rh = qs('#ruler-h-canvas'), rv = qs('#ruler-v-canvas');
  for (const id of ['#ruler-h', '#ruler-v']) { const el = qs(id); if (el) el.hidden = !showRulers; }
  if (!showRulers) return;
  const unitEl = qs('#cdr-ruler-unit');
  if (unitEl) unitEl.textContent = doc.unit;
  const common = {
    unit: doc.unit, zoom: viewScale, guides: showGuides ? userGuides : [],
    strongColor: '#D0D0D0', weakColor: '#9A9A9A', labelColor: '#B0B0B0',
  };
  CdrRulers.drawTicks(rh, true, { ...common, scroll: stage.scrollLeft, origin: v65Session.rulerOrigin.x });
  CdrRulers.drawTicks(rv, false, { ...common, scroll: stage.scrollTop, origin: v65Session.rulerOrigin.y });
}
function drawUserGuides(c) {
  if (!showGuides || !userGuides.length) return;
  c.save();
  c.strokeStyle = '#0ea5e9'; c.lineWidth = 1; c.setLineDash([6, 4]);
  for (const g of userGuides) {
    if (g.visible === false) continue;
    c.beginPath();
    if (g.axis === 'x') { c.moveTo(g.pos, 0); c.lineTo(g.pos, H); }
    else { c.moveTo(0, g.pos); c.lineTo(W, g.pos); }
    c.stroke();
  }
  c.restore();
}
function guideHitTest(p) {
  const tol = clamp(5 / Math.max(0.25, viewScale), 3, 8);
  for (let i = userGuides.length - 1; i >= 0; i--) {
    const g = userGuides[i];
    if (g.visible === false) continue;
    if (g.axis === 'x' && Math.abs(p.x - g.pos) <= tol) return g;
    if (g.axis === 'y' && Math.abs(p.y - g.pos) <= tol) return g;
  }
  return null;
}
function setGuide(axis, pos, commit = true) {
  const a = axis === 'y' ? 'y' : 'x';
  const v = clamp(Math.round(Number(pos) || 0), 0, a === 'x' ? W : H);
  const before = commit ? snapshot() : null;
  const existing = userGuides.find((g) => g.axis === a && Math.abs(g.pos - v) < 2);
  if (existing) existing.pos = v;
  else userGuides.push({ axis: a, pos: v });
  if (commit) commitHistory(before);
  paintRulers(); redraw();
  return userGuides[userGuides.length - 1];
}
function clearUserGuides() {
  if (!userGuides.length) return;
  const before = snapshot();
  userGuides = [];
  commitHistory(before);
  paintRulers(); redraw();
  flash(t('draw.guide_cleared'));
}
function removeGuideAt(p) {
  const g = guideHitTest(p);
  if (!g) return false;
  const before = snapshot();
  userGuides = userGuides.filter((x) => x !== g);
  commitHistory(before);
  paintRulers(); redraw();
  return true;
}
function closeMenu() {
  document.querySelectorAll('[data-menu]').forEach((m) => m.classList.remove('is-open'));
  document.querySelectorAll('.v41-menu-popover').forEach((p) => { p.hidden = true; });
}
function buildMenu() {
  const sel = selection.slice();
  const pc = primary();
  const canPlace = sel.length >= 2 && sel.some((s) => s && s.type !== 'powerclip');
  const canExtract = !!(pc && pc.type === 'powerclip' && pc.powerclip && (pc.powerclip.children || []).length);
  const canEdit = !!(pc && pc.type === 'powerclip') && !editingPowerClip;
  const powerclip = [
    ...[['rect', 'cdr.powerclip_rect'], ['ellipse', 'cdr.powerclip_ellipse'],
      ['polygon', 'cdr.powerclip_polygon'], ['path', 'cdr.powerclip_path']].map(([kind, key]) => ({
      labelKey: key, enabled: canPlace,
      run: (c) => {
        const made = canPlace && CdrPowerClip.create(kind, sel.map((s) => s.id), c);
        flash(made ? t(key) : t('cdr.powerclip_need_selection'), !made);
      },
    })),
    { labelKey: 'cdr.powerclip_extract', enabled: canExtract,
      run: (c) => {
        const n = canExtract ? CdrPowerClip.extract(pc && pc.id, c).length : 0;
        flash(n ? t('cdr.powerclip_extract') : t('cdr.powerclip_need_container'), !n);
      } },
    { labelKey: 'cdr.powerclip_edit', enabled: canEdit,
      run: (c) => {
        const ok = canEdit && pc && doEnterPowerClipEdit(pc.id);
        flash(ok ? t('cdr.powerclip_edit') : t('cdr.powerclip_need_container'), !ok);
      } },
    { labelKey: 'cdr.powerclip_exit', enabled: !!editingPowerClip,
      run: () => { if (editingPowerClip && doExitPowerClipEdit()) flash(t('cdr.powerclip_exit')); } },
  ];
  const callouts = CdrCallouts.CALLOUT_KINDS.map((kind) => ({
    kind, labelKey: CdrCallouts.CALLOUT_LABEL_KEYS[kind],
    run: (c) => CdrCallouts.insertCallout(kind, {}, c),
  }));
  document.querySelectorAll('#draw-menubar [data-menu]').forEach((menu) => {
    const pop = menu.querySelector('.v41-menu-popover');
    if (!pop) return;
    const fa = pop.querySelector('#cdr-file-actions');
    if (fa) fa.remove();
    clear(pop);
    CdrMenuSpec.renderPopover(cdrCtx, menu.dataset.menu, pop, closeMenu, { callouts, powerclip, fileActions: fa });
  });
}
function updateColorChips() {
  const fg = style.stroke && style.stroke !== 'none' ? style.stroke : '#0f172a';
  const bg = style.fill && style.fill !== 'none' ? style.fill : '#bfdbfe';
  for (const sel of ['#v41-fg-chip', '#v41-pal-fg-chip']) { const el = qs(sel); if (el) el.style.background = fg; }
  for (const sel of ['#v41-bg-chip', '#v41-pal-bg-chip']) { const el = qs(sel); if (el) el.style.background = bg; }
  const fc = qs('#st-fill-chip'), sc = qs('#st-stroke-chip');
  if (fc) { fc.style.background = style.fill === 'none' ? '#ffffff' : (style.fill || '#bfdbfe'); fc.title = `Fill: ${style.fill}`; }
  if (sc) {
    const none = !style.stroke || style.stroke === 'none';
    sc.style.background = none ? '#ffffff' : style.stroke;
    sc.style.borderColor = none ? 'var(--cdr-danger)' : 'var(--cdr-swatch-border)';
    sc.title = `Outline: ${style.stroke}`;
  }
}
function syncPropertyBar() {
  const items = editableSelection();
  const sh = items.length === 1 ? items[0] : null;
  const b = sh ? boxOf(sh) : null;
  const fields = [['#draw-prop-x', b ? Math.round(b.x) : ''], ['#draw-prop-y', b ? Math.round(b.y) : ''],
    ['#draw-prop-w', b ? Math.round(b.w) : ''], ['#draw-prop-h', b ? Math.round(b.h) : ''],
    ['#draw-prop-rotate', sh ? Math.round(Number(sh.rotate) || 0) : '']];
  for (const [sel, val] of fields) {
    const el = qs(sel);
    if (el) { el.disabled = !b; if (b && document.activeElement !== el) el.value = String(val); }
  }
  const tp = qs('#draw-prop-type'); if (tp) tp.textContent = sh ? t(typeKey(sh)) : '—';
  const cnt = qs('#draw-prop-count'); if (cnt) cnt.textContent = String(selection.length);
  const fg = sh && sh.stroke ? sh.stroke : style.stroke;
  const bg = sh && sh.fill && sh.fill !== 'none' ? sh.fill : style.fill;
  for (const sel of ['#v41-fg-chip', '#v41-pal-fg-chip']) { const el = qs(sel); if (el) el.style.background = fg; }
  for (const sel of ['#v41-bg-chip', '#v41-pal-bg-chip']) { const el = qs(sel); if (el) el.style.background = bg; }
  // V4.4 F4: single appended context hint; all #draw-prop-* ids and select semantics unchanged.
  let extra = qs('.v44-context-extra');
  const bar = qs('.draw-propertybar');
  if (!extra && bar) { extra = h('span', { class: 'v44-context-extra' }); bar.appendChild(extra); }
  const ctx = propertyContextKey();
  if (extra) { extra.textContent = ctx.labelKey ? t(ctx.labelKey) : ''; extra.hidden = !ctx.labelKey; }
  if (cdrCtx) { CdrChrome.syncPropertyBarState(cdrCtx); CdrTransformDocker.sync(cdrCtx); }
}
function propertyContextKey() {
  const sh = editableSelection().length === 1 ? editableSelection()[0] : null;
  if (sh && sh.type === 'chart') return { tool, objectType: 'chart', labelKey: 'draw.property_ctx_chart' };
  if (tool === 'select') return { tool, objectType: sh ? sh.type : null, labelKey: null };
  if (tool === 'text') return { tool, objectType: 'text', labelKey: 'draw.property_ctx_text' };
  if (tool === 'roundrect') return { tool, objectType: 'roundrect', labelKey: 'draw.property_ctx_roundrect' };
  if (tool === 'rect') return { tool, objectType: 'rect', labelKey: 'draw.property_ctx_rect' };
  return { tool, objectType: null, labelKey: 'draw.property_ctx_other' };
}
function applyPaletteColor(hex, kind = 'fill') {
  return CdrPalette.applyPaletteColorV2(cdrCtx, hex, kind);
}
/** V5.4 M2: `#rrggbb` validator/normalizer for custom palette entries. */
function normHex(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : null;
}
/** V5.4 M2: add a swatch (defaults to the valid current fill/stroke colour). Max 24, deduped. */
function addPaletteColor(hex) {
  let c = hex === undefined || hex === null ? null : normHex(hex);
  if (hex === undefined || hex === null) {
    c = (style.fillOn ? normHex(style.fill) : null) || normHex(style.stroke) || normHex(style.fill);
  }
  if (!c) { flash('无效的颜色值（需为 #rrggbb）', true); return null; }
  if (customPalette.includes(c)) { flash('该颜色已在自定义色板中'); return null; }
  if (customPalette.length >= CUSTOM_PALETTE_MAX) { flash(`自定义色板最多 ${CUSTOM_PALETTE_MAX} 个颜色`, true); return null; }
  customPalette.push(c);
  buildPalette();
  flash(`已加入自定义色板 ${c}`);
  return c;
}
/** V5.4 M2: remove a custom swatch (built-in PALETTE_COLORS are never touched). */
function removePaletteColor(hex) {
  const c = normHex(hex);
  if (!c) return false;
  const i = customPalette.indexOf(c);
  if (i < 0) return false;
  customPalette.splice(i, 1);
  buildPalette();
  return true;
}
function restorePalette(list) {
  if (!Array.isArray(list)) return false;
  customPalette = [];
  for (const v of list) {
    const c = normHex(v);
    if (c && !customPalette.includes(c) && customPalette.length < CUSTOM_PALETTE_MAX) customPalette.push(c);
  }
  buildPalette();
  return true;
}
function buildPalette() {
  const host = qs('#v41-swatches');
  if (!host) return;
  CdrPaletteV65.render(host, cdrCtx);
  updateColorChips();
}
function styleSnapshot(sh) {
  // V5.3 M3: copy `size` (text) and `dash` (strokes) in addition to legacy `fontSize`.
  return {
    fill: sh.fill, stroke: sh.stroke, width: sh.width, dash: sh.dash,
    gradient: sh.gradient ? { ...sh.gradient } : undefined,
    shadow: sh.shadow ? { ...sh.shadow } : undefined,
    opacity: sh.opacity, size: sh.size || sh.fontSize, fontSize: sh.size || sh.fontSize,
    font: sh.font, bold: sh.bold, italic: sh.italic,
    pattern: sh.pattern ? JSON.parse(JSON.stringify(sh.pattern)) : undefined,
    lineCap: sh.lineCap, lineJoin: sh.lineJoin, miterLimit: sh.miterLimit,
    startArrow: sh.startArrow, endArrow: sh.endArrow,
    textAlign: sh.textAlign, letterSpacing: sh.letterSpacing, lineHeight: sh.lineHeight,
    wrapWidth: sh.wrapWidth, vertical: sh.vertical,
    filterChain: sh.filterChain ? JSON.parse(JSON.stringify(sh.filterChain)) : undefined,
  };
}
function pickColorAt(p, shift = false) {
  const px = clamp(Math.round(p.x * RATIO), 0, canvas.width - 1);
  const py = clamp(Math.round(p.y * RATIO), 0, canvas.height - 1);
  let d;
  try { d = ctx.getImageData(px, py, 1, 1).data; } catch { flash(t('draw.eyedropper_hint'), true); return false; }
  if (!d || d[3] < 10 || (d[0] > 245 && d[1] > 245 && d[2] > 245)) {
    flash(t('draw.eyedropper_hint'), true);
    return false;
  }
  const hex = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  const before = snapshot();
  if (shift) {
    style.stroke = hex;
    applyStyle((s) => { s.stroke = hex; });
  } else {
    style.fill = hex; style.fillOn = true;
    const fc = qs('#fill-color'), fn = qs('#fill-none');
    if (fc) fc.value = hex;
    if (fn) fn.checked = false;
    applyStyle((s) => {
      if (canFillShape(s)) s.fill = hex;
      else s.stroke = hex;
    });
  }
  commitHistory(before);
  redraw(); updatePanels(); updateColorChips();
  flash(t('draw.picked_color', { color: hex }));
  return hex;
}
function applyCopiedStyle(targets) {
  if (!copiedStyle || !targets || !targets.length) return;
  const before = snapshot();
  for (const sh of targets) {
    for (const k of ['fill', 'stroke', 'width', 'dash', 'gradient', 'shadow', 'opacity', 'size', 'fontSize',
      'font', 'bold', 'italic', 'pattern', 'lineCap', 'lineJoin', 'miterLimit', 'startArrow', 'endArrow',
      'textAlign', 'letterSpacing', 'lineHeight', 'wrapWidth', 'vertical', 'filterChain']) {
      if (copiedStyle[k] === undefined) delete sh[k];
      else sh[k] = JSON.parse(JSON.stringify(copiedStyle[k]));
    }
  }
  commitHistory(before);
  redraw(); updatePanels(); updateColorChips();
  flash(t('draw.painter_applied', { n: targets.length }));
}

/* ------------------------------------------------------------------ V4.3 effect presets & symbol library */
function applyEffectPreset(id) {
  const p = EFFECT_PRESETS.find((x) => x.id === id);
  if (!p) return null;
  const before = snapshot();
  const g = p.gradient ? { ...p.gradient, stops: p.gradient.stops ? p.gradient.stops.map((s) => ({ ...s })) : undefined, center: p.gradient.center ? p.gradient.center.slice() : undefined } : null;
  const s = p.shadow ? { ...p.shadow } : null;
  style.opacity = Math.round(p.opacity * 100);
  style.gradient = g;
  style.shadow = s;
  applyStyle((sh) => {
    sh.opacity = p.opacity;
    if (g) sh.gradient = { ...g, stops: g.stops ? g.stops.map((x) => ({ ...x })) : undefined, center: g.center ? g.center.slice() : undefined };
    else delete sh.gradient;
    if (s) sh.shadow = { ...s };
    else delete sh.shadow;
  });
  activeEffectPreset = p.id;
  commitHistory(before);
  syncEffectInputs();
  redraw(); updatePanels();
  document.querySelectorAll('.v43-preset-item').forEach((b) => b.classList.toggle('is-on', b.dataset.preset === p.id));
  return p;
}
function buildEffectPresets() {
  const host = qs('#v43-preset-grid');
  if (!host) return;
  clear(host);
  for (const p of EFFECT_PRESETS) {
    const thumbStyle = {
      background: p.gradient ? (p.gradient.type === 'radial'
        ? `radial-gradient(circle, ${(p.gradient.stops || []).map((s) => `${s.color} ${Math.round(s.offset * 100)}%`).join(', ') || p.gradient.from + ', ' + p.gradient.to})`
        : `linear-gradient(${p.gradient.angle || 0}deg, ${p.gradient.from}, ${p.gradient.to})`) : '#cbd5e1',
      opacity: p.opacity,
      boxShadow: p.shadow ? `${p.shadow.offsetX || 0}px ${p.shadow.offsetY || 0}px ${p.shadow.blur || 0}px ${p.shadow.color || '#334155'}` : 'none',
    };
    host.appendChild(h('button', {
      class: `v43-preset-item ${p.id === activeEffectPreset ? 'is-on' : ''}`,
      type: 'button', dataset: { preset: p.id }, title: t(p.labelKey),
      onclick: () => applyEffectPreset(p.id),
    }, h('span', { class: 'v43-preset-thumb', style: thumbStyle }),
       h('span', { class: 'v43-preset-name' }, t(p.labelKey))));
  }
  const reset = qs('#v43-preset-reset');
  if (reset) reset.addEventListener('click', () => applyEffectPreset('none'));
}
function createSymbol(preset, cx, cy) {
  const base = {
    name: t(preset.labelKey), opacity: 1, layerId: activeLayer, groupId: 0,
    rotate: preset.rotate || 0, skewX: 0, skewY: 0,
    stroke: style.stroke, fill: style.fillOn ? style.fill : '#bfdbfe',
    width: style.width, dash: style.dash,
  };
  const w = preset.w || 100, h = preset.h || 60;
  if (preset.shape === 'ellipse') return { ...base, type: 'ellipse', cx, cy, rx: w / 2, ry: h / 2 };
  if (preset.shape === 'line' || preset.shape === 'arrow' || preset.shape === 'darrow') {
    return { ...base, type: preset.shape, x1: cx + preset.x1, y1: cy + preset.y1, x2: cx + preset.x2, y2: cy + preset.y2, fill: 'none' };
  }
  if (preset.shape === 'path') {
    return { ...base, type: 'path', points: preset.points.map((p) => [cx + p[0], cy + p[1]]), fill: 'none' };
  }
  const sh = { ...base, type: preset.shape, x: cx - w / 2, y: cy - h / 2, w, h };
  if (preset.r !== undefined) sh.r = preset.r;
  if (preset.n !== undefined) sh.n = preset.n;
  if (preset.inner !== undefined) sh.inner = preset.inner;
  return sh;
}
function insertSymbol(id, point = null) {
  const p = SYMBOL_PRESETS.find((x) => x.id === id);
  if (!p) return null;
  const cx = point && Number.isFinite(Number(point.x)) ? Number(point.x) : W / 2;
  const cy = point && Number.isFinite(Number(point.y)) ? Number(point.y) : H / 2;
  const before = snapshot();
  const sh = createSymbol(p, cx, cy);
  shapes.push(sh);
  selection = [sh];
  commitHistory(before);
  redraw(); updatePanels();
  flash(t('draw.symbol_inserted'));
  return sh;
}
function buildSymbolLibrary() {
  const host = qs('#v43-symbol-grid');
  if (!host) return;
  clear(host);
  document.querySelectorAll('.v43-sym-cat').forEach((b) => b.classList.toggle('is-on', b.dataset.symCat === activeSymbolCat));
  for (const p of SYMBOL_PRESETS.filter((x) => x.cat === activeSymbolCat)) {
    host.appendChild(h('button', {
      class: 'v43-sym-item', type: 'button', draggable: 'true', dataset: { symbol: p.id }, title: t(p.labelKey),
      onclick: () => insertSymbol(p.id),
      ondragstart: (e) => { try { e.dataTransfer.setData('text/v43-symbol', p.id); } catch { /* ignore */ } },
    }, h('span', { class: 'v43-sym-glyph' }, p.glyph), h('span', { class: 'v43-sym-name' }, t(p.labelKey))));
  }
}

/* ------------------------------------------------------------------ V5.0 M2 floating dockers */
function floaterByTab(tab) { return floaters.find((x) => x.tab === tab) || null; }
function clampFloaterPos(x, y, el) {
  const w = el ? (el.offsetWidth || 260) : 260, h = el ? (el.offsetHeight || 240) : 240;
  return { x: clamp(x, 4, Math.max(4, window.innerWidth - w - 4)), y: clamp(y, 4, Math.max(4, window.innerHeight - h - 4)) };
}
function detachDocker(tab, clientX = null, clientY = null) {
  if (!DOCKER_TABS.includes(tab) || floaterByTab(tab)) return null;
  const page = qs(`.v41-docker-page[data-docker-page="${tab}"]`);
  const tabBtn = qs(`.v41-docker-tab[data-docker-tab="${tab}"]`);
  if (!page) return null;
  const host = qs('#v50-float-host') || document.body;
  const title = tabBtn ? tabBtn.textContent : tab;
  const el = h('div', { class: 'v50-float-docker', dataset: { floatTab: tab } });
  const head = h('div', { class: 'v50-float-head' },
    h('span', { class: 'v50-float-title' }, title),
    h('button', { type: 'button', title: t('draw.docker_float_minimize'), onclick: () => minimizeFloater(tab) }, '—'),
    h('button', { type: 'button', title: t('draw.docker_float_dock_right'), onclick: () => dockDocker(tab, 'right') }, '»'),
    h('button', { type: 'button', title: t('draw.docker_float_dock_left'), onclick: () => dockDocker(tab, 'left') }, '«'),
    h('button', { type: 'button', title: t('draw.docker_float_dock_bottom'), onclick: () => dockDocker(tab, 'bottom') }, '⌄'),
    h('button', { type: 'button', title: t('draw.docker_float_close'), onclick: () => closeFloater(tab) }, '×'));
  const body = h('div', { class: 'v50-float-body' });
  body.appendChild(page);
  el.append(head, body);
  host.appendChild(el);
  const pos = clampFloaterPos((clientX || window.innerWidth - 340) - 120, (clientY || 180) - 16, el);
  const z = ++zSeq;
  el.style.left = pos.x + 'px'; el.style.top = pos.y + 'px'; el.style.zIndex = String(z);
  const f = { id: z, tab, x: pos.x, y: pos.y, z, minimized: false, el, head };
  floaters.push(f);
  if (tabBtn) tabBtn.classList.add('v50-is-floating');
  el.addEventListener('pointerdown', () => { f.z = ++zSeq; el.style.zIndex = String(f.z); });
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, ox = f.x, oy = f.y;
    const mv = (ev) => {
      const np = clampFloaterPos(ox + ev.clientX - sx, oy + ev.clientY - sy, el);
      f.x = np.x; f.y = np.y; el.style.left = np.x + 'px'; el.style.top = np.y + 'px';
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  });
  return f;
}
function dockDocker(tab, side = 'right') {
  const f = floaterByTab(tab); if (!f) return;
  const body = qs('#docker-body');
  const page = f.el.querySelector('.v41-docker-page');
  if (body && page) body.appendChild(page);
  f.el.remove();
  floaters = floaters.filter((x) => x !== f);
  const tabBtn = qs(`.v41-docker-tab[data-docker-tab="${tab}"]`);
  if (tabBtn) tabBtn.classList.remove('v50-is-floating');
  dockSide = side;
  const main = qs('.draw-main');
  if (main) { main.classList.toggle('is-dock-left', side === 'left'); main.classList.toggle('is-dock-bottom', side === 'bottom'); }
  requestAnimationFrame(() => { computeBaseScale(); applyScale(); });
}
function minimizeFloater(tab) {
  const f = floaterByTab(tab); if (!f) return;
  f.minimized = !f.minimized;
  f.el.classList.toggle('is-minimized', f.minimized);
}
function closeFloater(tab) { dockDocker(tab, 'right'); }

/* ------------------------------------------------------------------ V5.0 M3 multi-page document */
function makePage(name) {
  return { id: 'p' + (pageSeq++), name: name || `页面 ${pages.length + 1}`, width: W, height: H,
    shapes: [], layers: defaultLayers(), activeLayer: 'l1', nextGroup: 1,
    userGuides: [], showRulers: true, background: PAPER_BG };
}
function syncPageFromState() {
  if (!pages[activePage]) return;
  Object.assign(pages[activePage], {
    width: W, height: H, background: PAPER_BG,
    shapes, layers, activeLayer, nextGroup,
    userGuides: userGuides.map((g) => ({ ...g })), showRulers,
  });
}
function renderPageBar() {
  const num = qs('#v50-page-num'), total = qs('#v50-page-total'), name = qs('#v50-page-name');
  if (num) num.value = String(activePage + 1);
  if (total) total.textContent = `${activePage + 1} / ${pages.length}`;
  if (name) name.textContent = pages[activePage] ? pages[activePage].name : '';
  const dis = (sel, d) => { const el = qs(sel); if (el) el.disabled = d; };
  dis('#v50-page-first', activePage === 0 || pages.length <= 1);
  dis('#v50-page-prev', activePage === 0 || pages.length <= 1);
  dis('#v50-page-num', pages.length <= 1);
  dis('#v50-page-next', activePage >= pages.length - 1 || pages.length <= 1);
  dis('#v50-page-last', activePage >= pages.length - 1 || pages.length <= 1);
  dis('#v50-page-del', pages.length <= 1);
  dis('#v50-page-up', activePage === 0);
  dis('#v50-page-down', activePage >= pages.length - 1);
  if (cdrCtx && CdrRulers.syncPageTabs) CdrRulers.syncPageTabs(cdrCtx);
}
/** V5.3 M3: render a page through drawScene so thumbnails share the single-source pipeline
 *  (Canvas transforms, offscreen filter/textOnPath/chart images, pattern, arrows, typography). */
function renderPageThumbCanvas(page) {
  const sz = pageSizeOf(page);
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(sz.width));
  cv.height = Math.max(1, Math.round(sz.height));
  const x = cv.getContext('2d');
  const saved = { W, H, PAPER_BG, shapes, layers, activeLayer, sceneBgGrad };
  try {
    W = sz.width; H = sz.height; PAPER_BG = sz.background;
    sceneBgGrad = CdrPageBg.normalizeBgGrad(page.bgGrad);
    shapes = Array.isArray(page.shapes) ? page.shapes : [];
    layers = Array.isArray(page.layers) && page.layers.length ? page.layers : defaultLayers();
    activeLayer = page.activeLayer || layers[0].id;
    x.setTransform(1, 0, 0, 1, 0, 0);
    drawScene(x, { grid: false, transparent: false, selection: [], showHandles: false, forExport: true });
  } finally {
    ({ W, H, PAPER_BG, shapes, layers, activeLayer, sceneBgGrad } = saved);
  }
  return cv;
}
function renderPageThumbs() {
  const host = qs('#v50-page-thumbs'); if (!host) return;
  clear(host);
  pages.forEach((p, i) => {
    const cv = h('canvas', { width: '160', height: '100' });
    try {
      const sz = pageSizeOf(p);
      const x = cv.getContext('2d');
      if (sz.background !== 'none') { x.fillStyle = sz.background; x.fillRect(0, 0, 160, 100); }
      x.drawImage(renderPageThumbCanvas(p), 0, 0, 160, 100);
    } catch { /* ignore thumbnail failures */ }
    host.appendChild(h('button', { class: `v50-page-thumb ${i === activePage ? 'is-on' : ''}`, type: 'button',
      draggable: pages.length > 1 ? 'true' : null, dataset: { index: String(i) },
      title: t('cdr.page_drag_hint'),
      onclick: () => switchPage(i) }, cv, h('span', {}, p.name)));
  });
}
function loadPage(i) {
  activePage = clamp(i, 0, Math.max(0, pages.length - 1));
  const p = pages[activePage] || makePage();
  if (!pages[activePage]) pages.push(p);
  shapes = Array.isArray(p.shapes) ? p.shapes : [];
  layers = Array.isArray(p.layers) && p.layers.length ? p.layers : defaultLayers();
  activeLayer = p.activeLayer || layers[0].id;
  nextGroup = Number(p.nextGroup) || 1;
  userGuides = Array.isArray(p.userGuides) ? p.userGuides.map((g) => ({ ...g })) : [];
  showRulers = p.showRulers !== false;
  selection = []; guides = []; marquee = null; nodeMode = null; penSession = null; clip = [];
  chartCanvasCache.clear(); offscreenCache.clear();
  syncPageGeometry();
  computeBaseScale(); applyScale();
  syncRulerToggle(); paintRulers(); renderPageBar(); renderPageThumbs(); renderFilterChain();
  redraw(); updatePanels();
}
function switchPage(i) { syncPageFromState(); loadPage(i); }
function addPage() {
  const before = snapshot();
  syncPageFromState();
  const p = makePage(`页面 ${pages.length + 1}`);
  pages.splice(activePage + 1, 0, p);
  loadPage(activePage + 1);
  commitHistory(before);
  flash(p.name);
  return p;
}
function duplicatePage(idx = activePage) {
  const before = snapshot();
  syncPageFromState();
  const src = pages[idx]; if (!src) return null;
  const copy = { ...JSON.parse(JSON.stringify(src)), id: 'p' + (pageSeq++), name: `${src.name} 副本` };
  pages.splice(idx + 1, 0, copy);
  loadPage(idx + 1);
  commitHistory(before);
  return copy;
}
function removePage(idx = activePage) {
  if (pages.length <= 1) return false;
  const before = snapshot();
  syncPageFromState();
  pages.splice(idx, 1);
  loadPage(Math.min(idx, pages.length - 1));
  CdrTableStyles.reflow(cdrCtx);
  commitHistory(before);
  flash(t('draw.page_deleted'));
  return true;
}
function reorderPage(from, to) {
  if (from === to || from < 0 || to < 0 || from >= pages.length || to >= pages.length) return;
  const before = snapshot();
  syncPageFromState();
  const [p] = pages.splice(from, 1);
  pages.splice(to, 0, p);
  loadPage(to);
  CdrTableStyles.reflow(cdrCtx);
  commitHistory(before);
}
function renamePage(idx, name) {
  if (!pages[idx]) return;
  const before = snapshot();
  syncPageFromState();
  pages[idx].name = String(name || '').trim() || pages[idx].name;
  renderPageBar(); renderPageThumbs();
  commitHistory(before);
}

/* ------------------------------------------------------------------ V5.2 M3 page setup dialog */
function syncPageSetupInputs() {
  const unitSel = qs('#v52-ps-unit');
  if (!unitSel) return;
  unitSel.value = doc.unit;
  const wIn = qs('#v52-ps-w'), hIn = qs('#v52-ps-h');
  if (wIn) wIn.value = String(Math.round(toUnit(W) * 100) / 100);
  if (hIn) hIn.value = String(Math.round(toUnit(H) * 100) / 100);
  const bg = qs('#v52-ps-bg'); if (bg) bg.value = PAPER_BG;
  const grid = qs('#v52-ps-grid'); if (grid) grid.checked = gridOn;
  const preset = qs('#v52-ps-preset');
  if (preset) {
    const key = Object.keys(PAGE_PRESETS).find((k) => {
      const [pw, ph] = PAGE_PRESETS[k];
      return (Math.abs(pw - W) <= 2 && Math.abs(ph - H) <= 2) || (Math.abs(ph - W) <= 2 && Math.abs(pw - H) <= 2);
    });
    preset.value = key || 'custom';
  }
  const orient = qs('#v52-ps-orient');
  if (orient) orient.value = W >= H ? 'landscape' : 'portrait';
  const dpiSel = qs('#v65-ps-dpi');
  if (dpiSel) dpiSel.value = String(doc.dpi || 96);
  const cmSel = qs('#v65-ps-colormode');
  if (cmSel) cmSel.value = doc.colorMode || 'CMYK';
  if (cdrCtx) CdrPageBg.syncPageSetupInputsV2(cdrCtx);
}
function openPageSetup() {
  const dlg = qs('#v52-pagesetup');
  if (!dlg) return;
  syncPageSetupInputs();
  dlg.hidden = false;
}
function closePageSetup() {
  const dlg = qs('#v52-pagesetup');
  if (dlg) dlg.hidden = true;
}
function applyPageSetup(patch = {}, opts = {}) {
  const before = snapshot();
  if (patch.unit && UNIT_TO_PX[patch.unit]) doc.unit = patch.unit;
  if (patch.dpi !== undefined && Number.isFinite(Number(patch.dpi))) doc.dpi = clamp(Math.round(Number(patch.dpi)), 72, 600);
  if (patch.colorMode) doc.colorMode = String(patch.colorMode).toUpperCase() === 'RGB' ? 'RGB' : 'CMYK';
  if (patch.preset && PAGE_PRESETS[patch.preset]) {
    let [pw, ph] = PAGE_PRESETS[patch.preset];
    const orient = patch.orientation || (pw > ph ? 'landscape' : 'portrait');
    if (orient === 'landscape' && pw < ph) [pw, ph] = [ph, pw];
    if (orient === 'portrait' && pw > ph) [pw, ph] = [ph, pw];
    W = pw; H = ph;
  } else {
    if (patch.orientation) {
      const tmp = W;
      if (patch.orientation === 'landscape' && W < H) { W = H; H = tmp; }
      else if (patch.orientation === 'portrait' && W > H) { W = H; H = tmp; }
    }
    if (patch.width !== undefined && Number.isFinite(Number(patch.width))) W = clamp(Math.round(fromUnit(patch.width)), 100, 10000);
    if (patch.height !== undefined && Number.isFinite(Number(patch.height))) H = clamp(Math.round(fromUnit(patch.height)), 100, 10000);
  }
  if (patch.background === 'none') PAPER_BG = 'none';
  else if (patch.background && /^#[0-9a-f]{6}$/i.test(patch.background)) PAPER_BG = patch.background;
  if (patch.grid !== undefined) {
    gridOn = !!patch.grid;
    const gt = qs('#grid-toggle'); if (gt) gt.checked = gridOn;
  }
  if (patch.showPageFx !== undefined) showPageFx = !!patch.showPageFx;
  syncPageFromState();
  if (patch.bgGrad !== undefined) {
    const g = CdrPageBg.normalizeBgGrad(patch.bgGrad);
    if (g) pages[activePage].bgGrad = g;
    else delete pages[activePage].bgGrad;
  }
  if (PAPER_BG === 'none') {
    const tr = qs('#export-transparent'); if (tr) tr.checked = true;
  }
  syncPageGeometry();
  fitView(); paintRulers(); renderPageThumbs();
  CdrTableStyles.reflow(cdrCtx);
  if (!opts.deferHistory) commitHistory(before);
  redraw(); updatePanels(); syncPageSetupInputs();
  return { width: W, height: H, background: PAPER_BG, unit: doc.unit,
    bgGrad: CdrPageBg.normalizeBgGrad(pages[activePage] && pages[activePage].bgGrad), showPageFx };
}

/* V6.5 B7b: additive document-level helpers (each is one atomic undo step). */
function v65NewDocument(patch = {}) {
  const before = snapshot();
  applyPageSetup(patch, { deferHistory: true });
  shapes = []; selection = []; guides = []; nodeMode = null; penSession = null;
  commitHistory(before);
  redraw(); updatePanels();
  flash(t('cdr.v65_new_doc_done'));
  return { width: W, height: H, unit: doc.unit };
}
function v65ToCurve() {
  const items = editableSelection();
  if (!items.length) { flash(t('cdr.v65_curve_need_selection'), true); return false; }
  const before = snapshot();
  for (const sh of items) {
    if (sh.type === 'rect' || sh.type === 'roundrect' || sh.type === 'ellipse'
      || sh.type === 'polygon' || sh.type === 'star' || sh.type === 'diamond' || sh.type === 'triangle') {
      ensureNodes(sh);
      if (!sh.nodes.length) {
        const b = boxOf(sh);
        sh.nodes = [
          { x: b.x, y: b.y, type: 'cusp' }, { x: b.x + b.w, y: b.y, type: 'cusp' },
          { x: b.x + b.w, y: b.y + b.h, type: 'cusp' }, { x: b.x, y: b.y + b.h, type: 'cusp' },
        ];
      }
      sh.type = 'path';
      sh.closed = true;
      syncPoints(sh);
    }
  }
  commitHistory(before);
  redraw(); updatePanels();
  flash(t('cdr.v65_to_curve_done'));
  return true;
}
function v65OutlineToObject() {
  const items = editableSelection();
  if (!items.length) { flash(t('cdr.v65_curve_need_selection'), true); return false; }
  const before = snapshot();
  const src = items[0];
  const width = Math.max(1, Number(src.width) || 2);
  const stroke = src.stroke && src.stroke !== 'none' ? src.stroke : '#0f172a';
  const b = boxOf(src);
  const inset = Math.min(width, b.w / 4, b.h / 4);
  const strips = [
    { x: b.x, y: b.y, w: b.w, h: inset },
    { x: b.x, y: b.y + b.h - inset, w: b.w, h: inset },
    { x: b.x, y: b.y + inset, w: inset, h: Math.max(1, b.h - 2 * inset) },
    { x: b.x + b.w - inset, y: b.y + inset, w: inset, h: Math.max(1, b.h - 2 * inset) },
  ];
  for (const s of strips) {
    shapes.push({ type: 'rect', ...s, fill: stroke, stroke: 'none', width: 0, opacity: 1, layerId: activeLayer });
  }
  commitHistory(before);
  redraw(); updatePanels();
  flash(t('cdr.v65_outline_to_curve'));
  return true;
}
function v65Effect(kind) {
  const items = editableSelection();
  if (!items.length) { flash(t('cdr.flash_no_selection'), true); return false; }
  if (kind === 'clear') { if (cdrCtx && cdrCtx.clearEffects) cdrCtx.clearEffects(); return true; }
  const before = snapshot();
  for (const sh of items) {
    if (kind === 'blur' || kind === 'brightness' || kind === 'contrast') {
      const chain = normalizeFilterChain(sh.filterChain);
      const node = chain.find((x) => x.kind === kind);
      if (node) node.params = { ...node.params, amount: kind === 'blur' ? 6 : 1.2 };
      else chain.push({ kind, enabled: true, params: { amount: kind === 'blur' ? 6 : 1.2 } });
      sh.filterChain = chain;
    } else {
      sh.effectHint = kind;
    }
  }
  commitHistory(before); redraw(); updatePanels();
  flash(t('cdr.v65_effect_applied'));
  return true;
}
function v65InsertSymbol() {
  const sh = insertSymbol(SYMBOL_PRESETS[0].id, null);
  flash(t(sh ? 'cdr.v65_symbol_inserted' : 'cdr.flash_no_selection'), !sh);
  return sh;
}
function v65ZoomWidth() {
  const scale = Math.max(0.05, Math.min(4, (stage.clientWidth - 48) / Math.max(1, W)));
  setZoom(scale);
}
function v65ZoomAll() {
  const boxes = shapes.map(boxOf).filter(Boolean);
  if (!boxes.length) { fitView(); return; }
  const u = unionBox(boxes);
  const scale = Math.min((stage.clientWidth - 48) / Math.max(1, u.w), (stage.clientHeight - 48) / Math.max(1, u.h));
  setZoom(clamp(scale, 0.05, 4));
}
function v65Print() {
  openPrintPreview(true);
  flash(t('cdr.v65_print_hint'));
}

/* ------------------------------------------------------------------ bind UI */
function bindInputs() {
  const stroke = qs('#stroke-color'), fill = qs('#fill-color'), fillNone = qs('#fill-none');
  const lw = qs('#line-width'), lwv = qs('#line-width-val');
  const dash = qs('#dash-sel'), op = qs('#opacity'), opv = qs('#opacity-val');
  const fsz = qs('#font-size'), fszv = qs('#font-size-val'), fsel = qs('#font-sel');
  stroke.addEventListener('input', () => { style.stroke = stroke.value; applyStyle((s) => { s.stroke = stroke.value; }); });
  stroke.addEventListener('change', () => { style.stroke = stroke.value; applyStyle((s) => { s.stroke = stroke.value; }); endStyleEdit(); });
  fill.addEventListener('input', () => { style.fill = fill.value; if (!fillNone.checked) applyStyle((s) => { if (canFillShape(s)) s.fill = fill.value; }); });
  fill.addEventListener('change', () => { style.fill = fill.value; if (!fillNone.checked) applyStyle((s) => { if (canFillShape(s)) s.fill = fill.value; }); endStyleEdit(); });
  fillNone.addEventListener('change', () => {
    style.fillOn = !fillNone.checked; fill.disabled = fillNone.checked;
    if (selection.length) { applyStyle((s) => { if (canFillShape(s)) s.fill = fillNone.checked ? 'none' : style.fill; }); endStyleEdit(); }
  });
  lw.addEventListener('input', () => { lwv.textContent = lw.value; style.width = Number(lw.value); applyStyle((s) => { if (s.type !== 'text' && s.type !== 'image') s.width = style.width; }); });
  lw.addEventListener('change', () => { style.width = Number(lw.value); applyStyle((s) => { if (s.type !== 'text' && s.type !== 'image') s.width = style.width; }); endStyleEdit(); });
  dash.addEventListener('change', () => { style.dash = dash.value; applyStyle((s) => { s.dash = style.dash; }); endStyleEdit(); });
  op.addEventListener('input', () => { opv.textContent = op.value; style.opacity = Number(op.value); applyStyle((s) => { s.opacity = style.opacity / 100; }); });
  op.addEventListener('change', () => { style.opacity = Number(op.value); applyStyle((s) => { s.opacity = style.opacity / 100; }); endStyleEdit(); });
  fsel.addEventListener('change', () => { style.font = fsel.value; applyStyle((s) => { if (s.type === 'text') s.font = style.font; }); endStyleEdit(); });
  fsz.addEventListener('input', () => { fszv.textContent = fsz.value; style.fontSize = Number(fsz.value); applyStyle((s) => { if (s.type === 'text') s.size = style.fontSize; }); });
  fsz.addEventListener('change', () => { style.fontSize = Number(fsz.value); applyStyle((s) => { if (s.type === 'text') s.size = style.fontSize; }); endStyleEdit(); });
  qs('#btn-bold').addEventListener('click', () => { style.bold = !style.bold; qs('#btn-bold').classList.toggle('is-on', style.bold); applyStyle((s) => { if (s.type === 'text') s.bold = style.bold; }); endStyleEdit(); });
  qs('#btn-italic').addEventListener('click', () => { style.italic = !style.italic; qs('#btn-italic').classList.toggle('is-on', style.italic); applyStyle((s) => { if (s.type === 'text') s.italic = style.italic; }); endStyleEdit(); });
  qs('#grid-toggle').addEventListener('change', (e) => { gridOn = e.target.checked; redraw(); });
  qs('#snap-toggle').addEventListener('change', (e) => { snapOn = e.target.checked; });
  for (const key of ['x', 'y', 'w', 'h']) {
    const inp = qs('#draw-prop-' + key);
    if (inp) inp.addEventListener('change', () => applyPropertyField(key, inp.value));
  }
  const rotateProp = qs('#draw-prop-rotate');
  if (rotateProp) rotateProp.addEventListener('change', () => applyTransformField('rotate', rotateProp.value));
  qs('#btn-insert-image').addEventListener('click', insertImage);
  qs('#btn-undo').addEventListener('click', doUndo);
  qs('#btn-redo').addEventListener('click', doRedo);
  qs('#btn-delete').addEventListener('click', deleteSelection);
  qs('#btn-clear').addEventListener('click', clearAll);
  qs('#btn-duplicate').addEventListener('click', duplicateSelection);
  qs('#btn-copy').addEventListener('click', () => copySelection(false));
  qs('#btn-cut').addEventListener('click', () => copySelection(true));
  qs('#btn-paste').addEventListener('click', pasteClip);
  qs('#btn-z-top').addEventListener('click', () => zOrder('top'));
  qs('#btn-z-up').addEventListener('click', () => zOrder('up'));
  qs('#btn-z-down').addEventListener('click', () => zOrder('down'));
  qs('#btn-z-bottom').addEventListener('click', () => zOrder('bottom'));
  qs('#btn-zoom-out').addEventListener('click', () => setZoom(zoom / 1.25));
  qs('#btn-zoom-in').addEventListener('click', () => setZoom(zoom * 1.25));
  qs('#btn-zoom-fit').addEventListener('click', fitView);
  qs('#btn-save').addEventListener('click', saveProject);
  qs('#btn-open').addEventListener('click', openProject);
  qs('#btn-export-png').addEventListener('click', () => exportImage('png'));
  qs('#btn-export-jpg').addEventListener('click', () => exportImage('jpg'));
  qs('#btn-export-svg').addEventListener('click', () => exportImage('svg'));
  const pdfBtn = qs('#btn-export-pdf');
  if (pdfBtn) pdfBtn.addEventListener('click', () => exportImage('pdf'));
  qs('#export-transparent').addEventListener('change', (e) => { qs('#export-grid').disabled = false; if (e.target.checked) { /* allowed for png/svg */ } });

  // V3.8 D1 - polygon / star parameters
  const shapeN = qs('#shape-n'), shapeInner = qs('#shape-inner');
  if (shapeN) shapeN.addEventListener('change', () => setParam('n', shapeN.value));
  if (shapeInner) shapeInner.addEventListener('change', () => setParam('inner', shapeInner.value));

  // V3.8 D2 - rotate / skew transform fields and step buttons
  const trFields = [['#tr-rotate', 'rotate'], ['#tr-skewx', 'skewX'], ['#tr-skewy', 'skewY']];
  for (const [sel, key] of trFields) {
    const inp = qs(sel);
    if (inp) inp.addEventListener('change', () => applyTransformField(key, inp.value));
  }
  document.querySelectorAll('.tr-step').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.key, step = Number(btn.dataset.step) || 0;
      if (!editableSelection().length) return;
      const limits = { rotate: [-360, 360], skewX: [-45, 45], skewY: [-45, 45] };
      const [lo, hi] = limits[key] || [-360, 360];
      applyTransform((sh) => { sh[key] = clamp((Number(sh[key]) || 0) + step, lo, hi); });
      updatePanels();
    });
  });

  // V3.8 D3 - alignment and distribution
  document.querySelectorAll('.align-btn').forEach((btn) => {
    btn.addEventListener('click', () => alignSelection(btn.dataset.align));
  });
  document.querySelectorAll('.dist-btn').forEach((btn) => {
    btn.addEventListener('click', () => distributeSelection(btn.dataset.dist));
  });
  document.querySelectorAll('.page-align-btn').forEach((btn) => {
    btn.addEventListener('click', () => alignToPage(btn.dataset.pageAlign));
  });

  // V3.8 D4 - group / ungroup
  const btnGroup = qs('#btn-group'), btnUngroup = qs('#btn-ungroup');
  if (btnGroup) btnGroup.addEventListener('click', groupSelection);
  if (btnUngroup) btnUngroup.addEventListener('click', ungroupSelection);

  // V3.8 D5 - layers
  const layerActions = [
    ['#btn-layer-new', addLayer],
    ['#btn-layer-rename', () => renameLayer(activeLayer)],
    ['#btn-layer-show', () => toggleLayerVisible(activeLayer)],
    ['#btn-layer-lock', () => toggleLayerLock(activeLayer)],
    ['#btn-layer-up', () => moveLayer(activeLayer, 1)],
    ['#btn-layer-down', () => moveLayer(activeLayer, -1)],
    ['#btn-layer-delete', () => deleteLayer(activeLayer)],
  ];
  for (const [sel, fn] of layerActions) {
    const btn = qs(sel);
    if (btn) btn.addEventListener('click', fn);
  }

  // V5.2 M2: object manager z-order fallback buttons
  const omUp = qs('#v52-om-up'), omDown = qs('#v52-om-down');
  if (omUp) omUp.addEventListener('click', () => { const sh = primary(); if (sh && isEditable(sh)) moveObjectZ(sh, 1); });
  if (omDown) omDown.addEventListener('click', () => { const sh = primary(); if (sh && isEditable(sh)) moveObjectZ(sh, -1); });
  window.addEventListener('dragend', () => { omDrag = null; });

  // V3.8 D6 - node corner / smooth
  const btnNodeCorner = qs('#btn-node-corner'), btnNodeSmooth = qs('#btn-node-smooth');
  if (btnNodeCorner) btnNodeCorner.addEventListener('click', () => setNodeSmooth(false));
  if (btnNodeSmooth) btnNodeSmooth.addEventListener('click', () => setNodeSmooth(true));

  // V3.9 DR2 - linear gradient fill
  const fillMode = qs('#effect-fill-mode'), gFrom = qs('#gradient-from'), gTo = qs('#gradient-to'), gAngle = qs('#gradient-angle');
  const applyGradient = () => {
    const g = { from: gFrom.value, to: gTo.value, angle: clamp(Math.round(Number(gAngle.value) || 0), 0, 360) };
    style.gradient = g;
    if (!fillNone.checked) { style.fillOn = true; fill.disabled = false; }
    applyStyle((s) => {
      if (canFillShape(s)) {
        if (s.fill === 'none') s.fill = style.fill;
        s.gradient = { ...g };
      }
    });
    syncEffectInputs();
  };
  if (fillMode) fillMode.addEventListener('change', () => {
    if (fillMode.value === 'gradient') {
      fillNone.checked = false; fill.disabled = false; style.fillOn = true; style.fill = fill.value;
      applyGradient();
    } else {
      style.gradient = null;
      applyStyle((s) => { delete s.gradient; });
      syncEffectInputs();
    }
    endStyleEdit();
  });
  for (const inp of [gFrom, gTo, gAngle]) {
    if (!inp) continue;
    inp.addEventListener('input', applyGradient);
    inp.addEventListener('change', () => { applyGradient(); endStyleEdit(); });
  }
  document.querySelectorAll('.grad-dir').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (gAngle) gAngle.value = btn.dataset.angle || '0';
      applyGradient();
      endStyleEdit();
    });
  });

  // V3.9 DR3 - single-color shadow
  const shadowOn = qs('#shadow-on'), shColor = qs('#shadow-color'), shBlur = qs('#shadow-blur'), shOx = qs('#shadow-ox'), shOy = qs('#shadow-oy');
  const applyShadow = () => {
    const s = { color: shColor.value, blur: Math.max(0, Number(shBlur.value) || 0), offsetX: Number(shOx.value) || 0, offsetY: Number(shOy.value) || 0 };
    style.shadow = s;
    applyStyle((sh) => { sh.shadow = { ...s }; });
    syncEffectInputs();
  };
  if (shadowOn) shadowOn.addEventListener('change', () => {
    if (shadowOn.checked) {
      if (!style.shadow) style.shadow = { color: shColor.value, blur: 8, offsetX: 2, offsetY: 3 };
      syncEffectInputs();
      applyShadow();
    } else {
      style.shadow = null;
      applyStyle((sh) => { delete sh.shadow; });
      syncEffectInputs();
    }
    endStyleEdit();
  });
  for (const inp of [shColor, shBlur, shOx, shOy]) {
    if (!inp) continue;
    inp.addEventListener('input', applyShadow);
    inp.addEventListener('change', () => { applyShadow(); endStyleEdit(); });
  }

  // V4.0 data / chart / statistics panels
  const dataSrc = qs('#data-source'), dataVar = qs('#data-variable');
  if (dataSrc) dataSrc.addEventListener('change', () => { chartSpec.source = dataSrc.value; renderSourcePanel(); syncChartPanels(); });
  if (dataVar) dataVar.addEventListener('change', () => { chartSpec.variable = dataVar.value; renderSourcePanel(); });
  const btnSrcRefresh = qs('#btn-data-refresh');
  if (btnSrcRefresh) btnSrcRefresh.addEventListener('click', () => refreshSourceMeta());
  const csvFile = qs('#csv-file'), btnCsv = qs('#btn-csv-import'), csvCol = qs('#csv-col');
  const loadCsv = () => {
    const col = Math.max(0, Math.round(Number(csvCol ? csvCol.value : 0) || 0));
    const r = parseCsvValues(csvRawText, col);
    csvValues = r.values;
    const prev = qs('#data-preview');
    if (prev) prev.textContent = csvValues.length ? `n=${csvValues.length} · [${csvValues.slice(0, 5).join(', ')}]` : 'n=0';
    if (!csvValues.length) { flash(t('draw.data_no_source'), true); return; }
    let msg = t('draw.data_loaded', { n: csvValues.length });
    if (r.skipped) msg += ' · ' + t('draw.data_skipped', { n: r.skipped });
    if (r.truncated) msg += ' · ' + t('draw.data_truncated', { n: MAX_POINTS });
    flash(msg);
    syncChartPanels();
  };
  if (btnCsv && csvFile) btnCsv.addEventListener('click', () => csvFile.click());
  if (csvFile) csvFile.addEventListener('change', () => {
    const f = csvFile.files && csvFile.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      csvRawText = String(reader.result || '');
      chartSpec.source = 'csv';
      const sel = qs('#data-source'); if (sel) sel.value = 'csv';
      renderSourcePanel();
      loadCsv();
    };
    reader.readAsText(f);
    csvFile.value = '';
  });
  if (csvCol) csvCol.addEventListener('change', () => { if (csvRawText) loadCsv(); });

  const chartBins = qs('#chart-bins'), chartKde = qs('#chart-kde'), chartCum = qs('#chart-cumulative'), chartPal = qs('#chart-palette');
  document.querySelectorAll('.chart-type-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const kind = btn.dataset.chart;
      if (!CHART_TYPES.includes(kind)) return;
      chartSpec.kind = kind;
      const sh = primary();
      if (sh && sh.type === 'chart') await refreshChart(sh, { kind });
      syncChartPanels();
    });
  });
  const syncChartParam = async (patch) => {
    Object.assign(chartSpec, patch);
    const sh = primary();
    if (sh && sh.type === 'chart' && sh.chart.kind === 'histogram') await refreshChart(sh, patch);
    syncChartPanels();
  };
  if (chartBins) chartBins.addEventListener('change', () => syncChartParam({ bins: clamp(Math.round(Number(chartBins.value) || 30), 4, 120) }));
  if (chartKde) chartKde.addEventListener('change', () => syncChartParam({ kde: chartKde.checked }));
  if (chartCum) chartCum.addEventListener('change', () => syncChartParam({ cumulative: chartCum.checked }));
  if (chartPal) chartPal.addEventListener('change', () => syncChartParam({ palette: chartPal.value }));
  const btnChartInsert = qs('#btn-chart-insert');
  if (btnChartInsert) btnChartInsert.addEventListener('click', () => insertChart());
  const btnChartRefresh = qs('#btn-chart-refresh');
  if (btnChartRefresh) btnChartRefresh.addEventListener('click', () => refreshChart());
  document.querySelectorAll('.chart-ref').forEach((cb) => cb.addEventListener('change', applyChartRefs));
  const custRef = qs('#chart-ref-custom');
  if (custRef) custRef.addEventListener('change', () => { const c = qs('.chart-ref[data-ref="custom"]'); if (c && c.checked) applyChartRefs(); });
  const fitLine = qs('#chart-fit-line');
  if (fitLine) fitLine.addEventListener('change', () => toggleChartFitLine(fitLine.checked));

  // V6.0 CorelDRAW-style menu bar (12 [data-menu]), dockers, rulers & property bar
  document.querySelectorAll('#draw-menubar [data-menu]').forEach((menu) => {
    const btn = menu.querySelector('.v41-menu-btn');
    const pop = menu.querySelector('.v41-menu-popover');
    if (!btn || !pop) return;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (menu.getAttribute('aria-disabled') === 'true') return;
      const wasOpen = menu.classList.contains('is-open');
      closeMenu();
      if (!wasOpen) { buildMenu(); menu.classList.add('is-open'); pop.hidden = false; }
    });
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('[data-menu]')) closeMenu();
  });
  document.querySelectorAll('.v41-docker-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchDocker(tab.dataset.dockerTab || tab.dataset.dockerAlias));
  });
  const collapseBtn = qs('#btn-docker-collapse');
  if (collapseBtn) collapseBtn.addEventListener('click', () => toggleDockerCollapse());
  const propRulers = qs('#v41-prop-rulers');
  if (propRulers) propRulers.addEventListener('click', () => setShowRulers(!showRulers));
  const propClearGuides = qs('#v41-prop-clear-guides');
  if (propClearGuides) propClearGuides.addEventListener('click', () => clearUserGuides());
  // V6.4 D2: #draw-prop-x/y/w/h already bind to applyPropertyField() in bindInputs(),
  // which now routes PowerClip W/H through CdrPowerClip.transform() (single source).
  // Ruler drag creates a static user guide (x = horizontal ruler, y = vertical ruler).
  for (const [sel, axis] of [['#ruler-h', 'x'], ['#ruler-v', 'y']]) {
    const el = qs(sel);
    if (!el) continue;
    el.addEventListener('pointerdown', (e) => {
      if (!showRulers || e.button !== 0) return;
      e.preventDefault();
      const st = stage.getBoundingClientRect();
      const scroll = axis === 'x' ? stage.scrollLeft : stage.scrollTop;
      const offset = axis === 'x' ? e.clientX - st.left : e.clientY - st.top;
      const origPos = clamp(Math.round((scroll + offset) / Math.max(0.05, viewScale)), 0, axis === 'x' ? W : H);
      const guide = { axis, pos: origPos };
      const startPt = toLogical(e);
      action = { type: 'guide-drag', guide, origPos, start: startPt, before: snapshot(), moved: false, created: true };
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
  }
  stage.addEventListener('scroll', paintRulers);

  // V4.2 V2: gradient type / multi-stop list / radial center offset
  const gType = qs('#v42-gradient-type'), gFx = qs('#v42-gradient-fx'), gFy = qs('#v42-gradient-fy');
  const stopHost = qs('#v42-stops-list'), stopAdd = qs('#v42-stop-add');
  const syncTypeRow = () => {
    if (gType) gType.value = style.gradient && style.gradient.type === 'radial' ? 'radial' : 'linear';
    const row = qs('#v42-radial-center');
    if (row) row.hidden = !(style.gradient && style.gradient.type === 'radial');
    const c = style.gradient && Array.isArray(style.gradient.center) ? style.gradient.center : [0, 0];
    if (gFx) gFx.value = String(Number(c[0]) || 0);
    if (gFy) gFy.value = String(Number(c[1]) || 0);
  };
  if (gType) gType.addEventListener('change', () => {
    const g = currentGradientSpec();
    setEffect('gradient', { type: gType.value, stops: g ? gradientStops(g) : undefined, center: g && g.center ? g.center : [0, 0] });
    syncTypeRow();
  });
  for (const inp of [gFx, gFy]) {
    if (!inp) continue;
    inp.addEventListener('change', () => {
      const g = currentGradientSpec();
      setEffect('gradient', { center: [clamp(Number(gFx ? gFx.value : 0), -1, 1), clamp(Number(gFy ? gFy.value : 0), -1, 1)], stops: g ? gradientStops(g) : undefined });
    });
  }
  const readStopRows = () => {
    if (!stopHost) return [];
    return Array.from(stopHost.querySelectorAll('.v42-stop-row')).map((row) => ({
      color: (row.querySelector('.v42-stop-color') || {}).value || '#bfdbfe',
      offset: clamp(Number((row.querySelector('.v42-stop-offset') || {}).value || 0) / 100, 0, 1),
    }));
  };
  if (stopAdd) stopAdd.addEventListener('click', () => {
    const g = currentGradientSpec();
    const stops = g ? gradientStops(g) : [{ offset: 0, color: '#bfdbfe' }, { offset: 1, color: '#2563eb' }];
    if (stops.length >= 8) { flash(t('draw.gradient_max_stops'), true); return; }
    let gap = -1, idx = 0;
    for (let i = 1; i < stops.length; i++) if (stops[i].offset - stops[i - 1].offset > gap) { gap = stops[i].offset - stops[i - 1].offset; idx = i; }
    stops.splice(idx, 0, { offset: Math.round(((stops[idx - 1].offset + stops[idx].offset) / 2) * 1000) / 1000, color: '#fbbf24' });
    setEffect('gradient', { stops });
  });
  if (stopHost) {
    stopHost.addEventListener('input', (e) => {
      if (!e.target.classList.contains('v42-stop-color') && !e.target.classList.contains('v42-stop-offset')) return;
      setEffect('gradient', { stops: readStopRows() }, true);
    });
    stopHost.addEventListener('change', (e) => {
      if (!e.target.classList.contains('v42-stop-color') && !e.target.classList.contains('v42-stop-offset')) return;
      setEffect('gradient', { stops: readStopRows() });
    });
    stopHost.addEventListener('click', (e) => {
      const btn = e.target.closest('.v42-stop-del');
      if (!btn) return;
      const g = currentGradientSpec();
      const stops = g ? gradientStops(g) : [{ offset: 0, color: '#bfdbfe' }, { offset: 1, color: '#2563eb' }];
      if (stops.length <= 2) { flash(t('draw.gradient_min_stops'), true); return; }
      stops.splice(Number(btn.dataset.index) || 0, 1);
      setEffect('gradient', { stops });
    });
  }
  // V4.3 D2: symbol category tabs + drag/drop onto canvas
  document.querySelectorAll('.v43-sym-cat').forEach((b) => {
    b.addEventListener('click', () => { activeSymbolCat = b.dataset.symCat || 'flow'; buildSymbolLibrary(); });
  });
  stage.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('text/v43-symbol')) e.preventDefault(); });
  stage.addEventListener('drop', (e) => {
    const id = e.dataTransfer && e.dataTransfer.getData('text/v43-symbol');
    if (!id) return;
    e.preventDefault();
    insertSymbol(id, toLogical(e));
  });
  // V5.0 M1: 7-type object filter chain
  const fKind = qs('#v50-filter-kind'), fVal = qs('#v50-filter-val'), fAdd = qs('#v50-filter-add'), fReset = qs('#v50-filter-reset');
  const setFilterDefault = () => {
    const spec = FILTER_SPECS[fKind ? fKind.value : 'blur'];
    if (fVal && spec) fVal.value = String(spec.def);
  };
  if (fKind) fKind.addEventListener('change', setFilterDefault);
  if (fAdd) fAdd.addEventListener('click', () => {
    if (!isFilterSupported()) { flash(t('draw.filter_unsupported'), true); return; }
    const kind = fKind ? fKind.value : 'blur';
    const spec = FILTER_SPECS[kind];
    const chain = currentFilterChain().concat([{ kind, value: clamp(Number(fVal ? fVal.value : spec.def) || 0, spec.min, spec.max), enabled: true }]);
    writeFilterChain(chain);
  });
  if (fReset) fReset.addEventListener('click', () => writeFilterChain([]));
  const fList = qs('#v50-filter-chain');
  if (fList) fList.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    const chk = e.target.closest('.v50-filter-enable');
    const chain = currentFilterChain();
    if (chk) {
      const i = Number(chk.dataset.index) || 0;
      if (chain[i]) chain[i].enabled = chk.checked;
      writeFilterChain(chain); return;
    }
    if (!btn) return;
    const i = Number(btn.dataset.index) || 0;
    if (btn.classList.contains('v50-filter-del')) chain.splice(i, 1);
    else if (btn.classList.contains('v50-filter-up') && i > 0) [chain[i - 1], chain[i]] = [chain[i], chain[i - 1]];
    else if (btn.classList.contains('v50-filter-down') && i < chain.length - 1) [chain[i + 1], chain[i]] = [chain[i], chain[i + 1]];
    else return;
    writeFilterChain(chain);
  });

  // V5.0 M2: drag a docked tab out >12px to create a floating docker
  let tabDrag = null;
  document.querySelectorAll('.v41-docker-tab').forEach((tab) => {
    tab.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      tabDrag = { tab: tab.dataset.dockerTab || tab.dataset.dockerAlias, sx: e.clientX, sy: e.clientY, detached: false };
    });
  });
  window.addEventListener('pointermove', (e) => {
    if (!tabDrag || tabDrag.detached) return;
    if (Math.hypot(e.clientX - tabDrag.sx, e.clientY - tabDrag.sy) > 12) {
      const f = detachDocker(tabDrag.tab, e.clientX, e.clientY);
      tabDrag.detached = !!f;
    }
  });
  window.addEventListener('pointerup', () => { tabDrag = null; });

  // V5.0 M3: multi-page navigation & operations
  const pageGo = (i) => switchPage(i);
  const bindPage = (sel, fn) => { const el = qs(sel); if (el) el.addEventListener('click', fn); };
  bindPage('#v50-page-first', () => pageGo(0));
  bindPage('#v50-page-prev', () => pageGo(activePage - 1));
  bindPage('#v50-page-next', () => pageGo(activePage + 1));
  bindPage('#v50-page-last', () => pageGo(pages.length - 1));
  bindPage('#v50-page-add', () => addPage());
  bindPage('#v50-page-dup', () => duplicatePage());
  bindPage('#v50-page-del', () => removePage());
  bindPage('#v50-page-up', () => reorderPage(activePage, activePage - 1));
  bindPage('#v50-page-down', () => reorderPage(activePage, activePage + 1));
  const pageNum = qs('#v50-page-num');
  if (pageNum) pageNum.addEventListener('change', () => { const n = Math.round(Number(pageNum.value) || 1) - 1; pageGo(n); });
  const pageName = qs('#v50-page-name');
  if (pageName) pageName.addEventListener('dblclick', () => {
    const inp = h('input', { class: 'v42-page-num', style: { width: '96px' }, value: pages[activePage] ? pages[activePage].name : '' });
    pageName.textContent = ''; pageName.appendChild(inp); inp.focus(); inp.select();
    let done = false;
    const commit = (save) => {
      if (done) return; done = true;
      if (save) renamePage(activePage, inp.value);
      else renderPageBar();
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(true); else if (e.key === 'Escape') commit(false); });
    inp.addEventListener('blur', () => commit(true), { once: true });
  });
  const expAll = qs('#v50-export-all');
  if (expAll) expAll.addEventListener('change', () => { exportAllPages = expAll.checked; });

  // V5.4 M1: export scope select, DPI readout and the export-panel buttons
  const expScope = qs('#export-scope');
  if (expScope) expScope.addEventListener('change', () => { syncExportDpi(); });
  const expScale = qs('#export-scale');
  if (expScale) expScale.addEventListener('change', () => { syncExportDpi(); });
  const expTrans = qs('#export-transparent');
  if (expTrans) expTrans.addEventListener('change', () => { syncExportDpi(); });
  const expGrid = qs('#export-grid');
  if (expGrid) expGrid.addEventListener('change', () => { syncExportDpi(); });
  for (const [sel, ext] of [['#v54-export-png', 'png'], ['#v54-export-svg', 'svg'], ['#v54-export-jpg', 'jpg'], ['#v54-export-pdf', 'pdf']]) {
    const b = qs(sel);
    if (b) b.addEventListener('click', () => exportImage(ext));
  }

  // V5.4 M2: custom palette — `＋` adds the current fill/stroke, the picker adds an explicit colour
  const palAdd = qs('#v54-palette-add');
  if (palAdd) palAdd.addEventListener('click', () => { addPaletteColor(); });
  const palPick = qs('#v54-palette-pick');
  if (palPick) palPick.addEventListener('change', () => { addPaletteColor(palPick.value); });

  // V5.4 M3: snap settings block (live) + bar button that reveals it
  for (const [sel, key] of [['#v54-snap-grid', 'grid'], ['#v54-snap-objects', 'objects'], ['#v54-snap-nodes', 'nodes'], ['#v54-snap-guides', 'guides']]) {
    const el = qs(sel);
    if (el) el.addEventListener('change', () => { setSnapCfg({ [key]: el.checked }); });
  }
  const snapSizeEl = qs('#v54-snap-size');
  if (snapSizeEl) snapSizeEl.addEventListener('change', () => { setSnapCfg({ gridSize: Number(snapSizeEl.value) }); });
  const avoidEl = qs('#v64-callout-avoid');
  if (avoidEl) avoidEl.addEventListener('change', () => { setCalloutAvoidRadius(Number(avoidEl.value)); });
  const snapSettingsBtn = qs('#v54-snap-btn');
  if (snapSettingsBtn) snapSettingsBtn.addEventListener('click', () => openSnapSettings());

  // V5.2 M3: page setup control + modal dialog
  const psBtn = qs('#v52-page-setup');
  if (psBtn) psBtn.addEventListener('click', openPageSetup);
  const psPreset = qs('#v52-ps-preset'), psOrient = qs('#v52-ps-orient'), psUnit = qs('#v52-ps-unit');
  const psW = qs('#v52-ps-w'), psH = qs('#v52-ps-h');
  if (psPreset) psPreset.addEventListener('change', () => {
    const dims = PAGE_PRESETS[psPreset.value];
    if (!dims || !psW || !psH) return;
    let [pw, ph] = dims;
    if (psOrient && psOrient.value === 'landscape' && pw < ph) [pw, ph] = [ph, pw];
    if (psOrient && psOrient.value === 'portrait' && pw > ph) [pw, ph] = [ph, pw];
    psW.value = String(Math.round(toUnit(pw) * 100) / 100);
    psH.value = String(Math.round(toUnit(ph) * 100) / 100);
  });
  if (psOrient) psOrient.addEventListener('change', () => {
    if (!psW || !psH) return;
    const a = Number(psW.value), b = Number(psH.value);
    if (psOrient.value === 'landscape' && a < b) { psW.value = String(b); psH.value = String(a); }
    else if (psOrient.value === 'portrait' && a > b) { psW.value = String(b); psH.value = String(a); }
  });
  // Changing unit only affects ruler/size-tip labels, never physical geometry.
  if (psUnit) psUnit.addEventListener('change', () => {
    if (!UNIT_TO_PX[psUnit.value]) return;
    doc.unit = psUnit.value;
    paintRulers();
    syncPageSetupInputs();
  });
  const psApply = qs('#v52-ps-apply'), psCancel = qs('#v52-ps-cancel');
  if (psApply) psApply.addEventListener('click', () => {
    applyPageSetup({
      preset: psPreset && psPreset.value !== 'custom' ? psPreset.value : undefined,
      orientation: psOrient ? psOrient.value : undefined,
      unit: psUnit ? psUnit.value : undefined,
      width: psW ? Number(psW.value) : undefined,
      height: psH ? Number(psH.value) : undefined,
      background: qs('#v52-ps-bg') ? qs('#v52-ps-bg').value : undefined,
      grid: qs('#v52-ps-grid') ? qs('#v52-ps-grid').checked : undefined,
      dpi: qs('#v65-ps-dpi') ? Number(qs('#v65-ps-dpi').value) : undefined,
      colorMode: qs('#v65-ps-colormode') ? qs('#v65-ps-colormode').value : undefined,
      ...CdrPageBg.readPageSetupV2(cdrCtx),
    });
    flash('页面设置已应用');
  });
  if (psCancel) psCancel.addEventListener('click', closePageSetup);
  const psClose = qs('#v52-ps-close');
  if (psClose) psClose.addEventListener('click', closePageSetup);

  // V5.1 M4 boolean operations & M5 text-on-path
  document.querySelectorAll('.v50-bool-btn').forEach((b) => b.addEventListener('click', () => doBoolean(b.dataset.boolean)));
  // V5.3 M2: live editing of a selected textOnPath object (echo -> edit -> cache invalidate -> redraw)
  const tpEditors = [
    ['#v50-tp-text', (sh, el) => { sh.text = el.value; }],
    ['#v50-tp-dir', (sh, el) => { sh.textPath.direction = el.value === 'rtl' ? 'rtl' : 'ltr'; }],
    ['#v50-tp-side', (sh, el) => { sh.textPath.side = el.value === 'below' ? 'below' : 'above'; }],
    ['#v50-tp-offset', (sh, el) => {
      sh.textPath.startOffset = clamp((Number(el.value) || 0) / 100, 0, 1);
      const v = qs('#v50-tp-offset-val'); if (v) v.textContent = el.value + '%';
    }],
    ['#v50-tp-fit', (sh, el) => { sh.textPath.fit = el.checked; }],
    ['#v50-tp-font', (sh, el) => { sh.textPath.font = el.value; }],
    ['#v50-tp-size', (sh, el) => { sh.textPath.size = clamp(Number(el.value) || 20, 8, 160); }],
  ];
  for (const [sel, apply] of tpEditors) {
    const el = qs(sel); if (!el) continue;
    const handle = (isFinal) => {
      const sh = primary();
      if (!sh || sh.type !== 'textOnPath') return;
      beginStyleEdit();
      if (!sh.textPath) sh.textPath = {};
      sh.rev = (Number(sh.rev) || 1) + 1;
      apply(sh, el);
      const oid = chartObjId(sh);
      for (const k of Array.from(offscreenCache.keys())) if (k.includes(oid)) offscreenCache.delete(k);
      redraw();
      if (isFinal) endStyleEdit();
    };
    el.addEventListener('input', () => handle(false));
    el.addEventListener('change', () => handle(true));
  }
  const tpBind = qs('#v50-tp-bind'), tpUnbind = qs('#v50-tp-unbind');
  if (tpBind) tpBind.addEventListener('click', () => insertTextOnPath());
  if (tpUnbind) tpUnbind.addEventListener('click', () => {
    const sh = primary();
    if (!sh || sh.type !== 'textOnPath') return;
    const before = snapshot();
    const plain = { type: 'text', x: sh.x, y: sh.y + (sh.h || 40) / 2, text: sh.text,
      size: (sh.textPath && sh.textPath.size) || 20, font: (sh.textPath && sh.textPath.font) || style.font,
      stroke: sh.stroke, opacity: sh.opacity, layerId: sh.layerId, groupId: 0 };
    const i = shapes.indexOf(sh);
    if (i >= 0) shapes.splice(i, 1, plain);
    selection = [plain];
    commitHistory(before); redraw(); updatePanels();
  });
  // V5.3 M1/M2/M3: pattern fill, advanced stroke, typography, numeric transform
  const patOn = qs('#v53-pattern-on');
  const readPattern = () => normalizePattern({
    kind: (qs('#v53-pattern-kind') || {}).value || 'hatch',
    angle: Number((qs('#v53-pattern-angle') || {}).value) || 0,
    spacing: Number((qs('#v53-pattern-spacing') || {}).value) || 10,
    color: hexColor((qs('#v53-pattern-color') || {}).value, '#64748b'),
    bg: (qs('#v53-pattern-bg-on') || {}).checked ? hexColor((qs('#v53-pattern-bg') || {}).value, '') : '',
    scale: 1,
  });
  const applyPattern = (isFinal) => {
    const p = readPattern();
    style.pattern = p;
    style.patternOn = !!(patOn && patOn.checked);
    applyStyle((s) => {
      if (!canFillShape(s)) return;
      if (style.patternOn) { s.fill = 'pattern'; s.pattern = { ...p }; }
      else { if (s.fill === 'pattern') s.fill = style.fillOn ? style.fill : 'none'; delete s.pattern; }
    });
    if (isFinal) endStyleEdit();
  };
  if (patOn) patOn.addEventListener('change', () => applyPattern(true));
  for (const sel of ['#v53-pattern-kind', '#v53-pattern-angle', '#v53-pattern-spacing', '#v53-pattern-color', '#v53-pattern-bg', '#v53-pattern-bg-on']) {
    const el = qs(sel); if (!el) continue;
    el.addEventListener('input', () => applyPattern(false));
    el.addEventListener('change', () => applyPattern(true));
  }
  const strokeCtrls = [['#v53-linecap', 'lineCap'], ['#v53-linejoin', 'lineJoin'], ['#v53-miterlimit', 'miterLimit'],
    ['#v53-start-arrow', 'startArrow'], ['#v53-end-arrow', 'endArrow']];
  for (const [sel, key] of strokeCtrls) {
    const el = qs(sel); if (!el) continue;
    const handle = (isFinal) => {
      const v = key === 'miterLimit' ? clamp(Number(el.value) || 4, 1, 20) : el.value;
      style[key] = v;
      applyStyle((s) => { s[key] = v; });
      if (isFinal) endStyleEdit();
    };
    el.addEventListener('input', () => handle(false));
    el.addEventListener('change', () => handle(true));
  }
  const typoCtrls = [['#v53-text-align', 'textAlign'], ['#v53-letter-spacing', 'letterSpacing'],
    ['#v53-line-height', 'lineHeight'], ['#v53-wrap-width', 'wrapWidth'], ['#v53-text-vertical', 'vertical']];
  for (const [sel, key] of typoCtrls) {
    const el = qs(sel); if (!el) continue;
    const handle = (isFinal) => {
      const v = key === 'vertical' ? el.checked
        : key === 'textAlign' ? (['left', 'center', 'right'].includes(el.value) ? el.value : 'left')
        : key === 'lineHeight' ? clamp(Number(el.value) || 1.3, 0.6, 4)
        : key === 'letterSpacing' ? clamp(Number(el.value) || 0, -10, 80)
        : Math.max(0, Number(el.value) || 0);
      style[key] = v;
      applyStyle((s) => { if (s.type === 'text') s[key] = v; });
      if (isFinal) endStyleEdit();
    };
    el.addEventListener('input', () => handle(false));
    el.addEventListener('change', () => handle(true));
  }
  const xfCtrls = [['#v53-xf-x', 'x'], ['#v53-xf-y', 'y'], ['#v53-xf-w', 'w'], ['#v53-xf-h', 'h'],
    ['#v53-xf-rotate', 'rotate'], ['#v53-xf-skewx', 'skewX'], ['#v53-xf-skewy', 'skewY']];
  for (const [sel, key] of xfCtrls) {
    const el = qs(sel); if (!el) continue;
    el.addEventListener('change', () => {
      if (key === 'rotate' || key === 'skewX' || key === 'skewY') applyTransformField(key, el.value);
      else applyPropertyField(key, el.value);
    });
  }
  const mirrorH = qs('#v53-mirror-h'), mirrorV = qs('#v53-mirror-v');
  if (mirrorH) mirrorH.addEventListener('click', () => mirrorSelection('h'));
  if (mirrorV) mirrorV.addEventListener('click', () => mirrorSelection('v'));
  const repeatGo = qs('#v53-repeat-go');
  if (repeatGo) repeatGo.addEventListener('click', () => stepRepeat(
    Number((qs('#v53-repeat-count') || {}).value) || 1,
    Number((qs('#v53-repeat-dx') || {}).value) || 24,
    Number((qs('#v53-repeat-dy') || {}).value) || 24));

  syncTypeRow();
  syncEffectInputs();
  syncTextOnPathPanel();
  syncV53Inputs();
}

/* ------------------------------------------------------------------ keyboard */
window.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && e.shiftKey && k === 'z') { e.preventDefault(); doRedo(); return; }
  if (mod && k === 'z') { e.preventDefault(); doUndo(); return; }
  if (mod && k === 'y') { e.preventDefault(); doRedo(); return; }
  if (mod && k === 'c') { e.preventDefault(); copySelection(false); return; }
  if (mod && k === 'x') { e.preventDefault(); copySelection(true); return; }
  if (mod && k === 'v') { e.preventDefault(); pasteClip(); return; }
  if (mod && k === 'd') { e.preventDefault(); duplicateSelection(); return; }
  if (mod && e.shiftKey && k === 'g') { e.preventDefault(); ungroupSelection(); return; }
  if (mod && k === 'g') { e.preventDefault(); groupSelection(); return; }
  if (mod && k === 'a') { e.preventDefault(); selection = shapes.filter(isEditable); redraw(); updatePanels(); return; }
  if (mod && k === 's') { e.preventDefault(); saveProject(); return; }
  if (mod && k === 'o') { e.preventDefault(); openProject(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
  if (e.key === 'Enter' && action && action.type === 'polyline') {
    e.preventDefault();
    CdrTools.finishPolyline(cdrCtx);
    return;
  }
  if (e.key === 'Enter' && penSession) {
    e.preventDefault();
    closePenPath();
    return;
  }
  if (e.key === 'Escape') {
    closeMenu();
    if (CdrCopyProps.getCopyPropsMode()) { CdrCopyProps.cancelCopyProps(cdrCtx); return; }
    if (action && action.type === 'polyline') { CdrTools.finishPolyline(cdrCtx); return; }
    if (editingText) { commitTextEdit(true); return; }
    if (editingPowerClip) { doExitPowerClipEdit(); return; }
    if (penSession) { if (action) { action = null; hideSizeTip(); } finishPenPath(false); return; }
    if (action) { endPointer(e); return; }
    if (copiedStyle) { copiedStyle = null; flash(t('draw.painter_cancelled')); setTool('select'); return; }
    if (nodeMode) { nodeMode = null; updatePanels(); redraw(); return; }
    selection = []; guides = []; redraw(); updatePanels();
    return;
  }
  if (e.key.startsWith('Arrow') && selection.length) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    nudgeSelection(dx, dy);
    return;
  }
  if (!mod && TOOL_SHORTCUT[k]) { setTool(TOOL_SHORTCUT[k]); }
});
window.addEventListener('resize', () => { computeBaseScale(); applyScale(); });

/* ------------------------------------------------------------------ V6.0 B-line ctx & boot */
cdrCtx = {
  qs, h, clear, t, flash, clamp, dist,
  canvasRef: canvas, stageRef: stage, paperRef: paper,
  get shapesRef() { return shapes; },
  set shapesRef(v) { shapes = v; },
  styleRef: style,
  get selection() { return selection; },
  set selection(v) { selection = Array.isArray(v) ? v.slice() : []; },
  get tool() { return tool; },
  get zoom() { return zoom; },
  get actionRef() { return action; },
  setAction(v) { action = v; },
  get marqueeRef() { return marquee; },
  setMarquee(v) { marquee = v; },
  get viewScaleRef() { return viewScale; },
  get activeLayerRef() { return activeLayer; },
  get paperBgRef() { return PAPER_BG; },
  get showPageFxRef() { return showPageFx; },
  set showPageFxRef(v) { showPageFx = !!v; },
  get dimensions() { return { W, H, scale: viewScale, zoom, unit: doc.unit, background: PAPER_BG }; },
  get showRulers() { return showRulers; },
  get showGuides() { return showGuides; },
  get gridOn() { return gridOn; },
  get snapEnabled() { return snapOn; },
  currentPageRef: () => pages[activePage],
  snapshot, commitHistory, redraw, updatePanels, updateStatus, updateColorChips,
  setTool, switchDocker, toggleDockerCollapse, openPageSetup, closePageSetup, applyPageSetup,
  fitView, setZoom, zoomAt, toggleShowGuides, setShowRulers, clearUserGuides, openSnapSettings,
  alignSelection, distributeSelection, alignToPage, groupSelection, ungroupSelection,
  doUndo, doRedo, deleteSelection, clearAll, copySelection, pasteClip, duplicateSelection,
  zOrder, insertImage, insertTextOnPath, doBoolean, mirrorSelection, stepRepeat,
  saveProject, openProject, exportImage, openShortcutModal, drawShortcutGroups,
  beginStyleEdit, endStyleEdit, applyStyle, canFillShape, boxOf, unionBox, rectsOverlap,
  scaleShapeToBox, geomOf, setGeom, normalizeShape, syncPoints,
  topShapeAt, visibleShapes, editableSelection, isEditable, primary,
  textTypography: (sh) => sh ? { ...textTypographyOf(sh), font: sh.font || style.font, size: sh.size || style.fontSize, bold: !!sh.bold, italic: !!sh.italic } : null,
  strokeCapOf, strokeJoinOf, strokeMiterOf, effectiveArrowKind,
  styleSnapshot, applyPaletteColor, fmtUnit, typeKey,
  toolKeys: TOOL_KEYS, glyph: (name) => CdrToolIcons.icon(name),
  openOutlinePen: () => CdrOutlinePen.openOutlinePen(cdrCtx),
  openCopyProps: () => CdrCopyProps.openCopyProps(cdrCtx),
  toggleGrid: () => { gridOn = !gridOn; qs('#grid-toggle').checked = gridOn; redraw(); },
  toggleSnap: () => { snapOn = !snapOn; qs('#snap-toggle').checked = snapOn; },
  // V6.1 B-line ctx additions (all document state stays in draw.js)
  get docUnit() { return doc.unit; },
  set docUnit(v) { doc.unit = UNIT_TO_PX[v] ? v : 'px'; },
  unitToPx: UNIT_TO_PX, unitFactor, toUnit, fromUnit,
  fontStack, transformAttr, applyTransformField, applyPropertyField,
  get editingTableCell() { return editingTableCell; },
  set editingTableCell(v) { editingTableCell = v; },
  get tableSelection() { return tableSelection; },
  set tableSelection(v) { tableSelection = v; },
  get userGuidesRef() { return userGuides; },
  get pagesRef() { return pages; },
  syncPageFromState, renderPageBar, renderPageThumbs, reorderPage, paintRulers, setSnapCfg,
  insertTable: (opts) => CdrTable.insertTable(opts, cdrCtx),
  openInsertTable: () => CdrTable.openInsertTable(cdrCtx),
  closeInsertTable: () => CdrTable.closeInsertTable(),
  commitCellEdit: (cancel = false) => CdrTable.commitCellEdit(cancel, cdrCtx),
  tableOps: CdrTable.tableOps,
  tableLayout: (sh) => CdrTable.tableLayout(sh),
  effectiveCellStyle: (sh, r, c) => CdrTable.effectiveCellStyle(sh, r, c, cdrCtx),
  cellGeometry: (sh, r, c) => CdrTable.cellGeometry(sh, r, c),
  hitTableCell: (sh, x, y) => CdrTable.hitTableCell(sh, x, y),
  renderTableCanvas: (c, sh) => CdrTable.renderCanvas(c, sh, cdrCtx),
  renderTableSvg: (sh, opts) => CdrTable.renderSvg(sh, cdrCtx, opts),
  addGuide: (axis, pos, unit) => CdrGuides.addGuide(axis, pos, unit, cdrCtx),
  setGuideVisible: (idx, v) => CdrGuides.setGuideVisible(idx, v, cdrCtx),
  guideList: () => CdrGuides.guideList(cdrCtx),
  openGuidesPanel: () => CdrGuides.openGuidesPanel(cdrCtx),
  refreshGuideList: () => CdrGuides.refreshGuideList(cdrCtx),
  openTransformDocker: () => switchDocker('transform'),
  transformDockerFields: () => CdrTransformDocker.fields(cdrCtx),
  // V6.2 B-line: styles / effects / table styles ctx (all document state stays in draw.js)
  get objectStylesRef() { return objectStyles; },
  set objectStylesRef(v) { objectStyles = CdrStyles.normalizeObjectStyles(v); },
  get colorStylesRef() { return colorStyles; },
  set colorStylesRef(v) { colorStyles = CdrStyles.normalizeColorStyles(v); },
  resolveColor: (sh, target) => CdrStyles.resolveColor(sh, target, cdrCtx),
  svgEscape, startTextEdit, commitTextEdit, closeMenu,
  get editingTextRef() { return editingText; },
  get paletteColors() { return PALETTE_COLORS.slice(); },
  normalizePattern, patternTileSpec, patternTileFor, patternCanvasFill, patternSvgDef,
  openFillDialog: (tab = 'uniform') => CdrFillDialog.open(tab, cdrCtx),
  closeFillDialog: () => CdrFillDialog.close(cdrCtx),
  get activePageIndex() { return activePage; },
  loadPage, makePage,
  tableStylePresets: CdrTableStyles.TABLE_PRESETS,
  presetOf: (styleId) => CdrTableStyles.presetOf(styleId),
  setTableStyle: (styleId) => CdrTableStyles.setTableStyle(styleId, cdrCtx),
  setTableFlow: (enabled, startPage) => CdrTableStyles.setTableFlow(enabled, startPage, cdrCtx),
  reflowTable: () => CdrTableStyles.reflow(cdrCtx),
  effectOrder: CdrEffects.EFFECT_ORDER.slice(),
  // V6.4 D1/D2/D3: additive ctx accessors (all session state stays in draw.js)
  get calloutAvoidRadius() { return snapCfg.calloutAvoidRadius || 0; },
  calloutCtx, setCalloutAvoidRadius,
  setCalloutLastAnchor: (a) => { calloutLastAnchor = a ? { ...a } : { x: 0, y: 0, kind: 'none' }; },
  get editingPowerClip() { return editingPowerClip ? { ...editingPowerClip } : null; },
  set editingPowerClip(v) { editingPowerClip = v; },
  get editingPowerClipBefore() { return editingPowerClipBefore; },
  set editingPowerClipBefore(v) { editingPowerClipBefore = v; },
  get printPreviewState() { return { ...printPreviewState, pages: printPreviewState.pages.slice() }; },
  openPrintPreview, applyPrintPreview, renderPageThumbCanvas,
  // V6.5 B1–B7 additive ctx accessors (state stays in draw.js; 9 modules are pure).
  v65Session,
  get snapCfg() { return { ...snapCfg }; },
  get nodeModeRef() { return nodeMode; },
  get customPalette() { return customPalette.slice(); },
  removePaletteColor,
  setNodeSmooth, insertNode, reversePath, closePath, deleteNode, setParam,
  statusCoord: () => ({ x: cursorPt.x, y: cursorPt.y }),
  v65SyncPropGroups: (c) => CdrPropbar.syncGroups(c),
  v65OpenNewDoc: () => CdrDialogsV65.openNewDoc(cdrCtx),
  v65OpenOptions: (tab) => CdrDialogsV65.openOptions(cdrCtx, tab),
  v65RenamePage: () => CdrDialogsV65.openRenamePage(cdrCtx),
  v65Shortcuts: CdrShortcutsV65.V65_SHORTCUTS,
  setAppearance: (theme) => CdrDialogsV65.setAppearance(theme, cdrCtx),
  v65NewDocument, v65ToCurve, v65OutlineToObject, v65Effect, v65InsertSymbol,
  v65ZoomWidth, v65ZoomAll, v65Print,
  switchPage, renamePage, addPage, duplicatePage, removePage, cropTo: (rect) => CdrTools.cropTo(cdrCtx, rect),
  insertCallout: (kind, opts = {}, c) => CdrCallouts.insertCallout(kind, opts, c || cdrCtx),
  createPowerClip: (kind, ids) => CdrPowerClip.create(kind, ids || selection.map((s) => s.id), cdrCtx),
  applyPercentTransform: (copy = false) => CdrXform.applyPercentTransform(cdrCtx, copy),
  clearEffects: () => { writeFilterChain([]); },
  setV65PaletteMode: (mode) => CdrPaletteV65.setMode(mode, cdrCtx),
};

CdrChrome.mount(cdrCtx);
CdrCallouts.mount(cdrCtx);
CdrFillDialog.mount(cdrCtx);
CdrPrintPreview.mount(cdrCtx);
CdrPowerClip.mount(cdrCtx);
CdrStyles.mount(cdrCtx);
CdrEffects.mount(cdrCtx);
CdrTableStyles.mount(cdrCtx);
CdrTable.mount(cdrCtx);
CdrTransformDocker.mount(cdrCtx);
CdrGuides.mount(cdrCtx);
CdrPageSort.mount(cdrCtx);
CdrPalette.bindPaletteEvents(cdrCtx);
CdrXform.mount(cdrCtx);
CdrObjMgr.mount(cdrCtx);
CdrPageBg.mount(cdrCtx);
// V6.5 B1→B7 serial mount (9 pure modules; draw.js remains the single state source).
CdrMenuSpec.mount(cdrCtx);
CdrPropbar.mount(cdrCtx);
CdrRulers.mount(cdrCtx);
CdrDockerChrome.mount(cdrCtx);
CdrPaletteV65.mount(cdrCtx);
CdrStatusBar.mount(cdrCtx);
CdrDialogsV65.mount(cdrCtx);
CdrShortcutsV65.mount(cdrCtx);
buildTools();
CdrToolIcons.mount(cdrCtx);
buildFonts();
buildSwatches();
buildMenu();
buildPalette();
syncExportDpi();
syncSnapUi();
buildEffectPresets();
buildSymbolLibrary();
switchDocker('object');
syncRulerToggle();
layers = defaultLayers();
pages = [makePage('页面 1')];
activePage = 0;
syncPageGeometry();
bindInputs();
setTool('pen');
fitView();
renderFilterChain();
renderPageBar();
renderPageThumbs();
updatePanels();
refreshSourceMeta();
requestAnimationFrame(() => { computeBaseScale(); applyScale(); paintRulers(); });

// debug / automation hook
window.__draw = {
  get shapes() { return shapes; },
  get selection() { return selection; },
  set selection(v) { selection = Array.isArray(v) ? v.slice() : []; guides = []; redraw(); updatePanels(); },
  get selected() { return primary(); },
  get tool() { return tool; },
  get zoom() { return zoom; },
  get dimensions() { return { W, H, scale: viewScale, zoom, unit: doc.unit, background: PAPER_BG }; },
  get layers() { return layers; },
  get activeLayer() { return activeLayer; },
  get nextGroup() { return nextGroup; },
  get nodeMode() { return nodeMode; },
  get effects() {
    const g = style.gradient;
    return {
      gradient: g ? { ...g, type: g.type || 'linear', stops: gradientStops({ gradient: g }), center: g.center ? g.center.slice() : [0, 0] } : null,
      shadow: style.shadow ? { ...style.shadow } : null,
    };
  },
  get svgDefs() { return lastSvgDefs; },
  setEffect, gradientEndpoints, shadowOf, svgDefId, renderOffscreen, exportSettings,
  get transform() {
    const sh = primary();
    return sh ? { rotate: Number(sh.rotate) || 0, skewX: Number(sh.skewX) || 0, skewY: Number(sh.skewY) || 0 } : null;
  },
  setTool, doUndo, doRedo, deleteSelection, duplicateSelection, zOrder, redraw, boxOf,
  exportImage, saveProject, openProject, buildSvg, projectJson, insertImage,
  groups, polygonPoints, visibleShapes, applyTransform, alignSelection, distributeSelection,
  groupSelection, ungroupSelection, addLayer, renameLayer, toggleLayerVisible, toggleLayerLock,
  moveLayer, deleteLayer, setNodeSmooth, deleteNode, enterNodeMode, setParam, applyTransformField,
  updatePanels, renderLayerList, svgPathFromNodes, transformAttr,
  getHandles: () => (selection.length === 1 ? getHandles(selection[0]) : []),
  // V4.0 distribution chart debug/automation hooks
  get chartTypes() { return CHART_TYPES.slice(); },
  get chartObjects() {
    return shapes.filter((s) => s.type === 'chart').map((s) => ({
      name: s.name, x: s.x, y: s.y, w: s.w, h: s.h, rev: Number(s.rev) || 1,
      layerId: s.layerId || 'l1', chart: s.chart ? { ...s.chart } : null,
      stats: s.data && s.data.meta ? s.data.meta.stats || null : null,
    }));
  },
  get chartShapes() { return window.__draw.chartObjects; },
  get chartCache() { return { size: chartCanvasCache.size, keys: Array.from(chartCanvasCache.keys()) }; },
  get chartSourceMeta() { return { ...dataSourceMeta }; },
  get dataSources() { return { ...dataSourceMeta }; },
  get csvValues() { return csvValues.slice(); },
  get chartSpec() { return { ...chartSpec }; },
  insertChart, refreshChart, refreshSourceMeta, parseCsvValues,
  chartToCanvas, drawChart, themeSnap, chartDataUrlFor,
  // V4.1 CorelDRAW-style replica debug/automation hooks
  get dockerTabs() { return DOCKER_TABS.slice(); },
  get activeDocker() { return activeDocker; },
  get dockerCollapsed() { return dockerCollapsed; },
  get paletteColors() { return PALETTE_COLORS.slice(); },
  get rulers() { return { showRulers, userGuides: userGuides.map((g) => ({ ...g })) }; },
  get userGuides() { return userGuides.map((g) => ({ ...g })); },
  get guides() { return guides.map((g) => ({ ...g })); },
  get showRulers() { return showRulers; },
  get copiedStyle() { return copiedStyle ? { ...copiedStyle } : null; },
  get eyedropper() { return { active: tool === 'eyedropper', foreground: style.stroke, fill: style.fill }; },
  get formatPainter() { return { active: tool === 'painter', copiedStyle: copiedStyle ? { ...copiedStyle } : null }; },
  get foreground() { return style.stroke; },
  get background() { return style.fill; },
  switchDocker, toggleDockerCollapse, buildMenu, closeMenu, buildPalette, applyPaletteColor,
  setGuide, clearUserGuides, clearGuides: clearUserGuides, removeGuideAt, setShowRulers, paintRulers, pickColorAt,
  // V4.2 transform handles / radial gradient / page bar debug hooks
  get handles() { return getHandles(primary()).map((x) => ({ ...x })); },
  get rotateSnap() { return { ...rotateSnap }; },
  get radialGradient() { const r = radialGradientGeom(primary()); return r ? { ...r } : null; },
  get pageBar() {
    const el = qs('#v42-pagebar');
    const ctrls = el ? Array.from(el.querySelectorAll('button,input')) : [];
    return { current: activePage + 1, total: pages.length, label: `${activePage + 1} / ${pages.length}`,
      disabled: ctrls.length > 0 && ctrls.every((b) => b.disabled), count: ctrls.length };
  },
  gradientStops, radialGradientGeom, snapAngle45, v42TransformHandles,
  // V4.3 effect presets / symbol library debug hooks
  get symbolLibrary() { return { count: SYMBOL_PRESETS.length, ids: SYMBOL_PRESETS.map((p) => p.id), categories: ['flow', 'callout', 'decor', 'axis'], activeCategory: activeSymbolCat }; },
  insertSymbol,
  get effectPresets() { return EFFECT_PRESETS.map((p) => ({ id: p.id, labelKey: p.labelKey, opacity: p.opacity, gradient: p.gradient, shadow: p.shadow })); },
  applyEffectPreset,
  get dockerTabCount() { return DOCKER_TABS.length; },
  // V4.4 status/property context & read-only shortcut table
  get statusInfo() {
    return {
      page: `${activePage + 1}/${pages.length}`, layer: activeLayer, objects: shapes.length,
      selected: selection.length === 1 ? typeKey(selection[0]) : (selection.length ? String(selection.length) : null),
      coord: { x: Math.round(cursorPt.x), y: Math.round(cursorPt.y) }, zoom, tool, snap: snapOn,
    };
  },
  get propertyContext() { return propertyContextKey(); },
  get shortcutTable() { return drawShortcutGroups().flatMap((g) => g.items.map((it) => ({ keys: it.keys, labelKey: it.labelKey, category: g.labelKey }))); },
  // V5.0 M1/M2/M3 debug hooks
  get filterChain() {
    const items = editableSelection();
    return items.length === 1 ? normalizeFilterChain(items[0].filterChain) : currentFilterChain();
  },
  setFilterChain: (chain) => writeFilterChain(chain),
  get filterChainCss() { return filterCss(currentFilterChain()); },
  get filterSupported() { return isFilterSupported(); },
  get filterCache() { return { size: offscreenCache.size, keys: Array.from(offscreenCache.keys()) }; },
  get activePage() { return activePage; },
  get pages() { return { count: pages.length, active: activePage, names: pages.map((p) => p.name), shapes: pages.map((p) => (p.shapes || []).length) }; },
  addPage, duplicatePage, removePage, switchPage, reorderPage, renamePage,
  get floatDockers() { return floaters.map((f) => ({ tab: f.tab, x: f.x, y: f.y, z: f.z, minimized: f.minimized })); },
  detachDocker, dockDocker, minimizeFloater, closeFloater,
  get exportAllPages() { return exportAllPages; },
  set exportAllPages(v) { exportAllPages = !!v; const el = qs('#v50-export-all'); if (el) el.checked = exportAllPages; },
  get sdrawVersion() { return SDRAW_VERSION; },
  get dockSide() { return dockSide; },
  // V5.1 M4/M5 debug hooks
  booleanOp, doBoolean,
  get booleanOpSupported() { return true; },
  get textOnPathObjects() {
    return shapes.filter((s) => s.type === 'textOnPath').map((s) => ({
      name: s.name, text: s.text, x: s.x, y: s.y, w: s.w, h: s.h, textPath: s.textPath ? { ...s.textPath } : null,
    }));
  },
  insertTextOnPath,
  get offscreenCache() { return { size: offscreenCache.size, keys: Array.from(offscreenCache.keys()) }; },
  samplePathNodes, cumulativeArc, pointAndTangentAt,
  // V5.2 M1/M2/M3 debug hooks
  get pen() {
    return penSession ? {
      active: true, closed: !!penSession.shape.closed, dragging: !!(action && action.type === 'pen-handle'),
      nodes: penSession.shape.nodes.map((n) => ({ ...n, in: n.in ? n.in.slice() : undefined, out: n.out ? n.out.slice() : undefined })),
      points: (penSession.shape.points || []).map((p) => p.slice()),
    } : { active: false, closed: false, dragging: false, nodes: [], points: [] };
  },
  beginPenPath, addPenAnchor, closePenPath, finishPenPath, penCloseTolerance,
  canFillShape, hitShape, pointInPolygon,
  objectManagerRows, renderObjectManager, toggleObjectVisible, toggleObjectLocked, renameObject, moveObjectZ,
  get objectManager() {
    const rows = objectManagerRows();
    return { rows, renaming: !!renamingShape, tab: 'objectmgr',
      query: CdrObjMgr.getOmQuery(), typeFilter: CdrObjMgr.getOmTypeFilter(),
      matches: rows.filter(CdrObjMgr.matchesOm) };
  },
  setOmQuery: (v) => { CdrObjMgr.setOmQuery(v); renderObjectManager(); },
  setOmTypeFilter: (v) => { CdrObjMgr.setOmTypeFilter(v); renderObjectManager(); },
  centerViewOnShape: (sh) => CdrObjMgr.centerViewOnShape(cdrCtx, sh),
  get pageSetup() {
    const sz = pageSizeOf(pages[activePage]);
    return { width: W, height: H, background: PAPER_BG, unit: doc.unit,
      grid: gridOn, presetW: sz.width, presetH: sz.height,
      bgGrad: CdrPageBg.normalizeBgGrad(pages[activePage] && pages[activePage].bgGrad),
      showPageFx };
  },
  setPageSetup: applyPageSetup, openPageSetup, closePageSetup,
  syncPageGeometry, syncPageSetupInputs, pageSizeOf, fmtUnit, UNIT_TO_PX, PAGE_PRESETS,
  // V5.3 M1/M2/M3 debug hooks
  get snapEnabled() { return snapOn; },
  set snapEnabled(v) { snapOn = !!v; const el = qs('#snap-toggle'); if (el) el.checked = snapOn; },
  get snapGuides() { return guides.map((g) => ({ ...g })); },
  get showGuides() { return showGuides; },
  toggleShowGuides,
  get patternTileCache() { return { size: patternTileCache.size, keys: Array.from(patternTileCache.keys()) }; },
  normalizePattern, patternTileSpec, patternTileFor, patternCanvasFill, patternSvgDef,
  strokeCapOf, strokeJoinOf, strokeMiterOf, strokeAttrs, effectiveArrowKind, drawArrowMarker, svgArrowMarker,
  mirrorSelection, stepRepeat, cloneByOffset,
  textTypography: (sh) => {
    const s = sh || primary();
    if (!s) return null;
    return { ...textTypographyOf(s), lines: textLayout(s).lines, metrics: textMetrics(s), fontCss: fontCss(s) };
  },
  textLayout, textMetrics, textLines, syncTextOnPathPanel, syncV53Inputs,
  snapPoint, snapMoveDelta, computeMoveSnap, renderPageThumbCanvas, renderPageThumbs,
  // V5.4 M1 export scope / DPI preset hooks (exportSettings is already exposed above)
  get exportPreset() { return exportPresetOf(); },
  setExportPreset, exportPresetOf, syncExportDpi, exportRegionFor, selectionExportRegion, renderOffscreenRegion,
  // V5.4 M2 jumpable history + custom palette hooks
  jumpHistory,
  get customPalette() { return customPalette.slice(); },
  addPaletteColor, removePaletteColor, normHex,
  // V5.4 M3 snap settings hooks
  get snapCfg() { return { ...snapCfg }; },
  setSnapCfg, normalizeSnapCfg, snapCfgJson, syncSnapUi, openSnapSettings, snapGridSize,
  // V6.0 B-line debug hooks (additive only)
  menuKeys: CdrChrome.MENU_KEYS.slice(),
  toolSlots: CdrChrome.TOOL_SLOTS.length,
  get style() { return { fill: style.fill, stroke: style.stroke, fillOn: style.fillOn, opacity: style.opacity }; },
  get showPageFx() { return showPageFx; },
  setShowPageFx: (v) => { showPageFx = !!v; CdrPageBg.paintPaper(cdrCtx); return showPageFx; },
  openOutlinePen: () => CdrOutlinePen.openOutlinePen(cdrCtx),
  metricsInfo: () => CdrMetrics.metricsInfo(cdrCtx),
  get copyPropsMode() { return CdrCopyProps.getCopyPropsMode(); },
  openCopyProps: () => CdrCopyProps.openCopyProps(cdrCtx),
  cancelCopyProps: () => CdrCopyProps.cancelCopyProps(cdrCtx),
  cropTo: (rect) => CdrTools.cropTo(cdrCtx, rect),
  applyPercentTransform: (copy = false) => CdrXform.applyPercentTransform(cdrCtx, copy),
  normalizeBgGrad: CdrPageBg.normalizeBgGrad,
  // V6.1 B-line debug hooks (purely additive)
  insertTable: (opts = {}) => CdrTable.insertTable(opts, cdrCtx),
  openInsertTable: () => CdrTable.openInsertTable(cdrCtx),
  get closeInsertTable() { return CdrTable.closeInsertTable; },
  get tableObjects() {
    return shapes.filter((s) => s.type === 'table').map((s) => ({
      name: s.name, x: s.x, y: s.y, w: s.w, h: s.h, layerId: s.layerId || 'l1',
      table: CdrTable.normalizeTable(s.table),
    }));
  },
  tableOps: CdrTable.tableOps,
  tableLayout: (sh) => CdrTable.tableLayout(sh),
  hitTableCell: (sh, x, y) => CdrTable.hitTableCell(sh, x, y),
  effectiveCellStyle: (sh, r, c) => CdrTable.effectiveCellStyle(sh, r, c, cdrCtx),
  get editingTableCell() { return editingTableCell ? { ...editingTableCell } : null; },
  get tableSelection() { return tableSelection ? { ...tableSelection } : null; },
  set tableSelection(v) { tableSelection = v && typeof v === 'object' ? { ...v } : null; },
  openTransformDocker: () => switchDocker('transform'),
  get transformDocker() { return CdrTransformDocker.fields(cdrCtx); },
  addGuide: (axis, pos, unit) => CdrGuides.addGuide(axis, pos, unit, cdrCtx),
  setGuideVisible: (idx, v) => CdrGuides.setGuideVisible(idx, v, cdrCtx),
  guideList: () => CdrGuides.guideList(cdrCtx),
  openGuidesPanel: () => CdrGuides.openGuidesPanel(cdrCtx),
  reorderPages: (from, to) => reorderPage(from, to),
  // V6.2 B-line debug hooks (purely additive; all V5.4/V6.0/V6.1 keys preserved)
  get objectStyles() { return JSON.parse(JSON.stringify(objectStyles)); },
  get colorStyles() { return JSON.parse(JSON.stringify(colorStyles)); },
  resolveColor: (sh, target) => CdrStyles.resolveColor(sh, target, cdrCtx),
  createObjectStyle: (opts = {}) => CdrStyles.createObjectStyle(cdrCtx, opts),
  applyObjectStyle: (id) => CdrStyles.applyObjectStyle(id, cdrCtx),
  updateObjectStyle: (id) => CdrStyles.updateObjectStyle(id, cdrCtx),
  deleteObjectStyle: (id) => CdrStyles.deleteObjectStyle(id, cdrCtx),
  renameObjectStyle: (id, name) => CdrStyles.renameObjectStyle(id, name, cdrCtx),
  addColorStyle: (name, color) => CdrStyles.addColorStyle(name, color, cdrCtx),
  setColorStyle: (name, color) => CdrStyles.setColorStyle(name, color, cdrCtx),
  renameColorStyle: (oldName, name) => CdrStyles.renameColorStyle(oldName, name, cdrCtx),
  deleteColorStyle: (name) => CdrStyles.deleteColorStyle(name, cdrCtx),
  get shapeEffects() { return CdrEffects.shapeEffects(cdrCtx); },
  effectOrder: CdrEffects.EFFECT_ORDER.slice(),
  clampEffects: (raw) => CdrEffects.clampEffects(raw),
  effectExpand: (sh) => CdrEffects.expand(sh || primary(), cdrCtx),
  setEffectEx: (kind, params) => CdrEffects.setEffectEx(kind, params, cdrCtx),
  clearEffects: () => CdrEffects.clearEffects(cdrCtx),
  get tableStylePresets() { return CdrTableStyles.TABLE_PRESETS.map((p) => ({ ...p })); },
  setTableStyle: (styleId) => CdrTableStyles.setTableStyle(styleId, cdrCtx),
  setTableFlow: (enabled, startPage) => {
    const before = snapshot();
    const ok = CdrTableStyles.setTableFlow(enabled, startPage, cdrCtx);
    if (ok) commitHistory(before);
    return ok;
  },
  reflowTable: () => {
    const before = snapshot();
    const res = CdrTableStyles.reflow(cdrCtx);
    commitHistory(before);
    return res;
  },
  // V6.3 B-line debug hooks (purely additive; all V5.4/V6.0/V6.1/V6.2 keys preserved)
  calloutKinds: CdrCallouts.CALLOUT_KINDS.slice(),
  insertCallout: (kind, opts = {}) => CdrCallouts.insertCallout(kind, opts, cdrCtx),
  calloutGeometry: (sh) => (sh ? CdrCallouts.geometry(sh) : null),
  get calloutShapes() {
    return shapes.filter((s) => s && s.type === 'callout').map((s) => JSON.parse(JSON.stringify(s)));
  },
  get editingCallout() {
    return editingText && editingText.type === 'callout'
      ? { id: editingText.id, kind: editingText.callout && editingText.callout.kind,
        text: CdrCallouts.textOf(editingText) }
      : null;
  },
  openFillDialog: (tab = 'uniform') => CdrFillDialog.open(tab, cdrCtx),
  closeFillDialog: () => CdrFillDialog.close(cdrCtx),
  applyFill: (spec) => CdrFillDialog.applyFill(spec, cdrCtx),
  get fillDialog() { return CdrFillDialog.dialogState(); },
  resolveObjectStyle: (id) => CdrStyles.resolveObjectStyle(id, cdrCtx),
  reparentObjectStyle: (id, parent) => CdrStyles.reparentObjectStyle(id, parent, cdrCtx),
  setObjectStyleField: (id, patch) => CdrStyles.setObjectStyleField(id, patch, cdrCtx),
  styleFolders: () => CdrStyles.styleFolders(cdrCtx),
  diffStyle: (derived, base) => CdrStyles.diffStyle(derived, base),
  checkInheritance: (id, parent) => CdrStyles.checkInheritance(cdrCtx.objectStylesRef || [], id, parent),
  propagateStyleTree: (rootId) => CdrStyles.propagateStyleTree(cdrCtx, rootId),
  // V6.4 B-line debug hooks (purely additive; all V5.4–V6.3 keys preserved)
  printPreview: () => ({
    open: printPreviewState.open, imposition: printPreviewState.imposition,
    pages: printPreviewState.pages.slice(), range: printPreviewState.range,
    zoom: printPreviewState.zoom, tableRows: printPreviewState.tableRows,
    headerRepeated: printPreviewState.headerRepeated,
  }),
  openPrintPreview, applyPrintPreview,
  get powerClipShapes() {
    return shapes.filter((s) => s && s.type === 'powerclip').map((s) => JSON.parse(JSON.stringify(s)));
  },
  createPowerClip: (kind, ids) => CdrPowerClip.create(kind, ids || selection.map((s) => s.id), cdrCtx),
  extractPowerClip: (id) => CdrPowerClip.extract(id, cdrCtx),
  get editingPowerClip() { return editingPowerClip ? { ...editingPowerClip } : null; },
  enterPowerClipEdit: (id) => doEnterPowerClipEdit(id || (primary() && primary().id)),
  exitPowerClipEdit: () => doExitPowerClipEdit(),
  powerClipGeometry: (sh) => (sh ? CdrPowerClip.geometry(sh) : null),
  anchorSnap: (pt, alt = false) => CdrCallouts.anchorSnap(pt, calloutCtx(!!alt)),
  avoidLead: (points, opts = {}) => CdrCallouts.avoidLead(points, {
    ...calloutCtx(!!(opts && opts.alt)),
    ...(opts && opts.calloutAvoidRadius !== undefined ? { calloutAvoidRadius: opts.calloutAvoidRadius } : {}),
  }),
  calloutSnap: () => ({
    radius: snapCfg.calloutAvoidRadius || 0,
    lastAnchor: { ...calloutLastAnchor },
    lastAvoidPoints: calloutLastAvoidPoints.map((p) => ({ ...p })),
  }),
  setCalloutAvoidRadius,
  // V6.5 purely additive debug keys (478+ existing keys untouched)
  v65MenuSpecs: Object.keys(CdrMenuSpec.MENU_SPECS_V65).map((key) => ({
    key, items: CdrMenuSpec.MENU_SPECS_V65[key].map((it) => ({
      key: it.key, shortcut: it.shortcut, sep: !!it.sep, sub: it.sub || null, checked: !!it.checked,
    })),
  })),
  v65Shortcuts: CdrShortcutsV65.V65_SHORTCUTS,
  v65ToolIcons: Object.keys(CdrToolIcons.TOOL_SVG),
  v65PropGroup: () => CdrPropbar.syncGroups(cdrCtx),
  v65DockerChrome: () => CdrDockerChrome.state(cdrCtx),
  v65Palette: (mode) => ({ mode: mode || v65Session.paletteMode,
    names: CdrPaletteV65.names(mode || v65Session.paletteMode), count: 32 }),
  setV65PaletteMode: (mode) => CdrPaletteV65.setMode(mode, cdrCtx),
  v65Appearance: (theme) => (theme ? CdrDialogsV65.setAppearance(theme, cdrCtx) : v65Session.appearance),
  v65Status: () => CdrStatusBar.formatStatus(cdrCtx),
  v65Session: () => ({ ...v65Session, rulerOrigin: { ...v65Session.rulerOrigin } }),
};
