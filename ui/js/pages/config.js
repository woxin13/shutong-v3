// ② Column configuration: drawer with per-column profiling, switches, distribution picker.

import { h, clear, qs, fmt, debounce, parseNum } from '../dom.js';
import { state, on } from '../store.js';
import { t, typeLabel, distLabel, DIST_KEYS, DIST_PARAMS, DIST_ZH, DIST_EN, getLang } from '../i18n.js';
import { icon } from '../icons.js';
import { badge, switchEl, setSwitch } from '../widgets.js';
import { openDrawer, openPopover, closePopover, toast } from '../layers.js';
import { openRawEditor } from '../raw/raw_editor.js';
import { openCleanModal } from '../raw/clean.js';
import * as A from '../actions.js';

let drawer = null;
let offSchema = null;

export function createConfigPage() {
  const el = h('section', { class: 'page', 'data-page': 'config' });
  const title = h('h1', { class: 'page__title' });
  const sub = h('p', { class: 'page__sub' });
  const body = h('div', { class: 'page__body' });
  el.append(h('div', { class: 'page__head' }, h('div', {}, title), h('div', { class: 'page__actions' },
    h('button', { class: 'btn btn--ghost', title: t('raw.sub'), html: icon('edit', 15) + `<span>${t('raw.btn')}</span>`, onclick: () => openRawEditor() }),
    h('button', { class: 'btn btn--ghost', title: t('clean.sub'), html: icon('sparkle', 15) + `<span>${t('clean.btn')}</span>`, onclick: () => openCleanModal() }),
    h('button', { class: 'btn btn--secondary', html: icon('sliders', 15) + `<span>${t('data.col_cfg')}</span>`, onclick: () => openConfigDrawer() }))), sub, body);

  function render() {
    title.textContent = t('page.config.title');
    sub.textContent = t('page.config.sub');
    clear(body);
    const sc = state.schema;
    if (!sc || sc.cols === 0) { body.appendChild(emptyCard()); return; }
    const rows = sc.columns.map((c) => h('div', { class: 'kv', style: { padding: '8px 2px', borderBottom: '1px solid var(--stroke-1)' } },
      h('span', { class: 'row', style: { gap: '8px' } }, h('span', { class: 'mono dim', style: { width: '22px' } }, String(c.index + 1)), h('span', {}, c.name), dtypeBadge(c.dtype)),
      h('span', { class: 'row', style: { gap: '14px' } },
        h('span', { class: 'small dim' }, `${t('cfg.missing')} ${c.missing}`),
        c.is_output ? badge(t('cfg.output'), 'badge--ok') : null,
        c.enabled ? null : badge(t('cfg.enabled'), 'badge--empty'))));
    body.append(h('div', { class: 'card' },
      h('div', { class: 'card__head' }, h('div', { class: 'card__title', html: icon('sliders', 16) + `<span>${t('cfg.title')}</span>` }), h('span', { class: 'grow' }), h('span', { class: 'card__sub' }, t('cfg.summary', { e: sc.counts.enabled, n: sc.cols, o: sc.counts.output }))),
      h('div', { class: 'card__body' }, rows,
        h('div', { class: 'row', style: { marginTop: '14px' } }, h('button', { class: 'btn btn--primary', html: icon('sliders', 15) + `<span>${t('cfg.title')}</span>`, onclick: () => openConfigDrawer() })))));
  }

  function emptyCard() {
    return h('div', { class: 'card' }, h('div', { class: 'empty' },
      h('div', { class: 'empty__art', html: icon('sliders', 64) }),
      h('div', { class: 'empty__title' }, t('cfg.no_data')),
      h('div', { class: 'empty__cta' }, h('button', { class: 'btn btn--primary', html: icon('import', 15) + `<span>${t('data.import')}</span>`, onclick: () => A.switchPage('data') }))));
  }

  on('page:changed', (p) => { if (p === 'config') { render(); if (state.schema && state.schema.cols) openConfigDrawer(); } });
  on('state:schema', () => { if (state.page === 'config' && !drawer) render(); });
  return { el, update: render };
}

function dtypeBadge(dt) {
  const map = { numeric: 'num', categorical: 'cat', datetime: 'date', bool: 'bool', empty: 'empty' };
  // plain coloured text label (no pill/button chrome)
  return h('span', { class: 'cfg-type cfg-type--' + (map[dt] || 'cat') }, typeLabel(dt));
}

export function openConfigDrawer() {
  if (drawer) return drawer;
  if (!state.schema || state.schema.cols === 0) { toast(t('cfg.no_data'), 'warn'); return null; }
  const bodyEl = h('div', { class: 'col', style: { gap: '12px' } });
  const foot = h('div', { class: 'row', style: { width: '100%' } },
    h('span', { class: 'small dim grow' }, t('cfg.hint')),
    h('button', { class: 'btn btn--primary', onclick: () => drawer && drawer.close() }, t('common.done')));
  const d = openDrawer({ title: t('cfg.title'), iconName: 'sliders', body: bodyEl, foot, wide: true, onClose: () => { drawer = null; if (offSchema) { offSchema(); offSchema = null; } } });
  d.el.classList.add('drawer--sheet');
  drawer = d;
  cfgState.hist = []; cfgState.redos = []; cfgState.filter = ''; cfgState.sortCol = 0; cfgState.sortDir = 1; cfgState.clip = null; cfgState.editName = null;
  renderList(bodyEl);
  offSchema = on('state:schema', () => { if (drawer) renderList(bodyEl); });
  return d;
}

const CFG_COLS = [
  { key: 'idx', label: '#', w: 44 },
  { key: 'name', label: 'name', w: 148 },
  { key: 'type', label: 'type', w: 84 },
  { key: 'dist', label: 'dist', w: 168 },
  { key: 'conf', label: 'conf', w: 82 },
  { key: 'miss', label: 'miss', w: 54 },
  { key: 'out', label: 'out', w: 54 },
  { key: 'en', label: 'en', w: 58 },
  { key: 'isout', label: 'isout', w: 58 },
  { key: 'act', label: 'act', w: 62 },
];
const cfgState = {
  sortCol: 0, sortDir: 1, filter: '',
  sel: { r0: 1, c0: 1, r1: 1, c1: 1 }, anchor: { r: 1, c: 1 },
  hist: [], redos: [], clip: null, view: [], list: [],
  drag: null, dragging: false, editName: null,
};

function cfgTypeLabel(tv) {
  if (!tv) return getLang() === 'en' ? 'Auto' : '自动';
  return typeLabel(tv);
}
function cfgTableRows() {
  const sc = state.schema;
  let list = (sc && sc.columns) ? sc.columns.slice() : [];
  const f = cfgState.filter.trim().toLowerCase();
  if (f) list = list.filter((c) => c.name.toLowerCase().includes(f) || cfgTypeLabel(c.user_override || (c.dtype === 'numeric' || c.dtype === 'bool' ? 'numeric' : c.dtype)).toLowerCase().includes(f) || distChipText(c).toLowerCase().includes(f));
  const col = cfgState.sortCol;
  if (col) {
    const val = (c) => {
      switch (col) {
        case 1: return c.index + 1;
        case 2: return c.name;
        case 3: return cfgTypeLabel(c.user_override);
        case 4: return distChipText(c);
        case 5: return Math.round((c.confidence || 0) * 100);
        case 6: return c.missing || 0;
        case 7: return c.outliers || 0;
        case 8: return c.enabled ? 1 : 0;
        case 9: return c.is_output ? 1 : 0;
        default: return c.name;
      }
    };
    list.sort((a, b) => {
      const va = val(a), vb = val(b);
      const cmp = typeof va === 'number' ? va - vb : String(va).localeCompare(String(vb), 'zh-CN');
      return cmp * cfgState.sortDir;
    });
  }
  cfgState.list = list;
  return list;
}
function cfgCellText(c, col) {
  switch (col) {
    case 1: return String(c.index + 1);
    case 2: return c.name;
    case 3: return cfgTypeLabel(c.user_override);
    case 4: return distChipText(c);
    case 5: return Math.round((c.confidence || 0) * 100) + '%';
    case 6: return String(c.missing ?? 0);
    case 7: return String(c.outliers ?? 0);
    case 8: return c.enabled ? 'TRUE' : 'FALSE';
    case 9: return c.is_output ? 'TRUE' : 'FALSE';
    default: return '';
  }
}
function cfgBool(text) {
  const t = String(text).trim().toLowerCase();
  if (['true', '1', 'yes', 'y', '是', '启用', 'on', '✓'].includes(t)) return true;
  if (['false', '0', 'no', 'n', '否', '停用', '禁用', 'off', ''].includes(t)) return false;
  return null;
}
function cfgParseType(text) {
  const t = String(text).trim().toLowerCase();
  if (['auto', '自动', '自动识别', '自动推断', ''].includes(t)) return null;
  if (['numeric', '数值', '数字', 'number'].includes(t)) return 'numeric';
  if (['categorical', '类别', '分类', 'category'].includes(t)) return 'categorical';
  if (['datetime', '日期', '时间', 'date'].includes(t)) return 'datetime';
  if (['bool', '布尔', 'boolean'].includes(t)) return 'bool';
  return undefined;
}
async function cfgRunOps(ops, record = true) {
  if (!ops || !ops.length) return true;
  let okAll = true;
  for (const op of ops) {
    try {
      if (op.t === 'rename') {
        const ok = await A.renameColumn(op.from, op.to);
        if (!ok) { okAll = false; break; }
      } else {
        const ok = await A.updateColumn(op.col, op.patch);
        if (!ok) { okAll = false; break; }
      }
    } catch (e) { toast(A.errText(e), 'err'); okAll = false; break; }
  }
  if (record && okAll) {
    cfgState.hist.push(ops);
    if (cfgState.hist.length > 80) cfgState.hist.shift();
    cfgState.redos = [];
  }
  return okAll;
}
function invOf(op) {
  if (op.t === 'rename') return { t: 'rename', from: op.to, to: op.from };
  return { t: 'patch', col: op.col, patch: op.inv || {} };
}
async function cfgUndo() {
  const ops = cfgState.hist.pop();
  if (!ops) return;
  const inv = ops.slice().reverse().map(invOf);
  await cfgRunOps(inv, false);
  cfgState.redos.push(ops);
}
async function cfgRedo() {
  const ops = cfgState.redos.pop();
  if (!ops) return;
  await cfgRunOps(ops, false);
  cfgState.hist.push(ops);
}
function cfgToggleCell(c, col) {
  if (col === 8) {
    const next = !c.enabled;
    return cfgRunOps([{ t: 'patch', col: c.name, patch: { enabled: next }, inv: { enabled: c.enabled } }]);
  }
  if (col === 9) {
    if (!c.enabled || !(c.dtype === 'numeric' || c.dtype === 'bool')) { toast(t('common.unknown'), 'warn'); return; }
    const next = !c.is_output;
    return cfgRunOps([{ t: 'patch', col: c.name, patch: { is_output: next }, inv: { is_output: c.is_output } }]);
  }
  return null;
}
function cfgSetType(c, tv) {
  const old = c.user_override || null;
  if (old === tv) return;
  cfgRunOps([{ t: 'patch', col: c.name, patch: { type_override: tv }, inv: { type_override: old } }]);
}
function cfgSelectionTSV() {
  const nr = { r0: Math.min(cfgState.sel.r0, cfgState.sel.r1), c0: Math.min(cfgState.sel.c0, cfgState.sel.c1), r1: Math.max(cfgState.sel.r0, cfgState.sel.r1), c1: Math.max(cfgState.sel.c0, cfgState.sel.c1) };
  const lines = [];
  for (let r = nr.r0; r <= nr.r1; r++) {
    const c = cfgState.view[r - 1];
    if (!c) continue;
    const row = [];
    for (let col = nr.c0; col <= nr.c1; col++) row.push(cfgCellText(c, col));
    lines.push(row.join('\t'));
  }
  return { tsv: lines.join('\n'), rect: nr };
}
async function cfgCopy(cut = false) {
  const { tsv, rect } = cfgSelectionTSV();
  cfgState.clip = { tsv, w: rect.c1 - rect.c0 + 1, h: rect.r1 - rect.r0 + 1 };
  try { if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(tsv); } catch (e) { /* ignore */ }
  if (cut) {
    const ops = [];
    for (let r = rect.r0; r <= rect.r1; r++) {
      const c = cfgState.view[r - 1]; if (!c) continue;
      for (let col = rect.c0; col <= rect.c1; col++) {
        if (col === 8 || col === 9) {
          const key = col === 8 ? 'enabled' : 'is_output';
          const cur = !!c[key];
          if (cur) ops.push({ t: 'patch', col: c.name, patch: { [key]: false }, inv: { [key]: cur } });
        }
      }
    }
    if (ops.length) await cfgRunOps(ops);
  }
  toast(t('cfg.copied', { n: cfgState.clip.w * cfgState.clip.h }), 'info');
}
async function cfgPaste() {
  let tsv = '';
  try { if (navigator.clipboard && navigator.clipboard.readText) tsv = await navigator.clipboard.readText(); } catch (e) { tsv = ''; }
  if (!tsv && cfgState.clip) tsv = cfgState.clip.tsv;
  if (!tsv) { toast(t('cfg.clip_empty'), 'warn'); return; }
  const nr = { r0: Math.min(cfgState.sel.r0, cfgState.sel.r1), c0: Math.min(cfgState.sel.c0, cfgState.sel.c1) };
  const lines = tsv.replace(/\r/g, '').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  const ops = [];
  for (let i = 0; i < lines.length; i++) {
    const c = cfgState.view[nr.r0 - 1 + i];
    if (!c) break;
    const cells = lines[i].split('\t');
    for (let j = 0; j < cells.length; j++) {
      const col = nr.c0 + j;
      const raw = cells[j];
      if (col === 8 || col === 9) {
        const b = cfgBool(raw);
        if (b === null) continue;
        const key = col === 8 ? 'enabled' : 'is_output';
        if (!!c[key] !== b) ops.push({ t: 'patch', col: c.name, patch: { [key]: b }, inv: { [key]: !!c[key] } });
      } else if (col === 3) {
        const tv = cfgParseType(raw);
        if (tv === undefined) continue;
        if ((c.user_override || null) !== tv) ops.push({ t: 'patch', col: c.name, patch: { type_override: tv }, inv: { type_override: c.user_override || null } });
      } else if (col === 2 && lines.length === 1 && cells.length === 1 && raw.trim() && raw.trim() !== c.name) {
        ops.push({ t: 'rename', from: c.name, to: raw.trim() });
      }
    }
  }
  if (!ops.length) { toast(t('cfg.paste_none'), 'info'); return; }
  const ok = await cfgRunOps(ops);
  if (ok) toast(t('cfg.pasted', { n: ops.length }), 'ok');
}
async function cfgFill(src, dst) {
  const sh = src.r1 - src.r0 + 1, sw = src.c1 - src.c0 + 1;
  const ops = [];
  for (let r = dst.r0; r <= dst.r1; r++) {
    for (let c = dst.c0; c <= dst.c1; c++) {
      if (r >= src.r0 && r <= src.r1 && c >= src.c0 && c <= src.c1) continue;
      const srcRow = cfgState.view[src.r0 - 1 + ((r - dst.r0) % sh)];
      const dstRow = cfgState.view[r - 1];
      if (!srcRow || !dstRow) continue;
      const col = src.c0 + ((c - dst.c0) % sw);
      if ((col === 8 || col === 9) && (c === col)) {
        const key = col === 8 ? 'enabled' : 'is_output';
        const b = !!srcRow[key];
        if (!!dstRow[key] !== b) ops.push({ t: 'patch', col: dstRow.name, patch: { [key]: b }, inv: { [key]: !!dstRow[key] } });
      } else if (col === 3 && c === col) {
        const tv = srcRow.user_override || null;
        if ((dstRow.user_override || null) !== tv) ops.push({ t: 'patch', col: dstRow.name, patch: { type_override: tv }, inv: { type_override: dstRow.user_override || null } });
      }
    }
  }
  if (ops.length) await cfgRunOps(ops);
}

function renderList(bodyEl) {
  const sc = state.schema;
  if (!sc) return;
  const scroller = bodyEl.querySelector('.cfg-scroll');
  const scrollTop = scroller ? scroller.scrollTop : 0;
  cfgState.drag = false;
  cfgState.dragging = false;
  clear(bodyEl);
  const cols = CFG_COLS;
  const filterInp = h('input', { class: 'input cfg-filter', value: cfgState.filter, placeholder: t('cfg.filter_ph'), spellcheck: 'false' });
  const tb = h('div', { class: 'cfg-toolbar' },
    h('button', { class: 'btn btn--sm btn--ghost', title: t('raw.sub'), onclick: () => { if (drawer) drawer.close(); setTimeout(() => openRawEditor(), 80); } }, t('raw.btn')),
    h('button', { class: 'btn btn--sm btn--ghost', title: t('clean.sub'), onclick: () => { if (drawer) drawer.close(); setTimeout(() => openCleanModal(), 80); } }, t('clean.btn')),
    h('span', { class: 'ed-sep' }),
    h('button', { class: 'btn btn--sm btn--ghost', onclick: () => A.bulkColumns('enable_all') }, t('cfg.enabled_all')),
    h('button', { class: 'btn btn--sm btn--ghost', onclick: () => A.bulkColumns('disable_all') }, t('cfg.disabled_all')),
    h('button', { class: 'btn btn--sm btn--ghost', onclick: () => A.bulkColumns('clear_output') }, t('cfg.clear_output')),
    h('button', { class: 'btn btn--sm btn--ghost', onclick: () => A.bulkColumns('outputs_from_dist') }, t('cfg.outputs_from_dist')),
    filterInp,
    h('button', { class: 'ed-btn', title: t('editor.undo') + ' (Ctrl+Z)', onclick: () => cfgUndo() }, '↶ ' + t('cfg.undo')),
    h('button', { class: 'ed-btn', title: t('editor.redo') + ' (Ctrl+Y)', onclick: () => cfgRedo() }, '↷ ' + t('cfg.redo')),
    h('button', { class: 'ed-btn', title: t('cfg.copy') + ' (Ctrl+C)', onclick: () => cfgCopy(false) }, t('cfg.copy')),
    h('button', { class: 'ed-btn', title: t('cfg.paste') + ' (Ctrl+V)', onclick: () => cfgPaste() }, t('cfg.paste')),
    h('span', { class: 'cfg-summary' }, t('cfg.summary', { e: sc.counts.enabled, n: sc.cols, o: sc.counts.output })),
  );

  const view = cfgTableRows();
  cfgState.view = view;
  const maxR = Math.max(1, view.length);
  cfgState.sel.r0 = clampInt(cfgState.sel.r0, 1, maxR); cfgState.sel.r1 = clampInt(cfgState.sel.r1, 1, maxR);
  cfgState.sel.c0 = clampInt(cfgState.sel.c0, 1, cols.length); cfgState.sel.c1 = clampInt(cfgState.sel.c1, 1, cols.length);
  cfgState.anchor.r = clampInt(cfgState.anchor.r, 1, maxR); cfgState.anchor.c = clampInt(cfgState.anchor.c, 1, cols.length);
  const nr = { r0: Math.min(cfgState.sel.r0, cfgState.sel.r1), c0: Math.min(cfgState.sel.c0, cfgState.sel.c1), r1: Math.max(cfgState.sel.r0, cfgState.sel.r1), c1: Math.max(cfgState.sel.c0, cfgState.sel.c1) };
  const inSel = (r, c) => r >= nr.r0 && r <= nr.r1 && c >= nr.c0 && c <= nr.c1;

  const head = h('div', { class: 'cfg-shead' });
  const corner = h('div', { class: 'cfg-hcell cfg-hcorner', style: { width: '34px' } }, '');
  corner.addEventListener('mousedown', () => { cfgState.sel = { r0: 1, c0: 1, r1: maxR, c1: cols.length }; cfgState.anchor = { r: 1, c: 1 }; paintSel(); });
  head.appendChild(corner);
  cols.forEach((col, i) => {
    const cnum = i + 1;
    const labelMap = {
      '#': '#', name: t('cfg.col_name'), type: t('cfg.type'), dist: t('cfg.col_dist'), conf: t('cfg.confidence'),
      miss: t('cfg.missing'), out: t('cfg.outliers'), en: t('cfg.enabled'), isout: t('cfg.output'), act: t('cfg.col_actions'),
    };
    const th = h('div', { class: `cfg-hcell ${cfgState.sortCol === cnum ? 'is-sorted' : ''}`, style: { width: col.w + 'px' }, title: t('cfg.sort_hint') },
      h('span', {}, labelMap[col.key] || col.label), cfgState.sortCol === cnum ? h('span', { class: 'cfg-sort-ind' }, cfgState.sortDir > 0 ? ' ▲' : ' ▼') : null);
    th.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      if (cfgState.sortCol === cnum) cfgState.sortDir = -cfgState.sortDir;
      else { cfgState.sortCol = cnum; cfgState.sortDir = 1; }
      renderList(bodyEl);
    });
    head.appendChild(th);
  });

  const rowsEl = h('div', { class: 'cfg-sbody' });
  view.forEach((c, ri) => {
    const r = ri + 1;
    const rowEl = h('div', { class: `cfg-srow ${c.enabled ? '' : 'is-disabled'}`, dataset: { r: String(r) } });
    const confPct = Math.round((c.confidence || 0) * 100);
    for (let ci = 0; ci < cols.length; ci++) {
      const col = ci + 1;
      const meta = cols[ci];
      const cell = h('div', { class: `cfg-scell ${inSel(r, col) ? 'is-sel' : ''} ${cfgState.anchor.r === r && cfgState.anchor.c === col ? 'is-act' : ''}`, style: { width: meta.w + 'px' }, dataset: { r: String(r), c: String(col) } });
      if (col === 1) cell.appendChild(h('span', { class: 'cfg-idx mono dim' }, String(c.index + 1).padStart(2, '0')));
      else if (col === 2) {
        const nm = h('span', { class: 'cfg-name-txt', title: c.name }, c.name);
        if (cfgState.editName === c.name) {
          const inp = h('input', { class: 'cfg-name', value: c.name, spellcheck: 'false' });
          cell.appendChild(inp);
          requestAnimationFrame(() => { inp.focus(); inp.select(); });
          const commit = async () => {
            if (cfgState.editName !== c.name) return;
            cfgState.editName = null;
            const v = inp.value.trim();
            if (v === c.name) return;
            if (!v) { toast(t('cfg.name_empty'), 'warn'); return; }
            if (v.length > 40) { toast(t('cfg.name_long'), 'warn'); return; }
            if ((state.schema.columns || []).some((x) => x.name === v && x.name !== c.name)) { toast(t('cfg.name_dup'), 'warn'); return; }
            await cfgRunOps([{ t: 'rename', from: c.name, to: v }]);
          };
          inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } else if (e.key === 'Escape') { cfgState.editName = null; renderList(bodyEl); } });
          inp.addEventListener('blur', commit);
          inp.addEventListener('click', (e) => e.stopPropagation());
        } else cell.appendChild(nm);
      } else if (col === 3) {
        cell.appendChild(h('span', { class: `cfg-type cfg-type--${c.dtype}` }, cfgTypeLabel(c.user_override) + ' ▾'));
      } else if (col === 4) {
        cell.appendChild(h('span', { class: 'cfg-dist-cell' }, h('span', { class: 'dim', html: icon('sparkle', 12) }), h('span', { class: 'trunc', style: { marginLeft: '4px' } }, distChipText(c))));
      } else if (col === 5) {
        cell.appendChild(h('span', { class: 'conf', title: `${t('cfg.confidence')} ${confPct}%`, style: { minWidth: '0' } },
          h('span', { class: 'conf__bar' }, h('i', { style: { width: confPct + '%' } })), h('span', {}, confPct + '%')));
      } else if (col === 6 || col === 7) {
        cell.appendChild(h('span', { class: 'mono', style: { fontSize: '11.5px' } }, cfgCellText(c, col)));
      } else if (col === 8 || col === 9) {
        const on = col === 8 ? !!c.enabled : !!c.is_output;
        const disabled = col === 9 && (!c.enabled || !(c.dtype === 'numeric' || c.dtype === 'bool'));
        cell.appendChild(h('span', { class: `cfg-flag ${on ? 'is-on' : ''} ${disabled ? 'is-off-dis' : ''}` }, on ? '✓' : '·'));
      } else if (col === 10) {
        const delBtn = h('button', { class: 'icon-btn', title: t('common.delete'), 'aria-label': t('common.delete'), html: icon('trash', 14), onclick: async (e) => { e.stopPropagation(); await A.deleteColumn(c.name); } });
        cell.appendChild(delBtn);
      }
      cell.addEventListener('mousedown', (e) => {
        if (e.button === 2) return;
        if (col === 10 || (col === 2 && cfgState.editName === c.name)) return;
        e.preventDefault();
        cfgState.gridEl && cfgState.gridEl.focus();
        if (e.shiftKey) { cfgState.sel.r1 = r; cfgState.sel.c1 = col; }
        else { cfgState.sel = { r0: r, c0: col, r1: r, c1: col }; cfgState.anchor = { r, c: col }; }
        cfgState.drag = true; cfgState.dragging = false;
        paintSel();
      });
      cell.addEventListener('mouseenter', () => {
        if (cfgState.drag && cfgState.gridEl && (cfgState.gridEl.matches(':focus') || true)) {
          if (!inSel(r, col)) { cfgState.sel.r1 = r; cfgState.sel.c1 = col; cfgState.dragging = true; paintSel(); }
        }
      });
      cell.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (col === 2) { cfgState.editName = c.name; renderList(bodyEl); }
        else if (col === 3) openTypePopover(cell, c);
        else if (col === 4) openDistPopover(cell, c);
      });
      cell.addEventListener('click', (e) => {
        e.stopPropagation();
        if (cfgState.dragging) { cfgState.dragging = false; return; }
        if (col === 1) return;
        if (col === 3) { openTypePopover(cell, c); return; }
        if (col === 4) { openDistPopover(cell, c); return; }
        if (col === 8 || col === 9) { cfgToggleCell(c, col); return; }
      });
      cell.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); cfgContextMenu(cell, c); });
      rowEl.appendChild(cell);
    }
    // fill handle on selection bottom-right cell
    if (r === nr.r1) {
      const meta = cols[nr.c1 - 1];
      const handle = h('div', { class: 'cfg-fill', title: t('cfg.fill_hint') });
      handle.addEventListener('mousedown', (e) => {
        e.stopPropagation(); e.preventDefault();
        cfgState.drag = null;
        const src = { ...nr };
        let dst = { ...nr };
        const mv = (ev) => {
          const el = document.elementFromPoint(ev.clientX, ev.clientY);
          const rowEl2 = el && el.closest ? el.closest('.cfg-srow') : null;
          const tr = rowEl2 ? Number(rowEl2.dataset.r) : src.r1;
          dst = { r0: Math.min(src.r0, tr), c0: src.c0, r1: Math.max(src.r1, tr), c1: src.c1 };
          highlightRect(dst);
        };
        const up = async () => {
          document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
          if (dst.r1 > src.r1) { await cfgFill(src, dst); cfgState.sel = { r0: dst.r0, c0: dst.c0, r1: dst.r1, c1: dst.c1 }; paintSel(); }
          else renderList(bodyEl);
        };
        document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
      });
      setTimeout(() => { const rowNode = rowsEl.querySelector(`.cfg-srow[data-r="${r}"]`); if (rowNode) { const cnode = rowNode.querySelector(`.cfg-scell[data-c="${nr.c1}"]`); if (cnode) { cnode.style.position = 'relative'; cnode.appendChild(handle); } } }, 0);
    }
    rowsEl.appendChild(rowEl);
  });
  if (!view.length) rowsEl.appendChild(h('div', { class: 'cfg-empty dim' }, t('cfg.no_match')));

  const shell = h('div', { class: 'cfg-sheet', tabIndex: 0 }, head, rowsEl);
  cfgState.gridEl = shell;
  const foot = h('div', { class: 'cfg-sheet-foot small dim' },
    h('span', {}, t('cfg.total_counts', { n: sc.cols, m: view.length, e: sc.counts.enabled, o: sc.counts.output })),
    h('span', { class: 'grow' }),
    h('span', {}, t('cfg.sel_hint', { r: nr.r1 - nr.r0 + 1, c: nr.c1 - nr.c0 + 1 })),
    h('span', {}, ' · ' + t('cfg.key_hint')));
  const scroller2 = h('div', { class: 'cfg-scroll' }, shell);
  scroller2.scrollTop = scrollTop;
  cfgState.bodyEl = bodyEl;
  bodyEl.append(tb, scroller2, foot);

  function highlightRect(rect) {
    rowsEl.querySelectorAll('.cfg-scell.is-sel').forEach((n) => n.classList.remove('is-sel'));
    rowsEl.querySelectorAll('.cfg-scell').forEach((n) => {
      const rr = Number(n.dataset.r), cc = Number(n.dataset.c);
      if (rr >= rect.r0 && rr <= rect.r1 && cc >= rect.c0 && cc <= rect.c1) n.classList.add('is-sel');
    });
  }
  function paintSel() {
    const n2 = { r0: Math.min(cfgState.sel.r0, cfgState.sel.r1), c0: Math.min(cfgState.sel.c0, cfgState.sel.c1), r1: Math.max(cfgState.sel.r0, cfgState.sel.r1), c1: Math.max(cfgState.sel.c0, cfgState.sel.c1) };
    highlightRect(n2);
    rowsEl.querySelectorAll('.cfg-scell.is-act').forEach((n) => n.classList.remove('is-act'));
    const ac = rowsEl.querySelector(`.cfg-scell[data-r="${cfgState.anchor.r}"][data-c="${cfgState.anchor.c}"]`);
    if (ac) ac.classList.add('is-act');
    const footSel = foot.querySelectorAll('span')[2];
    if (footSel) footSel.textContent = t('cfg.sel_hint', { r: n2.r1 - n2.r0 + 1, c: n2.c1 - n2.c0 + 1 });
  }

  shell.addEventListener('keydown', (e) => {
    if (cfgState.editName || (e.target && e.target.tagName === 'INPUT')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (mod && k.toLowerCase() === 'a') { e.preventDefault(); cfgState.sel = { r0: 1, c0: 1, r1: maxR, c1: cols.length }; cfgState.anchor = { r: 1, c: 1 }; paintSel(); return; }
    if (mod && k.toLowerCase() === 'c') { e.preventDefault(); cfgCopy(false); return; }
    if (mod && k.toLowerCase() === 'x') { e.preventDefault(); cfgCopy(true); return; }
    if (mod && k.toLowerCase() === 'v') { e.preventDefault(); cfgPaste(); return; }
    if (mod && k.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) cfgRedo(); else cfgUndo(); return; }
    if (mod && k.toLowerCase() === 'y') { e.preventDefault(); cfgRedo(); return; }
    if (mod && k.toLowerCase() === 'f') { e.preventDefault(); filterInp.focus(); return; }
    if (k === 'F2') { e.preventDefault(); const c = view[cfgState.anchor.r - 1]; if (c) { cfgState.editName = c.name; renderList(bodyEl); } return; }
    if (k === 'Enter' && cfgState.anchor.c === 2) { e.preventDefault(); const c = view[cfgState.anchor.r - 1]; if (c) { cfgState.editName = c.name; renderList(bodyEl); } return; }
    const dr = k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : 0;
    const dc = k === 'ArrowRight' || k === 'Tab' ? 1 : k === 'ArrowLeft' ? -1 : 0;
    if (dr || dc) {
      e.preventDefault();
      const baseR = e.shiftKey ? cfgState.sel.r1 : cfgState.anchor.r;
      const baseC = e.shiftKey ? cfgState.sel.c1 : cfgState.anchor.c;
      let rr = baseR + dr, cc = baseC + dc;
      if (mod && k === 'ArrowDown') rr = maxR; if (mod && k === 'ArrowUp') rr = 1;
      if (mod && k === 'ArrowRight') cc = cols.length; if (mod && k === 'ArrowLeft') cc = 1;
      rr = clampInt(rr, 1, maxR); cc = clampInt(cc, 1, cols.length);
      if (e.shiftKey) { cfgState.sel.r1 = rr; cfgState.sel.c1 = cc; }
      else { cfgState.sel = { r0: rr, c0: cc, r1: rr, c1: cc }; cfgState.anchor = { r: rr, c: cc }; }
      paintSel();
      const cell = rowsEl.querySelector(`.cfg-scell[data-r="${rr}"][data-c="${cc}"]`);
      if (cell && cell.scrollIntoView) cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    if (k === 'Delete' || k === 'Backspace') {
      e.preventDefault();
      const c = view[cfgState.anchor.r - 1]; if (!c) return;
      const col = cfgState.anchor.c;
      if (col === 3) cfgSetType(c, null);
      else if (col === 8 || col === 9) { if ((col === 8 && c.enabled) || (col === 9 && c.is_output)) cfgToggleCell(c, col); }
    }
  });

  filterInp.addEventListener('input', debounce(() => { cfgState.filter = filterInp.value; renderList(bodyEl); const inp = bodyEl.querySelector('.cfg-filter'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } }, 160));
}
document.addEventListener('mouseup', () => { cfgState.drag = null; });
function clampInt(v, lo, hi) { v = Math.round(Number(v)); if (!Number.isFinite(v)) return lo; return Math.min(hi, Math.max(lo, v)); }

function cfgContextMenu(anchorEl, c) {
  const item = (label, fn) => h('button', { class: 'pop-item', onclick: () => { closePopover(); fn(); } }, label);
  const box = h('div', { style: { width: '200px', padding: '4px' } },
    item(t('common.rename'), () => { cfgState.editName = c.name; if (cfgState.bodyEl) renderList(cfgState.bodyEl); }),
    item(t('cfg.type'), () => openTypePopover(anchorEl, c)),
    item(t('cfg.dist_title'), () => openDistPopover(anchorEl, c)),
    item(c.enabled ? t('cfg.disable') : t('cfg.enable'), () => cfgToggleCell(c, 8)),
    item(c.is_output ? t('cfg.output_off') : t('cfg.output_on'), () => cfgToggleCell(c, 9)),
    item(t('cfg.auto_dist'), () => cfgRunOps([{ t: 'patch', col: c.name, patch: { dist: { dist: 'auto' } }, inv: { dist: c.dist } }])),
    item(t('common.delete'), () => A.deleteColumn(c.name)),
  );
  openPopover(anchorEl, box, { width: 212 });
}

function columnRow(c) {
  // legacy helper kept for compatibility; grid rendering is done in renderList
  return h('div', { class: `cfg-row ${c.enabled ? '' : 'is-disabled'}`, dataset: { col: c.name } });
}

function distChipText(c) {
  const d = c.dist || {};
  if (!d.dist || d.dist === 'auto') return t('cfg.auto');
  if (d.dist === 'empirical') return t('cfg.empirical');
  const label = distLabel(d.dist);
  if (d.params && d.params.length) return `${label}(${d.params.map((x) => Number(x.toFixed(4))).join(', ')})`;
  return label;
}

const TYPE_OPTS = [
  ['__auto__', null], ['numeric', 'type.numeric'], ['categorical', 'type.categorical'], ['datetime', 'type.datetime'], ['bool', 'type.bool'],
];
function openTypePopover(anchor, c) {
  const content = h('div', {},
    h('div', { class: 'cap', style: { padding: '2px 6px 6px' } }, t('cfg.type')),
    h('div', { class: 'pop-list' }, TYPE_OPTS.map(([v, key]) => {
      const cur = v === '__auto__' ? !c.user_override : c.user_override === v;
      return h('button', { class: `pop-item ${cur ? 'is-on' : ''}`, onclick: async () => { closePopover(); await A.updateColumn(c.name, { type_override: v === '__auto__' ? null : v }); } },
        h('span', {}, v === '__auto__' ? (getLang() === 'en' ? 'Auto detect' : '自动识别') : t(key)), cur ? h('span', { html: icon('check', 13) }) : null);
    })));
  openPopover(anchor, content, { width: 200 });
}

function openDistPopover(anchor, c) {
  let pending = (c.dist && c.dist.dist && c.dist.dist !== 'auto') ? c.dist.dist : 'auto';
  let pendingParams = (c.dist && c.dist.params) ? c.dist.params.slice() : null;
  const search = h('input', { class: 'input', placeholder: t('cfg.dist_search'), style: { height: '28px', fontSize: '12px' } });
  const listEl = h('div', { class: 'pop-list' });
  const paramWrap = h('div', { class: 'pop-params' });
  const errEl = h('div', { class: 'field__err', hidden: true });
  const wrap = h('div', { style: { width: '286px' } },
    h('div', { class: 'cap', style: { padding: '2px 4px 4px' } }, t('cfg.dist_title')),
    h('div', { class: 'field__box', style: { height: '30px' } }, h('span', { html: icon('search', 14) }), search),
    listEl, paramWrap, errEl,
    h('div', { class: 'pop-actions' },
      h('button', { class: 'btn btn--sm btn--ghost', onclick: () => closePopover() }, t('common.cancel')),
      h('button', { class: 'btn btn--sm btn--primary', onclick: apply }, t('cfg.dist_ok'))));

  function options() {
    const q = search.value.trim().toLowerCase();
    const arr = [{ id: 'auto', label: t('cfg.auto'), sub: 'auto' }, { id: 'empirical', label: t('cfg.empirical'), sub: 'bootstrap' }]
      .concat(DIST_KEYS.map((k) => ({ id: k, label: distLabel(k), sub: k })));
    if (!q) return arr;
    return arr.filter((o) => o.label.toLowerCase().includes(q) || o.id.includes(q) || (DIST_ZH[o.id] || '').includes(q));
  }
  function renderList() {
    clear(listEl);
    for (const o of options()) {
      listEl.appendChild(h('button', { class: `pop-item ${pending === o.id ? 'is-on' : ''}`, onclick: () => { pending = o.id; if (o.id !== 'auto' && o.id !== 'empirical') { if (!pendingParams || pendingParams.length !== DIST_PARAMS[o.id].length) pendingParams = null; } renderList(); renderParams(); } },
        h('span', {}, o.label), h('small', {}, o.sub)));
    }
  }
  function renderParams() {
    clear(paramWrap);
    errEl.hidden = true;
    if (pending === 'auto' || pending === 'empirical') return;
    const names = DIST_PARAMS[pending] || [];
    const cur = pendingParams || (c.dist && c.dist.dist === pending && c.dist.params ? c.dist.params : names.map(() => ''));
    names.forEach((nm, i) => {
      const inp = h('input', { class: 'input num', value: cur[i] === '' || cur[i] === undefined || cur[i] === null ? '' : String(cur[i]), placeholder: nm, 'aria-label': nm });
      inp.dataset.idx = String(i);
      paramWrap.appendChild(h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', { class: 'mono', style: { fontSize: '11px' } }, nm)), h('div', { class: 'field__box' }, inp)));
    });
    paramWrap.appendChild(h('div', { class: 'field--wide small dim', style: { gridColumn: '1 / -1' } }, getLang() === 'en' ? 'Leave empty to auto-fit this distribution' : '留空则对该列数据自动拟合该分布'));
  }
  function apply() {
    closePopover();
    if (pending === 'auto') { A.updateColumn(c.name, { dist: { dist: 'auto' } }); return; }
    if (pending === 'empirical') { A.updateColumn(c.name, { dist: { dist: 'empirical' } }); return; }
    const inputs = Array.from(paramWrap.querySelectorAll('input'));
    const vals = [];
    for (const inp of inputs) {
      const raw = inp.value.trim();
      if (raw === '') continue;
      const v = parseNum(raw);
      if (!Number.isFinite(v)) { errEl.hidden = false; errEl.textContent = `${t('params.fix')}: ${inp.placeholder}`; return; }
      vals.push(v);
    }
    const params = vals.length === 0 ? null : vals;
    if (params && params.length !== (DIST_PARAMS[pending] || []).length) {
      errEl.hidden = false;
      errEl.textContent = `${t('cfg.dist_params')}: ${(DIST_PARAMS[pending] || []).join(', ')}`;
      errEl.style.display = 'block';
      return;
    }
    A.updateColumn(c.name, { dist: { dist: pending, params } }).then((ok) => { if (ok) toast(t('toast.dist_applied'), 'ok'); });
  }
  search.addEventListener('input', debounce(() => renderList(), 80));
  renderList();
  renderParams();
  openPopover(anchor, wrap, { width: 300 });
}
