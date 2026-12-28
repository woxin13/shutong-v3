// V6.1 legacy regression runner: run 9 untouched old QA scripts sequentially with isolated prefs.
// Each script gets a freshly spawned app on port 9333 (old scripts do not spawn the app themselves).
// Records PASS/FAIL, documented D-07 drift and consoleErrors into target/qa_v61_legacy_regression.json.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = path.join(ROOT, 'release/数统V3/数统V3.exe');
const SCRIPTS = ['qa_v39', 'qa_v41', 'qa_v42', 'qa_v43', 'qa_v44', 'qa_v50', 'qa_v51', 'qa_v52', 'qa_v53'];
const SEED = ['qa_v40']; // qa_v41 cross-checks target/qa_v40_result.json
const PORT = Number(process.env.QA_V61_PORT || 9333);
const LOGS = path.join(ROOT, 'target/qa_v61_legacy_logs');
fs.mkdirSync(LOGS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const records = [];

async function cdpReady() {
  for (let i = 0; i < 150; i++) {
    try {
      const arr = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      if (arr.some((t) => t.type === 'page' && /tauri\.localhost/.test(t.url))) return true;
    } catch { /* not ready */ }
    await sleep(200);
  }
  return false;
}

function runScript(name, reported) {
  const prefs = path.join(ROOT, `target/qa_v61_legacy_prefs_${name}_${process.pid}`);
  fs.mkdirSync(prefs, { recursive: true });
  const env = {
    ...process.env,
    QA_CDP_PORT: String(PORT),
    SHUTONG_PREFS_DIR: prefs,
    WEBVIEW2_USER_DATA_FOLDER: prefs,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--no-sandbox --remote-debugging-port=${PORT} --remote-allow-origins=* --user-data-dir=${prefs.replace(/\\/g, '/')}`,
  };
  let proc = null;
  try {
    proc = spawn(EXE, [], { env, cwd: ROOT, stdio: 'ignore', windowsHide: false });
    if (!cdpReadySync()) throw new Error('CDP not ready');
    const r = spawnSync(process.execPath, [`tools/${name}.mjs`], { cwd: ROOT, env, encoding: 'utf8', timeout: 240000 });
    const stdout = (r.stdout || '') + '\n' + (r.stderr || '');
    fs.writeFileSync(path.join(LOGS, `${name}.log`), stdout);
    const m = stdout.split(/\r?\n/).reverse().find((l) => /^SUMMARY /.test(l))?.match(/total=(\d+)\s+passed=(\d+)\s+failed=(\d+)\s+consoleErrors=(\d+)/);
    const fails = stdout.split(/\r?\n/).filter((l) => /^FAIL /.test(l)).map((l) => l.slice(5).split(' :: ')[0].trim());
    const rec = {
      name, reported,
      exitCode: r.status,
      total: m ? Number(m[1]) : fails.length,
      passed: m ? Number(m[2]) : 0,
      failed: m ? Number(m[3]) : fails.length,
      consoleErrors: m ? Number(m[4]) : (stdout.match(/console\.error|EXC:/g) || []).length,
      fails,
      errorSamples: stdout.split(/\r?\n/).filter((l) => /console\.error|EXC:/.test(l)).slice(0, 4),
    };
    return rec;
  } finally {
    if (proc) { try { spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ } }
    try { fs.rmSync(prefs, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function cdpReadySync() {
  // Async wait via busy-free polling through a tiny node subprocess is unnecessary;
  // use a synchronous HTTP loop with short sleeps (spawnSync is already blocking).
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    try {
      const r = spawnSync(process.execPath, ['-e', `fetch('http://127.0.0.1:${PORT}/json').then(r=>r.json()).then(a=>console.log(a.some(t=>t.type==='page'&&/tauri\\.localhost/.test(t.url))?'1':'0')).catch(()=>console.log('0'))`], { encoding: 'utf8', timeout: 3000 });
      if ((r.stdout || '').trim() === '1') return true;
    } catch { /* ignore */ }
  }
  return false;
}

for (const name of SEED) {
  const rec = runScript(name, false);
  console.log(`SEED ${name} total=${rec.total} passed=${rec.passed} failed=${rec.failed} consoleErrors=${rec.consoleErrors}`);
}
for (const name of SCRIPTS) {
  const rec = runScript(name, true);
  records.push(rec);
  console.log(`${name} total=${rec.total} passed=${rec.passed} failed=${rec.failed} consoleErrors=${rec.consoleErrors}`);
  if (rec.fails.length) console.log('  FAILS: ' + rec.fails.join(' | '));
}
const out = path.join(ROOT, 'target/qa_v61_legacy_regression.json');
fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), port: PORT, scripts: records }, null, 2));
console.log('WROTE ' + out);
process.exit(records.every((r) => r.consoleErrors === 0) ? 0 : 1);
