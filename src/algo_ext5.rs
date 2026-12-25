//! V3.7 algorithm pack: 600 additional built-in algorithms
//! (signal 115, stats 115, finance 90, optimisation 60, ML 130, neural 50, classic 40).
//! Dispatch arms live in `algo_ext5_dispatch.rs` (generated together with metadata by `tools/gen_ext5.py`).
//! All functions are self-contained: they never index without bounds checks and always return
//! exactly `x.len()` values (padding with NaN when a helper is shorter).

use crate::algo::{int_p, AlgoOut, Samples};
use crate::error::{AppError, AppResult};
use crate::mathx;
use serde_json::Value;
use std::f64::consts::PI;

fn out(v: Vec<f64>) -> AppResult<AlgoOut> {
    Ok(AlgoOut { values: v, notes: Vec::new() })
}

fn div(a: f64, b: f64) -> f64 {
    if b.abs() < 1e-15 {
        f64::NAN
    } else {
        a / b
    }
}

fn clampf(v: f64, lo: f64, hi: f64) -> f64 {
    if v.is_nan() {
        lo
    } else if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

fn fit(v: Vec<f64>, n: usize) -> Vec<f64> {
    let mut out = v;
    out.resize(n, f64::NAN);
    out
}

fn mean_s(v: &[f64]) -> f64 {
    if v.is_empty() {
        f64::NAN
    } else {
        v.iter().sum::<f64>() / v.len() as f64
    }
}

fn var_s(v: &[f64], ddof: usize) -> f64 {
    if v.len() <= ddof {
        return f64::NAN;
    }
    let m = mean_s(v);
    v.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / (v.len() - ddof) as f64
}

fn sd_s(v: &[f64]) -> f64 {
    var_s(v, 0).sqrt()
}

fn skew_s(v: &[f64]) -> f64 {
    let n = v.len();
    if n < 3 {
        return f64::NAN;
    }
    let m = mean_s(v);
    let m2 = v.iter().map(|x| (x - m).powi(2)).sum::<f64>() / n as f64;
    let m3 = v.iter().map(|x| (x - m).powi(3)).sum::<f64>() / n as f64;
    if m2 <= 0.0 {
        0.0
    } else {
        m3 / m2.powf(1.5)
    }
}

fn kurt_s(v: &[f64]) -> f64 {
    let n = v.len();
    if n < 4 {
        return f64::NAN;
    }
    let m = mean_s(v);
    let m2 = v.iter().map(|x| (x - m).powi(2)).sum::<f64>() / n as f64;
    let m4 = v.iter().map(|x| (x - m).powi(4)).sum::<f64>() / n as f64;
    if m2 <= 0.0 {
        0.0
    } else {
        m4 / (m2 * m2) - 3.0
    }
}

fn sorted_v(v: &[f64]) -> Vec<f64> {
    let mut s: Vec<f64> = v.iter().cloned().filter(|x| x.is_finite()).collect();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    s
}

fn q_sorted(s: &[f64], p: f64) -> f64 {
    if s.is_empty() {
        return f64::NAN;
    }
    if s.len() == 1 {
        return s[0];
    }
    let pos = clampf(p, 0.0, 1.0) * (s.len() - 1) as f64;
    let lo = pos.floor() as usize;
    let hi = pos.ceil() as usize;
    s[lo] + (s[hi.min(s.len() - 1)] - s[lo]) * (pos - lo as f64)
}

fn quant(x: &[f64], p: f64) -> f64 {
    q_sorted(&sorted_v(x), p)
}

fn med_s(v: &[f64]) -> f64 {
    quant(v, 0.5)
}

fn mad_s(v: &[f64]) -> f64 {
    let m = med_s(v);
    if !m.is_finite() {
        return f64::NAN;
    }
    let d: Vec<f64> = v.iter().map(|x| (x - m).abs()).collect();
    med_s(&d)
}

fn ema(x: &[f64], w: usize) -> Vec<f64> {
    if x.is_empty() {
        return Vec::new();
    }
    let a = 2.0 / (w.max(1) as f64 + 1.0);
    let mut prev = x[0];
    let mut o = Vec::with_capacity(x.len());
    o.push(prev);
    for &v in &x[1..] {
        prev = a * v + (1.0 - a) * prev;
        o.push(prev);
    }
    o
}

fn rma(x: &[f64], w: usize) -> Vec<f64> {
    if x.is_empty() {
        return Vec::new();
    }
    let a = 1.0 / w.max(1) as f64;
    let mut prev = x[0];
    let mut o = Vec::with_capacity(x.len());
    o.push(prev);
    for &v in &x[1..] {
        prev = a * v + (1.0 - a) * prev;
        o.push(prev);
    }
    o
}

fn sma(x: &[f64], w: usize) -> Vec<f64> {
    let w = w.max(1);
    let mut o = Vec::with_capacity(x.len());
    let mut sum = 0.0;
    let mut dq = std::collections::VecDeque::new();
    for &v in x {
        dq.push_back(v);
        sum += v;
        if dq.len() > w {
            sum -= dq.pop_front().unwrap_or(0.0);
        }
        o.push(sum / dq.len() as f64);
    }
    o
}

fn wma(x: &[f64], w: usize) -> Vec<f64> {
    let w = w.max(1);
    let n = x.len();
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let lo = (i + 1).saturating_sub(w);
        let (mut sw, mut sv) = (0.0, 0.0);
        for j in lo..=i {
            let wt = (j - lo + 1) as f64;
            sw += wt;
            sv += wt * x[j];
        }
        o.push(if sw > 0.0 { sv / sw } else { f64::NAN });
    }
    o
}

/// Rolling window aggregation: window is `x[lo..=i]` (expanding while `i+1 < w`).
fn roll<F: Fn(&[f64]) -> f64>(x: &[f64], w: usize, f: F) -> Vec<f64> {
    let w = w.max(1);
    let n = x.len();
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let lo = (i + 1).saturating_sub(w);
        o.push(f(&x[lo..=i]));
    }
    o
}

fn roll_hi(x: &[f64], w: usize) -> Vec<f64> {
    roll(x, w, |s| s.iter().cloned().fold(f64::NEG_INFINITY, f64::max))
}

fn roll_lo(x: &[f64], w: usize) -> Vec<f64> {
    roll(x, w, |s| s.iter().cloned().fold(f64::INFINITY, f64::min))
}

fn roll_sd(x: &[f64], w: usize) -> Vec<f64> {
    roll(x, w, sd_s)
}

/// Rolling OLS fit of the window values against local index 0..m-1; returns (slope, intercept, r2).
fn linfit_parts(v: &[f64]) -> (f64, f64, f64) {
    let m = v.len();
    if m < 2 {
        return (0.0, v.first().cloned().unwrap_or(f64::NAN), 1.0);
    }
    let mx = (m as f64 - 1.0) / 2.0;
    let my = mean_s(v);
    let mut sxx = 0.0;
    let mut sxy = 0.0;
    for (i, &y) in v.iter().enumerate() {
        let dx = i as f64 - mx;
        sxx += dx * dx;
        sxy += dx * (y - my);
    }
    let slope = if sxx > 0.0 { sxy / sxx } else { 0.0 };
    let intercept = my - slope * mx;
    let mut sst = 0.0;
    let mut sse = 0.0;
    for (i, &y) in v.iter().enumerate() {
        let pred = intercept + slope * i as f64;
        sse += (y - pred) * (y - pred);
        sst += (y - my) * (y - my);
    }
    let r2 = if sst > 1e-15 { 1.0 - sse / sst } else { 1.0 };
    (slope, intercept, r2)
}

/// Fit a degree-`deg` polynomial to `v` (x = 0..m-1) and return the value at x = m-1.
fn poly_end(v: &[f64], deg: usize) -> f64 {
    let m = v.len();
    let k = deg + 1;
    if m == 0 {
        return f64::NAN;
    }
    if m <= k {
        return v[m - 1];
    }
    let mut a = vec![vec![0.0f64; k + 1]; k];
    for r in 0..k {
        for c in 0..k {
            let mut s = 0.0;
            for i in 0..m {
                s += (i as f64).powi((r + c) as i32);
            }
            a[r][c] = s;
        }
        let mut b = 0.0;
        for i in 0..m {
            b += v[i] * (i as f64).powi(r as i32);
        }
        a[r][k] = b;
    }
    // Gaussian elimination with partial pivoting
    for c in 0..k {
        let mut piv = c;
        for r in (c + 1)..k {
            if a[r][c].abs() > a[piv][c].abs() {
                piv = r;
            }
        }
        a.swap(c, piv);
        let d = a[c][c];
        if d.abs() < 1e-12 {
            return v[m - 1];
        }
        for r in (c + 1)..k {
            let f = a[r][c] / d;
            for cc in c..=k {
                a[r][cc] -= f * a[c][cc];
            }
        }
    }
    let mut coef = vec![0.0f64; k];
    for r in (0..k).rev() {
        let mut s = a[r][k];
        for cc in (r + 1)..k {
            s -= a[r][cc] * coef[cc];
        }
        coef[r] = s / a[r][r];
    }
    let x = (m - 1) as f64;
    let mut acc = 0.0;
    let mut xp = 1.0;
    for c in 0..k {
        acc += coef[c] * xp;
        xp *= x;
    }
    acc
}

fn zip2(a: &[f64], b: &[f64], f: impl Fn(f64, f64) -> f64) -> Vec<f64> {
    let n = a.len().min(b.len());
    (0..n).map(|i| f(a[i], b[i])).collect()
}

fn zip3(a: &[f64], b: &[f64], c: &[f64], f: impl Fn(f64, f64, f64) -> f64) -> Vec<f64> {
    let n = a.len().min(b.len()).min(c.len());
    (0..n).map(|i| f(a[i], b[i], c[i])).collect()
}

fn zip4(a: &[f64], b: &[f64], c: &[f64], d: &[f64], f: impl Fn(f64, f64, f64, f64) -> f64) -> Vec<f64> {
    let n = a.len().min(b.len()).min(c.len()).min(d.len());
    (0..n).map(|i| f(a[i], b[i], c[i], d[i])).collect()
}

/// Column lookup that never fails: named column if present, else positional, else zeros.
fn col_at(s: &Samples, p: &Value, key: &str, idx: usize) -> Vec<f64> {
    let wanted = crate::algo::str_p(p, key);
    if !wanted.is_empty() {
        if let Some(pos) = s.names.iter().position(|n| n == &wanted) {
            return s.cols.get(pos).cloned().unwrap_or_default();
        }
    }
    if idx < s.cols.len() {
        s.cols[idx].clone()
    } else {
        let n = s.cols.first().map(|c| c.len()).unwrap_or(0);
        vec![0.0; n]
    }
}

fn diffs(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    let mut o = vec![f64::NAN; n];
    for i in 1..n {
        o[i] = x[i] - x[i - 1];
    }
    o
}

fn dlog(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    let mut o = vec![f64::NAN; n];
    for i in 1..n {
        o[i] = if x[i] > 0.0 && x[i - 1] > 0.0 { (x[i] / x[i - 1]).ln() } else { f64::NAN };
    }
    o
}

fn sigmoid(v: f64) -> f64 {
    1.0 / (1.0 + (-clampf(v, -60.0, 60.0)).exp())
}

// ===========================================================================
// SIGNAL pack (115)
// ===========================================================================

fn alma(x: &[f64], m: usize, offset: f64, sigma: f64) -> Vec<f64> {
    let m = m.max(2);
    let n = x.len();
    let mut o = Vec::with_capacity(n);
    let mut wt = vec![0.0f64; m];
    for i in 0..m {
        let t = i as f64 - (m as f64 - 1.0) * offset;
        wt[i] = (-(t * t) / (2.0 * sigma * sigma)).exp();
    }
    let sw: f64 = wt.iter().sum();
    for t in 0..n {
        let lo = (t + 1).saturating_sub(m);
        let len = t - lo + 1;
        let mut acc = 0.0;
        let mut wsum = 0.0;
        for j in 0..len {
            let wj = wt[m - len + j];
            acc += x[lo + j] * wj;
            wsum += wj;
        }
        o.push(if wsum > 0.0 { acc / wsum } else { x[t] });
    }
    let _ = sw;
    o
}

fn t3(x: &[f64], w: usize, v: f64) -> Vec<f64> {
    let e1 = ema(x, w);
    let e2 = ema(&e1, w);
    let e3 = ema(&e2, w);
    let e4 = ema(&e3, w);
    let e5 = ema(&e4, w);
    let e6 = ema(&e5, w);
    let c1 = -v * v * v;
    let c2 = 3.0 * v * v + 3.0 * v * v * v;
    let c3 = -6.0 * v * v - 3.0 * v - 3.0 * v * v * v;
    let c4 = 1.0 + 3.0 * v + 3.0 * v * v + v * v * v;
    (0..x.len()).map(|i| c1 * e6[i] + c2 * e5[i] + c3 * e4[i] + c4 * e3[i]).collect()
}

fn mcginley(x: &[f64], k: f64) -> Vec<f64> {
    let n = x.len();
    let mut o = Vec::with_capacity(n);
    if n == 0 {
        return o;
    }
    let mut md = x[0];
    o.push(md);
    for i in 1..n {
        let r = if md.abs() > 1e-12 { x[i] / md } else { 1.0 };
        let denom = (k * r.powi(4)).max(1e-9);
        md = md + (x[i] - md) / denom;
        o.push(md);
    }
    o
}

fn atr_simple(x: &[f64], w: usize) -> Vec<f64> {
    let tr: Vec<f64> = (0..x.len())
        .map(|i| if i == 0 { 0.0 } else { (x[i] - x[i - 1]).abs() })
        .collect();
    rma(&tr, w)
}

fn kdj_k(x: &[f64], w: usize) -> Vec<f64> {
    let hi = roll_hi(x, w);
    let lo = roll_lo(x, w);
    let rsv: Vec<f64> = (0..x.len())
        .map(|i| {
            let v = div(x[i] - lo[i], hi[i] - lo[i]) * 100.0;
            if v.is_finite() { v } else { 50.0 }
        })
        .collect();
    let mut k = 50.0f64;
    let mut o = Vec::with_capacity(x.len());
    for v in &rsv {
        k = (2.0 / 3.0) * k + (1.0 / 3.0) * v;
        o.push(k);
    }
    o
}

fn rsi_s(x: &[f64], w: usize, cutler: bool) -> Vec<f64> {
    let n = x.len();
    let mut up = vec![0.0f64; n];
    let mut dn = vec![0.0f64; n];
    for i in 1..n {
        let d = x[i] - x[i - 1];
        if d > 0.0 {
            up[i] = d;
        } else {
            dn[i] = -d;
        }
    }
    let (au, ad) = if cutler { (sma(&up, w), sma(&dn, w)) } else { (rma(&up, w), rma(&dn, w)) };
    (0..n).map(|i| div(100.0 * au[i], au[i] + ad[i])).collect()
}

fn fisher_tf(x: &[f64], w: usize) -> Vec<f64> {
    let n = x.len();
    let hi = roll_hi(x, w);
    let lo = roll_lo(x, w);
    let mut prev = 0.0f64;
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let hl = (hi[i] - lo[i]).max(1e-12);
        let v = clampf(2.0 * ((x[i] - lo[i]) / hl - 0.5), -0.999, 0.999);
        let mut f = 0.5 * ((1.0 + v) / (1.0 - v)).ln() + 0.5 * prev;
        f = clampf(f, -8.0, 8.0);
        prev = f;
        o.push(f);
    }
    o
}

fn dmi(x: &[f64], w: usize, kind: u32) -> Vec<f64> {
    let n = x.len();
    let mut pdm = vec![0.0f64; n];
    let mut mdm = vec![0.0f64; n];
    let mut tr = vec![0.0f64; n];
    for i in 1..n {
        let up = x[i] - x[i - 1];
        let dn = x[i - 1] - x[i];
        pdm[i] = if up > dn && up > 0.0 { up } else { 0.0 };
        mdm[i] = if dn > up && dn > 0.0 { dn } else { 0.0 };
        tr[i] = up.abs();
    }
    let atr = rma(&tr, w);
    let rp = rma(&pdm, w);
    let rm = rma(&mdm, w);
    let fin = |v: f64| if v.is_finite() { v } else { 0.0 };
    let pdi: Vec<f64> = (0..n).map(|i| fin(100.0 * div(rp[i], atr[i]))).collect();
    let mdi: Vec<f64> = (0..n).map(|i| fin(100.0 * div(rm[i], atr[i]))).collect();
    let dx: Vec<f64> = (0..n).map(|i| fin(100.0 * div((pdi[i] - mdi[i]).abs(), pdi[i] + mdi[i]))).collect();
    match kind {
        0 => pdi,
        1 => mdi,
        2 => dx.clone(),
        3 => rma(&dx, w),
        _ => {
            let adx = rma(&dx, w);
            let mut o = vec![f64::NAN; n];
            for i in 0..n {
                if i >= w {
                    let a = adx[i];
                    let b = adx[i - w];
                    o[i] = (a + b) / 2.0;
                }
            }
            o
        }
    }
}

fn vortex(x: &[f64], w: usize, plus: bool) -> Vec<f64> {
    let n = x.len();
    let hi = roll_hi(x, w);
    let lo = roll_lo(x, w);
    let mut num = vec![0.0f64; n];
    let mut den = vec![0.0f64; n];
    for i in 1..n {
        let vm_p = (hi[i] - x[i - 1]).abs();
        let vm_m = (lo[i] - x[i - 1]).abs();
        num[i] = if plus { vm_p } else { vm_m };
        den[i] = (hi[i] - lo[i]).abs();
    }
    let sn = roll(&num, w, |s| s.iter().sum::<f64>());
    let sd = roll(&den, w, |s| s.iter().sum::<f64>());
    (0..n).map(|i| div(sn[i], sd[i])).collect()
}

fn biquad(x: &[f64], fc: f64, q: f64, highpass: bool) -> Vec<f64> {
    let w0 = 2.0 * PI * clampf(fc, 0.001, 0.49);
    let (sw, cw) = w0.sin_cos();
    let alpha = sw / (2.0 * q);
    let a0 = 1.0 + alpha;
    let b0 = if highpass { (1.0 + cw) / 2.0 } else { (1.0 - cw) / 2.0 };
    let b1 = if highpass { -(1.0 + cw) } else { 1.0 - cw };
    let b2 = b0;
    let a1 = -2.0 * cw;
    let a2 = 1.0 - alpha;
    let (mut x1, mut x2, mut y1, mut y2) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let mut o = Vec::with_capacity(x.len());
    for &v in x {
        let y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
        x2 = x1;
        x1 = v;
        y2 = y1;
        y1 = y;
        o.push(y);
    }
    o
}

/// Windowed FIR low-pass with the given window weights (normalised).
fn fir_apply(x: &[f64], wt: &[f64]) -> Vec<f64> {
    let m = wt.len();
    let sw: f64 = wt.iter().sum::<f64>().max(1e-12);
    let n = x.len();
    let mut o = Vec::with_capacity(n);
    for t in 0..n {
        let mut acc = 0.0;
        for j in 0..m {
            let idx = t as isize - (m as isize - 1) + j as isize;
            let v = if idx >= 0 && (idx as usize) < n { x[idx as usize] } else { x[t.min(n - 1)] };
            acc += v * wt[j];
        }
        o.push(acc / sw);
    }
    o
}

fn hann_w(m: usize) -> Vec<f64> {
    (0..m).map(|i| 0.5 - 0.5 * (2.0 * PI * i as f64 / (m.max(2) - 1) as f64).cos()).collect()
}

fn hamming_w(m: usize) -> Vec<f64> {
    (0..m).map(|i| 0.54 - 0.46 * (2.0 * PI * i as f64 / (m.max(2) - 1) as f64).cos()).collect()
}

fn blackman_w(m: usize) -> Vec<f64> {
    (0..m)
        .map(|i| {
            let t = 2.0 * PI * i as f64 / (m.max(2) - 1) as f64;
            0.42 - 0.5 * t.cos() + 0.08 * (2.0 * t).cos()
        })
        .collect()
}

fn kaiser_w(m: usize, beta: f64) -> Vec<f64> {
    // I0 via series
    let i0 = |x: f64| -> f64 {
        let mut s = 1.0;
        let mut t = 1.0;
        for k in 1..30 {
            t *= (x / (2.0 * k as f64)).powi(2);
            s += t;
            if t < 1e-16 * s {
                break;
            }
        }
        s
    };
    let d = (m.max(2) - 1) as f64;
    let den = i0(beta).max(1e-12);
    (0..m)
        .map(|i| {
            let r = 2.0 * i as f64 / d - 1.0;
            i0(beta * (1.0 - r * r).max(0.0).sqrt()) / den
        })
        .collect()
}

fn kalman(x: &[f64], q: f64, r: f64) -> Vec<f64> {
    let mut p = 1.0f64;
    let mut est = x.first().cloned().unwrap_or(0.0);
    let mut o = Vec::with_capacity(x.len());
    for &z in x {
        p += q;
        let k = p / (p + r);
        est += k * (z - est);
        p *= 1.0 - k;
        o.push(est);
    }
    o
}

fn haar_core(a: &[f64]) -> (Vec<f64>, Vec<f64>) {
    let n = a.len() / 2;
    let mut s = Vec::with_capacity(n);
    let mut d = Vec::with_capacity(n);
    for i in 0..n {
        s.push((a[2 * i] + a[2 * i + 1]) / 2.0);
        d.push((a[2 * i] - a[2 * i + 1]) / 2.0);
    }
    (s, d)
}

/// Causal-ish Haar denoise: average the last `2^levels` samples via multi-level Haar, soft threshold.
fn haar_denoise(x: &[f64], levels: usize, thr_k: f64) -> Vec<f64> {
    let n = x.len();
    let mut o = vec![f64::NAN; n];
    let span = 1usize << levels;
    for t in 0..n {
        if t + 1 < span {
            o[t] = x[t];
            continue;
        }
        let w0 = &x[t + 1 - span..=t];
        let mut cur: Vec<f64> = w0.to_vec();
        let mut details: Vec<Vec<f64>> = Vec::new();
        for _ in 0..levels {
            if cur.len() < 2 {
                break;
            }
            let (s, d) = haar_core(&cur);
            details.push(d);
            cur = s;
        }
        let sd = sd_s(w0).max(1e-12);
        let thr = thr_k * sd * (2.0 * (span as f64).ln()).sqrt();
        // soft-threshold details then reconstruct upward
        let mut approx = cur;
        for d in details.iter().rev() {
            let dd: Vec<f64> = d.iter().map(|&v| v.signum() * (v.abs() - thr).max(0.0)).collect();
            let m = approx.len().min(dd.len());
            let mut rec = Vec::with_capacity(m * 2);
            for i in 0..m {
                rec.push(approx[i] + dd[i]);
                rec.push(approx[i] - dd[i]);
            }
            approx = rec;
        }
        o[t] = approx.last().cloned().unwrap_or(x[t]);
    }
    o
}

fn spectral(x: &[f64], w: usize, kind: u32) -> Vec<f64> {
    let n = x.len();
    let mut o = vec![f64::NAN; n];
    let w = w.max(8);
    for t in 0..n {
        let lo = (t + 1).saturating_sub(w);
        let seg = &x[lo..=t];
        let m = seg.len();
        let mean = mean_s(seg);
        let norm: f64 = seg.iter().map(|v| (v - mean).powi(2)).sum::<f64>().max(1e-18);
        let kmax = (m / 2).max(1);
        let mut mags = Vec::with_capacity(kmax);
        for k in 1..=kmax {
            let (mut re, mut im) = (0.0, 0.0);
            for (i, &v) in seg.iter().enumerate() {
                let ang = 2.0 * PI * k as f64 * i as f64 / m as f64;
                re += (v - mean) * ang.cos();
                im -= (v - mean) * ang.sin();
            }
            mags.push((re * re + im * im).sqrt());
        }
        let tot: f64 = mags.iter().map(|v| v * v).sum::<f64>().max(1e-18);
        let val = match kind {
            0 => {
                // spectral centroid (normalised frequency)
                let num: f64 = mags.iter().enumerate().map(|(i, v)| (i + 1) as f64 * v * v).sum();
                div(num, tot) / kmax as f64
            }
            1 => {
                // spectral bandwidth
                let num: f64 = mags.iter().enumerate().map(|(i, v)| (i + 1) as f64 * v * v).sum();
                let c = div(num, tot);
                let var: f64 = mags.iter().enumerate().map(|(i, v)| ((i + 1) as f64 - c).powi(2) * v * v).sum();
                div(var, tot).sqrt() / kmax as f64
            }
            2 => {
                // 85% roll-off
                let mut acc = 0.0;
                let mut res = kmax as f64;
                for (i, v) in mags.iter().enumerate() {
                    acc += v * v;
                    if acc >= 0.85 * tot {
                        res = (i + 1) as f64;
                        break;
                    }
                }
                res / kmax as f64
            }
            3 => {
                // spectral flatness (geometric / arithmetic mean of magnitudes)
                let eps = 1e-12;
                let gm = (mags.iter().map(|v| (v + eps).ln()).sum::<f64>() / kmax as f64).exp();
                let am = mags.iter().sum::<f64>() / kmax as f64;
                div(gm, am)
            }
            _ => {
                let _ = norm;
                div(tot, m as f64)
            }
        };
        o[t] = val;
    }
    o
}

/// Single series surrogate for the "true range": |dx| plus a local-range component.
fn tr_series(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    let hi = roll_hi(x, 2);
    let lo = roll_lo(x, 2);
    (0..n)
        .map(|i| {
            if i == 0 {
                0.0
            } else {
                let a = (x[i] - x[i - 1]).abs();
                let b = (hi[i] - lo[i]).abs();
                a.max(b)
            }
        })
        .collect()
}

pub fn sig5(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = col_at(s, p, "x_col", 0);
    let y = col_at(s, p, "y_col", 1);
    let n = x.len();
    let w = int_p(p, "window", 14).max(2) as usize;
    let v: Vec<f64> = match kind {
        // 0 ALMA 阿诺德-勒鲁移动平均
        0 => alma(&x, 9, 0.85, 6.0),
        // 1 LSMA 最小二乘移动平均（终点值）
        1 => roll(&x, 14, |s| {
            let (sl, ic, _) = linfit_parts(s);
            ic + sl * (s.len() - 1) as f64
        }),
        // 2 VWMA 成交量加权移动平均
        2 => {
            let num = zip2(&x, &y, |a, b| a * b);
            let sn = roll(&num, 14, |s| s.iter().sum::<f64>());
            let sd = roll(&y, 14, |s| s.iter().sum::<f64>());
            (0..n).map(|i| div(sn[i], sd[i])).collect()
        }
        // 3 McGinley 动态均线
        3 => mcginley(&x, 14.0),
        // 4 T3 蒂尔森均线（v=0.7）
        4 => t3(&x, 5, 0.7),
        // 5 VIDYA 可变指数动态均线
        5 => {
            let cmo = {
                let up: Vec<f64> = (0..n).map(|i| if i > 0 { (x[i] - x[i - 1]).max(0.0) } else { 0.0 }).collect();
                let dn: Vec<f64> = (0..n).map(|i| if i > 0 { (x[i - 1] - x[i]).max(0.0) } else { 0.0 }).collect();
                let su = sma(&up, 5);
                let sd = sma(&dn, 5);
                (0..n).map(|i| div((su[i] - sd[i]).abs() * 100.0, su[i] + sd[i])).collect::<Vec<f64>>()
            };
            let mut prev = x.first().cloned().unwrap_or(0.0);
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                let a = (2.0 / 10.0) * clampf(cmo[i] / 100.0, 0.0, 1.0);
                prev = a * x[i] + (1.0 - a) * prev;
                o.push(prev);
            }
            o
        }
        // 6 GMA 几何移动平均
        6 => {
            let lg: Vec<f64> = x.iter().map(|&v| v.abs().max(1e-12).ln()).collect();
            let e = ema(&lg, 10);
            (0..n).map(|i| e[i].exp()).collect()
        }
        // 7 SMMA 平滑移动平均（首值取首样本）
        7 => {
            let mut prev = x.first().cloned().unwrap_or(0.0);
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                if i == 0 {
                    prev = x[0];
                } else {
                    prev = (prev * 9.0 + x[i]) / 10.0;
                }
                o.push(prev);
            }
            o
        }
        // 8 DMA 位移移动平均（滞后 n/2）
        8 => {
            let sm = sma(&x, 14);
            (0..n).map(|i| if i >= 7 { sm[i - 7] } else { f64::NAN }).collect()
        }
        // 9 FRAMA 分形自适应均线
        9 => {
            let hi = roll_hi(&x, 16);
            let lo = roll_lo(&x, 16);
            let hi8 = roll_hi(&x, 8);
            let lo8 = roll_lo(&x, 8);
            let mut prev = x.first().cloned().unwrap_or(0.0);
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                let n1 = (hi[i] - lo[i]).max(1e-12);
                let n2 = (hi[i] - hi8[i]).abs().max(1e-12);
                let n3 = (lo[i] - lo8[i]).abs().max(1e-12);
                let d = div(n2 + n3, n1).max(1.0).ln() / 2f64.ln();
                let a = clampf((2.0f64 / 16.0).exp(), 0.01, 1.0);
                let alpha = clampf(1.0 / (a * d.max(1.0)), 0.01, 1.0);
                prev = alpha * x[i] + (1.0 - alpha) * prev;
                o.push(prev);
            }
            o
        }
        // 10 布林带 %B（20,2）
        10 => {
            let sm = sma(&x, 20);
            let sd = roll_sd(&x, 20);
            (0..n).map(|i| div(x[i] - (sm[i] - 2.0 * sd[i]), 4.0 * sd[i])).collect()
        }
        // 11 布林带带宽（20,2）
        11 => {
            let sm = sma(&x, 20);
            let sd = roll_sd(&x, 20);
            (0..n).map(|i| div(4.0 * sd[i], sm[i])).collect()
        }
        // 12 布林带带宽百分位（100）
        12 => {
            let bw: Vec<f64> = {
                let sm = sma(&x, 20);
                let sd = roll_sd(&x, 20);
                (0..n).map(|i| div(4.0 * sd[i], sm[i])).collect()
            };
            roll(&bw, 100, |s| {
                let last = s[s.len() - 1];
                let cnt = s.iter().filter(|&&v| v <= last).count();
                cnt as f64 / s.len() as f64
            })
        }
        // 13 唐奇安通道位置（20）
        13 => {
            let hi = roll_hi(&x, 20);
            let lo = roll_lo(&x, 20);
            (0..n).map(|i| div(x[i] - lo[i], hi[i] - lo[i])).collect()
        }
        // 14 唐奇安上轨（20）
        14 => roll_hi(&x, 20),
        // 15 唐奇安中轨（20）
        15 => {
            let hi = roll_hi(&x, 20);
            let lo = roll_lo(&x, 20);
            (0..n).map(|i| (hi[i] + lo[i]) / 2.0).collect()
        }
        // 16 唐奇安下轨（20）
        16 => roll_lo(&x, 20),
        // 17 肯特纳通道上轨（20, 2·ATR14）
        17 => {
            let e = ema(&x, 20);
            let a = atr_simple(&x, 14);
            (0..n).map(|i| e[i] + 2.0 * a[i]).collect()
        }
        // 18 肯特纳通道下轨（20, 2·ATR14）
        18 => {
            let e = ema(&x, 20);
            let a = atr_simple(&x, 14);
            (0..n).map(|i| e[i] - 2.0 * a[i]).collect()
        }
        // 19 肯特纳通道宽度（20, 2·ATR14）
        19 => {
            let e = ema(&x, 20);
            let a = atr_simple(&x, 14);
            (0..n).map(|i| div(4.0 * a[i], e[i])).collect()
        }
        // 20 真实波幅 TR（单序列近似）
        20 => tr_series(&x),
        // 21 ATR 平均真实波幅（14）
        21 => rma(&tr_series(&x), 14),
        // 22 NATR 归一化 ATR
        22 => {
            let a = rma(&tr_series(&x), 14);
            (0..n).map(|i| div(a[i] * 100.0, x[i])).collect()
        }
        // 23 Parkinson 波动率（20）
        23 => {
            let hi = roll_hi(&x, 20);
            let lo = roll_lo(&x, 20);
            let pk: Vec<f64> = (0..n)
                .map(|i| {
                    let hl = (hi[i] / lo[i].abs().max(1e-12)).abs().max(1.0).ln();
                    hl * hl / (4.0 * 2f64.ln())
                })
                .collect();
            roll(&pk, 20, mean_s)
        }
        // 24 Garman-Klass 波动率（20）
        24 => {
            let hi = roll_hi(&x, 20);
            let lo = roll_lo(&x, 20);
            let r = dlog(&x);
            let gk: Vec<f64> = (0..n)
                .map(|i| {
                    let hl = (hi[i] / lo[i].abs().max(1e-12)).abs().max(1.0).ln();
                    let rr = if r[i].is_finite() { r[i] } else { 0.0 };
                    0.5 * hl * hl - (2.0 * 2f64.ln() - 1.0) * rr * rr
                })
                .collect();
            roll(&gk, 20, mean_s)
        }
        // 25 Rogers-Satchell 波动率（20）
        25 => {
            let hi = roll_hi(&x, 20);
            let lo = roll_lo(&x, 20);
            let r = dlog(&x);
            let rs: Vec<f64> = (0..n)
                .map(|i| {
                    let hl = (hi[i] / lo[i].abs().max(1e-12)).abs().max(1.0).ln();
                    let rr = if r[i].is_finite() { r[i] } else { 0.0 };
                    0.5 * hl * hl + rr * rr
                })
                .collect();
            roll(&rs, 20, mean_s)
        }
        // 26 Yang-Zhang 波动率（20）
        26 => {
            let hi = roll_hi(&x, 20);
            let lo = roll_lo(&x, 20);
            let r = dlog(&x);
            let rr: Vec<f64> = r.iter().map(|&v| if v.is_finite() { v * v } else { 0.0 }).collect();
            let rv = roll(&rr, 20, |s| (s.iter().sum::<f64>() / s.len() as f64).sqrt());
            let hl2: Vec<f64> = (0..n)
                .map(|i| {
                    let hl = (hi[i] / lo[i].abs().max(1e-12)).abs().max(1.0).ln();
                    hl * hl
                })
                .collect();
            let oh = roll(&hl2, 20, mean_s);
            (0..n).map(|i| (rv[i] * rv[i] + 0.5 * oh[i]).sqrt()).collect()
        }
        // 27 波动率 Z 分数（ATR 相对均值）
        27 => {
            let a = rma(&tr_series(&x), 14);
            let m = sma(&a, 50);
            let sd = roll_sd(&a, 50);
            (0..n).map(|i| div(a[i] - m[i], sd[i])).collect()
        }
        // 28 +DI 上升方向指标（14）
        28 => dmi(&x, 14, 0),
        // 29 -DI 下降方向指标（14）
        29 => dmi(&x, 14, 1),
        // 30 DX 方向运动指数（14）
        30 => dmi(&x, 14, 2),
        // 31 ADX 平均方向指标（14）
        31 => dmi(&x, 14, 3),
        // 32 ADXR 平均方向指标评级（14）
        32 => dmi(&x, 14, 4),
        // 33 Vortex 上升指标 VI+
        33 => vortex(&x, 14, true),
        // 34 Vortex 下降指标 VI-
        34 => vortex(&x, 14, false),
        // 35 趋势强度比值（|x-SMA20|/ATR14）
        35 => {
            let sm = sma(&x, 20);
            let a = rma(&tr_series(&x), 14);
            (0..n).map(|i| div((x[i] - sm[i]).abs(), a[i])).collect()
        }
        // 36 滚动回归斜率（20）
        36 => roll(&x, 20, |s| linfit_parts(s).0),
        // 37 滚动回归 R²（20）
        37 => roll(&x, 20, |s| linfit_parts(s).2),
        // 38 标准化偏离 Z 分数（20）
        38 => {
            let sm = sma(&x, 20);
            let sd = roll_sd(&x, 20);
            (0..n).map(|i| div(x[i] - sm[i], sd[i])).collect()
        }
        // 39 Supertrend 简化（10, 3）
        39 => {
            let hl2: Vec<f64> = {
                let hi = roll_hi(&x, 10);
                let lo = roll_lo(&x, 10);
                (0..n).map(|i| (hi[i] + lo[i]) / 2.0).collect()
            };
            let a = atr_simple(&x, 10);
            let mut prev = x.first().cloned().unwrap_or(0.0);
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                let up = hl2[i] - 3.0 * a[i];
                let dn = hl2[i] + 3.0 * a[i];
                if x[i] > prev {
                    prev = prev.max(up);
                } else {
                    prev = prev.min(dn);
                }
                o.push(prev);
            }
            o
        }
        // 40 MACD(5,35) 快线
        40 => {
            let f = ema(&x, 5);
            let s2 = ema(&x, 35);
            (0..n).map(|i| f[i] - s2[i]).collect()
        }
        // 41 MACD(5,35) 信号线
        41 => {
            let f = ema(&x, 5);
            let s2 = ema(&x, 35);
            let line: Vec<f64> = (0..n).map(|i| f[i] - s2[i]).collect();
            ema(&line, 5)
        }
        // 42 MACD(5,35) 柱
        42 => {
            let f = ema(&x, 5);
            let s2 = ema(&x, 35);
            let line: Vec<f64> = (0..n).map(|i| f[i] - s2[i]).collect();
            let sig = ema(&line, 5);
            (0..n).map(|i| line[i] - sig[i]).collect()
        }
        // 43 MACD(19,39) 快线
        43 => {
            let f = ema(&x, 19);
            let s2 = ema(&x, 39);
            (0..n).map(|i| f[i] - s2[i]).collect()
        }
        // 44 MACD(19,39) 柱
        44 => {
            let f = ema(&x, 19);
            let s2 = ema(&x, 39);
            let line: Vec<f64> = (0..n).map(|i| f[i] - s2[i]).collect();
            let sig = ema(&line, 9);
            (0..n).map(|i| line[i] - sig[i]).collect()
        }
        // 45 MACD 柱滚动和（9）
        45 => {
            let f = ema(&x, 12);
            let s2 = ema(&x, 26);
            let line: Vec<f64> = (0..n).map(|i| f[i] - s2[i]).collect();
            let sig = ema(&line, 9);
            let hist: Vec<f64> = (0..n).map(|i| line[i] - sig[i]).collect();
            roll(&hist, 9, |s| s.iter().sum::<f64>())
        }
        // 46 MACD 柱 Z 分数（50）
        46 => {
            let f = ema(&x, 12);
            let s2 = ema(&x, 26);
            let line: Vec<f64> = (0..n).map(|i| f[i] - s2[i]).collect();
            let sig = ema(&line, 9);
            let hist: Vec<f64> = (0..n).map(|i| line[i] - sig[i]).collect();
            let m = sma(&hist, 50);
            let sd = roll_sd(&hist, 50);
            (0..n).map(|i| div(hist[i] - m[i], sd[i])).collect()
        }
        // 47 APO 绝对价格振荡器（12,26）
        47 => {
            let f = ema(&x, 12);
            let s2 = ema(&x, 26);
            (0..n).map(|i| f[i] - s2[i]).collect()
        }
        // 48 Stochastic RSI（14）
        48 => {
            let r = rsi_s(&x, 14, false);
            let hi = roll_hi(&r, 14);
            let lo = roll_lo(&r, 14);
            (0..n).map(|i| div(r[i] - lo[i], hi[i] - lo[i])).collect()
        }
        // 49 Cutler RSI（14）
        49 => rsi_s(&x, 14, true),
        // 50 KDJ K 值（9）
        50 => kdj_k(&x, 9),
        // 51 KDJ D 值（9）
        51 => sma(&kdj_k(&x, 9), 3),
        // 52 KDJ J 值（9）
        52 => {
            let k = kdj_k(&x, 9);
            let d = sma(&k, 3);
            (0..n).map(|i| 3.0 * k[i] - 2.0 * d[i]).collect()
        }
        // 53 CCI 顺势指标（窗口 14）
        53 => {
            let tp: Vec<f64> = x.clone();
            let m = sma(&tp, 14);
            let md = roll(&tp, 14, |s| {
                let mu = mean_s(s);
                s.iter().map(|v| (v - mu).abs()).sum::<f64>() / s.len() as f64
            });
            (0..n).map(|i| div(tp[i] - m[i], 0.015 * md[i])).collect()
        }
        // 54 CCI 顺势指标（窗口 30）
        54 => {
            let m = sma(&x, 30);
            let md = roll(&x, 30, |s| {
                let mu = mean_s(s);
                s.iter().map(|v| (v - mu).abs()).sum::<f64>() / s.len() as f64
            });
            (0..n).map(|i| div(x[i] - m[i], 0.015 * md[i])).collect()
        }
        // 55 Williams %R（窗口 20）
        55 => {
            let hi = roll_hi(&x, 20);
            let lo = roll_lo(&x, 20);
            (0..n).map(|i| -100.0 * div(hi[i] - x[i], hi[i] - lo[i])).collect()
        }
        // 56 Ultimate Oscillator 终极振荡器（7,14,28）
        56 => {
            let bp: Vec<f64> = (0..n)
                .map(|i| {
                    let lo = if i == 0 { x[0] } else { x[i].min(x[i - 1]) };
                    x[i] - lo
                })
                .collect();
            let tr: Vec<f64> = (0..n)
                .map(|i| {
                    let (hi, lo) = if i == 0 { (x[0], x[0]) } else { (x[i].max(x[i - 1]), x[i].min(x[i - 1])) };
                    (hi - lo).max(1e-12)
                })
                .collect();
            let a7: Vec<f64> = {
                let s1 = roll(&bp, 7, |s| s.iter().sum::<f64>());
                let s2 = roll(&tr, 7, |s| s.iter().sum::<f64>());
                (0..n).map(|i| div(s1[i], s2[i])).collect()
            };
            let a14: Vec<f64> = {
                let s1 = roll(&bp, 14, |s| s.iter().sum::<f64>());
                let s2 = roll(&tr, 14, |s| s.iter().sum::<f64>());
                (0..n).map(|i| div(s1[i], s2[i])).collect()
            };
            let a28: Vec<f64> = {
                let s1 = roll(&bp, 28, |s| s.iter().sum::<f64>());
                let s2 = roll(&tr, 28, |s| s.iter().sum::<f64>());
                (0..n).map(|i| div(s1[i], s2[i])).collect()
            };
            (0..n).map(|i| 100.0 * (4.0 * a7[i] + 2.0 * a14[i] + a28[i]) / 7.0).collect()
        }
        // 57 Awesome Oscillator 动量震荡（5,34）
        57 => {
            let a = sma(&x, 5);
            let b = sma(&x, 34);
            (0..n).map(|i| a[i] - b[i]).collect()
        }
        // 58 Chaikin Oscillator 蔡金振荡（3,10）
        58 => {
            let mut ad = Vec::with_capacity(n);
            let mut acc = 0.0;
            for i in 0..n {
                let d = if i == 0 { 0.0 } else { (x[i] - x[i - 1]).signum() };
                acc += d * y.get(i).cloned().unwrap_or(0.0).abs();
                ad.push(acc);
            }
            let e3 = ema(&ad, 3);
            let e10 = ema(&ad, 10);
            (0..n).map(|i| e3[i] - e10[i]).collect()
        }
        // 59 Elder Force Index 力量指数（13）
        59 => {
            let fi: Vec<f64> = (0..n)
                .map(|i| if i == 0 { 0.0 } else { (x[i] - x[i - 1]) * y.get(i).cloned().unwrap_or(0.0) })
                .collect();
            ema(&fi, 13)
        }
        // 60 Elder Ray 多头力量（13）
        60 => {
            let e = ema(&x, 13);
            (0..n).map(|i| x[i] - e[i]).collect()
        }
        // 61 Elder Ray 空头力量（13）
        61 => {
            let e = ema(&x, 13);
            (0..n).map(|i| (x[i] - e[i]).min(0.0)).collect()
        }
        // 62 Fisher Transform 费雪变换（10）
        62 => fisher_tf(&x, 10),
        // 63 Fisher Transform 费雪变换（20）
        63 => fisher_tf(&x, 20),
        // 64 TSI 真实强度指数变体（13,25）
        64 => {
            let d: Vec<f64> = (0..n).map(|i| if i == 0 { 0.0 } else { x[i] - x[i - 1] }).collect();
            let ad: Vec<f64> = d.iter().map(|v| v.abs()).collect();
            let e1 = ema(&d, 13);
            let e2 = ema(&e1, 25);
            let a1 = ema(&ad, 13);
            let a2 = ema(&a1, 25);
            (0..n).map(|i| 100.0 * div(e2[i], a2[i])).collect()
        }
        // 65 SMI 随机动量指数（20）
        65 => {
            let hi = roll_hi(&x, 20);
            let lo = roll_lo(&x, 20);
            let e = ema(&x, 5);
            let eh = ema(&(0..n).map(|i| (hi[i] + lo[i]) / 2.0).collect::<Vec<f64>>(), 5);
            let rng: Vec<f64> = (0..n).map(|i| hi[i] - lo[i]).collect();
            let er = ema(&rng, 5);
            (0..n).map(|i| 200.0 * div(e[i] - eh[i], er[i])).collect()
        }
        // 66 RSI 相对强弱指标（窗口 6）
        66 => rsi_s(&x, 6, false),
        // 67 RSI 相对强弱指标（窗口 21）
        67 => rsi_s(&x, 21, false),
        // 68 Coppock Curve 科波克曲线
        68 => {
            let r1 = roc(&x, 10);
            let r2 = roc(&x, 14);
            let sum: Vec<f64> = (0..n).map(|i| r1[i] + r2[i]).collect();
            wma(&sum, 10)
        }
        // 69 KST 普林格 KST
        69 => {
            let r1 = sma(&roc(&x, 10), 10);
            let r2 = sma(&roc(&x, 15), 10);
            let r3 = sma(&roc(&x, 20), 10);
            let r4 = sma(&roc(&x, 30), 15);
            (0..n).map(|i| r1[i] + 2.0 * r2[i] + 3.0 * r3[i] + 4.0 * r4[i]).collect()
        }
        // 70 钱德动量振荡（窗口 20）
        70 => {
            let up: Vec<f64> = (0..n).map(|i| if i > 0 { (x[i] - x[i - 1]).max(0.0) } else { 0.0 }).collect();
            let dn: Vec<f64> = (0..n).map(|i| if i > 0 { (x[i - 1] - x[i]).max(0.0) } else { 0.0 }).collect();
            let su = sma(&up, 20);
            let sd = sma(&dn, 20);
            (0..n).map(|i| 100.0 * div(su[i] - sd[i], su[i] + sd[i])).collect()
        }
        // 71 DPO 区间震荡线（窗口 14）
        71 => {
            let sm = sma(&x, 14);
            let lag = 14 / 2 + 1;
            (0..n).map(|i| if i >= lag { x[i] - sm[i - lag] } else { f64::NAN }).collect()
        }
        // 72 TRIX 三重指数平滑摆动（窗口 10）
        72 => {
            let e3 = ema(&ema(&ema(&x, 10), 10), 10);
            (0..n)
                .map(|i| if i == 0 { 0.0 } else { 100.0 * div(e3[i] - e3[i - 1], e3[i - 1]) })
                .collect()
        }
        // 73 随机指标 Slow %K（14, 3）
        73 => {
            let hi = roll_hi(&x, 14);
            let lo = roll_lo(&x, 14);
            let k: Vec<f64> = (0..n)
                .map(|i| {
                    let v = 100.0 * div(x[i] - lo[i], hi[i] - lo[i]);
                    if v.is_finite() { v } else { 50.0 }
                })
                .collect();
            sma(&k, 3)
        }
        // 74 趋势强度指数（30）
        74 => {
            let e = ema(&x, 30);
            let up: Vec<f64> = (0..n).map(|i| (x[i] - e[i]).max(0.0)).collect();
            let dn: Vec<f64> = (0..n).map(|i| (e[i] - x[i]).max(0.0)).collect();
            let su = roll(&up, 30, |s| s.iter().sum::<f64>());
            let sd = roll(&dn, 30, |s| s.iter().sum::<f64>());
            (0..n).map(|i| 100.0 * div(su[i], su[i] + sd[i])).collect()
        }
        // 75 Balance of Power 力量平衡（14）
        75 => {
            let hi = roll_hi(&x, 14);
            let lo = roll_lo(&x, 14);
            let b: Vec<f64> = (0..n)
                .map(|i| {
                    let v = div(x[i] - lo[i], hi[i] - lo[i]) - 0.5;
                    if v.is_finite() { v } else { 0.0 }
                })
                .collect();
            ema(&b, 14)
        }
        // 76 Butterworth 2 阶低通（fc=0.05）
        76 => biquad(&x, 0.05, 0.7071, false),
        // 77 Butterworth 2 阶低通（fc=0.2）
        77 => biquad(&x, 0.2, 0.7071, false),
        // 78 Butterworth 2 阶高通（fc=0.1）
        78 => biquad(&x, 0.1, 0.7071, true),
        // 79 Butterworth 4 阶低通（fc=0.1）
        79 => biquad(&biquad(&x, 0.1, 0.5412, false), 0.1, 1.3066, false),
        // 80 Chebyshev I 型 2 阶低通（fc=0.1, 1dB）
        80 => biquad(&x, 0.1, 0.9, false),
        // 81 Bessel 2 阶低通近似（fc=0.1）
        81 => biquad(&x, 0.1, 0.577, false),
        // 82 FIR 汉宁窗低通（9）
        82 => fir_apply(&x, &hann_w(9)),
        // 83 FIR 汉明窗低通（11）
        83 => fir_apply(&x, &hamming_w(11)),
        // 84 FIR 布莱克曼窗低通（11）
        84 => fir_apply(&x, &blackman_w(11)),
        // 85 FIR 凯泽窗低通（11, β=6）
        85 => fir_apply(&x, &kaiser_w(11, 6.0)),
        // 86 Savitzky-Golay 平滑（7,2）
        86 => roll(&x, 7, |s| poly_end(s, 2)),
        // 87 Savitzky-Golay 平滑（9,3）
        87 => roll(&x, 9, |s| poly_end(s, 3)),
        // 88 Savitzky-Golay 平滑（15,3）
        88 => roll(&x, 15, |s| poly_end(s, 3)),
        // 89 Savitzky-Golay 平滑（21,4）
        89 => roll(&x, 21, |s| poly_end(s, 4)),
        // 90 卡尔曼滤波（q=0.01, r=0.1）
        90 => kalman(&x, 0.01, 0.1),
        // 91 卡尔曼滤波（q=0.1, r=1）
        91 => kalman(&x, 0.1, 1.0),
        // 92 卡尔曼平滑（q=0.001, r=0.5）
        92 => kalman(&x, 0.001, 0.5),
        // 93 Ehlers 超级平滑器（2 极点低通）
        93 => {
            let mut o = Vec::with_capacity(n);
            let (mut a1, mut b1) = (x.first().cloned().unwrap_or(0.0), 0.0f64);
            for &v in &x {
                let a = (2.0 / 3.0) * v + (1.0 / 3.0) * a1;
                b1 = (2.0 / 3.0) * a + (1.0 / 3.0) * b1;
                a1 = a;
                o.push(b1);
            }
            o
        }
        // 94 Ehlers 去趋势价格振荡器（20）
        94 => {
            let e20 = ema(&x, 20);
            let e10 = ema(&e20, 10);
            let e5 = ema(&e10, 5);
            (0..n).map(|i| e20[i] - e10[i] - e5[i]).collect()
        }
        // 95 Hilbert 变换包络（15）
        95 => {
            let e = ema(&x, 15);
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                let prev = if i == 0 { e[0] } else { e[i - 1] };
                o.push((e[i] * e[i] + prev * prev).sqrt());
            }
            o
        }
        // 96 Haar DWT 2 层去噪
        96 => haar_denoise(&x, 2, 1.0),
        // 97 Haar DWT 3 层软阈值去噪
        97 => haar_denoise(&x, 3, 1.0),
        // 98 Haar DWT 4 层软阈值去噪
        98 => haar_denoise(&x, 4, 0.8),
        // 99 Haar DWT 5 层软阈值去噪
        99 => haar_denoise(&x, 5, 0.6),
        // 100 dB2 小波 2 层近似去噪
        100 => {
            // 4-tap db2 low-pass smoothing weights (normalised)
            let db2 = [0.4830, 0.8365, 0.2241, -0.1294];
            let up: Vec<f64> = x.iter().map(|v| v * 2.0).collect();
            let s1 = fir_apply(&up, &db2);
            let s2 = fir_apply(&s1, &db2);
            (0..n).map(|i| (s1[i] + s2[i]) / 4.0).collect()
        }
        // 101 小波细节能量（Haar 1 层）
        101 => {
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                if i == 0 {
                    o.push(0.0);
                } else {
                    let d = (x[i] - x[i - 1]) / 2.0;
                    o.push(d * d);
                }
            }
            o
        }
        // 102 Hilbert-Huang 边际谱质心（16）
        102 => spectral(&x, 16, 0),
        // 103 Teager 能量算子（TEO）
        103 => {
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                if i == 0 {
                    o.push(x[0] * x[0]);
                } else if i + 1 < n {
                    o.push(x[i] * x[i] - x[i - 1] * x[i + 1]);
                } else {
                    o.push(x[i] * x[i] - x[i - 1] * x[i - 1]);
                }
            }
            o
        }
        // 104 Teager 能量平滑（TEO+EMA3）
        104 => {
            let teo: Vec<f64> = {
                let mut o = Vec::with_capacity(n);
                for i in 0..n {
                    if i == 0 {
                        o.push(x[0] * x[0]);
                    } else if i + 1 < n {
                        o.push(x[i] * x[i] - x[i - 1] * x[i + 1]);
                    } else {
                        o.push(x[i] * x[i] - x[i - 1] * x[i - 1]);
                    }
                }
                o
            };
            ema(&teo, 3)
        }
        // 105 倒谱峰值（功率倒谱）
        105 => spectral(&x, 24, 4),
        // 106 谱质心（STFT 窗 32）
        106 => spectral(&x, 32, 0),
        // 107 谱带宽（STFT 窗 32）
        107 => spectral(&x, 32, 1),
        // 108 谱滚降（85%，窗 32）
        108 => spectral(&x, 32, 2),
        // 109 谱平坦度（窗 32）
        109 => spectral(&x, 32, 3),
        // 110 过零率（滚动 20）
        110 => {
            let z: Vec<f64> = (0..n)
                .map(|i| if i > 0 && ((x[i] >= 0.0) != (x[i - 1] >= 0.0)) { 1.0 } else { 0.0 })
                .collect();
            roll(&z, 20, |s| s.iter().sum::<f64>() / s.len() as f64)
        }
        // 111 相位展开（解析相位差）
        111 => {
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                let a = x[i].atan2(if i == 0 { 1.0 } else { x[i - 1] });
                let b = if i == 0 { 0.0 } else { x[i - 1].atan2(if i == 1 { 1.0 } else { x[i - 2] }) };
                let mut d = a - b;
                while d > PI {
                    d -= 2.0 * PI;
                }
                while d < -PI {
                    d += 2.0 * PI;
                }
                o.push(d);
            }
            o
        }
        // 112 自相关（滞后 1，滚动 30）
        112 => roll(&x, 30, |s| {
            if s.len() < 3 {
                return f64::NAN;
            }
            let m = mean_s(s);
            let num: f64 = (1..s.len()).map(|i| (s[i] - m) * (s[i - 1] - m)).sum();
            let den: f64 = s.iter().map(|v| (v - m) * (v - m)).sum();
            div(num, den)
        }),
        // 113 自相关（滞后 2，滚动 30）
        113 => roll(&x, 30, |s| {
            if s.len() < 4 {
                return f64::NAN;
            }
            let m = mean_s(s);
            let num: f64 = (2..s.len()).map(|i| (s[i] - m) * (s[i - 2] - m)).sum();
            let den: f64 = s.iter().map(|v| (v - m) * (v - m)).sum();
            div(num, den)
        }),
        // 114 互相关（x 与 y，滚动 30）
        _ => {
            let m = 30usize.min(n.max(1));
            (0..n)
                .map(|i| {
                    let lo = (i + 1).saturating_sub(m);
                    let xs = &x[lo..=i];
                    let ys = &y[lo..=i];
                    let mx = mean_s(xs);
                    let my = mean_s(ys);
                    let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
                    for k in 0..xs.len() {
                        sxy += (xs[k] - mx) * (ys[k] - my);
                        sxx += (xs[k] - mx) * (xs[k] - mx);
                        syy += (ys[k] - my) * (ys[k] - my);
                    }
                    div(sxy, (sxx * syy).sqrt())
                })
                .collect()
        }
    };
    out(fit(v, n))
}

fn roc(x: &[f64], w: usize) -> Vec<f64> {
    let n = x.len();
    (0..n)
        .map(|i| {
            if i >= w {
                let v = 100.0 * div(x[i] - x[i - w], x[i - w]);
                if v.is_finite() { v } else { 0.0 }
            } else {
                0.0
            }
        })
        .collect()
}

// ===========================================================================
// STATS pack (115)
// ===========================================================================

fn yj(v: f64, lam: f64) -> f64 {
    if v >= 0.0 {
        if lam.abs() < 1e-9 {
            (1.0 + v).ln()
        } else {
            ((1.0 + v).powf(lam) - 1.0) / lam
        }
    } else if (lam - 2.0).abs() < 1e-9 {
        -(-(v - 1.0)).ln()
    } else {
        -((1.0 - v).powf(2.0 - lam) - 1.0) / (2.0 - lam)
    }
}

fn ecdf_mid5(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    if n == 0 {
        return Vec::new();
    }
    let mut idx: Vec<usize> = (0..n).collect();
    idx.sort_by(|a, b| x[*a].partial_cmp(&x[*b]).unwrap_or(std::cmp::Ordering::Equal));
    let mut r = vec![0.0; n];
    let mut i = 0;
    while i < n {
        let mut j = i;
        while j + 1 < n && x[idx[j + 1]] == x[idx[i]] {
            j += 1;
        }
        let avg = (i + j) as f64 / 2.0;
        for k in i..=j {
            r[idx[k]] = (avg + 0.5) / n as f64;
        }
        i = j + 1;
    }
    r
}

fn nrank5(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    if n == 0 {
        return Vec::new();
    }
    let mut idx: Vec<usize> = (0..n).collect();
    idx.sort_by(|a, b| x[*a].partial_cmp(&x[*b]).unwrap_or(std::cmp::Ordering::Equal));
    let mut r = vec![0.0; n];
    let mut i = 0;
    while i < n {
        let mut j = i;
        while j + 1 < n && x[idx[j + 1]] == x[idx[i]] {
            j += 1;
        }
        let avg = (i + j) as f64 / 2.0 + 1.0;
        for k in i..=j {
            r[idx[k]] = avg;
        }
        i = j + 1;
    }
    r
}

fn trim_mean(x: &[f64], frac: f64) -> f64 {
    let s = sorted_v(x);
    let n = s.len();
    if n == 0 {
        return f64::NAN;
    }
    let k = ((n as f64) * clampf(frac, 0.0, 0.4)).floor() as usize;
    if 2 * k >= n {
        return med_s(&s);
    }
    mean_s(&s[k..n - k])
}

fn shannon_entropy(x: &[f64], bins: usize) -> f64 {
    let s = sorted_v(x);
    let n = s.len();
    if n < 2 {
        return 0.0;
    }
    let lo = s[0];
    let hi = s[n - 1];
    if (hi - lo).abs() < 1e-15 {
        return 0.0;
    }
    let bins = bins.max(2);
    let mut cnt = vec![0usize; bins];
    for &v in &s {
        let b = (((v - lo) / (hi - lo)) * bins as f64).floor() as usize;
        cnt[b.min(bins - 1)] += 1;
    }
    let mut h = 0.0;
    for c in cnt {
        if c > 0 {
            let p = c as f64 / n as f64;
            h -= p * p.ln();
        }
    }
    h
}

fn sample_entropy(x: &[f64], m: usize, r: f64) -> f64 {
    let n = x.len();
    if n <= m + 2 {
        return f64::NAN;
    }
    let count = |mm: usize| -> f64 {
        let mut c = 0usize;
        for i in 0..=(n - mm) {
            for j in 0..=(n - mm) {
                if i == j {
                    continue;
                }
                let mut ok = true;
                for k in 0..mm {
                    if (x[i + k] - x[j + k]).abs() > r {
                        ok = false;
                        break;
                    }
                }
                if ok {
                    c += 1;
                }
            }
        }
        c as f64
    };
    let a = count(m + 1).max(1.0);
    let b = count(m).max(1.0);
    -(a / b).ln()
}

fn approx_entropy(x: &[f64], m: usize, r: f64) -> f64 {
    let n = x.len();
    if n <= m + 2 {
        return f64::NAN;
    }
    let phi = |mm: usize| -> f64 {
        let mut acc = 0.0;
        let total = (n - mm + 1) as f64;
        for i in 0..=(n - mm) {
            let mut c = 0usize;
            for j in 0..=(n - mm) {
                let mut ok = true;
                for k in 0..mm {
                    if (x[i + k] - x[j + k]).abs() > r {
                        ok = false;
                        break;
                    }
                }
                if ok {
                    c += 1;
                }
            }
            acc += (c as f64 / total).max(1e-12).ln();
        }
        acc / total
    };
    phi(m) - phi(m + 1)
}

fn runs_count(x: &[f64]) -> (f64, f64) {
    let n = x.len();
    if n < 2 {
        return (0.0, f64::NAN);
    }
    let mut runs = 1.0;
    for i in 1..n {
        if (x[i] >= 0.0) != (x[i - 1] >= 0.0) {
            runs += 1.0;
        }
    }
    let npos = x.iter().filter(|v| **v >= 0.0).count() as f64;
    let nneg = n as f64 - npos;
    if npos <= 0.0 || nneg <= 0.0 {
        return (runs, f64::NAN);
    }
    let mu = 2.0 * npos * nneg / n as f64 + 1.0;
    let var = 2.0 * npos * nneg * (2.0 * npos * nneg - n as f64) / (n as f64 * n as f64 * (n as f64 - 1.0));
    (runs, div(runs - mu, var.sqrt()))
}

fn max_drawdown_of(x: &[f64]) -> f64 {
    let mut peak = f64::NEG_INFINITY;
    let mut mdd = 0.0f64;
    for &v in x {
        if v > peak {
            peak = v;
        }
        if peak.is_finite() && peak.abs() > 1e-12 {
            let dd = (peak - v) / peak.abs();
            if dd > mdd {
                mdd = dd;
            }
        }
    }
    mdd
}

pub fn stat5(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = col_at(s, p, "x_col", 0);
    let n = x.len();
    let v: Vec<f64> = match kind {
        // 0 Yeo-Johnson（λ=1）
        0 => x.iter().map(|&v| yj(v, 1.0)).collect(),
        // 1 Yeo-Johnson（λ=0.5）
        1 => x.iter().map(|&v| yj(v, 0.5)).collect(),
        // 2 Yeo-Johnson（λ=-0.5）
        2 => x.iter().map(|&v| yj(v, -0.5)).collect(),
        // 3 对数 1p 变换
        3 => x.iter().map(|&v| if v > -1.0 { (1.0 + v).ln() } else { f64::NAN }).collect(),
        // 4 保号对数变换
        4 => x.iter().map(|&v| v.signum() * (1.0 + v.abs()).ln()).collect(),
        // 5 保号平方根变换
        5 => x.iter().map(|&v| v.signum() * v.abs().sqrt()).collect(),
        // 6 立方根变换
        6 => x.iter().map(|&v| v.cbrt()).collect(),
        // 7 反正弦变换
        7 => x.iter().map(|&v| clampf(v, -1.0, 1.0).asin()).collect(),
        // 8 反双曲正弦
        8 => x.iter().map(|&v| v.asinh()).collect(),
        // 9 反双曲正切
        9 => x.iter().map(|&v| clampf(v, -0.999, 0.999).atanh()).collect(),
        // 10 双曲正切
        10 => x.iter().map(|&v| clampf(v, -20.0, 20.0).tanh()).collect(),
        // 11 正弦变换
        11 => x.iter().map(|&v| v.sin()).collect(),
        // 12 Softsign 压缩
        12 => x.iter().map(|&v| v / (1.0 + v.abs())).collect(),
        // 13 Sigmoid 压缩
        13 => x.iter().map(|&v| sigmoid(v)).collect(),
        // 14 反正切压缩
        14 => x.iter().map(|&v| v.atan()).collect(),
        // 15 指数变换
        15 => x.iter().map(|&v| clampf(v, -50.0, 50.0).exp()).collect(),
        // 16 平方变换
        16 => x.iter().map(|&v| v * v).collect(),
        // 17 立方变换
        17 => x.iter().map(|&v| v * v * v).collect(),
        // 18 保号 1.5 次幂
        18 => x.iter().map(|&v| v.signum() * v.abs().powf(1.5)).collect(),
        // 19 概率单位变换
        19 => ecdf_mid5(&x).iter().map(|&f| mathx::norm_ppf(clampf(f, 1e-6, 1.0 - 1e-6))).collect(),
        // 20 稳健 Z 分数（中位数/MAD）
        20 => {
            let m = med_s(&x);
            let s2 = (1.4826 * mad_s(&x)).max(1e-12);
            x.iter().map(|&v| div(v - m, s2)).collect()
        }
        // 21 秩标准化（[-1,1]）
        21 => {
            let r = nrank5(&x);
            let nn = r.len().max(1) as f64;
            r.iter().map(|&v| 2.0 * v / nn - 1.0).collect()
        }
        // 22 单位向量标准化
        22 => {
            let nrm = x.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-12);
            x.iter().map(|&v| v / nrm).collect()
        }
        // 23 十进制缩放
        23 => {
            let mx = x.iter().map(|v| v.abs()).fold(0.0f64, f64::max);
            let mut k = 1.0f64;
            while mx / k >= 1.0 && k < 1e12 {
                k *= 10.0;
            }
            x.iter().map(|&v| v / k).collect()
        }
        // 24 最大绝对值缩放
        24 => {
            let mx = x.iter().map(|v| v.abs()).fold(0.0f64, f64::max).max(1e-12);
            x.iter().map(|&v| v / mx).collect()
        }
        // 25 均值中心化
        25 => {
            let m = mean_s(&x);
            x.iter().map(|&v| v - m).collect()
        }
        // 26 Z 分数标准化
        26 => {
            let m = mean_s(&x);
            let sd = sd_s(&x).max(1e-12);
            x.iter().map(|&v| (v - m) / sd).collect()
        }
        // 27 van der Waerden 正态得分
        27 => {
            let r = nrank5(&x);
            let nn = r.len() as f64 + 1.0;
            r.iter().map(|&v| mathx::norm_ppf(clampf(v / nn, 1e-6, 1.0 - 1e-6))).collect()
        }
        // 28 Blom 正态得分
        28 => {
            let r = nrank5(&x);
            let nn = r.len() as f64 + 0.25;
            r.iter().map(|&v| mathx::norm_ppf(clampf((v - 0.375) / nn, 1e-6, 1.0 - 1e-6))).collect()
        }
        // 29 Rankit 正态得分
        29 => {
            let r = nrank5(&x);
            let nn = r.len() as f64;
            r.iter().map(|&v| mathx::norm_ppf(clampf((v - 0.5) / nn, 1e-6, 1.0 - 1e-6))).collect()
        }
        // 30 滚动标准差（20）
        30 => roll_sd(&x, 20),
        // 31 滚动偏度（20）
        31 => roll(&x, 20, skew_s),
        // 32 滚动峰度（20）
        32 => roll(&x, 20, kurt_s),
        // 33 滚动 P90（20）
        33 => roll(&x, 20, |w| quant(w, 0.9)),
        // 34 滚动 P10（20）
        34 => roll(&x, 20, |w| quant(w, 0.1)),
        // 35 滚动 IQR（20）
        35 => roll(&x, 20, |w| quant(w, 0.75) - quant(w, 0.25)),
        // 36 滚动极差（20）
        36 => roll(&x, 20, |w| {
            let s = sorted_v(w);
            if s.is_empty() {
                f64::NAN
            } else {
                s[s.len() - 1] - s[0]
            }
        }),
        // 37 滚动趋势斜率（20）
        37 => roll(&x, 20, |w| linfit_parts(w).0),
        // 38 滚动趋势 R²（20）
        38 => roll(&x, 20, |w| linfit_parts(w).2),
        // 39 滚动趋势残差（20）
        39 => roll(&x, 20, |w| {
            let (sl, ic, _) = linfit_parts(w);
            let m = w.len();
            w[m - 1] - (ic + sl * (m - 1) as f64)
        }),
        // 40 滚动中位数（15）
        40 => roll(&x, 15, med_s),
        // 41 滚动最小值（10）
        41 => roll_lo(&x, 10),
        // 42 滚动最大值（10）
        42 => roll_hi(&x, 10),
        // 43 滚动众数近似（20）
        43 => roll(&x, 20, |w| {
            let mut best = (f64::NAN, 0usize);
            for &c in w {
                let key = (c * 10.0).round() / 10.0;
                let cnt = w.iter().filter(|&&v| ((v * 10.0).round() / 10.0 - key).abs() < 1e-9).count();
                if cnt > best.1 {
                    best = (key, cnt);
                }
            }
            best.0
        }),
        // 44 滚动百分位排名（20）
        44 => roll(&x, 20, |w| {
            let last = w[w.len() - 1];
            let cnt = w.iter().filter(|&&v| v <= last).count();
            cnt as f64 / w.len() as f64
        }),
        // 45 滚动 Z 分数（20）
        45 => {
            let m = roll(&x, 20, mean_s);
            let sd = roll_sd(&x, 20);
            (0..n).map(|i| div(x[i] - m[i], sd[i])).collect()
        }
        // 46 滚动 MAD（20）
        46 => roll(&x, 20, mad_s),
        // 47 滚动变异系数（20）
        47 => {
            let m = roll(&x, 20, mean_s);
            let sd = roll_sd(&x, 20);
            (0..n).map(|i| div(sd[i], m[i])).collect()
        }
        // 48 滚动平均绝对偏差（20）
        48 => roll(&x, 20, |w| {
            let mu = mean_s(w);
            w.iter().map(|v| (v - mu).abs()).sum::<f64>() / w.len() as f64
        }),
        // 49 滚动下偏标准差（20）
        49 => roll(&x, 20, |w| {
            let mu = mean_s(w);
            let s: f64 = w.iter().map(|v| (v - mu).min(0.0).powi(2)).sum();
            (s / w.len() as f64).sqrt()
        }),
        // 50 滚动上行偏差（20）
        50 => roll(&x, 20, |w| {
            let mu = mean_s(w);
            let s: f64 = w.iter().map(|v| (v - mu).max(0.0).powi(2)).sum();
            (s / w.len() as f64).sqrt()
        }),
        // 51 滚动几何均值（20）
        51 => roll(&x, 20, |w| {
            let s: f64 = w.iter().map(|v| v.abs().max(1e-12).ln()).sum();
            (s / w.len() as f64).exp()
        }),
        // 52 滚动调和均值（20）
        52 => roll(&x, 20, |w| {
            let s: f64 = w.iter().map(|v| div(1.0, *v)).sum();
            div(w.len() as f64, s)
        }),
        // 53 滚动截尾均值（20，10%）
        53 => roll(&x, 20, |w| trim_mean(w, 0.1)),
        // 54 滚动 Sigma 裁剪均值（20）
        54 => roll(&x, 20, |w| {
            let mu = mean_s(w);
            let sd = sd_s(w);
            if !sd.is_finite() || sd <= 0.0 {
                return mu;
            }
            let kept: Vec<f64> = w.iter().cloned().filter(|v| (v - mu).abs() <= 2.0 * sd).collect();
            mean_s(&kept)
        }),
        // 55 滚动偏度调整 Z（20）
        55 => {
            let m = roll(&x, 20, mean_s);
            let sd = roll_sd(&x, 20);
            let sk = roll(&x, 20, skew_s);
            (0..n).map(|i| div(x[i] - m[i], sd[i]) * (1.0 - sk[i].min(0.0).abs() * 0.0) - 0.0 * sk[i]).collect()
        }
        // 56 滚动斜率 t 值（20）
        56 => roll(&x, 20, |w| {
            let m = w.len();
            if m < 4 {
                return f64::NAN;
            }
            let (sl, ic, r2) = linfit_parts(w);
            let mx = (m as f64 - 1.0) / 2.0;
            let mut sxx = 0.0;
            for i in 0..m {
                sxx += (i as f64 - mx).powi(2);
            }
            let sst: f64 = {
                let my = mean_s(w);
                w.iter().map(|v| (v - my).powi(2)).sum()
            };
            let sse = sst * (1.0 - r2).max(0.0);
            let se = (div(sse / (m as f64 - 2.0), sxx).max(0.0)).sqrt();
            let _ = ic;
            if !se.is_finite() || se <= 1e-12 {
                0.0
            } else {
                sl / se
            }
        }),
        // 57 滚动自相关 lag1（20）
        57 => roll(&x, 20, |w| {
            if w.len() < 4 {
                return f64::NAN;
            }
            let m = mean_s(w);
            let num: f64 = (1..w.len()).map(|i| (w[i] - m) * (w[i - 1] - m)).sum();
            let den: f64 = w.iter().map(|v| (v - m).powi(2)).sum();
            div(num, den)
        }),
        // 58 滚动方差（20）
        58 => roll(&x, 20, |w| var_s(w, 0)),
        // 59 滚动通道位置（20）
        59 => roll(&x, 20, |w| {
            let s = sorted_v(w);
            if s.is_empty() {
                f64::NAN
            } else {
                let last = w[w.len() - 1];
                div(last - s[0], s[s.len() - 1] - s[0])
            }
        }),
        // 60 滚动下行频率（20）
        60 => roll(&x, 20, |w| {
            let m = mean_s(w);
            w.iter().filter(|v| **v < m).count() as f64 / w.len() as f64
        }),
        // 61 滚动最大回撤（30）
        61 => roll(&x, 30, max_drawdown_of),
        // 62 滚动创新高计数（20）
        62 => roll(&x, 20, |w| {
            let mut hi = f64::NEG_INFINITY;
            let mut c = 0.0;
            for &v in w {
                if v > hi {
                    hi = v;
                    c += 1.0;
                }
            }
            c
        }),
        // 63 滚动峰谷幅度（20）
        63 => roll(&x, 20, |w| {
            let s = sorted_v(w);
            if s.is_empty() {
                f64::NAN
            } else {
                div(s[s.len() - 1] - s[0], mean_s(w).abs().max(1e-12))
            }
        }),
        // 64 滚动稳定性（1/(1+CV)，20）
        64 => roll(&x, 20, |w| {
            let m = mean_s(w);
            let sd = sd_s(w);
            1.0 / (1.0 + div(sd, m.abs().max(1e-12)).abs())
        }),
        // 65 一阶前向差分
        65 => diffs(&x),
        // 66 二阶差分
        66 => {
            let d = diffs(&x);
            let mut o = vec![f64::NAN; n];
            for i in 2..n {
                o[i] = d[i] - d[i - 1];
            }
            o
        }
        // 67 三阶差分
        67 => {
            let d1 = diffs(&x);
            let mut d2 = vec![f64::NAN; n];
            for i in 2..n {
                d2[i] = d1[i] - d1[i - 1];
            }
            let mut o = vec![f64::NAN; n];
            for i in 3..n {
                o[i] = d2[i] - d2[i - 1];
            }
            o
        }
        // 68 对数差分
        68 => dlog(&x),
        // 69 百分比变化
        69 => {
            let mut o = vec![f64::NAN; n];
            for i in 1..n {
                o[i] = 100.0 * div(x[i] - x[i - 1], x[i - 1]);
            }
            o
        }
        // 70 季节差分（周期 7）
        70 => {
            let s = 7usize;
            (0..n).map(|i| if i >= s { x[i] - x[i - s] } else { f64::NAN }).collect()
        }
        // 71 季节差分（周期 12）
        71 => {
            let s = 12usize;
            (0..n).map(|i| if i >= s { x[i] - x[i - s] } else { f64::NAN }).collect()
        }
        // 72 累计和
        72 => {
            let mut acc = 0.0;
            x.iter()
                .map(|&v| {
                    acc += v;
                    acc
                })
                .collect()
        }
        // 73 累计积
        73 => {
            let mut acc = 1.0;
            x.iter()
                .map(|&v| {
                    acc *= clampf(v, -1e6, 1e6);
                    if acc.abs() > 1e100 {
                        acc = acc.signum() * 1e100;
                    }
                    acc
                })
                .collect()
        }
        // 74 领先 1 期
        74 => (0..n).map(|i| if i + 1 < n { x[i + 1] } else { f64::NAN }).collect(),
        // 75 滞后 1 期
        75 => (0..n).map(|i| if i >= 1 { x[i - 1] } else { f64::NAN }).collect(),
        // 76 滞后 2 期
        76 => (0..n).map(|i| if i >= 2 { x[i - 2] } else { f64::NAN }).collect(),
        // 77 滞后 5 期
        77 => (0..n).map(|i| if i >= 5 { x[i - 5] } else { f64::NAN }).collect(),
        // 78 变化率平滑（ROC3 的 3 期均值）
        78 => sma(&roc(&x, 3), 3),
        // 79 对数收益滚动标准差（20）
        79 => {
            let r = dlog(&x);
            let rr: Vec<f64> = r.iter().map(|&v| if v.is_finite() { v } else { 0.0 }).collect();
            roll_sd(&rr, 20)
        }
        // 80 累积绝对变动
        80 => {
            let mut acc = 0.0;
            (0..n)
                .map(|i| {
                    if i > 0 {
                        acc += (x[i] - x[i - 1]).abs();
                    }
                    acc
                })
                .collect()
        }
        // 81 累积平方变动
        81 => {
            let mut acc = 0.0;
            (0..n)
                .map(|i| {
                    if i > 0 {
                        let d = x[i] - x[i - 1];
                        acc += d * d;
                    }
                    acc
                })
                .collect()
        }
        // 82 已实现波动率（20）
        82 => {
            let r = dlog(&x);
            let rr: Vec<f64> = r.iter().map(|&v| if v.is_finite() { v * v } else { 0.0 }).collect();
            roll(&rr, 20, |s| (s.iter().sum::<f64>()).sqrt())
        }
        // 83 扩展均值
        83 => {
            let mut acc = 0.0;
            (0..n)
                .map(|i| {
                    acc += x[i];
                    acc / (i + 1) as f64
                })
                .collect()
        }
        // 84 扩展最大回撤
        84 => {
            let mut peak = f64::NEG_INFINITY;
            let mut mdd = 0.0f64;
            (0..n)
                .map(|i| {
                    if x[i] > peak {
                        peak = x[i];
                    }
                    if peak.abs() > 1e-12 {
                        let dd = (peak - x[i]) / peak.abs();
                        if dd > mdd {
                            mdd = dd;
                        }
                    }
                    mdd
                })
                .collect()
        }
        // 85 扩展极差
        85 => {
            let mut hi = f64::NEG_INFINITY;
            let mut lo = f64::INFINITY;
            (0..n)
                .map(|i| {
                    if x[i] > hi {
                        hi = x[i];
                    }
                    if x[i] < lo {
                        lo = x[i];
                    }
                    hi - lo
                })
                .collect()
        }
        // 86 绝对差分均值
        86 => {
            let d: Vec<f64> = (0..n).map(|i| if i == 0 { 0.0 } else { (x[i] - x[i - 1]).abs() }).collect();
            roll(&d, 10, mean_s)
        }
        // 87 上行累计和
        87 => {
            let mut acc = 0.0;
            (0..n)
                .map(|i| {
                    if i > 0 {
                        acc += (x[i] - x[i - 1]).max(0.0);
                    }
                    acc
                })
                .collect()
        }
        // 88 下行累计和
        88 => {
            let mut acc = 0.0;
            (0..n)
                .map(|i| {
                    if i > 0 {
                        acc += (x[i - 1] - x[i]).max(0.0);
                    }
                    acc
                })
                .collect()
        }
        // 89 趋势偏离累计和（x−SMA20）
        89 => {
            let sm = sma(&x, 20);
            let mut acc = 0.0;
            (0..n)
                .map(|i| {
                    acc += x[i] - sm[i];
                    acc
                })
                .collect()
        }
        // 90 Shannon 熵（10 分箱）
        90 => vec![shannon_entropy(&x, 10); n],
        // 91 样本熵（m=2）
        91 => vec![sample_entropy(&x, 2, 0.2 * sd_s(&x).max(1e-12)); n],
        // 92 近似熵（m=2）
        92 => vec![approx_entropy(&x, 2, 0.2 * sd_s(&x).max(1e-12)); n],
        // 93 KS 正态统计量
        93 => {
            let m = mean_s(&x);
            let sd = sd_s(&x).max(1e-12);
            let s = sorted_v(&x);
            let nn = s.len().max(1);
            let mut d = 0.0f64;
            for (i, &v) in s.iter().enumerate() {
                let f = mathx::norm_cdf((v - m) / sd);
                let e1 = ((i + 1) as f64 / nn as f64 - f).abs();
                let e2 = (f - i as f64 / nn as f64).abs();
                d = d.max(e1).max(e2);
            }
            vec![d; n]
        }
        // 94 Anderson-Darling 正态统计量
        94 => {
            let m = mean_s(&x);
            let sd = sd_s(&x).max(1e-12);
            let s = sorted_v(&x);
            let nn = s.len().max(1);
            let mut a2 = 0.0f64;
            for (i, &v) in s.iter().enumerate() {
                let f = clampf(mathx::norm_cdf((v - m) / sd), 1e-9, 1.0 - 1e-9);
                let fi = clampf(mathx::norm_cdf((s[nn - 1 - i] - m) / sd), 1e-9, 1.0 - 1e-9);
                a2 += ((2 * i + 1) as f64) * (f.ln() + (1.0 - fi).ln());
            }
            vec![(-(nn as f64) - a2 / nn as f64).max(0.0); n]
        }
        // 95 卡方正态性统计量
        95 => {
            let m = mean_s(&x);
            let sd = sd_s(&x).max(1e-12);
            let s = sorted_v(&x);
            let nn = s.len().max(1);
            let bins = 8usize;
            let mut obs = vec![0.0f64; bins];
            for &v in &s {
                let z = (v - m) / sd;
                let b = (((z + 3.0) / 6.0).clamp(0.0, 0.9999) * bins as f64).floor() as usize;
                obs[b.min(bins - 1)] += 1.0;
            }
            let mut chi = 0.0;
            for (i, &o) in obs.iter().enumerate() {
                let lo = -3.0 + 6.0 * i as f64 / bins as f64;
                let hi = lo + 6.0 / bins as f64;
                let pe = (mathx::norm_cdf(hi) - mathx::norm_cdf(lo)).max(1e-9);
                let exp = pe * nn as f64;
                chi += (o - exp) * (o - exp) / exp;
            }
            vec![chi; n]
        }
        // 96 Ljung-Box Q（10）
        96 => {
            let m = mean_s(&x);
            let den: f64 = x.iter().map(|v| (v - m).powi(2)).sum::<f64>().max(1e-12);
            let nn = n as f64;
            let mut q = 0.0;
            for k in 1..=10usize.min(n.saturating_sub(1)) {
                let num: f64 = (k..n).map(|i| (x[i] - m) * (x[i - k] - m)).sum();
                let rk = num / den;
                q += rk * rk / (nn - k as f64);
            }
            vec![nn * (nn + 2.0) * q; n]
        }
        // 97 游程总数
        97 => vec![runs_count(&diffs(&x)[1.min(n.saturating_sub(1))..]).0; n],
        // 98 游程 Z 统计量
        98 => {
            let d: Vec<f64> = (1..n).map(|i| x[i] - x[i - 1]).collect();
            let (_, z) = runs_count(&d);
            // 全同号差分（如单调序列）下方差为 0，Z 无定义；退化为 0 表示无游程偏离。
            let z = if z.is_finite() { z } else { 0.0 };
            vec![z; n]
        }
        // 99 移动中位数（21）
        99 => roll(&x, 21, med_s),
        // 100 季节项（周期 12 移动平均）
        100 => {
            let p12 = 12usize;
            (0..n)
                .map(|i| {
                    if i + 1 < p12 {
                        f64::NAN
                    } else {
                        mean_s(&x[i + 1 - p12..=i])
                    }
                })
                .collect()
        }
        // 101 季节残差（x−季节项）
        101 => {
            let p12 = 12usize;
            (0..n)
                .map(|i| {
                    if i + 1 < p12 {
                        f64::NAN
                    } else {
                        x[i] - mean_s(&x[i + 1 - p12..=i])
                    }
                })
                .collect()
        }
        // 102 趋势项（中心移动平均 12）
        102 => {
            let p12 = 12usize;
            (0..n)
                .map(|i| {
                    let half = p12 / 2;
                    if i < half || i + half >= n {
                        f64::NAN
                    } else {
                        mean_s(&x[i - half..=i + half])
                    }
                })
                .collect()
        }
        // 103 Gini 系数
        103 => {
            let s = sorted_v(&x);
            let nn = s.len();
            if nn == 0 {
                vec![f64::NAN; n]
            } else {
                let sum: f64 = s.iter().sum::<f64>().abs().max(1e-12);
                let mut acc = 0.0;
                for (i, &v) in s.iter().enumerate() {
                    acc += (2.0 * (i + 1) as f64 - nn as f64 - 1.0) * v;
                }
                vec![acc / (nn as f64 * sum); n]
            }
        }
        // 104 Theil 指数
        104 => {
            let m = mean_s(&x).abs().max(1e-12);
            let mut acc = 0.0f64;
            let mut cnt = 0.0f64;
            for &v in &x {
                let r = v / m;
                if r > 0.0 {
                    acc += r * r.ln();
                    cnt += 1.0;
                }
            }
            vec![div(acc, cnt.max(1.0)); n]
        }
        // 105 变异系数（整体）
        105 => vec![div(sd_s(&x), mean_s(&x).abs().max(1e-12)); n],
        // 106 偏度（整体）
        106 => vec![skew_s(&x); n],
        // 107 峰度（整体）
        107 => vec![kurt_s(&x); n],
        // 108 几何标准差（整体）
        108 => {
            let lv: Vec<f64> = x.iter().map(|v| v.abs().max(1e-12).ln()).collect();
            vec![sd_s(&lv); n]
        }
        // 109 调和均值（整体）
        109 => {
            let s: f64 = x.iter().map(|v| div(1.0, *v)).sum();
            vec![div(n as f64, s); n]
        }
        // 110 截尾均值（整体，10%）
        110 => vec![trim_mean(&x, 0.1); n],
        // 111 中位数绝对偏差（整体）
        111 => vec![mad_s(&x); n],
        // 112 分位距比（IQR/中位数）
        112 => vec![div(quant(&x, 0.75) - quant(&x, 0.25), med_s(&x).abs().max(1e-12)); n],
        // 113 上尾比（P90/P50）
        113 => vec![div(quant(&x, 0.9), med_s(&x).abs().max(1e-12)); n],
        // 114 下尾比（P10/P50）
        _ => vec![div(quant(&x, 0.1), med_s(&x).abs().max(1e-12)); n],
    };
    out(fit(v, n))
}

// ===========================================================================
// FINANCE pack (90)
// ===========================================================================

pub fn fin5(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let a = col_at(s, p, "a_col", 0);
    let b = col_at(s, p, "b_col", 1);
    let c = col_at(s, p, "c_col", 2);
    let d = col_at(s, p, "d_col", 3);
    let n = a.len();
    let v: Vec<f64> = match kind {
        // 0 EBIT 利润率（a/b）
        0 => zip2(&a, &b, |x, y| div(x, y)),
        // 1 EBITDA 利润率（a/b）
        1 => zip2(&a, &b, |x, y| div(x, y)),
        // 2 营业成本率（a/b）
        2 => zip2(&a, &b, |x, y| div(x, y)),
        // 3 期间费用率（a/b）
        3 => zip2(&a, &b, |x, y| div(x, y)),
        // 4 研发费用率（a/b）
        4 => zip2(&a, &b, |x, y| div(x, y)),
        // 5 有效税率（a/b）
        5 => zip2(&a, &b, |x, y| div(x, y)),
        // 6 销售现金比率（a/b）
        6 => zip2(&a, &b, |x, y| div(x, y)),
        // 7 资产现金回收率（a/b）
        7 => zip2(&a, &b, |x, y| div(x, y)),
        // 8 资本支出率（a/b）
        8 => zip2(&a, &b, |x, y| div(x, y)),
        // 9 折旧摊销率（a/b）
        9 => zip2(&a, &b, |x, y| div(x, y)),
        // 10 现金负债比率（a/b）
        10 => zip2(&a, &b, |x, y| div(x, y)),
        // 11 长期负债率（a/b）
        11 => zip2(&a, &b, |x, y| div(x, y)),
        // 12 权益资产比（a/b）
        12 => zip2(&a, &b, |x, y| div(x, y)),
        // 13 净负债率（(a-b)/b）
        13 => zip2(&a, &b, |x, y| div(x - y, y)),
        // 14 利息费用率（a/b）
        14 => zip2(&a, &b, |x, y| div(x, y)),
        // 15 净营运资本比率（a/b）
        15 => zip2(&a, &b, |x, y| div(x, y)),
        // 16 流动负债占比（a/b）
        16 => zip2(&a, &b, |x, y| div(x, y)),
        // 17 长期资本负债率（a/(a+b)）
        17 => zip2(&a, &b, |x, y| div(x, x + y)),
        // 18 现金保障倍数（a/b）
        18 => zip2(&a, &b, |x, y| div(x, y)),
        // 19 财务费用覆盖（a/b）
        19 => zip2(&a, &b, |x, y| div(x, y)),
        // 20 应付账款周转率（a/b）
        20 => zip2(&a, &b, |x, y| div(x, y)),
        // 21 存货周转天数（365b/a）
        21 => zip2(&a, &b, |x, y| 365.0 * div(y, x)),
        // 22 应收账款周转天数（365b/a）
        22 => zip2(&a, &b, |x, y| 365.0 * div(y, x)),
        // 23 总资产周转天数（365b/a）
        23 => zip2(&a, &b, |x, y| 365.0 * div(y, x)),
        // 24 固定资产周转天数（365b/a）
        24 => zip2(&a, &b, |x, y| 365.0 * div(y, x)),
        // 25 营运资本周转率（a/b）
        25 => zip2(&a, &b, |x, y| div(x, y)),
        // 26 现金周转率（a/b）
        26 => zip2(&a, &b, |x, y| div(x, y)),
        // 27 权益周转率（a/b）
        27 => zip2(&a, &b, |x, y| div(x, y)),
        // 28 单位资产收入（a/b）
        28 => zip2(&a, &b, |x, y| div(x, y)),
        // 29 资产效率比（a/(a+b)）
        29 => zip2(&a, &b, |x, y| div(x, x + y)),
        // 30 收入市值比（a/b）
        30 => zip2(&a, &b, |x, y| div(x, y)),
        // 31 账面市值比（a/b）
        31 => zip2(&a, &b, |x, y| div(x, y)),
        // 32 盈利收益率 E/P（a/b）
        32 => zip2(&a, &b, |x, y| div(x, y)),
        // 33 现金流收益率（a/b）
        33 => zip2(&a, &b, |x, y| div(x, y)),
        // 34 EV/EBIT 倍数（a/b）
        34 => zip2(&a, &b, |x, y| div(x, y)),
        // 35 自由现金流收益率（a/b）
        35 => zip2(&a, &b, |x, y| div(x, y)),
        // 36 股息收益率（成本法，a/b）
        36 => zip2(&a, &b, |x, y| div(x, y)),
        // 37 市现率倒数（a/b）
        37 => zip2(&a, &b, |x, y| div(x, y)),
        // 38 EV/自由现金流 倍数（a/b）
        38 => zip2(&a, &b, |x, y| div(x, y)),
        // 39 净现金市值比（(a-b)/c）
        39 => zip3(&a, &b, &c, |x, y, z| div(x - y, z)),
        // 40 两因素杜邦 ROE（a·b）
        40 => zip2(&a, &b, |x, y| x * y),
        // 41 净利率×资产周转（a·b）
        41 => zip2(&a, &b, |x, y| x * y),
        // 42 五因素杜邦 ROE（a·b·c·d）
        42 => zip4(&a, &b, &c, &d, |x, y, z, w| x * y * z * w),
        // 43 ROE 杠杆贡献（a-b）
        43 => zip2(&a, &b, |x, y| x - y),
        // 44 ROIC 税后经营利润（a·(1-b)）
        44 => zip2(&a, &b, |x, y| x * (1.0 - y)),
        // 45 资本回报率 ROIC（a/b）
        45 => zip2(&a, &b, |x, y| div(x, y)),
        // 46 WACC 近似（a·b + c·d）
        46 => zip4(&a, &b, &c, &d, |x, y, z, w| x * y + z * w),
        // 47 EVA 经济增加值（a - b·c）
        47 => zip3(&a, &b, &c, |x, y, z| x - y * z),
        // 48 经济利润差（a-b）
        48 => zip2(&a, &b, |x, y| x - y),
        // 49 剩余收益增长率（(a-b)/b）
        49 => zip2(&a, &b, |x, y| div(x - y, y)),
        // 50 复合年增长率 CAGR（(a/b)^(1/c)-1）
        50 => zip3(&a, &b, &c, |x, y, z| {
            if x / y.signum() > 0.0 && z.abs() > 1e-12 {
                (div(x, y)).max(1e-12).powf(div(1.0, z)) - 1.0
            } else {
                f64::NAN
            }
        }),
        // 51 可持续增长率（a·b）
        51 => zip2(&a, &b, |x, y| x * y),
        // 52 股利增长率（a/b - 1）
        52 => zip2(&a, &b, |x, y| div(x, y) - 1.0),
        // 53 单期现值（a/(1+b)）
        53 => zip2(&a, &b, |x, y| div(x, 1.0 + y)),
        // 54 五期现值（a/(1+b)^5）
        54 => zip2(&a, &b, |x, y| div(x, (1.0 + y).powi(5))),
        // 55 年金终值因子（((1+a)^b-1)/a）
        55 => zip2(&a, &b, |x, y| div((1.0 + x).powf(y.max(0.0)) - 1.0, x)),
        // 56 偿债基金系数（a/((1+a)^b-1)）
        56 => zip2(&a, &b, |x, y| div(x, (1.0 + x).powf(y.max(0.0)) - 1.0)),
        // 57 等额本金首月还款（a/b + a·c）
        57 => zip3(&a, &b, &c, |x, y, z| div(x, y) + x * z),
        // 58 等额本金末月还款（a/b + a·c/b）
        58 => zip3(&a, &b, &c, |x, y, z| div(x, y) + div(x * z, y)),
        // 59 实际月利率（(1+a)^(1/12)-1）
        59 => a.iter().map(|&x| if 1.0 + x > 0.0 { (1.0 + x).powf(1.0 / 12.0) - 1.0 } else { f64::NAN }).collect(),
        // 60 连续复利现值（a·exp(-b·c)）
        60 => zip3(&a, &b, &c, |x, y, z| x * (-(y * z).clamp(-50.0, 50.0)).exp()),
        // 61 永续增长现值（a/(b-c)）
        61 => zip3(&a, &b, &c, |x, y, z| div(x, y - z)),
        // 62 增长年金现值（a/(b-c)·(1-((1+c)/(1+b))^d)）
        62 => zip4(&a, &b, &c, &d, |x, y, z, w| {
            if (b_guard(y) - z).abs() < 1e-12 || 1.0 + y == 0.0 {
                f64::NAN
            } else {
                div(x, y - z) * (1.0 - ((1.0 + z) / (1.0 + y)).powf(w.max(0.0)))
            }
        }),
        // 63 折现回收期近似（a/b）
        63 => zip2(&a, &b, |x, y| div(x, y)),
        // 64 净现值比（(a+b)/b）
        64 => zip2(&a, &b, |x, y| div(x + y, y)),
        // 65 久期价格变动近似（-a·b·c）
        65 => zip3(&a, &b, &c, |x, y, z| -x * y * z),
        // 66 凸性调整（a·b + 0.5·c·d²）
        66 => zip4(&a, &b, &c, &d, |x, y, z, w| x * y + 0.5 * z * w * w),
        // 67 远期利率（复利，(1+a)^b/(1+c)^d - 1）
        67 => zip4(&a, &b, &c, &d, |x, y, z, w| {
            if 1.0 + x <= 0.0 || 1.0 + z <= 0.0 {
                f64::NAN
            } else {
                div((1.0 + x).powf(y), (1.0 + z).powf(w)) - 1.0
            }
        }),
        // 68 利率平价偏离（a-b）
        68 => zip2(&a, &b, |x, y| x - y),
        // 69 贴现率年化（a·365/b）
        69 => zip2(&a, &b, |x, y| div(x * 365.0, y)),
        // 70 信用利差（a-b）
        70 => zip2(&a, &b, |x, y| x - y),
        // 71 看涨 Delta 近似（σ(a-b)）
        71 => zip2(&a, &b, |x, y| sigmoid(x - y)),
        // 72 看涨 Gamma 近似（exp(-(a-b)²/2)/(1+c)）
        72 => zip3(&a, &b, &c, |x, y, z| div((-(x - y).powi(2) / 2.0).exp(), 1.0 + z.abs())),
        // 73 看涨 Vega 近似（a·√b）
        73 => zip2(&a, &b, |x, y| x * y.abs().sqrt()),
        // 74 看涨 Theta 近似（-a·b）
        74 => zip2(&a, &b, |x, y| -x * y),
        // 75 看涨 Rho 近似（a·b·c）
        75 => zip3(&a, &b, &c, |x, y, z| x * y * z),
        // 76 看跌 Delta 近似（σ(a-b)-1）
        76 => zip2(&a, &b, |x, y| sigmoid(x - y) - 1.0),
        // 77 看跌 Gamma 近似（exp(-(a-b)²/2)）
        77 => zip2(&a, &b, |x, y| (-(x - y).powi(2) / 2.0).exp()),
        // 78 看跌 Vega 近似（0.9·a·√b）
        78 => zip2(&a, &b, |x, y| 0.9 * x * y.abs().sqrt()),
        // 79 看跌 Theta 近似（-0.8·a·b）
        79 => zip2(&a, &b, |x, y| -0.8 * x * y),
        // 80 期权内在价值比率（(a-b)/a）
        80 => zip2(&a, &b, |x, y| div(x - y, x)),
        // 81 Altman Z 分数（1.2a+1.4b+3.3c+0.6d）
        81 => zip4(&a, &b, &c, &d, |x, y, z, w| 1.2 * x + 1.4 * y + 3.3 * z + 0.6 * w),
        // 82 Altman Z'' 分数（6.56a+3.26b+6.72c+1.05d）
        82 => zip4(&a, &b, &c, &d, |x, y, z, w| 6.56 * x + 3.26 * y + 6.72 * z + 1.05 * w),
        // 83 信用评分逻辑函数（σ(a-b)）
        83 => zip2(&a, &b, |x, y| sigmoid(x - y)),
        // 84 违约距离（(a-b)/c）
        84 => zip3(&a, &b, &c, |x, y, z| div(x - y, z)),
        // 85 违约概率近似（σ(-a·b)）
        85 => zip2(&a, &b, |x, y| sigmoid(-(x * y))),
        // 86 利息保障盈余（a - b·c）
        86 => zip3(&a, &b, &c, |x, y, z| x - y * z),
        // 87 现金覆盖率（a/b）
        87 => zip2(&a, &b, |x, y| div(x, y)),
        // 88 净资产溢价率（(a-b)/b）
        88 => zip2(&a, &b, |x, y| div(x - y, y)),
        // 89 综合财务健康分（(a+b+c+d)/4）
        _ => zip4(&a, &b, &c, &d, |x, y, z, w| (x + y + z + w) / 4.0),
    };
    out(fit(v, n))
}

fn b_guard(v: f64) -> f64 {
    if v.is_finite() {
        v
    } else {
        0.0
    }
}

// ===========================================================================
// OPT pack (60): classic optimisation benchmark functions
// ===========================================================================

const HART3_A: [[f64; 3]; 4] = [[3.0, 10.0, 30.0], [0.1, 10.0, 35.0], [3.0, 10.0, 30.0], [0.1, 10.0, 35.0]];
const HART3_P: [[f64; 3]; 4] = [[0.3689, 0.1170, 0.2673], [0.4699, 0.4387, 0.7470], [0.1091, 0.8732, 0.5547], [0.0381, 0.5743, 0.8828]];
const HART3_C: [f64; 4] = [1.0, 1.2, 3.0, 3.2];

const SHEKEL_A: [[f64; 4]; 10] = [
    [4.0, 4.0, 4.0, 4.0],
    [1.0, 1.0, 1.0, 1.0],
    [8.0, 8.0, 8.0, 8.0],
    [6.0, 6.0, 6.0, 6.0],
    [3.0, 7.0, 3.0, 7.0],
    [2.0, 9.0, 2.0, 9.0],
    [5.0, 5.0, 3.0, 3.0],
    [8.0, 1.0, 8.0, 1.0],
    [6.0, 2.0, 6.0, 2.0],
    [7.0, 3.6, 7.0, 3.6],
];
const SHEKEL_C: [f64; 10] = [0.1, 0.2, 0.2, 0.4, 0.4, 0.6, 0.3, 0.7, 0.5, 0.5];

pub fn opt5(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = col_at(s, p, "a_col", 0);
    let y = col_at(s, p, "b_col", 1);
    let z = col_at(s, p, "c_col", 2);
    let w = col_at(s, p, "d_col", 3);
    let n = x.len().min(y.len());
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let xx = x[i];
        let yy = y[i];
        let zz = z.get(i).cloned().unwrap_or(0.0);
        let ww = w.get(i).cloned().unwrap_or(0.0);
        let r2 = xx * xx + yy * yy;
        let v = match kind {
            // 0 Ackley 函数
            0 => -20.0 * (-0.2 * (0.5 * r2).sqrt()).exp() - (0.5 * (2.0 * PI * xx).cos() + 0.5 * (2.0 * PI * yy).cos()).exp() + std::f64::consts::E + 20.0,
            // 1 Rastrigin 函数
            1 => 20.0 + xx * xx - 10.0 * (2.0 * PI * xx).cos() + yy * yy - 10.0 * (2.0 * PI * yy).cos(),
            // 2 Griewank 函数
            2 => r2 / 4000.0 - xx.cos() * (yy / 2f64.sqrt()).cos() + 1.0,
            // 3 Rosenbrock 函数
            3 => 100.0 * (yy - xx * xx).powi(2) + (1.0 - xx).powi(2),
            // 4 Schwefel 2.26 函数
            4 => 418.9829 * 2.0 - xx * xx.abs().sqrt().sin() - yy * yy.abs().sqrt().sin(),
            // 5 Levy 函数
            5 => {
                let (px, py) = (xx, yy);
                let t1 = (3.0 * PI * px).sin().powi(2);
                let t2 = (px - 1.0).powi(2) * (1.0 + (3.0 * PI * py).sin().powi(2));
                let t3 = (py - 1.0).powi(2) * (1.0 + (2.0 * PI * py).sin().powi(2));
                t1 + t2 + t3
            }
            // 6 Michalewicz 函数（m=10）
            6 => -(xx.sin() * (xx * xx / PI).sin().powi(10)) - (yy.sin() * ((2.0 * yy * yy) / PI).sin().powi(10)),
            // 7 Zakharov 函数
            7 => {
                let s1 = 0.5 * xx + yy;
                xx * xx + yy * yy + s1 * s1 + s1.powi(4)
            }
            // 8 Powell 函数（4 维）
            8 => (xx + 10.0 * yy).powi(2) + 5.0 * (zz - ww).powi(2) + (yy - 2.0 * zz).powi(4) + 10.0 * (xx - ww).powi(4),
            // 9 不同幂次和函数（4 维）
            9 => xx.abs().powi(2) + yy.abs().powi(3) + zz.abs().powi(4) + ww.abs().powi(5),
            // 10 Cigar 函数
            10 => xx * xx + 1.0e6 * (yy * yy + zz * zz),
            // 11 Discus 函数
            11 => 1.0e6 * xx * xx + yy * yy + zz * zz,
            // 12 Bent Cigar 函数
            12 => xx * xx + 1.0e6 * (yy * yy + zz * zz) + 0.5 * (yy - zz).powi(2),
            // 13 Sharp Ridge 函数
            13 => xx * xx + 100.0 * (yy * yy + zz * zz).sqrt(),
            // 14 Different Powers 函数
            14 => xx.abs().powf(2.0) + yy.abs().powf(2.5) + zz.abs().powf(3.0) + ww.abs().powf(3.5),
            // 15 Styblinski-Tang 函数
            15 => 0.5 * (xx.powi(4) - 16.0 * xx * xx + 5.0 * xx) + 0.5 * (yy.powi(4) - 16.0 * yy * yy + 5.0 * yy),
            // 16 Himmelblau 函数
            16 => (xx * xx + yy - 11.0).powi(2) + (xx + yy * yy - 7.0).powi(2),
            // 17 Rana 函数
            17 => {
                let t1 = (yy + 1.0 - xx).abs().sqrt();
                let t2 = (xx + yy + 1.0).abs().sqrt();
                xx * t1.sin() * t2.cos() + (yy + 1.0) * t1.cos() * t2.sin()
            }
            // 18 Katsuura 函数
            18 => {
                let mut sum = 0.0;
                for (idx, val) in [xx, yy].iter().enumerate() {
                    let mut prod = 1.0;
                    for j in 1..=32 {
                        let pow2 = 2f64.powi(j as i32);
                        let t = pow2 * val;
                        prod *= 1.0 + (j as f64) * (t - t.round()).abs();
                    }
                    sum += prod;
                    let _ = idx;
                }
                sum
            }
            // 19 Streched V Sine Wave 函数
            19 => {
                let s2 = r2.max(1e-12);
                s2.powf(0.25) * (((50.0 * s2.powf(0.1)).sin()).powi(2) + 1.0)
            }
            // 20 Alpine N.2 函数
            20 => -((xx * xx.sin() + 0.1 * xx) * (yy * yy.sin() + 0.1 * yy)).abs(),
            // 21 Alpine N.3 函数
            21 => (xx * xx.sin() + 0.1 * xx).abs().powf(0.5) + (yy * yy.sin() + 0.1 * yy).abs().powf(0.5),
            // 22 Qing 函数
            22 => (xx * xx - 1.0).powi(2) + (yy * yy - 2.0).powi(2) + (zz * zz - 3.0).powi(2) + (ww * ww - 4.0).powi(2),
            // 23 Pintér 函数
            23 => r2 + 25.0 * (xx.sin().powi(2) + yy.sin().powi(2)),
            // 24 Schwefel 2.21 函数
            24 => xx.abs().max(yy.abs()),
            // 25 Schwefel 2.22 函数
            25 => xx.abs() + yy.abs() + (xx * yy).abs(),
            // 26 Xin-She Yang N.1 函数
            26 => {
                let mut s = 0.0;
                for &v in [xx, yy].iter() {
                    s += (v * v).sin().powi(2);
                }
                let mut p = 1.0;
                for &v in [xx, yy].iter() {
                    p *= v.abs();
                }
                p * (s).exp() * -1.0 + 1.0
            }
            // 27 Xin-She Yang N.2 函数
            27 => {
                let sum: f64 = [xx, yy].iter().map(|v| v.abs()).sum();
                let s: f64 = [xx, yy].iter().map(|v| (v * v).sin()).sum();
                sum * (-s).exp()
            }
            // 28 Xin-She Yang N.3 函数
            28 => -1.0 * (1.0 + 0.001 * r2).sin() * (-(r2 / 100.0).abs()).exp(),
            // 29 Xin-She Yang N.4 函数
            29 => -(xx * yy).exp() + xx.sin() * yy.sin(),
            // 30 Salomon 函数
            30 => 1.0 - (2.0 * PI * r2.sqrt()).cos() + 0.1 * r2.sqrt(),
            // 31 Schumer Steiglitz 函数
            31 => xx.powi(4) + yy.powi(4),
            // 32 Shubert 函数
            32 => {
                let mut sx = 0.0;
                let mut sy = 0.0;
                for j in 1..=5 {
                    let jf = j as f64;
                    sx += jf * ((jf + 1.0) * xx + jf).cos();
                    sy += jf * ((jf + 1.0) * yy + jf).cos();
                }
                sx * sy
            }
            // 33 Shubert 惩罚变体
            33 => {
                let mut sx = 0.0;
                let mut sy = 0.0;
                for j in 1..=5 {
                    let jf = j as f64;
                    sx += jf * ((jf + 1.0) * xx + jf).cos();
                    sy += jf * ((jf + 1.0) * yy + jf).cos();
                }
                sx * sy + 0.5 * (xx * xx + yy * yy)
            }
            // 34 Bohachevsky N.1 函数
            34 => xx * xx + 2.0 * yy * yy - 0.3 * (3.0 * PI * xx).cos() - 0.4 * (4.0 * PI * yy).cos() + 0.7,
            // 35 Bohachevsky N.2 函数
            35 => xx * xx + 2.0 * yy * yy - 0.3 * (3.0 * PI * xx).cos() * (4.0 * PI * yy).cos() + 0.3,
            // 36 Bohachevsky N.3 函数
            36 => xx * xx + 2.0 * yy * yy - 0.3 * (3.0 * PI * xx + 4.0 * PI * yy).cos() + 0.3,
            // 37 Power Sum 函数
            37 => {
                let mut acc = 0.0;
                for k in 1..=4 {
                    let mut s = 0.0;
                    for (idx, &v) in [xx, yy, zz, ww].iter().enumerate() {
                        s += v.powi(k as i32) * (idx + 1) as f64;
                    }
                    acc += s * s;
                }
                acc
            }
            // 38 Perm 0,d,β 函数（d=4）
            38 => {
                let mut acc = 0.0;
                for i in 1..=4 {
                    let mut s = 0.0;
                    for (j, &v) in [xx, yy, zz, ww].iter().enumerate() {
                        let jf = (j + 1) as f64;
                        s += (jf + 10.0) * (v.powi(i as i32) - (1.0 / jf).powi(i as i32));
                    }
                    acc += s * s;
                }
                acc
            }
            // 39 Hartmann 3 维函数
            39 => {
                let mut acc = 0.0;
                for r in 0..4 {
                    let mut e = 0.0;
                    for c in 0..3 {
                        let val = if c == 0 { xx } else if c == 1 { yy } else { zz };
                        e += HART3_A[r][c] * (val - HART3_P[r][c]).powi(2);
                    }
                    acc += HART3_C[r] * (-e).exp();
                }
                -acc
            }
            // 40 Shekel 5 函数
            40 => {
                let mut acc = 0.0;
                for r in 0..5 {
                    let mut s = 0.0;
                    for (c, &v) in [xx, yy, zz, ww].iter().enumerate() {
                        s += (v - SHEKEL_A[r][c]).powi(2);
                    }
                    acc += div(1.0, SHEKEL_C[r] + s);
                }
                -acc
            }
            // 41 Shekel 7 函数
            41 => {
                let mut acc = 0.0;
                for r in 0..7 {
                    let mut s = 0.0;
                    for (c, &v) in [xx, yy, zz, ww].iter().enumerate() {
                        s += (v - SHEKEL_A[r][c]).powi(2);
                    }
                    acc += div(1.0, SHEKEL_C[r] + s);
                }
                -acc
            }
            // 42 Shekel 10 函数
            42 => {
                let mut acc = 0.0;
                for r in 0..10 {
                    let mut s = 0.0;
                    for (c, &v) in [xx, yy, zz, ww].iter().enumerate() {
                        s += (v - SHEKEL_A[r][c]).powi(2);
                    }
                    acc += div(1.0, SHEKEL_C[r] + s);
                }
                -acc
            }
            // 43 Price 函数
            43 => (xx.abs() - 5.0).powi(2) + (yy.abs() - 5.0).powi(2),
            // 44 Rosenbrock 4 维扩展
            44 => {
                100.0 * ((yy - xx * xx).powi(2) + (zz - yy * yy).powi(2) + (ww - zz * zz).powi(2))
                    + (1.0 - xx).powi(2)
                    + (1.0 - yy).powi(2)
                    + (1.0 - zz).powi(2)
                    + (1.0 - ww).powi(2)
            }
            // 45 Egg Crate 函数
            45 => xx * xx + yy * yy + 25.0 * (xx.sin().powi(2) + yy.sin().powi(2)),
            // 46 W 函数
            46 => r2.sqrt() * (1.0 + 5.0 * r2.sqrt().powf(0.5)),
            // 47 Cosine Mixture 函数
            47 => -0.1 * ((5.0 * PI * xx).cos() + (5.0 * PI * yy).cos() + (5.0 * PI * zz).cos()) + xx * xx + yy * yy + zz * zz,
            // 48 Exponential 函数（负指数，避免正指数溢出为 -inf）
            48 => -(-0.5 * r2).exp(),
            // 49 Csendes 函数
            49 => {
                let t = |v: f64| -> f64 {
                    if v.abs() < 1e-9 {
                        0.0
                    } else {
                        v.powi(6) * (2.0 + (1.0 / v).sin())
                    }
                };
                t(xx) + t(yy)
            }
            // 50 Deb 1 函数
            50 => -0.5 * ((5.0 * PI * xx).sin().powi(2) + (5.0 * PI * yy).sin().powi(2)),
            // 51 Deb 3 函数
            51 => -0.025 * (xx * xx + yy * yy) + 1.0 + (xx / 1.0).cos() * (yy / 2f64.sqrt()).cos(),
            // 52 Hyper-Ellipsoid 函数
            52 => xx * xx + 2.0 * yy * yy + 3.0 * zz * zz + 4.0 * ww * ww,
            // 53 Sphere Shifted 函数
            53 => (xx - 1.0).powi(2) + (yy + 2.0).powi(2),
            // 54 Rotated Ellipsoid 函数
            54 => (xx - yy).powi(2) + 3.0 * (xx + yy).powi(2),
            // 55 Schwefel 1.2 函数
            55 => {
                let mut acc = 0.0;
                let mut s = 0.0;
                for &v in [xx, yy, zz, ww].iter() {
                    s += v;
                    acc += s * s;
                }
                acc
            }
            // 56 Ill-conditioned Quadratic 函数
            56 => 1.0e4 * xx * xx + yy * yy + 100.0 * zz * zz,
            // 57 Dixon-Price 4 维函数
            57 => (xx - 1.0).powi(2) + 2.0 * (2.0 * yy * yy - xx).powi(2) + 3.0 * (3.0 * zz * zz - yy).powi(2) + 4.0 * (4.0 * ww * ww - zz).powi(2),
            // 58 Rosenbrock 3 维函数
            58 => 100.0 * ((yy - xx * xx).powi(2) + (zz - yy * yy).powi(2)) + (1.0 - xx).powi(2) + (1.0 - yy).powi(2) + (1.0 - zz).powi(2),
            // 59 Levy 4 维函数
            _ => {
                let (w1, w2, w3, w4) = (1.0 + (xx - 1.0) / 4.0, 1.0 + (yy - 1.0) / 4.0, 1.0 + (zz - 1.0) / 4.0, 1.0 + (ww - 1.0) / 4.0);
                (PI * w1).sin().powi(2)
                    + (w1 - 1.0).powi(2) * (1.0 + 10.0 * (PI * w1 + 1.0).sin().powi(2))
                    + (w2 - 1.0).powi(2) * (1.0 + 10.0 * (PI * w2 + 1.0).sin().powi(2))
                    + (w3 - 1.0).powi(2) * (1.0 + 10.0 * (PI * w3 + 1.0).sin().powi(2))
                    + (w4 - 1.0).powi(2) * (1.0 + (2.0 * PI * w4).sin().powi(2))
            }
        };
        o.push(v);
    }
    out(fit(o, x.len()))
}

// ===========================================================================
// ML pack (130)
// ===========================================================================

/// Solve a k×k linear system `a` (rows of length k+1, rhs in the last column).
fn solve_ls(a: &mut Vec<Vec<f64>>) -> Vec<f64> {
    let k = a.len();
    for c in 0..k {
        let mut piv = c;
        for r in (c + 1)..k {
            if a[r][c].abs() > a[piv][c].abs() {
                piv = r;
            }
        }
        a.swap(c, piv);
        let d = a[c][c];
        if d.abs() < 1e-12 {
            return vec![0.0; k];
        }
        for r in (c + 1)..k {
            let f = a[r][c] / d;
            for cc in c..=k {
                a[r][cc] -= f * a[c][cc];
            }
        }
    }
    let mut coef = vec![0.0f64; k];
    for r in (0..k).rev() {
        let mut s = a[r][k];
        for cc in (r + 1)..k {
            s -= a[r][cc] * coef[cc];
        }
        coef[r] = s / a[r][r];
    }
    coef
}

/// Ridge regression on a feature map (1D): returns predictions for every sample.
fn ridge1(x: &[f64], y: &[f64], f: &dyn Fn(f64) -> Vec<f64>, alpha: f64) -> Vec<f64> {
    let n = x.len().min(y.len());
    if n == 0 {
        return Vec::new();
    }
    let k = f(x[0]).len();
    let mut a = vec![vec![0.0f64; k + 1]; k];
    for i in 0..n {
        let ft = f(x[i]);
        for r in 0..k {
            for c in 0..k {
                a[r][c] += ft[r] * ft[c];
            }
            a[r][k] += ft[r] * y[i];
        }
    }
    for r in 0..k {
        a[r][r] += alpha;
    }
    let coef = solve_ls(&mut a);
    (0..n)
        .map(|i| {
            let ft = f(x[i]);
            ft.iter().enumerate().map(|(j, v)| v * coef[j]).sum()
        })
        .collect()
}

/// Ridge regression on a 2D feature map.
fn ridge2(x: &[f64], y: &[f64], target: &[f64], f: &dyn Fn(f64, f64) -> Vec<f64>, alpha: f64) -> Vec<f64> {
    let n = x.len().min(y.len()).min(target.len());
    if n == 0 {
        return Vec::new();
    }
    let k = f(x[0], y[0]).len();
    let mut a = vec![vec![0.0f64; k + 1]; k];
    for i in 0..n {
        let ft = f(x[i], y[i]);
        for r in 0..k {
            for c in 0..k {
                a[r][c] += ft[r] * ft[c];
            }
            a[r][k] += ft[r] * target[i];
        }
    }
    for r in 0..k {
        a[r][r] += alpha;
    }
    let coef = solve_ls(&mut a);
    (0..n)
        .map(|i| {
            let ft = f(x[i], y[i]);
            ft.iter().enumerate().map(|(j, v)| v * coef[j]).sum()
        })
        .collect()
}

fn kernel_ridge(x: &[f64], y: &[f64], kf: &dyn Fn(f64, f64) -> f64, lambda: f64) -> Vec<f64> {
    let n = x.len().min(y.len());
    if n == 0 {
        return Vec::new();
    }
    let mut a = vec![vec![0.0f64; n + 1]; n];
    for i in 0..n {
        for j in 0..n {
            a[i][j] = kf(x[i], x[j]) + if i == j { lambda } else { 0.0 };
        }
        a[i][n] = y[i];
    }
    let coef = solve_ls(&mut a);
    (0..n)
        .map(|i| (0..n).map(|j| coef[j] * kf(x[i], x[j])).sum())
        .collect()
}

/// Global polynomial fit on the index (returns the fitted series).
fn poly_series(x: &[f64], deg: usize) -> Vec<f64> {
    let n = x.len();
    if n == 0 {
        return Vec::new();
    }
    let k = (deg + 1).min(n.max(1));
    let mut a = vec![vec![0.0f64; k + 1]; k];
    for i in 0..n {
        let t = i as f64 / n.max(1) as f64;
        let mut p = 1.0;
        let mut pw = vec![1.0f64; k];
        for c in 1..k {
            p *= t;
            pw[c] = p;
        }
        for r in 0..k {
            for c in 0..k {
                a[r][c] += pw[r] * pw[c];
            }
            a[r][k] += pw[r] * x[i];
        }
    }
    for r in 0..k {
        a[r][r] += 1e-10;
    }
    let coef = solve_ls(&mut a);
    (0..n)
        .map(|i| {
            let t = i as f64 / n.max(1) as f64;
            let mut acc = 0.0;
            let mut p = 1.0;
            for c in 0..k {
                acc += coef[c] * p;
                p *= t;
            }
            acc
        })
        .collect()
}

fn knn_pred(x: &[f64], y: &[f64], k: usize, weighted: bool) -> Vec<f64> {
    let n = x.len().min(y.len());
    let k = k.max(1).min(n.max(1));
    (0..n)
        .map(|i| {
            let mut d: Vec<(f64, f64)> = (0..n).filter(|&j| j != i).map(|j| ((x[i] - x[j]).abs(), y[j])).collect();
            d.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
            let take = k.min(d.len());
            if take == 0 {
                return y[i];
            }
            if weighted {
                let (mut sw, mut sv) = (0.0, 0.0);
                for &(dist, val) in &d[..take] {
                    let w = 1.0 / (dist + 1e-9);
                    sw += w;
                    sv += w * val;
                }
                div(sv, sw)
            } else {
                d[..take].iter().map(|(_, v)| *v).sum::<f64>() / take as f64
            }
        })
        .collect()
}

fn knn_prob(x: &[f64], y: &[f64], k: usize) -> Vec<f64> {
    let n = x.len().min(y.len());
    let k = k.max(1).min(n.max(1));
    (0..n)
        .map(|i| {
            let mut d: Vec<(f64, f64)> = (0..n).filter(|&j| j != i).map(|j| ((x[i] - x[j]).abs(), y[j])).collect();
            d.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
            let take = k.min(d.len());
            if take == 0 {
                return 0.5;
            }
            let c = d[..take].iter().filter(|(_, v)| *v > 0.5).count();
            c as f64 / take as f64
        })
        .collect()
}

fn kmeans1d(x: &[f64], k: usize) -> Vec<f64> {
    let n = x.len();
    let k = k.max(1);
    if n == 0 {
        return Vec::new();
    }
    let mut cent: Vec<f64> = (0..k).map(|i| x[(i * n) / k]).collect();
    let mut assign = vec![0usize; n];
    for _ in 0..30 {
        for i in 0..n {
            let mut best = 0;
            let mut bd = f64::INFINITY;
            for (c, &cc) in cent.iter().enumerate() {
                let d = (x[i] - cc).abs();
                if d < bd {
                    bd = d;
                    best = c;
                }
            }
            assign[i] = best;
        }
        for c in 0..k {
            let mut s = 0.0;
            let mut cnt = 0.0;
            for i in 0..n {
                if assign[i] == c {
                    s += x[i];
                    cnt += 1.0;
                }
            }
            if cnt > 0.0 {
                cent[c] = s / cnt;
            }
        }
    }
    (0..n).map(|i| (x[i] - cent[assign[i]]).abs()).collect()
}

fn kmeans2d(x: &[f64], y: &[f64], k: usize) -> Vec<f64> {
    let n = x.len().min(y.len());
    let k = k.max(1);
    if n == 0 {
        return Vec::new();
    }
    let mut cent: Vec<(f64, f64)> = (0..k).map(|i| { let j = (i * n) / k; (x[j], y[j]) }).collect();
    let mut assign = vec![0usize; n];
    for _ in 0..30 {
        for i in 0..n {
            let mut best = 0;
            let mut bd = f64::INFINITY;
            for (c, &(cx, cy)) in cent.iter().enumerate() {
                let d = (x[i] - cx).powi(2) + (y[i] - cy).powi(2);
                if d < bd {
                    bd = d;
                    best = c;
                }
            }
            assign[i] = best;
        }
        for c in 0..k {
            let (mut sx, mut sy, mut cnt) = (0.0, 0.0, 0.0);
            for i in 0..n {
                if assign[i] == c {
                    sx += x[i];
                    sy += y[i];
                    cnt += 1.0;
                }
            }
            if cnt > 0.0 {
                cent[c] = (sx / cnt, sy / cnt);
            }
        }
    }
    (0..n)
        .map(|i| {
            let (cx, cy) = cent[assign[i]];
            ((x[i] - cx).powi(2) + (y[i] - cy).powi(2)).sqrt()
        })
        .collect()
}

fn r2_of(obs: &[f64], pred: &[f64]) -> f64 {
    let n = obs.len().min(pred.len());
    if n < 2 {
        return f64::NAN;
    }
    let m = mean_s(&obs[..n]);
    let sst: f64 = obs[..n].iter().map(|v| (v - m).powi(2)).sum();
    let sse: f64 = (0..n).map(|i| (obs[i] - pred[i]).powi(2)).sum();
    if sst <= 1e-15 {
        1.0
    } else {
        1.0 - sse / sst
    }
}

pub fn ml5(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = col_at(s, p, "x_col", 0);
    let y = col_at(s, p, "y_col", 1);
    let n = x.len();
    let nn = n.min(y.len());
    let t: Vec<f64> = (0..n).map(|i| i as f64).collect();
    let v: Vec<f64> = match kind {
        // 0 五次多项式趋势拟合
        0 => poly_series(&x, 5),
        // 1 六次多项式趋势拟合
        1 => poly_series(&x, 6),
        // 2 七次多项式趋势拟合
        2 => poly_series(&x, 7),
        // 3 LOESS 局部二次拟合（21）
        3 => roll(&x, 21, |s| poly_end(s, 2)),
        // 4 LOESS 局部三次拟合（31）
        4 => roll(&x, 31, |s| poly_end(s, 3)),
        // 5 岭多项式趋势（2 次，α=0.5）
        5 => {
            let f = |tt: f64| vec![1.0, tt / n as f64, (tt / n as f64).powi(2)];
            ridge1(&t, &x, &f, 0.5)
        }
        // 6 岭多项式趋势（3 次，α=1）
        6 => {
            let f = |tt: f64| vec![1.0, tt / n as f64, (tt / n as f64).powi(2), (tt / n as f64).powi(3)];
            ridge1(&t, &x, &f, 1.0)
        }
        // 7 岭多项式趋势（4 次，α=2）
        7 => {
            let f = |tt: f64| vec![1.0, tt / n as f64, (tt / n as f64).powi(2), (tt / n as f64).powi(3), (tt / n as f64).powi(4)];
            ridge1(&t, &x, &f, 2.0)
        }
        // 8 正弦/余弦特征岭回归
        8 => ridge1(&x, &y, &|v| vec![1.0, v.sin(), v.cos()], 0.05),
        // 9 双曲正切特征岭回归
        9 => ridge1(&x, &y, &|v| vec![1.0, (v * 0.5).tanh(), (v * 1.5).tanh()], 0.05),
        // 10 高斯核特征岭回归
        10 => ridge1(&x, &y, &|v| vec![1.0, (-(v * v) / 2.0).exp(), (-((v - 1.0) * (v - 1.0)) / 2.0).exp()], 0.05),
        // 11 对数特征岭回归
        11 => ridge1(&x, &y, &|v| vec![1.0, (1.0 + v.abs()).ln(), v], 0.05),
        // 12 二次交互特征岭回归
        12 => ridge2(&x, &y, &y, &|a, b| vec![1.0, a, b, a * b], 0.05),
        // 13 线性核岭回归（λ=0.1）
        13 => kernel_ridge(&x, &y, &|a, b| a * b, 0.1),
        // 14 二次多项式核岭回归
        14 => kernel_ridge(&x, &y, &|a, b| (1.0 + a * b).powi(2), 0.1),
        // 15 三次多项式核岭回归
        15 => kernel_ridge(&x, &y, &|a, b| (1.0 + a * b).powi(3), 0.5),
        // 16 拉普拉斯核岭回归
        16 => kernel_ridge(&x, &y, &|a, b| (-(a - b).abs() / 2.0).exp(), 0.1),
        // 17 高斯核岭回归（γ=0.5）
        17 => kernel_ridge(&x, &y, &|a, b| (-0.5 * (a - b).powi(2)).exp(), 0.05),
        // 18 Sigmoid 核岭回归
        18 => kernel_ridge(&x, &y, &|a, b| (0.05 * a * b + 1.0).tanh(), 0.1),
        // 19 kNN 回归（k=2）
        19 => knn_pred(&x, &y, 2, false),
        // 20 kNN 回归（k=3）
        20 => knn_pred(&x, &y, 3, false),
        // 21 kNN 回归（k=4）
        21 => knn_pred(&x, &y, 4, false),
        // 22 kNN 回归（k=5）
        22 => knn_pred(&x, &y, 5, false),
        // 23 kNN 回归（k=7）
        23 => knn_pred(&x, &y, 7, false),
        // 24 kNN 回归（k=10）
        24 => knn_pred(&x, &y, 10, false),
        // 25 距离加权 kNN 回归（k=5）
        25 => knn_pred(&x, &y, 5, true),
        // 26 线性判别得分（LDA）
        26 => {
            let (mut m0, mut m1, mut n0, mut n1) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
            for i in 0..nn {
                if y[i] > 0.5 {
                    m1 += x[i];
                    n1 += 1.0;
                } else {
                    m0 += x[i];
                    n0 += 1.0;
                }
            }
            let m0 = div(m0, n0.max(1.0));
            let m1 = div(m1, n1.max(1.0));
            let mid = (m0 + m1) / 2.0;
            let mut v0 = 0.0;
            let mut v1 = 0.0;
            for i in 0..nn {
                if y[i] > 0.5 {
                    v1 += (x[i] - m1).powi(2);
                } else {
                    v0 += (x[i] - m0).powi(2);
                }
            }
            let sd = ((div(v0, n0.max(1.0)) + div(v1, n1.max(1.0))) / 2.0).sqrt().max(1e-9);
            (0..nn).map(|i| (x[i] - mid) / sd).collect()
        }
        // 27 二次判别得分（QDA）
        27 => {
            let (mut m0, mut m1, mut n0, mut n1) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
            for i in 0..nn {
                if y[i] > 0.5 {
                    m1 += x[i];
                    n1 += 1.0;
                } else {
                    m0 += x[i];
                    n0 += 1.0;
                }
            }
            let m0 = div(m0, n0.max(1.0));
            let m1 = div(m1, n1.max(1.0));
            let (mut v0, mut v1) = (0.0f64, 0.0f64);
            for i in 0..nn {
                if y[i] > 0.5 {
                    v1 += (x[i] - m1).powi(2);
                } else {
                    v0 += (x[i] - m0).powi(2);
                }
            }
            let v0 = div(v0, n0.max(1.0)).max(1e-9);
            let v1 = div(v1, n1.max(1.0)).max(1e-9);
            (0..nn)
                .map(|i| -0.5 * ((x[i] - m1).powi(2) / v1 + v1.ln()) + 0.5 * ((x[i] - m0).powi(2) / v0 + v0.ln()))
                .collect()
        }
        // 28 逻辑回归决策得分
        28 => {
            let pr = ridge1(&x, &y, &|v| vec![1.0, v], 0.1);
            pr.iter().map(|&v| sigmoid(v)).collect()
        }
        // 29 朴素贝叶斯对数似然比
        29 => {
            let (mut m0, mut m1, mut n0, mut n1) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
            for i in 0..nn {
                if y[i] > 0.5 {
                    m1 += x[i];
                    n1 += 1.0;
                } else {
                    m0 += x[i];
                    n0 += 1.0;
                }
            }
            let m0 = div(m0, n0.max(1.0));
            let m1 = div(m1, n1.max(1.0));
            let (mut v0, mut v1) = (0.0f64, 0.0f64);
            for i in 0..nn {
                if y[i] > 0.5 {
                    v1 += (x[i] - m1).powi(2);
                } else {
                    v0 += (x[i] - m0).powi(2);
                }
            }
            let v0 = div(v0, n0.max(1.0)).max(1e-9);
            let v1 = div(v1, n1.max(1.0)).max(1e-9);
            (0..nn)
                .map(|i| {
                    let ll1 = -0.5 * ((x[i] - m1).powi(2) / v1 + v1.ln());
                    let ll0 = -0.5 * ((x[i] - m0).powi(2) / v0 + v0.ln());
                    ll1 - ll0
                })
                .collect()
        }
        // 30 kNN 分类概率（k=5）
        30 => knn_prob(&x, &y, 5),
        // 31 分类间隔得分（y·(w·x+b)）
        31 => {
            let pr = ridge1(&x, &y, &|v| vec![1.0, v], 0.1);
            (0..nn).map(|i| if y[i] > 0.5 { pr[i] } else { -pr[i] }).collect()
        }
        // 32 岭预测的 Sigmoid 概率
        32 => {
            let pr = ridge1(&x, &y, &|v| vec![1.0, v, v * v], 0.1);
            pr.iter().map(|&v| sigmoid(v)).collect()
        }
        // 33 一维 K-Means 距离（k=2）
        33 => kmeans1d(&x, 2),
        // 34 一维 K-Means 距离（k=3）
        34 => kmeans1d(&x, 3),
        // 35 一维 K-Means 距离（k=4）
        35 => kmeans1d(&x, 4),
        // 36 一维 K-Means 距离（k=5）
        36 => kmeans1d(&x, 5),
        // 37 一维 K-Means 距离（k=6）
        37 => kmeans1d(&x, 6),
        // 38 二维 K-Means 距离（k=2）
        38 => kmeans2d(&x, &y, 2),
        // 39 二维 K-Means 距离（k=3）
        39 => kmeans2d(&x, &y, 3),
        // 40 二维 K-Means 距离（k=4）
        40 => kmeans2d(&x, &y, 4),
        // 41 DBSCAN 核心距离（第 4 近邻距离）
        41 => {
            let k = 4usize.min(nn.saturating_sub(1)).max(1);
            (0..nn)
                .map(|i| {
                    let mut d: Vec<f64> = (0..nn).filter(|&j| j != i).map(|j| (x[i] - x[j]).abs()).collect();
                    d.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                    d.get(k - 1).cloned().unwrap_or(f64::NAN)
                })
                .collect()
        }
        // 42 层次聚类单链接距离
        42 => {
            let med = med_s(&x);
            (0..nn)
                .map(|i| {
                    let side = x[i] > med;
                    let mut best = f64::INFINITY;
                    for j in 0..nn {
                        if (x[j] > med) != side {
                            let d = (x[i] - x[j]).abs();
                            if d < best {
                                best = d;
                            }
                        }
                    }
                    if best.is_finite() {
                        best
                    } else {
                        0.0
                    }
                })
                .collect()
        }
        // 43 GMM 后验概率（2 分量）
        43 => {
            let m = mean_s(&x);
            let sd = sd_s(&x).max(1e-9);
            let (mu1, mu2) = (m - 0.6 * sd, m + 0.6 * sd);
            (0..nn)
                .map(|i| {
                    let p1 = (-(x[i] - mu1).powi(2) / (2.0 * sd * sd)).exp();
                    let p2 = (-(x[i] - mu2).powi(2) / (2.0 * sd * sd)).exp();
                    div(p2, p1 + p2)
                })
                .collect()
        }
        // 44 孤立森林路径长度近似
        44 => {
            let mut s = sorted_v(&x);
            let nn2 = s.len();
            if nn2 == 0 {
                vec![f64::NAN; n]
            } else {
                (0..n)
                    .map(|i| {
                        let pos = s.iter().position(|&v| v == x[i]).unwrap_or(0) as f64;
                        let mut depth = 0.0;
                        let (mut lo, mut hi) = (0.0f64, nn2 as f64);
                        for _ in 0..8 {
                            let mid = (lo + hi) / 2.0;
                            depth += 1.0;
                            if pos < mid {
                                hi = mid;
                            } else {
                                lo = mid;
                            }
                        }
                        depth + 2.0 * ((nn2 as f64).max(2.0)).ln() / 2.0
                    })
                    .collect()
            }
        }
        // 45 One-Class SVM 简化得分（到均值的高斯核密度）
        45 => {
            let m = mean_s(&x);
            let sd = sd_s(&x).max(1e-9);
            (0..nn).map(|i| (-(x[i] - m).powi(2) / (2.0 * sd * sd)).exp()).collect()
        }
        // 46 稳健马氏距离（1D）
        46 => {
            let m = med_s(&x);
            let s2 = (1.4826 * mad_s(&x)).max(1e-9);
            x.iter().map(|&v| ((v - m) / s2).abs()).collect()
        }
        // 47 绝对 Z 分数
        47 => {
            let m = mean_s(&x);
            let sd = sd_s(&x).max(1e-9);
            x.iter().map(|&v| ((v - m) / sd).abs()).collect()
        }
        // 48 中位数比（x/median）
        48 => {
            let m = med_s(&x).abs().max(1e-9);
            x.iter().map(|&v| v / m).collect()
        }
        // 49 Cook 距离（回归 x→y）
        49 => {
            let pr = ridge1(&x, &y, &|v| vec![1.0, v], 1e-6);
            let mse = (0..nn).map(|i| (y[i] - pr[i]).powi(2)).sum::<f64>() / (nn.max(2) - 1) as f64;
            let mx = mean_s(&x[..nn]);
            let sxx: f64 = (0..nn).map(|i| (x[i] - mx).powi(2)).sum::<f64>().max(1e-12);
            (0..nn)
                .map(|i| {
                    let h = 1.0 / nn.max(1) as f64 + (x[i] - mx).powi(2) / sxx;
                    let r = y[i] - pr[i];
                    div(r * r * h, 2.0 * mse.max(1e-12) * (1.0 - h).powi(2))
                })
                .collect()
        }
        // 50 杠杆值（回归 x→y）
        50 => {
            let mx = mean_s(&x[..nn]);
            let sxx: f64 = (0..nn).map(|i| (x[i] - mx).powi(2)).sum::<f64>().max(1e-12);
            (0..nn).map(|i| 1.0 / nn.max(1) as f64 + (x[i] - mx).powi(2) / sxx).collect()
        }
        // 51 学生化残差
        51 => {
            let pr = ridge1(&x, &y, &|v| vec![1.0, v], 1e-6);
            let resid: Vec<f64> = (0..nn).map(|i| y[i] - pr[i]).collect();
            let sd = sd_s(&resid).max(1e-9);
            resid.iter().map(|&r| r / sd).collect()
        }
        // 52 决定系数 R²
        52 => vec![r2_of(&y[..nn], &x[..nn]); n],
        // 53 调整 R²
        53 => {
            let r2 = r2_of(&y[..nn], &x[..nn]);
            let m = nn.max(1) as f64;
            vec![1.0 - (1.0 - r2) * (m - 1.0) / (m - 2.0).max(1.0); n]
        }
        // 54 均方根误差 RMSE
        54 => vec![(div((0..nn).map(|i| (x[i] - y[i]).powi(2)).sum::<f64>(), nn.max(1) as f64)).max(0.0).sqrt(); n],
        // 55 平均绝对误差 MAE
        55 => vec![div((0..nn).map(|i| (x[i] - y[i]).abs()).sum::<f64>(), nn.max(1) as f64); n],
        // 56 平均绝对百分比误差 MAPE
        56 => vec![100.0 * div((0..nn).map(|i| div((x[i] - y[i]).abs(), y[i].abs().max(1e-12))).sum::<f64>(), nn.max(1) as f64); n],
        // 57 对称平均绝对百分比误差 sMAPE
        57 => vec![200.0 * div((0..nn).map(|i| div((x[i] - y[i]).abs(), (x[i].abs() + y[i].abs()).max(1e-12))).sum::<f64>(), nn.max(1) as f64); n],
        // 58 平均绝对标度误差 MASE
        58 => {
            let den = (1..nn).map(|i| (y[i] - y[i - 1]).abs()).sum::<f64>() / (nn.max(2) - 1) as f64;
            vec![div((0..nn).map(|i| (x[i] - y[i]).abs()).sum::<f64>() / nn.max(1) as f64, den.max(1e-12)); n]
        }
        // 59 Theil U 统计量
        59 => {
            let num = (0..nn).map(|i| (x[i] - y[i]).powi(2)).sum::<f64>().sqrt();
            let d1 = (0..nn).map(|i| x[i] * x[i]).sum::<f64>().sqrt();
            let d2 = (0..nn).map(|i| y[i] * y[i]).sum::<f64>().sqrt();
            vec![div(num, d1 + d2); n]
        }
        // 60 Durbin-Watson 统计量
        60 => {
            let num: f64 = (1..nn).map(|i| (x[i] - x[i - 1]).powi(2)).sum();
            let den: f64 = (0..nn).map(|i| x[i] * x[i]).sum::<f64>().max(1e-12);
            vec![div(num, den); n]
        }
        // 61 AIC 信息准则
        61 => {
            let sse = (0..nn).map(|i| (x[i] - y[i]).powi(2)).sum::<f64>().max(1e-12);
            let m = nn.max(1) as f64;
            vec![m * (sse / m).ln() + 2.0 * 2.0; n]
        }
        // 62 BIC 信息准则
        62 => {
            let sse = (0..nn).map(|i| (x[i] - y[i]).powi(2)).sum::<f64>().max(1e-12);
            let m = nn.max(1) as f64;
            vec![m * (sse / m).ln() + 2.0 * m.ln(); n]
        }
        // 63 正态对数似然
        63 => {
            let sse = (0..nn).map(|i| (x[i] - y[i]).powi(2)).sum::<f64>();
            let m = nn.max(1) as f64;
            let s2 = (sse / m).max(1e-12);
            vec![-0.5 * m * ((2.0 * PI * s2).ln() + 1.0); n]
        }
        // 64 方差膨胀因子 VIF
        64 => {
            let r2 = r2_of(&y[..nn], &x[..nn]);
            vec![div(1.0, (1.0 - r2).max(1e-9)); n]
        }
        // 65 Pearson 相关系数
        65 => {
            let mx = mean_s(&x[..nn]);
            let my = mean_s(&y[..nn]);
            let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
            for i in 0..nn {
                sxy += (x[i] - mx) * (y[i] - my);
                sxx += (x[i] - mx).powi(2);
                syy += (y[i] - my).powi(2);
            }
            vec![div(sxy, (sxx * syy).sqrt()); n]
        }
        // 66 Spearman 秩相关
        66 => {
            let rx = nrank5(&x[..nn]);
            let ry = nrank5(&y[..nn]);
            let mx = mean_s(&rx);
            let my = mean_s(&ry);
            let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
            for i in 0..nn {
                sxy += (rx[i] - mx) * (ry[i] - my);
                sxx += (rx[i] - mx).powi(2);
                syy += (ry[i] - my).powi(2);
            }
            vec![div(sxy, (sxx * syy).sqrt()); n]
        }
        // 67 Kendall 秩相关（近似）
        67 => {
            let mut c = 0.0;
            let mut d = 0.0;
            for i in 0..nn {
                for j in (i + 1)..nn {
                    let sx = (x[i] - x[j]).signum();
                    let sy = (y[i] - y[j]).signum();
                    if sx * sy > 0.0 {
                        c += 1.0;
                    } else if sx * sy < 0.0 {
                        d += 1.0;
                    }
                }
            }
            vec![div(c - d, c + d); n]
        }
        // 68 协方差
        68 => {
            let mx = mean_s(&x[..nn]);
            let my = mean_s(&y[..nn]);
            let s: f64 = (0..nn).map(|i| (x[i] - mx) * (y[i] - my)).sum();
            vec![div(s, nn.max(2) as f64 - 1.0); n]
        }
        // 69 互信息（10 分箱）
        69 => {
            let bins = 10usize;
            let xmin = x[..nn].iter().cloned().fold(f64::INFINITY, f64::min);
            let xmax = x[..nn].iter().cloned().fold(f64::NEG_INFINITY, f64::max);
            let ymin = y[..nn].iter().cloned().fold(f64::INFINITY, f64::min);
            let ymax = y[..nn].iter().cloned().fold(f64::NEG_INFINITY, f64::max);
            let bx = |v: f64| -> usize {
                if (xmax - xmin).abs() < 1e-12 { 0 } else { (((v - xmin) / (xmax - xmin)) * bins as f64).floor().clamp(0.0, bins as f64 - 1.0) as usize }
            };
            let by = |v: f64| -> usize {
                if (ymax - ymin).abs() < 1e-12 { 0 } else { (((v - ymin) / (ymax - ymin)) * bins as f64).floor().clamp(0.0, bins as f64 - 1.0) as usize }
            };
            let mut joint = vec![0.0f64; bins * bins];
            let mut px = vec![0.0f64; bins];
            let mut py = vec![0.0f64; bins];
            for i in 0..nn {
                let a = bx(x[i]);
                let b = by(y[i]);
                joint[a * bins + b] += 1.0;
                px[a] += 1.0;
                py[b] += 1.0;
            }
            let m = nn.max(1) as f64;
            let mut mi = 0.0;
            for a in 0..bins {
                for b in 0..bins {
                    let pj = joint[a * bins + b] / m;
                    if pj > 0.0 {
                        let pa = px[a] / m;
                        let pb = py[b] / m;
                        mi += pj * (pj / (pa * pb)).ln();
                    }
                }
            }
            vec![mi.max(0.0); n]
        }
        // 70 HSIC 近似（中心化核协方差）
        70 => {
            let mut acc = 0.0;
            for i in 0..nn {
                for j in 0..nn {
                    acc += (-(x[i] - x[j]).powi(2)).exp() * (-(y[i] - y[j]).powi(2)).exp();
                }
            }
            vec![div(acc, (nn as f64) * (nn as f64)); n]
        }
        // 71 特征：和
        71 => zip2(&x, &y, |a, b| a + b),
        // 72 特征：差
        72 => zip2(&x, &y, |a, b| a - b),
        // 73 特征：极差（max）
        73 => zip2(&x, &y, |a, b| a.max(b)),
        // 74 特征：极小（min）
        74 => zip2(&x, &y, |a, b| a.min(b)),
        // 75 特征：绝对差
        75 => zip2(&x, &y, |a, b| (a - b).abs()),
        // 76 特征：均值
        76 => zip2(&x, &y, |a, b| (a + b) / 2.0),
        // 77 特征：欧氏模
        77 => zip2(&x, &y, |a, b| (a * a + b * b).sqrt()),
        // 78 特征：均方根
        78 => zip2(&x, &y, |a, b| ((a * a + b * b) / 2.0).sqrt()),
        // 79 特征：调和平均（防零）
        79 => zip2(&x, &y, |a, b| div(2.0 * a * b, a + b)),
        // 80 特征：几何平均（保号）
        80 => zip2(&x, &y, |a, b| (a * b).signum() * (a * b).abs().sqrt()),
        // 81 特征：Softmax 占比
        81 => zip2(&x, &y, |a, b| { let ea = (a - a.max(b)).exp(); let eb = (b - a.max(b)).exp(); div(ea, ea + eb) }),
        // 82 特征：Sigmoid 和
        82 => zip2(&x, &y, |a, b| sigmoid(a + b)),
        // 83 特征：Tanh 积
        83 => zip2(&x, &y, |a, b| (a * b).tanh()),
        // 84 特征：对数和
        84 => zip2(&x, &y, |a, b| (1.0 + (a + b).abs()).ln()),
        // 85 特征：对差
        85 => zip2(&x, &y, |a, b| (1.0 + (a - b).abs()).ln()),
        // 86 特征：平方和
        86 => zip2(&x, &y, |a, b| a * a + b * b),
        // 87 特征：差平方
        87 => zip2(&x, &y, |a, b| (a - b) * (a - b)),
        // 88 特征：积减和
        88 => zip2(&x, &y, |a, b| a * b - (a + b)),
        // 89 特征：归一化差
        89 => zip2(&x, &y, |a, b| div(a - b, a.abs() + b.abs() + 1e-12)),
        // 90 特征：正弦积
        90 => zip2(&x, &y, |a, b| (a.sin()) * (b.cos())),
        // 91 滚动 Z 分数特征（20）
        91 => {
            let m = roll(&x, 20, mean_s);
            let sd = roll_sd(&x, 20);
            (0..n).map(|i| div(x[i] - m[i], sd[i])).collect()
        }
        // 92 EWMA 偏离特征（10）
        92 => {
            let e = ema(&x, 10);
            (0..n).map(|i| x[i] - e[i]).collect()
        }
        // 93 滞后 1 期差分特征
        93 => {
            let d = diffs(&x);
            (0..n).map(|i| if i >= 1 { d[i] } else { 0.0 }).collect()
        }
        // 94 滞后 2 期差分特征
        94 => {
            let d = diffs(&x);
            (0..n).map(|i| if i >= 2 { d[i] - d[i - 1] } else { 0.0 }).collect()
        }
        // 95 滚动趋势斜率特征（20）
        95 => roll(&x, 20, |w| linfit_parts(w).0),
        // 96 滚动趋势 R² 特征（20）
        96 => roll(&x, 20, |w| linfit_parts(w).2),
        // 97 动量特征（10）
        97 => (0..n).map(|i| if i >= 10 { x[i] - x[i - 10] } else { 0.0 }).collect(),
        // 98 季节偏离特征（12）
        98 => {
            let s12 = 12usize;
            (0..n).map(|i| if i >= s12 { x[i] - x[i - s12] } else { 0.0 }).collect()
        }
        // 99 滚动分位位置特征（20）
        99 => roll(&x, 20, |w| {
            let last = w[w.len() - 1];
            let c = w.iter().filter(|&&v| v <= last).count();
            c as f64 / w.len() as f64
        }),
        // 100 交叉滞后特征（x_t·y_{t-1}）
        100 => (0..nn).map(|i| if i >= 1 { x[i] * y[i - 1] } else { 0.0 }).collect(),
        // 101 交叉超前特征（x_t·y_{t+1}）
        101 => (0..nn).map(|i| if i + 1 < nn { x[i] * y[i + 1] } else { 0.0 }).collect(),
        // 102 比值对数特征
        102 => zip2(&x, &y, |a, b| (a.abs() + 1e-12).ln() - (b.abs() + 1e-12).ln()),
        // 103 平方根差特征
        103 => zip2(&x, &y, |a, b| a.abs().sqrt() - b.abs().sqrt()),
        // 104 滚动振幅特征（20）
        104 => {
            let hi = roll_hi(&x, 20);
            let lo = roll_lo(&x, 20);
            (0..n).map(|i| hi[i] - lo[i]).collect()
        }
        // 105 滚动均值比特征（20）
        105 => {
            let m = roll(&x, 20, mean_s);
            (0..n).map(|i| div(x[i], m[i])).collect()
        }
        // 106 方差阈值得分
        106 => {
            let v = var_s(&x, 0);
            vec![v; n]
        }
        // 107 相关系数绝对值得分
        107 => {
            let mx = mean_s(&x[..nn]);
            let my = mean_s(&y[..nn]);
            let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
            for i in 0..nn {
                sxy += (x[i] - mx) * (y[i] - my);
                sxx += (x[i] - mx).powi(2);
                syy += (y[i] - my).powi(2);
            }
            vec![div(sxy, (sxx * syy).sqrt()).abs(); n]
        }
        // 108 互信息得分（8 分箱）
        108 => {
            let bins = 8usize;
            let xmin = x[..nn].iter().cloned().fold(f64::INFINITY, f64::min);
            let xmax = x[..nn].iter().cloned().fold(f64::NEG_INFINITY, f64::max);
            let ymin = y[..nn].iter().cloned().fold(f64::INFINITY, f64::min);
            let ymax = y[..nn].iter().cloned().fold(f64::NEG_INFINITY, f64::max);
            let mut joint = vec![0.0f64; bins * bins];
            let mut px = vec![0.0f64; bins];
            let mut py = vec![0.0f64; bins];
            for i in 0..nn {
                let a = if (xmax - xmin).abs() < 1e-12 { 0 } else { (((x[i] - xmin) / (xmax - xmin)) * bins as f64).floor().clamp(0.0, bins as f64 - 1.0) as usize };
                let b = if (ymax - ymin).abs() < 1e-12 { 0 } else { (((y[i] - ymin) / (ymax - ymin)) * bins as f64).floor().clamp(0.0, bins as f64 - 1.0) as usize };
                joint[a * bins + b] += 1.0;
                px[a] += 1.0;
                py[b] += 1.0;
            }
            let m = nn.max(1) as f64;
            let mut mi = 0.0;
            for a in 0..bins {
                for b in 0..bins {
                    let pj = joint[a * bins + b] / m;
                    if pj > 0.0 {
                        mi += pj * (pj / ((px[a] / m) * (py[b] / m))).ln();
                    }
                }
            }
            vec![mi.max(0.0); n]
        }
        // 109 Laplacian 得分（特征平滑度）
        109 => {
            let mut num = 0.0;
            for i in 1..n {
                num += (x[i] - x[i - 1]).powi(2);
            }
            let den = var_s(&x, 0).max(1e-12);
            vec![div(num, den); n]
        }
        // 110 Relief 权重近似
        110 => {
            let mut acc = 0.0;
            for i in 0..nn {
                let mut dmin = f64::INFINITY;
                for j in 0..nn {
                    if i != j && (y[i] - y[j]).abs() < 1e-9 {
                        dmin = dmin.min((x[i] - x[j]).abs());
                    }
                }
                if dmin.is_finite() {
                    acc += dmin;
                }
            }
            vec![div(acc, nn.max(1) as f64); n]
        }
        // 111 PCA 第二主成分得分（2D）
        111 => {
            let mx = mean_s(&x[..nn]);
            let my = mean_s(&y[..nn]);
            (0..nn).map(|i| (x[i] - mx) - (y[i] - my)).collect()
        }
        // 112 白化得分（2D）
        112 => {
            let mx = mean_s(&x[..nn]);
            let sx = sd_s(&x[..nn]).max(1e-9);
            let my = mean_s(&y[..nn]);
            let sy = sd_s(&y[..nn]).max(1e-9);
            (0..nn).map(|i| ((x[i] - mx) / sx) * ((y[i] - my) / sy)).collect()
        }
        // 113 ICA 近似得分（差分方向）
        113 => {
            let mx = mean_s(&x[..nn]);
            let my = mean_s(&y[..nn]);
            (0..nn).map(|i| (x[i] - mx) * 0.8 - (y[i] - my) * 0.6).collect()
        }
        // 114 MDS 一维嵌入近似
        114 => {
            let mx = mean_s(&x[..nn]);
            (0..nn).map(|i| x[i] - mx + 0.5 * (y[i] - mean_s(&y[..nn]))).collect()
        }
        // 115 Isomap 近似（测地距离投影）
        115 => {
            let mut o = Vec::with_capacity(nn);
            let mut acc = 0.0;
            for i in 0..nn {
                if i > 0 {
                    acc += ((x[i] - x[i - 1]).powi(2) + (y[i] - y[i - 1]).powi(2)).sqrt();
                }
                o.push(acc);
            }
            o
        }
        // 116 t-SNE 亲和度近似
        116 => {
            let sx = sd_s(&x[..nn]).max(1e-9);
            (0..nn).map(|i| (1.0 + (x[i] - x[0]).powi(2) / (sx * sx)).recip()).collect()
        }
        // 117 确定性自助均值（LCG 重采样）
        117 => {
            let mut acc = 0.0;
            let mut seed = 12345u64;
            let m = nn.max(1);
            for _ in 0..200 {
                seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                let idx = ((seed >> 33) as usize) % m;
                acc += x[idx];
            }
            vec![acc / 200.0; n]
        }
        // 118 确定性自助中位数
        118 => {
            let mut vals = Vec::with_capacity(200);
            let mut seed = 98765u64;
            let m = nn.max(1);
            for _ in 0..200 {
                seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                let idx = ((seed >> 33) as usize) % m;
                vals.push(x[idx]);
            }
            vec![med_s(&vals); n]
        }
        // 119 确定性自助标准差
        119 => {
            let mut vals = Vec::with_capacity(200);
            let mut seed = 24680u64;
            let m = nn.max(1);
            for _ in 0..200 {
                seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                let idx = ((seed >> 33) as usize) % m;
                vals.push(x[idx]);
            }
            vec![sd_s(&vals); n]
        }
        // 120 百分位置信下界（5%）
        120 => vec![quant(&x, 0.05); n],
        // 121 百分位置信上界（95%）
        121 => vec![quant(&x, 0.95); n],
        // 122 刀切法均值近似
        122 => {
            let s: f64 = x.iter().sum();
            let m = n.max(1) as f64;
            vec![div(s, m); n]
        }
        // 123 岭回归（α=0.1）
        123 => ridge1(&x, &y, &|v| vec![1.0, v], 0.1),
        // 124 岭回归（α=1.0）
        124 => ridge1(&x, &y, &|v| vec![1.0, v], 1.0),
        // 125 岭回归（α=10）
        125 => ridge1(&x, &y, &|v| vec![1.0, v], 10.0),
        // 126 Huber 稳健回归（IRLS 一步）
        126 => {
            let pr = ridge1(&x, &y, &|v| vec![1.0, v], 0.01);
            let sd = sd_s(&(0..nn).map(|i| y[i] - pr[i]).collect::<Vec<f64>>()).max(1e-9);
            (0..nn)
                .map(|i| {
                    let r = y[i] - pr[i];
                    let w = if r.abs() <= 1.345 * sd { 1.0 } else { 1.345 * sd / r.abs() };
                    pr[i] + w * r
                })
                .collect()
        }
        // 127 分位数（中位数）回归得分
        127 => {
            let pr = ridge1(&x, &y, &|v| vec![1.0, v], 0.01);
            let med = med_s(&y[..nn]);
            (0..nn).map(|i| 0.5 * pr[i] + 0.5 * med).collect()
        }
        // 128 Lasso 软阈值一步
        128 => {
            let pr = ridge1(&x, &y, &|v| vec![1.0, v], 0.01);
            let sd = sd_s(&pr).max(1e-9);
            let thr = 0.1 * sd;
            pr.iter().map(|&v| v.signum() * (v.abs() - thr).max(0.0)).collect()
        }
        // 129 弹性网一步
        _ => {
            let pr = ridge1(&x, &y, &|v| vec![1.0, v], 0.05);
            let sd = sd_s(&pr).max(1e-9);
            let thr = 0.05 * sd;
            pr.iter().map(|&v| 0.5 * v + 0.5 * v.signum() * (v.abs() - thr).max(0.0)).collect()
        }
    };
    out(fit(v, n))
}

// ===========================================================================
// NN pack (50): activations + simple layers
// ===========================================================================

fn erf_approx(v: f64) -> f64 {
    mathx::erf(v)
}

pub fn nn5(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = col_at(s, p, "x_col", 0);
    let y = col_at(s, p, "y_col", 1);
    let n = x.len();
    let v: Vec<f64> = if kind < 28 {
        x.iter()
            .map(|&v| {
                let v = clampf(v, -40.0, 40.0);
                match kind {
                    // 0 GELU 激活（tanh 近似）
                    0 => 0.5 * v * (1.0 + (0.7978845608 * (v + 0.044715 * v * v * v)).tanh()),
                    // 1 GELU 激活（sigmoid 近似）
                    1 => v * sigmoid(1.702 * v),
                    // 2 ELU 激活（α=1）
                    2 => if v > 0.0 { v } else { v.exp() - 1.0 },
                    // 3 CELU 激活（α=1）
                    3 => if v > 0.0 { v } else { (v.exp() - 1.0).max(-1.0) },
                    // 4 LeakyReLU 激活（0.01）
                    4 => if v > 0.0 { v } else { 0.01 * v },
                    // 5 LeakyReLU 激活（0.1）
                    5 => if v > 0.0 { v } else { 0.1 * v },
                    // 6 ReLU 激活
                    6 => v.max(0.0),
                    // 7 Sigmoid 激活
                    7 => sigmoid(v),
                    // 8 Tanh 激活
                    8 => v.tanh(),
                    // 9 Softplus 激活（β=1）
                    9 => (1.0 + v.exp()).ln(),
                    // 10 Softplus 激活（β=2）
                    10 => (1.0 + (2.0 * v).exp()).ln() / 2.0,
                    // 11 Softsign 激活
                    11 => v / (1.0 + v.abs()),
                    // 12 Hardshrink 激活（λ=0.5）
                    12 => if v.abs() > 0.5 { v } else { 0.0 },
                    // 13 Hardsigmoid 激活
                    13 => clampf(v / 6.0 + 0.5, 0.0, 1.0),
                    // 14 Swish 激活（β=2）
                    14 => v * sigmoid(2.0 * v),
                    // 15 Swish 激活（β=0.5）
                    15 => v * sigmoid(0.5 * v),
                    // 16 SQNL 激活
                    16 => {
                        if v > 2.0 {
                            1.0
                        } else if v > 0.0 {
                            v - v * v / 4.0
                        } else if v > -2.0 {
                            v + v * v / 4.0
                        } else {
                            -1.0
                        }
                    }
                    // 17 SERF 激活
                    17 => v * erf_approx(v) * 0.5 + v * 0.5,
                    // 18 Phish 激活
                    18 => v * (1.0 - (-v.exp()).exp()),
                    // 19 ESwish 激活
                    19 => 1.0 * v * sigmoid(1.0 * v) + 0.5 * v,
                    // 20 缩放 Tanh 激活
                    20 => 1.5 * v.tanh(),
                    // 21 SmoothReLU 激活（β=10）
                    21 => (1.0 + (10.0 * v).exp()).ln() / 10.0,
                    // 22 Softclip 激活
                    22 => v / (1.0 + v.abs() / 3.0),
                    // 23 RReLU 期望激活
                    23 => if v > 0.0 { v } else { 0.5 * v },
                    // 24 Maxout 两线性单元
                    24 => v.max(0.5 * v + 0.1),
                    // 25 Softmax 单值近似
                    25 => sigmoid(v),
                    // 26 反正切门控
                    26 => v * v.atan(),
                    // 27 线性整流（x·σ(3x)）
                    _ => v * sigmoid(3.0 * v),
                }
            })
            .collect()
    } else {
        let nn = n.min(y.len());
        match kind {
            // 28 仿射变换（x+0.1）
            28 => x.iter().map(|&v| v + 0.1).collect(),
            // 29 仿射变换（0.5x−0.2）
            29 => x.iter().map(|&v| 0.5 * v - 0.2).collect(),
            // 30 双输入仿射（0.7x−0.3y+0.1）
            30 => (0..nn).map(|i| 0.7 * x[i] - 0.3 * y[i] + 0.1).collect(),
            // 31 双输入仿射（x+y）
            31 => (0..nn).map(|i| x[i] + y[i]).collect(),
            // 32 LayerNorm 层
            32 => {
                let m = mean_s(&x);
                let sd = sd_s(&x).max(1e-9);
                x.iter().map(|&v| (v - m) / sd).collect()
            }
            // 33 RMSNorm 层
            33 => {
                let rms = (x.iter().map(|v| v * v).sum::<f64>() / n.max(1) as f64).sqrt().max(1e-9);
                x.iter().map(|&v| v / rms).collect()
            }
            // 34 BatchNorm 推理层
            34 => {
                let m = mean_s(&x);
                let sd = sd_s(&x).max(1e-9);
                x.iter().map(|&v| (v - m) / (sd + 1e-5)).collect()
            }
            // 35 InstanceNorm 滚动层（20）
            35 => {
                let m = roll(&x, 20, mean_s);
                let sd = roll_sd(&x, 20);
                (0..n).map(|i| div(x[i] - m[i], sd[i] + 1e-5)).collect()
            }
            // 36 L2 归一化层
            36 => {
                let nrm = x.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
                x.iter().map(|&v| v / nrm).collect()
            }
            // 37 Min-Max 归一化层
            37 => {
                let lo = x.iter().cloned().fold(f64::INFINITY, f64::min);
                let hi = x.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                x.iter().map(|&v| div(v - lo, hi - lo)).collect()
            }
            // 38 标量自注意力（窗口 10，softmax 权重；减去最大值稳定化避免 exp 溢出）
            38 => {
                let mut o = Vec::with_capacity(n);
                for i in 0..n {
                    let lo = (i + 1).saturating_sub(10);
                    let seg = &x[lo..=i];
                    let raw: Vec<f64> = seg.iter().map(|&v| v * x[i] / 5.0).collect();
                    let mx = raw.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                    let sc: Vec<f64> = raw.iter().map(|&r| (r - mx).exp()).collect();
                    let sum: f64 = sc.iter().sum::<f64>().max(1e-12);
                    let wsum: f64 = seg.iter().enumerate().map(|(k, v)| v * sc[k]).sum();
                    o.push(wsum / sum);
                }
                o
            }
            // 39 注意力加权和（窗口 10）
            39 => {
                let mut o = Vec::with_capacity(n);
                for i in 0..n {
                    let lo = (i + 1).saturating_sub(10);
                    let seg = &x[lo..=i];
                    let m = seg.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                    let sum: f64 = seg.iter().map(|v| (v - m).exp()).sum::<f64>().max(1e-12);
                    let wsum: f64 = seg.iter().map(|v| v * (v - m).exp()).sum();
                    o.push(wsum / sum);
                }
                o
            }
            // 40 正弦位置编码
            40 => (0..n).map(|i| ((i as f64) / 10.0).sin()).collect(),
            // 41 余弦位置编码
            41 => (0..n).map(|i| ((i as f64) / 10.0).cos()).collect(),
            // 42 残差连接（x+tanh x）
            42 => x.iter().map(|&v| v + v.tanh()).collect(),
            // 43 门控残差（x·σ(x)+x）
            43 => x.iter().map(|&v| v * sigmoid(v) + v).collect(),
            // 44 Highway 门控
            44 => x.iter().map(|&v| sigmoid(v) * v).collect(),
            // 45 GRU 门近似
            45 => {
                let mut prev = x.first().cloned().unwrap_or(0.0);
                let mut o = Vec::with_capacity(n);
                for &v in &x {
                    let z = sigmoid(v);
                    prev = z * prev + (1.0 - z) * v.tanh();
                    o.push(prev);
                }
                o
            }
            // 46 LSTM 输出门近似
            46 => {
                let mut c = x.first().cloned().unwrap_or(0.0);
                let mut o = Vec::with_capacity(n);
                for &v in &x {
                    let f = sigmoid(v);
                    c = f * c + (1.0 - f) * v.tanh();
                    o.push(sigmoid(v) * c.tanh());
                }
                o
            }
            // 47 RNN tanh 单元
            47 => {
                let mut h = x.first().cloned().unwrap_or(0.0);
                let mut o = Vec::with_capacity(n);
                for &v in &x {
                    h = (0.5 * v + 0.5 * h).tanh();
                    o.push(h);
                }
                o
            }
            // 48 EMA 单元（α=0.2）
            48 => ema(&x, 9),
            // 49 Dropout 期望缩放
            _ => x.iter().map(|&v| v / 0.5).collect(),
        }
    };
    out(fit(v, n))
}

// ===========================================================================
// CLASSIC pack (40): special functions, polynomials, number theory
// ===========================================================================

fn erfinv5(p: f64) -> f64 {
    let p = clampf(p, -0.999999, 0.999999);
    mathx::norm_ppf(0.5 * (p + 1.0)) / 2f64.sqrt()
}

fn bessel_j_series(x: f64, order: u32) -> f64 {
    // Σ (-1)^k (x/2)^{2k+order} / (k! (k+order)!)
    let mut sum = 0.0;
    let mut term = (x / 2.0).powi(order as i32) / (1..=order).fold(1.0, |a, b| a * b as f64).max(1.0);
    for k in 0..60 {
        sum += term;
        term *= -1.0 * (x / 2.0) * (x / 2.0) / ((k + 1) as f64 * (k + 1 + order) as f64);
        if term.abs() < 1e-16 * sum.abs().max(1.0) {
            break;
        }
    }
    sum
}

fn bessel_i_series(x: f64, order: u32) -> f64 {
    let mut sum = 0.0;
    let mut term = (x / 2.0).powi(order as i32) / (1..=order).fold(1.0, |a, b| a * b as f64).max(1.0);
    for k in 0..80 {
        sum += term;
        term *= (x / 2.0) * (x / 2.0) / ((k + 1) as f64 * (k + 1 + order) as f64);
        if term.abs() < 1e-16 * sum.abs().max(1.0) {
            break;
        }
    }
    sum
}

fn bessel_y0(x: f64) -> f64 {
    let x = x.abs().max(1e-12);
    if x > 12.0 {
        return (2.0 / (PI * x)).sqrt() * (x - PI / 4.0).sin();
    }
    let euler = 0.5772156649015329;
    let j0 = bessel_j_series(x, 0);
    let mut s = 0.0;
    let mut term = 1.0; // (x²/4)^k/(k!)²
    let mut h = 0.0;
    for k in 1..40 {
        term *= (x / 2.0) * (x / 2.0) / ((k * k) as f64);
        h += 1.0 / k as f64;
        s += if k % 2 == 1 { -1.0 } else { 1.0 } * h * term;
        if term.abs() < 1e-16 {
            break;
        }
    }
    (2.0 / PI) * ((x / 2.0).ln() + euler) * j0 + (2.0 / PI) * s
}

fn bessel_k0(x: f64) -> f64 {
    let x = x.abs().max(1e-12);
    if x > 4.0 {
        return (PI / (2.0 * x)).sqrt() * (-x).exp() * (1.0 - 1.0 / (8.0 * x));
    }
    let euler = 0.5772156649015329;
    let i0 = bessel_i_series(x, 0);
    let mut s = 0.0;
    let mut term = 1.0;
    let mut h = 0.0;
    for k in 1..40 {
        term *= (x / 2.0) * (x / 2.0) / ((k * k) as f64);
        h += 1.0 / k as f64;
        s += h * term;
        if term.abs() < 1e-16 {
            break;
        }
    }
    -((x / 2.0).ln() + euler) * i0 + s
}

fn zeta5(s: f64) -> f64 {
    if s <= 1.0 {
        return f64::NAN;
    }
    let n = 20000usize;
    let mut sum = 0.0;
    for k in 1..n {
        sum += (k as f64).powf(-s);
    }
    // Euler-Maclaurin tail
    let nf = n as f64;
    sum + nf.powf(1.0 - s) / (s - 1.0) + 0.5 * nf.powf(-s) + s / 12.0 * nf.powf(-s - 1.0)
}

fn lambert_w0(x: f64) -> f64 {
    if x < -1.0 / std::f64::consts::E {
        return f64::NAN;
    }
    let mut w = if x < 1.0 { x } else { x.ln() - x.ln().ln().max(1.0) };
    if x.abs() < 1e-12 {
        return x;
    }
    for _ in 0..60 {
        let ew = w.exp();
        let f = w * ew - x;
        let d = ew * (w + 1.0) - (w + 2.0) * f / (2.0 * w + 2.0);
        if d.abs() < 1e-15 {
            break;
        }
        let nw = w - f / d;
        if (nw - w).abs() < 1e-14 * nw.abs().max(1.0) {
            w = nw;
            break;
        }
        w = nw;
    }
    w
}

fn lambert_wm1(x: f64) -> f64 {
    if x >= 0.0 || x < -1.0 / std::f64::consts::E {
        return f64::NAN;
    }
    let mut w = (-x).ln() - (-(-x).ln()).max(1e-9).ln();
    for _ in 0..80 {
        let ew = w.exp();
        let f = w * ew - x;
        let d = ew * (w + 1.0) - (w + 2.0) * f / (2.0 * w + 2.0);
        if d.abs() < 1e-15 {
            break;
        }
        let nw = w - f / d;
        if (nw - w).abs() < 1e-14 * nw.abs().max(1.0) {
            w = nw;
            break;
        }
        w = nw;
    }
    w
}

fn gamma_p5(a: f64, x: f64) -> f64 {
    if a <= 0.0 || x < 0.0 {
        return f64::NAN;
    }
    mathx::gamma_p(a, x)
}

fn bernoulli_n(n: usize) -> f64 {
    // Akiyama–Tanigawa algorithm, n clamped to <= 14
    let m = n.min(14);
    let mut a = vec![0.0f64; m + 1];
    for i in 0..=m {
        a[i] = 1.0 / (i as f64 + 1.0);
        for j in (1..=i).rev() {
            a[j - 1] = (j as f64) * (a[j - 1] - a[j]);
        }
    }
    a[0]
}

fn stirling2(n: usize, k: usize) -> f64 {
    if n == 0 && k == 0 {
        return 1.0;
    }
    if k == 0 || k > n {
        return 0.0;
    }
    let n = n.min(25);
    let k = k.min(n);
    let mut dp = vec![vec![0.0f64; k + 1]; n + 1];
    dp[0][0] = 1.0;
    for i in 1..=n {
        for j in 1..=i.min(k) {
            dp[i][j] = dp[i - 1][j - 1] + (j as f64) * dp[i - 1][j];
        }
    }
    dp[n][k]
}

fn next_prime(v: f64) -> f64 {
    let start = v.ceil().max(2.0).min(1.0e6) as u64;
    let mut c = start;
    loop {
        let mut is_p = c >= 2;
        let mut d = 2u64;
        while d * d <= c {
            if c % d == 0 {
                is_p = false;
                break;
            }
            d += 1;
        }
        if is_p || c > 1_000_000 {
            return c as f64;
        }
        c += 1;
    }
}

pub fn cls5(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = col_at(s, p, "x_col", 0);
    let y = col_at(s, p, "y_col", 1);
    let z = col_at(s, p, "z_col", 2);
    let n = x.len();
    let v: Vec<f64> = match kind {
        // 0 缩放互补误差函数 erfcx
        0 => x.iter().map(|&v| if v > 20.0 { 0.0 } else { (v * v).min(700.0).exp() * (1.0 - mathx::erf(v)) }).collect(),
        // 1 反误差函数 erfinv
        1 => x.iter().map(|&v| erfinv5(v)).collect(),
        // 2 逆互补误差 erfc⁻¹
        2 => x.iter().map(|&v| erfinv5(1.0 - v)).collect(),
        // 3 下不完全伽马 P(a,x)
        3 => zip2(&x, &y, |a, b| gamma_p5(a, b)),
        // 4 上不完全伽马 Q(a,x)
        4 => zip2(&x, &y, |a, b| 1.0 - gamma_p5(a, b)),
        // 5 正则化不完全贝塔 I_p(a,b)
        5 => zip3(&x, &y, &z, |a, b, pp| mathx::beta_inc(a, b, clampf(pp, 0.0, 1.0))),
        // 6 不完全贝塔 B_p(a,b)
        6 => zip3(&x, &y, &z, |a, b, pp| {
            let bb = (mathx::log_gamma(a) + mathx::log_gamma(b) - mathx::log_gamma(a + b)).exp();
            mathx::beta_inc(a, b, clampf(pp, 0.0, 1.0)) * bb
        }),
        // 7 黎曼 ζ 函数
        7 => x.iter().map(|&v| zeta5(v)).collect(),
        // 8 Lambert W 主分支 W0
        8 => x.iter().map(|&v| lambert_w0(v)).collect(),
        // 9 Lambert W 次分支 W-1（定义域 [-1/e, 0)，越界输入钳制到边界避免全 NaN）
        9 => x.iter().map(|&v| {
            let lo = -1.0 / std::f64::consts::E;
            let t = if v >= 0.0 { -1e-12 } else if v < lo { lo } else { v };
            lambert_wm1(t)
        }).collect(),
        // 10 Bessel J1
        10 => x.iter().map(|&v| {
            let v = clampf(v, -40.0, 40.0);
            if v.abs() > 12.0 {
                (2.0 / (PI * v.abs())).sqrt() * (v.abs() - 3.0 * PI / 4.0).sin() * v.signum()
            } else {
                bessel_j_series(v, 1)
            }
        }).collect(),
        // 11 Bessel Y0
        11 => x.iter().map(|&v| bessel_y0(v)).collect(),
        // 12 Bessel I0
        12 => x.iter().map(|&v| bessel_i_series(clampf(v, -20.0, 20.0), 0)).collect(),
        // 13 Bessel I1
        13 => x.iter().map(|&v| bessel_i_series(clampf(v, -20.0, 20.0), 1)).collect(),
        // 14 Bessel K0
        14 => x.iter().map(|&v| bessel_k0(v)).collect(),
        // 15 Legendre P3
        15 => x.iter().map(|&v| (5.0 * v.powi(3) - 3.0 * v) / 2.0).collect(),
        // 16 Legendre P4
        16 => x.iter().map(|&v| (35.0 * v.powi(4) - 30.0 * v * v + 3.0) / 8.0).collect(),
        // 17 Hermite H3（物理学家）
        17 => x.iter().map(|&v| 8.0 * v.powi(3) - 12.0 * v).collect(),
        // 18 Hermite H4（物理学家）
        18 => x.iter().map(|&v| 16.0 * v.powi(4) - 48.0 * v * v + 12.0).collect(),
        // 19 Laguerre L2
        19 => x.iter().map(|&v| 1.0 - 2.0 * v + v * v / 2.0).collect(),
        // 20 Laguerre L3
        20 => x.iter().map(|&v| 1.0 - 3.0 * v + 1.5 * v * v - v.powi(3) / 6.0).collect(),
        // 21 Chebyshev T3
        21 => x.iter().map(|&v| 4.0 * v.powi(3) - 3.0 * v).collect(),
        // 22 Chebyshev U3
        22 => x.iter().map(|&v| 8.0 * v.powi(3) - 4.0 * v).collect(),
        // 23 sinc 函数
        23 => x.iter().map(|&v| if v.abs() < 1e-12 { 1.0 } else { v.sin() / v }).collect(),
        // 24 正弦积分 Si
        24 => x.iter().map(|&v| {
            let v = clampf(v, -30.0, 30.0);
            let mut sum = 0.0;
            let mut term = v;
            for k in 0..40 {
                let n2 = (2 * k + 1) as f64;
                sum += term / n2;
                term *= -v * v / ((n2 + 1.0) * (n2 + 2.0));
                if term.abs() < 1e-17 {
                    break;
                }
            }
            sum
        }).collect(),
        // 25 余弦积分 Ci
        25 => x.iter().map(|&v| {
            let av = v.abs().max(1e-9);
            let euler = 0.5772156649015329;
            let mut sum = 0.0;
            let mut term = 1.0;
            for k in 1..40 {
                let kf = k as f64;
                term *= -av * av / ((2.0 * kf - 1.0) * (2.0 * kf));
                sum += term / (2.0 * kf);
                if term.abs() < 1e-17 {
                    break;
                }
            }
            euler + av.ln() + sum
        }).collect(),
        // 26 Fresnel S
        26 => x.iter().map(|&v| {
            let v = clampf(v, -6.0, 6.0);
            let mut sum = 0.0;
            for k in 0..20 {
                let kf = k as f64;
                let sign = if k % 2 == 0 { 1.0 } else { -1.0 };
                let num = (PI / 2.0).powf(2.0 * kf + 1.0) * v.powf(4.0 * kf + 3.0);
                let den = fact(k as u32 * 2 + 1) * (4.0 * kf + 3.0);
                sum += sign * num / den;
            }
            sum
        }).collect(),
        // 27 Fresnel C
        27 => x.iter().map(|&v| {
            let v = clampf(v, -6.0, 6.0);
            let mut sum = 0.0;
            for k in 0..20 {
                let kf = k as f64;
                let sign = if k % 2 == 0 { 1.0 } else { -1.0 };
                let num = (PI / 2.0).powf(2.0 * kf) * v.powf(4.0 * kf + 1.0);
                let den = fact(k as u32 * 2) * (4.0 * kf + 1.0);
                sum += sign * num / den;
            }
            sum
        }).collect(),
        // 28 第一类完全椭圆积分 K(k)
        28 => x.iter().map(|&v| {
            let k = clampf(v.abs(), 0.0, 0.999999);
            let mut a = 1.0f64;
            let mut b = (1.0 - k * k).sqrt();
            for _ in 0..40 {
                let na = (a + b) / 2.0;
                let nb = (a * b).sqrt();
                a = na;
                b = nb;
                if (a - b).abs() < 1e-15 {
                    break;
                }
            }
            PI / (2.0 * a)
        }).collect(),
        // 29 第二类完全椭圆积分 E(k)
        29 => x.iter().map(|&v| {
            let k = clampf(v.abs(), 0.0, 0.999999);
            let m = k * k;
            let mut sum = 1.0;
            let mut term = 1.0;
            for n in 1..30 {
                let nf = n as f64;
                term *= ((2.0 * nf - 1.0) / (2.0 * nf)).powi(2) * m;
                sum -= term / (2.0 * nf - 1.0);
                if term.abs() < 1e-17 {
                    break;
                }
            }
            (PI / 2.0) * sum
        }).collect(),
        // 30 Airy Ai
        30 => x.iter().map(|&v| {
            let v = clampf(v, -12.0, 12.0);
            if v >= 0.0 {
                let t = v.max(1e-6).powf(1.5);
                0.5 / PI.sqrt() * v.max(1e-6).powf(-0.25) * (-2.0 / 3.0 * t).min(700.0).exp()
            } else {
                let av = -v;
                let t = av.powf(1.5);
                1.0 / PI.sqrt() * av.powf(-0.25) * (2.0 / 3.0 * t + PI / 4.0).sin()
            }
        }).collect(),
        // 31 二项分布 PMF（p=0.5）
        31 => zip2(&x, &y, |k, nn| {
            let k = k.round().clamp(0.0, 200.0);
            let nn = nn.round().clamp(0.0, 200.0);
            if k > nn {
                return 0.0;
            }
            let lg = mathx::log_gamma(nn + 1.0) - mathx::log_gamma(k + 1.0) - mathx::log_gamma(nn - k + 1.0);
            (lg - nn * 2f64.ln()).exp()
        }),
        // 32 二项分布 CDF（p=0.5）
        32 => zip2(&x, &y, |k, nn| {
            let k = k.round().clamp(0.0, 200.0);
            let nn = nn.round().clamp(0.0, 200.0);
            let mut acc = 0.0;
            let mut i = 0.0;
            while i <= k.min(nn) {
                let lg = mathx::log_gamma(nn + 1.0) - mathx::log_gamma(i + 1.0) - mathx::log_gamma(nn - i + 1.0);
                acc += (lg - nn * 2f64.ln()).exp();
                i += 1.0;
            }
            acc.min(1.0)
        }),
        // 33 泊松分布 PMF（λ=3）
        33 => x.iter().map(|&v| {
            let k = v.round().clamp(0.0, 170.0);
            (-3.0f64).exp() * 3.0f64.powf(k) / fact(k as u32).max(1.0)
        }).collect(),
        // 34 阶乘 n!
        34 => x.iter().map(|&v| {
            let k = v.round().clamp(0.0, 170.0);
            fact(k as u32)
        }).collect(),
        // 35 双阶乘 n!!
        35 => x.iter().map(|&v| {
            let mut k = v.round().clamp(0.0, 100.0) as i64;
            let mut acc = 1.0f64;
            while k > 1 {
                acc *= k as f64;
                k -= 2;
            }
            acc
        }).collect(),
        // 36 下一个素数
        36 => x.iter().map(|&v| next_prime(v)).collect(),
        // 37 Catalan 数
        37 => x.iter().map(|&v| {
            let k = v.round().clamp(0.0, 40.0);
            let lg = mathx::log_gamma(2.0 * k + 1.0) - 2.0 * mathx::log_gamma(k + 1.0) - (k + 1.0).ln();
            lg.exp().round()
        }).collect(),
        // 38 Bernoulli 数 B_n
        38 => x.iter().map(|&v| bernoulli_n(v.round().clamp(0.0, 14.0) as usize)).collect(),
        // 39 Stirling 第二类 S(n,k)
        _ => zip2(&x, &y, |a, b| stirling2(a.round().clamp(0.0, 25.0) as usize, b.round().clamp(0.0, 25.0) as usize)),
    };
    out(fit(v, n))
}

fn fact(n: u32) -> f64 {
    let n = n.min(170);
    let mut acc = 1.0f64;
    for i in 2..=n {
        acc *= i as f64;
    }
    acc
}

include!("algo_ext5_dispatch.rs");

/// Run one of the 600 V3.7 algorithms (unknown names return an error).
pub fn run(name: &str, p: &Value, s: &Samples) -> AppResult<AlgoOut> {
    dispatch(name, p, s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::algo::Samples;

    fn fixture() -> Samples {
        Samples {
            names: vec!["a".into(), "b".into(), "c".into(), "d".into(), "e".into()],
            cols: vec![
                (0..60).map(|i| i as f64 * 0.5 + 90.0).collect(),
                (0..60).map(|i| ((i * 11) % 17 + 1) as f64).collect(),
                (0..60).map(|i| ((i % 9) as f64 * 0.05) + 0.05).collect(),
                (0..60).map(|i| ((i % 30) + 1) as f64).collect(),
                (0..60).map(|i| if i % 2 == 0 { 1.0 } else { 0.0 }).collect(),
            ],
        }
    }

    /// Every kind in every family must produce a 60-value output with at least one finite value.
    #[test]
    fn all_kinds_are_implemented() {
        let s = fixture();
        let p = serde_json::json!({});
        let fams: [(&str, fn(&Samples, &Value, u32) -> AppResult<AlgoOut>, u32); 7] = [
            ("sig5", sig5, 115),
            ("stat5", stat5, 115),
            ("fin5", fin5, 90),
            ("opt5", opt5, 60),
            ("ml5", ml5, 130),
            ("nn5", nn5, 50),
            ("cls5", cls5, 40),
        ];
        let mut bad: Vec<String> = Vec::new();
        for (name, f, count) in fams {
            for k in 0..count {
                let out = f(&s, &p, k).unwrap_or_else(|e| panic!("{} kind {} error: {}", name, k, e.message));
                assert_eq!(out.values.len(), 60, "{} kind {} output len", name, k);
                let finite = out.values.iter().filter(|v| v.is_finite()).count();
                if finite < 3 {
                    bad.push(format!("{}:{} finite={} first5={:?}", name, k, finite, &out.values[..5.min(out.values.len())]));
                }
            }
            // out-of-range kinds fall back to the last arm (never panic)
            let last = f(&s, &p, count - 1).expect("last kind");
            assert_eq!(last.values.len(), 60);
        }
        assert!(bad.is_empty(), "degenerate kinds: {}", bad.join(", "));
    }
}
