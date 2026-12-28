// V6.1 D3: numeric ruler guide input and guide list (#v61-guides-panel).
// Uses draw.js userGuidesRef as the single source of truth; temporary smart-alignment
// `guides` are never touched. Every mutation is one atomic undo step.

let panelEl = null;
let dragFrom = null;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function fnum(v, d = 1) { const n = Number(v) || 0; return docDisplay(n, d); }
function docDisplay(n, d = 1) { return d === 0 ? String(Math.round(n)) : String(Math.round(n * 10) / 10); }

/** Read-only copy of user guides with normalized visible flag. */
export function guideList(ctx) {
  const list = (ctx && ctx.userGuidesRef) ? ctx.userGuidesRef : [];
  return list.map((g) => ({ axis: g.axis, pos: Number(g.pos), visible: g.visible !== false }));
}

/** Add a guide at an exact coordinate expressed in px/mm/in (default: document unit). */
export function addGuide(axis, pos, unit = null, ctx = null) {
  if (!ctx) return null;
  const a = axis === 'y' ? 'y' : 'x';
  const u = unit || ctx.docUnit || 'px';
  const factor = (ctx.unitToPx && ctx.unitToPx[u]) || ctx.unitFactor();
  const raw = Number(pos);
  if (!Number.isFinite(raw)) { ctx.flash(ctx.t('cdr.guide_invalid'), true); return null; }
  const dims = ctx.dimensions;
  const limit = a === 'x' ? dims.W : dims.H;
  const px = clamp(Math.round(raw * factor), 0, limit);
  const before = ctx.snapshot();
  const list = ctx.userGuidesRef;
  const existing = list.find((g) => g.axis === a && Math.abs(Number(g.pos) - px) < 2);
  let guide = null;
  if (existing) {
    existing.pos = px;
    existing.visible = true;
    guide = existing;
  } else {
    guide = { axis: a, pos: px, visible: true };
    list.push(guide);
  }
  ctx.commitHistory(before);
  ctx.paintRulers();
  ctx.redraw();
  refreshGuideList(ctx);
  return { ...guide };
}

/** Toggle visibility on one guide (preserves `visible` through snapshots). */
export function setGuideVisible(idx, visible = true, ctx = null) {
  if (!ctx) return false;
  const list = ctx.userGuidesRef;
  const g = list[Number(idx)];
  if (!g) return false;
  const before = ctx.snapshot();
  g.visible = visible !== false;
  ctx.commitHistory(before);
  ctx.paintRulers();
  ctx.redraw();
  refreshGuideList(ctx);
  return true;
}

/** Remove one guide by index. */
export function removeGuide(idx, ctx = null) {
  if (!ctx) return false;
  const list = ctx.userGuidesRef;
  const i = Number(idx);
  if (i < 0 || i >= list.length) return false;
  const before = ctx.snapshot();
  list.splice(i, 1);
  ctx.commitHistory(before);
  ctx.paintRulers();
  ctx.redraw();
  refreshGuideList(ctx);
  return true;
}

/** Clear all user guides (one undo step); does not touch temporary alignment guides. */
export function clearGuides(ctx = null) {
  if (!ctx) return false;
  const list = ctx.userGuidesRef;
  if (!list.length) return false;
  const before = ctx.snapshot();
  list.length = 0;
  ctx.commitHistory(before);
  ctx.paintRulers();
  ctx.redraw();
  refreshGuideList(ctx);
  return true;
}

/** Scroll the canvas so the guide sits near the viewport center. */
export function centerViewOnGuide(idx, ctx = null) {
  if (!ctx) return false;
  const g = ctx.userGuidesRef[Number(idx)];
  if (!g) return false;
  const stage = ctx.stageRef;
  const sc = ctx.viewScaleRef || 0.6;
  if (stage) {
    if (g.axis === 'x') stage.scrollLeft = Math.max(0, g.pos * sc - stage.clientWidth / 2);
    else stage.scrollTop = Math.max(0, g.pos * sc - stage.clientHeight / 2);
  }
  ctx.paintRulers();
  ctx.flash(ctx.t('cdr.guide_located', { pos: fnum(g.pos, 0) }));
  return true;
}

/** Rebuild the guide list rows in the floating panel. */
export function refreshGuideList(ctx = null) {
  if (!ctx || !panelEl) return;
  const host = panelEl.querySelector('#v61-guide-list');
  if (!host) return;
  const h = ctx.h;
  const t = ctx.t;
  ctx.clear(host);
  const list = ctx.userGuidesRef || [];
  if (!list.length) {
    host.appendChild(h('div', { class: 'v61-guide-empty' }, t('cdr.guide_empty')));
    return;
  }
  list.forEach((g, i) => {
    const visible = g.visible !== false;
    const axisLabel = g.axis === 'x' ? t('cdr.guide_axis_x') : t('cdr.guide_axis_y');
    host.appendChild(h('div', { class: `v61-guide-row ${visible ? '' : 'is-off'}`, dataset: { index: String(i) } },
      h('span', { class: 'v61-guide-axis' }, axisLabel),
      h('span', { class: 'v61-guide-pos mono' }, fnum(g.pos / ((ctx.unitToPx && ctx.unitToPx[ctx.docUnit]) || 1), 1)),
      h('button', { class: 'dbtn dbtn--sm', type: 'button', title: visible ? t('cdr.guide_hide') : t('cdr.guide_show'),
        onclick: () => setGuideVisible(i, !visible, ctx) }, visible ? '◉' : '○'),
      h('button', { class: 'dbtn dbtn--sm', type: 'button', title: t('cdr.guide_locate'),
        onclick: () => centerViewOnGuide(i, ctx) }, '⌖'),
      h('button', { class: 'dbtn dbtn--sm dbtn--danger', type: 'button', title: t('cdr.guide_delete'),
        onclick: () => removeGuide(i, ctx) }, '×')));
  });
}

export function closeGuidesPanel() {
  if (panelEl && panelEl.parentNode) panelEl.parentNode.removeChild(panelEl);
  panelEl = null;
}

/** Open the numeric guides panel (View → Guides…). */
export function openGuidesPanel(ctx = null) {
  if (!ctx) return null;
  if (panelEl) { refreshGuideList(ctx); return panelEl; }
  const h = ctx.h, t = ctx.t, q = ctx.qs;
  const axisSel = h('select', { id: 'v61-guide-axis', class: 'draw-sel' },
    h('option', { value: 'x' }, t('cdr.guide_axis_x')),
    h('option', { value: 'y' }, t('cdr.guide_axis_y')));
  const posIn = h('input', { id: 'v61-guide-pos', class: 'draw-num', type: 'number', step: 'any', value: '0' });
  const unitSel = h('select', { id: 'v61-guide-unit', class: 'draw-sel' },
    h('option', { value: 'px' }, 'px'), h('option', { value: 'mm' }, 'mm'), h('option', { value: 'in' }, 'in'));
  unitSel.value = ctx.docUnit || 'px';
  const addBtn = h('button', { class: 'dbtn dbtn--sm dbtn--primary', id: 'v61-guide-add', type: 'button' }, t('cdr.guide_add'));
  addBtn.addEventListener('click', () => addGuide(axisSel.value, posIn.value, unitSel.value, ctx));
  posIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addGuide(axisSel.value, posIn.value, unitSel.value, ctx); }
  });
  const snapCb = h('input', { id: 'v61-guide-snap', type: 'checkbox', checked: !!(ctx.snapCfg && ctx.snapCfg.guides) });
  snapCb.addEventListener('change', () => ctx.setSnapCfg({ guides: snapCb.checked }));
  const clearBtn = h('button', { class: 'dbtn dbtn--sm dbtn--danger', id: 'v61-guide-clear', type: 'button' }, t('cdr.guide_clear'));
  clearBtn.addEventListener('click', () => clearGuides(ctx));
  const closeBtn = h('button', { class: 'dbtn dbtn--sm', id: 'v61-guide-close', type: 'button', title: t('cdr.cancel') }, '×');
  closeBtn.addEventListener('click', closeGuidesPanel);
  panelEl = h('div', { class: 'v61-guides-panel', id: 'v61-guides-panel', role: 'dialog',
    'aria-label': t('cdr.guides_title') },
    h('div', { class: 'v61-guides-head' },
      h('b', {}, t('cdr.guides_title')), closeBtn),
    h('div', { class: 'v61-guides-form' },
      h('label', { class: 'v61-guide-field' }, h('span', {}, t('cdr.guide_axis')), axisSel),
      h('label', { class: 'v61-guide-field' }, h('span', {}, t('cdr.guide_coord')), posIn),
      h('label', { class: 'v61-guide-field' }, h('span', {}, t('cdr.guide_unit')), unitSel),
      addBtn),
    h('label', { class: 'draw-check v61-guide-snap' }, snapCb, h('span', {}, t('cdr.guide_snap'))),
    h('div', { class: 'v61-guide-list', id: 'v61-guide-list' }),
    h('div', { class: 'v61-guides-foot' }, clearBtn));
  (q('#v50-float-host') || document.body).appendChild(panelEl);
  refreshGuideList(ctx);
  return panelEl;
}

export function mount(ctx) {
  if (!ctx) return;
  const syncSnap = () => {
    if (!panelEl) return;
    const cb = panelEl.querySelector('#v61-guide-snap');
    if (cb) cb.checked = !!(ctx.snapCfg && ctx.snapCfg.guides);
  };
  // Keep the panel's snap checkbox synced with the snap settings dialog.
  ctx.openGuidesPanel = () => openGuidesPanel(ctx);
  ctx.refreshGuideList = () => refreshGuideList(ctx);
  ctx.syncGuidesSnap = syncSnap;
}
