// ① Data page: dropzone + dataset cards + virtual preview table.

import { h, clear, fmt } from '../dom.js';
import { state, on } from '../store.js';
import { t, typeLabel } from '../i18n.js';
import { icon } from '../icons.js';
import { createVTable, badge } from '../widgets.js';
import * as A from '../actions.js';
import { recentRows } from '../recent.js';

let vtable = null;

function dtypeBadge(dt) {
  const map = { numeric: 'num', categorical: 'cat', datetime: 'date', bool: 'bool', empty: 'empty' };
  return badge(typeLabel(dt), 'badge--' + (map[dt] || 'cat'));
}

export function createDataPage() {
  const el = h('section', { class: 'page', 'data-page': 'data' });
  const title = h('h1', { class: 'page__title' });
  const sub = h('p', { class: 'page__sub' });
  const btnCfg = h('button', { class: 'btn btn--ghost', html: icon('sliders', 15) + '<span></span>', onclick: () => A.switchPage('config') });
  const btnImport = h('button', { class: 'btn btn--secondary', html: icon('import', 15) + '<span></span>', onclick: () => A.importFile(null) });
  const head = h('div', { class: 'page__head' }, h('div', {}, title), h('div', { class: 'page__actions' }, btnCfg, btnImport));
  const body = h('div', { class: 'page__body' });
  el.append(head, sub, body);

  const onDrag = (over) => { if (vtable) { /* noop */ } const dz = el.querySelector('.dropzone'); if (dz) dz.classList.toggle('is-drag', over); };
  on('drag:over', () => onDrag(true));
  on('drag:leave', () => onDrag(false));
  on('state:schema', () => render());
  on('state:page', () => { if (state.page === 'data') render(); });

  function render() {
    title.textContent = t('page.data.title');
    sub.textContent = t('page.data.sub');
    btnCfg.querySelector('span').textContent = t('data.col_cfg');
    btnImport.querySelector('span').textContent = t('data.import');
    const has = state.schema && state.schema.cols > 0;
    btnCfg.disabled = !has;
    clear(body);
    if (vtable) { vtable.destroy(); vtable = null; }
    if (!has) renderEmpty(); else renderData();
  }

  function renderEmpty() {
    const dz = h('div', { class: 'dropzone dropzone--hero', id: 'dropzone', onclick: (e) => { if (e.target.closest('button')) return; A.importFile(null); } },
      h('div', { class: 'dz-icon', html: icon('upload', 28) }),
      h('div', { class: 'dz-title' }, t('data.drop_title')),
      h('div', { class: 'dz-hint' }, t('data.drop_hint')),
      h('div', { class: 'dz-formats' }, badge('CSV', 'badge--num'), badge('XLSX', 'badge--bool'), badge('JSON', 'badge--cat')),
      h('div', { class: 'dz-actions' }, h('button', { class: 'btn btn--primary btn--lg', html: icon('import', 16) + `<span>${t('data.choose')}</span>`, onclick: (e) => { e.stopPropagation(); A.importFile(null); } })),
    );
    const feats = [
      ['table', 'data.feature1_t', 'data.feature1_d'],
      ['model', 'data.feature2_t', 'data.feature2_d'],
      ['sparkle', 'data.feature3_t', 'data.feature3_d'],
    ].map(([ic, kt, kd]) => h('div', { class: 'card feature' },
      h('div', { class: 'feature__ico', html: icon(ic, 18) }),
      h('div', {}, h('div', { class: 'feature__t' }, t(kt)), h('div', { class: 'feature__d' }, t(kd)))));
    const grid = h('div', { class: 'feature-grid' }, feats);
    if ((state.recent || []).length) {
      const card = h('div', { class: 'card rcpt-card' },
        h('div', { class: 'card__head' }, h('div', { class: 'card__title', html: icon('clock', 16) + `<span>${t('recent.title')}</span>` })),
        h('div', { class: 'card__body' }, recentRows(state.recent)));
      body.append(dz, card, grid);
    } else {
      body.append(dz, grid);
    }
  }

  function renderData() {
    const sc = state.schema;
    const ds = (state.datasets || []).find((d) => d.id === sc.active_dataset) || (state.datasets || [])[0] || { name: sc.dataset, rows: sc.rows, cols: sc.cols };

    const dz = h('div', { class: 'dropzone dropzone--compact', id: 'dropzone', onclick: () => A.importFile(null) },
      h('div', { class: 'dz-icon', html: icon('upload', 22) }),
      h('div', { class: 'grow' }, h('div', { class: 'dz-title', style: { fontSize: '14.5px' } }, t('data.drop_compact')), h('div', { class: 'dz-hint' }, t('data.drop_compact_hint'))),
      h('button', { class: 'btn btn--secondary btn--sm', html: icon('import', 14) + `<span>${t('data.choose')}</span>`, onclick: (e) => { e.stopPropagation(); A.importFile(null); } }),
    );

    const tile = (ic, label, value, hint) => h('div', { class: 'stat-tile' },
      h('div', { class: 'stat-tile__label', html: icon(ic, 13) + `<span>${label}</span>` }),
      h('div', { class: 'stat-tile__value' }, value),
      hint ? h('div', { class: 'stat-tile__hint' }, hint) : null);

    const tiles = h('div', { class: 'stats-row' },
      tile('table', t('data.rows'), fmt.int(sc.rows), t('data.datasets') + ': ' + (state.datasets || []).length),
      tile('hash', t('data.cols'), fmt.int(sc.cols), `${t('cfg.summary', { e: sc.counts.enabled, n: sc.cols, o: sc.counts.output })}`),
      tile('warn', t('data.missing'), (sc.missing_pct * 100).toFixed(2) + '%', `${t('cfg.missing')} ${sc.counts.missing} · ${t('cfg.outliers')} ${sc.counts.outliers}`),
      tile('target', t('data.outputs'), fmt.int(sc.counts.output), ds.name || sc.dataset),
    );
    body.append(h('div', { class: 'data-grid' }, dz, tiles));

    // datasets strip
    if ((state.datasets || []).length > 1) {
      body.append(h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '6px' } },
        h('span', { class: 'cap', style: { marginRight: '4px' } }, t('data.datasets')),
        state.datasets.map((d) => h('button', { class: `dataset-pill ${d.active ? 'is-active' : ''}`, onclick: () => A.selectDataset(d.id) }, `${d.name} · ${fmt.int(d.rows)}×${d.cols}`))));
    }

    // preview
    const card = h('div', { class: 'card' });
    const chips = h('div', { class: 'preview-chips' }, (sc.columns || []).map((c) => h('span', { class: 'chip' }, h('span', { class: 'trunc', title: c.name }, c.name), dtypeBadge(c.dtype))));
    const preview = state.preview;
    const pvHint = preview ? t('data.preview_hint', { n: preview.rows.length, total: preview.total }) : '';
    card.append(h('div', { class: 'card__head' },
      h('div', { class: 'card__title', html: icon('table', 16) + `<span>${t('data.preview')}</span>` }),
      badge(sc.dataset || 'Sheet', 'badge--info'),
      h('span', { class: 'grow' }),
      h('span', { class: 'card__sub' }, pvHint)));
    const tableWrap = h('div', { class: 'preview-wrap' });
    card.append(h('div', { class: 'card__body' }, chips, tableWrap));
    body.append(card);

    if (preview && preview.columns.length) {
      vtable = createVTable(tableWrap, {
        columns: preview.columns.map((c, i) => ({
          key: 'c' + i, label: c.name, fr: 1, width: i === 0 ? 96 : undefined, align: c.dtype === 'numeric' ? 'num' : '',
          render: (row) => { const v = row[i]; return { text: v === null || v === undefined ? '—' : v, cls: v === null || v === undefined ? 'dim' : '' }; },
        })),
        rows: preview.rows,
        emptyText: '',
      });
      vtable.setRows(preview.rows);
    } else {
      tableWrap.appendChild(h('div', { class: 'vtable__empty' }, t('common.loading')));
    }
  }

  on('state:preview', () => { if (state.page === 'data') render(); });
  on('state:datasets', () => { if (state.page === 'data') render(); });
  on('state:recent', () => { if (state.page === 'data') render(); });
  return { el, update: render };
}
