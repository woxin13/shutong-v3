// QA-only runner: executes legacy CDP scripts one by one, each with isolated prefs + CDP port.
// Writes target/qa_v60_legacy_regression.json and target/qa_v60_legacy_logs/<script>.log
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.QA_V60_PORT || 9333);
const EXE = process.env.QA_V60_EXE || path.join(ROOT, 'release/数统V3/数统V3.exe');
const LOGS = path.join(ROOT, 'target/qa_v60_legacy_logs');
fs.mkdirSync(LOGS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// qa_v40 is required to seed target/qa_v40_result.json for qa_v41's cross-script assertion.
const SCRIPTS = ['qa_v39', 'qa_v40', 'qa_v41', 'qa_v42', 'qa_v43', 'qa_v44', 'qa_v50', 'qa_v51', 'qa_v52', 'qa_v53'];
const REPORTED = new Set(['qa_v39', 'qa_v41', 'qa_v42', 'qa_v43', 'qa_v44', 'qa_v50', 'qa_v51', 'qa_v52', 'qa_v53']);

async function cdpReady() {
  for (let i = 0; i < 120; i++) {
    try {
      const arr = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      if (arr.some((t) => t.type === 'page' && /tauri\.localhost/.test(t.url))) return true;
    } catch { /* not ready */ }
    await sleep(200);
  }
  return false;
}

function killTree(pid) {
  try { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); }
  catch { try { process.kill(pid); } catch { /* ignore */ } }
}

const results = [];
for (const name of SCRIPTS) {
  const prefs = path.join(ROOT, `target/qa_v60_legacy_prefs_${name}_${process.pid}`);
  fs.mkdirSync(prefs, { recursive: true });
  const env = {
    ...process.env,
    SHUTONG_PREFS_DIR: prefs,
    WEBVIEW2_USER_DATA_FOLDER: prefs,
    QA_CDP_PORT: String(PORT),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--no-sandbox --remote-debugging-port=${PORT} --remote-allow-origins=* --user-data-dir=${prefs.replace(/\\/g, '/')}`,
  };
  let proc = null, log = '';
  try {
    proc = spawn(EXE, [], { env, cwd: ROOT, stdio: 'ignore', windowsHide: false });
    const ready = await cdpReady();
    if (!ready) throw new Error('CDP not ready');
    const res = spawnSync('node', [`tools/${name}.mjs`], { env, cwd: ROOT, encoding: 'utf8', timeout: 240000 });
    log = (res.stdout || '') + (res.stderr || '');
    fs.writeFileSync(path.join(LOGS, `${name}.log`), log);
    const version = name.replace('qa_v', 'v');
    const resultPath = path.join(ROOT, `target/qa_${version}_result.json`);
    let cases = [], errors = [];
    if (fs.existsSync(resultPath)) {
      const j = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
      cases = j.cases || []; errors = j.errors || [];
    } else {
      // Older scripts (qa_v52/qa_v53) print SUMMARY but do not write a result JSON.
      const m = /SUMMARY total=(\d+) passed=(\d+) failed=(\d+) consoleErrors=(\d+)/.exec(log);
      if (m) {
        const total = Number(m[1]), passed = Number(m[2]);
        for (let i = 0; i < total - (Number(m[3]) || 0); i++) cases.push({ id: 'C' + i, ok: true });
        for (const line of log.split('\n')) {
          const fm = /^FAIL\s+(.+)$/.exec(line);
          if (fm) cases.push({ id: fm[1].split(' :: ')[0].trim(), ok: false });
        }
        errors = Array.from({ length: Number(m[4]) }, (_, i) => 'consoleError#' + i);
      }
    }
    const fails = cases.filter((c) => !c.ok).map((c) => c.id);
    const rawErrors = errors.filter((e) => e && !/ResizeObserver/.test(String(e)));
    const entry = { name, reported: REPORTED.has(name), exitCode: res.status, total: cases.length,
      passed: cases.length - fails.length, fails, consoleErrors: rawErrors.length, errorSamples: rawErrors.slice(0, 3) };
    results.push(entry);
    console.log(`${name}: total=${entry.total} passed=${entry.passed} fails=${fails.length} consoleErrors=${rawErrors.length} exit=${res.status}`);
    if (fails.length) console.log('  FAILS: ' + fails.join(' | '));
  } catch (e) {
    results.push({ name, reported: REPORTED.has(name), exitCode: -1, total: 0, passed: 0, fails: ['RUNNER:' + String(e)], consoleErrors: 0, errorSamples: [] });
    console.log(`${name}: RUNNER ERROR ${e}`);
    fs.writeFileSync(path.join(LOGS, `${name}.log`), log + '\nRUNNER ERROR: ' + e);
  } finally {
    if (proc) killTree(proc.pid);
    await sleep(600);
    try { fs.rmSync(prefs, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
const reportedResults = results.filter((r) => r.reported);
fs.writeFileSync(path.join(ROOT, 'target/qa_v60_legacy_regression.json'), JSON.stringify({ at: new Date().toISOString(), scripts: reportedResults, all: results }, null, 2));
console.log('LEGACY REGRESSION SUMMARY ' + JSON.stringify(reportedResults.map((r) => [r.name, r.passed + '/' + r.total, r.fails.length, r.consoleErrors])));
