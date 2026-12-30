// V6.2 D1 + V6.3 D3: CorelDRAW object style library, named color styles and style inheritance.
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
const STYLE_FIELDS = ['fill', 'fillOn', 'stroke', 'strokeWidth', 'dash', 'opacity', 'text'];
const TEXT_FIELDS = ['font', 'size', 'bold', 'color'];
const MAX_STYLE_DEPTH = 8;
const BASE_STYLE = {
  fill: '#bfdbfe', fillOn: true, stroke: '#0f172a', strokeWidth: 2, dash: 'solid', opacity: 1,
  text: { font: 'msyh', size: 14, bold: false, color: '#0f172a' },
};

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function hex(v, fallback = '#0f172a') { const s = String(v === undefined || v === null ? '' : v).trim(); return HEX_RE.test(s) ? s : fallback; }
function plain(v) { return JSON.parse(JSON.stringify(v)); }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

function normTextField(tx) {
  const t = tx && typeof tx === 'object' ? tx : {};
  return {
    font: String(t.font || 'msyh'),
    size: clamp(Number(t.size) || 14, 7, 96),
    bold: !!t.bold,
    color: hex(t.color, '#0f172a'),
  };
}
/** Full normalized style fields (V6.2 standalone styles keep the exact same shape). */
function normStyleFields(r) {
  return {
    fill: r.fill === 'none' ? 'none' : hex(r.fill, '#bfdbfe'),
    fillOn: r.fillOn === undefined ? r.fill !== 'none' : !!r.fillOn,
    stroke: r.stroke === 'none' ? 'none' : hex(r.stroke, '#0f172a'),
    strokeWidth: clamp(Number(r.strokeWidth) || 2, 0.5, 32),
    dash: ['solid', 'dashed', 'dotted'].includes(r.dash) ? r.dash : 'solid',
    opacity: clamp(Number(r.opacity === undefined ? 1 : r.opacity) || 0.05, 0.05, 1),
    text: normTextField(r.text),
  };
}
/** Derived styles store ONLY explicitly provided whitelist fields (overrides). */
function normStyleOverrides(r) {
  const out = {};
  if (r.fill !== undefined) out.fill = r.fill === 'none' ? 'none' : hex(r.fill, '#bfdbfe');
  if (r.fillOn !== undefined) out.fillOn = !!r.fillOn;
  if (r.stroke !== undefined) out.stroke = r.stroke === 'none' ? 'none' : hex(r.stroke, '#0f172a');
  if (r.strokeWidth !== undefined) out.strokeWidth = clamp(Number(r.strokeWidth) || 2, 0.5, 32);
  if (r.dash !== undefined) out.dash = ['solid', 'dashed', 'dotted'].includes(r.dash) ? r.dash : 'solid';
  if (r.opacity !== undefined) out.opacity = clamp(Number(r.opacity) || 1, 0.05, 1);
  if (r.text && typeof r.text === 'object') {
    const tx = {};
    for (const k of TEXT_FIELDS) if (r.text[k] !== undefined) tx[k] = normTextField(r.text)[k];
    if (Object.keys(tx).length) out.text = tx;
  }
  return out;
}
function pickFields(st) {
  const out = {};
  for (const k of STYLE_FIELDS) if (st && st[k] !== undefined) out[k] = plain(st[k]);
  return out;
}
function mergeStyles(base, overrides) {
  return { ...base, ...overrides, text: { ...(base.text || {}), ...(overrides.text || {}) } };
}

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
    const parent = typeof r.parent === 'string' && r.parent.trim() ? r.parent.trim().slice(0, 64) : null;
    const style = {
      id,
      name: String(r.name || id).slice(0, 80),
      folder: !!r.folder,
      parent,
      ...(parent ? normStyleOverrides(r) : normStyleFields(r)),
    };
    out.push(style);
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

/** Keep only whitelist fields that differ from `base` (used for derived overrides). */
export function diffStyle(derived, base = {}) {
  const out = {};
  for (const k of STYLE_FIELDS) {
    if (!derived || derived[k] === undefined) continue;
    if (k === 'text') {
      if (!derived.text || typeof derived.text !== 'object') continue;
      const tx = {};
      for (const tk of TEXT_FIELDS) {
        if (derived.text[tk] !== undefined && !same(derived.text[tk], base.text && base.text[tk])) tx[tk] = derived.text[tk];
      }
      if (Object.keys(tx).length) out.text = tx;
    } else if (!same(derived[k], base[k])) {
      out[k] = derived[k];
    }
  }
  return out;
}

/**
 * Recursively resolve a style along its `parent` chain; child overrides parent.
 * Cycle or depth > 8 flashes a localized warning and returns null without state changes.
 */
export function resolveObjectStyle(id, ctx = null) {
  const list = (ctx && ctx.objectStylesRef) || [];
  const seen = new Set();
  let merged = {};
  let cur = id;
  let depth = 0;
  while (cur && depth < MAX_STYLE_DEPTH) {
    if (seen.has(cur)) {
      if (ctx && ctx.flash) ctx.flash(ctx.t('cdr.objstyle_cycle'), true);
      return null;
    }
    seen.add(cur);
    const st = list.find((s) => s && s.id === cur);
    if (!st) break;
    merged = mergeStyles(pickFields(st), merged);
    cur = st.parent || null;
    depth++;
  }
  if (cur && depth >= MAX_STYLE_DEPTH) {
    if (ctx && ctx.flash) ctx.flash(ctx.t('cdr.objstyle_depth'), true);
    return null;
  }
  return mergeStyles(plain(BASE_STYLE), merged);
}

/** Pre-validate a reparent operation against self-reference, descendant cycles and depth > 8. */
export function checkInheritance(list, id, parent) {
  if (!parent) return { ok: true, reason: '' };
  if (parent === id) return { ok: false, reason: 'cycle' };
  const byId = new Map((list || []).map((s) => [s.id, s]));
  if (!byId.has(parent)) return { ok: false, reason: 'missing' };
  const seen = new Set();
  let cur = parent, depth = 1;
  while (cur) {
    if (cur === id || seen.has(cur)) return { ok: false, reason: 'cycle' };
    seen.add(cur);
    const st = byId.get(cur);
    if (!st) break;
    cur = st.parent || null;
    depth++;
    if (depth > MAX_STYLE_DEPTH) return { ok: false, reason: 'depth' };
  }
  let c2 = id, d2 = 1;
  const seen2 = new Set();
  while (c2 && byId.get(c2) && byId.get(c2).parent) {
    if (seen2.has(c2)) return { ok: false, reason: 'cycle' };
    seen2.add(c2);
    c2 = byId.get(c2).parent;
    d2++;
    if (d2 + seen.size > MAX_STYLE_DEPTH) return { ok: false, reason: 'depth' };
  }
  return { ok: true, reason: '' };
}

/** All descendant style IDs of `rootId`, including root (cycle-safe). */
export function descendantsOf(list, rootId) {
  const ids = new Set([rootId]);
  const queue = [rootId];
  while (queue.length) {
    const cur = queue.shift();
    for (const st of (list || [])) {
      if (st && st.parent === cur && !ids.has(st.id)) {
        ids.add(st.id);
        queue.push(st.id);
        if (ids.size > 64) break;
      }
    }
  }
  return ids;
}

/** Apply resolved style attributes to a single shape (V6.2 copy semantics). */
export function applyResolvedToShape(sh, preset) {
  sh.objectStyleId = preset.id || sh.objectStyleId;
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

/**
 * Replay resolved styles onto every shape referencing `rootId` or any of its descendants.
 * Caller wraps this in a single snapshot → commitHistory pair (U312 one-step undo).
 */
export function propagateStyleTree(ctx, rootId) {
  if (!ctx || !rootId) return 0;
  const list = ctx.objectStylesRef || [];
  const ids = descendantsOf(list, rootId);
  let count = 0;
  for (const sh of allShapes(ctx)) {
    if (!sh.objectStyleId || !ids.has(sh.objectStyleId)) continue;
    const resolved = resolveObjectStyle(sh.objectStyleId, ctx);
    if (!resolved) continue;
    applyResolvedToShape(sh, { ...resolved, id: sh.objectStyleId });
    count++;
  }
  return count;
}

/** Create a new object style from the current selection (one undo step). */
export function createObjectStyle(ctx, opts = {}) {
  if (!ctx) return null;
  const list = ctx.objectStylesRef || [];
  let n = list.length + 1;
  let id = `os_${n}`;
  while (list.some((s) => s.id === id)) id = `os_${++n}`;
  const parent = typeof opts.parent === 'string' && opts.parent ? opts.parent : null;
  if (parent) {
    const probe = checkInheritance([...list, { id, parent }], id, parent);
    if (!probe.ok || !resolveObjectStyle(parent, ctx)) {
      ctx.flash(ctx.t(probe.reason === 'depth' ? 'cdr.objstyle_depth' : 'cdr.objstyle_cycle'), true);
      return null;
    }
  }
  const before = ctx.snapshot();
  // Derived styles record ONLY explicit opts overrides (U311); standalone styles copy the selection (V6.2).
  const candidate = parent ? {} : objectStyleFromSelection(ctx);
  for (const k of STYLE_FIELDS) if (opts[k] !== undefined) candidate[k] = opts[k];
  const base = parent ? resolveObjectStyle(parent, ctx) : {};
  const fields = parent ? diffStyle(candidate, base) : normStyleFields(candidate);
  const style = normalizeObjectStyles([...list, {
    id, name: String(opts.name || `${ctx.t('cdr.objstyle_new')} ${n}`).slice(0, 80),
    parent, folder: !!opts.folder, ...fields,
  }]).find((s) => s.id === id);
  ctx.objectStylesRef = [...list, style];
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return style;
}

/** Apply an object style to all editable selected shapes (one undo step). */
export function applyObjectStyle(id, ctx) {
  if (!ctx) return false;
  const preset = resolveObjectStyle(id, ctx);
  if (!preset) {
    if (!(ctx.objectStylesRef || []).some((s) => s.id === id)) ctx.flash(ctx.t('cdr.objstyle_missing'), true);
    return false;
  }
  const items = ctx.editableSelection ? ctx.editableSelection() : [];
  if (!items.length) { ctx.flash(ctx.t('cdr.objstyle_none'), true); return false; }
  const before = ctx.snapshot();
  for (const sh of items) applyResolvedToShape(sh, { ...preset, id });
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
  const old = list[idx];
  const parent = old.parent || null;
  const base = parent ? resolveObjectStyle(parent, ctx) : null;
  if (parent && !base) return false;
  const before = ctx.snapshot();
  const derived = objectStyleFromSelection(ctx);
  const fields = parent ? diffStyle(derived, base) : normStyleFields(derived);
  const next = list.slice();
  next[idx] = { ...old, ...fields, id: old.id, name: old.name, parent, folder: !!old.folder };
  ctx.objectStylesRef = next;
  propagateStyleTree(ctx, id);
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Set explicit style fields (e.g. parent fill/stroke) and propagate to descendants in one undo step. */
export function setObjectStyleField(id, patch, ctx) {
  if (!ctx || !patch || typeof patch !== 'object') return false;
  const list = ctx.objectStylesRef || [];
  const idx = list.findIndex((s) => s.id === id);
  if (idx < 0) { ctx.flash(ctx.t('cdr.objstyle_missing'), true); return false; }
  const old = list[idx];
  const parent = old.parent || null;
  const base = parent ? resolveObjectStyle(parent, ctx) : null;
  const current = resolveObjectStyle(id, ctx);
  if (!current) return false;
  const merged = normStyleFields({ ...current, ...patch });
  const before = ctx.snapshot();
  const fields = parent ? diffStyle(merged, base) : merged;
  const next = list.slice();
  next[idx] = { ...old, ...fields, id: old.id, name: old.name, parent, folder: !!old.folder };
  ctx.objectStylesRef = next;
  propagateStyleTree(ctx, id);
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Reparent a style after cycle/depth validation; materializes overrides relative to the new parent. */
export function reparentObjectStyle(id, parent, ctx) {
  if (!ctx) return false;
  const list = ctx.objectStylesRef || [];
  const idx = list.findIndex((s) => s.id === id);
  if (idx < 0) { ctx.flash(ctx.t('cdr.objstyle_missing'), true); return false; }
  const nextParent = parent || null;
  const check = checkInheritance(list, id, nextParent);
  if (!check.ok) {
    ctx.flash(ctx.t(check.reason === 'depth' ? 'cdr.objstyle_depth' : 'cdr.objstyle_cycle'), true);
    return false;
  }
  const currentResolved = resolveObjectStyle(id, ctx);
  if (!currentResolved) return false;
  const before = ctx.snapshot();
  const next = list.slice();
  next[idx] = { ...next[idx], parent: nextParent };
  ctx.objectStylesRef = next;
  const base = nextParent ? resolveObjectStyle(nextParent, ctx) : {};
  const fields = nextParent ? diffStyle(currentResolved, base) : normStyleFields(currentResolved);
  const adjusted = next.slice();
  adjusted[idx] = { ...next[idx], ...fields };
  ctx.objectStylesRef = adjusted;
  propagateStyleTree(ctx, id);
  ctx.redraw(); ctx.updatePanels(); ctx.commitHistory(before);
  return true;
}

/** Delete an object style; direct children are materialized and demoted to standalone styles. */
export function deleteObjectStyle(id, ctx) {
  if (!ctx) return false;
  const list = ctx.objectStylesRef || [];
  if (!list.some((s) => s.id === id)) { ctx.flash(ctx.t('cdr.objstyle_missing'), true); return false; }
  const before = ctx.snapshot();
  const children = list.filter((s) => s.parent === id);
  let next = list.filter((s) => s.id !== id);
  if (children.length) {
    next = next.map((s) => {
      if (s.parent !== id) return s;
      const resolved = resolveObjectStyle(s.id, ctx) || BASE_STYLE;
      return { ...s, ...normStyleFields(resolved), parent: null };
    });
  }
  ctx.objectStylesRef = next;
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

/** Build the style inheritance tree (roots plus nested children), cycle-safe. */
export function styleTree(ctx) {
  const list = (ctx && ctx.objectStylesRef) || [];
  const byId = new Map(list.map((s) => [s.id, s]));
  const children = new Map();
  for (const s of list) {
    const p = s.parent && byId.has(s.parent) && s.parent !== s.id ? s.parent : '';
    if (!children.has(p)) children.set(p, []);
    children.get(p).push(s);
  }
  const seen = new Set();
  const build = (node, depth) => {
    if (seen.has(node.id)) return null;
    seen.add(node.id);
    return {
      id: node.id, name: node.name, folder: !!node.folder, parent: node.parent || null,
      depth,
      children: (children.get(node.id) || []).map((c) => build(c, depth + 1)).filter(Boolean),
    };
  };
  return (children.get('') || []).map((n) => build(n, 0)).filter(Boolean);
}

/** Read-only folder tree for debug/automation hooks. */
export function styleFolders(ctx) { return styleTree(ctx); }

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
    osList.classList.add('v63-os-tree');
    const list = ctx.objectStylesRef || [];
    if (!list.length) osList.appendChild(h('div', { class: 'v62-style-empty' }, t('cdr.objstyle_empty')));
    const renderNode = (node) => {
      const st = list.find((x) => x.id === node.id);
      if (!st) return null;
      const resolved = resolveObjectStyle(st.id, ctx) || BASE_STYLE;
      const sw = h('span', { class: 'v62-style-chip' });
      sw.style.background = st.fillOn ? st.fill : 'transparent';
      sw.style.borderColor = st.stroke === 'none' ? 'transparent' : st.stroke;
      const prefix = node.folder ? (node.children.length ? '▾ ' : '▸ ')
        : (st.parent ? '↳ ' : '');
      const tag = st.parent ? h('span', { class: 'v63-os-tag' }, t('cdr.objstyle_derived'))
        : st.folder ? h('span', { class: 'v63-os-tag' }, t('cdr.objstyle_folder')) : null;
      const row = h('button', {
        class: `v62-style-row v63-os-node ${st.id === activeId ? 'is-on' : ''}`,
        type: 'button', dataset: { objstyleId: st.id, depth: String(node.depth), parent: st.parent || '' },
        style: { '--depth': String(node.depth) }, title: st.name,
      },
        h('span', { class: 'v63-os-prefix' }, prefix),
        sw,
        h('span', { class: 'v62-style-name' }, st.name),
        tag,
        h('span', { class: 'v62-style-ops' },
          h('i', { class: 'v62-style-op', dataset: { osAct: 'apply' }, title: t('cdr.objstyle_apply') }, '✓'),
          h('i', { class: 'v62-style-op', dataset: { osAct: 'update' }, title: t('cdr.objstyle_update') }, '↻'),
          h('i', { class: 'v62-style-op', dataset: { osAct: 'derive' }, title: t('cdr.objstyle_derive') }, '＋'),
          h('i', { class: 'v62-style-op', dataset: { osAct: 'folder' }, title: t('cdr.objstyle_folder_toggle') }, '▣'),
          h('i', { class: 'v62-style-op', dataset: { osAct: 'delete' }, title: t('cdr.objstyle_delete') }, '×')));
      row.dataset.resolvedFill = resolved.fill;
      osList.appendChild(row);
      for (const child of node.children) renderNode(child);
    };
    for (const node of styleTree(ctx)) renderNode(node);
    // Sync parent dropdown & field editors.
    const sel = ctx.qs('#v63-os-parent');
    if (sel) {
      const cur = sel.value;
      clearEl(sel);
      sel.appendChild(h('option', { value: '' }, t('cdr.objstyle_no_parent')));
      for (const st of list) sel.appendChild(h('option', { value: st.id }, st.name));
      sel.value = list.some((s) => s.id === cur) ? cur : ((sh && sh.objectStyleId) || '');
    }
    const active = list.find((s) => s.id === ((sh && sh.objectStyleId) || sel?.value));
    const resolved = active ? resolveObjectStyle(active.id, ctx) : null;
    const fc = ctx.qs('#v63-os-fill'), sc = ctx.qs('#v63-os-stroke');
    if (fc && document.activeElement !== fc) fc.value = hex(resolved && resolved.fill !== 'none' ? resolved.fill : '#bfdbfe', '#bfdbfe');
    if (sc && document.activeElement !== sc) sc.value = hex(resolved && resolved.stroke !== 'none' ? resolved.stroke : '#0f172a', '#0f172a');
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
      else if (act === 'derive') {
        const created = createObjectStyle(ctx, { parent: id, name: `${ctx.t('cdr.objstyle_new')} · ${row.querySelector('.v62-style-name')?.textContent || id}` });
        if (created) ctx.flash(ctx.t('cdr.objstyle_created'));
      } else if (act === 'folder') {
        const st = (ctx.objectStylesRef || []).find((s) => s.id === id);
        if (st) { const before = ctx.snapshot(); st.folder = !st.folder; ctx.updatePanels(); ctx.commitHistory(before); }
      } else if (act === 'delete') deleteObjectStyle(id, ctx);
    });
  }
  const on = (sel, fn) => { const el = ctx.qs(sel); if (el) el.addEventListener('click', fn); };
  on('#v62-os-create', () => {
    const st = createObjectStyle(ctx);
    if (st) ctx.flash(ctx.t('cdr.objstyle_created'));
  });
  on('#v63-os-folder', () => {
    const st = createObjectStyle(ctx, { folder: true, name: ctx.t('cdr.objstyle_folder') });
    if (st) ctx.flash(ctx.t('cdr.objstyle_created'));
  });
  const deriveId = () => {
    const sh = ctx.primary && ctx.primary();
    return (sh && sh.objectStyleId) || ctx.qs('#v63-os-parent')?.value || '';
  };
  on('#v63-os-derive', () => {
    const parent = deriveId();
    const st = createObjectStyle(ctx, { parent: parent || null });
    if (st) ctx.flash(ctx.t('cdr.objstyle_created'));
  });
  on('#v63-os-reparent', () => {
    const sh = ctx.primary && ctx.primary();
    const id = (sh && sh.objectStyleId) || ctx.qs('#v63-os-parent')?.dataset.selectedId || '';
    const parent = ctx.qs('#v63-os-parent')?.value || null;
    if (id && reparentObjectStyle(id, parent, ctx)) ctx.flash(ctx.t('cdr.objstyle_reparented'));
    else if (!id) ctx.flash(ctx.t('cdr.objstyle_missing'), true);
  });
  const fillEl = ctx.qs('#v63-os-fill'), strokeEl = ctx.qs('#v63-os-stroke');
  const editStyleField = (field, value) => {
    const sh = ctx.primary && ctx.primary();
    const id = (sh && sh.objectStyleId) || ctx.qs('#v63-os-parent')?.dataset.selectedId || '';
    if (id && setObjectStyleField(id, { [field]: value }, ctx)) ctx.flash(ctx.t('cdr.objstyle_updated'));
  };
  if (fillEl) fillEl.addEventListener('change', () => editStyleField('fill', fillEl.value));
  if (strokeEl) strokeEl.addEventListener('change', () => editStyleField('stroke', strokeEl.value));
  const parentSel = ctx.qs('#v63-os-parent');
  if (parentSel) parentSel.addEventListener('change', () => {
    parentSel.dataset.selectedId = (ctx.primary && ctx.primary()?.objectStyleId) || '';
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
