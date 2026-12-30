// V6.0 Excel 365 chrome builders (7 zones) — pure DOM construction driven by ctx.
// Never imports editor.js / raw_editor.js; caller injects callbacks via ctx.

import { h, qs } from '../../dom.js';
import { t } from '../../i18n.js';
import { openPopover, closePopover, openModal, toast } from '../../layers.js';
import { call } from '../../api.js';
import { wpsIcon } from './wps_icons.js';

const QAT_ICONS = {
  'qat-save': 'save', 'qat-export': 'print_save', undo: 'undo', redo: 'redo',
  'undo_history': 'chevron_down', 'qat-custom': 'chevron_down',
};
const BS_ICONS = {
  info: 'file', new: 'home', open: 'file', save: 'save',
  print: 'print_preview', export: 'print_save', close: 'chevron_down', options: 'settings',
};
const VIEW_ICONS = { normal: 'home', pagebreak: 'print_preview', pagelayout: 'table_style' };

/** Wrap a WPS icon in a pointer-transparent span so clicks hit the parent button. */
function iconSpan(key, size = 16, accent = 'var(--xl-icon)') {
  return h('span', { class: 'xl-ico', html: wpsIcon(key, { size, accent }) });
}

/** 20 Office standard tab colors (E3). */
export const TAB_COLORS = [
  '#C42B1C', '#E36C0A', '#FFC000', '#FFFF00', '#92D050', '#00B050', '#00B0F0', '#0070C0', '#002060', '#7030A0',
  '#F4B183', '#FFD966', '#C6E0B4', '#9BC2E6', '#8EA9DB', '#B4A7D6', '#FF9999', '#F8CBAD', '#D9D9D9', '#7F7F7F',
];

const BS_ITEMS = [
  ['info', 'xl.bs_info'], ['new', 'xl.bs_new'], ['open', 'xl.bs_open'], ['save', 'xl.bs_save'],
  ['print', 'xl.bs_print'], ['export', 'xl.bs_export'], ['close', 'xl.bs_close'], ['options', 'xl.bs_options'],
];

/** Shared selection summary (visible rows only, numeric cells; unchanged V3.9 semantics). */
export function selectionSummary(rowsData, sel, filterState) {
  const r0 = Math.min(sel.r0, sel.r1), r1 = Math.max(sel.r0, sel.r1);
  const c0 = Math.min(sel.c0, sel.c1), c1 = Math.max(sel.c0, sel.c1);
  const isVisible = filterState && typeof filterState.isVisible === 'function'
    ? (r) => filterState.isVisible(r)
    : (r) => !filterState || !Array.isArray(filterState.visibleRows) || filterState.visibleRows.includes(r);
  let count = 0, numCount = 0, sum = 0, min = Infinity, max = -Infinity;
  for (let r = r0; r <= r1 && r <= (rowsData ? rowsData.length : 0); r++) {
    if (!isVisible(r)) continue;
    const row = rowsData[r - 1];
    if (!row || !row.cells) continue;
    for (let c = c0; c <= c1 && c <= row.cells.length; c++) {
      const txt = row.cells[c - 1];
      if (txt === '' || txt === undefined || txt === null) continue;
      count++;
      const v = Number(String(txt).replace(/,/g, ''));
      if (Number.isFinite(v) && !/%/.test(String(txt))) {
        numCount++; sum += v; min = Math.min(min, v); max = Math.max(max, v);
      }
    }
  }
  return { count, numCount, avg: numCount ? sum / numCount : null, sum: numCount ? sum : null,
    min: numCount ? min : null, max: numCount ? max : null };
}

function fmtStat(v) { return Number(v).toLocaleString('en-US', { maximumFractionDigits: 4 }); }

export function formatSelectionSummary(s) {
  if (!s || !s.numCount) return '—';
  return [t('editor.status_count'), s.count, ' · ', t('editor.status_num_count'), s.numCount,
    ' · ', t('editor.status_avg'), fmtStat(s.avg), ' · ', t('editor.status_sum'), fmtStat(s.sum),
    ' · ', t('editor.status_min'), fmtStat(s.min), ' · ', t('editor.status_max'), fmtStat(s.max)].join(' ');
}

/** ① Green title bar + AutoSave pill + QAT + doc name + search + comment + account. */
export function buildTitleBar(ctx = {}) {
  const mode = ctx.mode === 'raw' ? 'raw' : 'editor';
  const qatItems = Array.isArray(ctx.qat) ? ctx.qat.slice() : [];
  // X-4: preserve button classes/data-act/hidden sync; only swap visible content for white-stroke SVG.
  for (const b of qatItems) {
    const key = QAT_ICONS[b && b.dataset && b.dataset.act] || 'chevron_down';
    b.replaceChildren(iconSpan(key, 16, 'var(--xl-title-fg)'));
  }
  const qat = h('div', { class: 'v41-qat', role: 'toolbar', 'aria-label': t('xl.qat_custom') },
    ...qatItems);
  const autoChk = h('input', { type: 'checkbox', dataset: { act: 'autosave' }, checked: !!ctx.autoSave });
  autoChk.addEventListener('change', () => { if (ctx.onAutoSave) ctx.onAutoSave(autoChk.checked); });
  const search = h('input', { class: 'xl-search', type: 'search', dataset: { act: 'xl-search' }, placeholder: t('xl.search_ph'), 'aria-label': t('xl.act_xl_search') });
  search.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); if (ctx.onSearch) ctx.onSearch(search.value); }
    else if (e.key === 'Escape') { search.blur(); }
  });
  const commentBtn = h('button', { class: 'xl-comment-btn', type: 'button', dataset: { act: 'comment' }, title: t('xl.comment_entry') }, t('xl.comment_entry'));
  if (mode === 'raw') commentBtn.hidden = true;
  const bar = h('header', { class: 'xl-titlebar' },
    h('span', { class: 'xl-appicon', 'aria-hidden': 'true' }, '▦'),
    h('label', { class: 'xl-autosave' }, autoChk, h('span', {}, t('xl.autosave'))),
    qat,
    h('span', { class: 'xl-docname' }, t(mode === 'raw' ? 'xl.app_raw_title' : 'xl.app_result_title')),
    h('span', { class: 'grow' }),
    search,
    commentBtn,
    h('span', { class: 'xl-account', 'aria-hidden': 'true', title: t('xl.account') }, 'A'),
  );
  ctx.syncAutoSave = (on) => { autoChk.checked = !!on; };
  ctx.titleBar = bar;
  return bar;
}

/** ④ Formula bar: name box | separator | × | ✓ | fx | formula input. */
export function buildEditBar(ctx = {}) {
  const nameBox = h('input', { class: 'editor-name', 'aria-label': 'cell', spellcheck: 'false', dataset: { act: 'xl-namebox' } });
  const formula = h('input', { class: 'editor-formula', spellcheck: 'false', placeholder: t('editor.hint'), dataset: { act: 'xl-formula' } });
  const cancelBtn = h('button', { class: 'xl-ebtn', type: 'button', dataset: { act: 'ed-cancel' }, title: t('xl.act_ed_cancel') }, t('xl.ed_cancel'));
  const commitBtn = h('button', { class: 'xl-ebtn', type: 'button', dataset: { act: 'ed-commit' }, title: t('xl.act_ed_commit') }, t('xl.ed_commit'));
  const fxBtn = h('button', { class: 'editor-fx', type: 'button', dataset: { act: 'ed-fx' }, title: t('xl.act_fx') }, t('xl.ed_fx'));
  const bar = h('div', { class: 'editor-bar' },
    nameBox, h('span', { class: 'xl-bar-sep' }), cancelBtn, commitBtn, fxBtn, formula);
  ctx.nameBox = nameBox;
  ctx.formula = formula;
  ctx.editBar = bar;
  return bar;
}

/** ⑦ Status bar: ready | stats | view 3 | zoom - / range / + / percent | close. */
export function buildStatusBar(ctx = {}) {
  const summaryEl = h('span', { class: 'v41-status-summary small dim' }, '—');
  const zoom = h('input', {
    class: 'v41-zoom', type: 'range', min: '10', max: '400', step: '1', value: '100',
    title: t('editor.status_zoom'), dataset: { act: 'zoom-range' },
  });
  const zoomPctTxt = h('span', { class: 'xl-zoom-pct__txt' }, '100%');
  const zoomPct = h('button', { class: 'xl-zoom-pct v41-zoom-val', type: 'button', dataset: { act: 'zoom-panel' }, title: t('xl.zoom_title') },
    iconSpan('search', 13, 'currentColor'), zoomPctTxt);
  zoom.addEventListener('input', () => {
    const pct = Number(zoom.value);
    zoomPctTxt.textContent = pct + '%';
    if (ctx.onZoom) ctx.onZoom(pct / 100);
  });
  const ready = h('span', { class: 'xl-status-ready', dataset: { act: 'status-ready' } }, t('xl.status_ready'));
  const lock = h('span', { class: 'xl-lock', dataset: { act: 'xl-lock' }, hidden: true }, '🔒 ' + t('xl.status_protected'));
  const vbtn = (mode, glyph, label) => h('button', {
    class: 'xl-vbtn' + ((ctx.viewMode || 'normal') === mode ? ' is-active' : ''),
    type: 'button', dataset: { act: 'view-' + mode }, title: t(label),
  }, iconSpan(VIEW_ICONS[mode] || 'home', 14, 'currentColor'));
  const viewBtns = h('span', { class: 'xl-viewbtns' },
    vbtn('normal', '▦', 'xl.act_view_normal'),
    vbtn('pagebreak', '▤', 'xl.act_view_pagebreak'),
    vbtn('pagelayout', '▥', 'xl.act_view_pagelayout'));
  const bar = h('footer', { class: 'editor-statusbar' },
    ready,
    ctx.left || h('span', { class: 'edited-badge' }),
    lock,
    h('span', { class: 'grow' }),
    summaryEl,
    viewBtns,
    h('button', { class: 'xl-zoom-out', type: 'button', dataset: { act: 'zoom-out' }, title: t('xl.act_zoom_out') }, '−'),
    zoom,
    h('button', { class: 'xl-zoom-in', type: 'button', dataset: { act: 'zoom-in' }, title: t('xl.act_zoom_in') }, '+'),
    zoomPct,
    ...(ctx.right || []));
  ctx.renderSummary = (s) => { summaryEl.textContent = formatSelectionSummary(s); };
  ctx.syncZoom = (z) => {
    const p = Math.max(10, Math.min(400, Math.round(z * 100)));
    zoom.value = String(p); zoomPctTxt.textContent = p + '%';
  };
  ctx.syncViewMode = (mode) => {
    viewBtns.querySelectorAll('.xl-vbtn').forEach((b) => b.classList.toggle('is-active', b.dataset.act === 'view-' + mode));
  };
  ctx.syncLock = (on) => { lock.hidden = !on; ready.textContent = on ? t('xl.status_protected') : t('xl.status_ready'); };
  ctx.syncEditing = (on) => { if (!ctx.protected) ready.textContent = on ? t('xl.status_editing') : t('xl.status_ready'); };
  ctx.statusBar = bar;
  return bar;
}

/** 20-color swatch popover for E3 (and shared with sheet tab context menu). */
export function openTabColorMenu(anchor, onPick) {
  const swatches = TAB_COLORS.map((hex) => h('button', {
    class: 'xl-swatch', type: 'button', style: { background: hex },
    title: hex, dataset: { act: 'tab-color', color: hex },
    onclick: () => { closePopover(); if (onPick) onPick(hex); },
  }));
  swatches.unshift(h('button', {
    class: 'xl-swatch is-none', type: 'button', title: t('xl.color_none'),
    dataset: { act: 'tab-color', color: '' },
    onclick: () => { closePopover(); if (onPick) onPick(''); },
  }));
  return openPopover(anchor, h('div', { class: 'xl-popover' },
    h('div', { class: 'xl-menu', style: { minWidth: '170px' } },
      h('div', { style: { padding: '2px 8px 4px', fontSize: '11.5px', color: 'var(--xl-group-label)' } }, t('xl.color_title')),
      h('div', { class: 'xl-swatches' }, swatches))), { width: 190 });
}

/** ⑥ Sheet tab bar: ‹ › + colored .v41-sheettab + + + pivot tools; right-click 5 items + tab color. */
export function buildSheetTabBar(ctx = {}) {
  const names = Array.isArray(ctx.names) && ctx.names.length ? ctx.names : [t(ctx.mode === 'raw' ? 'editor.sheet_raw' : 'editor.sheet_results')];
  const active = Number(ctx.active) || 0;
  const colors = Array.isArray(ctx.colors) ? ctx.colors : [];
  const wrap = h('div', { class: 'editor-sheettabbar v51-sheettabbar' });
  const scroller = h('div', { class: 'xl-sheetscroll' });
  const nav = (act, glyph, label) => h('button', {
    class: 'xl-tabnav', type: 'button', dataset: { act, xlInline: '1' }, title: t(label),
    onclick: () => { const d = scroller; d.scrollLeft += act === 'sheet-prev' ? -90 : 90; },
  }, glyph);
  wrap.appendChild(nav('sheet-prev', '‹', 'xl.act_sheet_prev'));
  names.forEach((nm, i) => {
    const color = colors[i] || '';
    const tab = h('button', {
      class: `v41-sheettab v51-sheettab ${i === active ? 'is-active' : ''} ${color ? 'is-colored' : ''}`,
      type: 'button', dataset: { act: 'sheet-tab', sheet: String(i), xlInline: '1' }, title: nm,
      style: color ? { '--tab-color': color } : undefined,
      onclick: () => { if (ctx.onSwitch) ctx.onSwitch(i); },
      ondblclick: () => { if (ctx.onRename) ctx.onRename(i, nm); },
      oncontextmenu: (e) => {
        e.preventDefault();
        const items = [
          [t('editor.sheet_rename'), () => ctx.onRename && ctx.onRename(i, nm)],
          [t('editor.sheet_dup'), () => ctx.onCopy && ctx.onCopy(i)],
          ['◀ ' + t('editor.sheet_left'), () => ctx.onMove && ctx.onMove(i, -1)],
          [t('editor.sheet_right') + ' ▶', () => ctx.onMove && ctx.onMove(i, 1)],
          [t('editor.sheet_remove'), () => ctx.onRemove && ctx.onRemove(i)],
        ];
        const menu = h('div', { class: 'ed-valid-list' },
          ...items.map(([label, run]) => h('button', { class: 'ed-mi', type: 'button', onclick: () => { closePopover(); run(); } }, label)),
          h('button', { class: 'ed-mi', type: 'button', dataset: { act: 'sheet-color' },
            onclick: () => openTabColorMenu(tab, (hex) => { if (ctx.onColor) ctx.onColor(i, hex); }) }, t('xl.act_sheet_color')));
        openPopover(tab, menu, { width: 190 });
      },
    }, h('span', { class: 'v51-sheettab__name' }, nm));
    if (i === active && ctx.onRemove && names.length > 1) {
      tab.appendChild(h('span', {
        class: 'v51-sheettab__close', title: t('editor.sheet_remove'),
        onclick: (e) => { e.stopPropagation(); ctx.onRemove(i); },
      }, '×'));
    }
    scroller.appendChild(tab);
  });
  wrap.appendChild(scroller);
  wrap.appendChild(nav('sheet-next', '›', 'xl.act_sheet_next'));
  if (ctx.onAdd) {
    wrap.appendChild(h('button', {
      class: 'v51-sheettab__add', type: 'button', title: t('editor.sheet_add'),
      dataset: { act: 'sheet-add', xlInline: '1' }, onclick: () => ctx.onAdd(),
    }, '+'));
  }
  wrap.appendChild(h('span', { class: 'grow' }));
  if (ctx.onPivot) {
    if (ctx.pivotActive) {
      if (ctx.pivotStale) wrap.appendChild(h('span', { class: 'v51-pivot-stale', dataset: { act: 'pivot-stale' } }, t('editor.pivot_stale')));
      wrap.appendChild(h('button', { class: 'v51-sheettab__tool', type: 'button', dataset: { act: 'pivot-refresh', xlInline: '1' }, onclick: () => ctx.onPivot('refresh') }, t('editor.pivot_refresh')));
      wrap.appendChild(h('button', { class: 'v51-sheettab__tool', type: 'button', dataset: { act: 'pivot-clear', xlInline: '1' }, onclick: () => ctx.onPivot('clear') }, t('editor.pivot_clear')));
    }
    wrap.appendChild(h('button', { class: 'v51-sheettab__tool', type: 'button', dataset: { act: 'pivot-create', xlInline: '1' }, onclick: () => ctx.onPivot('create') }, t('editor.pivot_create')));
  }
  ctx.sheetTabBar = wrap;
  return wrap;
}

/** File backstage overlay (8 real actions, data-xl-bs + data-act). */
export function buildBackstage(ctx = {}) {
  const nav = h('nav', { class: 'xl-backstage__nav' },
    ...BS_ITEMS.map(([id, key]) => h('button', {
      class: 'xl-bs-item', type: 'button', dataset: { xlBs: id, act: 'bs-' + id },
    }, iconSpan(BS_ICONS[id] || 'file', 16, 'currentColor'), h('span', { class: 'xl-bs-label' }, t(key)))));
  const verEl = h('b', { dataset: { bs: 'ver' } }, '6.0.0');
  call('app_info').then((info) => {
    if (info && info.version) verEl.textContent = String(info.version);
  }).catch(() => { /* keep 6.0.0 fallback */ });
  const body = h('section', { class: 'xl-backstage__body' },
    h('h3', { class: 'xl-bs-title' }, t('xl.bs_info_title')),
    h('div', { class: 'xl-bs-card' },
      h('div', { class: 'xl-bs-row' }, h('span', {}, t('xl.bs_info_ver')), verEl),
      h('div', { class: 'xl-bs-row' }, h('span', {}, t('xl.bs_info_sheets')), h('b', { dataset: { bs: 'sheets' } }, '1')),
      h('div', { class: 'xl-bs-row' }, h('span', {}, t('xl.bs_info_rows')), h('b', { dataset: { bs: 'rows' } }, '0')),
      h('div', { class: 'xl-bs-row' }, h('span', {}, t('xl.bs_info_cols')), h('b', { dataset: { bs: 'cols' } }, '0')),
      h('div', { class: 'xl-bs-row' }, h('span', {}, t('xl.bs_info_edits')), h('b', { dataset: { bs: 'edits' } }, '0'))));
  const panel = h('div', { class: 'xl-backstage', hidden: true }, nav, body);
  ctx.backstage = panel;
  ctx.syncBackstage = (info = {}) => {
    const set = (k, v) => { const el = body.querySelector(`[data-bs="${k}"]`); if (el) el.textContent = String(v ?? 0); };
    set('sheets', info.sheets ?? 1); set('rows', info.rows ?? 0);
    set('cols', info.cols ?? 0); set('edits', info.edits ?? 0);
  };
  return panel;
}

/** Help panel: shortcuts modal + version + feedback (no dead links). */
export function buildHelp(ctx = {}) {
  const card = (title, desc, act) => h('div', { class: 'xl-help-card' },
    h('h4', {}, t(title)), h('p', {}, t(desc)),
    h('button', { class: 'ed-btn', type: 'button', dataset: { act }, style: { marginTop: '8px' } }, t('xl.help_title')));
  const panel = h('div', { class: 'xl-help-panel', hidden: true },
    h('div', { class: 'xl-help-body' },
      h('h3', { class: 'xl-help-title' }, t('xl.help_title')),
      h('div', { class: 'xl-help-list' },
        card('xl.help_shortcuts', 'xl.help_shortcuts_desc', 'help-shortcuts'),
        card('xl.help_version', 'xl.help_version_desc', 'help-version'),
        card('xl.help_feedback', 'xl.help_feedback_desc', 'help-feedback'))));
  ctx.helpPanel = panel;
  return panel;
}

/** E5 zoom panel: presets, zoom to selection, fit window, custom 10–400 input. */
export function zoomPanel(anchor, ctx = {}) {
  const input = h('input', { class: 'input', type: 'number', min: '10', max: '400', step: '1', value: String(Math.round((ctx.zoom ? ctx.zoom() : 1) * 100)) });
  const err = h('div', { class: 'xl-err' }, '');
  const preset = (val, key) => h('button', {
    class: 'ed-btn', type: 'button', dataset: { act: 'zoom-pick', val: String(val) },
    onclick: () => { closePopover(); if (ctx.onZoom) ctx.onZoom(val / 100); },
  }, t(key));
  const body = h('div', { class: 'xl-popover', style: { padding: '10px' } },
    h('div', { style: { fontWeight: 600, marginBottom: '6px' } }, t('xl.zoom_title')),
    h('div', { class: 'xl-zoom-grid' },
      preset(200, 'xl.zoom_200'), preset(100, 'xl.zoom_100'),
      preset(75, 'xl.zoom_75'), preset(50, 'xl.zoom_50'),
      preset(25, 'xl.zoom_25'),
      h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'zoom-sel' },
        onclick: () => { closePopover(); if (ctx.onZoomSel) ctx.onZoomSel(); } }, t('xl.zoom_sel'))),
    h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'zoom-fit' }, style: { marginTop: '5px', width: '100%' },
      onclick: () => { closePopover(); if (ctx.onZoomFit) ctx.onZoomFit(); } }, t('xl.zoom_fit')),
    h('div', { class: 'xl_form_inline', style: { marginTop: '8px' } },
      input,
      h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'zoom-apply' }, onclick: () => {
        const pct = Number(input.value);
        if (!Number.isFinite(pct) || pct < 10 || pct > 400) { err.textContent = t('xl.zoom_invalid'); return; }
        closePopover();
        if (ctx.onZoom) ctx.onZoom(pct / 100);
      } }, t('common.ok'))),
    err);
  return openPopover(anchor, body, { width: 210 });
}

/** Simple localized info modal used by backstage / help actions. */
export function openXlInfo(titleKey, bodyKey) {
  openModal({ title: t(titleKey), body: h('div', { class: 'xl-modal-body' }, h('p', {}, t(bodyKey))), size: 'sm',
    buttons: [{ label: t('common.close'), kind: 'ghost' }] });
}

export { qs, toast };
