// V6.0 D2: percentage scaling + "Apply to Duplicate" in the transform docker.
// Reuses scaleShapeToBox() so path nodes / points stay in sync; no new persistent keys.

export function scaleBoxAround(box, sx, sy, center = 'center') {
  const w = Math.max(0.1, box.w * sx);
  const h = Math.max(0.1, box.h * sy);
  const ax = center === 'topleft' ? box.x : box.x + box.w / 2;
  const ay = center === 'topleft' ? box.y : box.y + box.h / 2;
  return {
    x: center === 'topleft' ? ax : ax - w / 2,
    y: center === 'topleft' ? ay : ay - h / 2,
    w, h,
  };
}

function mappedBox(b, refBox, sx, sy, center) {
  return {
    x: refBox.x + (b.x - refBox.x) * sx - (center === 'center' ? (b.w * sx - b.w) / 2 : 0),
    y: refBox.y + (b.y - refBox.y) * sy - (center === 'center' ? (b.h * sy - b.h) / 2 : 0),
    w: Math.max(0.1, b.w * sx),
    h: Math.max(0.1, b.h * sy),
  };
}

/** Apply percentage transform in place or create progressive duplicates. */
export function applyPercentTransform(ctx, applyCopy = false) {
  const items = ctx.editableSelection();
  if (!items.length) { ctx.flash(ctx.t('cdr.flash_no_selection'), true); return false; }
  const q = ctx.qs;
  const pctW = ctx.clamp(Number((q('#v53-xform-wpct') || {}).value) || 100, 1, 1000);
  const pctH = ctx.clamp(Number((q('#v53-xform-hpct') || {}).value) || 100, 1, 1000);
  const center = (q('#v53-xform-center') || {}).value === 'topleft' ? 'topleft' : 'center';
  const copies = ctx.clamp(Math.round(Number((q('#v53-repeat-count') || {}).value) || 2), 1, 50);
  const keep = !(q('#v60-xform-keep') && q('#v60-xform-keep').checked === false);
  const sx = pctW / 100, sy = pctH / 100;
  const box = ctx.unionBox(items.map(ctx.boxOf));
  if (!box || box.w <= 0 || box.h <= 0) return false;
  const before = ctx.snapshot();
  if (!applyCopy) {
    for (const sh of items) ctx.scaleShapeToBox(sh, ctx.boxOf(sh), mappedBox(ctx.boxOf(sh), box, sx, sy, center));
  } else {
    if (!keep) {
      for (const sh of items) ctx.scaleShapeToBox(sh, ctx.boxOf(sh), mappedBox(ctx.boxOf(sh), box, sx, sy, center));
    }
    const count = Math.max(1, copies - 1);
    for (let i = 1; i <= count; i++) {
      for (const src of items) {
        const clone = JSON.parse(JSON.stringify(src));
        delete clone.groupId;
        if (src.name) clone.name = `${src.name} ${i}`;
        const b = ctx.boxOf(clone);
        ctx.scaleShapeToBox(clone, b, mappedBox(b, box, Math.pow(sx, i), Math.pow(sy, i), center));
        ctx.shapesRef.push(clone);
      }
    }
  }
  ctx.commitHistory(before);
  ctx.redraw();
  ctx.updatePanels();
  return true;
}

export function mount(ctx) {
  const q = ctx.qs;
  const bindClick = (sel, copy) => {
    const b = q(sel);
    if (b) b.addEventListener('click', () => applyPercentTransform(ctx, copy));
  };
  bindClick('#v53-xform-apply', false);
  bindClick('#v53-xform-apply-copy', true);
  for (const sel of ['#v53-xform-wpct', '#v53-xform-hpct']) {
    const el = q(sel);
    if (!el) continue;
    el.addEventListener('change', () => {
      if (document.activeElement === el && Number(el.value) !== 100) applyPercentTransform(ctx, false);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); applyPercentTransform(ctx, false); }
    });
  }
}
