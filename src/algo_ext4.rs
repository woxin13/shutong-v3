//! V3.5 algorithm pack: 300 additional built-in algorithms
//! (signal 60, stats 60, finance 45, optimisation 25, ML 70, neural 30, classic 10).
//! Dispatch arms live in `algo_ext4_dispatch.rs` (generated together with metadata).

use crate::algo::{int_p, num_p, pick, solve_linear, AlgoOut, Samples};
use crate::error::{AppError, AppResult};
use crate::mathx;
use serde_json::Value;
use std::f64::consts::PI;

fn out(v: Vec<f64>) -> AppResult<AlgoOut> {
    Ok(AlgoOut { values: v, notes: Vec::new() })
}
fn div(a: f64, b: f64) -> f64 {
    if b.abs() < 1e-15 { f64::NAN } else { a / b }
}
fn mean_s(v: &[f64]) -> f64 {
    if v.is_empty() { f64::NAN } else { v.iter().sum::<f64>() / v.len() as f64 }
}
fn var_s(v: &[f64], ddof: usize) -> f64 {
    if v.len() <= ddof { return f64::NAN; }
    let m = mean_s(v);
    v.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / (v.len() - ddof) as f64
}
fn sd_s(v: &[f64]) -> f64 { var_s(v, 0).sqrt() }
fn sorted_v(v: &[f64]) -> Vec<f64> {
    let mut s = v.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    s
}
fn q_sorted(s: &[f64], p: f64) -> f64 {
    if s.is_empty() { return f64::NAN; }
    if s.len() == 1 { return s[0]; }
    let pos = p.clamp(0.0, 1.0) * (s.len() - 1) as f64;
    let lo = pos.floor() as usize;
    let hi = pos.ceil() as usize;
    s[lo] + (s[hi] - s[lo]) * (pos - lo as f64)
}
fn ema(x: &[f64], w: usize) -> Vec<f64> {
    if x.is_empty() { return Vec::new(); }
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
    if x.is_empty() { return Vec::new(); }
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
            sum -= dq.pop_front().unwrap();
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
        o.push(sv / sw);
    }
    o
}
fn sma3(x: &[f64]) -> Vec<f64> { sma(x, 3) }
fn clampf(v: f64, lo: f64, hi: f64) -> f64 { if v < lo { lo } else if v > hi { hi } else { v } }

// ===========================================================================
// SIGNAL pack (60): MA lines, oscillators, filters, rolling features
// ===========================================================================

fn sig_ma(x: &[f64], k: u32, w: usize, p: &Value) -> Vec<f64> {
    match k {
        0 => sma(x, w),
        1 => ema(x, w),
        2 => wma(x, w),
        3 => {
            let e1 = ema(x, w);
            let e2 = ema(&e1, w);
            e1.iter().zip(e2.iter()).map(|(a, b)| 2.0 * a - b).collect()
        }
        4 => {
            let e1 = ema(x, w);
            let e2 = ema(&e1, w);
            let e3 = ema(&e2, w);
            (0..x.len()).map(|i| 3.0 * e1[i] - 3.0 * e2[i] + e3[i]).collect()
        }
        5 => {
            let fast = wma(x, (w / 2).max(1));
            let slow = wma(x, w);
            let diff: Vec<f64> = (0..x.len()).map(|i| 2.0 * fast[i] - slow[i]).collect();
            wma(&diff, ((w as f64).sqrt() as usize).max(1))
        }
        6 => {
            // Kaufman adaptive MA
            let fast = num_p(p, "fast", 2.0).max(1.0) as usize;
            let slow = num_p(p, "slow", 30.0).max(2.0) as usize;
            let sc_f = 2.0 / (fast as f64 + 1.0);
            let sc_s = 2.0 / (slow as f64 + 1.0);
            let mut o = Vec::with_capacity(x.len());
            let mut prev = x[0];
            for i in 0..x.len() {
                if i == 0 {
                    o.push(x[0]);
                    continue;
                }
                let lo = (i + 1).saturating_sub(w);
                let change = (x[i] - x[lo]).abs();
                let vol: f64 = (lo + 1..=i).map(|j| (x[j] - x[j - 1]).abs()).sum();
                let er = if vol > 1e-15 { change / vol } else { 0.0 };
                let sc = (er * (sc_f - sc_s) + sc_s).powi(2).clamp(0.0, 1.0);
                prev = prev + sc * (x[i] - prev);
                o.push(prev);
            }
            o
        }
        7 => {
            let lag = (w / 2).max(1);
            let z: Vec<f64> = (0..x.len()).map(|i| if i >= lag { 2.0 * x[i] - x[i - lag] } else { x[i] }).collect();
            ema(&z, w)
        }
        8 => {
            let a = sma(x, w);
            sma(&a, w)
        }
        _ => rma(x, w),
    }
}

fn sig_osc(x: &[f64], k: u32, w: usize, _p: &Value) -> Vec<f64> {
    let n = x.len();
    let mut o = vec![f64::NAN; n];
    let win = |i: usize| -> &[f64] { &x[(i + 1).saturating_sub(w)..=i] };
    match k {
        10 => {
            // RSI (Wilder)
            let mut gains = vec![0.0; n];
            let mut losses = vec![0.0; n];
            for i in 1..n {
                let d = x[i] - x[i - 1];
                gains[i] = d.max(0.0);
                losses[i] = (-d).max(0.0);
            }
            let ag = rma(&sma(&gains, 1), w);
            let al = rma(&sma(&losses, 1), w);
            for i in 0..n {
                o[i] = if ag[i] + al[i] > 1e-15 { 100.0 * ag[i] / (ag[i] + al[i]) } else { 50.0 };
            }
        }
        11 | 12 => {
            // Stochastic %K and %D
            let mut kk = vec![0.0; n];
            for i in 0..n {
                let s = win(i);
                let hi = s.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                let lo = s.iter().cloned().fold(f64::INFINITY, f64::min);
                kk[i] = if hi - lo > 1e-15 { 100.0 * (x[i] - lo) / (hi - lo) } else { 50.0 };
            }
            if k == 11 { return kk; }
            for i in 0..n {
                o[i] = mean_s(&kk[(i + 1).saturating_sub(3)..=i]);
            }
        }
        13 => {
            for i in 0..n {
                let s = win(i);
                let hi = s.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                let lo = s.iter().cloned().fold(f64::INFINITY, f64::min);
                o[i] = if hi - lo > 1e-15 { -100.0 * (hi - x[i]) / (hi - lo) } else { -50.0 };
            }
        }
        14 => {
            for i in 0..n {
                let s = win(i);
                let m = mean_s(s);
                let md = s.iter().map(|v| (v - m).abs()).sum::<f64>() / s.len() as f64;
                o[i] = if md > 1e-15 { (x[i] - m) / (0.015 * md) } else { 0.0 };
            }
        }
        15 => for i in 0..n { o[i] = if i >= w { x[i] - x[i - w] } else { 0.0 }; },
        16 => for i in 0..n { o[i] = if i >= w && x[i - w].abs() > 1e-15 { (x[i] / x[i - w] - 1.0) * 100.0 } else { f64::NAN }; },
        17 => {
            let e1 = ema(x, w);
            let e2 = ema(&e1, w);
            let e3 = ema(&e2, w);
            for i in 1..n { o[i] = if e3[i - 1].abs() > 1e-15 { (e3[i] / e3[i - 1] - 1.0) * 100.0 } else { f64::NAN }; }
        }
        18 | 19 | 20 => {
            let ww = w.max(2);
            let mut up = vec![0.0; n];
            let mut dn = vec![0.0; n];
            for i in 0..n {
                let lo = (i + 1).saturating_sub(ww);
                let s = &x[lo..=i];
                let mut hi_i = 0usize;
                let mut lo_i = 0usize;
                for j in 1..s.len() {
                    if s[j] >= s[hi_i] { hi_i = j; }
                    if s[j] <= s[lo_i] { lo_i = j; }
                }
                let len = s.len().max(2) as f64;
                up[i] = 100.0 * (len - 1.0 - hi_i as f64) / (len - 1.0);
                dn[i] = 100.0 * (len - 1.0 - lo_i as f64) / (len - 1.0);
            }
            if k == 18 { return up; }
            if k == 19 { return dn; }
            for i in 0..n { o[i] = up[i] - dn[i]; }
        }
        21 => {
            let mut up = vec![0.0; n];
            let mut dn = vec![0.0; n];
            for i in 1..n {
                let d = x[i] - x[i - 1];
                up[i] = d.max(0.0);
                dn[i] = (-d).max(0.0);
            }
            for i in 0..n {
                let lo = (i + 1).saturating_sub(w);
                let su: f64 = up[lo..=i].iter().sum();
                let sd: f64 = dn[lo..=i].iter().sum();
                o[i] = if su + sd > 1e-15 { 100.0 * (su - sd) / (su + sd) } else { 0.0 };
            }
        }
        22 => {
            let m = sma(x, w);
            for i in 0..n { o[i] = if m[i].abs() > 1e-15 { (x[i] - m[i]) / m[i] * 100.0 } else { f64::NAN }; }
        }
        23 | 24 | 25 => {
            let e12 = ema(x, 12);
            let e26 = ema(x, 26);
            let macd: Vec<f64> = (0..n).map(|i| e12[i] - e26[i]).collect();
            let sigl = ema(&macd, 9);
            if k == 23 { return macd; }
            if k == 24 { return sigl; }
            for i in 0..n { o[i] = macd[i] - sigl[i]; }
        }
        26 | 27 | 28 => {
            let m = sma(x, w);
            let mut ub = vec![0.0; n];
            let mut lb = vec![0.0; n];
            for i in 0..n {
                let s = win(i);
                let sd = sd_s(s);
                ub[i] = m[i] + 2.0 * sd;
                lb[i] = m[i] - 2.0 * sd;
            }
            if k == 26 { return ub; }
            if k == 27 { return m; }
            return lb;
        }
        29 => {
            let m = sma(x, w);
            let lag = w / 2 + 1;
            for i in 0..n { o[i] = if i >= lag { x[i] - m[i - lag] } else { f64::NAN }; }
        }
        30 => {
            let mut d = vec![0.0; n];
            for i in 1..n { d[i] = x[i] - x[i - 1]; }
            let ad: Vec<f64> = d.iter().map(|v| v.abs()).collect();
            let long = w.max(2);
            let short = (w / 2).max(2);
            let num = ema(&ema(&d, long), short);
            let den = ema(&ema(&ad, long), short);
            for i in 0..n { o[i] = if den[i] > 1e-15 { 100.0 * num[i] / den[i] } else { 0.0 }; }
        }
        31 => {
            for i in 0..n {
                let s = win(i);
                let hi = s.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                let lo = s.iter().cloned().fold(f64::INFINITY, f64::min);
                let mid = (hi + lo) / 2.0;
                o[i] = if hi - lo > 1e-15 { 100.0 * (x[i] - mid) / (0.5 * (hi - lo)) } else { 0.0 };
            }
        }
        32 => {
            let e12 = ema(x, 12);
            let e26 = ema(x, 26);
            for i in 0..n { o[i] = if e26[i].abs() > 1e-15 { 100.0 * (e12[i] - e26[i]) / e26[i] } else { f64::NAN }; }
        }
        _ => {}
    }
    o
}

fn pad_reflect(x: &[f64], half: usize) -> Vec<f64> {
    let n = x.len();
    if n == 0 { return Vec::new(); }
    let mut v = Vec::with_capacity(n + 2 * half);
    for j in 0..half {
        let idx = half - j;
        v.push(x[idx.min(n - 1)]);
    }
    v.extend_from_slice(x);
    for j in 0..half {
        let idx = n.saturating_sub(2 + j);
        v.push(x[idx.min(n - 1)]);
    }
    v
}
fn convolve_sym(x: &[f64], half: usize, wts: &[f64]) -> Vec<f64> {
    let n = x.len();
    if n == 0 { return Vec::new(); }
    let p = pad_reflect(x, half);
    (0..n).map(|i| (0..wts.len()).map(|j| p[i + j] * wts[j]).sum()).collect()
}
fn filt_window(x: &[f64], w: usize, f: impl Fn(&[f64]) -> f64) -> Vec<f64> {
    let n = x.len();
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let lo = i.saturating_sub(w / 2);
        let hi = (i + w / 2 + 1).min(n).max(lo + 1);
        o.push(f(&x[lo..hi]));
    }
    o
}
fn savgol_wts(half: usize, order: usize) -> Vec<f64> {
    let m = 2 * half + 1;
    let mut a = vec![vec![0.0; order + 1]; order + 1];
    for r in 0..=order {
        for c in 0..=order {
            a[r][c] = (0..m).map(|j| {
                let t = (j as f64 - half as f64).powi((r + c) as i32);
                t
            }).sum();
        }
    }
    let mut wts = Vec::with_capacity(m);
    for j in 0..m {
        let t = j as f64 - half as f64;
        let basis: Vec<f64> = (0..=order).map(|k| t.powi(k as i32)).collect();
        // central weight: e0ᵀ A⁻¹ basis
        let mut rhs = vec![0.0; order + 1];
        rhs[0] = 1.0;
        let sol = solve_linear(&mut a.clone(), &mut rhs).unwrap_or_else(|| vec![0.0; order + 1]);
        wts.push((0..=order).map(|k| sol[k] * basis[k]).sum());
    }
    wts
}
fn haar_fwd(v: &mut [f64]) {
    let n = v.len();
    if n < 2 { return; }
    let h = n / 2;
    let a: Vec<f64> = (0..h).map(|i| (v[2 * i] + v[2 * i + 1]) / 2.0).collect();
    let d: Vec<f64> = (0..h).map(|i| (v[2 * i] - v[2 * i + 1]) / 2.0).collect();
    v[..h].copy_from_slice(&a);
    v[h..n].copy_from_slice(&d);
}
fn haar_inv(v: &mut [f64]) {
    let n = v.len();
    if n < 2 { return; }
    let h = n / 2;
    let a = v[..h].to_vec();
    let d = v[h..n].to_vec();
    for i in 0..h {
        v[2 * i] = a[i] + d[i];
        v[2 * i + 1] = a[i] - d[i];
    }
}

fn sig_filt(x: &[f64], k: u32, w: usize, _p: &Value) -> Vec<f64> {
    let n = x.len();
    match k {
        33 => filt_window(x, w.max(3) | 1, |s| q_sorted(&sorted_v(s), 0.5)),
        34 => convolve_sym(x, 5, &savgol_wts(5, 2)),
        35 => convolve_sym(x, 10, &savgol_wts(10, 3)),
        36 => {
            let half = (w / 2).max(1);
            let sig = (w as f64 / 3.0).max(0.5);
            let wts: Vec<f64> = (0..=2 * half).map(|j| {
                let d = j as f64 - half as f64;
                (-d * d / (2.0 * sig * sig)).exp()
            }).collect();
            let s: f64 = wts.iter().sum();
            let wn: Vec<f64> = wts.iter().map(|v| v / s).collect();
            convolve_sym(x, half, &wn)
        }
        37 | 38 => {
            let half = (w / 2).max(1);
            let m = 2 * half + 1;
            let wts: Vec<f64> = (0..m).map(|j| {
                let t = if k == 37 { PI * j as f64 / (m - 1) as f64 } else { 2.0 * PI * j as f64 / (m - 1) as f64 };
                if k == 37 { 0.5 - 0.5 * t.cos() } else { 0.54 - 0.46 * t.cos() }
            }).collect();
            let s: f64 = wts.iter().sum();
            let wn: Vec<f64> = wts.iter().map(|v| v / s).collect();
            convolve_sym(x, half, &wn)
        }
        39 => {
            // first-order low-pass (single pole)
            let a = 1.0 / w.max(1) as f64;
            let mut y = vec![0.0; n];
            if n > 0 { y[0] = x[0]; }
            for i in 1..n { y[i] = y[i - 1] + a * (x[i] - y[i - 1]); }
            y
        }
        40 => {
            // RBJ biquad low-pass @ fc=0.1, Q=0.7071
            let fc = 0.1f64;
            let q = 0.70710678f64;
            let w0 = 2.0 * PI * fc;
            let alpha = w0.sin() / (2.0 * q);
            let cw = w0.cos();
            let b0 = (1.0 - cw) / 2.0;
            let b1 = 1.0 - cw;
            let b2 = (1.0 - cw) / 2.0;
            let a0 = 1.0 + alpha;
            let a1 = -2.0 * cw;
            let a2 = 1.0 - alpha;
            let (b0, b1, b2, a1, a2) = (b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0);
            let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
            let mut y = Vec::with_capacity(n);
            for &v in x {
                let vv = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
                x2 = x1; x1 = v; y2 = y1; y1 = vv;
                y.push(vv);
            }
            y
        }
        41 => filt_window(x, w.max(3), |s| s.iter().cloned().fold(f64::NEG_INFINITY, f64::max)),
        42 => filt_window(x, w.max(3), |s| s.iter().cloned().fold(f64::INFINITY, f64::min)),
        43 => {
            let er = filt_window(x, w.max(3), |s| s.iter().cloned().fold(f64::INFINITY, f64::min));
            filt_window(&er, w.max(3), |s| s.iter().cloned().fold(f64::NEG_INFINITY, f64::max))
        }
        44 => {
            let di = filt_window(x, w.max(3), |s| s.iter().cloned().fold(f64::NEG_INFINITY, f64::max));
            filt_window(&di, w.max(3), |s| s.iter().cloned().fold(f64::INFINITY, f64::min))
        }
        45 => {
            let half = (w / 2).max(1);
            let mut o = vec![0.0; n];
            for i in 0..n {
                let lo = i.saturating_sub(half);
                let hi = (i + half + 1).min(n);
                let seg = &x[lo..hi];
                let sig_r = sd_s(seg).max(1e-9);
                let sig_s = (half as f64 / 2.0).max(0.5);
                let (mut sw, mut sv) = (0.0, 0.0);
                for j in lo..hi {
                    let d = j as f64 - i as f64;
                    let wt = (-d * d / (2.0 * sig_s * sig_s)).exp() * (-(x[j] - x[i]).powi(2) / (2.0 * sig_r * sig_r)).exp();
                    sw += wt;
                    sv += wt * x[j];
                }
                o[i] = sv / sw.max(1e-300);
            }
            o
        }
        46 => {
            // Haar soft-threshold denoise (3 levels)
            if n < 8 { return x.to_vec(); }
            let mut m = n.next_power_of_two().max(8);
            let mut v = vec![0.0; m];
            for i in 0..n { v[i] = x[i]; }
            if m > n && n > 0 { for i in n..m { v[i] = x[n - 1]; } }
            let mut levels = Vec::new();
            let mut cur = m;
            for _ in 0..3 {
                if cur < 2 { break; }
                haar_fwd(&mut v[..cur]);
                levels.push(cur);
                cur /= 2;
            }
            // noise estimate from finest detail coefficients
            if let Some(&lvl) = levels.first() {
                let h = lvl / 2;
                let det = &v[h..lvl];
                let med = q_sorted(&sorted_v(det), 0.5);
                let mad: f64 = det.iter().map(|d| (d - med).abs()).sum::<f64>() / det.len().max(1) as f64;
                let sigma = mad / 0.6745;
                let thr = sigma * (2.0 * (n as f64).ln()).sqrt();
                let h0 = lvl / 2;
                for j in 0..h0 {
                    let d = v[lvl / 2 + j];
                    let a = d.abs();
                    v[lvl / 2 + j] = if a <= thr { 0.0 } else { d.signum() * (a - thr) };
                }
                for &lv in levels.iter().skip(1) {
                    let hh = lv / 2;
                    for j in 0..hh {
                        let d = v[lv / 2 + j];
                        let a = d.abs();
                        v[lv / 2 + j] = if a <= thr { 0.0 } else { d.signum() * (a - thr) };
                    }
                }
            }
            let mut cur = *levels.last().unwrap_or(&m);
            for _ in 0..levels.len() {
                haar_inv(&mut v[..cur]);
                cur = (cur * 2).min(m);
            }
            v.truncate(n);
            v
        }
        _ => x.to_vec(),
    }
}

fn rolling_fn(x: &[f64], w: usize, f: impl Fn(usize, &[f64]) -> f64) -> Vec<f64> {
    let n = x.len();
    (0..n).map(|i| {
        let lo = (i + 1).saturating_sub(w);
        f(i, &x[lo..=i])
    }).collect()
}
fn skew_seg(s: &[f64]) -> f64 {
    let n = s.len() as f64;
    if n < 2.0 { return f64::NAN; }
    let m = mean_s(s);
    let m2: f64 = s.iter().map(|v| (v - m).powi(2)).sum::<f64>() / n;
    let m3: f64 = s.iter().map(|v| (v - m).powi(3)).sum::<f64>() / n;
    if m2 > 1e-18 { m3 / m2.powf(1.5) } else { 0.0 }
}
fn kurt_seg(s: &[f64]) -> f64 {
    let n = s.len() as f64;
    if n < 2.0 { return f64::NAN; }
    let m = mean_s(s);
    let m2: f64 = s.iter().map(|v| (v - m).powi(2)).sum::<f64>() / n;
    let m4: f64 = s.iter().map(|v| (v - m).powi(4)).sum::<f64>() / n;
    if m2 > 1e-18 { m4 / (m2 * m2) - 3.0 } else { 0.0 }
}
fn dfa_seg(seg: &[f64]) -> f64 {
    let n = seg.len();
    if n < 24 { return f64::NAN; }
    let m = mean_s(seg);
    let mut integ = Vec::with_capacity(n);
    let mut acc = 0.0;
    for v in seg { acc += v - m; integ.push(acc); }
    let fluct = |sc: usize| -> f64 {
        let cnt = n / sc;
        if cnt == 0 { return f64::NAN; }
        let mut tot = 0.0;
        for b in 0..cnt {
            let blk = &integ[b * sc..(b + 1) * sc];
            let idx_mean = (0..sc).map(|i| i as f64 * blk[i]).sum::<f64>() / sc as f64;
            let tmean = (sc as f64 - 1.0) / 2.0;
            let (mut a, mut b0) = (0.0, 0.0);
            for i in 0..sc {
                let x = i as f64;
                let y = blk[i];
                a += (x - tmean) * (y - idx_mean);
                b0 += (x - tmean).powi(2);
            }
            let slope = div(a, b0);
            let icpt = idx_mean - slope * tmean;
            for i in 0..sc {
                let res = blk[i] - (slope * i as f64 + icpt);
                tot += res * res;
            }
        }
        (tot / (cnt * sc) as f64).sqrt()
    };
    let f8 = fluct(8);
    let f16 = fluct(16);
    if f8 > 1e-12 && f16 > 1e-12 { (f16 / f8).ln() / 2.0f64.ln() } else { f64::NAN }
}
fn r2_seg(seg: &[f64]) -> f64 {
    let n = seg.len();
    if n < 3 { return f64::NAN; }
    let xm = (n as f64 - 1.0) / 2.0;
    let ym = mean_s(seg);
    let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
    for i in 0..n {
        let dx = i as f64 - xm;
        let dy = seg[i] - ym;
        sxy += dx * dy;
        sxx += dx * dx;
        syy += dy * dy;
    }
    if syy <= 1e-18 || sxx <= 0.0 { return 1.0; }
    (sxy * sxy) / (sxx * syy)
}
fn higuchi_seg(seg: &[f64]) -> f64 {
    let n = seg.len();
    if n < 8 { return f64::NAN; }
    let l = |k: usize| -> f64 {
        if k >= n { return f64::NAN; }
        let s: f64 = (0..n - k).map(|i| (seg[i + k] - seg[i]).abs()).sum();
        s / (k as f64)
    };
    let (l1, l2) = (l(1), l(2));
    if l1 > 1e-12 && l2 > 1e-12 { (l1 / l2).ln() / 2.0f64.ln() } else { f64::NAN }
}

fn sig_feat(x: &[f64], k: u32, w: usize, _p: &Value) -> Vec<f64> {
    let n = x.len();
    match k {
        47 => {
            let mut r = vec![0.0; n];
            for i in 1..n { r[i] = if x[i - 1].abs() > 1e-15 { x[i] / x[i - 1] - 1.0 } else { 0.0 }; }
            rolling_fn(&r, w.max(2), |_, s| if s.len() > 1 { var_s(s, 1).sqrt() } else { f64::NAN })
        }
        48 => {
            let mut r = vec![0.0; n];
            for i in 1..n { r[i] = if x[i - 1].abs() > 1e-15 { x[i] / x[i - 1] - 1.0 } else { 0.0 }; }
            let v0 = var_s(&r, 0).max(1e-12);
            let (alpha, beta) = (0.08, 0.90);
            let omega = v0 * (1.0 - alpha - beta);
            let mut h = v0;
            (0..n).map(|i| {
                h = omega + alpha * r[i] * r[i] + beta * h;
                h.max(0.0).sqrt()
            }).collect()
        }
        49 => rolling_fn(x, w.max(3), |_, s| skew_seg(s)),
        50 => rolling_fn(x, w.max(4), |_, s| kurt_seg(s)),
        51 => rolling_fn(x, w.max(4), |_, s| {
            let sv = sorted_v(s);
            q_sorted(&sv, 0.9) - q_sorted(&sv, 0.1)
        }),
        52 => rolling_fn(x, w.max(2), |i, s| {
            let len = s.len();
            if len < 2 { return f64::NAN; }
            let change = (s[len - 1] - s[0]).abs();
            let vol: f64 = (1..len).map(|j| (s[j] - s[j - 1]).abs()).sum();
            div(change, vol)
        }),
        53 => rolling_fn(x, w.max(4), |_, s| r2_seg(s)),
        54 => rolling_fn(x, w.max(32), |_, s| dfa_seg(s)),
        55 => rolling_fn(x, w.max(4), |_, s| {
            let (mut g, mut l) = (0.0, 0.0);
            for j in 1..s.len() {
                let d = s[j] - s[j - 1];
                if d > 0.0 { g += d; } else { l += -d; }
            }
            if l > 1e-15 { g / l } else if g > 0.0 { 1e9 } else { f64::NAN }
        }),
        56 => rolling_fn(x, w.max(2), |_, s| {
            if s.len() < 2 { return f64::NAN; }
            let pos = (1..s.len()).filter(|&j| s[j] > s[j - 1]).count();
            pos as f64 / (s.len() - 1) as f64
        }),
        57 => rolling_fn(x, w.max(3), |_, s| {
            let sd = sd_s(s);
            mean_s(s) - skew_seg(s) * sd
        }),
        58 => rolling_fn(x, w.max(16), |_, s| higuchi_seg(s)),
        59 => {
            let mut r = vec![0.0; n];
            for i in 1..n { r[i] = if x[i - 1].abs() > 1e-15 { x[i] / x[i - 1] - 1.0 } else { 0.0 }; }
            rolling_fn(&r, w.max(4), |_, s| {
                let sv = sorted_v(s);
                let cnt = (sv.len() as f64 * 0.05).ceil().max(1.0) as usize;
                mean_s(&sv[..cnt.min(sv.len())])
            })
        }
        _ => x.to_vec(),
    }
}

pub fn sig4(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let w = int_p(p, "window", 20).max(2) as usize;
    let n = x.len();
    let v = match kind {
        0..=9 => sig_ma(&x, kind, w, p),
        10..=32 => sig_osc(&x, kind, w, p),
        33..=46 => sig_filt(&x, kind, w, p),
        47..=59 => sig_feat(&x, kind, w, p),
        _ => vec![f64::NAN; n],
    };
    if v.len() != n { return Err(AppError::algo("算法输出长度不一致")); }
    out(v)
}

// ===========================================================================
// STATS pack (60): transforms, window statistics, sequence ops, robust misc
// ===========================================================================

fn ecdf_mid(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    if n == 0 { return Vec::new(); }
    let mut idx: Vec<usize> = (0..n).collect();
    idx.sort_by(|a, b| x[*a].partial_cmp(&x[*b]).unwrap_or(std::cmp::Ordering::Equal));
    let mut r = vec![0.0; n];
    let mut i = 0;
    while i < n {
        let mut j = i;
        while j + 1 < n && x[idx[j + 1]] == x[idx[i]] { j += 1; }
        let avg = (i + j + 1) as f64 / 2.0 / n as f64; // (avg 1-based rank) / n
        for k in i..=j { r[idx[k]] = (avg * n as f64 - 0.5) / n as f64; }
        i = j + 1;
    }
    r
}
fn nrank(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    if n == 0 { return Vec::new(); }
    let mut idx: Vec<usize> = (0..n).collect();
    idx.sort_by(|a, b| x[*a].partial_cmp(&x[*b]).unwrap_or(std::cmp::Ordering::Equal));
    let mut r = vec![0.0; n];
    let mut i = 0;
    while i < n {
        let mut j = i;
        while j + 1 < n && x[idx[j + 1]] == x[idx[i]] { j += 1; }
        let avg = (i + j) as f64 / 2.0 + 1.0;
        for k in i..=j { r[idx[k]] = avg; }
        i = j + 1;
    }
    r
}

fn stat_pt(x: &[f64], k: u32, p: &Value) -> Vec<f64> {
    let n = x.len();
    match k {
        0 => {
            let l = num_p(p, "lambda", 0.0);
            x.iter().map(|&v| if l.abs() < 1e-9 { if v > 0.0 { v.ln() } else { f64::NAN } } else if v > 0.0 { (v.powf(l) - 1.0) / l } else { f64::NAN }).collect()
        }
        1 => {
            let c = num_p(p, "shift", 1.0);
            x.iter().map(|&v| if v + c > 0.0 { (v + c).ln() } else { f64::NAN }).collect()
        }
        2 => x.iter().map(|&v| clampf(v, -20.0, 20.0).cosh()).collect(),
        3 => x.iter().map(|&v| 1.0 / clampf(v, -20.0, 20.0).cosh()).collect(),
        4 | 5 | 6 | 7 => {
            let ranks = ecdf_mid(x);
            ranks.iter().map(|&f| {
                let f = f.clamp(1e-9, 1.0 - 1e-9);
                match k {
                    4 => (f / (1.0 - f)).ln(),
                    5 => -(-f.ln()).ln(),
                    6 => if f < 0.5 { (2.0 * f).ln() } else { -(2.0 * (1.0 - f)).ln() },
                    _ => mathx::norm_ppf(f),
                }
            }).collect()
        }
        8 => {
            let r = nrank(x);
            let m = mean_s(&r);
            let sd = var_s(&r, 1).sqrt().max(1e-15);
            r.iter().map(|v| (v - m) / sd).collect()
        }
        9 => {
            let r = nrank(x);
            r.iter().map(|v| (v - 0.5) / n.max(1) as f64).collect()
        }
        10 => {
            let d = num_p(p, "delta", 1.0).abs().max(1e-9);
            x.iter().map(|&v| v.signum() * v.abs().min(d)).collect()
        }
        11 => {
            let lam = num_p(p, "lambda", 0.5).max(0.0);
            x.iter().map(|&v| v.signum() * (v.abs() - lam).max(0.0)).collect()
        }
        12 => {
            let lam = num_p(p, "lambda", 0.5).max(0.0);
            x.iter().map(|&v| if v.abs() < lam { 0.0 } else { v }).collect()
        }
        13 => {
            let s = num_p(p, "scale", 1.0).abs().max(1e-9);
            x.iter().map(|&v| (v / s).atan()).collect()
        }
        14 => ecdf_mid(x),
        15 => {
            let g = num_p(p, "gamma", 0.5).max(0.05);
            x.iter().map(|&v| v.signum() * v.abs().powf(g)).collect()
        }
        16 => {
            let g = num_p(p, "gamma", 0.5).max(0.05);
            x.iter().map(|&v| if v >= 0.0 { v.powf(g) } else { -(-v).powf(g) }).collect()
        }
        _ => {
            let lo = int_p(p, "lo", 5).clamp(0, 49) as f64 / 100.0;
            let hi = int_p(p, "hi", 95).clamp(51, 100) as f64 / 100.0;
            let s = sorted_v(x);
            let l = q_sorted(&s, lo);
            let h = q_sorted(&s, hi);
            x.iter().map(|&v| clampf(v, l, h)).collect()
        }
    }
}

fn ols_xy(a: &[f64], b: &[f64]) -> (f64, f64) {
    // regress a on b: a = alpha + beta*b
    let n = a.len().min(b.len());
    if n < 2 { return (f64::NAN, 0.0); }
    let ma = mean_s(&a[..n]);
    let mb = mean_s(&b[..n]);
    let (mut sxy, mut sxx) = (0.0, 0.0);
    for i in 0..n {
        sxy += (a[i] - ma) * (b[i] - mb);
        sxx += (b[i] - mb) * (b[i] - mb);
    }
    let beta = div(sxy, sxx);
    (beta, ma - beta * mb)
}

fn stat_win(x: &[f64], y: Option<&[f64]>, k: u32, w: usize, _p: &Value) -> Vec<f64> {
    let n = x.len();
    let mut o = vec![f64::NAN; n];
    let win = |i: usize, ww: usize| -> (usize, usize) { ((i + 1).saturating_sub(ww), i + 1) };
    match k {
        18 => {
            for i in 0..n {
                let (lo, hi) = win(i, w);
                let seg = &x[lo..hi];
                if seg.iter().all(|v| *v > 0.0) {
                    let logs: Vec<f64> = seg.iter().map(|v| v.ln()).collect();
                    o[i] = var_s(&logs, 1).sqrt().exp();
                }
            }
        }
        19 | 20 => {
            for i in 0..n {
                let (lo, hi) = win(i, w);
                let seg = &x[lo..hi];
                let v: f64 = seg.iter().map(|v| {
                    let d = if k == 19 { v.min(0.0) } else { v.max(0.0) };
                    d * d
                }).sum::<f64>() / seg.len().max(1) as f64;
                o[i] = v.sqrt();
            }
        }
        21 => {
            let dd = stat_win(x, None, 19, w, &serde_json::json!({}));
            for i in 0..n {
                let (lo, hi) = win(i, w);
                o[i] = div(mean_s(&x[lo..hi]), dd[i]);
            }
        }
        22 => {
            for i in 0..n {
                let (lo, hi) = win(i, w);
                let seg = &x[lo..hi];
                let mut peak = seg[0];
                let mut mdd = 0.0f64;
                for &v in seg {
                    if v > peak { peak = v; }
                    let dd = div(peak - v, peak.abs().max(1e-15));
                    if dd.is_finite() && dd > mdd { mdd = dd; }
                }
                o[i] = div(mean_s(seg), mdd);
            }
        }
        23 => {
            for i in 0..n {
                let (lo, hi) = win(i, w);
                let seg = &x[lo..hi];
                let m = mean_s(seg);
                let sd = sd_s(seg);
                o[i] = if sd > 1e-15 { seg.iter().filter(|v| **v < m - 2.0 * sd).count() as f64 / seg.len() as f64 } else { 0.0 };
            }
        }
        24 | 25 | 26 => {
            for i in 0..n {
                let (lo, hi) = win(i, w);
                let seg = &x[lo..hi];
                let len = seg.len();
                if len < 4 { continue; }
                let xm = (len as f64 - 1.0) / 2.0;
                let ym = mean_s(seg);
                let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
                for j in 0..len {
                    let dx = j as f64 - xm;
                    let dy = seg[j] - ym;
                    sxy += dx * dy;
                    sxx += dx * dx;
                    syy += dy * dy;
                }
                let slope = div(sxy, sxx);
                let icpt = ym - slope * xm;
                let mut sse = 0.0;
                for j in 0..len {
                    let r = seg[j] - (slope * j as f64 + icpt);
                    sse += r * r;
                }
                if k == 24 {
                    let pred_prev = slope * (len as f64 - 2.0) + icpt;
                    o[i] = seg[len - 1] - pred_prev;
                } else if k == 25 {
                    o[i] = div((sse / (len - 2) as f64).sqrt(), syy.sqrt());
                } else {
                    let se = (div(sse / (len - 2) as f64, sxx)).sqrt();
                    o[i] = div(slope, se);
                }
            }
        }
        27 => {
            for i in 0..n {
                let (lo, hi) = win(i, w);
                let seg = &x[lo..hi];
                let (m, sd) = (mean_s(seg), sd_s(seg));
                o[i] = if sd > 1e-15 { seg.iter().filter(|v| ((**v - m) / sd).abs() > 2.0).count() as f64 } else { 0.0 };
            }
        }
        28 => {
            for i in 0..n {
                let (lo, hi) = win(i, w);
                let sv = sorted_v(&x[lo..hi]);
                let len = sv.len();
                if len < 3 { continue; }
                let tail = (len / 5).max(1).min(len - 1);
                let thr = sv[len - tail - 1];
                let mut s = 0.0;
                let mut cnt = 0;
                for &v in &sv[len - tail..] {
                    if v > thr && v > 0.0 { s += (v / thr.max(1e-15)).ln(); cnt += 1; }
                }
                o[i] = if cnt > 0 { cnt as f64 / s.max(1e-15) } else { f64::NAN };
            }
        }
        29 | 30 | 31 => {
            if let Some(yy) = y {
                for i in 0..n {
                    let (lo, hi) = win(i, w);
                    let hi = hi.min(yy.len());
                    if hi <= lo + 1 { continue; }
                    let sx = &x[lo..hi];
                    let sy = &yy[lo..hi];
                    if k == 29 {
                        let (mx, my) = (mean_s(sx), mean_s(sy));
                        let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
                        for j in 0..sx.len() {
                            sxy += (sx[j] - mx) * (sy[j] - my);
                            sxx += (sx[j] - mx).powi(2);
                            syy += (sy[j] - my).powi(2);
                        }
                        o[i] = if sxx > 1e-18 && syy > 1e-18 { sxy / (sxx * syy).sqrt() } else { f64::NAN };
                    } else if k == 30 {
                        let beta = ols_xy(sx, sy).0;
                        o[i] = beta;
                    } else {
                        let rx = nrank(sx);
                        let ry = nrank(sy);
                        let (mx, my) = (mean_s(&rx), mean_s(&ry));
                        let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
                        for j in 0..rx.len() {
                            sxy += (rx[j] - mx) * (ry[j] - my);
                            sxx += (rx[j] - mx).powi(2);
                            syy += (ry[j] - my).powi(2);
                        }
                        o[i] = if sxx > 1e-18 && syy > 1e-18 { sxy / (sxx * syy).sqrt() } else { f64::NAN };
                    }
                }
            }
        }
        32 => {
            if let Some(yy) = y {
                for i in 0..n {
                    let (lo, hi) = win(i, w);
                    let hi = hi.min(yy.len());
                    if hi <= lo + 2 { continue; }
                    let (beta, alpha) = ols_xy(&x[lo..hi], &yy[lo..hi]);
                    o[i] = x[hi - 1] - (alpha + beta * yy[hi - 1]);
                }
            }
        }
        33 | 34 => {
            if let Some(yy) = y {
                for i in 1..n {
                    let (lo, hi) = win(i, w);
                    let hi = hi.min(yy.len());
                    let (mut cx, mut cy) = (0.0, 0.0);
                    for j in lo.max(1)..hi {
                        let dx = x[j] - x[j - 1];
                        let dy = yy[j] - yy[j - 1];
                        if k == 33 {
                            if dy > 0.0 { cx += dx; cy += dy; }
                        } else if dy < 0.0 { cx += dx; cy += dy; }
                    }
                    o[i] = div(cx, cy.abs().max(1e-15));
                }
            }
        }
        35 | 36 => {
            if let Some(yy) = y {
                let mut spread = vec![f64::NAN; n];
                for i in 0..n {
                    let (lo, hi) = win(i, w);
                    let hi = hi.min(yy.len());
                    if hi <= lo + 2 { continue; }
                    let (beta, alpha) = ols_xy(&x[lo..hi], &yy[lo..hi]);
                    spread[i] = x[hi - 1] - (alpha + beta * yy[hi - 1]);
                }
                if k == 35 { return spread; }
                for i in 0..n {
                    let (lo, hi) = win(i, w);
                    if hi <= lo + 3 { continue; }
                    let seg: Vec<f64> = spread[lo..hi].iter().cloned().filter(|v| v.is_finite()).collect();
                    if seg.len() < 3 { continue; }
                    let (m, sd) = (mean_s(&seg), var_s(&seg, 1).sqrt());
                    o[i] = div(spread[hi - 1] - m, sd);
                }
            }
        }
        _ => {
            if let Some(yy) = y {
                for i in 0..n {
                    let (lo, hi) = win(i, w);
                    let hi = hi.min(yy.len());
                    if hi <= lo + 1 { continue; }
                    let sx = &x[lo..hi];
                    let sy = &yy[lo..hi];
                    let (vx, vy) = (var_s(sx, 0), var_s(sy, 0));
                    let mx = mean_s(sx);
                    let my = mean_s(sy);
                    let mut cov = 0.0;
                    for j in 0..sx.len() { cov += (sx[j] - mx) * (sy[j] - my); }
                    cov /= sx.len().max(1) as f64;
                    let tr = vx + vy;
                    let det = (vx * vy - cov * cov).max(0.0);
                    let disc = (tr * tr - 4.0 * det).max(0.0).sqrt();
                    o[i] = div(tr + disc, (tr - disc).max(1e-15));
                }
            }
        }
    }
    o
}

fn stat_seq(x: &[f64], k: u32, p: &Value) -> Vec<f64> {
    let n = x.len();
    match k {
        38 => (0..n).map(|i| if i == 0 || i + 1 >= n { 0.0 } else { (x[i + 1] - x[i - 1]) / 2.0 }).collect(),
        39 => (0..n).map(|i| if i == 0 || i + 1 >= n { 0.0 } else { x[i + 1] - 2.0 * x[i] + x[i - 1] }).collect(),
        40 => {
            let s = int_p(p, "period", 4).max(1) as usize;
            (0..n).map(|i| if i >= s { x[i] - x[i - s] } else { 0.0 }).collect()
        }
        41 => {
            let mut last = f64::NAN;
            (0..n).map(|i| { if x[i].is_finite() { last = x[i]; x[i] } else { last } }).collect()
        }
        42 => (0..n).map(|i| if i > 0 && i + 1 < n && x[i] > x[i - 1] && x[i] > x[i + 1] { 1.0 } else { 0.0 }).collect(),
        43 => (0..n).map(|i| if i > 0 && i + 1 < n && x[i] < x[i - 1] && x[i] < x[i + 1] { 1.0 } else { 0.0 }).collect(),
        44 => {
            let mut o = vec![0.0; n];
            for i in 1..n { o[i] = o[i - 1] + (x[i] + x[i - 1]) / 2.0; }
            o
        }
        45 => {
            let d = num_p(p, "decay", 0.9).clamp(0.0, 1.0);
            let mut acc = 0.0;
            (0..n).map(|i| { acc = x[i] + d * acc; acc }).collect()
        }
        46 => {
            let mut o = vec![0.0; n];
            for i in 0..n {
                let s = &x[..=i];
                o[i] = div(x[i] - mean_s(s), sd_s(s));
            }
            o
        }
        47 => {
            let mut o = vec![0.0; n];
            for i in 0..n {
                let s = &x[..=i];
                let less = s.iter().filter(|v| **v < x[i]).count() as f64;
                let eq = s.iter().filter(|v| **v == x[i]).count() as f64;
                o[i] = (less + 0.5 * eq) / s.len() as f64;
            }
            o
        }
        48 | 49 => {
            let w = int_p(p, "window", 20).max(3) as usize;
            let m = sma(x, w);
            let mut sd = vec![0.0; n];
            for i in 0..n {
                let lo = (i + 1).saturating_sub(w);
                sd[i] = sd_s(&x[lo..=i]);
            }
            if k == 48 {
                (0..n).map(|i| {
                    let up = m[i] + 2.0 * sd[i];
                    let lo = m[i] - 2.0 * sd[i];
                    div(x[i] - lo, up - lo)
                }).collect()
            } else {
                (0..n).map(|i| div(4.0 * sd[i], m[i].abs().max(1e-15))).collect()
            }
        }
        50 => {
            let w = int_p(p, "window", 20).max(3) as usize;
            let d: Vec<f64> = (0..n).map(|i| if i == 0 { 0.0 } else { x[i] - x[i - 1] }).collect();
            (0..n).map(|i| {
                let lo = (i + 1).saturating_sub(w);
                div(d[i], sd_s(&d[lo..=i]))
            }).collect()
        }
        _ => {
            let w = int_p(p, "window", 14).max(2) as usize;
            let m = sma(x, w);
            let dev: Vec<f64> = (0..n).map(|i| (x[i] - m[i]).abs()).collect();
            ema(&dev, w)
        }
    }
}

fn stat_misc(x: &[f64], k: u32, p: &Value) -> Vec<f64> {
    let n = x.len();
    let sv = sorted_v(x);
    match k {
        52 => {
            let sd = var_s(x, 1).sqrt();
            let bw = num_p(p, "bw", 1.0).max(0.05);
            let h = (sd * (n.max(2) as f64).powf(-0.2) * bw).max(1e-9);
            (0..n).map(|i| {
                let s: f64 = x.iter().map(|&v| (-0.5 * ((x[i] - v) / h).powi(2)).exp()).sum();
                s / (n as f64 * h * (2.0 * PI).sqrt())
            }).collect()
        }
        53 => {
            let ranks = ecdf_mid(x);
            let m = mean_s(x);
            let sd = var_s(x, 1).sqrt();
            ranks.iter().map(|&f| m + sd * mathx::norm_ppf(f.clamp(1e-6, 1.0 - 1e-6))).collect()
        }
        54 => {
            let med = q_sorted(&sv, 0.5);
            let iqr = q_sorted(&sv, 0.75) - q_sorted(&sv, 0.25);
            let scale = if iqr > 1e-15 { iqr } else { 1.4826 * q_sorted(&sorted_v(&x.iter().map(|v| (v - med).abs()).collect::<Vec<_>>()), 0.5) };
            x.iter().map(|v| div(v - med, scale.max(1e-15))).collect()
        }
        55 => {
            let kk = num_p(p, "k", 3.0).max(0.0);
            let center = q_sorted(&sv, 0.5);
            x.iter().map(|v| div(v + kk * center, kk + 1.0)).collect()
        }
        56 | 57 | 58 => {
            let med = q_sorted(&sv, 0.5);
            let mad = q_sorted(&sorted_v(&x.iter().map(|v| (v - med).abs()).collect::<Vec<_>>()), 0.5);
            let sigma = 1.4826 * mad;
            if k == 56 {
                let hi = med + 3.0 * sigma;
                let lo = med - 3.0 * sigma;
                return x.iter().map(|v| clampf(*v, lo, hi)).collect();
            }
            let huber = {
                let delta = 1.345 * sigma.max(1e-9);
                let mut mu = med;
                for _ in 0..30 {
                    let (mut sw, mut swx) = (0.0, 0.0);
                    for &v in x {
                        let r = (v - mu).abs();
                        let wt = if r <= delta { 1.0 } else { delta / r };
                        sw += wt;
                        swx += wt * v;
                    }
                    mu = div(swx, sw);
                }
                mu
            };
            let tukey = {
                let c = 4.685 * sigma.max(1e-9);
                let mut mu = med;
                for _ in 0..30 {
                    let (mut sw, mut swx) = (0.0, 0.0);
                    for &v in x {
                        let u = (v - mu) / c;
                        if u.abs() < 1.0 {
                            let wt = (1.0 - u * u).powi(2);
                            sw += wt;
                            swx += wt * v;
                        }
                    }
                    if sw > 1e-15 { mu = swx / sw; }
                }
                mu
            };
            let mu = if k == 57 { huber } else { tukey };
            vec![mu; n]
        }
        _ => {
            let logs: Vec<f64> = x.iter().map(|&v| if v > 0.0 { v.ln() } else { f64::NAN }).collect();
            let m = mean_s(&logs);
            let sd = var_s(&logs, 1).sqrt();
            logs.iter().map(|v| div(v - m, sd)).collect()
        }
    }
}

pub fn stat4(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = if kind >= 29 && kind <= 37 && !(kind >= 37) {
        pick(s, p, "x_col", 0)?
    } else {
        pick(s, p, "x_col", 0)?
    };
    let y = if (29..=37).contains(&kind) { Some(pick(s, p, "y_col", 1)?) } else { None };
    let w = int_p(p, "window", 20).max(2) as usize;
    let v = match kind {
        0..=17 => stat_pt(&x, kind, p),
        18..=37 => stat_win(&x, y.as_deref(), kind, w, p),
        38..=51 => stat_seq(&x, kind, p),
        _ => stat_misc(&x, kind, p),
    };
    out(v)
}

// ===========================================================================
// FINANCE pack (45): ratios, working capital, coverage, valuation
// ===========================================================================

fn col_at(s: &Samples, p: &Value, key: &str, idx: usize) -> AppResult<Vec<f64>> {
    if !crate::algo::str_p(p, key).is_empty() || idx < s.cols.len() {
        pick(s, p, key, idx)
    } else {
        let n = s.cols.first().map(|c| c.len()).unwrap_or(0);
        Ok(vec![0.0; n])
    }
}

fn zip4(a: &[f64], b: &[f64], c: &[f64], d: &[f64], f: impl Fn(f64, f64, f64, f64) -> f64) -> Vec<f64> {
    let n = a.len().min(b.len()).min(c.len()).min(d.len());
    (0..n).map(|i| f(a[i], b[i], c[i], d[i])).collect()
}

pub fn fin4(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let a = col_at(s, p, "a_col", 0)?;
    let b = col_at(s, p, "b_col", 1)?;
    let c = col_at(s, p, "c_col", 2)?;
    let d = col_at(s, p, "d_col", 3)?;
    let v: Vec<f64> = match kind {
        0 | 2 => zip4(&a, &b, &c, &d, |x, y, _, _| div(x, y)),
        1 => zip4(&a, &b, &c, &d, |x, y, z, _| div(x - z, y)),
        17 | 18 => zip4(&a, &b, &c, &d, |x, y, _, _| x - y),
        3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 12 | 13 | 14 | 15 | 20 | 21 | 22 | 23 | 24 | 28 | 29 | 30 | 31 | 36 | 37 | 38 | 41 | 43 | 44 => {
            zip4(&a, &b, &c, &d, |x, y, _, _| if kind == 7 { div(x - y, x) } else { div(x, y) })
        }
        11 => zip4(&a, &b, &c, &d, |x, y, z, _| x * y * z),
        16 => zip4(&a, &b, &c, &d, |x, y, z, _| x + y - z),
        19 => zip4(&a, &b, &c, &d, |x, y, z, _| x + y - z),
        25 => zip4(&a, &b, &c, &d, |x, y, _, _| 1.0 - div(x, y)),
        26 => zip4(&a, &b, &c, &d, |x, y, _, _| x * y),
        27 => zip4(&a, &b, &c, &d, |x, y, z, _| div(x, (y + z) / 2.0)),
        32 => zip4(&a, &b, &c, &d, |x, y, _, _| {
            let m = y.round().max(1.0);
            if x > -1.0 { m * ((1.0 + x).powf(1.0 / m) - 1.0) } else { f64::NAN }
        }),
        33 => zip4(&a, &b, &c, &d, |x, _, _, _| if 1.0 + x > 0.0 { 2.0f64.ln() / (1.0 + x).ln() } else { f64::NAN }),
        34 => zip4(&a, &b, &c, &d, |x, y, _, _| {
            if x.abs() < 1e-12 { y } else if 1.0 + x > 0.0 { (1.0 - (1.0 + x).powf(-y.abs())) / x } else { f64::NAN }
        }),
        35 => zip4(&a, &b, &c, &d, |x, y, _, _| {
            let nn = y.abs().max(1.0);
            if 1.0 + x > 0.0 { let t = (1.0 + x).powf(nn); div(x * t, t - 1.0) } else { f64::NAN }
        }),
        39 => zip4(&a, &b, &c, &d, |x, y, _, _| x + y),
        40 => zip4(&a, &b, &c, &d, |x, y, _, _| div(x, y) * 365.0),
        42 => zip4(&a, &b, &c, &d, |x, y, z, _| x - y * z),
        _ => vec![f64::NAN; a.len()],
    };
    out(v)
}

// ===========================================================================
// OPT pack (25): classic optimisation benchmark functions
// ===========================================================================

pub fn opt4(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = col_at(s, p, "a_col", 0)?;
    let y = col_at(s, p, "b_col", 1)?;
    let z = col_at(s, p, "c_col", 2)?;
    let w = col_at(s, p, "d_col", 3)?;
    let n = x.len().min(y.len());
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let (xx, yy) = (x[i], y[i]);
        let (zz, ww) = (if i < z.len() { z[i] } else { 0.0 }, if i < w.len() { w[i] } else { 0.0 });
        let v = match kind {
            0 => (xx + 2.0 * yy - 7.0).powi(2) + (2.0 * xx + yy - 5.0).powi(2),
            1 => (1.5 - xx + xx * yy).powi(2) + (2.25 - xx + xx * yy * yy).powi(2) + (2.625 - xx + xx * yy.powi(3)).powi(2),
            2 => {
                let xxc = clampf(xx, -50.0, 50.0);
                let yyc = clampf(yy, -50.0, 50.0);
                let a1 = yyc - 5.1 / (4.0 * PI * PI) * xxc * xxc + 5.0 / PI * xxc - 6.0;
                let a2 = 10.0 * (1.0 - 1.0 / (8.0 * PI)) * (xxc).cos();
                a1 * a1 + a2 + 10.0
            }
            3 => {
                let p1 = 1.0 + (xx + yy + 1.0).powi(2) * (19.0 - 14.0 * xx + 3.0 * xx * xx - 14.0 * yy + 6.0 * xx * yy + 3.0 * yy * yy);
                let p2 = 30.0 + (2.0 * xx - 3.0 * yy).powi(2) * (18.0 - 32.0 * xx + 12.0 * xx * xx + 48.0 * yy - 36.0 * xx * yy + 27.0 * yy * yy);
                p1 * p2
            }
            4 => (4.0 - 2.1 * xx * xx + xx.powi(4) / 3.0 + xx * yy + (-4.0 + 4.0 * yy * yy) * yy * yy),
            5 => 2.0 * xx * xx - 1.05 * xx.powi(4) + xx.powi(6) / 6.0 + xx * yy + yy * yy,
            6 => clampf((xx + yy).sin() + (xx - yy).powi(2) - 1.5 * xx + 2.5 * yy + 1.0, -1e9, 1e9),
            7 => 0.5 + ((xx * xx - yy * yy).sin().powi(2) - 0.5) / (1.0 + 0.001 * (xx * xx + yy * yy)).powi(2),
            8 => {
                let t = (xx * xx - yy * yy).abs().sin().powi(2);
                0.5 + (t.cos().powi(2) - 0.5) / (1.0 + 0.001 * (xx * xx + yy * yy)).powi(2)
            }
            9 => {
                let xc = clampf(xx, -100.0, 100.0);
                let yc = clampf(yy, -100.0, 100.0);
                -(yc + 47.0) * ((yc + xc / 2.0 + 47.0).sin()) - xc * ((xc - (yc + 47.0)).sin())
            }
            10 => {
                let xc = clampf(xx, -20.0, 20.0);
                let yc = clampf(yy, -20.0, 20.0);
                -(xc.sin() * (yc).cos() * ((xc * yc).exp() / 200.0).clamp(0.0, 1e12))
            }
            11 => {
                let xc = clampf(xx, -10.0, 10.0);
                let yc = clampf(yy, -10.0, 10.0);
                -0.0001 * ((xc.sin() * yc.sin() * ((xc.abs() - yc.abs()).abs() - 0.5).exp()).abs() + 1.0).powf(0.1)
            }
            12 => {
                let xc = clampf(xx, -5.0, 5.0);
                let yc = clampf(yy, -5.0, 5.0);
                -(1.0 + (2.0 * xc).cos() + (2.0 * yc).cos()) * (-((xc - yc).powi(2) + xc * xc + yc * yc) / 10.0).exp()
            }
            13 => {
                let xc = clampf(xx, -15.0, -5.0);
                let yc = clampf(yy, -3.0, 3.0);
                100.0 * (yc - 0.01 * xc * xc).abs().sqrt() + 0.01 * (xc + 10.0).abs()
            }
            14 => (xx - 1.0).powi(2) + 2.0 * (2.0 * yy * yy - xx).powi(2),
            15 => {
                100.0 * (xx * xx - yy).powi(2) + (xx - 1.0).powi(2) + (zz - 1.0).powi(2)
                    + 90.0 * (zz * zz - ww).powi(2) + 10.1 * ((yy - 1.0).powi(2) + (ww - 1.0).powi(2)) + 19.8 * (yy - 1.0) * (ww - 1.0)
            }
            16 => {
                let d = 4.0;
                xx * xx + yy * yy + zz * zz + ww * ww - xx * yy - yy * zz - zz * ww - xx - 2.0 * yy - 3.0 * zz - 4.0 * ww
                    + (d * (d + 4.0) * (d - 1.0)) / 6.0
            }
            17 => xx * xx + 2.0 * yy * yy,
            18 => xx * xx + yy * yy,
            19 => xx * xx + 2.0 * yy * yy + 3.0 * zz * zz,
            20 => {
                let s1 = (3.0 * PI * xx).sin().powi(2) + (xx - 1.0).powi(2) * (1.0 + (3.0 * PI * yy).sin().powi(2));
                let s2 = (yy - 1.0).powi(2) * (1.0 + (2.0 * PI * yy).sin().powi(2));
                s1 + s2
            }
            21 => (xx * xx.sin() + 0.1 * xx).abs() + (yy * yy.sin() + 0.1 * yy).abs(),
            22 => {
                let t = 1.0 - ((PI * (xx - 2.0)).sin() * (PI * (yy - 2.0)).sin() / (PI * PI)).abs();
                t.powi(5) * (2.0 + (xx - 7.0).powi(2) + 2.0 * (yy - 7.0).powi(2))
            }
            23 => {
                let d = (xx * xx + yy * yy).sqrt().max(1e-6);
                (xx - yy).sin().powi(2) * (xx + yy).sin().powi(2) / d
            }
            _ => {
                let xc = clampf(xx, -6.0, 6.0);
                let yc = clampf(yy, -6.0, 6.0);
                (xc).sin() * (1.0 - yc).cos().powi(2).exp() + (yc).cos() * (1.0 - xc).sin().powi(2).exp() + (xc - yc).powi(2)
            }
        };
        o.push(v);
    }
    out(o)
}

// ===========================================================================
// ML pack (70): trend fits, feature transforms, pairwise kernels, clustering
// ===========================================================================

fn lstsq_basis(t: &[f64], y: &[f64], cols: usize, basis: impl Fn(f64) -> Vec<f64>, ridge: f64) -> Vec<f64> {
    let n = t.len().min(y.len());
    let mut a = vec![vec![0.0; cols]; cols];
    let mut rhs = vec![0.0; cols];
    for i in 0..n {
        let b = basis(t[i]);
        for r in 0..cols {
            rhs[r] += b[r] * y[i];
            for c in 0..cols { a[r][c] += b[r] * b[c]; }
        }
    }
    for r in 0..cols { a[r][r] += ridge; }
    solve_linear(&mut a, &mut rhs).unwrap_or_else(|| vec![0.0; cols])
}
fn poly_fit(x: &[f64], y: &[f64], deg: usize, ridge: f64) -> Vec<f64> {
    let cols = deg + 1;
    let c = lstsq_basis(x, y, cols, |t| (0..cols).map(|k| t.powi(k as i32)).collect(), ridge);
    (0..x.len()).map(|i| (0..cols).map(|k| c[k] * x[i].powi(k as i32)).sum()).collect()
}
fn zscore(x: &[f64]) -> Vec<f64> {
    let m = mean_s(x);
    let sd = var_s(x, 1).sqrt();
    x.iter().map(|v| div(v - m, sd.max(1e-15))).collect()
}
fn knn_dist_all(x: &[f64], k: usize) -> Vec<f64> {
    let n = x.len();
    let k = k.max(1).min(n.saturating_sub(1).max(1));
    (0..n).map(|i| {
        let mut ds: Vec<f64> = (0..n).filter(|&j| j != i).map(|j| (x[i] - x[j]).abs()).collect();
        ds.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        mean_s(&ds[..k.min(ds.len())])
    }).collect()
}
fn kmeans_dist(x: &[f64], y: Option<&[f64]>, k: usize) -> Vec<f64> {
    let n = x.len();
    let k = k.max(1).min(n.max(1));
    let sv = sorted_v(x);
    let mut cx: Vec<f64> = (0..k).map(|c| q_sorted(&sv, (c as f64 + 0.5) / k as f64)).collect();
    let mut cy: Vec<f64> = match y {
        Some(yy) => {
            let sy = sorted_v(yy);
            (0..k).map(|c| q_sorted(&sy, (c as f64 + 0.5) / k as f64)).collect()
        }
        None => vec![0.0; k],
    };
    let dist2 = |i: usize, c: usize, cx: &[f64], cy: &[f64]| -> f64 {
        let dx = x[i] - cx[c];
        match y {
            Some(yy) => dx * dx + (yy[i] - cy[c]) * (yy[i] - cy[c]),
            None => dx * dx,
        }
    };
    for _ in 0..20 {
        let mut sums = vec![(0.0, 0.0, 0usize); k];
        for i in 0..n {
            let mut best = 0;
            let mut bd = f64::INFINITY;
            for c in 0..k {
                let d = dist2(i, c, &cx, &cy);
                if d < bd { bd = d; best = c; }
            }
            sums[best].0 += x[i];
            if let Some(yy) = y { sums[best].1 += yy[i]; }
            sums[best].2 += 1;
        }
        for c in 0..k {
            if sums[c].2 > 0 {
                cx[c] = sums[c].0 / sums[c].2 as f64;
                if y.is_some() { cy[c] = sums[c].1 / sums[c].2 as f64; }
            }
        }
    }
    (0..n).map(|i| {
        (0..k).map(|c| dist2(i, c, &cx, &cy)).fold(f64::INFINITY, f64::min).sqrt()
    }).collect()
}
fn loess(x: &[f64], span: usize) -> Vec<f64> {
    let n = x.len();
    let w = span.max(3).min(n.max(1));
    (0..n).map(|i| {
        let lo = i.saturating_sub(w / 2).min(n.saturating_sub(w));
        let hi = (lo + w).min(n);
        let h = ((hi - lo).max(2)) as f64;
        let (mut sw, mut sx, mut sy, mut sxx, mut sxy) = (0.0, 0.0, 0.0, 0.0, 0.0);
        for j in lo..hi {
            let u = ((j as f64 - i as f64) / (h / 2.0)).abs();
            if u >= 1.0 { continue; }
            let wt = (1.0 - u.powi(3)).powi(3);
            let xj = j as f64;
            sw += wt; sx += wt * xj; sy += wt * x[j]; sxx += wt * xj * xj; sxy += wt * xj * x[j];
        }
        if sw <= 1e-12 { return x[i]; }
        let det = sw * sxx - sx * sx;
        if det.abs() < 1e-15 { return sy / sw; }
        let b = (sw * sxy - sx * sy) / det;
        let a = (sy - b * sx) / sw;
        a + b * i as f64
    }).collect()
}
fn rolling_win_mean(x: &[f64], w: usize) -> Vec<f64> {
    let n = x.len();
    (0..n).map(|i| {
        let lo = i.saturating_sub(w / 2);
        let hi = (i + w / 2 + 1).min(n);
        mean_s(&x[lo..hi])
    }).collect()
}

pub fn ml4(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = col_at(s, p, "x_col", 0)?;
    let y_opt = if kind >= 26 || kind == 63 || kind == 64 || kind == 65 || kind == 66 || kind >= 67 {
        Some(col_at(s, p, "y_col", 1)?)
    } else { None };
    let y = y_opt.as_deref();
    let n = x.len();
    let idx: Vec<f64> = (0..n).map(|i| i as f64).collect();
    let w = int_p(p, "window", 15).max(3) as usize;
    let v: Vec<f64> = match kind {
        0 => poly_fit(&idx, &x, 1, 0.0),
        1 => poly_fit(&idx, &x, 2, 0.0),
        2 => poly_fit(&idx, &x, 3, 0.0),
        3 => {
            if x.iter().all(|v| *v > 0.0) {
                let lx: Vec<f64> = x.iter().map(|v| v.ln()).collect();
                poly_fit(&idx, &lx, 1, 0.0).into_iter().map(|v| v.exp()).collect()
            } else { poly_fit(&idx, &x, 1, 0.0) }
        }
        4 => {
            let t: Vec<f64> = (0..n).map(|i| ((i + 1) as f64).ln()).collect();
            let c = lstsq_basis(&t, &x, 2, |u| vec![1.0, u], 0.0);
            t.iter().map(|u| c[0] + c[1] * u).collect()
        }
        5 => {
            if x.iter().all(|v| *v > 0.0) {
                let t: Vec<f64> = (0..n).map(|i| ((i + 1) as f64).ln()).collect();
                let lx: Vec<f64> = x.iter().map(|v| v.ln()).collect();
                let c = lstsq_basis(&t, &lx, 2, |u| vec![1.0, u], 0.0);
                t.iter().map(|u| (c[0] + c[1] * u).exp()).collect()
            } else { poly_fit(&idx, &x, 1, 0.0) }
        }
        6 => poly_fit(&idx, &x, 4, 0.0),
        7 => {
            let m = rolling_win_mean(&x, w);
            (0..n).map(|i| x[i] - m[i]).collect()
        }
        8 | 9 => {
            let d = if kind == 8 { 0.25 } else { 0.4 };
            let mut wts = vec![1.0f64; 31];
            for k in 1..=30 {
                wts[k] = wts[k - 1] * (d - (k as f64 - 1.0)) / k as f64;
            }
            (0..n).map(|i| {
                let mut ssum = 0.0;
                for k in 0..=30.min(i) { ssum += wts[k] * x[i - k]; }
                ssum
            }).collect()
        }
        10 => {
            // cubic Hermite spline interpolation through samples (Catmull-Rom slopes)
            let mut o = x.clone();
            for i in 1..n.saturating_sub(1) {
                let m0 = (x[i + 1] - x[i - 1]) / 2.0;
                let m1 = if i + 2 < n { (x[i + 2] - x[i]) / 2.0 } else { x[i + 1] - x[i] };
                let t: f64 = 0.5;
                let h00 = 2.0 * t.powi(3) - 3.0 * t * t + 1.0;
                let h10 = t.powi(3) - 2.0 * t * t + t;
                let h01 = -2.0 * t.powi(3) + 3.0 * t * t;
                let h11 = t.powi(3) - t * t;
                o[i] = (h00 * x[i] + h10 * m0 + h01 * x[i + 1] + h11 * m1 + (h00 * x[i] + h01 * x[i + 1])) / 2.0;
            }
            o
        }
        11 => {
            let seg = (n / 4).max(2);
            let mut o = vec![0.0; n];
            for b in 0..4 {
                let lo = b * seg;
                let hi = ((b + 1) * seg).min(n);
                if hi <= lo + 1 { continue; }
                let c = lstsq_basis(&idx[lo..hi], &x[lo..hi], 2, |t| vec![1.0, t], 0.0);
                for i in lo..hi { o[i] = c[0] + c[1] * idx[i]; }
            }
            o
        }
        12 => {
            let cols = 5;
            let c = lstsq_basis(&idx, &x, cols, |t| vec![1.0, (2.0 * PI * t / n as f64).cos(), (2.0 * PI * t / n as f64).sin(), (4.0 * PI * t / n as f64).cos(), (4.0 * PI * t / n as f64).sin()], 0.0);
            (0..n).map(|i| {
                let t = i as f64;
                c[0] + c[1] * (2.0 * PI * t / n as f64).cos() + c[2] * (2.0 * PI * t / n as f64).sin()
                    + c[3] * (4.0 * PI * t / n as f64).cos() + c[4] * (4.0 * PI * t / n as f64).sin()
            }).collect()
        }
        13 => poly_fit(&idx, &x, 5, 1.0),
        14 => loess(&x, num_p(p, "span", 0.3).mul_add(n as f64, 0.0).round().max(5.0) as usize),
        15 => ecdf_mid(&x),
        16 => ecdf_mid(&x).iter().map(|f| mathx::norm_ppf(f.clamp(1e-6, 1.0 - 1e-6))).collect(),
        17 => {
            let (lo, hi) = (x.iter().cloned().fold(f64::INFINITY, f64::min), x.iter().cloned().fold(f64::NEG_INFINITY, f64::max));
            x.iter().map(|v| div(v - lo, hi - lo)).collect()
        }
        18 => {
            let s: f64 = x.iter().map(|v| v.abs()).sum();
            x.iter().map(|v| div(*v, s)).collect()
        }
        19 => {
            let near = knn_dist_all(&x, 1);
            let mut all = Vec::with_capacity(n * (n - 1) / 2);
            for i in 0..n { for j in i + 1..n { all.push((x[i] - x[j]).abs()); } }
            let md = mean_s(&all);
            near.iter().map(|v| div(*v, md)).collect()
        }
        20 | 21 => {
            let k = int_p(p, "k", 5).max(1) as usize;
            let kd = knn_dist_all(&x, k);
            if kind == 20 { kd.iter().map(|v| div(1.0, *v + 1e-15)).collect() } else { kd }
        }
        22 => {
            let bins = int_p(p, "bins", 10).max(2) as usize;
            let (lo, hi) = (x.iter().cloned().fold(f64::INFINITY, f64::min), x.iter().cloned().fold(f64::NEG_INFINITY, f64::max));
            let bw = div(hi - lo, bins as f64).max(1e-15);
            let mut counts = vec![0usize; bins];
            let bins_of: Vec<usize> = x.iter().map(|v| (((v - lo) / bw).floor() as usize).min(bins - 1)).collect();
            for &b in &bins_of { counts[b] += 1; }
            bins_of.iter().map(|&b| counts[b] as f64 / (n as f64 * bw)).collect()
        }
        23 => ecdf_mid(&x).iter().map(|f| f * 255.0).collect(),
        24 => {
            let r = nrank(&x);
            r.iter().map(|v| mathx::norm_ppf((v / (n as f64 + 1.0)).clamp(1e-6, 1.0 - 1e-6))).collect()
        }
        25 => {
            let z = zscore(&x);
            z.iter().map(|v| 0.5 * (3.0 * v * v - 1.0)).collect()
        }
        26 | 27 | 28 | 29 => {
            let yy = y.unwrap_or(&x);
            let cols = 3;
            let (cx, cy) = {
                let nn = x.len().min(yy.len());
                let xx: Vec<f64> = x[..nn].to_vec();
                let yv: Vec<f64> = yy[..nn].to_vec();
                (norm_range(&xx), norm_range(&yv))
            };
            let basis = |t: f64| -> Vec<f64> {
                match kind {
                    26 => vec![1.0, t.tanh(), (2.0 * t).tanh()],
                    27 => vec![1.0, t.sin(), (2.0 * t).sin()],
                    28 => vec![1.0, t.max(0.0), (-t).max(0.0)],
                    _ => vec![1.0, (-t * t).exp(), (-(t - 1.0).powi(2)).exp()],
                }
            };
            let nn = cx.len().min(cy.len());
            let c = lstsq_basis(&cx[..nn], &cy[..nn], cols, basis, num_p(p, "alpha", 0.01).max(0.0));
            cx[..nn].iter().map(|t| {
                let b = basis(*t);
                (0..cols).map(|k| c[k] * b[k]).sum()
            }).collect()
        }
        30..=40 => {
            let yy = y.unwrap_or(&x);
            let n2 = x.len().min(yy.len());
            (0..n2).map(|i| {
                let (a, b) = (x[i], yy[i]);
                match kind {
                    30 => a * a + b * b,
                    31 => a.abs() + b.abs(),
                    32 => a.abs().max(b.abs()),
                    33 => div(a, a + b),
                    34 => (1.0 + a.abs() + b.abs()).ln(),
                    35 => 1.0 / (1.0 + (-(a - b)).exp()),
                    36 => a * b,
                    37 => div(2.0 * a * b, a + b),
                    38 => (a * b).signum() * (a * b).abs().sqrt(),
                    39 => b.atan2(a),
                    _ => a * a + b * b + a * b,
                }
            }).collect()
        }
        41..=43 => {
            let yy = y.unwrap_or(&x);
            let n2 = x.len().min(yy.len());
            kmeans_dist(&x[..n2], None, (kind - 40) as usize)
        }
        44..=46 => {
            let yy = y.unwrap_or(&x);
            let n2 = x.len().min(yy.len());
            kmeans_dist(&x[..n2], Some(&yy[..n2]), (kind - 42) as usize)
        }
        47 | 48 => {
            let med = q_sorted(&sorted_v(&x), 0.5);
            let mad = q_sorted(&sorted_v(&x.iter().map(|v| (v - med).abs()).collect::<Vec<_>>()), 0.5);
            let iqr = q_sorted(&sorted_v(&x), 0.75) - q_sorted(&sorted_v(&x), 0.25);
            if kind == 47 { x.iter().map(|v| div(v - med, 1.4826 * mad.max(1e-15))).collect() }
            else {
                let lo = q_sorted(&sorted_v(&x), 0.25) - 1.5 * iqr;
                let hi = q_sorted(&sorted_v(&x), 0.75) + 1.5 * iqr;
                x.iter().map(|v| div((lo - v).max(v - hi).max(0.0), iqr.max(1e-15))).collect()
            }
        }
        49 | 50 => {
            let k = int_p(p, "k", 5).max(1) as usize;
            let kd = knn_dist_all(&x, k);
            if kind == 49 { kd }
            else {
                let order: Vec<Vec<usize>> = (0..n).map(|i| {
                    let mut idxs: Vec<usize> = (0..n).filter(|&j| j != i).collect();
                    idxs.sort_by(|&a, &b| (x[i] - x[a]).abs().partial_cmp(&(x[i] - x[b]).abs()).unwrap_or(std::cmp::Ordering::Equal));
                    idxs.truncate(k.min(idxs.len()));
                    idxs
                }).collect();
                (0..n).map(|i| {
                    let mean_nb = mean_s(&order[i].iter().map(|&j| kd[j]).collect::<Vec<_>>());
                    div(kd[i], mean_nb.max(1e-15))
                }).collect()
            }
        }
        51 => {
            let m = mean_s(&x);
            let sd = var_s(&x, 1).sqrt().max(1e-15);
            x.iter().map(|v| -0.5 * ((v - m) / sd).powi(2) - (sd * (2.0 * PI).sqrt()).ln()).collect()
        }
        52 | 53 | 54 | 55 => {
            let yy = y.unwrap_or(&x);
            let n2 = x.len().min(yy.len());
            let (sx, sy) = (x[..n2].to_vec(), yy[..n2].to_vec());
            let zx = zscore(&sx);
            let zy = zscore(&sy);
            let (mx, my) = (mean_s(&zx), mean_s(&zy));
            let mut cov = [[0.0f64; 2]; 2];
            for i in 0..n2 {
                let dx = zx[i] - mx;
                let dy = zy[i] - my;
                cov[0][0] += dx * dx;
                cov[0][1] += dx * dy;
                cov[1][0] += dx * dy;
                cov[1][1] += dy * dy;
            }
            for r in 0..2 { for c in 0..2 { cov[r][c] /= n2.max(1) as f64; } }
            let tr = cov[0][0] + cov[1][1];
            let det = cov[0][0] * cov[1][1] - cov[0][1] * cov[1][0];
            let disc = (tr * tr - 4.0 * det).max(0.0).sqrt();
            let lam1 = (tr + disc) / 2.0;
            let lam2 = (tr - disc) / 2.0;
            let (mut vx, mut vy) = (cov[0][1], lam1 - cov[0][0]);
            if vx.abs() + vy.abs() < 1e-12 { vx = 1.0; vy = 0.0; }
            let vn = (vx * vx + vy * vy).sqrt().max(1e-15);
            vx /= vn; vy /= vn;
            match kind {
                52 => {
                    let inv = if det > 1e-15 { 1.0 / det } else { 0.0 };
                    (0..n2).map(|i| {
                        let dx = zx[i] - mx;
                        let dy = zy[i] - my;
                        ((cov[1][1] * dx * dx - 2.0 * cov[0][1] * dx * dy + cov[0][0] * dy * dy) * inv).max(0.0).sqrt()
                    }).collect()
                }
                53 => (0..n2).map(|i| {
                    let dx = zx[i] - mx;
                    let dy = zy[i] - my;
                    let inv = if det > 1e-15 { 1.0 / det } else { 0.0 };
                    n2 as f64 * (cov[1][1] * dx * dx - 2.0 * cov[0][1] * dx * dy + cov[0][0] * dy * dy) * inv
                }).collect(),
                54 => (0..n2).map(|i| (zx[i] - mx) * vx + (zy[i] - my) * vy).collect(),
                _ => (0..n2).map(|i| {
                    let proj = (zx[i] - mx) * vx + (zy[i] - my) * vy;
                    let rx = zx[i] - mx - proj * vx;
                    let ry = zy[i] - my - proj * vy;
                    (rx * rx + ry * ry).sqrt()
                }).collect(),
            }
        }
        56 => {
            let yy = y.unwrap_or(&x);
            let n2 = x.len().min(yy.len());
            let zx = zscore(&x[..n2]);
            let zy = zscore(&yy[..n2]);
            (0..n2).map(|i| 0.7 * zx[i] - 0.3 * zy[i]).collect()
        }
        57..=62 => {
            let yy = y.unwrap_or(&x);
            let n2 = x.len().min(yy.len());
            let zx = zscore(&x[..n2]);
            let zy = zscore(&yy[..n2]);
            (0..n2).map(|i| match kind {
                57 => zx[i] * zx[i] + zy[i] * zy[i],
                58 => (-(zx[i] * zx[i] + zy[i] * zy[i]) / 2.0).exp(),
                59 => (1.0 + zx[i] * zy[i]).powi(2),
                60 => (0.5 * zx[i] * zy[i] + 1.0).tanh(),
                61 => (-(zx[i] - zy[i]).abs()).exp(),
                _ => div(zx[i], (zx[i] * zx[i] + zy[i] * zy[i]).sqrt().max(1e-15)),
            }).collect()
        }
        63 => {
            let fit = loess(&x, w);
            (0..n).map(|i| x[i] - fit[i]).collect()
        }
        64 => {
            // low-pass DFT residual (keep DC + first quarter bins)
            let (mut re, mut im) = (vec![0.0; n], vec![0.0; n]);
            for k in 0..n {
                for t in 0..n {
                    let ang = -2.0 * PI * (k as f64) * (t as f64) / n as f64;
                    re[k] += x[t] * ang.cos();
                    im[k] += x[t] * ang.sin();
                }
            }
            let keep = (n / 4).max(1);
            (0..n).map(|t| {
                let mut s = re[0] / n as f64;
                for k in 1..=keep {
                    let ang = 2.0 * PI * (k as f64) * (t as f64) / n as f64;
                    s += 2.0 * (re[k] * ang.cos() - im[k] * ang.sin()) / n as f64;
                }
                x[t] - s
            }).collect()
        }
        65 => {
            let m = mean_s(&x);
            (0..n).map(|i| if i == 0 { 0.0 } else { (x[i] - m) * (x[i - 1] - m) }).collect()
        }
        66 => {
            let yy = y.unwrap_or(&x);
            let n2 = x.len().min(yy.len());
            let (mx, my) = (mean_s(&x[..n2]), mean_s(&yy[..n2]));
            (0..n2).map(|i| if i < 2 { 0.0 } else { (x[i] - mx) * (yy[i - 2] - my) }).collect()
        }
        _ => {
            let yy = y.unwrap_or(&x);
            let n2 = x.len().min(yy.len());
            let zx = zscore(&x[..n2]);
            let zy = zscore(&yy[..n2]);
            let (mut w1, mut w2) = (0.5, 0.5);
            if kind == 67 {
                let ent = |v: &[f64]| -> f64 {
                    let s: f64 = v.iter().map(|x| x.abs()).sum::<f64>().max(1e-15);
                    let h: f64 = v.iter().filter(|x| **x != 0.0).map(|x| { let p = x.abs() / s; -p * p.ln() }).sum();
                    h.max(0.0)
                };
                let (h1, h2) = (ent(&x[..n2]) + 1e-9, ent(&yy[..n2]) + 1e-9);
                w1 = (1.0 - h1 / (h1 + h2 + (n2 as f64).ln() * 2.0)).max(0.01);
                w2 = 1.0 - w1;
            } else if kind == 68 {
                let (s1, s2) = (var_s(&x[..n2], 0).sqrt(), var_s(&yy[..n2], 0).sqrt());
                let mx = mean_s(&x[..n2]);
                let my = mean_s(&yy[..n2]);
                let mut cov = 0.0;
                for i in 0..n2 { cov += (x[i] - mx) * (yy[i] - my); }
                cov /= n2.max(1) as f64;
                let r = div(cov, (s1 * s2).max(1e-15)).clamp(-1.0, 1.0);
                let c1 = s1 * (1.0 + (1.0 - r));
                let c2 = s2 * (1.0 + (1.0 - r));
                let t = c1 + c2;
                w1 = div(c1, t);
                w2 = div(c2, t);
            } else if kind == 69 {
                let (cv1, cv2) = (div(var_s(&x[..n2], 1).sqrt(), mean_s(&x[..n2]).abs().max(1e-15)), div(var_s(&yy[..n2], 1).sqrt(), mean_s(&yy[..n2]).abs().max(1e-15)));
                let t = cv1 + cv2;
                w1 = div(cv1, t);
                w2 = div(cv2, t);
            }
            (0..n2).map(|i| w1 * zx[i] + w2 * zy[i]).collect()
        }
    };
    out(v)
}
fn norm_range(x: &[f64]) -> Vec<f64> {
    let lo = x.iter().cloned().fold(f64::INFINITY, f64::min);
    let hi = x.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    x.iter().map(|v| div(v - lo, hi - lo).max(0.0)).collect()
}

// ===========================================================================
// NN pack (30): activation transforms + ridge random-feature networks
// ===========================================================================

fn sigmoid_f(x: f64) -> f64 { 1.0 / (1.0 + (-x).exp()) }

pub fn nn4(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = col_at(s, p, "x_col", 0)?;
    let v: Vec<f64> = if kind < 26 {
        let alpha = num_p(p, "alpha", 1.0);
        let beta = num_p(p, "beta", 1.0);
        let lambda = num_p(p, "lambda", 0.5);
        let theta = num_p(p, "threshold", 1.0);
        let a = num_p(p, "a", 1.0);
        x.iter().map(|&v| match kind {
            0 => 1.0507 * if v > 0.0 { v } else { 1.6733 * (v.exp() - 1.0) },
            1 => v * (1.0 + v.exp()).ln().tanh(),
            2 => v * clampf(v + 3.0, 0.0, 6.0) / 6.0,
            3 => clampf(0.2 * v + 0.5, 0.0, 1.0),
            4 => (((v * v + 1.0).sqrt() - 1.0) / 2.0),
            5 => (-v * v).exp(),
            6 => 1.0 / clampf(v, -20.0, 20.0).cosh(),
            7 => { let b = beta.abs().max(1e-6); (1.0 + (b * clampf(v, -40.0, 40.0)).exp()).ln() / b },
            8 => div(v, (1.0 + alpha * v * v).sqrt()),
            9 => if v > 0.0 { v } else { alpha * v },
            10 => if v > theta { v } else { 0.0 },
            11 => v + ((a * v).sin().powi(2)) / a.abs().max(1e-6),
            12 => v.sin(),
            13 => v.atan(),
            14 => {
                if alpha.abs() < 1e-9 { v }
                else if alpha > 0.0 { ((alpha * v).exp() - 1.0) / alpha + alpha }
                else if 1.0 - alpha * v > 0.0 { -((1.0 - alpha * v).ln()) / alpha - alpha }
                else { f64::NAN }
            }
            15 => clampf(v, 0.0, 6.0),
            16 => -(1.0 + (-clampf(v, -40.0, 40.0)).exp()).ln(),
            17 => v - clampf(v, -20.0, 20.0).tanh(),
            18 => if v > lambda { v - lambda } else if v < -lambda { v + lambda } else { 0.0 },
            19 => clampf(v, -1.0, 1.0),
            20 => if v > 0.0 { v * sigmoid_f(v) } else { (v.exp() - 1.0) * sigmoid_f(v) },
            21 => v * sigmoid_f(beta * v),
            22 => 0.5 * v * (1.0 + mathx::erf(v / 2.0f64.sqrt())),
            23 => 1.7159 * (2.0 * v / 3.0).tanh(),
            24 => v * clampf(v.exp(), 0.0, 1e6).tanh(),
            _ => v.max(sigmoid_f(v)),
        }).collect()
    } else {
        let y = col_at(s, p, "y_col", 1)?;
        let n = x.len().min(y.len());
        let alpha = num_p(p, "alpha", 0.01).max(0.0);
            let basis = |t: f64| -> [f64; 3] {
            match kind {
                26 => [1.0, t, 1.0 - (-t.abs()).exp()],
                27 => [1.0, (0.5 * t).sin(), (0.5 * t).cos()],
                28 => [1.0, t, t * t],
                _ => [1.0, (-t * t / 2.0).exp(), t],
            }
        };
        let mut a = vec![vec![0.0; 3]; 3];
        let mut rhs = vec![0.0; 3];
        for i in 0..n {
            let b = basis(x[i]);
            for r in 0..3 {
                rhs[r] += b[r] * y[i];
                for c in 0..3 { a[r][c] += b[r] * b[c]; }
            }
        }
        for r in 0..3 { a[r][r] += alpha; }
        let coef = solve_linear(&mut a, &mut rhs).unwrap_or_else(|| vec![0.0; 3]);
        (0..n).map(|i| { let b = basis(x[i]); coef[0] * b[0] + coef[1] * b[1] + coef[2] * b[2] }).collect()
    };
    out(v)
}

// ===========================================================================
// CLASSIC pack (10): special functions and number theory
// ===========================================================================

fn digamma_f(mut x: f64) -> f64 {
    if x <= 0.0 { return f64::NAN; }
    let mut res = 0.0;
    while x < 6.0 { res -= 1.0 / x; x += 1.0; }
    let inv = 1.0 / x;
    res + x.ln() - 0.5 * inv - inv * inv * (1.0 / 12.0 - inv * inv * (1.0 / 120.0 - inv * inv / 252.0))
}
fn trigamma_f(mut x: f64) -> f64 {
    if x <= 0.0 { return f64::NAN; }
    let mut res = 0.0;
    while x < 6.0 { res += 1.0 / (x * x); x += 1.0; }
    let inv = 1.0 / x;
    res + inv + inv * inv / 2.0 + inv * inv * inv / 6.0 - inv.powi(5) / 30.0
}
fn gcd_u(mut a: u64, mut b: u64) -> u64 { while b != 0 { let t = a % b; a = b; b = t; } a }

pub fn cls4(s: &Samples, p: &Value, kind: u32) -> AppResult<AlgoOut> {
    let x = col_at(s, p, "x_col", 0)?;
    let y = col_at(s, p, "y_col", 1)?;
    let v: Vec<f64> = match kind {
        0 => x.iter().map(|&v| mathx::erf(v)).collect(),
        1 => x.iter().map(|&v| 1.0 - mathx::erf(v)).collect(),
        2 => x.iter().map(|&v| if v > 0.5 && v < 171.0 { mathx::gamma_fn(v) } else { f64::NAN }).collect(),
        3 => x.iter().map(|&v| if v > 0.0 { mathx::log_gamma(v) } else { f64::NAN }).collect(),
        4 => x.iter().map(|&v| digamma_f(v)).collect(),
        5 => x.iter().map(|&v| trigamma_f(v)).collect(),
        6 => x.iter().map(|&v| mathx::norm_ppf(v.clamp(0.001, 0.999))).collect(),
        7 => {
            let n = x.len().min(y.len());
            (0..n).map(|i| {
                let nn = x[i].round().clamp(0.0, 60.0) as u64;
                let kk = y[i].round().clamp(0.0, nn as f64) as u64;
                let mut r = 1.0f64;
                for j in 0..kk.min(nn - kk) { r = r * (nn - j) as f64 / (j + 1) as f64; }
                r.round()
            }).collect()
        }
        8 => x.iter().map(|&v| {
            let m = v.round().clamp(0.0, 100000.0) as u64;
            if m == 0 { return 0.0; }
            let mut cnt = 0u64;
            for j in 1..=m { if gcd_u(j, m) == 1 { cnt += 1; } }
            cnt as f64
        }).collect(),
        _ => {
            let mx = x.iter().map(|v| v.round().clamp(0.0, 200000.0) as usize).max().unwrap_or(0);
            let mut sieve = vec![true; mx + 1];
            if mx >= 0 { sieve[0] = false; }
            if mx >= 1 { sieve[1] = false; }
            let mut i = 2;
            while i * i <= mx {
                if sieve[i] {
                    let mut j = i * i;
                    while j <= mx { sieve[j] = false; j += i; }
                }
                i += 1;
            }
            let mut pref = vec![0usize; mx + 1];
            let mut acc = 0usize;
            for i in 0..=mx { if sieve[i] { acc += 1; } pref[i] = acc; }
            x.iter().map(|&v| { let m = v.round().clamp(0.0, 200000.0) as usize; pref[m] as f64 }).collect()
        }
    };
    out(v)
}

include!("algo_ext4_dispatch.rs");

/// Run one of the 300 V3.5 algorithms (unknown names return an error).
pub fn run(name: &str, p: &Value, s: &Samples) -> AppResult<AlgoOut> {
    dispatch(name, p, s)
}
