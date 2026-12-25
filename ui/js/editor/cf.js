// Conditional formatting (F4c): pure view-model computation from backend CfRule[] + displayed rows.
// Nothing here writes to the sheet model — rules only produce a render-layer overlay.

export const CF_COLORS = {
  databar: '#2DD4BF',
  color2: ['#F8696B', '#63BE7B'],
  color3: ['#F8696B', '#FFEB84', '#63BE7B'],
  cell: '#F59E0B',
};

/** Displayed text → number. Text / blanks / error values / percentages all yield `null`. */
export function numOfDisplay(txt) {
  const s = String(txt === undefined || txt === null ? '' : txt).trim().replace(/,/g, '');
  if (!s || /^#/.test(s) || /%$/.test(s)) return null;
  return /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s) ? Number(s) : null;
}

/** `#rgb` / `#rrggbb` → `[r,g,b]` (falls back to mid grey for anything unparsable). */
export function hexToRgb(hex) {
  let s = String(hex === undefined || hex === null ? '' : hex).trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s);
  if (!m) return [136, 136, 136];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

function toHex2(n) {
  const v = Math.max(0, Math.min(255, Math.round(n)));
  return v.toString(16).padStart(2, '0');
}

/** Linear sRGB interpolation between two hex colours, `t` clamped to 0..1 → `#rrggbb`. */
export function lerpHex(a, b, t) {
  const x = Math.max(0, Math.min(1, Number.isFinite(Number(t)) ? Number(t) : 0));
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const r = ca[0] + (cb[0] - ca[0]) * x;
  const g = ca[1] + (cb[1] - ca[1]) * x;
  const bl = ca[2] + (cb[2] - ca[2]) * x;
  return '#' + toHex2(r) + toHex2(g) + toHex2(bl);
}

/** `#rrggbb` + alpha → `rgba(r,g,b,a)`. */
export function rgbaOf(hex, alpha) {
  const c = hexToRgb(hex);
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
}

/**
 * Evaluate every rule over the visible rows.
 * @param {Array} rules CfRule[] exactly as returned by the backend (0-based inclusive `range`)
 * @param {Array} rows  EditorRow[] (`rowsData`): rows[r-1].cells[c-1]
 * @returns {Map<string, {kind:'databar'|'color'|'cell', bg:string|null, bar:number|null, barColor:string|null}>}
 *          keyed by `"r:c"` (1-based).
 */
export function computeCf(rules, rows) {
  const out = new Map();
  const list = rows || [];
  const cellAt = (r, c) => {
    const row = list[r - 1];
    if (!row || !row.cells) return '';
    const v = row.cells[c - 1];
    return v === undefined || v === null ? '' : v;
  };

  for (const rule of rules || []) {
    if (!rule || !Array.isArray(rule.range) || rule.range.length !== 4) continue;
    const [r0, c0, r1, c1] = rule.range;                  // 0-based inclusive
    const nums = new Map();
    let mn = Infinity;
    let mx = -Infinity;
    for (let r = r0 + 1; r <= r1 + 1; r++) {
      for (let c = c0 + 1; c <= c1 + 1; c++) {
        const v = numOfDisplay(cellAt(r, c));
        if (v === null) continue;
        nums.set(r + ':' + c, v);
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }

    if (rule.kind === 'databar') {
      for (const [k, v] of nums) {
        const pct = mx === mn ? 100 : Math.round(((v - mn) / (mx - mn)) * 1000) / 10;
        const cur = out.get(k) || { kind: 'databar', bg: null, bar: null, barColor: null };
        cur.bar = Math.max(0, Math.min(100, pct));
        cur.barColor = rule.color || CF_COLORS.databar;
        if (!cur.bg) cur.kind = 'databar';
        out.set(k, cur);
      }
      continue;
    }

    if (rule.kind === 'color2' || rule.kind === 'color3') {
      const cs = (rule.colors && rule.colors.length) ? rule.colors : (rule.kind === 'color2' ? CF_COLORS.color2 : CF_COLORS.color3);
      const mid = (mn + mx) / 2;
      for (const [k, v] of nums) {
        let bg;
        if (mx === mn) bg = cs[0];
        else if (rule.kind === 'color2') bg = lerpHex(cs[0], cs[1], (v - mn) / (mx - mn));
        else if (v <= mid) bg = lerpHex(cs[0], cs[1], (v - mn) / ((mid - mn) || 1));
        else bg = lerpHex(cs[1], cs[2], (v - mid) / ((mx - mid) || 1));
        const cur = out.get(k) || { kind: 'color', bg: null, bar: null, barColor: null };
        cur.bg = bg;
        cur.kind = 'color';
        out.set(k, cur);
      }
      continue;
    }

    // rule.kind === 'cell' → highlight colour at 30% opacity
    if (rule.kind !== 'cell') continue;
    const cellBg = rgbaOf(rule.color || CF_COLORS.cell, 0.3);
    for (let r = r0 + 1; r <= r1 + 1; r++) {
      for (let c = c0 + 1; c <= c1 + 1; c++) {
        const k = r + ':' + c;
        const txt = cellAt(r, c);
        const v = numOfDisplay(txt);
        let hit = false;
        if (rule.op === 'dup') {
          if (String(txt === undefined || txt === null ? '' : txt).trim() !== '') {
            let n = 0;
            for (let rr = r0 + 1; rr <= r1 + 1; rr++) {
              for (let cc = c0 + 1; cc <= c1 + 1; cc++) {
                if (String(cellAt(rr, cc) === undefined || cellAt(rr, cc) === null ? '' : cellAt(rr, cc)) === String(txt === undefined || txt === null ? '' : txt)) n++;
              }
            }
            hit = n >= 2;
          }
        } else if (v !== null) {
          if (rule.op === 'gt') hit = v > rule.v1;
          else if (rule.op === 'lt') hit = v < rule.v1;
          else if (rule.op === 'eq') hit = v === rule.v1;
          else if (rule.op === 'between') hit = v >= rule.v1 && v <= rule.v2;
        }
        if (!hit) continue;
        const cur = out.get(k) || { kind: 'cell', bg: null, bar: null, barColor: null };
        cur.bg = cellBg;
        cur.kind = 'cell';
        out.set(k, cur);
      }
    }
  }
  return out;
}
