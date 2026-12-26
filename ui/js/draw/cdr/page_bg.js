// V6.0 D5: page background gradient (bgGrad) + page border/shadow preview switch (showPageFx).
// bgGrad is an optional key in pages[] (.sdraw version stays 3); showPageFx is view-only.

export function normalizeBgGrad(v) {
  if (!v || typeof v !== 'object') return null;
  const from = /^#[0-9a-f]{6}$/i.test(String(v.from || '')) ? String(v.from).toLowerCase() : null;
  const to = /^#[0-9a-f]{6}$/i.test(String(v.to || '')) ? String(v.to).toLowerCase() : null;
  if (!from || !to) return null;
  const a = Number(v.angle);
  return { from, to, angle: Number.isFinite(a) ? ((Math.round(a) % 360) + 360) % 360 : 0 };
}

/** Gradient vector endpoints for a given angle (0 = left→right, 90 = top→bottom). */
export function gradVector(angle, W, H) {
  const rad = (Number(angle) || 0) * Math.PI / 180;
  const dx = Math.cos(rad), dy = Math.sin(rad);
  const rx = Math.abs(dx) * W / 2, ry = Math.abs(dy) * H / 2;
  const half = Math.hypot(rx, ry) || 1;
  const cx = W / 2, cy = H / 2;
  return { x0: cx - dx / (Math.hypot(dx, dy) || 1) * half, y0: cy - dy / (Math.hypot(dx, dy) || 1) * half,
    x1: cx + dx / (Math.hypot(dx, dy) || 1) * half, y1: cy + dy / (Math.hypot(dx, dy) || 1) * half };
}

export function canvasPageGradient(c, g, W, H) {
  if (!g) return null;
  const v = gradVector(g.angle, W, H);
  const grad = c.createLinearGradient(v.x0, v.y0, v.x1, v.y1);
  grad.addColorStop(0, g.from);
  grad.addColorStop(1, g.to);
  return grad;
}

export function cssPageGradient(g) {
  if (!g) return null;
  return `linear-gradient(${Number(g.angle) || 0}deg, ${g.from} 0%, ${g.to} 100%)`;
}

export function svgPageBackground(g, W, H, defs) {
  const v = gradVector(g.angle, W, H);
  const id = 'cdr-page-grad';
  defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${v.x0.toFixed(2)}" y1="${v.y0.toFixed(2)}" x2="${v.x1.toFixed(2)}" y2="${v.y1.toFixed(2)}">`
    + `<stop offset="0%" stop-color="${g.from}"/><stop offset="100%" stop-color="${g.to}"/></linearGradient>`);
  return `<rect x="0" y="0" width="${W}" height="${H}" fill="url(#${id})"/>`;
}

/** Apply current page background and showPageFx to the live #draw-paper preview. */
export function paintPaper(ctx) {
  const paper = ctx.qs('#draw-paper');
  const g = normalizeBgGrad(ctx.currentPageRef && ctx.currentPageRef().bgGrad);
  if (paper) {
    paper.style.background = g ? cssPageGradient(g) : (ctx.paperBgRef === 'none' ? 'transparent' : ctx.paperBgRef);
  }
  document.body.classList.toggle('no-pagefx', !ctx.showPageFxRef);
}

export function syncPageSetupInputsV2(ctx) {
  const q = ctx.qs;
  const g = normalizeBgGrad(ctx.currentPageRef && ctx.currentPageRef().bgGrad);
  const bgtype = q('#v60-ps-bgtype'), row = q('#v60-ps-grad-row');
  if (bgtype) bgtype.value = g ? 'gradient' : (ctx.paperBgRef === 'none' ? 'none' : 'solid');
  if (row) row.hidden = !g;
  if (g) {
    const f = q('#v60-ps-grad-from'), to = q('#v60-ps-grad-to'), a = q('#v60-ps-grad-angle');
    if (f) f.value = g.from;
    if (to) to.value = g.to;
    if (a) a.value = String(g.angle);
  }
  const fx = q('#v60-ps-pagefx');
  if (fx) fx.checked = !!ctx.showPageFxRef;
}

export function readPageSetupV2(ctx) {
  const q = ctx.qs;
  const bgtype = (q('#v60-ps-bgtype') || {}).value || 'solid';
  const patch = {
    bgType: bgtype,
    background: bgtype === 'none' ? 'none' : (q('#v52-ps-bg') || {}).value || '#ffffff',
    bgGrad: bgtype === 'gradient' ? normalizeBgGrad({
      from: (q('#v60-ps-grad-from') || {}).value,
      to: (q('#v60-ps-grad-to') || {}).value,
      angle: (q('#v60-ps-grad-angle') || {}).value,
    }) : null,
  };
  return patch;
}

export function mount(ctx) {
  const q = ctx.qs;
  const bgtype = q('#v60-ps-bgtype'), row = q('#v60-ps-grad-row');
  if (bgtype && row) bgtype.addEventListener('change', () => { row.hidden = bgtype.value !== 'gradient'; });
  const fx = q('#v60-ps-pagefx');
  if (fx) fx.addEventListener('change', () => {
    ctx.showPageFxRef = fx.checked;
    paintPaper(ctx);
  });
}
