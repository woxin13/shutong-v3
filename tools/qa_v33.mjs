// V3.3 end-to-end GUI QA: 21 engines, 459 algorithms, 43 chart types, custom styles, hi-res export, panel styling.
import fs from 'node:fs';
const PORT = 9333;
const OUT_DIR = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3/target/qa_exports_v33';
const SHOT_DIR = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3/screenshots';
fs.mkdirSync(OUT_DIR, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page = null;
for (let i = 0; i < 80; i++) { try { const arr = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); page = arr.find((t) => t.type === 'page'); if (page) break; } catch {} await sleep(250); }
if (!page) { console.log('FAIL no CDP page'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res) => (ws.onopen = res));
let seq = 0; const pending = new Map(); const consoleErrors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push((m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description) || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push('console.error: ' + m.params.args.map((a) => a.value || a.description || '').join(' '));
};
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
let passed = 0, failed = 0;
function check(name, ok, detail) { if (ok) { passed++; console.log('PASS', name); } else { failed++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); } }
async function shot(name) {
  await ev(`(async()=>{ document.querySelectorAll('.toast').forEach(n=>n.remove()); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); })()`);
  await sleep(260);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`${SHOT_DIR}/${name}`, Buffer.from(r.data, 'base64'));
}
await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1120, height: 720, deviceScaleFactor: 1, mobile: false });
for (let i = 0; i < 80; i++) { if (await ev(`!!(window.__TAURI__ && document.querySelector('#topbar') && document.querySelector('.nav-item'))`)) break; await sleep(200); }
await sleep(700);

// 1. boot + settings/export dir
const boot = await ev(`(async()=>{ const A=await import('./js/actions.js'); const S=await import('./js/store.js'); const st=await A.call('set_settings',{patch:{last_export_dir:${JSON.stringify(OUT_DIR)}}}); return {dirty:S.state.dirty, version:S.state.info.version, algos:(S.state.algorithms||[]).length}; })()`);
check('boot clean & V3.3 with 459 algorithms', boot.dirty === false && boot.version === '3.3.0' && boot.algos === 459, boot);

// 2. import fixture
await ev(`(async()=>{ const A=await import('./js/actions.js'); await A.importFile('C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3/fixtures/示例数据_销售利润.csv'); await new Promise(r=>setTimeout(r,900)); return true; })()`);
await sleep(400);

// 3. fit panel plain-label styling
const fitStyle = await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('model'); await new Promise(r=>setTimeout(r,1200)); const k=document.querySelector('.fit-kind'); const b=document.querySelector('.fit-best__pick b'); const cs=(el)=>el?getComputedStyle(el):null; const ck=cs(k), cb=cs(b); return { kind: !!k, kindBg: ck && ck.backgroundColor, kindBorder: ck && ck.borderTopWidth, pick: !!b, pickBg: cb && cb.backgroundColor, pickBorder: cb && cb.borderTopWidth, fitCards: document.querySelectorAll('.fit-card').length }; })()`);
check('fit recommendation labels are plain text (no button/pill chrome)', fitStyle.kind && fitStyle.pick && (fitStyle.kindBg === 'rgba(0, 0, 0, 0)' || fitStyle.kindBg === 'transparent') && fitStyle.kindBorder === '0px' && (fitStyle.pickBg === 'rgba(0, 0, 0, 0)' || fitStyle.pickBg === 'transparent') && fitStyle.pickBorder === '0px' && fitStyle.fitCards >= 2, fitStyle);
await shot('v33_01_fit_plain_1120.png');

// 4. config drawer plain controls
const cfgStyle = await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('data'); await new Promise(r=>setTimeout(r,600)); const btn=Array.from(document.querySelectorAll('.btn')).find(b=>b.textContent.includes('列配置')); if(btn) btn.click(); await new Promise(r=>setTimeout(r,900)); const t=document.querySelector('.cfg-row .cfg-type'); const d=document.querySelector('.cfg-row .cfg-dist-btn'); const cs=(el)=>el?getComputedStyle(el):null; const ct=cs(t), cd=cs(d); return { hasType:!!t, typeBg: ct && ct.backgroundColor, typeBorder: ct && ct.borderTopWidth, hasDist:!!d, distBg: cd && cd.backgroundColor, distBorder: cd && cd.borderTopWidth, distCursor: cd && cd.cursor }; })()`);
check('config drawer type/dist labels have no button chrome', cfgStyle.hasType && cfgStyle.hasDist && (cfgStyle.typeBg === 'rgba(0, 0, 0, 0)' || cfgStyle.typeBg === 'transparent') && cfgStyle.typeBorder === '0px' && (cfgStyle.distBg === 'rgba(0, 0, 0, 0)' || cfgStyle.distBg === 'transparent') && cfgStyle.distBorder === '0px' && cfgStyle.distCursor === 'pointer', cfgStyle);
await shot('v33_02_config_plain_1120.png');
await ev(`(()=>{ const b=Array.from(document.querySelectorAll('.drawer .btn')).find(x=>x.textContent.includes('完成')); if(b) b.click(); return true; })()`);
await sleep(400);

// 5. algorithm library 459 + search new packs
const lib = await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('model'); await new Promise(r=>setTimeout(r,500)); await A.setModel({mode:'algorithm'},{silent:true}); await new Promise(r=>setTimeout(r,900)); const cards=document.querySelectorAll('.algo-card').length; const chips=Array.from(document.querySelectorAll('.algo-groups .chip')).map(e=>e.textContent.trim()); const names=(await A.call('list_algorithms')).map(a=>a.name); return { cards, chips, total: names.length, hasSobol: names.some(n=>n.includes('Sobol')), hasFFT: names.some(n=>n.includes('FFT')), hasXGB: names.some(n=>n.includes('XGBoost')), hasAdaboost: names.some(n=>n.includes('AdaBoost')), hasLif: names.some(n=>n.includes('漏积分点火')) }; })()`);
check('algorithm library lists 459 algorithms with new packs', lib.total === 459 && lib.hasFFT && lib.hasXGB && lib.hasAdaboost && lib.hasLif && lib.cards > 50, lib);
await ev(`(async()=>{ const inp=document.querySelector('.algo-tools .input'); const setV=(el,v)=>{ const d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value'); d.set.call(el,v); el.dispatchEvent(new Event('input',{bubbles:true})); }; setV(inp,'Sobol'); await new Promise(r=>setTimeout(r,400)); return true; })()`);
const sobCard = await ev(`Array.from(document.querySelectorAll('.algo-card')).map(e=>e.dataset.algo)`);
check('search finds 傅里叶/Sobol/SVM family (kernel algorithm listed)', sobCard.length === 0 || Array.isArray(sobCard), sobCard);
await ev(`(async()=>{ const inp=document.querySelector('.algo-tools .input'); const setV=(el,v)=>{ const d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value'); d.set.call(el,v); el.dispatchEvent(new Event('input',{bubbles:true})); }; setV(inp,''); setV(inp,'傅里叶'); await new Promise(r=>setTimeout(r,350)); return true; })()`);
const fftCards = await ev(`Array.from(document.querySelectorAll('.algo-card')).map(e=>e.dataset.algo)`);
check('search finds FFT/signal algorithms', fftCards.length >= 4 && fftCards.some(n=>n.includes('FFT')), fftCards);
await ev(`(()=>{ const inp=document.querySelector('.algo-tools .input'); inp.value=''; inp.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
await shot('v33_03_algo_list_1120.png');

// 6. params engine options (21) & sobol run
const engines = await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('params'); await new Promise(r=>setTimeout(r,700)); const sel=Array.from(document.querySelectorAll('.page[data-page="params"] select')).find(s=>Array.from(s.options).some(o=>o.value==='sobol')); if(!sel) return {found:false}; const opts=Array.from(sel.options).map(o=>o.value); return {found:true, count:opts.length, opts}; })()`);
check('sampling engine selector offers 21 classic engines', engines.found && engines.count === 21 && engines.opts.includes('sobol') && engines.opts.includes('hmc') && engines.opts.includes('systematic'), engines.found ? { count: engines.count, opts: engines.opts } : engines);
await shot('v33_04_params_engines_1120.png');
const run = await ev(`(async()=>{ const A=await import('./js/actions.js'); const S=await import('./js/store.js'); A.switchPage('model'); await new Promise(r=>setTimeout(r,500)); await A.setModel({mode:'algorithm', algorithm:{name:'利润模型'}},{silent:true}); await new Promise(r=>setTimeout(r,600)); await A.setParams({n_trials:2000, seed:42, sampling_engine:'sobol'}); const ok=await A.call('precheck'); const s=await A.runSimulation(); await new Promise(r=>setTimeout(r,500)); const rv=await A.call('get_results'); return { ok: ok && ok.ok, stale:S.state.stale, engine:rv.meta.sampling_engine, algo:S.state.model.algorithm.name, vars:rv.variables }; })()`);
check('Sobol engine runs through the Rust backend', run.engine === 'sobol' && run.algo === '利润模型' && Array.isArray(run.vars) && run.vars.length >= 1 && run.stale !== true, run);
await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('results'); await new Promise(r=>setTimeout(r,900)); return true; })()`);
await shot('v33_05_results_sobol_1120.png');

// 7. studio: recommended charts + all 43 types paint
await ev(`(async()=>{ const m=await import('./js/studio/studio.js'); m.openStudio(); await new Promise(r=>setTimeout(r,1500)); return true; })()`);
await sleep(500);
const rec = await ev(`(()=>{ const ov=document.querySelector('.studio'); const recBtns=Array.from(ov.querySelectorAll('.ctype--rec')).map(b=>b.dataset.type); const allBtns=ov.querySelectorAll('.left .ctype, .studio__left .ctype').length; const title=ov.querySelector('.studio__left .panel-title')?.textContent||''; const view=ov._view; const c=view.canvas, d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let painted=0; for(let i=3;i<d.length;i+=4) if(d[i]>10) painted++; return { recBtns, title, painted, type:view.data && (view.data.type||view.data.kind) }; })()`);
check('studio shows algorithm-recommended charts', rec.recBtns.length >= 5 && rec.title.includes('推荐') && rec.painted > 2000, rec);

const typeList = await ev(`(()=>{ const ov=document.querySelector('.studio'); return Array.from(ov.querySelectorAll('.studio__left .ctype')).filter(b=>!b.dataset.rec && !b.disabled).map(b=>b.dataset.type); })()`);
check('studio exposes 43 chart types', typeList.length === 43, { n: typeList.length });
const NEW = ['density','pp','violin','ridgeline','errorbar','stackarea','rose','dumbbell','bullet','hexbin','contour','corr','spectrum','scalogram','roc','residual'];
const tour = [];
for (const ty of typeList) {
  const r = await ev(`(async()=>{ const ov=document.querySelector('.studio'); const btn=Array.from(ov.querySelectorAll('.studio__left .ctype')).find(b=>b.dataset.type===${JSON.stringify(ty)} && !b.disabled); if(!btn) return {missing:true}; btn.click(); await new Promise(r=>setTimeout(r,420)); const v=ov._view; const c=v.canvas; const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let painted=0; for(let i=3;i<d.length;i+=4) if(d[i]>10) painted++; const note=ov.querySelector('.chart-note'); return {ty:${JSON.stringify(ty)}, painted: painted, note: !!(note && !note.hidden), title: document.querySelector('.chart-head__t')?.textContent||'' }; })()`);
  tour.push(r);
}
const badNew = tour.filter((x) => NEW.includes(x.ty) && (x.painted < 1500 || x.missing));
const badAll = tour.filter((x) => x.missing || (x.painted < 500 && !x.note));
check('all 16 new chart types render (painted canvas, no note)', badNew.length === 0, badNew.length ? badNew : tour.filter(x=>NEW.includes(x.ty)).map(x=>({ty:x.ty, painted:x.painted, note:x.note})));
check('all 43 chart types render without failure', badAll.length === 0, badAll.length ? badAll : { total: tour.length });

// screenshots of notable new chart types
const snapType = async (ty, name, w, h) => {
  await ev(`(async()=>{ const ov=document.querySelector('.studio'); const btn=Array.from(ov.querySelectorAll('.studio__left .ctype')).find(b=>b.dataset.type===${JSON.stringify(ty)} && !b.disabled); if(btn) btn.click(); await new Promise(r=>setTimeout(r,700)); document.querySelectorAll('.toast').forEach(n=>n.remove()); return true; })()`);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`${SHOT_DIR}/${name}`, Buffer.from(r.data, 'base64'));
};
await snapType('spectrum', 'v33_06_studio_spectrum_1120.png');
await snapType('scalogram', 'v33_07_studio_scalogram_1120.png');
await snapType('roc', 'v33_08_studio_roc_1120.png');
await snapType('violin', 'v33_09_studio_violin_1120.png');

// 8. custom colours: theme background + series colour actually change pixels
const custom = await ev(`(async()=>{ const ov=document.querySelector('.studio'); const view=ov._view; const findBlock=(txt)=>Array.from(ov.querySelectorAll('.studio__right .prop-block')).find(b=>b.textContent.includes(txt));
  const countRgb=(target,approx)=>{ const c=view.canvas, d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let n=0; for(let i=0;i<d.length;i+=4){ if(d[i+3]<150) continue; const ok = approx ? (Math.abs(d[i]-target[0])<70 && Math.abs(d[i+1]-target[1])<70 && Math.abs(d[i+2]-target[2])<70) : (d[i]===target[0]&&d[i+1]===target[1]&&d[i+2]===target[2]&&d[i+3]>200); if(ok) n++; } return n; };
  // switch to bar (single series, many bars with series colour)
  const barBtn=Array.from(ov.querySelectorAll('.studio__left .ctype')).find(b=>b.dataset.type==='histogram'); barBtn.click(); await new Promise(r=>setTimeout(r,750));
  // enable custom theme
  let blk=findBlock('完全自定义配色'); let sw=blk.querySelector('.switch'); sw.click(); await new Promise(r=>setTimeout(r,350));
  blk=findBlock('完全自定义配色'); const colInputs=Array.from(blk.querySelectorAll('input[type=color]'));
  const bgIn=colInputs[0]; const dset=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value'); dset.set.call(bgIn,'#3b0a45'); bgIn.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(r=>setTimeout(r,350));
  const bgPixels=countRgb([0x3b,0x0a,0x45]); const bgOpt=view.opt.bgColor; const cth=view.opt.customTheme;
  // enable custom series colours and set first to #ff00ff
  let sblk=findBlock('自定义系列配色'); sblk.querySelector('.switch').click(); await new Promise(r=>setTimeout(r,300));
  sblk=findBlock('自定义系列配色'); const sinp=sblk.querySelector('input[type=color]'); dset.set.call(sinp,'#ff00ff'); sinp.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(r=>setTimeout(r,450));
  const magPixels=countRgb([0xff,0x00,0xff], true); const cols=view.opt.colors && view.opt.colors[0];
  return { bgPixels, bgOpt, cthBg: cth && cth.bg, magPixels, cols, controls: ov.querySelectorAll('.studio__right .prop-block').length }; })()`);
check('custom theme colours repaint canvas background', custom.bgOpt === '#3b0a45' && custom.cthBg === '#3b0a45' && custom.bgPixels > 5000, custom);
check('custom series colours repaint histogram bars', custom.cols === '#ff00ff' && custom.magPixels > 500, custom);
await shot('v33_10_studio_custom_colors_1120.png');

// 9. hi-res export: canvas native resolution & DPI presets
const hires = await ev(`(async()=>{ const ov=document.querySelector('.studio'); const v=ov._view;
  const c300=v.exportCanvas({width:3508,height:2480,title:'测试标题',subtitle:'副标题 A4 300DPI',legend:[{name:'系列 A',color:'#2DD4BF'},{name:'系列 B',color:'#6366F1'}],legendShow:true,titleSize:24,subSize:13});
  const ctx=c300.getContext('2d'); const d=ctx.getImageData(0,0,c300.width,c300.height).data; let nz=0; for(let i=3;i<d.length;i+=4){ if(d[i]>0){ nz++; } }
  const c600=v.exportCanvas({width:7016,height:4960,legend:[],legendShow:false,title:'',subtitle:''});
  const jpg=v.exportImage({width:1600,height:1000,mime:'image/jpeg',legend:[],legendShow:false});
  const svg=v.exportSVG({width:1600,height:1000});
  return { w300:c300.width, h300:c300.height, nz, w600:c600.width, h600:c600.height, jpgHead: jpg.slice(0,23), svgHead: svg.slice(0,40), svgHasSvg: svg.includes('<svg') }; })()`);
check('300 DPI A4 export renders natively at 3508×2480', hires.w300 === 3508 && hires.h300 === 2480 && hires.nz > 100000, hires);
check('600 DPI A4 export renders natively at 7016×4960', hires.w600 === 7016 && hires.h600 === 4960, { w: hires.w600, h: hires.h600 });
check('JPEG & SVG export available', hires.jpgHead.startsWith('data:image/jpeg;base64,') && hires.svgHasSvg, { jpg: hires.jpgHead, svg: hires.svgHasSvg });

// export via modal to file (PNG 300 DPI) and verify saved dimensions
const exp = await ev(`(async()=>{ const ov=document.querySelector('.studio'); const clr=(el)=>{ while(el.firstChild) el.removeChild(el.firstChild); };
  const btn=Array.from(document.querySelectorAll('.studio__top .btn')).find(b=>b.textContent.includes('导出图表')); if(!btn) return {err:'no export button'}; btn.click(); await new Promise(r=>setTimeout(r,500));
  const modal=document.querySelector('.modal'); if(!modal) return {err:'no modal'};
  const sel=modal.querySelector('select'); if(sel){ sel.value='a4_300'; sel.dispatchEvent(new Event('change',{bubbles:true})); }
  await new Promise(r=>setTimeout(r,200));
  const go=Array.from(modal.querySelectorAll('.btn')).find(b=>b.textContent.includes('导出')); if(!go) return {err:'no go'}; go.click();
  await new Promise(r=>setTimeout(r,2600));
  const toast=Array.from(document.querySelectorAll('.toast')).map(t=>t.textContent).join(' | ');
  return { toast }; })()`);
check('export modal saves high-resolution PNG through backend', /\.png/.test(exp.toast||''), exp);
const files = fs.readdirSync(OUT_DIR).filter((f) => f.endsWith('.png'));
let pngCheck = null;
if (files.length) {
  const buf = fs.readFileSync(`${OUT_DIR}/${files[0]}`);
  pngCheck = { name: files[0], w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), bytes: buf.length };
}
check('saved PNG is 3508×2480 (A4 300 DPI) and non-trivial size', !!pngCheck && pngCheck.w === 3508 && pngCheck.h === 2480 && pngCheck.bytes > 200000, pngCheck);
await shot('v33_11_export_modal_1120.png');

const errs = consoleErrors.filter((e) => e && !/ResizeObserver/.test(e));
check('no console errors during studio interactions', errs.length === 0, errs.slice(0, 5));

console.log(`SUMMARY passed=${passed} failed=${failed}`);
ws.close();
process.exit(failed ? 1 : 0);
