// QA V3.2: 159 algorithms, 45 distributions, sampling engines, algorithm metrics in 统计指标,
// chart studio palette/legend/style/font/grid customization, 27 chart types, opaque overlays (no icon ghosting).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
      const arr = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = arr.find((t) => t.type === 'page' && /tauri\.localhost|localhost/.test(t.url || '')) || arr.find((t) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page;
    } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error('CDP endpoint not ready');
}
setTimeout(() => { console.error('SCRIPT TIMEOUT'); process.exit(9); }, 220000);
const target = await getTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await Promise.race([new Promise((res, rej) => { ws.onopen = () => res(); ws.onerror = (e) => rej(new Error('ws error')); }), sleep(10000).then(() => { throw new Error('ws timeout'); })]);
let seq = 0; const pending = new Map(); const consoleErrors = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result); return; }
  if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push('EXC: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
  else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') consoleErrors.push('CONSOLE: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('evaluate failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function setViewport(w, h) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(350); }
async function shot(name) {
  await sleep(200);
  await send('Page.captureScreenshot', { format: 'png' });
  await sleep(140);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  console.log('shot', name);
}
async function clickRect(selector, text) {
  const find = text === undefined
    ? `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e=>e.offsetParent!==null)`
    : `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e=>e.offsetParent!==null && e.textContent.includes(${JSON.stringify(text)}))`;
  const ok = await evaluate(`(()=>{ const el=${find}; if(!el) return false; el.scrollIntoView({block:'nearest',behavior:'instant'}); el.click(); return true; })()`);
  if (!ok) throw new Error(`click target not found: ${selector} ~ ${text}`);
  await sleep(280);
}
const clickEl = async (s) => clickRect(s);
const clickByText = async (s, t) => clickRect(s, t);

await send('Runtime.enable'); await send('Page.enable');
await setViewport(1120, 720); await sleep(500);
const booted = await evaluate(`(async()=>{ for(let i=0;i<120;i++){ if(window.__TAURI__ && document.querySelector('#topbar') && document.querySelector('.page[data-page="data"]')) return true; await new Promise(r=>setTimeout(r,150)); } return false; })()`);
if (!booted) throw new Error('app did not boot');
await evaluate(`(async()=>{
  const S = await import('./js/store.js'); const A = await import('./js/actions.js');
  if (document.documentElement.getAttribute('data-theme') !== 'ink') { document.querySelector('#theme-toggle').click(); await new Promise(r=>setTimeout(r,450)); }
  if (S.state.settings && S.state.settings.lang !== 'zh') { document.querySelector('#lang-switch .segmented__item[data-id="zh"]').click(); await new Promise(r=>setTimeout(r,550)); }
  window.__setVal = (el, v) => { const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  return true; })()`);
const imp = await evaluate(`(async()=>{ const A = await import('./js/actions.js'); const r = await A.importFile(${JSON.stringify(FIXTURE)}); return r ? r.file_name : null; })()`);
check('import fixture', !!imp, imp);
await sleep(500);

// ---------- 1. 159 algorithms + groups ----------
await evaluate(`(async()=>{ const A = await import('./js/actions.js'); A.switchPage('model'); await A.setModel({mode:'algorithm'},{silent:true}); await new Promise(r=>setTimeout(r,700)); })()`);
const lib = await evaluate(`(async()=>{ const S = await import('./js/store.js'); const algos = S.state.algorithms || []; const counts = {}; for (const a of algos) counts[a.group] = (counts[a.group]||0)+1;
  return { total: algos.length, counts, groups: Array.from(document.querySelectorAll('.algo-groups .chip')).map(e=>e.textContent.trim()), cards: document.querySelectorAll('.algo-card').length, fft: algos.filter(a=>a.name.includes('傅里叶')).map(a=>a.name), wave: algos.filter(a=>/小波/.test(a.name)).map(a=>a.name) }; })()`);
check('159 built-in algorithms loaded', lib.total === 159 && lib.counts.common === 15 && lib.counts.finance === 25 && lib.counts.opt === 4 && lib.counts.signal === 16 && lib.counts.stats === 16 && lib.counts.classic === 10 && lib.counts.ml === 48 && lib.counts.nn === 25, lib.counts);
check('FFT & wavelet algorithms present', lib.fft.length >= 3 && lib.wave.length >= 3, { fft: lib.fft, wave: lib.wave });
check('algorithm group chips updated', ['全部', '常用算法', '金融与风险', '决策与优化', '信号与变换', '统计变换', '综合评价与数值', '机器学习', '神经网络', '自建算法'].every((g) => lib.groups.includes(g)), lib.groups);
await shot('v32_01_algo_list_1120.png');

// search FFT and select (reset group filter first)
await clickByText('.algo-groups .chip', '全部');
await sleep(250);
await evaluate(`(()=>{ const inp=document.querySelector('.algo-tools .input'); window.__setVal(inp, '傅里叶'); return true; })()`);
await sleep(400);
const fftCards = await evaluate(`Array.from(document.querySelectorAll('.algo-card')).map(e=>e.dataset.algo)`);
check('search finds FFT algorithms', fftCards.length === 4 && fftCards.includes('快速傅里叶变换（FFT 幅度谱）') && fftCards.includes('傅里叶低通重构（IFFT）'), fftCards);
await clickEl('.algo-card[data-algo="快速傅里叶变换（FFT 幅度谱）"]');
await sleep(500);
const fftSel = await evaluate(`(async()=>{ const S=await import('./js/store.js'); const d=document.querySelector('.algo-detail'); return { name:S.state.model.algorithm.name, labels:Array.from(d.querySelectorAll('.param-grid .field__label span')).map(e=>e.textContent), title:d.querySelector('.algo-detail__name')?.textContent }; })()`);
check('FFT algorithm selectable with params', fftSel.name === '快速傅里叶变换（FFT 幅度谱）' && fftSel.labels.includes('自变量列'), fftSel);

// run FFT on fixture samples and inspect results / algo metrics in main table
const fftRun = await evaluate(`(async()=>{ const A=await import('./js/actions.js'); const S=await import('./js/store.js');
  await A.setParams({ n_trials: 1500, seed: 42, sampling_engine: 'mc' });
  const s=await A.runSimulation(); if(!s) return null;
  A.switchPage('results'); await new Promise(r=>setTimeout(r,900));
  const R=S.state.results; const rv=await A.call('get_results');
  return { algo:s.algorithm, vars:s.variables, am:rv.algo_metrics.map(m=>m.label), tableAlgoRows:rv.rows.filter(r=>r.group==='算法指标').map(r=>({key:r.metric_key,label:r.label,display:r.display})), rowsN:rv.rows.length, cardTiles:Array.from(document.querySelectorAll('.algo-metrics-card .am-tile__label')).map(e=>e.textContent), stale:S.state.stale }; })()`);
check('FFT run completes with spectral metrics', fftRun && fftRun.am.includes('主频索引') && fftRun.am.includes('谱质心') && fftRun.am.includes('归一化谱熵'), fftRun && fftRun.am);
check('algorithm metrics appear inside main 统计指标 rows', fftRun && fftRun.tableAlgoRows.length === fftRun.am.length && fftRun.tableAlgoRows.some((r) => r.key === 'algo:spec_dominant' && r.label === '主频索引'), fftRun && { rows: fftRun.rowsN, algoRows: fftRun.tableAlgoRows.length, first: fftRun.tableAlgoRows[0] });
// search in the virtual table for an algo metric row
await evaluate(`(()=>{ const inp=document.querySelector('.results-table-card .search-box input'); window.__setVal(inp, '主频'); return true; })()`);
await sleep(350);
const tableSearch = await evaluate(`Array.from(document.querySelectorAll('.results-table-card .vtable__row')).map(e=>e.textContent).filter(t=>t.includes('主频'))`);
check('virtual table shows algorithm metric row', tableSearch.length > 0, tableSearch.slice(0, 2));
await evaluate(`(()=>{ const inp=document.querySelector('.results-table-card .search-box input'); window.__setVal(inp, ''); return true; })()`);
await sleep(300);
await shot('v32_02_results_fft_metrics_1120.png');
// scroll to top for a clean metrics screenshot
await evaluate(`(()=>{ const p=document.querySelector('.page[data-page="results"]'); if(p) p.scrollTop=0; return true; })()`);
await sleep(200);
await shot('v32_02b_results_fft_top_1120.png');

// ---------- 2. opaque overlays: no icon ghosting ----------
const ghost = await evaluate(`(async()=>{
  const rgbOpaque = (s) => { if (!s) return false; const m = s.match(/rgba?\\(([^)]+)\\)/); if (!m) return false; const parts = m[1].split(',').map(x=>parseFloat(x)); return parts.length < 4 || parts[3] >= 0.995; };
  const probe = (cls, tag='div') => { const d=document.createElement(tag); d.className=cls; d.style.cssText='position:fixed;left:-9999px;top:0'; document.body.appendChild(d); const cs=getComputedStyle(d); const out={cls, bg: cs.backgroundColor, opaque: rgbOpaque(cs.backgroundColor), blur: cs.backdropFilter||cs.webkitBackdropFilter||'none'}; d.remove(); return out; };
  const skip = document.querySelector('.algo-metrics-card .card__sub');
  return { topbar: probe('topbar'), drawer: probe('drawer'), editor: probe('editor-drawer'), toast: probe('toast'), tip: probe('tip'), chartTip: probe('chart-tip'), actionBar: probe('action-bar'), modal: probe('modal__card'), studioTop: probe('studio__top') }; })()`);
const ghostBad = Object.values(ghost).filter((x) => !x.opaque || (x.blur && x.blur !== 'none'));
check('panels & overlays are opaque (no ghosting through)', ghostBad.length === 0, ghostBad.length ? ghostBad : Object.keys(ghost).length + ' surfaces opaque');

// ---------- 3. 45 distributions in config popover + apply new distribution ----------
await evaluate(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('config'); await new Promise(r=>setTimeout(r,500)); })()`);
await clickByText('.page[data-page="config"] .btn', '列配置');
await sleep(450);
await clickEl('.drawer .cfg-dist-btn');
await sleep(400);
const distPop = await evaluate(`(()=>{ const pop=document.querySelector('.popover'); if(!pop) return null; const items=Array.from(pop.querySelectorAll('.pop-item')).map(e=>e.textContent.trim()); return { n: items.length, hasIG: items.some(t=>t.includes('逆高斯')), hasZipf: items.some(t=>t.includes('齐普夫')), hasSkew: items.some(t=>t.includes('偏正态')), hasLogSeries: items.some(t=>t.includes('对数级数')) }; })()`);
check('distribution picker lists 45 distributions (+auto/empirical)', distPop && distPop.n === 47 && distPop.hasIG && distPop.hasZipf && distPop.hasSkew && distPop.hasLogSeries, distPop);
// search & pick invgauss with params
await evaluate(`(()=>{ const inp=document.querySelector('.popover input'); window.__setVal(inp, '逆高斯'); return true; })()`);
await sleep(300);
await clickByText('.popover .pop-item', '逆高斯分布');
await sleep(350);
const paramInputs = await evaluate(`Array.from(document.querySelectorAll('.popover .pop-params input')).map(e=>e.placeholder)`);
check('new distribution exposes parameter fields', paramInputs.join(',') === 'mu,loc,scale', paramInputs);
await evaluate(`(()=>{ const ins=Array.from(document.querySelectorAll('.popover .pop-params input')); const set=(el,v)=>{ const d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value'); d.set.call(el,v); el.dispatchEvent(new Event('input',{bubbles:true})); }; set(ins[0],'2'); set(ins[1],'0'); set(ins[2],'1.5'); return true; })()`);
await clickByText('.popover .btn--primary', '确定');
await sleep(900);
const invgaussCfg = await evaluate(`(async()=>{ const S=await import('./js/store.js'); const c=S.state.schema.columns[0]; return { dist: c.dist && c.dist.dist, params: c.dist && c.dist.params, chip: document.querySelector('.drawer .cfg-dist-btn')?.textContent }; })()`);
check('applying Inverse Gaussian updates column config', invgaussCfg.dist === 'invgauss' && Array.isArray(invgaussCfg.params) && invgaussCfg.params[0] === 2, invgaussCfg);
await shot('v32_03_config_invgauss_1120.png');
await clickByText('.drawer .btn--primary', '完成');
await sleep(400);
// revert column 0 to auto so later runs use fitted distributions
await evaluate(`(async()=>{ const A=await import('./js/actions.js'); await A.updateColumn('售价', { dist: { dist: 'auto' } }); return true; })()`);
await sleep(500);

// ---------- 4. sampling engines ----------
await evaluate(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('params'); await new Promise(r=>setTimeout(r,700)); })()`);
const engAudit = await evaluate(`(()=>{ const sels=Array.from(document.querySelectorAll('.page[data-page="params"] select')); const sel=sels.find(s=>Array.from(s.options).some(o=>o.value==='halton')); return sel ? { opts: Array.from(sel.options).map(o=>o.value), val: sel.value, desc: sel.closest('.field')?.querySelector('.small.dim')?.textContent } : null; })()`);
check('sampling engine selector offers 5 engines', engAudit && engAudit.opts.join(',') === 'mc,lhs,halton,mcmc,is' && engAudit.val === 'mc', engAudit);
await shot('v32_04_params_engine_1120.png');
const engResults = {};
for (const eng of ['lhs', 'halton', 'mcmc', 'is']) {
  engResults[eng] = await evaluate(`(async()=>{ const A=await import('./js/actions.js'); const S=await import('./js/store.js');
    const p=await A.setParams({ n_trials: 800, seed: 42, sampling_engine: ${JSON.stringify(eng)} }); if(!p) return {err:'setParams'};
    const s=await A.runSimulation(); if(!s) return {err:'run'};
    const rv=await A.call('get_results');
    return { engine:S.state.params.sampling_engine, algo:s.algorithm, vars:s.variables, rows:rv.rows.length, stale:rv.meta.stale, engineMeta:rv.meta.sampling_engine, kpiMean:rv.kpis.find(k=>k.kind==='mean')?.value }; })()`);
  check(`sampling engine ${eng} runs and is recorded`, engResults[eng] && engResults[eng].engine === eng && !engResults[eng].err && engResults[eng].stale === false && engResults[eng].kpiMean > 0, engResults[eng]);
}
await evaluate(`(async()=>{ const A=await import('./js/actions.js'); await A.setParams({ sampling_engine: 'mc', n_trials: 1500, seed: 42 }); await A.setModel({ mode:'algorithm', algorithm:{ name:'利润模型' } }); return true; })()`);
await sleep(600);

// ---------- 5. chart studio: palette, legend/style/font/grid, 27 chart types ----------
await evaluate(`(async()=>{ const A=await import('./js/actions.js'); const s=await A.runSimulation(); const m=await import('./js/studio/studio.js'); m.openStudio(); await new Promise(r=>setTimeout(r,1500)); return s ? s.algorithm : null; })()`);
await sleep(500);
const palBefore = await evaluate(`(()=>{ const ov=document.querySelector('.studio'); const v=ov._view; const d=v.canvas.getContext('2d').getImageData(0,0,v.canvas.width,v.canvas.height).data;
  const hex=(h)=>{h=h.replace('#','');return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)];};
  const count=(h)=>{ const [r,g,b]=hex(h); let c=0; for(let i=0;i<d.length;i+=4){ if(d[i+3]>200 && Math.abs(d[i]-r)<14 && Math.abs(d[i+1]-g)<14 && Math.abs(d[i+2]-b)<14) c++; } return c; };
  return { colors:v.opt.colors.slice(), aurora: count('#2DD4BF'), ember: count('#F97316'), active: Array.from(ov.querySelectorAll('.palette-btn')).findIndex(b=>b.classList.contains('is-active')) }; })()`);
await evaluate(`(()=>{ const btn=document.querySelector('.palette-btn[data-pal="ember"]'); if(btn) btn.click(); return !!btn; })()`);
await sleep(700);
const palAfter = await evaluate(`(()=>{ const ov=document.querySelector('.studio'); const v=ov._view; const d=v.canvas.getContext('2d').getImageData(0,0,v.canvas.width,v.canvas.height).data;
  const hex=(h)=>{h=h.replace('#','');return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)];};
  const count=(h)=>{ const [r,g,b]=hex(h); let c=0; for(let i=0;i<d.length;i+=4){ if(d[i+3]>200 && Math.abs(d[i]-r)<14 && Math.abs(d[i+1]-g)<14 && Math.abs(d[i+2]-b)<14) c++; } return c; };
  return { colors:v.opt.colors.slice(), aurora: count('#2DD4BF'), ember: count('#F97316'), active: Array.from(ov.querySelectorAll('.palette-btn')).findIndex(b=>b.classList.contains('is-active')) }; })()`);
check('palette switch changes canvas colors (ember)', palBefore.colors[0] === '#2DD4BF' && palBefore.aurora > 500 && palAfter.colors[0] === '#F97316' && palAfter.ember > 500 && palAfter.aurora < 50 && palAfter.active === 2, { before: { c0: palBefore.colors[0], aurora: palBefore.aurora, ember: palBefore.ember }, after: { c0: palAfter.colors[0], aurora: palAfter.aurora, ember: palAfter.ember, active: palAfter.active } });
const palCount = await evaluate(`document.querySelectorAll('.palette-btn').length`);
check('6 palettes available', palCount === 6, palCount);

// customize: grid off, dash vertical, font serif/125%, legend top/large, line width
const custom = await evaluate(`(async()=>{
  const ov=document.querySelector('.studio'), v=ov._view;
  const rows=Array.from(ov.querySelectorAll('.studio__right .ref-row'));
  const sw=(label)=>{ const r=rows.find(x=>x.textContent.includes(label)); return r ? r.querySelector('.switch') : null; };
  sw('显示网格')?.click(); await new Promise(r=>setTimeout(r,150));
  sw('纵向网格线')?.click(); await new Promise(r=>setTimeout(r,150));
  sw('显示数据点')?.click(); await new Promise(r=>setTimeout(r,150));
  const sels=Array.from(ov.querySelectorAll('.studio__right select'));
  const fam=sels.find(s=>Array.from(s.options).some(o=>o.value==='serif')); if(fam){ fam.value='serif'; fam.dispatchEvent(new Event('change',{bubbles:true})); }
  const pos=sels.find(s=>Array.from(s.options).some(o=>o.value==='top')); if(pos){ pos.value='top'; pos.dispatchEvent(new Event('change',{bubbles:true})); }
  const lay=sels.find(s=>Array.from(s.options).some(o=>o.value==='col')); if(lay){ lay.value='col'; lay.dispatchEvent(new Event('change',{bubbles:true})); }
  const ranges=Array.from(ov.querySelectorAll('.studio__right input[type=range]'));
  const setRange=(aria,val)=>{ const r=ranges.find(x=>x.getAttribute('aria-label')?.includes(aria) || x.closest('.range-row')?.previousElementSibling?.textContent?.includes(aria) || x.closest('.prop-block')?.textContent?.includes(aria)); };
  // locate by prop-block text
  const block=(txt)=>Array.from(ov.querySelectorAll('.studio__right .prop-block')).find(b=>b.textContent.includes(txt));
  const setIn=(txt,val)=>{ const b=block(txt); const inp=b?.querySelector('input[type=range]'); if(inp){ inp.value=String(val); inp.dispatchEvent(new Event('input',{bubbles:true})); } };
  const setAria=(label,val)=>{ const inp=ranges.find(x=>x.getAttribute('aria-label')===label); if(inp){ inp.value=String(val); inp.dispatchEvent(new Event('input',{bubbles:true})); } };
  setIn('字号缩放', 125); setIn('图例字号', 16); setAria('线宽', 3.5); setAria('网格透明度', 40);
  await new Promise(r=>setTimeout(r,350));
  const center=ov.querySelector('.studio__center'); const kids=Array.from(center.children).map(e=>e.className.split(' ')[0]);
  const leg=center.querySelector('.chart-legend'); const stage=center.querySelector('.studio-stage');
  return { showGrid:v.opt.showGrid, gridX:v.opt.gridX, lineWidth:v.opt.lineWidth, showPoints:v.opt.showPoints, fontFamily:v.opt.fontFamily, fontScale:v.opt.fontScale, gridOpacity:v.opt.gridOpacity, legendBeforeStage: !!(leg.compareDocumentPosition(stage) & Node.DOCUMENT_POSITION_FOLLOWING), legendDir: getComputedStyle(leg).flexDirection, legendFont: leg.querySelector('.legend-item')?.style.fontSize, kids }; })()`);
check('grid style options apply to renderer', custom.showGrid === false && custom.gridX === true && custom.lineWidth === 3.5 && custom.showPoints === false && custom.gridOpacity === 0.4, custom);
check('font options apply to renderer', custom.fontFamily === 'serif' && custom.fontScale === 1.25, { family: custom.fontFamily, scale: custom.fontScale });
check('legend position/size/layout customizable', custom.legendBeforeStage === true && custom.legendDir === 'column' && custom.legendFont === '16px', { before: custom.legendBeforeStage, dir: custom.legendDir, font: custom.legendFont, kids: custom.kids });
await shot('v32_05_studio_custom_1120.png');

// reset studio style & palette to defaults for a clean chart-type tour
await evaluate(`(async()=>{ const pb=document.querySelector('.palette-btn[data-pal=\"aurora\"]'); if(pb) pb.click();
  const ov=document.querySelector('.studio');
  const rows=Array.from(ov.querySelectorAll('.studio__right .ref-row'));
  const sw=(label)=>{ const r=rows.find(x=>x.textContent.includes(label)); return r ? r.querySelector('.switch') : null; };
  sw('显示网格')?.click(); sw('纵向网格线')?.click(); sw('显示数据点')?.click();
  const sels=Array.from(ov.querySelectorAll('.studio__right select'));
  const pick=(v)=>{ const s=sels.find(x=>Array.from(x.options).some(o=>o.value===v)); if(s){ s.value=v; s.dispatchEvent(new Event('change',{bubbles:true})); } };
  pick('sans'); pick('bottom'); pick('row');
  const ranges=Array.from(ov.querySelectorAll('.studio__right input[type=range]'));
  const setAria=(label,val)=>{ const inp=ranges.find(x=>x.getAttribute('aria-label')===label); if(inp){ inp.value=String(val); inp.dispatchEvent(new Event('input',{bubbles:true})); } };
  const setIn=(txt,val)=>{ const b=Array.from(ov.querySelectorAll('.studio__right .prop-block')).find(x=>x.textContent.includes(txt)); const inp=b?.querySelector('input[type=range]'); if(inp){ inp.value=String(val); inp.dispatchEvent(new Event('input',{bubbles:true})); } };
  setAria('线宽', 2.2); setAria('网格透明度', 100); setIn('字号缩放', 100); setIn('图例字号', 12);
  await new Promise(r=>setTimeout(r,300));
  return true;
})()`);
const typeTour = await evaluate(`(async()=>{
  const ov=document.querySelector('.studio'), v=ov._view;
  const buttons=Array.from(ov.querySelectorAll('.ctype')).filter(b=>!b.disabled);
  const out=[];
  for(const b of buttons){
    const ty=b.dataset.type; b.click();
    await new Promise(r=>setTimeout(r,520));
    const d=v.data; const note=ov.querySelector('.chart-note');
    const c=v.canvas.getContext('2d').getImageData(0,0,v.canvas.width,v.canvas.height).data; let painted=0; for(let i=3;i<c.length;i+=4){ if(c[i]>0){painted++;} }
    out.push({ ty, kind:d && (d.type || d.kind), matrix:d && d.matrix ? d.matrix.length : 0, series:d && d.series ? d.series.length : 0, painted, note: note && !note.hidden ? (note.textContent||'').slice(0,40) : '' });
  }
  return { n: buttons.length, out };
})()`);
const badTypes = typeTour.out.filter((x) => !x.ty || x.painted < 100 || (!x.series && !x.matrix && !x.note));
check('all 27 chart types render without runtime errors', typeTour.n === 27 && badTypes.length === 0, { count: typeTour.n, bad: badTypes, sample: typeTour.out.map((x) => x.ty + ':' + (x.series || 0) + '/' + x.painted).join(' ') });
await setViewport(1320, 840);
await sleep(400);
for (const [ty, file] of [['qq', 'v32_06_studio_qq_1320.png'], ['candlestick', 'v32_07_studio_candlestick_1320.png'], ['treemap', 'v32_08_studio_treemap_1320.png'], ['funnel', 'v32_09_studio_funnel_1320.png'], ['gauge', 'v32_10_studio_gauge_1320.png']]) {
  await evaluate(`(async()=>{ const b=document.querySelector('.ctype[data-type="${ty}"]'); if(b){ b.click(); await new Promise(r=>setTimeout(r,650)); } return !!b; })()`);
  await shot(file);
}
const studioState = await evaluate(`(()=>{ const ov=document.querySelector('.studio'); const v=ov._view; return { type: v.data && (v.data.type || v.data.kind), palette: ov.querySelector('.palette-btn.is-active')?.dataset.pal }; })()`);
check('new chart types are reachable in studio', studioState && studioState.type === 'gauge', studioState);

console.log('console errors:', JSON.stringify(consoleErrors));
check('no console errors', consoleErrors.length === 0, consoleErrors);
const failed = results.filter((r) => !r.ok);
console.log(`SUMMARY: ${results.length - failed.length}/${results.length} passed`);
ws.close();
process.exit(failed.length ? 3 : 0);
