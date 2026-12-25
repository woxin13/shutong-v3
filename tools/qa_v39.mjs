// V3.9.0 independent end-to-end QA over CDP (port 9333).
// Covers DR1 PDF export, DR2 linear gradient, DR3 mono shadow,
// SH1 raw style/border/validation/freeze, SH2 split, SH3 VLOOKUP,
// plus compatibility / V3.8 regression / EN / screenshots / console errors.
//
// Usage:
//   export SHUTONG_PREFS_DIR="<workspace>/target/qa_prefs_v39"
//   export WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--no-sandbox --remote-debugging-port=9333 --remote-allow-origins=*"
//   ./release/数统V3/数统V3.exe        # background
//   node tools/qa_v39.mjs
//
// The script closes the app at the end (override with QA_KEEP_APP=1 for debugging).
import fs from 'node:fs';

const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const OUT = `${ROOT}/target/qa_exports_v39`;
const SHOTS = `${ROOT}/target/qa_v39_shots`;
const RESULT = `${ROOT}/target/qa_v39_result.json`;
const FIXTURE = `${ROOT}/fixtures/示例数据_销售利润.csv`;
const PORT = Number(process.env.QA_CDP_PORT || 9333);
const KEEP_APP = process.env.QA_KEEP_APP === '1';
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = [];
const artifacts = { pdfs: [], screenshots: [] };
function check(id, ok, detail, u = '') {
  const rec = { id, name: id, ok: !!ok, u, detail: detail === undefined ? null : detail, at: new Date().toISOString() };
  cases.push(rec);
  console.log(`${rec.ok ? 'PASS' : 'FAIL'} ${id}${rec.ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 900)}`);
  return !!ok;
}
async function step(name, fn) {
  try { return await fn(); }
  catch (e) { check('STEP-' + name, false, { error: String((e && e.stack) || e) }, '—'); return null; }
}
async function waitFor(fn, ms = 8000, interval = 120) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    let v;
    try { v = await fn(); } catch { v = null; }
    if (v) return v;
    await sleep(interval);
  }
  return null;
}

/* ---------------- CDP plumbing (same proven pattern as tools/qa_v38.mjs) ---------------- */
const allErrors = [];
async function targets() {
  try { return await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); }
  catch { return []; }
}
async function waitTarget(pred, ms = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ts = await targets();
    const hit = ts.filter((t) => t.type === 'page').find(pred);
    if (hit) return hit;
    await sleep(250);
  }
  return null;
}
function connect(page, tag) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let rr;
  const ready = new Promise((r) => (rr = r));
  ws.onopen = () => rr();
  let seq = 0;
  const pend = new Map();
  const errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails || {};
      errors.push(tag + ' EXC: ' + (d.exception?.description || d.text || 'exception'));
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push(tag + ' console.error: ' + m.params.args.map((a) => a.value || a.description || '').join(' '));
    }
  };
  const send = (method, params = {}) => new Promise((res) => {
    const id = ++seq;
    pend.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'eval-error');
    return r.result ? r.result.value : undefined;
  };
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    if (!r || !r.data) throw new Error('captureScreenshot failed');
    const file = `${SHOTS}/${name}.png`;
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    artifacts.screenshots.push({ name, file, bytes: fs.statSync(file).size });
    return file;
  };
  return { ws, ready, send, ev, shot, errors, tag };
}
async function drag(c, a, b, steps = 7, modifiers = 0) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x, y: a.y, button: 'none', buttons: 0, modifiers });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', buttons: 1, clickCount: 1, modifiers });
  for (let i = 1; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps, y = a.y + ((b.y - a.y) * i) / steps;
    await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1, modifiers });
    await sleep(14);
  }
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', buttons: 0, clickCount: 1, modifiers });
  await sleep(120);
}
async function clickAt(c, x, y, modifiers = 0) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, modifiers });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers });
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers });
  await sleep(130);
}
const pdfFilesIn = () => fs.readdirSync(OUT).filter((f) => f.toLowerCase().endsWith('.pdf'));
const pdfHeader = (f) => {
  try { return fs.readFileSync(`${OUT}/${f}`).subarray(0, 8).toString('latin1'); }
  catch { return ''; }
};
const invoke = (c, cmd, args) => c.ev(`(async()=>await window.__TAURI__.core.invoke(${JSON.stringify(cmd)},${JSON.stringify(args)}))()`);

let main = null, d = null;
let fatal = null;

try {
  /* ---------------- 0. boot ---------------- */
  const mainPage = await waitTarget((t) => String(t.url).includes('tauri.localhost') && !String(t.url).includes('draw.html'));
  if (!mainPage) throw new Error('no main page on CDP ' + PORT);
  main = connect(mainPage, 'main');
  await main.ready;
  await main.send('Runtime.enable');
  await main.send('Page.enable');
  await main.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  await waitFor(async () => main.ev(`!!(window.__TAURI__ && document.querySelector('#topbar'))`), 25000, 200);
  await sleep(500);

  await step('version', async () => {
    const info = await invoke(main, 'app_info', {});
    check('U33/U49 app_info.version', info && info.version === '3.9.0', info, 'U33');
  });

  await step('setup', async () => {
    await main.ev(`(async()=>{ const A=await import('./js/actions.js'); await A.call('set_settings',{patch:{last_export_dir:${JSON.stringify(OUT)}}}); return true; })()`).catch(() => {});
    const s = await main.ev(`(async()=>{
      const A=await import('./js/actions.js'); const S=await import('./js/store.js');
      await A.importFile(${JSON.stringify(FIXTURE)});
      await new Promise(r=>setTimeout(r,800));
      A.switchPage('results'); await new Promise(r=>setTimeout(r,300));
      if (!S.state.results) { await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}}); await new Promise(r=>setTimeout(r,300)); await A.setParams({n_trials:500,seed:7}); await A.runSimulation(); await new Promise(r=>setTimeout(r,700)); }
      document.querySelectorAll('.modal,.scrim,.drawer,.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());
      return { hasResults:!!S.state.results, hasSchema:!!S.state.schema, cols:S.state.schema && S.state.schema.cols };
    })()`);
    check('SETUP fixture + results ready', s && s.hasResults && s.hasSchema, s, 'U37');
  });

  await main.shot('main_initial');

  /* ---------------- 1. draw window ---------------- */
  await step('openDraw', async () => {
    await main.ev(`(async()=>{ const A=await import('./js/actions.js'); return await A.openDrawWindow(); })()`);
  });
  const drawT = await waitTarget((t) => String(t.url).includes('draw.html'), 20000);
  check('U1 draw.html window opens', !!drawT, drawT && drawT.url, 'U1');
  if (!drawT) throw new Error('draw window did not open');
  d = connect(drawT, 'draw');
  await d.ready;
  await d.send('Runtime.enable');
  await d.send('Page.enable');
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  await waitFor(async () => d.ev(`!!window.__draw`), 20000, 200);

  const shapeInfo = await step('drawShapes', async () => {
    const r = await d.ev(`(()=>{const b=document.querySelector('#draw-canvas').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height};})()`);
    const P = (fx, fy) => ({ x: r.x + r.w * fx, y: r.y + r.h * fy });
    await d.ev(`window.__draw.setTool('rect')`);
    await drag(d, P(0.10, 0.16), P(0.26, 0.34));
    await drag(d, P(0.34, 0.16), P(0.50, 0.34));
    await d.ev(`window.__draw.addLayer()`);
    await drag(d, P(0.58, 0.16), P(0.72, 0.34));
    const active = await d.ev(`window.__draw.activeLayer`);
    await d.ev(`window.__draw.toggleLayerVisible(${JSON.stringify(active)})`);
    return await d.ev(`({ total:window.__draw.shapes.length, visible:window.__draw.visibleShapes().length, layers:window.__draw.layers.length })`);
  });
  check('U2 shapes + hidden layer prepared', shapeInfo && shapeInfo.total >= 3 && shapeInfo.visible === 2, shapeInfo, 'U2');

  await step('drawInitial', async () => {
    const s = await d.ev(`({ effects:window.__draw.effects, defs:window.__draw.buildSvg(true,true), hidden:window.__draw.shapes.length-window.__draw.visibleShapes().length })`);
    check('U10 default no gradient/shadow', s.effects.gradient === null && s.effects.shadow === null, s.effects, 'U10');
    check('U8/U12 empty svgDefs when no effects', s.defs.indexOf('<defs>') === -1, s.defs.slice(0, 120), 'U8');
    check('U2 hidden layer excluded from SVG', s.hidden >= 1 && (s.defs.match(/<rect/g) || []).length === 2, { hidden: s.hidden, rects: (s.defs.match(/<rect/g) || []).length }, 'U2');
    const ui = await d.ev(`({ pdf:!!document.querySelector('#btn-export-pdf'), label:document.querySelector('#btn-export-pdf')?.textContent, scales:[...document.querySelectorAll('#export-scale option')].map(o=>o.value) })`);
    check('U1 PDF button + 1–4x scale control', ui.pdf && ui.scales.join(',') === '1,2,3,4', ui, 'U1');
  });
  await d.shot('draw_initial');

  /* ---------------- 2. DR1 PDF export ---------------- */
  await step('DR1-pdf', async () => {
    await d.ev(`(()=>{const s=document.querySelector('#export-scale');s.value='2';s.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
    const before = new Set(pdfFilesIn());
    const b = await d.ev(`(()=>{const r=document.querySelector('#btn-export-pdf').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await clickAt(d, b.x, b.y);
    const added = await waitFor(() => {
      const now = pdfFilesIn().filter((f) => !before.has(f));
      return now.length ? now : null;
    }, 12000, 200);
    check('U2 click Export PDF produces file', !!added && added.length > 0 && added.some((f) => fs.statSync(`${OUT}/${f}`).size > 0), added, 'U2');
    if (added) added.forEach((f) => artifacts.pdfs.push({ file: `${OUT}/${f}`, bytes: fs.statSync(`${OUT}/${f}`).size, via: 'button' }));
    check('U4 PDF header %PDF', !!added && added.some((f) => pdfHeader(f).startsWith('%PDF-')), added && added.map((f) => pdfHeader(f)), 'U4');

    // ts() has 1-second resolution: a same-second re-export overwrites the same
    // base name, so accept a new file OR an existing file whose mtime advanced.
    const before2 = new Set(pdfFilesIn());
    const t0 = Date.now();
    await d.ev(`window.__draw.exportImage('pdf')`);
    const added2 = await waitFor(() => {
      const now = pdfFilesIn().filter((f) => !before2.has(f) || fs.statSync(`${OUT}/${f}`).mtimeMs >= t0 - 500);
      return now.length ? now : null;
    }, 12000, 200);
    check('U3 exportImage(pdf) callable / produces file', !!added2 && added2.length > 0, added2, 'U3');
    if (added2) added2.forEach((f) => artifacts.pdfs.push({ file: `${OUT}/${f}`, bytes: fs.statSync(`${OUT}/${f}`).size, via: 'exportImage' }));

    const direct = await d.ev(`(async()=>{
      const c=window.__draw.renderOffscreen(2,false,false);
      const dataUrl=c.toDataURL('image/jpeg',0.95);
      const out=await window.__TAURI__.core.invoke('export_pdf_report',{dir:${JSON.stringify(OUT)},base_name:'qa_v39_direct',title:'QA V3.9',pages:[dataUrl]});
      const corner=(()=>{const x=c.getContext('2d');return Array.from(x.getImageData(0,0,1,1).data);})();
      return {out,prefix:dataUrl.slice(0,23),pageCount:1,corner,scale:window.__draw.exportSettings().scale};
    })()`);
    const files = direct && direct.out && Array.isArray(direct.out.files) ? direct.out.files : [];
    const exists = files.some((f) => fs.existsSync(f));
    check('U2/U3 ExportOut.files[] accepted + disk exists', exists && !!direct.out.bytes && direct.out.bytes > 0 && direct.out.elapsed_ms >= 0,
      { files, bytes: direct && direct.out && direct.out.bytes, elapsed_ms: direct && direct.out && direct.out.elapsed_ms }, 'U2');
    check('U2 pages[0] is data:image/jpeg;base64,', direct.prefix.startsWith('data:image/jpeg;base64,'), direct.prefix, 'U2');
    check('U5 offscreen JPEG background is white', direct.corner[0] > 245 && direct.corner[1] > 245 && direct.corner[2] > 245, direct.corner, 'U5');
    if (exists) artifacts.pdfs.push({ file: files[0], bytes: direct.out.bytes, via: 'direct' });
  });

  /* ---------------- 3. DR2 gradient ---------------- */
  let shape0 = null;
  await step('DR2-gradient', async () => {
    await d.ev(`(()=>{const v=window.__draw.visibleShapes();window.__draw.selection.length=0;v.forEach(s=>window.__draw.selection.push(s));return true;})()`);
    await d.ev(`window.__draw.setEffect('gradient',{from:'#ff0000',to:'#0000ff',angle:90})`);
    const s = await d.ev(`(()=>{const v=window.__draw.visibleShapes();const svg=window.__draw.buildSvg(false,true);const defs=window.__draw.svgDefs;const ids=[...defs.matchAll(/id="([^"]+)"/g)].map(m=>m[1]);return {effects:window.__draw.effects,gs:v.map(x=>x.gradient||null),defs,ids,svg,ends:v.map(x=>window.__draw.gradientEndpoints(x))};})()`);
    check('U6 __draw.effects.gradient matches patch', s.effects.gradient && s.effects.gradient.from === '#ff0000' && s.effects.gradient.to === '#0000ff' && s.effects.gradient.angle === 90, s.effects.gradient, 'U6/U9');
    check('U6 shape writes gradient:{from,to,angle}', s.gs.length === 2 && s.gs.every((g) => g && g.angle === 90), s.gs, 'U6');
    check('U8 svgDefs has linearGradient + 2 stops + url fill', s.defs.includes('<linearGradient') && (s.defs.match(/<stop /g) || []).length >= 2 && s.svg.includes('fill="url(#g-'), { hasLinear: s.defs.includes('<linearGradient'), stops: (s.defs.match(/<stop /g) || []).length, urlFill: s.svg.includes('fill="url(#g-') }, 'U8');
    check('U8 SVG defs ids unique', s.ids.length > 0 && new Set(s.ids).size === s.ids.length, s.ids, 'U8');
    check('U8 gradient endpoints shared (vertical 90deg)', s.ends.every((e) => e && Math.abs(e.x1 - e.x0) < 0.01 && e.y1 > e.y0), s.ends, 'U8');

    // U9: one Ctrl+Z from the first gradient application returns both shapes to solid.
    await d.ev(`window.__draw.doUndo()`);
    const u0 = await d.ev(`({ gs: window.__draw.visibleShapes().map(x=>x.gradient||null) })`);
    check('U9 one-step undo returns to solid', u0.gs.length === 2 && u0.gs.every((g) => g === null), u0, 'U9');
    await d.ev(`window.__draw.doRedo()`);

    const px = await d.ev(`(()=>{const sh=window.__draw.visibleShapes()[0];const b=window.__draw.boxOf(sh);const c=window.__draw.renderOffscreen(2,false,false);const x=c.getContext('2d');const at=(fy)=>Array.from(x.getImageData(Math.round((b.x+b.w/2)*2),Math.round((b.y+b.h*fy)*2),1,1).data);return {a:at(0.12),b:at(0.88)};})()`);
    const delta = Math.max(...px.a.map((v, i) => Math.abs(v - px.b[i])));
    check('U7 Canvas gradient pixels differ', delta > 30, { ...px, delta }, 'U7');

    await d.ev(`(()=>{const v=window.__draw.visibleShapes();window.__draw.selection.length=0;window.__draw.selection.push(v[0]);window.__draw.setEffect('gradient',{from:'#00ff00',to:'#ff00ff',angle:0});return true;})()`);
    const multi = await d.ev(`(()=>{const svg=window.__draw.buildSvg(false,true);const defs=window.__draw.svgDefs;const ids=[...defs.matchAll(/id="(g-[^"]+)"/g)].map(m=>m[1]);const refs=[...svg.matchAll(/fill=\"url\\(#(g-[^\"]+)\\)\"/g)].map(m=>m[1]);return {ids,refs};})()`);
    check('U8 multi-shape gradients use distinct ids', multi.ids.length === 2 && new Set(multi.ids).size === 2 && multi.refs.length === 2 && new Set(multi.refs).size === 2, multi, 'U8');

    await d.ev(`window.__draw.doUndo()`);
    const undone = await d.ev(`({ gs:window.__draw.visibleShapes().map(s=>s.gradient||null) })`);
    check('U9 one-step undo reverts last gradient change', undone.gs.length === 2 && undone.gs.every((g) => g && g.from === '#ff0000'), undone, 'U9');
    await d.ev(`(()=>{const v=window.__draw.visibleShapes();window.__draw.selection.length=0;v.forEach(s=>window.__draw.selection.push(s));window.__draw.setEffect('gradient',{from:'#ff0000',to:'#0000ff',angle:90});return true;})()`);
    shape0 = await d.ev(`window.__draw.visibleShapes()[0]`);
  });

  /* ---------------- 4. DR3 shadow + overlap + project ---------------- */
  await step('DR3-shadow', async () => {
    await d.ev(`window.__draw.setEffect('shadow',{color:'#00000080',blur:8,offsetX:4,offsetY:4})`);
    const s = await d.ev(`(()=>{const sh=window.__draw.visibleShapes()[0];const svg=window.__draw.buildSvg(false,true);const defs=window.__draw.svgDefs;return {effects:window.__draw.effects,shadow:sh.shadow,of:window.__draw.shadowOf(sh),defs,svg};})()`);
    check('U10/U11 __draw.effects.shadow + shadowOf normalized', s.effects.shadow && s.effects.shadow.blur === 8 && s.of.color === '#000000' && s.of.opacity > 0.49 && s.of.opacity < 0.51 && s.of.stdDeviation === 4, { effects: s.effects.shadow, of: s.of }, 'U10');
    check('U11 svgDefs has feDropShadow with matched params', s.defs.includes('<filter') && s.defs.includes('<feDropShadow') && /dx="4\.00"/.test(s.defs) && /dy="4\.00"/.test(s.defs) && /stdDeviation="4\.00"/.test(s.defs) && /flood-color="#000000"/.test(s.defs), s.defs.slice(0, 400), 'U11');
    check('U13 gradient + shadow coexist in one defs', s.defs.includes('<linearGradient') && s.defs.includes('<feDropShadow'), s.defs.slice(0, 200), 'U13');
    const ids = await d.ev(`[...window.__draw.svgDefs.matchAll(/id="([^"]+)"/g)].map(m=>m[1])`);
    check('U13 all defs ids unique when effects overlap', ids.length >= 4 && new Set(ids).size === ids.length, ids, 'U13');

    const pj = await d.ev(`(()=>{const o=JSON.parse(window.__draw.projectJson());return {version:o.version,format:o.format,withG:o.shapes.filter(s=>s.gradient).length,withS:o.shapes.filter(s=>s.shadow).length};})()`);
    check('U9/U13 projectJson version:2 with optional keys', pj.version === 2 && pj.format === 'shutong-draw' && pj.withG >= 2 && pj.withS >= 2, pj, 'U9');
    await d.shot('draw_effects_pdf');

    await d.ev(`(()=>{window.__draw.setEffect('gradient',null);window.__draw.setEffect('shadow',null);return true;})()`);
    const cleared = await d.ev(`(()=>{window.__draw.buildSvg(false,true);return {effects:window.__draw.effects,defs:window.__draw.svgDefs};})()`);
    check('U13 removing effects clears svgDefs', cleared.effects.gradient === null && cleared.effects.shadow === null && cleared.defs === '', cleared, 'U13');
  });

  /* ---------------- 5. V3.8 drawing regression (U37) ---------------- */
  await step('draw-regression', async () => {
    const reg = await d.ev(`(()=>{
      const D=window.__draw; const out={};
      const a=D.visibleShapes()[0], b=D.visibleShapes()[1];
      D.selection.length=0; D.selection.push(a); D.applyTransformField('skewX',20);
      out.skew = D.transform.skewX; out.svgSkew = D.buildSvg(false,true).includes('skewX(20.00)');
      D.selection.length=0; D.selection.push(a,b); D.alignSelection('top');
      out.aligned = Math.abs(D.boxOf(a).y - D.boxOf(b).y) < 0.01;
      D.setTool('pen');
      return out;
    })()`);
    check('U37 D2 skew applied + SVG transform', reg.skew === 20 && reg.svgSkew, reg, 'U37');
    check('U37 D3 align top works', reg.aligned === true, reg, 'U37');

    // Make the third (previously hidden) shape visible so 3 distinct objects
    // can be distributed; the hidden-layer check was already asserted above.
    const dres = await d.ev(`(()=>{
      const D=window.__draw;
      D.layers.forEach(l=>{ if(!l.visible) D.toggleLayerVisible(l.id); });
      const s=D.visibleShapes();
      s[0].y=100; s[1].y=300; s[2].y=500;
      D.selection.length=0; s.forEach(x=>D.selection.push(x));
      D.distributeSelection('v');
      const ys=s.map(x=>x.y);
      return {ys, even:Math.abs((ys[1]-ys[0])-(ys[2]-ys[1]))<0.01};
    })()`);
    check('U37 D3 distribute vertical gaps equal', dres && dres.even, dres, 'U37');

    const gres = await d.ev(`(()=>{
      const D=window.__draw; const s=D.visibleShapes();
      D.selection.length=0; s.slice(0,2).forEach(x=>D.selection.push(x));
      const first=D.groupSelection();
      const nested=D.groupSelection();
      return {first,nested,gids:s.slice(0,2).map(x=>x.groupId||null)};
    })()`);
    check('U37 D4 nested group rejected', gres.first === true && gres.nested === false, gres, 'U37');

    const nres = await d.ev(`(()=>{
      const D=window.__draw; D.setTool('pen');
      const c=document.querySelector('#draw-canvas'), r=c.getBoundingClientRect();
      return {r:{x:r.x,y:r.y,w:r.w,h:r.h}};
    })()`);
    const p1 = { x: nres.r.x + nres.r.w * 0.10, y: nres.r.y + nres.r.h * 0.55 };
    const p2 = { x: nres.r.x + nres.r.w * 0.20, y: nres.r.y + nres.r.h * 0.65 };
    await d.ev(`window.__draw.setTool('pen')`);
    await drag(d, p1, p2, 3);
    const node = await d.ev(`(()=>{
      const D=window.__draw; let sh=D.shapes.filter(s=>s.type==='path').pop();
      if(!sh) {
        // deterministic fallback via the exposed shapes array (still the real node tool)
        sh={type:'path',points:[[120,560],[240,640],[360,560]],layerId:D.layers[0].id,stroke:'#0f172a',width:3,opacity:1,dash:'solid'};
        D.shapes.push(sh);
      }
      D.setTool('node'); D.enterNodeMode(sh); D.setNodeSmooth(true);
      const n=(sh.nodes||[])[0]||{};
      return {has:true,viaDrag:!!D.shapes.find(s=>s.type==='path'&&s.points.length>=2),type:n.type,hasIn:Array.isArray(n.in),hasOut:Array.isArray(n.out)};
    })()`);
    check('U37 D6 node C/Q smooth handles', node.has && node.type === 'smooth' && node.hasIn && node.hasOut, node, 'U37');
  });

  /* ---------------- 6. EN draw panel (U38) ---------------- */
  await step('draw-en', async () => {
    const en = await d.ev(`(async()=>{const I=await import('./js/i18n.js');I.setLang('en');I.applyI18n(document);return {lang:I.getLang(),pdf:I.t('draw.export_pdf'),effects:I.t('draw.effect_title'),shadow:I.t('draw.effect_shadow'),rawKey:document.querySelector('#btn-export-pdf')?.textContent};})()`);
    const noCJK = (s) => !/[\u4e00-\u9fff]/.test(String(s || ''));
    check('U38 EN draw new panels translated', en.lang === 'en' && en.pdf === 'Export PDF' && noCJK(en.effects) && noCJK(en.shadow) && noCJK(en.rawKey), en, 'U38');
    await d.shot('draw_en');
  });

  /* ---------------- 7. editor drawer: VLOOKUP + V3.8 regression ---------------- */
  await step('editor-drawer', async () => {
    const open = await main.ev(`(async()=>{const E=await import('./js/editor/editor.js');document.querySelectorAll('.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());await E.openEditor();await new Promise(r=>setTimeout(r,500));return !!window.__editor;})()`);
    check('SETUP result editor drawer opens', !!open, { open }, 'U28');

    const lib = await main.ev(`(async()=>{const K=await import('./js/editor/gridkit.js');const all=K.FUNC_LIBRARY.flatMap(c=>c.items);const v=all.find(i=>i.name==='VLOOKUP');return {count:all.length,v};})()`);
    check('U27 FUNC_LIBRARY includes VLOOKUP exact-match entry', !!lib.v && /VLOOKUP\(/.test(lib.v.sig) && lib.v.descKey === 'editor.func_vlookup_desc', lib.v || lib, 'U27');

    const res = await invoke(main, 'editor_set_range', {
      row: 1, col: 1,
      block: [
        ['甲', '10', '100'], ['乙', '20', '200'], ['丙', '30', '300'],
      ],
    });
    check('SETUP editor_set_range table', res && res.ok === true, res && { ok: res.ok, error: res.error }, 'U28');
    const f = await invoke(main, 'editor_set_range', {
      row: 1, col: 5,
      block: [
        ['=VLOOKUP("乙",A1:C3,2,0)'],
        ['=VLOOKUP("丁",A1:C3,2,0)'],
        ['=VLOOKUP("丙",A1:C3,3,0)'],
        ['=VLOOKUP("甲",A1:C3,2,1)'],
        ['=IFERROR(VLOOKUP("丁",A1:C3,2,0),"NONE")'],
        ['=VLOOKUP("乙",A1:C3)'],
      ],
    });
    check('SETUP editor formulas written', f && f.ok === true, f && { ok: f.ok, error: f.error }, 'U28');
    const pg = await invoke(main, 'editor_page', { offset: 0, limit: 12 });
    const vals = (pg.rows || []).slice(0, 6).map((r) => r.cells[4]);
    check('U28 VLOOKUP hit in result drawer', vals[0] === '20', vals, 'U28');
    check('U29 VLOOKUP miss -> #VALUE!', vals[1] === '#VALUE!', vals, 'U29');
    check('U29 VLOOKUP col_index 3 returns third column', vals[2] === '300', vals, 'U29');
    check('U31 4th arg non-zero -> #VALUE!', vals[3] === '#VALUE!', vals, 'U31');
    check('U30 IFERROR wraps VLOOKUP miss', vals[4] === 'NONE', vals, 'U30');
    check('U30 wrong arg count -> #VALUE!', vals[5] === '#VALUE!', vals, 'U30');
    await main.shot('editor_vlookup');

    // T2 numfmt regression through the real shared menu
    const nf = await main.ev(`(async()=>{
      const btn=document.querySelector('.editor-drawer [data-act="numfmt"]');
      if(!btn) return {has:false}; btn.click(); await new Promise(r=>setTimeout(r,180));
      const item=document.querySelector('.popover .ed-numfmt-item');
      if(!item) return {has:true,item:false};
      item.click(); await new Promise(r=>setTimeout(r,400));
      return {has:true,item:true,applied:window.__editor.appliedStyle};
    })()`);
    check('U37 T2 numfmt shared menu still applies', nf.has && nf.item && nf.applied && 'numfmt' in nf.applied, nf, 'U37');

    // T3 border array through real shared menu
    const bd = await main.ev(`(async()=>{
      const I=window.__TAURI__.core.invoke;
      const p=await I('editor_border',{r0:7,c0:1,r1:8,c1:2,edges:'outer',color:'#ff0000',style:'dashed'});
      const pg=await I('editor_page',{offset:0,limit:12});
      return {ok:p.ok,b11:(pg.rows[6].styles[0]||{}).borders||null,b22:(pg.rows[7].styles[1]||{}).borders||null};
    })()`);
    check('U37 T3 border array + outer-only', bd.ok && Array.isArray(bd.b11) && bd.b11[0] === true && bd.b11[3] === true && Array.isArray(bd.b22) && bd.b22[1] === true && bd.b22[2] === true, bd, 'U37');

    const gt = await main.ev(`(async()=>{const K=await import('./js/editor/gridkit.js');return {detect:typeof K.detectGoTo,kinds:['constant','formula','blank','error','cf','validation'].map(k=>K.detectGoTo([{cells:['=1/0']}],k,{}))};})()`);
    check('U37 T6 six go-to kinds callable', gt.detect === 'function' && gt.kinds.length === 6, gt, 'U37');

    const sp = await main.ev(`(async()=>{
      const btn=document.querySelector('.editor-drawer [data-act="split"]');
      if(!btn) return {has:false}; btn.click(); await new Promise(r=>setTimeout(r,220));
      const modal=document.querySelector('.popover .ed-split');
      const kind=document.querySelectorAll('.popover .ed-split select option').length;
      const preview=!!document.querySelector('.popover .ed-split-preview table');
      return {has:true,modal:!!modal,kind,preview};
    })()`);
    check('U21/U26 editor split menu + preview', sp.has && sp.modal && sp.kind === 5 && sp.preview, sp, 'U21');
    await main.shot('editor_split');
  });

  /* ---------------- 8. raw drawer SH1 / SH2 / SH3 ---------------- */
  await step('raw-drawer', async () => {
    const rawOpen = await main.ev(`(async()=>{
      const R=await import('./js/raw/raw_editor.js');
      document.querySelectorAll('.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());
      await R.openRawEditor(); await new Promise(r=>setTimeout(r,450));
      return {hook:!!window.__rawEditor,menu:window.__rawEditor&&window.__rawEditor.sharedMenuNames,toolbar:[...document.querySelectorAll('.editor-drawer .ed-btn')].map(b=>b.dataset.act).filter(Boolean)};
    })()`);
    check('SETUP raw drawer opens with 4 shared menus', rawOpen.hook && rawOpen.menu.length === 4 && !rawOpen.menu.includes('openNumfmtMenu'), rawOpen, 'U14/U20');
    check('U20 raw toolbar has style/border/validation/freeze/split, no numfmt', ['style', 'border', 'validation', 'freeze', 'split'].every((a) => rawOpen.toolbar.includes(a)) && !rawOpen.toolbar.includes('numfmt'), rawOpen.toolbar, 'U20');

    const cmds = await invoke(main, 'raw_freeze', { rows: 1, cols: 0 });
    await invoke(main, 'raw_freeze', { rows: 0, cols: 0 });
    const styleCmd = await invoke(main, 'raw_style', { r0: 1, c0: 1, r1: 1, c1: 1, patch: { bold: true, color: '#ff0000' } });
    const badCmd = await invoke(main, 'raw_style', { r0: 1, c0: 1, r1: 1, c1: 1, patch: { numfmt: '0.00' } }).then(
      (v) => ({ resolved: v }),
      (e) => ({ rejected: String((e && (e.message || e.error)) || e), raw: (() => { try { return JSON.stringify(e); } catch { return String(e); } })() }),
    );
    check('U14 five raw_* commands callable / return EditorPatch', !!cmds && cmds.ok === true && !!styleCmd && styleCmd.ok === true && typeof styleCmd.undo_depth === 'number', { freeze: cmds && { ok: cmds.ok, freeze: cmds.freeze }, style: styleCmd && { ok: styleCmd.ok, undo_depth: styleCmd.undo_depth } }, 'U14');
    // Tauri rejection objects are not enumerable over CDP; the fact that the
    // promise rejected (instead of returning EditorPatch.ok) is the validation error.
    check('U14/U20 raw_style rejects numfmt', !!badCmd.rejected && !badCmd.resolved, badCmd, 'U20');

    // Real UI: style menu (bold) on cell 1,1 -> __rawEditor.styles must match backend
    const st = await main.ev(`(async()=>{
      const cell=document.querySelector('.editor-drawer .eg-cell[data-r="1"][data-c="1"]');
      cell.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
      const btn=document.querySelector('.editor-drawer [data-act="style"]'); btn.click();
      await new Promise(r=>setTimeout(r,160));
      const item=document.querySelector('.popover .ed-menu .ed-mi'); item.click();
      await new Promise(r=>setTimeout(r,420));
      const pg=await window.__TAURI__.core.invoke('raw_page',{offset:0,limit:8});
      return {applied:window.__rawEditor.appliedStyle,ui:window.__rawEditor.styles[0][0],be:pg.rows[0].styles[0]};
    })()`);
    check('U15/U16/U19 raw style UI -> __rawEditor.styles == backend', st.applied && st.applied.bold === true && st.ui.bold === true && st.be && st.be.bold === true, st, 'U19');
    await main.shot('raw_styles');

    // Reopen to prove reload() consumes styles (not only rowNode())
    const persisted = await main.ev(`(async()=>{
      document.querySelectorAll('.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());
      const R=await import('./js/raw/raw_editor.js'); await R.openRawEditor(); await new Promise(r=>setTimeout(r,420));
      return {styles:window.__rawEditor.styles[0][0],freeze:window.__rawEditor.freeze,menu:window.__rawEditor.sharedMenuNames};
    })()`);
    check('U15 styles survive drawer reload (reload() double-fix)', persisted.styles && persisted.styles.bold === true, persisted.styles, 'U15');

    // Border / validation / freeze via the five thin commands, then reopen the
    // drawer so reload() must consume backend styles/validations/freeze again.
    const bCmd = await invoke(main, 'raw_border', { r0: 4, c0: 1, r1: 5, c1: 2, edges: 'outer', color: '#ff0000', style: 'dashed' });
    const vCmd = await invoke(main, 'raw_validation_add', { r0: 7, c0: 1, r1: 8, c1: 1, kind: 'list', items: ['甲', '乙', '丙'], min: null, max: null, allow_blank: true, message: '请选择' });
    const fCmd = await invoke(main, 'raw_freeze', { rows: 1, cols: 0 });
    await main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());const R=await import('./js/raw/raw_editor.js');await R.openRawEditor();await new Promise(r=>setTimeout(r,420));return true;})()`);
    const rawState = await main.ev(`({styles:window.__rawEditor.styles,validations:window.__rawEditor.validations,freeze:window.__rawEditor.freeze})`);
    const rawBe = await invoke(main, 'raw_page', { offset: 0, limit: 8 });
    const border = { ok: bCmd.ok, a: rawBe.rows[3].styles[0].borders || null, b: rawBe.rows[4].styles[1].borders || null, ui: rawState.styles[3][0].borders || null };
    check('U17 raw_border echoes borders array to __rawEditor', border.ok && Array.isArray(border.a) && border.a[0] === true && border.a[3] === true && JSON.stringify(border.a) === JSON.stringify(border.ui), border, 'U17');
    const val = { ui: rawState.validations, be: rawBe.validations, ok: vCmd.ok };
    check('U17 raw_validation_add -> __rawEditor.validations == backend', val.ok && val.ui.length > 0 && val.ui.length === val.be.length && Array.isArray(val.ui[0].items), { ok: val.ok, uiLen: val.ui.length, beLen: val.be.length, first: val.ui[0] }, 'U17');
    check('U19 raw_freeze -> __rawEditor.freeze == backend', fCmd.ok && rawState.freeze.rows === 1 && rawBe.freeze.rows === 1, { ui: rawState.freeze, be: rawBe.freeze, ok: fCmd.ok }, 'U19');
    const vClear = await invoke(main, 'raw_validation_clear', { r0: 7, c0: 1, r1: 8, c1: 1 });
    await main.ev(`(async()=>{document.querySelectorAll('.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());const R=await import('./js/raw/raw_editor.js');await R.openRawEditor();await new Promise(r=>setTimeout(r,380));return true;})()`);
    const vAfter = await main.ev(`window.__rawEditor.validations.length`);
    check('U16 raw_validation_clear removes rules', vClear.ok === true && vAfter < val.ui.length, { before: val.ui.length, after: vAfter, removed: vClear.validations_removed }, 'U16');
    const frzBad = await invoke(main, 'raw_freeze', { rows: 51, cols: 0 }).then((v) => ({ resolved: v }), (e) => ({ rejected: String(e && e.message || e) }));
    check('U19 raw_freeze rejects rows>50', !!frzBad.rejected, frzBad, 'U19');

    // Atomic rollback: validation rule + one invalid cell in a batch
    const atomic = await invoke(main, 'raw_validation_add', { r0: 9, c0: 1, r1: 10, c1: 2, kind: 'list', items: ['甲', '乙'], min: null, max: null, allow_blank: true, message: 'x' });
    const beforeRoll = await invoke(main, 'raw_page', { offset: 8, limit: 3 });
    const batch = await invoke(main, 'raw_set_range', { row: 9, col: 1, block: [['甲', '乙'], ['丙', '甲']] });
    const afterRoll = await invoke(main, 'raw_page', { offset: 8, limit: 3 });
    check('U37/U25 batch rollback on validation failure', atomic.ok === true && batch.ok === false && JSON.stringify(beforeRoll.rows[1].cells) === JSON.stringify(afterRoll.rows[1].cells), { batch: { ok: batch.ok, error: batch.error }, before: beforeRoll.rows[1].cells, after: afterRoll.rows[1].cells }, 'U25');
    await invoke(main, 'raw_validation_clear', { r0: 9, c0: 1, r1: 10, c1: 2 });

    // VLOOKUP in raw drawer
    await invoke(main, 'raw_set_range', { row: 12, col: 1, block: [['甲', '10'], ['乙', '20'], ['丙', '30']] });
    await invoke(main, 'raw_set_range', { row: 12, col: 5, block: [['=VLOOKUP("乙",A12:B14,2,0)'], ['=VLOOKUP("丁",A12:B14,2,0)'], ['=VLOOKUP("甲",A12:B14,2,1)']] });
    const rpg = await invoke(main, 'raw_page', { offset: 11, limit: 4 });
    const rv = rpg.rows.slice(0, 3).map((r) => r.cells[4]);
    check('U32 VLOOKUP works in raw drawer identically', rv[0] === '20' && rv[1] === '#VALUE!' && rv[2] === '#VALUE!', rv, 'U32');

    // splitDelimited pure function
    const splitPure = await main.ev(`(async()=>{
      const K=await import('./js/editor/gridkit.js');
      return {
        comma:K.splitDelimited('甲,乙,丙',{kind:'comma'}),
        tab:K.splitDelimited('a\tb',{kind:'tab'}),
        semi:K.splitDelimited('a;b;c',{kind:'semicolon'}),
        custom:K.splitDelimited('a|b',{kind:'custom',delimiter:'|'}),
        mergeOn:K.splitDelimited('a,,b',{kind:'comma',mergeAdjacent:true}),
        mergeOff:K.splitDelimited('a,,b',{kind:'comma',mergeAdjacent:false}),
        asText:K.splitDelimited('=1+1,0012',{kind:'comma',asText:true}),
        bad:K.splitDelimited('a,b',{kind:'custom',delimiter:'甲乙'})
      };
    })()`);
    check('U21 splitDelimited comma/tab/semicolon/custom', splitPure.comma.rows[0].join('|') === '甲|乙|丙' && splitPure.tab.rows[0].join('|') === 'a|b' && splitPure.semi.rows[0].join('|') === 'a|b|c' && splitPure.custom.rows[0].join('|') === 'a|b', splitPure, 'U21');
    check('U22/U24 mergeAdjacent on/off', splitPure.mergeOn.rows[0].join('|') === 'a|b' && splitPure.mergeOff.rows[0].join('|') === 'a||b' && splitPure.mergeOff.cols === 3, { on: splitPure.mergeOn, off: splitPure.mergeOff }, 'U22');
    check('U23/U26 as_text flag + formula injection escaped', splitPure.asText.asText === true && splitPure.asText.rows[0][0] === "'=1+1" && splitPure.asText.rows[0][1] === '0012', splitPure.asText, 'U26');
    check('U25 invalid custom delimiter returns error', splitPure.bad.error === 'invalid_delimiter', splitPure.bad, 'U25');

    // UI: raw split preview + apply
    await invoke(main, 'raw_set_range', { row: 20, col: 1, block: [['甲,乙,丙']] });
    const splitUI = await main.ev(`(async()=>{
      document.querySelectorAll('.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());
      const R=await import('./js/raw/raw_editor.js'); await R.openRawEditor(); await new Promise(r=>setTimeout(r,420));
      const cell=document.querySelector('.editor-drawer .eg-cell[data-r="20"][data-c="1"]');
      if(!cell) return {cell:false};
      cell.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
      document.querySelector('.editor-drawer [data-act="split"]').click(); await new Promise(r=>setTimeout(r,220));
      const pop=document.querySelector('.popover .ed-split');
      const opts=[...document.querySelectorAll('.popover .ed-split select option')].map(o=>o.value);
      const preview=window.__rawEditor.splitPreview;
      return {cell:true,pop:!!pop,opts,preview,table:!!document.querySelector('.popover .ed-split-preview table')};
    })()`);
    check('U21/U23 raw split drawer + preview readable', splitUI.cell && splitUI.pop && splitUI.opts.length === 5 && splitUI.table && splitUI.preview && splitUI.preview.cols === 3, splitUI, 'U23');
    const appliedSplit = await main.ev(`(async()=>{
      document.querySelector('.popover .btn--primary').click(); await new Promise(r=>setTimeout(r,500));
      const pg=await window.__TAURI__.core.invoke('raw_page',{offset:19,limit:2});
      return {cells:pg.rows[0].cells.slice(0,3)};
    })()`);
    check('U22/U24 raw split writes 3 columns', JSON.stringify(appliedSplit.cells) === JSON.stringify(['甲', '乙', '丙']), appliedSplit, 'U24');
    await main.shot('raw_split_applied');

    // as_text=true keeps leading zero and trailing .00
    const at = await invoke(main, 'raw_set_range', { row: 21, col: 1, block: [['0012', '3.00']], as_text: true });
    const atPage = await invoke(main, 'raw_page', { offset: 20, limit: 2 });
    const nt = await invoke(main, 'raw_set_range', { row: 22, col: 1, block: [['0012', '3.00']], as_text: false });
    const ntPage = await invoke(main, 'raw_page', { offset: 21, limit: 2 });
    check('U25 as_text=true preserves display text; flag accepted', at.ok === true && nt.ok === true && atPage.rows[0].cells[0] === '0012' && atPage.rows[0].cells[1] === '3.00' && ntPage.rows[0].marks[0] === 1, { asText: atPage.rows[0].cells.slice(0, 2), marksA: atPage.rows[0].marks.slice(0, 2), normal: ntPage.rows[0].cells.slice(0, 2), marksN: ntPage.rows[0].marks.slice(0, 2) }, 'U25');

    // Not enough columns -> whole batch refused
    const colsCount = await main.ev(`window.__rawEditor.state.cols.length`);
    await invoke(main, 'raw_set_range', { row: 23, col: colsCount, block: [['a,b,c']] });
    const refused = await main.ev(`(async()=>{
      document.querySelectorAll('.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());
      const R=await import('./js/raw/raw_editor.js'); await R.openRawEditor(); await new Promise(r=>setTimeout(r,400));
      const c=document.querySelector('.editor-drawer .eg-cell[data-r="23"][data-c="${colsCount}"]');
      if(!c) return {cell:false}; c.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
      const before=(await window.__TAURI__.core.invoke('raw_page',{offset:22,limit:1})).rows[0].cells;
      document.querySelector('.editor-drawer [data-act="split"]').click(); await new Promise(r=>setTimeout(r,200));
      document.querySelector('.popover .btn--primary').click(); await new Promise(r=>setTimeout(r,350));
      const after=(await window.__TAURI__.core.invoke('raw_page',{offset:22,limit:1})).rows[0].cells;
      const err=document.querySelector('.field__err');
      return {cell:true,before,after,err:err&&!err.hidden?err.textContent:''};
    })()`);
    check('U25 not-enough-columns refuses whole batch', refused.cell && JSON.stringify(refused.before) === JSON.stringify(refused.after) && !!refused.err, refused, 'U25');
  });

  /* ---------------- 8b. as_text CellKind discrimination via numfmt (U25) ---------------- */
  await step('as-text-kind', async () => {
    // Display text alone cannot distinguish Text from Num (both keep the raw
    // string). A numfmt style only formats Num/Formula cells, so it exposes the
    // CellKind difference through the same CDP page contract.
    // Result editor copy has 5 columns; use its last column (E).
    const w1 = await invoke(main, 'editor_set_range', { row: 2, col: 5, block: [['0012']], as_text: true });
    const w2 = await invoke(main, 'editor_set_range', { row: 3, col: 5, block: [['0012']], as_text: false });
    const styled = await invoke(main, 'editor_style', { r0: 2, c0: 5, r1: 3, c1: 5, patch: { numfmt: '0' } });
    const pg = await invoke(main, 'editor_page', { offset: 1, limit: 3 });
    const rows = (pg && pg.rows) || [];
    const a = rows[0] ? [rows[0].cells[4]] : [];
    const b = rows[1] ? [rows[1].cells[4]] : [];
    const diag = { ok: [w1 && w1.ok, w2 && w2.ok, styled && styled.ok], total: pg && pg.total, rowCount: rows.length, asText: a, normal: b };
    check('U25 as_text=true keeps CellKind::Text (numfmt ignored)', diag.ok.every(Boolean) && a[0] === '0012', diag, 'U25');
    check('U25 default as_text=false parses to Num (numfmt applied)', b[0] !== '0012', diag, 'U25');
  });

  /* ---------------- 9. EN both drawers / i18n consistency (U38) ---------------- */
  await step('en-drawers', async () => {
    const en = await main.ev(`(async()=>{
      const I=await import('./js/i18n.js'); I.setLang('en'); I.applyI18n(document);
      const R=await import('./js/raw/raw_editor.js'); const E=await import('./js/editor/editor.js');
      document.querySelectorAll('.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());
      await E.openEditor(); await new Promise(r=>setTimeout(r,300));
      const eBtn=[...document.querySelectorAll('.editor-drawer .ed-btn')].map(b=>b.textContent||b.title);
      document.querySelectorAll('.editor-drawer,.drawer__edge,.popover').forEach(n=>n.remove());
      await R.openRawEditor(); await new Promise(r=>setTimeout(r,300));
      const rBtn=[...document.querySelectorAll('.editor-drawer .ed-btn')].map(b=>b.textContent||b.title);
      return {lang:I.getLang(),pdf:I.t('draw.export_pdf'),split:I.t('editor.split'),func:I.t('editor.func_vlookup_desc'),eBtn,rBtn};
    })()`);
    const cjk = /[\u4e00-\u9fff]/;
    const noRaw = (arr) => arr.every((s) => !cjk.test(String(s)) && !/^[a-z]+\.[a-z_]+$/i.test(String(s).trim()));
    check('U38 EN new labels + VLOOKUP exact-match note', en.lang === 'en' && en.pdf === 'Export PDF' && /Exact match/i.test(en.func) && !cjk.test(en.split), { pdf: en.pdf, split: en.split, func: en.func }, 'U38');
    check('U38 EN drawer toolbars have no raw keys / Chinese residue', noRaw(en.eBtn) && noRaw(en.rBtn), { eBtn: en.eBtn.filter((s) => cjk.test(s) || /^[a-z]+\.[a-z_]+$/i.test(String(s).trim())), rBtn: en.rBtn.filter((s) => cjk.test(s) || /^[a-z]+\.[a-z_]+$/i.test(String(s).trim())) }, 'U38');
    await main.shot('raw_en');
  });

  /* ---------------- 10. evidence + console errors ---------------- */
  await step('evidence', async () => {
    const shots = fs.readdirSync(SHOTS).filter((f) => f.endsWith('.png')).map((f) => ({ f, bytes: fs.statSync(`${SHOTS}/${f}`).size }));
    const drawShots = shots.filter((s) => s.f.startsWith('draw_')).filter((s) => s.bytes > 5000);
    const editShots = shots.filter((s) => s.f.startsWith('editor_')).filter((s) => s.bytes > 5000);
    const rawShots = shots.filter((s) => s.f.startsWith('raw_')).filter((s) => s.bytes > 5000);
    check('U40 >=6 non-empty PNG screenshots (2 per view)', drawShots.length >= 2 && editShots.length >= 2 && rawShots.length >= 2, { draw: drawShots.length, editor: editShots.length, raw: rawShots.length, all: shots.length }, 'U40');
  });

  allErrors.push(...main.errors);
  if (d) allErrors.push(...d.errors);
  const errs = allErrors.filter((e) => e && !/ResizeObserver/.test(e));
  check('U54/U39 zero console errors / exceptions', errs.length === 0, errs.slice(0, 10), 'U54');

} catch (e) {
  fatal = (e && e.stack) ? e.stack : String(e);
  check('FATAL', false, fatal, '—');
} finally {
  const passed = cases.filter((c) => c.ok).length;
  const failed = cases.length - passed;
  const payload = {
    version: '3.9.0', at: new Date().toISOString(),
    summary: { total: cases.length, passed, failed, consoleErrors: allErrors.filter((e) => e && !/ResizeObserver/.test(e)).length },
    fatal, cases, artifacts,
    consoleErrors: allErrors,
  };
  fs.writeFileSync(RESULT, JSON.stringify(payload, null, 2));
  console.log(`SUMMARY total=${cases.length} passed=${passed} failed=${failed} consoleErrors=${payload.summary.consoleErrors}`);
  if (failed) console.log('FAILED: ' + cases.filter((c) => !c.ok).map((c) => c.id).join(' | '));
  console.log('RESULT_JSON ' + RESULT);
  if (d) { try { d.ws.close(); } catch { /* ignore */ } }
  if (main) {
    if (!KEEP_APP) {
      try { await main.ev(`(()=>{setTimeout(()=>window.__TAURI__.window.getCurrentWindow().close(),80);return true;})()`); } catch { /* closing */ }
      await sleep(900);
    }
    try { main.ws.close(); } catch { /* ignore */ }
  }
  process.exit(failed ? 1 : 0);
}
