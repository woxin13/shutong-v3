// ⑤ Results page: KPI cards, virtual table, sensitivity, convergence, export bar.

import { h, clear, qs, fmt, debounce, parseNum } from '../dom.js';
import { state, on } from '../store.js';
import { t, getLang } from '../i18n.js';
import { icon } from '../icons.js';
import { createVTable, badge, sparkBars, numberField } from '../widgets.js';
import { toast } from '../layers.js';
import * as A from '../actions.js';
import { openEditor } from '../editor/editor.js';
import { openStudio } from '../studio/studio.js';

let filterVar = null;
let searchText = '';
let sortKey = null;
let sortDir = 0;
let selectedIdx = -1;
let vtable = null;

export function createResultsPage() {
  const el = h('section', { class: 'page', 'data-page': 'results' });
  const title = h('h1', { class: 'page__title' });
  const sub = h('p', { class: 'page__sub' });
  const body = h('div', { class: 'page__body' });
  el.append(h('div', { class: 'page__head' }, h('div', {}, title)), sub, body);

  function render() {
    title.textContent = t('page.results.title');
    sub.textContent = t('page.results.sub');
    clear(body);
    if (vtable) { vtable.destroy(); vtable = null; }
    const r = state.results;
    if (!r) { renderEmpty(); return; }
    const vars = r.variables || [];
    if (!filterVar || !vars.includes(filterVar)) filterVar = vars[0] || null;

    if (r.meta && r.meta.stale) {
      body.appendChild(h('div', { class: 'stale-bar' }, h('span', { html: icon('warn', 16) }), h('span', { class: 'grow' }, t('results.stale')),
        h('button', { class: 'btn btn--sm btn--secondary', html: icon('play', 13) + `<span>${t('top.run')}</span>`, onclick: () => A.runSimulation() })));
    }
    if (r.edited && r.edited.applied) {
      body.appendChild(h('div', { class: 'alert alert--info' }, h('span', { html: icon('edit', 15) }), h('span', {}, `${t('results.edited')} · ${t('editor.manual', { n: r.edited.n_manual })} · ${t('editor.formula', { n: r.edited.n_formula })}`)));
    }

    /* ----- variable chips + meta ----- */
    const meta = r.meta || {};
    const chips = h('div', { class: 'var-chips' }, vars.map((v) => h('button', { class: `chip chip--btn ${filterVar === v ? 'is-on' : ''}`, onclick: () => { filterVar = v; selectedIdx = -1; render(); } },
      h('span', { class: 'trunc' }, v))));
    body.appendChild(h('div', { class: 'row', style: { flexWrap: 'wrap' } },
      h('span', { class: 'cap' }, t('results.vars')), chips, h('span', { class: 'grow' }),
      h('span', { class: 'card__sub mono', title: '' }, t('results.run_meta', { id: meta.run_id, n: fmt.int(meta.n_trials), seed: meta.seed_used, ms: meta.elapsed_ms })),
      meta.algorithm ? badge(meta.algorithm, 'badge--cat') : badge((meta.mode || 'fit').toUpperCase(), 'badge--info')));

    /* ----- KPI cards ----- */
    const kpis = (r.kpis || []).filter((k) => k.variable === filterVar);
    const mh = (r.mini_hist || {})[filterVar];
    const kpiRow = h('div', { class: 'results-kpis' });
    for (const k of kpis) {
      const card = h('div', { class: 'kpi' });
      card.appendChild(h('div', { class: 'kpi__label', html: icon(kpiIcon(k.kind), 13) + `<span></span>` }));
      qs('.kpi__label span', card).textContent = kpiLabel(k);
      card.appendChild(h('div', { class: 'kpi__value', title: k.display }, k.display));
      if (mh && mh.counts && mh.counts.length) {
        const dangerFrom = mh.lo !== mh.hi && mh.var_lower !== null && mh.var_lower !== undefined ? Math.max(0, Math.round(((mh.var_lower - mh.lo) / (mh.hi - mh.lo)) * mh.counts.length)) : undefined;
        card.appendChild(sparkBars(mh.counts, { dangerFrom: k.kind === 'var_lower' || k.kind === 'cvar_lower' ? 0 : undefined }));
      }
      card.appendChild(h('div', { class: 'kpi__line' }));
      card.appendChild(h('div', { class: 'kpi__foot' },
        h('span', { class: 'kpi__sub' }, k.kind === 'mean' && k.value !== null && k.value !== undefined ? `μ ${fmt.auto(k.value)} · n=${fmt.int((state.results.meta || {}).n_trials)}` : ''),
        h('span', { class: 'kpi__sub' }, k.kind === 'prob' ? 'P(X ⋛ t)' : '')));
      kpiRow.appendChild(card);
    }
    body.appendChild(kpiRow);

    /* ----- algorithm-specific statistical indicators ----- */
    const am = r.algo_metrics || [];
    if (am.length) {
      const amCard = h('div', { class: 'card algo-metrics-card' });
      amCard.appendChild(h('div', { class: 'card__head' },
        h('div', { class: 'card__title', html: icon('sigma', 16) + `<span>${t('results.algo_metrics')}</span>` }),
        meta.algorithm ? badge(meta.algorithm, 'badge--cat') : null,
        h('span', { class: 'grow' }),
        h('span', { class: 'card__sub' }, t('results.algo_metrics_hint', { n: am.length }))));
      const grid = h('div', { class: 'am-grid' });
      for (const m of am) {
        const label = getLang() === 'en' ? (m.label_en || m.label) : m.label;
        const note = getLang() === 'en' ? (m.note_en || m.note) : m.note;
        grid.appendChild(h('div', { class: 'am-tile', title: note || label },
          h('div', { class: 'am-tile__top' }, h('span', { class: 'am-tile__label trunc' }, label), m.group ? h('span', { class: 'am-tile__group' }, m.group) : null),
          h('div', { class: 'am-tile__value mono num' }, m.display || '—'),
          h('div', { class: 'am-tile__note trunc' }, note || '')));
      }
      amCard.appendChild(grid);
      body.appendChild(amCard);
    }

    /* ----- main layout: table + side ----- */
    const tableCard = h('div', { class: 'card results-table-card' });
    const searchIn = h('input', { type: 'search', placeholder: t('results.search'), value: searchText, 'aria-label': t('results.search') });
    tableCard.appendChild(h('div', { class: 'card__head' },
      h('div', { class: 'card__title', html: icon('table', 16) + `<span>${t('results.table')}</span>` }),
      badge(t('results.rows', { n: fmt.int((r.rows || []).length) }), 'badge--info'),
      h('span', { class: 'grow' }),
      h('span', { class: 'card__sub', title: t('results.copy_hint') }, t('results.copy_hint')),
      h('div', { class: 'search-box' }, h('span', { html: icon('search', 14) }), searchIn)));
    const tableWrap = h('div', { style: { flex: '1', minHeight: '0', display: 'flex' } });
    tableCard.appendChild(tableWrap);

    function filteredRows() {
      let rows = (r.rows || []).filter((x) => !filterVar || x.variable === filterVar);
      const q = searchText.trim().toLowerCase();
      if (q) rows = rows.filter((x) => (x.label || '').toLowerCase().includes(q) || (x.label_en || '').toLowerCase().includes(q) || (x.variable || '').toLowerCase().includes(q) || (x.display || '').toLowerCase().includes(q));
      if (sortKey && sortDir) {
        rows = rows.slice().sort((a, b) => {
          let va, vb;
          if (sortKey === 'value') { va = a.num === null || a.num === undefined ? -Infinity : a.num; vb = b.num === null || b.num === undefined ? -Infinity : b.num; return (va - vb) * sortDir; }
          va = String(a[sortKey] || ''); vb = String(b[sortKey] || '');
          return va.localeCompare(vb) * sortDir;
        });
      }
      return rows;
    }

    const cols = [
      { key: 'variable', label: t('results.variable'), fr: 0.9, sortable: true, render: (row) => ({ text: row.variable, cls: '' }) },
      { key: 'label', label: t('results.metric'), fr: 1.4, sortable: true, render: (row) => ({ text: getLang() === 'en' ? (row.label_en || row.label) : row.label, cls: '' }) },
      { key: 'value', label: t('results.value'), fr: 1, align: 'num', sortable: true, render: (row) => ({ text: row.display, cls: row.display === '—' ? 'dim' : '' }) },
    ];
    vtable = createVTable(tableWrap, {
      columns: cols, rows: filteredRows(), emptyText: t('results.no_match'),
      onRowClick: (row, idx) => { selectedIdx = idx; vtable.setSelected(idx); },
      onSort: (key, dir) => { sortKey = key; sortDir = dir; vtable.setRows(filteredRows()); },
    });
    vtable.setRows(filteredRows());

    const onSearch = debounce(() => { searchText = searchIn.value; selectedIdx = -1; vtable.setRows(filteredRows()); }, 80);
    searchIn.addEventListener('input', onSearch);

    /* sensitivity */
    const sens = (state.diagnostics || {}).sensitivity;
    const sensCard = h('div', { class: 'card sens-card' });
    sensCard.appendChild(h('div', { class: 'card__head' }, h('div', { class: 'card__title', html: icon('tornado', 16) + `<span>${t('results.sens')}</span>` }), h('span', { class: 'grow' }), sens && sens.r2 !== null && sens.r2 !== undefined ? badge(`R² ${sens.r2.toFixed(3)}`, 'badge--info') : null));
    const sensBody = h('div', { class: 'card__body' });
    if (!sens) {
      sensBody.appendChild(h('div', { class: 'small dim', style: { lineHeight: '19px' } }, t('results.sens_na')));
    } else {
      sensBody.appendChild(h('div', { class: 'cap', style: { marginBottom: '10px' } }, `${t('results.sens_hint')} · n=${fmt.int(sens.n)}`));
      for (const row of (sens.rows || [])) {
        const rho = row.rho === null || row.rho === undefined ? NaN : Number(row.rho);
        const w = Number.isFinite(rho) ? Math.min(50, Math.abs(rho) * 50) : 0;
        const left = Number.isFinite(rho) ? (rho >= 0 ? 50 : 50 - w) : 50;
        const bar = h('i', { class: rho < 0 ? 'neg' : '', style: { left: left + '%', width: Math.max(w, 1.5) + '%' } });
        sensBody.appendChild(h('div', { class: 'sens-row', title: row.src === null || row.src === undefined ? '' : `SRC ${Number(row.src).toFixed(3)}` },
          h('span', { class: 'sens-name' }, row.input),
          h('span', { class: 'sens-track' }, bar),
          h('span', { class: 'sens-val' }, Number.isFinite(rho) ? rho.toFixed(3) : '—')));
      }
      for (const n of (sens.notes || [])) {
        sensBody.appendChild(h('div', { class: 'alert alert--warn', style: { marginTop: '8px' } }, h('span', { html: icon('warn', 15) }), h('span', {}, n.message)));
      }
    }
    sensCard.appendChild(sensBody);

    /* convergence */
    const convs = (state.diagnostics || {}).convergence || [];
    const convCard = h('div', { class: 'card conv-card' });
    convCard.appendChild(h('div', { class: 'card__head' }, h('div', { class: 'card__title', html: icon('target', 16) + `<span>${t('results.conv')}</span>` }), h('span', { class: 'grow' })));
    const convBody = h('div', { class: 'card__body' });
    convBody.appendChild(h('div', { class: 'cap', style: { marginBottom: '10px' } }, t('results.conv_hint')));
    if (!convs.length) convBody.appendChild(h('div', { class: 'small dim' }, '—'));
    for (const c of convs) {
      const item = h('div', { class: 'conv-var' });
      const tgtIn = h('input', { class: 'input num', value: String(c.target_rel_pct), inputmode: 'decimal', 'aria-label': t('results.target') });
      tgtIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') tgtIn.blur(); });
      tgtIn.addEventListener('blur', async () => { const v = parseNum(tgtIn.value, NaN); if (Number.isFinite(v)) await A.setParams({ target_rel_pct: v }); else tgtIn.value = String(c.target_rel_pct); });
      item.appendChild(h('div', { class: 'conv-top' },
        h('div', { class: 'conv-var__name' }, h('span', { class: 'trunc' }, c.variable), badge(c.reached ? t('results.reached') : t('results.not_reached'), c.reached ? 'badge--ok' : 'badge--warn')),
        h('label', { class: 'conv-target' }, h('span', {}, t('results.target')), h('div', { class: 'field__box' }, tgtIn))));
      item.appendChild(h('div', { class: 'progress ' + (c.reached ? 'progress--ok' : 'progress--warn') }, h('div', { class: 'progress__fill', style: { width: (c.reached ? 100 : Math.min(100, c.target_rel_pct / Math.max(c.rel_precision_pct, 1e-9) * 100)) + '%' } })));
      item.appendChild(h('div', { class: 'conv-meta' },
        h('span', {}, `SE `, h('b', {}, fmt.auto(c.mc_se))),
        h('span', {}, `± `, h('b', {}, fmt.auto(c.half_width))),
        h('span', {}, `rel `, h('b', {}, (c.rel_precision_pct || 0).toFixed(3) + '%')),
        h('span', {}, `${t('results.required_n')} `, h('b', {}, c.required_n === null || c.required_n === undefined ? '—' : fmt.int(c.required_n)))));
      convBody.appendChild(item);
    }
    convCard.appendChild(convBody);

    const side = h('div', { class: 'results-side' }, sensCard, convCard);
    body.appendChild(h('div', { class: 'results-layout' }, tableCard, side));

    /* action bar */
    const bar = h('div', { class: 'action-bar' },
      h('button', { class: 'btn btn--secondary', html: icon('edit', 15) + `<span>${t('results.edit')}</span>`, onclick: () => openEditor() }),
      h('button', { class: 'btn btn--secondary', html: icon('chart', 15) + `<span>${t('results.studio')}</span>`, onclick: () => openStudio() }),
      h('button', { class: 'btn btn--secondary', html: icon('edit', 15) + `<span>${t('results.studio_window')}</span>`, title: t('results.studio_window_title'), onclick: () => A.openDrawWindow() }),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn btn--ghost', html: icon('download', 15) + `<span>${t('results.export_csv')}</span>`, onclick: () => A.exportFlow('csv') }),
      h('button', { class: 'btn btn--ghost', html: icon('download', 15) + `<span>${t('results.export_xlsx')}</span>`, onclick: () => A.exportFlow('xlsx') }),
      h('button', { class: 'btn btn--ghost', html: icon('download', 15) + `<span>${t('results.export_pdf')}</span>`, onclick: () => A.exportPdfFlow() }),
      h('button', { class: 'btn btn--ghost', html: icon('save', 15) + `<span>${t('results.save_project')}</span>`, onclick: () => A.saveProjectFlow() }),
      h('button', { class: 'btn btn--ghost', html: icon('open', 15) + `<span>${t('results.open_project')}</span>`, onclick: () => A.openProjectFlow() }));
    body.appendChild(bar);
  }

  function kpiLabel(k) {
    if (getLang() === 'en') {
      const map = { mean: 'Mean', std: 'Std Dev', p_high: k.label, var_lower: k.label.replace('VaR', 'VaR'), cvar_lower: k.label.replace('CVaR', 'CVaR'), prob: 'Prob' };
      if (k.kind === 'prob') return k.label.includes('低于') || k.label.includes('elow') ? 'P(X < t)' : 'P(X > t)';
      return map[k.kind] || k.label;
    }
    return k.label;
  }
  function kpiIcon(kind) {
    return { mean: 'target', std: 'gauge', p_high: 'arrowUp', var_lower: 'shield', cvar_lower: 'warn', prob: 'filter' }[kind] || 'info';
  }

  function renderEmpty() {
    body.appendChild(h('div', { class: 'card' }, h('div', { class: 'empty' },
      h('div', { class: 'empty__art', html: icon('results', 64) }),
      h('div', { class: 'empty__title' }, t('results.empty_title')),
      h('div', { class: 'empty__hint' }, t('results.empty_hint')),
      h('div', { class: 'empty__cta' }, h('button', { class: 'btn btn--primary btn--lg', html: icon('play', 16) + `<span>${t('results.run_now')}</span>`, onclick: () => A.runSimulation() })))));
  }

  // Ctrl+C copies selected row (or all visible rows) as TSV
  el.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'c') return;
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    const r = state.results;
    if (!r) return;
    const rows = (r.rows || []).filter((x) => !filterVar || x.variable === filterVar);
    const pick = selectedIdx >= 0 && rows[selectedIdx] ? [rows[selectedIdx]] : rows;
    const text = pick.map((x) => `${x.variable}\t${getLang() === 'en' ? x.label_en : x.label}\t${x.display}`).join('\n');
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast(t('toast.copied_tsv', { n: pick.length }), 'ok')).catch(() => {});
  });
  el.tabIndex = -1;

  on('state:results', () => { if (state.page === 'results') render(); });
  on('state:diagnostics', () => { if (state.page === 'results') render(); });
  on('page:changed', (p) => { if (p === 'results') render(); });
  on('state:params', () => { if (state.page === 'results' && state.results) render(); });
  return { el, update: render };
}
