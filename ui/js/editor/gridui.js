// Shared V3.8 grid UI helpers for the two grid drawers (result editor + raw editor).
// `gridkit.js` stays pure; this module owns DOM construction, popovers and modals so
// the T1/T5/T6 behaviour is implemented exactly once and reused by both editors.

import { h, clear } from '../dom.js';
import { t, getLang } from '../i18n.js';
import { call } from '../api.js';
import { openPopover, closePopover, openModal, toast } from '../layers.js';
import {
  FUNC_LIBRARY, parseCellRef, detectGoTo, visibleRowNumbers, colLetter,
  NUMFMT_PRESETS, isValidNumfmt, splitDelimited, SPLIT_DELIMITERS,
  generateSeriesValues, validateSeriesOpts, transposeBlock, extractFormulaRefs, expandRef,
  PIVOT_AGGS, buildPivot, pivotFingerprint, aggregate, extractSheetRefs,
  parseValidationRef,
} from './gridkit.js';

/** Eight filter operators shared by the value/condition panels. */
export const FILTER_OPS = ['eq', 'ne', 'gt', 'lt', 'between', 'contains', 'empty', 'notempty'];

// Static key maps: the i18n test scans literal `t('...')` calls, so no dynamic prefixes.
// They are computed per call so a language switch is always reflected.
function funcCatLabel(cat) {
  return {
    math: t('editor.func_math'), text: t('editor.func_text'),
    logic: t('editor.func_logic'), info: t('editor.func_info'),
  }[cat] || cat;
}
function gotoLabel(kind) {
  return {
    constant: t('editor.goto_constant'), formula: t('editor.goto_formula'),
    blank: t('editor.goto_blank'), error: t('editor.goto_error'),
    cf: t('editor.goto_cf'), validation: t('editor.goto_validation'),
  }[kind] || kind;
}

/**
 * Create the per-drawer filter view-state. Closing a drawer destroys this object,
 * which guarantees filters are never persisted (U28).
 */
export function makeFilterState() {
  const st = {
    filters: new Map(),
    visibleRows: [],
    visibleSet: new Set(),
    recompute(rowsData) {
      const rows = rowsData || [];
      st.visibleRows = st.filters.size
        ? visibleRowNumbers(rows, st.filters)
        : rows.map((row) => row.r);
      st.visibleSet = new Set(st.visibleRows);
      return st.visibleRows;
    },
    isVisible(r) {
      return st.filters.size === 0 || st.visibleSet.has(r);
    },
    clear() {
      st.filters.clear();
      st.visibleRows = [];
      st.visibleSet = new Set();
    },
  };
  return st;
}

/**
 * Open the two-section (by value / condition) filter popover for one column.
 * @param {number} col 1-based column index.
 * @param {HTMLElement} anchorEl Toolbar or header element to anchor to.
 * @param {{rowsData:Array, filterState:Object, onChange:Function}} ctx Drawer context.
 */
export function openFilterMenu(col, anchorEl, ctx) {
  const st = ctx.filterState;
  const existed = st.filters.has(col);
  const rule = existed ? st.filters.get(col) : {
    mode: 'values',
    values: new Set(),
    emptyIncluded: false,
    op: 'eq',
    v1: '',
    v2: '',
    search: '',
  };
  if (!existed) {
    for (const row of ctx.rowsData || []) rule.values.add(String(row.cells[col - 1] ?? ''));
  }

  let mode = rule.mode === 'cond' ? 'cond' : 'values';
  const uniq = [];
  for (const row of ctx.rowsData || []) {
    const v = String(row.cells[col - 1] ?? '');
    if (!uniq.includes(v)) uniq.push(v);
  }
  uniq.sort();

  const tabValue = h('button', { class: 'eg-filter-tab', type: 'button' }, t('editor.filter_by_value'));
  const tabCond = h('button', { class: 'eg-filter-tab', type: 'button' }, t('editor.filter_condition'));
  const tabs = h('div', { class: 'eg-filter-tabs' }, tabValue, tabCond);

  const searchIn = h('input', { class: 'input', value: rule.search || '', placeholder: t('editor.filter_search') });
  const list = h('div', { class: 'eg-filter-list' });
  const allBtn = h('button', { class: 'ed-btn', type: 'button' }, t('editor.filter_select_all'));
  const noneBtn = h('button', { class: 'ed-btn', type: 'button' }, t('editor.filter_clear'));
  const blankChk = h('input', { type: 'checkbox' });
  blankChk.checked = !!rule.emptyIncluded;
  const valuesBody = h('div', { class: 'eg-filter-body' },
    searchIn,
    h('div', { class: 'eg-filter-actions' }, allBtn, noneBtn),
    list,
    h('label', { class: 'eg-filter-blank' }, blankChk, h('span', {}, t('editor.filter_empty_included'))));

  const opSel = h('select', { class: 'select' }, FILTER_OPS.map((op) => h('option', { value: op }, op)));
  opSel.value = FILTER_OPS.includes(rule.op) ? rule.op : 'eq';
  const v1In = h('input', { class: 'input', value: rule.v1 ?? '', placeholder: t('editor.filter_value1') });
  const v2In = h('input', { class: 'input', value: rule.v2 ?? '', placeholder: t('editor.filter_value2') });
  const condBody = h('div', { class: 'eg-filter-body' },
    h('label', { class: 'eg-filter-lab' }, t('editor.filter_op')), opSel,
    h('label', { class: 'eg-filter-lab' }, t('editor.filter_value1')), v1In,
    h('label', { class: 'eg-filter-lab' }, t('editor.filter_value2')), v2In);

  function renderList() {
    clear(list);
    const q = String(searchIn.value || '').toLowerCase();
    for (const v of uniq) {
      if (q && !v.toLowerCase().includes(q)) continue;
      const cb = h('input', { type: 'checkbox' });
      cb.checked = rule.values.has(v);
      cb.addEventListener('change', () => {
        if (cb.checked) rule.values.add(v); else rule.values.delete(v);
      });
      list.appendChild(h('label', { class: 'eg-filter-val' }, cb, h('span', {}, v === '' ? t('editor.filter_blank') : v)));
    }
  }
  function syncTab() {
    tabValue.classList.toggle('is-on', mode === 'values');
    tabCond.classList.toggle('is-on', mode === 'cond');
    valuesBody.hidden = mode !== 'values';
    condBody.hidden = mode !== 'cond';
  }
  tabValue.addEventListener('click', () => { mode = 'values'; syncTab(); });
  tabCond.addEventListener('click', () => { mode = 'cond'; syncTab(); });
  searchIn.addEventListener('input', renderList);
  allBtn.addEventListener('click', () => { for (const v of uniq) rule.values.add(v); renderList(); });
  noneBtn.addEventListener('click', () => { rule.values.clear(); renderList(); });

  const okBtn = h('button', { class: 'btn btn--sm btn--primary' }, t('editor.filter_ok'));
  const clearBtn = h('button', { class: 'btn btn--sm btn--ghost' }, t('editor.filter_clear'));
  okBtn.addEventListener('click', () => {
    rule.mode = mode;
    rule.search = searchIn.value;
    rule.emptyIncluded = blankChk.checked;
    rule.op = opSel.value;
    rule.v1 = v1In.value;
    rule.v2 = v2In.value;
    st.filters.set(col, rule);
    closePopover();
    ctx.onChange();
  });
  clearBtn.addEventListener('click', () => {
    st.filters.delete(col);
    closePopover();
    ctx.onChange();
  });

  renderList();
  syncTab();
  openPopover(anchorEl, h('div', { class: 'eg-filter' }, tabs, valuesBody, condBody,
    h('div', { class: 'eg-filter-foot' }, clearBtn, okBtn)), { width: 268 });
}

/**
 * Attach a filter dropdown button to a header cell.
 * The button swallows mousedown so the column-selection handler is not triggered.
 */
export function attachFilterButton(cell, col, ctx) {
  const btn = h('button', {
    class: `eg-filter-btn ${ctx.filterState.filters.has(col) ? 'is-on' : ''}`,
    type: 'button',
    title: t('editor.filter'),
  }, '▾');
  btn.addEventListener('mousedown', (e) => e.stopPropagation());
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    openFilterMenu(col, btn, ctx);
  });
  cell.appendChild(btn);
  return btn;
}

/** Open the 34-function library popover; `onInsert` receives the function metadata. */
export function openFuncMenu(anchorEl, onInsert) {
  const search = h('input', { class: 'input', placeholder: t('editor.func_search') });
  const box = h('div', { class: 'ed-func-list' });
  function render() {
    clear(box);
    const q = String(search.value || '').trim().toUpperCase();
    for (const grp of FUNC_LIBRARY) {
      const items = grp.items.filter((it) => !q || it.name.includes(q));
      if (!items.length) continue;
      box.appendChild(h('div', { class: 'ed-func-cat' }, funcCatLabel(grp.cat)));
      for (const it of items) {
        const label = it.name === 'VLOOKUP' ? t('editor.func_vlookup') : it.name;
        const descTxt = it.desc ? (it.desc[getLang()] || it.desc.zh || '') : '';
        const tip = it.descKey === 'editor.func_vlookup_desc'
          ? `${it.sig}\n${it.ex}\n${t('editor.func_vlookup_desc')}${descTxt ? '\n' + descTxt : ''}`
          : `${it.sig}\n${it.ex}${descTxt ? '\n' + descTxt : ''}`;
        const row = h('button', {
          class: 'ed-func-item', type: 'button', title: tip,
        }, h('b', {}, label), h('span', { class: 'ed-func-sig' }, it.sig));
        row.addEventListener('click', () => { closePopover(); onInsert(it); });
        box.appendChild(row);
      }
    }
    if (!box.children.length) box.appendChild(h('div', { class: 'ed-func-empty' }, t('editor.goto_none')));
  }
  search.addEventListener('input', render);
  render();
  openPopover(anchorEl, h('div', { class: 'ed-func' }, search, box), { width: 330 });
}

/**
 * Make a name box interactive: Enter/change parse A1 or A1:C3, clamp, remember
 * up to five recent references in a datalist, and delegate the selection move.
 */
export function attachNameBox(nameBox, ctx) {
  const listId = ctx.listId || 'editor-refs';
  const dl = h('datalist', { id: listId });
  document.body.appendChild(dl);
  nameBox.removeAttribute('readonly');
  nameBox.setAttribute('list', listId);
  nameBox.setAttribute('autocomplete', 'off');
  let refs = [];
  function renderRefs() {
    clear(dl);
    for (const ref of refs) dl.appendChild(h('option', { value: ref }));
  }
  function go() {
    const raw = String(nameBox.value || '').trim();
    // V5.3 M4: defined names in the name box jump to their target range.
    const named = ctx.resolveName ? ctx.resolveName(raw) : null;
    const parsed = named || parseCellRef(raw);
    if (!parsed) {
      toast(t('editor.goto_none'), 'warn');
      ctx.onInvalid();
      return;
    }
    const clamped = ctx.clamp(parsed);
    const limited = clamped.r0 !== parsed.r0 || clamped.c0 !== parsed.c0
      || clamped.r1 !== parsed.r1 || clamped.c1 !== parsed.c1;
    if (limited) toast(t('editor.goto_clamped'), 'warn');
    refs = [raw.toUpperCase(), ...refs.filter((x) => x !== raw.toUpperCase())].slice(0, 5);
    renderRefs();
    ctx.onGoTo(clamped);
  }
  nameBox.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); go(); }
  });
  nameBox.addEventListener('change', go);
  return {
    go,
    destroy() { dl.remove(); },
  };
}

/** Open the six-condition Go To modal; `onGoTo` receives a 1-based bounding range. */
export function openGoToModal(ctx, onGoTo) {
  const kinds = ['constant', 'formula', 'blank', 'error', 'cf', 'validation'];
  const sel = h('select', { class: 'select' }, kinds.map((k) =>
    h('option', { value: k }, gotoLabel(k))));
  const body = h('div', { class: 'col' },
    h('label', { class: 'field__label' }, h('span', {}, t('editor.goto_title'))),
    sel);
  openModal({
    title: t('editor.goto_title'),
    body,
    size: 'sm',
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('editor.goto_go'), kind: 'primary', onClick: () => {
        const hit = detectGoTo(ctx.rowsData, sel.value, ctx);
        if (!hit) { toast(t('editor.goto_none'), 'warn'); return false; }
        onGoTo(hit);
        toast(t('editor.goto_found', { n: hit.count }), 'ok');
        return true;
      } },
    ],
  });
}

/** Convert a YYYY-MM-DD string (or serial) into Excel serial days for date validation. */
export function dateToSerial(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const days = (Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
      - Date.UTC(1899, 11, 30)) / 86400000;
    return Number.isFinite(days) ? days : null;
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/* ------------------------------------------------------------------ V3.9 SH1/SH2 shared menus */
// ctx contract (B4.1):
//   cmd: 'editor_*' | 'raw_*' (injected by caller; never hardcoded here)
//   nr: {r0,c0,r1,c1} (1-based inclusive), freeze: {rows,cols}
//   patchCall: async (cmd, args) => boolean (injected by caller)
//   onApplied, onNumfmtApplied, onPreview: optional callbacks
//   rid, currentRid: optional request-id validation

/** Invoke the injected patch command with optional rid validation and success callback. */
export async function applyCtx(ctx, args) {
  if (typeof ctx.rid === 'number' && typeof ctx.currentRid === 'function' && ctx.rid !== ctx.currentRid()) return false;
  const ok = await ctx.patchCall(ctx.cmd, args);
  if (ok && ctx.onApplied) ctx.onApplied();
  return ok;
}

function numfmtGroupLabel(group) {
  return {
    general: t('editor.numfmt_general'), int: t('editor.numfmt_int'),
    decimal: t('editor.numfmt_decimal'), percent: t('editor.numfmt_percent'),
    currency: t('editor.numfmt_currency'), date: t('editor.numfmt_date'),
    sci: t('editor.numfmt_sci'), custom: t('editor.numfmt_custom'),
  }[group] || group;
}

function parseBound(text, kind) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  if (kind === 'date') return dateToSerial(s);
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function anchorMenu(anchorEl, items, width = 190) {
  const menu = h('div', { class: 'ed-menu' }, items.map((it) => {
    if (it.sep) return h('div', { class: 'ed-mi--sep' });
    if (it.label) return h('div', { class: 'ed-mi ed-mi--lab' }, it.label);
    return h('button', { class: 'ed-mi', type: 'button', disabled: !!it.disabled, onclick: () => { closePopover(); it.run(); } }, it.text);
  }));
  openPopover(anchorEl, menu, { width });
}

/** T2: grouped number-format chooser (result editor only; raw drawer never renders this). */
export function openNumfmtMenu(anchorEl, ctx) {
  const nr = ctx.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
  const groups = h('div', { class: 'ed-numfmt-groups' });
  for (const grp of NUMFMT_PRESETS) {
    groups.appendChild(h('div', { class: 'ed-numfmt-cat' }, numfmtGroupLabel(grp.group)));
    for (const [fmt, example] of grp.items) {
      const btn = h('button', { class: 'ed-numfmt-item', type: 'button' },
        h('code', {}, fmt || t('editor.numfmt_general')), h('span', {}, example));
      btn.addEventListener('click', () => {
        closePopover();
        applyCtx(ctx, { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, patch: { numfmt: fmt } });
        if (ctx.onNumfmtApplied) ctx.onNumfmtApplied(fmt);
      });
      groups.appendChild(btn);
    }
  }
  const custom = h('input', { class: 'input', placeholder: t('editor.numfmt_custom') });
  const err = h('div', { class: 'field__err', hidden: true });
  const applyBtn = h('button', { class: 'btn btn--sm btn--primary' }, t('editor.numfmt_apply'));
  applyBtn.addEventListener('click', () => {
    const fmt = String(custom.value || '').trim();
    if (!isValidNumfmt(fmt)) { err.hidden = false; err.textContent = t('editor.numfmt_invalid'); return; }
    closePopover();
    applyCtx(ctx, { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, patch: { numfmt: fmt } });
    if (ctx.onNumfmtApplied) ctx.onNumfmtApplied(fmt);
  });
  const customRow = h('div', { class: 'ed-numfmt-custom' }, custom, applyBtn);
  if (ctx.enableCustom === false) customRow.hidden = true;
  const body = h('div', { class: 'ed-numfmt' }, groups, customRow, err);
  openPopover(anchorEl, body, { width: 300 });
}

/** T3 / SH1: border presets + line style + colour. */
export function openBorderMenu(anchorEl, ctx) {
  const nr = ctx.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
  let edges = 'outer';
  let lineStyle = 'solid';
  const presets = [
    ['none', 'editor.border_none'], ['outer', 'editor.border_outer'], ['all', 'editor.border_all'],
    ['top', 'editor.border_top'], ['bottom', 'editor.border_bottom'],
    ['left', 'editor.border_left'], ['right', 'editor.border_right'],
  ];
  const pBox = h('div', { class: 'ed-border-grid' });
  const pBtns = [];
  presets.forEach(([key, label], idx) => {
    const b = h('button', { class: `ed-border-preset ${idx === 1 ? 'is-on' : ''}`, type: 'button' }, t(label));
    b.addEventListener('click', () => {
      edges = key;
      pBtns.forEach((x, i) => x.classList.toggle('is-on', i === idx));
    });
    pBtns.push(b); pBox.appendChild(b);
  });
  const lines = [['solid', 'editor.border_solid'], ['dashed', 'editor.border_dashed'], ['dotted', 'editor.border_dotted']];
  const lBox = h('div', { class: 'ed-border-lines' });
  const lBtns = [];
  lines.forEach(([key, label], idx) => {
    const b = h('button', { class: `ed-border-line ${idx === 0 ? 'is-on' : ''}`, type: 'button' }, t(label));
    b.addEventListener('click', () => {
      lineStyle = key;
      lBtns.forEach((x, i) => x.classList.toggle('is-on', i === idx));
    });
    lBtns.push(b); lBox.appendChild(b);
  });
  const color = h('input', { type: 'color', class: 'ed-color', value: '#334155', title: t('editor.border_color') });
  const applyBtn = h('button', { class: 'btn btn--sm btn--primary' }, t('editor.filter_ok'));
  applyBtn.addEventListener('click', () => {
    closePopover();
    applyCtx(ctx, { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, edges, color: color.value, style: lineStyle });
  });
  const body = h('div', { class: 'ed-border' },
    h('div', { class: 'ed-border-lab' }, t('editor.border_preset')), pBox,
    h('div', { class: 'ed-border-lab' }, t('editor.border_line')), lBox,
    h('div', { class: 'ed-border-color' }, h('span', {}, t('editor.border_color')), color),
    applyBtn);
  openPopover(anchorEl, body, { width: 272 });
}

/** T4 / SH1: add / clear validation rules on the current selection. */
export function openValidationMenu(anchorEl, ctx) {
  const nr = ctx.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
  const kindSel = h('select', { class: 'select' },
    [['list', 'editor.valid_list'], ['number', 'editor.valid_number'], ['date', 'editor.valid_date']]
      .map(([v, k]) => h('option', { value: v }, t(k))));
  const itemsIn = h('input', { class: 'input', placeholder: t('editor.valid_source') });
  const minIn = h('input', { class: 'input', placeholder: t('editor.valid_min') });
  const maxIn = h('input', { class: 'input', placeholder: t('editor.valid_max') });
  const blankChk = h('input', { type: 'checkbox' });
  const msgIn = h('input', { class: 'input', value: t('editor.valid_default_msg') });
  const err = h('div', { class: 'field__err', hidden: true });
  const itemsRow = h('label', { class: 'ed-valid-row' }, h('span', {}, t('editor.valid_source')), itemsIn);
  const rangeRow = h('div', { class: 'ed-valid-range' },
    h('label', { class: 'ed-valid-row' }, h('span', {}, t('editor.valid_min')), minIn),
    h('label', { class: 'ed-valid-row' }, h('span', {}, t('editor.valid_max')), maxIn));
  function syncKind() {
    itemsRow.hidden = kindSel.value !== 'list';
    rangeRow.hidden = kindSel.value === 'list';
  }
  kindSel.addEventListener('change', syncKind);
  syncKind();
  const addBtn = h('button', { class: 'btn btn--sm btn--primary' }, t('editor.valid_add'));
  addBtn.addEventListener('click', () => {
    const kind = kindSel.value;
    let items = [], min = null, max = null;
    let source = null;
    if (kind === 'list') {
      const raw = String(itemsIn.value || '').trim();
      const isRef = raw.includes(',') || raw.includes('，') ? null : parseValidationRef(raw);
      if (isRef) { source = raw; items = [raw]; }
      else {
        items = raw.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
      }
      if (!items.length) { err.hidden = false; err.textContent = t('editor.valid_source'); return; }
    } else {
      min = parseBound(minIn.value, kind);
      max = parseBound(maxIn.value, kind);
      if ((minIn.value && min === null) || (maxIn.value && max === null)) {
        err.hidden = false; err.textContent = t('editor.valid_error'); return;
      }
      if (min !== null && max !== null && min > max) {
        err.hidden = false; err.textContent = t('editor.valid_error'); return;
      }
    }
    closePopover();
    applyCtx(ctx, {
      r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1,
      kind, items, min, max, allow_blank: blankChk.checked, message: msgIn.value, source,
    });
  });
  const clearBtn = h('button', { class: 'btn btn--sm btn--ghost' }, t('editor.valid_clear'));
  clearBtn.addEventListener('click', () => {
    closePopover();
    applyCtx({ ...ctx, cmd: ctx.cmdClear || ctx.cmd }, { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1 });
  });
  const body = h('div', { class: 'ed-valid' },
    h('label', { class: 'ed-valid-row' }, h('span', {}, t('editor.valid')), kindSel),
    itemsRow, rangeRow,
    h('label', { class: 'ed-valid-check' }, blankChk, h('span', {}, t('editor.valid_allow_blank'))),
    h('label', { class: 'ed-valid-row' }, h('span', {}, t('editor.valid_message')), msgIn),
    err,
    h('div', { class: 'eg-filter-foot' }, clearBtn, addBtn));
  openPopover(anchorEl, body, { width: 286 });
}

function parseFreezeCount(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  if (s === '' || !/^\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isInteger(n) || n < 0 || n > 50) return null;
  return n;
}

/** T3.6 / SH1: freeze first row/column, custom counts, or unfreeze. */
export function openFreezeMenu(anchorEl, ctx) {
  const cur = ctx.freeze || { rows: 0, cols: 0 };
  anchorMenu(anchorEl, [
    { text: t('editor.freeze_row1'), run: () => { applyCtx(ctx, { rows: 1, cols: cur.cols || 0 }); } },
    { text: t('editor.freeze_col1'), run: () => { applyCtx(ctx, { rows: cur.rows || 0, cols: 1 }); } },
    { text: t('editor.freeze_custom'), run: () => openFreezeModal(ctx) },
    { sep: true },
    { text: t('editor.unfreeze'), disabled: (cur.rows || 0) === 0 && (cur.cols || 0) === 0, run: () => { applyCtx(ctx, { rows: 0, cols: 0 }); } },
  ], 216);
}

function openFreezeModal(ctx) {
  const cur = ctx.freeze || { rows: 0, cols: 0 };
  const rowIn = h('input', { class: 'input num', type: 'number', min: '0', max: '50', step: '1', value: String(cur.rows || 1) });
  const colIn = h('input', { class: 'input num', type: 'number', min: '0', max: '50', step: '1', value: String(cur.cols || 1) });
  const err = h('div', { class: 'field__err', hidden: true });
  const body = h('div', { class: 'col' },
    h('div', { class: 'calgo-grid' },
      h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('editor.freeze_rows_n'))), h('div', { class: 'field__box' }, rowIn)),
      h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('editor.freeze_cols_m'))), h('div', { class: 'field__box' }, colIn))),
    err);
  openModal({
    title: t('editor.freeze_custom_title'), body, size: 'sm',
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('common.ok'), kind: 'primary', onClick: async () => {
        const r = parseFreezeCount(rowIn.value);
        const c = parseFreezeCount(colIn.value);
        if (r === null || c === null) { err.hidden = false; err.textContent = t('editor.freeze_err'); return false; }
        await applyCtx(ctx, { rows: r, cols: c });
        return true;
      } },
    ],
  });
}

/** SH2: delimiter-based text-to-columns with live preview + all-as-text toggle. */
export function openSplitMenu(anchorEl, ctx) {
  const nr = ctx.nr || { r0: 1, c0: 1, r1: 1, c1: 1 };
  const kindSel = h('select', { class: 'select' },
    [['comma', 'editor.split_comma'], ['tab', 'editor.split_tab'], ['semicolon', 'editor.split_semicolon'],
      ['space', 'editor.split_space'], ['custom', 'editor.split_custom']]
      .map(([v, k]) => h('option', { value: v }, t(k))));
  const customIn = h('input', { class: 'input', maxlength: '2', placeholder: t('editor.split_invalid_delim') });
  const customRow = h('label', { class: 'ed-split-row' }, h('span', {}, t('editor.split_delimiter')), customIn);
  customRow.hidden = true;
  const mergeChk = h('input', { type: 'checkbox', checked: true });
  const textChk = h('input', { type: 'checkbox' });
  const preview = h('div', { class: 'ed-split-preview' });
  const err = h('div', { class: 'field__err', hidden: true });
  let lastResult = null;

  function compute() {
    const kind = kindSel.value;
    const delimiter = customIn.value;
    const mergeAdjacent = mergeChk.checked;
    const asText = textChk.checked;
    const block = [];
    const previewRows = [];
    for (let r = nr.r0; r <= nr.r1; r++) {
      const row = (ctx.rowsData || [])[r - 1];
      const text = row && row.cells ? (row.cells[nr.c0 - 1] ?? '') : '';
      const res = splitDelimited(text, { kind, delimiter, mergeAdjacent, asText });
      if (res.error) {
        lastResult = { error: res.error, block: [], cols: 0, asText };
        return lastResult;
      }
      block.push(res.rows[0] || []);
      if (previewRows.length < 8) previewRows.push(res.rows[0] || []);
    }
    const cols = block.reduce((m, row) => Math.max(m, row.length), 0);
    lastResult = { block, cols, asText, error: null };
    if (ctx.onPreview) ctx.onPreview(lastResult);
    return lastResult;
  }
  function renderPreview() {
    clear(preview);
    const res = compute();
    if (res.error) {
      err.hidden = false; err.textContent = t('editor.split_invalid_delim');
      return;
    }
    const maxCols = Math.max(1, Math.min(res.cols, 12));
    const tbl = h('table', { class: 'ed-split-table' });
    const head = h('tr', {}, Array.from({ length: maxCols }, (_, i) => h('th', {}, colLetter(nr.c0 + i))));
    tbl.appendChild(head);
    for (const row of res.block.slice(0, 8)) {
      const cells = Array.from({ length: maxCols }, (_, i) => h('td', {}, row[i] ?? ''));
      tbl.appendChild(h('tr', {}, cells));
    }
    preview.appendChild(tbl);
    if (nr.c0 + res.cols - 1 > (ctx.colsCount || 0)) {
      err.hidden = false; err.textContent = t('editor.split_no_cols');
    } else {
      err.hidden = true;
    }
  }
  kindSel.addEventListener('change', () => {
    customRow.hidden = kindSel.value !== 'custom';
    renderPreview();
  });
  customIn.addEventListener('input', renderPreview);
  mergeChk.addEventListener('change', renderPreview);
  textChk.addEventListener('change', renderPreview);

  const okBtn = h('button', { class: 'btn btn--sm btn--primary' }, t('editor.filter_ok'));
  okBtn.addEventListener('click', () => {
    const res = compute();
    if (res.error) { err.hidden = false; err.textContent = t('editor.split_invalid_delim'); return; }
    if (!res.cols) { toast(t('editor.split_no_cols'), 'warn'); return; }
    if (nr.c0 + res.cols - 1 > (ctx.colsCount || 0)) {
      err.hidden = false; err.textContent = t('editor.split_no_cols');
      toast(t('editor.split_no_cols'), 'warn');
      return; // whole batch refused: nothing is written
    }
    closePopover();
    ctx.onApply(res.block, res.asText);
  });
  const cancelBtn = h('button', { class: 'btn btn--sm btn--ghost' }, t('common.cancel'));
  cancelBtn.addEventListener('click', () => closePopover());

  const body = h('div', { class: 'ed-split' },
    h('label', { class: 'ed-split-row' }, h('span', {}, t('editor.split_delimiter')), kindSel),
    customRow,
    h('label', { class: 'ed-split-check' }, mergeChk, h('span', {}, t('editor.split_merge'))),
    h('label', { class: 'ed-split-check' }, textChk, h('span', {}, t('editor.split_as_text'))),
    h('div', { class: 'ed-split-lab' }, t('editor.split_preview')),
    preview, err,
    h('div', { class: 'eg-filter-foot' }, cancelBtn, okBtn));
  renderPreview();
  openPopover(anchorEl, body, { width: 340 });
}

/* ================= V4.1 R3/R6 — Excel-style shared Ribbon, status bar & series fill ================= */

const ACT_LABELS = {
  paste: 'editor.paste', cut: 'editor.cut', copy: 'editor.copy', painter: 'editor.painter',
  paste_values: 'editor.paste_values', bold: 'editor.bold', italic: 'editor.italic',
  color: 'editor.text_color', fillcolor: 'editor.fill_color', style: 'editor.style',
  align: 'editor.align_left', merge: 'editor.merge', numfmt: 'editor.numfmt',
  cf: 'editor.cf', border: 'editor.border', valid: 'editor.valid',
  insert_row: 'editor.insert_row', delete_row: 'editor.delete_row',
  insert_col: 'editor.insert_col', delete_col: 'editor.delete_col',
  autosum: 'editor.autosum', fill_down: 'editor.fill_down', fill_right: 'editor.fill_right',
  sort_asc: 'editor.sort_asc', sort_desc: 'editor.sort_desc', freeze: 'editor.freeze',
  split: 'editor.split', find: 'editor.find', func: 'editor.func', goto: 'editor.goto',
  series: 'editor.fill_series', filter: 'editor.filter',
  grid: 'editor.grid_lines', zoom_in: 'editor.zoom_in', zoom_out: 'editor.zoom_out',
  print_preview: 'editor.print_preview', freeze_quick: 'editor.freeze_quick',
  style_gallery: 'editor.style_gallery', transpose: 'editor.transpose',
  trace_precedents: 'editor.trace_precedents', trace_clear: 'editor.trace_clear',
  shortcuts: 'editor.shortcuts',
  export_workbook: '导出整个工作簿 XLSX', comment: '插入批注', link: '插入超链接', sort_multi: '多关键字排序',
  name_manager: '名称管理器', copy_visible_rows: '复制可见行', auto_fit: '自动调整行高列宽', dimensions_reset: '重置行高列宽',
};

/** 7 Ribbon tabs; each tab has >=1 group and >=2 usable controls in both drawer modes. */
export const RIBBON_TABS = [
  { id: 'home', labelKey: 'editor.ribbon_home', groups: [
    { labelKey: 'editor.group_clipboard', controls: [
      { act: 'paste' }, { act: 'cut' }, { act: 'copy' }, { act: 'transpose' }, { act: 'painter', editorOnly: true }, { act: 'paste_values', editorOnly: true },
    ] },
    { labelKey: 'editor.group_font', controls: [
      { act: 'bold', editorOnly: true }, { act: 'italic', editorOnly: true },
      { act: 'color', editorOnly: true }, { act: 'fillcolor', editorOnly: true }, { act: 'style', rawOnly: true },
    ] },
    { labelKey: 'editor.group_alignment', controls: [
      { act: 'align', editorOnly: true }, { act: 'merge', editorOnly: true }, { act: 'style', rawOnly: true },
    ] },
    { labelKey: 'editor.group_number', controls: [{ act: 'numfmt', editorOnly: true }], rawNote: 'editor.raw_text' },
    { labelKey: 'editor.group_styles', controls: [
      { act: 'cf' }, { act: 'style_gallery' },
      { act: 'border' }, { act: 'valid' }, { act: 'style', rawOnly: true },
    ] },
    { labelKey: 'editor.group_cells', controls: [
      { act: 'insert_row' }, { act: 'delete_row' }, { act: 'insert_col' }, { act: 'delete_col' }, { act: 'freeze_quick' },
    ] },
    { labelKey: 'editor.group_editing', controls: [
      { act: 'autosum', editorOnly: true }, { act: 'fill_down', editorOnly: true }, { act: 'fill_right', editorOnly: true },
      { act: 'sort_asc' }, { act: 'sort_desc' }, { act: 'freeze' }, { act: 'split' }, { act: 'find' },
      { act: 'series' }, { act: 'func' }, { act: 'goto' },
    ] },
  ] },
  { id: 'insert', labelKey: 'editor.ribbon_insert', groups: [
    { labelKey: 'editor.group_functions', controls: [{ act: 'func' }, { act: 'comment', editorOnly: true }, { act: 'link', editorOnly: true }] },
    { labelKey: 'editor.group_tables', controls: [{ act: 'insert_row' }, { act: 'insert_col' }, { act: 'insert_chart', editorOnly: true }] },
  ] },
  { id: 'page', labelKey: 'editor.ribbon_page', groups: [
    { labelKey: 'editor.group_page_setup', controls: [{ act: 'freeze' }, { act: 'split' }, { act: 'print_preview' }, { act: 'export_workbook', editorOnly: true }] },
    { labelKey: 'editor.group_window', controls: [{ act: 'grid' }, { act: 'zoom_in' }] },
  ] },
  { id: 'formulas', labelKey: 'editor.ribbon_formula', groups: [
    { labelKey: 'editor.group_functions', controls: [{ act: 'func' }, { act: 'autosum', editorOnly: true }, { act: 'series', rawOnly: true }] },
    { labelKey: 'editor.group_defined', controls: [{ act: 'goto' }, { act: 'find' }, { act: 'trace_precedents' }, { act: 'trace_clear' }, { act: 'name_manager', editorOnly: true }] },
  ] },
  { id: 'data', labelKey: 'editor.ribbon_data', groups: [
    { labelKey: 'editor.group_sort_filter', controls: [{ act: 'filter', editorOnly: true }, { act: 'copy_visible_rows', editorOnly: true }, { act: 'sort_asc' }, { act: 'sort_desc' }, { act: 'sort_multi', editorOnly: true }] },
    { labelKey: 'editor.group_data_tools', controls: [{ act: 'split' }, { act: 'valid' }, { act: 'series' }] },
  ] },
  { id: 'review', labelKey: 'editor.ribbon_review', groups: [
    { labelKey: 'editor.group_validate', controls: [{ act: 'valid' }] },
    { labelKey: 'editor.group_notes', controls: [{ act: 'comment', editorOnly: true }, { act: 'link', editorOnly: true }, { act: 'find' }, { act: 'goto' }] },
  ] },
  { id: 'view', labelKey: 'editor.ribbon_view', groups: [
    { labelKey: 'editor.group_window', controls: [{ act: 'freeze' }, { act: 'freeze_quick' }, { act: 'split' }, { act: 'auto_fit', editorOnly: true }, { act: 'dimensions_reset', editorOnly: true }] },
    { labelKey: 'editor.group_display', controls: [{ act: 'grid' }, { act: 'zoom_in' }, { act: 'zoom_out' }, { act: 'shortcuts' }] },
  ] },
];

let activeRibbonTab = 'home';
export function getActiveRibbonTab() { return activeRibbonTab; }
export function filterRibbonControls(controls, mode) {
  return (controls || []).filter((c) => !(c.editorOnly && mode === 'raw') && !(c.rawOnly && mode === 'editor'));
}
/** Switch visible group panel; scoped to the drawer's `.v41-ribbon-wrap`. */
export function switchRibbonTab(tabId, root = document) {
  const wrap = root.querySelector ? (root.querySelector('.v41-ribbon-wrap') || root) : root;
  activeRibbonTab = tabId;
  if (wrap && wrap.querySelectorAll) {
    wrap.querySelectorAll('.editor-ribbon-tab').forEach((b) => b.classList.toggle('is-active', b.dataset.ribbonTab === tabId));
    wrap.querySelectorAll('.v41-ribbon-group').forEach((g) => { g.hidden = g.dataset.ribbonTab !== tabId; });
  }
}
/**
 * Build QAT + 7 tabs + grouped Ribbon for one drawer.
 * `ctx.controls[act]` supplies the original DOM element (preserves id/data-act/onclick);
 * `ctx.handlers[act]` supplies a callback for synthesized extra buttons on other tabs.
 */
export function buildRibbon(ctx = {}) {
  const mode = ctx.mode === 'raw' ? 'raw' : 'editor';
  const wrap = h('div', { class: 'v41-ribbon-wrap' });
  const qat = h('div', { class: 'v41-qat' },
    h('span', { class: 'v41-qat__title' }, t(mode === 'raw' ? 'editor.sheet_raw' : 'editor.sheet_results')),
    ...(ctx.qat || []));
  const tabs = h('div', { class: 'editor-ribbon-tabs', role: 'tablist' });
  const ribbon = h('div', { class: 'editor-ribbon' });
  const placed = new Set();
  const makeControl = (c) => {
    const orig = ctx.controls && ctx.controls[c.act];
    if (orig && !placed.has(orig)) { placed.add(orig); return orig; }
    return h('button', {
      class: 'ed-btn', type: 'button', dataset: { act: c.act },
      title: t(ACT_LABELS[c.act] || c.act),
      onclick: () => { if (ctx.handlers && ctx.handlers[c.act]) ctx.handlers[c.act](); },
    }, t(ACT_LABELS[c.act] || c.act));
  };
  for (const tab of RIBBON_TABS) {
    const btn = h('button', { class: 'editor-ribbon-tab', type: 'button', role: 'tab', dataset: { ribbonTab: tab.id } }, t(tab.labelKey));
    btn.addEventListener('click', () => switchRibbonTab(tab.id, wrap));
    tabs.appendChild(btn);
    for (const g of tab.groups) {
      const list = filterRibbonControls(g.controls, mode);
      const body = h('div', { class: 'v41-ribbon-group__body' });
      if (list.length) for (const c of list) body.appendChild(makeControl(c));
      else if (g.rawNote) body.appendChild(h('span', { class: 'v41-ribbon-note small dim' }, t(g.rawNote)));
      ribbon.appendChild(h('div', {
        class: 'v41-ribbon-group',
        dataset: { ribbonTab: tab.id, group: g.labelKey },
      }, body, h('div', { class: 'v41-ribbon-group__label' }, t(g.labelKey))));
    }
  }
  wrap.append(qat, tabs, ribbon);
  switchRibbonTab('home', wrap);
  return wrap;
}

/** Shared selection summary: only visible rows, numeric cells (same rule as V3.9 editor). */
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
export function buildStatusBar(ctx = {}) {
  const summaryEl = h('span', { class: 'v41-status-summary small dim' }, '—');
  const zoom = h('input', { class: 'v41-zoom', type: 'range', min: '50', max: '200', step: '10', value: '100', title: t('editor.status_zoom') });
  const zoomVal = h('span', { class: 'mono small dim v41-zoom-val' }, '100%');
  zoom.addEventListener('input', () => {
    const z = Number(zoom.value) / 100;
    zoomVal.textContent = zoom.value + '%';
    if (ctx.onZoom) ctx.onZoom(z);
  });
  const bar = h('div', { class: 'editor-statusbar' },
    ctx.left || h('span', { class: 'edited-badge' }),
    h('span', { class: 'grow' }),
    summaryEl,
    h('span', { class: 'v41-status-sep' }),
    h('span', { class: 'small dim' }, t('editor.status_zoom')), zoom, zoomVal,
    ...(ctx.right || []));
  ctx.renderSummary = (s) => { summaryEl.textContent = formatSelectionSummary(s); };
  ctx.syncZoom = (z) => { const p = Math.round(z * 100); zoom.value = String(p); zoomVal.textContent = p + '%'; };
  return bar;
}
export function buildSheetTabBar(ctx = {}) {
  const names = Array.isArray(ctx.names) && ctx.names.length ? ctx.names : [t(ctx.mode === 'raw' ? 'editor.sheet_raw' : 'editor.sheet_results')];
  const active = Number(ctx.active) || 0;
  const wrap = h('div', { class: 'editor-sheettabbar v51-sheettabbar' });
  names.forEach((nm, i) => {
    const tab = h('button', {
      class: `v41-sheettab v51-sheettab ${i === active ? 'is-active' : ''}`,
      type: 'button', dataset: { act: 'sheet-tab', sheet: String(i) }, title: nm,
      onclick: () => { if (ctx.onSwitch) ctx.onSwitch(i); },
      ondblclick: () => { if (ctx.onRename) ctx.onRename(i, nm); },
      oncontextmenu: (e) => {
        e.preventDefault();
        openPopover(tab, h('div', { class: 'ed-valid-list' },
          h('button', { class: 'ed-mi', type: 'button', onclick: () => { closePopover(); if (ctx.onRename) ctx.onRename(i, nm); } }, t('editor.sheet_rename')),
          h('button', { class: 'ed-mi', type: 'button', onclick: () => { closePopover(); if (ctx.onCopy) ctx.onCopy(i); } }, t('editor.sheet_dup')),
          h('button', { class: 'ed-mi', type: 'button', onclick: () => { closePopover(); if (ctx.onMove) ctx.onMove(i, -1); } }, '◀ ' + t('editor.sheet_left')),
          h('button', { class: 'ed-mi', type: 'button', onclick: () => { closePopover(); if (ctx.onMove) ctx.onMove(i, 1); } }, t('editor.sheet_right') + ' ▶'),
          h('button', { class: 'ed-mi', type: 'button', onclick: () => { closePopover(); if (ctx.onRemove) ctx.onRemove(i); } }, t('editor.sheet_remove'))), { width: 190 });
      },
    }, h('span', { class: 'v51-sheettab__name' }, nm));
    if (i === active && ctx.onRemove && names.length > 1) {
      tab.appendChild(h('span', {
        class: 'v51-sheettab__close', title: t('editor.sheet_remove'),
        onclick: (e) => { e.stopPropagation(); ctx.onRemove(i); },
      }, '×'));
    }
    wrap.appendChild(tab);
  });
  if (ctx.onAdd) {
    wrap.appendChild(h('button', {
      class: 'v51-sheettab__add', type: 'button', title: t('editor.sheet_add'),
      dataset: { act: 'sheet-add' }, onclick: () => ctx.onAdd(),
    }, '+'));
  }
  wrap.appendChild(h('span', { class: 'grow' }));
  if (ctx.onPivot) {
    if (ctx.pivotActive) {
      if (ctx.pivotStale) wrap.appendChild(h('span', { class: 'v51-pivot-stale', dataset: { act: 'pivot-stale' } }, t('editor.pivot_stale')));
      wrap.appendChild(h('button', { class: 'v51-sheettab__tool', type: 'button', dataset: { act: 'pivot-refresh' }, onclick: () => ctx.onPivot('refresh') }, t('editor.pivot_refresh')));
      wrap.appendChild(h('button', { class: 'v51-sheettab__tool', type: 'button', dataset: { act: 'pivot-clear' }, onclick: () => ctx.onPivot('clear') }, t('editor.pivot_clear')));
    }
    wrap.appendChild(h('button', { class: 'v51-sheettab__tool', type: 'button', dataset: { act: 'pivot-create' }, onclick: () => ctx.onPivot('create') }, t('editor.pivot_create')));
  }
  return wrap;
}

/** V5.1 M6: rename-sheet modal (calls ctx.onRename(idx, newName)). */
export function openSheetRenameModal(ctx) {
  const inp = h('input', { class: 'input', value: ctx.name || '', maxlength: '48', spellcheck: 'false' });
  openModal({
    title: t('editor.sheet_rename'),
    body: h('label', { class: 'field' }, h('span', { class: 'field__label' }, t('editor.sheet_name')), inp),
    size: 'sm',
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('common.ok'), kind: 'primary', id: 'v51-rename-ok', onClick: () => {
        const v = inp.value.trim();
        if (!v) { toast(t('editor.sheet_name_empty'), 'warn'); return false; }
        if (ctx.onRename) ctx.onRename(ctx.idx, v);
      } },
    ],
  });
}

/** V5.1 M6: pivot configuration modal (source range + row/col/value/filter fields). */
export function openPivotModal(ctx = {}) {
  const cols = ctx.cols || [];
  const rowsData = ctx.rowsData || [];
  const fieldOpts = (sel = [], includeBlank = true) => [
    ...(includeBlank ? [h('option', { value: '' }, '—')] : []),
    ...cols.map((c, i) => h('option', { value: String(i + 1), selected: sel.includes(i + 1) ? 'selected' : null }, c || colLetter(i + 1))),
  ];
  const r0 = h('input', { class: 'input', type: 'number', min: '1', value: '1', style: { width: '70px' } });
  const r1 = h('input', { class: 'input', type: 'number', min: '1', value: String(Math.max(1, rowsData.length)), style: { width: '70px' } });
  const c0 = h('input', { class: 'input', type: 'number', min: '1', value: '1', style: { width: '70px' } });
  const c1 = h('input', { class: 'input', type: 'number', min: '1', value: String(Math.max(1, cols.length)), style: { width: '70px' } });
  const rowF = h('select', { class: 'draw-sel', multiple: 'multiple', size: '4', dataset: { act: 'pivot-rows' } }, fieldOpts());
  const colF = h('select', { class: 'draw-sel', multiple: 'multiple', size: '4', dataset: { act: 'pivot-cols' } }, fieldOpts());
  const aggLabel = (a) => (a === 'SUM' ? t('editor.pivot_agg_sum') : a === 'COUNT' ? t('editor.pivot_agg_count') : a === 'AVERAGE' ? t('editor.pivot_agg_avg') : a === 'MIN' ? t('editor.pivot_agg_min') : t('editor.pivot_agg_max'));
  const aggOpts = () => PIVOT_AGGS.map((a) => h('option', { value: a }, aggLabel(a)));
  const valF = h('select', { class: 'draw-sel', dataset: { act: 'pivot-values' } }, fieldOpts([], false));
  const aggF = h('select', { class: 'draw-sel', dataset: { act: 'pivot-agg' } }, aggOpts());
  // V5.4 M5: optional second value field → multi-value pivot (`valueFields: [{field, agg}, ...]`).
  const valF2 = h('select', { class: 'draw-sel', dataset: { act: 'pivot-values2' } }, fieldOpts([], true));
  const aggF2 = h('select', { class: 'draw-sel', dataset: { act: 'pivot-agg2' } }, aggOpts());
  const filterF = h('select', { class: 'draw-sel', dataset: { act: 'pivot-filter-field' } }, fieldOpts());
  const filterOp = h('select', { class: 'draw-sel', dataset: { act: 'pivot-filter-op' } }, FILTER_OPS.map((o) => h('option', { value: o }, o)));
  const filterVal = h('input', { class: 'input', dataset: { act: 'pivot-filter-value' } });
  const selected = (el) => Array.from(el.selectedOptions).map((o) => Number(o.value)).filter((n) => n > 0);
  openModal({
    title: t('editor.pivot_title'),
    body: h('div', { class: 'v51-pivot-config' },
      h('div', { class: 'v51-pivot-src' }, t('editor.sheet_source'),
        ' R', r0, ':', r1, ' C', c0, ':', c1),
      h('div', { class: 'v51-pivot-grid' },
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, t('editor.pivot_rows')), rowF),
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, t('editor.pivot_cols')), colF),
        h('div', { class: 'field' }, h('span', { class: 'field__label' }, t('editor.pivot_values')),
          h('div', { class: 'row', style: { gap: '6px' } }, valF, aggF)),
        h('div', { class: 'field' }, h('span', { class: 'field__label' }, '值字段 2（可选，多值透视）'),
          h('div', { class: 'row', style: { gap: '6px' } }, valF2, aggF2)),
        h('div', { class: 'field' }, h('span', { class: 'field__label' }, t('editor.pivot_filters')),
          h('div', { class: 'row', style: { gap: '6px' } }, filterF, filterOp, filterVal)))),
    size: 'lg',
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('editor.pivot_create'), kind: 'primary', id: 'v51-pivot-ok', onClick: () => {
        const vf = Number(valF.value);
        if (!vf) { toast(t('editor.pivot_no_source'), 'warn'); return false; }
        const valueFields = [{ field: vf, agg: aggF.value }];
        const vf2 = Number(valF2.value);
        if (vf2) valueFields.push({ field: vf2, agg: aggF2.value });
        const filters = [];
        const ff = Number(filterF.value);
        if (ff) filters.push({ field: ff, op: filterOp.value, value: filterVal.value });
        const spec = {
          source: { r0: Number(r0.value) || 1, r1: Number(r1.value) || rowsData.length,
                    c0: Number(c0.value) || 1, c1: Number(c1.value) || cols.length },
          rowFields: selected(rowF), colFields: selected(colF),
          valueFields, filters,
        };
        if (ctx.onCreate) ctx.onCreate(spec);
      } },
    ],
  });
}

/** V5.1 M6: render a read-only pivot result as `.eg-cell.is-pivot` cells. */
export function renderPivotView(container, result, spec) {
  clear(container);
  if (!result || !result.ok) {
    container.appendChild(h('div', { class: 'v51-pivot-empty' }, t(result?.error || 'editor.pivot_no_source')));
    return container;
  }
  const table = h('div', { class: 'v51-pivot-table' });
  const head = h('div', { class: 'v51-pivot-row is-head' },
    result.cols.map((c) => h('div', { class: 'eg-cell is-pivot is-head', title: String(c) }, h('span', { class: 'eg-txt' }, String(c)))));
  table.appendChild(head);
  for (const row of result.rows) {
    table.appendChild(h('div', { class: `v51-pivot-row ${row.pivotTotal ? 'is-total' : ''}` },
      result.cols.map((_, i) => {
        const txt = String(row.cells[i] ?? '');
        return h('div', { class: 'eg-cell is-pivot' + (row.pivotTotal ? ' is-total' : ''), title: txt }, h('span', { class: 'eg-txt' }, txt));
      })));
  }
  container.appendChild(table);
  return container;
}

/** V4.1 R6: series fill modal (direction / type / start / step / stop / preview). */
export function openFillMenu(anchorEl, ctx = {}) {
  const direction = h('select', { class: 'draw-sel' },
    h('option', { value: 'row' }, t('editor.fill_row')), h('option', { value: 'col' }, t('editor.fill_col')));
  const kind = h('select', { class: 'draw-sel' },
    h('option', { value: 'linear' }, t('editor.fill_linear')),
    h('option', { value: 'geometric' }, t('editor.fill_geometric')),
    h('option', { value: 'date' }, t('editor.fill_date')),
    h('option', { value: 'weekday' }, t('editor.fill_weekday')));
  const start = h('input', { class: 'draw-num', value: ctx.startValue || '', style: { width: '120px' } });
  const step = h('input', { class: 'draw-num', type: 'number', value: '1', step: 'any', style: { width: '90px' } });
  const stop = h('input', { class: 'draw-num', type: 'number', value: '', step: 'any', style: { width: '90px' } });
  const err = h('div', { class: 'v41-fill-err small' }, '');
  const preview = h('div', { class: 'v41-fill-preview mono small dim' }, '');
  const opts = () => ({ direction: direction.value, type: kind.value, start: start.value, step: step.value, stop: stop.value });
  const repaint = () => {
    const e = validateSeriesOpts(opts());
    err.textContent = e ? t(e) : '';
    const vals = e ? [] : generateSeriesValues(opts());
    preview.textContent = vals.length ? vals.slice(0, 5).join('  ·  ') : '—';
    return vals;
  };
  for (const el of [direction, kind, start, step, stop]) el.addEventListener('input', repaint);
  const body = h('div', { class: 'v41-fill-form' },
    h('div', { class: 'v41-fill-row' }, h('span', { class: 'small dim' }, t('editor.fill_direction')), direction,
      h('span', { class: 'small dim' }, t('editor.fill_type')), kind),
    h('div', { class: 'v41-fill-row' }, h('span', { class: 'small dim' }, t('editor.fill_start')), start,
      h('span', { class: 'small dim' }, t('editor.fill_step')), step,
      h('span', { class: 'small dim' }, t('editor.fill_stop')), stop),
    err,
    h('div', { class: 'small dim' }, t('editor.fill_preview')), preview);
  openModal({
    title: t('editor.fill_title'),
    body,
    buttons: [
      { label: t('editor.fill_cancel'), kind: 'ghost' },
      { label: t('editor.fill_ok'), kind: 'primary', onClick: async (close) => {
        const vals = repaint();
        if (!vals.length || err.textContent) return false;
        if (ctx.onFill) await ctx.onFill(vals, direction.value);
        close();
      } },
    ],
  });
  repaint();
}

/* ================= V4.2 Excel-side shared panels: find-all, CF manager, print preview ================= */

/** V4: find-all results panel (visible rows only), reuses editor_find / raw_find (zero new commands). */
export async function openFindAllPanel(anchorEl, ctx = {}) {
  const query = String(ctx.query || '').trim();
  if (!query) { toast(t('editor.find_all_empty'), 'warn'); return null; }
  const cmd = ctx.cmd || 'editor_find';
  let hits = [];
  const args = { query, match_case: !!ctx.matchCase };
  if (cmd === 'editor_find_adv') {
    args.mode = ctx.mode || 'text';
    args.include_formulas = !!ctx.includeFormulas;
  }
  try { hits = await call(cmd, args) || []; }
  catch (e) { toast((e && e.message) || String(e), 'err'); return null; }
  const vis = ctx.visibleRows;
  const isVisible = typeof vis === 'function' ? vis
    : Array.isArray(vis) ? (r) => vis.includes(r)
    : (vis && typeof vis.isVisible === 'function') ? (r) => vis.isVisible(r)
    : () => true;
  const rows = Array.isArray(hits) ? hits.filter(([r]) => isVisible(r)) : [];
  if (ctx.onResults) ctx.onResults({ total: hits.length, visible: rows.length, rows });
  if (!rows.length) { toast(t('editor.find_all_empty'), 'warn'); return null; }

  const host = ctx.host || (anchorEl && anchorEl.parentElement) || document.body;
  const prev = host.querySelector('.v42-findall-panel');
  if (prev) prev.remove();
  const head = h('div', { class: 'v42-findall-head' },
    h('span', { class: 'small dim' }, `${t('editor.find_all_hits', { n: hits.length })} · ${t('editor.find_all_visible', { n: rows.length })}`),
    h('span', { class: 'grow' }),
    h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'find-all-prev' } }, t('editor.find_all_prev')),
    h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'find-all-next' } }, t('editor.find_all_next')),
    h('button', { class: 'icon-btn', type: 'button', title: t('common.close'), onclick: () => { panel.remove(); if (ctx.onClose) ctx.onClose(); } }, '×'));
  const list = h('div', { class: 'v42-findall-list' });
  const rowsData = typeof ctx.getRowsData === 'function' ? ctx.getRowsData() : [];
  let activeIdx = 0;
  const activate = (i) => {
    activeIdx = ((i % rows.length) + rows.length) % rows.length;
    Array.from(list.children).forEach((n, k) => n.classList.toggle('is-active', k === activeIdx));
    const [r, c] = rows[activeIdx];
    if (ctx.onGoto) ctx.onGoto(r, c);
    const el = list.children[activeIdx];
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  };
  rows.forEach(([r, c], i) => {
    const rowObj = rowsData[r - 1];
    const txt = rowObj && rowObj.cells ? String(rowObj.cells[c - 1] ?? '') : '';
    list.appendChild(h('button', {
      class: 'v42-findall-item', type: 'button', dataset: { r: String(r), c: String(c) },
      onclick: () => activate(i),
    }, `${t('editor.find_all_row_col', { r, c })} · ${txt}`));
  });
  const panel = h('div', { class: 'v42-findall-panel', dataset: { act: 'find-all' } }, head, list);
  if (host === document.body) {
    panel.classList.add('v42-findall-floating');
    const rect = anchorEl && anchorEl.getBoundingClientRect ? anchorEl.getBoundingClientRect() : { left: 12, bottom: 120 };
    panel.style.left = Math.max(8, rect.left) + 'px';
    panel.style.top = Math.min(window.innerHeight - 220, (rect.bottom || 120) + 4) + 'px';
    document.body.appendChild(panel);
  } else if (host.parentElement) {
    host.parentElement.insertBefore(panel, host.nextSibling);
  } else {
    host.appendChild(panel);
  }
  head.querySelector('[data-act="find-all-prev"]').addEventListener('click', () => activate(activeIdx - 1));
  head.querySelector('[data-act="find-all-next"]').addEventListener('click', () => activate(activeIdx + 1));
  activate(0);
  return panel;
}

const CF_KIND_LABELS = {
  databar: 'editor.cf_databar', color2: 'editor.cf_color2', color3: 'editor.cf_color3', cell: 'editor.cf_group_cell',
};
// V5.4 M4: plain-Chinese labels for the new rule kinds (lead adds i18n keys later).
const CF_KIND_V54 = { topn: '前/后 N 项', formula: '使用公式', iconset: '图标集' };

/** V5.4 M4: human-readable detail suffix for a V5.4 CF rule row. */
function cfAdvDetail(r) {
  if (!r) return '';
  if (r.kind === 'topn') {
    const n = Math.trunc(Number(r.n) || 0);
    return n >= 0 ? ` · 前 ${n} 项` : ` · 后 ${Math.abs(n)} 项`;
  }
  if (r.kind === 'formula') return ` · =${r.formula || ''}`;
  if (r.kind === 'iconset') return ` · ${(Array.isArray(r.icons) && r.icons.length ? r.icons.join(' ') : '▲ ● ▼')}`;
  return '';
}

/** V5: conditional formatting rule manager (result editor only; cf_clear is intersection-based). */
export function openCfManager(anchorEl, ctx = {}) {
  const rules = Array.isArray(ctx.cfRules) ? ctx.cfRules : [];
  const isRaw = ctx.mode === 'raw';
  const prefix = ctx.cmdPrefix || (isRaw ? 'raw' : 'editor');
  const list = h('div', { class: 'v42-cf-list' });
  const note = h('div', { class: 'v42-cf-hint small dim' }, t('editor.cf_mgr_clear_hint'));
  const status = h('div', { class: 'v42-cf-status small dim' }, '');
  const refresh = () => { if (ctx.onRefresh) paint(ctx.onRefresh()); };
  const paint = (current) => {
    clear(list);
    if (!current.length) { list.appendChild(h('div', { class: 'small dim' }, t('editor.cf_mgr_empty'))); return; }
    current.forEach((r, i) => {
      const rg = Array.isArray(r.range) ? r.range : [0, 0, 0, 0];
      const rangeTxt = `${colLetter(rg[1] + 1)}${rg[0] + 1}:${colLetter(rg[3] + 1)}${rg[2] + 1}`;
      const kind = CF_KIND_V54[r.kind] || t(CF_KIND_LABELS[r.kind] || 'editor.cf_mgr_rule');
      const op = r.op && r.kind !== 'topn' ? ` · ${r.op} ${r.v1 ?? ''}${r.v2 !== null && r.v2 !== undefined ? '–' + r.v2 : ''}` : '';
      const adv = cfAdvDetail(r);
      const color = r.color || (Array.isArray(r.colors) && r.colors.length ? r.colors.join('→') : '');
      const row = h('div', { class: 'v42-cf-row', dataset: { act: 'cf-row', id: String(r.id) } },
        h('span', { class: 'v42-cf-prio mono', title: t('editor.cf_mgr_priority') }, String(i + 1)),
        h('button', { class: 'v42-cf-main', type: 'button', onclick: () => { if (ctx.onGotoRange) ctx.onGotoRange(rg); } },
          h('span', { class: 'v42-cf-kind' }, kind),
          h('span', { class: 'mono v42-cf-range' }, rangeTxt),
          h('span', { class: 'small dim' }, `${op}${adv}${color && r.kind !== 'iconset' ? ' · ' + color : ''}`)));
      {
        const actBtn = (act, label, cmd, args, noteKey) => h('button', {
          class: 'ed-btn v42-cf-act', type: 'button', dataset: { act, id: String(r.id) }, title: label,
          onclick: async (e) => {
            e.stopPropagation();
            const pt = await ctx.patchCall(cmd, args, true);
            if (pt && noteKey) status.textContent = t(noteKey);
            else if (pt) status.textContent = '';
            refresh();
          },
        }, label);
        row.append(
          actBtn('cf-mgr-up', t('editor.cf_mgr_up'), `${prefix}_cf_move`, { id: r.id, dir: 'up' }, null),
          actBtn('cf-mgr-down', t('editor.cf_mgr_down'), `${prefix}_cf_move`, { id: r.id, dir: 'down' }, null),
          actBtn('cf-mgr-del', t('editor.cf_mgr_del'), `${prefix}_cf_remove`, { id: r.id }, 'editor.cf_mgr_removed_id'));
      }
      list.appendChild(row);
    });
  };
  paint(rules);
  const body = h('div', { class: 'v42-cf-body' },
    h('div', { class: 'v42-cf-toolbar' },
      h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'cf-mgr-new' }, onclick: () => {
        const nr = ctx.getSel ? ctx.getSel() : { r0: 1, c0: 1, r1: 1, c1: 1 };
        const advErr = h('div', { class: 'field__err small', hidden: true, dataset: { act: 'cf-adv-err' } });
        const advance = `${prefix}_cf_add_adv`;
        // V5.4 M4: 前/后 N 项
        const topnN = h('input', { class: 'input', type: 'number', step: '1', value: '3', dataset: { act: 'cf-topn-n' }, style: { width: '78px' }, title: 'N>0 前 N 项，N<0 后 N 项' });
        const topnC = h('input', { class: 'input v54-cf-color', type: 'color', value: '#f59e0b', dataset: { act: 'cf-topn-color' } });
        // V5.4 M4: 使用公式
        const fInp = h('input', { class: 'input mono', placeholder: '=A1>10', spellcheck: 'false', dataset: { act: 'cf-formula-text' }, style: { flex: '1', minWidth: '150px' } });
        const fC = h('input', { class: 'input v54-cf-color', type: 'color', value: '#f59e0b', dataset: { act: 'cf-formula-color' } });
        const showErr = (m) => { advErr.hidden = false; advErr.textContent = m; };
        const addAdv = async (payload) => {
          const pt = await ctx.patchCall(advance, { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, ...payload }, true);
          if (pt) { advErr.hidden = true; refresh(); }
        };
        const topnRow = h('div', { class: 'v54-cf-adv-row' },
          h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'cf-create-adv', kind: 'topn' }, onclick: async () => {
            const n = Math.trunc(Number(topnN.value));
            if (!Number.isFinite(n) || n === 0) { showErr('N 必须为非零整数（正数取前 N 项，负数取后 N 项）'); return; }
            await addAdv({ kind: 'topn', n, color: topnC.value });
          } }, '前/后 N 项'), topnN, topnC, h('span', { class: 'small dim' }, 'N>0 前 N · N<0 后 N'));
        const formulaRow = h('div', { class: 'v54-cf-adv-row' },
          h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'cf-create-adv', kind: 'formula' }, onclick: async () => {
            const f = fInp.value.trim();
            if (!f) { showErr('请输入公式，例如 =A1>10'); return; }
            await addAdv({ kind: 'formula', formula: f, color: fC.value });
          } }, '使用公式'), fInp, fC);
        const iconRow = h('div', { class: 'v54-cf-adv-row' },
          h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'cf-create-adv', kind: 'iconset' }, onclick: async () => {
            await addAdv({ kind: 'iconset' });
          } }, '图标集'), h('span', { class: 'small dim' }, '▲ 高 / ● 中 / ▼ 低（按选区数值三等分）'));
        openModal({
          title: t('editor.cf_mgr_create'),
          body: h('div', { class: 'v42-cf-create', style: { minWidth: '320px' } },
            ...[['databar', 'editor.cf_databar'], ['color2', 'editor.cf_color2'], ['color3', 'editor.cf_color3'], ['cell', 'editor.cf_dup']]
              .map(([kind, key]) => h('button', { class: 'ed-btn', type: 'button', style: { width: '100%', textAlign: 'left' }, dataset: { act: 'cf-create', kind }, onclick: async () => {
                await ctx.patchCall(`${prefix}_cf_add`, { kind, r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1, ...(kind === 'cell' ? { op: 'dup' } : {}) }, true);
                refresh();
              } }, t(key)))),
            h('div', { class: 'v54-cf-adv-sep small dim' }, '高级规则（V5.4）'),
            topnRow, formulaRow, iconRow, advErr),
          buttons: [{ label: t('common.close'), kind: 'ghost' }],
        });
      } }, t('editor.cf_mgr_new')),
      h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'cf-mgr-clear' }, onclick: async () => {
        const nr = ctx.getSel ? ctx.getSel() : { r0: 1, c0: 1, r1: 1, c1: 1 };
        const pt = await ctx.patchCall(`${prefix}_cf_clear`, { r0: nr.r0, c0: nr.c0, r1: nr.r1, c1: nr.c1 }, true);
        if (pt) status.textContent = t('editor.cf_mgr_removed', { n: pt.cf_removed || 0 });
        refresh();
      } }, t('editor.cf_mgr_clear'))),
    note, list, status);
  openModal({ title: t('editor.cf_mgr_title'), body, buttons: [{ label: t('common.close'), kind: 'ghost' }] });
}

/** V5.2 M4: read-only print preview + isolated full-document print container. */
export function openPrintPreview(ctx = {}) {
  const rowsData = typeof ctx.getRowsData === 'function' ? ctx.getRowsData() : [];
  const cols = Array.isArray(ctx.cols) ? ctx.cols : [];
  const widths = Array.isArray(ctx.widths) ? ctx.widths : [];
  const orient = h('select', { class: 'draw-sel' },
    h('option', { value: 'portrait' }, t('editor.print_portrait')),
    h('option', { value: 'landscape' }, t('editor.print_landscape')));
  const scale = h('select', { class: 'draw-sel' },
    ['80', '90', '100'].map((v) => h('option', { value: v, selected: v === '100' }, v + '%')));
  const margins = h('select', { class: 'draw-sel' },
    [['normal', 'editor.print_margin_normal'], ['narrow', 'editor.print_margin_narrow'], ['wide', 'editor.print_margin_wide']]
      .map(([v, k]) => h('option', { value: v }, t(k))));
  const areaSel = h('select', { class: 'draw-sel', dataset: { act: 'print-area' } },
    h('option', { value: 'all' }, '打印区域：全部数据'),
    h('option', { value: 'visible' }, '打印区域：仅可见行'),
    h('option', { value: 'page' }, '打印区域：当前页'));
  const repeatChk = h('input', { type: 'checkbox', checked: true, dataset: { act: 'print-repeat-header' } });
  const pageInfo = h('span', { class: 'small dim mono' }, '');
  const sheet = h('div', { class: 'v42-print-sheet' });
  let page = 0;
  let totalPages = 1;
  let closed = false;

  const pageRows = () => {
    const vis = ctx.visibleRows;
    if (areaSel.value === 'visible' && vis && Array.isArray(vis.visibleRows)) {
      const set = new Set(vis.visibleRows);
      return rowsData.filter((r) => set.has(r.r));
    }
    return rowsData;
  };
  const metrics = () => {
    const landscape = orient.value === 'landscape';
    const pad = margins.value === 'narrow' ? 18 : margins.value === 'wide' ? 54 : 32;
    const availH = (landscape ? 760 : 1040) - pad * 2 - 40;
    const availW = (landscape ? 1040 : 760) - pad * 2;
    return { landscape, pad, availW, availH, perPage: Math.max(5, Math.floor(availH / 28)) };
  };
  const headRow = (rowNum) => h('tr', {},
    h('th', { class: 'v42-print-rownum' }, rowNum ? '#' : ''),
    cols.map((c, i) => h('th', { style: { width: (widths[i] || 96) + 'px' } }, `${colLetter(i + 1)} · ${c}`)));

  const render = () => {
    const { landscape, pad, availW, perPage } = metrics();
    const sc = Number(scale.value) / 100;
    const data = pageRows();
    totalPages = Math.max(1, Math.ceil(data.length / perPage));
    page = Math.max(0, Math.min(page, totalPages - 1));
    pageInfo.textContent = t('editor.print_page', { n: `${page + 1} / ${totalPages}` });
    clear(sheet);
    sheet.className = `v42-print-sheet ${landscape ? 'is-landscape' : ''}`;
    sheet.style.padding = pad + 'px';
    sheet.style.width = (landscape ? 1040 : 760) + 'px';
    const zoom = h('div', { class: 'v42-print-page', style: { transform: `scale(${sc})`, transformOrigin: 'top left' } },
      h('div', { class: 'v42-print-header' }, `${ctx.title || 'Shutong'} · ${t('editor.print_page', { n: `${page + 1} / ${totalPages}` })}`),
      h('table', { class: 'v42-print-table', style: { width: Math.min(availW, widths.reduce((a, b) => a + (Number(b) || 96), 0)) + 'px' } },
        h('thead', {}, headRow('#')),
        h('tbody', {}, data.slice(page * perPage, (page + 1) * perPage).map((row, i) =>
          h('tr', {}, h('td', { class: 'v42-print-rownum' }, String(page * perPage + i + 1)),
            cols.map((_, ci) => h('td', {}, String(row.cells[ci] ?? ''))))))));
    sheet.appendChild(zoom);
  };

  /** Build an isolated print container with EVERY print page (all visible rows & columns). */
  const mountPrintOutput = () => {
    document.getElementById('v52-print-output')?.remove();
    const { landscape, pad, availW, perPage } = metrics();
    const data = areaSel.value === 'page'
      ? pageRows().slice(page * perPage, (page + 1) * perPage)
      : pageRows();
    const pages = Math.max(1, Math.ceil(data.length / perPage));
    const root = h('div', { id: 'v52-print-output', class: 'v52-print-output' });
    for (let p = 0; p < pages; p++) {
      const rows = data.slice(p * perPage, (p + 1) * perPage);
      const pg = h('section', { class: `v52-print-page ${landscape ? 'is-landscape' : ''}`, style: { padding: pad + 'px' } },
        h('div', { class: 'v42-print-header' }, `${ctx.title || 'Shutong'} · ${t('editor.print_page', { n: `${p + 1} / ${pages}` })}`),
        h('table', { class: 'v42-print-table', style: { width: Math.min(availW, widths.reduce((a, b) => a + (Number(b) || 96), 0)) + 'px' } },
          repeatChk.checked || p === 0 ? h('thead', {}, headRow('#')) : null,
          h('tbody', {}, rows.map((row, i) =>
            h('tr', {}, h('td', { class: 'v42-print-rownum' }, String(p * perPage + i + 1)),
              cols.map((_, ci) => h('td', {}, String(row.cells[ci] ?? ''))))))));
      root.appendChild(pg);
    }
    document.body.appendChild(root);
    return root;
  };
  const unmountPrintOutput = () => { document.getElementById('v52-print-output')?.remove(); };
  const onBeforePrint = () => { if (!closed) mountPrintOutput(); };
  const onAfterPrint = () => unmountPrintOutput();

  const body = h('div', { class: 'v42-print-body' },
    h('div', { class: 'v42-print-toolbar' },
      h('span', { class: 'small dim' }, t('editor.print_orient')), orient,
      h('span', { class: 'small dim' }, t('editor.print_scale')), scale,
      h('span', { class: 'small dim' }, t('editor.print_margins')), margins,
      areaSel,
      h('label', { class: 'small dim row', style: { gap: '4px' } }, repeatChk, '重复标题行'),
      h('span', { class: 'grow' }),
      h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'print-prev' } }, t('editor.print_prev')),
      pageInfo,
      h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'print-next' } }, t('editor.print_next'))),
    h('div', { class: 'v42-print-viewport' }, sheet));
  const modal = openModal({
    title: t('editor.print_title'),
    body,
    size: '--xl',
    buttons: [
      { label: t('common.close'), kind: 'ghost' },
      { label: t('editor.print_do'), kind: 'primary', id: 'v42-print-do', onClick: () => { mountPrintOutput(); window.print(); } },
    ],
    onClose: () => {
      closed = true;
      unmountPrintOutput();
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
      if (ctx.onClose) ctx.onClose();
    },
  });
  body.querySelector('[data-act="print-prev"]').addEventListener('click', () => { page--; render(); });
  body.querySelector('[data-act="print-next"]').addEventListener('click', () => { page++; render(); });
  for (const el of [orient, scale, margins, areaSel, repeatChk]) el.addEventListener('change', render);
  window.addEventListener('beforeprint', onBeforePrint);
  window.addEventListener('afterprint', onAfterPrint);
  if (modal.el.parentElement) modal.el.parentElement.classList.add('v42-print-modal');
  modal.el.classList.add('v42-print-modal');
  render();
  return modal;
}

/** V6: freeze panes quick entry (coexists with V4.1 openFreezeMenu). */
export function openFreezeQuickMenu(anchorEl, ctx = {}) {
  const cmd = ctx.cmd || 'editor_freeze';
  const freeze = ctx.freeze || { rows: 0, cols: 0 };
  const apply = async (rows, cols) => {
    const pt = await ctx.patchCall(cmd, { rows, cols }, true);
    if (pt && ctx.onApplied) ctx.onApplied(pt);
  };
  anchorMenu(anchorEl, [
    { text: t('editor.freeze_row1'), run: () => apply(1, 0) },
    { text: t('editor.freeze_col1'), run: () => apply(0, 1) },
    { text: t('editor.freeze_custom'), run: () => openFreezeMenu(anchorEl, { ...ctx, cmd }) },
    { sep: true },
    { text: t('editor.unfreeze'), disabled: !freeze.rows && !freeze.cols, run: () => apply(0, 0) },
  ], 200);
}

/* ================= V4.3 Excel cell style gallery & paste options ================= */

/** 10 presets strictly limited to style_range() 6 keys (no borders → one undo step). */
export const CELL_STYLES = [
  { id: 'normal', labelKey: 'editor.style_normal', patch: {} },
  { id: 'accent', labelKey: 'editor.style_accent', patch: { bold: true, color: '#0F172A', bg: '#BFDBFE' } },
  { id: 'good', labelKey: 'editor.style_good', patch: { bold: true, color: '#065F46', bg: '#D1FAE5' } },
  { id: 'bad', labelKey: 'editor.style_bad', patch: { bold: true, color: '#991B1B', bg: '#FEE2E2' } },
  { id: 'neutral', labelKey: 'editor.style_neutral', patch: { color: '#475569', bg: '#F1F5F9' } },
  { id: 'title', labelKey: 'editor.style_title', patch: { bold: true, italic: false, color: '#0F172A', bg: '#E0E7FF', align: 'left' } },
  { id: 'subtitle', labelKey: 'editor.style_subtitle', patch: { italic: true, color: '#475569', align: 'left' } },
  { id: 'total', labelKey: 'editor.style_total', patch: { bold: true, color: '#0F172A', bg: '#FEF3C7', align: 'right' } },
  { id: 'currency', labelKey: 'editor.style_currency', patch: { numfmt: '#,##0.00', align: 'right' } },
  { id: 'percent', labelKey: 'editor.style_percent', patch: { numfmt: '0.0%', align: 'right' } },
];
const STYLE_KEYS = ['bold', 'italic', 'align', 'color', 'bg', 'numfmt'];
/** Raw drawer strips numfmt (styled_display would rewrite original text). */
export function filterPresets(mode = 'editor') {
  return CELL_STYLES.map((p) => {
    const patch = {};
    for (const k of STYLE_KEYS) {
      if (p.patch[k] === undefined) continue;
      if (mode === 'raw' && k === 'numfmt') continue;
      patch[k] = p.patch[k];
    }
    return { id: p.id, labelKey: p.labelKey, patch };
  });
}
function previewStyle(patch) {
  return {
    fontWeight: patch.bold ? '700' : '400',
    fontStyle: patch.italic ? 'italic' : 'normal',
    color: patch.color || '#0f172a',
    background: patch.bg || 'transparent',
    textAlign: patch.align || 'left',
  };
}
export function openStyleGallery(anchorEl, ctx = {}) {
  const presets = filterPresets(ctx.mode || 'editor');
  const items = presets.map((p) => h('button', {
    class: 'v43-style-item', type: 'button', dataset: { act: 'style-preset', style: p.id },
    onclick: async () => {
      closePopover();
      await ctx.patchCall(ctx.cmd || 'editor_style', { ...(ctx.nr || {}), patch: p.patch });
      if (ctx.onApplied) ctx.onApplied();
    },
  },
  h('span', { class: 'v43-style-preview', style: previewStyle(p.patch) }, p.patch.numfmt ? '1,234.5' : 'Aa'),
  h('span', { class: 'v43-style-name' }, t(p.labelKey))));
  openPopover(anchorEl, h('div', { class: 'v43-style-gallery', dataset: { act: 'style-gallery' } }, items), { width: 236 });
}

const PASTE_MODES = [
  { id: 'keep', labelKey: 'editor.paste_keep' },
  { id: 'values', labelKey: 'editor.paste_values' },
  { id: 'formulas', labelKey: 'editor.paste_formulas' },
  { id: 'formats', labelKey: 'editor.paste_formats' },
];
/** V4.3 X2: Excel-style floating paste options button/menu (zero new commands). */
export function openPasteOptions(anchorEl, ctx = {}) {
  const menu = h('div', { class: 'v43-paste-menu', dataset: { act: 'paste-options' } },
    PASTE_MODES.map((m) => h('button', {
      class: 'v43-paste-item', type: 'button', dataset: { act: 'paste-option', mode: m.id },
      onclick: () => { closePopover(); if (ctx.onSelect) ctx.onSelect(m.id); },
    }, t(m.labelKey))));
  openPopover(anchorEl, menu, { width: 190 });
}

/* ================= V4.4 F3 bidirectional formula trace & F5 shortcut dialog ================= */

/** Bidirectional trace (read-only): precedents referenced by active formula + dependents in loaded page. */
export function tracePrecedents(rowsData, active, filterState) {
  const r = active && active.r, c = active && active.c;
  const row = (rowsData || [])[r - 1];
  const formula = row ? ((row.raws && row.raws[c - 1]) || (row.cells && row.cells[c - 1]) || '') : '';
  const refs = extractFormulaRefs(formula);
  const isVisible = filterState && typeof filterState.isVisible === 'function' ? filterState.isVisible : () => true;
  const precedents = [], seen = new Set();
  for (const ref of refs) {
    for (const cell of expandRef(ref)) {
      const key = `${cell.r}:${cell.c}`;
      if (!seen.has(key)) { seen.add(key); precedents.push(cell); }
    }
  }
  const dependents = [];
  for (let i = 0; i < (rowsData || []).length; i++) {
    const rr = rowsData[i];
    const cells = rr && rr.cells ? rr.cells : [];
    for (let j = 0; j < cells.length; j++) {
      const txt = (rr.raws && rr.raws[j]) || cells[j];
      if (!txt || !String(txt).trim().startsWith('=')) continue;
      const frefs = extractFormulaRefs(txt);
      const hit = frefs.some((rf) => expandRef(rf).some((p) => p.r === r && p.c === c));
      if (!hit) continue;
      const rowNum = rr.r || i + 1;
      if (isVisible(rowNum)) dependents.push({ r: rowNum, c: j + 1 });
    }
  }
  return { refs, precedents, dependents, active: { r, c } };
}

/** Render trace highlight boxes + SVG connector lines into a pointer-events:none overlay. */
export function paintTraceLayer(layer, trace, geom) {
  if (!layer) return;
  clear(layer);
  if (!trace || !trace.active || (!trace.precedents.length && !trace.dependents.length)) return;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'v44-trace-lines');
  layer.appendChild(svg);
  const from = geom.center(trace.active.r, trace.active.c);
  const drawCell = (r, c, cls) => {
    const b = geom.cellRect(r, c);
    if (!b) return;
    layer.appendChild(h('div', {
      class: `v44-trace-cell ${cls}`,
      style: { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' },
    }));
    const to = geom.center(r, c);
    if (from && to) {
      const ln = document.createElementNS(ns, 'line');
      ln.setAttribute('class', `v44-trace-line ${cls}`);
      ln.setAttribute('x1', String(from.x)); ln.setAttribute('y1', String(from.y));
      ln.setAttribute('x2', String(to.x)); ln.setAttribute('y2', String(to.y));
      svg.appendChild(ln);
    }
  };
  for (const p of trace.precedents) drawCell(p.r, p.c, 'is-precedent');
  for (const d of trace.dependents) drawCell(d.r, d.c, 'is-dependent');
}

/** V4.4 F5: read-only searchable shortcut table (single source supplied by caller). */
export function openShortcutModal(ctx = {}) {
  const groups = Array.isArray(ctx.groups) ? ctx.groups : [];
  const search = h('input', { class: 'draw-sel v44-shortcut-search', type: 'search', placeholder: t('editor.shortcuts_search') });
  const list = h('div', { class: 'v44-shortcut-list' });
  const paint = () => {
    const q = String(search.value || '').trim().toLowerCase();
    clear(list);
    let total = 0;
    for (const g of groups) {
      const items = (g.items || []).filter((it) => !q || `${it.keys} ${t(it.labelKey)}`.toLowerCase().includes(q));
      if (!items.length) continue;
      total += items.length;
      list.appendChild(h('div', { class: 'v44-shortcut-cat' }, t(g.labelKey)));
      for (const it of items) {
        list.appendChild(h('div', { class: 'v44-shortcut-row', dataset: { keys: it.keys, labelKey: it.labelKey } },
          h('span', { class: 'v44-shortcut-keys mono' }, it.keys),
          h('span', { class: 'v44-shortcut-label' }, t(it.labelKey))));
      }
    }
    if (!total) list.appendChild(h('div', { class: 'small dim' }, t('editor.shortcuts_empty')));
  };
  search.addEventListener('input', paint);
  paint();
  openModal({
    title: t(ctx.titleKey || 'editor.shortcuts_title'),
    body: h('div', { class: 'v44-shortcut-body' },
      h('div', { class: 'small dim' }, t('editor.shortcuts_readonly')),
      search, list),
    buttons: [{ label: t('common.close'), kind: 'ghost' }],
  });
}

/** Single source for Excel drawer shortcut descriptions (read-only). */
export const EXCEL_SHORTCUT_GROUPS = [
  { labelKey: 'editor.shortcuts_cat_edit', items: [
    { keys: 'Ctrl+Z', labelKey: 'editor.undo' }, { keys: 'Ctrl+Y', labelKey: 'editor.redo' },
    { keys: 'Ctrl+C', labelKey: 'editor.copy' }, { keys: 'Ctrl+X', labelKey: 'editor.cut' },
    { keys: 'Ctrl+V', labelKey: 'editor.paste' }, { keys: 'Ctrl+Shift+V', labelKey: 'editor.paste_values' },
    { keys: 'Ctrl+D', labelKey: 'editor.fill_down' }, { keys: 'Ctrl+R', labelKey: 'editor.fill_right' },
    { keys: 'Ctrl+F', labelKey: 'editor.find' },
  ] },
  { labelKey: 'editor.shortcuts_cat_table', items: [
    { keys: 'F5', labelKey: 'editor.goto' }, { keys: 'Alt+=', labelKey: 'editor.autosum' },
    { keys: 'Ctrl+B', labelKey: 'editor.bold' }, { keys: 'Ctrl+I', labelKey: 'editor.italic' },
    { keys: 'Ctrl+G', labelKey: 'editor.group' },
  ] },
  { labelKey: 'editor.shortcuts_cat_view', items: [
    { keys: 'Esc', labelKey: 'common.close' }, { keys: 'Delete', labelKey: 'editor.clear' },
    { keys: 'Arrow', labelKey: 'editor.shortcuts_cat_view' },
  ] },
];

/* ================= V5.2 M5/M6: comment, hyperlink, multi-key sort modals ================= */

/** Insert / edit a cell comment. Empty text removes the comment. */
export function openCommentModal(ctx = {}) {
  const ta = h('textarea', { class: 'input v52-comment-input', rows: '5', placeholder: '输入批注内容（留空则删除批注）' });
  ta.value = String(ctx.text || '');
  openModal({
    title: `插入批注 · ${ctx.cell || ''}`,
    body: h('div', { class: 'v52-modal-body' }, ta),
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('common.ok'), kind: 'primary', onClick: async () => {
        await ctx.onSubmit(String(ta.value || ''));
      } },
    ],
  });
}

/** Insert / edit a cell hyperlink (http/https/mailto only). Empty URL removes the link. */
export function openLinkModal(ctx = {}) {
  const urlIn = h('input', { class: 'input', type: 'text', placeholder: 'https://example.com 或 mailto:a@b.com' });
  const dispIn = h('input', { class: 'input', type: 'text', placeholder: '显示文字（可选）' });
  urlIn.value = String(ctx.url || '');
  dispIn.value = String(ctx.display || '');
  const err = h('div', { class: 'field__err', hidden: true });
  openModal({
    title: `插入超链接 · ${ctx.cell || ''}`,
    body: h('div', { class: 'v52-modal-body' },
      h('div', { class: 'field' }, h('label', { class: 'field__label' }, '链接地址'), urlIn),
      h('div', { class: 'field' }, h('label', { class: 'field__label' }, '显示文字'), dispIn),
      h('div', { class: 'small dim' }, '仅支持 http://、https://、mailto:；留空地址可删除超链接。'),
      err),
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('common.ok'), kind: 'primary', onClick: async () => {
        const url = String(urlIn.value || '').trim();
        if (url && !/^(https?:\/\/|mailto:)/i.test(url)) {
          err.textContent = '链接地址需以 http://、https:// 或 mailto: 开头';
          err.hidden = false;
          return false;
        }
        await ctx.onSubmit(url, String(dispIn.value || ''));
      } },
    ],
  });
}

/** Multi-key stable sort dialog (1-based column indices; optional header row). */
export function openSortMultiModal(ctx = {}) {
  const cols = Array.isArray(ctx.cols) ? ctx.cols : [];
  const sel = ctx.sel || { r0: 1, c0: 1, r1: 1, c1: 1 };
  const list = h('div', { class: 'v52-sort-keys' });
  const headerChk = h('input', { type: 'checkbox' });
  let keyCount = 0;
  const rows = [];
  const addKey = (col, asc) => {
    const cs = h('select', { class: 'draw-sel v52-sort-col' },
      cols.map((c, i) => h('option', { value: String(i + 1) }, `${colLetter(i + 1)} · ${c}`)));
    const dir = h('select', { class: 'draw-sel v52-sort-dir' },
      h('option', { value: '1' }, '升序 A→Z'), h('option', { value: '0' }, '降序 Z→A'));
    cs.value = String(col || 1);
    dir.value = asc === false ? '0' : '1';
    const del = h('button', { class: 'icon-btn', type: 'button', title: '删除条件', onclick: () => {
      const i = rows.indexOf(entry);
      if (i >= 0) rows.splice(i, 1);
      entry.el.remove();
    } }, '×');
    const el = h('div', { class: 'v52-sort-row', dataset: { act: 'sort-key' } }, cs, dir, del);
    const entry = { el, cs, dir };
    rows.push(entry);
    list.appendChild(el);
    keyCount++;
  };
  addKey(ctx.activeCol || 1, true);
  list.appendChild(h('button', { class: 'ed-btn', type: 'button', dataset: { act: 'sort-add-key' }, onclick: () => addKey(1, true) }, '+ 添加排序条件'));
  openModal({
    title: '多关键字排序',
    body: h('div', { class: 'v52-modal-body' },
      h('div', { class: 'small dim' }, `区域：${colLetter(sel.c0)}${sel.r0}:${colLetter(sel.c1)}${sel.r1}（优先按上方条件排序）`),
      list,
      h('label', { class: 'small dim row', style: { gap: '6px' } }, headerChk, '首行为标题行（不参与排序）')),
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('common.ok'), kind: 'primary', onClick: async () => {
        const keys = rows.map((r) => ({ col: Number(r.cs.value), asc: r.dir.value === '1' }));
        await ctx.onSubmit(keys, !!headerChk.checked);
      } },
    ],
  });
}

/** V5.3 M4: defined-name manager (list / add / remove workbook-level named ranges). */
export function openNameManagerModal(ctx = {}) {
  const list = h('div', { class: 'v53-name-list', dataset: { act: 'name-list' } });
  const nameIn = h('input', { class: 'input', placeholder: '名称，如 TaxRate' });
  const refIn = h('input', { class: 'input', placeholder: '引用，如 A1:B5 或 Sheet1!A1:B5' });
  const sheetIn = h('input', { class: 'input', placeholder: '所属工作表（可选）' });
  const err = h('div', { class: 'field__err', hidden: true });
  let names = Array.isArray(ctx.names) ? ctx.names.slice() : [];
  function render() {
    clear(list);
    if (!names.length) {
      list.appendChild(h('div', { class: 'v53-name-empty small dim' }, '暂无命名区域'));
      return;
    }
    for (const dn of names) {
      const goto = h('button', { class: 'ed-btn', type: 'button', title: '定位' }, dn.name);
      goto.addEventListener('click', () => { if (ctx.onGoto) ctx.onGoto(dn); });
      const del = h('button', { class: 'icon-btn', type: 'button', title: '删除', onclick: async () => {
        const ok = await ctx.onRemove(dn.name);
        if (ok === false) return;
        names = names.filter((x) => x.name.toLowerCase() !== dn.name.toLowerCase());
        err.hidden = true;
        render();
      } }, '×');
      list.appendChild(h('div', { class: 'v53-name-row', dataset: { act: 'name-row' } },
        goto, h('span', { class: 'v53-name-ref small dim' }, `${dn.sheet ? dn.sheet + '!' : ''}${dn.ref_text}`), del));
    }
  }
  render();
  const add = h('button', { class: 'btn btn--sm btn--primary', type: 'button', dataset: { act: 'name-add' } }, '添加名称');
  add.addEventListener('click', async () => {
    const nm = String(nameIn.value || '').trim();
    const rt = String(refIn.value || '').trim();
    const sh = String(sheetIn.value || '').trim();
    if (!nm || !rt) { err.hidden = false; err.textContent = '请输入名称和引用区域'; return; }
    const res = await ctx.onAdd(nm, rt, sh || null);
    if (!res) { err.hidden = false; err.textContent = '添加失败：请检查名称与引用格式'; return; }
    names = res;
    nameIn.value = ''; refIn.value = ''; sheetIn.value = '';
    err.hidden = true;
    render();
  });
  openModal({
    title: '名称管理器',
    body: h('div', { class: 'v53-name-manager' },
      h('div', { class: 'small dim' }, '命名区域可在公式与名称盒中直接使用（不区分大小写）'),
      list,
      h('div', { class: 'v53-name-form' },
        h('label', { class: 'ed-valid-row' }, h('span', {}, '名称'), nameIn),
        h('label', { class: 'ed-valid-row' }, h('span', {}, '引用'), refIn),
        h('label', { class: 'ed-valid-row' }, h('span', {}, '工作表'), sheetIn),
        err, add)),
    buttons: [{ label: t('common.close'), kind: 'ghost' }],
  });
}
