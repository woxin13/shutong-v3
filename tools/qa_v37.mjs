// V3.7.0 end-to-end QA: enhanced standalone manual drawing board (11 tools + image insert,
// multi-select / marquee, resize handles, snapping & smart guides, zoom, copy/paste/duplicate,
// z-order, styles/opacity, configurable PNG/JPEG/SVG export, .sdraw v2) + 600 new algorithms (1359).
// App must be running with CDP port 9333. Exports go to target/qa_exports_v37.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const OUT = `${ROOT}/target/qa_exports_v37`;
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
  await sleep(150);
}
async function key(c, key, code, vk, modifiers = 0) {
  await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(150);
}
function newFiles(prefix, base, ext) { return fs.readdirSync(OUT).filter((f) => f.startsWith(prefix) && f.endsWith(ext) && !base.has(f)); }

const mainPage = await waitTarget((t) => String(t.url).includes('tauri.localhost') && !String(t.url).includes('draw.html'));
if (!mainPage) { console.log('FAIL no main page'); process.exit(1); }
const main = connect(mainPage, 'main');
await main.ready;
await main.send('Runtime.enable'); await main.send('Page.enable');
await main.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
const ev = main.ev;
for (let i = 0; i < 100; i++) { if (await ev(`!!(window.__TAURI__ && document.querySelector('#topbar'))`)) break; await sleep(200); }
await sleep(800);

try {
  await ev(`(async()=>{ const A=await import('./js/actions.js'); await A.call('set_settings',{patch:{last_export_dir:${JSON.stringify(OUT)}}}); return true; })()`);
  await sleep(200);

  /* ============ A. 600 new algorithms (759 -> 1359) ============ */
  const boot = await ev(`(async()=>{ const S=await import('./js/store.js'); const A=await import('./js/actions.js'); const algos=await A.call('list_algorithms'); const groups={}; for(const a of algos) groups[a.group]=(groups[a.group]||0)+1; const newer=algos.slice(759); return { v:S.state.info.version, n:algos.length, groups, newerN:newer.length, sample:newer.slice(0,3).map(a=>a.name) }; })()`);
  const g = boot.groups || {};
  check('V3.7.0 boots with 1359 built-in algorithms (759 + 600 new)', (boot.v === '3.7.0' || boot.v === '3.8.0') && boot.n === 1359 && boot.newerN === 600, boot);
  check('new algorithms expand all major groups without shrinking existing ones', (g.finance || 0) > 115 && (g.opt || 0) > 54 && (g.signal || 0) > 136 && (g.stats || 0) > 136 && (g.ml || 0) > 188 && (g.nn || 0) > 85 && (g.classic || 0) > 30 && (g.common || 0) >= 15, g);

  await ev(`(async()=>{ const A=await import('./js/actions.js'); await A.importFile(${JSON.stringify(FIXTURE)}); await new Promise(r=>setTimeout(r,900)); return true; })()`);
  await sleep(400);
  // pick a simple one-input new algorithm and actually run it
  const pickAlgo = await ev(`(async()=>{ const A=await import('./js/actions.js'); const algos=await A.call('list_algorithms'); const newer=algos.slice(759); const pick=newer.find(a=>{const ks=Object.keys(a.defaults||{}); return ks.length>=1 && ks.length<=2 && ks.every(k=>k==='x_col'||k==='y_col'||k==='window'||k==='lag'||k==='k'||k==='alpha');}) || newer[0]; return { name:pick.name, group:pick.group, defaults:pick.defaults }; })()`);
  const runNew = await ev(`(async()=>{ const A=await import('./js/actions.js'); const S=await import('./js/store.js'); A.switchPage('model'); await new Promise(r=>setTimeout(r,300)); await A.setModel({mode:'algorithm', algorithm:{name:${JSON.stringify(pickAlgo.name)}}}); await new Promise(r=>setTimeout(r,400)); await A.setParams({n_trials:1200, seed:42}); await new Promise(r=>setTimeout(r,250)); const m=S.state.model; const cat=await A.refreshAlgoMetricCatalog(); const s=await A.runSimulation(); return { algo:m.algorithm&&m.algorithm.name, rows:s&&s.n_rows, cat: cat&&cat.items?cat.items.length:(cat&&cat.length)||0 }; })()`);
  check('a new algorithm from the 600-pack loads its metadata, catalog and runs successfully', runNew.algo === pickAlgo.name && runNew.rows > 0, { pickAlgo, runNew });

  /* ============ B. enhanced standalone drawing window ============ */
  // prepare a photo png for image insertion
  const pngB64 = await ev(`(()=>{ const c=document.createElement('canvas'); c.width=320; c.height=200; const x=c.getContext('2d'); const g=x.createLinearGradient(0,0,320,200); g.addColorStop(0,'#0ea5e9'); g.addColorStop(1,'#6366f1'); x.fillStyle=g; x.fillRect(0,0,320,200); x.fillStyle='#ffffff'; x.font='28px "Microsoft YaHei UI"'; x.fillText('QA 图片 320×200',22,112); return c.toDataURL('image/png').replace(/^data:image\\/png;base64,/,''); })()`);
  const photoPath = `${OUT}/qa_v37_photo.png`;
  fs.writeFileSync(photoPath, Buffer.from(pngB64, 'base64'));

  const openRes = await ev(`(async()=>{ const A=await import('./js/actions.js'); A.switchPage('results'); await new Promise(r=>setTimeout(r,600)); document.querySelectorAll('.toast,.modal,.scrim,.drawer,.drawer__edge').forEach(n=>n.remove()); const r=await A.openDrawWindow(); return r; })()`);
  const drawT = await waitTarget((t) => String(t.url).includes('draw.html'), 15000);
  check('独立窗口做图 opens the standalone draw.html window', !!drawT && openRes && openRes.label === 'draw' && openRes.created === true, { openRes, url: drawT && drawT.url });
  if (drawT) {
    const d = connect(drawT, 'draw');
    await d.ready;
    await d.send('Runtime.enable'); await d.send('Page.enable');
    for (let i = 0; i < 60; i++) { if (await d.ev(`!!window.__draw`)) break; await sleep(200); }
    await sleep(700);
    const d0 = await d.ev(`(()=>{ const c=document.querySelector('#draw-canvas'); const r=c.getBoundingClientRect(); return { title:document.title, tools:document.querySelectorAll('.tool-btn').length, fonts:document.querySelectorAll('#font-sel option').length, rect:{x:r.x,y:r.y,w:r.width,h:r.height}, snap:document.querySelector('#snap-toggle').checked, grid:document.querySelector('#grid-toggle').checked, scale:document.querySelector('#export-scale').value, zoom:window.__draw.zoom, fillNone:document.querySelector('#fill-none').checked }; })()`);
    check('draw board boots with 11 tools, 17 fonts, snap/grid/export controls, zoom 100%', d0.title.includes('独立窗口做图') && d0.tools >= 11 && d0.fonts >= 17 && d0.snap && d0.grid && d0.scale === '2' && d0.zoom === 1 && d0.fillNone === true, d0);
    const R = d0.rect;
    const P = (fx, fy) => ({ x: R.x + R.w * fx, y: R.y + R.h * fy });
    const setTool = async (name) => { await d.ev(`document.querySelector('.tool-btn[data-tool="${name}"]').click()`); await sleep(60); };
    const boxClient = async (idx) => d.ev(`(()=>{ const s=window.__draw.shapes[${idx}]; const b=window.__draw.boxOf(s); const r=document.querySelector('#draw-canvas').getBoundingClientRect(); return { x:r.left+(b.x+b.w/2)/1600*r.width, y:r.top+(b.y+b.h/2)/1000*r.height, box:b }; })()`);
    const handleClient = async (id) => d.ev(`(()=>{ const hs=window.__draw.getHandles(); const h=hs.find(x=>x.id===${JSON.stringify(id)}); if(!h) return null; const r=document.querySelector('#draw-canvas').getBoundingClientRect(); return { x:r.left+h.x/1600*r.width, y:r.top+h.y/1000*r.height }; })()`);
    const shapeAt = async (idx) => d.ev(`(()=>{ const s=window.__draw.shapes[${idx}]; return s?JSON.parse(JSON.stringify({type:s.type,x:s.x,y:s.y,w:s.w,h:s.h,cx:s.cx,cy:s.cy,rx:s.rx,ry:s.ry,x1:s.x1,y1:s.y1,x2:s.x2,y2:s.y2,stroke:s.stroke,fill:s.fill,width:s.width,opacity:s.opacity,text:s.text})):null; })()`);

    // 1) new shapes via real mouse drags: roundrect / diamond / triangle / darrow
    await setTool('roundrect'); await drag(d, P(0.08, 0.12), P(0.22, 0.24));
    await setTool('diamond'); await drag(d, P(0.26, 0.12), P(0.38, 0.24));
    await setTool('triangle'); await drag(d, P(0.42, 0.12), P(0.54, 0.24));
    await setTool('darrow'); await drag(d, P(0.58, 0.18), P(0.72, 0.26));
    const s1 = await d.ev(`window.__draw.shapes.map(s=>s.type)`);
    check('roundrect / diamond / triangle / double-arrow tools draw their shapes', JSON.stringify(s1) === JSON.stringify(['roundrect', 'diamond', 'triangle', 'darrow']), s1);

    // 2) grid snap (arbitrary client pixel start) and Shift square constraint
    await setTool('rect');
    const rawA = { x: P(0.10, 0.32).x + 5, y: P(0.10, 0.32).y + 7 };
    const rawB = { x: P(0.20, 0.40).x + 2, y: P(0.20, 0.40).y + 9 };
    await drag(d, rawA, rawB);
    const snapSh = await shapeAt(4);
    check('grid snap aligns drawn rect to 25px grid', snapSh && snapSh.type === 'rect' && [snapSh.x, snapSh.y, snapSh.w, snapSh.h].every((v) => Math.abs(v / 25 - Math.round(v / 25)) < 1e-6), snapSh);
    const sqA = P(0.30, 0.34), sqB = { x: P(0.42, 0.34).x, y: P(0.42, 0.40).y };
    await drag(d, sqA, sqB, 7, 8);
    const sqSh = await shapeAt(5);
    check('holding Shift while dragging rect constrains to a square', sqSh && sqSh.type === 'rect' && Math.abs(Math.abs(sqSh.w) - Math.abs(sqSh.h)) < 0.6, sqSh);

    // 3) text tool
    await setTool('text');
    await clickAt(d, P(0.74, 0.62).x, P(0.74, 0.62).y);
    await sleep(300);
    const taOk = await d.ev(`!document.querySelector('#draw-text-editor').hidden`);
    await d.ev(`(()=>{ const ta=document.querySelector('#draw-text-editor'); ta.value='V3.7 手动绘图'; ta.dispatchEvent(new Event('input',{bubbles:true})); ta.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true})); return true; })()`);
    await sleep(450);
    const textSh = await d.ev(`window.__draw.shapes.map(s=>s.type+':'+(s.text||'')).find(x=>x.startsWith('text:'))`);
    check('text tool edits multi-character CJK text', taOk && textSh === 'text:V3.7 手动绘图', { taOk, textSh });

    // 4) select single shape -> 8 resize handles -> drag SE handle to resize
    await setTool('select');
    const sqC = await boxClient(5);
    await clickAt(d, sqC.x, sqC.y);
    const selInfo = await d.ev(`({ n: window.__draw.selection.length, handles: window.__draw.getHandles().length, type: window.__draw.selected && window.__draw.selected.type })`);
    const hSE = await handleClient('se');
    await drag(d, hSE, { x: hSE.x + 80, y: hSE.y + 50 });
    const sqAfter = await shapeAt(5);
    check('single selection exposes 8 resize handles and SE handle resizes the rect', selInfo.n === 1 && selInfo.handles === 8 && sqAfter.w > sqSh.w + 20 && sqAfter.h > sqSh.h + 10, { selInfo, before: sqSh, after: sqAfter });

    // 5) multi-select (click + Shift click) and move both together
    const rrC = await boxClient(0), dmC = await boxClient(1);
    await clickAt(d, rrC.x, rrC.y);
    await clickAt(d, dmC.x, dmC.y, 8);
    const multiSel = await d.ev(`({ n: window.__draw.selection.length, types: window.__draw.selection.map(s=>s.type) })`);
    const b0a = await shapeAt(0), b1a = await shapeAt(1);
    const dmAfterSel = await boxClient(0);
    await drag(d, dmAfterSel, { x: dmAfterSel.x + 64, y: dmAfterSel.y + 36 });
    const b0b = await shapeAt(0), b1b = await shapeAt(1);
    const dx0 = b0b.x - b0a.x, dy0 = b0b.y - b0a.y, dx1 = b1b.x - b1a.x, dy1 = b1b.y - b1a.y;
    check('Shift-click multi-selects shapes and dragging moves all of them equally', multiSel.n === 2 && dx0 > 10 && dy0 > 5 && Math.abs(dx0 - dx1) < 0.01 && Math.abs(dy0 - dy1) < 0.01, { multiSel, dx0, dy0, dx1, dy1 });

    // 6) copy / paste / duplicate
    const countsBefore = await d.ev(`window.__draw.shapes.length`);
    await d.ev(`document.querySelector('#btn-duplicate').click()`); await sleep(250);
    const cDup = await d.ev(`window.__draw.shapes.length`);
    await d.ev(`document.querySelector('#btn-copy').click()`); await sleep(150);
    await d.ev(`document.querySelector('#btn-paste').click()`); await sleep(250);
    const cPaste = await d.ev(`window.__draw.shapes.length`);
    check('duplicate and copy/paste add objects by the size of the selection', cDup === countsBefore + 2 && cPaste === countsBefore + 4, { countsBefore, cDup, cPaste });

    // 7) z-order on triangle
    const triC = await boxClient(2);
    await clickAt(d, triC.x, triC.y);
    await d.ev(`document.querySelector('#btn-z-top').click()`); await sleep(200);
    const zTop = await d.ev(`(()=>{ const a=window.__draw.shapes; return { last:a[a.length-1].type, sel:window.__draw.selection.length }; })()`);
    await d.ev(`document.querySelector('#btn-z-bottom').click()`); await sleep(200);
    const zBot = await d.ev(`(()=>{ const a=window.__draw.shapes; return { first:a[0].type }; })()`);
    check('bring-to-front / send-to-back reorder the selected shape', zTop.last === 'triangle' && zBot.first === 'triangle', { zTop, zBot });

    // 8) marquee selection + arrow-key nudge
    await key(d, 'Escape', 'Escape', 27);
    await clickAt(d, P(0.02, 0.03).x, P(0.02, 0.03).y);
    await drag(d, P(0.02, 0.03), P(0.92, 0.34), 6);
    const mqSel = await d.ev(`window.__draw.selection.length`);
    check('marquee drag selects all shapes inside the rectangle', mqSel >= 3, { mqSel });
    const triC2 = await boxClient(2);
    await clickAt(d, triC2.x, triC2.y);
    const triB = await shapeAt(2);
    await key(d, 'ArrowRight', 'ArrowRight', 39);
    const tri1 = await shapeAt(2);
    await key(d, 'ArrowDown', 'ArrowDown', 40, 8);
    const tri2 = await shapeAt(2);
    check('arrow keys nudge the selected shape (1px, Shift = 10px)', Math.abs(tri1.x - triB.x - 1) < 0.01 && Math.abs(tri2.y - tri1.y - 10) < 0.01, { before: triB.x, x1: tri1.x, y1: tri1.y, y2: tri2.y });

    // 9) style edits apply to selected shape: fill, stroke, opacity, width
    await clickAt(d, triC2.x, triC2.y);
    await d.ev(`(()=>{ const el=document.querySelector('#fill-none'); el.checked=false; el.dispatchEvent(new Event('change',{bubbles:true})); const f=document.querySelector('#fill-color'); f.value='#fde68a'; f.dispatchEvent(new Event('input',{bubbles:true})); f.dispatchEvent(new Event('change',{bubbles:true})); const s=document.querySelector('#stroke-color'); s.value='#dc2626'; s.dispatchEvent(new Event('input',{bubbles:true})); s.dispatchEvent(new Event('change',{bubbles:true})); const o=document.querySelector('#opacity'); o.value='60'; o.dispatchEvent(new Event('input',{bubbles:true})); o.dispatchEvent(new Event('change',{bubbles:true})); const w=document.querySelector('#line-width'); w.value='6'; w.dispatchEvent(new Event('input',{bubbles:true})); w.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
    await sleep(300);
    const styled = await shapeAt(2);
    check('fill / stroke / opacity / line-width changes apply to the selected shape', styled.fill === '#fde68a' && styled.stroke === '#dc2626' && Math.abs(styled.opacity - 0.6) < 0.01 && styled.width === 6, styled);

    // 10) zoom controls
    const wBefore = await d.ev(`document.querySelector('#draw-canvas').getBoundingClientRect().width`);
    await d.ev(`document.querySelector('#btn-zoom-in').click()`); await sleep(200);
    await d.ev(`document.querySelector('#btn-zoom-in').click()`); await sleep(250);
    const zoomInfo = await d.ev(`(()=>{ const dr=window.__draw; return { zoom:dr.zoom, w:document.querySelector('#draw-canvas').getBoundingClientRect().width, label:document.querySelector('#zoom-val').textContent }; })()`);
    await d.ev(`document.querySelector('#btn-zoom-fit').click()`); await sleep(250);
    const zoomFit = await d.ev(`({ zoom: window.__draw.zoom, w: document.querySelector('#draw-canvas').getBoundingClientRect().width })`);
    check('zoom in enlarges the board and Fit restores 100%', zoomInfo.zoom > 1.5 && zoomInfo.w > wBefore * 1.5 && zoomFit.zoom === 1 && Math.abs(zoomFit.w - wBefore) < 1, { wBefore, zoomInfo, zoomFit });

    // 11) insert image
    await d.ev(`window.__draw.insertImage(${JSON.stringify(photoPath)})`);
    await sleep(900);
    const imgSh = await d.ev(`(()=>{ const s=window.__draw.shapes[window.__draw.shapes.length-1]; return s?{type:s.type,w:s.w,h:s.h,hasSrc:typeof s.src==='string'&&s.src.startsWith('data:image/png;base64,')}:null; })()`);
    check('insert image places an aspect-fit image object on the canvas', imgSh && imgSh.type === 'image' && imgSh.hasSrc && imgSh.w <= 760 && imgSh.h <= 560 && Math.abs(imgSh.w / imgSh.h - 1.6) < 0.02, imgSh);

    // 12) export settings: transparent PNG 1x (1600x1000), SVG with image, JPEG 2x
    const beforeExp = new Set(fs.readdirSync(OUT));
    await d.ev(`(()=>{ const sc=document.querySelector('#export-scale'); sc.value='1'; sc.dispatchEvent(new Event('change',{bubbles:true})); const g=document.querySelector('#export-grid'); g.checked=false; g.dispatchEvent(new Event('change',{bubbles:true})); const t=document.querySelector('#export-transparent'); t.checked=true; t.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
    await d.ev(`document.querySelector('#btn-export-png').click()`);
    await sleep(1700);
    const pngs = newFiles('数统绘图_', beforeExp, '.png');
    let pngDims = null, pngColorType = -1;
    if (pngs.length) { const b = fs.readFileSync(path.join(OUT, pngs[0])); pngDims = { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; pngColorType = b[25]; }
    check('PNG export honors scale 1x + transparent (1600x1000 RGBA, no grid)', pngs.length >= 1 && pngDims && pngDims.w === 1600 && pngDims.h === 1000 && pngColorType === 6, { pngs, pngDims, pngColorType });
    const beforeSvg = new Set(fs.readdirSync(OUT));
    await d.ev(`(()=>{ const sc=document.querySelector('#export-scale'); sc.value='2'; sc.dispatchEvent(new Event('change',{bubbles:true})); const g=document.querySelector('#export-grid'); g.checked=true; g.dispatchEvent(new Event('change',{bubbles:true})); const t=document.querySelector('#export-transparent'); t.checked=false; t.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
    await d.ev(`document.querySelector('#btn-export-svg').click()`);
    await sleep(1100);
    const svgs = newFiles('数统绘图_', beforeSvg, '.svg');
    let svgOk = false, svgMeta = {};
    if (svgs.length) {
      const s = fs.readFileSync(path.join(OUT, svgs[0]), 'utf8');
      svgMeta = { len: s.length, img: s.includes('<image'), txt: s.includes('V3.7 手动绘图'), poly: s.includes('<polygon'), grid: s.includes('<line x1='), bg: s.includes('fill="#ffffff"') };
      svgOk = s.includes('<svg') && svgMeta.img && svgMeta.txt && svgMeta.poly && svgMeta.grid;
    }
    check('SVG export is vector and includes image, shapes, text and grid', svgOk, { svgs, svgMeta });
    const beforeJpg = new Set(fs.readdirSync(OUT));
    await d.ev(`document.querySelector('#btn-export-jpg').click()`);
    await sleep(1700);
    const jpgs = newFiles('数统绘图_', beforeJpg, '.jpg');
    let jpgOk = false;
    if (jpgs.length) { const b = fs.readFileSync(path.join(OUT, jpgs[0])); jpgOk = b[0] === 0xFF && b[1] === 0xD8 && b.length > 8000; }
    check('JPEG export writes a non-empty JPEG file', jpgOk, { jpgs });

    // 13) project v2 save/open via backend + delete/undo
    const nShapes = await d.ev(`window.__draw.shapes.length`);
    const projPath = `${OUT}/draw_v37.sdraw`;
    const pl = await d.ev(`(async()=>{ const content=window.__draw.projectJson(); const j=JSON.parse(content); const sv=await window.__TAURI__.core.invoke('save_draw_project',{path:${JSON.stringify(projPath)}, content}); const op=await window.__TAURI__.core.invoke('open_draw_project',{path:${JSON.stringify(projPath)}}); const j2=JSON.parse(op.content); return { version:j.version, n:j.shapes.length, saved:sv.path, reopened:j2.shapes.length, snap:j.snap }; })()`);
    check('.sdraw project v2 saves/opens with snap + shapes (including image)', pl.version === 2 && pl.n === nShapes && pl.reopened === nShapes && pl.snap === true && fs.existsSync(projPath), pl);

    const triC3 = await boxClient(2);
    await clickAt(d, triC3.x, triC3.y);
    const cntBeforeDel = await d.ev(`window.__draw.shapes.length`);
    await d.ev(`document.querySelector('#btn-delete').click()`); await sleep(200);
    const cntAfterDel = await d.ev(`window.__draw.shapes.length`);
    await d.ev(`document.querySelector('#btn-undo').click()`); await sleep(250);
    const cntAfterUndo = await d.ev(`window.__draw.shapes.length`);
    await d.ev(`document.querySelector('#btn-redo').click()`); await sleep(250);
    const cntAfterRedo = await d.ev(`window.__draw.shapes.length`);
    check('delete removes selection; undo restores it; redo re-applies', cntAfterDel === cntBeforeDel - 1 && cntAfterUndo === cntBeforeDel && cntAfterRedo === cntBeforeDel - 1, { cntBeforeDel, cntAfterDel, cntAfterUndo, cntAfterRedo });

    // 14) close window; main responsive
    try { await d.ev(`(()=>{ setTimeout(()=>window.__TAURI__.window.getCurrentWindow().close(), 60); return true; })()`); } catch { /* closed */ }
    await sleep(1500);
    const afterClose = (await targets()).filter((t) => t.type === 'page' && String(t.url).includes('draw.html'));
    const mainAlive = await ev(`(async()=>{ const i=await window.__TAURI__.core.invoke('app_info'); return i && i.version; })()`);
    check('closing the draw window leaves main window responsive', afterClose.length === 0 && (mainAlive === '3.7.0' || mainAlive === '3.8.0'), { afterClose: afterClose.length, mainAlive });
    allErrors.push(...d.errors);
    try { d.ws.close(); } catch { /* ignore */ }
  }

  /* ============ C. console errors ============ */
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
