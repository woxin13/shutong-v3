// V3.5 end-to-end QA: +300 algorithms (759), Excel-style column config grid, Excel-style result editor, studio advanced styles.
import fs from 'node:fs';
const PORT = 9333;
const OUT_DIR = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3/target/qa_exports_v35';
const SHOT_DIR = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3/screenshots';
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SHOT_DIR, { recursive: true });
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
function check(name, ok, detail) { if (ok) { passed++; console.log('PASS', name); } else { failed++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 700)); } }
async function shot(name) {
  await ev(`(async()=>{ document.querySelectorAll('.toast').forEach(n=>n.remove()); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); })()`);
  await sleep(280);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`${SHOT_DIR}/${name}`, Buffer.from(r.data, 'base64'));
}
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
for (let i = 0; i < 100; i++) { if (await ev(`!!(window.__TAURI__ && document.querySelector('#topbar') && document.querySelector('.nav-item'))`)) break; await sleep(200); }
await sleep(800);

// 1. version + 759 algorithms
const boot = await ev(`(async()=>{ const S=await import('./js/store.js'); const A=await import('./js/actions.js'); const names=(await A.call('list_algorithms')).map(a=>a.name); return { ver:S.state.info.version, n:names.length, gamma:names.some(n=>n.includes('双伽马')), sma:names.includes('SMA 简单移动平均线'), booth:names.includes('Booth 函数'), garch:names.includes('GARCH(1,1) 条件波动率') }; })()`);
check('V3.5.0 boots with 759 algorithms including new ext4 packs', (boot.ver === '3.5.0' || boot.ver === '3.6.0') && boot.n === 759 && boot.gamma && boot.sma && boot.booth && boot.garch, boot);

// import fixture
await ev(`(async()=>{ const A=await import('./js/actions.js'); await A.importFile('C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3/fixtures/示例数据_销售利润.csv'); await new Promise(r=>setTimeout(r,900)); return true; })()`);
await sleep(500);

// 2. column config grid
await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('data'); await new Promise(r=>setTimeout(r,600)); const b=Array.from(document.querySelectorAll('.btn')).find(x=>x.textContent.includes('列配置')); b.click(); await new Promise(r=>setTimeout(r,900)); return true; })()`);
await sleep(400);
const cfg1 = await ev(`(()=>{ const sh=document.querySelector('.cfg-sheet'); const heads=Array.from(document.querySelectorAll('.cfg-shead .cfg-hcell')).map(e=>e.textContent.trim()); const rows=document.querySelectorAll('.cfg-srow').length; const cells=document.querySelectorAll('.cfg-scell').length; return { sheet:!!sh, heads, rows, cells, foot: document.querySelector('.cfg-sheet-foot')?.textContent||'' }; })()`);
check('column config renders Excel-style grid with 10 columns and 6 rows', cfg1.sheet && cfg1.heads.length === 11 && cfg1.rows === 6 && cfg1.cells === 60, cfg1);
// sort header click
await ev(`(async()=>{ const h=document.querySelectorAll('.cfg-shead .cfg-hcell')[2]; h.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})); await new Promise(r=>setTimeout(r,500)); return true; })()`);
const sorted = await ev(`(()=>({ sorted: document.querySelectorAll('.cfg-shead .cfg-hcell.is-sorted').length, first: document.querySelector('.cfg-srow .cfg-scell[data-c="2"] .cfg-name-txt')?.textContent||'' }))()`);
check('clicking a column header sorts the column config grid', sorted.sorted === 1, sorted);
// click output flag on row 2 (column 9) -> should toggle output state for that column; then undo via toolbar button
const beforeOut = await ev(`(async()=>{ const S=await import('./js/store.js'); return S.state.schema.columns.map(c=>[c.name,c.is_output]); })()`);
const toggled = await ev(`(async()=>{ const cell=document.querySelector('.cfg-srow[data-r="2"] .cfg-scell[data-c="9"]'); const r=cell.getBoundingClientRect(); cell.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,clientX:r.left+8,clientY:r.top+8})); cell.dispatchEvent(new MouseEvent('click',{bubbles:true,button:0,clientX:r.left+8,clientY:r.top+8})); await new Promise(r=>setTimeout(r,1000)); const S=await import('./js/store.js'); return { flags: S.state.schema.columns.map(c=>[c.name,c.is_output]), flagOn: cell.classList.contains('is-on') }; })()`);
const changedOut = JSON.stringify(beforeOut) !== JSON.stringify(toggled.flags);
check('clicking TRUE/FALSE cell toggles output column state', changedOut || toggled.flagOn, { beforeOut, toggled });
await sleep(300);
// undo via toolbar 撤销 button
const undone = await ev(`(async()=>{ const btn=Array.from(document.querySelectorAll('.cfg-toolbar .ed-btn')).find(b=>b.textContent.includes('撤销')); if(btn) btn.click(); await new Promise(r=>setTimeout(r,1000)); const S=await import('./js/store.js'); return S.state.schema.columns.map(c=>[c.name,c.is_output]); })()`);
check('config grid undo restores previous output state', JSON.stringify(undone) === JSON.stringify(beforeOut), { undone });
// filter
const filt = await ev(`(async()=>{ const inp=document.querySelector('.cfg-filter'); const setV=(el,v)=>{const d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value'); d.set.call(el,v); el.dispatchEvent(new Event('input',{bubbles:true}));}; setV(inp,'成本'); await new Promise(r=>setTimeout(r,600)); const rows=document.querySelectorAll('.cfg-srow').length; const inp2=document.querySelector('.cfg-filter'); setV(inp2,''); await new Promise(r=>setTimeout(r,500)); return { rows, back: document.querySelectorAll('.cfg-srow').length }; })()`);
check('config grid filter narrows rows and clears', filt.rows === 1 && filt.back === 6, filt);
// keyboard range selection
const kbd = await ev(`(async()=>{ const sh=document.querySelector('.cfg-sheet'); sh.focus(); const before=document.querySelectorAll('.cfg-scell.is-sel').length; sh.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',shiftKey:true,bubbles:true})); await new Promise(r=>setTimeout(r,200)); const after=document.querySelectorAll('.cfg-scell.is-sel').length; sh.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',shiftKey:true,bubbles:true})); await new Promise(r=>setTimeout(r,200)); const after2=document.querySelectorAll('.cfg-scell.is-sel').length; return { before, after, after2 }; })()`);
check('column config grid supports Shift+Arrow range selection', kbd.after === kbd.before + 1 && kbd.after2 === kbd.before + 2, kbd);
await shot('v35_01_config_grid_1320.png');

// 3. run algorithm mode + results editor
await ev(`(async()=>{ const A=await import('./js/actions.js'); const d=Array.from(document.querySelectorAll('.drawer .btn')).find(x=>x.textContent.includes('完成')); if(d) d.click(); await new Promise(r=>setTimeout(r,400)); A.switchPage('model'); await new Promise(r=>setTimeout(r,500)); await A.setModel({mode:'algorithm', algorithm:{name:'利润模型'}}); await new Promise(r=>setTimeout(r,500)); await A.setParams({n_trials:300, seed:42}); await A.call('precheck'); await A.runSimulation(); await new Promise(r=>setTimeout(r,600)); return true; })()`);
await sleep(500);
await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('results'); await new Promise(r=>setTimeout(r,900)); const m=await import('./js/editor/editor.js'); const p=m.openEditor(); await new Promise(r=>setTimeout(r,1600)); return true; })()`);
await sleep(500);
const ed1 = await ev(`(()=>({ drawer:!!document.querySelector('.editor-drawer'), rows: document.querySelectorAll('.eg-row').length, fmt: document.querySelectorAll('.editor-fmt .ed-btn').length, sel: document.querySelector('.eg-selbox') && !document.querySelector('.eg-selbox').hidden, nameBox: document.querySelector('.editor-name')?.value }))()`);
check('result editor opens with Excel-style toolbar, selection box and rows', ed1.drawer && ed1.rows >= 5 && ed1.fmt >= 8 && ed1.sel && ed1.nameBox === 'C1', ed1);
// range select via Shift+ArrowDown, bold, numfmt
await ev(`(async()=>{ const g=document.querySelector('.editor-grid'); g.focus(); g.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',shiftKey:true,bubbles:true})); await new Promise(r=>setTimeout(r,250)); document.querySelector('.editor-fmt .ed-b').click(); await new Promise(r=>setTimeout(r,700)); const sel=document.querySelector('.editor-name').value; const ns=document.querySelector('.ed-numsel'); ns.value='0.00'; ns.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,800)); return true; })()`);
const styled = await ev(`(async()=>{ const pg=await window.__TAURI__.core.invoke('editor_page',{offset:0,limit:10}); const r=pg.rows[0]; return { name: document.querySelector('.editor-name')?.value, bold: r.styles[2].bold, numfmt: r.styles[2].numfmt, c1: r.cells[2], c2: pg.rows[1].cells[2], total: pg.total, nrows: pg.rows.length, row0: r.cells, toasts: Array.from(document.querySelectorAll('.toast')).map(t=>t.textContent) }; })()`);
check('multi-cell range gets bold + number format 0.00 (2 decimals rendered)', styled.name.includes(':') && styled.bold && styled.numfmt === '0.00' && /\.\d\d$/.test(styled.c1) && /\.\d\d$/.test(styled.c2), styled);
// merge current selection (C1:C2) via toolbar button
await ev(`(async()=>{ const b=Array.from(document.querySelectorAll('.editor-fmt .ed-btn')).find(x=>x.textContent.trim()==='合并'); b.click(); await new Promise(r=>setTimeout(r,800)); return true; })()`);
const merged = await ev(`(async()=>{ const pg=await window.__TAURI__.core.invoke('editor_page',{offset:0,limit:10}); return pg.merges; })()`);
check('merge cells merges the selected range', Array.isArray(merged) && merged.length === 1 && merged[0][0] === 0 && merged[0][1] === 2 && merged[0][2] === 1 && merged[0][3] === 2, merged);
// insert row via toolbar
const ins = await ev(`(async()=>{ const total0=(await window.__TAURI__.core.invoke('editor_page',{offset:0,limit:10})).total; const b=Array.from(document.querySelectorAll('.editor-fmt .ed-btn')).find(x=>x.textContent.trim()==='插行'); b.click(); await new Promise(r=>setTimeout(r,800)); const total=(await window.__TAURI__.core.invoke('editor_page',{offset:0,limit:10})).total; return { total0, total }; })()`);
check('insert rows inserts the selected row count', ins.total === ins.total0 + 2, ins);
// undo twice (insert rows + merge) => verify total back and merges empty
await ev(`(async()=>{ const u=document.querySelectorAll('.editor-bar .icon-btn')[0]; u.click(); await new Promise(r=>setTimeout(r,700)); u.click(); await new Promise(r=>setTimeout(r,700)); return true; })()`);
const afterUndo = await ev(`(async()=>{ const pg=await window.__TAURI__.core.invoke('editor_page',{offset:0,limit:10}); const btns=Array.from(document.querySelectorAll('.editor-bar .icon-btn')).map(b=>({t:b.getAttribute('title'),d:b.disabled})); return { total: pg.total, merges: pg.merges.length, btns, toasts: Array.from(document.querySelectorAll('.toast')).map(t=>t.textContent) }; })()`);
check('undo rollback of insert-row and merge', afterUndo.total === ins.total0 && afterUndo.merges === 0, afterUndo);

// edit a cell by typing (double click then type 777 + Enter)
await ev(`(async()=>{ const c=document.querySelector('.eg-cell[data-r="3"][data-c="4"]'); const r=c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,clientX:r.left+10,clientY:r.top+10})); c.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:r.left+10,clientY:r.top+10})); await new Promise(r=>setTimeout(r,300)); const inp=document.querySelector('.eg-editor'); if(!inp) return 'no-input'; inp.value='777'; inp.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); await new Promise(r=>setTimeout(r,700)); return 'ok'; })()`);
const edited = await ev(`(async()=>{ const pg=await window.__TAURI__.core.invoke('editor_page',{offset:0,limit:10}); return pg.rows[2].cells[3]; })()`);
check('double-click edit + Enter writes cell value', edited === '777', { edited });
// find
const found = await ev(`(async()=>{ const fb=Array.from(document.querySelectorAll('.editor-fmt .ed-btn')).find(x=>x.textContent.trim()==='查找'); fb.click(); await new Promise(r=>setTimeout(r,300)); const inp=document.querySelector('.editor-find .editor-formula'); inp.value='利润'; inp.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); await new Promise(r=>setTimeout(r,800)); return { open: !document.querySelector('.editor-find').hidden, status: document.querySelector('.editor-find .small.dim')?.textContent||'', foundCells: document.querySelectorAll('.eg-cell.is-found').length, selVal: document.querySelector('.editor-name')?.value||'' }; })()`);
check('find bar locates matching cells and jumps to first hit', found.open && found.foundCells >= 1 && found.selVal === 'A1', found);
// formula bar entry with new function
const form = await ev(`(async()=>{ const f=document.querySelector('.editor-formula'); f.value='=ROUND(SQRT(16)+POWER(2,3),0)'; f.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); await new Promise(r=>setTimeout(r,700)); const pg=await window.__TAURI__.core.invoke('editor_page',{offset:0,limit:10}); const c=document.querySelector('.eg-cell.is-active'); return { active: c ? [c.dataset.r,c.dataset.c] : null, val: c ? c.textContent : '' }; })()`);
check('formula bar evaluates new functions (SQRT/POWER/ROUND)', form.val === '12', form);
await shot('v35_02_editor_excel_1320.png');
// close editor without apply: click footer close -> discard confirm
await ev(`(async()=>{ const b=document.querySelectorAll('.editor-foot .btn'); const c=b[b.length-1]; c.click(); await new Promise(r=>setTimeout(r,500)); const m=document.querySelector('.modal'); if(m){ const ok=Array.from(m.querySelectorAll('.btn')).find(x=>/放弃|弃|Discard/.test(x.textContent)); if(ok) ok.click(); } await new Promise(r=>setTimeout(r,500)); return true; })()`);
await sleep(800);
await ev(`(async()=>{ const m=document.querySelector('.modal'); if(m){ const ok=Array.from(m.querySelectorAll('.btn')).find(x=>/放弃|弃|Discard/.test(x.textContent)); if(ok) ok.click(); await new Promise(r=>setTimeout(r,400)); } if(document.querySelector('.editor-drawer')){ try { await window.__TAURI__.core.invoke('editor_close',{discard:true}); } catch(e){} document.querySelectorAll('.editor-drawer,.scrim').forEach(n=>n.remove()); } return true; })()`);
await sleep(500);

// 4. studio advanced styles
const stOk = await ev(`(async()=>{ const m=await import('./js/studio/studio.js'); if(!document.querySelector('.studio')) m.openStudio(); await new Promise(r=>setTimeout(r,1600)); return !!document.querySelector('.studio'); })()`);
check('studio opens for style checks', stOk === true, { stOk });
await sleep(400);
// choose histogram if not
await ev(`(async()=>{ const ov=document.querySelector('.studio'); const btn=Array.from(ov.querySelectorAll('.studio__left .ctype')).find(b=>b.dataset.type==='histogram'); if(btn) { btn.click(); await new Promise(r=>setTimeout(r,800)); } return true; })()`);
const studio1 = await ev(`(async()=>{ const ov=document.querySelector('.studio'); const blocks=Array.from(ov.querySelectorAll('.studio__right .prop-block')); const adv=blocks.find(b=>b.textContent.includes('高级样式')); if(!adv) return { found:false }; const rows=Array.from(adv.querySelectorAll('.ref-row')); const dl=rows.find(r=>r.textContent.includes('数据标签')); const sw=dl&&dl.querySelector('.switch'); if(sw) sw.click(); await new Promise(r=>setTimeout(r,400)); const inputs=Array.from(adv.querySelectorAll('input.input')); if(inputs[0]){ inputs[0].value='时间'; inputs[0].dispatchEvent(new Event('input',{bubbles:true})); } if(inputs[1]){ inputs[1].value='利润'; inputs[1].dispatchEvent(new Event('input',{bubbles:true})); } await new Promise(r=>setTimeout(r,600)); const o=ov._view.opt; return { found:true, labels:o.dataLabels, ax:o.axisTitleX, ay:o.axisTitleY, radius:o.barRadius, gap:o.barGap, smooth:o.smooth, dash:o.lineDash, marker:o.markerShape, ticks:o.tickCount }; })()`);
check('studio advanced style controls drive renderer options (labels, axis titles, bars, smooth, dash, markers, ticks)', studio1.found && studio1.labels === true && studio1.ax === '时间' && studio1.ay === '利润' && studio1.radius >= 0 && studio1.smooth === true && studio1.dash === 'solid' && studio1.marker === 'circle' && studio1.ticks === 6, studio1);
await shot('v35_03_studio_advanced_1320.png');
const studio2 = await ev(`(()=>{ const ov=document.querySelector('.studio'); const cv=ov._view.canvas; const d=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data; let painted=0; for(let i=3;i<d.length;i+=4) if(d[i]>10) painted++; return { painted }; })()`);
check('studio canvas repainted after style changes', studio2.painted > 5000, studio2);
// close studio via Esc/top close button
await ev(`(async()=>{ const x=Array.from(document.querySelectorAll('.studio__top .icon-btn, .studio__top .btn')).find(b=>/close|关闭/.test(b.getAttribute('title')||'')); if(x) x.click(); return true; })()`);
await sleep(300);

const errs = consoleErrors.filter((e) => e && !/ResizeObserver/.test(e));
check('no console errors during interactions', errs.length === 0, errs.slice(0, 5));
console.log(`SUMMARY passed=${passed} failed=${failed}`);
ws.close();
process.exit(failed ? 1 : 0);
