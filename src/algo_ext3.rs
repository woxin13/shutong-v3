//! V3.3 classic algorithm pack: 300 additional built-in algorithms
//! (signal 60, stats 60, finance 45, optimisation 25, ML 70, neural 30, evaluation/numerics 10).
//! Dispatch arms live in `algo_ext3_dispatch.rs` (generated with the metadata table).

use crate::algo::{
    arr_str, build_cart, int_p, num_p, pick, predict_cart, predict_linear, resolve_xy, ridge_fit, sigmoid, solve_linear,
    standardize, std_y, str_p, subset_idx, y_stats, AlgoOut, Samples, TreeNode,
};
use crate::algo_ext2::{ifft, jacobi_eigen, logistic_fit, logistic_scores, spectrum, wls_fit};
use crate::error::{AppError, AppResult};
use crate::mathx;
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use serde_json::Value;
use std::f64::consts::PI;

const EPS: f64 = 1e-12;

fn out(v: Vec<f64>) -> AppResult<AlgoOut> {
    Ok(AlgoOut { values: v, notes: Vec::new() })
}

fn mp1(s: &Samples, p: &Value, key: &str, idx: usize, f: impl Fn(f64) -> f64) -> AppResult<AlgoOut> {
    let x = pick(s, p, key, idx)?;
    out(x.into_iter().map(f).collect())
}

fn mp2(s: &Samples, p: &Value, k1: &str, k2: &str, f: impl Fn(f64, f64) -> f64) -> AppResult<AlgoOut> {
    let a = pick(s, p, k1, 0)?;
    let b = pick(s, p, k2, 1)?;
    let n = a.len().min(b.len());
    out((0..n).map(|i| f(a[i], b[i])).collect())
}

fn mp3(s: &Samples, p: &Value, k1: &str, k2: &str, k3: &str, f: impl Fn(f64, f64, f64) -> f64) -> AppResult<AlgoOut> {
    let a = pick(s, p, k1, 0)?;
    let b = pick(s, p, k2, 1)?;
    let c = pick(s, p, k3, 2)?;
    let n = a.len().min(b.len()).min(c.len());
    out((0..n).map(|i| f(a[i], b[i], c[i])).collect())
}

fn mp4(s: &Samples, p: &Value, k1: &str, k2: &str, k3: &str, k4: &str, f: impl Fn(f64, f64, f64, f64) -> f64) -> AppResult<AlgoOut> {
    let a = pick(s, p, k1, 0)?;
    let b = pick(s, p, k2, 1)?;
    let c = pick(s, p, k3, 2)?;
    let d = pick(s, p, k4, 3)?;
    let n = a.len().min(b.len()).min(c.len()).min(d.len());
    out((0..n).map(|i| f(a[i], b[i], c[i], d[i])).collect())
}

/// Rolling window transform (window adapts at the start of the sequence).
fn roll(s: &Samples, p: &Value, key: &str, idx: usize, def_w: i64, f: impl Fn(&[f64]) -> f64) -> AppResult<AlgoOut> {
    let x = pick(s, p, key, idx)?;
    let n = x.len();
    let w = (int_p(p, "window", def_w).max(2) as usize).min(n.max(2));
    out((0..n)
        .map(|i| {
            let lo = (i + 1).saturating_sub(w);
            f(&x[lo..=i])
        })
        .collect())
}

fn seq_map(s: &Samples, p: &Value, key: &str, idx: usize, f: impl Fn(usize, &[f64]) -> f64) -> AppResult<AlgoOut> {
    let x = pick(s, p, key, idx)?;
    out((0..x.len()).map(|i| f(i, &x)).collect())
}

fn sorted_v(seg: &[f64]) -> Vec<f64> {
    let mut v = seg.to_vec();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    v
}

fn med_v(seg: &[f64]) -> f64 {
    if seg.is_empty() {
        return f64::NAN;
    }
    let s = sorted_v(seg);
    mathx::quantile_sorted(&s, 50.0)
}

fn corr2(a: &[f64], b: &[f64]) -> f64 {
    let n = a.len().min(b.len());
    if n < 2 {
        return 0.0;
    }
    let (ma, mb) = (mathx::mean(&a[..n]), mathx::mean(&b[..n]));
    let mut sxy = 0.0;
    let mut sxx = 0.0;
    let mut syy = 0.0;
    for i in 0..n {
        let da = a[i] - ma;
        let db = b[i] - mb;
        sxy += da * db;
        sxx += da * da;
        syy += db * db;
    }
    if sxx > EPS && syy > EPS {
        sxy / (sxx * syy).sqrt()
    } else {
        0.0
    }
}

fn finite_slice(v: &[f64]) -> Vec<f64> {
    v.iter().copied().filter(|x| x.is_finite()).collect()
}

// ===========================================================================
// SIGNAL & TRANSFORMS (+60)
// ===========================================================================

fn sig_ifft(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let (mut re, mut im, _n) = spectrum(&x);
    ifft(&mut re, &mut im);
    re.truncate(x.len());
    out(re)
}

fn sig_cepstrum(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let (re, im, _n) = spectrum(&x);
    let mut lr: Vec<f64> = re.iter().zip(im.iter()).map(|(a, b)| (a * a + b * b).sqrt().max(1e-12).ln()).collect();
    let mut li = vec![0.0; lr.len()];
    ifft(&mut lr, &mut li);
    lr.truncate(x.len());
    out(lr)
}

fn sig_fft_band(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let lo = num_p(p, "lo", 0.1).clamp(0.0, 0.5);
    let hi = num_p(p, "hi", 0.5).clamp(0.0, 0.5);
    let (lo, hi) = if lo <= hi { (lo, hi) } else { (hi, lo) };
    let (mut re, mut im, n) = spectrum(&x);
    let half = n / 2;
    let klo = (lo * half as f64).floor() as usize;
    let khi = (hi * half as f64).ceil().min(half as f64) as usize;
    for k in 0..n {
        let d = k.min(n - k);
        if d < klo || d > khi {
            re[k] = 0.0;
            im[k] = 0.0;
        }
    }
    ifft(&mut re, &mut im);
    re.truncate(x.len());
    out(re)
}

fn sig_ar1_psd(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let n = x.len();
    if n < 3 {
        return out(vec![0.0; n]);
    }
    let m = mathx::mean(&x);
    let mut den = 0.0;
    let mut num = 0.0;
    for i in 1..n {
        den += (x[i] - m) * (x[i] - m);
        num += (x[i] - m) * (x[i - 1] - m);
    }
    let r1 = if den > EPS { (num / den).clamp(-0.995, 0.995) } else { 0.0 };
    let v = mathx::variance(&x, 1);
    let s2 = (v * (1.0 - r1 * r1)).max(1e-12);
    out((0..n)
        .map(|k| {
            let f = k as f64 / (2.0 * n as f64);
            s2 / (1.0 + r1 * r1 - 2.0 * r1 * (2.0 * PI * f).cos())
        })
        .collect())
}

fn frame_mag(seg: &[f64]) -> Vec<f64> {
    let (re, im, n) = spectrum(seg);
    let half = ((seg.len() + 1) / 2).max(1).min(n);
    (0..half).map(|k| (re[k] * re[k] + im[k] * im[k]).sqrt()).collect()
}

fn frame_vals(x: &[f64], w: usize, step_div: usize, f: &dyn Fn(&[f64]) -> f64) -> Vec<f64> {
    let n = x.len();
    let mut o = vec![f64::NAN; n];
    if n == 0 {
        return o;
    }
    let w = w.max(2);
    let step = (w / step_div.max(1)).max(1);
    let mut start = 0usize;
    while start < n {
        let end = (start + w).min(n);
        let v = f(&x[start..end]);
        for slot in o.iter_mut().take(end).skip(start) {
            *slot = v;
        }
        if end == n {
            break;
        }
        start += step;
    }
    o
}

fn sig_frame(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let w = int_p(p, "window", 64).clamp(8, 8192) as usize;
    let v = frame_vals(&x, w, 2, &|seg| {
        let m = frame_mag(seg);
        match kind {
            0 => {
                let sum: f64 = m.iter().sum();
                if sum <= EPS {
                    0.0
                } else {
                    m.iter().enumerate().map(|(k, a)| k as f64 * a).sum::<f64>() / sum
                }
            }
            1 => {
                let e: Vec<f64> = m.iter().map(|a| a * a).collect();
                let total: f64 = e.iter().sum();
                if total <= EPS {
                    return 0.0;
                }
                let mut acc = 0.0;
                for (k, a) in e.iter().enumerate() {
                    acc += a;
                    if acc >= 0.85 * total {
                        return k as f64 / e.len().max(1) as f64;
                    }
                }
                1.0
            }
            2 => {
                let (mut lg, mut ar) = (0.0, 0.0);
                for a in &m {
                    let pwr = a * a + 1e-18;
                    lg += pwr.ln();
                    ar += pwr;
                }
                let gm = (lg / m.len().max(1) as f64).exp();
                gm / (ar / m.len().max(1) as f64 + EPS)
            }
            3 => {
                let mut c = 0usize;
                for i in 1..seg.len() {
                    if (seg[i - 1] >= 0.0) != (seg[i] >= 0.0) {
                        c += 1;
                    }
                }
                c as f64 / (seg.len().saturating_sub(1)).max(1) as f64
            }
            4 => seg.iter().map(|a| a * a).sum::<f64>() / seg.len().max(1) as f64,
            _ => seg.iter().map(|a| a.abs()).sum::<f64>() / seg.len().max(1) as f64,
        }
    });
    out(v)
}

fn sig_flux(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let w = int_p(p, "window", 64).clamp(8, 8192) as usize;
    let n = x.len();
    let mut o = vec![0.0; n];
    let step = (w / 2).max(1);
    let mut prev: Option<Vec<f64>> = None;
    let mut start = 0usize;
    while start < n {
        let end = (start + w).min(n);
        let m = frame_mag(&x[start..end]);
        let v = match &prev {
            None => 0.0,
            Some(pm) => m
                .iter()
                .enumerate()
                .map(|(k, a)| (a - pm.get(k).copied().unwrap_or(0.0)).max(0.0))
                .sum(),
        };
        for slot in o.iter_mut().take(end).skip(start) {
            *slot = v;
        }
        prev = Some(m);
        if end == n {
            break;
        }
        start += step;
    }
    out(o)
}

fn analytic(x: &[f64]) -> (Vec<f64>, Vec<f64>) {
    let (mut re, mut im, n) = spectrum(x);
    let half = n / 2;
    for k in 1..n {
        if (n % 2 == 0 && k == half) || k == 0 {
            continue;
        }
        if k < half || (n % 2 == 1 && k == half) {
            re[k] *= 2.0;
            im[k] *= 2.0;
        } else {
            re[k] = 0.0;
            im[k] = 0.0;
        }
    }
    ifft(&mut re, &mut im);
    (re, im)
}

fn sig_hilbert(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let (re, im) = analytic(&x);
    let n = x.len();
    let v: Vec<f64> = match kind {
        0 => (0..n).map(|i| (re[i] * re[i] + im[i] * im[i]).sqrt()).collect(),
        1 => im[..n].to_vec(),
        2 => {
            let mut ph = vec![0.0; n];
            for i in 0..n {
                ph[i] = im[i].atan2(re[i]);
            }
            let mut o = vec![0.0; n];
            for i in 1..n {
                let mut d = ph[i] - ph[i - 1];
                while d > PI {
                    d -= 2.0 * PI;
                }
                while d < -PI {
                    d += 2.0 * PI;
                }
                o[i] = d / (2.0 * PI);
            }
            o
        }
        _ => {
            let env: Vec<f64> = (0..n).map(|i| (re[i] * re[i] + im[i] * im[i]).sqrt()).collect();
            let mut o = vec![0.0; n];
            for i in 1..n {
                o[i] = env[i] - env[i - 1];
            }
            o
        }
    };
    out(v)
}

fn sig_emd(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let n = x.len();
    if n < 8 {
        return out(x);
    }
    let mut h = x.clone();
    for _ in 0..4 {
        let mut maxima: Vec<(usize, f64)> = Vec::new();
        let mut minima: Vec<(usize, f64)> = Vec::new();
        for i in 1..n - 1 {
            if h[i] >= h[i - 1] && h[i] >= h[i + 1] && (h[i] > h[i - 1] || h[i] > h[i + 1]) {
                maxima.push((i, h[i]));
            }
            if h[i] <= h[i - 1] && h[i] <= h[i + 1] && (h[i] < h[i - 1] || h[i] < h[i + 1]) {
                minima.push((i, h[i]));
            }
        }
        if maxima.is_empty() || minima.is_empty() {
            break;
        }
        let env = |pts: &[(usize, f64)]| -> Vec<f64> {
            let mut e = vec![pts[0].1; n];
            let mut pi = 0usize;
            for i in 0..n {
                while pi + 1 < pts.len() && pts[pi + 1].0 < i {
                    pi += 1;
                }
                if i <= pts[0].0 {
                    e[i] = pts[0].1;
                } else if i >= pts[pts.len() - 1].0 {
                    e[i] = pts[pts.len() - 1].1;
                } else {
                    let (i0, v0) = pts[pi];
                    let (i1, v1) = pts[pi + 1];
                    let t = (i - i0) as f64 / (i1 - i0).max(1) as f64;
                    e[i] = v0 + t * (v1 - v0);
                }
            }
            e
        };
        let up = env(&maxima);
        let lo = env(&minima);
        for i in 0..n {
            h[i] -= 0.5 * (up[i] + lo[i]);
        }
    }
    out(h)
}

fn sig_gauss_smooth(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    roll(s, p, "x_col", 0, 11, |seg| {
        let w = seg.len() as f64;
        let sig = (w / 4.0).max(0.5);
        let mut num = 0.0;
        let mut den = 0.0;
        for (i, v) in seg.iter().enumerate() {
            let d = i as f64 - (seg.len() - 1) as f64;
            let wt = (-(d * d) / (2.0 * sig * sig)).exp();
            num += wt * v;
            den += wt;
        }
        if den > 0.0 {
            num / den
        } else {
            seg[seg.len() - 1]
        }
    })
}

fn sig_wiener(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let ratio = num_p(p, "noise_ratio", 0.05).clamp(0.0, 1.0);
    let (mut re, mut im, n) = spectrum(&x);
    let used = x.len().min(n).max(1);
    let mean_pow: f64 = (0..used).map(|k| re[k] * re[k] + im[k] * im[k]).sum::<f64>() / used as f64;
    let floor = mean_pow * ratio;
    for k in 0..n {
        let s_pow = re[k] * re[k] + im[k] * im[k];
        let g = if s_pow > floor && s_pow > EPS { (s_pow - floor) / s_pow } else { 0.0 };
        re[k] *= g;
        im[k] *= g;
    }
    ifft(&mut re, &mut im);
    re.truncate(x.len());
    out(re)
}

fn sig_specsub(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let ratio = num_p(p, "noise_ratio", 0.5).clamp(0.0, 5.0);
    let (mut re, mut im, n) = spectrum(&x);
    let used = x.len().min(n).max(1);
    let mags: Vec<f64> = (0..used).map(|k| (re[k] * re[k] + im[k] * im[k]).sqrt()).collect();
    let noise = mathx::mean(&mags) * ratio;
    for k in 0..n {
        let m = (re[k] * re[k] + im[k] * im[k]).sqrt();
        if m <= EPS {
            continue;
        }
        let nm = (m - noise).max(0.02 * m);
        let g = nm / m;
        re[k] *= g;
        im[k] *= g;
    }
    ifft(&mut re, &mut im);
    re.truncate(x.len());
    out(re)
}

fn biquad_apply(x: &[f64], b0: f64, b1: f64, b2: f64, a1: f64, a2: f64) -> Vec<f64> {
    let mut o = Vec::with_capacity(x.len());
    let (mut x1, mut x2, mut y1, mut y2) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for &v in x {
        let y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        o.push(y);
        x2 = x1;
        x1 = v;
        y2 = y1;
        y1 = y;
    }
    o
}

fn sig_biquad(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let f0 = num_p(p, "freq", 0.1).clamp(1e-4, 0.49);
    let q = num_p(p, "q", if kind == 3 { 5.0 } else { 0.7071 }).max(0.05);
    let w0 = 2.0 * PI * f0;
    let (cw, sw) = (w0.cos(), w0.sin());
    let alpha = sw / (2.0 * q);
    let (b0, b1, b2, a0, a1, a2) = match kind {
        0 => ((1.0 - cw) / 2.0, 1.0 - cw, (1.0 - cw) / 2.0, 1.0 + alpha, -2.0 * cw, 1.0 - alpha),
        1 => ((1.0 + cw) / 2.0, -(1.0 + cw), (1.0 + cw) / 2.0, 1.0 + alpha, -2.0 * cw, 1.0 - alpha),
        2 => (alpha, 0.0, -alpha, 1.0 + alpha, -2.0 * cw, 1.0 - alpha),
        3 => (1.0, -2.0 * cw, 1.0, 1.0 + alpha, -2.0 * cw, 1.0 - alpha),
        _ => (1.0 - alpha, -2.0 * cw, 1.0 + alpha, 1.0 + alpha, -2.0 * cw, 1.0 - alpha),
    };
    out(biquad_apply(&x, b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0))
}

fn sig_rc(s: &Samples, p: &Value, high: bool) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let alpha = num_p(p, "alpha", 0.2).clamp(1e-4, 1.0);
    let mut o = Vec::with_capacity(x.len());
    let mut y = if high { 0.0 } else { x.first().copied().unwrap_or(0.0) };
    let mut prev_x = x.first().copied().unwrap_or(0.0);
    for (i, &v) in x.iter().enumerate() {
        if high {
            y = alpha * (y + v - prev_x);
        } else if i > 0 || x.is_empty() {
            y += alpha * (v - y);
        } else {
            y = v;
        }
        prev_x = v;
        o.push(y);
    }
    out(o)
}

fn sig_kalman(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let q = num_p(p, "q", 0.01).max(0.0);
    let r = num_p(p, "r", 0.1).max(1e-6);
    if x.is_empty() {
        return out(Vec::new());
    }
    let mut est = x[0];
    let mut cov = 1.0f64;
    let mut o = Vec::with_capacity(x.len());
    for &z in &x {
        cov += q;
        let k = cov / (cov + r);
        est += k * (z - est);
        cov *= 1.0 - k;
        o.push(est);
    }
    out(o)
}

fn sig_exp_smooth(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let alpha = num_p(p, "smooth", 0.3).clamp(1e-3, 1.0);
    let beta = num_p(p, "trend_smooth", 0.1).clamp(0.0, 1.0);
    let phi = num_p(p, "damping", 0.9).clamp(0.0, 1.0);
    let n = x.len();
    if n == 0 {
        return out(Vec::new());
    }
    let mut o = Vec::with_capacity(n);
    match kind {
        0 => {
            // Brown's double exponential smoothing: fitted = 2 S1 - S2
            let mut s1 = x[0];
            let mut s2 = x[0];
            for &v in &x {
                o.push(2.0 * s1 - s2);
                let n1 = alpha * v + (1.0 - alpha) * s1;
                let n2 = alpha * n1 + (1.0 - alpha) * s2;
                s1 = n1;
                s2 = n2;
            }
        }
        1 => {
            // Holt linear trend: one-step fitted = level + trend
            let mut level = x[0];
            let mut trend = x.get(1).copied().unwrap_or(x[0]) - x[0];
            for (i, &v) in x.iter().enumerate() {
                let f = if i == 0 { x[0] } else { level + trend };
                o.push(f);
                let nl = alpha * v + (1.0 - alpha) * (level + trend);
                trend = beta * (nl - level) + (1.0 - beta) * trend;
                level = nl;
            }
        }
        _ => {
            // Damped trend: one-step fitted = level + phi * trend
            let mut level = x[0];
            let mut trend = x.get(1).copied().unwrap_or(x[0]) - x[0];
            for (i, &v) in x.iter().enumerate() {
                let f = if i == 0 { x[0] } else { level + phi * trend };
                o.push(f);
                let nl = alpha * v + (1.0 - alpha) * (level + phi * trend);
                trend = beta * (nl - level) + (1.0 - beta) * phi * trend;
                level = nl;
            }
        }
    }
    out(o)
}

fn sig_rolling_stat(s: &Samples, p: &Value, kind: u8, def_w: i64) -> AppResult<AlgoOut> {
    roll(s, p, "x_col", 0, def_w, move |seg| {
        let n = seg.len();
        let last = seg[n - 1];
        match kind {
            0 => {
                // rolling IQR
                let s = sorted_v(seg);
                mathx::quantile_sorted(&s, 75.0) - mathx::quantile_sorted(&s, 25.0)
            }
            1 => {
                // rolling MAD
                let m = med_v(seg);
                let dev: Vec<f64> = seg.iter().map(|v| (v - m).abs()).collect();
                med_v(&dev)
            }
            2 => {
                // rolling geometric mean (adaptive positives)
                let pos: Vec<f64> = seg.iter().copied().filter(|v| *v > 0.0).collect();
                if pos.is_empty() {
                    f64::NAN
                } else {
                    (pos.iter().map(|v| v.ln()).sum::<f64>() / pos.len() as f64).exp()
                }
            }
            3 => {
                // rolling harmonic mean
                if seg.iter().any(|v| *v <= 0.0) {
                    f64::NAN
                } else {
                    n as f64 / seg.iter().map(|v| 1.0 / v).sum::<f64>()
                }
            }
            4 => mathx::variance(seg, 1),
            5 => {
                let m = mathx::mean(seg);
                if m.abs() > EPS {
                    mathx::std_dev(seg, 1) / m.abs()
                } else {
                    0.0
                }
            }
            6 => {
                let m = mathx::mean(seg);
                seg.iter().map(|v| (v - m).abs()).sum::<f64>() / n as f64
            }
            7 => {
                // rolling downside deviation around target
                let t = 0.0;
                (seg.iter().map(|v| ((v - t).min(0.0)).powi(2)).sum::<f64>() / n as f64).sqrt()
            }
            8 => {
                let t = 0.0;
                (seg.iter().map(|v| ((v - t).max(0.0)).powi(2)).sum::<f64>() / n as f64).sqrt()
            }
            9 => {
                // rolling lag-1 autocorrelation of the segment
                if n < 4 {
                    0.0
                } else {
                    corr2(&seg[..n - 1], &seg[1..])
                }
            }
            10 => {
                // rolling Hurst exponent via rescaled range
                if n < 8 {
                    0.5
                } else {
                    let m = mathx::mean(seg);
                    let mut cum = 0.0;
                    let (mut lo, mut hi) = (0.0f64, 0.0f64);
                    for v in seg {
                        cum += v - m;
                        lo = lo.min(cum);
                        hi = hi.max(cum);
                    }
                    let r = hi - lo;
                    let s = mathx::std_dev(seg, 1);
                    if r > EPS && s > EPS {
                        (r / s).ln() / (n as f64).ln()
                    } else {
                        0.5
                    }
                }
            }
            11 => {
                // rolling OLS intercept on t = 0..n-1
                let (_, ic, _) = linfit_idx(seg);
                ic
            }
            12 => linfit_idx(seg).2,
            13 => {
                // rolling max drawdown (fraction of peak, positive magnitude)
                let mut peak = seg[0];
                let mut mdd = 0.0f64;
                for &v in seg.iter() {
                    peak = peak.max(v);
                    if peak > EPS {
                        mdd = mdd.max((peak - v) / peak.abs().max(EPS));
                    }
                }
                mdd
            }
            14 => {
                let s = mathx::std_dev(seg, 1);
                if s > EPS {
                    mathx::mean(seg) / s
                } else {
                    0.0
                }
            }
            15 => {
                // rolling Theil-Sen slope
                let mut slopes = Vec::new();
                for i in 0..n {
                    for j in i + 1..n {
                        slopes.push((seg[j] - seg[i]) / (j - i) as f64);
                    }
                }
                if slopes.is_empty() {
                    0.0
                } else {
                    med_v(&slopes)
                }
            }
            16 => {
                // sign change rate of first differences
                let mut flips = 0usize;
                let mut tot = 0usize;
                let mut prev = 0.0f64;
                for i in 1..n {
                    let d = seg[i] - seg[i - 1];
                    if d.abs() > EPS {
                        let sg = d.signum();
                        if prev != 0.0 {
                            tot += 1;
                            if sg != prev {
                                flips += 1;
                            }
                        }
                        prev = sg;
                    }
                }
                if tot > 0 {
                    flips as f64 / tot as f64
                } else {
                    0.0
                }
            }
            17 => {
                // rolling AR(1) coefficient
                if n < 4 {
                    0.0
                } else {
                    let x = &seg[..n - 1];
                    let y = &seg[1..];
                    let mx = mathx::mean(x);
                    let my = mathx::mean(y);
                    let mut sxy = 0.0;
                    let mut sxx = 0.0;
                    for i in 0..x.len() {
                        sxy += (x[i] - mx) * (y[i] - my);
                        sxx += (x[i] - mx) * (x[i] - mx);
                    }
                    if sxx > EPS {
                        sxy / sxx
                    } else {
                        0.0
                    }
                }
            }
            18 => {
                if n < 2 {
                    0.0
                } else {
                    (1..n).map(|i| (seg[i] - seg[i - 1]).abs()).sum::<f64>() / (n - 1) as f64
                }
            }
            19 => {
                // range of cumulative demeaned sum
                let m = mathx::mean(seg);
                let mut cum = 0.0;
                let (mut lo, mut hi) = (0.0f64, 0.0f64);
                for v in seg {
                    cum += v - m;
                    lo = lo.min(cum);
                    hi = hi.max(cum);
                }
                hi - lo
            }
            20 => {
                // rolling sample entropy (m = 2, r = 0.2 sd)
                sample_entropy(seg, 2, 0.2 * mathx::std_dev(seg, 1).max(EPS))
            }
            21 => perm_entropy(seg, 3),
            _ => {
                // PAPR in dB
                let pwr = seg.iter().map(|v| v * v).sum::<f64>() / n as f64;
                let pk = seg.iter().map(|v| v * v).fold(0.0f64, f64::max);
                let _ = last;
                if pwr > EPS {
                    10.0 * (pk / pwr).max(EPS).log10()
                } else {
                    0.0
                }
            }
        }
    })
}

/// OLS fit of seg[t] on t using scaled t in [-1, 1] -> (slope, intercept, r2).
fn linfit_idx(seg: &[f64]) -> (f64, f64, f64) {
    let n = seg.len();
    if n < 2 {
        return (0.0, seg.first().copied().unwrap_or(0.0), 0.0);
    }
    let mt = (n as f64 - 1.0) / 2.0;
    let my = mathx::mean(seg);
    let mut stt = 0.0;
    let mut sty = 0.0;
    for (i, v) in seg.iter().enumerate() {
        let dt = i as f64 - mt;
        stt += dt * dt;
        sty += dt * (v - my);
    }
    let slope = if stt > EPS { sty / stt } else { 0.0 };
    let intercept = my - slope * mt;
    let mut sse = 0.0;
    let mut sst = 0.0;
    for (i, v) in seg.iter().enumerate() {
        let fit = intercept + slope * i as f64;
        sse += (v - fit) * (v - fit);
        sst += (v - my) * (v - my);
    }
    let r2 = if sst > EPS { (1.0 - sse / sst).clamp(0.0, 1.0) } else { 0.0 };
    (slope, intercept, r2)
}

fn sample_entropy(seg: &[f64], m: usize, r: f64) -> f64 {
    let n = seg.len();
    if n <= m + 2 || r <= EPS {
        return 0.0;
    }
    let r = r.max(EPS);
    let count = |len: usize| -> f64 {
        let mut c = 0usize;
        for i in 0..=n - len {
            for j in i + 1..=n - len {
                let mut ok = true;
                for k in 0..len {
                    if (seg[i + k] - seg[j + k]).abs() > r {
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
    let a = count(m + 1);
    let b = count(m);
    if a <= 0.0 || b <= 0.0 {
        0.0
    } else {
        (b / a).ln().max(0.0)
    }
}

fn perm_entropy(seg: &[f64], m: usize) -> f64 {
    let n = seg.len();
    if n <= m {
        return 0.0;
    }
    let mut counts = [0usize; 6];
    let mut total = 0usize;
    for i in 0..=n - m {
        let mut idx = [0usize, 1, 2];
        for a in 0..m {
            for b in a + 1..m {
                if seg[i + idx[b]] < seg[i + idx[a]] {
                    idx.swap(a, b);
                }
            }
        }
        let code = idx[0] * 4 + idx[1] * 2 + idx[2];
        if code < 6 {
            counts[code] += 1;
            total += 1;
        }
    }
    if total == 0 {
        return 0.0;
    }
    let mut h = 0.0;
    for c in counts.iter() {
        if *c > 0 {
            let p = *c as f64 / total as f64;
            h -= p * p.ln();
        }
    }
    h / (6.0f64).ln()
}

fn sig_detrend(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let w = int_p(p, "window", 20).max(3) as usize;
    let n = x.len();
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let lo = (i + 1).saturating_sub(w);
        let seg = &x[lo..=i];
        let v = match kind {
            0 => x[i] - mathx::mean(seg),
            1 => x[i] - med_v(seg),
            2 => linfit_idx(seg).1, // intercept at seg start (not aligned) -> use fitted at end below
            _ => 0.0,
        };
        let val = match kind {
            2 => {
                let (sl, ic, _) = linfit_idx(seg);
                let fit_end = ic + sl * (seg.len() - 1) as f64;
                x[i] - fit_end
            }
            3 => {
                let (sl, ic, _) = linfit_idx(seg);
                let fit_end = ic + sl * (seg.len() - 1) as f64;
                let sd = mathx::std_dev(seg, 1);
                if sd > EPS {
                    (x[i] - fit_end) / sd
                } else {
                    0.0
                }
            }
            _ => v,
        };
        o.push(val);
    }
    out(o)
}
// ===========================================================================
// STATISTICAL TRANSFORMS (+60): 39 pointwise/global, 9 sequence, 12 rolling
// ===========================================================================

fn rank_avg_ext(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    let mut idx: Vec<usize> = (0..n).collect();
    idx.sort_by(|&a, &b| x[a].partial_cmp(&x[b]).unwrap_or(std::cmp::Ordering::Equal));
    let mut r = vec![0.0; n];
    let mut i = 0usize;
    while i < n {
        let mut j = i;
        while j + 1 < n && (x[idx[j + 1]] - x[idx[i]]).abs() <= 1e-12 {
            j += 1;
        }
        let avg = ((i + 1) + (j + 1)) as f64 / 2.0;
        for k in i..=j {
            r[idx[k]] = avg;
        }
        i = j + 1;
    }
    r
}

fn stat_point(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let n = x.len();
    if n == 0 {
        return out(Vec::new());
    }
    let fin = finite_slice(&x);
    let mean = mathx::mean(&fin);
    let sd1 = mathx::std_dev(&fin, 1).max(EPS);
    let sd0 = mathx::std_dev(&fin, 0).max(EPS);
    let sorted = sorted_v(&fin);
    let med = mathx::quantile_sorted(&sorted, 50.0);
    let q1 = mathx::quantile_sorted(&sorted, 25.0);
    let q3 = mathx::quantile_sorted(&sorted, 75.0);
    let dev: Vec<f64> = fin.iter().map(|v| (v - med).abs()).collect();
    let mad = med_v(&dev);
    let minv = sorted[0];
    let maxv = sorted[sorted.len() - 1];
    let maxabs = fin.iter().map(|v| v.abs()).fold(0.0f64, f64::max);
    let l2 = fin.iter().map(|v| v * v).sum::<f64>().sqrt();
    let ranks = rank_avg_ext(&fin);
    let lnpos: Vec<f64> = fin.iter().filter(|a| **a > 0.0).map(|a| a.ln()).collect();
    let lnz_mean = mathx::mean(&lnpos);
    let lnz_sd = mathx::std_dev(&lnpos, 1).max(EPS);
    let bins = int_p(p, "bins", 10).clamp(2, 200) as f64;
    let lambda = num_p(p, "lambda", 0.0);
    let mut o = Vec::with_capacity(n);
    for &v in &x {
        let val = match kind {
            0 => v * v,
            1 => v * v * v,
            2 => {
                if v >= 0.0 {
                    v.sqrt()
                } else {
                    f64::NAN
                }
            }
            3 => v.cbrt(),
            4 => {
                if v.abs() > EPS {
                    1.0 / v
                } else {
                    f64::NAN
                }
            }
            5 => sigmoid(v),
            6 => v.tanh(),
            7 => {
                if v > 30.0 {
                    v
                } else {
                    1.0 + v.exp()
                }
                .ln()
            }
            8 => v.max(0.0),
            9 => v.abs(),
            10 => {
                if v > 0.0 {
                    1.0
                } else if v < 0.0 {
                    -1.0
                } else {
                    0.0
                }
            }
            11 => v.min(700.0).exp(),
            12 => v.asinh(),
            13 => v.clamp(-700.0, 700.0).sinh(),
            14 => {
                if 1.0 + v > 0.0 {
                    (1.0 + v).ln()
                } else {
                    f64::NAN
                }
            }
            15 => {
                let d = if maxabs > 0.0 { maxabs.log10().ceil() } else { 0.0 };
                v / 10f64.powf(d)
            }
            16 => {
                if l2 > EPS {
                    v / l2
                } else {
                    0.0
                }
            }
            17 => {
                if mad > EPS {
                    (v - med) / (1.4826 * mad)
                } else {
                    0.0
                }
            }
            18 => v - mean,
            19 => v - med,
            20 => {
                if maxabs > EPS {
                    v / maxabs
                } else {
                    0.0
                }
            }
            21 => {
                if q3 - q1 > EPS {
                    (v - q1) / (q3 - q1)
                } else {
                    0.0
                }
            }
            22 => (v - mean) / sd0,
            23 => 50.0 + 10.0 * (v - mean) / sd1,
            24 => ((v - mean) / sd1).abs(),
            25 => {
                if v > 0.0 {
                    (v.ln() - lnz_mean) / lnz_sd
                } else {
                    f64::NAN
                }
            }
            26 => {
                let less = fin.iter().filter(|a| **a < v - 1e-12).count() as f64;
                let eq = fin.iter().filter(|a| (**a - v).abs() <= 1e-12).count() as f64;
                (less + 0.5 * eq) / n as f64
            }
            27 => fin.iter().filter(|a| **a > v + 1e-12).count() as f64 / n as f64,
            28 | 29 | 30 | 36 => {
                let r = if kind == 36 {
                    rank_avg_ext(&fin).get(fin.iter().position(|a| a == &v).unwrap_or(0)).copied().unwrap_or(1.0)
                } else {
                    let less = fin.iter().filter(|a| **a < v - 1e-12).count() as f64;
                    let eq = fin.iter().filter(|a| (**a - v).abs() <= 1e-12).count() as f64;
                    less + 0.5 * eq + 0.5
                };
                let f_ecdf = (r / (n as f64 + 1.0)).clamp(1e-6, 1.0 - 1e-6);
                match kind {
                    28 => -f_ecdf.ln(),
                    29 => {
                        let fc = ((r - 0.5) / n as f64).clamp(1e-6, 1.0 - 1e-6);
                        (1.0 / (1.0 - fc)).ln().ln()
                    }
                    30 => mathx::norm_ppf(((r - 0.375) / (n as f64 + 0.25)).clamp(1e-6, 1.0 - 1e-6)),
                    _ => r / n as f64 * 100.0,
                }
            }
            31 => {
                if v > 0.0 && v < 1.0 {
                    (v / (1.0 - v)).ln()
                } else {
                    f64::NAN
                }
            }
            32 => {
                if v > 0.0 && v < 1.0 {
                    (-(1.0 - v).ln()).ln()
                } else {
                    f64::NAN
                }
            }
            33 => {
                if (0.0..=1.0).contains(&v) {
                    v.sqrt().asin()
                } else {
                    f64::NAN
                }
            }
            34 => {
                if v.abs() < 1.0 {
                    0.5 * ((1.0 + v) / (1.0 - v)).ln()
                } else {
                    f64::NAN
                }
            }
            35 => {
                // Yeo-Johnson
                if v >= 0.0 {
                    if lambda.abs() < 1e-9 {
                        (1.0 + v).ln()
                    } else {
                        ((1.0 + v).powf(lambda) - 1.0) / lambda
                    }
                } else if (2.0 - lambda).abs() < 1e-9 {
                    -(1.0 - v).ln()
                } else {
                    -((1.0 - v).powf(2.0 - lambda) - 1.0) / (2.0 - lambda)
                }
            }
            37 => {
                let r = fin.iter().position(|a| a == &v).map(|idx| ranks[idx]).unwrap_or(1.0);
                r / n as f64 * 100.0
            }
            38 => {
                if maxv - minv > EPS {
                    (((v - minv) / (maxv - minv)) * bins).floor().clamp(0.0, bins - 1.0)
                } else {
                    0.0
                }
            }
            _ => {
                let r = fin.iter().position(|a| a == &v).map(|idx| ranks[idx]).unwrap_or(1.0);
                ((r - 0.5) / n as f64 * bins).floor().clamp(0.0, bins - 1.0)
            }
        };
        o.push(val);
    }
    out(o)
}

fn stat_seq(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let n = x.len();
    let mut o = vec![0.0; n];
    match kind {
        0 => {
            for i in 1..n {
                o[i] = x[i] - x[i - 1];
            }
        }
        1 => {
            for i in 2..n {
                o[i] = x[i] - 2.0 * x[i - 1] + x[i - 2];
            }
        }
        2 => {
            for i in 1..n {
                let prev = x[i - 1];
                o[i] = if prev.abs() > EPS { (x[i] - prev) / prev.abs() } else { f64::NAN };
            }
        }
        3 => {
            for i in 1..n {
                o[i] = if x[i] > 0.0 && x[i - 1] > 0.0 {
                    (x[i] / x[i - 1]).ln()
                } else {
                    f64::NAN
                };
            }
        }
        4 => {
            let mut acc = 0.0;
            for i in 0..n {
                acc += x[i];
                o[i] = acc;
            }
        }
        5 => {
            let mut acc = 0.0;
            for i in (0..n).rev() {
                acc += x[i];
                o[i] = acc;
            }
        }
        6 => {
            let scale = finite_slice(&x).iter().map(|v| v.abs()).fold(0.0f64, f64::max).max(EPS);
            let mut acc = 1.0f64;
            for i in 0..n {
                acc *= x[i] / scale;
                o[i] = acc;
            }
        }
        _ => {
            // 7: triangular weighted MA, 8: Hann window weighted MA (causal window)
            let w = int_p(p, "window", 20).max(2) as usize;
            let wgt: Vec<f64> = match kind {
                7 => (0..w).map(|j| (j + 1) as f64).collect(),
                _ => (0..w).map(|j| 0.5 - 0.5 * (2.0 * PI * j as f64 / w.max(1) as f64).cos()).collect(),
            };
            for i in 0..n {
                let lo = (i + 1).saturating_sub(w);
                let seg = &x[lo..=i];
                let m = seg.len();
                let mut num = 0.0;
                let mut den = 0.0;
                for j in 0..m {
                    let wt = wgt[w - m + j];
                    num += wt * seg[j];
                    den += wt;
                }
                o[i] = if den > EPS { num / den } else { seg[m - 1] };
            }
        }
    }
    out(o)
}

fn stat_roll(s: &Samples, p: &Value, kind: u8, def_w: i64) -> AppResult<AlgoOut> {
    roll(s, p, "x_col", 0, def_w, move |seg| {
        let n = seg.len();
        let last = seg[n - 1];
        let s = sorted_v(seg);
        match kind {
            0 => mathx::quantile_sorted(&s, 50.0),
            1 => s[n - 1] - s[0],
            2 => {
                let less = seg.iter().filter(|v| **v < last - 1e-12).count() as f64;
                let eq = seg.iter().filter(|v| (**v - last).abs() <= 1e-12).count() as f64;
                (less + 0.5 * eq) / n as f64
            }
            3 => {
                let lo = s[0];
                let hi = s[n - 1];
                if hi - lo > EPS {
                    (last - lo) / (hi - lo)
                } else {
                    0.5
                }
            }
            4 => {
                let med = mathx::quantile_sorted(&s, 50.0);
                let dev: Vec<f64> = seg.iter().map(|v| (v - med).abs()).collect();
                let mad = med_v(&dev);
                if mad > EPS {
                    (last - med) / (1.4826 * mad)
                } else {
                    0.0
                }
            }
            5 => {
                // 10% trimmed mean
                let k = ((n as f64) * 0.1).floor() as usize;
                let k = k.min((n.saturating_sub(1)) / 2);
                let core = &s[k..n - k];
                mathx::mean(core)
            }
            6 => {
                let lo = mathx::quantile_sorted(&s, 10.0);
                let hi = mathx::quantile_sorted(&s, 90.0);
                mathx::mean(&seg.iter().map(|v| v.clamp(lo, hi)).collect::<Vec<f64>>())
            }
            7 => {
                // linearly increasing weights 1..n
                let mut num = 0.0;
                let mut den = 0.0;
                for (j, v) in seg.iter().enumerate() {
                    let wt = (j + 1) as f64;
                    num += wt * v;
                    den += wt;
                }
                num / den
            }
            8 => s[n - 1],
            9 => s[0],
            10 => {
                // Bowley skewness
                let q1 = mathx::quantile_sorted(&s, 25.0);
                let q2 = mathx::quantile_sorted(&s, 50.0);
                let q3 = mathx::quantile_sorted(&s, 75.0);
                if q3 - q1 > EPS {
                    (q3 + q1 - 2.0 * q2) / (q3 - q1)
                } else {
                    0.0
                }
            }
            _ => {
                // one-step-ahead forecast error: OLS on window excluding the last point
                if n < 4 {
                    return 0.0;
                }
                let train = &seg[..n - 1];
                let (sl, ic, _) = linfit_idx(train);
                let fit = ic + sl * (train.len() - 1) as f64;
                last - fit
            }
        }
    })
}
// ===========================================================================
// FINANCE & RISK (+45)
// ===========================================================================

fn bs_core(spot: f64, vol: f64, strike: f64, rate: f64, mat: f64) -> Option<(f64, f64, f64, f64)> {
    if !(spot > 0.0) || !(strike > 0.0) || !(vol > 0.0) || !(mat > 0.0) {
        return None;
    }
    let sqrt_t = mat.sqrt();
    let d1 = ((spot / strike).ln() + (rate + 0.5 * vol * vol) * mat) / (vol * sqrt_t);
    let d2 = d1 - vol * sqrt_t;
    let disc = (-rate * mat).exp();
    Some((d1, d2, sqrt_t, disc))
}

fn bs_price(spot: f64, vol: f64, strike: f64, rate: f64, mat: f64, call: bool) -> f64 {
    match bs_core(spot, vol, strike, rate, mat) {
        Some((d1, d2, _s, disc)) => {
            if call {
                spot * mathx::norm_cdf(d1) - strike * disc * mathx::norm_cdf(d2)
            } else {
                strike * disc * mathx::norm_cdf(-d2) - spot * mathx::norm_cdf(-d1)
            }
        }
        None => {
            if call {
                (spot - strike).max(0.0)
            } else {
                (strike - spot).max(0.0)
            }
        }
    }
}

fn fin_bs_greek(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let spot = pick(s, p, "spot_col", 0)?;
    let vol = pick(s, p, "vol_col", 1)?;
    let k = num_p(p, "strike", 100.0);
    let r = num_p(p, "rate", 0.03);
    let t = num_p(p, "maturity", 1.0);
    let n = spot.len().min(vol.len());
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let (sp, v) = (spot[i], vol[i]);
        let call = kind < 6;
        let val = match bs_core(sp, v, k, r, t) {
            Some((d1, d2, sqrt_t, disc)) => {
                let pdf = mathx::norm_pdf(d1);
                let delta = mathx::norm_cdf(d1);
                match kind {
                    0 => delta,
                    1 => delta - 1.0,
                    2 | 6 => pdf / (sp * v * sqrt_t),
                    3 | 7 => sp * pdf * sqrt_t / 100.0,
                    4 => (-sp * pdf * v / (2.0 * sqrt_t) - r * k * disc * mathx::norm_cdf(d2)) / 365.0,
                    5 => k * t * disc * mathx::norm_cdf(d2) / 100.0,
                    8 => (-sp * pdf * v / (2.0 * sqrt_t) + r * k * disc * mathx::norm_cdf(-d2)) / 365.0,
                    _ => -k * t * disc * mathx::norm_cdf(-d2) / 100.0,
                }
            }
            None => {
                let itm = if call { sp > k } else { sp < k };
                match kind {
                    0 => {
                        if itm {
                            1.0
                        } else {
                            0.0
                        }
                    }
                    1 => {
                        if itm {
                            -1.0
                        } else {
                            0.0
                        }
                    }
                    _ => 0.0,
                }
            }
        };
        o.push(val);
    }
    Ok(AlgoOut { values: o, notes: Vec::new() })
}

fn fin_intrinsic(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let spot = pick(s, p, "spot_col", 0)?;
    let k = num_p(p, "strike", 100.0);
    let rate = num_p(p, "rate", 0.03);
    let t = num_p(p, "maturity", 1.0);
    Ok(AlgoOut {
        values: spot
            .iter()
            .map(|&sp| match kind {
                0 => (sp - k).max(0.0),
                1 => {
                    let vol = 0.2;
                    let price = bs_price(sp, vol, k, rate, t, true);
                    price - (sp - k).max(0.0)
                }
                _ => (k - sp).max(0.0),
            })
            .collect(),
        notes: Vec::new(),
    })
}

fn fin_implied_vol(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let spot = pick(s, p, "spot_col", 0)?;
    let price = pick(s, p, "price_col", 1)?;
    let k = num_p(p, "strike", 100.0);
    let r = num_p(p, "rate", 0.03);
    let t = num_p(p, "maturity", 1.0);
    let vol0 = num_p(p, "vol0", 0.2).clamp(0.01, 3.0);
    let n = spot.len().min(price.len());
    let disc = (-r * t).exp();
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let (sp, target) = (spot[i], price[i]);
        let intrinsic = (sp - k * disc).max(0.0);
        if !(sp > 0.0) || !(target > intrinsic + 1e-10) || !(t > 0.0) {
            o.push(f64::NAN);
            continue;
        }
        let mut vol = vol0;
        let mut ok = false;
        for _ in 0..60 {
            let model = bs_price(sp, vol.max(1e-4), k, r, t, true);
            let diff = model - target;
            if diff.abs() < 1e-7 * target.max(1.0) {
                ok = true;
                break;
            }
            let h = 1e-4;
            let vega = (bs_price(sp, vol + h, k, r, t, true) - bs_price(sp, (vol - h).max(1e-5), k, r, t, true)) / (vol + h - (vol - h).max(1e-5));
            if !(vega.abs() > 1e-10) {
                break;
            }
            vol -= diff / vega;
            if !(vol.is_finite()) || vol <= 1e-4 || vol >= 5.0 {
                break;
            }
        }
        if !ok {
            // bisection fallback on [1e-4, 5]
            let (mut lo, mut hi) = (1e-4f64, 5.0f64);
            let flo = bs_price(sp, lo, k, r, t, true) - target;
            let fhi = bs_price(sp, hi, k, r, t, true) - target;
            if flo * fhi <= 0.0 {
                for _ in 0..80 {
                    let mid = 0.5 * (lo + hi);
                    let fm = bs_price(sp, mid, k, r, t, true) - target;
                    if fm.abs() < 1e-8 * target.max(1.0) {
                        lo = mid;
                        hi = mid;
                        break;
                    }
                    if flo * fm <= 0.0 {
                        hi = mid;
                    } else {
                        lo = mid;
                    }
                }
                let v = 0.5 * (lo + hi);
                if v > 1e-4 && v < 5.0 {
                    o.push(v);
                    continue;
                }
            }
            o.push(f64::NAN);
        } else {
            o.push(vol);
        }
    }
    Ok(AlgoOut { values: o, notes: Vec::new() })
}

fn fin_crr(s: &Samples, p: &Value, call: bool) -> AppResult<AlgoOut> {
    let spot = pick(s, p, "spot_col", 0)?;
    let vol = pick(s, p, "vol_col", 1)?;
    let k = num_p(p, "strike", 100.0);
    let r = num_p(p, "rate", 0.03);
    let t = num_p(p, "maturity", 1.0);
    let steps = int_p(p, "steps", 20).clamp(1, 120) as usize;
    let n = spot.len().min(vol.len());
    let dt = t / steps as f64;
    let disc = (-r * dt).exp();
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let (sp, sig) = (spot[i], vol[i]);
        if !(sp > 0.0) || !(sig > 0.0) || !(t > 0.0) {
            o.push(if call { (sp - k).max(0.0) } else { (k - sp).max(0.0) });
            continue;
        }
        let u = (sig * dt.sqrt()).exp();
        let d = 1.0 / u;
        let growth = (r * dt).exp();
        let mut p_up = (growth - d) / (u - d);
        p_up = p_up.clamp(0.0, 1.0);
        let mut vals: Vec<f64> = (0..=steps)
            .map(|j| {
                let s_t = sp * u.powi(j as i32) * d.powi((steps - j) as i32);
                if call {
                    (s_t - k).max(0.0)
                } else {
                    (k - s_t).max(0.0)
                }
            })
            .collect();
        for m in (0..steps).rev() {
            for j in 0..=m {
                vals[j] = disc * (p_up * vals[j + 1] + (1.0 - p_up) * vals[j]);
            }
        }
        o.push(vals[0]);
    }
    Ok(AlgoOut { values: o, notes: Vec::new() })
}

fn fin_spread(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let k = num_p(p, "strike", 100.0);
    let pc = num_p(p, "premium_call", 5.0);
    let pp = num_p(p, "premium_put", 5.0);
    let k1 = num_p(p, "k1", 95.0);
    let k2 = num_p(p, "k2", 105.0);
    let k3 = num_p(p, "k3", 100.0);
    let kp = num_p(p, "k_put", 95.0);
    let kc = num_p(p, "k_call", 105.0);
    let net = num_p(p, "net", 1.0);
    let r = num_p(p, "rate", 0.03);
    let t = num_p(p, "maturity", 1.0);
    let disc = (-r * t).exp();
    match kind {
        0 => {
            // put-call parity deviation: C - P - (S - K e^{-rT})
            let c = pick(s, p, "call_col", 0)?;
            let put = pick(s, p, "put_col", 1)?;
            let spot = pick(s, p, "spot_col", 2)?;
            let n = c.len().min(put.len()).min(spot.len());
            out((0..n).map(|i| c[i] - put[i] - (spot[i] - k * disc)).collect())
        }
        1 | 2 | 6 | 7 | 8 | 9 | 10 | 11 | 12 => {
            let spot = pick(s, p, "spot_col", 0)?;
            let cost_opt = if matches!(kind, 1 | 2 | 6) { Some(pick(s, p, "cost_col", 1)?) } else { None };
            let cost_def = num_p(p, "cost", 100.0);
            let n = spot.len();
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                let sv = spot[i];
                let cost = cost_opt.as_ref().map(|c| c[i]).unwrap_or(cost_def);
                let v = match kind {
                    1 => (sv - cost) - (sv - k).max(0.0) + pc,       // covered call
                    2 => (sv - cost) + (k - sv).max(0.0) - pp,      // protective put
                    6 => (sv - cost) + (kp - sv).max(0.0) - (sv - kc).max(0.0) + net, // collar
                    7 => (sv - k1).max(0.0) - (sv - k2).max(0.0) - net, // bull call spread
                    8 => net - ((sv - k1).max(0.0) - (sv - k2).max(0.0)), // bear call spread
                    9 => (k1 - sv).max(0.0) - (k2 - sv).max(0.0) - net, // bull put spread
                    10 => net - ((k1 - sv).max(0.0) - (k2 - sv).max(0.0)), // bear put spread
                    11 => pc - (k - sv).max(0.0),                   // cash-secured put
                    _ => pc - (sv - k).max(0.0),                    // short call
                };
                o.push(v);
            }
            out(o)
        }
        3 => {
            let spot = pick(s, p, "spot_col", 0)?;
            out(spot.into_iter().map(|sv| (sv - k).abs() - pc - pp).collect())
        }
        4 => {
            let spot = pick(s, p, "spot_col", 0)?;
            out(spot
                .into_iter()
                .map(|sv| (sv - kc).max(0.0) + (kp - sv).max(0.0) - pc - pp)
                .collect())
        }
        _ => {
            let spot = pick(s, p, "spot_col", 0)?;
            out(spot
                .into_iter()
                .map(|sv| (sv - k1).max(0.0) - 2.0 * (sv - k2).max(0.0) + (sv - k3).max(0.0) - net)
                .collect())
        }
    }
}

fn bond_px(face: f64, coupon: f64, y: f64, nper: f64) -> f64 {
    if (1.0 + y).abs() < 1e-12 {
        return face * (1.0 + coupon * nper);
    }
    let n = nper.round().max(1.0) as usize;
    let mut pv = 0.0;
    for t in 1..=n {
        pv += face * coupon / (1.0 + y).powi(t as i32);
    }
    pv + face / (1.0 + y).powi(n as i32)
}

fn fin_bond(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    match kind {
        0 => {
            let stock = pick(s, p, "stock_col", 0)?;
            let ratio = num_p(p, "ratio", 10.0);
            out(stock.into_iter().map(|v| v * ratio).collect())
        }
        1 => {
            let face = pick(s, p, "face_col", 0)?;
            let coupon = pick(s, p, "coupon_col", 1)?;
            let days = num_p(p, "days", 90.0);
            let pd = num_p(p, "period_days", 180.0).max(1.0);
            let n = face.len().min(coupon.len());
            out((0..n).map(|i| face[i] * coupon[i] * days / pd).collect())
        }
        2 => {
            let price = pick(s, p, "price_col", 0)?;
            let face = pick(s, p, "face_col", 1)?;
            let coupon = pick(s, p, "coupon_col", 2)?;
            let nper = pick(s, p, "periods_col", 3)?;
            let n = price.len().min(face.len()).min(coupon.len()).min(nper.len());
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                let (px, f, c, np) = (price[i], face[i], coupon[i], nper[i]);
                let mut lo = -0.95f64;
                let mut hi = 5.0f64;
                let flo = bond_px(f, c, lo, np) - px;
                let fhi = bond_px(f, c, hi, np) - px;
                if flo * fhi > 0.0 || !np.is_finite() || np < 1.0 {
                    o.push(f64::NAN);
                    continue;
                }
                for _ in 0..80 {
                    let mid = 0.5 * (lo + hi);
                    let fm = bond_px(f, c, mid, np) - px;
                    if fm > 0.0 {
                        lo = mid;
                    } else {
                        hi = mid;
                    }
                }
                o.push(0.5 * (lo + hi));
            }
            out(o)
        }
        3 => {
            let price = pick(s, p, "price_col", 0)?;
            let coupon = pick(s, p, "coupon_col", 1)?;
            let n = price.len().min(coupon.len());
            out((0..n).map(|i| if price[i].abs() > EPS { coupon[i] / price[i] } else { f64::NAN }).collect())
        }
        4 => {
            let dur = pick(s, p, "duration_col", 0)?;
            let price = pick(s, p, "price_col", 1)?;
            let n = dur.len().min(price.len());
            out((0..n).map(|i| dur[i] * price[i] * 0.0001).collect())
        }
        5 => {
            let dur = pick(s, p, "duration_col", 0)?;
            let price = pick(s, p, "price_col", 1)?;
            let n = dur.len().min(price.len());
            out((0..n).map(|i| dur[i] * price[i]).collect())
        }
        6 => {
            let r1 = pick(s, p, "r1_col", 0)?;
            let r2 = pick(s, p, "r2_col", 1)?;
            let t1 = pick(s, p, "t1_col", 2)?;
            let t2 = pick(s, p, "t2_col", 3)?;
            let n = r1.len().min(r2.len()).min(t1.len()).min(t2.len());
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                let dt = t2[i] - t1[i];
                let v = if dt.abs() < EPS || 1.0 + r1[i] <= 0.0 || 1.0 + r2[i] <= 0.0 || t1[i] <= 0.0 || t2[i] <= 0.0 {
                    f64::NAN
                } else {
                    (((1.0 + r2[i]).powf(t2[i]) / (1.0 + r1[i]).powf(t1[i])).powf(1.0 / dt) - 1.0).clamp(-1.0, 100.0)
                };
                o.push(v);
            }
            out(o)
        }
        _ => {
            let price = pick(s, p, "price_col", 0)?;
            let face = pick(s, p, "face_col", 1)?;
            let periods = pick(s, p, "periods_col", 2)?;
            let n = price.len().min(face.len()).min(periods.len());
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                let v = if price[i] > EPS && face[i] > 0.0 && periods[i] > EPS {
                    (face[i] / price[i]).powf(1.0 / periods[i]) - 1.0
                } else {
                    f64::NAN
                };
                o.push(v);
            }
            out(o)
        }
    }
}

fn fin_ratio(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    match kind {
        0 => {
            // Gordon growth model: D1 / (r - g)
            let d = pick(s, p, "dividend_col", 0)?;
            let r = pick(s, p, "rate_col", 1)?;
            let g = num_p(p, "growth", 0.03);
            let n = d.len().min(r.len());
            out((0..n)
                .map(|i| if r[i] - g > EPS { d[i] * (1.0 + g) / (r[i] - g) } else { f64::NAN })
                .collect())
        }
        1 => mp2(s, p, "dividend_col", "price_col", |d, pr| if pr.abs() > EPS { d / pr } else { f64::NAN }),
        2 => mp2(s, p, "price_col", "eps_col", |pr, e| if e.abs() > EPS { pr / e } else { f64::NAN }),
        3 => mp2(s, p, "price_col", "book_col", |pr, b| if b.abs() > EPS { pr / b } else { f64::NAN }),
        4 => mp2(s, p, "price_col", "sales_col", |pr, sv| if sv.abs() > EPS { pr / sv } else { f64::NAN }),
        5 => {
            let pr = pick(s, p, "price_col", 0)?;
            let e = pick(s, p, "eps_col", 1)?;
            let g = num_p(p, "growth_pct", 10.0);
            let n = pr.len().min(e.len());
            out((0..n)
                .map(|i| if e[i].abs() > EPS && g.abs() > EPS { (pr[i] / e[i]) / g } else { f64::NAN })
                .collect())
        }
        6 => mp2(s, p, "dividend_col", "eps_col", |d, e| if e.abs() > EPS { d / e } else { f64::NAN }),
        7 => mp2(s, p, "income_col", "equity_col", |ni, eq| if eq.abs() > EPS { ni / eq } else { f64::NAN }),
        _ => mp2(s, p, "income_col", "assets_col", |ni, a| if a.abs() > EPS { ni / a } else { f64::NAN }),
    }
}

// ===========================================================================
// DECISION & OPTIMISATION (+25)
// ===========================================================================

fn opt_formula(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    match kind {
        0 => mp4(s, p, "demand_col", "order_cost_col", "hold_cost_col", "prod_rate_col", |d, so, h, pr| {
            if h <= 0.0 || pr <= d || pr <= 0.0 {
                f64::NAN
            } else {
                (2.0 * d * so / (h * (1.0 - d / pr))).max(0.0).sqrt()
            }
        }),
        1 => mp4(s, p, "demand_col", "order_cost_col", "hold_cost_col", "shortage_col", |d, so, h, pi| {
            if h <= 0.0 || pi <= 0.0 {
                f64::NAN
            } else {
                (2.0 * d * so * (h + pi) / (h * pi)).max(0.0).sqrt()
            }
        }),
        2 => mp4(s, p, "demand_col", "order_cost_col", "hold_cost_col", "qty_col", |d, so, h, q| {
            if q <= EPS {
                f64::NAN
            } else {
                d / q * so + 0.5 * q * h
            }
        }),
        3 => mp3(s, p, "demand_col", "lead_col", "safety_col", |d, l, ss| d * l + ss),
        4 => {
            let sd = pick(s, p, "sd_col", 0)?;
            let lead = pick(s, p, "lead_col", 1)?;
            let service = num_p(p, "service", 0.95).clamp(0.5, 0.9999);
            let z = mathx::norm_ppf(service);
            let n = sd.len().min(lead.len());
            out((0..n).map(|i| z * sd[i] * lead[i].max(0.0).sqrt()).collect())
        }
        5 => {
            let d = pick(s, p, "demand_col", 0)?;
            let sd = pick(s, p, "sd_col", 1)?;
            let lead = pick(s, p, "lead_col", 2)?;
            let sdl = pick(s, p, "sd_lead_col", 3)?;
            let service = num_p(p, "service", 0.95).clamp(0.5, 0.9999);
            let z = mathx::norm_ppf(service);
            let n = d.len().min(sd.len()).min(lead.len()).min(sdl.len());
            out((0..n)
                .map(|i| z * (lead[i].max(0.0) * sd[i] * sd[i] + d[i] * d[i] * sdl[i] * sdl[i]).max(0.0).sqrt())
                .collect())
        }
        6 => mp2(s, p, "underage_col", "overage_col", |cu, co| if cu + co > EPS { cu / (cu + co) } else { 0.5 }),
        7 => mp3(s, p, "revenue_col", "vc_col", "fixed_col", |rev, vc, fx| {
            let cm = rev - vc;
            let ebit = cm - fx;
            if ebit.abs() > EPS {
                cm / ebit
            } else {
                f64::NAN
            }
        }),
        8 => mp2(s, p, "ebit_col", "interest_col", |ebit, it| if (ebit - it).abs() > EPS { ebit / (ebit - it) } else { f64::NAN }),
        9 => mp4(s, p, "revenue_col", "vc_col", "fixed_col", "interest_col", |rev, vc, fx, it| {
            let cm = rev - vc;
            let ebit = cm - fx;
            let den = ebit - it;
            if ebit.abs() > EPS && den.abs() > EPS {
                (cm / ebit) * (ebit / den)
            } else {
                f64::NAN
            }
        }),
        10 => mp3(s, p, "initial_col", "cf_col", "rate_col", |inv, cf, r| {
            if cf.abs() < EPS || r <= -1.0 {
                f64::NAN
            } else if r.abs() < 1e-9 {
                inv / cf
            } else {
                let x = 1.0 - r * inv / cf;
                if x > EPS {
                    (1.0 / x).ln() / (1.0 + r).ln()
                } else {
                    f64::NAN
                }
            }
        }),
        _ => mp3(s, p, "npv_col", "rate_col", "periods_col", |npv, r, n| {
            if n <= EPS {
                f64::NAN
            } else if r.abs() < 1e-9 {
                npv / n
            } else {
                npv * r / (1.0 - (1.0 + r).powf(-n))
            }
        }),
    }
}

fn opt_bench(s: &Samples, _p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let d = s.cols.len();
    if d == 0 {
        return Err(AppError::algo("优化基准函数至少需要 1 个输入变量"));
    }
    let n = s.cols.iter().map(|c| c.len()).min().unwrap_or(0);
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let x: Vec<f64> = (0..d).map(|j| s.cols[j][i]).collect();
        let v = match kind {
            0 => {
                // Rosenbrock
                if d < 2 {
                    (1.0 - x[0]).powi(2)
                } else {
                    (0..d - 1).map(|j| 100.0 * (x[j + 1] - x[j] * x[j]).powi(2) + (1.0 - x[j]).powi(2)).sum()
                }
            }
            1 => 10.0 * d as f64 + x.iter().map(|v| v * v - 10.0 * (2.0 * PI * v).cos()).sum::<f64>(),
            2 => {
                // Ackley
                let ss: f64 = x.iter().map(|v| v * v).sum::<f64>() / d as f64;
                let cc: f64 = x.iter().map(|v| (2.0 * PI * v).cos()).sum::<f64>() / d as f64;
                -20.0 * (-0.2 * ss.sqrt()).exp() - cc.exp() + 20.0 + std::f64::consts::E
            }
            3 => 418.9829 * d as f64 - x.iter().map(|v| v * v.abs().sqrt().sin()).sum::<f64>(),
            4 => {
                // Griewank
                let s1: f64 = x.iter().map(|v| v * v).sum::<f64>() / 4000.0;
                let prod: f64 = x.iter().enumerate().map(|(j, v)| (v / ((j + 1) as f64).sqrt()).cos()).product();
                s1 - prod + 1.0
            }
            5 => {
                // Levy
                let w: Vec<f64> = x.iter().map(|v| 1.0 + (v - 1.0) / 4.0).collect();
                let mut sum = (PI * w[0]).sin().powi(2);
                for j in 0..d.saturating_sub(1) {
                    sum += (w[j] - 1.0).powi(2) * (1.0 + 10.0 * (PI * w[j] + 1.0).sin().powi(2));
                }
                let wl = w[d - 1];
                sum + (wl - 1.0).powi(2) * (1.0 + (2.0 * PI * wl).sin().powi(2))
            }
            6 => {
                // Himmelblau
                let (a, b) = (x[0], x.get(1).copied().unwrap_or(0.0));
                (a * a + b - 11.0).powi(2) + (a + b * b - 7.0).powi(2)
            }
            7 => 0.5 * x.iter().map(|v| v.powi(4) - 16.0 * v * v + 5.0 * v).sum::<f64>(),
            8 => {
                // Michalewicz (m = 10)
                -x.iter().enumerate().map(|(j, v)| v.sin() * ((j + 1) as f64 * v * v / PI).sin().powi(10)).sum::<f64>()
            }
            9 => {
                // Zakharov
                let s1: f64 = x.iter().map(|v| v * v).sum();
                let s2: f64 = x.iter().enumerate().map(|(j, v)| 0.5 * (j + 1) as f64 * v).sum();
                s1 + s2 * s2 + s2.powi(4)
            }
            10 => {
                // Powell (chunks of 4 variables)
                if d < 4 {
                    x.iter().map(|v| v * v).sum()
                } else {
                    let mut sum = 0.0;
                    for ch in x.chunks_exact(4) {
                        let (a, b, c, dd) = (ch[0], ch[1], ch[2], ch[3]);
                        sum += (a + 10.0 * b).powi(2) + 5.0 * (c - dd).powi(2) + (b - 2.0 * c).powi(4) + 10.0 * (a - dd).powi(4);
                    }
                    sum
                }
            }
            11 => {
                // Easom
                let (a, b) = (x[0], x.get(1).copied().unwrap_or(0.0));
                -(a.cos() * b.cos() * (-((a - PI).powi(2) + (b - PI).powi(2))).exp())
            }
            _ => {
                // Matyas
                let (a, b) = (x[0], x.get(1).copied().unwrap_or(0.0));
                0.26 * (a * a + b * b) - 0.48 * a * b
            }
        };
        o.push(v);
    }
    Ok(AlgoOut { values: o, notes: Vec::new() })
}
// ===========================================================================
// MACHINE LEARNING (+70): 25 regression, 45 classifiers / unsupervised / scores
// ===========================================================================

fn n01(rng: &mut StdRng) -> f64 {
    let u1 = rng.gen::<f64>().max(1e-12);
    let u2 = rng.gen::<f64>();
    (-2.0 * u1.ln()).sqrt() * (2.0 * PI * u2).cos()
}

struct Rff {
    w: Vec<Vec<f64>>,
    b: Vec<f64>,
    scale: f64,
}

fn make_rff(d: usize, m: usize, gamma: f64, seed: u64) -> Rff {
    let mut rng = StdRng::seed_from_u64(seed ^ 0x5246_4600_0001);
    let sd = (2.0 * gamma).max(1e-9).sqrt();
    let w = (0..m).map(|_| (0..d).map(|_| n01(&mut rng) * sd).collect::<Vec<f64>>()).collect();
    let b = (0..m).map(|_| rng.gen::<f64>() * 2.0 * PI).collect();
    Rff { w, b, scale: (2.0 / m.max(1) as f64).sqrt() }
}

/// Feature expansion kinds:
/// 0 poly2, 1 poly3, 2 Fourier, 3 Chebyshev, 4 cubic spline, 5 MARS hinge, 6 GAM, 7 interaction, 8 RFF, 9 linear.
fn expand_row(z: &[f64], kind: u8, order: usize, rff: Option<&Rff>) -> Vec<f64> {
    let d = z.len();
    let mut f: Vec<f64> = Vec::new();
    match kind {
        0 => {
            for &v in z {
                f.push(v);
                f.push(v * v);
            }
            for a in 0..d {
                for b in a + 1..d {
                    f.push(z[a] * z[b]);
                }
            }
        }
        1 => {
            for &v in z {
                f.push(v);
                f.push(v * v);
                f.push(v * v * v);
            }
            for a in 0..d {
                for b in a + 1..d {
                    f.push(z[a] * z[b]);
                }
            }
        }
        2 => {
            for &v in z {
                f.push((PI * v).sin());
                f.push((PI * v).cos());
                f.push((2.0 * PI * v).sin());
                f.push((2.0 * PI * v).cos());
            }
        }
        3 => {
            let ord = order.max(1);
            for &v in z {
                let x = v.clamp(-1.0, 1.0);
                let (mut t0, mut t1) = (1.0f64, x);
                for _ in 1..=ord {
                    f.push(t1);
                    let t2 = 2.0 * x * t1 - t0;
                    t0 = t1;
                    t1 = t2;
                }
            }
        }
        4 => {
            for &v in z {
                f.push(v);
                f.push(v * v);
                f.push(v * v * v);
                for k in [-0.6f64, -0.2, 0.2, 0.6] {
                    let t = (v - k).max(0.0);
                    f.push(t * t * t);
                }
            }
        }
        5 => {
            for &v in z {
                f.push(v);
                for k in [-0.5f64, 0.0, 0.5] {
                    f.push((v - k).max(0.0));
                }
            }
        }
        6 => {
            for &v in z {
                f.push(v);
                f.push(v * v);
                f.push(v * v * v);
                for k in [-0.5f64, 0.0, 0.5] {
                    f.push((v - k).max(0.0));
                }
            }
        }
        7 => {
            for &v in z {
                f.push(v);
            }
            for a in 0..d {
                for b in a + 1..d {
                    f.push(z[a] * z[b]);
                }
            }
        }
        8 => {
            if let Some(r) = rff {
                for (w, b) in r.w.iter().zip(r.b.iter()) {
                    let dot: f64 = w.iter().zip(z.iter()).map(|(a, c)| a * c).sum();
                    f.push((dot + b).cos() * r.scale);
                }
            }
        }
        _ => {
            for &v in z {
                f.push(v);
            }
        }
    }
    if f.is_empty() {
        f.push(0.0);
    }
    f
}

fn reg_basis(s: &Samples, p: &Value, kind: u8, def_alpha: f64) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 2500).max(20) as usize;
    let lambda = num_p(p, "alpha", def_alpha).max(0.0);
    let order = int_p(p, "order", 4).clamp(1, 12) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let (ym, ys) = y_stats(&xy.y);
    let yz = std_y(&xy.y, ym, ys);
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let rff = if kind == 8 {
        Some(make_rff(d, int_p(p, "features", 32).clamp(2, 256) as usize, num_p(p, "gamma", 0.5).max(1e-6), seed))
    } else {
        None
    };
    let bz: Vec<Vec<f64>> = z.iter().map(|row| expand_row(row, kind, order, rff.as_ref())).collect();
    let xtr: Vec<Vec<f64>> = idx.iter().map(|i| bz[*i].clone()).collect();
    let ytr: Vec<f64> = idx.iter().map(|i| yz[*i]).collect();
    let (w, b) = ridge_fit(&xtr, &ytr, lambda);
    let pred = predict_linear(&bz, &w, b);
    out(pred.into_iter().map(|v| v * ys + ym).collect())
}

fn ols_rss(z: &[Vec<f64>], y: &[f64], cols: &[usize]) -> (f64, Vec<f64>) {
    let k = cols.len();
    if k == 0 {
        let m = mathx::mean(y);
        let rss = y.iter().map(|v| (v - m) * (v - m)).sum();
        return (rss, Vec::new());
    }
    let mut a = vec![vec![0.0; k]; k];
    let mut b = vec![0.0; k];
    for (i, row) in z.iter().enumerate() {
        for (u, &ju) in cols.iter().enumerate() {
            b[u] += row[ju] * y[i];
            for (v, &jv) in cols.iter().enumerate() {
                a[u][v] += row[ju] * row[jv];
            }
        }
    }
    for u in 0..k {
        a[u][u] += 1e-9;
    }
    let mut aa = a.clone();
    let mut bb = b.clone();
    let coef = solve_linear(&mut aa, &mut bb).unwrap_or_else(|| vec![0.0; k]);
    let rss = z
        .iter()
        .enumerate()
        .map(|(i, row)| {
            let fit: f64 = cols.iter().enumerate().map(|(u, &j)| row[j] * coef[u]).sum();
            let e = y[i] - fit;
            e * e
        })
        .sum();
    (rss, coef)
}

fn ml_reg_wls(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 3000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (zall, _xm, _xs) = standardize(&xy.x);
    let (ym, ys) = y_stats(&xy.y);
    let yzall = std_y(&xy.y, ym, ys);
    let zt: Vec<Vec<f64>> = idx.iter().map(|i| zall[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| yzall[*i]).collect();
    let wcol = str_p(p, "weight_col");
    let weights: Vec<f64> = if !wcol.is_empty() {
        let pos = s.names.iter().position(|n| n == &wcol).ok_or_else(|| AppError::algo(format!("权重列 {} 不存在", wcol)))?;
        idx.iter().map(|i| s.cols[pos].get(*i).copied().unwrap_or(1.0).abs().max(1e-6)).collect()
    } else {
        zt.iter().map(|row| 1.0 / (1.0 + row[0] * row[0])).collect()
    };
    let (w, b) = wls_fit(&zt, &yt, &weights, 1e-8).ok_or_else(|| AppError::algo("WLS 求解失败"))?;
    let pred = predict_linear(&zall, &w, b);
    out(pred.into_iter().map(|v| v * ys + ym).collect())
}

fn ml_reg_gls(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let rho = num_p(p, "rho", 0.5).clamp(-0.95, 0.95);
    let max_train = int_p(p, "max_train", 3000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let (ym, ys) = y_stats(&xy.y);
    let yz = std_y(&xy.y, ym, ys);
    let mut xt = Vec::with_capacity(idx.len());
    let mut yt = Vec::with_capacity(idx.len());
    let s0 = (1.0 - rho * rho).max(0.0).sqrt();
    for (k, &i) in idx.iter().enumerate() {
        if k == 0 {
            xt.push(z[i].iter().map(|v| v * s0).collect::<Vec<f64>>());
            yt.push(yz[i] * s0);
        } else {
            let pi = idx[k - 1];
            xt.push(z[i].iter().zip(z[pi].iter()).map(|(a, b)| a - rho * b).collect());
            yt.push(yz[i] - rho * yz[pi]);
        }
    }
    let (w, b) = ridge_fit(&xt, &yt, 1e-8);
    let pred = predict_linear(&z, &w, b);
    out(pred.into_iter().map(|v| v * ys + ym).collect())
}

fn ml_reg_tls(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n = xy.x.len();
    if n < 3 {
        return Err(AppError::algo("TLS 至少需要 3 个样本"));
    }
    let xs: Vec<f64> = xy.x.iter().map(|r| r[0]).collect();
    let mx = mathx::mean(&xs);
    let my = mathx::mean(&xy.y);
    let (mut sxx, mut syy, mut sxy) = (0.0, 0.0, 0.0);
    for i in 0..n {
        let dx = xs[i] - mx;
        let dy = xy.y[i] - my;
        sxx += dx * dx;
        syy += dy * dy;
        sxy += dx * dy;
    }
    let slope = if sxy.abs() > EPS {
        (syy - sxx + ((syy - sxx).powi(2) + 4.0 * sxy * sxy).sqrt()) / (2.0 * sxy)
    } else {
        0.0
    };
    let ic = my - slope * mx;
    out(xs.iter().map(|x| slope * x + ic).collect())
}

fn ml_reg_rls(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let lambda = num_p(p, "forget", 0.98).clamp(0.5, 1.0);
    let max_train = int_p(p, "max_train", 3000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let (ym, ys) = y_stats(&xy.y);
    let yz = std_y(&xy.y, ym, ys);
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let k = d + 1;
    let mut theta = vec![0.0; k];
    let mut pm = vec![vec![0.0; k]; k];
    for i in 0..k {
        pm[i][i] = 100.0;
    }
    for &i in &idx {
        let mut xa: Vec<f64> = z[i].clone();
        xa.push(1.0);
        let pred: f64 = theta.iter().zip(xa.iter()).map(|(a, b)| a * b).sum();
        let err = yz[i] - pred;
        let px: Vec<f64> = (0..k).map(|r| (0..k).map(|c| pm[r][c] * xa[c]).sum()).collect();
        let denom = lambda + xa.iter().zip(px.iter()).map(|(a, b)| a * b).sum::<f64>();
        if denom.abs() < EPS {
            continue;
        }
        let gain: Vec<f64> = px.iter().map(|v| v / denom).collect();
        for r in 0..k {
            theta[r] += gain[r] * err;
        }
        for r in 0..k {
            for c in 0..k {
                pm[r][c] = (pm[r][c] - gain[r] * px[c]) / lambda;
            }
        }
    }
    let all: Vec<Vec<f64>> = z.iter().map(|row| { let mut v = row.clone(); v.push(1.0); v }).collect();
    let pred = predict_linear(&all, &theta[..d].to_vec(), theta[d]);
    out(pred.into_iter().map(|v| v * ys + ym).collect())
}

fn ml_reg_lwr(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n = xy.x.len();
    let ref_size = int_p(p, "ref_size", 120).clamp(10, 600) as usize;
    let tau = num_p(p, "tau", 0.5).max(0.02);
    let rng_idx = subset_idx(n, ref_size, &mut StdRng::seed_from_u64(42), false);
    let xs: Vec<f64> = xy.x.iter().map(|r| r[0]).collect();
    let sd = mathx::std_dev(&xs, 1).max(EPS);
    let bw = tau * sd;
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let q = xs[i];
        let (mut sw, mut swx, mut swy, mut swxx, mut swxy) = (0.0, 0.0, 0.0, 0.0, 0.0);
        for &r in &rng_idx {
            let d = (xs[r] - q) / bw;
            let w = (-0.5 * d * d).exp();
            sw += w;
            swx += w * xs[r];
            swy += w * xy.y[r];
            swxx += w * xs[r] * xs[r];
            swxy += w * xs[r] * xy.y[r];
        }
        let den = sw * swxx - swx * swx;
        let v = if sw > EPS && den.abs() > 1e-10 {
            let b = (sw * swxy - swx * swy) / den;
            let a = (swy - b * swx) / sw;
            a + b * q
        } else if sw > EPS {
            swy / sw
        } else {
            mathx::mean(&xy.y)
        };
        o.push(v);
    }
    Ok(AlgoOut { values: o, notes: vec![format!("局部线性回归，带宽 τ={}", tau)] })
}

fn ridge_diag_fit(x: &[Vec<f64>], y: &[f64], lams: &[f64]) -> Option<(Vec<f64>, f64)> {
    let n = x.len();
    let d = x.first().map(|r| r.len()).unwrap_or(0);
    let mut a = vec![vec![0.0; d + 1]; d + 1];
    let mut b = vec![0.0; d + 1];
    for i in 0..n {
        for j in 0..d {
            b[j] += x[i][j] * y[i];
            for k in 0..d {
                a[j][k] += x[i][j] * x[i][k];
            }
            a[j][d] += x[i][j];
            a[d][j] += x[i][j];
        }
        b[d] += y[i];
        a[d][d] += 1.0;
    }
    for j in 0..d {
        a[j][j] += lams.get(j).copied().unwrap_or(1.0);
    }
    let sol = solve_linear(&mut a, &mut b)?;
    Some((sol[..d].to_vec(), sol[d]))
}

fn ml_reg_ard(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 2500).max(20) as usize;
    let iters = int_p(p, "max_iter", 8).clamp(1, 30) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let (ym, ys) = y_stats(&xy.y);
    let yz = std_y(&xy.y, ym, ys);
    let zt: Vec<Vec<f64>> = idx.iter().map(|i| z[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| yz[*i]).collect();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut lams = vec![1.0f64; d];
    let mut w = vec![0.0; d];
    let mut b = 0.0;
    for _ in 0..iters {
        if let Some((ww, bb)) = ridge_diag_fit(&zt, &yt, &lams) {
            w = ww;
            b = bb;
        }
        for j in 0..d {
            lams[j] = (1.0 / (w[j] * w[j] + 1e-4)).clamp(1e-3, 1e4);
        }
    }
    let pred = predict_linear(&z, &w, b);
    out(pred.into_iter().map(|v| v * ys + ym).collect())
}

fn soft_thresh(v: f64, t: f64) -> f64 {
    if v > t {
        v - t
    } else if v < -t {
        v + t
    } else {
        0.0
    }
}

fn cd_lasso_w(x: &[Vec<f64>], y: &[f64], alpha: f64, wpen: &[f64], max_iter: usize, tol: f64) -> Vec<f64> {
    let n = x.len();
    let d = x.first().map(|r| r.len()).unwrap_or(0);
    let mut coef = vec![0.0; d];
    let mut r = y.to_vec();
    for _ in 0..max_iter {
        let mut maxd = 0.0f64;
        for j in 0..d {
            let (mut rho, mut zz) = (0.0, 0.0);
            for i in 0..n {
                rho += x[i][j] * (r[i] + x[i][j] * coef[j]);
                zz += x[i][j] * x[i][j];
            }
            if zz < EPS {
                continue;
            }
            let newc = soft_thresh(rho, alpha * wpen.get(j).copied().unwrap_or(1.0)) / zz;
            let delta = newc - coef[j];
            if delta.abs() > 1e-15 {
                for i in 0..n {
                    r[i] -= x[i][j] * delta;
                }
                coef[j] = newc;
                maxd = maxd.max(delta.abs());
            }
        }
        if maxd < tol {
            break;
        }
    }
    coef
}

fn ml_reg_adaptive_lasso(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let alpha = num_p(p, "alpha", 0.05).max(0.0);
    let max_iter = int_p(p, "max_iter", 300).clamp(20, 2000) as usize;
    let max_train = int_p(p, "max_train", 2500).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let (ym, ys) = y_stats(&xy.y);
    let yz = std_y(&xy.y, ym, ys);
    let zt: Vec<Vec<f64>> = idx.iter().map(|i| z[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| yz[*i]).collect();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let ones = vec![1.0; d];
    let w0 = cd_lasso_w(&zt, &yt, alpha, &ones, max_iter, 1e-5);
    let wpen: Vec<f64> = w0.iter().map(|v| 1.0 / (v.abs() + 0.05)).collect();
    let w = cd_lasso_w(&zt, &yt, alpha, &wpen, max_iter, 1e-5);
    let pred = predict_linear(&z, &w, 0.0);
    out(pred.into_iter().map(|v| v * ys + ym).collect())
}

fn ml_reg_lars(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 2000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let (ym, ys) = y_stats(&xy.y);
    let yz = std_y(&xy.y, ym, ys);
    let zt: Vec<Vec<f64>> = idx.iter().map(|i| z[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| yz[*i]).collect();
    let m = zt.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut active: Vec<usize> = Vec::new();
    let mut coef = vec![0.0f64; d];
    let mut resid = yt.clone();
    for _ in 0..d {
        let c: Vec<f64> = (0..d).map(|j| (0..m).map(|i| zt[i][j] * resid[i]).sum()).collect();
        let best = (0..d)
            .filter(|j| !active.contains(j))
            .max_by(|&a, &b| c[a].abs().partial_cmp(&c[b].abs()).unwrap_or(std::cmp::Ordering::Equal));
        let Some(j) = best else { break };
        if c[j].abs() < 1e-10 && active.is_empty() {
            break;
        }
        active.push(j);
        let k = active.len();
        let mut a = vec![vec![0.0; k]; k];
        let mut b = vec![0.0; k];
        for (u, &ju) in active.iter().enumerate() {
            b[u] = (0..m).map(|i| zt[i][ju] * yt[i]).sum();
            for (v, &jv) in active.iter().enumerate() {
                a[u][v] = (0..m).map(|i| zt[i][ju] * zt[i][jv]).sum();
            }
            a[u][u] += 1e-10;
        }
        let sol = solve_linear(&mut a, &mut b).unwrap_or_else(|| vec![0.0; k]);
        coef = vec![0.0; d];
        let mut pred = vec![0.0; m];
        for (u, &ju) in active.iter().enumerate() {
            coef[ju] = sol[u];
            for i in 0..m {
                pred[i] += zt[i][ju] * sol[u];
            }
        }
        for i in 0..m {
            resid[i] = yt[i] - pred[i];
        }
        if resid.iter().map(|v| v * v).sum::<f64>() < 1e-10 {
            break;
        }
    }
    let pred = predict_linear(&z, &coef, 0.0);
    out(pred.into_iter().map(|v| v * ys + ym).collect())
}

fn ml_reg_stepwise(s: &Samples, p: &Value, forward: bool) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 2000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let (ym, ys) = y_stats(&xy.y);
    let yz = std_y(&xy.y, ym, ys);
    let zt: Vec<Vec<f64>> = idx.iter().map(|i| z[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| yz[*i]).collect();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let (chosen, coef): (Vec<usize>, Vec<f64>) = if forward {
        let n_terms = (int_p(p, "n_terms", 3).max(1) as usize).min(d.max(1));
        let mut sel: Vec<usize> = Vec::new();
        while sel.len() < n_terms {
            let mut best: Option<(f64, usize)> = None;
            for j in 0..d {
                if sel.contains(&j) {
                    continue;
                }
                let mut cand = sel.clone();
                cand.push(j);
                let (rss, _) = ols_rss(&zt, &yt, &cand);
                if best.map(|(r, _)| rss < r).unwrap_or(true) {
                    best = Some((rss, j));
                }
            }
            match best {
                Some((_, j)) => sel.push(j),
                None => break,
            }
        }
        let (_, c) = ols_rss(&zt, &yt, &sel);
        (sel, c)
    } else {
        let keep = (int_p(p, "n_terms", 2).max(1) as usize).min(d);
        let mut sel: Vec<usize> = (0..d).collect();
        while sel.len() > keep {
            let mut best: Option<(f64, usize)> = None;
            for pos in 0..sel.len() {
                let mut cand = sel.clone();
                cand.remove(pos);
                let (rss, _) = ols_rss(&zt, &yt, &cand);
                if best.map(|(r, _)| rss < r).unwrap_or(true) {
                    best = Some((rss, pos));
                }
            }
            match best {
                Some((_, pos)) => {
                    sel.remove(pos);
                }
                None => break,
            }
        }
        let (_, c) = ols_rss(&zt, &yt, &sel);
        (sel, c)
    };
    let mut predz = vec![0.0; z.len()];
    for (i, row) in z.iter().enumerate() {
        predz[i] = chosen.iter().enumerate().map(|(u, &j)| row[j] * coef[u]).sum();
    }
    out(predz.into_iter().map(|v| v * ys + ym).collect())
}

fn ml_reg_gcv(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 2500).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let (ym, ys) = y_stats(&xy.y);
    let yz = std_y(&xy.y, ym, ys);
    let zt: Vec<Vec<f64>> = idx.iter().map(|i| z[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| yz[*i]).collect();
    let m = zt.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    if d == 0 || m < 3 {
        return out(vec![ym; z.len()]);
    }
    let mut g = vec![vec![0.0; d]; d];
    let mut bvec = vec![0.0; d];
    for i in 0..m {
        for j in 0..d {
            bvec[j] += zt[i][j] * yt[i];
            for k in 0..d {
                g[j][k] += zt[i][j] * zt[i][k];
            }
        }
    }
    let (vals, vecs) = jacobi_eigen(&mut g);
    let grid = [1e-4f64, 1e-3, 1e-2, 0.05, 0.1, 0.3, 1.0, 3.0, 10.0, 30.0, 100.0];
    let mut best_gcv = f64::INFINITY;
    let mut best_coef = vec![0.0; d];
    for &alpha in &grid {
        let mut coef = vec![0.0; d];
        let mut dof = 0.0;
        for c in 0..d {
            let lam = vals[c].max(0.0);
            dof += lam / (lam + alpha);
            let proj: f64 = (0..d).map(|j| vecs[j][c] * bvec[j]).sum();
            let sc = proj / (lam + alpha);
            for j in 0..d {
                coef[j] += vecs[j][c] * sc;
            }
        }
        let rss: f64 = (0..m)
            .map(|i| {
                let fit: f64 = (0..d).map(|j| zt[i][j] * coef[j]).sum();
                let e = yt[i] - fit;
                e * e
            })
            .sum();
        let denom = (1.0 - dof / m as f64).max(1e-4);
        let gcv = (rss / m as f64) / (denom * denom);
        if gcv < best_gcv {
            best_gcv = gcv;
            best_coef = coef;
        }
    }
    let pred = predict_linear(&z, &best_coef, 0.0);
    Ok(AlgoOut { values: pred.into_iter().map(|v| v * ys + ym).collect(), notes: vec![format!("GCV 岭回归 GCV={:.4}", best_gcv)] })
}

fn ml_reg_lad(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_iter = int_p(p, "max_iter", 60).clamp(5, 400) as usize;
    let max_train = int_p(p, "max_train", 2500).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let (ym, ys) = y_stats(&xy.y);
    let yz = std_y(&xy.y, ym, ys);
    let zt: Vec<Vec<f64>> = idx.iter().map(|i| z[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| yz[*i]).collect();
    let m = zt.len();
    let mut w = vec![0.0; zt.first().map(|r| r.len()).unwrap_or(0)];
    let mut b = 0.0;
    for _ in 0..max_iter {
        let pred = predict_linear(&zt, &w, b);
        let weights: Vec<f64> = (0..m).map(|i| 1.0 / (yt[i] - pred[i]).abs().max(0.01)).collect();
        match wls_fit(&zt, &yt, &weights, 1e-6) {
            Some((nw, nb)) => {
                let delta: f64 = nw.iter().zip(w.iter()).map(|(a, c)| (a - c).abs()).fold(0.0, f64::max);
                w = nw;
                b = nb;
                if delta < 1e-6 {
                    break;
                }
            }
            None => break,
        }
    }
    let pred = predict_linear(&z, &w, b);
    out(pred.into_iter().map(|v| v * ys + ym).collect())
}

fn ml_reg_poisson(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_iter = int_p(p, "max_iter", 25).clamp(3, 200) as usize;
    let max_train = int_p(p, "max_train", 2500).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let zt: Vec<Vec<f64>> = idx.iter().map(|i| z[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i].max(0.0)).collect();
    let m = zt.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut w = vec![0.0; d];
    let mut b = 0.0;
    for _ in 0..max_iter {
        let eta0 = predict_linear(&zt, &w, b);
        let mut mu = Vec::with_capacity(m);
        let mut work = Vec::with_capacity(m);
        let mut weights = Vec::with_capacity(m);
        for i in 0..m {
            let eta = eta0[i].clamp(-12.0, 12.0);
            let mv = eta.exp().clamp(1e-6, 1e8);
            mu.push(mv);
            weights.push(mv);
            work.push(eta + (yt[i] - mv) / mv);
        }
        match wls_fit(&zt, &work, &weights, 1e-4) {
            Some((nw, nb)) => {
                let delta: f64 = nw.iter().zip(w.iter()).map(|(a, c)| (a - c).abs()).fold(0.0, f64::max);
                w = nw;
                b = nb;
                if delta < 1e-5 {
                    break;
                }
            }
            None => break,
        }
    }
    let eta = predict_linear(&z, &w, b);
    out(eta.into_iter().map(|e| e.clamp(-12.0, 12.0).exp()).collect())
}

fn ts_ar(s: &Samples, p: &Value, def_order: usize) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let n = x.len();
    let ord = int_p(p, "order", def_order as i64).clamp(1, 12) as usize;
    if n <= ord + 1 {
        return out(x.clone());
    }
    let m = n - ord;
    let mut xt = vec![vec![0.0; ord]; m];
    let mut yt = vec![0.0; m];
    for i in 0..m {
        let t = i + ord;
        for j in 0..ord {
            xt[i][j] = x[t - 1 - j];
        }
        yt[i] = x[t];
    }
    let mean = mathx::mean(&x);
    let (w, b) = ridge_fit(&xt, &yt, 1e-6);
    let preds = predict_linear(&xt, &w, b);
    let mut o = vec![mean; n];
    for i in 0..m {
        o[i + ord] = preds[i];
    }
    let _ = yt;
    Ok(AlgoOut { values: o, notes: vec![format!("AR({}) 拟合值", ord)] })
}

fn ts_ma1(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let n = x.len();
    if n < 3 {
        return out(x);
    }
    let mu = mathx::mean(&x);
    let mut best_theta = 0.0;
    let mut best_sse = f64::INFINITY;
    for k in -18..=18 {
        let theta = k as f64 * 0.05;
        let mut eps = 0.0;
        let mut sse = 0.0;
        for i in 0..n {
            let pred = if i == 0 { mu } else { mu + theta * eps };
            let e = x[i] - pred;
            if i > 0 {
                sse += e * e;
            }
            eps = e;
        }
        if sse < best_sse {
            best_sse = sse;
            best_theta = theta;
        }
    }
    let mut o = vec![mu; n];
    let mut eps = 0.0;
    for i in 0..n {
        let pred = if i == 0 { mu } else { mu + best_theta * eps };
        o[i] = pred;
        eps = x[i] - pred;
    }
    Ok(AlgoOut { values: o, notes: vec![format!("MA(1) θ={:.2}", best_theta)] })
}

fn ts_gm11(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let n = x.len();
    if n < 4 {
        return out(x);
    }
    let mut cum = Vec::with_capacity(n);
    let mut acc = 0.0;
    for &v in &x {
        acc += v;
        cum.push(acc);
    }
    let (mut s11, mut s12, mut s22, mut sy, mut s1y) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for k in 1..n {
        let z = 0.5 * (cum[k] + cum[k - 1]);
        let y = x[k];
        s11 += z * z;
        s12 += z;
        s22 += 1.0;
        sy += z * y;
        s1y += y;
    }
    let det = s11 * s22 - s12 * s12;
    if det.abs() < 1e-10 {
        return out(x);
    }
    let a = (sy * s22 - s1y * s12) / det;
    let b = (s11 * s1y - s12 * sy) / det;
    if a.abs() < 1e-12 {
        return out(x);
    }
    let base = x[0] - b / a;
    let coef = 1.0 - (-a).exp();
    let mut o = Vec::with_capacity(n);
    for k in 0..n {
        let t = k as f64;
        o.push(coef * base * (-a * t).exp());
    }
    Ok(AlgoOut { values: o, notes: vec![format!("GM(1,1) a={:.4} b={:.4}", a, b)] })
}

fn ml_reg_bayes(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let alpha = num_p(p, "alpha", 1.0).max(1e-6);
    let beta = num_p(p, "beta", 1.0).max(1e-6);
    let max_train = int_p(p, "max_train", 2500).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let (ym, ys) = y_stats(&xy.y);
    let yz = std_y(&xy.y, ym, ys);
    let zt: Vec<Vec<f64>> = idx.iter().map(|i| z[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| yz[*i]).collect();
    // posterior mean of w with isotropic Gaussian prior N(0, alpha^-1 I) and noise precision beta
    // (XᵀX + (alpha/beta) I) w = Xᵀ y ; with a bias column unpenalised
    let (w, b) = ridge_diag_fit(&zt, &yt, &vec![alpha / beta; z.first().map(|r| r.len()).unwrap_or(0)]).unwrap_or((vec![0.0; zt.first().map(|r| r.len()).unwrap_or(0)], 0.0));
    let pred = predict_linear(&z, &w, b);
    out(pred.into_iter().map(|v| v * ys + ym).collect())
}

fn ml_reg_rdd(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let xs: Vec<f64> = xy.x.iter().map(|r| r[0]).collect();
    let n = xs.len();
    let sorted = sorted_v(&xs);
    let cut = mathx::quantile_sorted(&sorted, 50.0);
    let mut rows = Vec::with_capacity(n);
    for i in 0..n {
        let z = xs[i] - cut;
        rows.push(vec![z, z.max(0.0)]);
    }
    let (w, b) = ridge_fit(&rows, &xy.y, 1e-8);
    let pred = predict_linear(&rows, &w, b);
    Ok(AlgoOut { values: pred, notes: vec![format!("断点 c = {:.4}", cut)] })
}

fn ml_reg_isotonic(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let xs: Vec<f64> = xy.x.iter().map(|r| r[0]).collect();
    let n = xs.len();
    let mut ord: Vec<usize> = (0..n).collect();
    ord.sort_by(|&a, &b| xs[a].partial_cmp(&xs[b]).unwrap_or(std::cmp::Ordering::Equal));
    let mut blocks: Vec<(f64, f64, Vec<usize>)> = Vec::new(); // (sum, count, indices)
    for &i in &ord {
        blocks.push((xy.y[i], 1.0, vec![i]));
        while blocks.len() >= 2 {
            let l = blocks.len();
            let (s1, c1, _) = &blocks[l - 2];
            let (s2, c2, _) = &blocks[l - 1];
            if s1 / c1 <= s2 / c2 {
                break;
            }
            let (a, b) = (blocks.pop().unwrap(), blocks.pop().unwrap());
            let mut idxs = b.2;
            idxs.extend(a.2);
            blocks.push((b.0 + a.0, b.1 + a.1, idxs));
        }
    }
    let mut o = vec![0.0; n];
    for (sm, cnt, idxs) in blocks {
        let v = sm / cnt;
        for i in idxs {
            o[i] = v;
        }
    }
    let _ = ord;
    out(o)
}
// ---------------------------------------------------------------------------
// Binary classifiers
// ---------------------------------------------------------------------------

fn logistic_adam(z: &[Vec<f64>], y: &[f64], lr: f64, epochs: usize, l2: f64, seed: u64) -> (Vec<f64>, f64) {
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut w = vec![0.0; d];
    let mut b = 0.0;
    let (mut mw, mut vw) = (vec![0.0; d], vec![0.0; d]);
    let (mut mb, mut vb) = (0.0, 0.0);
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4144_414D);
    let mut order: Vec<usize> = (0..n).collect();
    let b1 = 0.9f64;
    let b2 = 0.999f64;
    let mut t = 0usize;
    for _ in 0..epochs {
        for i in (1..n).rev() {
            let j = rng.gen_range(0..=i);
            order.swap(i, j);
        }
        for &i in &order {
            let mut s = b;
            for j in 0..d {
                s += w[j] * z[i][j];
            }
            let err = sigmoid(s) - y[i];
            t += 1;
            let c1 = 1.0 - b1.powi(t as i32);
            let c2 = 1.0 - b2.powi(t as i32);
            for j in 0..d {
                let g = err * z[i][j] + l2 * w[j];
                mw[j] = b1 * mw[j] + (1.0 - b1) * g;
                vw[j] = b2 * vw[j] + (1.0 - b2) * g * g;
                w[j] -= lr * (mw[j] / c1) / ((vw[j] / c2).sqrt() + 1e-8);
            }
            mb = b1 * mb + (1.0 - b1) * err;
            vb = b2 * vb + (1.0 - b2) * err * err;
            b -= lr * (mb / c1) / ((vb / c2).sqrt() + 1e-8);
        }
    }
    (w, b)
}

fn logistic_momentum(z: &[Vec<f64>], y: &[f64], lr: f64, epochs: usize, l2: f64, seed: u64) -> (Vec<f64>, f64) {
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut w = vec![0.0; d];
    let mut b = 0.0;
    let mut vw = vec![0.0; d];
    let mut vb = 0.0;
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4D4F_4D45);
    let mut order: Vec<usize> = (0..n).collect();
    for _ in 0..epochs {
        for i in (1..n).rev() {
            let j = rng.gen_range(0..=i);
            order.swap(i, j);
        }
        for &i in &order {
            let mut s = b;
            for j in 0..d {
                s += w[j] * z[i][j];
            }
            let err = sigmoid(s) - y[i];
            for j in 0..d {
                vw[j] = 0.9 * vw[j] - lr * (err * z[i][j] + l2 * w[j]);
                w[j] += vw[j];
            }
            vb = 0.9 * vb - lr * err;
            b += vb;
        }
    }
    (w, b)
}

fn logistic_newton(z: &[Vec<f64>], y: &[f64], l2: f64) -> (Vec<f64>, f64) {
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut w = vec![0.0; d + 1];
    for _ in 0..25 {
        let mut g = vec![0.0; d + 1];
        let mut h = vec![vec![0.0; d + 1]; d + 1];
        for i in 0..n {
            let mut eta = w[d];
            for j in 0..d {
                eta += w[j] * z[i][j];
            }
            let p = sigmoid(eta).clamp(1e-9, 1.0 - 1e-9);
            let err = p - y[i];
            let wt = (p * (1.0 - p)).max(1e-6);
            for j in 0..d {
                g[j] += err * z[i][j];
            }
            g[d] += err;
            for j in 0..=d {
                let xj = if j == d { 1.0 } else { z[i][j] };
                for k in j..=d {
                    let xk = if k == d { 1.0 } else { z[i][k] };
                    h[j][k] += wt * xj * xk;
                }
            }
        }
        for j in 0..d {
            g[j] += l2 * w[j];
            h[j][j] += l2;
        }
        h[d][d] += 1e-6;
        for j in 0..=d {
            for k in 0..j {
                h[j][k] = h[k][j];
            }
        }
        match solve_linear(&mut h.clone(), &mut g.clone()) {
            Some(step) => {
                let mut mx = 0.0f64;
                for j in 0..=d {
                    w[j] -= step[j];
                    mx = mx.max(step[j].abs());
                }
                if mx < 1e-8 {
                    break;
                }
            }
            None => break,
        }
    }
    (w[..d].to_vec(), w[d])
}

fn logistic_weighted(z: &[Vec<f64>], y: &[f64], lr: f64, epochs: usize, l2: f64, seed: u64) -> (Vec<f64>, f64) {
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let n1 = y.iter().filter(|v| **v > 0.5).count().max(1) as f64;
    let n0 = (n - n1 as usize).max(1) as f64;
    let cw: Vec<f64> = y.iter().map(|v| if *v > 0.5 { n as f64 / (2.0 * n1) } else { n as f64 / (2.0 * n0) }).collect();
    let mut w = vec![0.0; d];
    let mut b = 0.0;
    let mut rng = StdRng::seed_from_u64(seed ^ 0x5745_4947);
    let mut order: Vec<usize> = (0..n).collect();
    for _ in 0..epochs {
        for i in (1..n).rev() {
            let j = rng.gen_range(0..=i);
            order.swap(i, j);
        }
        for &i in &order {
            let mut s = b;
            for j in 0..d {
                s += w[j] * z[i][j];
            }
            let err = cw[i] * (sigmoid(s) - y[i]);
            for j in 0..d {
                w[j] -= lr * (err * z[i][j] + l2 * w[j]);
            }
            b -= lr * err;
        }
    }
    (w, b)
}

fn passive_aggressive(z: &[Vec<f64>], y: &[f64], c: f64, epochs: usize, seed: u64) -> (Vec<f64>, f64) {
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let c = c.max(0.05);
    let mut w = vec![0.0; d];
    let mut b = 0.0;
    let mut rng = StdRng::seed_from_u64(seed ^ 0x5041_0001);
    let mut order: Vec<usize> = (0..n).collect();
    for _ in 0..epochs {
        for i in (1..n).rev() {
            let j = rng.gen_range(0..=i);
            order.swap(i, j);
        }
        for &i in &order {
            let ysign = if y[i] > 0.5 { 1.0 } else { -1.0 };
            let mut s = b;
            for j in 0..d {
                s += w[j] * z[i][j];
            }
            let loss = 1.0 - ysign * s;
            if loss > 0.0 {
                let norm2: f64 = z[i].iter().map(|v| v * v).sum::<f64>() + 1.0;
                let tau = (loss / (norm2 + 1.0 / (2.0 * c))).min(c);
                for j in 0..d {
                    w[j] += tau * ysign * z[i][j];
                }
                b += tau * ysign;
            }
        }
    }
    (w, b)
}

fn averaged_perceptron(z: &[Vec<f64>], y: &[f64], lr: f64, epochs: usize, seed: u64) -> (Vec<f64>, f64) {
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut w = vec![0.0; d];
    let mut b = 0.0;
    let (mut aw, mut ab) = (vec![0.0; d], 0.0);
    let mut count = 0.0f64;
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4150_4552);
    let mut order: Vec<usize> = (0..n).collect();
    let lr = lr.max(0.01);
    for _ in 0..epochs {
        for i in (1..n).rev() {
            let j = rng.gen_range(0..=i);
            order.swap(i, j);
        }
        for &i in &order {
            let ysign = if y[i] > 0.5 { 1.0 } else { -1.0 };
            let mut s = b;
            for j in 0..d {
                s += w[j] * z[i][j];
            }
            if ysign * s <= 0.0 {
                for j in 0..d {
                    w[j] += lr * ysign * z[i][j];
                }
                b += lr * ysign;
            }
            for j in 0..d {
                aw[j] += w[j];
            }
            ab += b;
            count += 1.0;
        }
    }
    if count > 0.0 {
        (aw.iter().map(|v| v / count).collect(), ab / count)
    } else {
        (w, b)
    }
}

fn linear_svc_local(z: &[Vec<f64>], y: &[f64], c: f64, lr: f64, epochs: usize, l2: f64, seed: u64) -> (Vec<f64>, f64) {
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let c = c.max(0.05);
    let mut w = vec![0.0; d];
    let mut b = 0.0;
    let mut rng = StdRng::seed_from_u64(seed ^ 0x5356_4300);
    let mut order: Vec<usize> = (0..n).collect();
    for _ in 0..epochs {
        for i in (1..n).rev() {
            let j = rng.gen_range(0..=i);
            order.swap(i, j);
        }
        let step = lr / (1.0 + 0.01 * c);
        for &i in &order {
            let ysign = if y[i] > 0.5 { 1.0 } else { -1.0 };
            let mut s = b;
            for j in 0..d {
                s += w[j] * z[i][j];
            }
            let mut gw: Vec<f64> = w.iter().map(|v| l2 * v).collect();
            let mut gb = 0.0;
            if ysign * s < 1.0 {
                for j in 0..d {
                    gw[j] -= c * ysign * z[i][j];
                }
                gb = -c * ysign;
            }
            for j in 0..d {
                w[j] -= step * gw[j];
            }
            b -= step * gb;
        }
    }
    (w, b)
}

fn clf_basis(s: &Samples, p: &Value, kind: u8, opt: u8, def_lr: f64) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let lr = num_p(p, "lr", def_lr);
    let epochs = int_p(p, "epochs", 200).clamp(5, 3000) as usize;
    let l2 = num_p(p, "l2", 0.001);
    let l1 = num_p(p, "l1", 0.0);
    let seed = int_p(p, "seed", 42) as u64;
    let max_train = int_p(p, "max_train", 1500).max(20) as usize;
    let ord = int_p(p, "order", 4).clamp(1, 12) as usize;
    let (z, _xm, _xs) = standardize(&xy.x);
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let rff = if kind == 8 {
        Some(make_rff(d, int_p(p, "features", 24).clamp(2, 200) as usize, num_p(p, "gamma", 0.5).max(1e-6), seed))
    } else {
        None
    };
    let bz: Vec<Vec<f64>> = z.iter().map(|row| expand_row(row, kind, ord, rff.as_ref())).collect();
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xtr: Vec<Vec<f64>> = idx.iter().map(|i| bz[*i].clone()).collect();
    let ytr: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { 0.0 }).collect();
    let (w, b) = match opt {
        1 => logistic_adam(&xtr, &ytr, lr, epochs, l2, seed),
        2 => logistic_momentum(&xtr, &ytr, lr, epochs, l2, seed),
        3 => logistic_newton(&xtr, &ytr, l2),
        4 => logistic_weighted(&xtr, &ytr, lr, epochs, l2, seed),
        5 => passive_aggressive(&xtr, &ytr, num_p(p, "c", 1.0), epochs, seed),
        6 => averaged_perceptron(&xtr, &ytr, lr, epochs, seed),
        7 => linear_svc_local(&xtr, &ytr, num_p(p, "c", 1.0), lr, epochs, l2, seed),
        _ => logistic_fit(&xtr, &ytr, lr, epochs, l2, l1, seed, true),
    };
    let probs = logistic_scores(&bz, &w, b);
    Ok(AlgoOut { values: probs, notes: Vec::new() })
}

fn mat_inv(a: &[Vec<f64>]) -> Option<Vec<Vec<f64>>> {
    let d = a.len();
    let mut inv = vec![vec![0.0; d]; d];
    for col in 0..d {
        let mut m = a.to_vec();
        let mut b = vec![0.0; d];
        b[col] = 1.0;
        let x = solve_linear(&mut m, &mut b)?;
        for r in 0..d {
            inv[r][col] = x[r];
        }
    }
    Some(inv)
}

fn quad_form(m: &[Vec<f64>], diff: &[f64]) -> f64 {
    let d = diff.len();
    let mut s = 0.0;
    for i in 0..d {
        let mut row = 0.0;
        for j in 0..d {
            row += m[i][j] * diff[j];
        }
        s += diff[i] * row;
    }
    s
}

/// Discriminant family: 0 Mahalanobis, 1 cosine centroid, 2 shrunken LDA, 3 regularised QDA, 4 soft voting, 5 bagged logistic.
fn clf_discriminant(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 1500).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let n = z.len();
    let ybin: Vec<f64> = xy.y.iter().map(|v| if *v > 0.5 { 1.0 } else { 0.0 }).collect();
    let (mut n1, mut n0) = (0usize, 0usize);
    let (mut mu1, mut mu0) = (vec![0.0; d], vec![0.0; d]);
    for &i in &idx {
        if ybin[i] > 0.5 {
            n1 += 1;
            for j in 0..d {
                mu1[j] += z[i][j];
            }
        } else {
            n0 += 1;
            for j in 0..d {
                mu0[j] += z[i][j];
            }
        }
    }
    for j in 0..d {
        mu1[j] /= n1.max(1) as f64;
        mu0[j] /= n0.max(1) as f64;
    }
    let cov_of = |mu: &[f64], want: f64| -> Vec<Vec<f64>> {
        let mut c = vec![vec![0.0; d]; d];
        let mut cnt = 0usize;
        for &i in &idx {
            if (ybin[i] > 0.5) == (want > 0.5) {
                cnt += 1;
                for a in 0..d {
                    for b in 0..d {
                        c[a][b] += (z[i][a] - mu[a]) * (z[i][b] - mu[b]);
                    }
                }
            }
        }
        for a in 0..d {
            for b in 0..d {
                c[a][b] /= (cnt.saturating_sub(1)).max(1) as f64;
            }
        }
        c
    };
    let prior = (n1 as f64 + 1.0) / (n1 + n0 + 2) as f64;
    let log_prior = (prior / (1.0 - prior)).ln();
    let lam = num_p(p, "shrink", 0.2).clamp(0.0, 1.0);
    let mut o = Vec::with_capacity(n);
    match kind {
        0 | 2 => {
            let c0 = cov_of(&mu0, 0.0);
            let c1 = cov_of(&mu1, 1.0);
            let mut pool = vec![vec![0.0; d]; d];
            for a in 0..d {
                for b in 0..d {
                    pool[a][b] = ((n0.saturating_sub(1)) as f64 * c0[a][b] + (n1.saturating_sub(1)) as f64 * c1[a][b]) / (n0 + n1).saturating_sub(2).max(1) as f64;
                }
            }
            if kind == 2 {
                let l = if lam == 0.0 { 0.2 } else { lam };
                let avg_diag: f64 = (0..d).map(|j| pool[j][j]).sum::<f64>() / d.max(1) as f64;
                for a in 0..d {
                    for b in 0..d {
                        pool[a][b] *= 1.0 - l * 0.5;
                    }
                    pool[a][a] += l * avg_diag.max(1e-6);
                }
            } else {
                for j in 0..d {
                    pool[j][j] += 1e-4;
                }
            }
            let inv = mat_inv(&pool).unwrap_or_else(|| {
                let mut e = vec![vec![0.0; d]; d];
                for j in 0..d {
                    e[j][j] = 1.0;
                }
                e
            });
            for row in &z {
                let d1: Vec<f64> = (0..d).map(|j| row[j] - mu1[j]).collect();
                let d0: Vec<f64> = (0..d).map(|j| row[j] - mu0[j]).collect();
                let logit = log_prior - 0.5 * (quad_form(&inv, &d1) - quad_form(&inv, &d0));
                o.push(sigmoid(logit));
            }
        }
        1 => {
            for row in &z {
                let dot1: f64 = (0..d).map(|j| row[j] * mu1[j]).sum();
                let dot0: f64 = (0..d).map(|j| row[j] * mu0[j]).sum();
                let nr = row.iter().map(|v| v * v).sum::<f64>().sqrt().max(EPS);
                let n1v = mu1.iter().map(|v| v * v).sum::<f64>().sqrt().max(EPS);
                let n0v = mu0.iter().map(|v| v * v).sum::<f64>().sqrt().max(EPS);
                let diff = dot1 / (nr * n1v) - dot0 / (nr * n0v);
                o.push(sigmoid(4.0 * diff + log_prior));
            }
        }
        3 => {
            let mut c0 = cov_of(&mu0, 0.0);
            let mut c1 = cov_of(&mu1, 1.0);
            for a in 0..d {
                c0[a][a] += lam.max(0.05);
                c1[a][a] += lam.max(0.05);
            }
            let inv0 = mat_inv(&c0).unwrap_or_else(|| {
                let mut e = vec![vec![0.0; d]; d];
                for j in 0..d {
                    e[j][j] = 1.0;
                }
                e
            });
            let inv1 = mat_inv(&c1).unwrap_or_else(|| {
                let mut e = vec![vec![0.0; d]; d];
                for j in 0..d {
                    e[j][j] = 1.0;
                }
                e
            });
            for row in &z {
                let d1: Vec<f64> = (0..d).map(|j| row[j] - mu1[j]).collect();
                let d0: Vec<f64> = (0..d).map(|j| row[j] - mu0[j]).collect();
                let logit = log_prior - 0.5 * (quad_form(&inv1, &d1) - quad_form(&inv0, &d0));
                o.push(sigmoid(logit));
            }
        }
        4 => {
            // soft voting: linear logistic + Gaussian naive Bayes + cosine centroid
            let xtr: Vec<Vec<f64>> = idx.iter().map(|i| z[*i].clone()).collect();
            let ytr: Vec<f64> = idx.iter().map(|i| ybin[*i]).collect();
            let (w, b) = logistic_fit(&xtr, &ytr, 0.1, 200, 0.001, 0.0, 42, true);
            let pl = logistic_scores(&z, &w, b);
            // Gaussian NB
            let (mut v1, mut v0) = (vec![1.0; d], vec![1.0; d]);
            for j in 0..d {
                let mut s1 = 0.0;
                let mut s0 = 0.0;
                for &i in &idx {
                    if ybin[i] > 0.5 {
                        s1 += (z[i][j] - mu1[j]).powi(2);
                    } else {
                        s0 += (z[i][j] - mu0[j]).powi(2);
                    }
                }
                v1[j] = (s1 / n1.max(1) as f64).max(0.05);
                v0[j] = (s0 / n0.max(1) as f64).max(0.05);
            }
            for row in &z {
                let mut l1 = log_prior;
                let mut l0 = -log_prior;
                for j in 0..d {
                    l1 += -0.5 * ((row[j] - mu1[j]).powi(2) / v1[j] + v1[j].ln());
                    l0 += -0.5 * ((row[j] - mu0[j]).powi(2) / v0[j] + v0[j].ln());
                }
                let pg = sigmoid(l1 - l0);
                let dot1: f64 = (0..d).map(|j| row[j] * mu1[j]).sum();
                let dot0: f64 = (0..d).map(|j| row[j] * mu0[j]).sum();
                let nr = row.iter().map(|v| v * v).sum::<f64>().sqrt().max(EPS);
                let c1v = dot1 / (nr * mu1.iter().map(|v| v * v).sum::<f64>().sqrt().max(EPS));
                let c0v = dot0 / (nr * mu0.iter().map(|v| v * v).sum::<f64>().sqrt().max(EPS));
                let pc = sigmoid(4.0 * (c1v - c0v));
                o.push((pl[o.len()] + pg + pc) / 3.0);
            }
        }
        _ => {
            // bagged logistic regression (5 bootstrap members)
            let m = 5usize;
            let mut acc = vec![0.0; n];
            for t in 0..m {
                let mut brng = StdRng::seed_from_u64(1000 + t as u64);
                let mlen = idx.len().max(2);
                let mut xtr = Vec::with_capacity(mlen);
                let mut ytr = Vec::with_capacity(mlen);
                for _ in 0..mlen {
                    let pick_i = idx[brng.gen_range(0..idx.len())];
                    xtr.push(z[pick_i].clone());
                    ytr.push(ybin[pick_i]);
                }
                let (w, b) = logistic_fit(&xtr, &ytr, 0.1, 150, 0.001, 0.0, 77 + t as u64, true);
                let pr = logistic_scores(&z, &w, b);
                for i in 0..n {
                    acc[i] += pr[i];
                }
            }
            for i in 0..n {
                o.push(acc[i] / m as f64);
            }
        }
    }
    Ok(AlgoOut { values: o, notes: Vec::new() })
}

fn clf_bernoulli_nb(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 1500).max(20) as usize;
    let thr = num_p(p, "threshold", 0.0);
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let (mut n1, mut n0) = (0usize, 0usize);
    let (mut c1, mut c0) = (vec![0.0; d], vec![0.0; d]);
    for &i in &idx {
        let pos = xy.y[i] > 0.5;
        if pos {
            n1 += 1;
        } else {
            n0 += 1;
        }
        for j in 0..d {
            if xy.x[i][j] > thr {
                if pos {
                    c1[j] += 1.0;
                } else {
                    c0[j] += 1.0;
                }
            }
        }
    }
    let prior = (n1 as f64 + 1.0) / (n1 + n0 + 2) as f64;
    let mut o = Vec::with_capacity(xy.x.len());
    for row in &xy.x {
        let mut l1 = prior.ln();
        let mut l0 = (1.0 - prior).ln();
        for j in 0..d {
            let p1 = (c1[j] + 1.0) / (n1 as f64 + 2.0);
            let p0 = (c0[j] + 1.0) / (n0 as f64 + 2.0);
            if row[j] > thr {
                l1 += p1.ln();
                l0 += p0.ln();
            } else {
                l1 += (1.0 - p1).ln();
                l0 += (1.0 - p0).ln();
            }
        }
        o.push(sigmoid(l1 - l0));
    }
    Ok(AlgoOut { values: o, notes: Vec::new() })
}

fn clf_multinomial_nb(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 1500).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let alpha = 1.0f64;
    let (mut n1, mut n0) = (0usize, 0usize);
    let (mut s1, mut s0) = (vec![0.0; d], vec![0.0; d]);
    for &i in &idx {
        let pos = xy.y[i] > 0.5;
        if pos {
            n1 += 1;
        } else {
            n0 += 1;
        }
        for j in 0..d {
            let v = xy.x[i][j].max(0.0);
            if pos {
                s1[j] += v;
            } else {
                s0[j] += v;
            }
        }
    }
    let t1: f64 = s1.iter().sum::<f64>() + alpha * d as f64;
    let t0: f64 = s0.iter().sum::<f64>() + alpha * d as f64;
    let prior = (n1 as f64 + 1.0) / (n1 + n0 + 2) as f64;
    let mut o = Vec::with_capacity(xy.x.len());
    for row in &xy.x {
        let mut l1 = prior.ln();
        let mut l0 = (1.0 - prior).ln();
        for j in 0..d {
            let v = row[j].max(0.0);
            l1 += v * ((s1[j] + alpha) / t1).ln();
            l0 += v * ((s0[j] + alpha) / t0).ln();
        }
        o.push(sigmoid(l1 - l0));
    }
    Ok(AlgoOut { values: o, notes: Vec::new() })
}

fn build_entropy_tree(x: &[Vec<f64>], y: &[f64], idx: &[usize], max_depth: usize, min_leaf: usize, max_thr: usize) -> Vec<TreeNode> {
    fn entropy(p: f64) -> f64 {
        if p <= 0.0 || p >= 1.0 {
            0.0
        } else {
            -p * p.ln() - (1.0 - p) * (1.0 - p).ln()
        }
    }
    fn rec(x: &[Vec<f64>], y: &[f64], idx: &[usize], depth: usize, max_depth: usize, min_leaf: usize, max_thr: usize, nodes: &mut Vec<TreeNode>) -> usize {
        let n = idx.len();
        let pos = idx.iter().filter(|i| y[**i] > 0.5).count() as f64;
        let p = if n > 0 { pos / n as f64 } else { 0.0 };
        let leaf_id = nodes.len();
        nodes.push(TreeNode { feature: 0, thr: 0.0, left: 0, right: 0, value: p, leaf: true });
        if depth >= max_depth || n < min_leaf * 2 || entropy(p) < 1e-9 {
            return leaf_id;
        }
        let d = x.first().map(|r| r.len()).unwrap_or(0);
        let base = entropy(p) * n as f64;
        let (mut best_gain, mut bf, mut bt) = (0.0f64, 0usize, 0.0f64);
        let mut found = false;
        for f in 0..d {
            let mut vals: Vec<f64> = idx.iter().map(|i| x[*i][f]).collect();
            vals.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let step = (vals.len() / max_thr.max(1)).max(1);
            let mut counts: Vec<usize> = Vec::new();
            let mut k = step;
            while k < vals.len() {
                if vals[k] > vals[k - 1] {
                    counts.push(k);
                }
                k += step;
            }
            for cut in counts {
                let thr = 0.5 * (vals[cut] + vals[cut - 1]);
                let (mut nl, mut pl) = (0usize, 0usize);
                for &i in idx {
                    if x[i][f] <= thr {
                        nl += 1;
                        if y[i] > 0.5 {
                            pl += 1;
                        }
                    }
                }
                let nr = n - nl;
                if nl < min_leaf || nr < min_leaf {
                    continue;
                }
                let e = nl as f64 * entropy(pl as f64 / nl as f64)
                    + nr as f64 * entropy((pos - pl as f64) / nr as f64);
                let gain = base - e;
                if gain > best_gain {
                    best_gain = gain;
                    bf = f;
                    bt = thr;
                    found = true;
                }
            }
        }
        if !found || best_gain <= 1e-9 {
            return leaf_id;
        }
        let li: Vec<usize> = idx.iter().copied().filter(|i| x[*i][bf] <= bt).collect();
        let ri: Vec<usize> = idx.iter().copied().filter(|i| x[*i][bf] > bt).collect();
        if li.is_empty() || ri.is_empty() {
            return leaf_id;
        }
        let l = rec(x, y, &li, depth + 1, max_depth, min_leaf, max_thr, nodes);
        let r = rec(x, y, &ri, depth + 1, max_depth, min_leaf, max_thr, nodes);
        nodes[leaf_id] = TreeNode { feature: bf, thr: bt, left: l, right: r, value: p, leaf: false };
        leaf_id
    }
    let mut nodes = Vec::new();
    rec(x, y, idx, 0, max_depth, min_leaf, max_thr, &mut nodes);
    nodes
}

fn tree_leaf_index(nodes: &[TreeNode], row: &[f64]) -> usize {
    let mut cur = 0usize;
    let mut guard = 0usize;
    while !nodes[cur].leaf && guard < 256 {
        cur = if row[nodes[cur].feature] <= nodes[cur].thr { nodes[cur].left } else { nodes[cur].right };
        guard += 1;
    }
    cur
}

fn clf_entropy_tree(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_depth = int_p(p, "max_depth", 4).clamp(1, 12) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 10000) as usize;
    let max_thr = int_p(p, "max_thresholds", 16).clamp(2, 64) as usize;
    let max_train = int_p(p, "max_train", 1500).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let ybin: Vec<f64> = xy.y.iter().map(|v| if *v > 0.5 { 1.0 } else { 0.0 }).collect();
    let tree = build_entropy_tree(&z, &ybin, &idx, max_depth, min_leaf, max_thr);
    let o: Vec<f64> = z.iter().map(|row| predict_cart(&tree, row)).collect();
    Ok(AlgoOut { values: o, notes: vec![format!("熵决策树节点数 {}", tree.len())] })
}

fn clf_adaboost(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n_est = int_p(p, "n_estimators", 20).clamp(1, 200) as usize;
    let max_train = int_p(p, "max_train", 1200).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let m = idx.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let ys: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { -1.0 }).collect();
    let mut w = vec![1.0 / m as f64; m];
    let mut models: Vec<(usize, f64, f64, f64)> = Vec::new(); // feature, thr, polarity, alpha
    for _ in 0..n_est {
        let mut best: Option<(f64, usize, f64, f64)> = None;
        for f in 0..d {
            let mut vals: Vec<f64> = (0..m).map(|i| z[idx[i]][f]).collect();
            vals.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let thrs = [0.15f64, 0.3, 0.5, 0.7, 0.85];
            for q in thrs {
                let thr = mathx::quantile_sorted(&vals, q * 100.0);
                for pol in [1.0f64, -1.0] {
                    let mut err = 0.0;
                    for i in 0..m {
                        let pred = if pol * (z[idx[i]][f] - thr) > 0.0 { 1.0 } else { -1.0 };
                        if pred != ys[i] {
                            err += w[i];
                        }
                    }
                    if best.map(|(e, _, _, _)| err < e).unwrap_or(true) {
                        best = Some((err, f, thr, pol));
                    }
                }
            }
        }
        let Some((err, f, thr, pol)) = best else { break };
        if err >= 0.5 - 1e-9 {
            break;
        }
        let alpha = (0.5 * ((1.0 - err) / err.max(1e-9)).ln()).clamp(0.05, 5.0);
        for i in 0..m {
            let pred = if pol * (z[idx[i]][f] - thr) > 0.0 { 1.0 } else { -1.0 };
            w[i] *= (-alpha * ys[i] * pred).exp();
        }
        let sw: f64 = w.iter().sum();
        if sw > 0.0 {
            for wi in w.iter_mut() {
                *wi /= sw;
            }
        }
        models.push((f, thr, pol, alpha));
    }
    let mut o = Vec::with_capacity(z.len());
    for row in &z {
        let mut score = 0.0;
        for &(f, thr, pol, alpha) in &models {
            let pred = if pol * (row[f] - thr) > 0.0 { 1.0 } else { -1.0 };
            score += alpha * pred;
        }
        o.push(sigmoid(2.0 * score));
    }
    Ok(AlgoOut { values: o, notes: vec![format!("AdaBoost 基学习器 {}", models.len())] })
}

fn clf_xgb(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n_est = int_p(p, "n_estimators", 25).clamp(1, 200) as usize;
    let lr = num_p(p, "learning_rate", 0.1).clamp(0.005, 1.0);
    let max_depth = int_p(p, "max_depth", 2).clamp(1, 6) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 10000) as usize;
    let max_thr = int_p(p, "max_thresholds", 8).clamp(2, 32) as usize;
    let lambda = num_p(p, "l2", 1.0).max(0.0);
    let max_train = int_p(p, "max_train", 1000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let ybin: Vec<f64> = xy.y.iter().map(|v| if *v > 0.5 { 1.0 } else { 0.0 }).collect();
    let n = z.len();
    let mut logit = vec![0.0f64; n];
    let mut rounds = 0usize;
    for _ in 0..n_est {
        let p_now: Vec<f64> = logit.iter().map(|v| sigmoid(*v)).collect();
        let g: Vec<f64> = (0..n).map(|i| ybin[i] - p_now[i]).collect();
        let h: Vec<f64> = (0..n).map(|i| (p_now[i] * (1.0 - p_now[i])).max(1e-6)).collect();
        let mut tree = build_cart(&z, &g, &idx, 0, max_depth, min_leaf, max_thr);
        let mut gs = vec![0.0; tree.len()];
        let mut hs = vec![0.0; tree.len()];
        for &i in &idx {
            let leaf = tree_leaf_index(&tree, &z[i]);
            if leaf < tree.len() {
                gs[leaf] += g[i];
                hs[leaf] += h[i];
            }
        }
        for (k, node) in tree.iter_mut().enumerate() {
            if node.leaf {
                node.value = -lr * gs[k] / (hs[k] + lambda);
            }
        }
        for i in 0..n {
            logit[i] += predict_cart(&tree, &z[i]);
        }
        rounds += 1;
    }
    let o: Vec<f64> = logit.iter().map(|v| sigmoid(v.clamp(-30.0, 30.0))).collect();
    Ok(AlgoOut { values: o, notes: vec![format!("二阶梯度提升 {} 轮", rounds)] })
}

fn clf_random_subspace(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n_trees = int_p(p, "n_trees", 12).clamp(1, 80) as usize;
    let max_depth = int_p(p, "max_depth", 5).clamp(1, 10) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 10000) as usize;
    let max_feat = num_p(p, "max_features", 0.7).clamp(0.1, 1.0);
    let max_thr = int_p(p, "max_thresholds", 8).clamp(2, 32) as usize;
    let max_train = int_p(p, "max_train", 1000).max(20) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let ybin: Vec<f64> = xy.y.iter().map(|v| if *v > 0.5 { 1.0 } else { 0.0 }).collect();
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let kf = ((d as f64 * max_feat).round() as usize).clamp(1, d.max(1));
    let mut forest: Vec<(Vec<TreeNode>, Vec<usize>)> = Vec::new();
    for t in 0..n_trees {
        let mut frng = StdRng::seed_from_u64(seed * 31 + t as u64);
        let mut feats: Vec<usize> = (0..d).collect();
        for i in (1..d).rev() {
            let j = frng.gen_range(0..=i);
            feats.swap(i, j);
        }
        feats.truncate(kf);
        let sub: Vec<Vec<f64>> = z.iter().map(|row| feats.iter().map(|&f| row[f]).collect()).collect();
        let mut boot: Vec<usize> = Vec::with_capacity(idx.len());
        for _ in 0..idx.len() {
            boot.push(idx[frng.gen_range(0..idx.len())]);
        }
        let tree = build_cart(&sub, &ybin, &boot, 0, max_depth, min_leaf, max_thr);
        forest.push((tree, feats));
    }
    let mut o = vec![0.0; n];
    for (tree, feats) in &forest {
        for i in 0..n {
            let row: Vec<f64> = feats.iter().map(|&f| z[i][f]).collect();
            o[i] += predict_cart(tree, &row);
        }
    }
    for v in o.iter_mut() {
        *v /= forest.len().max(1) as f64;
    }
    Ok(AlgoOut { values: o, notes: vec![format!("随机子空间 {} 棵树", forest.len())] })
}

fn clf_oner(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 2000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let ybin: Vec<f64> = xy.y.iter().map(|v| if *v > 0.5 { 1.0 } else { 0.0 }).collect();
    let mut best = (0.0f64, 0usize, 0.0f64); // accuracy, feature, threshold
    for f in 0..d {
        let mut vals: Vec<f64> = idx.iter().map(|i| xy.x[*i][f]).collect();
        vals.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let mut cands = vec![mathx::quantile_sorted(&vals, 50.0)];
        for q in [0.2f64, 0.35, 0.65, 0.8] {
            cands.push(mathx::quantile_sorted(&vals, q * 100.0));
        }
        for thr in cands {
            for orient in 0..2 {
                let mut correct = 0usize;
                for &i in &idx {
                    let left = xy.x[i][f] <= thr;
                    let pred = if orient == 0 { if left { 0.0 } else { 1.0 } } else if left { 1.0 } else { 0.0 };
                    if (pred - ybin[i]).abs() < 0.5 {
                        correct += 1;
                    }
                }
                let acc = correct as f64 / idx.len() as f64;
                if acc > best.0 {
                    let thr_signed = if orient == 0 { thr } else { -thr };
                    best = (acc, f, thr_signed);
                }
            }
        }
    }
    let (_, f, thr) = best;
    let o: Vec<f64> = xy.x.iter().map(|row| {
        let left = row[f] <= thr.abs();
        let pred = if thr >= 0.0 { if left { 0.0 } else { 1.0 } } else if left { 1.0 } else { 0.0 };
        pred
    }).collect();
    Ok(AlgoOut { values: o, notes: vec![format!("OneR 规则：特征 {} 阈值 {:.4}", f, thr.abs())] })
}

fn clf_zeror(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let prior = xy.y.iter().filter(|v| **v > 0.5).count() as f64 / xy.y.len().max(1) as f64;
    out(vec![prior; xy.y.len()])
}

fn clf_radius_nb(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let radius = num_p(p, "radius", 1.5).max(0.05);
    let max_train = int_p(p, "max_train", 600).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let prior = xy.y.iter().filter(|v| **v > 0.5).count() as f64 / xy.y.len().max(1) as f64;
    let r2 = radius * radius;
    let mut o = Vec::with_capacity(z.len());
    for row in &z {
        let (mut num, mut den) = (0.0, 0.0);
        for &r in &idx {
            let d2: f64 = row.iter().zip(z[r].iter()).map(|(a, b)| (a - b) * (a - b)).sum();
            if d2 <= r2 {
                num += if xy.y[r] > 0.5 { 1.0 } else { 0.0 };
                den += 1.0;
            }
        }
        o.push(if den > 0.0 { num / den } else { prior });
    }
    Ok(AlgoOut { values: o, notes: vec![format!("半径近邻（r = {}）", radius)] })
}
// ---------------------------------------------------------------------------
// Unsupervised, anomaly scores and projection methods
// ---------------------------------------------------------------------------

fn ml_lof(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let k = int_p(p, "k", 5).clamp(2, 50) as usize;
    let max_ref = int_p(p, "ref_size", 400).clamp(20, 600) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let ref_idx = subset_idx(xy.x.len(), max_ref, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let m = ref_idx.len();
    let kk = k.min(m.saturating_sub(1)).max(1);
    let dist = |a: usize, b: usize| -> f64 { z[a].iter().zip(z[b].iter()).map(|(u, v)| (u - v) * (u - v)).sum::<f64>().sqrt() };
    let mut kdist = vec![0.0; m];
    for (a, &ia) in ref_idx.iter().enumerate() {
        let mut ds: Vec<f64> = (0..m).filter(|&b| b != a).map(|b| dist(ia, ref_idx[b])).collect();
        ds.sort_by(|u, v| u.partial_cmp(v).unwrap_or(std::cmp::Ordering::Equal));
        if ds.is_empty() {
            kdist[a] = 0.0;
        } else {
            let pos = (kk - 1).min(ds.len().saturating_sub(1));
            kdist[a] = ds[pos];
        }
    }
    // precompute reachability-based lrd for reference points
    let mut lrd_ref = vec![0.0; m];
    for (a, &ia) in ref_idx.iter().enumerate() {
        let mut ds: Vec<(f64, usize)> = (0..m).filter(|&b| b != a).map(|b| (dist(ia, ref_idx[b]), b)).collect();
        ds.sort_by(|u, v| u.0.partial_cmp(&v.0).unwrap_or(std::cmp::Ordering::Equal));
        let mut sum = 0.0;
        for &(d, b) in ds.iter().take(kk) {
            sum += kdist[b].max(d);
        }
        lrd_ref[a] = kk as f64 / sum.max(EPS);
    }
    let mut o = Vec::with_capacity(z.len());
    for i in 0..z.len() {
        let mut ds: Vec<(f64, usize)> = (0..m).map(|b| (dist(i, ref_idx[b]), b)).collect();
        ds.sort_by(|u, v| u.0.partial_cmp(&v.0).unwrap_or(std::cmp::Ordering::Equal));
        let mut sum = 0.0;
        let mut lrd_sum = 0.0;
        let take = kk.min(ds.len());
        for &(d, b) in ds.iter().take(take) {
            sum += kdist[b].max(d);
            lrd_sum += lrd_ref[b];
        }
        let lrd_q = take as f64 / sum.max(EPS);
        let lof = if lrd_q > EPS { (lrd_sum / take.max(1) as f64) / lrd_q } else { 1.0 };
        o.push(lof);
    }
    Ok(AlgoOut { values: o, notes: vec![format!("LOF k={}（参考集 {}）", kk, m)] })
}

struct IsoNode {
    split: f64,
    left: usize,
    right: usize,
    size: usize,
    leaf: bool,
}

fn iso_build(vals: &[f64], idx: &[usize], depth: usize, max_depth: usize, rng: &mut StdRng, nodes: &mut Vec<IsoNode>) -> usize {
    let id = nodes.len();
    nodes.push(IsoNode { split: 0.0, left: 0, right: 0, size: idx.len(), leaf: true });
    if depth >= max_depth || idx.len() <= 1 {
        return id;
    }
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for &i in idx {
        lo = lo.min(vals[i]);
        hi = hi.max(vals[i]);
    }
    if !(hi - lo > EPS) {
        return id;
    }
    let split = lo + rng.gen::<f64>() * (hi - lo);
    let left: Vec<usize> = idx.iter().copied().filter(|&i| vals[i] < split).collect();
    let right: Vec<usize> = idx.iter().copied().filter(|&i| vals[i] >= split).collect();
    if left.is_empty() || right.is_empty() {
        return id;
    }
    let l = iso_build(vals, &left, depth + 1, max_depth, rng, nodes);
    let r = iso_build(vals, &right, depth + 1, max_depth, rng, nodes);
    nodes[id] = IsoNode { split, left: l, right: r, size: idx.len(), leaf: false };
    id
}

fn iso_path(nodes: &[IsoNode], x: f64) -> f64 {
    let mut cur = 0usize;
    let mut depth = 0.0;
    let mut guard = 0usize;
    while !nodes[cur].leaf && guard < 128 {
        cur = if x < nodes[cur].split { nodes[cur].left } else { nodes[cur].right };
        depth += 1.0;
        guard += 1;
    }
    let sz = nodes[cur].size;
    depth + if sz > 1 {
        let m = (sz - 1) as f64;
        2.0 * (m.ln() + 0.5772) - 2.0 * m / sz as f64
    } else {
        0.0
    }
}

fn ml_iforest(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let n = x.len();
    let trees = int_p(p, "n_trees", 20).clamp(1, 200) as usize;
    let sample_size = int_p(p, "sample_size", 128).clamp(8, 512) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let s = sample_size.min(n.max(2));
    let max_depth = ((s as f64).log2().ceil() as usize).max(1);
    let mut avg_depth = vec![0.0f64; n];
    let mut rng = StdRng::seed_from_u64(seed);
    for _ in 0..trees {
        let mut subset: Vec<usize> = (0..n).collect();
        for i in (1..n).rev() {
            let j = rng.gen_range(0..=i);
            subset.swap(i, j);
        }
        subset.truncate(s);
        let mut nodes = Vec::new();
        iso_build(&x, &subset, 0, max_depth, &mut rng, &mut nodes);
        for i in 0..n {
            avg_depth[i] += iso_path(&nodes, x[i]);
        }
    }
    let cn = if s > 1 { 2.0 * ((s - 1) as f64).ln() + 0.5772 - 2.0 * (s - 1) as f64 / s as f64 } else { 1.0 };
    let o: Vec<f64> = avg_depth.iter().map(|d| {
        let e = d / trees as f64;
        (2.0f64).powf(-(e / cn.max(EPS)))
    }).collect();
    Ok(AlgoOut { values: o, notes: vec![format!("孤立森林 {} 棵树，子样本 {}", trees, s)] })
}

fn gather_near(z: &[Vec<f64>], ref_idx: &[usize], q: &[f64], k: usize) -> Vec<(f64, usize)> {
    let mut ds: Vec<(f64, usize)> = ref_idx
        .iter()
        .map(|&r| {
            let d2: f64 = q.iter().zip(z[r].iter()).map(|(a, b)| (a - b) * (a - b)).sum();
            (d2.sqrt(), r)
        })
        .collect();
    ds.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    ds.truncate(k);
    ds
}

fn ml_kdist(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let (z, _xm, _xs) = standardize(&xy.x);
    let k = int_p(p, "k", 5).clamp(1, 50) as usize;
    let max_ref = int_p(p, "ref_size", 400).clamp(20, 600) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let ref_idx = subset_idx(z.len(), max_ref, &mut rng, false);
    let kk = k.min(ref_idx.len()).max(1);
    let o: Vec<f64> = z.iter().map(|row| gather_near(&z, &ref_idx, row, kk).last().map(|v| v.0).unwrap_or(0.0)).collect();
    Ok(AlgoOut { values: o, notes: vec![format!("DBSCAN k-dist（k={}）", kk)] })
}

fn ml_gmm_resp(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let n = x.len();
    if n < 4 {
        return out(vec![0.5; n]);
    }
    let sorted = sorted_v(&x);
    let mut mu = [mathx::quantile_sorted(&sorted, 25.0), mathx::quantile_sorted(&sorted, 75.0)];
    let v0 = mathx::variance(&x, 1).max(1e-6);
    let mut var = [v0, v0];
    let mut w = [0.5f64, 0.5];
    let iters = int_p(p, "max_iter", 50).clamp(5, 300) as usize;
    let mut resp0 = vec![0.5; n];
    for _ in 0..iters {
        for i in 0..n {
            let p0 = w[0] * mathx::norm_pdf((x[i] - mu[0]) / var[0].sqrt()) / var[0].sqrt();
            let p1 = w[1] * mathx::norm_pdf((x[i] - mu[1]) / var[1].sqrt()) / var[1].sqrt();
            resp0[i] = if p0 + p1 > EPS { p0 / (p0 + p1) } else { 0.5 };
        }
        let s0: f64 = resp0.iter().sum();
        let s1: f64 = n as f64 - s0;
        if s0 < 1e-6 || s1 < 1e-6 {
            break;
        }
        let m0: f64 = (0..n).map(|i| resp0[i] * x[i]).sum::<f64>() / s0;
        let m1: f64 = (0..n).map(|i| (1.0 - resp0[i]) * x[i]).sum::<f64>() / s1;
        let v0n: f64 = (0..n).map(|i| resp0[i] * (x[i] - m0).powi(2)).sum::<f64>() / s0;
        let v1n: f64 = (0..n).map(|i| (1.0 - resp0[i]) * (x[i] - m1).powi(2)).sum::<f64>() / s1;
        mu = [m0, m1];
        var = [v0n.max(1e-6), v1n.max(1e-6)];
        w = [s0 / n as f64, s1 / n as f64];
    }
    // posterior probability of the component with the larger mean
    let o: Vec<f64> = if mu[1] >= mu[0] { resp0.iter().map(|v| 1.0 - v).collect() } else { resp0 };
    Ok(AlgoOut { values: o, notes: vec![format!("GMM 两成分：μ=({:.3}, {:.3})", mu[0], mu[1])] })
}

fn ml_dpc(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let n = x.len();
    let sigma = num_p(p, "sigma", 0.5).max(0.01) * mathx::std_dev(&x, 1).max(EPS);
    let max_ref = int_p(p, "ref_size", 400).clamp(20, 800) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let ref_idx = subset_idx(n, max_ref, &mut rng, false);
    let inv = 1.0 / (2.0 * sigma * sigma);
    let o: Vec<f64> = x.iter().map(|&v| ref_idx.iter().map(|&r| (-(v - x[r]).powi(2) * inv).exp()).sum::<f64>() / ref_idx.len().max(1) as f64).collect();
    Ok(AlgoOut { values: o, notes: vec![format!("DPC 局部密度（σ={:.4}）", sigma)] })
}

fn ml_proj(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n = xy.x.len();
    let (z, _xm, _xs) = standardize(&xy.x);
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    if n == 0 || d == 0 {
        return out(Vec::new());
    }
    match kind {
        2 => {
            // Fisher discriminant projection
            let ybin: Vec<f64> = xy.y.iter().map(|v| if *v > 0.5 { 1.0 } else { 0.0 }).collect();
            let n1: f64 = ybin.iter().sum::<f64>();
            let n0 = n as f64 - n1;
            let (mut mu1, mut mu0) = (vec![0.0; d], vec![0.0; d]);
            for i in 0..n {
                for j in 0..d {
                    if ybin[i] > 0.5 {
                        mu1[j] += z[i][j];
                    } else {
                        mu0[j] += z[i][j];
                    }
                }
            }
            for j in 0..d {
                mu1[j] /= n1.max(1.0);
                mu0[j] /= n0.max(1.0);
            }
            let mut sw = vec![vec![0.0; d]; d];
            for i in 0..n {
                let mu = if ybin[i] > 0.5 { &mu1 } else { &mu0 };
                for a in 0..d {
                    for b in 0..d {
                        sw[a][b] += (z[i][a] - mu[a]) * (z[i][b] - mu[b]);
                    }
                }
            }
            for a in 0..d {
                for b in 0..d {
                    sw[a][b] /= n.max(1) as f64;
                }
                sw[a][a] += 1e-3;
            }
            let mut diff: Vec<f64> = (0..d).map(|j| mu1[j] - mu0[j]).collect();
            let w = solve_linear(&mut sw, &mut diff).unwrap_or_else(|| vec![0.0; d]);
            out(z.iter().map(|row| row.iter().zip(w.iter()).map(|(a, b)| a * b).sum()).collect())
        }
        3 => {
            // first PLS latent score
            let (ym, ys) = y_stats(&xy.y);
            let yz = std_y(&xy.y, ym, ys);
            let mut w = vec![0.0; d];
            for j in 0..d {
                w[j] = (0..n).map(|i| z[i][j] * yz[i]).sum::<f64>();
            }
            let norm: f64 = w.iter().map(|v| v * v).sum::<f64>().sqrt().max(EPS);
            for v in w.iter_mut() {
                *v /= norm;
            }
            out(z.iter().map(|row| row.iter().zip(w.iter()).map(|(a, b)| a * b).sum()).collect())
        }
        4 => {
            // random projection onto one Gaussian direction
            let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x5250_524F);
            let w: Vec<f64> = (0..d).map(|_| n01(&mut rng) / (d as f64).sqrt()).collect();
            out(z.iter().map(|row| row.iter().zip(w.iter()).map(|(a, b)| a * b).sum()).collect())
        }
        _ => {
            // PCA projection / reconstruction error
            let k = int_p(p, "n_components", 1).clamp(1, d as i64) as usize;
            let mut cov = vec![vec![0.0; d]; d];
            for row in &z {
                for a in 0..d {
                    for b in 0..d {
                        cov[a][b] += row[a] * row[b];
                    }
                }
            }
            for a in 0..d {
                for b in 0..d {
                    cov[a][b] /= n as f64;
                }
            }
            let (vals, vecs) = jacobi_eigen(&mut cov);
            let mut ord: Vec<usize> = (0..d).collect();
            ord.sort_by(|a, b| vals[*b].partial_cmp(&vals[*a]).unwrap_or(std::cmp::Ordering::Equal));
            if kind == 0 {
                let comp = ord[0];
                out(z.iter().map(|row| (0..d).map(|j| row[j] * vecs[j][comp]).sum()).collect())
            } else {
                out(z
                    .iter()
                    .map(|row| {
                        let mut rec = vec![0.0; d];
                        for &comp in ord.iter().take(k) {
                            let t: f64 = (0..d).map(|j| row[j] * vecs[j][comp]).sum();
                            for j in 0..d {
                                rec[j] += t * vecs[j][comp];
                            }
                        }
                        (0..d).map(|j| (row[j] - rec[j]).powi(2)).sum::<f64>().sqrt()
                    })
                    .collect())
            }
        }
    }
}

fn ml_maha(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let (z, _xm, _xs) = standardize(&xy.x);
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    if n == 0 || d == 0 {
        return out(Vec::new());
    }
    let mut cov = vec![vec![0.0; d]; d];
    for row in &z {
        for a in 0..d {
            for b in 0..d {
                cov[a][b] += row[a] * row[b];
            }
        }
    }
    for a in 0..d {
        for b in 0..d {
            cov[a][b] /= n as f64;
        }
        cov[a][a] += 1e-4;
    }
    let inv = mat_inv(&cov).unwrap_or_else(|| {
        let mut e = vec![vec![0.0; d]; d];
        for j in 0..d {
            e[j][j] = 1.0;
        }
        e
    });
    out(z.iter().map(|row| quad_form(&inv, row).max(0.0).sqrt()).collect())
}

fn ml_knn_dist(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let (z, _xm, _xs) = standardize(&xy.x);
    let k = int_p(p, "k", 5).clamp(1, 50) as usize;
    let max_ref = int_p(p, "ref_size", 300).clamp(20, 500) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let ref_idx = subset_idx(z.len(), max_ref, &mut rng, false);
    let o: Vec<f64> = z
        .iter()
        .map(|row| {
            let near = gather_near(&z, &ref_idx, row, k.min(ref_idx.len()).max(1));
            near.iter().map(|v| v.0).sum::<f64>() / near.len().max(1) as f64
        })
        .collect();
    Ok(AlgoOut { values: o, notes: vec![format!("kNN 距离异常分数（k={}）", k)] })
}

fn ml_kde(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let n = x.len();
    let bw = num_p(p, "bw", 1.0).max(0.02);
    let sd = mathx::std_dev(&x, 1).max(EPS);
    let h = bw * sd * (n as f64).powf(-0.2);
    let max_ref = int_p(p, "ref_size", 600).clamp(20, 1200) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let ref_idx = subset_idx(n, max_ref, &mut rng, false);
    let inv = 1.0 / h.max(EPS);
    let o: Vec<f64> = x
        .iter()
        .map(|&v| {
            let s: f64 = ref_idx.iter().map(|&r| mathx::norm_pdf((v - x[r]) * inv)).sum();
            s * inv / ref_idx.len().max(1) as f64
        })
        .collect();
    Ok(AlgoOut { values: o, notes: vec![format!("高斯核密度估计 h={:.4}", h)] })
}

fn ml_radius_reg(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let radius = num_p(p, "radius", 1.5).max(0.05);
    let max_train = int_p(p, "max_train", 500).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let (z, _xm, _xs) = standardize(&xy.x);
    let gm = mathx::mean(&xy.y);
    let r2 = radius * radius;
    let o: Vec<f64> = z
        .iter()
        .map(|row| {
            let (mut num, mut den) = (0.0, 0.0);
            for &r in &idx {
                let d2: f64 = row.iter().zip(z[r].iter()).map(|(a, b)| (a - b) * (a - b)).sum();
                if d2 <= r2 {
                    num += xy.y[r];
                    den += 1.0;
                }
            }
            if den > 0.0 {
                num / den
            } else {
                gm
            }
        })
        .collect();
    out(o)
}

fn ml_knn_median(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let (z, _xm, _xs) = standardize(&xy.x);
    let k = int_p(p, "k", 5).clamp(1, 50) as usize;
    let max_ref = int_p(p, "ref_size", 500).clamp(20, 600) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let ref_idx = subset_idx(z.len(), max_ref, &mut rng, false);
    let kk = k.min(ref_idx.len()).max(1);
    let o: Vec<f64> = z
        .iter()
        .map(|row| {
            let near = gather_near(&z, &ref_idx, row, kk);
            let ys: Vec<f64> = near.iter().map(|v| xy.y[v.1]).collect();
            med_v(&ys)
        })
        .collect();
    Ok(AlgoOut { values: o, notes: vec![format!("KNN 中位数回归（k={}）", kk)] })
}

fn ml_qrf(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n_trees = int_p(p, "n_trees", 16).clamp(1, 80) as usize;
    let tau = num_p(p, "tau", 0.5).clamp(0.02, 0.98);
    let max_depth = int_p(p, "max_depth", 4).clamp(1, 10) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 8).clamp(1, 10000) as usize;
    let max_thr = int_p(p, "max_thresholds", 8).clamp(2, 32) as usize;
    let max_train = int_p(p, "max_train", 600).max(20) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let (z, _xm, _xs) = standardize(&xy.x);
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut rng = StdRng::seed_from_u64(seed);
    let base_idx = subset_idx(n, max_train, &mut rng, false);
    let mut preds: Vec<Vec<f64>> = vec![Vec::with_capacity(n_trees); n];
    let mut built = 0usize;
    for t in 0..n_trees {
        let mut trng = StdRng::seed_from_u64(seed * 17 + t as u64);
        let mut feats: Vec<usize> = (0..d).collect();
        for i in (1..d).rev() {
            let j = trng.gen_range(0..=i);
            feats.swap(i, j);
        }
        feats.truncate(((d as f64).sqrt().ceil() as usize).clamp(1, d.max(1)));
        let sub: Vec<Vec<f64>> = z.iter().map(|row| feats.iter().map(|&f| row[f]).collect()).collect();
        let mut boot: Vec<usize> = Vec::with_capacity(base_idx.len());
        for _ in 0..base_idx.len() {
            boot.push(base_idx[trng.gen_range(0..base_idx.len())]);
        }
        let tree = build_cart(&sub, &xy.y, &boot, 0, max_depth, min_leaf, max_thr);
        for i in 0..n {
            let row: Vec<f64> = feats.iter().map(|&f| z[i][f]).collect();
            preds[i].push(predict_cart(&tree, &row));
        }
        built += 1;
    }
    let o: Vec<f64> = preds
        .iter_mut()
        .map(|v| {
            v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let idx = ((v.len().saturating_sub(1)) as f64 * tau).round() as usize;
            v[idx.min(v.len().saturating_sub(1))]
        })
        .collect();
    Ok(AlgoOut { values: o, notes: vec![format!("分位数回归森林 {} 棵树 τ={}", built, tau)] })
}

fn ml_rff_ridge_clf(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let seed = int_p(p, "seed", 42) as u64;
    let (z, _xm, _xs) = standardize(&xy.x);
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let rff = make_rff(d, int_p(p, "features", 24).clamp(2, 200) as usize, num_p(p, "gamma", 0.5).max(1e-6), seed);
    let bz: Vec<Vec<f64>> = z.iter().map(|row| expand_row(row, 8, 4, Some(&rff))).collect();
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), int_p(p, "max_train", 1200).max(20) as usize, &mut rng, false);
    let xtr: Vec<Vec<f64>> = idx.iter().map(|i| bz[*i].clone()).collect();
    let ytr: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { 0.0 }).collect();
    let (w, b) = ridge_fit(&xtr, &ytr, num_p(p, "alpha", 0.01).max(0.0));
    let s_all = predict_linear(&bz, &w, b);
    out(s_all.into_iter().map(|v| sigmoid(4.0 * (v - 0.5))).collect())
}

fn ml_poly_ridge_clf(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let seed = int_p(p, "seed", 42) as u64;
    let (z, _xm, _xs) = standardize(&xy.x);
    let bz: Vec<Vec<f64>> = z.iter().map(|row| expand_row(row, 0, 4, None)).collect();
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), int_p(p, "max_train", 1500).max(20) as usize, &mut rng, false);
    let xtr: Vec<Vec<f64>> = idx.iter().map(|i| bz[*i].clone()).collect();
    let ytr: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { 0.0 }).collect();
    let (w, b) = ridge_fit(&xtr, &ytr, num_p(p, "alpha", 0.5).max(0.0));
    let s_all = predict_linear(&bz, &w, b);
    out(s_all.into_iter().map(|v| sigmoid(4.0 * (v - 0.5))).collect())
}
// ===========================================================================
// NEURAL NETWORKS (+30): MLP activation variants, kernel networks, committees,
// Hopfield energy and spiking neuron models.
// ===========================================================================

fn act_f(a: u8, z: f64) -> f64 {
    match a {
        0 => z.tanh(),
        1 => z.max(0.0),
        2 => sigmoid(z),
        3 => {
            if z > 30.0 {
                z
            } else {
                (1.0 + z.exp()).ln()
            }
        }
        4 => z * sigmoid(z),
        5 => z * sigmoid(1.702 * z),
        6 => {
            if z > 0.0 {
                z
            } else {
                z.exp() - 1.0
            }
        }
        7 => z / (1.0 + z.abs()),
        8 => z.sin(),
        _ => {
            if z > 0.0 {
                z
            } else {
                0.01 * z
            }
        }
    }
}

fn act_d(a: u8, z: f64) -> f64 {
    match a {
        0 => {
            let t = z.tanh();
            1.0 - t * t
        }
        1 => {
            if z > 0.0 {
                1.0
            } else {
                0.0
            }
        }
        2 => {
            let s = sigmoid(z);
            s * (1.0 - s)
        }
        3 => sigmoid(z),
        4 => {
            let s = sigmoid(z);
            s + z * s * (1.0 - s)
        }
        5 => {
            let s = sigmoid(1.702 * z);
            s * (1.0 + 1.702 * z * (1.0 - s))
        }
        6 => {
            if z > 0.0 {
                1.0
            } else {
                z.exp()
            }
        }
        7 => {
            let d = 1.0 + z.abs();
            1.0 / (d * d)
        }
        8 => z.cos(),
        _ => {
            if z > 0.0 {
                1.0
            } else {
                0.01
            }
        }
    }
}

/// Train a 1- or 2-hidden-layer MLP by per-sample SGD and return predictions for all rows.
fn mlp_core(
    z: &[Vec<f64>],
    target: &[f64],
    idx_in: &[usize],
    hidden: usize,
    lr: f64,
    epochs: usize,
    l2: f64,
    act: u8,
    two: bool,
    seed: u64,
    out_prob: bool,
) -> Vec<f64> {
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut rng = StdRng::seed_from_u64(seed ^ ((act as u64) << 8) ^ if out_prob { 0x9001 } else { 0x1009 });
    let mut idx: Vec<usize> = idx_in.to_vec();
    let xa = (1.0 / d.max(1) as f64).sqrt();
    let xb = (1.0 / hidden.max(1) as f64).sqrt();
    let mut w1: Vec<Vec<f64>> = (0..hidden).map(|_| (0..d).map(|_| n01(&mut rng) * xa).collect()).collect();
    let mut b1 = vec![0.0; hidden];
    let mut w2: Vec<Vec<f64>> = (0..hidden).map(|_| (0..hidden).map(|_| n01(&mut rng) * xb).collect()).collect();
    let mut b2 = vec![0.0; hidden];
    let mut w3: Vec<f64> = (0..hidden).map(|_| n01(&mut rng) * xb).collect();
    let mut b3 = 0.0f64;
    for _ in 0..epochs {
        for i in (1..idx.len()).rev() {
            let j = rng.gen_range(0..=i);
            idx.swap(i, j);
        }
        for &i in &idx {
            let x = &z[i];
            let mut a1 = vec![0.0; hidden];
            let mut h1 = vec![0.0; hidden];
            for u in 0..hidden {
                let mut s = b1[u];
                for j in 0..d {
                    s += w1[u][j] * x[j];
                }
                a1[u] = s;
                h1[u] = act_f(act, s);
            }
            let mut a2 = vec![0.0; hidden];
            let mut h2 = vec![0.0; hidden];
            if two {
                for u in 0..hidden {
                    let mut s = b2[u];
                    for j in 0..hidden {
                        s += w2[u][j] * h1[j];
                    }
                    a2[u] = s;
                    h2[u] = act_f(act, s);
                }
            }
            let top: &Vec<f64> = if two { &h2 } else { &h1 };
            let atop: &Vec<f64> = if two { &a2 } else { &a1 };
            let mut outv = b3;
            for u in 0..hidden {
                outv += w3[u] * top[u];
            }
            let pred = if out_prob { sigmoid(outv.clamp(-30.0, 30.0)) } else { outv };
            let err = pred - target[i];
            if !err.is_finite() {
                continue;
            }
            let d_top: Vec<f64> = (0..hidden).map(|u| err * w3[u] * act_d(act, atop[u])).collect();
            if two {
                let d1: Vec<f64> = (0..hidden)
                    .map(|j| {
                        let mut s = 0.0;
                        for u in 0..hidden {
                            s += d_top[u] * w2[u][j];
                        }
                        s * act_d(act, a1[j])
                    })
                    .collect();
                for u in 0..hidden {
                    for j in 0..hidden {
                        w2[u][j] -= lr * (d_top[u] * h1[j] + l2 * w2[u][j]);
                    }
                    b2[u] -= lr * d_top[u];
                }
                for u in 0..hidden {
                    for j in 0..d {
                        w1[u][j] -= lr * (d1[u] * x[j] + l2 * w1[u][j]);
                    }
                    b1[u] -= lr * d1[u];
                }
            } else {
                for u in 0..hidden {
                    for j in 0..d {
                        w1[u][j] -= lr * (d_top[u] * x[j] + l2 * w1[u][j]);
                    }
                    b1[u] -= lr * d_top[u];
                }
            }
            for u in 0..hidden {
                w3[u] -= lr * (err * top[u] + l2 * w3[u]);
            }
            b3 -= lr * err;
        }
    }
    let mut out = Vec::with_capacity(n);
    for row in z {
        let mut h1 = vec![0.0; hidden];
        for u in 0..hidden {
            let mut s = b1[u];
            for j in 0..d {
                s += w1[u][j] * row[j];
            }
            h1[u] = act_f(act, s);
        }
        let top: Vec<f64> = if two {
            (0..hidden)
                .map(|u| {
                    let mut s = b2[u];
                    for j in 0..hidden {
                        s += w2[u][j] * h1[j];
                    }
                    act_f(act, s)
                })
                .collect()
        } else {
            h1
        };
        let mut outv = b3;
        for u in 0..hidden {
            outv += w3[u] * top[u];
        }
        out.push(if out_prob { sigmoid(outv.clamp(-30.0, 30.0)) } else { outv });
    }
    out
}

fn nn_mlp(s: &Samples, p: &Value, act: u8, layers: u8, out_prob: bool) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let hidden = int_p(p, "hidden", 12).clamp(1, 64) as usize;
    let lr = num_p(p, "lr", if out_prob { 0.15 } else { 0.05 });
    let epochs = int_p(p, "epochs", 120).clamp(5, 800) as usize;
    let l2 = num_p(p, "l2", 1e-4).max(0.0);
    let seed = int_p(p, "seed", 42) as u64;
    let max_train = int_p(p, "max_train", 800).clamp(20, 3000) as usize;
    let (z, _xm, _xs) = standardize(&xy.x);
    let n = z.len();
    if n == 0 {
        return out(Vec::new());
    }
    let (ym, ys) = y_stats(&xy.y);
    let target: Vec<f64> = if out_prob {
        xy.y.iter().map(|v| if *v > 0.5 { 1.0 } else { 0.0 }).collect()
    } else {
        std_y(&xy.y, ym, ys)
    };
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4D4C_5000);
    let idx = subset_idx(n, max_train, &mut rng, false);
    let raw = mlp_core(&z, &target, &idx, hidden, lr, epochs, l2, act, layers >= 2, seed, out_prob);
    let o: Vec<f64> = if out_prob { raw } else { raw.into_iter().map(|v| v * ys + ym).collect() };
    Ok(AlgoOut { values: o, notes: Vec::new() })
}

fn nn_committee(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let hidden = int_p(p, "hidden", 10).clamp(1, 48) as usize;
    let lr = num_p(p, "lr", 0.05);
    let epochs = int_p(p, "epochs", 100).clamp(5, 600) as usize;
    let l2 = num_p(p, "l2", 1e-4).max(0.0);
    let seed = int_p(p, "seed", 42) as u64;
    let members = int_p(p, "members", 5).clamp(2, 12) as usize;
    let max_train = int_p(p, "max_train", 600).clamp(20, 2000) as usize;
    let (z, _xm, _xs) = standardize(&xy.x);
    let n = z.len();
    if n == 0 {
        return out(Vec::new());
    }
    let (ym, ys) = y_stats(&xy.y);
    let target = std_y(&xy.y, ym, ys);
    let mut rng = StdRng::seed_from_u64(seed ^ 0x434F_4D4D);
    let idx = subset_idx(n, max_train, &mut rng, false);
    let mut acc = vec![0.0; n];
    for m in 0..members {
        let raw = mlp_core(&z, &target, &idx, hidden, lr, epochs, l2, 0, false, seed + 101 * m as u64, false);
        for i in 0..n {
            acc[i] += raw[i] * ys + ym;
        }
    }
    for v in acc.iter_mut() {
        *v /= members as f64;
    }
    Ok(AlgoOut { values: acc, notes: vec![format!("神经网络委员会（{} 个成员平均）", members)] })
}

fn kridge(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n = xy.x.len();
    let (z, _xm, _xs) = standardize(&xy.x);
    if n == 0 {
        return out(Vec::new());
    }
    let max_ref = int_p(p, "max_train", 100).clamp(4, 220) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64);
    let ref_idx = subset_idx(n, max_ref, &mut rng, false);
    let m = ref_idx.len();
    let alpha = num_p(p, "alpha", 0.01).max(1e-8);
    let gamma = num_p(p, "gamma", 1.0).max(1e-6);
    let c = num_p(p, "c", 1.0).max(1e-6);
    let degree = int_p(p, "degree", 2).clamp(1, 6) as i32;
    let (ym, ys) = y_stats(&xy.y);
    let yz = std_y(&xy.y, ym, ys);
    let dot = |a: &[f64], b: &[f64]| -> f64 { a.iter().zip(b.iter()).map(|(u, v)| u * v).sum() };
    let kf = |a: &[f64], b: &[f64]| -> f64 {
        let d2: f64 = a.iter().zip(b.iter()).map(|(u, v)| (u - v) * (u - v)).sum();
        let r = d2.sqrt();
        let dp = dot(a, b);
        match kind {
            0 => (d2 + c * c).sqrt(),
            1 => 1.0 / (d2 + c * c).sqrt(),
            2 => {
                if d2 > 1e-14 {
                    0.5 * d2 * d2.ln()
                } else {
                    0.0
                }
            }
            3 => {
                let s = 1.0 / gamma;
                (5.0 * r * s).cos() * (-(r * r * s * s) / 2.0).exp()
            }
            4 => (gamma * dp + c).tanh(),
            5 => (gamma * dp + c).powi(degree),
            6 => {
                let l1: f64 = a.iter().zip(b.iter()).map(|(u, v)| (u - v).abs()).sum();
                (-l1 / gamma).exp()
            }
            7 => {
                let na = dot(a, a).max(EPS).sqrt();
                let nb = dot(b, b).max(EPS).sqrt();
                dp / (na * nb)
            }
            _ => 1.0 / (1.0 + gamma * d2),
        }
    };
    let mut km = vec![vec![0.0; m]; m];
    for i in 0..m {
        for j in 0..m {
            km[i][j] = kf(&z[ref_idx[i]], &z[ref_idx[j]]);
        }
        km[i][i] += alpha;
    }
    let mut rhs: Vec<f64> = ref_idx.iter().map(|i| yz[*i]).collect();
    let coef = solve_linear(&mut km, &mut rhs).ok_or_else(|| AppError::algo("核岭方程求解失败"))?;
    let o: Vec<f64> = z
        .iter()
        .map(|row| {
            let s: f64 = ref_idx.iter().enumerate().map(|(j, &r)| coef[j] * kf(row, &z[r])).sum();
            s * ys + ym
        })
        .collect();
    Ok(AlgoOut { values: o, notes: vec![format!("核岭回归（{} 个中心）", m)] })
}

fn nn_hopfield(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let _ = p;
    let d = s.cols.len();
    let n = s.cols.iter().map(|c| c.len()).min().unwrap_or(0);
    if d == 0 {
        return Err(AppError::algo("Hopfield 能量至少需要 1 个输入变量"));
    }
    // Hebbian weight matrix W = (1/n) Σ x_t x_tᵀ with zero diagonal
    let mut w = vec![vec![0.0; d]; d];
    for t in 0..n {
        for a in 0..d {
            for b in 0..d {
                if a != b {
                    w[a][b] += s.cols[a][t] * s.cols[b][t] / n.max(1) as f64;
                }
            }
        }
    }
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let mut e = 0.0;
        for a in 0..d {
            let mut row = 0.0;
            for b in 0..d {
                row += w[a][b] * s.cols[b][i];
            }
            e -= s.cols[a][i] * row;
        }
        o.push(0.5 * e);
    }
    Ok(AlgoOut { values: o, notes: vec!["Hopfield 能量 E = -½ xᵀWx（Hebbian W）".into()] })
}

fn nn_lif_rate(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let (v_th, tau_m, t_ref, r_m) = (1.0f64, 10.0f64, 2.0f64, 1.0f64);
    out(x
        .into_iter()
        .map(|v| {
            let cur = (v * r_m).clamp(-50.0, 50.0);
            if cur <= v_th {
                0.0
            } else {
                1.0 / (t_ref + tau_m * (cur / (cur - v_th)).ln()).max(1e-6)
            }
        })
        .collect())
}

fn spike_izhikevich(current: f64) -> f64 {
    let i = current.clamp(-20.0, 20.0);
    let (a, b, c, d) = (0.02f64, 0.2f64, -65.0f64, 8.0f64);
    let mut v = -65.0f64;
    let mut u = b * v;
    let mut spikes = 0.0;
    for _ in 0..120 {
        let dv = 0.5 * (0.04 * v * v + 5.0 * v + 140.0 - u + i);
        u += a * (b * v - u);
        v += dv;
        if !v.is_finite() {
            break;
        }
        if v >= 30.0 {
            spikes += 1.0;
            v = c;
            u += d;
        }
    }
    spikes
}

fn spike_fhn(current: f64) -> f64 {
    let i = current.clamp(-2.0, 3.0);
    let (a, b, tau) = (0.7f64, 0.8f64, 12.5f64);
    let (mut v, mut w) = (-1.2f64, -0.5f64);
    let mut spikes = 0.0;
    let mut above = false;
    for _ in 0..240 {
        let dv = v - v * v * v / 3.0 - w + i;
        let dw = (v + a - b * w) / tau;
        v += 0.25 * dv;
        w += 0.25 * dw;
        if !v.is_finite() {
            break;
        }
        if v > 1.0 && !above {
            spikes += 1.0;
        }
        above = v > 1.0;
    }
    spikes
}

fn spike_hr(current: f64) -> f64 {
    let i = current.clamp(0.0, 3.5);
    let (a, b, c, d, r, s_h, xr) = (1.0f64, 3.0f64, 1.0f64, 5.0f64, 0.006f64, 4.0f64, -1.6f64);
    let (mut x, mut y, mut z) = (-1.6f64, -10.0f64, 1.0f64);
    let mut spikes = 0.0;
    let mut above = false;
    for _ in 0..800 {
        let dx = y - a * x * x * x + b * x * x - z + i;
        let dy = c - d * x * x - y;
        let dz = r * (s_h * (x - xr) - z);
        x += 0.05 * dx;
        y += 0.05 * dy;
        z += 0.05 * dz;
        if !x.is_finite() || !y.is_finite() || !z.is_finite() {
            break;
        }
        if x > 1.0 && !above {
            spikes += 1.0;
        }
        above = x > 1.0;
    }
    spikes
}

fn nn_spiking(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let vals: Vec<f64> = match kind {
        0 => x.iter().map(|&v| spike_izhikevich(v)).collect(),
        1 => x.iter().map(|&v| spike_fhn(v)).collect(),
        2 => x.iter().map(|&v| spike_hr(v)).collect(),
        3 => {
            // quadratic integrate-and-fire steady-state rate
            x.iter()
                .map(|&v| {
                    let i = v.clamp(-20.0, 20.0);
                    if i > 1.0 {
                        (2.0 * (i - 1.0)).sqrt()
                    } else {
                        0.0
                    }
                })
                .collect()
        }
        _ => {
            // discrete integrate-and-fire spike count over 40 steps
            x.iter()
                .map(|&v| {
                    let i = v.clamp(-5.0, 5.0);
                    let mut mem = 0.0f64;
                    let mut spikes = 0.0;
                    for _ in 0..40 {
                        mem += i * 0.1;
                        if mem >= 1.0 {
                            spikes += 1.0;
                            mem -= 1.0;
                        }
                        if mem < 0.0 {
                            mem = 0.0;
                        }
                    }
                    spikes
                })
                .collect()
        }
    };
    out(vals)
}
// ===========================================================================
// EVALUATION & NUMERICS (+10)
// ===========================================================================

fn eval_cols(s: &Samples, p: &Value) -> (Vec<Vec<f64>>, Vec<usize>) {
    // returns selected columns and their indices in s.cols
    let want = arr_str(p, "criteria_cols");
    let mut cols = Vec::new();
    let mut idxs = Vec::new();
    if want.is_empty() {
        for (j, c) in s.cols.iter().enumerate() {
            cols.push(c.clone());
            idxs.push(j);
        }
    } else {
        for nm in &want {
            if let Some(pos) = s.names.iter().position(|n| n == nm) {
                cols.push(s.cols[pos].clone());
                idxs.push(pos);
            }
        }
    }
    (cols, idxs)
}

fn eval_cost_mask(s: &Samples, p: &Value, idxs: &[usize]) -> Vec<bool> {
    let cost = arr_str(p, "cost_cols");
    idxs.iter().map(|j| cost.iter().any(|c| s.names.get(*j).map(|n| n == c).unwrap_or(false))).collect()
}

fn eval_weights(p: &Value, d: usize) -> Vec<f64> {
    let w = crate::algo::arr_num(p, "weights").unwrap_or_default();
    if w.len() == d {
        let s: f64 = w.iter().map(|v| v.abs()).sum();
        if s > EPS {
            return w.iter().map(|v| v.abs() / s).collect();
        }
    }
    vec![1.0 / d.max(1) as f64; d]
}

fn eva_gra_core(cols: &[Vec<f64>], cost: &[bool], weights: &[f64], n: usize, rho: f64) -> Vec<f64> {
    let d = cols.len();
    let mut deltas = vec![vec![0.0; d]; n];
    for j in 0..d {
        let c = &cols[j];
        let mut lo = f64::INFINITY;
        let mut hi = f64::NEG_INFINITY;
        for &v in c.iter().take(n) {
            if v.is_finite() {
                lo = lo.min(v);
                hi = hi.max(v);
            }
        }
        let range = (hi - lo).max(EPS);
        let refv = if cost[j] { lo } else { hi };
        for i in 0..n {
            deltas[i][j] = (c[i] - refv).abs() / range;
        }
    }
    let mut dmin = f64::INFINITY;
    let mut dmax = 0.0f64;
    for i in 0..n {
        for j in 0..d {
            dmin = dmin.min(deltas[i][j]);
            dmax = dmax.max(deltas[i][j]);
        }
    }
    let mut o = Vec::with_capacity(n);
    for i in 0..n {
        let mut s = 0.0;
        for j in 0..d {
            s += weights[j] * (dmin + rho * dmax) / (deltas[i][j] + rho * dmax + EPS);
        }
        o.push(s);
    }
    o
}

fn eva_vikor(s: &Samples, p: &Value, kind: u8) -> AppResult<AlgoOut> {
    let (cols, idxs) = eval_cols(s, p);
    let d = cols.len();
    if d == 0 {
        return Err(AppError::algo("综合评价至少需要 1 个指标列"));
    }
    let n = cols.iter().map(|c| c.len()).min().unwrap_or(0);
    let cost = eval_cost_mask(s, p, &idxs);
    let w = eval_weights(p, d);
    match kind {
        0 => {
            // GRA
            out(eva_gra_core(&cols, &cost, &w, n, 0.5))
        }
        1 => {
            // fuzzy comprehensive evaluation (weighted-average operator on min-max memberships)
            let mut mem = vec![vec![0.0; d]; n];
            for j in 0..d {
                let mut lo = f64::INFINITY;
                let mut hi = f64::NEG_INFINITY;
                for &v in cols[j].iter().take(n) {
                    lo = lo.min(v);
                    hi = hi.max(v);
                }
                let range = (hi - lo).max(EPS);
                for i in 0..n {
                    let t = (cols[j][i] - lo) / range;
                    mem[i][j] = if cost[j] { 1.0 - t } else { t };
                }
            }
            out((0..n).map(|i| (0..d).map(|j| w[j] * mem[i][j]).sum()).collect())
        }
        2 => {
            // VIKOR compromise measure Q (smaller is better)
            let v = num_p(p, "v", 0.5).clamp(0.0, 1.0);
            let mut s_i = vec![0.0; n];
            let mut r_i: Vec<f64> = vec![0.0; n];
            for j in 0..d {
                let mut lo = f64::INFINITY;
                let mut hi = f64::NEG_INFINITY;
                for &val in cols[j].iter().take(n) {
                    lo = lo.min(val);
                    hi = hi.max(val);
                }
                let range = (hi - lo).max(EPS);
                for i in 0..n {
                    let t = if cost[j] { (cols[j][i] - lo) / range } else { (hi - cols[j][i]) / range };
                    s_i[i] += w[j] * t;
                    r_i[i] = r_i[i].max(w[j] * t);
                }
            }
            let (s_min, s_max) = s_i.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), &v| (a.min(v), b.max(v)));
            let (r_min, r_max) = r_i.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), &v| (a.min(v), b.max(v)));
            out((0..n)
                .map(|i| {
                    let qs = (s_i[i] - s_min) / (s_max - s_min).max(EPS);
                    let qr = (r_i[i] - r_min) / (r_max - r_min).max(EPS);
                    v * qs + (1.0 - v) * qr
                })
                .collect())
        }
        3 => {
            // combined GRA + TOPSIS closeness
            let gra = eva_gra_core(&cols, &cost, &w, n, 0.5);
            let mut norm = vec![vec![0.0; d]; n];
            for j in 0..d {
                let nrm = cols[j].iter().take(n).map(|v| v * v).sum::<f64>().sqrt().max(EPS);
                for i in 0..n {
                    norm[i][j] = cols[j][i] / nrm * w[j];
                }
            }
            let mut ideal = vec![0.0; d];
            let mut anti = vec![0.0; d];
            for j in 0..d {
                let mut lo = f64::INFINITY;
                let mut hi = f64::NEG_INFINITY;
                for i in 0..n {
                    lo = lo.min(norm[i][j]);
                    hi = hi.max(norm[i][j]);
                }
                if cost[j] {
                    ideal[j] = lo;
                    anti[j] = hi;
                } else {
                    ideal[j] = hi;
                    anti[j] = lo;
                }
            }
            let mut o = Vec::with_capacity(n);
            for i in 0..n {
                let dp: f64 = (0..d).map(|j| (norm[i][j] - ideal[j]).powi(2)).sum::<f64>().sqrt();
                let dn: f64 = (0..d).map(|j| (norm[i][j] - anti[j]).powi(2)).sum::<f64>().sqrt();
                let c = if dp + dn > EPS { dn / (dp + dn) } else { 0.5 };
                o.push(0.5 * gra[i] + 0.5 * c);
            }
            out(o)
        }
        _ => {
            // PCA comprehensive score (variance-weighted principal components)
            let (z, _xm, _xs) = standardize(&(0..n).map(|i| (0..d).map(|j| cols[j][i]).collect::<Vec<f64>>()).collect::<Vec<Vec<f64>>>());
            let mut cov = vec![vec![0.0; d]; d];
            for row in &z {
                for a in 0..d {
                    for b in 0..d {
                        cov[a][b] += row[a] * row[b];
                    }
                }
            }
            for a in 0..d {
                for b in 0..d {
                    cov[a][b] /= n.max(1) as f64;
                }
            }
            let (vals, vecs) = jacobi_eigen(&mut cov);
            let mut ord: Vec<usize> = (0..d).collect();
            ord.sort_by(|a, b| vals[*b].partial_cmp(&vals[*a]).unwrap_or(std::cmp::Ordering::Equal));
            let k = ord.len().min(3);
            let total: f64 = ord.iter().map(|&c| vals[c].max(0.0)).sum::<f64>().max(EPS);
            out(z
                .iter()
                .map(|row| {
                    let mut sc = 0.0;
                    for &c in ord.iter().take(k) {
                        let t: f64 = (0..d).map(|j| row[j] * vecs[j][c]).sum();
                        sc += vals[c].max(0.0) / total * t;
                    }
                    sc
                })
                .collect())
        }
    }
}

fn num_lambert_w(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let em1 = (-1.0f64).exp();
    out(x
        .into_iter()
        .map(|v| {
            if !v.is_finite() || v < -em1 - 1e-12 {
                return f64::NAN;
            }
            let xv = v.max(-em1);
            let mut w = if xv < 1.0 { xv } else { xv.ln() - xv.ln().ln().max(1.0) };
            if xv < -0.3 {
                w = -0.5;
            }
            for _ in 0..30 {
                let ew = w.exp();
                let f = w * ew - xv;
                let den = ew * (w + 1.0) - (w + 2.0) * f / (2.0 * w + 2.0);
                if den.abs() < 1e-14 {
                    break;
                }
                let nw = w - f / den;
                if !nw.is_finite() {
                    break;
                }
                if (nw - w).abs() < 1e-12 * nw.abs().max(1.0) {
                    w = nw;
                    break;
                }
                w = nw;
            }
            w
        })
        .collect())
}

fn num_bessel_j0(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    out(x
        .into_iter()
        .map(|v| {
            let ax = v.abs();
            if ax < 20.0 {
                let t = -0.25 * v * v;
                let mut term = 1.0;
                let mut sum = 1.0;
                for k in 1..40 {
                    term *= t / ((k as f64) * (k as f64));
                    sum += term;
                    if term.abs() < 1e-14 {
                        break;
                    }
                }
                sum
            } else {
                (2.0 / (PI * ax)).sqrt() * (ax - PI / 4.0).cos()
            }
        })
        .collect())
}

fn num_beta(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    mp2(s, p, "a_col", "b_col", |a, b| {
        if a > 0.0 && b > 0.0 {
            (mathx::log_gamma(a) + mathx::log_gamma(b) - mathx::log_gamma(a + b)).exp()
        } else {
            f64::NAN
        }
    })
}

fn num_fib(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    out(x
        .into_iter()
        .map(|v| {
            if !v.is_finite() {
                return f64::NAN;
            }
            let n = v.round().clamp(0.0, 92.0) as usize;
            let (mut a, mut b) = (0u64, 1u64);
            for _ in 0..n {
                let t = a + b;
                a = b;
                b = t;
            }
            a as f64
        })
        .collect())
}

fn num_gcd(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    mp2(s, p, "a_col", "b_col", |a, b| {
        if !a.is_finite() || !b.is_finite() {
            return f64::NAN;
        }
        let mut x = a.round().abs().min(1e15) as u64;
        let mut y = b.round().abs().min(1e15) as u64;
        while y != 0 {
            let t = x % y;
            x = y;
            y = t;
        }
        x as f64
    })
}
// ===========================================================================
// Small extra helpers
// ===========================================================================

fn sig_cusum(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = pick(s, p, "x_col", 0)?;
    let shift = num_p(p, "shift", 0.0);
    let m = mathx::mean(&x);
    let mut acc = 0.0;
    out(x.iter().map(|v| { acc += v - m - shift; acc }).collect())
}

include!("algo_ext3_dispatch.rs");

/// Run one of the 300 V3.3 classic algorithms (unknown names return an error).
pub fn run(name: &str, p: &Value, s: &Samples) -> AppResult<AlgoOut> {
    dispatch(name, p, s)
}
