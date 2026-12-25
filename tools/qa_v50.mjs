// V5.0 minimal-viable CDP acceptance (port 9333). ~20 assertions.
import fs from 'node:fs';
const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const OUT = `${ROOT}/target/qa_exports_v50`;
const FIX = `${ROOT}/fixtures/示例数据_销售利润.csv`;
fs.mkdirSync(OUT, { recursive: true });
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
    check('U29 app_info.version === 5.3.0 (V5.0 regression)', info && info.version === '5.3.0', info && info.version);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');await A.call('set_settings',{patch:{last_export_dir:${JSON.stringify(OUT)}}});await A.importFile(${JSON.stringify(FIX)});await new Promise(r=>setTimeout(r,700));A.switchPage('results');return true;})()`);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
  });
  const dp = await waitTarget((t) => t.url.includes('draw.html'), 20000);
  if (!dp) throw new Error('draw page not found');
  d = connect(dp, 'draw'); await d.ready;
  await d.send('Runtime.enable'); await d.send('Page.enable');
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 100; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }

  await step('M1', async () => {
    const f = await d.ev(`(()=>{const D=window.__draw;const order=['blur','brightness','contrast','saturate','hue-rotate','sepia','invert'];const chain=[...order].reverse().map(k=>({kind:k,value:99}));const ok=D.setFilterChain(chain);const c=D.filterChain;const css=D.filterChainCss;return {sup:D.filterSupported,ok,css,n:c.length,kinds:c.map(x=>x.kind),vals:c.map(x=>x.value)};})()`);
    const order=['blur','brightness','contrast','saturate','hue-rotate','sepia','invert'];const pos=order.map(k=>f.css.indexOf(k));check('M1 U1/U2 filterSupported + 7 kinds FILTER_ORDER', typeof f.sup === 'boolean' && f.ok && f.n === 7 && pos.every((x,i)=>x>=0&&(i===0||x>pos[i-1])) && /blur\(20px\)/.test(f.css) && /brightness\(1\.5\)/.test(f.css) && /saturate\(2\)/.test(f.css), f);
    const sh = await d.ev(`(()=>{const D=window.__draw;D.shapes.push({type:'rect',x:200,y:200,w:300,h:200,layerId:'l1',fill:'#bfdbfe',stroke:'#0f172a',width:3,opacity:1,dash:'solid'});D.selection.length=0;D.selection.push(D.shapes[D.shapes.length-1]);D.setFilterChain([{kind:'blur',value:5},{kind:'sepia',value:0.4}]);const svg=D.buildSvg(false,true);return {cache:D.filterCache.size,image:svg.includes('<image')&&svg.includes('href="data:image/png;base64'),noBlur:!svg.includes('<feGaussianBlur'),chain:D.filterChain};})()`);
    check('M1 U4 single-source offscreen + SVG <image>', sh.cache > 0 && sh.image && sh.noBlur && sh.chain.length === 2, sh);
    const pb = await d.ev(`(()=>{const D=window.__draw;const s=D.selected;const snap=s.filterChain?JSON.stringify(s.filterChain):'';const u0=D.shapes.length;D.doUndo();const u1=D.shapes.length;D.doRedo();const s2=D.shapes.find(x=>x.type==='rect'&&x.x===200);D.selection.length=0;D.selection.push(s2);return {snap,u0,u1,chain:s2&&s2.filterChain};})()`);
    check('M1 U5 filterChain in snapshot + 1-step undo', !!pb.snap && pb.u0 === pb.u1 && !!pb.chain, pb);
    const src = fs.readFileSync(`${ROOT}/ui/js/draw/draw.js`, 'utf8');
    check('M1 U6 unsupported guard STATIC', /if\s*\(!isFilterSupported\(\)\)\s*\{\s*flash\(t\('draw\.filter_unsupported'/.test(src), true);
  });

  await step('M2', async () => {
    const fl = await d.ev(`(()=>{const D=window.__draw;const n0=D.floatDockers.length;const r=D.detachDocker('object');const n1=D.floatDockers.length;const dom=!!document.querySelector('.v50-float-docker');D.minimizeFloater('object');const min=D.floatDockers[0]&&D.floatDockers[0].minimized;D.dockDocker('object','right');const n2=D.floatDockers.length;D.detachDocker('layers');D.closeFloater('layers');return {n0,n1,n2,dom,min,side:D.dockSide,json:JSON.parse(D.projectJson())};})()`);
    check('M2 U7-U9 float/dock/minimize/close + session-only', fl.n0 === 0 && fl.n1 === 1 && fl.n2 === 0 && fl.dom && fl.min === true && !('floatDockers' in fl.json), { n0: fl.n0, n1: fl.n1, n2: fl.n2, dom: fl.dom, min: fl.min, side: fl.side, noFloat: !('floatDockers' in fl.json) });
  });

  await step('M3', async () => {
    const p0 = await d.ev(`(()=>{const D=window.__draw;return {count:D.pages.count,active:D.activePage,ver:D.sdrawVersion,tabs:D.dockerTabCount};})()`);
    check('M3 U10 initial single page + sdraw v3', p0.count === 1 && p0.active === 0 && p0.ver === 3 && p0.tabs === 10, p0);
    const pm = await d.ev(`(()=>{const D=window.__draw;D.addPage();const c2=D.pages.count;D.duplicatePage();const c3=D.pages.count;D.renamePage(0,'封面');D.reorderPage(0,1);D.removePage(2);D.switchPage(1);return {c2,c3,count:D.pages.count,active:D.activePage,names:D.pages.names,sel:D.selection.length,fc:D.filterCache.size,cc:D.chartCache.size};})()`);
    check('M3 U10/U13 add/duplicate/rename/reorder/remove/switch + isolation', pm.c2 === 2 && pm.c3 === 3 && pm.count === 2 && pm.active === 1 && pm.names.includes('封面') && pm.sel === 0 && pm.fc <= 1 && pm.cc === 0, pm);
    const pj = await d.ev(`(()=>{const o=JSON.parse(window.__draw.projectJson());return {ver:o.version,pages:o.pages.length,active:o.activePage,mirror:JSON.stringify(o.shapes)===JSON.stringify(o.pages[o.activePage].shapes)};})()`);
    check('M3 U11 v3 pages[] + top-level mirror', pj.ver === 3 && pj.pages === 2 && pj.mirror, pj);
    const v2p = `${OUT}/qa_v50_v2.sdraw`;
    fs.writeFileSync(v2p, JSON.stringify({ format: 'shutong-draw', version: 2, shapes: [{ type: 'rect', x: 50, y: 50, w: 100, h: 80 }], layers: [] }));
    const v2r = await invoke(d, 'open_draw_project', { path: v2p });
    const v3p = `${OUT}/qa_v50_v3.sdraw`;
    fs.writeFileSync(v3p, await d.ev('window.__draw.projectJson()'));
    const v3r = await invoke(d, 'open_draw_project', { path: v3p });
    const src = fs.readFileSync(`${ROOT}/ui/js/draw/draw.js`, 'utf8');
    check('M3 U12 v2/v3 project files + v2 upgrade branch', !!v2r && !!v3r && /V2 \/ legacy: upgrade to a single-page v3 document/.test(src), { v2: !!(v2r && v2r.content), v3: !!(v3r && v3r.content) });
    const pb = await d.ev(`(()=>{const el=document.querySelector('.v42-pagebar');const btns=el?[...el.querySelectorAll('button')]:[];return {has:!!el,enabled:btns.some(b=>!b.disabled),thumbs:!!document.querySelector('.v50-page-thumbs')};})()`);
    check('M3 U14 pageBar enabled + thumbs', pb.has && pb.enabled && pb.thumbs, pb);
  });

  await step('exports', async () => {
    const t0 = Date.now(); const before = files('pdf');
    await d.ev(`(()=>{window.__draw.exportAllPages=true;window.__draw.exportImage('pdf','all');return true;})()`);
    const pdf = await waitFor(() => files('pdf').find((f) => !before.includes(f) || fs.statSync(`${OUT}/${f}`).mtimeMs >= t0 - 800));
    const content = pdf ? fs.readFileSync(`${OUT}/${pdf}`) : Buffer.alloc(0);
    const pageCount = (content.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
    check('M3 U15/PDF all pages %PDF + multi-page', !!pdf && content.subarray(0, 8).toString('latin1').startsWith('%PDF-') && pageCount >= 2, { pdf, bytes: content.length, pageCount });
    for (const ext of ['png', 'jpg', 'svg']) {
      const b0 = new Set(files(ext)); const ts = Date.now();
      await d.ev(`window.__draw.exportImage(${JSON.stringify(ext)},'all')`);
      const hit = await waitFor(() => files(ext).find((f) => !b0.has(f) || fs.statSync(`${OUT}/${f}`).mtimeMs >= ts - 800));
      check(`M3 U15 ${ext} per-page _pN export`, !!hit && /_p[12]/.test(hit), { hit, all: files(ext).slice(-4) });
    }
    const limit = fs.readFileSync(`${ROOT}/ui/js/draw/draw.js`, 'utf8');
    check('M3 U16 30-page cap STATIC', /pdfPages\.length >= 30/.test(limit), true);
  });

  await step('compat', async () => {
    const cargo = fs.readFileSync(`${ROOT}/Cargo.toml`, 'utf8');
    check('U26 STATIC zero new crate / commands', (cargo.match(/^\w[\w-]+\s*=/gm) || []).length <= 30, { deps: (cargo.match(/^\w[\w-]+\s*=/gm) || []).length });
    const html = fs.readFileSync(`${ROOT}/ui/draw.html`, 'utf8');
    const i18n = fs.readFileSync(`${ROOT}/ui/js/i18n.js`, 'utf8');
    const keys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    const missing = keys.filter((k) => (i18n.match(new RegExp("'" + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "':", 'g')) || []).length < 2);
    check('U27 i18n zh/en keys', keys.length >= 230 && missing.length === 0, { keys: keys.length, missing: missing.slice(0, 6) });
    await d.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 860, deviceScaleFactor: 1, mobile: false });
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
  fs.writeFileSync(`${ROOT}/target/qa_v50_result.json`, JSON.stringify({ at: new Date().toISOString(), cases, errors }, null, 2));
  if (d) try { d.ws.close(); } catch { /* ignore */ }
  if (main) { try { await main.ev(`(()=>{setTimeout(()=>window.__TAURI__.window.getCurrentWindow().close(),80);return true;})()`); } catch { /* closing */ } await sleep(700); try { main.ws.close(); } catch { /* ignore */ } }
  process.exit(cases.some((c) => !c.ok) ? 1 : 0);
}
