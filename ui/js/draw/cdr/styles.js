// V6.2 D1: CorelDRAW object style library & document-level named color styles.
// Pure module: document state lives in draw.js; all reads/writes go through cdrCtx.

/** Built-in object styles (fill / outline / opacity / text combinations). */
export const PRESET_OBJECT_STYLES = [
  { id: 'os_1', name: '标题强调', fill: '#2e9e5b', fillOn: true, stroke: '#0f172a', strokeWidth: 2, dash: 'solid',
    opacity: 1, text: { font: 'msyh', size: 20, bold: true, color: '#0f172a' } },
  { id: 'os_2', name: '正文标准', fill: '#bfdbfe', fillOn: true, stroke: '#0f172a', strokeWidth: 2, dash: 'solid',
    opacity: 1, text: { font: 'msyh', size: 14, bold: false, color: '#0f172a' } },
  { id: 'os_3', name: '标注虚线', fill: '#fef3c7', fillOn: true, stroke: '#b45309', strokeWidth: 2, dash: 'dashed',
    opacity: 1, text: { font: 'msyh', size: 12, bold: false, color: '#92400e' } },
  { id: 'os_4', name: '透明高亮', fill: '#fde68a', fillOn: true, stroke: '#d97706', strokeWidth: 1, dash: 'solid',
    opacity: 0.55, text: { font: 'msyh', size: 14, bold: false, color: '#92400e' } },
  { id: 'os_5', name: '深色描边', fill: 'none', fillOn: false, stroke: '#0f172a', strokeWidth: 4, dash: 'solid',
    opacity: 1, text: { font: 'simhei', size: 16, bold: true, color: '#0f172a' } },
  { id: 'os_6', name: '品牌蓝框', fill: '#dbeafe', fillOn: true, stroke: '#2563eb', strokeWidth: 3, dash: 'solid',
    opacity: 1, text: { font: 'msyh', size: 16, bold: true, color: '#1e40af' } },
  { id: 'os_7', name: '点线辅助', fill: 'none', fillOn: false, stroke: '#64748b', strokeWidth: 1, dash: 'dotted',
    opacity: 0.8, text: { font: 'consolas', size: 11, bold: false, color: '#475569' } },
  { id: 'os_8', name: '警示红标', fill: '#fee2e2', fillOn: true, stroke: '#dc2626', strokeWidth: 3, dash: 'solid',
    opacity: 1, text: { font: 'msyh', size: 15, bold: true, color: '#991b1b' } },
];

/** Built-in document-level named color styles. */
export const DEFAULT_COLOR_STYLES = [
  { name: '品牌绿', color: '#2e9e5b' },
  { name: '深墨', color: '#0f172a' },
  { name: '强调蓝', color: '#2563eb' },
  { name: '警示红', color: '#dc2626' },
];

const COLOR_STYLE_RE = /^colorStyle:(.+)$/;
const HEX_RE = /^#[0-9a-f]{6}$/i;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function hex(v, fallback = '#0f172a') { const s = String(v === undefined || v === null ? '' : v).trim(); return HEX_RE.test(s) ? s : fallback; }
function plain(v) { return JSON.parse(JSON.stringify(v)); }

/** Normalize persisted `objectStyles` array; tolerates missing keys in older files. */
export function normalizeObjectStyles(raw) {
  if (!Array.isArray(raw) || !raw.length) return plain(PRESET_OBJECT_STYLES);
  const out = [];
  const ids = new Set();
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    let id = String(r.id || '').slice(0, 64) || `os_${out.length + 1}`;
    while (ids.has(id)) id = `${id}_${out.length + 1}`;
    ids.add(id);
    const tx = r.text && typeof r.text === 'object' ? r.text : {};
    out.push({
      id,
      name: String(r.name || id).slice(0, 80),
      fill: r.fill === 'none' ? 'none' : hex(r.fill, '#bfdbfe'),
      fillOn: r.fillOn === undefined ? r.fill !== 'none' : !!r.fillOn,
      stroke: r.stroke === 'none' ? 'none' : hex(r.stroke, '#0f172a'),
      strokeWidth: clamp(Number(r.strokeWidth) || 2, 0.5, 32),
      dash: ['solid', 'dashed', 'dotted'].includes(r.dash) ? r.dash : 'solid',
      opacity: clamp(Number(r.opacity === undefined ? 1 : r.opacity) || 0.05, 0.05, 1),
      text: {
        font: String(tx.font || 'msyh'),
        size: clamp(Number(tx.size) || 14, 7, 96),
        bold: !!tx.bold,
        color: hex(tx.color, '#0f172a'),
      },
    });
  }
  return out.length ? out : plain(PRESET_OBJECT_STYLES);
}

/** Normalize persisted `colorStyles` array (document-level named colors). */
export function normalizeColorStyles(raw) {
  if (!Array.isArray(raw)) return plain(DEFAULT_COLOR_STYLES);
  const out = [];
  const names = new Set();
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const name = String(r.name || '').trim().slice(0, 80);
    if (!name || names.has(name)) continue;
    names.add(name);
    out.push({ name, color: hex(r.color, '#2e9e5b') });
  }
  return out;
}

/**
 * Resolve a shape fill/stroke value. `colorStyle:<name>` maps to the document-level
 * named color so every referencing object updates together on a single color change.
 */
export function resolveColor(sh, target, ctx = null) {
  const raw = sh && sh[target];
  if (typeof raw !== 'string') return raw;
  const m = raw.match(COLOR_STYLE_RE);
  if (!m) return raw;
  const list = ctx && Array.isArray(ctx.colorStylesRef) ? ctx.colorStylesRef : [];
  const found = list.find((c) => c && c.name === m[1]);
  return found ? found.color : '#000000';
}

/** Iterate shapes on every page (plus active mirror) for document-wide reference updates. */
function allShapes(ctx) {
  const seen = new Set();
  const out = [];
  const visit = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const sh of arr) if (sh && !seen.has(sh)) { seen.add(sh); out.push(sh); }
  };
  visit(ctx.shapesRef);
  for (const pg of (ctx.pagesRef || [])) visit(pg && pg.shapes);
  return out;
}

/** Derive an object style payload from the current selection, falling back to defaults. */
function objectStyleFromSelection(ctx) {
  const sh = ctx.primary && ctx.primary();
  if (!sh) {
    return { fill: '#bfdbfe', fillOn: true, stroke: '#0f172a', strokeWidth: 3, dash: 'solid',
      opacity: 1, text: { font: 'msyh', size: 14, bold: false, color: '#0f172a' } };
  }
  return {
    fill: sh.fill === 'none' ? 'none' : hex(resolveColor(sh, 'fill', ctx), '#bfdbfe'),
    fillOn: sh.fill !== 'none' && !!sh.fill,
    stroke: sh.stroke === 'none' ? 'none' : hex(resolveColor(sh, 'stroke', ctx), '#0f172a'),
    strokeWidth: clamp(Number(sh.width) || 2, 0.5, 32),
    dash: ['solid', 'dashed', 'dotted'].includes(sh.dash) ? sh.dash : 'solid',
    opacity: clamp(Number(sh.opacity === undefined ? 1 : sh.opacity) || 0.05, 0.05, 1),
    text: {
      font: String(sh.font || 'msyh'),
      size: clamp(Number(sh.size) || 14, 7, 96),
      bold: !!sh.bold,
      color: hex(resolveColor(sh, 'stroke', ctx), '#0f172a'),
    },
  };
}

/** Create a new object style from the current selection (one undo step). */
export function createObjectStyle(ctx, opts = {}) {
  if (!ctx) return null;
  const before = ctx.snapshot();
  const list = ctx.objectStylesRef || [];
  let n = list.length + 1;
  let id = `os_${n}`;
  while (list.some((s) => s.id === id)) id = `os_${++n}`;
  const derived = objectStyleFromSelection(ctx);
  const style = {
    id,
    name: String(opts.name || `${ctx.t('cdr.objstyle_new')} ${n}`).slice(0, 80),
    fill: opts.fill !== undefined ? opts.fill : derived.fill,
    fillOn: opts.fillOn !== undefined ? !!opts.fillOn : derived.fillOn,
    stroke: opts.stroke !== undefined ? opts.stroke : derived.stroke,
    strokeWidth: opts.strokeWidth !== undefined ? clamp(Number(opts.strokeWidth) || 2, 0.5, 32) : derived.strokeWidth,
    dash: opts.dash || derived.dash,
    opacity: opts.opacity !== undefined ? clamp(Number(opts.opacity) || 1, 0.05, 1) : derived.opacity,
    text: Object.assign({}, derived.text, opts.text && typeof opts.text === 'object' ? opts.text : {}),
  };
  const normalized = normalizeObjectStyles([...list, style]).find((s) => s.id === id) || style;
  ctx.objectStylesRef = [...list, normalized];
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return normalized;
}

/** Apply an object style to all editable selected shapes (one undo step). */
export function applyObjectStyle(id, ctx) {
  if (!ctx) return false;
  const preset = (ctx.objectStylesRef || []).find((s) => s.id === id);
  if (!preset) { ctx.flash(ctx.t('cdr.objstyle_missing'), true); return false; }
  const items = ctx.editableSelection ? ctx.editableSelection() : [];
  if (!items.length) { ctx.flash(ctx.t('cdr.objstyle_none'), true); return false; }
  const before = ctx.snapshot();
  for (const sh of items) {
    sh.objectStyleId = preset.id;
    sh.fill = preset.fillOn ? preset.fill : 'none';
    sh.stroke = preset.stroke || 'none';
    sh.width = preset.strokeWidth;
    sh.dash = preset.dash;
    sh.opacity = preset.opacity;
    if (sh.type === 'text' && preset.text) {
      sh.font = preset.text.font;
      sh.size = preset.text.size;
      sh.bold = !!preset.text.bold;
      sh.stroke = preset.text.color || preset.stroke;
    }
  }
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Update an existing object style from the current primary selection (one undo step). */
export function updateObjectStyle(id, ctx) {
  if (!ctx) return false;
  const list = ctx.objectStylesRef || [];
  const idx = list.findIndex((s) => s.id === id);
  if (idx < 0) { ctx.flash(ctx.t('cdr.objstyle_missing'), true); return false; }
  if (!(ctx.primary && ctx.primary())) { ctx.flash(ctx.t('cdr.objstyle_none'), true); return false; }
  const before = ctx.snapshot();
  const derived = objectStyleFromSelection(ctx);
  const next = list.slice();
  next[idx] = Object.assign({}, next[idx], derived, { id: next[idx].id, name: next[idx].name });
  ctx.objectStylesRef = next;
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Delete an object style and clear dangling `objectStyleId` references (one undo step). */
export function deleteObjectStyle(id, ctx) {
  if (!ctx) return false;
  const list = ctx.objectStylesRef || [];
  if (!list.some((s) => s.id === id)) { ctx.flash(ctx.t('cdr.objstyle_missing'), true); return false; }
  const before = ctx.snapshot();
  ctx.objectStylesRef = list.filter((s) => s.id !== id);
  for (const sh of allShapes(ctx)) if (sh.objectStyleId === id) delete sh.objectStyleId;
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Rename an object style (one undo step). */
export function renameObjectStyle(id, name, ctx) {
  if (!ctx) return false;
  const clean = String(name || '').trim().slice(0, 80);
  if (!clean) return false;
  const list = ctx.objectStylesRef || [];
  if (!list.some((s) => s.id === id)) return false;
  const before = ctx.snapshot();
  ctx.objectStylesRef = list.map((s) => (s.id === id ? { ...s, name: clean } : s));
  ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Add a document-level named color style (one undo step). */
export function addColorStyle(name, color, ctx) {
  if (!ctx) return false;
  const clean = String(name || '').trim().slice(0, 80);
  if (!clean) { ctx.flash(ctx.t('cdr.colorstyle_missing'), true); return false; }
  const list = ctx.colorStylesRef || [];
  if (list.some((c) => c.name === clean)) { ctx.flash(ctx.t('cdr.colorstyle_exists'), true); return false; }
  const sh = ctx.primary && ctx.primary();
  const fallback = sh ? hex(resolveColor(sh, 'fill', ctx), '#2e9e5b') : '#2e9e5b';
  const value = hex(color === undefined || color === null || color === '' ? fallback : color, fallback);
  const before = ctx.snapshot();
  ctx.colorStylesRef = [...list, { name: clean, color: value }];
  ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Change a named color style; every `colorStyle:<name>` reference updates immediately (one undo step). */
export function setColorStyle(name, color, ctx) {
  if (!ctx) return false;
  const list = ctx.colorStylesRef || [];
  const idx = list.findIndex((c) => c.name === name);
  if (idx < 0) { ctx.flash(ctx.t('cdr.colorstyle_missing'), true); return false; }
  const value = hex(color, list[idx].color);
  const before = ctx.snapshot();
  const next = list.slice();
  next[idx] = { ...next[idx], color: value };
  ctx.colorStylesRef = next;
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Rename a named color style and rewrite all references across pages (one undo step). */
export function renameColorStyle(oldName, newName, ctx) {
  if (!ctx) return false;
  const clean = String(newName || '').trim().slice(0, 80);
  if (!clean || clean === oldName) return false;
  const list = ctx.colorStylesRef || [];
  if (!list.some((c) => c.name === oldName) || list.some((c) => c.name === clean)) return false;
  const before = ctx.snapshot();
  ctx.colorStylesRef = list.map((c) => (c.name === oldName ? { ...c, name: clean } : c));
  const oldRef = `colorStyle:${oldName}`, newRef = `colorStyle:${clean}`;
  for (const sh of allShapes(ctx)) {
    if (sh.fill === oldRef) sh.fill = newRef;
    if (sh.stroke === oldRef) sh.stroke = newRef;
  }
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Delete a named color style and materialize references as literal hex (one undo step). */
export function deleteColorStyle(name, ctx) {
  if (!ctx) return false;
  const list = ctx.colorStylesRef || [];
  const found = list.find((c) => c.name === name);
  if (!found) { ctx.flash(ctx.t('cdr.colorstyle_missing'), true); return false; }
  const before = ctx.snapshot();
  ctx.colorStylesRef = list.filter((c) => c.name !== name);
  const ref = `colorStyle:${name}`;
  for (const sh of allShapes(ctx)) {
    if (sh.fill === ref) sh.fill = found.color;
    if (sh.stroke === ref) sh.stroke = found.color;
  }
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Render the two style lists inside the style docker (never called from snapshot). */
export function syncPanels(ctx) {
  if (!ctx || !ctx.qs) return;
  const h = ctx.h, t = ctx.t;
  const osList = ctx.qs('#v62-os-list'), csList = ctx.qs('#v62-cs-list');
  const hasSel = !!(ctx.primary && ctx.primary());
  const osApply = ctx.qs('#v62-os-apply'), osUpdate = ctx.qs('#v62-os-update');
  if (osApply) osApply.disabled = !hasSel;
  if (osUpdate) osUpdate.disabled = !hasSel;
  const sh = ctx.primary ? ctx.primary() : null;
  if (osList) {
    const activeId = (sh && sh.objectStyleId) || '';
    clearEl(osList);
    const list = ctx.objectStylesRef || [];
    if (!list.length) osList.appendChild(h('div', { class: 'v62-style-empty' }, t('cdr.objstyle_empty')));
    for (const st of list) {
      const sw = h('span', { class: 'v62-style-chip' });
      sw.style.background = st.fillOn ? st.fill : 'transparent';
      sw.style.borderColor = st.stroke === 'none' ? 'transparent' : st.stroke;
      const row = h('button', {
        class: `v62-style-row ${st.id === activeId ? 'is-on' : ''}`,
        type: 'button', dataset: { objstyleId: st.id }, title: st.name,
      }, sw, h('span', { class: 'v62-style-name' }, st.name),
        h('span', { class: 'v62-style-ops' },
          h('i', { class: 'v62-style-op', dataset: { osAct: 'apply' }, title: t('cdr.objstyle_apply') }, '✓'),
          h('i', { class: 'v62-style-op', dataset: { osAct: 'update' }, title: t('cdr.objstyle_update') }, '↻'),
          h('i', { class: 'v62-style-op', dataset: { osAct: 'delete' }, title: t('cdr.objstyle_delete') }, '×')));
      osList.appendChild(row);
    }
  }
  if (csList) {
    clearEl(csList);
    const list = ctx.colorStylesRef || [];
    if (!list.length) csList.appendChild(h('div', { class: 'v62-style-empty' }, t('cdr.colorstyle_empty')));
    for (const cs of list) {
      const col = h('span', { class: 'v62-cs-chip' });
      col.style.background = cs.color;
      csList.appendChild(h('div', { class: 'v62-cs-row', dataset: { colorstyleName: cs.name } },
        col, h('span', { class: 'v62-style-name' }, cs.name),
        h('span', { class: 'v62-style-val mono' }, cs.color),
        h('span', { class: 'v62-style-ops' },
          h('i', { class: 'v62-style-op', dataset: { csAct: 'set' }, title: t('cdr.colorstyle_set') }, '✎'),
          h('i', { class: 'v62-style-op', dataset: { csAct: 'rename' }, title: t('cdr.colorstyle_rename') }, '✎'),
          h('i', { class: 'v62-style-op', dataset: { csAct: 'delete' }, title: t('cdr.colorstyle_delete') }, '×'))));
    }
  }
  const csName = ctx.qs('#v62-cs-name'), csColor = ctx.qs('#v62-cs-color');
  if (csColor && sh && !document.activeElement?.closest?.('#v62-cs-panel')) {
    csColor.value = hex(resolveColor(sh, 'fill', ctx), '#2e9e5b');
  }
  if (csName && document.activeElement !== csName) csName.value = '';
}

function clearEl(el) { while (el.firstChild) el.removeChild(el.firstChild); }

/** Bind the style docker sub-tabs and CRUD controls; never calls switchDocker. */
export function mount(ctx) {
  if (!ctx || !ctx.qs) return;
  window.__cdrStylesCtx = ctx;
  const subs = Array.from(document.querySelectorAll('[data-docker-sub]'));
  const panels = Array.from(document.querySelectorAll('[data-docker-sub-panel]'));
  const selectSub = (name) => {
    for (const b of subs) b.classList.toggle('is-on', b.dataset.dockerSub === name);
    for (const p of panels) p.hidden = p.dataset.dockerSubPanel !== name;
    syncPanels(ctx);
  };
  for (const b of subs) b.addEventListener('click', () => selectSub(b.dataset.dockerSub));

  const osList = ctx.qs('#v62-os-list');
  if (osList) {
    osList.addEventListener('click', (e) => {
      const op = e.target.closest('[data-os-act]');
      const row = e.target.closest('[data-objstyle-id]');
      if (!row) return;
      const id = row.dataset.objstyleId;
      const act = op ? op.dataset.osAct : 'apply';
      if (act === 'apply') applyObjectStyle(id, ctx);
      else if (act === 'update') updateObjectStyle(id, ctx);
      else if (act === 'delete') deleteObjectStyle(id, ctx);
    });
  }
  const on = (sel, fn) => { const el = ctx.qs(sel); if (el) el.addEventListener('click', fn); };
  on('#v62-os-create', () => {
    const st = createObjectStyle(ctx);
    if (st) ctx.flash(ctx.t('cdr.objstyle_created'));
  });
  on('#v62-os-apply', () => {
    const sh = ctx.primary && ctx.primary();
    const id = (sh && sh.objectStyleId) || (ctx.objectStylesRef || [])[0]?.id;
    if (id) applyObjectStyle(id, ctx);
  });
  on('#v62-os-update', () => {
    const sh = ctx.primary && ctx.primary();
    const id = sh && sh.objectStyleId;
    if (id) updateObjectStyle(id, ctx);
    else ctx.flash(ctx.t('cdr.objstyle_missing'), true);
  });
  on('#v62-os-delete', () => {
    const sh = ctx.primary && ctx.primary();
    const id = (sh && sh.objectStyleId) || (ctx.objectStylesRef || [])[0]?.id;
    if (id) deleteObjectStyle(id, ctx);
  });
  on('#v62-os-rename', () => {
    const input = ctx.qs('#v62-os-name');
    const sh = ctx.primary && ctx.primary();
    const id = sh && sh.objectStyleId;
    if (input && id && renameObjectStyle(id, input.value, ctx)) input.value = '';
    else ctx.flash(ctx.t('cdr.objstyle_missing'), true);
  });

  const csList = ctx.qs('#v62-cs-list');
  if (csList) {
    csList.addEventListener('click', (e) => {
      const op = e.target.closest('[data-cs-act]');
      const row = e.target.closest('[data-colorstyle-name]');
      if (!row) return;
      const name = row.dataset.colorstyleName;
      const act = op ? op.dataset.csAct : '';
      if (act === 'set') {
        const col = ctx.qs('#v62-cs-color');
        if (col) { col.dataset.selectedName = name; setColorStyle(name, col.value, ctx); }
      } else if (act === 'rename') {
        const input = ctx.qs('#v62-cs-name');
        if (input && input.value.trim()) renameColorStyle(name, input.value.trim(), ctx);
        else ctx.flash(ctx.t('cdr.colorstyle_missing'), true);
      } else if (act === 'delete') {
        deleteColorStyle(name, ctx);
      }
    });
  }
  on('#v62-cs-add', () => {
    const name = ctx.qs('#v62-cs-name'), col = ctx.qs('#v62-cs-color');
    if (name && name.value.trim()) {
      if (addColorStyle(name.value.trim(), col ? col.value : undefined, ctx)) name.value = '';
    } else ctx.flash(ctx.t('cdr.colorstyle_missing'), true);
  });
  on('#v62-cs-set', () => {
    const name = ctx.qs('#v62-cs-name'), col = ctx.qs('#v62-cs-color');
    if (name && name.value.trim() && col) setColorStyle(name.value.trim(), col.value, ctx);
    else ctx.flash(ctx.t('cdr.colorstyle_missing'), true);
  });
  on('#v62-cs-rename', () => {
    const input = ctx.qs('#v62-cs-name');
    const sel = ctx.qs('#v62-cs-color');
    const oldName = sel && sel.dataset.selectedName ? sel.dataset.selectedName : '';
    if (input && oldName && input.value.trim()) renameColorStyle(oldName, input.value.trim(), ctx);
    else ctx.flash(ctx.t('cdr.colorstyle_missing'), true);
  });
  on('#v62-cs-delete', () => {
    const name = ctx.qs('#v62-cs-name');
    if (name && name.value.trim()) deleteColorStyle(name.value.trim(), ctx);
    else ctx.flash(ctx.t('cdr.colorstyle_missing'), true);
  });
  selectSub('fill');
}
