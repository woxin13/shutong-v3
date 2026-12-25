// ④ Parameters & metrics page.

import { h, clear, qs, fmt, debounce, parseNum } from '../dom.js';
import { state, on } from '../store.js';
import { t, getLang } from '../i18n.js';
import { icon } from '../icons.js';
import { badge, switchEl, segmented, numberField } from '../widgets.js';
import { toast, openModal, confirmDialog } from '../layers.js';
import * as A from '../actions.js';

const GROUPS = ['center', 'dispersion', 'range_shape', 'interval_risk', 'custom', 'algo'];

export function createParamsPage() {
  const el = h('section', { class: 'page', 'data-page': 'params' });
  const title = h('h1', { class: 'page__title' });
  const sub = h('p', { class: 'page__sub' });
  const body = h('div', { class: 'page__body' });
  el.append(h('div', { class: 'page__head' }, h('div', {}, title)), sub, body);

  function errFor(field) {
    const errs = (state.params && state.params.errors) || [];
    const e = errs.find((x) => x.field === field);
    return e ? e.message : '';
  }

  function render() {
    title.textContent = t('page.params.title');
    sub.textContent = t('page.params.sub');
    if (!state.params) return;
    const p = state.params;
    clear(body);

    /* ----- run params card ----- */
    const fTrials = numberField({
      label: t('params.n_trials'), value: p.n_trials, hint: t('params.n_trials_hint'),
      onCommit: async (v) => { const n = parseNum(v, NaN); if (!Number.isFinite(n)) { fTrials.setError(t('params.fix')); return; } const r = await A.setParams({ n_trials: Math.round(n) }); fTrials.setError(r ? errFor('n_trials') : ''); }
    });
    const seedInput = h('input', { class: 'input num', value: p.seed === null || p.seed === undefined ? '' : String(p.seed), placeholder: getLang() === 'en' ? 'random' : '随机', inputmode: 'numeric' });
    const seedErr = h('div', { class: 'field__err', hidden: true });
    const seedBox = h('div', { class: 'field__box' }, h('span', { html: icon('hash', 14) }), seedInput, p.seed === null || p.seed === undefined ? h('span', { class: 'field__affix' }, '?') : null);
    const seedField = h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('params.seed')), h('span', { class: 'hint' }, t('params.seed_hint'))), seedBox, seedErr);
    seedInput.addEventListener('blur', async () => {
      const raw = seedInput.value.trim();
      const r = await A.setParams({ seed: raw === '' ? null : parseNum(raw, NaN) });
      if (r) { const e = (r.errors || []).find((x) => x.field === 'seed'); if (e) { seedErr.hidden = false; seedErr.textContent = e.message; seedBox.dataset.invalid = '1'; } else { seedErr.hidden = true; delete seedBox.dataset.invalid; } }
    });
    seedInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') seedInput.blur(); });

    const fConf = numberField({
      label: t('params.confidence'), value: p.confidence, hint: t('params.confidence_hint'), suffix: '%',
      onCommit: async (v) => { const r = await A.setParams({ confidence: parseNum(v, NaN) }); fConf.setError(r ? errFor('confidence') : ''); }
    });
    const fTarget = numberField({
      label: t('params.target'), value: p.target_rel_pct, hint: t('params.target_hint'), suffix: '%',
      onCommit: async (v) => { const r = await A.setParams({ target_rel_pct: parseNum(v, NaN) }); fTarget.setError(r ? errFor('target_rel_pct') : ''); }
    });

    // percentiles chips
    const pctWrap = h('div', { class: 'pct-wrap' });
    const pctInput = h('input', { class: 'pct-input', placeholder: t('params.percentiles_hint'), inputmode: 'decimal' });
    function paintPct() {
      pctWrap.innerHTML = '';
      (state.params.percentiles || []).forEach((v) => {
        pctWrap.appendChild(h('span', { class: 'pct-chip' }, `P${v}`, h('button', { 'aria-label': 'remove', onclick: async () => { const next = state.params.percentiles.filter((x) => x !== v); await A.setParams({ percentiles: next }); } }, '×')));
      });
      pctWrap.appendChild(pctInput);
    }
    pctInput.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter' && e.key !== ',') return;
      e.preventDefault();
      const v = parseNum(pctInput.value, NaN);
      if (!Number.isFinite(v)) return;
      const next = Array.from(new Set([...(state.params.percentiles || []), v]));
      pctInput.value = '';
      await A.setParams({ percentiles: next });
    });
    paintPct();
    const pctErr = errFor('percentiles');
    const pctField = h('div', { class: 'field field--wide' },
      h('label', { class: 'field__label' }, h('span', {}, t('params.percentiles')), h('span', { class: 'hint' }, t('params.percentiles_hint'))),
      pctWrap, pctErr ? h('div', { class: 'field__err' }, pctErr) : null);

    // risk
    const risk = p.risk || { enabled: false, threshold: 0, direction: 'gt' };
    const thInput = h('input', { class: 'input num', value: String(risk.threshold ?? 0), inputmode: 'decimal', disabled: !risk.enabled });
    const thErr = h('div', { class: 'field__err', hidden: true });
    thInput.addEventListener('blur', async () => {
      const v = parseNum(thInput.value, NaN);
      if (!Number.isFinite(v)) { thErr.hidden = false; thErr.textContent = t('params.fix'); return; }
      const r = await A.setParams({ risk: { threshold: v } });
      const e = r && (r.errors || []).find((x) => x.field === 'risk.threshold');
      thErr.hidden = !e; if (e) thErr.textContent = e.message;
    });
    thInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') thInput.blur(); });
    const dirSeg = segmented([
      { id: 'gt', label: t('params.gt') }, { id: 'lt', label: t('params.lt') },
    ], risk.direction || 'gt', async (id) => { await A.setParams({ risk: { direction: id } }); }, { cls: 'segmented--sm' });
    const swRisk = switchEl(!!risk.enabled, async (v) => { await A.setParams({ risk: { enabled: v } }); });
    const riskField = h('div', { class: 'field field--wide' },
      h('label', { class: 'field__label' }, h('span', {}, t('params.risk')), h('span', { class: 'hint' }, risk.enabled ? t('params.risk_on') : t('params.risk_off'))),
      h('div', { class: 'field__box--risk', style: { flexDirection: 'column', alignItems: 'stretch', gap: '10px' } },
        h('label', { class: 'cfg-tog' }, swRisk, h('span', {}, t('params.risk_enable'))),
        h('div', { class: 'row', style: { flexWrap: 'wrap' } }, h('span', { class: 'small dim', style: { whiteSpace: 'nowrap' } }, t('params.threshold')), h('div', { class: 'field__box', style: { height: '30px', flex: '1 1 90px', minWidth: '90px' } }, thInput), dirSeg)),
      thErr);

    const swHist = switchEl(!!p.show_histogram, async (v) => { await A.setParams({ show_histogram: v }); });
    const histField = h('div', { class: 'field field--wide' },
      h('label', { class: 'field__label' }, h('span', {}, t('params.histogram')), h('span', { class: 'hint' }, t('params.histogram_hint'))),
      h('div', { class: 'row', style: { height: '34px' } }, swHist));

    const ENG_KEYS = ['mc', 'lhs', 'halton', 'mcmc', 'is', 'inv', 'strat', 'mlhs', 'sobol', 'faure', 'hammersley', 'lattice', 'antithetic', 'control', 'rejection', 'slice', 'amh', 'hmc', 'tis', 'ais', 'systematic'];
    const ENG_LABEL = { mc: 'engine.mc', lhs: 'engine.lhs', halton: 'engine.halton', mcmc: 'engine.mcmc', is: 'engine.is',
      inv: 'engine.inv', strat: 'engine.strat', mlhs: 'engine.mlhs', sobol: 'engine.sobol', faure: 'engine.faure', hammersley: 'engine.hammersley',
      lattice: 'engine.lattice', antithetic: 'engine.antithetic', control: 'engine.control', rejection: 'engine.rejection', slice: 'engine.slice',
      amh: 'engine.amh', hmc: 'engine.hmc', tis: 'engine.tis', ais: 'engine.ais', systematic: 'engine.systematic' };
    const ENG_DESC = { mc: 'engine.desc.mc', lhs: 'engine.desc.lhs', halton: 'engine.desc.halton', mcmc: 'engine.desc.mcmc', is: 'engine.desc.is',
      inv: 'engine.desc.inv', strat: 'engine.desc.strat', mlhs: 'engine.desc.mlhs', sobol: 'engine.desc.sobol', faure: 'engine.desc.faure', hammersley: 'engine.desc.hammersley',
      lattice: 'engine.desc.lattice', antithetic: 'engine.desc.antithetic', control: 'engine.desc.control', rejection: 'engine.desc.rejection', slice: 'engine.desc.slice',
      amh: 'engine.desc.amh', hmc: 'engine.desc.hmc', tis: 'engine.desc.tis', ais: 'engine.desc.ais', systematic: 'engine.desc.systematic' };
    const curEng = ENG_KEYS.includes(p.sampling_engine) ? p.sampling_engine : 'mc';
    const engSel = h('select', { class: 'select', style: { width: '100%' } });
    for (const k of ENG_KEYS) engSel.appendChild(h('option', { value: k, selected: k === curEng }, t(ENG_LABEL[k])));
    engSel.addEventListener('change', async () => { await A.setParams({ sampling_engine: engSel.value }); render(); });
    const engField = h('div', { class: 'field field--wide' },
      h('label', { class: 'field__label' }, h('span', {}, t('params.engine')), h('span', { class: 'hint' }, t('params.engine_hint'))),
      h('div', { class: 'field__box' }, engSel),
      h('div', { class: 'small dim', style: { lineHeight: '18px' } }, t(ENG_DESC[curEng])));

    const paramsCard = h('div', { class: 'card params-card' },
      h('div', { class: 'card__head' }, h('div', { class: 'card__title', html: icon('params', 16) + `<span>${t('params.run_title')}</span>` }), h('span', { class: 'grow' })),
      h('div', { class: 'card__body' }, h('div', { class: 'form-grid' }, fTrials.el, seedField, fConf.el, fTarget.el, engField, pctField, riskField, histField)));

    /* ----- precheck card ----- */
    const pk = state.precheck;
    const pkCard = h('div', { class: 'card precheck-card' });
    pkCard.appendChild(h('div', { class: 'card__head' }, h('div', { class: 'card__title', html: icon('gauge', 16) + `<span>${t('params.precheck')}</span>` }), h('span', { class: 'grow' }), pk ? badge(pk.mode_ok ? t('params.pass') : t('params.fix'), pk.mode_ok ? 'badge--ok' : 'badge--err') : null));
    const pkBody = h('div', { class: 'card__body' });
    if (pk) {
      pkBody.appendChild(h('div', { class: 'precheck-list' },
        h('div', { class: 'pk-row' }, h('span', {}, t('params.peak_mem')), h('b', {}, fmt.bytes(pk.peak_memory_bytes))),
        h('div', { class: 'pk-row' }, h('span', {}, t('params.outputs')), h('b', {}, String(pk.outputs))),
        h('div', { class: 'pk-row' }, h('span', {}, t('params.metrics_sel')), h('b', {}, String(pk.metrics_selected))),
        h('div', { class: 'pk-row' }, h('span', {}, t('params.mode_ok')), h('b', {}, pk.mode_ok ? t('params.pass') : t('params.fix')))));
      if (pk.messages && pk.messages.length) {
        pkBody.appendChild(h('div', { class: 'col', style: { gap: '6px', marginTop: '10px' } },
          pk.messages.map((m) => h('div', { class: `alert alert--${m.level === 'error' ? 'err' : 'warn'}` }, h('span', { html: icon(m.level === 'error' ? 'error' : 'warn', 15) }), h('span', {}, m.message)))));
      }
    }
    pkCard.appendChild(pkBody);

    /* ----- custom metrics card ----- */
    const cmCard = h('div', { class: 'card custom-card' });
    cmCard.appendChild(h('div', { class: 'card__head' },
      h('div', { class: 'card__title', html: icon('sparkle', 16) + `<span>${t('params.custom')}</span>` }), h('span', { class: 'grow' }),
      h('button', { class: 'btn btn--sm btn--secondary', html: icon('plus', 13) + `<span>${t('params.custom_add')}</span>`, onclick: openCustomModal })));
    const cmBody = h('div', { class: 'card__body' });
    const cms = state.customMetrics || [];
    if (!cms.length) cmBody.appendChild(h('div', { class: 'small dim' }, t('params.custom_none')));
    else {
      const list = h('div', { class: 'custom-list' });
      for (const cm of cms) {
        list.appendChild(h('div', { class: 'custom-item' },
          h('span', { class: 'custom-item__name' }, cm.name),
          h('span', { class: 'custom-item__expr mono', title: cm.expr }, cm.expr),
          h('button', { class: 'icon-btn', title: t('common.delete'), 'aria-label': t('common.delete'), html: icon('trash', 15), onclick: async () => {
            const ok = await confirmDialog({ title: t('params.custom_delete'), message: t('params.custom_delete_body', { name: cm.name }), danger: true });
            if (!ok) return;
            try { const list2 = await A.call('delete_custom_metric', { name: cm.name }); A.patch({ customMetrics: list2 }); await A.refreshParams(); await A.refreshResults(); render(); }
            catch (e) { toast(A.errText(e), 'err'); }
          } })));
      }
      cmBody.appendChild(list);
    }
    cmCard.appendChild(cmBody);

    body.appendChild(h('div', { class: 'params-layout' }, paramsCard, h('div', { class: 'col', style: { gap: '16px' } }, pkCard, cmCard)));

    /* ----- metrics card ----- */
    const selected = new Set(p.metrics || []);
    const all = state.metrics || [];
    // algorithm-specific metrics of the currently selected algorithm (selectable like the 19 standard ones)
    const algoCat = state.algoMetricCatalog;
    const algoItems = (algoCat && Array.isArray(algoCat.items)) ? algoCat.items : [];
    const algoName = algoCat && algoCat.algo ? algoCat.algo : '';
    const algoAllKeys = algoItems.map((it) => it.key);
    const algoMap = (p && p.algo_metrics) || {};
    const algoHasOwn = Object.prototype.hasOwnProperty.call(algoMap, algoName);
    const algoOn = new Set(algoHasOwn ? (algoMap[algoName] || []) : algoAllKeys);
    const totalSel = all.filter((m) => selected.has(m.key)).length
      + (state.customMetrics || []).filter((c) => selected.has('custom:' + c.name)).length
      + algoAllKeys.filter((k) => algoOn.has(k)).length;
    const totalAll = all.length + (state.customMetrics || []).length + algoAllKeys.length;
    const metricsCard = h('div', { class: 'card metrics-card' });
    metricsCard.appendChild(h('div', { class: 'card__head' },
      h('div', { class: 'card__title', html: icon('sigma', 16) + `<span>${t('params.metrics')}</span>` }),
      badge(t('params.metrics_count', { a: totalSel, b: totalAll }), 'badge--info'),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn btn--sm btn--ghost', onclick: async () => {
        const mp = { ...((state.params && state.params.algo_metrics) || {}) };
        if (algoName) delete mp[algoName]; // reset current algorithm to default (all on)
        await A.setParams({ metrics: all.map((m) => m.key).concat((state.customMetrics || []).map((c) => 'custom:' + c.name)), algo_metrics: mp });
      } }, t('common.all')),
      h('button', { class: 'btn btn--sm btn--ghost', onclick: async () => {
        const mp = { ...((state.params && state.params.algo_metrics) || {}) };
        if (algoName) mp[algoName] = [];
        await A.setParams({ metrics: [], algo_metrics: mp });
      } }, t('common.none'))));
    const mBody = h('div', { class: 'card__body' });
    mBody.appendChild(h('div', { class: 'small dim', style: { marginBottom: '12px' } }, t('params.metrics_hint')));
    const items = all.map((m) => ({ key: m.key, name: getLang() === 'en' ? m.label_en : m.label, sub: m.key, group: m.group }));
    for (const c of (state.customMetrics || [])) items.push({ key: 'custom:' + c.name, name: c.name, sub: 'custom', group: 'custom' });
    for (const it of algoItems) items.push({ key: it.key, name: getLang() === 'en' ? it.label_en : it.label, sub: it.key, group: 'algo' });
    for (const g of GROUPS) {
      const list = items.filter((x) => x.group === g);
      if (!list.length) continue;
      const grid = h('div', { class: 'metric-grid' });
      for (const it of list) {
        const on_ = it.group === 'algo' ? algoOn.has(it.key) : selected.has(it.key);
        grid.appendChild(h('button', { class: `metric-card ${on_ ? 'is-on' : ''}`, 'aria-pressed': on_ ? 'true' : 'false', 'data-metric': it.key, onclick: async () => {
          if (it.group === 'algo') {
            const mp = { ...((state.params && state.params.algo_metrics) || {}) };
            const cur = new Set(Object.prototype.hasOwnProperty.call(mp, algoName) ? (mp[algoName] || []) : algoAllKeys);
            if (cur.has(it.key)) cur.delete(it.key); else cur.add(it.key);
            const ordered = algoAllKeys.filter((k) => cur.has(k));
            if (ordered.length === algoAllKeys.length) delete mp[algoName]; else mp[algoName] = ordered;
            await A.setParams({ algo_metrics: mp });
            return;
          }
          const next = new Set(state.params.metrics || []);
          if (next.has(it.key)) next.delete(it.key); else next.add(it.key);
          await A.setParams({ metrics: Array.from(next) });
        } },
          h('span', { class: 'metric-card__name' }, it.name), h('span', { class: 'metric-card__key' }, it.sub),
          h('span', { class: 'metric-card__check', html: icon('check', 11) })));
      }
      const gLabel = g === 'algo' ? t('params.metric_group_algo', { name: algoName }) : t(`params.metric_group_${g}`);
      mBody.appendChild(h('div', { class: 'metric-group', 'data-group': g },
        h('div', { class: 'metric-group__head' }, h('span', { class: 'metric-group__title' }, gLabel), h('span', { class: 'metric-group__line' })),
        grid));
    }
    metricsCard.appendChild(mBody);
    body.appendChild(metricsCard);
  }

  function openCustomModal() {
    const nameIn = h('input', { class: 'input', placeholder: getLang() === 'en' ? 'e.g. downside_dev' : '例如 下行偏差', maxlength: 24 });
    const exprIn = h('textarea', { class: 'textarea mono', style: { minHeight: '72px' }, placeholder: 'std() / mean()' });
    const descIn = h('input', { class: 'input' });
    const testOut = h('div', { class: 'alert alert--info', hidden: true });
    const errEl = h('div', { class: 'field__err', hidden: true });
    const bodyEl = h('div', { class: 'col', style: { gap: '12px' } },
      h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('params.custom_name'))), h('div', { class: 'field__box' }, nameIn)),
      h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('params.custom_expr')), h('span', { class: 'hint' }, t('params.custom_hint'))), exprIn),
      h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('params.custom_desc'))), h('div', { class: 'field__box' }, descIn)),
      errEl, testOut,
      h('div', { class: 'row' }, h('button', { class: 'btn btn--sm btn--ghost', onclick: async () => {
        try {
          const c = await A.call('validate_custom_metric', { expr: exprIn.value.trim() });
          testOut.hidden = false;
          if (c.ok) { testOut.className = 'alert alert--ok'; testOut.textContent = `${t('params.custom_test_result')}: ${c.value === null || c.value === undefined ? '—' : Number(c.value).toFixed(6)} (N(0,1) × 1000)`; }
          else { testOut.className = 'alert alert--err'; testOut.textContent = `${t('params.custom_test_fail')}: ${c.message}`; }
        } catch (e) { toast(A.errText(e), 'err'); }
      } }, t('params.custom_test'))),
    );
    openModal({
      title: t('modal.custom_title'), body: bodyEl, size: 'sm',
      buttons: [
        { label: t('common.cancel'), kind: 'ghost' },
        { label: t('modal.custom_save'), kind: 'primary', onClick: async (close) => {
          try {
            const list = await A.call('save_custom_metric', { m: { name: nameIn.value.trim(), expr: exprIn.value.trim(), description: descIn.value.trim(), key: '' } });
            A.patch({ customMetrics: list });
            await A.refreshParams();
            await A.refreshResults();
            render();
            toast(getLang() === 'en' ? 'Metric saved' : '自定义指标已保存', 'ok');
            close();
          } catch (e) { errEl.hidden = false; errEl.textContent = A.errText(e); return false; }
        } },
      ],
    });
  }

  on('state:params', () => { if (state.page === 'params') render(); });
  on('state:precheck', () => { if (state.page === 'params') render(); });
  on('state:customMetrics', () => { if (state.page === 'params') render(); });
  on('state:algoMetricCatalog', () => { if (state.page === 'params') render(); });
  on('page:changed', (p) => { if (p === 'params') { render(); A.refreshParams(); } });
  on('state:schema', () => { if (state.page === 'params') render(); });
  return { el, update: render };
}
