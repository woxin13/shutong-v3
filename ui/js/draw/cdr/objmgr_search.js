// V6.0 D4: Object Manager search / type filter / highlight / Enter-center / Esc-clear.
// Pure view filtering: never mutates shapes or z-order; empty query renders every row.

let omQuery = '';
let omTypeFilter = 'all';

const TYPE_GROUPS = {
  shape: ['rect', 'roundrect', 'ellipse', 'diamond', 'triangle', 'polygon', 'star'],
  text: ['text', 'textOnPath'],
  path: ['path'],
  chart: ['chart'],
  image: ['image'],
};

export function getOmQuery() { return omQuery; }
export function getOmTypeFilter() { return omTypeFilter; }
export function setOmQuery(v) { omQuery = String(v || ''); }
export function setOmTypeFilter(v) { omTypeFilter = String(v || 'all'); }

export function matchesOm(row) {
  const q = omQuery.trim().toLowerCase();
  const name = String(row.name || '').toLowerCase();
  if (q && !name.includes(q)) return false;
  if (omTypeFilter === 'all') return true;
  const group = TYPE_GROUPS[omTypeFilter];
  return group ? group.includes(row.type) : row.type === omTypeFilter;
}

/** Center the stage viewport on a shape's bounding box (no document mutation). */
export function centerViewOnShape(ctx, sh) {
  if (!sh) return false;
  const b = ctx.boxOf(sh);
  const scale = ctx.viewScaleRef || 0.6;
  const stage = ctx.qs('#draw-stage');
  if (!stage) return false;
  stage.scrollLeft = Math.max(0, (b.x + b.w / 2) * scale - stage.clientWidth / 2);
  stage.scrollTop = Math.max(0, (b.y + b.h / 2) * scale - stage.clientHeight / 2);
  return true;
}

function highlightText(el, query) {
  const text = el.textContent || '';
  const q = query.trim();
  if (!q) { el.textContent = text; return; }
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) { el.textContent = text; return; }
  el.textContent = '';
  el.appendChild(document.createTextNode(text.slice(0, idx)));
  el.appendChild(document.createElement('mark')).textContent = text.slice(idx, idx + q.length);
  el.appendChild(document.createTextNode(text.slice(idx + q.length)));
}

/** Apply current query/filter to the already rendered .om-row nodes. */
export function applyOmFilter(ctx) {
  const host = ctx.qs('#v52-objmgr');
  const q = omQuery.trim().toLowerCase();
  const all = omTypeFilter === 'all';
  if (!host) return [];
  const rows = Array.from(host.querySelectorAll('.om-row'));
  const matched = [];
  for (const row of rows) {
    const idx = Number(row.dataset.omIndex);
    const sh = ctx.shapesRef[idx];
    const nameEl = row.querySelector('.om-name');
    if (nameEl) highlightText(nameEl, q);
    const name = (sh && (sh.name || (sh.type === 'text' && sh.text ? String(sh.text).slice(0, 24) : ''))) || (nameEl ? nameEl.textContent : '');
    const visible = (!q || String(name).toLowerCase().includes(q))
      && (all || (TYPE_GROUPS[omTypeFilter] ? TYPE_GROUPS[omTypeFilter].includes(sh && sh.type) : sh && sh.type === omTypeFilter));
    row.hidden = !visible;
    row.style.display = visible ? '' : 'none';
    if (visible) matched.push(row);
  }
  // Hide empty layer headers while filtering; restore all when query empty.
  for (const layerEl of host.querySelectorAll('.om-layer')) {
    let next = layerEl.nextElementSibling;
    let count = 0;
    while (next && !next.classList.contains('om-layer') && !next.classList.contains('om-empty')) {
      if (next.classList.contains('om-row') && !next.hidden) count += 1;
      next = next.nextElementSibling;
    }
    layerEl.hidden = !!(q || !all) && count === 0;
    layerEl.style.display = layerEl.hidden ? 'none' : '';
  }
  const empty = host.querySelector('.om-empty');
  if (empty) empty.remove();
  if (!matched.length && (q || !all)) {
    host.appendChild(ctx.h('div', { class: 'om-empty' }, ctx.t('cdr.om_empty')));
  }
  const countEl = ctx.qs('#v60-om-count');
  if (countEl) {
    countEl.textContent = (q || !all)
      ? ctx.t('cdr.om_count', { n: matched.length, total: rows.length })
      : '';
  }
  return matched;
}

export function mount(ctx) {
  const q = ctx.qs;
  const inp = q('#v60-om-query'), sel = q('#v60-om-type');
  const refresh = () => applyOmFilter(ctx);
  if (inp) {
    inp.addEventListener('input', () => { omQuery = inp.value; refresh(); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        omQuery = ''; inp.value = ''; refresh();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const hits = applyOmFilter(ctx);
        const first = hits[0];
        if (!first) return;
        const sh = ctx.shapesRef[Number(first.dataset.omIndex)];
        if (!sh) return;
        ctx.selection = [sh];
        centerViewOnShape(ctx, sh);
        ctx.redraw(); ctx.updatePanels();
      }
    });
  }
  if (sel) sel.addEventListener('change', () => { omTypeFilter = sel.value; refresh(); });
}
