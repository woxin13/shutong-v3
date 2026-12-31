// Raw-data editor (data-configuration step): Excel-style grid over the active dataset.
// Shares the editor drawer CSS (.editor-drawer/.eg-*) and the SheetModel backend (raw_* commands).

import { h, qs, clear, clamp } from '../dom.js';
import { state, patch } from '../store.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { toast, confirmDialog, pushLayer, openPopover, closePopover } from '../layers.js';
import { call } from '../api.js';
import * as A from '../actions.js';
import {
  makeFilterState, attachFilterButton, openFuncMenu, attachNameBox, openGoToModal,
  applyCtx, openBorderMenu, openValidationMenu, openFreezeMenu, openSplitMenu,
  RIBBON_TABS, buildRibbon, switchRibbonTab, selectionSummary, buildStatusBar, buildSheetTabBar, openFillMenu,
  openFindAllPanel, openPrintPreview, openFreezeQuickMenu,
  CELL_STYLES, filterPresets, openStyleGallery, openPasteOptions, openCfManager,
  tracePrecedents, paintTraceLayer, openShortcutModal, EXCEL_SHORTCUT_GROUPS,
  openPivotModal, renderPivotView,
} from '../editor/gridui.js';
import {
  colLetter, inRange, transposeBlock, extractFormulaRefs, expandRef,
  buildPivot, pivotFingerprint, aggregate, PIVOT_AGGS,
} from '../editor/gridkit.js';
import { computeCf, CF_COLORS } from '../editor/cf.js';
import { ACT_LABELS, RIBBON_TAB_ALL, getActiveRibbonTab, makeActions, wpsIconCount, wpsRibbon } from '../editor/xl/actions.js';
import { visWidths, visWidth, visOffsets, hiddenSet, nextVisibleRow, nextVisibleCol } from '../editor/xl/geom.js';
import { applyCellExtras } from '../editor/xl/grid_v6.js';
import { openHideMenu, openCellContextMenu, showMiniToolbar, isMiniToolbarVisible, setMiniToolbarVisible, miniToolbarItems,
  PASTE_DROP_ITEMS, AUTOSUM_DROP_ITEMS } from '../editor/xl/modals.js';
import { buildEditBar } from '../editor/xl/chrome.js';
import { tableStyleOf } from '../editor/xl/tablestyle.js';
import { bindBorderPaint, setBorderPaint, clampBorderWidth } from '../editor/xl/border_paint.js';
import { bindZoomWheel, zoomAtPoint } from '../editor/xl/zoom_wheel.js';

const ROW_H = 30;
const HEAD_H = 30;
const ROWNUM_W = 46;
const MAX_PAGE = 5000;

export async function openRawEditor() {
  if (!state.schema || state.schema.cols === 0) { toast(t('raw.no_data'), 'warn'); return; }
  let meta;
  try { meta = await call('raw_open'); } catch (e) { toast(Root_err(e), 'err'); return; }

  let cols = meta.cols || [];
  let rowsData = [];
  let total = meta.row_count || 0;
  let widths = (meta.col_w && meta.col_w.length ? meta.col_w : [150]).slice();
  let sel = { r0: 1, c0: 1, r1: 1, c1: 1 };
  let anchor = { r: 1, c: 1 };
  let active = { r: 1, c: 1 };
  let editing = null; // { r, c, input }
  let patchInfo = { n_edits: meta.n_edits || 0, undo_depth: meta.undo_depth || 0, redo_depth: meta.redo_depth || 0 };
  let clip = null;
  let found = [];
  let foundIdx = -1;
  let dragSel = null;
  let dragFill = null;
  let closed = false;
  let widthUser = {};
  let loading = false;
  let filterState = makeFilterState();  // T1: drawer-local filters, destroyed on close
  let nameBoxCtl = null;                // T6: name box controller
  let freeze = { rows: 0, cols: 0 };    // V3.9 SH1: frozen leading rows / cols
  let cfRules = [];                     // V3.9 SH1: conditional formatting rules
  let cfView = new Map();               // "r:c" → {kind,bg,bar,barColor}
  let validations = [];                 // V3.9 SH1: validation rules
  let merges = [];                      // V3.9 SH1: merged regions
  let appliedStyle = null;              // V3.9: last style patch applied (debug hook)
  let splitPreview = null;              // V3.9: last split preview (debug hook)
  let menuRid = 0;                      // V3.9: shared-menu request id
  let rawZoom = 1;                      // V4.1: view state, never written to .stproj
  let statusCtx = null;
  let findAllState = { total: 0, visible: 0, rows: [], panel: null }; // V4.2 V4
  let printPreviewState = { active: false };                          // V4.2 V6
  let pasteOptionState = { lastMode: null, button: null };            // V4.3 X2
  let traceState = { active: false, refs: [], precedents: [], dependents: [], activeCell: null }; // V4.4 F3
  let pivotState = { active: false, spec: null, stale: false, result: null, fingerprint: '' }; // V5.1 M6
  // V6.0 session state + V6.1 E1/E2/E3 persisted / view state
  let hidden = {
    rows: Array.isArray(meta.hidden?.rows) ? meta.hidden.rows.map(Number) : [],
    cols: Array.isArray(meta.hidden?.cols) ? meta.hidden.cols.map(Number) : [],
  };
  let hiddenPersisted = { rows: hidden.rows.slice(), cols: hidden.cols.slice() };
  let pendingHidden = 0;
  let hiddenPersistSeq = 0;
  let tableFormats = Array.isArray(meta.table_formats) ? meta.table_formats.map((tf) => ({ range: (tf.range || []).map(Number), style: Number(tf.style) })) : [];
  let previewTableStyle = null;
  let borderWidth = 1;
  let borderPaintMode = 'off';
  let borderPaintOpts = { edges: 'outer', color: '#334155', style: 'solid', width: 1 };
  let showFormulas = false;
  let autoSave = false;
  let qatItems = ['save', 'undo', 'redo'];
  let viewMode = 'normal';
  let printOpts = { margins: 'normal', orient: 'portrait', paper: 'A4', scale: 100, gridlines: true, titles: false, repeatRows: false, printHidden: false };
  let showComments = true;
  let calcManual = false;
  let xlActions = null;
  let rowOffsets = [0];

  /** V6.1 E1: adopt backend-echoed hidden dims without re-issuing a set command. */
  const adoptHidden = (h) => {
    if (!h || pendingHidden > 0) return;
    const maxR = Math.max(1, total), maxC = Math.max(1, cols.length);
    const clean = (list, max) => Array.from(new Set((list || []).map(Number)
      .filter((x) => Number.isInteger(x) && x >= 1 && x <= max))).sort((a, b) => a - b);
    const rows = clean(h.rows, maxR), cs = clean(h.cols, maxC);
    if (rows.length >= maxR || cs.length >= maxC) return;
    hidden = { rows, cols: cs };
    hiddenPersisted = { rows: rows.slice(), cols: cs.slice() };
  };
  const persistHidden = (rows, cols) => {
    const seq = ++hiddenPersistSeq;
    pendingHidden++;
    call('raw_hidden_set', { rows, cols }).then((pt) => {
      pendingHidden = Math.max(0, pendingHidden - 1);
      if (closed || seq !== hiddenPersistSeq) return;
      if (pt && pt.ok && pt.hidden) {
        hiddenPersisted = { rows: (pt.hidden.rows || []).map(Number), cols: (pt.hidden.cols || []).map(Number) };
      }
    }).catch(() => { pendingHidden = Math.max(0, pendingHidden - 1); });
  };
  function setRawZoom(z) {
    rawZoom = clamp(Math.round(z * 100) / 100, 0.1, 4);
    if (gridEl) gridEl.style.zoom = String(rawZoom);
    if (statusCtx && statusCtx.syncZoom) statusCtx.syncZoom(rawZoom);
  }
  const menuCtx = () => ({
    nr: normRange(), freeze, patchCall,
    rid: ++menuRid, currentRid: () => menuRid,
  });

  const totalW = () => ROWNUM_W + visWidths(widths, hidden.cols).reduce((a, b) => a + b, 0);
  const colX = (ci) => ROWNUM_W + visWidths(widths, hidden.cols).slice(0, ci - 1).reduce((a, b) => a + b, 0);
  const rowH = (r) => (hiddenSet(hidden.rows).has(r) ? 0 : ROW_H);
  const rebuildRowOffsets = () => { rowOffsets = visOffsets(total, () => ROW_H, hidden.rows); };
  const rowY = (r) => HEAD_H + (rowOffsets[Math.max(0, r - 1)] || 0);
  const rowSpanH = (r0, r1) => (rowOffsets[Math.max(0, r1)] || 0) - (rowOffsets[Math.max(0, r0 - 1)] || 0);
  const setHidden = (hiddenRows, hiddenCols) => {
    // D-08/D-09: shared guard with E2 UI path — clamp to valid bounds and keep >=1 visible row/col.
    // Do not shadow the outer worksheet `cols` array with the hidden-columns argument.
    const maxR = Math.max(1, total), maxC = Math.max(1, cols.length);
    const clean = (list, max) => Array.from(new Set((list || []).map(Number)
      .filter((x) => Number.isInteger(x) && x >= 1 && x <= max))).sort((a, b) => a - b);
    const nextRows = clean(hiddenRows, maxR), nextCols = clean(hiddenCols, maxC);
    if (nextRows.length >= maxR || nextCols.length >= maxC) return false;
    const changed = nextRows.join() !== hidden.rows.join() || nextCols.join() !== hidden.cols.join();
    hidden = { rows: nextRows, cols: nextCols };
    rebuildRowOffsets(); clampSelection(); paintHead(); paintWindow(); paintSelection();
    if (changed) persistHidden(nextRows, nextCols);
    return true;
  };
  const effectiveTableFormats = () => {
    if (previewTableStyle === null || previewTableStyle === undefined) return tableFormats;
    const nr = normRange();
    return [...tableFormats, { range: [nr.r0 - 1, nr.c0 - 1, nr.r1 - 1, nr.c1 - 1], style: previewTableStyle }];
  };
  /** V6.1 E3: raw border-paint controller (initialized after normRange below). */
  let borderPaintState = null;
  function setBorderPaintMode(mode) { return borderPaintState ? setBorderPaint(borderPaintState, mode) : 'off'; }
  function rawZoomAt(z, anchorX, anchorY) {
    if (typeof anchorX === 'number' && typeof anchorY === 'number') {
      return zoomAtPoint(gridEl, { zoom: () => rawZoom, setZoom: setRawZoom }, z, anchorX, anchorY);
    }
    setRawZoom(z);
    return rawZoom;
  }
  const shiftX = (c) => colX(c) + (c <= freeze.cols ? gridEl.scrollLeft : 0);
  const shiftY = (r) => rowY(r) + (r <= freeze.rows ? gridEl.scrollTop : 0);
  const cellRef = (r, c) => colLetter(c) + r;
  const cellOf = (r, c) => (rowsData[r - 1] ? (rowsData[r - 1].cells[c - 1] ?? '') : '');
  const rawOf = (r, c) => (rowsData[r - 1] && rowsData[r - 1].raws ? rowsData[r - 1].raws[c - 1] : null);
  const markOf = (r, c) => (rowsData[r - 1] && rowsData[r - 1].marks ? rowsData[r - 1].marks[c - 1] : 0);
  const normRange = () => ({ r0: Math.min(sel.r0, sel.r1), c0: Math.min(sel.c0, sel.c1), r1: Math.max(sel.r0, sel.r1), c1: Math.max(sel.c0, sel.c1) });
  borderPaintState = {
    mode: 'off', gridEl: null, overlay: null, rect: null,
    getSel: normRange,
    setSel: (s) => { sel = { r0: s.r0, c0: s.c0, r1: s.r1, c1: s.c1 }; paintSelection(); },
    getOpts: () => ({ ...borderPaintOpts, width: borderWidth }),
    getGeometry: () => ({ colX, rowY, rowH: () => ROW_H, visWidth: (c) => visWidth(widths, c, hidden.cols) }),
    isProtected: () => false,
    commit: (rect, mode, opts) => {
      const edges = mode === 'erase' ? 'none' : (opts.edges || 'outer');
      return callPatch('raw_border', {
        r0: rect.r0, c0: rect.c0, r1: rect.r1, c1: rect.c1,
        edges, color: opts.color || '#334155', style: opts.style || 'solid',
        width: clampBorderWidth(opts.width ?? borderWidth),
      });
    },
    repaint: () => paintWindow(),
    onModeChange: (mode) => {
      borderPaintMode = mode;
      statusCtx?.syncPaintMode?.(mode);
      if (mode !== 'off') toast(t(mode === 'draw' ? 'xl.border_paint_on' : 'xl.border_erase_on'), 'info');
    },
  };
  const clampCell = (r, c) => ({ r: clamp(r, 1, Math.max(1, total)), c: clamp(c, 1, cols.length) });

  function Root_err(e) { return (e && e.message) || String(e); }
  const norm = (s) => String(s || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');

  /* ---------------- DOM ---------------- */
  const editBarCtx = {};
  const bar = buildEditBar(editBarCtx);
  const nameBox = editBarCtx.nameBox;
  const formula = editBarCtx.formula;
  const undoBtn = h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'undo', xlInline: '1', xlLegacyDisabled: '1' }, title: t('xl.qat_undo'), html: icon('undo', 16), onclick: () => doUndo() });
  const redoBtn = h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'redo', xlInline: '1', xlLegacyDisabled: '1' }, title: t('xl.qat_redo'), html: icon('redo', 16), onclick: () => doRedo() });

  const toolBtn = (label, title, fn, cls = 'ed-btn', act = null) => h('button', { class: cls, title, dataset: act ? { act, xlInline: '1' } : undefined, onclick: fn }, label);
  const statEl = h('span', { class: 'ed-stats small dim' });
  const filterStatus = h('span', { class: 'ed-filter-status small dim' }, '');
  const controls = {
    insert_row: toolBtn(t('editor.insert_row'), t('editor.insert_row'), () => doInsertRow(), 'ed-btn', 'insert_row'),
    delete_row: toolBtn(t('editor.delete_row'), t('editor.delete_row'), () => doDeleteRow(), 'ed-btn', 'delete_row'),
    insert_col: toolBtn(t('editor.insert_col'), t('editor.insert_col'), () => doInsertCol(), 'ed-btn', 'insert_col'),
    delete_col: toolBtn(t('editor.delete_col'), t('editor.delete_col'), () => doDeleteCol(), 'ed-btn', 'delete_col'),
    sort_asc: toolBtn('A→Z', t('editor.sort_asc'), () => doSort(true), 'ed-btn', 'sort_asc'),
    sort_desc: toolBtn('Z→A', t('editor.sort_desc'), () => doSort(false), 'ed-btn', 'sort_desc'),
    copy: toolBtn(t('editor.copy'), t('editor.copy') + ' (Ctrl+C)', () => doCopy(false), 'ed-btn', 'copy'),
    cut: toolBtn(t('editor.cut'), t('editor.cut') + ' (Ctrl+X)', () => doCopy(true), 'ed-btn', 'cut'),
    paste: toolBtn(t('editor.paste'), t('editor.paste') + ' (Ctrl+V)', () => doPaste(), 'ed-btn', 'paste'),
    find: toolBtn(t('editor.find'), t('editor.find') + ' (Ctrl+F)', () => toggleFind(true), 'ed-btn', 'find'),
    // V3.9 SH1/SH2: style (no numfmt), border, validation, freeze, and split.
    style: h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.style'), dataset: { act: 'style', xlInline: '1' }, onclick: (e) => openRawStyleMenu(e.currentTarget) }, t('editor.style')),
    border: h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.border'), dataset: { act: 'border', xlInline: '1' }, onclick: (e) => openBorderMenu(e.currentTarget, { ...menuCtx(), cmd: 'raw_border', onPaintMode: (m) => setBorderPaintMode(m), onBorderOpts: (o) => { borderPaintOpts = { ...o }; borderWidth = clampBorderWidth(o.width); } }) }, t('editor.border')),
    valid: h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.valid'), dataset: { act: 'validation', xlInline: '1' }, onclick: (e) => openValidationMenu(e.currentTarget, { ...menuCtx(), cmd: 'raw_validation_add', cmdClear: 'raw_validation_clear' }) }, t('editor.valid')),
    freeze: h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.freeze'), dataset: { act: 'freeze', xlInline: '1' }, onclick: (e) => openFreezeMenu(e.currentTarget, { ...menuCtx(), cmd: 'raw_freeze' }) }, t('editor.freeze')),
    split: h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.split'), dataset: { act: 'split', xlInline: '1' }, onclick: (e) => doSplit(e.currentTarget) }, t('editor.split')),
    func: h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.func'), dataset: { act: 'func', xlInline: '1' }, onclick: (e) => openFuncMenu(e.currentTarget, insertFunction) }, t('editor.func')),
    goto: toolBtn(t('editor.goto'), t('editor.goto') + ' (F5)', () => doGoTo(), 'ed-btn', 'goto'),
  };
  controls.validation = controls.valid; // DSL uses `validation` (data-act="validation"); raw H5 contract
  let gridLinesOn = true;
  const handlers = {
    ...Object.fromEntries(Object.entries(controls).map(([k, el]) => [k, () => el.click()])),
    series: () => openFillMenu(qs('.editor-ribbon [data-act="series"]') || bar, ribbonCtx),
    grid: () => { gridLinesOn = !gridLinesOn; gridEl.classList.toggle('no-grid', !gridLinesOn); },
    zoom_in: () => setRawZoom(rawZoom + 0.1),
    zoom_out: () => setRawZoom(rawZoom - 0.1),
  };
  controls.series = toolBtn(t('editor.fill_series'), t('editor.fill_series'), () => handlers.series(), 'ed-btn', 'series');
  controls.grid = toolBtn(t('editor.grid_lines'), t('editor.grid_lines'), () => handlers.grid(), 'ed-btn', 'grid');
  controls.print_preview = toolBtn(t('editor.print_preview'), t('editor.print_preview'), () => handlers.print_preview(), 'ed-btn', 'print_preview');
  controls.freeze_quick = h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.freeze_quick'), dataset: { act: 'freeze_quick' },
    onclick: (e) => handlers.freeze_quick(e.currentTarget) }, t('editor.freeze_quick'));
  controls.style_gallery = h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.style_gallery'), dataset: { act: 'style_gallery', xlInline: '1' },
    onclick: (e) => handlers.style_gallery(e.currentTarget) }, t('editor.style_gallery'));
  controls.cf = h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.cf'), dataset: { act: 'cf', xlInline: '1' },
    onclick: (e) => handlers.cf(e.currentTarget) }, t('editor.cf'));
  handlers.style_gallery = (el) => openStyleGallery(el || qs('.editor-ribbon [data-act="style_gallery"]'), {
    mode: 'raw', cmd: 'raw_style', nr: normRange(), patchCall, onApplied: () => {},
  });
  handlers.cf = (el) => openRawCfMenu(el || qs('.editor-ribbon [data-act="cf"]'));
  controls.transpose = toolBtn(t('editor.transpose'), t('editor.transpose'), () => doTranspose(), 'ed-btn', 'transpose');
  controls.trace_precedents = toolBtn(t('editor.trace_precedents'), t('editor.trace_precedents'), () => toggleTrace(), 'ed-btn', 'trace_precedents');
  controls.trace_clear = toolBtn(t('editor.trace_clear'), t('editor.trace_clear'), () => clearTrace(), 'ed-btn', 'trace_clear');
  controls.shortcuts = toolBtn(t('editor.shortcuts'), t('editor.shortcuts'), () => openShortcutModal({ groups: EXCEL_SHORTCUT_GROUPS }), 'ed-btn', 'shortcuts');
  handlers.print_preview = () => {
    printPreviewState.active = true;
    openPrintPreview({
      getRowsData: () => rowsData, cols, widths, title: t('editor.sheet_raw'),
      visibleRows: filterState,
      printHidden: () => !!printOpts.printHidden,
      hidden: () => hidden,
      onClose: () => { printPreviewState.active = false; },
    });
  };
  handlers.freeze_quick = (el) => openFreezeQuickMenu(el || qs('.editor-ribbon [data-act="freeze_quick"]'), {
    cmd: 'raw_freeze', freeze, patchCall, onApplied: () => {},
  });
  const qatSaveBtn = h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'qat-save', xlInline: '1' }, title: t('xl.qat_save'), html: icon('save', 16), onclick: () => doApply() });
  const qatExportBtn = h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'qat-export', xlInline: '1' }, title: t('xl.qat_export'), html: icon('export', 16), onclick: () => doApply() });
  const qatCustomBtn = h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'qat-custom' }, title: t('xl.act_qat_custom') }, '▾');
  const syncQat = () => {
    qatSaveBtn.hidden = !qatItems.includes('save');
    undoBtn.hidden = !qatItems.includes('undo');
    redoBtn.hidden = !qatItems.includes('redo');
    qatExportBtn.hidden = !qatItems.includes('export');
  };
  syncQat();
  const ribbonCtx = {
    mode: 'raw', controls, handlers, qat: [qatSaveBtn, undoBtn, redoBtn, qatExportBtn, qatCustomBtn],
    autoSave, qatItems: () => qatItems.slice(), setQatItems: (items) => { qatItems = items.slice(); syncQat(); },
    onAutoSave: (on) => { autoSave = !!on; toast(t(on ? 'xl.status_auto_on' : 'xl.status_auto_off'), 'info'); },
    onSearch: (q) => { toggleFind(true); if (q) { findInp.value = q; runFind(); } },
    onTabClick: (id) => { if (id === 'file') ribbonCtx.syncBackstage?.(); },
    onFill: async (vals, direction) => {
      const nr = normRange();
      const block = direction === 'row' ? [vals] : vals.map((v) => [v]);
      await patchCall('raw_set_range', { row: nr.r0, col: nr.c0, block });
    },
  };
  const ribbonWrap = buildRibbon(ribbonCtx);
  const fmtbar = ribbonWrap.querySelector('.editor-ribbon');
  fmtbar.addEventListener('mousedown', () => {
    if (borderPaintMode !== 'off') setBorderPaintMode('off');
  }, true);

  const findInp = h('input', { class: 'editor-formula', placeholder: t('editor.find_ph'), spellcheck: 'false' });
  const replInp = h('input', { class: 'editor-formula', placeholder: t('editor.replace_ph'), spellcheck: 'false' });
  const caseChk = h('input', { type: 'checkbox' });
  const findStatus = h('span', { class: 'small dim' }, '');
  const findbar = h('div', { class: 'editor-find', hidden: true },
    h('span', { class: 'ed-lab' }, t('editor.find')), findInp,
    h('button', { class: 'ed-btn', title: t('editor.prev'), onclick: () => stepFind(-1) }, '◀'),
    h('button', { class: 'ed-btn', title: t('editor.next'), onclick: () => stepFind(1) }, '▶'),
    h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'find-all', xlInline: '1' }, onclick: () => doFindAll() }, t('editor.find_all')),
    h('label', { class: 'small dim row', style: { gap: '4px' } }, caseChk, t('editor.match_case')),
    h('span', { class: 'ed-lab' }, t('editor.replace')), replInp,
    toolBtn(t('editor.replace_all'), t('editor.replace_all'), () => doReplaceAll()),
    findStatus,
    h('button', { class: 'icon-btn', html: icon('close', 14), title: t('common.close'), onclick: () => toggleFind(false) }));

  const gridEl = h('div', { class: 'editor-grid', tabIndex: 0 });
  const canvas = h('div', { class: 'eg-canvas' });
  const headEl = h('div', { class: 'eg-head' });
  const selBox = h('div', { class: 'eg-selbox', hidden: true });
  const fillHandle = h('div', { class: 'eg-fillhandle', hidden: true });
  const traceLayer = h('div', { class: 'v44-trace-layer', dataset: { act: 'trace-layer' } });
  canvas.append(headEl, selBox, fillHandle, traceLayer);
  const paintRect = h('div', { class: 'v61-paint-rect', hidden: true });
  canvas.appendChild(paintRect);
  gridEl.appendChild(canvas);
  borderPaintState.gridEl = gridEl;
  borderPaintState.overlay = paintRect;
  const unbindBorderPaint = bindBorderPaint(borderPaintState);
  const unbindZoomWheel = bindZoomWheel(gridEl, {
    zoom: () => rawZoom, setZoom: setRawZoom, zoomAt: rawZoomAt,
  });

  const editBadge = h('span', { class: 'edited-badge' });
  const paintStatus = h('span', { class: 'v61-paint-status small dim', hidden: true }, '');
  statusCtx = {
    mode: 'raw', viewMode,
    left: h('span', { class: 'row', style: { gap: '10px' } }, editBadge, filterStatus, paintStatus,
      h('span', { class: 'small dim' }, t('raw.hint'))),
    right: [h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'drawer-close', xlInline: '1' }, html: icon('close', 14), title: t('xl.act_drawer_close'), onclick: () => requestClose() })],
    onZoom: setRawZoom,
    syncPaintMode: (mode) => {
      paintStatus.hidden = mode === 'off';
      paintStatus.textContent = mode === 'draw' ? t('xl.border_paint') : mode === 'erase' ? t('xl.border_paint_erase') : '';
    },
  };
  const statusbar = buildStatusBar(statusCtx);
  let sheettabbar = null;
  const pivotView = h('div', { class: 'v51-pivot-view', hidden: true });
  function paintSheetBar() {
    const next = buildSheetTabBar({
      mode: 'raw', onPivot: (act) => doPivotAction(act),
      pivotActive: pivotState.active, pivotStale: pivotState.stale,
    });
    if (sheettabbar) sheettabbar.replaceWith(next);
    sheettabbar = next;
  }
  function paintPivotView() {
    gridEl.hidden = pivotState.active;
    pivotView.hidden = !pivotState.active;
    if (pivotState.active) renderPivotView(pivotView, pivotState.result, pivotState.spec);
  }
  function doPivotAction(act) {
    if (act === 'create') {
      openPivotModal({ cols, rowsData, onCreate: (spec) => {
        const res = buildPivot(rowsData, cols, spec);
        if (!res.ok) { toast(t(res.error || 'editor.pivot_no_source'), 'warn'); return; }
        pivotState = { active: true, spec, stale: false, result: res, fingerprint: pivotFingerprint(rowsData, spec.source) };
        paintPivotView(); paintSheetBar();
      } });
    } else if (act === 'refresh') {
      if (!pivotState.spec) return;
      pivotState.result = buildPivot(rowsData, cols, pivotState.spec);
      pivotState.stale = false;
      pivotState.fingerprint = pivotFingerprint(rowsData, pivotState.spec.source);
      paintPivotView(); paintSheetBar();
    } else if (act === 'clear') {
      pivotState = { active: false, spec: null, stale: false, result: null, fingerprint: '' };
      paintPivotView(); paintSheetBar();
    }
  }
  paintSheetBar();

  const drawer = h('div', { class: 'editor-drawer editor-drawer--xl', role: 'dialog', 'aria-modal': 'true', dataset: { mode: 'raw' } },
    h('div', { class: 'drawer__edge' }), ribbonWrap, bar, findbar, gridEl, pivotView, sheettabbar, statusbar);
  const totalVisibleWidth = () => totalW();
  const visibleWidth = (c0, c1) => visWidths(widths, hidden.cols).slice(Math.max(0, c0 - 1), Math.max(0, c1)).reduce((a, b) => a + b, 0);
  const visibleHeight = (r0, r1) => (rowOffsets[Math.max(0, Math.min(total, r1))] || 0) - (rowOffsets[Math.max(0, r0 - 1)] || 0);
  xlActions = makeActions({
    mode: 'raw',
    getState: () => ({
      nr: normRange(), sel, active, total, cols, rowsData, widths, hidden, showFormulas,
      sheetNames: [], sheetActive: 0, sheetColors: [], sparklines: [], charts: [], protected: false,
      autoSave, qatItems, viewMode, zoom: rawZoom, printOpts, showComments, calcManual,
      tableFormats, borderPaint: borderPaintMode, borderWidth,
    }),
    legacyHandlers: handlers,
    menuCtx: () => ({ nr: normRange(), freeze, patchCall, rid: ++menuRid }),
    callPatch: patchCall,
    applyStyle: (patchObj, nr) => patchCall('raw_style', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, patch: patchObj }),
    setZoom: setRawZoom, setHidden,
    setAutoSave: (v) => { autoSave = !!v; ribbonCtx.syncAutoSave?.(autoSave); },
    setShowFormulas: (v) => { showFormulas = !!v; paintWindow(); paintSelection(); },
    setViewMode: (m) => { viewMode = m; gridEl.classList.toggle('view-pagelayout', m === 'pagelayout'); gridEl.classList.toggle('view-pagebreak', m === 'pagebreak'); statusCtx.syncViewMode(m); },
    setPrintOpts: (p) => { printOpts = { ...printOpts, ...p }; },
    setQatItems: ribbonCtx.setQatItems, qatItems: ribbonCtx.qatItems,
    setCalcManual: (v) => { calcManual = !!v; },
    toggleCommentTips: () => { showComments = !showComments; },
    syncBackstage: () => ribbonCtx.syncBackstage?.({ sheets: 1, rows: total, cols: cols.length, edits: patchInfo.n_edits }),
    gridEl, totalVisibleWidth, visibleWidth, visibleHeight,
    totalVisibleHeight: () => (rowOffsets[total] || total * ROW_H),
    previewTableStyle: (id) => { previewTableStyle = id; paintWindow(); },
    applyTableStyle: (id) => applyTableStyleAt(normRange(), id),
    setBorderPaint: (mode) => setBorderPaintMode(mode),
    scrollToSelection: (nr) => ensureVisible(nr.r0, nr.c0),
    repaintAll: () => { paintHead(); paintWindow(); paintSelection(); },
    rowHeight: () => ROW_H, colWidth: (c) => visWidth(widths, c, hidden.cols),
    exportEdited: doApply, exportWorkbookXlsx: doApply, doUndo, doRedo, requestClose,
    commitEdit, insertFunction, doFindAll, toggleFind,
    doPivotAction, applyPasteMode,
    toggleGrid: (force) => { gridLinesOn = force === undefined ? !gridLinesOn : !!force; gridEl.classList.toggle('no-grid', !gridLinesOn); },
    gridOn: () => gridLinesOn,
    clearFilter: () => { filterState.recompute(rowsData); syncFilterStatus(); paintWindow(); },
  });
  drawer.addEventListener('click', xlActions.dispatch);
  xlActions.syncDisabled(drawer);
  const scrim = h('div', { class: 'scrim', onclick: () => requestClose() });
  (qs('#layers') || document.body).append(scrim, drawer);
  pushLayer(() => { if (!closed) forceClose(); });

  /* ---------------- header ---------------- */
  function paintHead() {
    clear(headEl);
    const corner = h('div', { class: 'eg-hcell eg-corner', style: { width: ROWNUM_W + 'px', height: HEAD_H + 'px' }, title: t('editor.select_all') });
    corner.addEventListener('mousedown', () => selectAll());
    headEl.appendChild(corner);
    cols.forEach((cname, i) => {
      const c = i + 1;
      if (hiddenSet(hidden.cols).has(c)) return;
      const headActive = c >= normRange().c0 && c <= normRange().c1;
      const cell = h('div', { class: `eg-hcell ${c <= freeze.cols ? 'is-fcol' : ''} ${headActive ? 'is-head-active' : ''}`, style: { width: visWidth(widths, c, hidden.cols) + 'px', height: HEAD_H + 'px' }, title: cname + ' · ' + t('raw.rename'), dataset: { c: String(c) } }, h('span', { class: 'eg-hname' }, `${colLetter(c)} · ${cname}`));
      cell.addEventListener('mousedown', (e) => {
        if (e.target.classList.contains('eg-resize') || e.target.tagName === 'INPUT') return;
        if (editing) commitEdit();
        if (e.shiftKey) { sel.c1 = c; sel.r0 = 1; sel.r1 = Math.max(1, total); }
        else { anchor = { r: 1, c }; active = { r: 1, c }; sel = { r0: 1, c0: c, r1: Math.max(1, total), c1: c }; }
        paintSelection(); gridEl.focus();
      });
      cell.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openHideMenu(cell, {
          disableHideCols: hidden.cols.length >= cols.length,
          disableUnhideCols: !hidden.cols.length,
          onHideCols: () => xlActions?.xlHandlers['hide-cols']?.(cell),
          onUnhideCols: () => xlActions?.xlHandlers['unhide-cols']?.(cell),
        });
      });
      cell.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (cell.querySelector('input')) return;
        const inp = h('input', { class: 'raw-hname', value: cname, spellcheck: 'false' });
        cell.textContent = '';
        cell.appendChild(inp);
        requestAnimationFrame(() => { inp.focus(); inp.select(); });
        let done = false;
        const commit = async (save) => {
          if (done) return; done = true;
          if (!save || inp.value.trim() === cname) { paintHead(); return; }
          await patchCall('raw_rename_col', { col: i + 1, name: inp.value.trim() });
          paintHead();
        };
        inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); commit(true); } else if (ev.key === 'Escape') { ev.preventDefault(); commit(false); } });
        inp.addEventListener('blur', () => commit(true));
        inp.addEventListener('click', (ev) => ev.stopPropagation());
      });
      const rz = h('div', { class: 'eg-resize', title: '↔' });
      rz.addEventListener('mousedown', (e) => {
        e.stopPropagation(); e.preventDefault();
        const startX = e.clientX; const startW = widths[i];
        const mv = (ev) => {
          widths[i] = clamp(Math.round(startW + ev.clientX - startX), 48, 480); widthUser[i] = widths[i];
          headEl.style.width = totalW() + 'px'; headEl.querySelectorAll('.eg-hcell')[i + 1].style.width = widths[i] + 'px';
          canvas.style.width = totalW() + 'px'; paintWindow();
        };
        const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
        document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
      });
      attachFilterButton(cell, i + 1, { rowsData, filterState, onChange: applyFilterChange });
      cell.appendChild(rz);
      headEl.appendChild(cell);
    });
    headEl.style.width = totalW() + 'px';
  }

  const measureCtx = document.createElement('canvas').getContext('2d');
  function estWidth(text) {
    const s = String(text || '');
    if (measureCtx) { measureCtx.font = '12.5px "Microsoft YaHei UI","Microsoft YaHei","Segoe UI",sans-serif'; return measureCtx.measureText(s).width; }
    let w = 0; for (const ch of s) w += ch.charCodeAt(0) > 255 ? 12.5 : 7.5; return w;
  }
  function autoWidths() {
    const base = (meta.col_w && meta.col_w.length ? meta.col_w : [150]).slice();
    const next = [];
    for (let i = 0; i < Math.max(cols.length, base.length); i++) next.push(base[i] || 120);
    for (const row of rowsData.slice(0, 120)) {
      (row.cells || []).forEach((txt, ci) => {
        const need = estWidth(txt) + 26;
        if (need > (next[ci] || 0)) next[ci] = need;
      });
    }
    for (let i = 0; i < next.length; i++) next[i] = widthUser[i] || clamp(Math.round(next[i]), 56, 320);
    return next;
  }

  /* ---------------- data ---------------- */
  async function reload() {
    try {
      const pg = await call('raw_page', { offset: 0, limit: MAX_PAGE });
      rowsData = pg.rows || [];
      total = pg.total || total;
      cols = pg.cols || cols;
      adoptHidden(pg.hidden);
      if (Array.isArray(pg.table_formats)) {
        tableFormats = pg.table_formats.map((tf) => ({ range: (tf.range || []).map(Number), style: Number(tf.style) }));
      }
      merges = pg.merges || [];
      freeze = pg.freeze || { rows: 0, cols: 0 };
      cfRules = pg.cf_rules || [];
      validations = pg.validations || [];
      rebuildCfView();
      filterState.recompute(rowsData);
      syncFilterStatus();
      if (pivotState.active && pivotState.spec) {
        const fp = pivotFingerprint(rowsData, pivotState.spec.source);
        if (fp !== pivotState.fingerprint) { pivotState.stale = true; paintSheetBar(); }
        paintPivotView();
      }
      const nw = autoWidths();
      for (let i = 0; i < nw.length; i++) widths[i] = nw[i];
      rebuildRowOffsets();
      clampSelection();
      layout();
      paintHead();
      paintBadge();
    } catch (e) { toast(Root_err(e), 'err'); }
  }
  function clampSelection() {
    const maxR = Math.max(1, total), maxC = Math.max(1, cols.length);
    const fix = (p) => ({ r: clamp(p.r, 1, maxR), c: clamp(p.c, 1, maxC) });
    active = fix(active); anchor = fix(anchor);
    sel = { r0: clamp(sel.r0, 1, maxR), c0: clamp(sel.c0, 1, maxC), r1: clamp(sel.r1, 1, maxR), c1: clamp(sel.c1, 1, maxC) };
  }
  function syncFilterStatus() {
    filterStatus.textContent = filterState.filters.size
      ? t('editor.filter_status', { shown: filterState.visibleRows.length, total })
      : '';
  }
  function applyFilterChange() {
    filterState.recompute(rowsData);
    syncFilterStatus();
    paintHead();
    paintWindow();
    paintSelection();
  }
  function layout() {
    canvas.style.width = totalW() + 'px';
    canvas.style.height = HEAD_H + Math.max(1, total) * ROW_H + 'px';
  }
  function paintBadge() {
    editBadge.textContent = t('raw.edited_badge', { n: patchInfo.n_edits });
    editBadge.style.opacity = patchInfo.n_edits > 0 ? '1' : '.45';
  }
  async function applyPatchResult(pt) {
    if (!pt) return false;
    if (!pt.ok) { toast((pt.error && pt.error.message) || 'error', 'err'); return false; }
    patchInfo = { n_edits: pt.n_edits, undo_depth: pt.undo_depth, redo_depth: pt.redo_depth };
    if (pt.hidden) adoptHidden(pt.hidden);
    if (Array.isArray(pt.table_formats)) {
      tableFormats = pt.table_formats.map((tf) => ({ range: (tf.range || []).map(Number), style: Number(tf.style) }));
    }
    await reload();
    paintWindow();
    return true;
  }
  async function patchCall(cmd, args) {
    try { const pt = await call(cmd, args); const ok = await applyPatchResult(pt); return ok ? pt : null; }
    catch (e) { toast(Root_err(e), 'err'); return null; }
  }

  /** V6.1 E2: apply/clear one table style over a 1-based inclusive range (raw whitelist intact). */
  async function applyTableStyleAt(nr, styleId) {
    const id = styleId === null || styleId === undefined || styleId === '' ? null : Number(styleId);
    if (id !== null && (!Number.isInteger(id) || id < 0 || id > 11)) {
      toast(t('xl.err_table_style'), 'warn');
      return null;
    }
    previewTableStyle = null;
    const pt = await patchCall('raw_table_style_set', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, style: id });
    if (pt) toast(t(id === null ? 'xl.ts_cleared' : 'xl.ts_applied'), 'ok');
    return pt;
  }
  /** V6.1 E3: raw border-paint state is initialized in the state block above. */

  /** V3.9 SH1: raw style menu — bold/italic/align/color/bg only, never numfmt. */
  function openRawStyleMenu(anchorEl) {
    const nr = normRange();
    const patchOf = (p) => ({ r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, patch: p });
    const run = async (p) => {
      appliedStyle = { ...p };
      closePopover();
      await applyCtx({ ...menuCtx(), cmd: 'raw_style' }, patchOf(p));
    };
    const btn = (label, p) => h('button', { class: 'ed-mi', type: 'button', onclick: () => run(p) }, label);
    const items = [
      btn(t('editor.bold'), { bold: true }),
      btn(t('editor.italic'), { italic: true }),
      h('div', { class: 'ed-mi--sep' }),
      btn(t('editor.align_left'), { align: 'left' }),
      btn(t('editor.align_center'), { align: 'center' }),
      btn(t('editor.align_right'), { align: 'right' }),
      h('div', { class: 'ed-mi--sep' }),
    ];
    const colorIn = h('input', { type: 'color', class: 'ed-color', value: '#2dd4bf' });
    const bgIn = h('input', { type: 'color', class: 'ed-color', value: '#1e293b' });
    colorIn.addEventListener('change', () => run({ color: colorIn.value }));
    bgIn.addEventListener('change', () => run({ bg: bgIn.value }));
    items.push(h('label', { class: 'ed-valid-row', style: { padding: '4px 8px' } }, h('span', {}, t('editor.text_color')), colorIn));
    items.push(h('label', { class: 'ed-valid-row', style: { padding: '4px 8px' } }, h('span', {}, t('editor.fill_color')), bgIn));
    openPopover(anchorEl, h('div', { class: 'ed-menu' }, items), { width: 210 });
  }

  /** V4.3 X3: raw CF parity (4 rule types + manage rules via raw_cf_add / raw_cf_clear). */
  function openRawCfMenu(anchorEl) {
    const nr = normRange();
    const add = async (args) => {
      closePopover();
      await patchCall('raw_cf_add', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, ...args });
    };
    const items = [
      h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'cf-databar' }, onclick: () => add({ kind: 'databar' }) }, t('editor.cf_databar')),
      h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'cf-color2' }, onclick: () => add({ kind: 'color2' }) }, t('editor.cf_color2')),
      h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'cf-color3' }, onclick: () => add({ kind: 'color3' }) }, t('editor.cf_color3')),
      h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'cf-cell' }, onclick: () => add({ kind: 'cell', op: 'dup' }) }, t('editor.cf_dup')),
      h('div', { class: 'ed-mi--sep' }),
      h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'cf-mgr-manage' }, onclick: () => {
        closePopover();
        openCfManager(anchorEl, {
          mode: 'raw', cmdPrefix: 'raw', cfRules,
          getSel: normRange, patchCall,
          onRefresh: () => cfRules,
          onGotoRange: ([r0, c0, r1, c1]) => {
            sel = { r0: r0 + 1, c0: c0 + 1, r1: r1 + 1, c1: c1 + 1 };
            active = { r: r0 + 1, c: c0 + 1 }; anchor = { ...active };
            paintSelection(); gridEl.focus();
          },
        });
      } }, t('editor.cf_mgr_manage')),
      h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'cf-clear' }, onclick: async () => {
        closePopover();
        await patchCall('raw_cf_clear', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1 });
      } }, t('editor.cf_clear')),
    ];
    openPopover(anchorEl, h('div', { class: 'ed-menu' }, items), { width: 210 });
  }

  /** V3.9 SH2: split the selected column via the shared preview and one atomic set_range. */
  function doSplit(anchorEl) {
    const nr = normRange();
    openSplitMenu(anchorEl, {
      rowsData, nr, colsCount: cols.length,
      rid: ++menuRid, currentRid: () => menuRid,
      onPreview: (res) => { splitPreview = res; },
      onApply: async (block, asText) => {
        const pt = await call('raw_set_range', { row: nr.r0, col: nr.c0, block, as_text: asText });
        const ok = await applyPatchResult(pt);
        if (ok) {
          const w = Math.max(...block.map((r) => r.length));
          toast(t('editor.split_done', { n: block.length }), 'ok');
          sel = { r0: nr.r0, c0: nr.c0, r1: Math.min(total, nr.r0 + block.length - 1), c1: Math.min(cols.length, nr.c0 + w - 1) };
          active = { r: nr.r0, c: nr.c0 }; anchor = { ...active };
          paintWindow();
        }
      },
    });
  }

  function rebuildCfView() { cfView = computeCf(cfRules, rowsData); }

  /* ---------------- paint ---------------- */
  function rowNode(row) {
    const r = row.r;
    const frzRow = r <= freeze.rows;
    const headActive = r >= normRange().r0 && r <= normRange().r1;
    const el = h('div', { class: `eg-row ${frzRow ? 'is-frow' : ''} ${frzRow && r === freeze.rows ? 'is-frow-last' : ''}`, dataset: { r: String(r) }, style: { top: rowY(r) + 'px', height: rowH(r) + 'px', width: totalW() + 'px' } });
    const rn = h('div', { class: `eg-rownum ${freeze.cols > 0 ? 'is-fcol' : ''} ${headActive ? 'is-head-active' : ''}`, style: { width: ROWNUM_W + 'px' }, dataset: { r: String(r) } }, String(r));
    rn.addEventListener('mousedown', (e) => {
      if (editing) commitEdit();
      if (e.shiftKey) { sel.r1 = r; sel.c1 = cols.length; }
      else { anchor = { r, c: 1 }; active = { r, c: 1 }; sel = { r0: r, c0: 1, r1: r, c1: cols.length }; }
      paintSelection(); gridEl.focus();
    });
    rn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openHideMenu(rn, {
        disableHideRows: hidden.rows.length >= total,
        disableUnhideRows: !hidden.rows.length,
        onHideRows: () => xlActions?.xlHandlers['hide-rows']?.(rn),
        onUnhideRows: () => xlActions?.xlHandlers['unhide-rows']?.(rn),
      });
    });
    el.appendChild(rn);
    for (let ci = 1; ci <= cols.length; ci++) {
      const c = ci;
      if (hiddenSet(hidden.cols).has(c)) continue;
      const txt = row.cells ? (row.cells[c - 1] ?? '') : '';
      const rawCell = (row.raws || [])[c - 1];
      const displayTxt = showFormulas && typeof rawCell === 'string' && rawCell.startsWith('=') ? rawCell : txt;
      const mark = (row.marks || [])[c - 1] || 0;
      const st = (row.styles || [])[c - 1] || {};
      const isErr = /^#(DIV\/0!|VALUE!|REF!|NAME\?|CIRC!|NUM!)$/.test(String(txt || ''));
      const isNum = mark === 1 && /^[-+]?[0-9.eE,]+$/.test(String(txt)) && String(txt).trim() !== '';
      const frzCol = c <= freeze.cols;
      const vrules = validations.filter((v) => inRange(r, c, v.range));
      const cls = `eg-cell ${isNum ? 'num' : ''} ${mark === 2 ? 'is-formula' : ''} ${isErr ? 'is-error' : ''} ${mark === 1 ? 'is-edited' : ''} ${found.some((f) => f[0] === r && f[1] === c) ? 'is-found' : ''} ${frzRow ? 'is-frow' : ''} ${frzCol ? 'is-fcol' : ''} ${frzCol && c === freeze.cols ? 'is-fcol-last' : ''} ${vrules.length ? 'is-validated' : ''}`;
      const cell = h('div', { class: cls, style: { width: visWidth(widths, c, hidden.cols) + 'px', height: rowH(r) + 'px' }, title: String(txt ?? ''), dataset: { r: String(r), c: String(c) } },
        h('span', { class: 'eg-txt' }, displayTxt === undefined || displayTxt === null ? '' : String(displayTxt)));
      if (frzCol) cell.style.left = colX(c) + 'px';
      // V6.3 X-1: same cell right-click menu + independent mini toolbar (raw drawer parity).
      cell.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        sel = { r0: r, c0: c, r1: r, c1: c }; active = { r, c }; anchor = { r, c };
        paintSelection();
        const disabled = xlActions ? xlActions.disabledRegistry() : new Set();
        const dispatchAct = (act, el) => {
          const fn = xlActions && xlActions.xlHandlers && xlActions.xlHandlers[act];
          if (fn) { fn(controls[act] || el); return; }
          const legacy = handlers[act];
          if (legacy) { legacy(controls[act] || el); return; }
          xlActions?.xlErrors?.push('[xl] missing handler: ' + act);
        };
        const menuEl = openCellContextMenu(cell, { disabled, dispatchAct });
        showMiniToolbar(e.clientX, e.clientY, { menuEl, disabled, dispatchAct });
      });
      // V6.1 E2 cascade layer 2: table style (below explicit cell style & CF, above default grid).
      const tsLayer = tableStyleOf(r, c, effectiveTableFormats());
      if (tsLayer) {
        if (tsLayer.bg) cell.style.background = tsLayer.bg;
        if (tsLayer.color) cell.style.color = tsLayer.color;
        if (tsLayer.border) cell.style.borderColor = tsLayer.border;
      }
      // V3.9 SH1: render cell styles and borders from pg.rows[].styles.
      if (st.bold) cell.style.fontWeight = '700';
      if (st.italic) cell.style.fontStyle = 'italic';
      if (st.align) cell.style.justifyContent = st.align === 'right' ? 'flex-end' : st.align === 'center' ? 'center' : 'flex-start';
      if (st.color) cell.style.color = st.color;
      if (st.bg) cell.style.background = st.bg;
      const bd = st.borders || [false, false, false, false];
      const bc = st.border_color || st.color || '';
      const bs = st.border_style === 'dashed' ? 'dashed' : st.border_style === 'dotted' ? 'dotted' : 'solid';
      const bw = Number(st.border_width) > 0 ? `${clampBorderWidth(st.border_width)}pt` : '1px';
      const nrSel = normRange();
      if (bd[0]) cell.style.borderTop = `${bw} ${bs} ${bc}`;
      if (bd[3]) cell.style.borderLeft = `${bw} ${bs} ${bc}`;
      if (bd[2] && r === nrSel.r1) cell.style.borderBottom = `${bw} ${bs} ${bc}`;
      if (bd[1] && c === nrSel.c1) cell.style.borderRight = `${bw} ${bs} ${bc}`;
      if (tsLayer && tsLayer.filter) {
        cell.appendChild(h('span', { class: 'eg-filter-btn v61-ts-filter', title: t('xl.ts_gallery_title') }, '▾'));
      }
      // V3.9 SH1: validation dropdown + conditional formatting overlay.
      if (vrules.length) {
        cell.addEventListener('click', (e) => {
          const rect = cell.getBoundingClientRect();
          if (rect.right - e.clientX > 22) return;
          const items = [];
          for (const v of vrules) for (const it of v.items || []) if (!items.includes(it)) items.push(it);
          if (!items.length) return;
          e.stopPropagation();
          openPopover(cell, h('div', { class: 'ed-valid-list' }, items.map((it) =>
            h('button', { class: 'ed-mi', type: 'button', onclick: () => {
              closePopover();
              patchCall('raw_set', { row: r, col: c, text: it });
            } }, it))), { width: 180 });
        });
      }
      const cf = cfView.get(r + ':' + c);
      if (cf) {
        cell.dataset.cf = cf.kind;
        if (cf.bg) cell.style.background = cf.bg;
        if (cf.bar !== null && cf.bar !== undefined) {
          cell.appendChild(h('i', { class: 'eg-cf-bar', style: { width: cf.bar + '%', background: cf.barColor || CF_COLORS.databar } }));
        }
      }
      applyCellExtras(cell, { r, c, display: displayTxt, raw: rawCell, style: st, showFormulas });
      const activate = (e) => {
        if (e.button !== 0) return;
        if (editing && !(editing.r === r && editing.c === c)) commitEdit();
        if (e.shiftKey) { sel.r1 = r; sel.c1 = c; }
        else { sel = { r0: r, c0: c, r1: r, c1: c }; active = { r, c }; anchor = { r, c }; }
        dragSel = true;
        paintSelection();
        gridEl.focus();
      };
      cell.addEventListener('mousedown', activate);
      cell.addEventListener('mouseenter', () => { if (dragSel && (sel.r1 !== r || sel.c1 !== c)) { sel.r1 = r; sel.c1 = c; paintSelection(); } });
      cell.addEventListener('dblclick', () => startEdit(r, c));
      el.appendChild(cell);
    }
    return el;
  }

  function paintWindow() {
    Array.from(canvas.querySelectorAll('.eg-row')).forEach((n) => n.remove());
    const top = gridEl.scrollTop;
    const hs = hiddenSet(hidden.rows);
    let first = 1, last = Math.min(total, 1);
    for (let r = 1; r <= total; r++) {
      if ((rowOffsets[r] || 0) >= Math.max(0, top - HEAD_H)) { first = r; break; }
    }
    for (let r = first; r <= total; r++) {
      last = r;
      if ((rowOffsets[r - 1] || 0) > top + gridEl.clientHeight + 4 * ROW_H) break;
    }
    const frag = document.createDocumentFragment();
    for (let r = first; r <= last; r++) {
      if (!hs.has(r) && filterState.isVisible(r) && rowsData[r - 1]) frag.appendChild(rowNode(rowsData[r - 1]));
    }
    canvas.appendChild(frag);
    paintSelection();
    paintTrace();
  }
  function paintTrace() {
    if (!traceState.active) { clear(traceLayer); return; }
    const geom = {
      cellRect: (r, c) => (r <= rowsData.length && c <= cols.length && filterState.isVisible(r) ? { x: shiftX(c), y: shiftY(r), w: widths[c - 1] || 96, h: ROW_H } : null),
      center: (r, c) => (r <= rowsData.length && c <= cols.length && filterState.isVisible(r) ? { x: shiftX(c) + (widths[c - 1] || 96) / 2, y: shiftY(r) + ROW_H / 2 } : null),
    };
    paintTraceLayer(traceLayer, traceState, geom);
  }
  function clearTrace() {
    traceState = { active: false, refs: [], precedents: [], dependents: [], activeCell: null };
    clear(traceLayer);
    paintWindow();
  }
  function toggleTrace() {
    if (traceState.active) { clearTrace(); return; }
    traceState = { ...tracePrecedents(rowsData, active, filterState), active: true };
    paintWindow();
    const n = traceState.refs.length, m = traceState.dependents.length;
    toast(n || m ? t('editor.trace_hits', { n, m }) : t('editor.trace_none'), n || m ? 'info' : 'warn');
  }
  async function doTranspose() {
    let sys = '';
    try { sys = await navigator.clipboard.readText(); } catch (e) { sys = ''; }
    const tsv = sys || (clip ? clip.tsv : '');
    if (!tsv) { toast(t('editor.clip_empty'), 'warn'); return; }
    const block = transposeBlock(norm(tsv).split('\n').map((ln) => ln.split('\t')));
    if (!block.length) { toast(t('editor.clip_empty'), 'warn'); return; }
    const nr = normRange();
    if (nr.r0 + block.length - 1 > total || nr.c0 + block[0].length - 1 > cols.length) {
      toast(t('editor.transpose_out_of_bounds'), 'warn'); return;
    }
    const ok = await patchCall('raw_set_range', { row: nr.r0, col: nr.c0, block });
    if (ok) {
      sel = { r0: nr.r0, c0: nr.c0, r1: nr.r0 + block.length - 1, c1: nr.c0 + block[0].length - 1 };
      active = { r: nr.r0, c: nr.c0 }; anchor = { ...active };
      paintWindow(); paintSelection();
      toast(t('editor.transpose_done'), 'info');
    }
  }

  function paintSelection() {
    const nr = normRange();
    const single = nr.r0 === nr.r1 && nr.c0 === nr.c1;
    nameBox.value = single ? cellRef(active.r, active.c) : `${cellRef(nr.r0, nr.c0)}:${cellRef(nr.r1, nr.c1)}`;
    const raw = rawOf(active.r, active.c);
    const disp = cellOf(active.r, active.c);
    if (document.activeElement !== formula) formula.value = raw || disp || '';
    const x = shiftX(nr.c0), y = shiftY(nr.r0);
    let w = 0; for (let c = nr.c0; c <= nr.c1; c++) w += visWidth(widths, c, hidden.cols);
    const hgt = rowSpanH(nr.r0, nr.r1);
    selBox.hidden = false;
    selBox.style.left = x + 'px'; selBox.style.top = y + 'px'; selBox.style.width = w + 'px'; selBox.style.height = hgt + 'px';
    fillHandle.hidden = false;
    fillHandle.style.left = (x + w - 5) + 'px'; fillHandle.style.top = (y + hgt - 5) + 'px';
    Array.from(canvas.querySelectorAll('.eg-cell.is-active')).forEach((n) => n.classList.remove('is-active'));
    const ac = canvas.querySelector(`.eg-cell[data-r="${active.r}"][data-c="${active.c}"]`);
    if (ac) ac.classList.add('is-active');
    ensureVisible(active.r, active.c);
    updateStats();
  }

  function ensureVisible(r, c) {
    const y = rowY(r), x = colX(c);
    const cw = Math.max(60, visWidth(widths, c, hidden.cols));
    if (y - HEAD_H < gridEl.scrollTop) gridEl.scrollTop = Math.max(0, y - HEAD_H);
    else if (y + rowH(r) > gridEl.scrollTop + gridEl.clientHeight) gridEl.scrollTop = y + rowH(r) - gridEl.clientHeight + 2;
    if (x - ROWNUM_W < gridEl.scrollLeft) gridEl.scrollLeft = Math.max(0, x - ROWNUM_W);
    else if (x + cw > gridEl.scrollLeft + gridEl.clientWidth) gridEl.scrollLeft = x + cw - gridEl.clientWidth + 2;
  }

  function updateStats() {
    const summary = selectionSummary(rowsData, normRange(), filterState);
    statEl.textContent = t('raw.stats', { n: (normRange().r1 - normRange().r0 + 1) * (normRange().c1 - normRange().c0 + 1) });
    if (statusCtx && statusCtx.renderSummary) statusCtx.renderSummary(summary);
  }

  /* ---------------- editing ---------------- */
  let editingState = null;
  function startEdit(r, c, initial = null) {
    if (r < 1 || c < 1) return;
    if (editing) commitEdit();
    const cell = canvas.querySelector(`.eg-cell[data-r="${r}"][data-c="${c}"]`);
    if (!cell) return;
    const cur = rawOf(r, c);
    const inp = h('input', { value: initial !== null ? initial : (cur || cellOf(r, c) || '') });
    cell.appendChild(inp);
    editing = { r, c, input: inp };
    editingState = true;
    requestAnimationFrame(() => { inp.focus(); if (initial === null) inp.select(); else { inp.setSelectionRange(inp.value.length, inp.value.length); } });
    let finished = false;
    const finish = async (commit, move) => {
      if (finished) return; finished = true;
      const val = inp.value;
      editing = null; editingState = null;
      if (commit) {
        const orig = rawOf(r, c) ?? cellOf(r, c) ?? '';
        if (val !== String(orig)) await patchCall('raw_set', { row: r, col: c, text: val });
      }
      if (move) { const p = clampCell(move === 'down' ? r + 1 : r, move === 'right' ? c + 1 : c); active = { r: p.r, c: p.c }; anchor = { ...p }; sel = { r0: p.r, c0: p.c, r1: p.r, c1: p.c }; }
      paintWindow();
      gridEl.focus();
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true, 'down'); }
      else if (e.key === 'Tab') { e.preventDefault(); finish(true, e.shiftKey ? null : 'right'); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false, null); }
    });
    inp.addEventListener('blur', () => finish(true, null));
    inp.addEventListener('mousedown', (e) => e.stopPropagation());
    inp.addEventListener('click', (e) => e.stopPropagation());
  }
  async function commitEdit() {
    if (!editing) return;
    const inp = editing.input;
    if (inp && inp.blur) inp.blur();
    await new Promise((r) => setTimeout(r, 0));
  }

  formula.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') { e.preventDefault(); const val = formula.value; await patchCall('raw_set', { row: active.r, col: active.c, text: val }); const p = clampCell(active.r + 1, active.c); active = { r: p.r, c: p.c }; anchor = { ...p }; sel = { r0: p.r, c0: p.c, r1: p.r, c1: p.c }; paintWindow(); gridEl.focus(); }
    else if (e.key === 'Escape') { formula.value = rawOf(active.r, active.c) || cellOf(active.r, active.c) || ''; gridEl.focus(); }
  });
  formula.addEventListener('blur', () => { /* commit only on Enter to avoid extra writes */ });

  /* ---------------- selection helpers ---------------- */
  function selectAll() {
    sel = { r0: 1, c0: 1, r1: Math.max(1, total), c1: cols.length };
    anchor = { r: 1, c: 1 }; active = { r: 1, c: 1 };
    paintSelection(); gridEl.focus();
  }
  function selectionTSV() {
    const nr = normRange();
    const lines = [];
    for (let r = nr.r0; r <= nr.r1; r++) {
      if (!filterState.isVisible(r)) continue;
      const row = [];
      for (let c = nr.c0; c <= nr.c1; c++) row.push(rawOf(r, c) ?? cellOf(r, c) ?? '');
      lines.push(row.join('\t'));
    }
    return lines.join('\n');
  }

  /** T5: insert an `=NAME(…)` template at the formula-bar caret. */
  function insertFunction(it) {
    const noArgs = /^[A-Z]+\(\)$/.test(it.sig || '');
    const template = noArgs ? `=${it.name}()` : `=${it.name}(…)`;
    const pos = document.activeElement === formula
      ? (formula.selectionStart ?? formula.value.length)
      : formula.value.length;
    formula.value = formula.value.slice(0, pos) + template + formula.value.slice(pos);
    const start = pos + it.name.length + 2;
    formula.focus();
    formula.setSelectionRange(start, start + (noArgs ? 0 : 1));
  }

  /** T6: apply the bounding range returned by the Go To modal. */
  function doGoTo() {
    openGoToModal({ rowsData, cfRules, validations }, (hit) => {
      sel = { r0: hit.r0, c0: hit.c0, r1: hit.r1, c1: hit.c1 };
      active = { r: hit.r0, c: hit.c0 };
      anchor = { ...active };
      paintSelection();
      gridEl.focus();
    });
  }

  /* ---------------- actions ---------------- */
  async function doUndo() {
    if (editing) await commitEdit();
    const pt = await call('raw_undo').catch((e) => { toast(Root_err(e), 'err'); return null; });
    if (pt) await applyPatchResult(pt);
  }
  async function doRedo() {
    if (editing) await commitEdit();
    const pt = await call('raw_redo').catch((e) => { toast(Root_err(e), 'err'); return null; });
    if (pt) await applyPatchResult(pt);
  }
  async function doInsertRow() {
    if (editing) await commitEdit();
    const at = active.r; // insert below active row
    await patchCall('raw_insert_rows', { at: at + 1, count: 1 });
  }
  async function doDeleteRow() {
    if (editing) await commitEdit();
    if (total <= 1) { toast(t('editor.keep_one_col'), 'warn'); return; }
    const nr = normRange();
    await patchCall('raw_delete_rows', { at: nr.r0, count: nr.r1 - nr.r0 + 1 });
    sel = { r0: 1, c0: 1, r1: 1, c1: 1 }; active = { r: 1, c: 1 }; anchor = { r: 1, c: 1 };
  }
  async function doInsertCol() {
    if (editing) await commitEdit();
    const at = active.c; // insert right of active column
    await patchCall('raw_insert_cols', { at: at + 1, count: 1 });
  }
  async function doDeleteCol() {
    if (editing) await commitEdit();
    if (cols.length <= 1) { toast(t('editor.keep_one_col'), 'warn'); return; }
    const nr = normRange();
    await patchCall('raw_delete_cols', { at: nr.c0, count: nr.c1 - nr.c0 + 1 });
    active = { r: 1, c: 1 }; anchor = { r: 1, c: 1 }; sel = { r0: 1, c0: 1, r1: 1, c1: 1 };
  }
  async function doSort(asc) {
    if (editing) await commitEdit();
    const col = active.c;
    const pt = await patchCall('raw_sort', { r0: 1, c0: 1, r1: Math.max(1, total), c1: cols.length, col, asc });
    if (pt) { active = { r: 1, c: col }; anchor = { ...active }; sel = { r0: 1, c0: 1, r1: Math.max(1, total), c1: cols.length }; paintWindow(); }
  }
  const pasteFloat = h('button', {
    class: 'v43-paste-float', type: 'button', title: t('editor.paste_options'),
    dataset: { act: 'paste-float' }, hidden: true,
    onclick: (e) => {
      e.stopPropagation();
      openPasteOptions(pasteFloat, {
        onSelect: (mode) => { pasteFloat.hidden = true; applyPasteMode(mode); },
      });
    },
  }, '▤ ▾');
  pasteOptionState.button = pasteFloat;
  drawer.appendChild(pasteFloat);
  function hidePasteFloat() { pasteFloat.hidden = true; }
  function showPasteFloat() {
    const r = selBox.getBoundingClientRect(), g = gridEl.getBoundingClientRect();
    pasteFloat.style.left = Math.max(g.left + 4, Math.min(g.right - 110, r.right - 4)) + 'px';
    pasteFloat.style.top = Math.max(g.top + 4, Math.min(g.bottom - 30, r.bottom - 12)) + 'px';
    pasteFloat.hidden = false;
  }
  gridEl.addEventListener('mousedown', hidePasteFloat);
  async function applyStyleSnapshot(styles, r0, c0) {
    const groups = new Map();
    for (let dr = 0; dr < (styles || []).length; dr++) {
      for (let dc = 0; dc < (styles[dr] || []).length; dc++) {
        const p = {};
        for (const k of ['bold', 'italic', 'align', 'color', 'bg']) if (styles[dr][dc] && styles[dr][dc][k] !== undefined) p[k] = styles[dr][dc][k];
        if (!Object.keys(p).length) continue;
        const key = JSON.stringify(p);
        if (!groups.has(key)) groups.set(key, { patch: p, cells: [] });
        groups.get(key).cells.push([r0 + dr, c0 + dc]);
      }
    }
    for (const g of groups.values()) {
      for (const [r, c] of g.cells) await patchCall('raw_style', { r0: r, c0: c, r1: r, c1: c, patch: g.patch });
    }
  }
  async function doCopy(cut = false) {
    if (editing) await commitEdit();
    const nr = normRange();
    const tsv = selectionTSV();
    const styles = [];
    for (let r = nr.r0; r <= nr.r1; r++) {
      const row = [];
      for (let c = nr.c0; c <= nr.c1; c++) row.push({ ...(rowsData[r - 1] && rowsData[r - 1].styles && rowsData[r - 1].styles[c - 1] || {}) });
      styles.push(row);
    }
    clip = { tsv, w: nr.c1 - nr.c0 + 1, h: nr.r1 - nr.r0 + 1, srcRow: nr.r0, srcCol: nr.c0, mode: cut ? 'cut' : 'copy', styles };
    try { if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(tsv); } catch (e) { /* ignore */ }
    if (cut) await patchCall('raw_clear_range', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1 });
    else toast(t('editor.copied', { n: clip.w * clip.h }), 'info');
    gridEl.focus();
  }
  async function applyPasteMode(mode, sys = '') {
    pasteOptionState.lastMode = mode;
    const nr = normRange();
    if (mode === 'formats') {
      if (!clip || !clip.styles) { toast(t('editor.paste_external_only'), 'warn'); return; }
      await applyStyleSnapshot(clip.styles, nr.r0, nr.c0);
      toast(t('editor.paste_done', { mode: t('editor.paste_formats') }), 'info');
      paintWindow(); gridEl.focus();
      return;
    }
    const norm = (s) => String(s || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    const internal = !!clip && (!sys || norm(sys) === norm(clip.tsv));
    let tsv = sys || (clip ? clip.tsv : '');
    if (mode === 'values') {
      tsv = tsv.split(/\r\n?|\n/).map((line) => line.split('\t').map((v) => String(v).startsWith('=') ? String(v).slice(1) : v).join('\t')).join('\n');
    } else if (mode === 'formulas') {
      tsv = tsv.split(/\r\n?|\n/).map((line) => line.split('\t').map((v) => String(v).startsWith('=') ? v : '').join('\t')).join('\n');
    }
    if (!tsv) { toast(t('editor.clip_empty'), 'warn'); return; }
    const block = norm(tsv).split('\n').map((ln) => ln.split('\t'));
    const ok = await patchCall('raw_set_range', { row: nr.r0, col: nr.c0, block });
    if (ok) {
      if (mode === 'keep' && internal && clip && clip.styles) await applyStyleSnapshot(clip.styles, nr.r0, nr.c0);
      sel = { r0: nr.r0, c0: nr.c0, r1: Math.min(total, nr.r0 + block.length - 1), c1: Math.min(cols.length, nr.c0 + Math.max(...block.map((r) => r.length)) - 1) };
      active = { r: nr.r0, c: nr.c0 }; anchor = { ...active };
      paintWindow();
    }
    gridEl.focus();
  }
  async function doPaste() {
    if (editing) await commitEdit();
    let sys = '';
    try { sys = await navigator.clipboard.readText(); } catch (e) { sys = ''; }
    await applyPasteMode('keep', sys);
    showPasteFloat();
  }
  async function doClearSelection() {
    if (editing) await commitEdit();
    const nr = normRange();
    const ok = await patchCall('raw_clear_range', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1 });
    if (ok) paintWindow();
  }
  function toggleFind(open) {
    findbar.hidden = !open;
    if (open) { findInp.focus(); findInp.select(); }
    else {
      found = []; foundIdx = -1; findInp.value = ''; replInp.value = ''; findStatus.textContent = '';
      if (findAllState.panel) { findAllState.panel.remove(); findAllState.panel = null; }
      findAllState = { total: 0, visible: 0, rows: [], panel: null };
      paintWindow(); gridEl.focus();
    }
  }
  async function doFindAll() {
    const panel = await openFindAllPanel(findbar, {
      cmd: 'raw_find', query: findInp.value, matchCase: !!caseChk.checked,
      host: findbar,
      getRowsData: () => rowsData,
      visibleRows: filterState,
      onGoto: (r, c) => {
        const cc = clampCell(r, c);
        sel = { r0: cc.r, c0: cc.c, r1: cc.r, c1: cc.c };
        active = { r: cc.r, c: cc.c }; anchor = { ...active };
        paintSelection(); gridEl.focus();
      },
      onResults: (res) => {
        findAllState = { total: res.total, visible: res.visible, rows: res.rows, panel: null };
      },
      onClose: () => { findAllState.panel = null; },
    });
    if (panel) findAllState.panel = panel;
  }
  async function runFind() {
    const q = findInp.value;
    if (!q) { found = []; foundIdx = -1; findStatus.textContent = ''; paintWindow(); return; }
    try { found = await call('raw_find', { query: q, match_case: !!caseChk.checked }); } catch (e) { found = []; }
    foundIdx = found.length ? 0 : -1;
    findStatus.textContent = found.length ? t('editor.find_count', { n: found.length }) : t('editor.find_none');
    if (found.length) gotoFound(0); else paintWindow();
  }
  function gotoFound(i) {
    foundIdx = ((i % found.length) + found.length) % found.length;
    const [r, c] = found[foundIdx];
    sel = { r0: r, c0: c, r1: r, c1: c }; active = { r, c }; anchor = { r, c };
    ensureVisible(r, c);
    paintWindow();
  }
  function stepFind(dir) {
    if (!found.length) { runFind(); return; }
    gotoFound(foundIdx + dir);
  }
  async function doReplaceAll() {
    const q = findInp.value; const rep = replInp.value;
    if (!q) return;
    const pt = await patchCall('raw_replace_all', { query: q, replace: rep, match_case: !!caseChk.checked });
    if (pt) { toast(t('editor.replaced', { n: pt.changed ? pt.changed.length : 0 }), 'ok'); runFind(); }
  }
  findInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runFind(); } });
  findInp.addEventListener('input', () => { found = []; foundIdx = -1; });

  /* ---------------- grid events ---------------- */
  gridEl.addEventListener('scroll', () => { paintWindow(); });
  gridEl.addEventListener('keydown', async (e) => {
    if (editing) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (mod && e.shiftKey && k.toLowerCase() === 'z') { e.preventDefault(); doRedo(); return; }
    if (mod && k.toLowerCase() === 'z') { e.preventDefault(); doUndo(); return; }
    if (mod && k.toLowerCase() === 'y') { e.preventDefault(); doRedo(); return; }
    if (mod && k.toLowerCase() === 'a') { e.preventDefault(); selectAll(); return; }
    if (mod && k.toLowerCase() === 'c') { e.preventDefault(); doCopy(false); return; }
    if (mod && k.toLowerCase() === 'x') { e.preventDefault(); doCopy(true); return; }
    if (mod && k.toLowerCase() === 'v') { e.preventDefault(); doPaste(); return; }
    if (mod && k.toLowerCase() === 'f') { e.preventDefault(); toggleFind(true); return; }
    if (mod && k.toLowerCase() === 'u') { e.preventDefault(); xlActions?.xlHandlers['underline']?.(); return; }
    if (mod && k === '`') { e.preventDefault(); xlActions?.xlHandlers['show_formulas']?.(); return; }
    if (k === 'F5') { e.preventDefault(); doGoTo(); return; }
    if (k === 'F2') { e.preventDefault(); startEdit(active.r, active.c); return; }
    const dr = k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : 0;
    const dc = k === 'ArrowRight' || k === 'Tab' ? 1 : k === 'ArrowLeft' ? -1 : 0;
    if (dr || dc) {
      e.preventDefault();
      const baseR = e.shiftKey ? sel.r1 : active.r;
      const baseC = e.shiftKey ? sel.c1 : active.c;
      const p = {
        r: dr ? nextVisibleRow(hidden.rows, baseR, total, dr) : baseR,
        c: dc ? nextVisibleCol(hidden.cols, baseC, cols.length, dc * (k === 'Tab' && e.shiftKey ? -1 : 1)) : baseC,
      };
      if (e.shiftKey) { sel.r1 = p.r; sel.c1 = p.c; }
      else { active = { r: p.r, c: p.c }; anchor = { ...p }; sel = { r0: p.r, c0: p.c, r1: p.r, c1: p.c }; }
      paintSelection();
      return;
    }
    if (k === 'Enter') { e.preventDefault(); startEdit(active.r, active.c); return; }
    if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); doClearSelection(); return; }
    if (!mod && !e.altKey && k.length === 1 && k >= ' ') { e.preventDefault(); startEdit(active.r, active.c, k); }
  });
  gridEl.addEventListener('mousedown', (e) => {
    if (e.target === gridEl || e.target === canvas) {
      if (editing) commitEdit();
      gridEl.focus();
    }
  });
  function onDocUp() { dragSel = null; }
  document.addEventListener('mouseup', onDocUp);

  /* fill handle */
  fillHandle.addEventListener('mousedown', (e) => {
    e.stopPropagation(); e.preventDefault();
    if (editing) commitEdit();
    const src = normRange();
    let dst = { ...src };
    const mv = (ev) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const cell = el && el.closest ? el.closest('.eg-cell') : null;
      if (!cell) return;
      const tr = Number(cell.dataset.r), tc = Number(cell.dataset.c);
      dst = { r0: src.r0, c0: src.c0, r1: Math.max(src.r1, tr), c1: Math.max(src.c1, tc) };
      selBox.hidden = false;
      selBox.style.left = colX(dst.c0) + 'px'; selBox.style.top = rowY(dst.r0) + 'px';
      let w = 0; for (let c = dst.c0; c <= dst.c1; c++) w += widths[c - 1] || 96;
      selBox.style.width = w + 'px'; selBox.style.height = (dst.r1 - dst.r0 + 1) * ROW_H + 'px';
    };
    const up = async () => {
      document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
      if (dst.r1 > src.r1 || dst.c1 > src.c1) {
        await patchCall('raw_fill', { src: [src.r0, src.c0, src.r1, src.c1], dst: [dst.r0, dst.c0, dst.r1, dst.c1], mode: 'auto' });
        sel = { r0: dst.r0, c0: dst.c0, r1: dst.r1, c1: dst.c1 };
      }
      paintWindow();
    };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
  });

  /* formula bar focus -> editing active cell through bar */
  formula.addEventListener('focus', () => { /* value editable; Enter commits */ });

  /* ---------------- apply / close ---------------- */
  let escapeTimer = null;
  async function doApply() {
    if (editing) await commitEdit();
    loading = true;
    try {
      const schema = await call('raw_apply');
      await A.refreshSchema(true);
      patch({ dirty: true });
      await A.refreshPreview();
      await A.refreshDatasets();
      try { await A.refreshResults(); } catch (e) { /* ignore */ }
      toast(t('raw.applied', { rows: schema.rows, cols: schema.cols }), 'ok');
      forceClose();
    } catch (e) { toast(Root_err(e), 'err'); }
    loading = false;
  }
  async function requestClose() {
    if (editing) await commitEdit();
    if (patchInfo.n_edits > 0 && !loading) {
      const ok = await confirmDialog({ title: t('raw.discard_title'), message: t('raw.discard_body'), okLabel: t('raw.revert'), cancelLabel: t('common.cancel'), danger: true });
      if (!ok) return;
    }
    await call('raw_close').catch(() => {});
    forceClose();
  }
  function forceClose() {
    if (closed) return;
    closed = true;
    document.removeEventListener('mouseup', onDocUp);
    document.removeEventListener('keydown', onKey, true);
    unbindBorderPaint();
    unbindZoomWheel();
    clearTimeout(escapeTimer);
    if (nameBoxCtl) nameBoxCtl.destroy();
    drawer.remove(); scrim.remove();
  }

  /* ---------------- keyboard (esc) ---------------- */
  function onKey(e) {
    if (closed || e.key !== 'Escape') return;
    if (!findbar.hidden && document.activeElement && findbar.contains(document.activeElement)) {
      e.stopPropagation(); toggleFind(false); return;
    }
    if (traceState.active) { e.stopPropagation(); clearTrace(); return; }
    if (pasteFloat && !pasteFloat.hidden) { e.stopPropagation(); hidePasteFloat(); return; }
    if (editing) { e.stopPropagation(); return; }
  }
  document.addEventListener('keydown', onKey, true);

  /* ---------------- boot ---------------- */
  nameBoxCtl = attachNameBox(nameBox, {
    listId: 'raw-refs',
    clamp: (p) => ({
      r0: clamp(p.r0, 1, Math.max(1, total)), c0: clamp(p.c0, 1, Math.max(1, cols.length)),
      r1: clamp(p.r1, 1, Math.max(1, total)), c1: clamp(p.c1, 1, Math.max(1, cols.length)),
    }),
    onGoTo: (p) => {
      sel = { r0: p.r0, c0: p.c0, r1: p.r1, c1: p.c1 };
      active = { r: p.r0, c: p.c0 };
      anchor = { ...active };
      paintSelection();
      gridEl.focus();
    },
    onInvalid: () => {
      const nr = normRange();
      nameBox.value = nr.r0 === nr.r1 && nr.c0 === nr.c1
        ? cellRef(active.r, active.c)
        : `${cellRef(nr.r0, nr.c0)}:${cellRef(nr.r1, nr.c1)}`;
    },
  });
  await reload();
  active = clampCell(1, 1);
  anchor = { ...active };
  sel = { r0: 1, c0: 1, r1: 1, c1: 1 };
  paintBadge();
  paintWindow();
  gridEl.focus();
  window.__rawEditor = {
    get state() { return { total, cols, rowsData, edit: patchInfo, freeze, validations, cfRules, merges }; },
    get filters() { return filterState.filters; },
    get visibleRows() { return filterState.visibleRows; },
    get styles() { return (rowsData || []).map((r) => r.styles || []); },
    get freeze() { return freeze; },
    get validations() { return validations; },
    get cfRules() { return cfRules; },
    get splitPreview() { return splitPreview; },
    get appliedStyle() { return appliedStyle; },
    get sharedMenuNames() { return ['openBorderMenu', 'openValidationMenu', 'openFreezeMenu', 'openSplitMenu']; },
    // V4.1 Excel-style replica debug hooks
    get ribbonTabs() { return RIBBON_TABS.map((x) => x.id); },
    get activeRibbonTab() { return getActiveRibbonTab(); },
    get ribbonGroups() {
      const active = (drawer.querySelector('.editor-ribbon-tab.is-active') || {}).dataset?.ribbonTab || 'home';
      return Array.from(drawer.querySelectorAll(`.v41-ribbon-group[data-ribbon-tab="${active}"] .v41-ribbon-group__label`)).map((x) => x.textContent);
    },
    get selectionSummary() { return selectionSummary(rowsData, normRange(), filterState); },
    get sheetTabs() { return Array.from(drawer.querySelectorAll('.v41-sheettab')).map((x) => x.textContent); },
    get zoom() { return rawZoom; },
    get findAll() { return { total: findAllState.total, visible: findAllState.visible, rows: findAllState.rows.map((x) => [x[0], x[1]]), open: !!findAllState.panel }; },
    get printPreview() { return { ...printPreviewState }; },
    get stylePresets() { return filterPresets('raw').map((p) => ({ id: p.id, labelKey: p.labelKey, patch: { ...p.patch } })); },
    get pasteOptions() { return { lastMode: pasteOptionState.lastMode, visible: !!(pasteOptionState.button && !pasteOptionState.button.hidden) }; },
    get cfRules() { return cfRules; },
    get formulaTrace() {
      return { refs: traceState.refs.slice(), precedents: traceState.precedents.map((x) => ({ ...x })),
        dependents: traceState.dependents.map((x) => ({ ...x })), active: traceState.active };
    },
    setTrace: (on) => { if (on) { if (!traceState.active) toggleTrace(); } else clearTrace(); },
    get transposeAvailable() { return !!clip && !!clip.tsv; },
    get shortcutTable() { return EXCEL_SHORTCUT_GROUPS.flatMap((g) => g.items.map((it) => ({ keys: it.keys, labelKey: it.labelKey, category: g.labelKey }))); },
    switchRibbonTab: (id) => switchRibbonTab(id, drawer),
    setZoom: setRawZoom,
    zoomAt: (z, anchorX, anchorY) => rawZoomAt(z, anchorX, anchorY),
    zoomFit: () => xlActions?.xlHandlers['zoom_fit']?.(),
    // V5.1 M6: pivot view-state hooks (never persisted to .stproj)
    get pivot() { return { active: pivotState.active, stale: pivotState.stale, spec: pivotState.spec,
      cols: pivotState.result ? pivotState.result.cols.slice() : [],
      rows: pivotState.result ? pivotState.result.rows.map((r) => r.cells.slice()) : [],
      pivotCells: drawer.querySelectorAll('.eg-cell.is-pivot').length }; },
    setPivot: (cfg) => {
      const res = buildPivot(rowsData, cols, cfg);
      if (!res.ok) return false;
      pivotState = { active: true, spec: cfg, stale: false, result: res, fingerprint: pivotFingerprint(rowsData, cfg.source) };
      paintPivotView(); paintSheetBar();
      return true;
    },
    clearPivot: () => doPivotAction('clear'),
    refreshPivot: () => doPivotAction('refresh'),
    reloadView: () => reload(),
    aggregate: (vals, agg) => aggregate(vals, agg),
    pivotAggs: PIVOT_AGGS.slice(),
    // V6.0 Excel capability debug hooks (additive only)
    get ribbonTabAll() { return RIBBON_TAB_ALL.map((x) => x.id); },
    get autoSave() { return autoSave; },
    setAutoSave: (v) => { autoSave = !!v; ribbonCtx.syncAutoSave?.(autoSave); },
    get hidden() { return { rows: hidden.rows.slice(), cols: hidden.cols.slice() }; },
    setHidden: (rows = [], cols = []) => setHidden(rows, cols),
    get showFormulas() { return showFormulas; },
    setShowFormulas: (v) => { showFormulas = !!v; paintWindow(); paintSelection(); },
    removeDuplicates: (args = {}) => {
      const nr = normRange();
      const r0 = args.r0 ?? nr.r0, c0 = args.c0 ?? nr.c0, r1 = args.r1 ?? nr.r1, c1 = args.c1 ?? nr.c1;
      return callPatch('raw_remove_duplicates', {
        r0, c0, r1, c1, key_cols: args.key_cols || args.keyCols || [], has_header: args.has_header ?? args.hasHeader ?? true,
      });
    },
    // V6.1 E1–E3 additive debug hooks
    printHidden: () => !!printOpts.printHidden,
    setPrintHidden: (v) => { printOpts = { ...printOpts, printHidden: !!v }; },
    hiddenPersisted: () => ({ rows: hiddenPersisted.rows.slice(), cols: hiddenPersisted.cols.slice() }),
    get tableFormats() { return tableFormats.map((tf) => ({ range: tf.range.slice(), style: tf.style })); },
    applyTableStyle: (r0, c0, r1, c1, styleId) => applyTableStyleAt({ r0, c0, r1, c1 }, styleId),
    get borderPaint() { return borderPaintMode; },
    setBorderPaint: (mode) => setBorderPaintMode(mode),
    borderWidth: () => borderWidth,
    setBorderWidth: (pt) => {
      borderWidth = clampBorderWidth(pt);
      borderPaintOpts = { ...borderPaintOpts, width: borderWidth };
      return borderWidth;
    },
    get xlErrors() { return xlActions ? xlActions.xlErrors.slice() : []; },
    // V6.2 additive debug hooks (WPS iconization)
    get wpsIconCount() { return wpsIconCount; },
    wpsRibbon: () => wpsRibbon(drawer),
    // V6.3 additive debug hooks (same shape as __editor, no slicers/spark/history in raw)
    wpsDropdown: () => ({
      paste: PASTE_DROP_ITEMS.map(([labelKey, icon, act]) => ({ act, labelKey, icon })),
      autosum: AUTOSUM_DROP_ITEMS.map(([labelKey, icon, func]) => ({ act: 'autosum', func, labelKey, icon })),
    }),
    miniToolbar: () => ({ visible: isMiniToolbarVisible(), items: miniToolbarItems() }),
    setMiniToolbarVisible: (on) => setMiniToolbarVisible(on),
    // V6.4 A lane additive read-only hook (no slicer / pivot / protection-hash keys in raw)
    xlsxStyleRoundTrip: () => ({
      exported: 0, imported: 0,
      fields: ['bold', 'italic', 'underline', 'font', 'font_size', 'color', 'bg', 'numfmt',
        'align', 'valign', 'wrap', 'rotation', 'border_style', 'border_color', 'border_width'],
      unsupported: ['vba', 'pivot_cache', 'cf_icon_set', 'protect_password', 'custom_theme'],
    }),
  };
}
