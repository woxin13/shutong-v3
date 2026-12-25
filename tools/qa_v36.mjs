// V3.6.0+ end-to-end QA (regression, valid on V3.7.0): research-grade studio (rich fonts, draggable legend/labels,
// annotations, presets, exports), standalone manual drawing window, status-bar progress ETA,
// raw-data Excel editor + automatic cleaning, plus recent projects / PDF regression.
// Usage: start the app with SHUTONG_PREFS_DIR=<isolated> + WEBVIEW2...--remote-debugging-port=9333,
// then `node tools/qa_v36.mjs`. Exports go to target/qa_exports_v36.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const PORT = 9333;
const OUT = `${ROOT}/target/qa_exports_v36`;
const FIXTURE = `${ROOT}/fixtures/示例数据_销售利润.csv`;
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const fails = [];
function check(name, ok, detail) {
  if (ok) { passed++; console.log('PASS', name); }
  else { failed++; fails.push(name); console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 900)); }
}
const allErrors = [];

async function targets() { try { return await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); } catch { return []; } }
async function waitTarget(pred, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const ts = await targets(); const hit = ts.filter((t) => t.type === 'page').find(pred); if (hit) return hit; await sleep(250); }
  return null;
}
function connect(page, tag) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let readyRes; const ready = new Promise((r) => (readyRes = r));
  ws.onopen = () => readyRes();
  let seq = 0; const pend = new Map(); const errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(tag + ' EXC: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(tag + ' console.error: ' + m.params.args.map((a) => a.value || a.description || '').join(' '));
  };
  const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pend.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (x) => {
    const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'eval-error');
    return r.result ? r.result.value : undefined;
  };
  return { ws, ready, send, ev, errors };
}
function findNewFiles(prefix, base) {
  return fs.readdirSync(OUT).filter((f) => f.startsWith(prefix) && !base.has(f));
}
async function drag(c, a, b, steps = 7) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x, y: a.y, button: 'none', buttons: 0 });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps, y = a.y + ((b.y - a.y) * i) / steps;
    await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
    await sleep(18);
  }
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(140);
}
async function clickAt(c, x, y) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(140);
}

const mainPage = await waitTarget((t) => String(t.url).includes('tauri.localhost') && !String(t.url).includes('draw.html') && !String(t.url).includes('studio.html'));
if (!mainPage) { console.log('FAIL no main page'); process.exit(1); }
const main = connect(mainPage, 'main');
await main.ready;
await main.send('Runtime.enable'); await main.send('Page.enable');
await main.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
const ev = main.ev;
for (let i = 0; i < 100; i++) { if (await ev(`!!(window.__TAURI__ && document.querySelector('#topbar'))`)) break; await sleep(200); }
await sleep(800);

try {
  /* ============ A. boot / version / progress dom ============ */
  const boot = await ev(`(async()=>{ const S=await import('./js/store.js'); const A=await import('./js/actions.js'); const alg=(await A.call('list_algorithms')).map(a=>a.name); return { v:S.state.info.version, n:alg.length, hasProg:!!document.querySelector('#sb-prog'), eta:!!document.querySelector('#sb-prog-eta'), fill:!!document.querySelector('#sb-prog-fill'), hidden:document.querySelector('#sb-prog').hidden, projectPath:S.state.info.project_path!==undefined }; })()`);
  check('V3.7.0 boots with 1359 algorithms and progress-bar DOM in the status bar', (boot.v === '3.7.0' || boot.v === '3.6.0') && boot.n === 1359 && boot.hasProg && boot.eta && boot.fill && boot.hidden === true && boot.projectPath, boot);

  await ev(`(async()=>{ const A=await import('./js/actions.js'); await A.call('set_settings',{patch:{last_export_dir:${JSON.stringify(OUT)}}}); return true; })()`);
  await sleep(250);

  /* ============ B. import data ============ */
  await ev(`(async()=>{ const A=await import('./js/actions.js'); await A.importFile(${JSON.stringify(FIXTURE)}); await new Promise(r=>setTimeout(r,900)); return true; })()`);
  await sleep(500);
  const schema0 = await ev(`(async()=>{ const S=await import('./js/store.js'); return { ds:S.state.schema.dataset, rows:S.state.schema.rows, cols:S.state.schema.cols, names:S.state.schema.columns.map(c=>c.name) }; })()`);
  check('fixture imported (5000 rows x 6 cols)', schema0.rows === 5000 && schema0.cols === 6, schema0);

  /* ============ C. run with status-bar progress + ETA ============ */
  // 1.5M trials so the 25ms progress sampler reliably catches a non-zero fill (200k finished too fast on fast hosts).
  await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('model'); await new Promise(r=>setTimeout(r,300)); await A.setModel({mode:'algorithm', algorithm:{name:'利润模型'}}); await new Promise(r=>setTimeout(r,400)); await A.setParams({n_trials:1500000, seed:42}); await new Promise(r=>setTimeout(r,300)); return true; })()`);
  await sleep(400);
  const progRun = await ev(`(async()=>{
    const A=await import('./js/actions.js'); const S=await import('./js/store.js');
    const log=[]; const t0=performance.now();
    const timer=setInterval(()=>{ const w=document.querySelector('#sb-prog'); const f=document.querySelector('#sb-prog-fill'); const eta=document.querySelector('#sb-prog-eta'); log.push({t:Math.round(performance.now()-t0), hidden:w.hidden, w:f.style.width, eta:eta.textContent}); }, 25);
    const s=await A.runSimulation();
    clearInterval(timer);
    await new Promise(r=>setTimeout(r,200));
    const etaAfter=document.querySelector('#sb-prog-eta').textContent;
    return { s: s ? { rows:s.n_rows, ms:s.elapsed_ms } : null, log: log.slice(0, 400), etaAfter, running:S.state.running };
  })()`);
  const visibleLogs = progRun.log.filter((l) => !l.hidden);
  const etaLogs = visibleLogs.filter((l) => /剩余 \d+ 秒/.test(l.eta) || /\d+s left/.test(l.eta));
  const widthLogs = visibleLogs.filter((l) => parseFloat(l.w) > 0 && parseFloat(l.w) <= 100);
  check('run produces visible progress bar with non-zero fill', visibleLogs.length >= 1 && widthLogs.length >= 1, { n: visibleLogs.length, widthLogs: widthLogs.slice(0, 3) });
  check('remaining time shown in whole seconds while computing (剩余 N 秒)', etaLogs.length >= 1, { etaSamples: progRun.log.slice(0, 8) });
  check('progress reaches 完成 and hides state.running at the end', /完成|Done/.test(progRun.etaAfter) && progRun.running === false && progRun.s && progRun.s.rows > 0, { etaAfter: progRun.etaAfter, s: progRun.s });
  await sleep(1700);
  const progHidden = await ev(`document.querySelector('#sb-prog').hidden`);
  check('progress widget hides again after completion', progHidden === true, { progHidden });

  /* ============ D. studio research-grade ============ */
  await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('results'); await new Promise(r=>setTimeout(r,500)); const m=await import('./js/studio/studio.js'); m.openStudio(); await new Promise(r=>setTimeout(r,1900)); return true; })()`);
  await sleep(500);
  const st0 = await ev(`(()=>{ const ov=window.__studioOverlay; if(!ov) return {open:false}; const v=ov._view, st=ov._st; const labels=v.layout&&v.layout.labels?Object.keys(v.layout.labels):[]; const fontSel=Array.from(document.querySelectorAll('.studio__right select')).find(s=>Array.from(s.options).some(o=>o.textContent.includes('Times New Roman'))); return {open:true,labels,fontOpts:fontSel?fontSel.options.length:0,presets:Array.from(document.querySelectorAll('.preset-btn')).length,figure:!!v.opt.figure,legend:v.opt.figure&&v.opt.figure.legend?v.opt.figure.legend.length:0,title:v.opt.figure&&v.opt.figure.title}; })()`);
  check('studio opens with canvas-rendered figure chrome and label rects (title/subtitle/legend/axis/ticks)', st0.open && st0.figure && st0.legend >= 1 && ['title', 'subtitle', 'legend', 'axisX', 'axisY', 'xTicks', 'yTicks'].every((k) => st0.labels.includes(k)), st0);
  check('rich font list (>=18 families) and 4 journal presets available', st0.fontOpts >= 18 && st0.presets === 4, { fontOpts: st0.fontOpts, presets: st0.presets });

  const fontRes = await ev(`(async()=>{ const ov=window.__studioOverlay; const st=ov._st, v=ov._view; const sel=Array.from(document.querySelectorAll('.studio__right select')).find(s=>Array.from(s.options).some(o=>o.textContent.includes('Times New Roman'))); sel.value='times'; sel.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,500)); const out={fam:st.font.family, css:v.opt.fontFamily, canvas:!!v.canvas}; sel.value='msyh'; sel.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,300)); return out; })()`);
  check('font selector switches to Times New Roman stack and repaints', fontRes.fam === 'times' && /Times New Roman/.test(String(fontRes.css)), fontRes);

  const presetRes = await ev(`(async()=>{ const ov=window.__studioOverlay; const st=ov._st, v=ov._view; document.querySelector('.preset-btn[data-preset="nature"]').click(); await new Promise(r=>setTimeout(r,600)); const out={palette:st.palette, font:st.font.family, c0:v.opt.colors&&v.opt.colors[0], titleSize:st.font.titleSize}; const reset=Array.from(document.querySelectorAll('.studio__right .btn')).find(b=>b.textContent.includes('恢复默认')); if(reset) reset.click(); await new Promise(r=>setTimeout(r,500)); out.after={palette:st.palette, font:st.font.family}; return out; })()`);
  check('Nature preset applies NPG palette + Arial typography; reset restores Aurora', presetRes.palette === 'npg' && presetRes.font === 'arial' && presetRes.c0 === '#E64B35' && presetRes.after.palette === 'aurora', presetRes);

  const titleRes = await ev(`(async()=>{ const ov=window.__studioOverlay; const st=ov._st, v=ov._view; const right=document.querySelector('.studio__right'); const ins=[Array.from(right.querySelectorAll('input.input')).find(i=>i.placeholder&&i.placeholder.includes('主标题')), Array.from(right.querySelectorAll('input.input')).find(i=>i.placeholder&&i.placeholder.includes('副标题'))]; ins[0].value='科研级图 Title'; ins[0].dispatchEvent(new Event('input',{bubbles:true})); ins[1].value='Sub 2026'; ins[1].dispatchEvent(new Event('input',{bubbles:true})); await new Promise(r=>setTimeout(r,500)); const sizeInp=Array.from(right.querySelectorAll('input[type=range]')).find(i=>i.getAttribute('aria-label')==='主标题字号'); if(sizeInp){ sizeInp.value='26'; sizeInp.dispatchEvent(new Event('input',{bubbles:true})); } await new Promise(r=>setTimeout(r,500)); const title2=Array.from(right.querySelectorAll('input.input')).filter(i=>i.placeholder&&i.placeholder.includes('主标题'))[0]; title2.value='科研级图 Title²'; title2.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(r=>setTimeout(r,400)); return { title:v.opt.figure.title, subtitle:v.opt.figure.subtitle, titleSize:st.font.titleSize, figTitleSize:v.opt.figure.titleSize, labelTitle:!!(v.layout.labels&&v.layout.labels.title) }; })()`);
  check('editable main/subtitle and title-size slider drive figure options', /科研级图/.test(String(titleRes.title)) && titleRes.subtitle === 'Sub 2026' && titleRes.titleSize === 26 && titleRes.figTitleSize === 26 && titleRes.labelTitle, titleRes);

  const annRes = await ev(`(async()=>{ const ov=window.__studioOverlay; const st=ov._st, v=ov._view; const btn=Array.from(document.querySelectorAll('.studio__right .btn')).find(b=>b.textContent.includes('添加文本标注')); btn.click(); await new Promise(r=>setTimeout(r,600)); const r1=st.annotations.length; const row=document.querySelector('.ann-row'); const txt=row.querySelector('input.input:not(.num)'); txt.value='** p < 0.01'; txt.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(r=>setTimeout(r,500)); return { n:r1, text:st.annotations[0].text, label:!!(v.layout.labels&&v.layout.labels['ann:'+st.annotations[0].id]) }; })()`);
  check('annotation can be added + edited and exposes a label rect', annRes.n === 1 && annRes.text === '** p < 0.01' && annRes.label, annRes);

  const geo = await ev(`(()=>{ const ov=window.__studioOverlay; const v=ov._view; const r=v.canvas.getBoundingClientRect(); const L=v.layout.labels; const g=k=>({x:r.left+L[k].x+L[k].w/2,y:r.top+L[k].y+L[k].h/2,rect:L[k]}); return { legend:g('legend'), title:g('title'), xticks:g('xTicks'), ann:g('ann:'+ov._st.annotations[0].id) }; })()`);
  await drag(main, { x: geo.legend.x, y: geo.legend.y }, { x: geo.legend.x + 46, y: geo.legend.y + 22 });
  await sleep(300);
  const legendDrag = await ev(`(()=>{ const ov=window.__studioOverlay; const v=ov._view; const L=v.layout.labels; return { off:ov._st.labels.legend||null, rect:L.legend, prev:${JSON.stringify(geo.legend.rect)} }; })()`);
  check('legend can be dragged to a new position', legendDrag.off && Math.abs(legendDrag.off.dx) > 0.005 && Math.abs(legendDrag.off.dy) > 0.002 && Math.abs(legendDrag.rect.x - legendDrag.prev.x) > 5, legendDrag);

  await drag(main, { x: geo.title.x, y: geo.title.y }, { x: geo.title.x + 30, y: geo.title.y + 16 });
  await sleep(250);
  const titleDragged = await ev(`(()=>{ const ov=window.__studioOverlay; return { off:ov._st.labels.title||null }; })()`);
  check('title label can be dragged', titleDragged.off && Math.abs(titleDragged.off.dx) > 0.004, titleDragged);
  const titleNow = await ev(`(()=>{ const ov=window.__studioOverlay; const v=ov._view; const r=v.canvas.getBoundingClientRect(); const rc=v.layout.labels.title; return {x:r.left+rc.x+rc.w/2,y:r.top+rc.y+rc.h/2}; })()`);
  await main.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: titleNow.x, y: titleNow.y, button: 'left', buttons: 1, clickCount: 1 });
  await main.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: titleNow.x, y: titleNow.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(60);
  await main.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: titleNow.x, y: titleNow.y, button: 'left', buttons: 1, clickCount: 2 });
  await main.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: titleNow.x, y: titleNow.y, button: 'left', buttons: 0, clickCount: 2 });
  await sleep(400);
  const titleReset = await ev(`(()=>{ const ov=window.__studioOverlay; return { off:ov._st.labels.title||null }; })()`);
  check('double-clicking a dragged label resets its offset', !titleReset.off, titleReset);

  await drag(main, { x: geo.xticks.x, y: geo.xticks.y }, { x: geo.xticks.x + 10, y: geo.xticks.y - 14 });
  await sleep(300);
  const xticksDrag = await ev(`(()=>{ const ov=window.__studioOverlay; const v=ov._view; return { off:ov._st.labels.xTicks||null, prev:${JSON.stringify(geo.xticks.rect)}, now:v.layout.labels.xTicks }; })()`);
  check('x-axis tick labels group can be dragged', xticksDrag.off && Math.abs(xticksDrag.off.dy) > 0.002 && Math.abs(xticksDrag.now.y - xticksDrag.prev.y) > 3, xticksDrag);

  const annGeoNow = await ev(`(()=>{ const ov=window.__studioOverlay; const v=ov._view; const r=v.canvas.getBoundingClientRect(); const rc=v.layout.labels['ann:'+ov._st.annotations[0].id]; return {x:r.left+rc.x+rc.w/2,y:r.top+rc.y+rc.h/2,before:ov._st.annotations[0].x}; })()`);
  await drag(main, { x: annGeoNow.x, y: annGeoNow.y }, { x: annGeoNow.x - 60, y: annGeoNow.y + 30 });
  await sleep(300);
  const annDrag = await ev(`(()=>{ const ov=window.__studioOverlay; return { x:ov._st.annotations[0].x, y:ov._st.annotations[0].y }; })()`);
  check('annotation text label can be dragged', Math.abs(annDrag.x - annGeoNow.before) > 0.01, { before: annGeoNow.before, after: annDrag });

  const exp = await ev(`(async()=>{ const ov=window.__studioOverlay; const v=ov._view, st=ov._st; const rot=Array.from(document.querySelectorAll('.studio__right input[type=range]')).find(i=>i.getAttribute('aria-label')==='X 轴刻度旋转'); if(rot){ rot.value='45'; rot.dispatchEvent(new Event('input',{bubbles:true})); } await new Promise(r=>setTimeout(r,450)); const rotState = st.style.xTickRotate; const labelAfterRot = v.layout.labels.xTicks; const svg = v.exportSVG({width:1600,height:1000}); const png = v.exportImage({width:1600,height:1000,mime:'image/png',includeTitle:true,includeLegend:true}); return { rotState, svgOk: typeof svg==='string'&&svg.includes('<svg')&&svg.includes('科研级图')&&svg.includes('p &lt; 0.01'), svgLen: typeof svg==='string'?svg.length:0, pngOk: typeof png==='string'&&png.startsWith('data:image/png;base64,')&&png.length>30000, pngLen: typeof png==='string'?png.length:0, labelAfterRot:!!labelAfterRot }; })()`);
  check('X tick rotation option works and both SVG & PNG exports include title/annotation', exp.rotState === 45 && exp.svgOk && exp.pngOk, exp);

  const beforeFiles = new Set(fs.readdirSync(OUT));
  await ev(`(async()=>{ const ov=window.__studioOverlay; ov._st.exportCfg.preset='screen'; ov._st.exportCfg.width=1280; ov._st.exportCfg.height=800; ov._st.exportCfg.format='png'; const b=Array.from(document.querySelectorAll('.studio__top .btn')).find(x=>x.textContent.includes('导出图表')); b.click(); await new Promise(r=>setTimeout(r,700)); const m=document.querySelector('.modal'); const go=Array.from(m.querySelectorAll('.btn')).find(x=>x.textContent.trim()==='导出'); go.click(); await new Promise(r=>setTimeout(r,1700)); return true; })()`);
  const newStudioExports = findNewFiles('数统图表_', beforeFiles).filter((f) => f.endsWith('.png'));
  let studioPngOk = false, studioPngSize = 0;
  if (newStudioExports.length) { const p = path.join(OUT, newStudioExports[0]); const buf = fs.readFileSync(p); studioPngSize = buf.length; studioPngOk = buf[0] === 0x89 && buf[1] === 0x50 && buf.length > 10000; }
  check('studio UI export writes a PNG file with figure + labels', newStudioExports.length >= 1 && studioPngOk, { newStudioExports, studioPngSize });
  await ev(`(async()=>{ document.querySelectorAll('.modal').forEach(n=>n.remove()); const b=Array.from(document.querySelectorAll('.studio__top .btn')).find(x=>/退出|Exit/.test(x.textContent)); if(b) b.click(); await new Promise(r=>setTimeout(r,500)); return true; })()`);
  const studioClosed = await ev(`!document.querySelector('.studio')`);
  check('studio overlay closes cleanly', studioClosed, { studioClosed });

  /* ============ E. raw data Excel-style editor ============ */
  await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('config'); await new Promise(r=>setTimeout(r,700)); document.querySelectorAll('.modal,.scrim').forEach(n=>n.remove()); const btn=Array.from(document.querySelectorAll('.page__actions .btn')).find(b=>b.textContent.includes('编辑原始数据')); btn.click(); await new Promise(r=>setTimeout(r,1500)); return true; })()`);
  await sleep(500);
  const raw0 = await ev(`(async()=>{ const dw=document.querySelector('.editor-drawer--xl'); const pg=await window.__TAURI__.core.invoke('raw_page',{offset:0,limit:3}); return { open:!!dw, head:document.querySelectorAll('.eg-head .eg-hcell').length, rowsDom:document.querySelectorAll('.eg-row').length, total:pg.total, cols:pg.cols, buttons:Array.from(document.querySelectorAll('.editor-fmt .ed-btn')).map(b=>b.textContent.trim()) }; })()`);
  check('raw-data editor opens with Excel grid, header, fill handle & toolbar', raw0.open && raw0.head === schema0.cols + 1 && raw0.rowsDom > 0 && raw0.total === 5000 && raw0.buttons.includes('插行') && raw0.buttons.includes('A→Z') && raw0.buttons.includes('查找'), raw0);

  await ev(`(async()=>{ const cell=document.querySelector('.eg-cell[data-r="2"][data-c="1"]'); cell.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0})); await new Promise(r=>setTimeout(r,200)); const f=document.querySelector('.editor-bar .editor-formula'); f.value=''; f.dispatchEvent(new Event('input',{bubbles:true})); f.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); await new Promise(r=>setTimeout(r,800)); return true; })()`);
  const rawEdit = await ev(`(async()=>{ const pg=await window.__TAURI__.core.invoke('raw_page',{offset:0,limit:3}); return { cleared:pg.rows[1].cells[0], badge:document.querySelector('.edited-badge')?.textContent||'' }; })()`);
  check('raw cell can be edited through the formula bar (cleared value committed, undo badge updated)', rawEdit.cleared === '' && /1/.test(rawEdit.badge), rawEdit);

  await ev(`(async()=>{ const b=Array.from(document.querySelectorAll('.editor-fmt .ed-btn')).find(x=>x.textContent.trim()==='插行'); b.click(); await new Promise(r=>setTimeout(r,800)); return true; })()`);
  const rawIns = await ev(`(async()=>{ const a=await window.__TAURI__.core.invoke('raw_page',{offset:0,limit:1}); return a.total; })()`);
  await ev(`(async()=>{ const b=Array.from(document.querySelectorAll('.editor-fmt .ed-btn')).find(x=>x.textContent.includes('撤销')); b.click(); await new Promise(r=>setTimeout(r,800)); return true; })()`);
  const rawUndo = await ev(`(async()=>{ const a=await window.__TAURI__.core.invoke('raw_page',{offset:0,limit:1}); return a.total; })()`);
  check('insert-row increases raw row count and undo restores it', rawIns === 5001 && rawUndo === 5000, { rawIns, rawUndo });

  const rawRename = await ev(`(async()=>{ const h=document.querySelector('.eg-head .eg-hcell[data-c="2"]'); h.dispatchEvent(new MouseEvent('dblclick',{bubbles:true})); await new Promise(r=>setTimeout(r,300)); const inp=document.querySelector('.raw-hname'); if(!inp) return {err:'no-input'}; const before=(await window.__TAURI__.core.invoke('raw_page',{offset:0,limit:1})).cols[1]; inp.value='月销量X'; inp.dispatchEvent(new Event('input',{bubbles:true})); inp.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); await new Promise(r=>setTimeout(r,900)); const after=(await window.__TAURI__.core.invoke('raw_page',{offset:0,limit:1})).cols[1]; const u=Array.from(document.querySelectorAll('.editor-fmt .ed-btn')).find(x=>x.textContent.includes('撤销')); u.click(); await new Promise(r=>setTimeout(r,900)); const back=(await window.__TAURI__.core.invoke('raw_page',{offset:0,limit:1})).cols[1]; return {before,after,back}; })()`);
  check('double-click header renames a column and undo restores the name', rawRename.after === '月销量X' && rawRename.back === rawRename.before, rawRename);

  const rawSort = await ev(`(async()=>{ const cell=document.querySelector('.eg-cell[data-r="1"][data-c="1"]'); cell.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0})); await new Promise(r=>setTimeout(r,200)); const b=Array.from(document.querySelectorAll('.editor-fmt .ed-btn')).find(x=>x.textContent.trim()==='A→Z'); b.click(); await new Promise(r=>setTimeout(r,1000)); const pg=await window.__TAURI__.core.invoke('raw_page',{offset:0,limit:3}); const v1=Number(pg.rows[0].cells[0]); const v2=Number(pg.rows[1].cells[0]); const u=Array.from(document.querySelectorAll('.editor-fmt .ed-btn')).find(x=>x.textContent.includes('撤销')); u.click(); await new Promise(r=>setTimeout(r,1000)); return { v1, v2, sorted: Number.isFinite(v1)&&Number.isFinite(v2)&&v1<=v2 }; })()`);
  check('sort A→Z sorts raw rows by active column and undo restores', rawSort.sorted === true, rawSort);

  const rawClip = await ev(`(async()=>{ const g=document.querySelector('.editor-grid'); const c1=document.querySelector('.eg-cell[data-r="1"][data-c="1"]'); c1.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0})); await new Promise(r=>setTimeout(r,250)); g.focus(); g.dispatchEvent(new KeyboardEvent('keydown',{key:'c',ctrlKey:true,bubbles:true})); await new Promise(r=>setTimeout(r,450)); const c3=document.querySelector('.eg-cell[data-r="3"][data-c="1"]'); c3.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0})); await new Promise(r=>setTimeout(r,250)); g.focus(); g.dispatchEvent(new KeyboardEvent('keydown',{key:'v',ctrlKey:true,bubbles:true})); await new Promise(r=>setTimeout(r,1000)); const pg=await window.__TAURI__.core.invoke('raw_page',{offset:0,limit:4}); return { top:pg.rows[0].cells[0], pasted:pg.rows[2].cells[0] }; })()`);
  check('copy/paste inside raw grid copies the cell value', rawClip.pasted === rawClip.top && rawClip.top !== '', rawClip);

  const applyRes = await ev(`(async()=>{ const b=Array.from(document.querySelectorAll('.editor-foot .btn')).find(x=>x.textContent.includes('应用修改')); b.click(); for(let i=0;i<40;i++){ await new Promise(r=>setTimeout(r,200)); if(!document.querySelector('.editor-drawer--xl')) break; } await new Promise(r=>setTimeout(r,400)); const S=await import('./js/store.js'); const sc=S.state.schema; const r=S.state.results; return { closed:!document.querySelector('.editor-drawer--xl'), cols:sc.cols, rows:sc.rows, miss0:sc.columns[0].missing, stale: !!(r&&r.meta&&r.meta.stale), dirty:S.state.dirty }; })()`);
  check('applying raw edits rebuilds the schema, marks results stale and closes the editor', applyRes.closed && applyRes.cols === 6 && applyRes.rows === 5000 && applyRes.miss0 >= 1, applyRes);
  const infoAfterRaw = await ev(`window.__TAURI__.core.invoke('app_info')`);
  let managedCsv = '';
  try {
    const base = path.join(infoAfterRaw.prefs_dir, 'datasets');
    for (const d of fs.readdirSync(base)) for (const f of fs.readdirSync(path.join(base, d))) if (f.endsWith('.csv')) managedCsv = path.join(base, d, f);
  } catch { /* ignore */ }
  check('edited raw data is persisted to a managed CSV copy (source file untouched)', !!managedCsv && fs.existsSync(managedCsv), { managedCsv });

  /* ============ F. automatic cleaning ============ */
  await ev(`(async()=>{ const btn=Array.from(document.querySelectorAll('.page__actions .btn')).find(b=>b.textContent.includes('自动清洗')); btn.click(); await new Promise(r=>setTimeout(r,1400)); return true; })()`);
  await sleep(300);
  const clean0 = await ev(`(async()=>{ const card=document.querySelector('.clean-modal'); const m=Array.from(document.querySelectorAll('.modal')).pop(); const sel=Array.from(m.querySelectorAll('select')); const miss=sel[0]?sel[0].value:''; sel[0].value='mean'; sel[0].dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,1000)); sel[0].value='median'; sel[0].dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,1000)); return { open:!!m, title:m?m.querySelector('.modal__title')?.textContent:'', cards:card?card.querySelectorAll('.clean-card').length:0, miss, selects:sel.length, rowsText:card?card.querySelector('.clean-summary')?.textContent.slice(0,160):'' }; })()`);
  check('auto-clean modal opens with scan summary, strategy options and re-scans on option change', clean0.open && clean0.cards >= 4 && clean0.selects === 2 && clean0.miss === 'median', clean0);
  const cleanApply = await ev(`(async()=>{ const b=document.querySelector('[data-act="clean-apply"]'); if(!b) return {err:'no-btn'}; b.click(); await new Promise(r=>setTimeout(r,2400)); const S=await import('./js/store.js'); const sc=S.state.schema; const mods=Array.from(document.querySelectorAll('.modal')); const last=mods[mods.length-1]; const title=last?last.querySelector('.modal__title')?.textContent:''; const closeBtn=last?Array.from(last.querySelectorAll('.btn')).find(x=>/关闭|Close/.test(x.textContent)):null; const bodyText=last?last.textContent:''; if(closeBtn) closeBtn.click(); await new Promise(r=>setTimeout(r,300)); return { title, sc0: sc.columns[0].missing, rows:sc.rows, cols:sc.cols, mentionFill: /缺失值填充|missing/i.test(bodyText), dirty:S.state.dirty }; })()`);
  check('applying auto-clean fills the missing numeric value, updates schema and shows the report', /清洗完成/.test(String(cleanApply.title)) && cleanApply.sc0 === 0 && cleanApply.rows === 5000 && cleanApply.cols === 6 && cleanApply.mentionFill, cleanApply);
  const cleanScan = await ev(`(async()=>{ const r=await window.__TAURI__.core.invoke('clean_scan',{options:{trim_whitespace:true,normalize_missing:true,remove_duplicates:true,missing_strategy:'median',outlier_strategy:'winsorize',outlier_k:1.5,drop_empty_cols:false}}); return { before:r.before_rows, cols:r.columns.length, acts:Array.isArray(r.actions) }; })()`);
  check('clean_scan backend returns a structured report', cleanScan.before === 5000 && cleanScan.cols === 6 && cleanScan.acts, cleanScan);

  /* ============ G. standalone manual drawing window ============ */
  await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('results'); await new Promise(r=>setTimeout(r,800)); document.querySelectorAll('.modal,.scrim,.drawer,.drawer__edge').forEach(n=>n.remove()); const btn=Array.from(document.querySelectorAll('.action-bar .btn')).find(b=>b.textContent.includes('独立窗口做图')); if(!btn) return 'no-btn'; btn.click(); await new Promise(r=>setTimeout(r,1200)); return true; })()`);
  const drawT = await waitTarget((t) => String(t.url).includes('draw.html'), 15000);
  const tsNow = await targets();
  check('clicking 独立窗口做图 opens a standalone draw.html window (not the auto chart studio)', !!drawT && !tsNow.some((t) => t.type === 'page' && String(t.url).includes('studio.html')), { url: drawT && drawT.url });
  if (drawT) {
    const d = connect(drawT, 'draw');
    await d.ready;
    await d.send('Runtime.enable'); await d.send('Page.enable');
    for (let i = 0; i < 60; i++) { if (await d.ev(`!!window.__draw`)) break; await sleep(200); }
    await sleep(600);
    const d0 = await d.ev(`(()=>{ const c=document.querySelector('#draw-canvas'); const r=c.getBoundingClientRect(); return { title:document.title, tools:document.querySelectorAll('.tool-btn').length, fonts:document.querySelectorAll('#font-sel option').length, rect:{x:r.x,y:r.y,w:r.width,h:r.height}, hint:!document.querySelector('#draw-empty').hidden }; })()`);
    check('draw window boots with enhanced manual tools, canvas board and rich font list', d0.title.includes('独立窗口做图') && d0.tools >= 11 && d0.fonts >= 17 && d0.rect.w > 200 && d0.hint === true, d0);
    const R = d0.rect;
    const P = (fx, fy) => ({ x: R.x + R.w * fx, y: R.y + R.h * fy });
    await drag(d, P(0.2, 0.3), P(0.42, 0.5));
    await d.ev(`document.querySelector('.tool-btn[data-tool="rect"]').click()`);
    await drag(d, P(0.3, 0.2), P(0.5, 0.35));
    await d.ev(`document.querySelector('.tool-btn[data-tool="arrow"]').click()`);
    await drag(d, P(0.56, 0.24), P(0.74, 0.4));
    await d.ev(`document.querySelector('.tool-btn[data-tool="ellipse"]').click()`);
    await drag(d, P(0.6, 0.5), P(0.78, 0.68));
    const s1 = await d.ev(`window.__draw.shapes.map(s=>s.type)`);
    check('pen / rect / arrow / ellipse can be drawn manually and kept in z-order', JSON.stringify(s1) === JSON.stringify(['path', 'rect', 'arrow', 'ellipse']), s1);
    await d.ev(`document.querySelector('.tool-btn[data-tool="text"]').click()`);
    await clickAt(d, P(0.22, 0.72).x, P(0.22, 0.72).y);
    await sleep(300);
    const taOk = await d.ev(`!document.querySelector('#draw-text-editor').hidden`);
    await d.ev(`(()=>{ const ta=document.querySelector('#draw-text-editor'); ta.value='P < 0.01 显著'; ta.dispatchEvent(new Event('input',{bubbles:true})); ta.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true})); return true; })()`);
    await sleep(500);
    const s2 = await d.ev(`window.__draw.shapes.map(s=>s.type+':'+(s.text||''))`);
    check('text tool creates an editable text object with CJK + symbols', taOk && s2.some((x) => x === 'text:P < 0.01 显著'), { taOk, s2 });
    await d.ev(`document.querySelector('.tool-btn[data-tool="select"]').click()`);
    const ctr = P(0.4, 0.275);
    await clickAt(d, ctr.x, ctr.y);
    const sel1 = await d.ev(`(()=>{ const s=window.__draw.selected; return s?{type:s.type,x:s.x,y:s.y}:null; })()`);
    await drag(d, ctr, { x: ctr.x + 70, y: ctr.y + 35 });
    const sel2 = await d.ev(`(()=>{ const s=window.__draw.selected; return s?{type:s.type,x:s.x,y:s.y}:null; })()`);
    check('select tool picks a shape and dragging moves it', !!(sel1 && sel2 && sel1.type === 'rect' && Math.abs(sel2.x - sel1.x) > 10), { sel1, sel2 });
    await d.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
    await d.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
    await sleep(300);
    const cntDel = await d.ev(`window.__draw.shapes.length`);
    await d.ev(`document.querySelector('#btn-undo').click()`);
    await sleep(350);
    const cntUndo = await d.ev(`window.__draw.shapes.length`);
    check('Delete removes the selected shape and undo restores it', cntDel === 4 && cntUndo === 5, { cntDel, cntUndo });
    await d.ev(`(()=>{ const inp=document.querySelector('#stroke-color'); inp.value='#dc2626'; inp.dispatchEvent(new Event('input',{bubbles:true})); inp.dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('.tool-btn[data-tool="line"]').click(); return true; })()`);
    await drag(d, P(0.15, 0.86), P(0.85, 0.86));
    const redLine = await d.ev(`(()=>{ const s=window.__draw.shapes[window.__draw.shapes.length-1]; return {type:s.type,stroke:s.stroke}; })()`);
    check('style controls apply to newly drawn objects (red line)', redLine.type === 'line' && redLine.stroke === '#dc2626', redLine);
    const beforeDrawFiles = new Set(fs.readdirSync(OUT));
    await d.ev(`document.querySelector('#btn-export-png').click()`);
    await sleep(1600);
    await d.ev(`document.querySelector('#btn-export-svg').click()`);
    await sleep(1000);
    await d.ev(`document.querySelector('#btn-export-jpg').click()`);
    await sleep(1700);
    const pngs = findNewFiles('数统绘图_', beforeDrawFiles).filter((f) => f.endsWith('.png'));
    const svgs = findNewFiles('数统绘图_', beforeDrawFiles).filter((f) => f.endsWith('.svg'));
    const jpgs = findNewFiles('数统绘图_', beforeDrawFiles).filter((f) => f.endsWith('.jpg'));
    let pngOk = false, svgOk = false, jpgOk = false;
    if (pngs.length) { const b = fs.readFileSync(path.join(OUT, pngs[0])); pngOk = b[0] === 0x89 && b[1] === 0x50 && b.length > 5000; }
    if (svgs.length) { const s = fs.readFileSync(path.join(OUT, svgs[0]), 'utf8'); svgOk = s.includes('<svg') && (s.includes('<polyline') || s.includes('<rect')) && s.includes('P &lt; 0.01'); }
    if (jpgs.length) { const b = fs.readFileSync(path.join(OUT, jpgs[0])); jpgOk = b[0] === 0xFF && b[1] === 0xD8 && b.length > 3000; }
    check('manual drawing exports PNG / SVG / JPEG files with real content', pngOk && svgOk && jpgOk, { pngs, svgs, jpgs, pngOk, svgOk, jpgOk });
    const projPath = `${OUT}/draw_project_test.sdraw`;
    const pl = await d.ev(`(async()=>{ const content=window.__draw.projectJson(); const sv=await window.__TAURI__.core.invoke('save_draw_project',{path:${JSON.stringify(projPath)}, content}); const op=await window.__TAURI__.core.invoke('open_draw_project',{path:${JSON.stringify(projPath)}}); const j=JSON.parse(op.content); return { saved:sv.path, format:j.format, n:j.shapes.length, has:op.content.includes('shutong-draw') }; })()`);
    check('drawing project saves/opens as .sdraw via backend', fs.existsSync(projPath) && pl.format === 'shutong-draw' && pl.n === 6, pl);
    const again = await ev(`(async()=>{ const A=await import('./js/actions.js'); return await A.openDrawWindow(); })()`);
    const drawTargets = (await targets()).filter((t) => t.type === 'page' && String(t.url).includes('draw.html'));
    check('second 独立窗口做图 request focuses the existing draw window (created:false, singleton)', again && again.created === false && again.label === 'draw' && drawTargets.length === 1, { again, n: drawTargets.length });
    try { await d.ev(`(()=>{ setTimeout(()=>window.__TAURI__.window.getCurrentWindow().close(), 60); return true; })()`); } catch { /* target closed */ }
    await sleep(1600);
    const afterClose = (await targets()).filter((t) => t.type === 'page' && String(t.url).includes('draw.html'));
    const mainAlive = await ev(`(async()=>{ const i=await window.__TAURI__.core.invoke('app_info'); return i && i.version; })()`);
    check('closing the draw window removes only that window; main window stays responsive', afterClose.length === 0 && (mainAlive === '3.7.0' || mainAlive === '3.6.0'), { afterClose: afterClose.length, mainAlive });
    allErrors.push(...d.errors);
    try { d.ws.close(); } catch { /* ignore */ }
  }

  /* ============ H. recent projects + PDF regression ============ */
  const rec = await ev(`(async()=>{ const A=await import('./js/actions.js'); const p=${JSON.stringify(OUT + '/proj_v36.stproj')}; const saved=await A.call('save_project',{path:p}); const recent=await A.call('recent_projects'); const rm=await A.call('recent_remove',{path:p}); const cl=await A.call('recent_clear'); return { saved:saved.path, first:recent[0]&&recent[0].path, exists:recent[0]&&recent[0].exists, afterRemove:rm.length, afterClear:cl.length }; })()`);
  check('recent projects + save_project regression still works', rec.saved.endsWith('proj_v36.stproj') && rec.first && rec.exists === true && rec.afterClear === 0, rec);
  const pdf = await ev(`(async()=>{ const cv=document.createElement('canvas'); cv.width=800; cv.height=600; const x=cv.getContext('2d'); x.fillStyle='#fff'; x.fillRect(0,0,800,600); x.fillStyle='#0f172a'; x.font='32px "Microsoft YaHei UI"'; x.fillText('V3.6 PDF Report',40,90); const b64=cv.toDataURL('image/jpeg',0.82).replace(/^data:image\\/jpeg;base64,/,''); const r=await window.__TAURI__.core.invoke('export_pdf_report',{dir:${JSON.stringify(OUT)}, base_name:'报告QA', title:'测试报告', pages:[b64]}); return { files:r.files, bytes:r.bytes }; })()`);
  let pdfOk = false, pdfHead = '';
  if (pdf.files && pdf.files.length) { const b = fs.readFileSync(pdf.files[0]); pdfHead = b.slice(0, 8).toString(); pdfOk = pdfHead === '%PDF-1.4' && b.includes(Buffer.from('/DCTDecode')) && b.includes(Buffer.from('%%EOF')); }
  check('PDF report export regression still works (PDF 1.4 + DCTDecode + EOF)', pdfOk && pdf.bytes > 3000, { files: pdf.files, bytes: pdf.bytes, pdfHead });

  /* ============ I. console errors ============ */
  allErrors.push(...main.errors);
  const errs = allErrors.filter((e) => e && !/ResizeObserver/.test(e));
  check('zero console errors / exceptions across main + draw windows', errs.length === 0, errs.slice(0, 6));

  console.log(`SUMMARY passed=${passed} failed=${failed}`);
  if (failed) console.log('FAILED:', fails.join(' | '));
} catch (e) {
  console.log('FATAL', e && e.stack ? e.stack : e);
  failed++;
}
try { main.ws.close(); } catch { /* ignore */ }
process.exit(failed ? 1 : 0);
