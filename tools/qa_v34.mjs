// QA: algorithm-specific metrics are selectable in the 统计指标 panel and drive results/exports.
import fs from 'node:fs';
const PORT = 9333;
const SHOT_DIR = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3/screenshots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page = null;
for (let i = 0; i < 120; i++) { try { const arr = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); page = arr.find((t) => t.type === 'page'); if (page) break; } catch {} await sleep(250); }
if (!page) { console.log('FAIL no CDP page'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res) => (ws.onopen = res));
let seq = 0; const pending = new Map(); const consoleErrors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push('console.error: ' + m.params.args.map((a) => a.value || a.description || '').join(' '));
};
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
let passed = 0, failed = 0;
function check(name, ok, detail) { if (ok) { passed++; console.log('PASS', name); } else { failed++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 600)); } }
async function shot(name) {
  await ev(`(async()=>{ document.querySelectorAll('.toast').forEach(n=>n.remove()); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); })()`);
  await sleep(300);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`${SHOT_DIR}/${name}`, Buffer.from(r.data, 'base64'));
}
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1120, height: 720, deviceScaleFactor: 1, mobile: false });
for (let i = 0; i < 100; i++) { if (await ev(`!!(window.__TAURI__ && document.querySelector('#topbar') && document.querySelector('.nav-item'))`)) break; await sleep(200); }
await sleep(800);

// bootstrap: import fixture, pick 利润模型, go to params
await ev(`(async()=>{ const A=await import('./js/actions.js'); await A.importFile('C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3/fixtures/示例数据_销售利润.csv'); await new Promise(r=>setTimeout(r,900)); A.switchPage('model'); await new Promise(r=>setTimeout(r,600)); await A.setModel({mode:'algorithm', algorithm:{name:'利润模型'}}); await new Promise(r=>setTimeout(r,800)); A.switchPage('params'); await new Promise(r=>setTimeout(r,1400)); return true; })()`);
await sleep(400);

const initial = await ev(`(()=>{ const grp=document.querySelector('.metric-group[data-group="algo"]'); const cards=grp?Array.from(grp.querySelectorAll('.metric-card')):[]; const title=grp&&grp.querySelector('.metric-group__title')?.textContent||''; const badge=document.querySelector('.metrics-card .badge')?.textContent||''; const onCards=cards.filter(c=>c.classList.contains('is-on')).map(c=>c.dataset.metric); const head=[...document.querySelectorAll('.metric-group__title')].map(e=>e.textContent); return { hasGroup:!!grp, title, cards:cards.length, keys:cards.map(c=>c.dataset.metric), onCards, badge, head, hint: document.querySelector('.metrics-card .small.dim')?.textContent||'' }; })()`);
check('统计指标 panel has algorithm-metrics group with 11 selectable cards for 利润模型', initial.hasGroup && initial.cards === 11 && initial.title.includes('利润模型') && initial.title.includes('算法指标'), initial);
check('all algorithm metrics are on by default and counted in selected/total badge', initial.onCards.length === 11 && /\d+\s*\/\s*30/.test(initial.badge), { on: initial.onCards.length, badge: initial.badge });

const ver = await ev(`(async()=>{ const S=await import('./js/store.js'); return { v:S.state.info.version, name:S.state.info.name }; })()`);
check('running V3.4.0 build', ver.v === '3.4.0' && /V3\.4/.test(ver.name), ver);
await ev(`(async()=>{ const g=document.querySelector('.metric-group[data-group="algo"]'); if(g) g.scrollIntoView({block:'end'}); await new Promise(r=>setTimeout(r,450)); return true; })()`);
await shot('v34_01_params_algo_metrics_all_1120.png');
// toggle two off via real DOM clicks
for (const key of ['out_cv', 'out_p95']) {
  await ev(`(async()=>{ const b=document.querySelector('.metric-card[data-metric="${key}"]'); b.click(); await new Promise(r=>setTimeout(r,700)); return true; })()`);
  await sleep(350);
}
const afterToggle = await ev(`(async()=>{ const S=await import('./js/store.js'); const grp=document.querySelector('.metric-group[data-group="algo"]'); const onCards=Array.from(grp.querySelectorAll('.metric-card.is-on')).map(c=>c.dataset.metric); const badge=document.querySelector('.metrics-card .badge')?.textContent||''; return { map: S.state.params.algo_metrics, onCards, badge }; })()`);
check('clicking cards updates selection for this algorithm (9 of 11 on, badge 19/30)', afterToggle.map && afterToggle.map['利润模型'] && afterToggle.map['利润模型'].length === 9 && afterToggle.onCards.length === 9 && !afterToggle.onCards.includes('out_cv') && !afterToggle.onCards.includes('out_p95') && /19\s*\/\s*30/.test(afterToggle.badge), afterToggle);
await ev(`(async()=>{ const g=document.querySelector('.metric-group[data-group="algo"]'); if(g) g.scrollIntoView({block:'end'}); await new Promise(r=>setTimeout(r,400)); return true; })()`);
await shot('v34_02_params_algo_metrics_off_1120.png');

// run and verify results only contain selected algorithm metrics
const run = await ev(`(async()=>{ const A=await import('./js/actions.js'); await A.call('precheck'); const ok=await A.runSimulation(); await new Promise(r=>setTimeout(r,600)); const rv=await A.call('get_results'); const am=(rv.algo_metrics||[]).map(m=>m.key); const rows=(rv.rows||[]).filter(r=>r.group==='算法指标').map(r=>r.metric_key); A.switchPage('results'); await new Promise(r=>setTimeout(r,900)); const cardTitle=Array.from(document.querySelectorAll('.card__title')).map(e=>e.textContent).find(t=>t.includes('算法统计指标'))||''; const hint=Array.from(document.querySelectorAll('.card__sub')).map(e=>e.textContent).find(t=>t.includes('所选')||t.includes('项'))||''; return { ran: !!ok, nRows: rv.rows.length, am, rows, cardTitle, hint, kpis: rv.kpis.length }; })()`);
check('run computes only the 9 selected algorithm metrics in results + rows', run.ran && run.am.length === 9 && !run.am.includes('out_cv') && !run.am.includes('out_p95') && run.rows.length === 9 && run.rows.every(k=>k.startsWith('algo:')) && run.kpis >= 1, run);
await shot('v34_03_results_algo_metrics_filtered_1120.png');

// switch algorithm → catalog + defaults update, previous selection remembered
const switched = await ev(`(async()=>{ const A=await import('./js/actions.js'); const S=await import('./js/store.js'); await A.setModel({mode:'algorithm', algorithm:{name:'布莱克-斯科尔斯看涨期权'}}); await new Promise(r=>setTimeout(r,700)); A.switchPage('params'); await new Promise(r=>setTimeout(r,1200)); const grp=document.querySelector('.metric-group[data-group="algo"]'); const bs={ title: grp&&grp.querySelector('.metric-group__title')?.textContent||'', cards: grp?Array.from(grp.querySelectorAll('.metric-card')).map(c=>c.dataset.metric):[], on: grp?Array.from(grp.querySelectorAll('.metric-card.is-on')).length:0 }; const b=document.querySelector('.metric-card[data-metric="bs_gamma"]'); if(b){ b.click(); await new Promise(r=>setTimeout(r,700)); } await A.setModel({mode:'algorithm', algorithm:{name:'利润模型'}}); await new Promise(r=>setTimeout(r,700)); A.switchPage('model'); await new Promise(r=>setTimeout(r,400)); A.switchPage('params'); await new Promise(r=>setTimeout(r,1200)); const grp2=document.querySelector('.metric-group[data-group="algo"]'); const back={ title: grp2&&grp2.querySelector('.metric-group__title')?.textContent||'', on: grp2?Array.from(grp2.querySelectorAll('.metric-card.is-on')).map(c=>c.dataset.metric):[], map: S.state.params.algo_metrics }; return { bs, back }; })()`);
check('switching algorithm swaps catalog (Black-Scholes 8 metrics, all on) and remembers per-algorithm selection', switched.bs.title.includes('布莱克-斯科尔斯看涨期权') && switched.bs.cards.length === 8 && switched.bs.cards.includes('bs_delta') && switched.bs.on === 8 && switched.back.title.includes('利润模型') && switched.back.on.length === 9 && switched.back.map['利润模型'].length === 9 && Array.isArray(switched.back.map['布莱克-斯科尔斯看涨期权']) && switched.back.map['布莱克-斯科尔斯看涨期权'].length === 7, switched);

// clear all → no algo metrics in next run; select all restores all on
const cleared = await ev(`(async()=>{ const A=await import('./js/actions.js'); const S=await import('./js/store.js'); const btns=Array.from(document.querySelectorAll('.metrics-card .card__head .btn')); const clearBtn=btns.find(b=>b.textContent.trim()==='清空'); clearBtn.click(); await new Promise(r=>setTimeout(r,700)); const afterClear={ paramsAlgo: S.state.params.algo_metrics['利润模型'], onCount: document.querySelectorAll('.metric-group[data-group="algo"] .metric-card.is-on').length, metrics: S.state.params.metrics.length }; const allBtn=btns.find(b=>b.textContent.trim()==='全选'); allBtn.click(); await new Promise(r=>setTimeout(r,700)); const afterAll={ paramsAlgo: S.state.params.algo_metrics['利润模型'], onCount: document.querySelectorAll('.metric-group[data-group="algo"] .metric-card.is-on').length, metrics: S.state.params.metrics.length }; return { afterClear, afterAll }; })()`);
check('清空 clears both standard & algorithm metrics; 全选 restores all', cleared.afterClear.onCount === 0 && cleared.afterClear.metrics === 0 && Array.isArray(cleared.afterClear.paramsAlgo) && cleared.afterClear.paramsAlgo.length === 0 && cleared.afterAll.onCount === 11 && cleared.afterAll.metrics > 0 && cleared.afterAll.paramsAlgo === undefined, cleared);

const errs = consoleErrors.filter((e) => e && !/ResizeObserver/.test(e));
check('no console errors during interactions', errs.length === 0, errs.slice(0, 4));
console.log(`SUMMARY passed=${passed} failed=${failed}`);
ws.close();
process.exit(failed ? 1 : 0);
