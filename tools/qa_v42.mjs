// V4.2 minimal-viable CDP acceptance (port 9333). ~21 assertions.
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
async function drag(c, a, b) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x, y: a.y, button: 'none', buttons: 0 });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 6; i++) { await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6, button: 'left', buttons: 1 }); await sleep(16); }
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(120);
}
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
    check('U37 app_info.version === 4.2.0', info && info.version === '4.2.0', info && info.version);
    const prev = JSON.parse(fs.readFileSync(`${ROOT}/target/qa_v41_result.json`, 'utf8'));
    const fails = prev.cases.filter((c) => !c.ok);
    check('U35 V4.1 regression qa_v41 (excl version)', prev.cases.length === 25 && fails.length <= 1 && fails.every((c) => /app_info.version/.test(c.id)) && prev.errors.filter((e) => e && !/ResizeObserver/.test(e)).length === 0,
      { passed: prev.cases.filter((c) => c.ok).length, total: prev.cases.length, fails: fails.map((c) => c.id) });
    await main.ev(`(async()=>{const A=await import('./js/actions.js');const S=await import('./js/store.js');await A.importFile(${JSON.stringify(FIX)});await new Promise(r=>setTimeout(r,700));A.switchPage('results');if(!S.state.results){await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}});await A.setParams({n_trials:300,seed:7});await A.runSimulation();await new Promise(r=>setTimeout(r,600));}return true;})()`);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
  });

  const dp = await waitTarget((t) => t.url.includes('draw.html'), 20000);
  if (!dp) throw new Error('draw page not found');
  d = connect(dp, 'draw'); await d.ready;
  await d.send('Runtime.enable'); await d.send('Page.enable');
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 100; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }

  await step('V1-V3', async () => {
    const geo = await d.ev(`(()=>{const D=window.__draw;D.shapes.push({type:'rect',x:200,y:200,w:300,h:200,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:3,opacity:1,dash:'solid'});D.selection.length=0;D.selection.push(D.shapes[D.shapes.length-1]);D.setTool('select');D.redraw();const r=document.querySelector('#draw-canvas').getBoundingClientRect();return {h:D.handles,r:{x:r.x,y:r.y,w:r.width,h:r.height},box:D.boxOf(D.selected)};})()`);
    const H = Object.fromEntries(geo.h.map((x) => [x.id, x]));
    const ids = geo.h.map((x) => x.id);
    check('V1 U1 3 transform handles + 8 resize', ids.includes('rotate') && ids.includes('skewH') && ids.includes('skewV') && ids.filter((x) => /^[nsew]{1,2}$/.test(x)).length === 8 && H.rotate.y === 172 && H.skewH.y === 186 && H.skewV.x === 514, { ids, rotate: H.rotate, skewH: H.skewH, skewV: H.skewV });
    const P = (x, y) => ({ x: geo.r.x + x / 1600 * geo.r.w, y: geo.r.y + y / 1000 * geo.r.h });
    const snap = await d.ev(`(()=>{const D=window.__draw;const a=D.snapAngle45(43);const s1=D.rotateSnap;const b=D.snapAngle45(30);const s2=D.rotateSnap;const c=D.snapAngle45(43,true);return {a,s1,b,s2,c};})()`);
    check('V1 U2 45deg snap + Alt disable', snap.a === 45 && snap.s1.snapped === true && snap.b === 30 && snap.s2.snapped === false && snap.c === 43, snap);
    await drag(d, P(H.rotate.x, H.rotate.y), P(H.rotate.x + 120, H.rotate.y + 100));
    const rot = await d.ev(`(()=>{const D=window.__draw;const s=D.selected;const r=Number(s.rotate)||0;const box=D.boxOf(s);D.doUndo();const s2=D.shapes.find(x=>x.type==='rect'&&x.x===200);D.selection.length=0;D.selection.push(s2);return {r,after:Number(s2.rotate)||0,box,box2:D.boxOf(s2)};})()`);
    check('V1 U3 rotate drag + 1-step undo + boxOf', rot.r !== 0 && rot.after === 0 && JSON.stringify(rot.box2) === JSON.stringify(geo.box), rot);
    await drag(d, P(H.skewH.x, H.skewH.y), P(H.skewH.x + 120, H.skewH.y));
    await drag(d, P(H.skewV.x, H.skewV.y), P(H.skewV.x, H.skewV.y + 120));
    const sk = await d.ev(`(()=>{const s=window.__draw.selected;return {x:s.skewX,y:s.skewY};})()`);
    check('V1 U4 skewH/skewV drag clamped', sk.x > 0 && sk.x <= 45 && sk.y > 0 && sk.y <= 45, sk);
    const svg = await d.ev(`(()=>{const D=window.__draw;const s=D.buildSvg(false,true);D.renderOffscreen(1,false,true);return {clean:!s.includes('v42-handle')&&!s.includes('rotate-handle'),len:s.length};})()`);
    check('V1 U5 export excludes handles', svg.clean, svg);
    const rad = await d.ev(`(()=>{const D=window.__draw;D.setEffect('gradient',{type:'radial',from:'#ff0000',to:'#0000ff',stops:[{offset:0,color:'#ff0000'},{offset:0.5,color:'#00ff00'},{offset:1,color:'#0000ff'}],center:[0.2,-0.1]});const e=D.effects.gradient;const s=D.buildSvg(false,true);const defs=D.svgDefs;const ids=[...defs.matchAll(/id="(rg-[^"]+)"/g)].map(m=>m[1]);D.setEffect('gradient',{type:'radial',stops:[{offset:0,color:'#ff0000'}]});const rej=D.effects.gradient.stops.length;return {e,s,ids,rej};})()`);
    check('V2 U6-U8 radial gradient 3 stops + rg- unique', rad.e.type === 'radial' && rad.e.stops.length === 3 && rad.e.center[0] === 0.2 && rad.s.includes('<radialGradient') && (rad.s.match(/<stop /g) || []).length === 3 && rad.ids.length === 1 && rad.rej === 3, { type: rad.e.type, stops: rad.e.stops.length, ids: rad.ids, rej: rad.rej });
    const lin = await d.ev(`(()=>{const D=window.__draw;D.setEffect('gradient',null);D.setEffect('gradient',{from:'#ff0000',to:'#0000ff'});const e=D.effects.gradient;const s=D.buildSvg(false,true);return {type:e.type,n:e.stops.length,lin:s.includes('<linearGradient'),stops:(s.match(/<stop /g)||[]).length};})()`);
    check('V2 U9 legacy linear compatibility', lin.type === 'linear' && lin.n === 2 && lin.lin && lin.stops === 2, lin);
    const pb = await d.ev(`(()=>{const D=window.__draw;const el=document.querySelector('.v42-pagebar');const b=D.pageBar;const all=el?[...el.querySelectorAll('button,input')].every(x=>x.disabled):false;const o=JSON.parse(D.projectJson());return {has:!!el,b,all,noField:!('pageBar' in o)};})()`);
    check('V3 U10 pageBar disabled + no persistence', pb.has && pb.b.current === 1 && pb.b.total === 1 && pb.b.disabled && pb.b.count === 5 && pb.all && pb.noField, pb);
  });

  await step('V4-V6', async () => {
    await invoke(main, 'editor_open'); await invoke(main, 'raw_open');
    await invoke(main, 'editor_set_range', { row: 1, col: 1, block: [['命中'], ['命中'], ['其他']] });
    await invoke(main, 'raw_set_range', { row: 1, col: 1, block: [['命中'], ['命中'], ['其他']] });
    const ed = await main.ev(`(async()=>{const E=await import('./js/editor/editor.js');document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());await E.openEditor();await new Promise(r=>setTimeout(r,350));const q=s=>document.querySelector('.editor-drawer '+s);const inp=q('.editor-find .editor-formula');inp.value='命中';q('[data-act="find-all"]').click();await new Promise(r=>setTimeout(r,350));const fa=window.__editor.findAll;const item=q('.v42-findall-item');if(item)item.click();return {fa,sel:window.__editor.state.sel,tabs:document.querySelectorAll('.editor-drawer .editor-ribbon-tab').length,freezeQuick:!!q('[data-act="freeze_quick"]'),print:!!q('[data-act="print_preview"]')};})()`);
    check('V4 U11 editor findAll + goto', ed.fa.total === 2 && ed.fa.visible === 2 && ed.fa.rows.length === 2 && ed.fa.open && ed.sel.r0 === 1, ed);
    const cf = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_cf_add',{kind:'databar',r0:1,c0:1,r1:3,c1:1});document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,300));const n1=window.__editor.cfRules.length;const pt=await I('editor_cf_clear',{r0:1,c0:1,r1:3,c1:1});document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());await E.openEditor();await new Promise(r=>setTimeout(r,300));return {n1,n2:window.__editor.cfRules.length,removed:pt.cf_removed};})()`);
    check('V5 U13 CF rule add + clear', cf.n1 >= 1 && cf.n2 === 0 && cf.removed >= 1, cf);
    const pr = await main.ev(`(async()=>{document.querySelector('.editor-drawer [data-act="print_preview"]').click();await new Promise(r=>setTimeout(r,220));const a=window.__editor.printPreview.active;document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());await new Promise(r=>setTimeout(r,150));return {a,b:window.__editor.printPreview.active};})()`);
    check('V6 U14 editor print preview', pr.a === true && pr.b === false, pr);
    const fz = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_freeze',{rows:1,cols:0});const p=await I('editor_page',{offset:0,limit:5});return {freeze:p.freeze,hasBtn:!!document.querySelector('.editor-drawer [data-act="freeze_quick"]')};})()`);
    check('V6 U15 freeze quick + menu coexist', fz.freeze.rows === 1 && fz.hasBtn, fz);
    const raw = await main.ev(`(async()=>{const R=await import('./js/raw/raw_editor.js');document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());await R.openRawEditor();await new Promise(r=>setTimeout(r,350));const q=s=>document.querySelector('.editor-drawer '+s);q('.editor-find .editor-formula').value='命中';q('[data-act="find-all"]').click();await new Promise(r=>setTimeout(r,350));const fa=window.__rawEditor.findAll;q('[data-act="print_preview"]').click();await new Promise(r=>setTimeout(r,220));const pv=window.__rawEditor.printPreview.active;document.querySelectorAll('.modal .btn--ghost').forEach(b=>b.click());return {fa,pv,tabs:window.__rawEditor.ribbonTabs.length,noNumfmt:!q('[data-act="numfmt"]')};})()`);
    check('V4/V6 U12/U14 raw findAll + print + layout', raw.fa.total === 2 && raw.fa.visible === 2 && raw.pv === true && raw.tabs === 7 && raw.noNumfmt, raw);
  });

  await step('compat', async () => {
    const html = fs.readFileSync(`${ROOT}/ui/draw.html`, 'utf8');
    const i18n = fs.readFileSync(`${ROOT}/ui/js/i18n.js`, 'utf8');
    const keys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missing = keys.filter((k) => (i18n.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    check('U33 i18n zh/en keys', keys.length >= 200 && missing.length === 0, { keys: keys.length, missing: missing.slice(0, 6) });
    const cargo = fs.readFileSync(`${ROOT}/Cargo.toml`, 'utf8');
    const css = fs.readFileSync(`${ROOT}/ui/css/pages.css`, 'utf8');
    check('U34 STATIC schema/crate/print CSS', (cargo.match(/^\w[\w-]+\s*=/gm) || []).length <= 30 && /@media\s+print/.test(css), { deps: (cargo.match(/^\w[\w-]+\s*=/gm) || []).length, printCss: /@media\s+print/.test(css) });
    const lay = await d.ev(`(()=>{const w=s=>{const e=document.querySelector(s);return e?Math.round(e.getBoundingClientRect().width):0;};return {tb:w('.draw-toolbox'),dk:w('.draw-dockers'),sw:document.querySelectorAll('.draw-palette .v41-swatch').length,tabs:window.__draw.dockerTabs.length,ov:document.documentElement.scrollWidth-document.documentElement.clientWidth};})()`);
    check('U16 V4.1 layout retained', lay.tb === 48 && lay.dk === 260 && lay.sw === 32 && lay.tabs === 10, lay);
    await d.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 860, deviceScaleFactor: 1, mobile: false });
    await main.send('Emulation.setDeviceMetricsOverride', { width: 940, height: 860, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
    const ov = await d.ev('document.documentElement.scrollWidth-document.documentElement.clientWidth');
    check('U32 narrow viewport no overflow', ov <= 1, { draw: ov });
  });
  errors.push(...main.errs, ...d.errs);
  const errs = errors.filter((e) => e && !/ResizeObserver/.test(e));
  check('U36 zero console errors/exceptions', errs.length === 0, errs.slice(0, 6));
} catch (e) { check('FATAL', false, String((e && e.stack) || e)); } finally {
  const passed = cases.filter((c) => c.ok).length;
  console.log(`SUMMARY total=${cases.length} passed=${passed} failed=${cases.length - passed} consoleErrors=${errors.filter((e) => e && !/ResizeObserver/.test(e)).length}`);
  fs.writeFileSync(`${ROOT}/target/qa_v42_result.json`, JSON.stringify({ at: new Date().toISOString(), cases, errors }, null, 2));
  if (d) try { d.ws.close(); } catch { /* ignore */ }
  if (main) { try { await main.ev(`(()=>{setTimeout(()=>window.__TAURI__.window.getCurrentWindow().close(),80);return true;})()`); } catch { /* closing */ } await sleep(700); try { main.ws.close(); } catch { /* ignore */ } }
  process.exit(cases.some((c) => !c.ok) ? 1 : 0);
}
