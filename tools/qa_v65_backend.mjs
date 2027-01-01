// V6.5 backend verification: cargo test, i18n_tests, check_v14_compat, --version/--selftest/--guismoke.
// Zero product changes; writes target/qa_v65_backend.json.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.env.QA_V65_EXE || path.join(ROOT, 'release/数统V3/数统V3.exe');
const env = { ...process.env, PATH: '/d/qt/Tools/mingw1310_64/bin:/c/Users/ASUS/.cargo/bin:' + process.env.PATH };
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, env, encoding: 'utf8', timeout: 900000, maxBuffer: 64 * 1024 * 1024, ...opts });

const cargo = run('cargo', ['+stable-x86_64-pc-windows-gnu', 'test', '--offline']);
const cargoOut = (cargo.stdout || '') + '\n' + (cargo.stderr || '');
const results = [...cargoOut.matchAll(/test result:\s+ok\.\s+(\d+)\s+passed;\s+(\d+)\s+failed/g)];
const cargoTestCount = results.reduce((a, r) => a + Number(r[1]), 0);
const cargoTestFailedCount = results.reduce((a, r) => a + Number(r[2]), 0);
const cargoTestPassed = cargo.status === 0 && cargoTestCount >= 237 && cargoTestFailedCount === 0;

const i18n = run('cargo', ['+stable-x86_64-pc-windows-gnu', 'test', '--offline', '--test', 'i18n_tests']);
const i18nOut = (i18n.stdout || '') + '\n' + (i18n.stderr || '');
const im = i18nOut.match(/test result:\s+ok\.\s+(\d+)\s+passed;\s+(\d+)\s+failed/);
const i18nPassed = i18n.status === 0 && !!im && Number(im[1]) === 5 && Number(im[2]) === 0;

const v14 = run('python', ['tools/check_v14_compat.py']);
const v14Output = ((v14.stdout || '') + (v14.stderr || '')).trim().split(/\r?\n/).filter((l) => /V14_COMPAT/.test(l)).join(' ');
const v14CompatOk = v14.status === 0 && /V14_COMPAT OK/.test(v14Output) && /warnings=\[\]/.test(v14Output);

const ver = run(EXE, ['--version']);
const versionOut = ((ver.stdout || '') + (ver.stderr || '')).trim();
const cargoVer = ((fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8').match(/^version\s*=\s*"([^"]+)"/m) || [])[1]) || '';
const verOk = !!cargoVer && versionOut.includes(`V${cargoVer} (Aurora)`);

const self = run(EXE, ['--selftest']);
const selftestOut = ((self.stdout || '') + (self.stderr || '')).trim();
const selftestOk = self.status === 0 && /SELFTEST OK/.test(selftestOut);

const guismokeEnv = { ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--no-sandbox --disable-background-timer-throttling --disable-renderer-backgrounding' };
const gui = run(EXE, ['--guismoke'], { env: guismokeEnv, timeout: 240000 });
const guismokeOut = ((gui.stdout || '') + (gui.stderr || '')).trim();
const guismokeOk = gui.status === 0 && /GUISMOKE OK/.test(guismokeOut);

const rec = {
  at: new Date().toISOString(),
  cargoStatus: cargo.status, cargoErr: cargo.error ? String(cargo.error) : '',
  cargoTail: cargoOut.slice(-400),
  cargoTestCount, cargoTestFailedCount, cargoTestPassed,
  i18nPassed, i18nCount: im ? Number(im[1]) : 0,
  v14CompatOk, v14Output, versionOut, cargoVer, verOk,
  selftestOk, selftestOut,
  guismokeOk, guismokeOut: guismokeOut.slice(-300),
};
fs.writeFileSync(path.join(ROOT, 'target/qa_v65_backend.json'), JSON.stringify(rec, null, 2));
console.log(JSON.stringify({ cargoTestCount, cargoTestPassed, i18nPassed, v14CompatOk, verOk, selftestOk, guismokeOk, versionOut, v14Output }, null, 2));
process.exit(rec.cargoTestPassed && rec.i18nPassed && rec.v14CompatOk && rec.verOk && rec.selftestOk && rec.guismokeOk ? 0 : 1);
