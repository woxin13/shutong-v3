// PDF report export flow (F2b): modal → rasterise pages → `export_pdf_report`.
// NOTE: this module must not import `actions.js` (actions re-exports us → cycle).

import { h } from '../dom.js';
import { state } from '../store.js';
import { t } from '../i18n.js';
import { toast, openModal } from '../layers.js';
import { call } from '../api.js';
import { buildReportModel, renderReportPages } from './report.js';

function errText(e) { return (e && e.message) || String(e); }

/**
 * Open the "export PDF report" modal. Validates results first (no modal without results),
 * then rasterises the report and calls the Rust command. Failures keep the modal open.
 */
export async function exportPdfFlow() {
  if (!state.results) { toast(t('results.empty_run_first'), 'warn'); return; }
  let model;
  try { model = buildReportModel(state); } catch (e) { toast(errText(e), 'err'); return; }

  let base = '';
  try { base = await call('default_export_name', { kind: 'report', what: (state.schema && state.schema.dataset) || '' }); } catch (e) { base = '报告'; }
  const dir0 = (state.settings && state.settings.last_export_dir) || (state.info && state.info.exe_dir) || '';

  const dirInput = h('input', { class: 'input mono', value: dir0, placeholder: t('modal.export_dir') });
  const nameInput = h('input', { class: 'input', value: base, placeholder: t('modal.export_name') });

  const hint = h('div', { class: 'pdf-hint small dim' },
    h('div', {}, t('pdf.hint_pages', { n: model.pageCount })),
    h('div', {}, t('pdf.hint_sections', { rows: model.rows.length, k: model.charts.length, types: model.charts.map((c) => c.title).join('、') })),
    h('div', {}, model.algo ? t('pdf.hint_algo', { n: model.algo.rows.length, name: model.algo.name }) : t('pdf.hint_no_algo')),
    (state.results && state.results.meta && state.results.meta.stale) ? h('div', {}, t('pdf.hint_stale')) : null);

  const body = h('div', { class: 'col' },
    h('div', { class: 'field' },
      h('label', { class: 'field__label' }, h('span', {}, t('modal.export_dir'))),
      h('div', { class: 'row' },
        h('div', { class: 'field__box grow' }, dirInput),
        h('button', { class: 'btn btn--ghost', type: 'button', onclick: async () => { const d = await call('pick_directory', { current: dirInput.value }); if (d) dirInput.value = d; } }, t('common.browse')))),
    h('div', { class: 'field' },
      h('label', { class: 'field__label' }, h('span', {}, t('modal.export_name'))),
      h('div', { class: 'field__box' }, nameInput)),
    hint);

  openModal({
    title: t('modal.export_pdf_title'), size: 'sm', body,
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      {
        label: t('modal.export_go'), kind: 'primary', id: 'pdf-go',
        onClick: async () => {
          const btn = document.querySelector('.modal [data-act="pdf-go"]');
          if (btn) { btn.disabled = true; btn.textContent = t('pdf.generating'); }
          try {
            const { pages } = await renderReportPages(model);
            const dir = dirInput.value.trim();
            const out = await call('export_pdf_report', { dir, base_name: nameInput.value.trim(), title: model.title, pages });
            if (state.settings) state.settings.last_export_dir = dir;
            toast(t('toast.exported', { n: out.files.length, path: out.files[0] }), 'ok');
            return;                                 // returning undefined → the modal closes itself
          } catch (e) {
            toast(errText(e), 'err');
            if (btn) { btn.disabled = false; btn.textContent = t('modal.export_go'); }
            return false;                           // keep the modal open so the user can retry
          }
        },
      },
    ],
  });
}
