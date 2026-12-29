// V6.2 D3: CorelDRAW table style preset library (12 presets) and cross-page table flow.
// Pure module: document state lives in draw.js; reflow(ctx) is explicit & never called
// from syncPageFromState() (D-62-11 anti-recursion rule).

/** 12 presets: light / medium / dark families, 4 each. */
export const TABLE_PRESETS = [
  { id: 0, family: 'light', name: '浅色 · 清雅', nameKey: 'cdr.tbl_style_light1',
    headerBg: '#e2e8f0', headerFg: '#0f172a', bandBg: '#f8fafc', borderColor: '#cbd5e1', cellBg: '#ffffff' },
  { id: 1, family: 'light', name: '浅色 · 湖蓝', nameKey: 'cdr.tbl_style_light2',
    headerBg: '#dbeafe', headerFg: '#1e3a8a', bandBg: '#eff6ff', borderColor: '#93c5fd', cellBg: '#ffffff' },
  { id: 2, family: 'light', name: '浅色 · 薄荷', nameKey: 'cdr.tbl_style_light3',
    headerBg: '#d1fae5', headerFg: '#065f46', bandBg: '#ecfdf5', borderColor: '#6ee7b7', cellBg: '#ffffff' },
  { id: 3, family: 'light', name: '浅色 · 暖杏', nameKey: 'cdr.tbl_style_light4',
    headerBg: '#fef3c7', headerFg: '#92400e', bandBg: '#fffbeb', borderColor: '#fcd34d', cellBg: '#ffffff' },
  { id: 4, family: 'medium', name: '中等 · 商务', nameKey: 'cdr.tbl_style_medium1',
    headerBg: '#2563eb', headerFg: '#ffffff', bandBg: '#eff6ff', borderColor: '#93c5fd', cellBg: '#ffffff' },
  { id: 5, family: 'medium', name: '中等 · 森绿', nameKey: 'cdr.tbl_style_medium2',
    headerBg: '#2e9e5b', headerFg: '#ffffff', bandBg: '#ecfdf5', borderColor: '#86efac', cellBg: '#ffffff' },
  { id: 6, family: 'medium', name: '中等 · 琥珀', nameKey: 'cdr.tbl_style_medium3',
    headerBg: '#d97706', headerFg: '#ffffff', bandBg: '#fffbeb', borderColor: '#fcd34d', cellBg: '#ffffff' },
  { id: 7, family: 'medium', name: '中等 · 靛紫', nameKey: 'cdr.tbl_style_medium4',
    headerBg: '#7c3aed', headerFg: '#ffffff', bandBg: '#f5f3ff', borderColor: '#c4b5fd', cellBg: '#ffffff' },
  { id: 8, family: 'dark', name: '深色 · 石墨', nameKey: 'cdr.tbl_style_dark1',
    headerBg: '#0f172a', headerFg: '#f8fafc', bandBg: '#1e293b', borderColor: '#475569', cellBg: '#334155' },
  { id: 9, family: 'dark', name: '深色 · 午夜蓝', nameKey: 'cdr.tbl_style_dark2',
    headerBg: '#1e3a8a', headerFg: '#ffffff', bandBg: '#172554', borderColor: '#3b82f6', cellBg: '#1e293b' },
  { id: 10, family: 'dark', name: '深色 · 墨绿', nameKey: 'cdr.tbl_style_dark3',
    headerBg: '#064e3b', headerFg: '#ecfdf5', bandBg: '#022c22', borderColor: '#34d399', cellBg: '#111827' },
  { id: 11, family: 'dark', name: '深色 · 酒红', nameKey: 'cdr.tbl_style_dark4',
    headerBg: '#7f1d1d', headerFg: '#fef2f2', bandBg: '#450a0a', borderColor: '#f87171', cellBg: '#1f2937' },
];

const EMPTY_CELL = {
  text: '', fill: '', borders: null, borderColor: '', borderWidth: 0, borderStyle: '',
  style: { bold: false, italic: false, color: '', align: '', size: 0, font: '' },
};

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, Number(v))); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function rowSum(rows) { return (rows || []).reduce((a, b) => a + (Number(b) || 0), 0); }

/** Resolve a styleId (0..=11) to its preset, or null when unset/invalid. */
export function presetOf(styleId) {
  if (styleId === null || styleId === undefined || styleId === '') return null;
  const id = Math.round(Number(styleId));
  return TABLE_PRESETS.find((p) => p.id === id) || null;
}

export function normalizeFlow(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return { enabled: raw.enabled !== false, startPage: Math.max(0, Math.round(Number(raw.startPage) || 0)) };
}

export function normalizeFlowPart(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    index: Math.max(0, Math.round(Number(raw.index) || 0)),
    total: Math.max(1, Math.round(Number(raw.total) || 1)),
    headerRepeat: raw.headerRepeat !== false,
  };
}

/** Assign a stable document-unique tableId to a table shape. */
export function ensureTableId(sh, ctx) {
  if (sh.tableId) return sh.tableId;
  const count = (ctx && ctx.pagesRef ? ctx.pagesRef : []).reduce((n, pg) =>
    n + (pg.shapes || []).filter((s) => s && s.type === 'table' && s.tableId).length, 0);
  sh.tableId = `tbl_${count + 1}_${String(sh.id || 't').replace(/[^a-z0-9_-]/gi, '')}`;
  return sh.tableId;
}

/** Apply one of the 12 presets (or null to clear) to the selected table(s) and flow fragments. */
export function setTableStyle(styleId, ctx) {
  if (!ctx) return false;
  const id = styleId === null || styleId === undefined ? null : Math.round(clamp(styleId, 0, 11));
  const items = ctx.editableSelection ? ctx.editableSelection() : [];
  const targets = items.length
    ? items.filter((s) => s && s.type === 'table')
    : [ctx.primary && ctx.primary()].filter((s) => s && s.type === 'table');
  if (!targets.length) { ctx.flash(ctx.t('cdr.table_select_first'), true); return false; }
  const before = ctx.snapshot();
  const tids = new Set(targets.map((s) => ensureTableId(s, ctx)));
  for (const pg of (ctx.pagesRef || [])) {
    for (const sh of (pg.shapes || [])) {
      if (!sh || sh.type !== 'table') continue;
      if (!tids.has(sh.tableId) && !targets.includes(sh)) continue;
      if (id === null) delete sh.styleId;
      else sh.styleId = id;
    }
  }
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Slice a normalized table payload to rows [start, end), preserving cells & local merges. */
function sliceTable(full, start, end) {
  const t = full && typeof full === 'object' ? full : {};
  const cols = Math.max(1, Math.round(Number(t.cols) || 1));
  const rowHeights = Array.isArray(t.rowHeights) ? t.rowHeights.slice(start, end) : [];
  const cells = Array.isArray(t.cells) ? t.cells.slice(start * cols, end * cols).map((c) => clone(c || EMPTY_CELL)) : [];
  const merges = (Array.isArray(t.merges) ? t.merges : [])
    .filter((m) => m && m.r0 >= start && m.r1 < end)
    .map((m) => ({ r0: m.r0 - start, r1: m.r1 - start, c0: m.c0, c1: m.c1 }));
  return {
    ...clone(t),
    rows: end - start,
    cols,
    rowHeights,
    cells,
    merges,
    height: rowSum(rowHeights),
  };
}

/** Visible row capacity of a page given its height and existing non-flow object occupancy. */
function pageCapacity(pg, master, isStart, avgRow, ctx) {
  const pageH = Math.max(100, Number(pg.height) || (ctx.dimensions ? ctx.dimensions.H : 1000));
  const margin = 20;
  let occupied = 0;
  for (const sh of (pg.shapes || [])) {
    if (!sh || sh.visible === false || sh === master) continue;
    if (sh.tableId && sh.tableId === master.tableId) continue;
    const b = ctx.boxOf ? ctx.boxOf(sh) : null;
    if (!b) continue;
    occupied += Math.max(0, Math.min(pageH, b.y + b.h) - Math.max(0, b.y));
  }
  const top = isStart ? Math.max(margin, Number(master.y) || margin) : margin + Math.min(occupied, pageH * 0.35);
  const usable = Math.max(0, pageH - top - margin - (isStart ? 0 : occupied * 0.25));
  return Math.max(1, Math.floor(usable / Math.max(4, avgRow)));
}

/** First non-overlapping vertical position for a fragment on its target page. */
function nextFreeY(pg, part, ctx) {
  const pageH = Math.max(100, Number(pg.height) || (ctx.dimensions ? ctx.dimensions.H : 1000));
  let y = 24;
  for (const sh of (pg.shapes || [])) {
    if (!sh || sh === part || (sh.tableId && sh.tableId === part.tableId)) continue;
    const b = ctx.boxOf ? ctx.boxOf(sh) : null;
    if (b && b.y >= y && b.y < pageH) y = Math.min(Math.max(24, pageH - 40), b.y + b.h + 10);
  }
  return y;
}

/**
 * Reassemble the complete table from every flowPart (ordered by flowPart.index).
 * Called BEFORE any fragment is removed so repeated reflow() never loses rows.
 */
function reconstructFullTable(shapes) {
  const parts = shapes.slice().sort((a, b) =>
    ((a.flowPart && a.flowPart.index) || 0) - ((b.flowPart && b.flowPart.index) || 0));
  const first = parts[0] || {};
  const t0 = first.table || {};
  const cols = Math.max(1, Math.round(Number(t0.cols) || 1));
  const rowHeights = [], cells = [], merges = [];
  for (const sh of parts) {
    const t = sh.table || {};
    const n = Math.max(1, Math.round(Number(t.rows) || 0));
    const startRow = rowHeights.length;
    for (let r = 0; r < n; r++) rowHeights.push((t.rowHeights && t.rowHeights[r]) || 50);
    for (let i = 0; i < n * cols; i++) cells.push(clone((t.cells || [])[i] || EMPTY_CELL));
    for (const m of (t.merges || [])) {
      merges.push({ r0: m.r0 + startRow, r1: m.r1 + startRow, c0: m.c0, c1: m.c1 });
    }
  }
  return {
    ...clone(t0),
    rows: rowHeights.length,
    cols,
    colWidths: Array.isArray(t0.colWidths) && t0.colWidths.length ? t0.colWidths : [],
    rowHeights,
    cells,
    merges,
    height: rowSum(rowHeights),
  };
}

/** Restore a single full table and remove every flow fragment of `tid`. */
export function unflowByTableId(ctx, tid) {
  const pages = ctx.pagesRef || [];
  const parts = [];
  for (const pg of pages) {
    for (const sh of (pg.shapes || [])) {
      if (sh && sh.type === 'table' && sh.tableId === tid) parts.push({ pg, sh });
    }
  }
  if (!parts.length) return;
  parts.sort((a, b) => ((a.sh.flowPart && a.sh.flowPart.index) || 0) - ((b.sh.flowPart && b.sh.flowPart.index) || 0));
  const master = parts[0].sh;
  master.table = reconstructFullTable(parts.map((p) => p.sh));
  delete master.flow;
  delete master.flowPart;
  for (const { pg, sh } of parts) {
    if (sh === master) continue;
    const arr = pg.shapes || [];
    const k = arr.indexOf(sh);
    if (k >= 0) arr.splice(k, 1);
  }
  ctx.syncPageFromState();
}

/**
 * Explicit cross-page table reflow (pure computation + explicit sync, never recursive).
 * Row count across all parts of one tableId is conserved.
 */
export function reflow(ctx) {
  if (!ctx || !Array.isArray(ctx.pagesRef) || !ctx.pagesRef.length) return { parts: 0, totalRows: 0 };
  const pages = ctx.pagesRef;
  ctx.syncPageFromState();

  const groups = new Map();
  for (let pi = 0; pi < pages.length; pi++) {
    const pg = pages[pi];
    for (const sh of (pg.shapes || [])) {
      if (!sh || sh.type !== 'table' || !sh.flow || !sh.flow.enabled) continue;
      const tid = ensureTableId(sh, ctx);
      let g = groups.get(tid);
      if (!g) { g = { tid, master: null, startPage: pi, items: [] }; groups.set(tid, g); }
      g.items.push({ pi, sh });
      const part = normalizeFlowPart(sh.flowPart);
      if (!g.master || (part && part.index === 0)) { g.master = sh; g.startPage = pi; }
    }
  }
  // Snapshot the complete table BEFORE dropping any fragment (U273 repeated reflow).
  for (const g of groups.values()) g.full = reconstructFullTable(g.items.map((it) => it.sh));
  // Drop stale fragments of enabled flow groups before rebuilding.
  for (const g of groups.values()) {
    for (const it of g.items) {
      if (it.sh === g.master) continue;
      const arr = pages[it.pi].shapes || [];
      const k = arr.indexOf(it.sh);
      if (k >= 0) arr.splice(k, 1);
    }
  }
  // Orphan fragments whose master disabled flow are restored to a single table.
  const orphans = new Set();
  for (const pg of pages) {
    for (const sh of (pg.shapes || [])) {
      if (sh && sh.type === 'table' && sh.flowPart && sh.tableId && !groups.has(sh.tableId)) orphans.add(sh.tableId);
    }
  }
  for (const tid of orphans) unflowByTableId(ctx, tid);
  if (!groups.size && !orphans.size) return { parts: 0, totalRows: 0 };

  let totalParts = 0, totalRows = 0;
  for (const g of groups.values()) {
    const master = g.master;
    const full = g.full;
    const rows = Math.max(1, Math.min(50, Math.round(Number(full.rows) || 3)));
    const rowHeights = Array.isArray(full.rowHeights) && full.rowHeights.length >= rows
      ? full.rowHeights.slice(0, rows) : Array(rows).fill(50);
    const avgRow = Math.max(4, rowSum(rowHeights) / rows);
    // Follow the page object across reorderPage(); fall back to numeric index for legacy files.
    let startPage = master.flow.startPageId
      ? pages.findIndex((p) => p && p.id === master.flow.startPageId)
      : -1;
    if (startPage < 0) {
      startPage = clamp(Math.round(Number(master.flow.startPage === undefined ? g.startPage : master.flow.startPage)), 0, pages.length - 1);
    }
    master.flow.startPage = startPage;
    master.flow.startPageId = pages[startPage] && pages[startPage].id;
    // Master always lives on startPage (follows page reordering).
    for (const pg of pages) {
      const k = (pg.shapes || []).indexOf(master);
      if (k >= 0) pg.shapes.splice(k, 1);
    }
    if (!Array.isArray(pages[startPage].shapes)) pages[startPage].shapes = [];
    pages[startPage].shapes.push(master);

    const segments = [];
    let cursor = 0, pageIdx = startPage, guard = 0;
    while (cursor < rows && guard++ < 60) {
      if (pageIdx >= pages.length) {
        const np = ctx.makePage ? ctx.makePage(`页面 ${pages.length + 1}`) : {
          id: `p_v62_${pages.length + 1}`, name: `页面 ${pages.length + 1}`,
          width: (ctx.dimensions && ctx.dimensions.W) || 1600,
          height: (ctx.dimensions && ctx.dimensions.H) || 1000,
          shapes: [], layers: [{ id: 'l1', name: 'draw.layer_default', visible: true, locked: false }],
          activeLayer: 'l1', nextGroup: 1, userGuides: [], showRulers: true, background: '#ffffff',
        };
        pages.push(np);
      }
      const cap = pageCapacity(pages[pageIdx], master, pageIdx === startPage, avgRow, ctx);
      const take = Math.min(cap, rows - cursor);
      segments.push({ pageIdx, start: cursor, end: cursor + take });
      cursor += take;
      pageIdx += 1;
    }
    totalRows += rows;
    totalParts += segments.length;
    segments.forEach((seg, idx) => {
      const part = idx === 0 ? master : cloneFragment(master, `${g.tid}_f${idx}`);
      part.tableId = g.tid;
      part.flow = { enabled: true, startPage, startPageId: pages[startPage] && pages[startPage].id, totalRows: rows };
      part.flowPart = { index: idx, total: segments.length, headerRepeat: true };
      part.table = sliceTable(full, seg.start, seg.end);
      part.h = rowSum(part.table.rowHeights);
      if (idx > 0) {
        part.x = clamp(Number(master.x) || 24, 0, Math.max(0,
          (Number(pages[seg.pageIdx].width) || (ctx.dimensions ? ctx.dimensions.W : 1600)) - (Number(part.w) || 100)));
        part.y = nextFreeY(pages[seg.pageIdx], part, ctx);
      }
      const arr = pages[seg.pageIdx].shapes || (pages[seg.pageIdx].shapes = []);
      if (arr.indexOf(part) < 0) arr.push(part);
    });
  }
  syncAfterReflow(ctx);
  return { parts: totalParts, totalRows };
}

function cloneFragment(master, id) {
  const copy = clone(master);
  copy.id = id;
  copy.name = `${master.name || '表格'} 续`;
  delete copy.groupId;
  delete copy.locked;
  return copy;
}

function syncAfterReflow(ctx) {
  ctx.syncPageFromState();
  if (ctx.loadPage) ctx.loadPage(ctx.activePageIndex !== undefined ? ctx.activePageIndex : 0);
  if (ctx.renderPageBar) ctx.renderPageBar();
  if (ctx.renderPageThumbs) ctx.renderPageThumbs();
  if (ctx.redraw) ctx.redraw();
  if (ctx.updatePanels) ctx.updatePanels();
}

/** Enable or disable cross-page flow on the selected table (one undo step by caller). */
export function setTableFlow(enabled, startPage, ctx) {
  if (!ctx) return false;
  const sh = ctx.primary && ctx.primary();
  if (!sh || sh.type !== 'table') { ctx.flash(ctx.t('cdr.table_select_first'), true); return false; }
  const tid = ensureTableId(sh, ctx);
  if (enabled) {
    const pages = ctx.pagesRef || [];
    const sp = clamp(Math.round(Number(startPage === undefined || startPage === null
      ? (ctx.activePageIndex !== undefined ? ctx.activePageIndex : 0) : startPage)), 0, Math.max(0, pages.length - 1));
    sh.flow = { enabled: true, startPage: sp, startPageId: pages[sp] && pages[sp].id };
    reflow(ctx);
  } else {
    delete sh.flow;
    unflowByTableId(ctx, tid);
    syncAfterReflow(ctx);
  }
  return true;
}

/** Echo flow state into the table properties modal when it is open. */
export function syncPanels(ctx) {
  if (!ctx || !ctx.qs) return;
  const sh = ctx.primary && ctx.primary();
  const isTable = !!(sh && sh.type === 'table');
  const flowOn = ctx.qs('#v62-tbl-flow-on');
  const flowPage = ctx.qs('#v62-tbl-flow-page');
  if (flowOn) { flowOn.disabled = !isTable; flowOn.checked = !!(isTable && sh.flow && sh.flow.enabled); }
  if (flowPage) {
    flowPage.disabled = !isTable || !(sh.flow && sh.flow.enabled);
    const sp = (ctx.pagesRef || []).findIndex((p) => p.shapes && p.shapes.includes(sh));
    if (document.activeElement !== flowPage) flowPage.value = String(Math.max(0, sp >= 0 ? sp : (ctx.activePageIndex || 0)));
  }
  document.querySelectorAll('.v62-tbl-style-btn').forEach((b) => {
    b.classList.toggle('is-on', isTable && Number(b.dataset.styleId) === Number(sh.styleId));
  });
}

/** Mount hook: keeps ctx reference for context whitelist / modal sync. */
export function mount(ctx) {
  if (!ctx) return;
  window.__cdrTableStylesCtx = ctx;
}
