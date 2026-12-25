// Regenerate the two results-page evidence screenshots with the metrics cards in view (real app + real backend).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'screenshots');
const FIXTURE = path.join(ROOT, 'fixtures', '示例数据_销售利润.csv');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const arr = await (await fetch('http://127.0.0.1:9333/json')).json();
const page = arr.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res) => (ws.onopen = res));
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
};
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
async function viewport(w, h) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(350); }
async function shot(name) {
  for (let i = 0; i < 6; i++) {
    const ok = await ev(`(async()=>{ const A = await import('./js/actions.js'); const S = await import('./js/store.js'); if (S.state.page !== 'results') { A.switchPage('results'); await new Promise(r=>setTimeout(r,450)); } const p = document.querySelector('.page[data-page="results"]'); if (p) p.scrollTop = 0; return S.state.page === 'results' && S.state.page === 'results'; })()`);
    if (ok) break;
    await sleep(350);
  }
  await ev(`(async()=>{ document.querySelectorAll('.toast').forEach(n=>n.remove()); const p=document.querySelector('.page[data-page="results"]'); if(p) p.scrollTop=0; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); })()`);
  await sleep(350);
  await send('Page.captureScreenshot', { format: 'png' });
  await sleep(140);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  console.log('shot', name);
}
await send('Runtime.enable'); await send('Page.enable');
await viewport(1120, 720); await sleep(500);
await ev(`(async()=>{ const A = await import('./js/actions.js'); const S = await import('./js/store.js'); if (S.state.settings && S.state.settings.lang !== 'zh') { document.querySelector('#lang-switch .segmented__item[data-id="zh"]').click(); await new Promise(r=>setTimeout(r,600)); }
  await A.importFile(${JSON.stringify(FIXTURE)});
  for (const a of (S.state.algorithms || []).filter(a=>a.custom)) { try { await A.deleteCustomAlgorithm(a.name); } catch(_){} }
  await A.saveCustomAlgorithm({ name:'示例利润', output_name:'', description:'收入减成本后扣除固定成本，亏损时输出 0', expr:'rev = (x1 - x2) * x3\\nprofit = rev - fixed\\nif(profit > 0, profit, 0)', params:[{key:'fixed', label:'固定成本', kind:'number', default:10}] }, null);
  await A.setModel({ mode:'algorithm', algorithm:{ name:'示例利润' } }, { silent:true });
  await A.setParams({ n_trials: 2000, seed: 42 });
  await A.runSimulation();
  A.switchPage('results'); await new Promise(r=>setTimeout(r,800));
  document.querySelector('.page[data-page="results"]').scrollTop = 0;
  return { stale: S.state.stale, vars: S.state.results.variables, am: S.state.results.algo_metrics.length }; })()`).then((x) => console.log('custom', JSON.stringify(x)));
await sleep(400); await shot('v31_05_results_custom_1120.png');

await viewport(1320, 840);
await ev(`(async()=>{ const A = await import('./js/actions.js'); const S = await import('./js/store.js'); A.switchPage('model'); await new Promise(r=>setTimeout(r,400));
  await A.setModel({ algorithm: { name:'布莱克-斯科尔斯看涨期权' } });
  await A.setParams({ n_trials: 1500, seed: 42 });
  const s = await A.runSimulation();
  A.switchPage('results'); await new Promise(r=>setTimeout(r,800));
  document.querySelector('.page[data-page="results"]').scrollTop = 0;
  return { stale: S.state.stale, vars: S.state.results.variables, am: S.state.results.algo_metrics.length }; })()`).then((x) => console.log('bs', JSON.stringify(x)));
await sleep(400); await shot('v31_10_bs_metrics_1320.png');
await ev(`(async()=>{ const A = await import('./js/actions.js'); try { await A.deleteCustomAlgorithm('示例利润'); } catch(_){} return true; })()`);
console.log('console errors:', JSON.stringify(errors));
ws.close();
process.exit(errors.length ? 3 : 0);
