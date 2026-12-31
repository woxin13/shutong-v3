// V6.4 D1 (T06): CorelDRAW multi-page imposition print preview.
// Pure view state only — never touches document state, undoStack or .sdraw.
// The single source of truth is #draw-print-output; preview tiles are cloneNode(true) mirrors.

export const IMPOSITIONS = [1, 2, 4, 6, 9];
export const MIN_ZOOM = 25;
export const MAX_ZOOM = 200;

const GRID_COLS = { 1: 1, 2: 2, 4: 2, 6: 3, 9: 3 };
const PAGE_WIDTH = 480;

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function esc(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Parse a 1-based page range ('all' | '1-3,5' | '2') into an ordered page-number array.
 * Returns null on any invalid / out-of-bounds token so the caller can reject atomically.
 */
export function parseRange(range, pageCount) {
  const n = Math.floor(num(pageCount, 0));
  if (n <= 0) return null;
  const raw = String(range === undefined || range === null ? 'all' : range).trim().toLowerCase();
  if (!raw || raw === 'all' || raw === '*') {
    return Array.from({ length: n }, (_, i) => i + 1);
  }
  const out = [];
  const seen = new Set();
  for (const part of raw.split(',')) {
    const tok = part.trim();
    if (!tok) return null;
    if (/^\d+$/.test(tok)) {
      const v = Math.floor(Number(tok));
      if (v < 1 || v > n) return null;
      if (!seen.has(v)) { seen.add(v); out.push(v); }
    } else if (/^\d+-\d+$/.test(tok)) {
      const [a, b] = tok.split('-').map((x) => Math.floor(Number(x)));
      if (a < 1 || b > n || a > b) return null;
      for (let v = a; v <= b; v++) {
        if (!seen.has(v)) { seen.add(v); out.push(v); }
      }
    } else return null;
  }
  return out.length ? out : null;
}

/** Read-only cross-page table flow segments reconstructed from existing flow fragments. */
export function tableFlowOf(ctx = {}) {
  const pages = Array.isArray(ctx.pagesRef) ? ctx.pagesRef : [];
  const groups = new Map();
  pages.forEach((pg, pi) => {
    for (const sh of (pg && pg.shapes) || []) {
      if (!sh || sh.type !== 'table' || !(sh.flow && sh.flow.enabled)) continue;
      const tid = sh.tableId || '__flow_table__';
      if (!groups.has(tid)) groups.set(tid, []);
      groups.get(tid).push({ pi, sh, part: (sh.flowPart && sh.flowPart.index) || 0,
        headerRepeat: sh.flowPart ? sh.flowPart.headerRepeat !== false : true });
    }
  });
  const byPage = new Map();
  let totalRows = 0;
  let rowCursor = 0;
  let headerRepeated = false;
  for (const items of groups.values()) {
    items.sort((a, b) => (a.part - b.part) || (a.pi - b.pi));
    const cols = Math.max(1, Math.floor(num(items[0] && items[0].sh.table && items[0].sh.table.cols, 1)));
    let firstPartOnPage = new Set();
    for (const it of items) {
      const t = (it.sh && it.sh.table) || {};
      const rows = Math.max(0, Math.floor(num(t.rows, 0)));
      const cells = Array.isArray(t.cells) ? t.cells : [];
      const rowList = [];
      for (let r = 0; r < rows; r++) {
        const rowCells = [];
        for (let c = 0; c < cols; c++) {
          const cell = cells[r * cols + c];
          rowCells.push(cell && cell.text !== undefined ? String(cell.text) : '');
        }
        rowList.push({ rowNo: rowCursor + r + 1, cells: rowCells });
      }
      if (!byPage.has(it.pi)) byPage.set(it.pi, []);
      const repeatHeader = it.headerRepeat !== false && !firstPartOnPage.has(it.pi);
      if (repeatHeader) firstPartOnPage.add(it.pi);
      if (rowList.length) {
        if (rowList.length > 1 || items.length > 1) headerRepeated = headerRepeated || repeatHeader;
        byPage.get(it.pi).push({
          tableId: it.sh.tableId || '__flow_table__',
          partIndex: it.part,
          headerRepeat: repeatHeader,
          header: rowList[0].cells.slice(),
          rows: rowList,
          cols,
        });
      }
      rowCursor += rows;
      totalRows += rows;
    }
  }
  return { byPage, totalRows, headerRepeated: groups.size > 0 && headerRepeated };
}

/** Pure layout computation; returns null when the range is invalid (atomic rejection). */
export function build(opts = {}, ctx = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const imposition = IMPOSITIONS.includes(Math.floor(num(o.imposition, 1))) ? Math.floor(num(o.imposition, 1)) : 1;
  const range = String(o.range === undefined || o.range === null ? 'all' : o.range);
  const zoom = Math.round(clamp(num(o.zoom, 100), MIN_ZOOM, MAX_ZOOM));
  const pages = parseRange(range, (ctx.pagesRef || []).length);
  if (!pages) return null;
  const flow = tableFlowOf(ctx);
  const cols = GRID_COLS[imposition] || 1;
  const rows = Math.ceil(pages.length / cols);
  const tileScale = clamp((218 / PAGE_WIDTH) * (zoom / 100), 0.1, 1.25);
  return {
    open: !!o.open,
    imposition, range, zoom, pages,
    tableRows: flow.totalRows,
    headerRepeated: flow.headerRepeated,
    flow,
    grid: { cols, rows, tileScale },
  };
}

function buildFlowTableDom(segments, doc, t) {
  if (!segments || !segments.length) return null;
  const wrap = doc.createElement('div');
  wrap.className = 'v64-print-table';
  for (const seg of segments) {
    const title = doc.createElement('div');
    title.className = 'v64-print-table-title';
    title.textContent = t('cdr.print_preview_table') + ' · ' + seg.partIndex;
    wrap.appendChild(title);
    const tbl = doc.createElement('table');
    tbl.className = 'v64-print-tbl';
    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    hr.className = 'v64-print-tr is-head';
    const th0 = doc.createElement('th');
    th0.textContent = '#';
    hr.appendChild(th0);
    for (const cell of seg.header) {
      const th = doc.createElement('th');
      th.textContent = cell;
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    tbl.appendChild(thead);
    const tbody = doc.createElement('tbody');
    for (const row of seg.rows) {
      const tr = doc.createElement('tr');
      tr.className = 'v64-print-tr';
      tr.dataset.rowNo = String(row.rowNo);
      const td0 = doc.createElement('td');
      td0.className = 'v64-print-rowno';
      td0.textContent = String(row.rowNo);
      tr.appendChild(td0);
      for (const cell of row.cells) {
        const td = doc.createElement('td');
        td.textContent = cell;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    wrap.appendChild(tbl);
  }
  return wrap;
}

/**
 * Write canonical pages into #draw-print-output and build the imposition grid
 * exclusively by cloning those same page nodes. Returns the computed state or null.
 */
export function render(opts = {}, ctx = {}) {
  const state = build(opts, ctx);
  if (!state) return null;
  const doc = typeof document !== 'undefined' ? document : null;
  if (!doc) return state;
  const host = doc.getElementById('draw-print-output');
  const grid = doc.getElementById('v64-print-grid');
  if (!host) return state;
  const t = typeof ctx.t === 'function' ? ctx.t : (k) => k;
  const pages = ctx.pagesRef || [];
  host.textContent = '';
  host.dataset.zoom = String(state.zoom);
  host.style.setProperty('--print-zoom', String(state.zoom / 100));
  const canonical = [];

  for (const pageNo of state.pages) {
    const pg = pages[pageNo - 1] || {};
    const pageEl = doc.createElement('div');
    pageEl.className = 'v64-print-page';
    pageEl.dataset.page = String(pageNo);
    pageEl.style.setProperty('--page-scale', String(state.zoom / 100));
    const head = doc.createElement('div');
    head.className = 'v64-print-page-head';
    head.textContent = `${t('cdr.print_preview_page')} ${pageNo} / ${pages.length} · ${pg.name || ''}`;
    pageEl.appendChild(head);
    const view = doc.createElement('div');
    view.className = 'v64-print-page-view';
    try {
      const cv = typeof ctx.renderPageThumbCanvas === 'function' ? ctx.renderPageThumbCanvas(pg) : null;
      if (cv && cv.toDataURL) {
        const img = doc.createElement('img');
        img.className = 'v64-print-page-img';
        img.alt = `p${pageNo}`;
        img.src = cv.toDataURL('image/png');
        view.appendChild(img);
      }
    } catch { /* rendering a page must never throw into the caller */ }
    pageEl.appendChild(view);
    const flowTable = buildFlowTableDom(state.flow.byPage.get(pageNo - 1), doc, t);
    if (flowTable) pageEl.appendChild(flowTable);
    host.appendChild(pageEl);
    canonical.push(pageEl);
  }

  if (grid) {
    grid.textContent = '';
    grid.style.setProperty('--cols', String(state.grid.cols));
    grid.style.setProperty('--tile-scale', String(state.grid.tileScale));
    grid.dataset.imposition = String(state.imposition);
    for (const src of canonical) {
      const tile = doc.createElement('div');
      tile.className = 'v64-print-tile';
      tile.dataset.page = src.dataset.page;
      const mirror = src.cloneNode(true);
      mirror.removeAttribute('id');
      tile.appendChild(mirror);
      grid.appendChild(tile);
    }
  }
  const info = doc.getElementById('v64-pp-info');
  if (info) {
    info.textContent = `${state.pages.length} ${t('cdr.print_preview_unit_page')} · ${state.imposition}/${t('cdr.print_preview_unit_sheet')}`
      + ` · ${state.tableRows} ${t('cdr.print_preview_unit_row')}`;
  }
  return state;
}

/** Toggle the body-mounted preview overlay (pure view state). */
export function open(isOpen, opts = {}, ctx = {}) {
  const el = typeof document !== 'undefined' ? document.getElementById('v64-print-preview') : null;
  if (el) el.hidden = !isOpen;
  if (isOpen) return render(opts, ctx);
  return build(opts, ctx);
}

/** Bind preview controls; all mutations are delegated to ctx.applyPrintPreview / ctx.openPrintPreview. */
export function mount(ctx) {
  if (!ctx || typeof document === 'undefined') return;
  const $ = (s) => document.getElementById(s);
  const imp = $('v64-pp-imposition'), range = $('v64-pp-range'), zoom = $('v64-pp-zoom');
  const closeBtn = $('v64-pp-close'), printBtn = $('v64-pp-print');
  const propBtn = $('v64-prop-print-preview');
  if (propBtn) propBtn.addEventListener('click', () => ctx.openPrintPreview(true));
  if (imp) imp.addEventListener('change', () => ctx.applyPrintPreview({ imposition: Number(imp.value) }));
  if (range) range.addEventListener('change', () => ctx.applyPrintPreview({ range: range.value }));
  if (zoom) zoom.addEventListener('change', () => ctx.applyPrintPreview({ zoom: Number(zoom.value) }));
  if (closeBtn) closeBtn.addEventListener('click', () => ctx.openPrintPreview(false));
  if (printBtn) printBtn.addEventListener('click', () => {
    try { window.print(); } catch { /* printing unavailable in headless host */ }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ctx.printPreviewState && ctx.printPreviewState.open) {
      ctx.openPrintPreview(false);
    }
  });
}
