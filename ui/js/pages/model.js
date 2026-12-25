// ③ Model page: three-mode segmented control (fit / formula / algorithm).

import { h, clear, qs, fmt, debounce, parseNum } from '../dom.js';
import { state, on } from '../store.js';
import { t, distLabel, getLang } from '../i18n.js';
import { icon } from '../icons.js';
import { badge, switchEl, segmented, numberField } from '../widgets.js';
import { toast, openModal, confirmDialog } from '../layers.js';
import * as A from '../actions.js';

const GROUP_LABEL_KEY = { common: 'model.algo_common', finance: 'model.algo_finance', opt: 'model.algo_opt', signal: 'model.algo_signal', stats: 'model.algo_stats', classic: 'model.algo_classic', ml: 'model.algo_ml', nn: 'model.algo_nn', custom: 'model.algo_custom' };
const ALGO_GLYPH = {
  sum: 'Σ', avg: '⌀', linear: 'ƒ', profit: '¥', compound: '↗', payment: '≋', call: 'C', put: 'P', power: 'x²', npv: 'N', irr: 'I',
  pv: 'V', loan: 'L', tax: '%', breakeven: '=' , ols: 'β', ridge: 'β₂', logit: 'σ', knn: 'k', cart: 'T', lasso: 'L₁', enet: 'E', forest: 'RF',
  gbrt: 'G', gnb: 'B', mlp: 'M', rbf: 'R', dnn: 'D', elm: 'X',
  ret: '%', logret: 'ln', sharpe: 'SR', sortino: 'SO', calmar: 'CR', drawdown: '↘', bscall: 'Cλ', bsput: 'Pλ', callpl: 'C±', putpl: 'P±',
  eoq: 'EQ', newsvendor: 'NV', targetqty: 'TQ', sgr: 'SG',
  huber: 'Hδ', poly: 'xⁿ', svr: 'Sν', knnc: 'kN', lda: 'LD', qda: 'QD', cartc: 'TC', sgd: 'S↓', omp: 'OM', krr: 'KR',
  adaline: 'AD', grnn: 'GR', pnn: 'PN', wnn: 'ψ', cheb: 'Tₙ', rvfl: 'RV', custom: '✎',
  fft: 'FFT', ifft: 'IFFT', dct: 'DCT', dwt: 'DWT', cwt: 'CWT', wave: '≈', hilb: 'H', acf: 'AC', xcorr: 'XC',
  ma: 'MA', ema: 'EMA', median: 'Md', savgol: 'SG', filter: 'LP',
  zscore: 'Z', minmax: '↔', log: 'ln', boxcox: 'BC', rank: 'R', qq: 'Φ', ecdf: 'F', winsor: 'W', rollz: 'Zt', rollstd: 'σt',
  rollskew: 'γ₁', rollkurt: 'γ₂', gini: 'G', entropy: 'H', theil: 'T', ewmavol: 'σλ',
  vola: 'σ√', treynor: 'TR', jalpha: 'α', inforatio: 'IR', bond: 'PV', macdur: 'MD', moddur: 'D*', convexity: 'Cx',
  discount: 'DF', fisher: 'i', ear: 'EAR', perpetuity: '∞', contcomp: 'e^', sinking: 'SF', pi: 'PI',
  qreg: 'Qτ', bayesridge: 'BR', pcr: 'PC', pls: 'PL', gpr: 'GP', lsvc: 'SV', perceptron: 'P', centroid: 'NC',
  gbclf: 'GB', rfclf: 'RF', bagging: 'BG', ridgeclf: 'RC', enetclf: 'EC', knnw: 'kN', knnwclf: 'kC', plsda: 'PD',
  polylogit: 'σ²', gmm: 'GM', kmeans: 'KM', kmedoids: 'KD', best1: '1F', theilsen: 'TS', ransac: 'RA', l1logit: 'L1',
  stump: 'S', rsm: 'RSM', kdebayes: 'KB', extratrees: 'ET',
  mlpmom: 'M→', mlpadam: 'A', mlprelu: 'R', lvq: 'LV', som: 'SM', esn: 'ES', fuzzy: 'FZ', rff: 'RFF', cmac: 'CM',
  ppr: 'PP', selm: 'σE', rbfclf: 'RFc', elmclf: 'ELc', compete: 'CL', kmeansrbf: 'KR',
  entropyw: 'EW', topsis: 'TO', cvweight: 'CV', critic: 'CR', rsr: 'RSR', newton: '√N', bisect: '√B', spline: 'SP',
  rollslope: '↗', holt: 'HL',
  sig3: '∿', stat3: 'μ', fin3: '¥', opt3: '◎', ml3: 'β', nn3: '◉', cls3: 'Σ',
};

function isDefaultAlgo(name) {
  const def = (state.settings && state.settings.default_algorithm) || '';
  return def ? def === name : name === '加权求和';
}
function algoGroupLabel(g) { return t(GROUP_LABEL_KEY[g] || 'model.algo_title'); }

export function createModelPage() {
  const el = h('section', { class: 'page', 'data-page': 'model' });
  const title = h('h1', { class: 'page__title' });
  const sub = h('p', { class: 'page__sub' });
  const actions = h('div', { class: 'page__actions' });
  const body = h('div', { class: 'page__body' });
  const modeCard = h('div', { class: 'card mode-card' });
  el.append(h('div', { class: 'page__head' }, h('div', {}, title), actions), sub, modeCard, body);

  let algoState = { name: null, search: '', group: 'all', json: '', jsonErr: '', check: null, showAdv: false };
  let fitFetching = false;

  function render() {
    title.textContent = t('page.model.title');
    sub.textContent = t('page.model.sub');
    if (!state.model) return;
    const mode = state.model.mode || 'fit';
    // actions
    clear(actions);
    if (mode === 'fit') {
      actions.appendChild(h('button', { class: 'btn btn--ghost btn--sm', html: icon('refresh', 14) + `<span>${t('model.refresh_fit')}</span>`, onclick: async () => { await A.fitPreview(null, true); renderBody(); } }));
    }
    actions.appendChild(h('button', { class: 'btn btn--ghost btn--sm', html: icon('layers', 14) + `<span>${t('model.algo_lib_btn')}</span>`, onclick: openAlgoLib }));

    // mode segmented
    clear(modeCard);
    const seg = segmented([
      { id: 'fit', label: t('model.fit'), icon: 'gauge' },
      { id: 'formula', label: t('model.formula'), icon: 'fx' },
      { id: 'algorithm', label: t('model.algorithm'), icon: 'sigma' },
    ], mode, switchMode, { cls: 'segmented--mode' });
    modeCard.appendChild(seg);
    renderBody();
  }

  async function switchMode(id) {
    if (!state.model || state.model.mode === id) return;
    const m = await A.setModel({ mode: id }, { silent: true });
    if (!m) return;
    if (id === 'formula') await ensureFormulaSeed();
    if (id === 'fit') await A.fitPreview();
    if (id === 'algorithm') ensureAlgoState();
    await A.refreshPrecheck();
    await A.refreshResults();
    render();
  }

  function renderBody() {
    clear(body);
    const mode = state.model.mode || 'fit';
    if (mode === 'fit') renderFit();
    else if (mode === 'formula') renderFormula();
    else renderAlgorithm();
  }

  /* ---------------- FIT ---------------- */
  async function ensureFit() {
    const outs = (state.model.fit && state.model.fit.outputs) || [];
    const recs = (state.model.fit && state.model.fit.recommendations) || [];
    if (outs.length && recs.length < outs.length && !fitFetching) {
      fitFetching = true;
      await A.fitPreview();
      fitFetching = false;
    }
  }
  function renderFit() {
    const outs = (state.model.fit && state.model.fit.outputs) || [];
    const recs = (state.model.fit && state.model.fit.recommendations) || [];
    if (!outs.length) {
      body.appendChild(h('div', { class: 'card' }, h('div', { class: 'empty' },
        h('div', { class: 'empty__art', html: icon('gauge', 60) }),
        h('div', { class: 'empty__title' }, t('model.fit_empty')),
        h('div', { class: 'empty__cta' }, h('button', { class: 'btn btn--primary', html: icon('sliders', 15) + `<span>${t('data.col_cfg')}</span>`, onclick: () => A.switchPage('config') })))));
      return;
    }
    const hint = h('div', { class: 'alert alert--info', html: icon('info', 16) + `<span>${t('model.fit_hint')}</span>` });
    body.appendChild(hint);
    const grid = h('div', { class: 'fit-grid' });
    for (const col of outs) {
      const r = recs.find((x) => x.column === col);
      grid.appendChild(r ? fitCard(r) : h('div', { class: 'card fit-card' }, h('div', { class: 'skel skel--row', style: { height: '20px', width: '40%' } }), h('div', { class: 'skel skel--row' }), h('div', { class: 'skel skel--row' }), h('div', { class: 'skel skel--row', style: { width: '70%' } })));
    }
    body.appendChild(grid);
    ensureFit();
  }
  function fitCard(r) {
    const card = h('div', { class: 'card fit-card' });
    const colHead = h('div', { class: 'row' }, h('div', { class: 'fit-card__col grow', html: icon('target', 15) + `<span class="trunc"></span>` }), h('span', { class: 'fit-kind' }, r.kind === 'discrete' ? 'discrete' : r.kind === 'empirical' ? 'empirical' : 'continuous'));
    qs('.trunc', colHead).textContent = r.column;
    card.appendChild(colHead);
    const minAic = Math.min(...(r.top3 || []).map((x) => x.aic).filter((x) => Number.isFinite(x)));
    const maxAic = Math.max(...(r.top3 || []).map((x) => x.aic).filter((x) => Number.isFinite(x)));
    if (r.failed) {
      card.appendChild(h('div', { class: 'alert alert--warn', html: icon('warn', 16) + `<span>${escapeText(r.fail_reason || t('model.failed'))}</span>` }));
    } else {
      const best = h('div', { class: 'fit-best' }, h('span', { class: 'fit-best__name' }, distLabel(r.dist)), h('span', { class: 'fit-best__params' }, (r.params || []).map((x) => Number(x.toFixed(4))).join(', ')));
      card.appendChild(best);
      const gof = r.top3 && r.top3[0] ? r.top3[0].gof : NaN;
      card.appendChild(h('div', { class: 'fit-stats' },
        h('span', {}, `${t('model.aic')} `, h('b', {}, Number.isFinite(r.aic) ? r.aic.toFixed(2) : '—')),
        h('span', {}, `${t('model.ks')} `, h('b', {}, Number.isFinite(gof) ? gof.toFixed(4) : '—')),
        h('span', { class: 'fit-best__pick' }, `${t('model.best')} `, h('b', {}, distLabel(r.dist)))));
    }
    if (r.top3 && r.top3.length) {
      const wrap = h('div', { class: 'fit-top3' });
      const range = (Number.isFinite(maxAic) && Number.isFinite(minAic)) ? Math.max(1e-9, maxAic - minAic) : 1;
      r.top3.forEach((x, i) => {
        const pct = i === 0 ? 100 : Math.max(8, Math.round(100 * (1 - (x.aic - minAic) / range)));
        wrap.appendChild(h('div', { class: 'fit-rank' },
          h('span', { class: 'dim' }, String(i + 1)),
          h('span', { class: 'trunc' }, distLabel(x.name)),
          h('span', { class: 'fit-rank__bar' }, h('i', { style: { width: pct + '%' } })),
          h('b', { title: `AIC ${x.aic.toFixed(2)} · p=${x.gof.toFixed(4)}` }, x.aic.toFixed(1))));
      });
      card.appendChild(wrap);
    }
    return card;
  }
  function escapeText(s) { const d = document.createElement('div'); d.textContent = String(s); return d.innerHTML; }

  /* ---------------- FORMULA ---------------- */
  async function ensureFormulaSeed() {
    const f = state.model.formula;
    if (f.expr && f.expr.trim()) { await A.validateFormula(f.expr, f.bindings || []); return; }
    const nums = (state.schema.columns || []).filter((c) => c.dtype === 'numeric').slice(0, 3).map((c) => c.name);
    if (!nums.length) return;
    let expr, bindings;
    if (nums.length >= 3) { expr = '(a - b) * c'; bindings = [`a = ${nums[0]}`, `b = ${nums[1]}`, `c = ${nums[2]}`]; }
    else if (nums.length === 2) { expr = 'a * b'; bindings = [`a = ${nums[0]}`, `b = ${nums[1]}`]; }
    else { expr = 'a * 2'; bindings = [`a = ${nums[0]}`]; }
    await A.setModel({ formula: { expr, bindings } }, { silent: true });
    await A.validateFormula(expr, bindings);
  }

  function renderFormula() {
    const f = state.model.formula || { expr: '', bindings: [], check: {} };
    const check = f.check || {};
    const exprArea = h('textarea', { class: 'textarea fx-area mono', spellcheck: 'false', placeholder: t('model.formula_ph'), 'aria-label': t('model.formula_label') });
    exprArea.value = f.expr || '';
    const bindArea = h('textarea', { class: 'textarea mono', spellcheck: 'false', placeholder: t('model.bindings_ph'), style: { minHeight: '112px' }, 'aria-label': t('model.bindings') });
    bindArea.value = (f.bindings || []).join('\n');

    const checkBar = h('div', { class: 'fx-check' });
    const parsedWrap = h('div', { class: 'binding-list' });
    function paintCheck(chk) {
      clear(checkBar); clear(parsedWrap);
      if (!chk) return;
      if (chk.ok) {
        checkBar.className = 'fx-check ok';
        checkBar.innerHTML = icon('check', 15) + `<span>${escapeText(t('model.check_ok', { n: chk.n_vars }))}</span>`;
      } else {
        checkBar.className = 'fx-check err';
        const pos = chk.pos === null || chk.pos === undefined ? '' : ` (${getLang() === 'en' ? 'pos' : '位置'} ${chk.pos})`;
        checkBar.innerHTML = icon('error', 15) + `<span></span>`;
        qs('span', checkBar).textContent = `${chk.message || ''}${pos}`;
      }
      for (const b of (chk.bindings || [])) {
        const right = b.kind === 'column' ? `= ${b.column || ''}` : `: ${distLabel(b.dist || '')}${b.params ? '(' + b.params.join(', ') + ')' : ''}`;
        parsedWrap.appendChild(h('div', { class: `binding ${b.ok ? '' : 'err'}` },
          h('span', { class: 'dot' }), h('span', { class: 'binding__var' }, b.var), h('span', { class: 'binding__eq' }, right),
          b.ok ? null : h('span', { class: 'binding__note' }, b.note)));
      }
    }
    paintCheck(check);

    let timer = null;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const lines = bindArea.value.split('\n').map((s) => s.trim()).filter((s) => s.length > 0);
        const chk = await A.validateFormula(exprArea.value, lines);
        paintCheck(chk);
        await A.refreshPrecheck();
        await A.refreshResults();
      }, 280);
    };
    exprArea.addEventListener('input', schedule);
    bindArea.addEventListener('input', schedule);

    const left = h('div', { class: 'card' },
      h('div', { class: 'card__head' }, h('div', { class: 'card__title', html: icon('fx', 16) + `<span>${t('model.formula_title')}</span>` }), h('span', { class: 'grow' }), badge(getLang() === 'en' ? 'vectorized' : '逐元素向量化', 'badge--info')),
      h('div', { class: 'card__body' }, h('label', { class: 'field__label', style: { marginBottom: '6px' } }, t('model.formula_label')), exprArea, checkBar, h('div', { class: 'fx-hint' }, t('model.formula_hint'))));
    const right = h('div', { class: 'card' },
      h('div', { class: 'card__head' }, h('div', { class: 'card__title', html: icon('layers', 16) + `<span>${t('model.bindings')}</span>` })),
      h('div', { class: 'card__body' }, bindArea, h('div', { class: 'cap', style: { margin: '10px 0 2px', letterSpacing: '.06em' } }, t('model.bindings_title')), parsedWrap));
    body.appendChild(h('div', { class: 'formula-grid' }, left, right));
  }

  /* ---------------- ALGORITHM ---------------- */
  function currentAlgoMeta() {
    const name = state.model.algorithm && state.model.algorithm.name;
    return (state.algorithms || []).find((a) => a.name === name) || null;
  }
  function ensureAlgoState() {
    const name = state.model.algorithm.name;
    if (algoState.name !== name) {
      algoState.name = name;
      algoState.json = JSON.stringify(state.model.algorithm.params || {}, null, 2);
      algoState.jsonErr = '';
      algoState.check = null;
      algoState.showAdv = false;
    }
  }
  function algoName(m) { return getLang() === 'en' && m.name_en ? m.name_en : m.name; }

  function renderAlgorithm() {
    ensureAlgoState();
    const meta = currentAlgoMeta();
    const params = (state.model.algorithm && state.model.algorithm.params) || {};
    // left panel
    const searchInput = h('input', { class: 'input', placeholder: t('model.algo_search'), value: algoState.search, 'aria-label': t('model.algo_search') });
    const listPanel = h('div', { class: 'card card--pad' });
    const groups = h('div', { class: 'algo-groups' });
    const cardsWrap = h('div', { class: 'algo-cards' });
    const grpOpts = [['all', t('model.algo_group_all')], ['common', t('model.algo_common')], ['finance', t('model.algo_finance')], ['opt', t('model.algo_opt')], ['signal', t('model.algo_signal')], ['stats', t('model.algo_stats')], ['classic', t('model.algo_classic')], ['ml', t('model.algo_ml')], ['nn', t('model.algo_nn')], ['custom', t('model.algo_custom')]];
    function paintGroups() {
      clear(groups);
      for (const [g, label] of grpOpts) {
        groups.appendChild(h('button', { class: `chip chip--btn ${algoState.group === g ? 'is-on' : ''}`, onclick: () => { algoState.group = g; paintGroups(); paintCards(); } }, label));
      }
    }
    function paintCards() {
      clear(cardsWrap);
      const q = algoState.search.trim().toLowerCase();
      const list = (state.algorithms || []).filter((a) => (algoState.group === 'all' || a.group === algoState.group)
        && (!q || a.name.toLowerCase().includes(q) || (a.name_en || '').toLowerCase().includes(q) || a.desc.toLowerCase().includes(q)));
      for (const a of list) {
        const sel = state.model.algorithm.name === a.name;
        cardsWrap.appendChild(h('button', { class: `algo-card ${sel ? 'is-selected' : ''}`, dataset: { algo: a.name }, onclick: () => selectAlgo(a.name) },
          h('div', { class: 'algo-card__top' }, h('span', { class: 'algo-card__ico' }, ALGO_GLYPH[a.icon] || 'ƒ'), h('span', { class: 'algo-card__name' }, algoName(a)), a.custom ? h('span', { class: 'algo-card__tag' }, t('model.algo_custom_badge')) : null),
          h('div', { class: 'algo-card__desc' }, a.desc)));
      }
      if (!list.length) cardsWrap.appendChild(h('div', { class: 'vtable__empty' }, t('results.no_match')));
    }
    searchInput.addEventListener('input', debounce(() => { algoState.search = searchInput.value; paintCards(); }, 80));
    paintGroups(); paintCards();
    listPanel.append(
      h('div', { class: 'card__head', style: { padding: '0 0 10px' } },
        h('div', { class: 'card__title', html: icon('sigma', 16) + `<span>${t('model.algo_title')}</span>` }),
        h('span', { class: 'card__sub' }, `${(state.algorithms || []).length}`), h('span', { class: 'grow' }),
        h('button', { class: 'btn btn--sm btn--primary', type: 'button', html: icon('plus', 13) + `<span>${t('model.algo_new')}</span>`, onclick: () => openCustomAlgoModal(null) })),
      h('div', { class: 'algo-tools' }, h('div', { class: 'field__box grow' }, h('span', { html: icon('search', 14) }), searchInput)), groups, cardsWrap);

    // right detail
    const detail = h('div', { class: 'card algo-detail card--pad' });
    if (!meta) {
      detail.appendChild(h('div', { class: 'empty' }, h('div', { class: 'empty__title' }, t('model.no_algo'))));
    } else {
      const head = h('div', { class: 'algo-detail__head' },
        h('span', { class: 'algo-card__ico', style: { width: '34px', height: '34px', borderRadius: '10px', fontSize: '15px' } }, ALGO_GLYPH[meta.icon] || 'ƒ'),
        h('div', { class: 'grow' },
          h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
            h('div', { class: 'algo-detail__name' }, algoName(meta)),
            meta.custom ? badge(t('model.algo_custom_badge'), 'badge--info') : null,
            isDefaultAlgo(meta.name) ? badge(t('model.algo_is_default'), 'badge--ok') : null),
          h('div', { class: 'cap' }, algoGroupLabel(meta.group))),
        h('div', { class: 'algo-detail__actions' },
          !isDefaultAlgo(meta.name) ? h('button', { class: 'btn btn--sm btn--ghost', type: 'button', html: icon('check', 13) + `<span>${t('model.algo_set_default')}</span>`, onclick: async () => {
            try { await A.setDefaultAlgorithm(meta.name); toast(t('model.algo_default_done', { name: algoName(meta) }), 'ok'); renderBody(); } catch (e) { toast(A.errText(e), 'err'); }
          } }) : null,
          meta.custom ? h('button', { class: 'btn btn--sm btn--ghost', type: 'button', html: icon('edit', 13) + `<span>${t('model.algo_edit')}</span>`, onclick: () => openCustomAlgoModal(meta) }) : null,
          meta.custom ? h('button', { class: 'btn btn--sm btn--ghost', type: 'button', html: icon('trash', 13) + `<span>${t('model.algo_delete')}</span>`, onclick: () => removeCustomAlgo(meta) }) : null));
      detail.appendChild(head);
      detail.appendChild(h('div', { class: 'algo-detail__desc' }, meta.desc));
      detail.appendChild(h('div', { class: 'algo-io' },
        badge(`${t('model.algo_inputs')} ${meta.min_inputs}`, 'badge--info'),
        badge(`${t('model.algo_outputs')} ${(meta.output_roles || []).join(' / ')}`, 'badge--ok'),
        badge(`${t('model.algo_example')} ${meta.example}`, 'badge--cat')));

      // parameter form
      const basic = meta.params.filter((p) => p.basic);
      const adv = meta.params.filter((p) => !p.basic);
      const formGrid = h('div', { class: 'param-grid' });
      for (const p of basic) formGrid.appendChild(paramField(p, params, meta));
      detail.appendChild(h('div', { class: 'section-title', style: { fontSize: '14px', marginTop: '4px' } }, t('model.algo_params')));
      detail.appendChild(formGrid);
      if (adv.length) {
        const advWrap = h('div', { class: 'param-grid' });
        const toggle = h('button', { class: 'btn btn--sm btn--ghost', style: { alignSelf: 'flex-start' }, onclick: () => { algoState.showAdv = !algoState.showAdv; renderBody(); } },
          algoState.showAdv ? t('model.algo_hide_adv') : t('model.algo_show_adv', { n: adv.length }));
        detail.appendChild(toggle);
        if (algoState.showAdv) { for (const p of adv) advWrap.appendChild(paramField(p, params, meta)); detail.appendChild(advWrap); }
      }

      // JSON area
      const jsonArea = h('textarea', { class: 'textarea json-area mono', spellcheck: 'false', 'aria-label': t('model.algo_json') });
      jsonArea.value = algoState.json || JSON.stringify(params, null, 2);
      const jsonErr = h('div', { class: 'field__err', hidden: !algoState.jsonErr }, algoState.jsonErr || '');
      let jt = null;
      jsonArea.addEventListener('input', () => {
        algoState.json = jsonArea.value;
        clearTimeout(jt);
        jt = setTimeout(async () => {
          try {
            const parsed = JSON.parse(jsonArea.value);
            algoState.jsonErr = '';
            jsonErr.hidden = true;
            const m = await A.setModel({ algorithm: { name: meta.name, params: parsed } });
            if (m) { algoState.check = await A.validateAlgorithm(meta.name, parsed); algoState.json = JSON.stringify(state.model.algorithm.params, null, 2); renderBody(); }
          } catch (e) {
            algoState.jsonErr = (getLang() === 'en' ? 'Invalid JSON: ' : 'JSON 语法错误：') + e.message;
            jsonErr.hidden = false; jsonErr.textContent = algoState.jsonErr;
          }
        }, 400);
      });
      detail.appendChild(h('div', { class: 'algo-json' },
        h('div', { class: 'field__label' }, h('span', {}, t('model.algo_json')), h('span', { class: 'hint' }, t('model.algo_json_hint'))),
        jsonArea, jsonErr,
        h('div', { class: 'row', style: { marginTop: '6px' } },
          h('span', { class: 'grow' }),
          h('button', { class: 'btn btn--sm btn--ghost', onclick: async () => {
            try {
              const parsed = JSON.parse(jsonArea.value);
              const m = await A.setModel({ algorithm: { name: meta.name, params: parsed } });
              if (m) { algoState.json = JSON.stringify(state.model.algorithm.params, null, 2); algoState.check = await A.validateAlgorithm(meta.name, state.model.algorithm.params); renderBody(); }
            } catch (e) { algoState.jsonErr = e.message; jsonErr.hidden = false; jsonErr.textContent = e.message; }
          } }, t('model.algo_json_apply')))));

      if (algoState.check) detail.appendChild(algoCheckBar(algoState.check));
    }
    body.appendChild(h('div', { class: 'algo-layout' }, listPanel, detail));
  }

  function algoCheckBar(check) {
    if (check.ok && (!check.warnings || !check.warnings.length)) {
      return h('div', { class: 'alert alert--ok' }, h('span', { html: icon('check', 16) }), h('span', {}, t('model.algo_validate_ok')));
    }
    const lines = [];
    for (const e of (check.errors || [])) lines.push('\u2715 ' + e.message);
    for (const w of (check.warnings || [])) lines.push('! ' + w.message);
    return h('div', { class: `alert ${check.ok ? 'alert--warn' : 'alert--err'}` }, h('span', { html: icon(check.ok ? 'warn' : 'error', 16) }), h('div', {}, lines.map((s) => h('div', {}, s))));
  }

  function paramField(p, params, meta) {
    const cur = params[p.key] !== undefined ? params[p.key] : p.default;
    const label = getLang() === 'en' ? p.key : (p.label || p.key);
    let control;
    if (p.kind === 'bool') {
      control = switchEl(!!cur, (v) => commit({ ...params, [p.key]: v }));
    } else if (p.kind === 'str' && /(_col|_var)$/.test(p.key)) {
      const sel = h('select', { class: 'select', style: { width: '100%' } });
      const emptyLabel = p.key === 'y_var' ? (getLang() === 'en' ? '(last input)' : '（最后一个输入变量）') : (getLang() === 'en' ? '(by input order)' : '（按输入顺序）');
      sel.appendChild(h('option', { value: '' }, emptyLabel));
      for (const c of (state.schema ? state.schema.columns : [])) {
        if (c.dtype === 'numeric' || c.dtype === 'bool') sel.appendChild(h('option', { value: c.name }, c.name));
      }
      sel.value = typeof cur === 'string' ? cur : '';
      sel.addEventListener('change', () => commit({ ...params, [p.key]: sel.value }));
      control = sel;
    } else if (p.kind === 'list' || p.kind === 'numlist') {
      const inp = h('input', { class: 'input mono', value: Array.isArray(cur) ? cur.join(', ') : '', placeholder: t('model.p_list') });
      const commitList = () => {
        const raw = inp.value.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
        const val = p.kind === 'numlist' ? raw.map((s) => parseNum(s, NaN)).filter((v) => Number.isFinite(v)) : raw;
        const prev = Array.isArray(cur) ? cur : [];
        if (raw.length === prev.length && val.every((v, i) => String(prev[i]) === String(v))) { inp.value = prev.join(', '); return; }
        commit({ ...params, [p.key]: val });
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
      inp.addEventListener('blur', commitList);
      control = inp;
    } else {
      const isNum = p.kind === 'number' || p.kind === 'int';
      const inp = h('input', { class: 'input num', value: cur === null || cur === undefined ? '' : String(cur), inputmode: isNum ? 'decimal' : 'text', spellcheck: 'false' });
      const commitVal = () => {
        if (isNum) {
          const v = parseNum(inp.value, NaN);
          if (!Number.isFinite(v)) { inp.value = cur === undefined ? '' : String(cur); return; }
          const nv = p.kind === 'int' ? Math.round(v) : v;
          if (Number(cur) === nv) { inp.value = cur === undefined ? '' : String(cur); return; }
          commit({ ...params, [p.key]: nv });
        } else {
          if (inp.value === String(cur === undefined || cur === null ? '' : cur)) return;
          commit({ ...params, [p.key]: inp.value });
        }
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
      inp.addEventListener('blur', commitVal);
      control = inp;
    }
    const box = p.kind === 'bool' ? h('div', { class: 'row', style: { height: '32px' } }, control) : (control.classList.contains('field__box') ? control : h('div', { class: 'field__box' }, control));
    const wide = p.kind === 'list' || p.kind === 'numlist' ? 'field--wide' : '';
    return h('div', { class: `field ${wide}` }, h('label', { class: 'field__label' }, h('span', { title: p.key }, label)), box);
  }

  async function commit(nextParams) {
    const meta = currentAlgoMeta();
    if (!meta) return;
    const m = await A.setModel({ algorithm: { name: meta.name, params: nextParams } });
    if (m) {
      algoState.json = JSON.stringify(state.model.algorithm.params, null, 2);
      algoState.check = await A.validateAlgorithm(meta.name, state.model.algorithm.params);
      renderBody();
    }
  }

  async function selectAlgo(name) {
    const m = await A.setModel({ algorithm: { name }, silent: true });
    if (!m) return;
    algoState.name = name;
    algoState.json = JSON.stringify(state.model.algorithm.params || {}, null, 2);
    algoState.jsonErr = '';
    algoState.check = await A.validateAlgorithm(name, state.model.algorithm.params);
    await A.afterConfigChange();
    renderBody();
  }

  function openAlgoLib() {
    const bodyEl = h('div', { class: 'col', style: { gap: '10px' } });
    bodyEl.appendChild(h('div', { class: 'alert alert--info', html: icon('info', 16) + `<span>${t('modal.algo_lib_note')}</span>` }));
    bodyEl.appendChild(h('div', { class: 'row' },
      h('span', { class: 'small dim' }, `${(state.algorithms || []).length}`),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn btn--sm btn--primary', type: 'button', html: icon('plus', 13) + `<span>${t('model.algo_new')}</span>`, onclick: () => { modal.close(); openCustomAlgoModal(null); } })));
    const grid = h('div', { class: 'algo-cards', style: { maxHeight: '52vh' } });
    for (const a of (state.algorithms || [])) {
      grid.appendChild(h('button', { class: `algo-card ${state.model.algorithm.name === a.name ? 'is-selected' : ''}`, onclick: async () => { modal.close(); await A.setModel({ mode: 'algorithm', algorithm: { name: a.name } }, { silent: true }); algoState.name = a.name; algoState.check = await A.validateAlgorithm(a.name, state.model.algorithm.params); await A.afterConfigChange(); render(); } },
        h('div', { class: 'algo-card__top' }, h('span', { class: 'algo-card__ico' }, ALGO_GLYPH[a.icon] || 'ƒ'), h('span', { class: 'algo-card__name' }, algoName(a)), a.custom ? h('span', { class: 'algo-card__tag' }, t('model.algo_custom_badge')) : null),
        h('div', { class: 'algo-card__desc' }, a.desc)));
    }
    bodyEl.appendChild(grid);
    const modal = openModal({ title: t('modal.algo_lib_title', { n: (state.algorithms || []).length }), body: bodyEl, size: 'lg', buttons: [{ label: t('common.close'), kind: 'ghost' }] });
  }

  async function removeCustomAlgo(meta) {
    const ok = await confirmDialog({ title: t('model.algo_delete_title'), message: t('model.algo_delete_body', { name: meta.name }), danger: true, okLabel: t('common.delete') });
    if (!ok) return;
    const name = meta.name;
    try {
      await A.deleteCustomAlgorithm(name);
      toast(t('calgo.deleted', { name }), 'ok');
      algoState.name = null;
      algoState.json = '';
      algoState.jsonErr = '';
      algoState.check = null;
      render();
    } catch (e) { toast(A.errText(e), 'err'); }
  }

  /* ---------------- Custom algorithm builder ---------------- */
  function openCustomAlgoModal(existing) {
    const isEdit = !!existing;
    const nameIn = h('input', { class: 'input', value: existing ? existing.name : '', placeholder: t('calgo.name_ph'), maxlength: 24, spellcheck: 'false', autocomplete: 'off' });
    const existingOut = existing && existing.output_roles && existing.output_roles[0] && existing.output_roles[0] !== existing.name ? existing.output_roles[0] : '';
    const outIn = h('input', { class: 'input', value: existingOut, placeholder: t('calgo.output_ph'), maxlength: 24, spellcheck: 'false', autocomplete: 'off' });
    const existingDesc = existing && existing.desc && existing.desc !== '用户自建算法' ? existing.desc : '';
    const descIn = h('input', { class: 'input', value: existingDesc, placeholder: t('calgo.desc_ph'), maxlength: 160, autocomplete: 'off' });
    const scriptArea = h('textarea', { class: 'textarea mono calgo-script', spellcheck: 'false', placeholder: t('calgo.script_ph'), 'aria-label': t('calgo.script') });
    scriptArea.value = existing && existing.script ? existing.script : '';
    const rows = ((existing && existing.params) || []).map((p) => ({
      key: p.key || '', label: p.label || p.key || '', kind: p.kind || 'number',
      def: p.default === undefined || p.default === null ? '' : String(p.default),
    }));
    const paramsWrap = h('div', { class: 'calgo-params' });
    const errEl = h('div', { class: 'field__err', hidden: true });
    const testOut = h('div', { class: 'alert alert--info', hidden: true });

    function showErr(msg) { errEl.hidden = !msg; errEl.textContent = msg || ''; }
    function valErr(msg) { showErr(msg); testOut.hidden = true; }

    function paintParams() {
      clear(paramsWrap);
      if (!rows.length) { paramsWrap.appendChild(h('div', { class: 'small dim', style: { padding: '2px 0 4px' } }, t('calgo.params_empty'))); return; }
      paramsWrap.appendChild(h('div', { class: 'calgo-prow calgo-prow--head' },
        h('span', {}, t('calgo.p_key')), h('span', {}, t('calgo.p_label')), h('span', {}, t('calgo.p_kind')), h('span', {}, t('calgo.p_default')), h('span', {})));
      rows.forEach((r, idx) => {
        const keyI = h('input', { class: 'input mono', value: r.key, placeholder: 'fixed', spellcheck: 'false', autocomplete: 'off' });
        const labI = h('input', { class: 'input', value: r.label, placeholder: r.key || '', maxlength: 16, autocomplete: 'off' });
        const kindS = h('select', { class: 'select' });
        for (const k of ['number', 'int', 'bool']) kindS.appendChild(h('option', { value: k }, t({ number: 'calgo.kind_number', int: 'calgo.kind_int', bool: 'calgo.kind_bool' }[k])));
        kindS.value = ['number', 'int', 'bool'].includes(r.kind) ? r.kind : 'number';
        const defI = h('input', { class: 'input num', value: r.def, placeholder: '0', spellcheck: 'false', autocomplete: 'off' });
        keyI.addEventListener('input', () => { r.key = keyI.value; if (!r.label || r.label === r._autoLab) { r.label = keyI.value; labI.value = r.label; } labI.placeholder = keyI.value; r._autoLab = r.label; });
        labI.addEventListener('input', () => { r.label = labI.value; });
        kindS.addEventListener('change', () => { r.kind = kindS.value; if (r.kind === 'bool' && !/^(true|false|1|0)$/i.test(defI.value.trim())) { defI.value = 'false'; r.def = 'false'; } });
        defI.addEventListener('input', () => { r.def = defI.value; });
        paramsWrap.appendChild(h('div', { class: 'calgo-prow' },
          h('div', { class: 'field__box' }, keyI),
          h('div', { class: 'field__box' }, labI),
          h('div', { class: 'field__box calgo-sel' }, kindS),
          h('div', { class: 'field__box' }, defI),
          h('button', { class: 'icon-btn', type: 'button', title: t('calgo.remove'), 'aria-label': t('calgo.remove'), html: icon('close', 14), onclick: () => { rows.splice(idx, 1); paintParams(); } })));
      });
    }
    paintParams();

    function buildAlgo() {
      const params = rows.map((r) => {
        const kind = r.kind;
        const raw = String(r.def).trim();
        let val;
        if (kind === 'bool') val = /^(true|1|yes|是)$/i.test(raw);
        else if (kind === 'int') { const n = Number(raw); val = Number.isFinite(n) && raw !== '' ? Math.round(n) : 0; }
        else { const n = Number(raw); val = Number.isFinite(n) && raw !== '' ? n : 0; }
        return { key: String(r.key).trim(), label: String(r.label || '').trim(), kind, default: val };
      });
      return { name: nameIn.value.trim(), output_name: outIn.value.trim(), description: descIn.value.trim(), expr: scriptArea.value, params };
    }

    function posLabel(script, pos) {
      if (pos === null || pos === undefined) return '';
      const p = Math.max(0, Math.min(Number(pos) || 0, script.length));
      const before = script.slice(0, p);
      const line = before.split('\n').length;
      const col = p - (before.lastIndexOf('\n') + 1) + 1;
      return getLang() === 'en' ? ` (line ${line}, col ${col})` : `（第 ${line} 行第 ${col} 列）`;
    }

    async function runTest() {
      showErr('');
      const payload = buildAlgo();
      try {
        const c = await A.testCustomAlgorithm(payload);
        testOut.hidden = false;
        if (c.ok) {
          testOut.className = 'alert alert--ok';
          const vals = (c.sample || []).map((v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(4))).join(', ');
          testOut.textContent = `${t('calgo.test_ok', { n: c.required_inputs })} · ${t('calgo.test_outputs')}: [${vals}]`;
        } else {
          testOut.className = 'alert alert--err';
          testOut.textContent = `${t('calgo.test_fail')}: ${c.message}${posLabel(payload.expr, c.pos)}`;
        }
        return c;
      } catch (e) {
        testOut.hidden = false;
        testOut.className = 'alert alert--err';
        testOut.textContent = A.errText(e);
        return null;
      }
    }

    function fillSample() {
      if (!nameIn.value.trim()) nameIn.value = t('calgo.sample_name');
      if (!descIn.value.trim()) descIn.value = t('calgo.sample_desc');
      if (!scriptArea.value.trim()) scriptArea.value = 'rev = (x1 - x2) * x3\nprofit = rev - fixed\nif(profit > 0, profit, 0)';
      if (!rows.some((r) => r.key.trim() === 'fixed')) {
        rows.push({ key: 'fixed', label: getLang() === 'en' ? 'Fixed cost' : '固定成本', kind: 'number', def: '10' });
        paintParams();
      }
      showErr('');
      testOut.hidden = true;
    }

    const bodyEl = h('div', { class: 'col calgo-form', style: { gap: '12px' } },
      h('div', { class: 'alert alert--info', html: icon('info', 16) + `<span>${t('calgo.note')}</span>` }),
      h('div', { class: 'calgo-grid' },
        h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('calgo.name'))), h('div', { class: 'field__box' }, nameIn)),
        h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('calgo.output'))), h('div', { class: 'field__box' }, outIn))),
      h('div', { class: 'field' }, h('label', { class: 'field__label' }, h('span', {}, t('calgo.desc'))), h('div', { class: 'field__box' }, descIn)),
      h('div', { class: 'field' },
        h('label', { class: 'field__label' }, h('span', {}, t('calgo.script'))),
        scriptArea,
        h('div', { class: 'small dim', style: { lineHeight: '18px' } }, t('calgo.funcs_hint'))),
      h('div', { class: 'row' },
        h('span', { class: 'grow' }),
        h('button', { class: 'btn btn--sm btn--ghost', type: 'button', onclick: fillSample }, t('calgo.sample')),
        h('button', { class: 'btn btn--sm btn--secondary', type: 'button', html: icon('play', 13) + `<span>${t('calgo.test')}</span>`, onclick: runTest })),
      h('div', { class: 'section-title', style: { fontSize: '13.5px', marginTop: '2px' } }, t('calgo.params')),
      paramsWrap,
      h('div', { class: 'row' },
        h('button', { class: 'btn btn--sm btn--ghost', type: 'button', html: icon('plus', 13) + `<span>${t('calgo.add_param')}</span>`, onclick: () => {
          if (rows.length >= 12) { valErr(getLang() === 'en' ? 'Up to 12 parameters' : '最多 12 个参数'); return; }
          rows.push({ key: '', label: '', kind: 'number', def: '0' });
          paintParams();
        } })),
      errEl, testOut);

    openModal({
      title: isEdit ? t('calgo.title_edit') : t('calgo.title_new'),
      body: bodyEl, size: 'lg',
      buttons: [
        { label: t('common.cancel'), kind: 'ghost' },
        { label: t('calgo.save'), kind: 'primary', onClick: async () => {
          showErr('');
          if (!nameIn.value.trim()) { valErr(t('calgo.err_name')); return false; }
          if (!scriptArea.value.trim()) { valErr(t('calgo.err_script')); return false; }
          const payload = buildAlgo();
          try {
            await A.saveCustomAlgorithm(payload, isEdit ? existing.name : null);
          } catch (e) { valErr(A.errText(e)); return false; }
          try {
            if (!isEdit) {
              await A.setModel({ mode: 'algorithm', algorithm: { name: payload.name } }, { silent: true });
              algoState.name = payload.name;
              algoState.json = JSON.stringify((state.model.algorithm && state.model.algorithm.params) || {}, null, 2);
              algoState.jsonErr = '';
              algoState.check = await A.validateAlgorithm(payload.name, state.model.algorithm.params);
              await A.afterConfigChange();
            } else {
              algoState.name = null;
              if (state.model && state.model.algorithm && state.model.algorithm.name === payload.name) {
                algoState.check = await A.validateAlgorithm(payload.name, state.model.algorithm.params);
              }
            }
          } catch (e) { toast(A.errText(e), 'err'); }
          toast(t('calgo.saved'), 'ok');
          render();
          return true;
        } },
      ],
    });
  }

  on('state:model', () => { if (state.page === 'model') { if (!body.contains(document.activeElement)) render(); } });
  on('state:fit', () => { if (state.page === 'model' && state.model.mode === 'fit') renderBody(); });
  on('state:formula', (chk) => { /* live check painted locally */ void chk; });
  on('page:changed', (p) => { if (p === 'model') render(); });
  on('state:schema', () => { if (state.page === 'model' && state.model) render(); });
  return { el, update: render };
}
