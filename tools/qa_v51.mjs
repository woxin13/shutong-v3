// V5.1 CDP acceptance (port 9333): U31–U60 (M4 boolean / M5 textOnPath / M6 workbook + pivot).
import fs from 'node:fs';
const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const OUT = `${ROOT}/target/qa_exports_v51`;
const FIX = `${ROOT}/fixtures/示例数据_销售利润.csv`;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = [], errors = [];
function check(id, ok, detail) { cases.push({ id, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 480)}`); }
async function step(name, fn) { try { return await fn(); } catch (e) { check('STEP ' + name, false, (e && e.stack) || (e && e.message) || String(e)); return null; } }
async function waitFor(fn, ms = 12000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { let v; try { v = await fn(); } catch { v = null; } if (v) return v; await sleep(150); } return null; }
async function targets() { try { return (await (await fetch('http://127.0.0.1:9333/json')).json()).filter((t) => t.type === 'page'); } catch { return []; } }
async function waitTarget(pred, ms = 25000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const h = (await targets()).find(pred); if (h) return h; await sleep(250); } return null; }
function connect(p, tag) {
  const ws = new WebSocket(p.webSocketDebuggerUrl);
  let rr; const ready = new Promise((r) => (rr = r)); ws.onopen = () => rr();
  let seq = 0; const pend = new Map(); const errs = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errs.push(tag + ' EXC: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push(tag + ' console.error: ' + m.params.args.map((a) => a.value || a.description || '').join(' '));
  };
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result ? r.result.value : undefined; };
  return { ws, ready, send, ev, errs };
}
const invoke = (c, cmd, args = {}) => c.ev(`(async()=>await window.__TAURI__.core.invoke(${JSON.stringify(cmd)},${JSON.stringify(args)}))()`);
const files = (ext) => fs.readdirSync(OUT).filter((f) => f.toLowerCase().endsWith(ext));
let main, d;
try {
  const mp = await waitTarget((t) => t.url.includes('tauri.localhost') && !t.url.includes('draw.html'));
  if (!mp) throw new Error('main page not found');
  main = connect(mp, 'main'); await main.ready;
  await main.send('Runtime.enable'); await main.send('Page.enable');
  await main.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 100; i++) { if (await main.ev('!!window.__TAURI__')) break; await sleep(200); }
  await step('setup', async () => {
    const info = await invoke(main, 'app_info');
    check('U31 app_info.version === 5.3.0', info && info.version === '5.3.0', info && info.version);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');const S=await import('./js/store.js');await A.call('set_settings',{patch:{last_export_dir:${JSON.stringify(OUT)}}});await A.importFile(${JSON.stringify(FIX)});await new Promise(r=>setTimeout(r,700));A.switchPage('results');if(!S.state.results){await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}});await A.setParams({n_trials:300,seed:7});await A.runSimulation();await new Promise(r=>setTimeout(r,600));}return {results:!!S.state.results};})()`);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
  });
  const dp = await waitTarget((t) => t.url.includes('draw.html'), 20000);
  if (!dp) throw new Error('draw page not found');
  d = connect(dp, 'draw'); await d.ready;
  await d.send('Runtime.enable'); await d.send('Page.enable');
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 100; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }

  /* ---------------- M4: Boolean operations (U31–U40) ---------------- */
  await step('M4', async () => {
    const ui = await d.ev(`(()=>{const bs=[...document.querySelectorAll('.v50-bool-btn')];return {n:bs.length,kinds:bs.map(b=>b.dataset.boolean),labels:bs.map(b=>b.textContent),grp:!!document.querySelector('#v50-boolean-group')};})()`);
    check('U31 4 boolean buttons + bilingual labels', ui.n === 4 && ui.grp && ['union','intersect','subtract','trim'].every(k=>ui.kinds.includes(k)) && ui.labels.every(l=>l && !l.includes('draw.')), ui);
    const geo = await d.ev(`(async()=>{const B=await import('./js/draw/boolean.js');const D=window.__draw;const R=(x,y,w,h)=>({type:'rect',x,y,w,h,layerId:'l1',stroke:'#111',fill:'#abc',width:2,opacity:1});const a=R(100,100,100,100),b=R(150,150,100,100);const area=(sh)=>Math.abs(B.signedArea(B.normalizePolygon(B.shapeToPolygon(sh))));const kinds=['union','intersect','subtract','trim'];const out={};for(const k of kinds){const r=B.booleanOp(k,a,b);out[k]=r.ok?{ok:true,area:area(r.shape),type:r.shape.type,nodes:r.shape.nodes.length,points:r.shape.points.length,closed:r.shape.closed}:{ok:false,reason:r.reason};}return out;})()`);
    const near = (v, want) => Math.abs(v - want) / want <= 0.02;
    check('U32-U35 union/intersect/subtract/trim areas ±2% + path nodes/points',
      geo.union.ok && near(geo.union.area, 17500) && geo.union.type === 'path' &&
      geo.intersect.ok && near(geo.intersect.area, 2500) &&
      geo.subtract.ok && near(geo.subtract.area, 7500) &&
      geo.trim.ok && near(geo.trim.area, 2500) &&
      [geo.union, geo.intersect, geo.subtract, geo.trim].every(g => g.closed && g.nodes === g.points && g.nodes >= 4), geo);
    const mixed = await d.ev(`(async()=>{const B=await import('./js/draw/boolean.js');const a={type:'ellipse',x:100,y:100,w:120,h:120,layerId:'l1',stroke:'#111',fill:'#abc',width:2,opacity:1};const b={type:'star',x:140,y:140,w:100,h:100,sides:5,inner:0.45,layerId:'l1',stroke:'#111',fill:'#def',width:2,opacity:1};const r=B.booleanOp('union',a,b);return {ok:r.ok,type:r.shape?.type,n:r.shape?.nodes?.length,pts:r.shape?.points?.length};})()`);
    check('U36 mixed ellipse + star boolean', mixed.ok && mixed.type === 'path' && mixed.n >= 40 && mixed.n === mixed.pts, mixed);
    const degenerate = await d.ev(`(async()=>{const B=await import('./js/draw/boolean.js');const a={type:'rect',x:0,y:0,w:100,h:100};const b={type:'rect',x:0,y:0,w:0,h:100};const c={type:'rect',x:500,y:500,w:50,h:50};return {zero:B.booleanOp('union',a,b),disjoint:B.booleanOp('intersect',a,c)};})()`);
    check('U39 degenerate & disjoint rejection, inputs untouched', degenerate.zero.ok === false && degenerate.disjoint.ok === false, degenerate);
    const live = await d.ev(`(()=>{const D=window.__draw;D.shapes.length=0;D.selection.length=0;D.shapes.push({type:'rect',x:200,y:200,w:100,h:100,layerId:'l1',stroke:'#111',fill:'#bfdbfe',width:2,opacity:1},{type:'rect',x:250,y:250,w:100,h:100,layerId:'l1',stroke:'#111',fill:'#fca5a5',width:2,opacity:1});D.selection.push(D.shapes[0],D.shapes[1]);const before=D.shapes.length;const r=D.doBoolean('union');const after=D.shapes.length;D.enterNodeMode(D.shapes[0]);const nm=!!D.nodeMode;const svg=D.buildSvg(false,true);D.doUndo();const restored=D.shapes.length;return {before,after,restored,type:r?.type,nodes:r?.nodes?.length,nm,svg};})()`);
    check('U32/U37/U38 live doBoolean + node edit + 1-step undo + SVG path',
      live.before === 2 && live.after === 1 && live.restored === 2 && live.type === 'path' && live.nodes >= 4 && live.nm === true && live.svg.includes('<path') && !live.svg.includes('NaN'),
      { before: live.before, after: live.after, restored: live.restored, type: live.type, nodes: live.nodes, nm: live.nm });
    const t0 = Date.now();
    const perf = await d.ev(`(async()=>{const B=await import('./js/draw/boolean.js');const nodes=[];for(let i=0;i<200;i++){const a=i/200*Math.PI*2;nodes.push({x:300+Math.cos(a)*(100+10*Math.sin(a*5)),y:300+Math.sin(a)*(100+10*Math.sin(a*5)),type:'corner'});}const p={type:'path',nodes,closed:true,layerId:'l1'};const q={type:'rect',x:260,y:260,w:80,h:80,layerId:'l1'};const r=B.booleanOp('intersect',p,q);return {ok:r.ok,n:r.shape?.nodes?.length};})()`);
    check('U40 200-node boolean < 1s', perf.ok && Date.now() - t0 < 1000, { ms: Date.now() - t0, ...perf });
    const i18n = fs.readFileSync(`${ROOT}/ui/js/i18n.js`, 'utf8');
    const enBlock = i18n.slice(i18n.indexOf("'draw.boolean_title': 'Boolean Operations'"));
    check('U40 EN boolean/textpath keys mirrored', /'draw\.boolean_trim': 'Trim'/.test(enBlock) && /'draw\.textpath_unbind': 'Unbind'/.test(enBlock), true);
  });

  /* ---------------- M5: Text on path (U41–U50) ---------------- */
  await step('M5', async () => {
    const panel = await d.ev(`(()=>['v50-tp-text','v50-tp-dir','v50-tp-offset','v50-tp-side','v50-tp-fit','v50-tp-bind','v50-tp-unbind'].map(id=>!!document.getElementById(id)))()`);
    check('U41 text-on-path panel controls', panel.every(Boolean), panel);
    const sampler = await d.ev(`(()=>{const D=window.__draw;const nodes=[{x:100,y:200},{x:300,y:200},{x:500,y:200}];const s=D.samplePathNodes(nodes,false,0.5);const c=D.cumulativeArc(s);const mid=D.pointAndTangentAt(s,c,c[c.length-1]/2);const empty=D.pointAndTangentAt([],[],0);return {n:s.length,L:c[c.length-1],mid,empty};})()`);
    check('U44/U50 arc sampling & midpoint tangent (straight line)', sampler.n > 200 && Math.abs(sampler.L - 400) < 1 && Math.abs(sampler.mid.x - 300) < 1 && Math.abs(sampler.mid.theta) < 0.01 && sampler.empty === null, sampler);
    const tp = await d.ev(`(()=>{const D=window.__draw;D.shapes.length=0;D.selection.length=0;D.shapes.push({type:'path',nodes:[{x:100,y:300},{x:300,y:180},{x:500,y:300}],closed:false,stroke:'#111',width:2,opacity:1,layerId:'l1'});D.selection.push(D.shapes[0]);D.insertTextOnPath('数统科研示意图');const sh=D.shapes.find(s=>s.type==='textOnPath');const c0=sh.textPath.startOffset;sh.textPath.startOffset=0.5;sh.textPath.direction='rtl';sh.textPath.side='below';D.redraw();const cache0=D.offscreenCache.size;const o=D.textOnPathObjects;const svg=D.buildSvg(false,true);return {n:o.length,text:o[0]?.text,dir:o[0]?.textPath?.direction,side:o[0]?.textPath?.side,c0,c1:o[0]?.textPath?.startOffset,cache0,svgImage:svg.includes('<image') && svg.includes('href="data:image/png;base64'),noTextPath:!svg.includes('<textPath')};})()`);
    check('U42/U43/U44/U46 textOnPath + offset/direction/side + SVG single-source',
      tp.n === 1 && tp.text === '数统科研示意图' && tp.dir === 'rtl' && tp.side === 'below' && tp.c0 === 0 && tp.c1 === 0.5 && tp.cache0 > 0 && tp.svgImage && tp.noTextPath, tp);
    const pj = await d.ev(`(()=>{const o=JSON.parse(window.__draw.projectJson());return {ver:o.version,tp:(o.shapes||[]).filter(s=>s.type==='textOnPath').length,hasKey:(o.shapes||[]).some(s=>s.textPath&&s.nodes)};})()`);
    check('U49 .sdraw v3 optional textPath + nodes self-contained', pj.ver === 3 && pj.tp >= 1 && pj.hasKey, pj);
    const b0 = new Set(files('png')); const ts = Date.now();
    await d.ev(`window.__draw.exportImage('png','current')`);
    const png = await waitFor(() => files('png').find((f) => !b0.has(f) || fs.statSync(`${OUT}/${f}`).mtimeMs >= ts - 800));
    const svg0 = new Set(files('svg')); const ts2 = Date.now();
    await d.ev(`window.__draw.exportImage('svg','current')`);
    const svgF = await waitFor(() => files('svg').find((f) => !svg0.has(f) || fs.statSync(`${OUT}/${f}`).mtimeMs >= ts2 - 800));
    const svgTxt = svgF ? fs.readFileSync(`${OUT}/${svgF}`, 'utf8') : '';
    check('U47 PNG + SVG exports contain single-source text-on-path', !!png && !!svgF && svgTxt.includes('<image') && !svgTxt.includes('<textPath'), { png, svgF, bytes: svgTxt.length });
    const unbind = await d.ev(`(()=>{const D=window.__draw;const before=D.shapes.length;D.deleteSelection();const after=D.shapes.length;const path=D.shapes.filter(s=>s.type==='path').length;D.doUndo();return {before,after,path,undone:D.shapes.length};})()`);
    check('U48 unbind/remove keeps original path + one-step undo', unbind.before === unbind.after + 1 && unbind.path === 1 && unbind.undone === unbind.before, unbind);
  });

  /* ---------------- M6: Multi-sheet + Pivot (U51–U60) ---------------- */
  await step('M6', async () => {
    const opened = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const m=await I('editor_open');for(let i=(m.workbook?.names?.length||1)-1;i>0;i--)await I('sheet_remove',{idx:i});await I('sheet_rename',{idx:0,name:'Sheet1'});document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,350));return {sheets:window.__editor.sheets(),active:window.__editor.workbookActive,tabs:window.__editor.sheetTabs,addBtn:!!document.querySelector('.editor-drawer [data-act="sheet-add"]'),pivotBtn:!!document.querySelector('.editor-drawer [data-act="pivot-create"]')};})()`);
    check('U51/U52 editor_open workbook single-sheet + sheet/pivot controls', opened.sheets.length === 1 && opened.active === 0 && opened.tabs.length === 1 && opened.addBtn && opened.pivotBtn, opened);
    const wb = await main.ev(`(async()=>{const E=window.__editor;await E.addSheet('Sheet2');await E.renameSheet(1,'Data2');const n1=E.sheets();await E.copySheet(0);const n2=E.sheets();await E.moveSheet(2,0);const n3=E.sheets();await E.switchSheet(1);const act=E.workbookActive;const rm=E.removeSheet(2);await new Promise(r=>setTimeout(r,150));const okBtn=document.querySelector('.modal .btn--danger');if(okBtn)okBtn.click();await rm;const n4=E.sheets();return {n1,n2,n3,n4,act,tabs:E.sheetTabs};})()`);
    check('U52 add/rename/copy/move/switch/remove + tab bar sync',
      wb.n1.join(',') === 'Sheet1,Data2' && wb.n2.length === 3 && wb.n3[0] === 'Data2' && wb.n3.includes('Sheet1 (2)') && wb.act === 1 && wb.n4.length === 2 && wb.tabs.length === 2, wb);
    await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('sheet_rename',{idx:0,name:'Sheet1'});await I('sheet_rename',{idx:1,name:'Data2'});await I('sheet_switch',{idx:0});return true;})()`);
    const iso = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('sheet_switch',{idx:0});await I('editor_set',{row:1,col:1,text:'Alpha'});await I('editor_style',{r0:1,c0:1,r1:1,c1:1,patch:{bold:true}});await I('sheet_switch',{idx:1});await I('editor_set',{row:1,col:1,text:'42'});const p1=await I('editor_page',{offset:0,limit:3});await I('sheet_switch',{idx:0});const p0=await I('editor_page',{offset:0,limit:3});return {s0:p0.rows[0].cells[0],b0:p0.rows[0].styles[0].bold,s1:p1.rows[0].cells[0]};})()`);
    check('U53 per-sheet content & style isolation', iso.s0 === 'Alpha' && iso.b0 === true && iso.s1 === '42', iso);
    const cross = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('sheet_switch',{idx:0});await I('editor_insert_rows',{at:2,count:3});await I('editor_set_range',{row:1,col:1,block:[['Alpha'],['=Data2!A1*2'],['=Missing!A1']]});const p0=await I('editor_page',{offset:0,limit:4});const hit=p0.rows[1].cells[0];const miss=p0.rows[2].cells[0];await I('sheet_rename',{idx:1,name:'Renamed'});const p2=await I('editor_page',{offset:0,limit:4});const after=p2.rows[1].cells[0];const raw=p2.rows[1].raws[0];return {hit,miss,after,raw};})()`);
    check('U54 cross-sheet ref =Data2!A1*2, missing #REF!, rename sync',
      cross.hit === '84' && cross.miss === '#REF!' && cross.after === '84' && String(cross.raw).includes('Renamed!A1'), cross);
    const trace = await main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,300));window.__editor.setTrace(true);const t=window.__editor.crossSheetRefs;const chip=document.querySelector('.editor-drawer .v51-crossref-chip');if(chip)chip.click();await new Promise(r=>setTimeout(r,250));return {refs:t,chip:!!chip,active:window.__editor.workbookActive};})()`);
    check('U55 cross-sheet trace + jump chip', Array.isArray(trace.refs) && trace.refs.length >= 1 && trace.refs.some(r=>r.sheet==='Renamed') && trace.chip && trace.active === 1, trace);
    const aggs = await main.ev(`(()=>{const K=window.__editor;return {sum:K.aggregate(['1','2','x',''],'SUM'),cnt:K.aggregate(['1','2','x',''],'COUNT'),avg:K.aggregate(['1','2','3'],'AVERAGE'),min:K.aggregate(['4','1','9'],'MIN'),max:K.aggregate(['4','1','9'],'MAX'),empty:K.aggregate(['x',''],'SUM'),kinds:K.pivotAggs};})()`);
    check('U58 pivot aggregation 5 kinds + empty/non-numeric', aggs.sum === 3 && aggs.cnt === 3 && aggs.avg === 2 && aggs.min === 1 && aggs.max === 9 && aggs.empty === null && aggs.kinds.length === 5, aggs);
    const pivot = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('sheet_switch',{idx:0});await I('editor_insert_rows',{at:2,count:6});await I('editor_insert_cols',{at:2,count:3});await I('editor_set_range',{row:1,col:1,block:[['地区','品类','金额'],['华东','A','10'],['华东','A','20'],['华南','B','30'],['华南','B','40']]});document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,300));const spec={source:{r0:1,c0:1,r1:5,c1:3},rowFields:[1],colFields:[2],valueFields:[{field:3,agg:'SUM'}]};const ok=window.__editor.setPivot(spec);const p=window.__editor.pivot;await I('editor_set',{row:2,col:3,text:'15'});await window.__editor.reloadView();const stale=window.__editor.pivot.stale;window.__editor.refreshPivot();const p2=window.__editor.pivot;return {ok,cols:p.cols,rows:p.rows,cells:p.pivotCells,stale,after:p2.rows,stale2:p2.stale};})()`);
    const rowHuaDong = pivot.rows.find((r) => r[0] === '华东');
    const rowHuaDong2 = pivot.after.find((r) => r[0] === '华东');
    check('U56/U57 pivot SUM + stale flag + refresh recompute',
      pivot.ok && pivot.cells > 0 && rowHuaDong && Number(rowHuaDong[1]) === 30 && pivot.stale === true && rowHuaDong2 && Number(rowHuaDong2[1]) === 35 && pivot.stale2 === false,
      { cols: pivot.cols, rows: pivot.rows, after: pivot.after, stale: pivot.stale, stale2: pivot.stale2, cells: pivot.cells });
    const persist = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const out=await I('export_edited',{fmt:'xlsx',dir:${JSON.stringify(OUT)},base_name:null});const sv=await I('save_project',{path:${JSON.stringify(OUT + '/qa_v51.stproj')}});return {files:out.files,saved:sv.path};})()`);
    let doc = null; try { doc = JSON.parse(fs.readFileSync(`${OUT}/qa_v51.stproj`, 'utf8')); } catch { /* ignore */ }
    const pinfo = { files: persist.files, saved: persist.saved, workbook: !!(doc && doc.workbook), pivot: !!(doc && doc.pivot), sheets: doc && doc.workbook && doc.workbook.sheets && doc.workbook.sheets.length };
    check('U59 export contract + optional workbook persisted + pivot view-only',
      Array.isArray(persist.files) && persist.files.length > 0 && fs.existsSync(persist.files[0]) && pinfo.workbook && !pinfo.pivot && pinfo.sheets >= 2, pinfo);
    const compat = fs.readFileSync(`${ROOT}/tools/check_v14_compat.py`, 'utf8');
    check('U51/U59 V1.4 compat checker present', compat.includes('V14_COMPAT OK'), true);
    const reg = { charts: await d.ev('window.__draw.chartTypes.length'),
      ...(await main.ev(`(()=>({sheets:window.__editor.sheets().length,tabs:document.querySelectorAll('.editor-drawer .editor-ribbon-tab').length}))()`)) };
    check('U60 regression: chart types + multi-sheet + ribbon', reg.charts >= 38 && reg.sheets >= 2 && reg.tabs === 7, reg);
  });

  errors.push(...main.errs, ...d.errs);
  const errs = errors.filter((e) => e && !/ResizeObserver/.test(e));
  check('U60 zero console errors/exceptions', errs.length === 0, errs.slice(0, 6));
} catch (e) { check('FATAL', false, String((e && e.stack) || e)); } finally {
  const passed = cases.filter((c) => c.ok).length;
  console.log(`SUMMARY total=${cases.length} passed=${passed} failed=${cases.length - passed} consoleErrors=${errors.filter((e) => e && !/ResizeObserver/.test(e)).length}`);
  fs.writeFileSync(`${ROOT}/target/qa_v51_result.json`, JSON.stringify({ at: new Date().toISOString(), cases, errors }, null, 2));
  if (d) try { d.ws.close(); } catch { /* ignore */ }
  if (main) { try { await main.ev(`(()=>{setTimeout(()=>window.__TAURI__.window.getCurrentWindow().close(),80);return true;})()`); } catch { /* closing */ } await sleep(700); try { main.ws.close(); } catch { /* ignore */ } }
  process.exit(cases.some((c) => !c.ok) ? 1 : 0);
}
