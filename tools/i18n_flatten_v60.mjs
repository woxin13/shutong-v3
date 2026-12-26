#!/usr/bin/env node
// V6.0 T01: idempotently inline i18n_xl.js / i18n_cdr.js entries into i18n.js BASE.zh / BASE.en.
// Sentinel /* V6.0-XL */ marks the start of the V6.0 appended region in both BASE blocks.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_FILE = path.join(ROOT, 'ui/js/i18n.js');
const START_SENTINEL = '/* V6.0-XL */';
const FRAGMENTS = [
  { rel: 'ui/js/i18n_xl.js', sentinel: '/* V6.0-XL */' },
  { rel: 'ui/js/i18n_cdr.js', sentinel: '/* V6.0-CDR */' },
];

/** Replace comments with equal-length spaces so character offsets stay valid. */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

/** Parse `'key': 'value'` pairs, mirroring extract_keys in tests/i18n_tests.rs. */
function parseEntries(src) {
  const chars = [...src];
  const out = [];
  let i = 0;
  while (i < chars.length) {
    if (chars[i] !== "'") { i += 1; continue; }
    let j = i + 1;
    while (j < chars.length && chars[j] !== "'" && chars[j] !== '\n') j += 1;
    if (j >= chars.length || chars[j] !== "'") { i += 1; continue; }
    const key = chars.slice(i + 1, j).join('');
    let k = j + 1;
    while (k < chars.length && (chars[k] === ' ' || chars[k] === '\t')) k += 1;
    if (k >= chars.length || chars[k] !== ':') { i = j + 1; continue; }
    k += 1;
    while (k < chars.length && (chars[k] === ' ' || chars[k] === '\t')) k += 1;
    if (k >= chars.length || chars[k] !== "'") { i = j + 1; continue; }
    const valStart = k + 1;
    let m = valStart;
    while (m < chars.length && chars[m] !== '\n') {
      if (chars[m] === '\\' && m + 1 < chars.length) { m += 2; continue; }
      if (chars[m] === "'") break;
      m += 1;
    }
    if (m >= chars.length || chars[m] !== "'") { i = j + 1; continue; }
    let value = '';
    for (let p = valStart; p < m; p += 1) {
      if (chars[p] === '\\' && p + 1 < m) { p += 1; value += chars[p]; }
      else value += chars[p];
    }
    out.push({ key, value, valStart, valEnd: m });
    i = m + 1;
  }
  return out;
}

function escapeValue(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' ');
}

function quote(s) {
  return "'" + escapeValue(s) + "'";
}

/** Read zh/en entries of one fragment file (missing file => empty entries). */
function readFragment(rel) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return { zh: [], en: [] };
  const src = stripComments(fs.readFileSync(p, 'utf8'));
  const zhAt = src.indexOf('zh: {');
  const enAt = src.indexOf('en: {');
  if (zhAt < 0 || enAt < zhAt) return { zh: [], en: [] };
  return {
    zh: parseEntries(src.slice(zhAt + 5, enAt)),
    en: parseEntries(src.slice(enAt + 5)),
  };
}

/** Overwrite keys already in head; append remaining keys grouped by fragment sentinel. */
function mergeSection(section, groups) {
  const closeAt = section.lastIndexOf('\n  },');
  if (closeAt < 0) throw new Error('cannot locate BASE block closing brace');
  const body = section.slice(0, closeAt);
  const tail = section.slice(closeAt);
  const cut = body.indexOf(START_SENTINEL);
  let head = (cut >= 0 ? body.slice(0, cut) : body).replace(/[ \t\r\n]+$/, '') + '\n';

  const existing = new Map(parseEntries(stripComments(head)).map((e) => [e.key, e]));
  const edits = [];
  const appendedByGroup = groups.map(() => []);
  groups.forEach((g, gi) => {
    for (const e of g.entries) {
      const prev = existing.get(e.key);
      if (prev) {
        edits.push({ start: prev.valStart, end: prev.valEnd, value: escapeValue(e.value) });
      } else {
        appendedByGroup[gi].push(e);
      }
    }
  });
  edits.sort((a, b) => b.start - a.start);
  for (const ed of edits) head = head.slice(0, ed.start) + ed.value + head.slice(ed.end);

  let out = head;
  groups.forEach((g, gi) => {
    out += `    ${g.sentinel}\n`;
    for (const e of appendedByGroup[gi]) out += `    ${quote(e.key)}: ${quote(e.value)},\n`;
  });
  return out.replace(/\n+$/, '') + tail;
}

function main() {
  const fragments = FRAGMENTS.map((f) => ({ sentinel: f.sentinel, data: readFragment(f.rel) }));
  const src = fs.readFileSync(BASE_FILE, 'utf8');
  const baseAt = src.indexOf('const BASE = {');
  const dictAt = src.indexOf('const DICT = {', baseAt + 1);
  if (baseAt < 0 || dictAt < 0) throw new Error('i18n.js must define BASE before DICT');
  const base = src.slice(baseAt, dictAt);
  const zhAt = base.indexOf('zh: {');
  const enAt = base.indexOf('en: {', zhAt + 5);
  if (zhAt < 0 || enAt < 0) throw new Error('i18n.js BASE must contain literal zh: { and en: {');

  const groupsZh = fragments.map((f) => ({ sentinel: f.sentinel, entries: f.data.zh }));
  const groupsEn = fragments.map((f) => ({ sentinel: f.sentinel, entries: f.data.en }));
  const rebuilt = src.slice(0, baseAt)
    + mergeSection(base.slice(0, enAt), groupsZh)
    + mergeSection(base.slice(enAt), groupsEn)
    + src.slice(dictAt);

  if (rebuilt !== src) {
    fs.writeFileSync(BASE_FILE, rebuilt, 'utf8');
    console.log('i18n_flatten_v60: updated ui/js/i18n.js');
  } else {
    console.log('i18n_flatten_v60: already up to date');
  }
}

main();
