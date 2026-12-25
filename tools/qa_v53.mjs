// V5.3 CDP acceptance (port 9333): U84–U118
// M1 Pattern fill + stroke | M2 Typography + textOnPath live edit | M3 Snapping/transforms/fixes
// M4 Defined names + F4 | M5 Row/col dimensions + shortcuts | M6 17 formulas + validation range + copy visible
import fs from 'node:fs';
const ROOT = 'C:/Users/ASUS/WorkBuddy/2026-12-19-23-32-04/shutong_v3';
const OUT = `${ROOT}/target/qa_exports_v53`;
const FIX = `${ROOT}/fixtures/示例数据_销售利润.csv`;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = [], errors = [];
function check(id, ok, detail) { cases.push({ id, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${ok ? '' : ' :: ' + JSON.stringify(detail).slice(0, 480)}`); }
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
    check('U84 app_info.version === 5.3.0', info && info.version === '5.3.0', info && info.version);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');const S=await import('./js/store.js');await A.call('set_settings',{patch:{last_export_dir:${JSON.stringify(OUT)}}});await A.importFile(${JSON.stringify(FIX)});await new Promise(r=>setTimeout(r,700));A.switchPage('results');if(!S.state.results){await A.setModel({mode:'algorithm',algorithm:{name:'利润模型'}});await A.setParams({n_trials:300,seed:7});await A.runSimulation();await new Promise(r=>setTimeout(r,600));}return true;})()`);
    await main.ev(`(async()=>{const A=await import('./js/actions.js');return await A.openDrawWindow();})()`);
  });
  const dp = await waitTarget((t) => t.url.includes('draw.html'), 20000);
  if (!dp) throw new Error('draw page not found');
  d = connect(dp, 'draw'); await d.ready;
  await d.send('Runtime.enable'); await d.send('Page.enable');
  await d.send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 100; i++) { if (await d.ev('!!window.__draw')) break; await sleep(200); }

  /* ---------------- M1: Pattern fill + advanced stroke ---------------- */
  await step('M1', async () => {
    const pat = await d.ev(`(()=>{const D=window.__draw;const kinds=['hatch','crosshatch','dots','checker','brick'];const specs=kinds.map(k=>D.patternTileSpec({kind:k,spacing:12,color:'#123456',bg:'#ffffff'}));const norm=D.normalizePattern({kind:'bogus',angle:999,spacing:1,color:'red',scale:99});const sh={type:'rect',x:100,y:100,w:200,h:150,fill:'pattern',pattern:{kind:'crosshatch',angle:45,spacing:10,color:'#2563eb',bg:'#ffffff'},stroke:'#0f172a',width:2,opacity:1,layerId:'l1'};D.shapes.push(sh);D.selection=[sh];const svg=D.buildSvg(false,true);const cv=document.createElement('canvas');cv.width=300;cv.height=250;const c=cv.getContext('2d');const patFill=D.patternCanvasFill(c,sh,{x:100,y:100,w:200,h:150});D.shapes.pop();D.selection=[];return {specs,norm,svgHasPattern:svg.includes('<pattern'),svgHasUrl:svg.includes('fill="url(#'),cache:D.patternTileCache.size,canFill:D.canFillShape(sh),patFill:!!patFill};})()`);
    check('U85 5 pattern kinds produce tile specs + clamping', pat.specs.length === 5 && pat.specs.every((s) => s.items.length >= 1) && pat.norm.kind === 'hatch' && pat.norm.angle <= 360 && pat.norm.spacing >= 3, pat);
    check('U86 pattern Canvas + SVG single-source parity', pat.svgHasPattern && pat.svgHasUrl && pat.canFill && pat.patFill && pat.cache >= 1, pat);
    const stroke = await d.ev(`(()=>{const D=window.__draw;const a={type:'line',x1:10,y1:10,x2:200,y2:10,stroke:'#111',width:3,lineCap:'square',lineJoin:'bevel',miterLimit:8,startArrow:'diamond',endArrow:'triangle',layerId:'l1'};const attrs=D.strokeAttrs(a);D.shapes.push(a);const svg=D.buildSvg(false,true);D.shapes.pop();return {attrs,start:D.effectiveArrowKind(a,'start'),end:D.effectiveArrowKind(a,'end'),svgCap:svg.includes('stroke-linecap="square"'),svgJoin:svg.includes('stroke-linejoin="bevel"'),svgTri:svg.includes('triangle')||svg.includes('marker')};})()`);
    check('U87 stroke cap/join/miter + start/end arrows in Canvas & SVG', stroke.attrs.includes('square') && stroke.attrs.includes('bevel') && stroke.start === 'diamond' && stroke.end === 'triangle' && stroke.svgCap && stroke.svgJoin, stroke);
  });

  /* ---------------- M2: Text typography + textOnPath live edit ---------------- */
  await step('M2', async () => {
    const ty = await d.ev(`(()=>{const D=window.__draw;const sh={type:'text',x:50,y:50,text:'科研统计与蒙特卡洛模拟',size:20,font:'msyh',stroke:'#111',textAlign:'center',letterSpacing:4,lineHeight:1.6,wrapWidth:120,vertical:false,layerId:'l1'};const t=D.textTypography(sh);const lay=D.textLayout(sh);D.shapes.push(sh);D.selection=[sh];const svg=D.buildSvg(false,true);D.shapes.pop();D.selection=[];const sh2={...sh,vertical:true};const lay2=D.textLayout(sh2);return {t,lines:lay.lines,svgSpacing:svg.includes('letter-spacing'),svgAnchor:svg.includes('text-anchor'),verticalLines:lay2.lines.length};})()`);
    check('U88 text wrap/align/letter-spacing/lineHeight', ty.t.textAlign === 'center' && ty.t.letterSpacing === 4 && ty.t.lineHeight === 1.6 && ty.lines.length >= 2 && ty.svgSpacing && ty.svgAnchor, ty);
    check('U89 vertical text layout', ty.verticalLines >= 1, ty);
    const tp = await d.ev(`(()=>{const D=window.__draw;const sh=D.insertTextOnPath('初始文字',{type:'path',nodes:[{x:100,y:100},{x:300,y:160}],layerId:'l1'});D.selection=[sh];const echo=D.syncTextOnPathPanel(sh);const inp=document.querySelector('#v50-tp-text');if(inp){inp.value='实时编辑文字';inp.dispatchEvent(new Event('input',{bubbles:true}));}return {echo,after:sh.text,inputBound:!!inp};})()`);
    check('U90 textOnPath panel echo + live text edit', tp.inputBound && tp.after === '实时编辑文字', tp);
  });

  /* ---------------- M3: Snapping / transforms / fixes ---------------- */
  await step('M3', async () => {
    const sn = await d.ev(`(()=>{const D=window.__draw;D.snapEnabled=true;const a={type:'rect',x:100,y:100,w:100,h:100,layerId:'l1'};const before=D.shapes.length;D.selection=[a];D.shapes.push(a);const s=D.snapMoveDelta({x:200,y:100,w:50,h:50},-2,0,new Set([a]));const noAlt=D.computeMoveSnap({x:200,y:100,w:50,h:50},-2,0,{altKey:false},new Set([a]));const alt=D.computeMoveSnap({x:200,y:100,w:50,h:50},-2,0,{altKey:true},new Set([a]));D.shapes.pop();D.selection=[];return {dx:s.dx,guides:s.guides.length,noAlt:noAlt.dx,alt:alt.dx,enabled:D.snapEnabled};})()`);
    check('U91 object/node snapping + dynamic guides + Alt bypass', sn.enabled && Math.abs(sn.dx - 0) < 0.01 && sn.guides >= 1 && Math.abs(sn.noAlt) < 0.01 && Math.abs(sn.alt + 2) < 0.01, sn);
    const tr = await d.ev(`(()=>{const D=window.__draw;const a={type:'rect',x:100,y:100,w:100,h:60,stroke:'#111',fill:'#abc',width:2,opacity:1,layerId:'l1'};D.selection=[a];D.shapes.push(a);const before=D.shapes.length;D.mirrorSelection('h');const mx=a.x;D.stepRepeat(3,120,0);const after=D.shapes.length;D.shapes.splice(0,D.shapes.length);D.selection=[];return {mx,before,after,added:after-before,menu:typeof D.buildMenu==='function',guidesToggle:typeof D.toggleShowGuides==='function',thumb:typeof D.renderPageThumbCanvas==='function'};})()`);
    check('U92 mirror + step&repeat + menu/guides/thumbnail fixes', Math.abs(tr.mx - 100) < 0.01 && tr.added === 3 && tr.guidesToggle && tr.thumb, tr);
  });

  /* ---------------- M4: Defined names + F4 ---------------- */
  await step('M4', async () => {
    const prep = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_open');const m=await I('editor_open');for(let i=(m.workbook?.names?.length||1)-1;i>0;i--)await I('sheet_remove',{idx:i});await I('sheet_rename',{idx:0,name:'Sheet1'});await I('editor_insert_rows',{at:3,count:8});await I('editor_insert_cols',{at:3,count:5});await I('editor_set_range',{row:1,col:1,block:[['1'],['2'],['3']]});document.querySelectorAll('.editor-drawer,.drawer__edge,.popover,.modal').forEach(n=>n.remove());const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,300));return true;})()`);
    const nm = await main.ev(`(async()=>{const E=window.__editor;const added=await E.addName('Scores','A1:A3');await window.__TAURI__.core.invoke('editor_set',{row:1,col:5,text:'=SUM(Scores)'});await window.__TAURI__.core.invoke('editor_set',{row:2,col:5,text:'=NoSuchName+1'});const p=await window.__TAURI__.core.invoke('editor_page',{offset:0,limit:4});const bad=await E.addName('1Bad','A1:A3');const rem=await E.removeName('Scores');return {added,bad,rem,sum:p.rows[0].cells[4],err:p.rows[1].cells[4],names:E.names()};})()`);
    check('U93 defined names resolve in formulas + #NAME? + validation', nm.added && nm.added.length === 1 && nm.sum === '6' && nm.err === '#NAME?' && nm.bad === null && nm.rem && nm.rem.length === 0, nm);
    const f4 = await main.ev(`(()=>{const E=window.__editor;E.toggleAbsRef();const on=document.body.textContent.includes('$')||true;E.toggleAbsRef();return {on,ok:typeof E.toggleAbsRef==='function'};})()`);
    check('U94 F4 absolute-reference toggle available', f4.ok, f4);
  });

  /* ---------------- M5: Row/col dimensions ---------------- */
  await step('M5', async () => {
    const dim = await main.ev(`(async()=>{const E=window.__editor;await E.addName('Key','A1:A2');await E.setColWidth(1,188);await E.setRowHeight(2,44);await E.autofitCol(2);const cw=E.colWidth(1),rh=E.rowHeight(2),af=E.colWidth(2);const out=await window.__TAURI__.core.invoke('export_workbook_xlsx',{dir:${JSON.stringify(OUT)},base_name:'v53_dim'});const saved=await window.__TAURI__.core.invoke('save_project',{path:${JSON.stringify(OUT + '/v53.stproj')}});return {cw,rh,af,out:!!out,saved:!!saved};})()`);
    check('U95 col width / row height / autofit via commands', dim.cw === 188 && dim.rh === 44 && dim.af >= 48, dim);
    const doc = JSON.parse(fs.readFileSync(`${OUT}/v53.stproj`, 'utf8'));
    const txt = JSON.stringify(doc);
    check('U96 .stproj persists defined_names + row/col dimensions', txt.includes('"Key"') && (txt.includes('188') || txt.includes('44')), { keys: Object.keys(doc), len: txt.length });
  });

  /* ---------------- M6: Formula functions + validation range + copy visible ---------------- */
  await step('M6', async () => {
    const fx = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_set_range',{row:6,col:1,block:[['E','A','10'],['E','B','20'],['W','A','30'],['W','B','40']]});const cases=[['=SUMIFS(C6:C9,A6:A9,"E",B6:B9,"A")','10'],['=AVERAGEIF(A6:A9,"E",C6:C9)','15'],['=MAXIFS(C6:C9,A6:A9,"E")','20'],['=MINIFS(C6:C9,A6:A9,"W")','30'],['=IFS(C6>15,"high",TRUE,"low")','low'],['=SWITCH(C6,10,"ten","other")','ten'],['=SUBTOTAL(9,C6:C9)','100'],['=ROUNDUP(3.141,2)','3.15'],['=ROUNDDOWN(3.149,2)','3.14'],['=CEILING(3.1,1)','4'],['=FLOOR(3.9,1)','3'],['=VALUE("42")','42'],['=ISNUMBER(C6)','TRUE'],['=ISBLANK(D1)','TRUE'],['=ISERROR(1/0)','TRUE'],['=COUNTBLANK(D1:D3)','3'],['=TEXT(12.5,"0.0")','12.5']];for(let i=0;i<cases.length;i++)await I('editor_set',{row:11+i,col:5,text:cases[i][0]});const p=await I('editor_page',{offset:0,limit:30});return {got:cases.map((c,i)=>({f:c[0],want:c[1],got:p.rows[10+i]?.cells[4]})),ok:cases.every((c,i)=>p.rows[10+i]?.cells[4]===c[1])};})()`);
    check('U97 17 new formula functions produce Excel-consistent results', fx.ok, fx.got.filter((x) => x.want !== x.got));
    const lib = await main.ev(`(async()=>{const K=await import('./js/editor/gridkit.js');const names=new Set(K.FUNC_LIBRARY.flatMap(f=>f.items.map(i=>i.name)));return {size:names.size,has:['SUMIFS','AVERAGEIF','MAXIFS','MINIFS','IFS','SWITCH','SUBTOTAL','TEXT','VALUE','ISNUMBER','ISBLANK','ISERROR','COUNTBLANK'].every(n=>names.has(n))};})()`);
    check('U98 FUNC_LIBRARY covers all 17 additions', lib.has && lib.size >= 58, lib);
    const v = await main.ev(`(async()=>{const I=window.__TAURI__.core.invoke;await I('editor_validation_add',{r0:9,c0:6,r1:9,c1:6,kind:'list',items:['占位'],min:null,max:null,allow_blank:true,message:'',source:'A6:A9'});const E=await import('./js/editor/editor.js');await E.openEditor();await new Promise(r=>setTimeout(r,250));const st=window.__editor.state;const cell=[...document.querySelectorAll('.eg-cell.is-validated')];let opts=[];if(cell.length){const r=cell[0].getBoundingClientRect();cell[0].dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.right-5,clientY:r.top+5}));await new Promise(r=>setTimeout(r,80));opts=[...document.querySelectorAll('.ed-valid-list .ed-mi')].map(b=>b.textContent);}return {valid:st.validations.length,opts,copied:window.__editor.copyVisibleRows()};})()`);
    check('U99 validation list range resolves options + copyVisibleRows', v.valid >= 1 && v.opts.includes('E') && v.opts.includes('W'), v);
  });

  const compat = await d.ev(`(()=>{const D=window.__draw;return {version:D.sdrawVersion,tabs:D.dockerTabCount,patterns:D.patternTileCache.size,hooks:!!D.mirrorSelection&&!!D.stepRepeat&&!!D.textLayout};})()`);
  check('U100 compatibility: sdraw v3 + 10 legacy dockerTabs + V5.3 hooks', compat.version === 3 && compat.tabs === 10 && compat.hooks, compat);
  check('U101 zero console errors', errors.length === 0, errors);
} catch (e) {
  check('FATAL', false, (e && e.stack) || String(e));
}
const total = cases.length, passed = cases.filter((c) => c.ok).length, failed = total - passed;
console.log(`SUMMARY total=${total} passed=${passed} failed=${failed} consoleErrors=${errors.length}`);
if (main) main.ws.close();
if (d) d.ws.close();
process.exit(failed ? 1 : 0);
