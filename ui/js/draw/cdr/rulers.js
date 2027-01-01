// V6.5 B4: CorelDRAW 5-unit rulers, origin intersection block, crop marks and page tabs.
// Pure drawing + mount(ctx); ruler origin stays in draw.js v65Session (memory only).

export const UNIT_FACTORS = { px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72 };

const CANDIDATES = {
  px: [1, 2, 5, 10, 25, 50, 100],
  mm: [1, 2, 5, 10, 25, 50],
  cm: [1, 2, 5, 10, 25],
  in: [0.25, 0.5, 1, 2, 5],
  pt: [5, 10, 25, 50, 100],
};
const SUBDIV = { px: 5, mm: 5, cm: 10, in: 4, pt: 5 };

/** Choose a major tick step so the screen spacing stays ~72px. */
export function chooseStep(zoom, unit = 'px') {
  const factor = UNIT_FACTORS[unit] || 1;
  const raw = 72 / (factor * Math.max(0.05, Number(zoom) || 1));
  const cand = CANDIDATES[unit] || CANDIDATES.px;
  return cand.find((n) => n >= raw) || cand[cand.length - 1];
}

/** Paint ruler ticks, labels and guide triangles on one canvas. */
export function drawTicks(canvas, horiz, opts = {}) {
  if (!canvas) return;
  const unit = UNIT_FACTORS[opts.unit] ? opts.unit : 'px';
  const factor = UNIT_FACTORS[unit];
  const scale = Math.max(0.05, Number(opts.zoom) || 1);
  const origin = Number(opts.origin) || 0;
  const scroll = Number(opts.scroll) || 0;
  const step = Number(opts.step) || chooseStep(scale, unit);
  const sub = SUBDIV[unit] || 5;
  const minor = step / sub;
  const dpr = window.devicePixelRatio || 1;
  const w = horiz ? Math.max(100, canvas.clientWidth || 600) : 18;
  const h = horiz ? 18 : Math.max(100, canvas.clientHeight || 400);
  const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  const c = canvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  c.lineWidth = 1;
  c.font = '10.5px "Cascadia Mono",Consolas,monospace';
  c.textBaseline = 'top';
  const size = horiz ? w : h;
  const toScreen = (docPx) => docPx * scale - scroll - origin;
  const firstDoc = (scroll + origin) / scale;
  const start = Math.floor(firstDoc / (factor * minor)) * (factor * minor);
  const end = firstDoc + size / scale + factor * minor;
  const strong = opts.strongColor || '#D0D0D0';
  const weak = opts.weakColor || '#9A9A9A';
  const labelColor = opts.labelColor || '#B0B0B0';
  for (let docPx = start, guard = 0; docPx <= end && guard < 4000; docPx += factor * minor, guard++) {
    const p = toScreen(docPx);
    if (p < -2 || p > size + 2) continue;
    const unitsVal = docPx / factor;
    const isMajor = Math.abs(unitsVal / step - Math.round(unitsVal / step)) < 1e-5;
    c.strokeStyle = isMajor ? strong : weak;
    c.fillStyle = labelColor;
    c.beginPath();
    if (horiz) { c.moveTo(Math.round(p) + 0.5, isMajor ? 3 : 11); c.lineTo(Math.round(p) + 0.5, 18); }
    else { c.moveTo(isMajor ? 3 : 11, Math.round(p) + 0.5); c.lineTo(18, Math.round(p) + 0.5); }
    c.stroke();
    if (isMajor) {
      const label = String(Math.round(unitsVal * 1000) / 1000);
      if (horiz) c.fillText(label, p + 3, 2);
      else { c.save(); c.translate(10, p + 3); c.rotate(-Math.PI / 2); c.fillText(label, 0, 0); c.restore(); }
    }
  }
  c.fillStyle = '#0ea5e9';
  for (const g of (opts.guides || [])) {
    if (g.visible === false) continue;
    if ((horiz && g.axis !== 'x') || (!horiz && g.axis !== 'y')) continue;
    const p = toScreen(g.pos * scale);
    if (p < -4 || p > size + 4) continue;
    c.beginPath();
    if (horiz) { c.moveTo(p - 4, 18); c.lineTo(p + 4, 18); c.lineTo(p, 11); }
    else { c.moveTo(18, p - 4); c.lineTo(18, p + 4); c.lineTo(11, p); }
    c.closePath(); c.fill();
  }
}

let pageTabHost = null;

/** Rebuild .v65-page-tab buttons inside #v60-pagebar-ops (never touches #v42-pagebar). */
export function syncPageTabs(ctx) {
  if (!pageTabHost) return;
  const pages = ctx.pagesRef || [];
  const active = ctx.activePageIndex || 0;
  pageTabHost.textContent = '';
  for (const [i, p] of pages.entries()) {
    pageTabHost.appendChild(ctx.h('button', {
      class: `v65-page-tab${i === active ? ' is-on' : ''}`,
      type: 'button', title: (p && p.name) || ('页面 ' + (i + 1)),
      onclick: () => ctx.switchPage(i),
    }, (p && p.name) || ('页面 ' + (i + 1))));
  }
}

export function mount(ctx) {
  const unitEl = ctx.qs('#cdr-ruler-unit');
  if (unitEl) {
    unitEl.style.pointerEvents = 'auto';
    unitEl.style.cursor = 'move';
    let drag = null;
    unitEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      drag = { x: e.clientX, y: e.clientY, ox: ctx.v65Session.rulerOrigin.x, oy: ctx.v65Session.rulerOrigin.y };
      try { unitEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    unitEl.addEventListener('pointermove', (e) => {
      if (!drag) return;
      e.stopPropagation();
      ctx.v65Session.rulerOrigin.x = Math.round(drag.ox + e.clientX - drag.x);
      ctx.v65Session.rulerOrigin.y = Math.round(drag.oy + e.clientY - drag.y);
      ctx.paintRulers();
    });
    const stop = (e) => { if (drag) { e.stopPropagation(); drag = null; } };
    unitEl.addEventListener('pointerup', stop);
    unitEl.addEventListener('pointercancel', stop);
    unitEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      ctx.v65Session.rulerOrigin.x = 0;
      ctx.v65Session.rulerOrigin.y = 0;
      ctx.paintRulers();
      ctx.flash(ctx.t('cdr.v65_origin_reset'));
    });
  }

  const ops = ctx.qs('#v60-pagebar-ops');
  if (ops) {
    pageTabHost = ctx.h('div', { class: 'v65-page-tabs' });
    ops.appendChild(pageTabHost);
    syncPageTabs(ctx);
  }
}
