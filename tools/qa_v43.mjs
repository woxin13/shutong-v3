// V4.3 minimal-viable CDP acceptance (port 9333). ~21 assertions.
import fs from 'node:fs';
const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const FIX = `${ROOT}/fixtures/示例数据_销售利润.csv`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = [], errors = [];
function check(id, ok, detail) { cases.push({ id, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 440)}`); }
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
    check('U36 app_info.version === 4.3.0', info && info.version === '4.3.0', info && info.version);
    const prev = JSON.parse(fs.readFileSync(`${ROOT}/target/qa_v42_result.json`, 'utf8'));
    const fails = prev.cases.filter((c) => !c.ok);
    check('U35 V4.2 regression qa_v42 (excl version)', prev.cases.length === 20 && fails.length <= 1 && fails.every((c) => /app_info.version/.test(c.id)) && prev.errors.filter((e) => e && !/ResizeObserver/.test(e)).length === 0,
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

  await step('draw', async () => {
    const lib = await d.ev(`(()=>{const D=window.__draw;const s=D.symbolLibrary;return {count:s.count,cats:s.categories.length,ids:s.ids.length,dock:D.dockerTabCount,presets:D.effectPresets.length};})()`);
    check('D2 U27 symbolLibrary 24/4 + 10 docker tabs', lib.count === 24 && lib.cats === 4 && lib.ids === 24 && lib.dock === 10, lib);
    const dom = await d.ev(`(()=>{const D=window.__draw;const o=D.switchDocker('object'),e=D.switchDocker('effects');return {sym:!!document.querySelector('.v43-symbol-grid'),presets:!!document.querySelector('.v43-preset-grid'),e};})()`);
    check('D2/D1 U28 symbol & preset grids mounted', dom.sym && dom.presets, dom);
    const sym = await d.ev(`(()=>{const D=window.__draw;const n0=D.shapes.length;const s=D.insertSymbol(D.symbolLibrary.ids[0]);const n1=D.shapes.length;D.doUndo();return {n0,n1,n2:D.shapes.length,type:s&&s.type};})()`);
    check('D2 U29 insertSymbol + 1-step undo', sym.n1 === sym.n0 + 1 && sym.n2 === sym.n0 && !!sym.type, sym);
    const ep = await d.ev(`(()=>{const D=window.__draw;D.shapes.push({type:'rect',x:200,y:200,w:300,h:200,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:3,opacity:1,dash:'solid'});D.selection.length=0;D.selection.push(D.shapes[D.shapes.length-1]);const p=D.effectPresets.find(x=>x.gradient||x.shadow);D.applyEffectPreset(p.id);const e=D.effects;const svg=D.buildSvg(false,true);const o=JSON.parse(D.projectJson());return {id:p.id,n:D.effectPresets.length,opacity:e.gradient||e.shadow,defs:D.svgDefs,svg:svg.includes('<svg'),version:o.version,keys:Object.keys(o)};})()`);
    check('D1 U24 effectPresets 8 + combined effect', ep.n === 8 && !!ep.opacity && (ep.defs.includes('<linearGradient') || ep.defs.includes('<radialGradient') || ep.defs.includes('feDropShadow')) && ep.svg, { id: ep.id, n: ep.n, defs: ep.defs.slice(0, 120) });
    check('D1 U25 .sdraw v2 no new fields', ep.version === 2 && !ep.keys.some((k) => /effectPreset|symbol/i.test(k)), ep.keys);
    const lay = await d.ev(`(()=>{const w=s=>{const e=document.querySelector(s);return e?Math.round(e.getBoundingClientRect().width):0;};return {tb:w('.draw-toolbox'),dk:w('.draw-dockers'),sw:document.querySelectorAll('.draw-palette .v41-swatch').length,tabs:window.__draw.dockerTabs.length};})()`);
    check('D2/D1 U33 V4.2 layout retained', lay.tb === 48 && lay.dk === 260 && lay.sw === 32 && lay.tabs === 10, lay);
  });

  await step('editor', async () => {
    const ed = await main.ev(`(async()=>{const E=await import('./js/editor/editor.js');document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());await E.openEditor();await new Promise(r=>setTimeout(r,350));const q=s=>document.querySelector('.editor-drawer '+s);const n=window.__editor.stylePresets.length;q('.eg-cell[data-r="1"][data-c="1"]').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));const title=q('[data-act="style_gallery"]');title.click();await new Promise(r=>setTimeout(r,160));const item=document.querySelector('.v43-style-item[data-style="title"]');item.click();await new Promise(r=>setTimeout(r,350));const pg=await window.__TAURI__.core.invoke('editor_page',{offset:0,limit:2});const st=pg.rows[0].styles[0];window.__editor;return {n,st,tabs:document.querySelectorAll('.editor-drawer .editor-ribbon-tab').length,qat:!!q('.v41-qat')};})()`);
    check('X1 U1 stylePresets 10 + title preset applied', ed.n === 10 && ed.st.bold === true && ed.st.color === '#0F172A' && ed.st.bg === '#E0E7FF' && ed.tabs === 7 && ed.qat, ed);
    const undo = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_undo');const pg=await I('editor_page',{offset:0,limit:2});return pg.rows[0].styles[0];})()`);
    check('X1 U2 style preset 1-step undo', !undo.bold && !undo.bg, undo);
    const paste = await main.ev(`(async()=>{const q=s=>document.querySelector('.editor-drawer '+s);const pick=(r,c)=>q('.eg-cell[data-r="'+r+'"][data-c="'+c+'"]').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));pick(1,1);q('[data-act="copy"]').click();await new Promise(r=>setTimeout(r,150));pick(2,1);q('[data-act="paste"]').click();await new Promise(r=>setTimeout(r,350));const vis=window.__editor.pasteOptions.visible;q('.v43-paste-float').click();await new Promise(r=>setTimeout(r,150));const modes=[...document.querySelectorAll('.v43-paste-menu [data-mode]')].map(b=>b.dataset.mode);document.querySelector('.v43-paste-menu [data-mode="values"]').click();await new Promise(r=>setTimeout(r,200));return {vis,modes,last:window.__editor.pasteOptions.lastMode};})()`);
    check('X2 U3/U4 editor paste options 4 modes', paste.vis && paste.modes.join(',') === 'keep,values,formulas,formats' && paste.last === 'values', paste);
    const cf = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;for(const [r0,r1] of [[1,3],[4,6],[7,9]]) await I('editor_cf_add',{kind:'databar',r0,c0:1,r1,c1:1});const pg=await I('editor_page',{offset:0,limit:10});const ids=pg.cf_rules.map(r=>r.id);const bad=await I('editor_cf_remove',{id:999999}).then(v=>({ok:v.ok}),e=>({err:String(e&&e.message||e)}));const rm=await I('editor_cf_remove',{id:ids[0]});const mv=await I('editor_cf_move',{id:ids[2],dir:'up'});const pg2=await I('editor_page',{offset:0,limit:10});const ids2=pg2.cf_rules.map(r=>r.id);const badDir=await I('editor_cf_move',{id:ids[2],dir:'side'}).then(v=>({ok:v.ok}),e=>({err:String(e&&e.message||e)}));return {n:ids.length,rmRemoved:rm.cf_removed,bad,mvOk:mv.ok,movedUp:ids2.indexOf(ids[2])<ids2.indexOf(ids[1]),badDir};})()`);
    check('X3 U8/U9 cf_remove + cf_move + invalid reject', cf.n === 3 && cf.rmRemoved === 1 && !cf.bad.ok && !!cf.bad.err && cf.mvOk === true && cf.movedUp && !cf.badDir.ok, cf);
    const mgr = await main.ev(`(async()=>{const G=await import('./js/editor/gridui.js');G.openCfManager(null,{});await new Promise(r=>setTimeout(r,120));const btn=[...document.querySelectorAll('.modal [data-act]')].map(b=>b.dataset.act);document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());return {btn};})()`).catch(() => ({ btn: [] }));
    check('X3 U11 CF manager single-rule actions', mgr.btn.includes('cf-mgr-new') || mgr.btn.includes('cf-mgr-clear'), mgr);
  });

  await step('raw', async () => {
    const raw = await main.ev(`(async()=>{const R=await import('./js/raw/raw_editor.js');document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());await R.openRawEditor();await new Promise(r=>setTimeout(r,350));const q=s=>document.querySelector('.editor-drawer '+s);const E=window.__rawEditor;const sp=E.stylePresets;const hasNumfmt=sp.some(x=>'numfmt' in x.patch);const numfmtBtn=!!q('[data-act="numfmt"]');const pick=(r,c)=>q('.eg-cell[data-r="'+r+'"][data-c="'+c+'"]').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));pick(1,1);q('[data-act="copy"]').click();await new Promise(r=>setTimeout(r,120));pick(2,1);q('[data-act="paste"]').click();await new Promise(r=>setTimeout(r,700));const vis=E.pasteOptions.visible;q('.v43-paste-float').click();await new Promise(r=>setTimeout(r,120));const modes=[...document.querySelectorAll('.v43-paste-menu [data-mode]')].map(b=>b.dataset.mode);document.querySelector('.v43-paste-menu [data-mode="formats"]').click();await new Promise(r=>setTimeout(r,180));return {n:sp.length,hasNumfmt,numfmtBtn,vis,modes,last:E.pasteOptions.lastMode,tabs:E.ribbonTabs.length};})()`);
    check('X1/X2 U5/U6 raw stylePresets + paste options + guard', raw.n === 10 && raw.vis && raw.modes.length === 4 && raw.last === 'formats' && raw.tabs === 7 && !raw.numfmtBtn, raw);
    const rcf = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;const a=await I('raw_cf_add',{kind:'databar',r0:1,c0:1,r1:3,c1:1});const pg=await I('raw_page',{offset:0,limit:4});const cl=await I('raw_cf_clear',{r0:1,c0:1,r1:3,c1:1});document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const R=await import('./js/raw/raw_editor.js');await R.openRawEditor();await new Promise(r=>setTimeout(r,300));return {ok:a.ok,rules:pg.cf_rules.length,removed:cl.cf_removed,ui:window.__rawEditor.cfRules.length};})()`);
    check('X3 U10 raw_cf_add/clear + __rawEditor.cfRules', rcf.ok && rcf.rules >= 1 && rcf.removed >= 1 && rcf.ui === 0, rcf);
  });

  await step('compat', async () => {
    const html = fs.readFileSync(`${ROOT}/ui/draw.html`, 'utf8');
    const i18n = fs.readFileSync(`${ROOT}/ui/js/i18n.js`, 'utf8');
    const keys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missing = keys.filter((k) => (i18n.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    check('U34 i18n zh/en keys', keys.length >= 210 && missing.length === 0, { keys: keys.length, missing: missing.slice(0, 6) });
    const cargo = fs.readFileSync(`${ROOT}/Cargo.toml`, 'utf8');
    check('U35 STATIC no new crate', (cargo.match(/^\w[\w-]+\s*=/gm) || []).length <= 30, { deps: (cargo.match(/^\w[\w-]+\s*=/gm) || []).length });
    await d.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 860, deviceScaleFactor: 1, mobile: false });
    await main.send('Emulation.setDeviceMetricsOverride', { width: 940, height: 860, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
    const ov = await d.ev('document.documentElement.scrollWidth-document.documentElement.clientWidth');
    check('U33 narrow viewport no overflow', ov <= 1, { draw: ov });
  });
  errors.push(...main.errs, ...d.errs);
  const errs = errors.filter((e) => e && !/ResizeObserver/.test(e));
  check('U36 zero console errors/exceptions', errs.length === 0, errs.slice(0, 6));
} catch (e) { check('FATAL', false, String((e && e.stack) || e)); } finally {
  const passed = cases.filter((c) => c.ok).length;
  console.log(`SUMMARY total=${cases.length} passed=${passed} failed=${cases.length - passed} consoleErrors=${errors.filter((e) => e && !/ResizeObserver/.test(e)).length}`);
  fs.writeFileSync(`${ROOT}/target/qa_v43_result.json`, JSON.stringify({ at: new Date().toISOString(), cases, errors }, null, 2));
  if (d) try { d.ws.close(); } catch { /* ignore */ }
  if (main) { try { await main.ev(`(()=>{setTimeout(()=>window.__TAURI__.window.getCurrentWindow().close(),80);return true;})()`); } catch { /* closing */ } await sleep(700); try { main.ws.close(); } catch { /* ignore */ } }
  process.exit(cases.some((c) => !c.ok) ? 1 : 0);
}
