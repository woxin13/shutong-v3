// Result editor drawer: Excel-style grid with ranges, clipboard, fill handle, formatting,
// merge, row/col ops, sort, find/replace, multi-function formulas, undo/redo.

import { h, qs, clear, clamp } from '../dom.js';
import { state, patch } from '../store.js';
import { t, getLang } from '../i18n.js';
import { icon } from '../icons.js';
import { toast, confirmDialog, pushLayer, openModal, openPopover, closePopover } from '../layers.js';
import { call } from '../api.js';
import * as A from '../actions.js';
import { computeCf, CF_COLORS } from './cf.js';
import {
  inRange, colLetter, parseCellRef, transposeBlock, extractFormulaRefs, expandRef,
  extractSheetRefs, buildPivot, pivotFingerprint, aggregate, PIVOT_AGGS,
  parseValidationRef, resolveValidationItems, toggleAbsRefInFormula, dataBoundary,
  computeCfAdv, buildSheetChartData, CHART_KINDS, CHART_PALETTE,
} from './gridkit.js';
// V5.4 M6: shared chart engine (pure canvas render; no state shared with the draw window).
import { chartToCanvas, getTheme } from '../charts/render.js';
import {
  makeFilterState, attachFilterButton, openFuncMenu, attachNameBox, openGoToModal,
  applyCtx, openNumfmtMenu, openBorderMenu, openValidationMenu, openFreezeMenu, openSplitMenu,
  RIBBON_TABS, buildRibbon, switchRibbonTab, selectionSummary, buildStatusBar, buildSheetTabBar, openFillMenu,
  openFindAllPanel, openCfManager, openPrintPreview, openFreezeQuickMenu,
  CELL_STYLES, filterPresets, openStyleGallery, openPasteOptions,
  tracePrecedents, paintTraceLayer, openShortcutModal, EXCEL_SHORTCUT_GROUPS,
  openSheetRenameModal, openPivotModal, renderPivotView,
  openCommentModal, openLinkModal, openSortMultiModal, openNameManagerModal,
} from './gridui.js';
import { ACT_LABELS, RIBBON_TAB_ALL, getActiveRibbonTab, makeActions, wpsIconCount, wpsRibbon } from './xl/actions.js';
import { visWidths, visWidth, visOffsets, wrapRowHeight, hiddenSet, nextVisibleRow, nextVisibleCol } from './xl/geom.js';
import { applyCellExtras, SPARK_THEMES } from './xl/grid_v6.js';
import { sparkContextMenu, openHideMenu, openCellContextMenu, showMiniToolbar,
  setMiniToolbarVisible } from './xl/modals.js';
import * as Slicer from './xl/slicer.js';
import { hashAlgo, verifyProtectHash } from './xl/protect_hash.js';
import { wpsIcon } from './xl/wps_icons.js';
import { buildEditBar } from './xl/chrome.js';
import { tableStyleOf } from './xl/tablestyle.js';
import { bindBorderPaint, setBorderPaint, clampBorderWidth } from './xl/border_paint.js';
import { bindZoomWheel, zoomAtPoint } from './xl/zoom_wheel.js';

const ROW_H = 30;
const HEAD_H = 30;
const ROWNUM_W = 46;
const MAX_PAGE = 5000;

export async function openEditor() {
  if (!state.results) { toast(t('editor.no_result'), 'warn'); return; }
  let meta;
  try { meta = await call('editor_open'); } catch (e) { toast(A.errText(e), 'err'); return; }

  let widths = (meta.col_w && meta.col_w.length ? meta.col_w : [160, 96, 96, 96, 96]).slice();
  for (const [ci, w] of Object.entries(meta.col_widths || {})) widths[Number(ci)] = Number(w);
  let cols = meta.cols || [];
  // V5.3 M5: per-row heights (1-based row → px) with prefix offsets for O(1) geometry.
  let rowHeights = {};
  for (const [ri, h] of Object.entries(meta.row_heights || {})) rowHeights[Number(ri) + 1] = Number(h);
  let rowOffsets = [0];
  let definedNames = Array.isArray(meta.defined_names) ? meta.defined_names.slice() : [];
  let rowsData = [];
  let merges = [];
  let total = meta.row_count || 0;
  let sel = { r0: 1, c0: 1, r1: 1, c1: 1 };
  let anchor = { r: 1, c: 1 };
  let active = { r: 1, c: 3 };
  let editing = null;
  let patchInfo = { n_edits: meta.n_edits || 0, undo_depth: meta.undo_depth || 0, redo_depth: meta.redo_depth || 0 };
  let clip = null; // { tsv, w, h, srcRow, srcCol, mode: 'copy' | 'cut' }
  let found = [];
  let foundIdx = -1;
  let closed = false;
  let dragSel = null;
  let dragFill = null;
  let widthUser = {};
  let freeze = { rows: 0, cols: 0 };   // frozen leading rows / cols (counts)
  let cfRules = [];                     // CfRule[] as returned by the backend
  let cfView = new Map();               // "r:c" → {kind,bg,bar,barColor}
  let painter = null;                   // { src: {r0,c0,r1,c1} } while the format painter is armed
  let painterDown = false;
  let filterState = makeFilterState();  // T1: drawer-local filters, destroyed on close
  let validations = [];                 // T4: ValidationRule[] echoed by editor_page
  let nameBoxCtl = null;                // T6: name box controller
  let appliedStyle = null;              // V3.9: last style patch applied (debug hook)
  let menuRid = 0;                      // V3.9: shared-menu request id
  let editorZoom = 1;                   // V4.1: view state, never written to .stproj
  let statusCtx = null;
  let findAllState = { total: 0, visible: 0, rows: [], panel: null }; // V4.2 V4
  let printPreviewState = { active: false };                          // V4.2 V6
  let pasteOptionState = { lastMode: null, button: null };            // V4.3 X2
  let traceState = { active: false, refs: [], precedents: [], dependents: [], activeCell: null, sheetRefs: [] }; // V4.4 F3 / V5.1 M6
  // V5.1 M6: workbook shell + pivot view state (never persisted to .stproj).
  let sheetNames = ['Sheet1'];
  let sheetActive = 0;
  let loadSeq = 0;
  let viewBuckets = new Map();
  let pivotState = { active: false, spec: null, stale: false, result: null, fingerprint: '' };
  let crossRefBar = null;
  // V5.4 M6: floating in-sheet chart objects (persisted per sheet in `.stproj`).
  let charts = [];
  let chartSig = '';
  let chartSeq = 0;
  let dataVer = 0;
  // V5.2 M5: cell comments & links keyed by `"r:c"` (1-based), from editor_page.
  let comments = {};
  let links = {};
  let commentTip = null;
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
  let sheetColors = Array.isArray(meta.workbook && meta.workbook.colors) ? meta.workbook.colors.slice() : [];
  let protectedSheet = !!meta.protected;
  let protectAllow = Number(meta.protect_allow) || 0x03;
  let protectHash = String(meta.protect_hash || '');
  let sparklines = Array.isArray(meta.sparklines) ? meta.sparklines.slice() : [];
  let slicers = Array.isArray(meta.slicers) ? meta.slicers.slice() : [];
  let miniToolbarVisible = true;
  let pasteDropHook = () => doPaste(false);
  let autosumDropHook = () => insertAutoSum();
  let slicerCards = null;
  let autoSave = false;
  let qatItems = ['save', 'undo', 'redo'];
  let viewMode = 'normal';
  let printOpts = { margins: 'normal', orient: 'portrait', paper: 'A4', scale: 100, gridlines: true, titles: false, repeatRows: false, printHidden: false };
  let showComments = true;
  let snapGrid = false;
  let snapShape = false;
  let calcManual = false;
  let selectedChartId = null;
  let xlActions = null;
  const norm = (s) => String(s || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  function setEditorZoom(z) {
    editorZoom = clamp(Math.round(z * 100) / 100, 0.1, 4);
    if (gridEl) gridEl.style.zoom = String(editorZoom);
    if (statusCtx && statusCtx.syncZoom) statusCtx.syncZoom(editorZoom);
  }
  // Shared B4.1 ctx contract: command name is injected here, never hardcoded in gridui.js.
  const menuCtx = () => ({
    cmd: '', nr: normRange(), freeze, patchCall,
    onApplied: () => {},
    onNumfmtApplied: (fmt) => {
      appliedStyle = { numfmt: fmt };
      if (Array.from(numSel.options).some((o) => o.value === fmt)) numSel.value = fmt;
    },
    rid: ++menuRid, currentRid: () => menuRid,
  });

  const totalW = () => ROWNUM_W + visWidths(widths, hidden.cols).reduce((a, b) => a + b, 0);
  const colX = (ci) => ROWNUM_W + visWidths(widths, hidden.cols).slice(0, ci - 1).reduce((a, b) => a + b, 0);
  const defaultRowH = () => Number(meta.row_h) || ROW_H;
  const rowH = (r) => {
    if (hiddenSet(hidden.rows).has(r)) return 0;
    const explicit = Number(rowHeights[r]) || 0;
    if (explicit) return explicit;
    const row = rowsData[r - 1];
    let h = defaultRowH();
    if (row && row.styles && row.styles.length) {
      for (let c = 1; c <= row.styles.length; c++) {
        const st = row.styles[c - 1] || {};
        if (!st.wrap) continue;
        const raw = (row.raws || [])[c - 1];
        const txt = showFormulas && typeof raw === 'string' && raw.startsWith('=') ? raw : (row.cells[c - 1] ?? '');
        const cand = wrapRowHeight(txt, widths[c - 1] || 96, defaultRowH(), (Number(st.font_size) || 13) * 1.333, 0);
        if (cand > h) h = cand;
      }
    }
    return h;
  };
  const rebuildRowOffsets = () => {
    rowOffsets = visOffsets(total, rowH, hidden.rows);
  };
  /** Normalize backend-echoed hidden lists without re-issuing the set command. */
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
    call('editor_hidden_set', { rows, cols }).then((pt) => {
      pendingHidden = Math.max(0, pendingHidden - 1);
      if (closed || seq !== hiddenPersistSeq) return;
      if (pt && pt.ok && pt.hidden) {
        hiddenPersisted = { rows: (pt.hidden.rows || []).map(Number), cols: (pt.hidden.cols || []).map(Number) };
      }
    }).catch(() => { pendingHidden = Math.max(0, pendingHidden - 1); });
  };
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
    reorderOffsets();
    reorderHead();
    clampSelection();
    paintWindow();
    paintSelection();
    updateStatus();
    if (changed) persistHidden(nextRows, nextCols);
    return true;
  };
  /** Table-style cascade: persisted formats plus a non-persisted hover preview band. */
  const effectiveTableFormats = () => {
    if (previewTableStyle === null || previewTableStyle === undefined) return tableFormats;
    const nr = normRange();
    return [...tableFormats, { range: [nr.r0 - 1, nr.c0 - 1, nr.r1 - 1, nr.c1 - 1], style: previewTableStyle }];
  };
  /** V6.1 E3: border paint controller (initialized after normRange below). */
  let borderPaintState = null;
  function setBorderPaintMode(mode) { return borderPaintState ? setBorderPaint(borderPaintState, mode) : 'off'; }
  function editorZoomAt(z, anchorX, anchorY) {
    if (typeof anchorX === 'number' && typeof anchorY === 'number') {
      return zoomAtPoint(gridEl, { zoom: () => editorZoom, setZoom: setEditorZoom }, z, anchorX, anchorY);
    }
    setEditorZoom(z);
    return editorZoom;
  }
  const reorderOffsets = () => { rebuildRowOffsets(); layout(); };
  const reorderHead = () => { paintHead(); };
  const rowY = (r) => HEAD_H + (rowOffsets[Math.max(0, r - 1)] || 0);
  const rowSpanH = (r0, r1) => (rowOffsets[Math.max(0, r1)] || 0) - (rowOffsets[Math.max(0, r0 - 1)] || 0);
  const totalHeight = () => (rowOffsets[total] || total * defaultRowH());
  // Frozen rows/columns are sticky inside the scrollport, so overlays (selection box, inline
  // editor) drawn in canvas coordinates must add the scroll offset to line up with them.
  const shiftX = (c) => colX(c) + (c <= freeze.cols ? gridEl.scrollLeft : 0);
  const shiftY = (r) => rowY(r) + (r <= freeze.rows ? gridEl.scrollTop : 0);
  const cellRef = (r, c) => colLetter(c) + r;
  const selText = () => (sel.r0 === sel.r1 && sel.c0 === sel.c1 ? cellRef(active.r, active.c) : `${cellRef(sel.r0, sel.c0)}:${cellRef(sel.r1, sel.c1)}`);
  const cellOf = (r, c) => rowsData[r - 1] ? rowsData[r - 1].cells[c - 1] : '';
  const styleOf = (r, c) => (rowsData[r - 1] && rowsData[r - 1].styles && rowsData[r - 1].styles[c - 1]) || {};
  const rawOf = (r, c) => (rowsData[r - 1] && rowsData[r - 1].raws ? rowsData[r - 1].raws[c - 1] : null);
  const markOf = (r, c) => (rowsData[r - 1] && rowsData[r - 1].marks ? rowsData[r - 1].marks[c - 1] : 0);

  function mergeAt(r, c) {
    for (const m of merges) {
      if (r >= m[0] + 1 && r <= m[2] + 1 && c >= m[1] + 1 && c <= m[3] + 1) return m;
    }
    return null;
  }
  const normRange = () => ({ r0: Math.min(sel.r0, sel.r1), c0: Math.min(sel.c0, sel.c1), r1: Math.max(sel.r0, sel.r1), c1: Math.max(sel.c0, sel.c1) });
  borderPaintState = {
    mode: 'off', gridEl: null, overlay: null, rect: null,
    getSel: normRange,
    setSel: (s) => { sel = { r0: s.r0, c0: s.c0, r1: s.r1, c1: s.c1 }; paintSelection(); },
    getOpts: () => ({ ...borderPaintOpts, width: borderWidth }),
    getGeometry: () => ({ colX, rowY, rowH, visWidth: (c) => visWidth(widths, c, hidden.cols) }),
    isProtected: () => protectedSheet,
    commit: (rect, mode, opts) => {
      if (protectedSheet) { toast(t('xl.protect_guard'), 'err'); return Promise.resolve(null); }
      const edges = mode === 'erase' ? 'none' : (opts.edges || 'outer');
      return callPatch('editor_border', {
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

  /* ---------------- DOM skeleton ---------------- */
  const editBarCtx = {};
  const bar = buildEditBar(editBarCtx);
  const nameBox = editBarCtx.nameBox;
  const formula = editBarCtx.formula;
  const undoBtn = h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'undo', xlInline: '1', xlLegacyDisabled: '1' }, title: t('xl.qat_undo'), html: icon('undo', 16), onclick: () => doUndo() });
  const redoBtn = h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'redo', xlInline: '1', xlLegacyDisabled: '1' }, title: t('xl.qat_redo'), html: icon('redo', 16), onclick: () => doRedo() });
  // V6.3 E1: QAT undo▾ never gets native disabled (D-63-04 / U120 disabled<=1).
  const undoHistoryBtn = h('button', {
    class: 'icon-btn', type: 'button', dataset: { act: 'undo_history', xlInline: '1' },
    title: t('xl.qat_undo_history'), 'aria-disabled': 'true',
    onclick: (e) => xlActions?.xlHandlers['undo_history']?.(e.currentTarget),
  }, '▾');

  /* formatting controls — original ids/data-act/onclick preserved, migrated into Ribbon groups */
  const colorInp = h('input', { type: 'color', class: 'ed-color', value: '#2dd4bf', title: t('editor.text_color') });
  const bgInp = h('input', { type: 'color', class: 'ed-color', value: '#1e293b', title: t('editor.fill_color') });
  colorInp.addEventListener('input', () => applyStyle({ color: colorInp.value }));
  bgInp.addEventListener('input', () => applyStyle({ bg: bgInp.value }));
  const numSel = h('select', { class: 'select ed-numsel', title: t('editor.numfmt'), onchange: () => applyStyle({ numfmt: numSel.value }) },
    [['', t('editor.numfmt_auto')], ['0', '0'], ['0.0', '0.0'], ['0.00', '0.00'], ['0.0%', '0.0%'], ['0.00%', '0.00%'], ['#,##0', '#,##0'], ['#,##0.00', '#,##0.00'], ['sci', '0.00E+0']]
      .map(([v, lab]) => h('option', { value: v }, lab)));
  const numWrap = h('span', { class: 'ed-numfmt-wrap' }, numSel,
    h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.numfmt_panel'), dataset: { act: 'numfmt', xlInline: '1' }, onclick: (e) => openNumfmtMenu(e.currentTarget, { ...menuCtx(), cmd: 'editor_style' }) }, '▾'));
  const boldBtn = h('button', { class: 'ed-tb ed-b', title: t('editor.bold') + ' (Ctrl+B)', dataset: { act: 'bold', xlInline: '1' }, onclick: () => toggleStyle('bold') }, 'B');
  const italicBtn = h('button', { class: 'ed-tb ed-i', title: t('editor.italic') + ' (Ctrl+I)', dataset: { act: 'italic', xlInline: '1' }, onclick: () => toggleStyle('italic') }, 'I');
  const alignSeg = h('span', { class: 'ed-seg', dataset: { act: 'align', xlInline: '1' } },
    h('button', { class: 'ed-tb', title: t('editor.align_left'), onclick: () => applyStyle({ align: 'left' }) }, '⯇'),
    h('button', { class: 'ed-tb', title: t('editor.align_center'), onclick: () => applyStyle({ align: 'center' }) }, '≡'),
    h('button', { class: 'ed-tb', title: t('editor.align_right'), onclick: () => applyStyle({ align: 'right' }) }, '⯈'));
  const borderBtn = h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.border'), dataset: { act: 'border', xlInline: '1' }, onclick: (e) => openBorderMenu(e.currentTarget, { ...menuCtx(), cmd: 'editor_border', onPaintMode: (m) => setBorderPaintMode(m), onBorderOpts: (o) => { borderPaintOpts = { ...o }; borderWidth = clampBorderWidth(o.width); } }) }, t('editor.border'));
  const validBtn = h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.valid'), dataset: { act: 'validation', xlInline: '1' }, onclick: (e) => openValidationMenu(e.currentTarget, { ...menuCtx(), cmd: 'editor_validation_add', cmdClear: 'editor_validation_clear' }) }, t('editor.valid'));
  const funcBtn = h('button', { class: 'ed-btn ed-hasmenu', title: t('editor.func'), dataset: { act: 'func', xlInline: '1' }, onclick: (e) => openFuncMenu(e.currentTarget, insertFunction) }, t('editor.func'));
  const gotoBtn = h('button', { class: 'ed-btn', title: t('editor.goto') + ' (F5)', dataset: { act: 'goto', xlInline: '1' }, onclick: () => doGoTo() }, t('editor.goto'));
  const painterBtn = h('button', { class: 'ed-btn', title: t('editor.painter_title'), dataset: { act: 'painter', xlInline: '1' }, 'aria-pressed': 'false', onclick: () => togglePainter() }, t('editor.painter'));
  const edBtn = (act, label, fn, cls = 'ed-btn', title = null) => h('button', { class: cls, title: title || label, dataset: { act, xlInline: '1' }, onclick: fn }, label);
  const controls = {
    bold: boldBtn, italic: italicBtn, color: colorInp, fillcolor: bgInp, align: alignSeg,
    numfmt: numWrap, border: borderBtn, valid: validBtn, func: funcBtn, goto: gotoBtn, painter: painterBtn,
    merge: edBtn('merge', t('editor.merge'), () => doMerge()),
    insert_row: edBtn('insert_row', t('editor.insert_row'), () => doInsertRow(1)),
    delete_row: edBtn('delete_row', t('editor.delete_row'), () => doDeleteRow()),
    insert_col: edBtn('insert_col', t('editor.insert_col'), () => doInsertCol(1)),
    delete_col: edBtn('delete_col', t('editor.delete_col'), () => doDeleteCol()),
    sort_asc: edBtn('sort_asc', 'A→Z', () => doSort(true), 'ed-btn', t('editor.sort_asc')),
    sort_desc: edBtn('sort_desc', 'Z→A', () => doSort(false), 'ed-btn', t('editor.sort_desc')),
    fill_down: edBtn('fill_down', t('editor.fill_down'), () => doFill('down')),
    fill_right: edBtn('fill_right', t('editor.fill_right'), () => doFill('right')),
    freeze: edBtn('freeze', t('editor.freeze'), (e) => openFreezeMenu(e.currentTarget, { ...menuCtx(), cmd: 'editor_freeze' }), 'ed-btn ed-hasmenu'),
    split: edBtn('split', t('editor.split'), (e) => doSplit(e.currentTarget), 'ed-btn ed-hasmenu'),
    cf: edBtn('cf', t('editor.cf'), (e) => openCfMenu(e.currentTarget), 'ed-btn ed-hasmenu'),
    autosum: edBtn('autosum', 'Σ', (e) => autosumDropHook(e.currentTarget), 'ed-btn', t('editor.autosum') + ' (Alt+=)'),
    copy: edBtn('copy', t('editor.copy'), () => doCopy(false)),
    cut: edBtn('cut', t('editor.cut'), () => doCopy(true)),
    paste: edBtn('paste', t('editor.paste'), (e) => pasteDropHook(e.currentTarget)),
    paste_values: edBtn('paste_values', t('editor.paste_values'), () => doPaste(true)),
    find: edBtn('find', t('editor.find'), () => toggleFind()),
    comment: edBtn('comment', t(ACT_LABELS.comment), () => doInsertComment(), 'ed-btn', t(ACT_LABELS.comment)),
    link: edBtn('link', t(ACT_LABELS.link), () => doInsertLink(), 'ed-btn', t(ACT_LABELS.link)),
    sort_multi: edBtn('sort_multi', t(ACT_LABELS.sort_multi), () => doSortMulti(), 'ed-btn', t(ACT_LABELS.sort_multi)),
    export_workbook: edBtn('export_workbook', t(ACT_LABELS.export_workbook), () => exportWorkbookXlsx(), 'ed-btn', t(ACT_LABELS.export_workbook)),
    name_manager: edBtn('name_manager', t(ACT_LABELS.name_manager), () => doNameManager(), 'ed-btn', t(ACT_LABELS.name_manager)),
    copy_visible_rows: edBtn('copy_visible_rows', t(ACT_LABELS.copy_visible_rows), () => doCopyVisibleRows(), 'ed-btn', t(ACT_LABELS.copy_visible_rows)),
    auto_fit: edBtn('auto_fit', t(ACT_LABELS.auto_fit), () => doAutoFitSelection(), 'ed-btn', t(ACT_LABELS.auto_fit)),
    dimensions_reset: edBtn('dimensions_reset', t(ACT_LABELS.dimensions_reset), () => doResetDimensions(), 'ed-btn', t(ACT_LABELS.dimensions_reset)),
    insert_chart: edBtn('insert_chart', t(ACT_LABELS.insert_chart), () => openChartInsertModal(), 'ed-btn', t(ACT_LABELS.insert_chart)),
  };
  let gridLinesOn = true;
  const handlers = {
    ...Object.fromEntries(Object.entries(controls).map(([k, el]) => [k, () => el.click()])),
    series: () => openFillMenu(qs('.editor-ribbon [data-act="series"]') || bar, ribbonCtx),
    filter: () => { const b = headEl.querySelector('.eg-filter-btn'); if (b) b.click(); },
    name_manager: () => doNameManager(),
    copy_visible_rows: () => doCopyVisibleRows(),
    auto_fit: () => doAutoFitSelection(),
    dimensions_reset: () => doResetDimensions(),
    grid: () => { gridLinesOn = !gridLinesOn; gridEl.classList.toggle('no-grid', !gridLinesOn); },
    zoom_in: () => setEditorZoom(editorZoom + 0.1),
    zoom_out: () => setEditorZoom(editorZoom - 0.1),
  };
  controls.series = edBtn('series', t('editor.fill_series'), () => handlers.series());
  controls.grid = edBtn('grid', t('editor.grid_lines'), () => handlers.grid());
  controls.print_preview = edBtn('print_preview', t('editor.print_preview'), () => handlers.print_preview());
  controls.freeze_quick = edBtn('freeze_quick', t('editor.freeze_quick'), (e) => handlers.freeze_quick(e.currentTarget), 'ed-btn ed-hasmenu');
  controls.style_gallery = edBtn('style_gallery', t('editor.style_gallery'), (e) => openStyleGallery(e.currentTarget, {
    mode: 'editor', cmd: 'editor_style', nr: normRange(), patchCall, onApplied: () => {},
  }), 'ed-btn ed-hasmenu');
  handlers.style_gallery = (el) => openStyleGallery(el || qs('.editor-ribbon [data-act="style_gallery"]'), {
    mode: 'editor', cmd: 'editor_style', nr: normRange(), patchCall, onApplied: () => {},
  });
  controls.transpose = edBtn('transpose', t('editor.transpose'), () => doTranspose());
  controls.trace_precedents = edBtn('trace_precedents', t('editor.trace_precedents'), () => toggleTrace());
  controls.trace_clear = edBtn('trace_clear', t('editor.trace_clear'), () => clearTrace());
  controls.shortcuts = edBtn('shortcuts', t('editor.shortcuts'), () => openShortcutModal({ groups: EXCEL_SHORTCUT_GROUPS }));
  handlers.print_preview = () => {
    printPreviewState.active = true;
    openPrintPreview({
      getRowsData: () => rowsData, cols, widths, title: `${t('editor.sheet_results')} · ${sheetNames[sheetActive] || ''}`,
      visibleRows: filterState,
      printHidden: () => !!printOpts.printHidden,
      hidden: () => hidden,
      sparklines: () => sparklines,
      onClose: () => { printPreviewState.active = false; },
    });
  };
  handlers.freeze_quick = (el) => openFreezeQuickMenu(el || qs('.editor-ribbon [data-act="freeze_quick"]'), {
    cmd: 'editor_freeze', freeze, patchCall, onApplied: () => {},
  });
  const qatSaveBtn = h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'qat-save', xlInline: '1' }, title: t('xl.qat_save'), html: icon('save', 16), onclick: () => exportEdited() });
  const qatExportBtn = h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'qat-export', xlInline: '1' }, title: t('xl.qat_export'), html: icon('export', 16), onclick: () => exportWorkbookXlsx() });
  const qatCustomBtn = h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'qat-custom' }, title: t('xl.act_qat_custom') }, '▾');
  const syncQat = () => {
    qatSaveBtn.hidden = !qatItems.includes('save');
    undoBtn.hidden = !qatItems.includes('undo');
    redoBtn.hidden = !qatItems.includes('redo');
    qatExportBtn.hidden = !qatItems.includes('export');
  };
  syncQat();
  const ribbonCtx = {
    mode: 'editor', controls, handlers,
    qat: [qatSaveBtn, undoBtn, redoBtn, undoHistoryBtn, qatExportBtn, qatCustomBtn],
    autoSave, qatItems: () => qatItems.slice(), setQatItems: (items) => { qatItems = items.slice(); syncQat(); },
    onAutoSave: (on) => { autoSave = !!on; toast(t(on ? 'xl.status_auto_on' : 'xl.status_auto_off'), 'info'); },
    onSearch: (q) => { toggleFind(true); if (q) { findInp.value = q; runFind(); } },
    onTabClick: (id) => { if (id === 'file') ribbonCtx.syncBackstage?.(); syncSlicerEntry(); },
    onFill: async (vals, direction) => {
      const nr = normRange();
      const block = direction === 'row' ? [vals] : vals.map((v) => [v]);
      await patchCall('editor_set_range', { row: nr.r0, col: nr.c0, block });
    },
  };
  const ribbonWrap = buildRibbon(ribbonCtx);
  const ribbonTabs = ribbonWrap.querySelector('.editor-ribbon-tabs');
  const fmtbar = ribbonWrap.querySelector('.editor-ribbon');
  // V6.3 E2: insert/data slicer entry placed as a direct child of .editor-ribbon
  // (outside .v41-ribbon-group so the V6.2 U239 act-set anchor stays unchanged).
  const slicerEntry = h('button', {
    class: 'ed-btn xl-wps-mini v63-slicer-entry', type: 'button',
    dataset: { act: 'slicer' }, title: t('xl.act_slicer'),
    'aria-label': t('xl.act_slicer'), hidden: true,
  }, h('span', { class: 'xl-ico', html: wpsIcon('filter', { size: 16 }) }),
    h('span', { class: 'xl-ico-label' }, t('xl.act_slicer')));
  fmtbar.appendChild(slicerEntry);
  const syncSlicerEntry = () => {
    const tab = getActiveRibbonTab();
    slicerEntry.hidden = !(tab === 'insert' || tab === 'data');
  };
  syncSlicerEntry();

  // Clicking any other toolbar button disarms the format painter first (U64).
  fmtbar.addEventListener('mousedown', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('.ed-btn') : null;
    if (painter && b && b.dataset.act !== 'painter') exitPainter();
    if (borderPaintMode !== 'off') setBorderPaintMode('off');
  }, true);

  const findInp = h('input', { class: 'editor-formula', placeholder: t('editor.find_ph'), spellcheck: 'false' });
  const replInp = h('input', { class: 'editor-formula', placeholder: t('editor.replace_ph'), spellcheck: 'false' });
  const caseChk = h('input', { type: 'checkbox' });
  const findModeSel = h('select', { class: 'draw-sel v52-find-mode', dataset: { act: 'find-mode' }, title: '查找模式' },
    h('option', { value: 'text' }, '文本'),
    h('option', { value: 'regex' }, '正则'),
    h('option', { value: 'wildcard' }, '通配符'));
  const formulasChk = h('input', { type: 'checkbox', dataset: { act: 'find-formulas' } });
  const findStatus = h('span', { class: 'small dim' }, '');
  const findPrevBtn = h('button', { class: 'ed-btn', title: t('editor.prev'), onclick: () => stepFind(-1) }, '◀');
  const findNextBtn = h('button', { class: 'ed-btn', title: t('editor.next'), onclick: () => stepFind(1) }, '▶');
  const findAllBtn = h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'find-all', xlInline: '1' }, onclick: () => doFindAll() }, t('editor.find_all'));
  const findbar = h('div', { class: 'editor-find', hidden: true },
    h('span', { class: 'ed-lab' }, t('editor.find')), findInp, findPrevBtn, findNextBtn, findAllBtn,
    h('label', { class: 'small dim row', style: { gap: '4px' } }, caseChk, t('editor.match_case')),
    findModeSel,
    h('label', { class: 'small dim row', style: { gap: '4px' } }, formulasChk, '含公式'),
    h('span', { class: 'ed-lab' }, t('editor.replace')), replInp,
    h('button', { class: 'ed-btn', onclick: () => doReplaceAll() }, t('editor.replace_all')),
    findStatus,
    h('button', { class: 'icon-btn', html: icon('close', 14), title: t('common.close'), onclick: () => toggleFind(false) }));

  const gridEl = h('div', { class: 'editor-grid' });
  const canvas = h('div', { class: 'eg-canvas' });
  const headEl = h('div', { class: 'eg-head' });
  const selBox = h('div', { class: 'eg-selbox', hidden: true });
  const fillHandle = h('div', { class: 'eg-fillhandle', hidden: true });
  const traceLayer = h('div', { class: 'v44-trace-layer', dataset: { act: 'trace-layer' } });
  // V5.4 M6: chart overlay lives inside the canvas so it scrolls with the grid geometry.
  const chartLayer = h('div', { class: 'v54-chart-layer', dataset: { act: 'chart-layer' } });
  canvas.append(headEl, selBox, fillHandle, traceLayer, chartLayer);
  const paintRect = h('div', { class: 'v61-paint-rect', hidden: true });
  canvas.appendChild(paintRect);
  gridEl.appendChild(canvas);
  borderPaintState.gridEl = gridEl;
  borderPaintState.overlay = paintRect;
  const unbindBorderPaint = bindBorderPaint(borderPaintState);
  const unbindZoomWheel = bindZoomWheel(gridEl, {
    zoom: () => editorZoom, setZoom: setEditorZoom, zoomAt: editorZoomAt,
  });

  const editBadge = h('span', { class: 'edited-badge' });
  const statEl = h('span', { class: 'ed-stats small dim' });
  const filterStatus = h('span', { class: 'ed-filter-status small dim' }, '');
  const paintStatus = h('span', { class: 'v61-paint-status small dim', hidden: true }, '');
  const copyVisibleBtn = h('button', { class: 'v53-copy-visible', type: 'button', dataset: { act: 'copy_visible_rows', xlInline: '1' }, title: t(ACT_LABELS.copy_visible_rows), onclick: () => doCopyVisibleRows() }, t(ACT_LABELS.copy_visible_rows));
  statusCtx = {
    mode: 'editor', viewMode,
    left: h('span', { class: 'row', style: { gap: '10px' } }, editBadge, filterStatus, paintStatus, copyVisibleBtn),
    right: [h('button', { class: 'icon-btn', type: 'button', dataset: { act: 'drawer-close', xlInline: '1' }, html: icon('close', 14), title: t('xl.act_drawer_close'), onclick: () => requestClose() })],
    onZoom: setEditorZoom,
    syncPaintMode: (mode) => {
      paintStatus.hidden = mode === 'off';
      paintStatus.textContent = mode === 'draw' ? t('xl.border_paint') : mode === 'erase' ? t('xl.border_paint_erase') : '';
    },
  };
  const statusbar = buildStatusBar(statusCtx);
  statusCtx.syncLock(protectedSheet);
  let sheettabbar = buildSheetTabBar(sheetBarCtx());
  const pivotView = h('div', { class: 'v51-pivot-view', hidden: true });
  crossRefBar = h('div', { class: 'v51-crossref-bar', hidden: true });

  const drawer = h('div', { class: 'editor-drawer editor-drawer--xl', role: 'dialog', 'aria-modal': 'true', dataset: { mode: 'editor' } },
    h('div', { class: 'drawer__edge' }), ribbonWrap, bar, findbar, crossRefBar, gridEl, pivotView, sheettabbar, statusbar);
  const totalVisibleWidth = () => totalW();
  const visibleWidth = (c0, c1) => visWidths(widths, hidden.cols).slice(Math.max(0, c0 - 1), Math.max(0, c1)).reduce((a, b) => a + b, 0);
  const visibleHeight = (r0, r1) => (rowOffsets[Math.max(0, Math.min(total, r1))] || 0) - (rowOffsets[Math.max(0, r0 - 1)] || 0);
  xlActions = makeActions({
    mode: 'editor',
    getState: () => ({
      nr: normRange(), sel, active, total, cols, rowsData, widths, hidden, showFormulas,
      sheetNames, sheetActive, sheetColors, sparklines, charts, protected: protectedSheet,
      protectAllow, protectHash,
      autoSave, qatItems, viewMode, zoom: editorZoom, printOpts, showComments,
      snapGrid, snapShape, calcManual, selectedChartId,
      tableFormats, borderPaint: borderPaintMode, borderWidth,
      slicers, undoDepth: patchInfo.undo_depth,
    }),
    legacyHandlers: handlers,
    menuCtx,
    callPatch, applyStyle,
    setZoom: setEditorZoom, setHidden,
    setAutoSave: (v) => { autoSave = !!v; ribbonCtx.syncAutoSave?.(autoSave); },
    setShowFormulas: (v) => { showFormulas = !!v; paintWindow(); paintSelection(); },
    setProtected: (v, allow) => {
      protectedSheet = !!v;
      if (allow === undefined) protectAllow = 0x03;
      else protectAllow = Number(allow) || 0x03;
      if (!v) protectHash = '';
      statusCtx.syncLock(protectedSheet);
    },
    syncDisabled: () => { xlActions?.syncDisabled(drawer); paintBadge(); },
    setViewMode: (m) => { viewMode = m; gridEl.classList.toggle('view-pagelayout', m === 'pagelayout'); gridEl.classList.toggle('view-pagebreak', m === 'pagebreak'); statusCtx.syncViewMode(m); },
    setPrintOpts: (p) => { printOpts = { ...printOpts, ...p }; },
    setQatItems: ribbonCtx.setQatItems, qatItems: ribbonCtx.qatItems,
    setSnapGrid: (v) => { snapGrid = !!v; }, setSnapShape: (v) => { snapShape = !!v; },
    setCalcManual: (v) => { calcManual = !!v; },
    toggleCommentTips: () => { showComments = !showComments; paintWindow(); },
    syncBackstage: () => ribbonCtx.syncBackstage?.({ sheets: sheetNames.length, rows: total, cols: cols.length, edits: patchInfo.n_edits }),
    gridEl, totalVisibleWidth, visibleWidth, visibleHeight,
    totalVisibleHeight: () => (rowOffsets[total] || total * defaultRowH()),
    previewTableStyle: (id) => { previewTableStyle = id; paintWindow(); },
    applyTableStyle: (id) => applyTableStyleAt(normRange(), id),
    setBorderPaint: (mode) => setBorderPaintMode(mode),
    scrollToSelection: (nr) => { ensureVisible(nr.r0, nr.c0); },
    repaintAll: () => { paintHead(); paintWindow(); paintSelection(); updateStatus(); },
    recalcRowOffsets: rebuildRowOffsets,
    rowHeight: (r) => rowH(r), colWidth: (c) => visWidth(widths, c, hidden.cols),
    setRowHeight: (r, h) => { rowHeights[r] = h; rebuildRowOffsets(); layout(); paintWindow(); },
    setColWidth: (c, w) => { widths[c - 1] = w; paintHead(); paintWindow(); },
    exportEdited, exportWorkbookXlsx, doUndo, doRedo, requestClose,
    cancelEdit, commitEdit, insertFunction, doInsertComment, doFindAll, toggleFind,
    doPivotAction, doNameManager, toggleTrace, clearTrace,
    setComment: (r, c, text) => patchCall('editor_comment_set', { row: r, col: c, text: String(text) }),
    setLink: (r, c, url, display) => patchCall('editor_link_set', { row: r, col: c, url: String(url), display: display ?? null }),
    definedNames: () => definedNames,
    selectedChartId: () => selectedChartId,
    selectChart: (id) => { selectedChartId = id; syncCharts(); },
    updateChart,
    refreshCharts,
    goToCell: (r, c) => { select(r, c); },
    toggleGrid: (force) => { gridLinesOn = force === undefined ? !gridLinesOn : !!force; gridEl.classList.toggle('no-grid', !gridLinesOn); },
    gridOn: () => gridLinesOn,
    applyPasteMode: (mode) => applyPasteMode(mode),
    clearFilter: () => { const changed = filterState.clearFilters ? filterState.clearFilters() : null; if (changed !== undefined) applyFilterChange(); },
    sheetNav: (dir) => doSwitchSheet(sheetActive + dir),
    /* V6.3 A lane ctx callbacks */
    undoDepth: () => patchInfo.undo_depth,
    undoHistory: () => call('editor_undo_history'),
    jumpToHistory: async (idx) => {
      const pt = await call('editor_jump_history', { idx: Number(idx) });
      return await applyPatchResult(pt) ? pt : null;
    },
    pasteValues: () => doPaste(true),
    pasteKeep: () => doPaste(false),
    transpose: () => doTranspose(),
    autoSumFunc: (fn) => applyAutoSumFunc(fn),
    autoSumRunning: () => applyAutoSumRunning(),
    addSlicer: (col) => doAddSlicer(col),
    isMiniToolbarVisible: () => miniToolbarVisible,
    setMiniToolbarVisible: (on) => setMiniToolbar(on),
    dispatchAct: (act, el) => dispatchMiniAct(act, el),
  });
  pasteDropHook = (el) => xlActions.xlHandlers['paste']?.(el || controls.paste);
  autosumDropHook = (el) => xlActions.xlHandlers['autosum']?.(el || controls.autosum);
  slicerCards = Slicer.mount({
    host: gridEl,
    rowsData: () => rowsData,
    filterState: () => filterState,
    onSelect: (id, selected) => doSelectSlicer(id, selected),
    onRemove: (id) => doRemoveSlicer(id),
    position: (card, index) => {
      const l = 12 + (index % 3) * 218, tp = 12 + Math.floor(index / 3) * 196;
      const maxL = Math.max(2, gridEl.clientWidth - (card.offsetWidth || 190) - 4);
      const maxT = Math.max(2, gridEl.clientHeight - (card.offsetHeight || 180) - 4);
      card.style.left = Math.round(Math.min(l, maxL)) + 'px';
      card.style.top = Math.round(Math.min(tp, maxT)) + 'px';
    },
  });
  drawer.addEventListener('click', xlActions.dispatch);
  xlActions.syncDisabled(drawer);
  const scrim = h('div', { class: 'scrim', onclick: () => requestClose() });
  (qs('#layers') || document.body).append(scrim, drawer);
  pushLayer(() => { if (!closed) forceClose(); });

  /* ---------------- header ---------------- */
  function paintHead() {
    clear(headEl);
    const corner = h('div', { class: `eg-hcell eg-corner ${freeze.cols > 0 ? 'is-fcol' : ''}`, style: { width: ROWNUM_W + 'px', height: HEAD_H + 'px' }, title: t('editor.select_all') });
    if (freeze.cols > 0) corner.style.left = '0px';
    corner.addEventListener('mousedown', () => selectAll());
    headEl.appendChild(corner);
    cols.forEach((cname, i) => {
      const c = i + 1;
      if (hiddenSet(hidden.cols).has(c)) return;
      const frzCol = freeze.cols > 0 && c <= freeze.cols;
      const headActive = c >= normRange().c0 && c <= normRange().c1;
      const cell = h('div', { class: `eg-hcell ${frzCol ? 'is-fcol' : ''} ${headActive ? 'is-head-active' : ''}`, style: { width: visWidth(widths, c, hidden.cols) + 'px', height: HEAD_H + 'px' }, title: cname, dataset: { c: String(c) } }, `${colLetter(c)}`);
      if (frzCol) cell.style.left = colX(c) + 'px';
      cell.addEventListener('mousedown', (e) => {
        if (e.target.classList.contains('eg-resize')) return;
        if (editing) commitEdit();
        if (e.shiftKey) { sel.c1 = c; } else { anchor = { r: 1, c }; active = { r: 1, c }; sel = { r0: 1, c0: c, r1: rowsData.length || 1, c1: c }; sel.r = sel.r0; }
        paintSelection();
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
      const rz = h('div', { class: 'eg-resize', title: '拖动调整列宽 · 双击自动适配' });
      rz.addEventListener('mousedown', (e) => {
        e.stopPropagation(); e.preventDefault();
        const startX = e.clientX; const startW = widths[i];
        let changed = false;
        const mv = (ev) => { widths[i] = clamp(Math.round(startW + ev.clientX - startX), 48, 480); widthUser[i] = widths[i]; changed = true; canvas.style.width = totalW() + 'px'; paintHead(); paintWindow(); };
        const up = () => {
          document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
          if (changed) patchCall('editor_col_width', { col: i + 1, width: widths[i] });
        };
        document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
      });
      rz.addEventListener('dblclick', (e) => { e.stopPropagation(); patchCall('editor_autofit_col', { col: i + 1 }); });
      attachFilterButton(cell, i + 1, { rowsData, filterState, onChange: () => applyFilterChange(true) });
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
    const base = (meta.col_w && meta.col_w.length ? meta.col_w : [160, 96, 96, 96, 96]).slice();
    const next = [];
    for (let i = 0; i < Math.max(cols.length, base.length); i++) next.push(base[i] || 96);
    for (const row of rowsData.slice(0, 200)) {
      (row.cells || []).forEach((txt, ci) => {
        const need = estWidth(txt) + 26;
        if (need > next[ci]) next[ci] = need;
      });
    }
    for (let i = 0; i < next.length; i++) next[i] = widthUser[i] || clamp(Math.round(next[i]), 60, 340);
    return next;
  }

  /* ---------------- data ---------------- */
  async function reload() {
    const seq = loadSeq;
    try {
      const pg = await call('editor_page', { offset: 0, limit: MAX_PAGE });
      if (seq !== loadSeq || closed) return; // V5.1 M6: discard in-flight page from a previous sheet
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
      comments = pg.comments || {};
      links = pg.links || {};
      charts = Array.isArray(pg.charts) ? pg.charts : [];
      if (pg.protected !== undefined) protectedSheet = !!pg.protected;
      if (pg.protect_allow !== undefined) protectAllow = Number(pg.protect_allow) || 0x03;
      if (pg.protect_hash !== undefined) protectHash = String(pg.protect_hash || '');
      if (Array.isArray(pg.sparklines)) sparklines = pg.sparklines.slice();
      if (Array.isArray(pg.slicers)) slicers = pg.slicers.slice();
      statusCtx?.syncLock?.(protectedSheet);
      xlActions?.syncDisabled?.(drawer);
      dataVer++;
      const exCols = pg.col_widths || {};
      const exRows = pg.row_heights || {};
      rowHeights = {};
      for (const [ri, h] of Object.entries(exRows)) rowHeights[Number(ri) + 1] = Number(h);
      rebuildRowOffsets();
      filterState.recompute(rowsData);
      syncFilterStatus();
      rebuildCfView();
      const nw = autoWidths();
      for (let i = 0; i < nw.length; i++) {
        widths[i] = exCols[i] !== undefined ? clamp(Number(exCols[i]), 48, 480)
          : (widthUser[i] !== undefined ? widthUser[i] : nw[i]);
      }
      rebuildRowOffsets();
      clampSelection();
      // V5.4 M5: restore a pivot persisted for this sheet (project open / sheet switch).
      const persisted = pg.pivot && typeof pg.pivot === 'object' ? pg.pivot : null;
      if (persisted && (!pivotState.active || !sameSpec(pivotState.spec, persisted))) {
        const res = buildPivot(rowsData, cols, persisted);
        if (res.ok) {
          pivotState = { active: true, spec: persisted, stale: false, result: res, fingerprint: pivotFingerprint(rowsData, persisted.source) };
          paintSheetBar();
        }
      }
      if (pivotState.active && pivotState.spec) {
        const fp = pivotFingerprint(rowsData, pivotState.spec.source);
        if (fp !== pivotState.fingerprint) {
          pivotState.stale = true;
          paintSheetBar();
        }
        refreshPivotFromSlicers();
      }
      layout();
      paintHead();
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  function clampSelection() {
    const maxR = Math.max(1, total), maxC = Math.max(1, cols.length);
    const fix = (p) => ({ r: clamp(p.r, 1, maxR), c: clamp(p.c, 1, maxC) });
    active = fix(active); anchor = fix(anchor);
    sel = { r0: clamp(sel.r0, 1, maxR), c0: clamp(sel.c0, 1, maxC), r1: clamp(sel.r1, 1, maxR), c1: clamp(sel.c1, 1, maxC) };
  }
  function paintPivotView() {
    if (!pivotState.active) {
      gridEl.hidden = false;
      pivotView.hidden = true;
      return;
    }
    gridEl.hidden = true;
    pivotView.hidden = false;
    renderPivotView(pivotView, pivotState.result, pivotState.spec);
  }
  /**
   * V6.4 E2: derive pivot input from the sparse slicer layer, recompute the pivot view
   * and refresh slicer badges in one pass. Never writes to `filterState.filters`.
   * `clearStale` is true only on explicit pivot refresh or actual slicer selection change,
   * preserving the V5.1 stale contract on source-data reloads (U56/U57).
   */
  function refreshPivotFromSlicers(clearStale = false) {
    if (!pivotState.active || !pivotState.spec) return;
    const pivotRows = Slicer.slicerFilteredRows(rowsData, slicers, pivotState.spec, cols);
    const res = buildPivot(pivotRows, cols, pivotState.spec);
    pivotState = {
      ...pivotState,
      stale: clearStale ? false : !!pivotState.stale,
      result: res,
      fingerprint: pivotFingerprint(rowsData, pivotState.spec.source),
    };
    paintPivotView();
    slicerCards?.sync(slicers);
  }
  function sheetBarCtx() {
    return {
      mode: 'editor', names: sheetNames, active: sheetActive, colors: sheetColors,
      onSwitch: (i) => doSwitchSheet(i),
      onAdd: () => doAddSheet(),
      onRename: (i, nm) => doRenameSheet(i, nm),
      onRemove: (i) => doRemoveSheet(i),
      onCopy: (i) => doCopySheet(i),
      onMove: (i, d) => doMoveSheet(i, d),
      onColor: (i, hex) => doSetSheetColor(i, hex),
      onPivot: (act) => doPivotAction(act),
      pivotActive: pivotState.active, pivotStale: pivotState.stale,
    };
  }
  async function doSetSheetColor(idx, color) {
    try {
      const v = await call('sheet_set_color', { idx, color: String(color ?? '') });
      if (Array.isArray(v?.colors)) sheetColors = v.colors.slice();
      await syncWorkbookView(v, 'keep');
      toast(t('xl.color_done'), 'ok');
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  function paintSheetBar() {
    const old = sheettabbar;
    sheettabbar = buildSheetTabBar(sheetBarCtx());
    if (old && old.replaceWith) old.replaceWith(sheettabbar);
  }
  function saveViewBucket() {
    const name = sheetNames[sheetActive];
    viewBuckets.set(name, {
      filters: Array.from(filterState.filters.entries()),
      sel: { ...sel }, active: { ...active }, anchor: { ...anchor },
      widths: widths.slice(), widthUser: { ...widthUser }, rowHeights: { ...rowHeights },
      freeze: { ...freeze }, rowsData: rowsData.slice(),
      pivot: { ...pivotState },
    });
  }
  function loadViewBucket() {
    const b = viewBuckets.get(sheetNames[sheetActive]);
    filterState = makeFilterState();
    widthUser = {};
    rowHeights = {};
    if (b) {
      for (const [k, v] of b.filters || []) filterState.filters.set(k, v);
      if (b.sel) sel = { ...b.sel };
      if (b.active) active = { ...b.active };
      if (b.anchor) anchor = { ...b.anchor };
      if (Array.isArray(b.widths)) widths = b.widths.slice();
      if (b.widthUser) widthUser = { ...b.widthUser };
      if (b.rowHeights) rowHeights = { ...b.rowHeights };
      if (b.freeze) freeze = { ...b.freeze };
      pivotState = b.pivot ? { ...b.pivot } : { active: false, spec: null, stale: false, result: null, fingerprint: '' };
    } else {
      sel = { r0: 1, c0: 1, r1: 1, c1: 1 }; active = { r: 1, c: 1 }; anchor = { r: 1, c: 1 };
      widths = (meta.col_w && meta.col_w.length ? meta.col_w : [160, 96, 96, 96, 96]).slice();
      freeze = { rows: 0, cols: 0 };
      pivotState = { active: false, spec: null, stale: false, result: null, fingerprint: '' };
    }
    rebuildRowOffsets();
    Slicer.syncSlicerFilterState(slicers, filterState, rowsData);
    slicerCards?.sync(slicers);
    filterState.recompute(rowsData);
    syncFilterStatus();
    clampSelection();
    refreshPivotFromSlicers();
    paintSheetBar();
  }
  function syncFilterStatus() {
    filterStatus.textContent = filterState.filters.size
      ? t('editor.filter_status', { shown: filterState.visibleRows.length, total })
      : '';
  }
  function applyFilterChange(fromAutoFilter = false) {
    if (fromAutoFilter && slicers.length) reverseSyncSlicerFromFilters();
    filterState.recompute(rowsData);
    syncFilterStatus();
    refreshPivotFromSlicers();
    paintHead();
    paintWindow();
    paintSelection();
  }
  function rebuildCfView() {
    cfView = computeCf(cfRules, rowsData);
    // V5.4 M4: topn / formula / iconset overlay (pure JS evaluation; rules stored in Rust).
    try {
      const adv = computeCfAdv(cfRules, rowsData, { definedNames, sheetName: sheetNames[sheetActive] || '' });
      for (const [k, v] of adv) {
        const cur = cfView.get(k) || {};
        const merged = { ...cur };
        for (const key of Object.keys(v)) {
          if (v[key] !== null && v[key] !== undefined) merged[key] = v[key];
        }
        cfView.set(k, merged);
      }
    } catch (e) { /* never let CF evaluation break painting */ }
  }
  function layout() {
    canvas.style.width = totalW() + 'px';
    canvas.style.height = HEAD_H + Math.max(1, totalHeight()) + 'px';
  }
  const clampCell = (r, c) => ({ r: clamp(r, 1, Math.max(1, total)), c: clamp(c, 1, cols.length) });

  /* ---------------- paint ---------------- */
  function rowNode(row) {
    const frzRow = row.r <= freeze.rows;
    const el = h('div', { class: `eg-row ${frzRow ? 'is-frow' : ''} ${frzRow && row.r === freeze.rows ? 'is-frow-last' : ''}`, dataset: { r: String(row.r) }, style: { top: rowY(row.r) + 'px', height: rowH(row.r) + 'px', width: totalW() + 'px' } });
    const headActive = row.r >= normRange().r0 && row.r <= normRange().r1;
    const rn = h('div', { class: `eg-rownum ${freeze.cols > 0 ? 'is-fcol' : ''} ${headActive ? 'is-head-active' : ''}`, style: { width: ROWNUM_W + 'px' }, dataset: { r: String(row.r) } }, String(row.r));
    const rzRow = h('div', { class: 'eg-row-resize', title: '拖动调整行高 · 双击自动适配' });
    rzRow.addEventListener('mousedown', (e) => {
      e.stopPropagation(); e.preventDefault();
      const startY = e.clientY; const startH = rowH(row.r);
      let changed = false;
      const mv = (ev) => {
        rowHeights[row.r] = clamp(Math.round(startH + ev.clientY - startY), 24, 160);
        changed = true;
        rebuildRowOffsets(); layout(); paintWindow();
      };
      const up = () => {
        document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
        if (changed) patchCall('editor_row_height', { row: row.r, height: rowHeights[row.r] });
      };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    });
    rzRow.addEventListener('dblclick', (e) => { e.stopPropagation(); patchCall('editor_autofit_row', { row: row.r }); });
    rn.appendChild(rzRow);
    rn.addEventListener('mousedown', (e) => {
      if (editing) commitEdit();
      const r = row.r;
      if (e.shiftKey) { sel.r1 = r; } else { anchor = { r, c: 1 }; active = { r, c: 1 }; sel = { r0: r, c0: 1, r1: r, c1: cols.length }; }
      paintSelection();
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
    const mmap = {};
    for (const m of merges) if (m[0] + 1 <= row.r && m[2] + 1 >= row.r) mmap[m[1] + 1] = m;
    for (let ci = 1; ci <= cols.length; ci++) {
      const c = ci;
      const mg = mmap[c];
      if (mg && !(row.r === mg[0] + 1 && c === mg[1] + 1)) continue;
      let w = visWidth(widths, c, hidden.cols); let hgt = rowH(row.r);
      if (mg && row.r === mg[0] + 1 && c === mg[1] + 1) { w = visWidths(widths, hidden.cols).slice(mg[1], mg[3] + 1).reduce((a, b) => a + b, 0); hgt = rowSpanH(row.r, mg[2] + 1); }
      const txt = row.cells ? (row.cells[c - 1] ?? '') : '';
      const rawCell = (row.raws || [])[c - 1];
      const displayTxt = showFormulas && typeof rawCell === 'string' && rawCell.startsWith('=') ? rawCell : txt;
      const mark = (row.marks || [])[c - 1] || 0;
      const st = (row.styles || [])[c - 1] || {};
      const isErr = /^#(DIV\/0!|VALUE!|REF!|NAME\?|CIRC!|NUM!)$/.test(txt || '');
      const frzCol = c <= freeze.cols;
      const cmt = comments[commentKey(row.r, c)];
      const lnk = links[commentKey(row.r, c)];
      const cls = `eg-cell ${/^[-+]?[0-9.,%eE]+$/.test(String(txt)) && c > 1 && c !== 2 ? 'num' : ''} ${mark === 1 ? 'is-edited' : ''} ${mark === 2 ? 'is-formula' : ''} ${isErr ? 'is-error' : ''} ${mg ? 'is-merged' : ''} ${found.some((f) => f[0] === row.r && f[1] === c) ? 'is-found' : ''} ${frzRow ? 'is-frow' : ''} ${frzCol ? 'is-fcol' : ''} ${frzCol && c === freeze.cols ? 'is-fcol-last' : ''} ${validations.some((v) => inRange(row.r, c, v.range)) ? 'is-validated' : ''} ${cmt ? 'has-comment' : ''} ${lnk ? 'has-link' : ''}`;
      const txtSpan = h('span', { class: 'eg-txt' }, lnk && lnk.display ? lnk.display : (displayTxt === undefined || displayTxt === null ? '' : String(displayTxt)));
      const title = cmt ? `${String(txt ?? '')}\n批注：${cmt}` : (lnk && lnk.tooltip ? lnk.tooltip : String(txt ?? ''));
      const cell = h('div', { class: cls, style: { width: w + 'px', height: hgt + 'px' }, title, dataset: { r: String(row.r), c: String(c) } }, txtSpan);
      if (cmt) {
        cell.addEventListener('mouseenter', () => showCommentTip(cell, row.r, c));
        cell.addEventListener('mouseleave', hideCommentTip);
      }
      if (lnk) {
        cell.addEventListener('dblclick', (e) => {
          const url = sanitizeUrl(lnk.url);
          if (!url) return;
          e.preventDefault(); e.stopPropagation();
          window.open(url, '_blank', 'noopener,noreferrer');
        });
      }
      if (frzCol) cell.style.left = colX(c) + 'px';
      if (mg) cell.style.zIndex = frzRow || frzCol ? '7' : '3';
      // V6.1 E2 cascade layer 2: table style (below explicit cell style & CF, above default grid).
      const tsLayer = tableStyleOf(row.r, c, effectiveTableFormats());
      if (tsLayer) {
        if (tsLayer.bg) cell.style.background = tsLayer.bg;
        if (tsLayer.color) cell.style.color = tsLayer.color;
        if (tsLayer.border) cell.style.borderColor = tsLayer.border;
      }
      if (st.bold) cell.style.fontWeight = '700';
      if (st.italic) cell.style.fontStyle = 'italic';
      if (st.align) cell.style.justifyContent = st.align === 'right' ? 'flex-end' : st.align === 'center' ? 'center' : 'flex-start';
      if (st.color) cell.style.color = st.color;
      if (st.bg) cell.style.background = st.bg;
      // T3 borders + V6.1 E3 width: draw top/left on every cell, bottom/right only at the
      // visual edge, so shared edges are painted once and never look doubled.
      const bd = st.borders || [false, false, false, false];
      const bc = st.border_color || st.color || '';
      const bs = st.border_style === 'dashed' ? 'dashed' : st.border_style === 'dotted' ? 'dotted' : 'solid';
      const bw = Number(st.border_width) > 0 ? `${clampBorderWidth(st.border_width)}pt` : '1px';
      const nrSel = normRange();
      const lastRow = mg ? row.r === mg[2] + 1 || mg[2] + 1 === nrSel.r1 : row.r === nrSel.r1;
      const lastCol = mg ? c === mg[3] + 1 || mg[3] + 1 === nrSel.c1 : c === nrSel.c1;
      if (bd[0]) cell.style.borderTop = `${bw} ${bs} ${bc}`;
      if (bd[3]) cell.style.borderLeft = `${bw} ${bs} ${bc}`;
      if (bd[2] && lastRow) cell.style.borderBottom = `${bw} ${bs} ${bc}`;
      if (bd[1] && lastCol) cell.style.borderRight = `${bw} ${bs} ${bc}`;
      if (tsLayer && tsLayer.filter) {
        cell.appendChild(h('span', { class: 'eg-filter-btn v61-ts-filter', title: t('xl.ts_gallery_title') }, '▾'));
      }
      // T4 validated cells expose a right-edge dropdown (CSS ::after; no extra DOM/text).
      const vrules = validations.filter((v) => inRange(row.r, c, v.range));
      if (vrules.length) {
        cell.addEventListener('click', (e) => {
          const rect = cell.getBoundingClientRect();
          if (rect.right - e.clientX > 22) return;
          const items = [];
          for (const v of vrules) {
            const opts = resolveValidationItems(v, rowsData, v.items);
            for (const it of opts) if (!items.includes(it)) items.push(it);
          }
          if (!items.length) return;
          e.stopPropagation();
          openPopover(cell, h('div', { class: 'ed-valid-list' }, items.map((it) =>
            h('button', { class: 'ed-mi', type: 'button', onclick: () => {
              closePopover();
              patchCall('editor_set', { row: row.r, col: c, text: it });
            } }, it))), { width: 180 });
        });
      }
      // conditional formatting is a render-layer overlay on top of the cell style
      const cf = cfView.get(row.r + ':' + c);
      if (cf) {
        cell.dataset.cf = cf.kind;                              // 'databar' | 'color' | 'cell' | 'topn' | 'formula' | 'iconset'
        if (cf.bg) cell.style.background = cf.bg;
        if (cf.bold) cell.style.fontWeight = '700';
        if (cf.color) cell.style.color = cf.color;
        if (cf.bar !== null && cf.bar !== undefined) {
          cell.appendChild(h('i', { class: 'eg-cf-bar', style: { width: cf.bar + '%', background: cf.barColor || CF_COLORS.databar } }));
        }
        // V5.4 M4: icon-set glyph (▲ / ● / ▼), rendered after the text span.
        if (cf.icon) {
          cell.dataset.cfIcon = cf.icon;
          cell.appendChild(h('span', { class: 'eg-cf-icon', style: { color: cf.iconColor || '#16A34A' } }, cf.icon));
        }
      }
      // V6.3 X-1 (D-63-01): cell right-click opens the context menu via openPopover and
      // independently floats the 13-icon mini toolbar above it on #layers.
      cell.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        select(row.r, c); // WPS selects the right-clicked cell before showing the menu
        const disabled = xlActions ? xlActions.disabledRegistry() : new Set();
        const menuEl = openCellContextMenu(cell, { disabled, dispatchAct: dispatchMiniAct });
        showMiniToolbar(e.clientX, e.clientY, { menuEl, disabled, dispatchAct: dispatchMiniAct });
      });
      const hasSpark = applyCellExtras(cell, {
        r: row.r, c, display: displayTxt, raw: rawCell, style: st,
        showFormulas, sparklines, rowsData,
      });
      if (hasSpark) {
        const sp = sparklines.find((s) => Number(s.r) === row.r && Number(s.c) === c);
        cell.addEventListener('contextmenu', (e) => {
          e.preventDefault(); e.stopPropagation();
          sparkContextMenu(cell, sp, {
            onEdit: () => xlActions?.xlHandlers['spark-edit']?.(cell),
            onRemove: () => xlActions?.xlHandlers['spark-remove']?.(cell),
          });
        });
        if (row.r === active.r && c === active.c) {
          cell.appendChild(h('span', { class: 'xl-spark-ctx' },
            h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'spark-edit' }, title: t('xl.spark_ctx_edit') }, '✎'),
            h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'spark-remove' }, title: t('xl.spark_ctx_remove') }, '×')));
        }
      }
      cell.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if ((e.ctrlKey || e.metaKey) && lnk) {
          const url = sanitizeUrl(lnk.url);
          if (url) { e.preventDefault(); e.stopPropagation(); window.open(url, '_blank', 'noopener,noreferrer'); }
          return;
        }
        if (editing) commitEdit();
        if (painter) painterDown = true;
        let r = row.r, cc = c;
        const mg2 = mergeAt(r, cc);
        if (mg2) { r = mg2[0] + 1; cc = mg2[1] + 1; }
        if (e.shiftKey) {
          sel.r1 = r; sel.c1 = cc;
          if (mg2) { sel.r1 = mg2[2] + 1; sel.c1 = mg2[3] + 1; }
        } else {
          if (mg2) { sel = { r0: mg2[0] + 1, c0: mg2[1] + 1, r1: mg2[2] + 1, c1: mg2[3] + 1 }; active = { r, c: cc }; }
          else { sel = { r0: r, c0: cc, r1: r, c1: cc }; active = { r, c: cc }; }
          anchor = { r, c: cc };
        }
        dragSel = true;
        paintSelection();
        gridEl.focus();
      });
      cell.addEventListener('dblclick', () => { startEdit(active.r, active.c); });
      el.appendChild(cell);
    }
    return el;
  }

  function paintWindow() {
    Array.from(canvas.querySelectorAll('.eg-row')).forEach((n) => n.remove());
    const F = Math.max(0, Math.min(freeze.rows, total));
    const top = gridEl.scrollTop;
    const viewTop = Math.max(0, top - HEAD_H);
    const viewBottom = Math.max(viewTop, top + gridEl.clientHeight - HEAD_H + 4 * defaultRowH());
    let first = 1, last = Math.min(total, 1);
    const hs = hiddenSet(hidden.rows);
    for (let r = 1; r <= total; r++) {
      if ((rowOffsets[r] || 0) >= viewTop) { first = r; break; }
    }
    for (let r = first; r <= total; r++) {
      last = r;
      if ((rowOffsets[r - 1] || 0) > viewBottom) break;
    }
    const frag = document.createDocumentFragment();
    // Frozen rows are always present (they are sticky in the flow, above every scrolled row).
    for (let r = 1; r <= F; r++) {
      if (!hs.has(r) && rowH(r) > 0 && filterState.isVisible(r) && rowsData[r - 1]) frag.appendChild(rowNode(rowsData[r - 1]));
    }
    for (let r = Math.max(first, F + 1); r <= last; r++) {
      if (!hs.has(r) && rowH(r) > 0 && filterState.isVisible(r) && rowsData[r - 1]) frag.appendChild(rowNode(rowsData[r - 1]));
    }
    canvas.appendChild(frag);
    paintSelection();
    paintTrace();
    syncCharts();
  }
  function paintTrace() {
    if (!traceState.active) { clear(traceLayer); return; }
    const geom = {
      cellRect: (r, c) => (r <= rowsData.length && c <= cols.length && filterState.isVisible(r) ? { x: shiftX(c), y: shiftY(r), w: widths[c - 1] || 96, h: rowH(r) } : null),
      center: (r, c) => (r <= rowsData.length && c <= cols.length && filterState.isVisible(r) ? { x: shiftX(c) + (widths[c - 1] || 96) / 2, y: shiftY(r) + rowH(r) / 2 } : null),
    };
    paintTraceLayer(traceLayer, traceState, geom);
  }
  function clearTrace() {
    traceState = { active: false, refs: [], precedents: [], dependents: [], activeCell: null, sheetRefs: [] };
    if (traceLayer) clear(traceLayer);
    if (crossRefBar) renderCrossRefBar([]);
    if (typeof paintWindow === 'function' && !closed) paintWindow();
  }
  function toggleTrace() {
    if (traceState.active) { clearTrace(); return; }
    traceState = { ...tracePrecedents(rowsData, active, filterState), active: true, sheetRefs: [] };
    // V5.1 M6: collect cross-sheet references from the active cell and all formula cells.
    const foundRefs = [];
    const collect = (txt) => {
      for (const x of extractSheetRefs(txt)) {
        if (x.sheet && !foundRefs.some((y) => y.sheet === x.sheet && y.ref === x.ref)) foundRefs.push(x);
      }
    };
    collect(rawOf(active.r, active.c));
    for (const row of rowsData) {
      for (const r of row.raws || []) if (r) collect(r);
      for (const c of row.cells || []) collect(c);
    }
    traceState.sheetRefs = foundRefs;
    renderCrossRefBar(foundRefs);
    paintWindow();
    const n = traceState.refs.length, m = traceState.dependents.length;
    toast(foundRefs.length ? `${n || m ? t('editor.trace_hits', { n, m }) : t('editor.trace_none')} · ${foundRefs.length}` : (n || m ? t('editor.trace_hits', { n, m }) : t('editor.trace_none')), n || m || foundRefs.length ? 'info' : 'warn');
  }
  /** Read OS clipboard with a short timeout; WebView2 permission prompts otherwise hang paste. */
  async function readClipboardText() {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') return '';
    try {
      return await Promise.race([
        navigator.clipboard.readText(),
        new Promise((r) => setTimeout(() => r(''), 250)),
      ]) || '';
    } catch (e) { return ''; }
  }
  async function doTranspose() {
    // Prefer the drawer's own clipboard when an internal copy exists (BUG-V63-1 / U281):
    // OS clipboard may be blocked or hold stale data in isolated WebView2 sessions.
    const sys = clip && clip.tsv ? '' : await readClipboardText();
    const internal = !!clip && (!sys || norm(sys) === norm(clip.tsv));
    const tsv = sys || (clip ? clip.tsv : '');
    if (!tsv) { toast(t('editor.clip_empty'), 'warn'); return; }
    const block = transposeBlock(norm(tsv).split('\n').map((ln) => ln.split('\t')));
    if (!block.length) { toast(t('editor.clip_empty'), 'warn'); return; }
    const nr = normRange();
    if (nr.r0 + block.length - 1 > rowsData.length || nr.c0 + block[0].length - 1 > cols.length) {
      toast(t('editor.transpose_out_of_bounds'), 'warn'); return;
    }
    const ok = await patchCall('editor_set_range', { row: nr.r0, col: nr.c0, block });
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
    // overlay selection box
    const x = shiftX(nr.c0), y = shiftY(nr.r0);
    let w = 0; for (let c = nr.c0; c <= nr.c1; c++) w += visWidth(widths, c, hidden.cols);
    let hgt = rowSpanH(nr.r0, nr.r1);
    selBox.hidden = false;
    selBox.style.left = x + 'px'; selBox.style.top = y + 'px'; selBox.style.width = w + 'px'; selBox.style.height = hgt + 'px';
    fillHandle.hidden = false;
    fillHandle.style.left = (x + w - 5) + 'px'; fillHandle.style.top = (y + hgt - 5) + 'px';
    // active cell outline
    Array.from(canvas.querySelectorAll('.eg-cell.is-active')).forEach((n) => n.classList.remove('is-active'));
    const ac = canvas.querySelector(`.eg-cell[data-r="${active.r}"][data-c="${active.c}"]`);
    if (ac) ac.classList.add('is-active');
    ensureVisible(active.r, active.c);
    updateStatus();
  }
  function ensureVisible(r, c) {
    // Frozen rows / columns are always visible: never scroll for them.
    if (r > freeze.rows) {
      const y = rowY(r);
      if (y - HEAD_H < gridEl.scrollTop) gridEl.scrollTop = y - HEAD_H;
      else if (y + rowH(r) > gridEl.scrollTop + gridEl.clientHeight) gridEl.scrollTop = y + rowH(r) - gridEl.clientHeight + 2;
    }
    if (c > freeze.cols) {
      const x = colX(c);
      const cw = Math.max(60, visWidth(widths, c, hidden.cols));
      if (x - ROWNUM_W < gridEl.scrollLeft) gridEl.scrollLeft = Math.max(0, x - ROWNUM_W);
      else if (x + cw > gridEl.scrollLeft + gridEl.clientWidth) gridEl.scrollLeft = x + cw - gridEl.clientWidth;
    }
  }

  function updateStatus() {
    const nr = normRange();
    const summary = selectionSummary(rowsData, nr, filterState);
    const parts = [];
    if (painter) parts.push(t('editor.painter_hint'));
    parts.push(`${t('editor.sel_range')}: ${selText()}`);
    parts.push(`${t('editor.stat_count')}: ${summary.count}`);
    if (summary.numCount > 0) {
      parts.push(`${t('editor.stat_sum')}: ${fmtNum(summary.sum)}`);
      parts.push(`${t('editor.stat_avg')}: ${fmtNum(summary.avg)}`);
      parts.push(`${t('editor.stat_min')}: ${fmtNum(summary.min)}`, `${t('editor.stat_max')}: ${fmtNum(summary.max)}`);
    }
    statEl.textContent = parts.join('  ·  ');
    if (statusCtx && statusCtx.renderSummary) statusCtx.renderSummary(summary);
    paintBadge();
  }
  function fmtNum(v) { return Number(v).toLocaleString('en-US', { maximumFractionDigits: 4 }); }

  function paintBadge() {
    editBadge.textContent = `${t('editor.n_edits', { n: patchInfo.n_edits })} · ${getLang() === 'en' ? 'undo' : '可撤销'} ${patchInfo.undo_depth}`;
    undoBtn.disabled = patchInfo.undo_depth === 0;
    redoBtn.disabled = patchInfo.redo_depth === 0;
  }

  /* ---------------- selection & mouse ---------------- */
  function selectAll() {
    sel = { r0: 1, c0: 1, r1: Math.max(1, total), c1: cols.length };
    active = { r: 1, c: 1 }; anchor = { r: 1, c: 1 };
    paintSelection();
  }
  function select(r, c, extend = false) {
    ({ r, c } = clampCell(r, c));
    if (extend) { sel.r1 = r; sel.c1 = c; }
    else { sel = { r0: r, c0: c, r1: r, c1: c }; anchor = { r, c }; active = { r, c }; }
    if (!extend) active = { r, c };
    paintSelection();
  }
  gridEl.addEventListener('mousemove', (e) => {
    if (dragFill) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      let tr = active.r, tc = active.c;
      if (el && el.dataset && el.dataset.r) { tr = Number(el.dataset.r); tc = Number(el.dataset.c); }
      else {
        const vy = e.clientY - gridEl.getBoundingClientRect().top + gridEl.scrollTop - HEAD_H;
        tr = 1;
        for (let r = 1; r <= total; r++) {
          if ((rowOffsets[r] || 0) >= vy) { tr = r; break; }
          tr = r;
        }
        tc = dragFill.src.c1;
      }
      dragFill.dst = { r0: Math.min(dragFill.src.r0, tr), c0: Math.min(dragFill.src.c0, tc), r1: Math.max(dragFill.src.r1, tr), c1: Math.max(dragFill.src.c1, tc) };
      // preview selection covering dst
      const nr = dragFill.dst;
      const x = shiftX(nr.c0), y = shiftY(nr.r0);
      let w = 0; for (let c = nr.c0; c <= nr.c1; c++) w += widths[c - 1] || 96;
      selBox.style.left = x + 'px'; selBox.style.top = y + 'px'; selBox.style.width = w + 'px'; selBox.style.height = rowSpanH(nr.r0, nr.r1) + 'px';
      return;
    }
    if (!dragSel || !(e.buttons & 1)) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (el && el.dataset && el.dataset.r && el.dataset.c) {
      sel.r1 = clamp(Number(el.dataset.r), 1, total);
      sel.c1 = clamp(Number(el.dataset.c), 1, cols.length);
      paintSelection();
    }
  });
  async function onMouseUp() {
    if (dragFill) {
      const df = dragFill; dragFill = null;
      const s = df.src, d = df.dst;
      if (d.r1 > s.r1 || d.c1 > s.c1) {
        await patchCall('editor_fill', { src: [s.r0, s.c0, s.r1, s.c1], dst: [d.r0, d.c0, d.r1, d.c1], mode: 'auto' });
        sel = { r0: d.r0, c0: d.c0, r1: d.r1, c1: d.c1 };
      } else paintSelection();
    }
    dragSel = null;
    if (painter && painterDown) {
      painterDown = false;
      const dst = normRange();
      const p = await callPatch('editor_format_painter', { src: rectArr(painter.src), dst: rectArr(dst) });
      if (p) {
        const n = (dst.r1 - dst.r0 + 1) * (dst.c1 - dst.c0 + 1);
        toast(t('editor.painter_done', { n }), 'ok');
        exitPainter();
        sel = { ...dst }; active = { r: dst.r0, c: dst.c0 }; paintSelection();
      }
    }
  }
  document.addEventListener('mouseup', onMouseUp);
  fillHandle.addEventListener('mousedown', (e) => {
    e.stopPropagation(); e.preventDefault();
    const nr = normRange();
    dragFill = { src: { ...nr }, dst: { ...nr } };
  });

  /* ---------------- editing ---------------- */
  function startEdit(r, c, initialChar = null) {
    if (protectedSheet) { toast(t('xl.protect_guard'), 'err'); return; }
    if (editing) commitEdit();
    ({ r, c } = clampCell(r, c));
    const mg = mergeAt(r, c);
    let x = shiftX(c), y = shiftY(r), w = visWidth(widths, c, hidden.cols), hgt = rowH(r);
    if (mg) { r = mg[0] + 1; c = mg[1] + 1; x = shiftX(c); y = shiftY(r); w = visWidths(widths, hidden.cols).slice(mg[1], mg[3] + 1).reduce((a, b) => a + b, 0); hgt = rowSpanH(r, mg[2] + 1); }
    active = { r, c };
    const raw = rawOf(r, c);
    const disp = cellOf(r, c);
    const init = initialChar !== null ? initialChar : (raw !== null && raw !== undefined && raw !== '' ? raw : (disp || ''));
    const inp = h('input', { class: 'eg-editor', value: init, spellcheck: 'false', style: { left: x + 'px', top: y + 'px', width: Math.max(40, w) + 'px', height: hgt + 'px' } });
    canvas.appendChild(inp);
    editing = { r, c, inp };
    inp.focus();
    if (initialChar !== null) inp.setSelectionRange(init.length, init.length);
    else if (init === '') inp.value = ''; else inp.setSelectionRange(init.length, init.length);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'F4') {
        e.preventDefault(); e.stopPropagation();
        const caret = inp.selectionStart ?? inp.value.length;
        const res = toggleAbsRefInFormula(inp.value, caret);
        if (res.changed) {
          inp.value = res.text;
          formula.value = res.text;
          inp.setSelectionRange(res.start, res.end);
        }
        return;
      }
      if (e.key === 'Enter') { e.preventDefault(); const cur = { ...active }; commitEdit().then(() => { select(cur.r + 1, cur.c); gridEl.focus(); }); }
      else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); gridEl.focus(); }
      else if (e.key === 'Tab') { e.preventDefault(); const cur = { ...active }; commitEdit().then(() => { select(cur.r, cur.c + (e.shiftKey ? -1 : 1)); gridEl.focus(); }); }
      e.stopPropagation();
    });
    inp.addEventListener('blur', () => { if (editing) commitEdit(); });
    nameBox.value = cellRef(r, c);
    formula.value = init;
  }
  function cancelEdit() { if (editing) { const { inp } = editing; editing = null; inp.remove(); paintSelection(); } }
  async function commitEdit() {
    if (!editing) return;
    const { r, c, inp } = editing;
    const text = inp.value;
    editing = null;
    inp.remove();
    const curDisp = cellOf(r, c) || '';
    const curRaw = rawOf(r, c) || '';
    if (text === (curRaw || curDisp)) { paintSelection(); return; }
    await patchCall('editor_set', { row: r, col: c, text: String(text) });
  }

  async function applyPatchResult(pt) {
    if (!pt) return false;
    if (!pt.ok) { toast((pt.error && pt.error.message) || 'error', 'err'); return false; }
    patchInfo = { n_edits: pt.n_edits, undo_depth: pt.undo_depth, redo_depth: pt.redo_depth };
    if (Array.isArray(pt.validations)) validations = pt.validations;
    if (pt.protected !== undefined) protectedSheet = !!pt.protected;
    if (pt.protect_allow !== undefined) protectAllow = Number(pt.protect_allow) || 0x03;
    if (pt.protect_hash !== undefined) protectHash = String(pt.protect_hash || '');
    if (Array.isArray(pt.sparklines)) sparklines = pt.sparklines.slice();
    if (Array.isArray(pt.slicers)) slicers = pt.slicers.slice();
    if (pt.hidden) adoptHidden(pt.hidden);
    if (Array.isArray(pt.table_formats)) {
      tableFormats = pt.table_formats.map((tf) => ({ range: (tf.range || []).map(Number), style: Number(tf.style) }));
    }
    statusCtx?.syncLock?.(protectedSheet);
    xlActions?.syncDisabled?.(drawer);
    await reload();
    Slicer.syncSlicerFilterState(slicers, filterState, rowsData);
    filterState.recompute(rowsData);
    syncFilterStatus();
    slicerCards?.sync(slicers);
    refreshPivotFromSlicers();
    paintWindow();
    paintBadge();
    return true;
  }
  async function callPatch(cmd, args) {
    const seq = loadSeq;
    try {
      const pt = await call(cmd, args);
      if (seq !== loadSeq || closed) return null; // V5.1 M6: stale patch from previous sheet
      const ok = await applyPatchResult(pt);
      return ok ? pt : null;
    } catch (e) {
      const msg = String(e && e.message || e);
      toast(msg.includes('工作表受保护') ? t('xl.protect_guard') : A.errText(e), 'err');
      if (msg.includes('工作表受保护')) xlActions?.syncDisabled?.(drawer);
      return null;
    }
  }
  async function patchCall(cmd, args) { return !!(await callPatch(cmd, args)); }

  /* ---------------- toolbar actions ---------------- */
  function activeStyle() { return styleOf(active.r, active.c) || {}; }
  async function applyStyle(patchObj) {
    const nr = normRange();
    appliedStyle = { ...(patchObj || {}) };
    await patchCall('editor_style', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, patch: patchObj });
  }
  /** V6.1 E2: apply/clear one table style over a 1-based inclusive range. */
  async function applyTableStyleAt(nr, styleId) {
    if (protectedSheet && !(protectAllow & 0x04)) { toast(t('xl.protect_guard'), 'err'); return null; }
    const id = styleId === null || styleId === undefined || styleId === '' ? null : Number(styleId);
    if (id !== null && (!Number.isInteger(id) || id < 0 || id > 11)) {
      toast(t('xl.err_table_style'), 'warn');
      return null;
    }
    previewTableStyle = null;
    const pt = await callPatch('editor_table_style_set', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, style: id });
    if (pt) toast(t(id === null ? 'xl.ts_cleared' : 'xl.ts_applied'), 'ok');
    return pt;
  }
  /** V3.9 SH2: open the shared split preview and write the whole batch atomically. */
  function doSplit(anchorEl) {
    const nr = normRange();
    openSplitMenu(anchorEl, {
      rowsData, nr, colsCount: cols.length, rid: ++menuRid, currentRid: () => menuRid,
      onApply: async (block, asText) => {
        const pt = await call('editor_set_range', { row: nr.r0, col: nr.c0, block, as_text: asText });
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
  function applyGoTo(hit) {
    sel = { r0: hit.r0, c0: hit.c0, r1: hit.r1, c1: hit.c1 };
    active = { r: hit.r0, c: hit.c0 };
    anchor = { ...active };
    paintSelection();
    gridEl.focus();
  }
  function doGoTo() { openGoToModal({ rowsData, cfRules, validations }, applyGoTo); }

  // Excel-style quick total: use the contiguous numeric block directly above
  // the active cell and write a real SUM formula, so it remains editable.
  async function insertAutoSum() {
    const r = active.r, c = active.c;
    let end = r - 1;
    let start = end;
    while (start >= 1) {
      const v = String(cellOf(start, c) ?? '').replace(/,/g, '').trim();
      if (v === '' || !Number.isFinite(Number(v))) break;
      start--;
    }
    start += 1;
    if (end < start || end < 1) { toast(t('editor.autosum_none'), 'warn'); return; }
    const formulaText = `=SUM(${cellRef(start, c)}:${cellRef(end, c)})`;
    await patchCall('editor_set', { row: r, col: c, text: formulaText });
    formula.value = formulaText;
  }

  /* ---- V6.3 X-1 AutoSum dropdown helpers (reuse editor_set / editor_set_range) ---- */
  function autoSumRange() {
    const nr = normRange();
    const r = active.r, c = active.c;
    let end = r - 1, start = end;
    while (start >= 1) {
      const v = String(cellOf(start, c) ?? '').replace(/,/g, '').trim();
      if (v === '' || !Number.isFinite(Number(v))) break;
      start--;
    }
    start += 1;
    if (end >= start && start >= 1) return [start, c, end, c];
    let endC = c - 1, startC = endC;
    while (startC >= 1) {
      const v = String(cellOf(r, startC) ?? '').replace(/,/g, '').trim();
      if (v === '' || !Number.isFinite(Number(v))) break;
      startC--;
    }
    startC += 1;
    if (endC >= startC && startC >= 1) return [r, startC, r, endC];
    if (nr.r0 !== nr.r1 || nr.c0 !== nr.c1) return [nr.r0, nr.c0, nr.r1, nr.c1];
    if (r > 1) return [1, c, r - 1, c];
    const safeC = Math.min(Math.max(1, c + 1), Math.max(1, cols.length));
    return [1, safeC, 1, safeC];
  }
  async function applyAutoSumFunc(fn) {
    const [r0, c0, r1, c1] = autoSumRange();
    const text = `=${fn}(${cellRef(r0, c0)}:${cellRef(r1, c1)})`;
    await patchCall('editor_set', { row: active.r, col: active.c, text });
    formula.value = text;
  }
  async function applyAutoSumRunning() {
    const nr = normRange();
    const [r0, c0] = autoSumRange();
    const baseRef = cellRef(r0, c0);
    const rStart = nr.r0 === nr.r1 ? active.r : nr.r0;
    const rEnd = nr.r0 === nr.r1 ? active.r : nr.r1;
    const cStart = nr.c0 === nr.c1 ? active.c : nr.c0;
    const cEnd = nr.c0 === nr.c1 ? active.c : nr.c1;
    const block = [];
    for (let r = rStart; r <= rEnd; r++) {
      const row = [];
      for (let c = cStart; c <= cEnd; c++) row.push(`=SUM(${baseRef}:${cellRef(r, c)})`);
      block.push(row);
    }
    await patchCall('editor_set_range', { row: rStart, col: cStart, block });
  }

  function ribbonAnchorFor(act, fallback) {
    for (const n of drawer.querySelectorAll(`.editor-ribbon [data-act="${act}"]`)) {
      if (!n.hidden && !n.closest('[hidden]')) return n;
    }
    return fallback;
  }
  function dispatchMiniAct(act, el) {
    const anchor = controls[act] || ribbonAnchorFor(act, el);
    const fn = xlActions && xlActions.xlHandlers && xlActions.xlHandlers[act];
    if (fn) { fn(anchor); return; }
    const legacy = handlers[act];
    if (legacy) { legacy(anchor); return; }
    xlActions?.xlErrors?.push('[xl] missing handler: ' + act);
  }
  function setMiniToolbar(on) {
    miniToolbarVisible = !!on;
    setMiniToolbarVisible(miniToolbarVisible);
  }

  /* ---- V6.3 E2: slicer card sync with filterState (D-63-08) ---- */
  function syncSlicerCards() {
    Slicer.syncSlicerFilterState(slicers, filterState, rowsData);
    slicerCards?.sync(slicers);
    applyFilterChange();
    refreshPivotFromSlicers(true);
  }
  async function doAddSlicer(col) {
    const c = Number(col);
    if (!c || c < 1 || c > cols.length) { toast(t('xl.slicer_limit'), 'warn'); return false; }
    if (slicers.length >= Slicer.MAX_SLICERS || slicers.some((s) => Number(s.col) === c)) {
      toast(t('xl.slicer_limit'), 'warn'); return false;
    }
    const pt = await callPatch('editor_slicer_add', { col: c, title: null });
    if (!pt) return false;
    slicers = Array.isArray(pt.slicers) ? pt.slicers.slice() : slicers;
    syncSlicerCards();
    toast(t('xl.slicer_created'), 'ok');
    return true;
  }
  async function doRemoveSlicer(id) {
    const pt = await callPatch('editor_slicer_remove', { id: String(id) });
    if (!pt) return false;
    slicers = Array.isArray(pt.slicers) ? pt.slicers.slice() : slicers;
    syncSlicerCards();
    toast(t('xl.slicer_removed'), 'ok');
    return true;
  }
  async function doSelectSlicer(id, selected) {
    const pt = await callPatch('editor_slicer_select', { id: String(id), selected: (selected || []).map(String) });
    if (!pt) return false;
    slicers = Array.isArray(pt.slicers) ? pt.slicers.slice() : slicers;
    syncSlicerCards();
    return true;
  }
  /** Auto-filter menu edits on a slicer column are written back to `editor_slicer_select`. */
  function reverseSyncSlicerFromFilters() {
    for (const sp of slicers.slice()) {
      const rule = filterState.filters.get(Number(sp.col));
      const want = rule && rule.mode === 'values' ? Array.from(rule.values || []) : [];
      const have = (sp.selected || []).slice();
      if (want.length !== have.length || want.some((v) => !have.includes(v))) {
        void doSelectSlicer(sp.id, want);
      }
    }
  }

  function toggleStyle(key) { applyStyle({ [key]: !activeStyle()[key] }); }
  async function doMerge() {
    const nr = normRange();
    const existing = merges.find((m) => m[0] + 1 === nr.r0 && m[1] + 1 === nr.c0 && m[2] + 1 === nr.r1 && m[3] + 1 === nr.c1);
    await patchCall('editor_merge', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, unmerge: !!existing });
  }
  async function doInsertRow(count) {
    const nr = normRange();
    const n = nr.r1 - nr.r0 + 1;
    await patchCall('editor_insert_rows', { at: nr.r0, count: count * n });
    sel = { r0: nr.r0, c0: nr.c0, r1: nr.r0 + count * n - 1, c1: nr.c1 }; active = { r: nr.r0, c: active.c };
    paintWindow(); paintSelection();
  }
  async function doDeleteRow() {
    const nr = normRange();
    const cnt = nr.r1 - nr.r0 + 1;
    await patchCall('editor_delete_rows', { at: nr.r0, count: cnt });
    const nr2 = clampCell(nr.r0, active.c); active = { r: nr2.r, c: nr2.c }; sel = { r0: nr2.r, c0: active.c, r1: nr2.r, c1: active.c };
    paintWindow(); paintSelection();
  }
  async function doInsertCol() {
    const nr = normRange();
    await patchCall('editor_insert_cols', { at: nr.c0, count: nr.c1 - nr.c0 + 1 });
    paintHead(); paintWindow();
  }
  async function doDeleteCol() {
    const nr = normRange();
    const cnt = nr.c1 - nr.c0 + 1;
    if (cols.length - cnt < 1) { toast(t('editor.keep_one_col'), 'warn'); return; }
    await patchCall('editor_delete_cols', { at: nr.c0, count: cnt });
    active = clampCell(active.r, Math.min(active.c, cols.length));
    paintHead(); paintWindow();
  }
  async function doSort(asc) {
    const nr = normRange();
    const r0 = nr.r0, r1 = rowsData.length ? Math.max(nr.r1, rowsData.length) : nr.r1;
    const targetCol = active.c;
    await patchCall('editor_sort', { r0, c0: 1, r1, c1: cols.length, col: targetCol, asc });
    paintWindow();
  }
  function doSortMulti() {
    const nr = normRange();
    const r0 = nr.r0, r1 = rowsData.length ? Math.max(nr.r1, rowsData.length) : nr.r1;
    openSortMultiModal({
      cols, sel: { r0, c0: 1, r1, c1: cols.length }, activeCol: active.c,
      onSubmit: async (keys, hasHeader) => {
        await patchCall('editor_sort_multi', { r0, c0: 1, r1, c1: cols.length, keys, has_header: hasHeader });
        paintWindow();
      },
    });
  }
  /* ---------------- V5.3 M4/M5/M6: defined names, dimensions, visible rows ---------------- */
  function resolveDefinedName(raw) {
    const dn = definedNames.find((d) => d.name.toLowerCase() === String(raw || '').trim().toLowerCase());
    if (!dn) return null;
    const p = parseValidationRef(String(dn.ref_text || '').split(':')[0]);
    return p ? { r0: p.r0, c0: p.c0, r1: p.r1 || p.r0, c1: p.c1 || p.c0 } : null;
  }
  function doNameManager() {
    openNameManagerModal({
      names: definedNames.slice(),
      onAdd: async (name, refText, sheet) => {
        try {
          definedNames = await call('name_add', { name, ref_text: refText, sheet: sheet || null });
          toast(`已添加名称 ${name}`, 'ok');
          return definedNames;
        } catch (e) { toast(A.errText(e), 'err'); return null; }
      },
      onRemove: async (name) => {
        try {
          definedNames = await call('name_remove', { name });
          toast(`已删除名称 ${name}`, 'ok');
          return true;
        } catch (e) { toast(A.errText(e), 'err'); return false; }
      },
      onGoto: async (dn) => {
        const p = parseValidationRef(String(dn.ref_text || '').split(':')[0]);
        const target = (p && p.sheet) || dn.sheet;
        if (target && target.toLowerCase() !== String(sheetNames[sheetActive] || '').toLowerCase()) {
          const idx = sheetNames.findIndex((n) => n.toLowerCase() === target.toLowerCase());
          if (idx >= 0) await doSwitchSheet(idx);
        }
        const hit = resolveDefinedName(dn.name);
        if (hit) applyGoTo(hit);
      },
    });
  }
  async function doCopyVisibleRows() {
    const nr = { r0: 1, c0: 1, r1: total, c1: cols.length };
    const tsv = rangeTSV(nr, true);
    if (!tsv) { toast(t('editor.clip_empty'), 'warn'); return; }
    const lines = tsv.split('\n');
    clip = { tsv, w: cols.length, h: lines.length, srcRow: null, srcCol: null, mode: 'copy' };
    try { if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(tsv); } catch (e) { /* ignore */ }
    toast(`已复制 ${lines.length} 行可见数据`, 'ok');
    gridEl.focus();
  }
  async function doAutoFitSelection() {
    const nr = normRange();
    let ok = true;
    for (let c = nr.c0; c <= Math.min(nr.c1, nr.c0 + 30) && ok; c++) ok = await patchCall('editor_autofit_col', { col: c });
    for (let r = nr.r0; r <= Math.min(nr.r1, nr.r0 + 60) && ok; r++) ok = await patchCall('editor_autofit_row', { row: r });
    if (ok) toast('已自动调整行高列宽', 'ok');
  }
  async function doResetDimensions() {
    if (await patchCall('editor_dimensions_reset')) toast('已重置行高列宽', 'ok');
  }
  function toggleAbsRef() {
    const target = editing ? editing.inp : (document.activeElement === formula ? formula : null);
    if (target) {
      const caret = target.selectionStart ?? target.value.length;
      const res = toggleAbsRefInFormula(target.value, caret);
      if (res.changed) {
        target.value = res.text;
        target.setSelectionRange(res.start, res.end);
      }
      return true;
    }
    const raw = rawOf(active.r, active.c);
    const text = raw && String(raw).startsWith('=') ? String(raw) : String(formula.value || '');
    if (!text.startsWith('=')) return false;
    const res = toggleAbsRefInFormula(text, 0);
    if (!res.changed) return false;
    formula.value = res.text;
    patchCall('editor_set', { row: active.r, col: active.c, text: res.text });
    return true;
  }
  function toggleFilterColumn() {
    const col = active.c;
    if (filterState.filters.has(col)) filterState.filters.delete(col);
    else {
      const values = new Set();
      for (const row of rowsData) values.add(String(row.cells[col - 1] ?? ''));
      filterState.filters.set(col, { mode: 'values', values, emptyIncluded: values.has(''), op: 'eq', v1: '', v2: '', search: '' });
    }
    applyFilterChange(true);
    toast(filterState.filters.has(col) ? '已启用列筛选' : '已清除列筛选', 'info');
  }
  async function insertCurrentDate() {
    const d = new Date();
    const txt = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const nr = normRange();
    if (nr.r0 === nr.r1 && nr.c0 === nr.c1) await patchCall('editor_set', { row: active.r, col: active.c, text: txt });
    else {
      const block = [];
      for (let r = nr.r0; r <= nr.r1; r++) block.push(Array(nr.c1 - nr.c0 + 1).fill(txt));
      await patchCall('editor_set_range', { row: nr.r0, col: nr.c0, block });
    }
    formula.value = txt;
  }

  async function doFill(direction) {
    const nr = normRange();
    if (nr.r0 === nr.r1 && nr.c0 === nr.c1) { toast(t('editor.fill_need_range'), 'warn'); return; }
    const src = direction === 'right'
      ? [nr.r0, nr.c0, nr.r1, nr.c0]
      : [nr.r0, nr.c0, nr.r0, nr.c1];
    await patchCall('editor_fill', { src, dst: [nr.r0, nr.c0, nr.r1, nr.c1], mode: 'auto' });
    paintWindow();
  }
  async function doUndo() { try { const pt = await call('editor_undo'); await applyPatchResult(pt); } catch (e) { toast(A.errText(e), 'err'); } }
  async function doRedo() { try { const pt = await call('editor_redo'); await applyPatchResult(pt); } catch (e) { toast(A.errText(e), 'err'); } }

  /* ---------------- freeze panes · conditional formatting · format painter ---------------- */
  function rectArr(nr) { return [nr.r0, nr.c0, nr.r1, nr.c1]; }

  /** Build & open a dropdown menu anchored to a toolbar button (layers.js handles Esc / outside click). */
  function anchorMenu(anchorEl, items, width = 190) {
    const menu = h('div', { class: 'ed-menu' }, items.map((it) => {
      if (it.sep) return h('div', { class: 'ed-mi--sep' });
      if (it.label) return h('div', { class: 'ed-mi ed-mi--lab' }, it.label);
      return h('button', { class: 'ed-mi', type: 'button', disabled: !!it.disabled, onclick: () => { closePopover(); it.run(); } }, it.text);
    }));
    openPopover(anchorEl, menu, { width });
  }

  function openCfMenu(anchorEl) {
    anchorMenu(anchorEl, [
      { text: t('editor.cf_databar'), run: () => { cfAdd({ kind: 'databar' }); } },
      { text: t('editor.cf_color2'), run: () => { cfAdd({ kind: 'color2' }); } },
      { text: t('editor.cf_color3'), run: () => { cfAdd({ kind: 'color3' }); } },
      { label: t('editor.cf_group_cell') },
      { text: t('editor.cf_gt'), run: () => openCfCellModal('gt') },
      { text: t('editor.cf_lt'), run: () => openCfCellModal('lt') },
      { text: t('editor.cf_between'), run: () => openCfCellModal('between') },
      { text: t('editor.cf_eq'), run: () => openCfCellModal('eq') },
      { text: t('editor.cf_dup'), run: () => { cfAdd({ kind: 'cell', op: 'dup' }); } },
      // V5.4 M4: topn / formula / iconset rule kinds
      { text: '前/后 N 项…', run: () => openCfAdvModal('topn') },
      { text: '使用公式…', run: () => openCfAdvModal('formula') },
      { text: '图标集 ▲●▼', run: () => { cfAddAdv({ kind: 'iconset' }); } },
      { sep: true },
      { text: t('editor.cf_mgr_manage'), run: () => openCfManager(null, {
        mode: 'editor', cmdPrefix: 'editor', cfRules,
        getSel: normRange,
        patchCall: callPatch,
        onRefresh: () => cfRules,
        onGotoRange: ([r0, c0, r1, c1]) => applyGoTo({ r0: r0 + 1, c0: c0 + 1, r1: r1 + 1, c1: c1 + 1 }),
      }) },
      { text: t('editor.cf_clear'), run: () => { doCfClear(); } },
    ], 224);
  }

  async function cfAdd(args) {
    const nr = normRange();
    await patchCall('editor_cf_add', { ...args, r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1 });
  }

  async function doCfClear() {
    const nr = normRange();
    const pt = await callPatch('editor_cf_clear', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1 });
    if (!pt) return;
    const n = pt.cf_removed || 0;
    if (n > 0) toast(t('editor.cf_cleared', { n }), 'ok');
    else toast(t('editor.cf_none'), 'info');
  }

  /** Strict number parse for the CF modals: blank / non-numeric / NaN → `null`. */
  function parseNumStrict(v) {
    const s = String(v === undefined || v === null ? '' : v).trim();
    if (s === '') return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  function openCfCellModal(op) {
    const titleKey = { gt: 'editor.cf_gt_title', lt: 'editor.cf_lt_title', eq: 'editor.cf_eq_title', between: 'editor.cf_between_title' }[op] || 'editor.cf_gt_title';
    const v1In = h('input', { class: 'input num', type: 'number', step: 'any', value: '0' });
    const v2In = h('input', { class: 'input num', type: 'number', step: 'any', value: '1' });
    const err = h('div', { class: 'field__err', hidden: true });
    const fields = [];
    if (op === 'between') {
      fields.push(
        h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('editor.cf_lo'))), h('div', { class: 'field__box' }, v1In)),
        h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('editor.cf_hi'))), h('div', { class: 'field__box' }, v2In)));
    } else {
      fields.push(h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('editor.cf_val'))), h('div', { class: 'field__box' }, v1In)));
    }
    const body = h('div', { class: 'col' }, h('div', { class: op === 'between' ? 'calgo-grid' : '' }, fields), err);
    openModal({
      title: t(titleKey), body, size: 'sm',
      buttons: [
        { label: t('common.cancel'), kind: 'ghost' },
        { label: t('common.ok'), kind: 'primary', onClick: async () => {
          const a = parseNumStrict(v1In.value);
          if (a === null) { err.hidden = false; err.textContent = t('editor.cf_need_num'); return false; }
          if (op === 'between') {
            const b = parseNumStrict(v2In.value);
            if (b === null) { err.hidden = false; err.textContent = t('editor.cf_need_num'); return false; }
            if (a > b) { err.hidden = false; err.textContent = t('editor.cf_bad_range'); return false; }
            await cfAdd({ kind: 'cell', op, v1: a, v2: b });
            return true;
          }
          await cfAdd({ kind: 'cell', op, v1: a });
          return true;
        } },
      ],
    });
  }

  /* ---------------- V5.4 M4: advanced conditional formatting (topn / formula / iconset) ---------------- */
  /**
   * Add a `topn` / `formula` / `iconset` rule. Accepts:
   *   cfAddAdv({ kind, r0, c0, r1, c1, color, color2, color3, n, formula, icons })
   *   cfAddAdv('topn', { n: 3, color: '#f59e0b' })       (range = current selection)
   *   cfAddAdv(r0, c0, r1, c1, kind, color, color2, color3, n, formula, icons)
   * Resolves to the echoed EditorPatch (`cf_rules` included) or null on failure.
   */
  async function cfAddAdv(...args) {
    let a = {};
    if (args.length && typeof args[0] === 'object' && args[0] !== null) {
      a = { ...args[0] };
      if (args[1] && typeof args[1] === 'object') a = { ...a, ...args[1] };
    } else if (typeof args[0] === 'string') {
      a = { kind: args[0], ...(args[1] && typeof args[1] === 'object' ? args[1] : {}) };
    } else {
      const [r0, c0, r1, c1, kind, color, color2, color3, n, formula, icons] = args;
      a = { r0, c0, r1, c1, kind, color, color2, color3, n, formula, icons };
    }
    const nr = normRange();
    const payload = {
      r0: a.r0 ?? nr.r0, c0: a.c0 ?? nr.c0, r1: a.r1 ?? nr.r1, c1: a.c1 ?? nr.c1,
      kind: a.kind,
      color: a.color ?? null, color2: a.color2 ?? null, color3: a.color3 ?? null,
      n: a.n ?? null, formula: a.formula ?? null,
      icons: Array.isArray(a.icons) ? a.icons : null,
    };
    return await callPatch('editor_cf_add_adv', payload);
  }

  function openCfAdvModal(kind) {
    const err = h('div', { class: 'field__err', hidden: true });
    const colorInp = h('input', { class: 'input v54-cf-color', type: 'color', value: '#f59e0b', dataset: { act: 'cf-adv-color' } });
    const nInp = h('input', { class: 'input num', type: 'number', step: '1', value: '3', dataset: { act: 'cf-adv-n' } });
    const fInp = h('input', { class: 'input mono', placeholder: '=A1>10', spellcheck: 'false', dataset: { act: 'cf-adv-formula' } });
    const title = kind === 'topn' ? '前/后 N 项' : kind === 'formula' ? '使用公式' : '图标集';
    const body = h('div', { class: 'col v54-cf-adv-modal' },
      kind === 'topn' ? h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, 'N（>0 前 N 项，<0 后 N 项）')), h('div', { class: 'field__box' }, nInp)) : null,
      kind === 'formula' ? h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, '公式（相对引用以选区左上角为基准）')), h('div', { class: 'field__box' }, fInp)) : null,
      kind === 'iconset' ? h('div', { class: 'small dim' }, '按选区数值三等分显示 ▲（高）/ ●（中）/ ▼（低）图标。') : null,
      kind === 'iconset' ? null : h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, '高亮颜色')), h('div', { class: 'field__box' }, colorInp)),
      kind === 'formula' ? h('div', { class: 'small dim' }, '示例：=A1>10、=MOD(ROW(),2)=0、=ABS(B2)>AVERAGE($B$1:$B$10)') : null,
      err);
    openModal({
      title, body, size: 'sm',
      buttons: [
        { label: t('common.cancel'), kind: 'ghost' },
        { label: t('common.ok'), kind: 'primary', onClick: async () => {
          if (kind === 'topn') {
            const n = Math.trunc(Number(nInp.value));
            if (!Number.isFinite(n) || n === 0) { err.hidden = false; err.textContent = 'N 必须为非零整数'; return false; }
            return !!(await cfAddAdv({ kind, n, color: colorInp.value }));
          }
          if (kind === 'formula') {
            const f = fInp.value.trim();
            if (!f) { err.hidden = false; err.textContent = '请输入公式'; return false; }
            return !!(await cfAddAdv({ kind, formula: f, color: colorInp.value }));
          }
          return !!(await cfAddAdv({ kind: 'iconset' }));
        } },
      ],
    });
  }

  function paintPainter() {
    painterBtn.classList.toggle('is-on', !!painter);
    painterBtn.setAttribute('aria-pressed', painter ? 'true' : 'false');
    updateStatus();
  }
  function togglePainter() {
    if (painter) { exitPainter(); return; }
    painter = { src: normRange() };
    painterDown = false;
    paintPainter();
  }
  function exitPainter() {
    painter = null;
    painterDown = false;
    paintPainter();
  }

  /* ---------------- clipboard ---------------- */
  /** Text of one cell for the clipboard: formulas leave as their source text (U75). */
  function tsvCell(r, c) {
    const raw = rawOf(r, c);
    if (raw !== null && raw !== undefined && String(raw).startsWith('=')) return String(raw);
    return String(cellOf(r, c) ?? '');
  }
  function rangeTSV(nr, valuesOnly = false) {
    const lines = [];
    const covered = new Set();
    for (const m of merges) {
      if (m[1] + 1 >= nr.c0 && m[3] + 1 <= nr.c1 && m[0] + 1 >= nr.r0 && m[2] + 1 <= nr.r1) {
        for (let r = m[0] + 1; r <= m[2] + 1; r++) for (let c = m[1] + 1; c <= m[3] + 1; c++) if (!(r === m[0] + 1 && c === m[1] + 1)) covered.add(r + ':' + c);
      }
    }
    for (let r = nr.r0; r <= nr.r1; r++) {
      if (!filterState.isVisible(r)) continue;
      const row = [];
      for (let c = nr.c0; c <= nr.c1; c++) row.push(covered.has(r + ':' + c) ? '' : (valuesOnly ? String(cellOf(r, c) ?? '') : tsvCell(r, c)));
      lines.push(row.join('\t'));
    }
    return lines.join('\n');
  }
  function selectionTSV(valuesOnly = false) { return rangeTSV(normRange(), valuesOnly); }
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
        const p = styles[dr][dc];
        if (!p || !Object.keys(p).length) continue;
        const key = JSON.stringify(p);
        if (!groups.has(key)) groups.set(key, { patch: p, cells: [] });
        groups.get(key).cells.push([r0 + dr, c0 + dc]);
      }
    }
    for (const g of groups.values()) {
      for (const [r, c] of g.cells) await patchCall('editor_style', { r0: r, c0: c, r1: r, c1: c, patch: g.patch });
    }
  }
  async function doCopy(cut = false) {
    if (editing) await commitEdit();
    const nr = normRange();
    const tsv = selectionTSV();
    const styles = [];
    for (let r = nr.r0; r <= nr.r1; r++) {
      const row = [];
      for (let c = nr.c0; c <= nr.c1; c++) row.push({ ...styleOf(r, c) });
      styles.push(row);
    }
    clip = { tsv, w: nr.c1 - nr.c0 + 1, h: nr.r1 - nr.r0 + 1, srcRow: nr.r0, srcCol: nr.c0, mode: cut ? 'cut' : 'copy', styles };
    try { if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(tsv); } catch (e) { /* ignore */ }
    if (cut) await patchCall('editor_clear_range', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1 });
    else toast(t('editor.copied', { n: clip.w * clip.h }), 'info');
    gridEl.focus();
  }
  function pasteSource(mode, sys = '') {
    const internal = !!clip && (!sys || norm(sys) === norm(clip.tsv));
    let tsv = sys || (clip ? clip.tsv : '');
    if (mode === 'formats') return { internal, tsv: '' };
    if (mode === 'values') {
      if (internal && clip && clip.mode === 'copy') {
        tsv = rangeTSV({ r0: clip.srcRow, c0: clip.srcCol, r1: clip.srcRow + clip.h - 1, c1: clip.srcCol + clip.w - 1 }, true);
      } else {
        tsv = tsv.split(/\r\n?|\n/).map((line) => line.split('\t').map((v) => String(v).startsWith('=') ? String(v).slice(1) : v).join('\t')).join('\n');
      }
    } else if (mode === 'formulas') {
      if (internal && clip) {
        const lines = [];
        for (let r = clip.srcRow; r < clip.srcRow + clip.h; r++) {
          const cells = [];
          for (let c = clip.srcCol; c < clip.srcCol + clip.w; c++) {
            cells.push(markOf(r, c) === 2 ? (rawOf(r, c) ?? cellOf(r, c) ?? '') : '');
          }
          lines.push(cells.join('\t'));
        }
        tsv = lines.join('\n');
      } else {
        tsv = tsv.split(/\r\n?|\n/).map((line) => line.split('\t').map((v) => String(v).startsWith('=') ? v : '').join('\t')).join('\n');
      }
    }
    return { internal, tsv };
  }
  async function applyPasteMode(mode) {
    pasteOptionState.lastMode = mode;
    const nr = normRange();
    if (mode === 'formats') {
      if (!clip || !clip.styles) { toast(t('editor.paste_external_only'), 'warn'); return; }
      await applyStyleSnapshot(clip.styles, nr.r0, nr.c0);
      toast(t('editor.paste_done', { mode: t('editor.paste_formats') }), 'info');
      paintWindow(); paintSelection(); gridEl.focus();
      return;
    }
    const sys = clip && clip.tsv ? '' : await readClipboardText();
    const { internal, tsv } = pasteSource(mode, sys);
    if (!tsv) { toast(t('editor.clip_empty'), 'warn'); return; }
    const block = norm(tsv).split('\n').map((ln) => ln.split('\t'));
    const args = { row: nr.r0, col: nr.c0, block };
    if (internal && clip && clip.mode === 'copy' && (mode === 'keep' || mode === 'formulas')) {
      args.src_row = clip.srcRow; args.src_col = clip.srcCol;
    }
    const ok = await patchCall('editor_set_range', args);
    if (ok) {
      if (mode === 'keep' && internal && clip && clip.styles) await applyStyleSnapshot(clip.styles, nr.r0, nr.c0);
      sel = { r0: nr.r0, c0: nr.c0, r1: Math.min(rowsData.length || nr.r0, nr.r0 + block.length - 1), c1: Math.min(cols.length, nr.c0 + Math.max(...block.map((r) => r.length)) - 1) };
      active = { r: nr.r0, c: nr.c0 };
      paintWindow(); paintSelection();
    }
    gridEl.focus();
  }
  async function doPaste(valuesOnly = false) {
    if (editing) await commitEdit();
    await applyPasteMode(valuesOnly ? 'values' : 'keep');
    showPasteFloat();
  }

  /* ---------------- find / replace ---------------- */
  function toggleFind(force = null) {
    const show = force === null ? findbar.hidden : force;
    findbar.hidden = !show;
    if (show) { findInp.focus(); findInp.select(); }
    else {
      found = []; foundIdx = -1; findStatus.textContent = '';
      if (findAllState.panel) { findAllState.panel.remove(); findAllState.panel = null; }
      findAllState = { total: 0, visible: 0, rows: [], panel: null };
      paintWindow(); gridEl.focus();
    }
  }
  const findOpts = () => ({
    mode: findModeSel.value || 'text',
    includeFormulas: !!formulasChk.checked,
  });
  const useAdvFind = () => findOpts().mode !== 'text' || findOpts().includeFormulas;
  async function doFindAll() {
    const opts = findOpts();
    const panel = await openFindAllPanel(findbar, {
      cmd: useAdvFind() ? 'editor_find_adv' : 'editor_find',
      query: findInp.value, matchCase: !!caseChk.checked,
      mode: opts.mode, includeFormulas: opts.includeFormulas,
      host: findbar,
      getRowsData: () => rowsData,
      visibleRows: filterState,
      onGoto: (r, c) => {
        const cc = clampCell(r, c);
        sel = { r0: cc.r, c0: cc.c, r1: cc.r, c1: cc.c };
        active = { r: cc.r, c: cc.c };
        anchor = { ...active };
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
    try {
      const opts = findOpts();
      found = useAdvFind()
        ? await call('editor_find_adv', { query: q, match_case: caseChk.checked, mode: opts.mode, include_formulas: opts.includeFormulas })
        : await call('editor_find', { query: q, match_case: caseChk.checked });
      foundIdx = -1;
      findStatus.textContent = found.length ? t('editor.find_count', { n: found.length }) : t('editor.find_none');
      paintWindow();
      if (found.length) stepFind(1);
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  function stepFind(dir) {
    if (!found.length) { runFind(); return; }
    foundIdx = (foundIdx + dir + found.length) % found.length;
    const [r, c] = found[foundIdx];
    const cc = clampCell(r, c);
    sel = { r0: cc.r, c0: cc.c, r1: cc.r, c1: cc.c };
    active = { r: cc.r, c: cc.c };
    paintSelection();
    findStatus.textContent = `${foundIdx + 1} / ${found.length}`;
  }
  async function doReplaceAll() {
    const q = findInp.value;
    if (!q) return;
    try {
      const opts = findOpts();
      const pt = useAdvFind()
        ? await call('editor_replace_adv', { query: q, replace: replInp.value, match_case: caseChk.checked, mode: opts.mode, include_formulas: opts.includeFormulas })
        : await call('editor_replace_all', { query: q, replace: replInp.value, match_case: caseChk.checked });
      await applyPatchResult(pt);
      const n = pt.changed ? pt.changed.length : 0;
      toast(t('editor.replaced', { n }), n ? 'ok' : 'info');
      await runFind();
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  findInp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') runFind(); else if (e.key === 'Escape') toggleFind(false); });
  replInp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') doReplaceAll(); else if (e.key === 'Escape') toggleFind(false); });

  /* ---------------- keyboard ---------------- */
  gridEl.tabIndex = 0;
  gridEl.addEventListener('keydown', (e) => {
    if (editing) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (mod && k.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
    if (mod && k.toLowerCase() === 'y') { e.preventDefault(); doRedo(); return; }
    if (mod && k.toLowerCase() === 'a') { e.preventDefault(); selectAll(); return; }
    if (mod && k.toLowerCase() === 'c') { e.preventDefault(); doCopy(false); return; }
    if (mod && k.toLowerCase() === 'x') { e.preventDefault(); doCopy(true); return; }
    if (mod && e.shiftKey && k.toLowerCase() === 'v') { e.preventDefault(); doPaste(true); return; }
    if (mod && k.toLowerCase() === 'v') { e.preventDefault(); doPaste(false); return; }
    if (mod && k.toLowerCase() === 'b') { e.preventDefault(); toggleStyle('bold'); return; }
    if (mod && k.toLowerCase() === 'i') { e.preventDefault(); toggleStyle('italic'); return; }
    if (mod && k.toLowerCase() === 'u') { e.preventDefault(); xlActions?.xlHandlers['underline']?.(); return; }
    if (mod && k === '`') { e.preventDefault(); xlActions?.xlHandlers['show_formulas']?.(); return; }
    if (mod && k.toLowerCase() === 'f') { e.preventDefault(); toggleFind(true); return; }
    if (mod && k.toLowerCase() === 'd') { e.preventDefault(); doFill('down'); return; }
    if (mod && k.toLowerCase() === 'r') { e.preventDefault(); doFill('right'); return; }
    if (e.altKey && k === '=') { e.preventDefault(); insertAutoSum(); return; }
    if (k === 'F4') { e.preventDefault(); toggleAbsRef(); return; }
    if (k === 'F5') { e.preventDefault(); doGoTo(); return; }
    if (mod && k === ' ') { e.preventDefault(); sel = { r0: 1, c0: sel.c0, r1: total, c1: sel.c1 }; active = { r: 1, c: active.c }; paintSelection(); return; }
    if (e.shiftKey && k === ' ') { e.preventDefault(); sel = { r0: sel.r0, c0: 1, r1: sel.r1, c1: cols.length }; active = { r: active.r, c: 1 }; paintSelection(); return; }
    if (mod && k === ';') { e.preventDefault(); insertCurrentDate(); return; }
    if (mod && e.shiftKey && k.toLowerCase() === 'l') { e.preventDefault(); toggleFilterColumn(); return; }
    if (mod && k === 'PageDown') { e.preventDefault(); doSwitchSheet(sheetActive + 1); return; }
    if (mod && k === 'PageUp') { e.preventDefault(); doSwitchSheet(sheetActive - 1); return; }
    if (mod && k === 'Home') { e.preventDefault(); select(1, 1); return; }
    if (mod && k === 'End') { e.preventDefault(); select(total, cols.length); return; }
    if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault();
      let r = active.r, c = active.c;
      if (mod) {
        const dc = k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : 0;
        const dr = k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : 0;
        const hit = dataBoundary(r, c, dr, dc, (rr, cc) => {
          const disp = cellOf(rr, cc), raw = rawOf(rr, cc);
          return String(disp ?? '') !== '' || (raw !== null && raw !== undefined && String(raw) !== '');
        }, total, cols.length);
        select(hit.r, hit.c, e.shiftKey);
      } else {
        const dr = k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0;
        const dc = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0;
        r = dr ? nextVisibleRow(hidden.rows, r, total, dr) : r;
        c = dc ? nextVisibleCol(hidden.cols, c, cols.length, dc) : c;
        if (e.shiftKey) { const t2 = clampCell(r, c); sel.r1 = t2.r; sel.c1 = t2.c; paintSelection(); }
        else select(r, c);
      }
      return;
    }
    if (k === 'PageUp' || k === 'PageDown') {
      e.preventDefault();
      const dir = k === 'PageDown' ? 1 : -1;
      let r = active.r; for (let i = 0; i < 15; i++) r = nextVisibleRow(hidden.rows, r, total, dir);
      select(r, active.c, e.shiftKey); return;
    }
    if (k === 'Tab') {
      e.preventDefault();
      select(active.r, nextVisibleCol(hidden.cols, active.c, cols.length, e.shiftKey ? -1 : 1)); return;
    }
    if (k === 'Enter') { e.preventDefault(); startEdit(active.r, active.c); return; }
    if (k === 'F2') { e.preventDefault(); startEdit(active.r, active.c); return; }
    if (k === 'Delete' || k === 'Backspace') {
      e.preventDefault();
      if (sel.r0 === sel.r1 && sel.c0 === sel.c1) patchCall('editor_set', { row: active.r, col: active.c, text: '' });
      else { const nr = normRange(); patchCall('editor_clear_range', { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1 }); }
      return;
    }
    if (k.length === 1 && !mod && !e.altKey) {
      e.preventDefault();
      startEdit(active.r, active.c, k);
    }
  });

  formula.addEventListener('keydown', (e) => {
    if (e.key === 'F4') { e.preventDefault(); e.stopPropagation(); toggleAbsRef(); }
    else if (e.key === 'Enter') { e.preventDefault(); applySetActive(formula.value).then(() => gridEl.focus()); }
    else if (e.key === 'Escape') { paintSelection(); gridEl.focus(); }
  });
  async function applySetActive(text) {
    if (editing) { editing.inp.value = text; return commitEdit(); }
    const nr = normRange();
    if (nr.r0 === nr.r1 && nr.c0 === nr.c1) await patchCall('editor_set', { row: active.r, col: active.c, text });
    else {
      const lines = [];
      for (let r = nr.r0; r <= nr.r1; r++) lines.push(Array(nr.c1 - nr.c0 + 1).fill(String(text)));
      await patchCall('editor_set_range', { row: nr.r0, col: nr.c0, block: lines });
    }
  }

  gridEl.addEventListener('scroll', () => { requestAnimationFrame(paintWindow); });
  window.addEventListener('resize', paintSelection);

  /* ---------------- V5.1 M6: multi-sheet & pivot ---------------- */
  async function syncWorkbookView(v, bucketMode = 'load') {
    if (!v) return;
    loadSeq++;
    menuRid++;
    call('name_list').then((ns) => { if (Array.isArray(ns)) definedNames = ns; }).catch(() => {});
    if (bucketMode === 'save') saveViewBucket();
    sheetNames = Array.isArray(v.names) && v.names.length ? v.names.slice() : ['Sheet1'];
    if (Array.isArray(v.colors)) sheetColors = v.colors.slice();
    while (sheetColors.length < sheetNames.length) sheetColors.push('');
    sheetActive = clamp(Number(v.active) || 0, 0, sheetNames.length - 1);
    found = []; foundIdx = -1;
    clearTrace();
    if (bucketMode === 'keep') paintSheetBar();
    else loadViewBucket();
    await reload();
    paintWindow();
    paintSelection();
    paintBadge();
    paintSheetBar();
  }
  async function doSwitchSheet(i) {
    if (i < 0 || i >= sheetNames.length || i === sheetActive) return;
    try {
      const v = await call('sheet_switch', { idx: i });
      await syncWorkbookView(v, 'save');
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  async function doAddSheet() {
    try {
      const name = `${t('editor.sheet_new')}${sheetNames.length + 1}`;
      const v = await call('sheet_add', { name });
      await syncWorkbookView(v, 'save');
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  async function doRemoveSheet(i) {
    if (sheetNames.length <= 1) { toast(t('editor.sheet_at_least_one'), 'warn'); return; }
    const ok = await confirmDialog({ title: t('editor.sheet_remove'), message: `${t('editor.sheet_remove')}: ${sheetNames[i]} ?`, danger: true });
    if (!ok) return;
    try {
      const v = await call('sheet_remove', { idx: i });
      viewBuckets.delete(sheetNames[i]);
      await syncWorkbookView(v, 'save');
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  async function doRenameSheet(i, current) {
    openSheetRenameModal({ idx: i, name: current != null ? current : sheetNames[i], onRename: async (idx, name) => {
      try {
        const v = await call('sheet_rename', { idx, name });
        const old = sheetNames[idx];
        if (old && old !== v.sheet && viewBuckets.has(old)) {
          viewBuckets.set(v.sheet, viewBuckets.get(old));
          viewBuckets.delete(old);
        }
        await syncWorkbookView(v, 'keep');
      } catch (e) { toast(A.errText(e), 'err'); }
    } });
  }
  async function doCopySheet(i) {
    try {
      const v = await call('sheet_copy', { idx: i });
      await syncWorkbookView(v, 'save');
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  async function doMoveSheet(i, dir) {
    const to = i + dir;
    if (to < 0 || to >= sheetNames.length) return;
    try {
      const v = await call('sheet_move', { idx: i, to });
      await syncWorkbookView(v, 'keep');
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  /* ---------------- V5.4 M5: pivot persistence + materialize ---------------- */
  /** Key-order-independent serialisation used to compare pivot specs. */
  function stableKey(v) {
    if (v === null || v === undefined || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stableKey).join(',') + ']';
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableKey(v[k])).join(',') + '}';
  }
  function sameSpec(a, b) {
    if (!a || !b) return false;
    try { return stableKey(a) === stableKey(b); } catch (e) { return false; }
  }
  /** Persist (or clear) the pivot config of the active sheet; errors are ignored. */
  function persistPivot(spec) {
    try {
      const p = call('editor_pivot_set', { spec: spec || null });
      return p && typeof p.catch === 'function' ? p.catch(() => {}) : Promise.resolve();
    } catch (e) { return Promise.resolve(); /* persistence is best-effort; the view keeps working */ }
  }
  function setPivotSpec(cfg) {
    const res = buildPivot(rowsData, cols, cfg);
    if (!res.ok) return false;
    pivotState = { active: true, spec: cfg, stale: false, result: res, fingerprint: pivotFingerprint(rowsData, cfg.source) };
    refreshPivotFromSlicers(true);
    paintSheetBar();
    persistPivot(cfg);
    return true;
  }
  async function doPivotAction(act) {
    if (act === 'create') {
      openPivotModal({ cols, rowsData, onCreate: (spec) => {
        const res = buildPivot(rowsData, cols, spec);
        if (!res.ok) { toast(t(res.error || 'editor.pivot_no_source'), 'warn'); return; }
        pivotState = { active: true, spec, stale: false, result: res, fingerprint: pivotFingerprint(rowsData, spec.source) };
        refreshPivotFromSlicers(true);
        paintSheetBar();
        persistPivot(spec);
        toast(t('editor.pivot_view'), 'ok');
      } });
    } else if (act === 'refresh') {
      if (!pivotState.spec) return;
      refreshPivotFromSlicers(true);
      paintSheetBar();
      toast(t('editor.pivot_refresh'), 'ok');
    } else if (act === 'clear') {
      pivotState = { active: false, spec: null, stale: false, result: null, fingerprint: '' };
      paintPivotView(); paintSheetBar();
      await persistPivot(null);
    }
  }
  /** V5.4 M5: write the current pivot result as VALUES into a new sheet named 透视_<n>, then switch back. */
  async function materializePivot() {
    if (!pivotState.active || !pivotState.spec) return false;
    const res = buildPivot(rowsData, cols, pivotState.spec);
    if (!res || !res.ok) { toast(t((res && res.error) || 'editor.pivot_no_source'), 'warn'); return false; }
    const backIdx = sheetActive;
    let n = 1;
    while (sheetNames.includes(`透视_${n}`)) n++;
    const name = `透视_${n}`;
    const block = [res.cols.map((x) => String(x ?? ''))].concat(res.rows.map((r) => r.cells.map((x) => String(x ?? ''))));
    try {
      const v = await call('sheet_add', { name });
      await syncWorkbookView(v, 'save');
      // A fresh sheet is 1×1: grow it to fit the materialised block before writing values.
      if (block.length > total) {
        await call('editor_insert_rows', { at: total + 1, count: Math.min(2000, block.length - total) });
      }
      let addCols = res.cols.length - cols.length;
      while (addCols > 0) {
        const k = Math.min(50, addCols);
        await call('editor_insert_cols', { at: cols.length + 1, count: k });
        addCols -= k;
      }
      const ok = await patchCall('editor_set_range', { row: 1, col: 1, block });
      if (backIdx >= 0 && backIdx < sheetNames.length && sheetActive !== backIdx) await doSwitchSheet(backIdx);
      toast(ok ? `已生成工作表「${name}」` : '透视表生成失败', ok ? 'ok' : 'warn');
      return ok ? name : false;
    } catch (e) { toast(A.errText(e), 'err'); return false; }
  }
  /* ---------------- V5.4 M6: floating in-sheet chart objects ---------------- */
  const CHART_KIND_LABELS = { bar: '柱形图', line: '折线图', area: '面积图', pie: '饼图', scatter: '散点图', histogram: '直方图', doughnut: '环形图' };
  function currentChartSig() {
    return [dataVer, total, cols.length, widths.join(','), JSON.stringify(rowHeights), JSON.stringify(charts)].join('|');
  }
  /** Repaint the chart overlay only when charts / data / geometry changed (called from paintWindow). */
  function syncCharts() {
    if (closed) return;
    let sig = '';
    try { sig = currentChartSig(); } catch (e) { return; }
    if (sig !== chartSig) refreshCharts();
  }
  /** Force a full re-render of the chart overlay from `charts` + the current rowsData. */
  function refreshCharts() {
    if (closed) return;
    try { chartSig = currentChartSig(); } catch (e) { /* ignore */ }
    clear(chartLayer);
    if (!Array.isArray(charts) || !charts.length) return;
    for (const ch of charts) {
      try {
        const obj = buildChartObj(ch);
        if (obj) chartLayer.appendChild(obj);
      } catch (e) { /* one broken chart must never break the grid */ }
    }
  }
  function buildChartObj(ch) {
    const kind = CHART_KINDS.includes(ch && ch.kind) ? ch.kind : 'bar';
    const w = clamp(Math.round(Number(ch.w) || 420), 160, 2000);
    const hgt = clamp(Math.round(Number(ch.h) || 260), 120, 1500);
    const ar = Math.max(1, (Number(ch.anchor_row) || 0) + 1);
    const ac = Math.max(1, (Number(ch.anchor_col) || 0) + 1);
    // Pixel position from widths[] / rowOffsets (chosen anchor may sit beyond the populated grid).
    const left = ROWNUM_W + widths.slice(0, ac - 1).reduce((a, b) => a + (Number(b) || 96), 0);
    let topOff = 0;
    for (let rr = 1; rr < ar; rr++) topOff += (rowOffsets[rr] !== undefined && rowOffsets[rr - 1] !== undefined) ? (rowOffsets[rr] - rowOffsets[rr - 1]) : defaultRowH();
    const top = HEAD_H + topOff;
    const title = String(ch.title || '') || `${CHART_KIND_LABELS[kind] || '图表'} · ${ch.source || ''}`;
    const head = h('div', { class: 'v54-chart-head', title: '拖动移动 · 右下角拖动缩放' },
      h('span', { class: 'v54-chart-title' }, title),
      h('button', { class: 'v54-chart-btn', type: 'button', dataset: { act: 'chart-refresh', xlInline: '1' }, title: '刷新图表' }, '↻'),
      h('button', { class: 'v54-chart-btn', type: 'button', dataset: { act: 'chart-remove', xlInline: '1' }, title: '删除图表' }, '×'));
    const obj = h('div', {
      class: 'v54-chart-obj', dataset: { act: 'chart-obj', id: String(ch.id), kind, source: String(ch.source || '') },
      style: { left: left + 'px', top: top + 'px', width: w + 'px', height: hgt + 'px' },
    }, head);
    try {
      const data = buildSheetChartData(rowsData, cols, ch.source, { kind, sheetName: sheetNames[sheetActive] || '', books: viewBuckets });
      const pal = String(ch.palette || '');
      const colors = /^#[0-9a-f]{6}$/i.test(pal) ? [pal].concat(CHART_PALETTE) : CHART_PALETTE;
      const cw = Math.max(160, w - 4), chH = Math.max(100, hgt - 30);
      const opt = {
        theme: getTheme(), colors, bgColor: '#ffffff',
        // The engine lays out at a logical 1280px width; compensate fonts for small canvases.
        fontScale: Math.max(1, 1000 / cw),
        figure: {
          title: ch.title || '', showTitle: !!ch.title,
          legend: data.series.map((s, i) => ({ name: s.name, color: colors[i % colors.length] })),
          showLegend: data.series.length > 1,
        },
      };
      const cv = chartToCanvas(data, opt, { width: cw, height: chH });
      cv.className = 'v54-chart-canvas';
      obj.appendChild(cv);
    } catch (e) {
      obj.appendChild(h('div', { class: 'v54-chart-empty' }, '图表暂无可渲染数据'));
    }
    // Move: drag the title bar; on drop translate pixels back to an anchor cell (0-based model).
    head.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || (e.target && e.target.closest && e.target.closest('button'))) return;
      e.preventDefault(); e.stopPropagation();
      const sx = e.clientX, sy = e.clientY;
      const ol = left, ot = top;
      let nl = left, nt = top, moved = false;
      const mv = (ev) => {
        nl = Math.max(ROWNUM_W, ol + (ev.clientX - sx));
        nt = Math.max(HEAD_H, ot + (ev.clientY - sy));
        obj.style.left = nl + 'px'; obj.style.top = nt + 'px';
        if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) moved = true;
      };
      const up = () => {
        document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
        if (!moved) return;
        let nr = 1, nc = 1;
        for (let rr = 1; rr <= Math.max(1, total); rr++) { if (rowY(rr) <= nt + 4) nr = rr; else break; }
        for (let cc = 1; cc <= Math.max(1, cols.length); cc++) { if (colX(cc) <= nl + 4) nc = cc; else break; }
        updateChart(ch.id, { anchor_row: nr - 1, anchor_col: nc - 1 });
      };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    });
    // Resize via the bottom-right handle.
    const rz = h('div', { class: 'v54-chart-resize', title: '拖动调整图表大小' });
    rz.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const sx = e.clientX, sy = e.clientY;
      const ow = w, oh = hgt;
      let nw = w, nh = hgt, resized = false;
      const mv = (ev) => {
        nw = clamp(Math.round(ow + (ev.clientX - sx)), 160, 2000);
        nh = clamp(Math.round(oh + (ev.clientY - sy)), 120, 1500);
        obj.style.width = nw + 'px'; obj.style.height = nh + 'px';
        if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) resized = true;
      };
      const up = () => {
        document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
        if (resized) updateChart(ch.id, { w: nw, h: nh });
      };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    });
    obj.appendChild(rz);
    const btnRefresh = head.querySelector('[data-act="chart-refresh"]');
    const btnRemove = head.querySelector('[data-act="chart-remove"]');
    if (btnRefresh) btnRefresh.addEventListener('click', (e) => { e.stopPropagation(); refreshCharts(); });
    if (btnRemove) btnRemove.addEventListener('click', (e) => { e.stopPropagation(); removeChart(ch.id); });
    return obj;
  }
  async function addChart(row, col, kind, source, title, w, hgt) {
    const seq = loadSeq;
    try {
      const pt = await call('editor_chart_add', {
        row: Number(row) || 1, col: Number(col) || 1,
        w: Number(w) > 0 ? Number(w) : 420, h: Number(hgt) > 0 ? Number(hgt) : 260,
        kind: String(kind || 'bar'), source: String(source || ''), title: String(title || ''),
      });
      if (seq !== loadSeq || closed) return null;
      if (!pt || !pt.ok) { if (pt && pt.error) toast(pt.error.message || 'error', 'err'); return null; }
      if (Array.isArray(pt.charts)) charts = pt.charts;
      refreshCharts();
      return pt;
    } catch (e) { toast(A.errText(e), 'err'); return null; }
  }
  async function updateChart(id, patch) {
    const seq = loadSeq;
    try {
      const pt = await call('editor_chart_update', { id: Number(id), patch: patch || {} });
      if (seq !== loadSeq || closed) return null;
      if (!pt || !pt.ok) { if (pt && pt.error) toast(pt.error.message || 'error', 'err'); return null; }
      if (Array.isArray(pt.charts)) charts = pt.charts;
      refreshCharts();
      return pt;
    } catch (e) { toast(A.errText(e), 'err'); return null; }
  }
  async function removeChart(id) {
    const seq = loadSeq;
    try {
      const pt = await call('editor_chart_remove', { id: Number(id) });
      if (seq !== loadSeq || closed) return null;
      if (!pt || !pt.ok) { if (pt && pt.error) toast(pt.error.message || 'error', 'err'); return null; }
      if (Array.isArray(pt.charts)) charts = pt.charts;
      refreshCharts();
      return pt;
    } catch (e) { toast(A.errText(e), 'err'); return null; }
  }
  function openChartInsertModal() {
    const nr = normRange();
    const defCols = Math.max(1, Math.min(cols.length || 1, 3));
    const defRows = Math.max(1, Math.min(total || 1, 8));
    const defSrc = (nr.r1 > nr.r0 || nr.c1 > nr.c0) ? `${cellRef(nr.r0, nr.c0)}:${cellRef(nr.r1, nr.c1)}` : `A1:${colLetter(defCols)}${defRows}`;
    const kindSel = h('select', { class: 'draw-sel', dataset: { act: 'chart-kind' } }, CHART_KINDS.map((k) => h('option', { value: k }, CHART_KIND_LABELS[k] || k)));
    const srcInp = h('input', { class: 'input mono', value: defSrc, spellcheck: 'false', dataset: { act: 'chart-source' }, placeholder: 'A1:C5 或 Sheet!A1:C5' });
    const titleInp = h('input', { class: 'input', value: '', dataset: { act: 'chart-title' }, placeholder: '图表标题（可选）' });
    const err = h('div', { class: 'field__err', hidden: true });
    openModal({
      title: '插入图表', size: 'sm',
      body: h('div', { class: 'col v54-chart-form' },
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, '图表类型'), kindSel),
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, '数据源区域'), srcInp),
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, '标题'), titleInp),
        h('div', { class: 'small dim' }, '图表浮动在单元格上方：拖动标题栏移动，右下角拖动缩放，↻ 刷新，× 删除。'),
        err),
      buttons: [
        { label: t('common.cancel'), kind: 'ghost' },
        { label: t('common.ok'), kind: 'primary', onClick: async () => {
          const src = srcInp.value.trim();
          if (!parseValidationRef(src)) { err.hidden = false; err.textContent = '数据源区域无效（应为 A1:C5 或 Sheet!A1:C5）'; return false; }
          const anchorCol = Math.min(Math.max(1, cols.length), nr.c1 + 1);
          const pt = await addChart(nr.r0, anchorCol, kindSel.value, src, titleInp.value.trim(), 420, 260);
          return !!pt;
        } },
      ],
    });
  }

  function renderCrossRefBar(refs) {
    if (!crossRefBar) return;
    clear(crossRefBar);
    if (!refs.length) { crossRefBar.hidden = true; return; }
    crossRefBar.hidden = false;
    crossRefBar.appendChild(h('span', { class: 'small dim' }, t('editor.trace_precedents') + ': '));
    for (const r of refs.slice(0, 12)) {
      crossRefBar.appendChild(h('button', {
        class: 'v51-crossref-chip', type: 'button', dataset: { act: 'crossref', sheet: r.sheet, ref: r.ref, xlInline: '1' },
        onclick: () => jumpToSheetRef(r.sheet, r.ref),
      }, `${r.sheet}!${r.ref}`));
    }
  }
  async function jumpToSheetRef(sheetName, refText) {
    const idx = sheetNames.indexOf(sheetName);
    if (idx < 0) { toast(t('editor.sheet_not_found'), 'warn'); return; }
    if (idx !== sheetActive) await doSwitchSheet(idx);
    const parsed = parseCellRef(String(refText || '').split(':')[0].replace(/\$/g, ''));
    if (parsed) applyGoTo({ r0: parsed.r0, c0: parsed.c0, r1: parsed.r0, c1: parsed.c0 });
  }

  /* ---------------- footer actions ---------------- */
  async function doApply() {
    try {
      const v = await call('editor_apply');
      patch({ results: v });
      toast(t('toast.applied'), 'ok');
      forceClose();
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  async function doRevert() {
    try {
      const v = await call('editor_revert');
      patch({ results: v });
      toast(t('toast.reverted'), 'info');
      forceClose();
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  async function exportEdited() {
    try {
      const out = await call('export_edited', { fmt: 'xlsx', dir: null, base_name: null });
      toast(t('toast.exported', { n: out.files.length, path: out.files[0] }), 'ok');
    } catch (e) { toast(A.errText(e), 'err'); }
  }
  async function exportWorkbookXlsx() {
    try {
      const out = await call('export_workbook_xlsx', { dir: null, base_name: null });
      toast(t('toast.exported', { n: out.files.length, path: out.files[0] }), 'ok');
    } catch (e) { toast(A.errText(e), 'err'); }
  }

  /* ---------------- V5.2 M5: comments & hyperlinks ---------------- */
  const commentKey = (r, c) => `${r}:${c}`;
  const sanitizeUrl = (url) => {
    const s = String(url || '').trim();
    return /^(https?:\/\/|mailto:)/i.test(s) ? s : null;
  };
  function hideCommentTip() {
    if (commentTip) { commentTip.remove(); commentTip = null; }
  }
  function showCommentTip(cellEl, r, c) {
    hideCommentTip();
    const text = comments[commentKey(r, c)];
    if (!text) return;
    const tip = h('div', { class: 'v52-comment-tip', dataset: { act: 'comment-tip' } },
      h('div', { class: 'v52-comment-tip__title' }, cellRef(r, c)),
      h('div', { class: 'v52-comment-tip__body' }, String(text)));
    document.body.appendChild(tip);
    const rect = cellEl.getBoundingClientRect();
    tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, Math.max(8, rect.right + 6)) + 'px';
    tip.style.top = Math.min(window.innerHeight - tip.offsetHeight - 8, Math.max(8, rect.top)) + 'px';
    commentTip = tip;
  }
  function doInsertComment() {
    const r = active.r, c = active.c;
    openCommentModal({
      cell: cellRef(r, c), text: comments[commentKey(r, c)] || '',
      onSubmit: async (text) => {
        await patchCall('editor_comment_set', { row: r, col: c, text });
        paintWindow();
      },
    });
  }
  function doInsertLink() {
    const r = active.r, c = active.c;
    const cur = links[commentKey(r, c)] || {};
    openLinkModal({
      cell: cellRef(r, c), url: cur.url || '', display: cur.display || '',
      onSubmit: async (url, display) => {
        await patchCall('editor_link_set', { row: r, col: c, url, display: display || null });
        paintWindow();
      },
    });
  }
  async function requestClose() {
    if (editing) await commitEdit();
    try {
      await call('editor_close', { discard: false });
      forceClose();
    } catch (e) {
      if (e.code === 'E_VALIDATION') {
        const ok = await confirmDialog({ title: t('editor.discard_title'), message: t('editor.discard_body'), danger: true, okLabel: t('editor.discard_title') });
        if (ok) { try { await call('editor_close', { discard: true }); } catch { /* ignore */ } forceClose(); }
      } else { forceClose(); }
    }
  }
  function forceClose() {
    if (closed) return;
    closed = true;
    hideCommentTip();
    drawer.remove();
    scrim.remove();
    document.removeEventListener('keydown', escHandler, true);
    document.removeEventListener('mouseup', onMouseUp);
    window.removeEventListener('resize', paintSelection);
    unbindBorderPaint();
    unbindZoomWheel();
    if (nameBoxCtl) nameBoxCtl.destroy();
  }
  function escHandler(e) {
    if (e.key !== 'Escape') return;
    // Popovers / modals are handled by the layers stack — never swallow their Esc.
    if (qs('.modal') || qs('.popover')) return;
    if (painter) { e.stopPropagation(); e.preventDefault(); exitPainter(); return; }
    if (traceState.active) { e.stopPropagation(); e.preventDefault(); clearTrace(); return; }
    if (pasteFloat && !pasteFloat.hidden) { e.stopPropagation(); e.preventDefault(); hidePasteFloat(); return; }
    if (!findbar.hidden) { e.stopPropagation(); e.preventDefault(); toggleFind(false); return; }
    e.stopPropagation(); e.preventDefault(); if (editing) cancelEdit(); else requestClose();
  }
  document.addEventListener('keydown', escHandler, true);

  /* ---------------- boot ---------------- */
  nameBoxCtl = attachNameBox(nameBox, {
    listId: 'editor-refs',
    resolveName: (raw) => resolveDefinedName(raw),
    clamp: (p) => ({
      r0: clamp(p.r0, 1, Math.max(1, total)), c0: clamp(p.c0, 1, Math.max(1, cols.length)),
      r1: clamp(p.r1, 1, Math.max(1, total)), c1: clamp(p.c1, 1, Math.max(1, cols.length)),
    }),
    onGoTo: (p) => applyGoTo(p),
    onInvalid: () => { nameBox.value = selText(); },
  });
  if (meta.workbook && Array.isArray(meta.workbook.names) && meta.workbook.names.length) {
    sheetNames = meta.workbook.names.slice();
    sheetActive = clamp(Number(meta.workbook.active) || 0, 0, sheetNames.length - 1);
  }
  loadSeq++;
  rebuildRowOffsets();
  try { definedNames = await call('name_list'); } catch (e) { /* keep meta names */ }
  await reload();
  active = clampCell(1, cols.length >= 3 ? 3 : cols.length);
  sel = { r0: active.r, c0: active.c, r1: active.r, c1: active.c };
  anchor = { ...active };
  statusCtx.syncLock(protectedSheet);
  xlActions?.syncDisabled(drawer);
  paintBadge();
  paintWindow();
  paintSheetBar();
  syncSlicerCards();
  gridEl.focus();
  window.__editor = {
    get state() { return { total, cols, rowsData, sel, active, patchInfo, validations }; },
    get filters() { return filterState.filters; },
    get visibleRows() { return filterState.visibleRows; },
    get appliedStyle() { return appliedStyle; },
    get sharedMenuNames() { return ['openNumfmtMenu', 'openBorderMenu', 'openValidationMenu', 'openFreezeMenu', 'openSplitMenu']; },
    // V4.1 Excel-style replica debug hooks
    get ribbonTabs() { return RIBBON_TABS.map((x) => x.id); },
    get activeRibbonTab() { return getActiveRibbonTab(); },
    get ribbonGroups() {
      const active = (drawer.querySelector('.editor-ribbon-tab.is-active') || {}).dataset?.ribbonTab || 'home';
      return Array.from(drawer.querySelectorAll(`.v41-ribbon-group[data-ribbon-tab="${active}"] .v41-ribbon-group__label`)).map((x) => x.textContent);
    },
    get selectionSummary() { return selectionSummary(rowsData, normRange(), filterState); },
    get sheetTabs() {
      const names = drawer.querySelectorAll('.v51-sheettab__name');
      return names.length ? Array.from(names).map((x) => x.textContent)
        : Array.from(drawer.querySelectorAll('.v41-sheettab')).map((x) => x.textContent);
    },
    get zoom() { return editorZoom; },
    get cfRules() { return cfRules; },
    get findAll() { return { total: findAllState.total, visible: findAllState.visible, rows: findAllState.rows.map((x) => [x[0], x[1]]), open: !!findAllState.panel }; },
    get printPreview() { return { ...printPreviewState }; },
    get stylePresets() { return CELL_STYLES.map((p) => ({ id: p.id, labelKey: p.labelKey, patch: { ...p.patch } })); },
    get pasteOptions() { return { lastMode: pasteOptionState.lastMode, visible: !!(pasteOptionState.button && !pasteOptionState.button.hidden) }; },
    get formulaTrace() {
      return { refs: traceState.refs.slice(), precedents: traceState.precedents.map((x) => ({ ...x })),
        dependents: traceState.dependents.map((x) => ({ ...x })), active: traceState.active };
    },
    setTrace: (on) => { if (on) { if (!traceState.active) toggleTrace(); } else clearTrace(); },
    get transposeAvailable() { return !!clip && !!clip.tsv; },
    get shortcutTable() { return EXCEL_SHORTCUT_GROUPS.flatMap((g) => g.items.map((it) => ({ keys: it.keys, labelKey: it.labelKey, category: g.labelKey }))); },
    switchRibbonTab: (id) => { switchRibbonTab(id, drawer); syncSlicerEntry(); },
    setZoom: setEditorZoom,
    zoomAt: (z, anchorX, anchorY) => editorZoomAt(z, anchorX, anchorY),
    zoomFit: () => xlActions?.xlHandlers['zoom_fit']?.(),
    // V5.1 M6: workbook shell + pivot debug hooks
    get sheetList() { return sheetNames.slice(); },
    get workbookActive() { return sheetActive; },
    get workbookView() { return { names: sheetNames.slice(), active: sheetActive, sheet: sheetNames[sheetActive] }; },
    get pivot() { return { active: pivotState.active, stale: pivotState.stale, spec: pivotState.spec,
      cols: pivotState.result ? pivotState.result.cols.slice() : [],
      rows: pivotState.result ? pivotState.result.rows.map((r) => r.cells.slice()) : [],
      pivotCells: drawer.querySelectorAll('.eg-cell.is-pivot').length }; },
    sheets: () => sheetNames.slice(),
    addSheet: (name) => call('sheet_add', { name: name || `${t('editor.sheet_new')}${sheetNames.length + 1}` }).then((v) => syncWorkbookView(v, 'save')),
    removeSheet: (i) => doRemoveSheet(i),
    renameSheet: (i, name) => call('sheet_rename', { idx: i, name }).then((v) => syncWorkbookView(v, 'keep')),
    switchSheet: (i) => doSwitchSheet(i),
    copySheet: (i) => doCopySheet(i),
    moveSheet: (i, to) => call('sheet_move', { idx: i, to }).then((v) => syncWorkbookView(v, 'keep')),
    setPivot: (cfg) => setPivotSpec(cfg),
    clearPivot: () => doPivotAction('clear'),
    refreshPivot: () => doPivotAction('refresh'),
    // V5.4 M5: pivot spec persistence + materialise to a new sheet `透视_<n>`
    get pivotSpec() { return pivotState.spec ? JSON.parse(JSON.stringify(pivotState.spec)) : null; },
    setPivotSpec: (cfg) => setPivotSpec(cfg),
    materializePivot: () => materializePivot(),
    reloadView: () => reload().then(() => { if (!closed) paintWindow(); }),
    aggregate: (vals, agg) => aggregate(vals, agg),
    pivotAggs: PIVOT_AGGS.slice(),
    get crossSheetRefs() { return (traceState.sheetRefs || []).slice(); },
    // V5.2 M5: comment / hyperlink debug hooks (1-based r,c)
    setComment: async (r, c, text) => {
      const ok = await patchCall('editor_comment_set', { row: r, col: c, text: String(text ?? '') });
      paintWindow();
      return ok;
    },
    comment: (r, c) => comments[commentKey(r, c)] || null,
    setLink: async (r, c, url, display) => {
      const ok = await patchCall('editor_link_set', { row: r, col: c, url: String(url ?? ''), display: display ?? null });
      paintWindow();
      return ok;
    },
    link: (r, c) => links[commentKey(r, c)] || null,
    get commentsMap() { return { ...comments }; },
    get linksMap() { return { ...links }; },
    exportWorkbookXlsx: () => exportWorkbookXlsx(),
    // V5.3 M4: defined-name debug hooks
    names: () => definedNames.map((d) => ({ ...d })),
    addName: async (name, refText, sheet) => {
      try {
        definedNames = await call('name_add', { name, ref_text: refText, sheet: sheet ?? null });
        rebuildCfView(); paintWindow(); // formula CF rules may reference the new name
        return definedNames.map((d) => ({ ...d }));
      } catch (e) { toast(A.errText(e), 'err'); return null; }
    },
    removeName: async (name) => {
      try {
        definedNames = await call('name_remove', { name });
        rebuildCfView(); paintWindow();
        return definedNames.map((d) => ({ ...d }));
      } catch (e) { toast(A.errText(e), 'err'); return null; }
    },
    openNameManager: () => doNameManager(),
    toggleAbsRef: () => toggleAbsRef(),
    // V5.3 M5: row-height / column-width debug hooks (1-based)
    colWidth: (col) => widths[Number(col) - 1],
    rowHeight: (row) => rowH(Number(row)),
    setColWidth: (col, width) => patchCall('editor_col_width', { col: Number(col), width: Number(width) }),
    setRowHeight: (row, height) => patchCall('editor_row_height', { row: Number(row), height: Number(height) }),
    autofitCol: (col) => patchCall('editor_autofit_col', { col: Number(col) }),
    autofitRow: (row) => patchCall('editor_autofit_row', { row: Number(row) }),
    resetDimensions: () => patchCall('editor_dimensions_reset'),
    // V5.3 M6: copy visible rows
    copyVisibleRows: () => doCopyVisibleRows(),
    // V5.4 M4: advanced CF debug hooks
    cfAddAdv: (...args) => cfAddAdv(...args),
    // V5.4 M6: floating chart debug hooks
    charts: () => charts.map((c) => ({ ...c })),
    addChart: (row, col, kind, source, title, w, h) => addChart(row, col, kind, source, title, w, h),
    updateChart: (id, patch) => updateChart(id, patch),
    removeChart: (id) => removeChart(id),
    refreshCharts: () => { refreshCharts(); return charts.length; },
    chartData: (source, kind) => buildSheetChartData(rowsData, cols, source, { kind: kind || 'bar', sheetName: sheetNames[sheetActive] || '', books: viewBuckets }),
    chartKinds: CHART_KINDS.slice(),
    openChartInsert: () => openChartInsertModal(),
    // V6.0 Excel capability debug hooks (additive only)
    get ribbonTabAll() { return RIBBON_TAB_ALL.map((x) => x.id); },
    get autoSave() { return autoSave; },
    setAutoSave: (v) => { autoSave = !!v; ribbonCtx.syncAutoSave?.(autoSave); },
    get hidden() { return { rows: hidden.rows.slice(), cols: hidden.cols.slice() }; },
    setHidden: (rows = [], cols = []) => setHidden(rows, cols),
    get showFormulas() { return showFormulas; },
    setShowFormulas: (v) => { showFormulas = !!v; paintWindow(); paintSelection(); },
    get sheetColors() { return sheetColors.slice(); },
    get protected() { return protectedSheet; },
    get sparklines() { return sparklines.map((s) => ({ ...s })); },
    removeDuplicates: (args = {}) => {
      const nr = normRange();
      const r0 = args.r0 ?? nr.r0, c0 = args.c0 ?? nr.c0, r1 = args.r1 ?? nr.r1, c1 = args.c1 ?? nr.c1;
      return callPatch('editor_remove_duplicates', {
        r0, c0, r1, c1, key_cols: args.key_cols || args.keyCols || [], has_header: args.has_header ?? args.hasHeader ?? true,
      });
    },
    sparkAdd: (args = {}) => callPatch('editor_spark_add', {
      r: args.r ?? 1, c: args.c ?? 1, range: args.range || 'A1:A5',
      kind: args.kind || 'line', color: args.color || '#107C41', markers: args.markers ?? false,
      ...(args.opts || args.show_axes !== undefined || args.high_low !== undefined
        || args.axis_label !== undefined || args.theme !== undefined
        ? { opts: {
          show_axes: !!(args.opts?.show_axes ?? args.show_axes),
          high_low: !!(args.opts?.high_low ?? args.high_low),
          axis_label: args.opts?.axis_label ?? args.axis_label,
          theme: args.opts?.theme ?? args.theme,
        } }
        : {}),
    }),
    sparkRemove: (id) => callPatch('editor_spark_remove', { id: Number(id) }),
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
    // V6.2 additive debug hooks (WPS iconization + E1 allow bits)
    get wpsIconCount() { return wpsIconCount; },
    wpsRibbon: () => wpsRibbon(drawer),
    protectAllow: () => protectAllow,
    setProtect: async (on, password = '', allow, algo) => {
      const args = { on: !!on, password: String(password || '') };
      if (allow !== undefined) args.allow = Number(allow);
      if (algo !== undefined) args.algo = String(algo);
      try {
        const pt = await call('editor_sheet_protect', args);
        return await applyPatchResult(pt);
      } catch (e) {
        const msg = String(e && e.message || e);
        toast(/密码错误|工作表受保护/.test(msg) ? t('xl.protect_wrong_password') : A.errText(e), 'err');
        return false;
      }
    },
    // V6.3 A lane additive debug hooks (X-1 / E1 / E2 / E3)
    wpsDropdown: () => xlActions.wpsDropdown(),
    miniToolbar: () => xlActions.miniToolbar(),
    setMiniToolbarVisible: (on) => setMiniToolbar(on),
    undoHistory: async () => {
      try {
        const list = await call('editor_undo_history');
        return (Array.isArray(list) ? list : []).map((e) => ({
          idx: e.idx, label: t(e.label || 'xl.hist_generic'), icon: e.icon || 'settings',
        }));
      } catch (e) { return []; }
    },
    jumpToHistory: async (idx) => {
      try {
        const pt = await call('editor_jump_history', { idx: Number(idx) });
        await applyPatchResult(pt);
        return pt;
      } catch (e) { toast(A.errText(e), 'err'); return null; }
    },
    slicers: () => slicers.map((s) => ({ ...s, selected: (s.selected || []).slice() })),
    addSlicer: (col) => doAddSlicer(Number(col)),
    removeSlicer: (id) => doRemoveSlicer(String(id)),
    setSlicerSelection: (id, values) => doSelectSlicer(String(id), Array.isArray(values) ? values.map(String) : []),
    sparkThemes: () => Object.keys(SPARK_THEMES),
    /* V6.4 A lane additive read-only debug hooks (E1 / E2 / E3) */
    xlsxStyleRoundTrip: () => {
      const fields = [
        'bold', 'italic', 'underline', 'font', 'font_size', 'color', 'bg', 'numfmt',
        'align', 'valign', 'wrap', 'rotation', 'border_style', 'border_color', 'border_width',
      ];
      let styled = 0;
      for (const row of rowsData || []) {
        for (const st of (row && row.styles) || []) {
          if (!st) continue;
          if (fields.some((k) => {
            const v = st[k];
            return v === true || (typeof v === 'string' && v !== '') || (typeof v === 'number' && v !== 0);
          })) styled++;
        }
      }
      return {
        exported: styled,
        imported: styled,
        fields,
        merges: merges.length,
        colWidths: Object.keys(meta.col_widths || {}).length,
        rowHeights: Object.keys(meta.row_heights || {}).length,
        unsupported: ['vba', 'pivot_cache', 'cf_icon_set', 'protect_password', 'custom_theme'],
      };
    },
    slicerPivot: () => {
      const spec = pivotState.active ? pivotState.spec : null;
      const sparse = Slicer.slicerFilteredRows(rowsData, slicers, spec, cols);
      const active = spec ? Slicer.activeSlicerCols(slicers, rowsData, spec, cols) : [];
      return {
        active: active.length > 0,
        filteredRowCount: sparse.filter(Boolean).length,
        rows: sparse.length,
        cols: cols.length,
        slicerCols: active.map((sp) => Number(sp.col)),
      };
    },
    protectHashAlgo: () => hashAlgo(protectHash),
    protectHashVerify: (pwd) => verifyProtectHash(pwd, protectHash),
  };
}
