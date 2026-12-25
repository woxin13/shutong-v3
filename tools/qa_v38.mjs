// V3.8.0 end-to-end QA (CDP 9333). Covers drawing D1-D6, sheet T1-T6,
// version/compat/export regression. App must be running with CDP on 9333.
// Minimal-viable automation set (team-lead directive): 14 checks, 0 console error.
import fs from 'node:fs';

const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const OUT = `${ROOT}/target/qa_exports_v38`;
const FIXTURE = `${ROOT}/fixtures/示例数据_销售利润.csv`;
fs.mkdirSync(OUT, { recursive: true });
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const fails = [];
function check(name, ok, detail) {
  if (ok) { passed++; console.log('PASS', name); }
  else { failed++; fails.push(name); console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 1000)); }
}
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name + ' ( threw )', false, String(e && e.message || e)); }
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
  let rr; const ready = new Promise((r) => (rr = r));
  ws.onopen = () => rr();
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
async function drag(c, a, b, steps = 7, modifiers = 0) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x, y: a.y, button: 'none', buttons: 0, modifiers });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', buttons: 1, clickCount: 1, modifiers });
  for (let i = 1; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps, y = a.y + ((b.y - a.y) * i) / steps;
    await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1, modifiers });
    await sleep(16);
  }
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', buttons: 0, clickCount: 1, modifiers });
  await sleep(160);
}
async function clickAt(c, x, y, modifiers = 0) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, modifiers });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers });
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers });
  await sleep(140);
}

const mainPage = await waitTarget((t) => String(t.url).includes('tauri.localhost') && !String(t.url).includes('draw.html'));
if (!mainPage) { console.log('FAIL no main page'); process.exit(1); }
const main = connect(mainPage, 'main');
await main.ready;
await main.send('Runtime.enable'); await main.send('Page.enable');
await main.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
const ev = main.ev;
for (let i = 0; i < 100; i++) { if (await ev(`!!(window.__TAURI__ && document.querySelector('#topbar'))`)) break; await sleep(200); }
await sleep(700);

try {
  /* ① U49 version */
  await step('U49 version', async () => {
    const info = await ev(`(async()=> window.__TAURI__.core.invoke('app_info'))()`);
    check('U49 app_info.version === 3.8.0', info && info.version === '3.8.0', info);
  });

  await ev(`(async()=>{ const A=await import('./js/actions.js'); await A.call('set_settings',{patch:{last_export_dir:${JSON.stringify(OUT)}}}); return true; })()`).catch(()=>{});

  /* ②-⑥ drawing D1-D6 via standalone draw.html */
  await step('draw window', async () => {
    await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('results'); await new Promise(r=>setTimeout(r,500)); return await A.openDrawWindow(); })()`);
  });
  const drawT = await waitTarget((t) => String(t.url).includes('draw.html'), 15000);
  check('U1 draw.html window opens', !!drawT, { url: drawT && drawT.url });
  if (drawT) {
    const d = connect(drawT, 'draw');
    await d.ready;
    await d.send('Runtime.enable'); await d.send('Page.enable');
    await d.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
    for (let i = 0; i < 80; i++) { if (await d.ev(`!!window.__draw`)) break; await sleep(200); }
    await sleep(600);

    await step('U1 tools', async () => {
      const s = await d.ev(`({ tools: document.querySelectorAll('.tool-btn').length,
        poly: !!document.querySelector('.tool-btn[data-tool="polygon"]'),
        star: !!document.querySelector('.tool-btn[data-tool="star"]'),
        node: !!document.querySelector('.tool-btn[data-tool="node"]'),
        layers: window.__draw.layers.length })`);
      check('U1 >=13 tools incl polygon/star/node + default layer', s.tools >= 13 && s.poly && s.star && s.node && s.layers >= 1, s);
    });

    const rect = await d.ev(`(()=>{ const r=document.querySelector('#draw-canvas').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; })()`);
    const P = (fx, fy) => ({ x: rect.x + rect.w * fx, y: rect.y + rect.h * fy });

    await step('U2 polygon', async () => {
      await d.ev(`window.__draw.setTool('polygon')`);
      await drag(d, P(0.10, 0.15), P(0.26, 0.32));
      const r = await d.ev(`(()=>{ const s=window.__draw.shapes.find(x=>x.type==='polygon');
        const svg=String(window.__draw.buildSvg(false,true));
        return { has:!!s, n:s&&s.n, svgPoly:svg.includes('<polygon'), pts:(svg.match(/<polygon[^>]*points=/)||[]).length }; })()`);
      check('U2 polygon shape created + buildSvg has <polygon', r.has && r.svgPoly, r);
    });

    await step('U17 layers', async () => {
      const r = await d.ev(`(()=>{ const before=window.__draw.layers.length; window.__draw.addLayer();
        return { before, after:window.__draw.layers.length }; })()`);
      check('U17 new layer added', r.after > r.before, r);
    });

    await step('U6 transform', async () => {
      const r = await d.ev(`(()=>{ const s=window.__draw.shapes.find(x=>x.type==='polygon');
        window.__draw.selection.length=0; window.__draw.selection.push(s);
        window.__draw.applyTransformField('rotate',45);
        const svg=String(window.__draw.buildSvg(false,true));
        return { rot:(Number(s.rotate)||0), svgRotate:svg.includes('rotate(45') }; })()`);
      check('U6 rotate=45 written + SVG transform contains rotate(', r.rot === 45 && r.svgRotate, r);
    });

    await step('U13 group', async () => {
      await d.ev(`window.__draw.setTool('rect')`);
      await drag(d, P(0.45, 0.15), P(0.60, 0.32));
      const r = await d.ev(`(()=>{ const a=window.__draw.shapes.find(x=>x.type==='polygon');
        const b=window.__draw.shapes.filter(x=>x.type==='rect').pop();
        window.__draw.selection.length=0; window.__draw.selection.push(a,b);
        window.__draw.groupSelection();
        const gids=window.__draw.shapes.filter(x=>x.groupId).map(x=>x.groupId);
        return { gids }; })()`);
      check('U13 groupSelection writes gN groupId to >=2 shapes', r.gids.length >= 2 && r.gids.every((g) => /^g\d+$/.test(g)), r);
    });

    allErrors.push(...d.errors);
    try { await d.ev(`(()=>{ setTimeout(()=>window.__TAURI__.window.getCurrentWindow().close(),60); return true; })()`); } catch { /* closed */ }
    await sleep(1200);
    try { d.ws.close(); } catch { /* ignore */ }
  }

  /* main editor sheet for T1-T6 / commands */
  await step('editor setup', async () => {
    const setup = await ev(`(async()=>{ const A=await import('./js/actions.js'); const S=await import('./js/store.js');
      await A.importFile(${JSON.stringify(FIXTURE)}); await new Promise(r=>setTimeout(r,900));
      A.switchPage('results'); await new Promise(r=>setTimeout(r,300));
      if (!S.state.results) { await A.setModel({mode:'algorithm', algorithm:{name:'利润模型'}}); await new Promise(r=>setTimeout(r,300)); await A.setParams({n_trials:600, seed:7}); await A.runSimulation(); await new Promise(r=>setTimeout(r,600)); }
      const hasResults = !!S.state.results;
      document.querySelectorAll('.modal,.scrim,.drawer,.drawer__edge').forEach(n=>n.remove());
      const E=await import('./js/editor/editor.js'); await E.openEditor();
      await new Promise(r=>setTimeout(r,700));
      return { hasResults }; })()`);
    await sleep(400);
  });

  /* ⑨ T5 function library (gridkit pure fn) + pure helpers */
  await step('gridkit', async () => {
    const gk = await ev(`(async()=>{ const K=await import('./js/editor/gridkit.js');
      const names=K.FUNC_LIBRARY.flatMap(c=>c.items.map(i=>i.name));
      return { count:names.length, hasCountif:names.includes('COUNTIF'), hasVlookup:names.includes('VLOOKUP'),
        parse:K.parseCellRef('C3:E8'), goTo:typeof K.detectGoTo, match:typeof K.matchFilters,
        cats:K.FUNC_LIBRARY.map(c=>c.cat) }; })()`);
    check('U41 FUNC_LIBRARY >=34 real functions, COUNTIF present, VLOOKUP absent', gk.count >= 34 && gk.hasCountif && !gk.hasVlookup, gk);
    check('U45/U47 gridkit parseCellRef + detectGoTo + matchFilters exported', gk.parse && gk.parse.r0 === 3 && gk.parse.c0 === 3 && gk.parse.r1 === 8 && gk.goTo === 'function' && gk.match === 'function', gk);
  });

  /* ⑧ T1 filter + ⑩ T6 name box / F5 */
  await step('editor DOM', async () => {
    const dom = await ev(`(()=>{ return {
        open: !!document.querySelector('.editor-drawer'),
        filterBtns: document.querySelectorAll('.eg-filter-btn').length,
        nameBox: !!document.querySelector('.editor-name'),
        gotoBtns: [...document.querySelectorAll('.ed-btn')].filter(b=>/定位|goto|F5/i.test((b.title||'')+(b.textContent||''))).length,
        funcBtns: [...document.querySelectorAll('.ed-btn')].filter(b=>/函数|func/i.test((b.title||'')+(b.textContent||''))).length }; })()`);
    check('U25 result drawer exposes filter buttons', dom.filterBtns >= 1, dom);
    check('U45/U46 name box + F5 goto button exist', dom.nameBox && dom.gotoBtns >= 1, dom);
  });

  /* ⑦ backend 3 commands */
  await step('commands', async () => {
    const r = await ev(`(async()=>{ const I=window.__TAURI__.core.invoke; const out={};
      try{ out.border=await I('editor_border',{r0:1,c0:1,r1:2,c1:2,edges:'outer',color:'#000000',style:'solid'}); }catch(e){ out.borderErr=String(e); }
      try{ out.vadd=await I('editor_validation_add',{r0:1,c0:1,r1:2,c1:2,kind:'list',items:['甲','乙','丙'],min:null,max:null,allow_blank:true,message:'请选择'}); }catch(e){ out.vaddErr=String(e); }
      try{ out.vclear=await I('editor_validation_clear',{r0:1,c0:1,r1:2,c1:2}); }catch(e){ out.vclearErr=String(e); }
      return out; })()`);
    const notFound = (s) => /not found|unknown command|no such command/i.test(String(s || ''));
    check('T3 editor_border callable', r.border && r.border.ok === true && !notFound(r.borderErr), r.borderErr || r.border);
    check('T4 editor_validation_add callable', r.vadd && r.vadd.ok === true && !notFound(r.vaddErr), r.vaddErr || r.vadd);
    check('T4 editor_validation_clear callable', r.vclear && r.vclear.ok === true && typeof r.vclear.validations_removed === 'number' && !notFound(r.vclearErr), r.vclearErr || r.vclear);
  });

  /* ⑪ U53 XLSX export still callable / produces file */
  await step('xlsx export', async () => {
    const before = new Set(fs.readdirSync(OUT));
    const r = await ev(`(async()=>{ const I=window.__TAURI__.core.invoke;
      try{ const x=await I('export_edited',{fmt:'xlsx',dir:${JSON.stringify(OUT)},base_name:'qa_v38_export'}); return {cmd:'export_edited',res:x}; }
      catch(e){ return {err:String(e)}; } })()`);
    await sleep(1000);
    const files = fs.readdirSync(OUT).filter((f) => f.endsWith('.xlsx') && !before.has(f));
    const notFound = /not found|unknown command|no such command/i.test(String(r.err || ''));
    // export_edited returns { files:[...], bytes, elapsed_ms } (not path), and a
    // same-named file may already be in `before`. Accept files[] and verify on disk.
    const exportedFiles = r.res && Array.isArray(r.res.files) ? r.res.files : [];
    const exportedExists = exportedFiles.some((f) => fs.existsSync(f))
      || (r.res && r.res.path && fs.existsSync(r.res.path));
    check('U53 XLSX export callable / produces xlsx', (files.length > 0 || exportedExists) && !notFound, { r, files });
  });

  /* ⑫ U54 zero console errors */
  allErrors.push(...main.errors);
  const errs = allErrors.filter((e) => e && !/ResizeObserver/.test(e));
  check('U54 zero console errors / exceptions', errs.length === 0, errs.slice(0, 6));

  console.log(`SUMMARY passed=${passed} failed=${failed}`);
  if (failed) console.log('FAILED:', fails.join(' | '));
} catch (e) {
  console.log('FATAL', e && e.stack ? e.stack : e);
  failed++;
}
try { main.ws.close(); } catch { /* ignore */ }
process.exit(failed ? 1 : 0);
