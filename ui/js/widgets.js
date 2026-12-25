// Reusable widgets: virtual table, switch, segmented control, badges, etc.

import { h, qs, qsa, fmt, clamp } from './dom.js';
import { icon } from './icons.js';

export function badge(text, cls = '') { return h('span', { class: `badge ${cls}` }, text); }
export function pill(text, cls = '') { return h('span', { class: `pill ${cls}` }, text); }

export function iconBtn(iconName, title, onClick, cls = '') {
  return h('button', { class: `icon-btn ${cls}`, title, 'aria-label': title, html: icon(iconName, 17), onclick: (e) => { e.stopPropagation(); onClick && onClick(e); } });
}

export function switchEl(checked, onChange, opts = {}) {
  const btn = h('button', {
    class: 'switch', type: 'button', role: 'switch', 'aria-checked': checked ? 'true' : 'false',
    disabled: !!opts.disabled, 'aria-label': opts.label || 'toggle',
    onclick: (e) => {
      e.stopPropagation();
      if (opts.disabled) return;
      const next = btn.getAttribute('aria-checked') !== 'true';
      btn.setAttribute('aria-checked', next ? 'true' : 'false');
      onChange && onChange(next);
    },
  }, h('span', { class: 'switch__thumb' }));
  return btn;
}
export function setSwitch(btn, v) { btn.setAttribute('aria-checked', v ? 'true' : 'false'); }

export function segmented(items, activeId, onChange, opts = {}) {
  const el = h('div', { class: `segmented ${opts.cls || ''}`, role: 'tablist' });
  if (opts.id) el.id = opts.id;
  const thumb = h('div', { class: 'segmented__thumb' });
  el.appendChild(thumb);
  const btns = [];
  for (const it of items) {
    const b = h('button', {
      class: 'segmented__item', type: 'button', role: 'tab', 'aria-selected': it.id === activeId ? 'true' : 'false',
      disabled: !!it.disabled, title: it.title || it.label, dataset: { id: it.id },
      onclick: () => { if (it.disabled) return; setActive(it.id); onChange && onChange(it.id); },
    }, it.icon ? h('span', { html: icon(it.icon, 15) }) : null, h('span', {}, it.label));
    b._iconOnly = !it.label;
    if (!it.label) b.setAttribute('aria-label', it.title || it.id);
    if (!it.label) b.innerHTML = icon(it.icon, 15) + (it.extra || '');
    btns.push(b);
    el.appendChild(b);
  }
  function layout() {
    const active = btns.find((b) => b.getAttribute('aria-selected') === 'true');
    if (!active) return;
    thumb.style.width = active.offsetWidth + 'px';
    thumb.style.transform = `translateX(${active.offsetLeft}px)`;
  }
  function setActive(id) {
    for (const b of btns) b.setAttribute('aria-selected', b.dataset.id === id ? 'true' : 'false');
    layout();
  }
  el._refresh = layout;
  el._setActive = setActive;
  requestAnimationFrame(layout);
  setTimeout(layout, 60);
  return el;
}

/**
 * Virtual table with fixed row height and a pool of DOM rows (≤ ~40 nodes).
 * opts: { columns:[{key,label,width?,fr?,align?,sortable?,render?(row,i),cls?}], rowHeight?, renderRow?(row,i), onRowClick?, emptyText? }
 */
export function createVTable(host, opts = {}) {
  const state = {
    columns: opts.columns || [],
    rows: [],
    rowH: opts.rowHeight || 32,
    overscan: 6,
    renderRow: opts.renderRow || null,
    onRowClick: opts.onRowClick || null,
    emptyText: opts.emptyText || '',
    sortKey: null,
    sortDir: 0,
    start: -1,
  };
  host.classList.add('vtable');
  host.innerHTML = '';
  const head = h('div', { class: 'vtable__head' });
  const body = h('div', { class: 'vtable__body' });
  const spacer = h('div', { class: 'vtable__spacer' });
  body.appendChild(spacer);
  host.appendChild(head);
  host.appendChild(body);
  const pool = [];
  let emptyEl = null;

  function gridCols() {
    return state.columns.map((c) => (c.width ? c.width + 'px' : `minmax(0,${c.fr || 1}fr)`)).join(' ');
  }
  function renderHead() {
    head.innerHTML = '';
    head.style.gridTemplateColumns = gridCols();
    head.style.display = 'grid';
    for (const c of state.columns) {
      const cls = `vtable__hcell ${c.align === 'num' ? 'num' : ''} ${c.sortable ? 'vtable__hcell--sort' : ''}`;
      const el = h('div', { class: cls }, h('span', {}, c.label || ''));
      if (state.sortKey === c.key && state.sortDir) el.appendChild(h('span', { class: 'arrow' }, state.sortDir > 0 ? '▲' : '▼'));
      if (c.sortable) {
        el.onclick = () => {
          if (state.sortKey !== c.key) { state.sortKey = c.key; state.sortDir = 1; }
          else if (state.sortDir === 1) state.sortDir = -1;
          else { state.sortKey = null; state.sortDir = 0; }
          opts.onSort && opts.onSort(state.sortKey, state.sortDir);
          renderHead();
        };
      }
      head.appendChild(el);
    }
  }
  function cellSpec(row, i, col) {
    if (col.render) return col.render(row, i);
    const v = row[col.key];
    return { text: v === null || v === undefined ? '' : String(v), cls: col.cls || '' };
  }
  function fillRow(el, row, i) {
    el.innerHTML = '';
    for (const c of state.columns) {
      const spec = cellSpec(row, i, c) || { text: '' };
      const cls = `vtable__cell ${c.align === 'num' && (!spec.cls || !spec.cls.includes('dim')) ? 'num' : ''} ${spec.cls || ''}`;
      const cell = h('div', { class: cls, title: spec.title || (typeof spec.text === 'string' ? spec.text : '') });
      if (spec.html) cell.innerHTML = spec.html; else cell.textContent = spec.text === undefined || spec.text === null ? '' : String(spec.text);
      el.appendChild(cell);
    }
  }
  function update() {
    const n = state.rows.length;
    spacer.style.height = Math.max(n * state.rowH, 0) + 'px';
    if (!n) {
      for (const p of pool) p.style.display = 'none';
      if (!emptyEl) { emptyEl = h('div', { class: 'vtable__empty' }, state.emptyText); body.appendChild(emptyEl); }
      emptyEl.style.display = '';
      return;
    }
    if (emptyEl) { emptyEl.style.display = 'none'; }
    const viewH = body.clientHeight || 300;
    const first = Math.floor(body.scrollTop / state.rowH);
    const visible = Math.ceil(viewH / state.rowH) + state.overscan * 2;
    const start = Math.max(0, first - state.overscan);
    const end = Math.min(n, start + visible);
    const need = Math.max(0, end - start);
    while (pool.length < need) {
      const r = h('div', { class: 'vtable__row', role: 'row' });
      pool.push(r);
      spacer.appendChild(r);
    }
    for (let k = 0; k < pool.length; k++) {
      const el = pool[k];
      const idx = start + k;
      if (k >= need) { el.style.display = 'none'; continue; }
      el.style.display = 'grid';
      el.style.gridTemplateColumns = gridCols();
      el.style.height = state.rowH + 'px';
      el.style.top = idx * state.rowH + 'px';
      el.dataset.idx = String(idx);
      el.setAttribute('aria-rowindex', String(idx + 1));
      el.classList.toggle('is-selected', idx === opts.selectedIndex);
      fillRow(el, state.rows[idx], idx);
      el.onclick = state.onRowClick ? () => state.onRowClick(state.rows[idx], idx) : null;
    }
    state.start = start;
  }
  let raf = 0;
  body.addEventListener('scroll', () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; update(); });
  });
  const ro = new ResizeObserver(() => requestAnimationFrame(update));
  ro.observe(body);

  state.rows = opts.rows || [];
  renderHead();
  try { update(); } catch (e) { /* not laid out yet */ }
  requestAnimationFrame(() => update());
  setTimeout(() => update(), 120);
  return {
    el: host,
    setColumns(cols) { state.columns = cols; renderHead(); update(); },
    setRows(rows) { state.rows = rows || []; body.scrollTop = 0; update(); },
    setRowHeight(h) { state.rowH = h; update(); },
    setEmpty(text) { state.emptyText = text; if (emptyEl) emptyEl.textContent = text; },
    setSelected(i) { opts.selectedIndex = i; update(); },
    refresh: update,
    scrollTop: () => body.scrollTop,
    bodyEl: body,
    destroy() { ro.disconnect(); },
  };
}

/** Small 30-bin sparkline from MiniHist counts. */
export function sparkBars(counts, opts = {}) {
  const max = Math.max(1, ...counts);
  const wrap = h('div', { class: 'kpi__spark' });
  const dangerFrom = opts.dangerFrom;
  counts.forEach((c, i) => {
    const bar = h('i', { style: { height: Math.max(2, Math.round((c / max) * (opts.height || 30))) + 'px' } });
    if (dangerFrom !== undefined && i < dangerFrom) bar.classList.add('is-danger');
    wrap.appendChild(bar);
  });
  return wrap;
}

/** Field wrapper: label + box(input) + inline error slot. Returns { el, input, setError }. */
export function numberField({ label, value, hint, min, max, step, suffix, onCommit, id }) {
  const input = h('input', { class: 'input num', type: 'text', value: value === null || value === undefined ? '' : String(value), inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false' });
  if (id) input.id = id;
  const box = h('div', { class: 'field__box' }, input, suffix ? h('span', { class: 'field__affix' }, suffix) : null);
  const err = h('div', { class: 'field__err', hidden: true });
  const el = h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, label), hint ? h('span', { class: 'field__hint hint' }, hint) : null), box, err);
  const commit = () => { if (onCommit) onCommit(input.value.trim()); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { commit(); input.blur(); } });
  input.addEventListener('blur', commit);
  function setError(msg) {
    if (msg) { el.dataset.invalid = '1'; box.dataset.invalid = '1'; err.hidden = false; err.textContent = msg; }
    else { delete el.dataset.invalid; delete box.dataset.invalid; err.hidden = true; err.textContent = ''; }
  }
  return { el, input, box, setError, setValue(v) { input.value = v === null || v === undefined ? '' : String(v); } };
}

export { clamp, fmt };
