// Dev-only: drive the REAL app (real WebView2 + real Rust backend) over CDP and capture screenshots.
// Usage:
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--no-sandbox --remote-debugging-port=9333" ./release/数统V3/数统V3.exe
//   node tools/cdp_shots.mjs [outDir] [fixtureCsv]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'screenshots');
const FIXTURE = process.argv[3] ? path.resolve(process.argv[3]) : path.join(ROOT, 'fixtures', '示例数据_销售利润.csv');
const PORT = process.env.CDP_PORT || '9333';
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getTarget() {
  for (let i = 0; i < 80; i++) {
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

setTimeout(() => { console.error('SCRIPT TIMEOUT (watchdog)'); process.exit(9); }, 220000);
const target = await getTarget();
console.log('target:', target.url);
const ws = new WebSocket(target.webSocketDebuggerUrl);
await Promise.race([
  new Promise((res, rej) => { ws.onopen = () => { console.log('ws open'); res(); }; ws.onerror = (e) => rej(new Error('ws error: ' + (e?.message || e?.type || 'unknown'))); }),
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
  await sleep(420);
  // WebView2 may hand back the previously presented frame right after a DOM change: capture twice, keep the 2nd
  await send('Page.captureScreenshot', { format: 'png' });
  await sleep(140);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  // log what is actually on screen for traceability
  const st = await evaluate(`(async()=>{ const S = await import('./js/store.js'); return { clicks: (window.__clicks||[]).slice(-2).map(c=>c.txt+'@'+c.cls+(c.trusted?'':'!')), t: (document.querySelector('.chart-head__t')||{}).textContent || '', page: S.state.page, vis: Array.from(document.querySelectorAll('.page:not([hidden])')).map(p=>p.dataset.page).join(','), drawer: !!document.querySelector('.drawer'), studio: !!document.querySelector('.studio'), editor: !!document.querySelector('.editor-drawer'), theme: document.documentElement.getAttribute('data-theme'), res: !!S.state.results }; })()`);
  console.log('shot', name, JSON.stringify(st));
}

await send('Runtime.enable');
await send('Page.enable');
await setViewport(1120, 720);
await sleep(600);

// wait for the app to boot
const booted = await evaluate(`(async()=>{ for(let i=0;i<120;i++){ if(window.__TAURI__ && document.querySelector('#topbar') && document.querySelector('.page[data-page="data"]')) return true; await new Promise(r=>setTimeout(r,150)); } return false; })()`);
if (!booted) throw new Error('app did not boot');

// normalize theme (ink) + language (zh) and land on the data page
const norm = await evaluate(`(async()=>{
  const S = await import('./js/store.js'); const A = await import('./js/actions.js');
  if (document.documentElement.getAttribute('data-theme') !== 'ink') { document.querySelector('#theme-toggle').click(); await new Promise(r=>setTimeout(r,450)); }
  if (S.state.settings && S.state.settings.lang !== 'zh') { document.querySelector('#lang-switch .segmented__item[data-id="zh"]').click(); await new Promise(r=>setTimeout(r,550)); }
  A.switchPage('data'); await new Promise(r=>setTimeout(r,350));
  return { theme: document.documentElement.getAttribute('data-theme'), lang: S.state.settings && S.state.settings.lang, page: S.state.page };
})()`);
console.log('normalized:', JSON.stringify(norm));
// trace any click that reaches a nav item (helps diagnosing stray page switches)
await evaluate(`(async()=>{ window.__clicks = []; document.addEventListener('click', (e) => { const t = e.target; try { window.__clicks.push({ tag: t.tagName, cls: String(t.className||'').slice(0,32), txt: String(t.innerText||'').replace(/\s+/g,' ').slice(0,14), trusted: e.isTrusted, at: Math.round(performance.now()) }); } catch(_){} }, true); return true; })()`);

const fixture = JSON.stringify(FIXTURE);
const imp = await evaluate(`(async()=>{ const A = await import('./js/actions.js'); const r = await A.importFile(${fixture}); const S = await import('./js/store.js'); return r ? r.file_name + '|page=' + S.state.page : null; })()`);
console.log('imported:', imp);
await sleep(500);

/* ---------- 1120x720 dark set ---------- */
await shot('real_1120_01_data_ink.png');

await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('config'); await new Promise(r=>setTimeout(r,650)); })()`);
await shot('real_1120_02_columns_drawer.png');
await evaluate(`(async()=>{ document.querySelector('.drawer .icon-btn')?.click(); await new Promise(r=>setTimeout(r,350)); })()`);

// model fit (real backend fit results)
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('model'); await A.setModel({mode:'fit'},{silent:true}); await A.fitPreview(null, false); await new Promise(r=>setTimeout(r,900)); })()`);
await shot('real_1120_03_model_fit.png');

// formula
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); await A.setModel({mode:'formula'},{silent:true}); const expr='(price - cost) * qty - 50'; const bindings=['price = 售价','cost = 成本','qty = 销量']; await A.setModel({formula:{expr, bindings}}); await A.validateFormula(expr, bindings); await new Promise(r=>setTimeout(r,500)); })()`);
await shot('real_1120_04_model_formula.png');

// algorithm
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); await A.setModel({mode:'algorithm'},{silent:true}); await A.setModel({algorithm:{name:'利润模型', params:{price_col:'售价', cost_col:'成本', qty_col:'销量', fixed_cost:50}}}); await new Promise(r=>setTimeout(r,600)); })()`);
await shot('real_1120_05_model_algorithm.png');

// params
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('params'); await new Promise(r=>setTimeout(r,500)); })()`);
await shot('real_1120_06_params_metrics.png');

// run simulation (real engine) -> results
const runInfo = await evaluate(`(async()=>{ const A = await import('./js/actions.js'); const s = await A.runSimulation(); A.switchPage('results'); await new Promise(r=>setTimeout(r,900)); return s ? {mode:s.mode, algo:s.algorithm, n:s.n_trials, rows:s.n_rows, ms:s.elapsed_ms, vars:s.variables} : null; })()`);
console.log('run:', JSON.stringify(runInfo));
await shot('real_1120_07_results_ink.png');

// paper theme
await evaluate(`(async()=>{ document.querySelector('#theme-toggle').click(); await new Promise(r=>setTimeout(r,600)); })()`);
await shot('real_1120_08_results_paper.png');
await evaluate(`(async()=>{ document.querySelector('#theme-toggle').click(); await new Promise(r=>setTimeout(r,400)); })()`);

// english
await evaluate(`(async()=>{ document.querySelector('#lang-switch .segmented__item[data-id="en"]').click(); await new Promise(r=>setTimeout(r,700)); })()`);
await shot('real_1120_09_results_en.png');
const enAudit = await evaluate(`(async()=>{ const t = document.body.innerText; return { hasKey: /chart\\.|model\\.algo|params\\.|results\\.|editor\\./.test(t), sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }; })()`);
console.log('en audit:', JSON.stringify(enAudit));
await evaluate(`(async()=>{ document.querySelector('#lang-switch .segmented__item[data-id="zh"]').click(); await new Promise(r=>setTimeout(r,700)); })()`);

// studio: histogram, tornado (real sensitivity), convergence, pie
await evaluate(`(async()=>{ const m = await import('./js/studio/studio.js'); m.openStudio(); await new Promise(r=>setTimeout(r,1500)); })()`);
await shot('real_1120_10_studio_histogram.png');

const studioAudit = await evaluate(`(async()=>{ const c = document.querySelector('.ctype[data-type="tornado"]'); c.click(); await new Promise(r=>setTimeout(r,900));
  const srcLabel = document.querySelector('.src-btn.is-active')?.innerText?.trim() || '';
  const ctypeEll = Array.from(document.querySelectorAll('.ctype span')).filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.innerText);
  const rawKeys = Array.from(document.querySelectorAll('.studio *')).filter(e => e.children.length === 0 && /^[a-z]+(\\.[a-z_]+)+$/.test((e.textContent||'').trim())).map(e => e.textContent.trim());
  return { srcLabel, ctypeEll, rawKeys, badge: document.querySelector('.studio__badge')?.textContent || '' }; })()`);
console.log('studio audit (tornado):', JSON.stringify(studioAudit));
await shot('real_1120_11_studio_tornado.png');

await evaluate(`(async()=>{ document.querySelector('.ctype[data-type="convergence"]').click(); await new Promise(r=>setTimeout(r,900)); })()`);
await shot('real_1120_12_studio_convergence.png');
await evaluate(`(async()=>{ document.querySelector('.ctype[data-type="pie"]').click(); await new Promise(r=>setTimeout(r,900)); })()`);
await shot('real_1120_13_studio_pie.png');
await evaluate(`(async()=>{ const btns = Array.from(document.querySelectorAll('.studio__top .btn')); btns[btns.length-1].click(); await new Promise(r=>setTimeout(r,500)); })()`);

// editor drawer
await evaluate(`(async()=>{ const m = await import('./js/editor/editor.js'); await m.openEditor(); await new Promise(r=>setTimeout(r,900)); })()`);
const editorAudit = await evaluate(`(async()=>{ const cells = Array.from(document.querySelectorAll('.eg-cell'));
  const clipped = cells.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.innerText).slice(0, 8);
  const widths = Array.from(document.querySelectorAll('.eg-hcell')).map(e => e.clientWidth);
  return { cells: cells.length, clipped, widths }; })()`);
console.log('editor audit:', JSON.stringify(editorAudit));
await shot('real_1120_14_editor_drawer.png');
await evaluate(`(async()=>{ const btns = Array.from(document.querySelectorAll('.editor-foot .btn')); btns[btns.length-1].click(); await new Promise(r=>setTimeout(r,500)); })()`);

// metric cards + truncation audit at 1120 on params page
const paramsAudit = await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('params'); await new Promise(r=>setTimeout(r,500));
  const names = Array.from(document.querySelectorAll('.metric-card__name'));
  const clipped = names.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.innerText);
  return { n: names.length, clipped, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }; })()`);
console.log('params audit:', JSON.stringify(paramsAudit));

// data page 1120 audit (no horizontal page scroll)
const dataAudit = await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('data'); await new Promise(r=>setTimeout(r,500)); return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }; })()`);
console.log('data audit:', JSON.stringify(dataAudit));

/* ---------- 1320x840 showcase set ---------- */
await setViewport(1320, 840);
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('data'); await new Promise(r=>setTimeout(r,450)); })()`);
await shot('real_1320_01_data_ink.png');
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('results'); await new Promise(r=>setTimeout(r,600)); })()`);
await shot('real_1320_07_results_ink.png');
await evaluate(`(async()=>{ const m = await import('./js/studio/studio.js'); m.openStudio(); await new Promise(r=>setTimeout(r,1500)); })()`);
await shot('real_1320_10_studio_histogram.png');
await evaluate(`(async()=>{ const btns = Array.from(document.querySelectorAll('.studio__top .btn')); btns[btns.length-1].click(); await new Promise(r=>setTimeout(r,400)); const A = await import('./js/actions.js'); A.switchPage('data'); })()`);

console.log('console errors:', JSON.stringify(consoleErrors));
ws.close();
process.exit(consoleErrors.length ? 3 : 0);
