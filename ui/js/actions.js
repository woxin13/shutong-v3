// Shared high-level actions used by the shell and all pages.

import { call } from './api.js';
export { call } from './api.js';
import { state, patch, emit } from './store.js';
export { patch, state } from './store.js';
import { toast, confirmDialog, openModal } from './layers.js';
import { t } from './i18n.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { refreshRecent } from './recent.js';

export function errText(e) { return (e && e.message) || String(e); }

let booted = false;

export async function initApp() {
  const [info, settings, algorithms, metrics, catalog, customMetrics, model, params, recent] = await Promise.all([
    call('app_info'), call('get_settings'), call('list_algorithms'), call('list_metrics'),
    call('chart_catalog'), call('list_custom_metrics'), call('get_model'), call('set_params', { patch: {} }),
    call('recent_projects').catch(() => []),
  ]);
  patch({ info, settings, algorithms, metrics, catalog, customMetrics, model, params, recent: recent || [], projectPath: (info && info.project_path) || '' });
  await Promise.all([refreshDatasets(), refreshSchema(true), refreshResults(), refreshAlgoMetricCatalog()]);
  await refreshPrecheck();
  booted = true;
  return info;
}

export async function refreshDatasets() {
  try { patch({ datasets: await call('list_datasets') }); } catch { /* ignore */ }
}

export async function refreshSchema(silent = false) {
  try {
    const schema = await call('get_schema');
    patch({ schema, ...(silent ? {} : { dirty: true }) });
    if (schema.cols > 0) await refreshPreview();
  } catch (e) {
    if (!silent) console.warn(e);
  }
}

export async function refreshPreview() {
  try { patch({ preview: await call('get_preview', { offset: 0, limit: 200 }) }); } catch { /* no data */ }
}

export async function refreshModel() {
  try {
    patch({ model: await call('get_model') });
    await refreshAlgoMetricCatalog();
  } catch { /* ignore */ }
}

/** Fetch selectable algorithm-specific metrics for the active algorithm (or a given one). */
export async function refreshAlgoMetricCatalog(algo = null) {
  try {
    const name = algo || (state.model && state.model.algorithm ? state.model.algorithm.name : null);
    const algoMetricCatalog = await call('algo_metrics_catalog', { algo: name });
    patch({ algoMetricCatalog });
    return algoMetricCatalog;
  } catch { return null; }
}

export async function refreshPrecheck() {
  try { patch({ precheck: await call('precheck') }); } catch { /* ignore */ }
}

export async function refreshResults() {
  try {
    const results = await call('get_results');
    let diagnostics = null;
    try { diagnostics = await call('get_diagnostics'); } catch { /* ignore */ }
    patch({ results, diagnostics, stale: !!results.meta.stale });
  } catch (e) {
    if (e.code === 'E_STATE') patch({ results: null, diagnostics: null, stale: false });
  }
}

export async function refreshParams() {
  try { patch({ params: await call('set_params', { patch: {} }) }); } catch { /* ignore */ }
}

export async function afterConfigChange() {
  await refreshPrecheck();
  await refreshModel();
  await refreshResults();
}

/* ---------------- import ---------------- */
export async function importFile(path = null) {
  try {
    const r = await call('import_file', { path });
    patch({ datasets: r.datasets, page: 'data' });
    await refreshSchema();
    await refreshModel();
    await refreshParams();
    await afterConfigChange();
    if (r.warnings && r.warnings.length) {
      toast(r.warnings[0], 'warn');
    }
    const ds = r.datasets.find((d) => d.id === r.active) || r.datasets[0];
    toast(t('toast.imported', { name: ds ? ds.name : r.file_name, rows: ds ? ds.rows : 0, cols: ds ? ds.cols : 0 }), 'ok');
    emit('page:changed', 'data');
    return r;
  } catch (e) {
    if (e.code === 'E_CANCELLED') return null;
    toast(t('toast.import_fail', { msg: errText(e) }), 'err');
    return null;
  }
}

export async function selectDataset(id) {
  try {
    await call('select_dataset', { id });
    await refreshDatasets();
    await refreshSchema();
    await refreshModel();
    await refreshParams();
    await afterConfigChange();
    patch({ results: null, diagnostics: null });
  } catch (e) { toast(errText(e), 'err'); }
}

/* ---------------- columns ---------------- */
export async function updateColumn(col, patchObj) {
  try {
    const schema = await call('update_column', { col, patch: patchObj });
    patch({ schema });
    await afterConfigChange();
    return true;
  } catch (e) { toast(errText(e), 'err'); return false; }
}

export async function renameColumn(col, newName) {
  try {
    const schema = await call('rename_column', { col, new_name: newName });
    patch({ schema });
    await refreshModel();
    await afterConfigChange();
    toast(t('toast.renamed'), 'ok');
    return true;
  } catch (e) { toast(errText(e), 'err'); return false; }
}

export async function deleteColumn(col) {
  const ok = await confirmDialog({ title: t('cfg.delete_title'), message: t('cfg.delete_body', { name: col }), danger: true, okLabel: t('common.delete') });
  if (!ok) return false;
  try {
    const schema = await call('delete_column', { col });
    patch({ schema });
    await refreshModel();
    await afterConfigChange();
    toast(t('toast.deleted', { name: col }), 'ok');
    return true;
  } catch (e) { toast(errText(e), 'err'); return false; }
}

export async function bulkColumns(op) {
  try {
    const schema = await call('bulk_columns', { op });
    patch({ schema });
    await afterConfigChange();
    return true;
  } catch (e) { toast(errText(e), 'err'); return false; }
}

/* ---------------- model ---------------- */
export async function setModel(patchObj, opts = {}) {
  try {
    const model = await call('set_model', { patch: patchObj });
    patch({ model });
    await refreshAlgoMetricCatalog();
    if (!opts.silent) await afterConfigChange();
    return model;
  } catch (e) { toast(errText(e), 'err'); return null; }
}

export async function validateFormula(expr, bindings) {
  try {
    const check = await call('validate_formula', { expr, bindings });
    patch({ formulaCheck: check });
    if (state.model) { state.model.formula = { expr, bindings, check }; emit('state:formula', check); }
    return check;
  } catch (e) { toast(errText(e), 'err'); return null; }
}

export async function fitPreview(columns = null, force = false) {
  try {
    const recs = await call('fit_preview', { columns, force });
    if (state.model) { state.model.fit = { ...(state.model.fit || {}), recommendations: recs }; emit('state:fit', recs); }
    return recs;
  } catch (e) { toast(errText(e), 'err'); return null; }
}

export async function validateAlgorithm(name, params) {
  try { return await call('validate_algorithm', { name, params }); }
  catch (e) { toast(errText(e), 'err'); return null; }
}

/* ---------------- custom algorithms ---------------- */
export async function saveCustomAlgorithm(algo, originalName = null) {
  const algorithms = await call('save_custom_algorithm', { algo, original_name: originalName });
  patch({ algorithms });
  await refreshModel();
  await afterConfigChange();
  return algorithms;
}

export async function deleteCustomAlgorithm(name) {
  const algorithms = await call('delete_custom_algorithm', { name });
  let settings = null;
  try { settings = await call('get_settings'); } catch { /* ignore */ }
  patch({ algorithms, ...(settings ? { settings } : {}) });
  await refreshModel();
  await afterConfigChange();
  return algorithms;
}

export async function testCustomAlgorithm(algo) {
  return await call('test_custom_algorithm', { algo });
}

export async function setDefaultAlgorithm(name) {
  const settings = await call('set_default_algorithm', { name });
  patch({ settings });
  return settings;
}

/* ---------------- params ---------------- */
export async function setParams(patchObj) {
  try {
    const params = await call('set_params', { patch: patchObj });
    patch({ params });
    await refreshPrecheck();
    await refreshResults();
    return params;
  } catch (e) { toast(errText(e), 'err'); return null; }
}

/* ---------------- run ---------------- */
export async function runSimulation() {
  if (state.running) return;
  patch({ running: true, stale: false });
  emit('run:start');
  try {
    const s = await call('run_simulation');
    patch({ running: false });
    await refreshParams();
    await refreshResults();
    await refreshPrecheck();
    emit('run:done', s);
    toast(t('toast.run_done', { n: s.n_rows, ms: s.elapsed_ms }), 'ok', { action: { label: t('nav.results') === '结果与导出' ? '查看结果' : 'View', onClick: () => switchPage('results') } });
    return s;
  } catch (e) {
    patch({ running: false });
    emit('run:done', null);
    if (e.code === 'E_CANCELLED') toast(t('toast.run_cancelled'), 'info');
    else toast(t('toast.run_fail', { msg: errText(e) }), 'err');
    return null;
  }
}

export async function cancelRun() {
  try { await call('cancel_run'); } catch { /* ignore */ }
}

let currentPage = 'data';
export function switchPage(name) {
  currentPage = name;
  patch({ page: name });
  emit('page:changed', name);
}
export function getPage() { return currentPage; }

/* ---------------- PDF report / standalone studio window ---------------- */
export { exportPdfFlow } from './report/export-pdf.js';
export { openRecentProject, removeRecent, clearRecent } from './recent.js';

/** Open (or focus) the standalone drawing window (manual drawing, NOT the auto chart studio). */
export async function openDrawWindow() {
  try {
    return await call('open_draw_window');
  } catch (e) {
    toast(errText(e), 'err');
    return null;
  }
}

/* ---------------- export / project ---------------- */
export async function exportFlow(fmt) {
  if (!state.results) { toast(t('results.empty_title'), 'warn'); return; }
  let base = '';
  try { base = await call('default_export_name', { kind: 'result', what: state.results.variables[0] || '' }); } catch { base = '数统结果'; }
  let dir = (state.settings && state.settings.last_export_dir) || (state.info && state.info.exe_dir) || '';
  const dirInput = h('input', { class: 'input mono', value: dir, placeholder: t('modal.export_dir') });
  const nameInput = h('input', { class: 'input', value: base, placeholder: t('modal.export_name') });
  const body = h('div', { class: 'col' },
    h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('modal.export_dir'))),
      h('div', { class: 'row' }, h('div', { class: 'field__box grow' }, dirInput), h('button', { class: 'btn btn--ghost', onclick: async () => { const d = await call('pick_directory', { current: dirInput.value }); if (d) dirInput.value = d; } }, t('common.browse')))),
    h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('modal.export_name'))), h('div', { class: 'field__box' }, nameInput)),
    fmt === 'xlsx' ? h('div', { class: 'small dim' }, '统计汇总 / 抽样明细 / 敏感性分析 · 3 个工作表') : h('div', { class: 'small dim' }, '汇总 + 抽样明细（_samples.csv）· UTF-8-SIG'),
  );
  openModal({
    title: t('modal.export_title') + ' · ' + fmt.toUpperCase(), body, size: 'sm',
    buttons: [
      { label: t('common.cancel'), kind: 'ghost' },
      { label: t('modal.export_go'), kind: 'primary', onClick: async (close) => {
        try {
          const out = await call('export_results', { fmt, dir: dirInput.value.trim(), base_name: nameInput.value.trim() });
          if (state.settings) state.settings.last_export_dir = dirInput.value.trim();
          toast(t('toast.exported', { n: out.files.length, path: out.files[0] }), 'ok');
          close();
        } catch (e) { toast(errText(e), 'err'); }
      } },
    ],
  });
}

export async function saveProjectFlow() {
  try {
    const r = await call('save_project', { path: null });
    patch({ dirty: false, projectPath: r.path });
    await refreshRecent();
    toast(t('toast.saved', { path: r.path }), 'ok');
    emit('project:saved', r);
    return r;
  } catch (e) {
    if (e.code === 'E_CANCELLED') return null;
    toast(t('toast.save_fail', { msg: errText(e) }), 'err');
    return null;
  }
}

async function refreshAllAfterProject() {
  await refreshDatasets();
  await refreshSchema(true);
  await refreshModel();
  await refreshParams();
  patch({ customMetrics: await call('list_custom_metrics') });
  await afterConfigChange();
  patch({ results: null, diagnostics: null, dirty: false });
  await refreshResults();
  await refreshRecent();
}

function relocateModal(relocation, path) {
  const body = h('div', { class: 'col' },
    h('div', {}, t('modal.relocate_body', { path: relocation.path || '' })),
    h('div', { class: 'alert alert--warn', html: icon('warn', 16) + '<span>' + (relocation.file_name || '') + '</span>' }),
  );
  openModal({
    title: t('modal.relocate_title'), body, size: '',
    buttons: [
      { label: t('modal.relocate_abort'), kind: 'ghost', id: 'relocate-abort', onClick: async () => { try { await call('abort_open_project'); } catch { /* ignore */ } toast(t('toast.aborted'), 'info'); } },
      { label: t('modal.relocate_choose'), kind: 'primary', id: 'relocate-choose', onClick: async (close) => {
        try {
          const picked = await call('pick_file', { current: relocation.path || '' });
          if (!picked) return false;
          const r = await call('relocate_data', { path: picked });
          await refreshAllAfterProject();
          patch({ dirty: false, projectPath: r.path || path || '' });
          await refreshRecent();
          toast(t('toast.relocated'), 'ok');
          close();
        } catch (e) { toast(errText(e), 'err'); }
      } },
    ],
  });
}

export async function openProjectFlow() {
  try {
    const r = await call('open_project', { path: null });
    if (r.relocation) { relocateModal(r.relocation, r.path); return; }
    await refreshAllAfterProject();
    patch({ dirty: false, projectPath: r.path });
    if (r.warnings && r.warnings.length) toast(r.warnings[0], 'warn');
    toast(t('toast.opened', { name: (r.path || '').split(/[\\/]/).pop() }), 'ok');
  } catch (e) {
    if (e.code === 'E_CANCELLED') return;
    toast(errText(e), 'err');
  }
}

export function bootedOnce() { return booted; }

export { refreshAllAfterProject, relocateModal };
