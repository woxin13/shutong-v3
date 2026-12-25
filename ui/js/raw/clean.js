// Automatic data cleaning modal (data-configuration step).
// Backend: clean_scan(options) -> CleanReport, clean_apply(options) -> { report, schema }.

import { h, clear } from '../dom.js';
import { state, patch } from '../store.js';
import { switchEl } from '../widgets.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { toast, openModal } from '../layers.js';
import { call } from '../api.js';
import * as A from '../actions.js';

const DEFAULT_OPTIONS = {
  trim_whitespace: true,
  normalize_missing: true,
  remove_duplicates: true,
  missing_strategy: 'median',
  outlier_strategy: 'winsorize',
  outlier_k: 1.5,
  drop_empty_cols: false,
};

function fmtInt(n) { return Number(n || 0).toLocaleString('en-US'); }

export function openCleanModal() {
  if (!state.schema || state.schema.cols === 0) { toast(t('raw.no_data'), 'warn'); return; }
  const opt = { ...DEFAULT_OPTIONS };
  let report = null;
  let busy = false;
  let seq = 0;
  let timer = null;

  const summaryEl = h('div', { class: 'clean-summary' });
  const actionsEl = h('div', { class: 'clean-actions' });
  const notesEl = h('div', { class: 'clean-notes' });
  const tableEl = h('div', { class: 'clean-table-wrap' });
  const statusEl = h('span', { class: 'small dim' }, '');

  const chkTrim = switchEl(opt.trim_whitespace, (v) => { opt.trim_whitespace = v; schedule(); });
  const chkDup = switchEl(opt.remove_duplicates, (v) => { opt.remove_duplicates = v; schedule(); });
  const chkEmpty = switchEl(opt.drop_empty_cols, (v) => { opt.drop_empty_cols = v; schedule(); });

  const missSel = h('select', { class: 'select' },
    [['keep', t('clean.miss_keep')], ['drop', t('clean.miss_drop')], ['median', t('clean.miss_median')], ['mean', t('clean.miss_mean')], ['mode', t('clean.miss_mode')], ['ffill', t('clean.miss_ffill')]]
      .map(([v, lab]) => h('option', { value: v, selected: v === opt.missing_strategy }, lab)));
  missSel.addEventListener('change', () => { opt.missing_strategy = missSel.value; schedule(); });

  const outSel = h('select', { class: 'select' },
    [['none', t('clean.out_none')], ['winsorize', t('clean.out_winsor')], ['remove', t('clean.out_remove')]]
      .map(([v, lab]) => h('option', { value: v, selected: v === opt.outlier_strategy }, lab)));
  outSel.addEventListener('change', () => { opt.outlier_strategy = outSel.value; schedule(); });

  const kInp = h('input', { class: 'input num', type: 'number', min: '0.5', max: '5', step: '0.25', value: String(opt.outlier_k), style: { width: '84px' } });
  kInp.addEventListener('change', () => {
    const v = Number(kInp.value);
    opt.outlier_k = Number.isFinite(v) && v > 0 ? Math.max(0.5, Math.min(5, v)) : 1.5;
    kInp.value = String(opt.outlier_k);
    schedule();
  });

  const body = h('div', { class: 'clean-modal' },
    h('div', { class: 'small dim', style: { lineHeight: '18px' } }, t('clean.sub')),
    h('div', { class: 'clean-opts' },
      h('label', { class: 'clean-opt' }, chkTrim, h('span', {}, t('clean.opt_trim'))),
      h('label', { class: 'clean-opt' }, chkDup, h('span', {}, t('clean.opt_dup'))),
      h('label', { class: 'clean-opt' }, chkEmpty, h('span', {}, t('clean.opt_empty_cols'))),
      h('div', { class: 'clean-opt clean-opt--field' }, h('span', { class: 'small dim' }, t('clean.missing')), missSel),
      h('div', { class: 'clean-opt clean-opt--field' }, h('span', { class: 'small dim' }, t('clean.outlier')), outSel),
      h('div', { class: 'clean-opt clean-opt--field' }, h('span', { class: 'small dim' }, t('clean.k')), kInp)),
    h('div', { class: 'alert alert--warn', style: { fontSize: '12px' }, html: icon('warn', 14) + `<span>${t('clean.stale_hint')}</span>` }),
    summaryEl, actionsEl, notesEl, tableEl,
    h('div', { class: 'row', style: { gap: '8px' } }, statusEl));

  function renderReport() {
    clear(summaryEl); clear(actionsEl); clear(notesEl); clear(tableEl);
    if (!report) { summaryEl.appendChild(h('div', { class: 'small dim' }, t('common.loading'))); return; }
    const r = report;
    const rowsLine = t('clean.summary_rows', { a: fmtInt(r.before_rows), b: fmtInt(r.after_rows) }) + ' · ' + t('clean.summary_cols', { a: r.before_cols, b: r.after_cols });
    const cards = h('div', { class: 'clean-cards' },
      h('div', { class: 'clean-card' }, h('div', { class: 'clean-card__k' }, t('clean.detected')), h('div', { class: 'clean-card__v' }, rowsLine)),
      h('div', { class: 'clean-card' }, h('div', { class: 'clean-card__k' }, t('clean.missing')), h('div', { class: 'clean-card__v' }, t('clean.summary_missing', { n: fmtInt(r.missing_total), f: fmtInt(r.missing_filled), d: fmtInt(r.missing_dropped_rows) }))),
      h('div', { class: 'clean-card' }, h('div', { class: 'clean-card__k' }, t('clean.opt_dup')), h('div', { class: 'clean-card__v' }, t('clean.summary_dup', { n: fmtInt(r.duplicates_removed) }))),
      h('div', { class: 'clean-card' }, h('div', { class: 'clean-card__k' }, t('clean.outlier')), h('div', { class: 'clean-card__v' }, t('clean.summary_outlier', { n: fmtInt(r.outliers_detected), w: fmtInt(r.outliers_winsorized), r: fmtInt(r.outliers_removed_rows) }))),
      h('div', { class: 'clean-card' }, h('div', { class: 'clean-card__k' }, 'Trim / NA'), h('div', { class: 'clean-card__v' }, t('clean.summary_trim', { n: fmtInt(r.trimmed_cells), m: fmtInt(r.placeholders_normalized) }))));
    summaryEl.appendChild(cards);
    if (r.actions && r.actions.length) {
      actionsEl.appendChild(h('div', { class: 'prop-label', style: { marginBottom: '4px' } }, t('clean.actions')));
      actionsEl.appendChild(h('ul', { class: 'clean-list' }, r.actions.map((a) => h('li', {}, a))));
    } else {
      actionsEl.appendChild(h('div', { class: 'small dim' }, t('clean.no_issue')));
    }
    if (r.notes && r.notes.length) {
      notesEl.appendChild(h('div', { class: 'prop-label', style: { marginBottom: '4px' } }, t('clean.notes')));
      notesEl.appendChild(h('ul', { class: 'clean-list clean-list--note' }, r.notes.map((a) => h('li', {}, a))));
    }
    if (r.columns && r.columns.length) {
      tableEl.appendChild(h('div', { class: 'prop-label', style: { margin: '2px 0 4px' } }, t('clean.col_table')));
      const head = h('div', { class: 'clean-trow clean-trow--head' },
        h('span', { class: 'clean-tc clean-tc--name' }, t('cfg.col_name')),
        h('span', { class: 'clean-tc' }, t('clean.col_kind')),
        h('span', { class: 'clean-tc' }, t('clean.col_missing')),
        h('span', { class: 'clean-tc' }, t('clean.col_filled')),
        h('span', { class: 'clean-tc' }, t('clean.col_outliers')),
        h('span', { class: 'clean-tc' }, t('clean.col_winsor')),
        h('span', { class: 'clean-tc' }, t('clean.col_trim')));
      const rows = r.columns.map((c) => h('div', { class: 'clean-trow' },
        h('span', { class: 'clean-tc clean-tc--name', title: c.name }, c.name),
        h('span', { class: 'clean-tc' }, c.kind === 'numeric' ? t('clean.kind_numeric') : t('clean.kind_text')),
        h('span', { class: 'clean-tc mono' }, String(c.missing)),
        h('span', { class: 'clean-tc mono' }, String(c.filled)),
        h('span', { class: 'clean-tc mono' }, String(c.outliers)),
        h('span', { class: 'clean-tc mono' }, String(c.winsorized)),
        h('span', { class: 'clean-tc mono' }, String(c.trimmed))));
      tableEl.appendChild(h('div', { class: 'clean-table' }, head, ...rows));
    }
  }

  async function scan() {
    const my = ++seq;
    busy = true;
    statusEl.textContent = t('common.loading');
    try {
      const rep = await call('clean_scan', { options: opt });
      if (my !== seq) return;
      report = rep;
      renderReport();
      statusEl.textContent = '';
    } catch (e) {
      if (my !== seq) return;
      report = null;
      statusEl.textContent = '';
      toast(A.errText(e), 'err');
      summaryEl.appendChild(h('div', { class: 'small dim' }, A.errText(e)));
    } finally { if (my === seq) busy = false; }
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(scan, 220); }

  openModal({
    title: t('clean.title'), size: 'lg', body,
    buttons: [
      { label: t('common.cancel'), kind: 'ghost', onClick: () => { clearTimeout(timer); } },
      { label: t('clean.scan'), kind: 'ghost', id: 'clean-rescan', onClick: () => { scan(); return false; } },
      { label: t('clean.apply'), kind: 'primary', id: 'clean-apply', onClick: async (close) => {
        clearTimeout(timer);
        try {
          const res = await call('clean_apply', { options: opt });
          // refresh all dependent state
          await A.refreshSchema(true);
          patch({ dirty: true });
          await A.refreshPreview();
          await A.refreshDatasets();
          try { await A.refreshResults(); } catch (e) { /* ignore */ }
          try { await A.refreshPrecheck(); } catch (e) { /* ignore */ }
          toast(t('clean.applied', { rows: res.schema.rows, cols: res.schema.cols }), 'ok');
          showResult(res.report);
        } catch (e) { toast(A.errText(e), 'err'); return false; }
      } },
    ],
    onClose: () => { clearTimeout(timer); },
  });
  renderReport();
  scan();
}

function showResult(report) {
  const r = report;
  const body = h('div', { class: 'clean-modal' },
    h('div', { class: 'clean-cards' },
      h('div', { class: 'clean-card' }, h('div', { class: 'clean-card__k' }, t('clean.detected')), h('div', { class: 'clean-card__v' }, t('clean.summary_rows', { a: fmtInt(r.before_rows), b: fmtInt(r.after_rows) }) + ' · ' + t('clean.summary_cols', { a: r.before_cols, b: r.after_cols }))),
      h('div', { class: 'clean-card' }, h('div', { class: 'clean-card__k' }, t('clean.missing')), h('div', { class: 'clean-card__v' }, t('clean.summary_missing', { n: fmtInt(r.missing_total), f: fmtInt(r.missing_filled), d: fmtInt(r.missing_dropped_rows) }))),
      h('div', { class: 'clean-card' }, h('div', { class: 'clean-card__k' }, t('clean.outlier')), h('div', { class: 'clean-card__v' }, t('clean.summary_outlier', { n: fmtInt(r.outliers_detected), w: fmtInt(r.outliers_winsorized), r: fmtInt(r.outliers_removed_rows) })))),
    r.actions && r.actions.length ? h('ul', { class: 'clean-list' }, r.actions.map((a) => h('li', {}, a))) : h('div', { class: 'small dim' }, t('clean.no_issue')),
    r.notes && r.notes.length ? h('ul', { class: 'clean-list clean-list--note' }, r.notes.map((a) => h('li', {}, a))) : null);
  openModal({ title: t('clean.applied_title'), body, buttons: [{ label: t('common.close'), kind: 'primary' }] });
}
