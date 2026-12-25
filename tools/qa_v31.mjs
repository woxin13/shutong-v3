// QA v3.1: drives the real app (real WebView2 + Rust backend) over CDP.
// Verifies: 59 built-ins + groups, custom algorithm create/test/edit/default/delete,
// input focus ring (no nested outline box), custom algorithm simulation run, no console errors.
// Usage: WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--no-sandbox --remote-debugging-port=9333" \
//        SHUTONG_PREFS_DIR=<qa prefs> ./release/数统V3/数统V3.exe
//        node tools/qa_v31.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'screenshots');
const FIXTURE = path.join(ROOT, 'fixtures', '示例数据_销售利润.csv');
const PORT = process.env.CDP_PORT || '9333';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
}

async function getTarget() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json`);
      const arr = await r.json();
      const page = arr.find((t) => t.type === 'page' && /tauri\.localhost|localhost/.test(t.url || '')) || arr.find((t) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page;
    } catch { /* not ready */ }
    await sleep(250);
  }
  throw new Error('CDP endpoint not ready');
}

setTimeout(() => { console.error('SCRIPT TIMEOUT (watchdog)'); process.exit(9); }, 180000);
const target = await getTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await Promise.race([
  new Promise((res, rej) => { ws.onopen = () => res(); ws.onerror = (e) => rej(new Error('ws error: ' + (e?.message || e?.type || 'unknown'))); }),
  sleep(10000).then(() => { throw new Error('ws open timeout'); }),
]);
let seq = 0;
const pending = new Map();
const consoleErrors = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    consoleErrors.push('EXC: ' + (d.exception?.description || d.text));
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    consoleErrors.push('CONSOLE: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
};
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('evaluate failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function setViewport(w, h) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(350);
}
async function shot(name) {
  await evaluate(`(async()=>{ document.querySelectorAll('.toast').forEach(n=>n.remove()); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); })()`);
  await sleep(350);
  await send('Page.captureScreenshot', { format: 'png' });
  await sleep(120);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  console.log('shot', name);
}
async function clickRect(selector, text) {
  const find = text === undefined
    ? `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e=>e.offsetParent!==null)`
    : `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e=>e.offsetParent!==null && e.textContent.includes(${JSON.stringify(text)}))`;
  const ok = await evaluate(`(()=>{ const el=${find}; if(!el) return false; el.scrollIntoView({block:'nearest',behavior:'instant'}); el.click(); return true; })()`);
  if (!ok) throw new Error(`click target not found: ${selector}${text !== undefined ? ' ~ ' + text : ''}`);
  await sleep(260);
}
async function clickEl(selector) { await clickRect(selector); }
async function clickByText(selector, text) { await clickRect(selector, text); }
async function focusEl(selector) {
  const ok = await evaluate(`(()=>{ const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return false; el.scrollIntoView({block:'nearest',behavior:'instant'}); el.focus(); return document.activeElement===el; })()`);
  if (!ok) throw new Error('focus target not found: ' + selector);
  await sleep(140);
}

await send('Runtime.enable');
await send('Page.enable');
await setViewport(1120, 720);
await sleep(600);
const booted = await evaluate(`(async()=>{ for(let i=0;i<120;i++){ if(window.__TAURI__ && document.querySelector('#topbar') && document.querySelector('.page[data-page="data"]')) return true; await new Promise(r=>setTimeout(r,150)); } return false; })()`);
if (!booted) throw new Error('app did not boot');

await evaluate(`(async()=>{
  const S = await import('./js/store.js'); const A = await import('./js/actions.js');
  if (document.documentElement.getAttribute('data-theme') !== 'ink') { document.querySelector('#theme-toggle').click(); await new Promise(r=>setTimeout(r,450)); }
  if (S.state.settings && S.state.settings.lang !== 'zh') { document.querySelector('#lang-switch .segmented__item[data-id="zh"]').click(); await new Promise(r=>setTimeout(r,550)); }
  window.__setVal = (el, v) => { const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
  return true;
})()`);
const imp = await evaluate(`(async()=>{ const A = await import('./js/actions.js'); const r = await A.importFile(${JSON.stringify(FIXTURE)}); return r ? r.file_name : null; })()`);
check('import fixture', !!imp, imp);
await sleep(500);

// ---- model page / algorithm library ----
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('model'); await A.setModel({mode:'algorithm'},{silent:true}); await new Promise(r=>setTimeout(r,650)); })()`);
const lib = await evaluate(`(async()=>{ const S = await import('./js/store.js');
  const algos = S.state.algorithms || [];
  const groups = Array.from(document.querySelectorAll('.algo-groups .chip')).map(e=>e.textContent.trim());
  const counts = {}; for (const a of algos) counts[a.group] = (counts[a.group]||0) + 1;
  return { total: algos.length, counts, groups, custom: algos.filter(a=>a.custom).length, cards: document.querySelectorAll('.algo-card').length };
})()`);
check('59 built-in algorithms loaded', lib.total === 59 && lib.custom === 0, lib);
check('algorithm groups include finance/opt/custom', ['全部', '常用算法', '金融与风险', '决策与优化', '机器学习', '神经网络', '自建算法'].every((g) => lib.groups.includes(g)), lib.groups);
check('group counts 15/10/4/20/10', lib.counts.common === 15 && lib.counts.finance === 10 && lib.counts.opt === 4 && lib.counts.ml === 20 && lib.counts.nn === 10, lib.counts);
check('algorithm list renders cards', lib.cards > 0, lib.cards);

// search filter should find a new algorithm
await evaluate(`(()=>{ const inp=document.querySelector('.algo-tools .input'); window.__setVal(inp, '布莱克'); return true; })()`);
await sleep(350);
const searchAudit = await evaluate(`(()=>Array.from(document.querySelectorAll('.algo-card')).map(e=>e.dataset.algo))()`);
check('search finds new Black-Scholes algorithms', searchAudit.length === 2 && searchAudit.every((n) => n.includes('布莱克')), searchAudit);
await evaluate(`(()=>{ const inp=document.querySelector('.algo-tools .input'); window.__setVal(inp, ''); return true; })()`);
await sleep(350);

// ---- focus ring test: click input inside .field__box on default algo detail ----
await focusEl('.algo-detail .field__box input');
const focusAudit = await evaluate(`(()=>{ const a=document.activeElement; const box=a.closest('.field__box'); const cs=getComputedStyle(a); const bs=getComputedStyle(box);
  return { tag:a.tagName, cls:a.className, outlineStyle:cs.outlineStyle, outlineWidth:cs.outlineWidth, boxBorder:bs.borderColor, boxShadow:bs.boxShadow, focusWithin: box.matches(':focus-within') }; })()`);
check('focused input has no inner outline', focusAudit.tag === 'INPUT' && focusAudit.outlineStyle === 'none' && focusAudit.focusWithin, focusAudit);
check('field wrapper shows focus ring', focusAudit.boxShadow && focusAudit.boxShadow !== 'none', focusAudit.boxShadow);
await shot('v31_01_algo_focus_1120.png');

// search box focus (second wrapper style)
let searchFocus = null;
for (let attempt = 0; attempt < 4; attempt++) {
  await focusEl('.algo-tools .input');
  await sleep(60);
  searchFocus = await evaluate(`(()=>{ const a=document.activeElement; const cs=getComputedStyle(a); const box=a.closest('.field__box'); return { active:a.tagName+'.'+a.className, outline: cs.outlineStyle, shadow: box ? getComputedStyle(box).boxShadow : null, page: document.querySelector('.page:not([hidden])')?.dataset.page }; })()`);
  if (searchFocus.active === 'INPUT.input') break;
  await sleep(80);
}
check('search input has no inner outline', searchFocus.active === 'INPUT.input' && searchFocus.outline === 'none' && !!searchFocus.shadow && searchFocus.shadow !== 'none', searchFocus);

// ---- select a new finance algorithm by click ----
await clickEl('.algo-card[data-algo="布莱克-斯科尔斯看涨期权"]');
await sleep(500);
const bsAudit = await evaluate(`(async()=>{ const S = await import('./js/store.js'); const d=document.querySelector('.algo-detail'); return { name: S.state.model.algorithm.name, title: d.querySelector('.algo-detail__name')?.textContent, labels: Array.from(d.querySelectorAll('.param-grid .field__label span')).map(e=>e.textContent), check: S.state.model.algorithm.params }; })()`);
check('selecting new algorithm shows its params', bsAudit.name === '布莱克-斯科尔斯看涨期权' && bsAudit.labels.includes('执行价') && bsAudit.labels.includes('到期年限'), bsAudit);
await focusEl('.algo-detail .field__box input');
const focus2 = await evaluate(`(()=>{ const a=document.activeElement; const cs=getComputedStyle(a); return { outline: cs.outlineStyle, shadow: getComputedStyle(a.closest('.field__box')).boxShadow }; })()`);
check('focused param input (new algo) has no inner outline', focus2.outline === 'none' && focus2.shadow !== 'none', focus2);
await shot('v31_02_bs_algo_1120.png');

// numeric check of BS via validate? Run a tiny simulation later. Just check defaults.
// ---- custom algorithm builder ----
await clickByText('.card__head .btn', '新建自建算法');
await sleep(400);
const modalOpen = await evaluate(`!!document.querySelector('.modal .calgo-form')`);
check('custom algorithm builder opens', modalOpen);
await clickByText('.modal .btn', '填入示例');
await sleep(200);
await clickByText('.modal .btn', '测试脚本');
await sleep(500);
const testState = await evaluate(`(()=>{ const out=document.querySelector('.modal .calgo-form .alert:last-of-type'); const alerts=Array.from(document.querySelectorAll('.modal .calgo-form .alert')); const t=alerts[alerts.length-1]; return { cls:t.className, text:t.textContent, hidden:t.hidden }; })()`);
check('sample script tests OK', /alert--ok/.test(testState.cls) && /需要至少 3 个输入变量/.test(testState.text) && /4\.0000, 10\.0000, 0\.0000, 20\.0000/.test(testState.text), testState);
await shot('v31_03_builder_1120.png');
const builderOverflow = await evaluate(`(()=>{ const body=document.querySelector('.modal__body'); const card=document.querySelector('.modal__card'); const r=card.getBoundingClientRect(); return { fits: r.top>=0 && r.bottom<=innerHeight, bodyScroll: body.scrollHeight, bodyClient: body.clientHeight }; })()`);
check('builder modal fits 1120x720', builderOverflow.fits, builderOverflow);

// invalid script error path
await evaluate(`(()=>{ const ta=document.querySelector('.modal .calgo-script'); window.__setVal(ta, 'x1 * (x2 +\\n'); return true; })()`);
await clickByText('.modal .btn', '测试脚本');
await sleep(450);
const badTest = await evaluate(`(()=>{ const alerts=Array.from(document.querySelectorAll('.modal .calgo-form .alert')); const t=alerts[alerts.length-1]; return { cls:t.className, text:t.textContent }; })()`);
check('invalid script reports error with position', /alert--err/.test(badTest.cls) && /第 1 行第 11 列/.test(badTest.text), badTest);
// restore sample script and save
await clickByText('.modal .btn', '填入示例');
// 填入示例 doesn't overwrite non-empty script; set it explicitly
await evaluate(`(()=>{ const ta=document.querySelector('.modal .calgo-script'); window.__setVal(ta, 'rev = (x1 - x2) * x3\\nprofit = rev - fixed\\nif(profit > 0, profit, 0)'); return true; })()`);
await clickByText('.modal__foot .btn', '保存算法');
await sleep(900);
const afterSave = await evaluate(`(async()=>{ const S = await import('./js/store.js'); const d=document.querySelector('.algo-detail'); return { total: S.state.algorithms.length, custom: S.state.algorithms.filter(a=>a.custom).map(a=>({name:a.name, min:a.min_inputs, out:a.output_roles, script:a.script})), sel: S.state.model.algorithm.name, badges: Array.from(d.querySelectorAll('.badge')).map(e=>e.textContent), actions: Array.from(d.querySelectorAll('.algo-detail__actions .btn')).map(e=>e.textContent.trim()), cards: document.querySelectorAll('.algo-card').length, modalGone: !document.querySelector('.modal .calgo-form') }; })()`);
check('saved custom algo appears and is selected', afterSave.total === 60 && afterSave.custom.length === 1 && afterSave.custom[0].name === '示例利润' && afterSave.sel === '示例利润', afterSave);
check('custom detail shows edit/delete/default actions', afterSave.actions.includes('编辑') && afterSave.actions.includes('删除') && afterSave.actions.includes('设为默认') && afterSave.modalGone, afterSave.actions);
await shot('v31_04_custom_selected_1120.png');

// focus test on custom param input
await focusEl('.algo-detail .field__box input');
const focus3 = await evaluate(`(()=>{ const a=document.activeElement; const cs=getComputedStyle(a); return { outline: cs.outlineStyle, shadow: getComputedStyle(a.closest('.field__box')).boxShadow }; })()`);
check('custom param input has no inner outline', focus3.outline === 'none' && focus3.shadow !== 'none', focus3);

// ---- run simulation with custom algorithm ----
const runInfo = await evaluate(`(async()=>{ const A = await import('./js/actions.js'); await A.setParams({ n_trials: 2000, seed: 42 }); const s = await A.runSimulation(); if (!s) return null; const R = await import('./js/results_data.js').catch(()=>null); return { algo: s.algorithm, mode: s.mode, vars: s.variables, rows: s.n_rows, n: s.n_trials }; })()`);
check('custom algorithm simulation runs', runInfo && runInfo.algo === '示例利润' && runInfo.vars.includes('示例利润') && runInfo.rows > 10, runInfo);
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('results'); await new Promise(r=>setTimeout(r,700)); })()`);
const amCustom = await evaluate(`(()=>{ const c=document.querySelector('.algo-metrics-card'); if(!c) return null; return { title:c.querySelector('.card__title')?.textContent.trim(), tiles:Array.from(c.querySelectorAll('.am-tile')).map(e=>({label:e.querySelector('.am-tile__label')?.textContent, val:e.querySelector('.am-tile__value')?.textContent, grp:e.querySelector('.am-tile__group')?.textContent})), overflow: document.documentElement.scrollWidth>document.documentElement.clientWidth }; })()`);
check('custom algorithm results show own statistical indicators', amCustom && /算法统计指标/.test(amCustom.title) && amCustom.tiles.length >= 10 && amCustom.tiles.some(t=>t.label==='输出均值') && amCustom.tiles.every(t=>t.grp==='自定义输出') && !amCustom.overflow, amCustom && { title: amCustom.title, n: amCustom.tiles.length, labels: amCustom.tiles.map(t=>t.label), grp: amCustom.tiles[0] && amCustom.tiles[0].grp, overflow: amCustom.overflow });
await shot('v31_05_results_custom_1120.png');
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('model'); await new Promise(r=>setTimeout(r,600)); })()`);

// ---- edit custom algorithm: invalid then valid rename ----
await clickByText('.algo-detail__actions .btn', '编辑');
await sleep(450);
const editPrefill = await evaluate(`(()=>{ const f=document.querySelector('.modal .calgo-form'); return { name: f.querySelector('input').value, script: f.querySelector('.calgo-script').value, rows: f.querySelectorAll('.calgo-prow:not(.calgo-prow--head)').length }; })()`);
check('edit modal is prefilled', editPrefill.name === '示例利润' && editPrefill.script.includes('rev = ') && editPrefill.rows === 1, editPrefill);
await evaluate(`(()=>{ const f=document.querySelector('.modal .calgo-form'); const inputs=f.querySelectorAll('input.input'); window.__setVal(inputs[0], '示例利润V2'); const ta=f.querySelector('.calgo-script'); window.__setVal(ta, '(x1 - x2) * x3 - fixed * 2'); const defIn=f.querySelector('.calgo-prow:not(.calgo-prow--head) .field__box:last-of-type input'); window.__setVal(defIn, '20'); return true; })()`);
await clickByText('.modal .btn', '测试脚本');
await sleep(450);
const editTest = await evaluate(`(()=>{ const alerts=Array.from(document.querySelectorAll('.modal .calgo-form .alert')); const t=alerts[alerts.length-1]; return { cls:t.className, text:t.textContent }; })()`);
check('edited script tests OK', /alert--ok/.test(editTest.cls), editTest);
await clickByText('.modal__foot .btn', '保存算法');
await sleep(900);
const afterEdit = await evaluate(`(async()=>{ const S = await import('./js/store.js'); const m=S.state.algorithms.find(a=>a.name==='示例利润V2'); return { names:S.state.algorithms.filter(a=>a.custom).map(a=>a.name), sel:S.state.model.algorithm.name, params:S.state.model.algorithm.params, script:m && m.script, total:S.state.algorithms.length }; })()`);
check('custom algorithm edit/rename works', afterEdit.total === 60 && afterEdit.names.length === 1 && afterEdit.names[0] === '示例利润V2' && afterEdit.sel === '示例利润V2' && Number(afterEdit.params.fixed) === 20 && afterEdit.script.includes('fixed * 2'), afterEdit);

// ---- set default ----
await clickByText('.algo-detail__actions .btn', '设为默认');
await sleep(650);
const defAudit = await evaluate(`(async()=>{ const S = await import('./js/store.js'); return { def: S.state.settings.default_algorithm, badges: Array.from(document.querySelectorAll('.algo-detail .badge')).map(e=>e.textContent), hasSetBtn: Array.from(document.querySelectorAll('.algo-detail__actions .btn')).some(e=>e.textContent.includes('设为默认')) }; })()`);
check('custom algorithm can be set as default', defAudit.def === '示例利润V2' && defAudit.badges.includes('默认算法') && !defAudit.hasSetBtn, defAudit);
await shot('v31_06_custom_default_1120.png');

// ---- library modal ----
await clickByText('.page__actions .btn, .page__actions button', '算法库');
await sleep(500);
const libModal = await evaluate(`(()=>{ const m=document.querySelector('.modal'); if(!m) return null; return { title:m.querySelector('.modal__title')?.textContent, cards:m.querySelectorAll('.algo-card').length, tags:m.querySelectorAll('.algo-card__tag').length, hasNew: Array.from(m.querySelectorAll('.btn')).some(e=>e.textContent.includes('新建自建算法')), note:m.querySelector('.alert')?.textContent.slice(0,80) }; })()`);
check('library modal shows 60 algorithms with custom tag', libModal && /算法库（60）/.test(libModal.title) && libModal.cards === 60 && libModal.tags === 1 && libModal.hasNew, libModal);
await shot('v31_07_library_modal_1120.png');
await clickByText('.modal__foot .btn', '关闭');
await sleep(300);

// ---- delete custom algorithm ----
await clickByText('.algo-detail__actions .btn', '删除');
await sleep(400);
await clickByText('.modal__foot .btn', '删除');
await sleep(900);
const afterDelete = await evaluate(`(async()=>{ const S = await import('./js/store.js'); return { total:S.state.algorithms.length, custom:S.state.algorithms.filter(a=>a.custom).length, sel:S.state.model.algorithm.name, def:S.state.settings.default_algorithm, badgeDefault: Array.from(document.querySelectorAll('.algo-detail .badge')).map(e=>e.textContent) }; })()`);
check('deleting custom algorithm falls back to built-in default', afterDelete.total === 59 && afterDelete.custom === 0 && afterDelete.sel === '加权求和' && afterDelete.def === '', afterDelete);

// ---- params page focus test (seed / n_trials) ----
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('params'); await new Promise(r=>setTimeout(r,600)); })()`);
await focusEl('.page[data-page="params"] .field__box input');
const focus4 = await evaluate(`(()=>{ const a=document.activeElement; const cs=getComputedStyle(a); const box=a.closest('.field__box'); return { tag:a.tagName, outline:cs.outlineStyle, shadow: box ? getComputedStyle(box).boxShadow : null, sel: a.closest('label')?.textContent?.slice(0,12) }; })()`);
check('params input focus has no inner outline', focus4.outline === 'none' && focus4.shadow && focus4.shadow !== 'none', focus4);
await shot('v31_08_params_focus_1120.png');

// horizontal overflow audit
const overflow = await evaluate(`({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`);
check('no horizontal overflow at 1120', overflow.sw <= overflow.cw, overflow);

// ---- 1320x840 showcase: finance algo + builder ----
await setViewport(1320, 840);
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('model'); await new Promise(r=>setTimeout(r,500)); const S=await import('./js/store.js'); await A.setModel({ algorithm: { name: '布莱克-斯科尔斯看涨期权' } }); await new Promise(r=>setTimeout(r,500)); return true; })()`);
await shot('v31_09_bs_algo_1320.png');
// run the Black-Scholes algorithm and verify its domain indicators (price, ITM probability, Delta/Gamma/Vega)
const bsRun = await evaluate(`(async()=>{ const A = await import('./js/actions.js'); await A.setParams({ n_trials: 1500, seed: 42 }); const s = await A.runSimulation(); if (!s) return null; A.switchPage('results'); await new Promise(r=>setTimeout(r,900)); return { algo: s.algorithm, vars: s.variables }; })()`);
const bsMetrics = await evaluate(`(()=>{ const c=document.querySelector('.algo-metrics-card'); if(!c) return null; return { title:c.querySelector('.card__title')?.textContent.trim(), labels:Array.from(c.querySelectorAll('.am-tile__label')).map(e=>e.textContent), vals:Array.from(c.querySelectorAll('.am-tile__value')).map(e=>e.textContent), overflow: document.documentElement.scrollWidth>document.documentElement.clientWidth }; })()`);
check('Black-Scholes run shows option-specific indicators', bsRun && bsRun.vars.includes('布莱克-斯科尔斯看涨期权') && bsMetrics && ['平均理论价','平均 Delta','平均 Gamma','平均 Vega (每 1%)','看涨价内概率'].every(l=>bsMetrics.labels.includes(l)) && !bsMetrics.overflow, bsMetrics && { labels: bsMetrics.labels, vals: bsMetrics.vals.slice(0, 5), overflow: bsMetrics.overflow });
await shot('v31_10_bs_metrics_1320.png');
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('model'); await new Promise(r=>setTimeout(r,600)); })()`);
await clickByText('.card__head .btn', '新建自建算法');
await sleep(450);
await clickByText('.modal .btn', '填入示例');
await sleep(250);
await shot('v31_11_builder_1320.png');
// close without saving (cancel)
await clickByText('.modal__foot .btn', '取消');
await sleep(300);
const finalState = await evaluate(`(async()=>{ const S = await import('./js/store.js'); return { total: S.state.algorithms.length, custom: S.state.algorithms.filter(a=>a.custom).length }; })()`);
check('cancel does not create custom algo', finalState.total === 59 && finalState.custom === 0, finalState);

check('no console errors', consoleErrors.length === 0, consoleErrors);
const failed = results.filter((r) => !r.ok);
console.log(`SUMMARY: ${results.length - failed.length}/${results.length} passed`);
ws.close();
process.exit(failed.length ? 3 : 0);
