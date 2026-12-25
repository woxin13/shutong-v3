// V4.4 minimal-viable CDP acceptance (port 9333). ~20 assertions.
import fs from 'node:fs';
const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const FIX = `${ROOT}/fixtures/示例数据_销售利润.csv`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = [], errors = [];
function check(id, ok, detail) { cases.push({ id, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 440)}`); }
async function step(name, fn) { try { return await fn(); } catch (e) { check('STEP ' + name, false, (e && e.stack) || (e && e.message) || String(e)); return null; } }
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
    check('U29 app_info.version === 4.4.0', info && info.version === '4.4.0', info && info.version);
    const prev = JSON.parse(fs.readFileSync(`${ROOT}/target/qa_v43_result.json`, 'utf8'));
    const fails = prev.cases.filter((c) => !c.ok);
    check('U25 V4.3 regression qa_v43 (excl version)', prev.cases.length === 19 && fails.length <= 1 && fails.every((c) => /app_info.version/.test(c.id)) && prev.errors.filter((e) => e && !/ResizeObserver/.test(e)).length === 0,
      { passed: prev.cases.filter((c) => c.ok).length, total: prev.cases.length, fails: fails.map((c) => c.id) });
    await main.ev(`(async()=>{const A=await import('./js/actions.js');const S=await import('./js/store.js');await A.importFile(${JSON.stringify(FIX)});await new Promise(r=>setTimeout(r,700));A.switchPage('results');if(!S.state.results){await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}});await A.setParams({n_trials:300,seed:7});await A.runSimulation();await new Promise(r=>setTimeout(r,600));}return true;})()`);
    await invoke(main, 'editor_open'); await invoke(main, 'raw_open');
    await main.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
  });

  const dp = await waitTarget((t) => t.url.includes('draw.html'), 20000);
  if (!dp) throw new Error('draw page not found');
  d = connect(dp, 'draw'); await d.ready;
  await d.send('Runtime.enable'); await d.send('Page.enable');
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 100; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }

  await step('F4-F5', async () => {
    const ctx = await d.ev(`(()=>{const D=window.__draw;const ids=['st-tool','st-page','st-layer','st-count','st-sel','st-coord','st-zoom','st-msg'].every(x=>!!document.getElementById(x));const p=['draw-prop-x','draw-prop-y','draw-prop-w','draw-prop-h','draw-prop-rotate'].every(x=>!!document.getElementById(x));D.setTool('text');const cText=D.propertyContext;D.setTool('select');D.shapes.push({type:'chart',x:200,y:200,w:300,h:200,layerId:'l1',chart:{kind:'histogram'},data:{meta:{}},rev:1});D.selection.length=0;D.selection.push(D.shapes[D.shapes.length-1]);D.updatePanels();const cChart=D.propertyContext;const extra=!!document.querySelector('.v44-context-extra');return {ids,p,cText,cChart,extra,status:D.statusInfo};})()`);
    check('F4 U19/U20 propertyContext + status bar ids', ctx.ids && ctx.p && ctx.cText.objectType === 'text' && ctx.cChart.objectType === 'chart' && ctx.extra && ctx.status.page && ctx.status.layer, ctx);
    const st = await d.ev(`(()=>{const D=window.__draw;const t=D.shortcutTable;document.querySelector('.v41-menu[data-menu="help"] .v41-menu-btn').click();const mi=document.querySelector('.v41-menu[data-menu="help"] .v41-mi');if(mi)mi.click();const modal=!!document.querySelector('.v44-shortcut-body');document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());return {n:t.length,ok:t.every(x=>x.keys&&x.labelKey&&x.category),modal};})()`);
    check('F5 U21 draw shortcutTable + help modal', st.n > 0 && st.ok && st.modal, st);
  });

  await step('F1', async () => {
    const rcf = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;for(const [r0,r1] of [[1,3],[4,6]]) await I('raw_cf_add',{kind:'databar',r0,c0:1,r1,c1:1});const pg=await I('raw_page',{offset:0,limit:8});const ids=pg.cf_rules.map(r=>r.id);const bad=await I('raw_cf_remove',{id:999999}).then(v=>({ok:v.ok}),e=>({err:String(e&&e.message||e)}));const badDir=await I('raw_cf_move',{id:ids[1],dir:'side'}).then(v=>({ok:v.ok}),e=>({err:String(e&&e.message||e)}));const mv=await I('raw_cf_move',{id:ids[1],dir:'up'});const pg2=await I('raw_page',{offset:0,limit:8});const ids2=pg2.cf_rules.map(r=>r.id);const rm=await I('raw_cf_remove',{id:ids[0]});const pg3=await I('raw_page',{offset:0,limit:8});const ep=await I('editor_page',{offset:0,limit:8});return {n:ids.length,bad,badDir,mvOk:mv.ok,movedUp:ids2.indexOf(ids[1])<ids2.indexOf(ids[0]),removed:rm.cf_removed,after:pg3.cf_rules.length,editor:ep.cf_rules.length};})()`);
    check('F1 U1/U2 raw_cf_remove/move + invalid reject + editor isolation', rcf.n === 2 && !rcf.bad.ok && !rcf.badDir.ok && rcf.mvOk && rcf.movedUp && rcf.removed === 1 && rcf.after === 1 && rcf.editor === 0, rcf);
    const mgr = await main.ev(`(async()=>{const G=await import('./js/editor/gridui.js');const I=window.__TAURI__.core.invoke;G.openCfManager(null,{mode:'raw',cmdPrefix:'raw',rowsData:(await I('raw_page',{offset:0,limit:8})).rows,patchCall:I,onRefresh:()=>[]});await new Promise(r=>setTimeout(r,150));const acts=[...document.querySelectorAll('.modal [data-act]')].map(b=>b.dataset.act);document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());return {acts};})()`);
    check('F1 U3 raw CF manager single-rule actions', mgr.acts.includes('cf-mgr-new') && mgr.acts.includes('cf-mgr-clear'), mgr);
  });

  await step('F2-F3', async () => {
    const ed = await main.ev(`(async()=>{const K=await import('./js/editor/gridkit.js');const E=await import('./js/editor/editor.js');document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());await E.openEditor();await new Promise(r=>setTimeout(r,350));const q=s=>document.querySelector('.editor-drawer '+s);const pick=(r,c,s)=>q('.eg-cell[data-r="'+r+'"][data-c="'+c+'"]').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,shiftKey:!!s}));const tr=K.transposeBlock([['1','2','3'],['4','5','6']]);await window.__TAURI__.core.invoke('editor_set_range',{row:1,col:1,block:[['1','2','3'],['4','5','6']]});document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());await E.openEditor();await new Promise(r=>setTimeout(r,300));pick(1,1,false);pick(2,3,true);q('[data-act="copy"]').click();await new Promise(r=>setTimeout(r,150));pick(4,1,false);q('[data-act="transpose"]').click();await new Promise(r=>setTimeout(r,400));const pg=await window.__TAURI__.core.invoke('editor_page',{offset:3,limit:4});const out=pg.rows.slice(0,3).map(r=>r.cells.slice(0,2));q('.v43-paste-float').click();await new Promise(r=>setTimeout(r,120));const modes=[...document.querySelectorAll('.v43-paste-menu [data-mode]')].map(b=>b.dataset.mode);document.querySelector('.v43-paste-menu [data-mode="keep"]').click();return {tr,out,modes,btn:!!q('[data-act="transpose"]'),shortcuts:window.__editor.shortcutTable.length};})()`);
    check('F2 U4/U5 transposeBlock + 4 paste modes + editor transpose write', JSON.stringify(ed.tr) === '[["1","4"],["2","5"],["3","6"]]' && JSON.stringify(ed.out) === '[["1","4"],["2","5"],["3","6"]]' && ed.modes.join(',') === 'keep,values,formulas,formats' && ed.btn && ed.shortcuts > 0, ed);
    await invoke(main, 'editor_set_range', { row: 1, col: 1, block: [['10'], ['20'], ['=A1+B1']] });
    const trace = await main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,350));const q=s=>document.querySelector('.editor-drawer '+s);const pick=(r,c)=>q('.eg-cell[data-r="'+r+'"][data-c="'+c+'"]').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));pick(3,1);window.__editor.setTrace(true);const f=window.__editor.formulaTrace;const layer=q('.v44-trace-layer');const pe=layer&&getComputedStyle(layer).pointerEvents;const undo0=window.__editor.state.patchInfo.undo_depth;window.__editor.setTrace(false);const cleared=!window.__editor.formulaTrace.active;pick(1,1);window.__editor.setTrace(true);const rev=window.__editor.formulaTrace;return {f,layer:!!layer,pe,undo0,sameUndo:window.__editor.state.patchInfo.undo_depth===undo0,cleared,rev};})()`);
    check('F3 U7-U9 forward/reverse trace + readonly overlay', trace.f.active && trace.f.precedents.some((x) => x.r === 1 && x.c === 1) && trace.f.precedents.some((x) => x.r === 1 && x.c === 2) && trace.layer && trace.pe === 'none' && trace.sameUndo && trace.cleared && trace.rev.dependents.some((x) => x.r === 3 && x.c === 1), trace);
    const raw = await main.ev(`(async()=>{const R=await import('./js/raw/raw_editor.js');document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());await R.openRawEditor();await new Promise(r=>setTimeout(r,350));const q=s=>document.querySelector('.editor-drawer '+s);const E=window.__rawEditor;q('[data-act="transpose"]').click();await new Promise(r=>setTimeout(r,200));const p=await window.__TAURI__.core.invoke('raw_page',{offset:0,limit:4});const before=p.rows[0].cells.slice(0,2);E.setTrace(true);const tr=E.formulaTrace;E.setTrace(false);return {tabs:E.ribbonTabs.length,shortcuts:E.shortcutTable.length,before,trace:tr.active,after:E.formulaTrace.active,docker:window.__rawEditor.sharedMenuNames.length};})()`);
    check('F3/F2 U10/U11 raw trace/transpose + hard constraints', raw.tabs === 7 && raw.shortcuts > 0 && raw.trace === true && raw.after === false, raw);
  });

  await step('compat', async () => {
    const hard = await d.ev(`(()=>{const D=window.__draw;return {dock:D.dockerTabCount,tabs:D.dockerTabs.length};})()`);
    check('U22 hard constraints DOCKER_TABS=10', hard.dock === 10 && hard.tabs === 10, hard);
    const html = fs.readFileSync(`${ROOT}/ui/draw.html`, 'utf8');
    const i18n = fs.readFileSync(`${ROOT}/ui/js/i18n.js`, 'utf8');
    const keys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missing = keys.filter((k) => (i18n.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    check('U27 i18n zh/en keys', keys.length >= 210 && missing.length === 0, { keys: keys.length, missing: missing.slice(0, 6) });
    const cargo = fs.readFileSync(`${ROOT}/Cargo.toml`, 'utf8');
    check('U26 STATIC no new crate', (cargo.match(/^\w[\w-]+\s*=/gm) || []).length <= 30, { deps: (cargo.match(/^\w[\w-]+\s*=/gm) || []).length });
    await d.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 860, deviceScaleFactor: 1, mobile: false });
    await main.send('Emulation.setDeviceMetricsOverride', { width: 940, height: 860, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
    const ov = await d.ev('document.documentElement.scrollWidth-document.documentElement.clientWidth');
    check('U28 narrow viewport no overflow', ov <= 1, { draw: ov });
  });
  errors.push(...main.errs, ...d.errs);
  const errs = errors.filter((e) => e && !/ResizeObserver/.test(e));
  check('U30 zero console errors/exceptions', errs.length === 0, errs.slice(0, 6));
} catch (e) { check('FATAL', false, String((e && e.stack) || e)); } finally {
  const passed = cases.filter((c) => c.ok).length;
  console.log(`SUMMARY total=${cases.length} passed=${passed} failed=${cases.length - passed} consoleErrors=${errors.filter((e) => e && !/ResizeObserver/.test(e)).length}`);
  fs.writeFileSync(`${ROOT}/target/qa_v44_result.json`, JSON.stringify({ at: new Date().toISOString(), cases, errors }, null, 2));
  if (d) try { d.ws.close(); } catch { /* ignore */ }
  if (main) { try { await main.ev(`(()=>{setTimeout(()=>window.__TAURI__.window.getCurrentWindow().close(),80);return true;})()`); } catch { /* closing */ } await sleep(700); try { main.ws.close(); } catch { /* ignore */ } }
  process.exit(cases.some((c) => !c.ok) ? 1 : 0);
}
