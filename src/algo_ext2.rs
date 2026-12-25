//! V3.2 classic algorithm pack: 100 additional built-in algorithms
//! (signal transforms 16, statistical transforms 16, finance 15, ML 28, neural 15, evaluation & numerics 10).

use crate::algo::{
    build_cart, int_p, num_p, pick, predict_cart, predict_linear, resolve_xy, ridge_fit, sigmoid, solve_linear,
    standardize, std_y, subset_idx, y_stats, AlgoOut, Samples, TreeNode, XY,
};
use crate::error::{AppError, AppResult};
use crate::mathx;
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use serde_json::Value;
use std::f64::consts::{FRAC_1_SQRT_2, PI};

const EPS: f64 = 1e-12;

fn s_pick(s: &Samples, p: &Value, key: &str, idx: usize) -> AppResult<Vec<f64>> {
    pick(s, p, key, idx)
}

fn as_str_arr(s: &Samples, p: &Value, key: &str) -> Vec<Vec<f64>> {
    match p.get(key) {
        Some(Value::Array(a)) if !a.is_empty() => {
            let mut out = Vec::new();
            for x in a {
                if let Some(nm) = x.as_str() {
                    if let Some(pos) = s.names.iter().position(|n| n == nm) {
                        out.push(s.cols[pos].clone());
                    }
                }
            }
            if !out.is_empty() {
                return out;
            }
            s.cols.clone()
        }
        _ => s.cols.clone(),
    }
}

fn idx_of(names: &[String], nm: &str) -> Option<usize> {
    names.iter().position(|n| n == nm)
}

// ===========================================================================
// Signal & transforms
// ===========================================================================

pub(crate) fn next_pow2(n: usize) -> usize {
    n.max(2).next_power_of_two()
}

pub(crate) fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    if n <= 1 {
        return;
    }
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2usize;
    while len <= n {
        let ang = -2.0 * PI / len as f64;
        let (wr, wi) = (ang.cos(), ang.sin());
        let mut i = 0usize;
        while i < n {
            let (mut cr, mut ci) = (1.0f64, 0.0f64);
            for k in 0..len / 2 {
                let ar = re[i + k];
                let ai = im[i + k];
                let br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
                let bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
                re[i + k] = ar + br;
                im[i + k] = ai + bi;
                re[i + k + len / 2] = ar - br;
                im[i + k + len / 2] = ai - bi;
                let ncr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = ncr;
            }
            i += len;
        }
        len <<= 1;
    }
}

pub(crate) fn ifft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    for v in im.iter_mut() {
        *v = -*v;
    }
    fft(re, im);
    let inv = 1.0 / n as f64;
    for i in 0..n {
        re[i] *= inv;
        im[i] = -im[i] * inv;
    }
}

pub(crate) fn spectrum(x: &[f64]) -> (Vec<f64>, Vec<f64>, usize) {
    let n = next_pow2(x.len());
    let mut re = vec![0.0; n];
    let mut im = vec![0.0; n];
    for (i, v) in x.iter().enumerate().take(n) {
        re[i] = *v;
    }
    fft(&mut re, &mut im);
    (re, im, n)
}

fn fft_mag(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let (re, im, n) = spectrum(&x);
    let nf = n as f64;
    let out: Vec<f64> = (0..x.len()).map(|k| (re[k] * re[k] + im[k] * im[k]).sqrt() / nf).collect();
    Ok(AlgoOut { values: out, notes: vec![format!("FFT N = {}（不足补零）", n)] })
}

fn fft_phase(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let (re, im, n) = spectrum(&x);
    let out: Vec<f64> = (0..x.len()).map(|k| im[k].atan2(re[k])).collect();
    Ok(AlgoOut { values: out, notes: vec![format!("FFT N = {}", n)] })
}

fn fft_psd(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let (re, im, n) = spectrum(&x);
    let nf = (n as f64) * (n as f64);
    let out: Vec<f64> = (0..x.len()).map(|k| (re[k] * re[k] + im[k] * im[k]) / nf).collect();
    Ok(AlgoOut { values: out, notes: vec![format!("周期图 PSD，N = {}", n)] })
}

fn fft_lowpass(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let cutoff = num_p(p, "cutoff", 0.2).clamp(0.01, 1.0);
    let (mut re, mut im, n) = spectrum(&x);
    let keep = ((n as f64 * cutoff / 2.0).ceil() as usize).clamp(1, n / 2);
    for k in 0..n {
        let d = k.min(n - k);
        if d > keep {
            re[k] = 0.0;
            im[k] = 0.0;
        }
    }
    ifft(&mut re, &mut im);
    Ok(AlgoOut { values: re.into_iter().take(x.len()).collect(), notes: vec![format!("保留 {}/{} 个频点", keep, n)] })
}

fn dct2(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let n = x.len();
    let m = next_pow2(n);
    let mut v = vec![0.0; m];
    let half = m / 2;
    for i in 0..half {
        let e = 2 * i;
        let o = 2 * i + 1;
        v[i] = x.get(e).copied().unwrap_or(0.0);
        v[m - 1 - i] = x.get(o).copied().unwrap_or(0.0);
    }
    let mut im = vec![0.0; m];
    fft(&mut v, &mut im);
    let out: Vec<f64> = (0..n)
        .map(|k| {
            let ang = PI * k as f64 / (2.0 * m as f64);
            // 2 * Re(V[k] * e^{-i ang}) / m
            (v[k] * ang.cos() + im[k] * ang.sin()) / m as f64
        })
        .collect();
    Ok(AlgoOut { values: out, notes: vec![format!("DCT-II，N = {}", m)] })
}

fn haar_fwd(v: &mut [f64]) {
    let n = v.len();
    if n < 2 {
        return;
    }
    let h = n / 2;
    let mut tmp = vec![0.0; n];
    for i in 0..h {
        let (a, b) = (v[2 * i], v[2 * i + 1]);
        tmp[i] = (a + b) * FRAC_1_SQRT_2;
        tmp[h + i] = (a - b) * FRAC_1_SQRT_2;
    }
    v.copy_from_slice(&tmp);
    haar_fwd(&mut v[..h]);
}

fn haar_inv(v: &mut [f64]) {
    let n = v.len();
    if n < 2 {
        return;
    }
    let h = n / 2;
    haar_inv(&mut v[..h]);
    let mut tmp = vec![0.0; n];
    for i in 0..h {
        let (a, b) = (v[i], v[h + i]);
        tmp[2 * i] = (a + b) * FRAC_1_SQRT_2;
        tmp[2 * i + 1] = (a - b) * FRAC_1_SQRT_2;
    }
    v.copy_from_slice(&tmp);
}

fn haar_dwt(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let m = next_pow2(x.len());
    let mut v = vec![0.0; m];
    for (i, val) in x.iter().enumerate().take(m) {
        v[i] = *val;
    }
    haar_fwd(&mut v);
    Ok(AlgoOut { values: v.into_iter().take(x.len()).collect(), notes: vec![format!("Haar DWT，{} 层，N = {}", m.trailing_zeros(), m)] })
}

fn morlet_cwt(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let scale = num_p(p, "scale", 8.0).abs().max(0.5);
    let hw = ((scale * 3.0).ceil() as usize).clamp(3, 64);
    let n = x.len();
    let mut out = Vec::with_capacity(n);
    let norm = 1.0 / scale.sqrt();
    for i in 0..n {
        let mut acc = 0.0;
        for k in -(hw as isize)..=(hw as isize) {
            let j = i as isize + k;
            if j < 0 || j >= n as isize {
                continue;
            }
            let t = k as f64 / scale;
            let psi = (5.0 * t).cos() * (-0.5 * t * t).exp();
            acc += x[j as usize] * psi;
        }
        out.push(acc * norm);
    }
    Ok(AlgoOut { values: out, notes: vec![format!("Morlet CWT，尺度 {}", scale)] })
}

fn wavelet_denoise(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let mult = num_p(p, "threshold_mult", 1.0).max(0.0);
    let m = next_pow2(x.len());
    let mut v = vec![0.0; m];
    for (i, val) in x.iter().enumerate().take(m) {
        v[i] = *val;
    }
    haar_fwd(&mut v);
    // finest detail band starts at m/2
    let h = m / 2;
    let detail = &v[h..];
    let sigma = if detail.is_empty() {
        0.0
    } else {
        // robust MAD estimate
        let med = {
            let mut d: Vec<f64> = detail.to_vec();
            d.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            d[d.len() / 2]
        };
        let mut dev: Vec<f64> = detail.iter().map(|d| (d - med).abs()).collect();
        dev.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        dev[dev.len() / 2] / 0.6745
    };
    let thr = sigma * (2.0 * (m as f64).ln()).sqrt() * mult;
    let mut applied = 0usize;
    for coeff in v[1..].iter_mut() {
        if coeff.abs() <= thr {
            *coeff = 0.0;
        } else {
            applied += 1;
            *coeff -= thr * coeff.signum();
        }
    }
    haar_inv(&mut v);
    Ok(AlgoOut { values: v.into_iter().take(x.len()).collect(), notes: vec![format!("软阈值 {:.4}，保留 {} 个小波系数", thr, applied)] })
}

fn hilbert_env(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let n = next_pow2(x.len());
    let mut re = vec![0.0; n];
    let mut im = vec![0.0; n];
    for (i, v) in x.iter().enumerate().take(n) {
        re[i] = *v;
    }
    fft(&mut re, &mut im);
    let half = n / 2;
    for k in 1..half {
        re[k] *= 2.0;
        im[k] *= 2.0;
    }
    if n % 2 == 0 {
        re[half] *= 1.0;
        im[half] *= 1.0;
    }
    ifft(&mut re, &mut im);
    let out: Vec<f64> = (0..x.len()).map(|i| (re[i] * re[i] + im[i] * im[i]).sqrt()).collect();
    Ok(AlgoOut { values: out, notes: vec![format!("解析信号包络，N = {}", n)] })
}

fn autocorr(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let n = x.len();
    let mean_v = mathx::mean(&x);
    let centered: Vec<f64> = x.iter().map(|v| v - mean_v).collect();
    let m = next_pow2(2 * n);
    let mut re = vec![0.0; m];
    let mut im = vec![0.0; m];
    for i in 0..n {
        re[i] = centered[i];
    }
    fft(&mut re, &mut im);
    for i in 0..m {
        re[i] = re[i] * re[i] + im[i] * im[i];
        im[i] = 0.0;
    }
    ifft(&mut re, &mut im);
    let c0 = re[0].max(EPS);
    let out: Vec<f64> = (0..n).map(|k| re[k] / c0).collect();
    Ok(AlgoOut { values: out, notes: vec!["归一化自相关函数（FFT 计算）".into()] })
}

fn crosscorr(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let y = s_pick(s, p, "y_col", 1)?;
    let n = x.len().min(y.len());
    let mx = mathx::mean(&x[..n]);
    let my = mathx::mean(&y[..n]);
    let m = next_pow2(2 * n);
    let mut ar = vec![0.0; m];
    let mut ai = vec![0.0; m];
    let mut br = vec![0.0; m];
    let mut bi = vec![0.0; m];
    for i in 0..n {
        ar[i] = x[i] - mx;
        br[i] = y[i] - my;
    }
    fft(&mut ar, &mut ai);
    fft(&mut br, &mut bi);
    // cross-spectrum X * conj(Y)
    let mut cr = vec![0.0; m];
    let mut ci = vec![0.0; m];
    for i in 0..m {
        cr[i] = ar[i] * br[i] + ai[i] * bi[i];
        ci[i] = ai[i] * br[i] - ar[i] * bi[i];
    }
    ifft(&mut cr, &mut ci);
    let ex: f64 = (0..n).map(|i| (x[i] - mx) * (x[i] - mx)).sum::<f64>();
    let ey: f64 = (0..n).map(|i| (y[i] - my) * (y[i] - my)).sum::<f64>();
    let denom = (ex * ey).sqrt().max(EPS);
    let out: Vec<f64> = (0..n).map(|k| cr[k] / denom).collect();
    Ok(AlgoOut { values: out, notes: vec!["归一化互相关（FFT 计算）".into()] })
}

fn sma(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let w = int_p(p, "window", 20).clamp(1, 5000) as usize;
    let n = x.len();
    let mut out = vec![0.0; n];
    let mut acc = 0.0;
    for i in 0..n {
        acc += x[i];
        if i >= w {
            acc -= x[i - w];
        }
        let cnt = (i + 1).min(w);
        out[i] = acc / cnt as f64;
    }
    Ok(AlgoOut { values: out, notes: vec![format!("SMA 窗口 {}", w)] })
}

fn ewma(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let a = num_p(p, "smooth", 0.2).clamp(0.001, 1.0);
    let mut out = Vec::with_capacity(x.len());
    let mut prev = x.first().copied().unwrap_or(0.0);
    for (i, v) in x.iter().enumerate() {
        prev = if i == 0 { *v } else { a * v + (1.0 - a) * prev };
        out.push(prev);
    }
    Ok(AlgoOut { values: out, notes: vec![format!("EWMA α = {}", a)] })
}

fn median_filter(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let w = int_p(p, "window", 7).clamp(1, 101) as usize;
    let n = x.len();
    let h = w / 2;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let lo = i.saturating_sub(h);
        let hi = (i + h + 1).min(n);
        let mut seg: Vec<f64> = x[lo..hi].to_vec();
        seg.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        out.push(seg[seg.len() / 2]);
    }
    Ok(AlgoOut { values: out, notes: vec![format!("中值滤波窗口 {}", w)] })
}

fn savgol(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let w = int_p(p, "window", 7).clamp(5, 15) as usize;
    let w = if w % 2 == 0 { w + 1 } else { w };
    let w = w.min(15).max(5);
    let half = w / 2;
    // least squares quadratic fit coefficients at the centre
    let m = 3usize;
    let mut ata = vec![vec![0.0; m]; m];
    for i in 0..w {
        let t = i as f64 - half as f64;
        let basis = [1.0, t, t * t];
        for a in 0..m {
            for b in 0..m {
                ata[a][b] += basis[a] * basis[b];
            }
        }
    }
    let mut rhs = vec![0.0; m];
    rhs[0] = 1.0; // evaluate the fitted polynomial at t = 0 (centre)
    let coef = solve_linear(&mut ata, &mut rhs).unwrap_or_else(|| vec![1.0, 0.0, 0.0]);
    let mut kernel = vec![0.0; w];
    for i in 0..w {
        let t = i as f64 - half as f64;
        kernel[i] = coef[0] + coef[1] * t + coef[2] * t * t;
    }
    let norm: f64 = kernel.iter().sum::<f64>().max(EPS);
    let n = x.len();
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let mut acc = 0.0;
        for (j, k) in kernel.iter().enumerate() {
            let idx = (i as isize + j as isize - half as isize).clamp(0, n as isize - 1) as usize;
            acc += x[idx] * k;
        }
        out.push(acc / norm);
    }
    Ok(AlgoOut { values: out, notes: vec![format!("Savitzky-Golay 二次拟合，窗口 {}", w)] })
}

fn butterworth(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let fc = num_p(p, "cutoff", 0.1).clamp(0.001, 0.49);
    let k = (PI * fc).tan();
    let norm = 1.0 / (1.0 + 2.0f64.sqrt() * k + k * k);
    let b0 = k * k * norm;
    let b1 = 2.0 * b0;
    let b2 = b0;
    let a1 = 2.0 * (k * k - 1.0) * norm;
    let a2 = (1.0 - 2.0f64.sqrt() * k + k * k) * norm;
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    let mut out = Vec::with_capacity(x.len());
    for xi in &x {
        let yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1;
        x1 = *xi;
        y2 = y1;
        y1 = yi;
        out.push(yi);
    }
    Ok(AlgoOut { values: out, notes: vec![format!("二阶 Butterworth 低通，fc = {:.3}（归一化）", fc)] })
}

// ===========================================================================
// Statistical transforms
// ===========================================================================

fn zscore(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let m = mathx::mean(&x);
    let sd = mathx::std_dev(&x, 1);
    Ok(AlgoOut { values: x.iter().map(|v| if sd > EPS { (v - m) / sd } else { 0.0 }).collect(), notes: Vec::new() })
}

fn minmax(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let lo = x.iter().cloned().fold(f64::INFINITY, f64::min);
    let hi = x.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let r = hi - lo;
    Ok(AlgoOut { values: x.iter().map(|v| if r > EPS { (v - lo) / r } else { 0.0 }).collect(), notes: Vec::new() })
}

fn log_transform(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    Ok(AlgoOut { values: x.iter().map(|v| if *v > 0.0 { v.ln() } else { f64::NAN }).collect(), notes: Vec::new() })
}

fn boxcox(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let lam = num_p(p, "lambda", 0.0);
    Ok(AlgoOut {
        values: x
            .iter()
            .map(|v| if *v <= 0.0 { f64::NAN } else if lam.abs() < 1e-12 { v.ln() } else { (v.powf(lam) - 1.0) / lam })
            .collect(),
        notes: vec![format!("Box-Cox λ = {}", lam)],
    })
}

fn rank_avg(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    let mut idx: Vec<usize> = (0..n).collect();
    idx.sort_by(|a, b| x[*a].partial_cmp(&x[*b]).unwrap_or(std::cmp::Ordering::Equal));
    let mut ranks = vec![0.0; n];
    let mut i = 0;
    while i < n {
        let mut j = i;
        while j + 1 < n && x[idx[j + 1]] == x[idx[i]] {
            j += 1;
        }
        let avg = ((i + 1) + (j + 1)) as f64 / 2.0;
        for k in i..=j {
            ranks[idx[k]] = avg;
        }
        i = j + 1;
    }
    ranks
}

fn rank_uniform(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let r = rank_avg(&x);
    let d = (x.len() + 1) as f64;
    Ok(AlgoOut { values: r.into_iter().map(|v| v / d).collect(), notes: Vec::new() })
}

fn rank_normal(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let r = rank_avg(&x);
    let d = (x.len() + 1) as f64;
    Ok(AlgoOut { values: r.into_iter().map(|v| mathx::norm_ppf((v / d).clamp(1e-9, 1.0 - 1e-9))).collect(), notes: Vec::new() })
}

fn ecdf_value(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let r = rank_avg(&x);
    let n = x.len() as f64;
    Ok(AlgoOut { values: r.into_iter().map(|v| v / n).collect(), notes: Vec::new() })
}

fn winsorize(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let pct = num_p(p, "pct", 0.05).clamp(0.0, 0.49);
    let mut sorted = x.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    if sorted.is_empty() {
        return Ok(AlgoOut { values: Vec::new(), notes: Vec::new() });
    }
    let lo = mathx::quantile_sorted(&sorted, pct * 100.0);
    let hi = mathx::quantile_sorted(&sorted, (1.0 - pct) * 100.0);
    Ok(AlgoOut { values: x.iter().map(|v| v.clamp(lo, hi)).collect(), notes: vec![format!("缩尾 [{:.4}, {:.4}]", lo, hi)] })
}

fn roll_windows(x: &[f64], w: usize) -> Vec<(usize, usize)> {
    let n = x.len();
    let h = w / 2;
    (0..n).map(|i| (i.saturating_sub(h), (i + h + 1).min(n))).collect()
}

fn rolling_z(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let w = int_p(p, "window", 30).clamp(3, 2000) as usize;
    let mut out = Vec::with_capacity(x.len());
    for (lo, hi) in roll_windows(&x, w) {
        let seg = &x[lo..hi];
        let m = mathx::mean(seg);
        let sd = mathx::std_dev(seg, 1);
        let last = x[hi - 1];
        out.push(if sd > EPS { (last - m) / sd } else { 0.0 });
    }
    Ok(AlgoOut { values: out, notes: vec![format!("滚动 Z 分数，窗口 {}", w)] })
}

fn rolling_std(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let w = int_p(p, "window", 30).clamp(2, 2000) as usize;
    let mut out = Vec::with_capacity(x.len());
    for (lo, hi) in roll_windows(&x, w) {
        out.push(mathx::std_dev(&x[lo..hi], 1));
    }
    Ok(AlgoOut { values: out, notes: vec![format!("滚动标准差，窗口 {}", w)] })
}

fn rolling_moment<F: Fn(&[f64]) -> f64>(s: &Samples, p: &Value, def_w: i64, f: F) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let w = int_p(p, "window", def_w).clamp(3, 500) as usize;
    let mut out = Vec::with_capacity(x.len());
    for (lo, hi) in roll_windows(&x, w) {
        out.push(f(&x[lo..hi]));
    }
    Ok(AlgoOut { values: out, notes: vec![format!("滚动窗口 {}", w)] })
}

fn moment_skew(seg: &[f64]) -> f64 {
    let n = seg.len() as f64;
    let m = mathx::mean(seg);
    let m2 = seg.iter().map(|v| (v - m).powi(2)).sum::<f64>() / n;
    if m2 <= EPS {
        return 0.0;
    }
    let m3 = seg.iter().map(|v| (v - m).powi(3)).sum::<f64>() / n;
    m3 / m2.powf(1.5)
}

fn moment_kurt(seg: &[f64]) -> f64 {
    let n = seg.len() as f64;
    let m = mathx::mean(seg);
    let m2 = seg.iter().map(|v| (v - m).powi(2)).sum::<f64>() / n;
    if m2 <= EPS {
        return 0.0;
    }
    let m4 = seg.iter().map(|v| (v - m).powi(4)).sum::<f64>() / n;
    m4 / (m2 * m2) - 3.0
}

fn gini(seg: &[f64]) -> f64 {
    let m = mathx::mean(seg);
    if m.abs() <= EPS {
        return 0.0;
    }
    let n = seg.len() as f64;
    let mut mad = 0.0;
    for i in 0..seg.len() {
        for j in 0..seg.len() {
            mad += (seg[i] - seg[j]).abs();
        }
    }
    mad / (2.0 * n * n * m.abs())
}

fn shannon_entropy(seg: &[f64], bins: usize) -> f64 {
    let lo = seg.iter().cloned().fold(f64::INFINITY, f64::min);
    let hi = seg.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let bins = bins.max(2);
    let mut cnt = vec![0usize; bins];
    let span = hi - lo;
    for v in seg {
        let mut b = if span > EPS { (((v - lo) / span) * bins as f64).floor() as usize } else { 0 };
        if b >= bins {
            b = bins - 1;
        }
        cnt[b] += 1;
    }
    let n = seg.len() as f64;
    let mut h = 0.0;
    for c in cnt {
        if c > 0 {
            let p = c as f64 / n;
            h -= p * p.ln();
        }
    }
    h / (bins as f64).ln()
}

fn theil(seg: &[f64]) -> f64 {
    if seg.iter().any(|v| *v <= 0.0) {
        return f64::NAN;
    }
    let m = mathx::mean(seg);
    if m <= EPS {
        return f64::NAN;
    }
    seg.iter().map(|v| (v / m) * (v / m).ln()).sum::<f64>() / seg.len() as f64
}

fn ewma_vol(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let r = s_pick(s, p, "x_col", 0)?;
    let lam = num_p(p, "lambda", 0.94).clamp(0.0, 0.999);
    let n = r.len();
    let mut out = Vec::with_capacity(n);
    let init_n = n.min(20).max(1);
    let init_var = mathx::variance(&r[..init_n], 0);
    let mut var = init_var;
    let mut prev = r.first().copied().unwrap_or(0.0);
    for (i, v) in r.iter().enumerate() {
        if i == 0 {
            out.push(init_var.sqrt());
            prev = *v;
            continue;
        }
        let ret = v - prev;
        var = lam * var + (1.0 - lam) * ret * ret;
        out.push(var.sqrt());
        prev = *v;
    }
    Ok(AlgoOut { values: out, notes: vec![format!("EWMA 波动率 λ = {}", lam)] })
}

// ===========================================================================
// Finance
// ===========================================================================

fn annualized_vol(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let v = s_pick(s, p, "vol_col", 0)?;
    let periods = num_p(p, "periods", 252.0).max(1.0);
    Ok(AlgoOut { values: v.iter().map(|x| x * periods.sqrt()).collect(), notes: vec![format!("年化期数 {}", periods)] })
}

fn treynor(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let r = s_pick(s, p, "return_col", 0)?;
    let b = s_pick(s, p, "beta_col", 1)?;
    let rf = num_p(p, "rf", 0.02);
    let n = r.len().min(b.len());
    Ok(AlgoOut { values: (0..n).map(|i| if b[i].abs() > EPS { (r[i] - rf) / b[i] } else { f64::NAN }).collect(), notes: Vec::new() })
}

fn jensen_alpha(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let r = s_pick(s, p, "return_col", 0)?;
    let b = s_pick(s, p, "beta_col", 1)?;
    let m = s_pick(s, p, "market_col", 2)?;
    let rf = num_p(p, "rf", 0.02);
    let n = r.len().min(b.len()).min(m.len());
    Ok(AlgoOut { values: (0..n).map(|i| r[i] - (rf + b[i] * (m[i] - rf))).collect(), notes: Vec::new() })
}

fn info_ratio(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let a = s_pick(s, p, "active_return_col", 0)?;
    let te = s_pick(s, p, "tracking_error_col", 1)?;
    let n = a.len().min(te.len());
    Ok(AlgoOut { values: (0..n).map(|i| if te[i] > EPS { a[i] / te[i] } else { f64::NAN }).collect(), notes: Vec::new() })
}

struct BondCols {
    face: Vec<f64>,
    coupon: Vec<f64>,
    ytm: Vec<f64>,
    nper: Vec<f64>,
}

fn bond_cols(s: &Samples, p: &Value) -> AppResult<BondCols> {
    Ok(BondCols {
        face: s_pick(s, p, "face_col", 0)?,
        coupon: s_pick(s, p, "coupon_col", 1)?,
        ytm: s_pick(s, p, "ytm_col", 2)?,
        nper: s_pick(s, p, "periods_col", 3)?,
    })
}

fn cashflows(face: f64, coupon_rate: f64, n: usize) -> Vec<f64> {
    let c = face * coupon_rate;
    let mut cf = vec![c; n];
    if n > 0 {
        cf[n - 1] += face;
    }
    cf
}

fn bond_price(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let b = bond_cols(s, p)?;
    let n = b.face.len().min(b.coupon.len()).min(b.ytm.len()).min(b.nper.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let nn = b.nper[i].round();
        if !(nn >= 1.0) || b.face[i] <= 0.0 {
            out.push(f64::NAN);
            continue;
        }
        let n = nn as usize;
        let cf = cashflows(b.face[i], b.coupon[i], n);
        let y = b.ytm[i];
        let price: f64 = cf.iter().enumerate().map(|(t, c)| c / (1.0 + y).powi(t as i32 + 1)).sum();
        out.push(if y > -1.0 { price } else { f64::NAN });
    }
    Ok(AlgoOut { values: out, notes: vec!["债券现金流折现定价".into()] })
}

fn bond_duration(s: &Samples, p: &Value, modified: bool) -> AppResult<AlgoOut> {
    let b = bond_cols(s, p)?;
    let n = b.face.len().min(b.coupon.len()).min(b.ytm.len()).min(b.nper.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let nn = b.nper[i].round();
        if !(nn >= 1.0) || b.face[i] <= 0.0 || b.ytm[i] <= -1.0 {
            out.push(f64::NAN);
            continue;
        }
        let n = nn as usize;
        let cf = cashflows(b.face[i], b.coupon[i], n);
        let y = b.ytm[i];
        let mut price = 0.0;
        let mut wsum = 0.0;
        for (t, c) in cf.iter().enumerate() {
            let pv = c / (1.0 + y).powi(t as i32 + 1);
            price += pv;
            wsum += (t as f64 + 1.0) * pv;
        }
        let d = if price > EPS { wsum / price } else { f64::NAN };
        out.push(if modified { d / (1.0 + y) } else { d });
    }
    Ok(AlgoOut { values: out, notes: vec![if modified { "修正久期 = 麦考利久期/(1+y)".into() } else { "麦考利久期（期数单位）".into() }] })
}

fn bond_convexity(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let b = bond_cols(s, p)?;
    let n = b.face.len().min(b.coupon.len()).min(b.ytm.len()).min(b.nper.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let nn = b.nper[i].round();
        if !(nn >= 1.0) || b.face[i] <= 0.0 || b.ytm[i] <= -1.0 {
            out.push(f64::NAN);
            continue;
        }
        let n = nn as usize;
        let cf = cashflows(b.face[i], b.coupon[i], n);
        let y = b.ytm[i];
        let mut price = 0.0;
        let mut acc = 0.0;
        for (t, c) in cf.iter().enumerate() {
            let pv = c / (1.0 + y).powi(t as i32 + 1);
            price += pv;
            let tt = (t + 1) as f64;
            acc += tt * (tt + 1.0) * pv;
        }
        out.push(if price > EPS { acc / price / ((1.0 + y) * (1.0 + y)) } else { f64::NAN });
    }
    Ok(AlgoOut { values: out, notes: vec!["凸性 = Σ t(t+1)·PV / (P·(1+y)²)".into()] })
}

fn discount_factor(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let r = s_pick(s, p, "rate_col", 0)?;
    let t = s_pick(s, p, "periods_col", 1)?;
    let n = r.len().min(t.len());
    Ok(AlgoOut { values: (0..n).map(|i| if 1.0 + r[i] > 0.0 { (1.0 + r[i]).powf(-t[i]) } else { f64::NAN }).collect(), notes: Vec::new() })
}

fn fisher(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let nom = s_pick(s, p, "nominal_col", 0)?;
    let inf = s_pick(s, p, "inflation_col", 1)?;
    let n = nom.len().min(inf.len());
    Ok(AlgoOut { values: (0..n).map(|i| if 1.0 + inf[i] > EPS { (1.0 + nom[i]) / (1.0 + inf[i]) - 1.0 } else { f64::NAN }).collect(), notes: Vec::new() })
}

fn ear(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let r = s_pick(s, p, "rate_col", 0)?;
    let m = num_p(p, "periods", 12.0).max(1.0);
    Ok(AlgoOut { values: r.iter().map(|x| (1.0 + x / m).powf(m) - 1.0).collect(), notes: vec![format!("每年复利 {} 次", m)] })
}

fn perpetuity_pv(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let pmt = s_pick(s, p, "payment_col", 0)?;
    let r = s_pick(s, p, "rate_col", 1)?;
    let n = pmt.len().min(r.len());
    Ok(AlgoOut { values: (0..n).map(|i| if r[i] > EPS { pmt[i] / r[i] } else { f64::NAN }).collect(), notes: Vec::new() })
}

fn continuous_compound(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let pr = s_pick(s, p, "principal_col", 0)?;
    let r = s_pick(s, p, "rate_col", 1)?;
    let t = s_pick(s, p, "time_col", 2)?;
    let n = pr.len().min(r.len()).min(t.len());
    Ok(AlgoOut { values: (0..n).map(|i| pr[i] * (r[i] * t[i]).exp()).collect(), notes: Vec::new() })
}

fn sinking_fund(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let fv = s_pick(s, p, "future_col", 0)?;
    let r = s_pick(s, p, "rate_col", 1)?;
    let nper = s_pick(s, p, "periods_col", 2)?;
    let n = fv.len().min(r.len()).min(nper.len());
    Ok(AlgoOut {
        values: (0..n)
            .map(|i| {
                let nn = nper[i].round();
                if !(nn >= 1.0) {
                    return f64::NAN;
                }
                if r[i].abs() < EPS {
                    fv[i] / nn
                } else {
                    let f = (1.0 + r[i]).powf(nn);
                    if (f - 1.0).abs() < EPS {
                        f64::NAN
                    } else {
                        fv[i] * r[i] / (f - 1.0)
                    }
                }
            })
            .collect(),
        notes: Vec::new(),
    })
}

fn profitability_index(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let initial = s_pick(s, p, "initial_col", 0)?;
    let rate = s_pick(s, p, "rate_col", 1)?;
    let cf_names = match p.get("cf_cols") {
        Some(Value::Array(a)) if !a.is_empty() => a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect::<Vec<_>>(),
        _ => Vec::new(),
    };
    let mut cfs: Vec<Vec<f64>> = Vec::new();
    if !cf_names.is_empty() {
        for nm in &cf_names {
            if let Some(pos) = s.names.iter().position(|x| x == nm) {
                cfs.push(s.cols[pos].clone());
            }
        }
    } else if s.cols.len() > 2 {
        cfs.extend(s.cols.iter().skip(2).cloned());
    }
    let n = initial.len().min(rate.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        if initial[i].abs() < EPS || 1.0 + rate[i] <= 0.0 {
            out.push(f64::NAN);
            continue;
        }
        let mut pv = 0.0;
        for (t, c) in cfs.iter().enumerate() {
            pv += c.get(i).copied().unwrap_or(f64::NAN) / (1.0 + rate[i]).powi(t as i32 + 1);
        }
        out.push(pv / initial[i]);
    }
    Ok(AlgoOut { values: out, notes: vec!["盈利指数 = 现金流入现值 / 初始投资".into()] })
}

// ===========================================================================
// ML pack (28)
// ===========================================================================

pub(crate) fn jacobi_eigen(a: &mut [Vec<f64>]) -> (Vec<f64>, Vec<Vec<f64>>) {
    let n = a.len();
    let mut v = vec![vec![0.0; n]; n];
    for i in 0..n {
        v[i][i] = 1.0;
    }
    for _ in 0..60 {
        let mut p = 0;
        let mut q = 1.min(n.saturating_sub(1));
        let mut max = 0.0;
        for i in 0..n {
            for j in (i + 1)..n {
                if a[i][j].abs() > max {
                    max = a[i][j].abs();
                    p = i;
                    q = j;
                }
            }
        }
        if max < 1e-12 || n < 2 {
            break;
        }
        let app = a[p][p];
        let aqq = a[q][q];
        let apq = a[p][q];
        let theta = 0.5 * (2.0 * apq).atan2(aqq - app);
        let (c, s) = (theta.cos(), theta.sin());
        for k in 0..n {
            let akp = a[k][p];
            let akq = a[k][q];
            a[k][p] = c * akp - s * akq;
            a[k][q] = s * akp + c * akq;
        }
        for k in 0..n {
            let apk = a[p][k];
            let aqk = a[q][k];
            a[p][k] = c * apk - s * aqk;
            a[q][k] = s * apk + c * aqk;
        }
        for k in 0..n {
            let vkp = v[k][p];
            let vkq = v[k][q];
            v[k][p] = c * vkp - s * vkq;
            v[k][q] = s * vkp + c * vkq;
        }
    }
    let vals: Vec<f64> = (0..n).map(|i| a[i][i]).collect();
    (vals, v)
}

pub(crate) fn wls_fit(x: &[Vec<f64>], y: &[f64], w: &[f64], lambda: f64) -> Option<(Vec<f64>, f64)> {
    let n = x.len();
    if n == 0 {
        return None;
    }
    let d = x[0].len();
    let mut a = vec![vec![0.0f64; d + 1]; d + 1];
    let mut b = vec![0.0f64; d + 1];
    for i in 0..n {
        let wi = w[i];
        if !wi.is_finite() || wi <= 0.0 {
            continue;
        }
        for j in 0..d {
            let xj = x[i][j];
            b[j] += wi * xj * y[i];
            for k in 0..d {
                a[j][k] += wi * xj * x[i][k];
            }
            a[j][d] += wi * xj;
            a[d][j] += wi * xj;
        }
        b[d] += wi * y[i];
        a[d][d] += wi;
    }
    for j in 0..d {
        a[j][j] += lambda;
    }
    let sol = solve_linear(&mut a, &mut b)?;
    Some((sol[..d].to_vec(), sol[d]))
}

pub(crate) fn raw_from_std(w: &[f64], b: f64, xm: &[f64], xs: &[f64], ym: f64, ys: f64) -> (Vec<f64>, f64) {
    let d = w.len();
    let wr: Vec<f64> = (0..d).map(|j| w[j] * ys / xs[j]).collect();
    let mut b0 = ym + b * ys;
    for j in 0..d {
        b0 -= wr[j] * xm[j];
    }
    (wr, b0)
}

pub(crate) fn std_all(xy: &XY, xm: &[f64], xs: &[f64]) -> Vec<Vec<f64>> {
    xy.x.iter().map(|row| row.iter().enumerate().map(|(j, v)| if xs[j] > EPS { (v - xm[j]) / xs[j] } else { 0.0 }).collect()).collect()
}

pub(crate) fn logistic_fit(z: &[Vec<f64>], y: &[f64], lr: f64, epochs: usize, l2: f64, l1: f64, seed: u64, shuffle: bool) -> (Vec<f64>, f64) {
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut w = vec![0.0; d];
    let mut b = 0.0;
    let mut rng = StdRng::seed_from_u64(seed);
    let mut order: Vec<usize> = (0..n).collect();
    for _ in 0..epochs {
        if shuffle {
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
                    w[j] -= lr * (err * z[i][j] + l2 * w[j]);
                    if l1 > 0.0 {
                        let th = lr * l1;
                        w[j] = if w[j] > th { w[j] - th } else if w[j] < -th { w[j] + th } else { 0.0 };
                    }
                }
                b -= lr * err;
            }
        } else {
            let mut gw = vec![0.0; d];
            let mut gb = 0.0;
            for i in 0..n {
                let mut s = b;
                for j in 0..d {
                    s += w[j] * z[i][j];
                }
                let err = sigmoid(s) - y[i];
                for j in 0..d {
                    gw[j] += err * z[i][j];
                }
                gb += err;
            }
            for j in 0..d {
                w[j] -= lr * (gw[j] / n as f64 + l2 * w[j]);
            }
            b -= lr * gb / n as f64;
        }
    }
    (w, b)
}

pub(crate) fn logistic_scores(z: &[Vec<f64>], w: &[f64], b: f64) -> Vec<f64> {
    z.iter().map(|row| {
        let mut s = b;
        for (j, wj) in w.iter().enumerate() {
            s += wj * row[j];
        }
        sigmoid(s)
    }).collect()
}

fn quantile_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let tau = num_p(p, "tau", 0.5).clamp(0.01, 0.99);
    let max_iter = int_p(p, "max_iter", 100).clamp(5, 500) as usize;
    let tol = num_p(p, "tol", 1e-4).abs().max(1e-9);
    let max_train = int_p(p, "max_train", 3000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let m = z.len();
    let (mut w, mut b) = wls_fit(&z, &yz, &vec![1.0; m], 1e-6).unwrap_or((vec![0.0; xs.len()], 0.0));
    for _ in 0..max_iter {
        let mut weights = Vec::with_capacity(m);
        for i in 0..m {
            let pred = b + z[i].iter().zip(w.iter()).map(|(a, c)| a * c).sum::<f64>();
            let r = yz[i] - pred;
            let wi = if r >= 0.0 { tau / r.abs().max(1e-3) } else { (1.0 - tau) / r.abs().max(1e-3) };
            weights.push(wi.clamp(1e-3, 1e3));
        }
        let (nw, nb) = match wls_fit(&z, &yz, &weights, 1e-6) {
            Some(v) => v,
            None => break,
        };
        let change = nw.iter().zip(w.iter()).map(|(a, c)| (a - c).abs()).fold(0.0f64, f64::max) + (nb - b).abs();
        w = nw;
        b = nb;
        if change < tol {
            break;
        }
    }
    let (wr, br) = raw_from_std(&w, b, &xm, &xs, ym, ys);
    Ok(AlgoOut { values: predict_linear(&xy.x, &wr, br), notes: vec![format!("分位数回归 τ = {}", tau)] })
}

fn bayesian_ridge(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let mut alpha = num_p(p, "alpha", 1.0).max(1e-6);
    let mut beta = num_p(p, "beta", 1.0).max(1e-6);
    let max_iter = int_p(p, "max_iter", 50).clamp(1, 300) as usize;
    let max_train = int_p(p, "max_train", 3000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let n = z.len();
    let d = xs.len();
    let mut w = vec![0.0; d];
    for _ in 0..max_iter {
        let mut a = vec![vec![0.0; d]; d];
        let mut rhs = vec![0.0; d];
        for i in 0..n {
            for j in 0..d {
                rhs[j] += beta * z[i][j] * yz[i];
                for k in 0..d {
                    a[j][k] += z[i][j] * z[i][k];
                }
            }
        }
        let mut mat = vec![vec![0.0; d]; d];
        for j in 0..d {
            for k in 0..d {
                mat[j][k] = beta * a[j][k] + if j == k { alpha } else { 0.0 };
            }
        }
        w = match solve_linear(&mut mat.clone(), &mut rhs.clone()) {
            Some(v) => v,
            None => break,
        };
        // trace of posterior covariance = Σ_j (A^{-1})_jj
        let mut trace = 0.0;
        for j in 0..d {
            let mut e = vec![0.0; d];
            e[j] = 1.0;
            if let Some(col) = solve_linear(&mut mat.clone(), &mut e) {
                trace += col[j];
            }
        }
        let gamma = (d as f64 - alpha * trace).max(1e-6);
        let rss: f64 = (0..n)
            .map(|i| {
                let pred = z[i].iter().zip(w.iter()).map(|(u, v)| u * v).sum::<f64>();
                (yz[i] - pred).powi(2)
            })
            .sum::<f64>()
            .max(1e-9);
        alpha = (gamma / (w.iter().map(|v| v * v).sum::<f64>().max(1e-9))).clamp(1e-6, 1e6);
        beta = ((n as f64 - gamma) / rss).clamp(1e-6, 1e6);
    }
    let (wr, br) = raw_from_std(&w, 0.0, &xm, &xs, ym, ys);
    Ok(AlgoOut { values: predict_linear(&xy.x, &wr, br), notes: vec![format!("证据最大化 α = {:.4}, β = {:.4}", alpha, beta)] })
}

fn pcr(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let k_req = int_p(p, "n_components", 2).max(1) as usize;
    let max_train = int_p(p, "max_train", 2000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let n = z.len();
    let d = xs.len();
    let mut cov = vec![vec![0.0; d]; d];
    for row in &z {
        for j in 0..d {
            for k in 0..d {
                cov[j][k] += row[j] * row[k];
            }
        }
    }
    for j in 0..d {
        for k in 0..d {
            cov[j][k] /= n as f64;
        }
    }
    let (vals, vecs) = jacobi_eigen(&mut cov);
    let mut order: Vec<usize> = (0..d).collect();
    order.sort_by(|a, b| vals[*b].partial_cmp(&vals[*a]).unwrap_or(std::cmp::Ordering::Equal));
    let k = k_req.min(d);
    let mut beta = vec![0.0; d];
    for ci in 0..k {
        let comp = order[ci];
        let v: Vec<f64> = (0..d).map(|j| vecs[j][comp]).collect();
        // scores t_i = z_i · v, regress yz on t (single component after orthogonalisation via deflation is close; use sequential residual)
        let mut t = vec![0.0; n];
        for i in 0..n {
            t[i] = (0..d).map(|j| z[i][j] * v[j]).sum();
        }
        let den: f64 = t.iter().map(|x| x * x).sum::<f64>().max(EPS);
        let coef_a: f64 = (0..n).map(|i| t[i] * yz[i]).sum::<f64>() / den;
        for j in 0..d {
            beta[j] += coef_a * v[j];
        }
        // remove fitted direction from y? For simplicity we orthogonalize next components by recomputing covariance on residuals not done; acceptable approximation.
        let _ = &mut beta;
    }
    let (wr, br) = raw_from_std(&beta, 0.0, &xm, &xs, ym, ys);
    Ok(AlgoOut { values: predict_linear(&xy.x, &wr, br), notes: vec![format!("PCR 保留 {} 个主成分", k)] })
}

fn pls_predict_raw(xy: &XY, idx: &[usize], z_train: &[Vec<f64>], yt: &[f64], yz_train: &[f64], xm: &[f64], xs: &[f64], ym: f64, ys: f64, k_req: usize) -> (Vec<f64>, usize) {
    let d = xs.len();
    let k = k_req.min(d).min(z_train.len());
    let mut x = z_train.to_vec();
    let mut y = yz_train.to_vec();
    let n = x.len();
    let mut ws: Vec<Vec<f64>> = Vec::new();
    let mut ps: Vec<Vec<f64>> = Vec::new();
    let mut qs: Vec<f64> = Vec::new();
    for _ in 0..k {
        let mut w = vec![0.0; d];
        for i in 0..n {
            for j in 0..d {
                w[j] += x[i][j] * y[i];
            }
        }
        let norm = w.iter().map(|v| v * v).sum::<f64>().sqrt();
        if norm < 1e-10 {
            break;
        }
        for v in w.iter_mut() {
            *v /= norm;
        }
        let t: Vec<f64> = x.iter().map(|row| row.iter().zip(w.iter()).map(|(a, b)| a * b).sum::<f64>()).collect();
        let tt: f64 = t.iter().map(|v| v * v).sum::<f64>().max(EPS);
        let mut pvec = vec![0.0; d];
        for i in 0..n {
            for j in 0..d {
                pvec[j] += x[i][j] * t[i];
            }
        }
        for v in pvec.iter_mut() {
            *v /= tt;
        }
        let q: f64 = (0..n).map(|i| y[i] * t[i]).sum::<f64>() / tt;
        for i in 0..n {
            for j in 0..d {
                x[i][j] -= t[i] * pvec[j];
            }
            y[i] -= t[i] * q;
        }
        ws.push(w);
        ps.push(pvec);
        qs.push(q);
    }
    let zc = std_all(xy, xm, xs);
    let mut out = Vec::with_capacity(zc.len());
    for row in &zc {
        let mut xt = row.clone();
        let mut pred = 0.0;
        for c in 0..ws.len() {
            let t: f64 = xt.iter().zip(ws[c].iter()).map(|(a, b)| a * b).sum();
            pred += t * qs[c];
            for j in 0..d {
                xt[j] -= t * ps[c][j];
            }
        }
        out.push(ym + pred * ys);
    }
    let _ = (idx, yt);
    (out, ws.len())
}

fn pls1(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let k = int_p(p, "n_components", 2).max(1) as usize;
    let max_train = int_p(p, "max_train", 2000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let (out, used) = pls_predict_raw(&xy, &idx, &z, &yt, &yz, &xm, &xs, ym, ys, k);
    Ok(AlgoOut { values: out, notes: vec![format!("PLS1 潜变量 {}", used)] })
}

fn gpr(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let noise = num_p(p, "noise", 0.1).abs().max(1e-6);
    let ls = num_p(p, "length_scale", 1.0).abs().max(1e-3);
    let max_train = int_p(p, "max_train", 200).clamp(10, 800) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), max_train.min(xy.x.len()), &mut rng, true);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let ym = mathx::mean(&yt);
    let yc: Vec<f64> = yt.iter().map(|v| v - ym).collect();
    let za = std_all(&xy, &xm, &xs);
    let m = z.len();
    let kf = |a: &[f64], b: &[f64]| -> f64 {
        let d2: f64 = a.iter().zip(b.iter()).map(|(u, v)| (u - v) * (u - v)).sum();
        (-d2 / (2.0 * ls * ls)).exp()
    };
    let mut km = vec![vec![0.0; m]; m];
    for i in 0..m {
        for j in 0..m {
            km[i][j] = kf(&z[i], &z[j]);
        }
        km[i][i] += noise * noise;
    }
    let mut rhs = yc;
    let a = solve_linear(&mut km, &mut rhs).ok_or_else(|| AppError::algo("GPR 核矩阵奇异，请增大 noise"))?;
    let out: Vec<f64> = za.iter().map(|row| ym + (0..m).map(|t| a[t] * kf(row, &z[t])).sum::<f64>()).collect();
    Ok(AlgoOut { values: out, notes: vec![format!("GPR 参考点 {}，l = {:.3}，noise = {:.3}", m, ls, noise)] })
}

fn linear_svc(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let c = num_p(p, "c", 1.0).max(0.0);
    let lr = num_p(p, "lr", 0.05).abs().max(1e-5);
    let epochs = int_p(p, "epochs", 300).clamp(1, 3000) as usize;
    let l2 = num_p(p, "l2", 1e-4).max(0.0);
    let max_train = int_p(p, "max_train", 2000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let ysign: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { -1.0 }).collect();
    let m = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let (mut w, mut b) = (vec![0.0; d], 0.0);
    for _ in 0..epochs {
        let mut gw = vec![0.0; d];
        let mut gb = 0.0;
        for i in 0..m {
            let score = b + z[i].iter().zip(w.iter()).map(|(u, v)| u * v).sum::<f64>();
            if ysign[i] * score < 1.0 {
                for j in 0..d {
                    gw[j] += -c * ysign[i] * z[i][j];
                }
                gb += -c * ysign[i];
            }
        }
        for j in 0..d {
            w[j] -= lr * (gw[j] / m as f64 + l2 * w[j]);
        }
        b -= lr * gb / m as f64;
    }
    let out: Vec<f64> = std_all(&xy, &xm, &xs)
        .iter()
        .map(|row| sigmoid(2.0 * (b + row.iter().zip(w.iter()).map(|(u, v)| u * v).sum::<f64>())))
        .collect();
    Ok(AlgoOut { values: out, notes: vec!["线性 SVM（hinge loss 次梯度）".into()] })
}

fn perceptron(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let lr = num_p(p, "lr", 0.05).abs().max(1e-5);
    let epochs = int_p(p, "epochs", 100).clamp(1, 2000) as usize;
    let max_train = int_p(p, "max_train", 2000).max(10) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let ys: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { -1.0 }).collect();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let m = z.len();
    let (mut w, mut b) = (vec![0.0; d], 0.0);
    let mut order: Vec<usize> = (0..m).collect();
    for _ in 0..epochs {
        for i in (1..m).rev() {
            let j = rng.gen_range(0..=i);
            order.swap(i, j);
        }
        for &i in &order {
            let score = b + z[i].iter().zip(w.iter()).map(|(u, v)| u * v).sum::<f64>();
            if ys[i] * score <= 0.0 {
                for j in 0..d {
                    w[j] += lr * ys[i] * z[i][j];
                }
                b += lr * ys[i];
            }
        }
    }
    let out = std_all(&xy, &xm, &xs)
        .iter()
        .map(|row| sigmoid(2.0 * (b + row.iter().zip(w.iter()).map(|(u, v)| u * v).sum::<f64>())))
        .collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn nearest_centroid(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 3000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (_, xm, xs) = standardize(&xt);
    let d = xs.len();
    let zall = std_all(&xy, &xm, &xs);
    let (mut c0, mut c1) = (vec![0.0; d], vec![0.0; d]);
    let (mut n0, mut n1) = (0usize, 0usize);
    for i in &idx {
        let z = &zall[*i];
        if xy.y[*i] > 0.5 {
            n1 += 1;
            for j in 0..d {
                c1[j] += z[j];
            }
        } else {
            n0 += 1;
            for j in 0..d {
                c0[j] += z[j];
            }
        }
    }
    if n0 == 0 || n1 == 0 {
        return Err(AppError::algo("最近质心分类需要目标变量同时包含 0 与 1 两类"));
    }
    for j in 0..d {
        c0[j] /= n0 as f64;
        c1[j] /= n1 as f64;
    }
    let out = zall
        .iter()
        .map(|row| {
            let d0: f64 = row.iter().zip(c0.iter()).map(|(a, b)| (a - b) * (a - b)).sum::<f64>().sqrt();
            let d1: f64 = row.iter().zip(c1.iter()).map(|(a, b)| (a - b) * (a - b)).sum::<f64>().sqrt();
            sigmoid(3.0 * (d0 - d1) / (d0 + d1 + 1e-9))
        })
        .collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn gbrt_classifier(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n_est = int_p(p, "n_estimators", 30).clamp(1, 300) as usize;
    let lr = num_p(p, "learning_rate", 0.1).abs().max(1e-4);
    let max_depth = int_p(p, "max_depth", 2).clamp(1, 8) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 100000) as usize;
    let max_thr = int_p(p, "max_thresholds", 8).clamp(1, 64) as usize;
    let max_train = int_p(p, "max_train", 1000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64);
    let n = xy.x.len();
    let train = subset_idx(n, max_train.min(n), &mut rng, false);
    let y01: Vec<f64> = xy.y.iter().map(|v| if *v > 0.5 { 1.0 } else { 0.0 }).collect();
    let pm = mathx::mean(&y01);
    let p0 = pm.clamp(0.02, 0.98);
    let f0 = (p0 / (1.0 - p0)).ln();
    let mut f = vec![f0; n];
    let x_train: Vec<Vec<f64>> = train.iter().map(|i| xy.x[*i].clone()).collect();
    for _ in 0..n_est {
        let resid: Vec<f64> = train.iter().map(|i| y01[*i] - sigmoid(f[*i])).collect();
        let sub: Vec<usize> = (0..train.len()).collect();
        let tree = build_cart(&x_train, &resid, &sub, 0, max_depth, min_leaf, max_thr);
        for i in 0..n {
            f[i] += lr * predict_cart(&tree, &xy.x[i]);
        }
    }
    Ok(AlgoOut { values: f.iter().map(|v| sigmoid(*v)).collect(), notes: Vec::new() })
}

fn rf_classifier(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n_trees = int_p(p, "n_trees", 16).clamp(1, 200) as usize;
    let max_depth = int_p(p, "max_depth", 5).clamp(1, 16) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 100000) as usize;
    let max_feat_frac = num_p(p, "max_features", 1.0).clamp(0.1, 1.0);
    let max_thr = int_p(p, "max_thresholds", 8).clamp(1, 64) as usize;
    let bootstrap = match p.get("bootstrap") { Some(Value::Bool(b)) => *b, _ => true };
    let max_train = int_p(p, "max_train", 1000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x5EED);
    let n = xy.x.len();
    let y01: Vec<f64> = xy.y.iter().map(|v| if *v > 0.5 { 1.0 } else { 0.0 }).collect();
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let train = subset_idx(n, max_train.min(n), &mut rng, true);
    let fcount = ((d as f64 * max_feat_frac).ceil() as usize).clamp(1, d);
    let mut trees = Vec::new();
    for _ in 0..n_trees {
        let mut idx: Vec<usize> = if bootstrap {
            (0..train.len()).map(|_| train[rng.gen_range(0..train.len())]).collect()
        } else {
            train.clone()
        };
        idx.sort_unstable();
        let mut xs = xy.x.clone();
        if fcount < d {
            let mut perm: Vec<usize> = (0..d).collect();
            for i in (1..d).rev() {
                let j = rng.gen_range(0..=i);
                perm.swap(i, j);
            }
            let keep: Vec<usize> = perm[..fcount].to_vec();
            for row in xs.iter_mut() {
                for j in 0..d {
                    if !keep.contains(&j) {
                        row[j] = 0.0;
                    }
                }
            }
        }
        trees.push(build_cart(&xs, &y01, &idx, 0, max_depth, min_leaf, max_thr));
    }
    let mut out = vec![0.0; n];
    for t in &trees {
        for (i, row) in xy.x.iter().enumerate() {
            out[i] += predict_cart(t, row).clamp(0.0, 1.0);
        }
    }
    for v in out.iter_mut() {
        *v /= trees.len().max(1) as f64;
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn bagging(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n_trees = int_p(p, "n_trees", 12).clamp(1, 100) as usize;
    let max_depth = int_p(p, "max_depth", 5).clamp(1, 16) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 100000) as usize;
    let max_thr = int_p(p, "max_thresholds", 8).clamp(1, 64) as usize;
    let max_train = int_p(p, "max_train", 1000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0xB466);
    let n = xy.x.len();
    let train = subset_idx(n, max_train.min(n), &mut rng, true);
    let mut trees = Vec::new();
    for _ in 0..n_trees {
        let mut idx: Vec<usize> = (0..train.len()).map(|_| train[rng.gen_range(0..train.len())]).collect();
        idx.sort_unstable();
        trees.push(build_cart(&xy.x, &xy.y, &idx, 0, max_depth, min_leaf, max_thr));
    }
    let mut out = vec![0.0; n];
    for t in &trees {
        for (i, row) in xy.x.iter().enumerate() {
            out[i] += predict_cart(t, row);
        }
    }
    for v in out.iter_mut() {
        *v /= trees.len().max(1) as f64;
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn ridge_classifier(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let alpha = num_p(p, "alpha", 1.0).max(0.0);
    let max_train = int_p(p, "max_train", 4000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let y01: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { 0.0 }).collect();
    let (w, b) = ridge_fit(&xt, &y01, alpha);
    let out = predict_linear(&xy.x, &w, b).into_iter().map(|v| sigmoid(4.0 * (v - 0.5))).collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn enet_fit(z: &[Vec<f64>], yz: &[f64], alpha: f64, l1_ratio: f64, max_iter: usize, tol: f64) -> Vec<f64> {
    let n = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let l1 = alpha * l1_ratio;
    let l2 = alpha * (1.0 - l1_ratio);
    let mut w = vec![0.0; d];
    for _ in 0..max_iter {
        let mut max_change = 0.0f64;
        for j in 0..d {
            let mut rho = 0.0;
            for i in 0..n {
                let mut pred = 0.0;
                for k in 0..d {
                    if k != j {
                        pred += w[k] * z[i][k];
                    }
                }
                rho += z[i][j] * (yz[i] - pred);
            }
            rho /= n as f64;
            let denom = z.iter().map(|r| r[j] * r[j]).sum::<f64>() / n as f64 + l2;
            let nw = (rho.abs() - l1).max(0.0) * rho.signum() / denom.max(1e-12);
            max_change = max_change.max((nw - w[j]).abs());
            w[j] = nw;
        }
        if max_change < tol {
            break;
        }
    }
    w
}

fn elasticnet_classifier(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let alpha = num_p(p, "alpha", 0.1).max(0.0);
    let l1_ratio = num_p(p, "l1_ratio", 0.5).clamp(0.0, 1.0);
    let max_iter = int_p(p, "max_iter", 500).clamp(1, 5000) as usize;
    let tol = num_p(p, "tol", 1e-6).max(1e-12);
    let max_train = int_p(p, "max_train", 4000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { 0.0 }).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let wz = enet_fit(&z, &yz, alpha, l1_ratio, max_iter, tol);
    let (wr, br) = raw_from_std(&wz, 0.0, &xm, &xs, ym, ys);
    let out = predict_linear(&xy.x, &wr, br).into_iter().map(|v| sigmoid(4.0 * (v - 0.5))).collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn dw_knn(s: &Samples, p: &Value, classify: bool) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let k = int_p(p, "k", 7).clamp(1, 200) as usize;
    let ref_size = int_p(p, "ref_size", 500).clamp(1, 20000) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64);
    let n = xy.x.len();
    let ref_idx = subset_idx(n, ref_size.min(n), &mut rng, true);
    let kk = k.min(ref_idx.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let mut dists: Vec<(f64, f64)> = ref_idx
            .iter()
            .map(|r| {
                let d2: f64 = xy.x[i].iter().zip(xy.x[*r].iter()).map(|(a, b)| (a - b) * (a - b)).sum();
                (d2.sqrt(), xy.y[*r])
            })
            .collect();
        dists.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let mut num = 0.0;
        let mut den = 0.0;
        for (d, y) in dists.iter().take(kk) {
            let w = 1.0 / (d + 1e-6);
            let val = if classify { if *y > 0.5 { 1.0 } else { 0.0 } } else { *y };
            num += w * val;
            den += w;
        }
        out.push(if den > 0.0 { num / den } else { f64::NAN });
    }
    Ok(AlgoOut { values: out, notes: vec![format!("距离加权 KNN，k = {}", kk)] })
}

fn pls_da(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let k = int_p(p, "n_components", 2).max(1) as usize;
    let max_train = int_p(p, "max_train", 2000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { 0.0 }).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let (pred, _) = pls_predict_raw(&xy, &idx, &z, &yt, &yz, &xm, &xs, ym, ys, k);
    Ok(AlgoOut { values: pred.into_iter().map(|v| sigmoid(4.0 * (v - 0.5))).collect(), notes: Vec::new() })
}

fn poly_logistic(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 2000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let expand = |row: &[f64]| -> Vec<f64> {
        let mut f = Vec::new();
        for (j, v) in row.iter().enumerate() {
            f.push(*v);
            f.push(v * v);
            for u in row.iter().skip(j + 1) {
                f.push(v * u);
            }
        }
        f
    };
    let fall: Vec<Vec<f64>> = xy.x.iter().map(|r| expand(r)).collect();
    let ft: Vec<Vec<f64>> = idx.iter().map(|i| fall[*i].clone()).collect();
    let (fz, fm, fs) = standardize(&ft);
    let fa: Vec<Vec<f64>> = fall
        .iter()
        .map(|row| row.iter().enumerate().map(|(j, v)| if fs[j] > EPS { (v - fm[j]) / fs[j] } else { 0.0 }).collect())
        .collect();
    let yt: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { 0.0 }).collect();
    let (w, b) = logistic_fit(&fz, &yt, num_p(p, "lr", 0.1), int_p(p, "epochs", 300).clamp(1, 3000) as usize, num_p(p, "l2", 0.001), 0.0, 0, false);
    Ok(AlgoOut { values: logistic_scores(&fa, &w, b), notes: vec![format!("二次多项式特征 {} 个", fa.first().map(|r| r.len()).unwrap_or(0))] })
}

fn gmm_score(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let k = int_p(p, "components", 2).clamp(1, 8) as usize;
    let max_iter = int_p(p, "max_iter", 50).clamp(1, 300) as usize;
    let n = x.len();
    let m = mathx::mean(&x);
    let sd = mathx::std_dev(&x, 1).max(EPS);
    let z: Vec<f64> = x.iter().map(|v| (v - m) / sd).collect();
    let mut sorted = z.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mut mu: Vec<f64> = (0..k).map(|c| sorted[((c as f64 + 0.5) / k as f64 * (n.max(1) - 1) as f64) as usize]).collect();
    let mut var = vec![1.0f64; k];
    let mut w = vec![1.0 / k as f64; k];
    let mut resp = vec![vec![0.0; k]; n];
    for _ in 0..max_iter {
        for i in 0..n {
            let mut sum = 0.0;
            for c in 0..k {
                let d = z[i] - mu[c];
                let v = var[c].max(1e-4);
                let val = w[c] * (-0.5 * d * d / v).exp() / v.sqrt();
                resp[i][c] = val;
                sum += val;
            }
            if sum > 0.0 {
                for c in 0..k {
                    resp[i][c] /= sum;
                }
            }
        }
        for c in 0..k {
            let nk: f64 = (0..n).map(|i| resp[i][c]).sum();
            if nk < 1e-8 {
                continue;
            }
            w[c] = nk / n as f64;
            mu[c] = (0..n).map(|i| resp[i][c] * z[i]).sum::<f64>() / nk;
            var[c] = ((0..n).map(|i| resp[i][c] * (z[i] - mu[c]).powi(2)).sum::<f64>() / nk).max(1e-4);
        }
    }
    let out: Vec<f64> = z
        .iter()
        .map(|xv| {
            let dens: f64 = (0..k).map(|c| w[c] * (-0.5 * (xv - mu[c]).powi(2) / var[c]).exp() / (2.0 * PI * var[c]).sqrt()).sum();
            dens.max(1e-300).ln() - sd.ln()
        })
        .collect();
    Ok(AlgoOut { values: out, notes: vec![format!("1D GMM，{} 个成分，对数似然评分", k)] })
}

fn kmeans_1d(s: &Samples, p: &Value, medoids: bool) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let k = int_p(p, "k", 3).clamp(1, 12) as usize;
    let max_iter = int_p(p, "max_iter", 40).clamp(1, 200) as usize;
    let n = x.len();
    if n == 0 {
        return Ok(AlgoOut { values: Vec::new(), notes: Vec::new() });
    }
    let m = mathx::mean(&x);
    let sd = mathx::std_dev(&x, 1).max(EPS);
    let z: Vec<f64> = x.iter().map(|v| (v - m) / sd).collect();
    let mut sorted = z.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64);
    let kk = k.min(n);
    let mut centers: Vec<f64> = if medoids {
        let mut idx: Vec<usize> = (0..n).collect();
        for i in (1..n).rev() {
            let j = rng.gen_range(0..=i);
            idx.swap(i, j);
        }
        idx.into_iter().take(kk).map(|i| z[i]).collect()
    } else {
        (0..kk).map(|c| sorted[((c as f64 + 0.5) / kk as f64 * (n - 1) as f64) as usize]).collect()
    };
    let mut assign = vec![0usize; n];
    for _ in 0..max_iter {
        for i in 0..n {
            let mut best = 0;
            let mut bd = f64::INFINITY;
            for (c, ctr) in centers.iter().enumerate() {
                let d = (z[i] - ctr).abs();
                if d < bd {
                    bd = d;
                    best = c;
                }
            }
            assign[i] = best;
        }
        for c in 0..kk {
            let members: Vec<usize> = (0..n).filter(|i| assign[*i] == c).collect();
            if members.is_empty() {
                continue;
            }
            if medoids {
                let mut vals: Vec<f64> = members.iter().map(|i| z[*i]).collect();
                vals.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                let med = vals[vals.len() / 2];
                centers[c] = vals.iter().cloned().min_by(|a, b| (a - med).abs().partial_cmp(&(b - med).abs()).unwrap_or(std::cmp::Ordering::Equal)).unwrap_or(med);
            } else {
                centers[c] = members.iter().map(|i| z[*i]).sum::<f64>() / members.len() as f64;
            }
        }
    }
    let out: Vec<f64> = (0..n)
        .map(|i| {
            let d = (0..kk).map(|c| (z[i] - centers[c]).abs()).fold(f64::INFINITY, f64::min);
            d * sd
        })
        .collect();
    Ok(AlgoOut { values: out, notes: vec![if medoids { format!("K-Medoids（{} 簇）距离", kk) } else { format!("K-Means（{} 簇）簇内距离", kk) }] })
}

fn best_single_feature(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 4000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let mut best_j = 0;
    let mut best_corr = -1.0;
    let ybar = mathx::mean(&xy.y);
    let syy: f64 = xy.y.iter().map(|v| (v - ybar) * (v - ybar)).sum();
    for j in 0..d {
        let col: Vec<f64> = idx.iter().map(|i| xy.x[*i][j]).collect();
        let m = mathx::mean(&col);
        let sxx: f64 = col.iter().map(|v| (v - m) * (v - m)).sum();
        let sxy: f64 = idx.iter().map(|i| (xy.x[*i][j] - m) * (xy.y[*i] - ybar)).sum();
        let c = if sxx > EPS && syy > EPS { (sxy * sxy) / (sxx * syy) } else { 0.0 };
        if c > best_corr {
            best_corr = c;
            best_j = j;
        }
    }
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| vec![xy.x[*i][best_j]]).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (w, b) = ridge_fit(&xt, &yt, 1e-10);
    let out = predict_linear(&xy.x.iter().map(|r| vec![r[best_j]]).collect::<Vec<_>>(), &w, b);
    let _ = best_corr;
    Ok(AlgoOut { values: out, notes: vec![format!("选中特征：{}", xy.names.get(best_j).cloned().unwrap_or_default())] })
}

fn median_of(mut v: Vec<f64>) -> f64 {
    if v.is_empty() {
        return 0.0;
    }
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let n = v.len();
    if n % 2 == 1 { v[n / 2] } else { 0.5 * (v[n / 2 - 1] + v[n / 2]) }
}

fn theil_sen(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 120).clamp(10, 250) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let mut slopes = vec![0.0; d];
    for j in 0..d {
        let mut s: Vec<f64> = Vec::new();
        for a in 0..idx.len() {
            for b in (a + 1)..idx.len() {
                let (ia, ib) = (idx[a], idx[b]);
                let dx = xy.x[ib][j] - xy.x[ia][j];
                if dx.abs() > EPS {
                    s.push((xy.y[ib] - xy.y[ia]) / dx);
                }
            }
        }
        slopes[j] = median_of(s);
    }
    let intercepts: Vec<f64> = idx
        .iter()
        .map(|i| xy.y[*i] - (0..d).map(|j| slopes[j] * xy.x[*i][j]).sum::<f64>())
        .collect();
    let b0 = median_of(intercepts);
    Ok(AlgoOut { values: predict_linear(&xy.x, &slopes, b0), notes: Vec::new() })
}

fn ransac(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let iters = int_p(p, "iters", 80).clamp(5, 500) as usize;
    let threshold = num_p(p, "threshold", 0.5).abs().max(1e-6);
    let max_train = int_p(p, "max_train", 300).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x52414e);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let m = z.len();
    let d = xs.len();
    let mut best_w: Option<(Vec<f64>, f64)> = None;
    let mut best_inliers = 0usize;
    for _ in 0..iters {
        let mut pick_idx: Vec<usize> = Vec::new();
        while pick_idx.len() < (d + 1).min(m) {
            let r = rng.gen_range(0..m);
            if !pick_idx.contains(&r) {
                pick_idx.push(r);
            }
        }
        let mut mat = vec![vec![0.0; d + 1]; d + 1];
        let mut rhs = vec![0.0; d + 1];
        for (r, &i) in pick_idx.iter().enumerate() {
            for j in 0..d {
                mat[r][j] = z[i][j];
            }
            mat[r][d] = 1.0;
            rhs[r] = yz[i];
        }
        let sol = match solve_linear(&mut mat, &mut rhs) {
            Some(s) => s,
            None => continue,
        };
        let (w, b) = (sol[..d].to_vec(), sol[d]);
        let cnt = (0..m)
            .filter(|i| {
                let pred = b + z[*i].iter().zip(w.iter()).map(|(u, v)| u * v).sum::<f64>();
                (yz[*i] - pred).abs() < threshold
            })
            .count();
        if cnt > best_inliers {
            best_inliers = cnt;
            best_w = Some((w, b));
        }
    }
    let (wz, bz) = best_w.ok_or_else(|| AppError::algo("RANSAC 未找到有效模型"))?;
    // refit on inliers
    let inl: Vec<usize> = (0..m)
        .filter(|i| {
            let pred = bz + z[*i].iter().zip(wz.iter()).map(|(u, v)| u * v).sum::<f64>();
            (yz[*i] - pred).abs() < threshold
        })
        .collect();
    let (wfinal, bfinal) = if inl.len() >= d + 1 {
        let xin: Vec<Vec<f64>> = inl.iter().map(|i| z[*i].clone()).collect();
        let yin: Vec<f64> = inl.iter().map(|i| yz[*i]).collect();
        let (w, b) = ridge_fit(&xin, &yin, 1e-10);
        (w, b)
    } else {
        (wz, bz)
    };
    let za = std_all(&xy, &xm, &xs);
    let out: Vec<f64> = za.iter().map(|row| ym + (bfinal + row.iter().zip(wfinal.iter()).map(|(u, v)| u * v).sum::<f64>()) * ys).collect();
    Ok(AlgoOut { values: out, notes: vec![format!("RANSAC 内点 {} / {}（阈值 {:.2}σ）", inl.len().max(best_inliers), m, threshold)] })
}

fn l1_logistic(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let lr = num_p(p, "lr", 0.1).abs().max(1e-5);
    let epochs = int_p(p, "epochs", 200).clamp(1, 2000) as usize;
    let l1 = num_p(p, "l1", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 2000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, true);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let y: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { 0.0 }).collect();
    let (w, b) = logistic_fit(&z, &y, lr, epochs, 0.0, l1, int_p(p, "seed", 42) as u64 ^ 0x11, true);
    Ok(AlgoOut { values: logistic_scores(&std_all(&xy, &xm, &xs), &w, b), notes: vec![format!("L1 逻辑回归，非零权重 {}", w.iter().filter(|v| v.abs() > 1e-6).count())] })
}

fn stump(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 100000) as usize;
    let max_thr = int_p(p, "max_thresholds", 32).clamp(1, 128) as usize;
    let max_train = int_p(p, "max_train", 4000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let tree = build_cart(&xy.x, &xy.y, &idx, 0, 1, min_leaf, max_thr);
    Ok(AlgoOut { values: xy.x.iter().map(|r| predict_cart(&tree, r)).collect(), notes: vec!["单层决策树桩".into()] })
}

fn interaction_ridge(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let alpha = num_p(p, "alpha", 1.0).max(0.0);
    let max_train = int_p(p, "max_train", 3000).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let expand = |row: &[f64]| -> Vec<f64> {
        let mut f = Vec::new();
        for (j, v) in row.iter().enumerate() {
            f.push(*v);
            f.push(v * v);
            for u in row.iter().skip(j + 1) {
                f.push(v * u);
            }
        }
        f
    };
    let ft: Vec<Vec<f64>> = z.iter().map(|r| expand(r)).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (w, b) = ridge_fit(&ft, &yt, alpha);
    let za = std_all(&xy, &xm, &xs);
    let fa: Vec<Vec<f64>> = za.iter().map(|r| expand(r)).collect();
    Ok(AlgoOut { values: predict_linear(&fa, &w, b), notes: vec![format!("二次响应面特征 {} 个", fa.first().map(|r| r.len()).unwrap_or(0))] })
}

fn kde_classifier(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let bw_p = num_p(p, "bandwidth", 0.0);
    let ref_size = int_p(p, "ref_size", 400).clamp(10, 4000) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x4b4445);
    let idx = subset_idx(xy.x.len(), ref_size.min(xy.x.len()), &mut rng, true);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (_, xm, xs) = standardize(&xt);
    let d = xs.len();
    let za = std_all(&xy, &xm, &xs);
    let mut r0: Vec<Vec<f64>> = Vec::new();
    let mut r1: Vec<Vec<f64>> = Vec::new();
    for i in &idx {
        if xy.y[*i] > 0.5 { r1.push(za[*i].clone()); } else { r0.push(za[*i].clone()); }
    }
    if r0.is_empty() || r1.is_empty() {
        return Err(AppError::algo("KDE 分类需要目标变量同时包含 0 与 1 两类"));
    }
    let h = |n: usize| -> f64 {
        if bw_p > 0.0 {
            bw_p
        } else {
            (n as f64).powf(-1.0 / (d as f64 + 4.0)).max(0.05)
        }
    };
    let h0 = h(r0.len());
    let h1 = h(r1.len());
    let prior0 = (r0.len() as f64 + 1.0) / (r0.len() + r1.len() + 2) as f64;
    let prior1 = 1.0 - prior0;
    let out: Vec<f64> = za
        .iter()
        .map(|row| {
            let ld = |refs: &[Vec<f64>], hh: f64| -> f64 {
                let mut max = f64::NEG_INFINITY;
                let mut vals = Vec::with_capacity(refs.len());
                for r in refs {
                    let d2: f64 = row.iter().zip(r.iter()).map(|(a, b)| (a - b) * (a - b)).sum();
                    let l = -d2 / (2.0 * hh * hh);
                    if l > max {
                        max = l;
                    }
                    vals.push(l);
                }
                let s: f64 = vals.iter().map(|v| (v - max).exp()).sum::<f64>();
                max + s.max(1e-300).ln() - (refs.len() as f64).ln()
            };
            let l0 = ld(&r0, h0) + prior0.ln();
            let l1 = ld(&r1, h1) + prior1.ln();
            sigmoid(l1 - l0)
        })
        .collect();
    Ok(AlgoOut { values: out, notes: vec![format!("KDE Bayes：带宽 {:.3} / {:.3}", h0, h1)] })
}

fn build_extra_tree(x: &[Vec<f64>], y: &[f64], idx: &[usize], depth: usize, max_depth: usize, min_leaf: usize, max_thr: usize, rng: &mut StdRng) -> Vec<TreeNode> {
    let mut nodes: Vec<TreeNode> = Vec::new();
    fn rec(x: &[Vec<f64>], y: &[f64], idx: &[usize], depth: usize, max_depth: usize, min_leaf: usize, max_thr: usize, rng: &mut StdRng, nodes: &mut Vec<TreeNode>) -> usize {
        let mean_v = idx.iter().map(|i| y[*i]).sum::<f64>() / idx.len().max(1) as f64;
        let id = nodes.len();
        nodes.push(TreeNode { feature: 0, thr: 0.0, left: 0, right: 0, value: mean_v, leaf: true });
        if depth >= max_depth || idx.len() < min_leaf * 2 {
            return id;
        }
        let sst: f64 = idx.iter().map(|i| (y[*i] - mean_v).powi(2)).sum();
        if sst <= 1e-12 {
            return id;
        }
        let d = x.first().map(|r| r.len()).unwrap_or(0);
        let base_score = { let s: f64 = idx.iter().map(|i| y[*i]).sum(); s * s / idx.len() as f64 };
        let mut best_score = base_score;
        let mut best_f = 0usize;
        let mut best_t = 0.0f64;
        for f in 0..d {
            let mut lo = f64::INFINITY;
            let mut hi = f64::NEG_INFINITY;
            for i in idx {
                let v = x[*i][f];
                if v < lo { lo = v; }
                if v > hi { hi = v; }
            }
            if hi - lo <= 1e-12 {
                continue;
            }
            for _ in 0..max_thr.max(1) {
                let thr = rng.gen_range(lo..=hi);
                let (mut sl, mut nl, mut sr, mut nr) = (0.0, 0usize, 0.0, 0usize);
                for i in idx {
                    if x[*i][f] <= thr { sl += y[*i]; nl += 1; } else { sr += y[*i]; nr += 1; }
                }
                if nl < min_leaf || nr < min_leaf {
                    continue;
                }
                let score = sl * sl / nl as f64 + sr * sr / nr as f64;
                if score > best_score {
                    best_score = score;
                    best_f = f;
                    best_t = thr;
                }
            }
        }
        if best_score <= base_score + 1e-12 {
            return id;
        }
        let mut li = Vec::new();
        let mut ri = Vec::new();
        for i in idx {
            if x[*i][best_f] <= best_t { li.push(*i); } else { ri.push(*i); }
        }
        if li.is_empty() || ri.is_empty() {
            return id;
        }
        let l = rec(x, y, &li, depth + 1, max_depth, min_leaf, max_thr, rng, nodes);
        let r = rec(x, y, &ri, depth + 1, max_depth, min_leaf, max_thr, rng, nodes);
        nodes[id] = TreeNode { feature: best_f, thr: best_t, left: l, right: r, value: mean_v, leaf: false };
        id
    }
    rec(x, y, idx, depth, max_depth, min_leaf, max_thr, rng, &mut nodes);
    nodes
}

fn extra_trees(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let n_trees = int_p(p, "n_trees", 12).clamp(1, 100) as usize;
    let max_depth = int_p(p, "max_depth", 5).clamp(1, 16) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 100000) as usize;
    let max_thr = int_p(p, "max_thresholds", 8).clamp(1, 32) as usize;
    let max_train = int_p(p, "max_train", 800).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0xE87A);
    let n = xy.x.len();
    let train = subset_idx(n, max_train.min(n), &mut rng, false);
    let mut trees = Vec::new();
    for _ in 0..n_trees {
        trees.push(build_extra_tree(&xy.x, &xy.y, &train, 0, max_depth, min_leaf, max_thr, &mut rng));
    }
    let mut out = vec![0.0; n];
    for t in &trees {
        for (i, row) in xy.x.iter().enumerate() {
            out[i] += predict_cart(t, row);
        }
    }
    for v in out.iter_mut() {
        *v /= trees.len().max(1) as f64;
    }
    Ok(AlgoOut { values: out, notes: vec!["极端随机树（随机阈值切分）".into()] })
}

// ===========================================================================
// Neural pack (15)
// ===========================================================================

#[allow(dead_code)]
#[derive(Clone, Copy)]
enum Act { Tanh, Relu, Sigmoid }

fn act_fn(kind: Act, x: f64) -> f64 {
    match kind {
        Act::Tanh => x.tanh(),
        Act::Relu => x.max(0.0),
        Act::Sigmoid => sigmoid(x),
    }
}
fn act_grad(kind: Act, pre: f64, out: f64) -> f64 {
    match kind {
        Act::Tanh => 1.0 - out * out,
        Act::Relu => if pre > 0.0 { 1.0 } else { 0.0 },
        Act::Sigmoid => out * (1.0 - out),
    }
}

#[allow(clippy::too_many_arguments)]
fn mlp_core(s: &Samples, p: &Value, hidden: usize, act: Act, opt: &str, def_lr: f64, def_epochs: i64, def_max: i64) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let lr = num_p(p, "lr", def_lr).abs().max(1e-5);
    let epochs = int_p(p, "epochs", def_epochs).clamp(1, 3000) as usize;
    let l2 = num_p(p, "l2", 1e-4).max(0.0);
    let momentum = num_p(p, "momentum", 0.9).clamp(0.0, 0.99);
    let max_train = int_p(p, "max_train", def_max).max(10) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let m = z.len();
    let d = xs.len();
    let scale = if matches!(act, Act::Relu) { (2.0 / d as f64).sqrt() } else { (1.0 / d as f64).sqrt() };
    let mut w1 = vec![vec![0.0; d]; hidden];
    let mut b1 = vec![0.0; hidden];
    let mut w2 = vec![0.0; hidden];
    let mut b2 = 0.0f64;
    for h in 0..hidden {
        for j in 0..d {
            w1[h][j] = rng.gen_range(-scale..scale);
        }
        w2[h] = rng.gen_range(-0.5..0.5) / (hidden as f64).sqrt();
    }
    // optimiser state
    let mut mw1 = vec![vec![0.0; d]; hidden];
    let mut vw1 = vec![vec![0.0; d]; hidden];
    let mut gw1 = vec![vec![0.0; d]; hidden];
    let mut mb1 = vec![0.0; hidden];
    let mut vb1 = vec![0.0; hidden];
    let mut gb1 = vec![0.0; hidden];
    let mut mw2 = vec![0.0; hidden];
    let mut vw2 = vec![0.0; hidden];
    let mut gw2 = vec![0.0; hidden];
    let mut mb2 = 0.0;
    let mut vb2 = 0.0;
    let mut gb2 = 0.0;
    for ep in 1..=epochs {
        let mut dw1 = vec![vec![0.0; d]; hidden];
        let mut db1 = vec![0.0; hidden];
        let mut dw2 = vec![0.0; hidden];
        let mut db2 = 0.0;
        for i in 0..m {
            let mut pre = vec![0.0; hidden];
            let mut out = vec![0.0; hidden];
            let mut yhat = b2;
            for h in 0..hidden {
                let mut s0 = b1[h];
                for j in 0..d {
                    s0 += w1[h][j] * z[i][j];
                }
                pre[h] = s0;
                out[h] = act_fn(act, s0);
                yhat += w2[h] * out[h];
            }
            let err = yhat - yz[i];
            db2 += err;
            for h in 0..hidden {
                dw2[h] += err * out[h];
                let dh = err * w2[h] * act_grad(act, pre[h], out[h]);
                db1[h] += dh;
                for j in 0..d {
                    dw1[h][j] += dh * z[i][j];
                }
            }
        }
        let inv = 1.0 / m as f64;
        if opt == "adam" {
            let b1c = 1.0 - 0.9f64.powi(ep as i32);
            let b2c = 1.0 - 0.999f64.powi(ep as i32);
            for h in 0..hidden {
                for j in 0..d {
                    let g = dw1[h][j] * inv + l2 * w1[h][j];
                    mw1[h][j] = 0.9 * mw1[h][j] + 0.1 * g;
                    vw1[h][j] = 0.999 * vw1[h][j] + 0.001 * g * g;
                    w1[h][j] -= lr * (mw1[h][j] / b1c) / ((vw1[h][j] / b2c).sqrt() + 1e-8);
                }
                let g = db1[h] * inv;
                mb1[h] = 0.9 * mb1[h] + 0.1 * g;
                vb1[h] = 0.999 * vb1[h] + 0.001 * g * g;
                b1[h] -= lr * (mb1[h] / b1c) / ((vb1[h] / b2c).sqrt() + 1e-8);
            }
            for h in 0..hidden {
                let g = dw2[h] * inv + l2 * w2[h];
                mw2[h] = 0.9 * mw2[h] + 0.1 * g;
                vw2[h] = 0.999 * vw2[h] + 0.001 * g * g;
                w2[h] -= lr * (mw2[h] / b1c) / ((vw2[h] / b2c).sqrt() + 1e-8);
            }
            let g = db2 * inv;
            mb2 = 0.9 * mb2 + 0.1 * g;
            vb2 = 0.999 * vb2 + 0.001 * g * g;
            b2 -= lr * (mb2 / b1c) / ((vb2 / b2c).sqrt() + 1e-8);
        } else {
            let mom = if opt == "momentum" { momentum } else { 0.0 };
            for h in 0..hidden {
                for j in 0..d {
                    gw1[h][j] = mom * gw1[h][j] + dw1[h][j] * inv + l2 * w1[h][j];
                    w1[h][j] -= lr * gw1[h][j];
                }
                gb1[h] = mom * gb1[h] + db1[h] * inv;
                b1[h] -= lr * gb1[h];
            }
            for h in 0..hidden {
                gw2[h] = mom * gw2[h] + dw2[h] * inv + l2 * w2[h];
                w2[h] -= lr * gw2[h];
            }
            gb2 = mom * gb2 + db2 * inv;
            b2 -= lr * gb2;
        }
    }
    let za = std_all(&xy, &xm, &xs);
    let out: Vec<f64> = za
        .iter()
        .map(|row| {
            let mut yhat = b2;
            for h in 0..hidden {
                let mut s0 = b1[h];
                for j in 0..d {
                    s0 += w1[h][j] * row[j];
                }
                yhat += w2[h] * act_fn(act, s0);
            }
            ym + yhat * ys
        })
        .collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn momentum_mlp(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let hidden = int_p(p, "hidden", 12).clamp(1, 128) as usize;
    mlp_core(s, p, hidden, Act::Tanh, "momentum", 0.05, 100, 1200)
}
fn adam_mlp(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let hidden = int_p(p, "hidden", 12).clamp(1, 128) as usize;
    mlp_core(s, p, hidden, Act::Tanh, "adam", 0.02, 120, 1200)
}
fn relu_mlp(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let hidden = int_p(p, "hidden", 16).clamp(1, 128) as usize;
    mlp_core(s, p, hidden, Act::Relu, "adam", 0.03, 120, 1200)
}

fn lvq(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let nproto = int_p(p, "prototypes", 8).clamp(2, 64) as usize;
    let lr = num_p(p, "lr", 0.1).abs().max(1e-4);
    let epochs = int_p(p, "epochs", 30).clamp(1, 300) as usize;
    let max_train = int_p(p, "max_train", 1500).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x4c5651);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, true);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { 0.0 }).collect();
    let (z, xm, xs) = standardize(&xt);
    let n0 = yt.iter().filter(|y| **y < 0.5).count();
    let n1 = yt.len() - n0;
    if n0 == 0 || n1 == 0 {
        return Err(AppError::algo("LVQ 需要目标变量同时包含 0 与 1 两类"));
    }
    let k0 = (nproto / 2).clamp(1, n0);
    let k1 = (nproto - k0).clamp(1, n1);
    let mut protos: Vec<(Vec<f64>, f64)> = Vec::new();
    for cls in [0.0, 1.0] {
        let members: Vec<usize> = (0..z.len()).filter(|i| yt[*i] == cls).collect();
        let need = if cls < 0.5 { k0 } else { k1 };
        for k in 0..need {
            let pick_i = members[(k * members.len()) / need];
            protos.push((z[pick_i].clone(), cls));
        }
    }
    let m = z.len();
    let mut order: Vec<usize> = (0..m).collect();
    for ep in 0..epochs {
        for i in (1..m).rev() {
            let j = rng.gen_range(0..=i);
            order.swap(i, j);
        }
        let eta = lr / (1.0 + 0.05 * ep as f64);
        for &i in &order {
            let mut best = 0usize;
            let mut bd = f64::INFINITY;
            for (pi, (pv, _)) in protos.iter().enumerate() {
                let d2: f64 = z[i].iter().zip(pv.iter()).map(|(a, b)| (a - b) * (a - b)).sum();
                if d2 < bd {
                    bd = d2;
                    best = pi;
                }
            }
            let same = (protos[best].1 - yt[i]).abs() < 0.5;
            for (j, &row) in z[i].iter().enumerate() {
                let diff = row - protos[best].0[j];
                protos[best].0[j] += if same { eta * diff } else { -eta * diff };
            }
        }
    }
    let za = std_all(&xy, &xm, &xs);
    let d = xs.len();
    let out: Vec<f64> = za
        .iter()
        .map(|row| {
            let mut d0 = f64::INFINITY;
            let mut d1 = f64::INFINITY;
            let _ = d;
            for (pv, cls) in &protos {
                let dist: f64 = row.iter().zip(pv.iter()).map(|(a, b)| (a - b) * (a - b)).sum::<f64>().sqrt();
                if *cls > 0.5 { if dist < d1 { d1 = dist; } } else if dist < d0 { d0 = dist; }
            }
            sigmoid(4.0 * (d0 - d1) / (d0 + d1 + 1e-9))
        })
        .collect();
    Ok(AlgoOut { values: out, notes: vec![format!("LVQ 原型 {} 个", protos.len())] })
}

fn som_quant(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let nodes = int_p(p, "nodes", 8).clamp(2, 64) as usize;
    let lr0 = num_p(p, "lr0", 0.5).clamp(0.01, 1.0);
    let epochs = int_p(p, "epochs", 10).clamp(1, 200) as usize;
    let max_train = int_p(p, "max_train", 1000).max(10) as usize;
    let n = x.len();
    let m = mathx::mean(&x);
    let sd = mathx::std_dev(&x, 1).max(EPS);
    let z: Vec<f64> = x.iter().map(|v| (v - m) / sd).collect();
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x534f4d);
    let tr: Vec<f64> = subset_idx(n, max_train.min(n), &mut rng, false).into_iter().map(|i| z[i]).collect();
    let mut w: Vec<f64> = (0..nodes).map(|k| -1.5 + 3.0 * k as f64 / (nodes - 1) as f64).collect();
    for ep in 0..epochs {
        let eta = lr0 * (1.0 - ep as f64 / epochs as f64).max(0.05);
        let sigma = (nodes as f64 * 0.35 * (1.0 - ep as f64 / epochs as f64)).max(0.6);
        for &v in &tr {
            let mut bmu = 0;
            let mut bd = f64::INFINITY;
            for (k, wk) in w.iter().enumerate() {
                let d = (v - wk).abs();
                if d < bd { bd = d; bmu = k; }
            }
            for (k, wk) in w.iter_mut().enumerate() {
                let dk = k as f64 - bmu as f64;
                let h = (-(dk * dk) / (2.0 * sigma * sigma)).exp();
                *wk += eta * h * (v - *wk);
            }
        }
    }
    let out: Vec<f64> = z
        .iter()
        .map(|v| {
            let dmin = w.iter().map(|wk| (v - wk).abs()).fold(f64::INFINITY, f64::min);
            dmin * sd
        })
        .collect();
    Ok(AlgoOut { values: out, notes: vec![format!("SOM {} 个节点，量化误差（原始尺度）", nodes)] })
}

fn esn(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let res = int_p(p, "reservoir", 32).clamp(4, 128) as usize;
    let rho = num_p(p, "spectral_radius", 0.9).clamp(0.05, 1.5);
    let leak = num_p(p, "leak", 0.3).clamp(0.01, 1.0);
    let ridge = num_p(p, "ridge", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 600).max(20) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x45534e);
    let n = xy.x.len();
    let idx = subset_idx(n, max_train.min(n), &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (_, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let d = xs.len();
    let za = std_all(&xy, &xm, &xs);
    let mut win = vec![vec![0.0; d]; res];
    for r in 0..res {
        for j in 0..d {
            win[r][j] = rng.gen_range(-0.5..0.5);
        }
    }
    let mut w = vec![vec![0.0; res]; res];
    for i in 0..res {
        for j in 0..res {
            w[i][j] = rng.gen_range(-1.0..1.0);
        }
    }
    // scale spectral radius via Gershgorin / power iteration
    let mut xv = vec![1.0; res];
    for _ in 0..12 {
        let mut yv = vec![0.0; res];
        for i in 0..res {
            for j in 0..res {
                yv[i] += w[i][j] * xv[j];
            }
        }
        let norm = yv.iter().map(|v| v * v).sum::<f64>().sqrt().max(EPS);
        for v in yv.iter_mut() { *v /= norm; }
        xv = yv;
    }
    let mut yv = vec![0.0; res];
    for i in 0..res { for j in 0..res { yv[i] += w[i][j] * xv[j]; } }
    let est = yv.iter().map(|v| v * v).sum::<f64>().sqrt().max(EPS);
    let scale = rho / est;
    for row in w.iter_mut() { for v in row.iter_mut() { *v *= scale; } }
    let mut h = vec![0.0; res];
    let mut hs: Vec<Vec<f64>> = Vec::with_capacity(n);
    for row in &za {
        let mut pre = vec![0.0; res];
        for r in 0..res {
            let mut s0 = 0.0;
            for j in 0..d { s0 += win[r][j] * row[j]; }
            for j in 0..res { s0 += w[r][j] * h[j]; }
            pre[r] = s0;
        }
        for r in 0..res {
            h[r] = (1.0 - leak) * h[r] + leak * pre[r].tanh();
        }
        hs.push(h.clone());
    }
    let htr: Vec<Vec<f64>> = idx.iter().map(|i| hs[*i].clone()).collect();
    let ytr: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (coef, b0) = ridge_fit(&htr, &ytr, ridge);
    let out: Vec<f64> = hs.iter().map(|row| b0 + row.iter().zip(coef.iter()).map(|(a, b)| a * b).sum::<f64>()).collect();
    let _ = (ym, ys);
    Ok(AlgoOut { values: out, notes: vec![format!("ESN 储备池 {}，谱半径 {:.2}", res, rho)] })
}

fn fuzzy_nn(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let rules = int_p(p, "rules", 3).clamp(1, 7) as usize;
    let ridge = num_p(p, "ridge", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 1000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let d = xs.len();
    let centers: Vec<Vec<f64>> = (0..rules)
        .map(|r| {
            let c = if rules == 1 { 0.0 } else { -1.2 + 2.4 * r as f64 / (rules - 1) as f64 };
            vec![c; d]
        })
        .collect();
    let feats = |row: &[f64]| -> Vec<f64> {
        let mut f = Vec::with_capacity(d * rules);
        for j in 0..d {
            let mut vals = Vec::with_capacity(rules);
            let mut sum = 0.0;
            for r in 0..rules {
                let z0 = (row[j] - centers[r][j]) / 0.7;
                let m = (-0.5 * z0 * z0).exp();
                vals.push(m);
                sum += m;
            }
            let sum = sum.max(EPS);
            for v in vals { f.push(v / sum); }
        }
        f
    };
    let ft: Vec<Vec<f64>> = z.iter().map(|r| feats(r)).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (w, b) = ridge_fit(&ft, &yt, ridge);
    let za = std_all(&xy, &xm, &xs);
    let fa: Vec<Vec<f64>> = za.iter().map(|r| feats(r)).collect();
    Ok(AlgoOut { values: predict_linear(&fa, &w, b), notes: vec![format!("模糊规则 {} 条，隶属特征 {} 个", rules, d * rules)] })
}

fn rff(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let feats = int_p(p, "features", 32).clamp(2, 256) as usize;
    let gamma = num_p(p, "gamma", 0.5).max(1e-4);
    let ridge = num_p(p, "ridge", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 800).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x524646);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let d = xs.len();
    let mut w = vec![vec![0.0; d]; feats];
    let mut b = vec![0.0; feats];
    for h in 0..feats {
        for j in 0..d {
            let u1 = rng.gen::<f64>().max(1e-12);
            let u2 = rng.gen::<f64>();
            let n01 = (-2.0 * u1.ln()).sqrt() * (2.0 * PI * u2).cos();
            w[h][j] = n01 * (2.0 * gamma).sqrt();
        }
        b[h] = rng.gen_range(0.0..2.0 * PI);
    }
    let feats_of = |row: &[f64]| -> Vec<f64> {
        (0..feats)
            .map(|h| {
                let mut s0 = b[h];
                for j in 0..d { s0 += w[h][j] * row[j]; }
                s0.cos()
            })
            .collect()
    };
    let ft: Vec<Vec<f64>> = z.iter().map(|r| feats_of(r)).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (coef, b0) = ridge_fit(&ft, &yt, ridge);
    let za = std_all(&xy, &xm, &xs);
    let fa: Vec<Vec<f64>> = za.iter().map(|r| feats_of(r)).collect();
    Ok(AlgoOut { values: predict_linear(&fa, &coef, b0), notes: vec![format!("随机傅里叶特征 {} 个", feats)] })
}

fn cmac(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let res_bins = int_p(p, "resolution", 8).clamp(2, 32) as usize;
    let ridge = num_p(p, "ridge", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 800).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let d = xs.len();
    let mut lo = vec![f64::INFINITY; d];
    let mut hi = vec![f64::NEG_INFINITY; d];
    for row in &z {
        for j in 0..d {
            if row[j] < lo[j] { lo[j] = row[j]; }
            if row[j] > hi[j] { hi[j] = row[j]; }
        }
    }
    let table = (res_bins * res_bins * 4).clamp(64, 512);
    let hashes = |row: &[f64], offset: usize| -> usize {
        let mut h = 1469598103u64;
        for j in 0..d {
            let span = (hi[j] - lo[j]).max(EPS);
            let u = ((row[j] - lo[j]) / span).clamp(0.0, 0.999999);
            let b = (((u * res_bins as f64) as usize + offset + j * 3) % res_bins) as u64;
            h = (h ^ (b + 0x9E3779B97F4A7C15u64.wrapping_mul(j as u64 + 1))).wrapping_mul(1099511628211);
            h ^= h >> 29;
        }
        (h as usize) % table
    };
    let mut a = vec![vec![0.0f64; table]; table];
    let mut rhs = vec![0.0f64; table];
    for (r, &i) in idx.iter().enumerate() {
        let h1 = hashes(&z[r], 0);
        let h2 = hashes(&z[r], 1);
        let cells = if h1 == h2 { vec![h1] } else { vec![h1, h2] };
        for &c1 in &cells {
            rhs[c1] += xy.y[i];
            for &c2 in &cells {
                a[c1][c2] += 1.0;
            }
        }
    }
    for t in 0..table {
        a[t][t] += ridge + 1e-6;
    }
    let weights = solve_linear(&mut a, &mut rhs).unwrap_or_else(|| vec![0.0; table]);
    let za = std_all(&xy, &xm, &xs);
    let out: Vec<f64> = za
        .iter()
        .map(|row| {
            let h1 = hashes(row, 0);
            let h2 = hashes(row, 1);
            weights[h1] + if h2 != h1 { weights[h2] } else { 0.0 }
        })
        .collect();
    Ok(AlgoOut { values: out, notes: vec![format!("CMAC：分辨率 {}，哈希表 {} 单元", res_bins, table)] })
}

fn ppr(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let projs = int_p(p, "projections", 8).clamp(1, 64) as usize;
    let ridge = num_p(p, "ridge", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 800).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x505052);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let d = xs.len();
    let mut dirs = vec![vec![0.0; d]; projs];
    for dir in dirs.iter_mut() {
        let mut norm = 0.0;
        for v in dir.iter_mut() {
            let u1 = rng.gen::<f64>().max(1e-12);
            let u2 = rng.gen::<f64>();
            *v = (-2.0 * u1.ln()).sqrt() * (2.0 * PI * u2).cos();
            norm += *v * *v;
        }
        let norm = norm.sqrt().max(EPS);
        for v in dir.iter_mut() { *v /= norm; }
    }
    let feats_of = |row: &[f64]| -> Vec<f64> {
        let mut f = Vec::with_capacity(projs * 2);
        for dir in &dirs {
            let t: f64 = row.iter().zip(dir.iter()).map(|(a, b)| a * b).sum();
            // smooth ridge function: softplus and cosine basis
            let sp = if t > 20.0 { t } else { (1.0 + t.exp()).ln() };
            f.push(sp);
            f.push((t * 1.5).cos());
        }
        f
    };
    let ft: Vec<Vec<f64>> = z.iter().map(|r| feats_of(r)).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (coef, b0) = ridge_fit(&ft, &yt, ridge);
    let za = std_all(&xy, &xm, &xs);
    let fa: Vec<Vec<f64>> = za.iter().map(|r| feats_of(r)).collect();
    Ok(AlgoOut { values: predict_linear(&fa, &coef, b0), notes: vec![format!("投影寻踪：{} 个方向", projs)] })
}

fn sigmoid_elm(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let hidden = int_p(p, "hidden", 32).clamp(1, 256) as usize;
    let ridge = num_p(p, "ridge", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 800).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x53454c);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let d = xs.len();
    let mut w = vec![vec![0.0; d]; hidden];
    let mut b = vec![0.0; hidden];
    for h in 0..hidden {
        for j in 0..d { w[h][j] = rng.gen_range(-0.8..0.8); }
        b[h] = rng.gen_range(-0.6..0.6);
    }
    let feats = |row: &[f64]| -> Vec<f64> {
        (0..hidden)
            .map(|h| {
                let mut s0 = b[h];
                for j in 0..d { s0 += w[h][j] * row[j]; }
                sigmoid(s0)
            })
            .collect()
    };
    let ft: Vec<Vec<f64>> = z.iter().map(|r| feats(r)).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (coef, b0) = ridge_fit(&ft, &yt, ridge);
    let za = std_all(&xy, &xm, &xs);
    let fa: Vec<Vec<f64>> = za.iter().map(|r| feats(r)).collect();
    Ok(AlgoOut { values: predict_linear(&fa, &coef, b0), notes: vec![format!("Sigmoid ELM，隐藏单元 {}", hidden)] })
}

fn rbf_classifier(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let centers = int_p(p, "centers", 12).clamp(1, 64) as usize;
    let gamma_p = num_p(p, "gamma", 0.0);
    let ridge = num_p(p, "ridge", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 1000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x524246);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let d = xs.len();
    let gamma = if gamma_p > 0.0 { gamma_p } else { 1.0 / d.max(1) as f64 };
    let k = centers.min(z.len());
    let mut cidx: Vec<usize> = (0..z.len()).collect();
    for i in (1..cidx.len()).rev() {
        let j = rng.gen_range(0..=i);
        cidx.swap(i, j);
    }
    let cs: Vec<Vec<f64>> = cidx.into_iter().take(k).map(|i| z[i].clone()).collect();
    let feats = |row: &[f64]| -> Vec<f64> {
        cs.iter()
            .map(|c| {
                let d2: f64 = row.iter().zip(c.iter()).map(|(a, b)| (a - b) * (a - b)).sum();
                (-gamma * d2).exp()
            })
            .collect()
    };
    let ft: Vec<Vec<f64>> = z.iter().map(|r| feats(r)).collect();
    let y01: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { 0.0 }).collect();
    let (coef, b0) = ridge_fit(&ft, &y01, ridge);
    let za = std_all(&xy, &xm, &xs);
    let fa: Vec<Vec<f64>> = za.iter().map(|r| feats(r)).collect();
    let pred = predict_linear(&fa, &coef, b0);
    Ok(AlgoOut { values: pred.into_iter().map(|v| sigmoid(4.0 * (v - 0.5))).collect(), notes: vec![format!("RBF 分类：{} 个中心", k)] })
}

fn elm_classifier(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let hidden = int_p(p, "hidden", 32).clamp(1, 256) as usize;
    let ridge = num_p(p, "ridge", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 800).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x454c4d);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let d = xs.len();
    let mut w = vec![vec![0.0; d]; hidden];
    let mut b = vec![0.0; hidden];
    for h in 0..hidden {
        for j in 0..d { w[h][j] = rng.gen_range(-0.7..0.7); }
        b[h] = rng.gen_range(-0.5..0.5);
    }
    let feats = |row: &[f64]| -> Vec<f64> {
        (0..hidden)
            .map(|h| {
                let mut s0 = b[h];
                for j in 0..d { s0 += w[h][j] * row[j]; }
                s0.tanh()
            })
            .collect()
    };
    let ft: Vec<Vec<f64>> = z.iter().map(|r| feats(r)).collect();
    let y01: Vec<f64> = idx.iter().map(|i| if xy.y[*i] > 0.5 { 1.0 } else { 0.0 }).collect();
    let (coef, b0) = ridge_fit(&ft, &y01, ridge);
    let za = std_all(&xy, &xm, &xs);
    let fa: Vec<Vec<f64>> = za.iter().map(|r| feats(r)).collect();
    let pred = predict_linear(&fa, &coef, b0);
    Ok(AlgoOut { values: pred.into_iter().map(|v| sigmoid(4.0 * (v - 0.5))).collect(), notes: Vec::new() })
}

fn competitive(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let k = int_p(p, "clusters", 4).clamp(1, 32) as usize;
    let lr = num_p(p, "lr", 0.1).clamp(0.001, 1.0);
    let epochs = int_p(p, "epochs", 15).clamp(1, 200) as usize;
    let max_train = int_p(p, "max_train", 1500).max(10) as usize;
    let n = x.len();
    let m = mathx::mean(&x);
    let sd = mathx::std_dev(&x, 1).max(EPS);
    let z: Vec<f64> = x.iter().map(|v| (v - m) / sd).collect();
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x434f4d);
    let tr_idx = subset_idx(n, max_train.min(n), &mut rng, true);
    let tr: Vec<f64> = tr_idx.iter().map(|i| z[*i]).collect();
    let kk = k.min(tr.len());
    let mut w: Vec<f64> = (0..kk)
        .map(|c| {
            let lo = c * tr.len() / kk;
            let hi = ((c + 1) * tr.len() / kk).max(lo + 1).min(tr.len());
            tr[lo..hi].iter().sum::<f64>() / (hi - lo) as f64
        })
        .collect();
    let mut order: Vec<usize> = (0..tr.len()).collect();
    for ep in 0..epochs {
        for i in (1..order.len()).rev() {
            let j = rng.gen_range(0..=i);
            order.swap(i, j);
        }
        let eta = lr / (1.0 + 0.05 * ep as f64);
        for &i in &order {
            let mut best = 0;
            let mut bd = f64::INFINITY;
            for (c, wc) in w.iter().enumerate() {
                let d = (tr[i] - wc).abs();
                if d < bd { bd = d; best = c; }
            }
            w[best] += eta * (tr[i] - w[best]);
        }
    }
    let out: Vec<f64> = z.iter().map(|v| w.iter().map(|wc| (v - wc).abs()).fold(f64::INFINITY, f64::min) * sd).collect();
    Ok(AlgoOut { values: out, notes: vec![format!("竞争学习 {} 个聚类（距离）", w.len())] })
}

fn kmeans_rbf(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let centers = int_p(p, "centers", 8).clamp(1, 64) as usize;
    let iters = int_p(p, "iters", 20).clamp(1, 100) as usize;
    let ridge = num_p(p, "ridge", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 800).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64 ^ 0x4b5242);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (z, xm, xs) = standardize(&xt);
    let d = xs.len();
    let m = z.len();
    let k = centers.min(m);
    let mut c: Vec<Vec<f64>> = (0..k).map(|i| z[(i * m) / k].clone()).collect();
    let mut assign = vec![0usize; m];
    for _ in 0..iters {
        for i in 0..m {
            let mut best = 0;
            let mut bd = f64::INFINITY;
            for (ci, cv) in c.iter().enumerate() {
                let d2: f64 = z[i].iter().zip(cv.iter()).map(|(a, b)| (a - b) * (a - b)).sum();
                if d2 < bd { bd = d2; best = ci; }
            }
            assign[i] = best;
        }
        for ci in 0..k {
            let mem: Vec<usize> = (0..m).filter(|i| assign[*i] == ci).collect();
            if mem.is_empty() { continue; }
            for j in 0..d {
                c[ci][j] = mem.iter().map(|i| z[*i][j]).sum::<f64>() / mem.len() as f64;
            }
        }
    }
    // spread = mean distance to nearest centre
    let spread: f64 = z.iter().map(|row| c.iter().map(|cv| row.iter().zip(cv.iter()).map(|(a, b)| (a - b) * (a - b)).sum::<f64>()).fold(f64::INFINITY, f64::min).sqrt()).sum::<f64>() / m.max(1) as f64;
    let sigma = spread.max(0.25);
    let feats = |row: &[f64]| -> Vec<f64> {
        c.iter().map(|cv| {
            let d2: f64 = row.iter().zip(cv.iter()).map(|(a, b)| (a - b) * (a - b)).sum();
            (-d2 / (2.0 * sigma * sigma)).exp()
        }).collect()
    };
    let ft: Vec<Vec<f64>> = z.iter().map(|r| feats(r)).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (coef, b0) = ridge_fit(&ft, &yt, ridge);
    let za = std_all(&xy, &xm, &xs);
    let fa: Vec<Vec<f64>> = za.iter().map(|r| feats(r)).collect();
    Ok(AlgoOut { values: predict_linear(&fa, &coef, b0), notes: vec![format!("K-Means 初始化 RBF（{} 中心，σ = {:.3}）", k, sigma)] })
}

// ===========================================================================
// Evaluation & classic numerics (10)
// ===========================================================================

fn normalized_cols(s: &Samples, p: &Value) -> (Vec<Vec<f64>>, Vec<String>) {
    let cols = as_str_arr(s, p, "criteria_cols");
    let names: Vec<String> = if let Some(Value::Array(a)) = p.get("criteria_cols") {
        if !a.is_empty() {
            a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).filter(|nm| s.names.iter().any(|n| n == nm)).collect()
        } else {
            s.names.clone()
        }
    } else {
        s.names.clone()
    };
    let mut out = Vec::new();
    for c in &cols {
        let lo = c.iter().cloned().filter(|v| v.is_finite()).fold(f64::INFINITY, f64::min);
        let hi = c.iter().cloned().filter(|v| v.is_finite()).fold(f64::NEG_INFINITY, f64::max);
        let span = hi - lo;
        out.push(c.iter().map(|v| if span > EPS { (v - lo) / span } else { 0.5 }).collect());
    }
    (out, names)
}

fn entropy_weight(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let (cols, _) = normalized_cols(s, p);
    if cols.is_empty() {
        return Ok(AlgoOut { values: Vec::new(), notes: Vec::new() });
    }
    let n = cols[0].len().max(1);
    let k = 1.0 / (n as f64).ln().max(EPS);
    let mut ws = Vec::new();
    for c in &cols {
        let sum: f64 = c.iter().sum();
        if sum <= EPS {
            ws.push(0.0);
            continue;
        }
        let mut e = 0.0;
        for v in c {
            let pij = v / sum;
            if pij > 1e-15 { e -= pij * pij.ln(); }
        }
        ws.push(1.0 - k * e);
    }
    let tot: f64 = ws.iter().sum();
    if tot <= EPS {
        ws = vec![1.0 / cols.len() as f64; cols.len()];
    } else {
        for w in ws.iter_mut() { *w /= tot; }
    }
    let out: Vec<f64> = (0..n).map(|i| cols.iter().zip(ws.iter()).map(|(c, w)| c[i] * w).sum()).collect();
    Ok(AlgoOut { values: out, notes: vec![format!("熵权法权重：{}", ws.iter().map(|w| format!("{:.3}", w)).collect::<Vec<_>>().join(", "))] })
}

fn topsis(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let (cols, names) = normalized_cols(s, p);
    if cols.is_empty() {
        return Ok(AlgoOut { values: Vec::new(), notes: Vec::new() });
    }
    let n = cols[0].len().max(1);
    let d = cols.len();
    let mut r_cols = Vec::with_capacity(d);
    for c in &cols {
        let norm = c.iter().map(|v| v * v).sum::<f64>().sqrt().max(EPS);
        r_cols.push(c.iter().map(|v| v / norm).collect::<Vec<f64>>());
    }
    let wt: Vec<f64> = match p.get("weights") {
        Some(Value::Array(a)) if a.len() == d => {
            let v: Vec<f64> = a.iter().filter_map(|x| x.as_f64()).collect();
            let sum: f64 = v.iter().sum();
            if sum > EPS { v.iter().map(|x| x / sum).collect() } else { vec![1.0 / d as f64; d] }
        }
        _ => vec![1.0 / d as f64; d],
    };
    let cost: Vec<String> = match p.get("cost_cols") {
        Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect(),
        _ => Vec::new(),
    };
    let mut best = vec![0.0; d];
    let mut worst = vec![0.0; d];
    for j in 0..d {
        let is_cost = names.get(j).map(|n| cost.contains(n)).unwrap_or(false);
        let lo = (0..n).map(|i| r_cols[j][i]).fold(f64::INFINITY, f64::min);
        let hi = (0..n).map(|i| r_cols[j][i]).fold(f64::NEG_INFINITY, f64::max);
        best[j] = if is_cost { lo } else { hi };
        worst[j] = if is_cost { hi } else { lo };
    }
    let out: Vec<f64> = (0..n)
        .map(|i| {
            let mut dp = 0.0;
            let mut dm = 0.0;
            for j in 0..d {
                let v = r_cols[j][i] * wt[j];
                dp += (v - best[j] * wt[j]).powi(2);
                dm += (v - worst[j] * wt[j]).powi(2);
            }
            let (dp, dm) = (dp.sqrt(), dm.sqrt());
            if dp + dm > EPS { dm / (dp + dm) } else { f64::NAN }
        })
        .collect();
    Ok(AlgoOut { values: out, notes: vec![format!("TOPSIS 贴近度（{} 个指标）", d)] })
}

fn cv_weight(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let (cols, _) = normalized_cols(s, p);
    if cols.is_empty() {
        return Ok(AlgoOut { values: Vec::new(), notes: Vec::new() });
    }
    let d = cols.len();
    let raw = as_str_arr(s, p, "criteria_cols");
    let mut cv = Vec::with_capacity(d);
    for (j, c) in raw.iter().enumerate() {
        let _ = cols.get(j);
        let m = mathx::mean(c);
        let sd = mathx::std_dev(c, 1);
        cv.push(if m.abs() > EPS { sd / m.abs() } else { 0.0 });
    }
    let tot: f64 = cv.iter().sum();
    let ws: Vec<f64> = if tot > EPS { cv.iter().map(|v| v / tot).collect() } else { vec![1.0 / d as f64; d] };
    let n = cols[0].len();
    let out: Vec<f64> = (0..n).map(|i| (0..d).map(|j| cols[j][i] * ws[j]).sum()).collect();
    Ok(AlgoOut { values: out, notes: vec![format!("变异系数权重：{}", ws.iter().map(|w| format!("{:.3}", w)).collect::<Vec<_>>().join(", "))] })
}

fn critic(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let (cols, _) = normalized_cols(s, p);
    if cols.is_empty() {
        return Ok(AlgoOut { values: Vec::new(), notes: Vec::new() });
    }
    let d = cols.len();
    let n = cols[0].len().max(2);
    let mut cs = vec![0.0; d];
    for j in 0..d {
        let sd = mathx::std_dev(&cols[j], 1);
        let mut conflict = 0.0;
        for k in 0..d {
            if k == j { continue; }
            let mj = mathx::mean(&cols[j]);
            let mk = mathx::mean(&cols[k]);
            let mut sxy = 0.0;
            let mut sxx = 0.0;
            let mut syy = 0.0;
            for i in 0..n {
                let a = cols[j][i] - mj;
                let b = cols[k][i] - mk;
                sxy += a * b;
                sxx += a * a;
                syy += b * b;
            }
            let r = if sxx > EPS && syy > EPS { sxy / (sxx * syy).sqrt() } else { 0.0 };
            conflict += 1.0 - r;
        }
        cs[j] = sd * conflict;
    }
    let tot: f64 = cs.iter().sum();
    let ws: Vec<f64> = if tot > EPS { cs.iter().map(|v| v / tot).collect() } else { vec![1.0 / d as f64; d] };
    let out: Vec<f64> = (0..n).map(|i| (0..d).map(|j| cols[j][i] * ws[j]).sum()).collect();
    Ok(AlgoOut { values: out, notes: vec![format!("CRITIC 权重：{}", ws.iter().map(|w| format!("{:.3}", w)).collect::<Vec<_>>().join(", "))] })
}

fn rsr(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let cols = as_str_arr(s, p, "criteria_cols");
    if cols.is_empty() {
        return Ok(AlgoOut { values: Vec::new(), notes: Vec::new() });
    }
    let d = cols.len();
    let n = cols[0].len();
    let cost: Vec<String> = match p.get("cost_cols") {
        Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect(),
        _ => Vec::new(),
    };
    let names: Vec<String> = match p.get("criteria_cols") {
        Some(Value::Array(a)) if !a.is_empty() => a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect(),
        _ => s.names.clone(),
    };
    let mut rsr_rank = vec![0.0; n];
    for (j, c) in cols.iter().enumerate() {
        let r = rank_avg(c);
        let is_cost = names.get(j).map(|nm| cost.contains(nm)).unwrap_or(false);
        for i in 0..n {
            rsr_rank[i] += if is_cost { n as f64 + 1.0 - r[i] } else { r[i] };
        }
    }
    let out: Vec<f64> = rsr_rank.into_iter().map(|v| v / (d as f64 * n as f64)).collect();
    Ok(AlgoOut { values: out, notes: vec![format!("秩和比 RSR（{} 个指标）", d)] })
}

fn newton_sqrt(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    Ok(AlgoOut {
        values: x
            .iter()
            .map(|v| {
                if *v < 0.0 || !v.is_finite() {
                    return f64::NAN;
                }
                if *v == 0.0 {
                    return 0.0;
                }
                let mut y = v.max(1.0);
                for _ in 0..60 {
                    let ny = 0.5 * (y + v / y);
                    if (ny - y).abs() < 1e-12 * ny.max(1.0) {
                        y = ny;
                        break;
                    }
                    y = ny;
                }
                y
            })
            .collect(),
        notes: vec!["牛顿迭代 y ← (y + x/y)/2".into()],
    })
}

fn bisection_sqrt(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    Ok(AlgoOut {
        values: x
            .iter()
            .map(|v| {
                if *v < 0.0 || !v.is_finite() {
                    return f64::NAN;
                }
                let (mut lo, mut hi) = (0.0f64, v.max(1.0));
                for _ in 0..80 {
                    let mid = 0.5 * (lo + hi);
                    if mid * mid < *v { lo = mid; } else { hi = mid; }
                }
                0.5 * (lo + hi)
            })
            .collect(),
        notes: vec!["二分法 80 次迭代".into()],
    })
}

fn catmull_rom(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let k = int_p(p, "knots", 8).clamp(2, 64) as usize;
    let n = x.len();
    if n < 2 {
        return Ok(AlgoOut { values: x.clone(), notes: Vec::new() });
    }
    let k = k.min(n);
    let knots: Vec<f64> = (0..k).map(|i| x[i * (n - 1) / (k - 1)]).collect();
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let pos = if n > 1 { i as f64 * (k as f64 - 1.0) / (n as f64 - 1.0) } else { 0.0 };
        let seg = (pos.floor() as usize).min(k - 2);
        let t = pos - seg as f64;
        let p0 = knots[seg.saturating_sub(1)];
        let p1 = knots[seg];
        let p2 = knots[seg + 1];
        let p3 = knots[(seg + 2).min(k - 1)];
        let v = 0.5 * ((2.0 * p1) + (-p0 + p2) * t + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t * t + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t * t * t);
        out.push(v);
    }
    Ok(AlgoOut { values: out, notes: vec![format!("Catmull-Rom 三次样条，{} 个节点", k)] })
}

fn rolling_slope(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let w = int_p(p, "window", 30).clamp(3, 500) as usize;
    let n = x.len();
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let lo = i.saturating_sub(w / 2);
        let hi = (i + w / 2 + 1).min(n);
        let cnt = (hi - lo) as f64;
        let tm = (cnt - 1.0) / 2.0;
        let xm = mathx::mean(&x[lo..hi]);
        let mut num = 0.0;
        let mut den = 0.0;
        for (k, v) in x[lo..hi].iter().enumerate() {
            let dt = k as f64 - tm;
            num += dt * (v - xm);
            den += dt * dt;
        }
        out.push(if den > EPS { num / den } else { f64::NAN });
    }
    Ok(AlgoOut { values: out, notes: vec![format!("滚动线性回归斜率，窗口 {}", w)] })
}

fn holt(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let x = s_pick(s, p, "x_col", 0)?;
    let alpha = num_p(p, "smooth", 0.3).clamp(0.001, 1.0);
    let beta = num_p(p, "trend_smooth", 0.1).clamp(0.0, 1.0);
    let n = x.len();
    if n == 0 {
        return Ok(AlgoOut { values: Vec::new(), notes: Vec::new() });
    }
    let mut level = x[0];
    let mut trend = if n > 1 { x[1] - x[0] } else { 0.0 };
    let mut out = Vec::with_capacity(n);
    out.push(x[0]);
    for i in 1..n {
        let prev_level = level;
        let forecast = level + trend;
        out.push(forecast);
        level = alpha * x[i] + (1.0 - alpha) * forecast;
        trend = beta * (level - prev_level) + (1.0 - beta) * trend;
    }
    Ok(AlgoOut { values: out, notes: vec![format!("Holt 双指数平滑 α = {}, β = {}", alpha, beta)] })
}

// ===========================================================================
// Dispatch
// ===========================================================================

pub fn run(name: &str, p: &Value, s: &Samples) -> AppResult<AlgoOut> {
    match name {
        // signal (16)
        "快速傅里叶变换（FFT 幅度谱）" => fft_mag(s, p),
        "快速傅里叶变换（相位谱）" => fft_phase(s, p),
        "功率谱密度（周期图）" => fft_psd(s, p),
        "傅里叶低通重构（IFFT）" => fft_lowpass(s, p),
        "离散余弦变换（DCT-II）" => dct2(s, p),
        "Haar 离散小波变换" => haar_dwt(s, p),
        "Morlet 连续小波变换" => morlet_cwt(s, p),
        "小波去噪（Haar 软阈值）" => wavelet_denoise(s, p),
        "希尔伯特包络" => hilbert_env(s, p),
        "自相关函数" => autocorr(s, p),
        "互相关函数" => crosscorr(s, p),
        "简单移动平均（SMA）" => sma(s, p),
        "指数移动平均（EWMA）" => ewma(s, p),
        "中值滤波" => median_filter(s, p),
        "Savitzky-Golay 平滑" => savgol(s, p),
        "布特沃斯低通滤波" => butterworth(s, p),
        // stats (16)
        "Z 分数标准化" => zscore(s, p),
        "极差归一化（Min-Max）" => minmax(s, p),
        "对数变换" => log_transform(s, p),
        "Box-Cox 变换" => boxcox(s, p),
        "秩变换（平均秩）" => rank_uniform(s, p),
        "正态分位变换" => rank_normal(s, p),
        "经验分布函数（ECDF）" => ecdf_value(s, p),
        "缩尾处理（Winsorize）" => winsorize(s, p),
        "滚动 Z 分数" => rolling_z(s, p),
        "滚动标准差" => rolling_std(s, p),
        "滚动偏度" => rolling_moment(s, p, 40, moment_skew),
        "滚动峰度" => rolling_moment(s, p, 40, moment_kurt),
        "滚动基尼系数" => rolling_moment(s, p, 40, gini),
        "滚动香农熵" => {
            let bins = int_p(p, "bins", 8).clamp(2, 64) as usize;
            rolling_moment(s, p, 40, move |seg| shannon_entropy(seg, bins))
        }
        "滚动泰尔指数" => rolling_moment(s, p, 40, theil),
        "EWMA 波动率" => ewma_vol(s, p),
        // finance (15)
        "年化波动率" => annualized_vol(s, p),
        "特雷诺比率" => treynor(s, p),
        "詹森阿尔法" => jensen_alpha(s, p),
        "信息比率" => info_ratio(s, p),
        "债券定价" => bond_price(s, p),
        "麦考利久期" => bond_duration(s, p, false),
        "修正久期" => bond_duration(s, p, true),
        "凸性" => bond_convexity(s, p),
        "折现因子" => discount_factor(s, p),
        "实际利率（费雪方程）" => fisher(s, p),
        "有效年利率（EAR）" => ear(s, p),
        "永续年金现值" => perpetuity_pv(s, p),
        "连续复利终值" => continuous_compound(s, p),
        "偿债基金年存入额" => sinking_fund(s, p),
        "盈利指数（PI）" => profitability_index(s, p),
        // ML (28)
        "分位数回归" => quantile_regression(s, p),
        "贝叶斯岭回归" => bayesian_ridge(s, p),
        "主成分回归（PCR）" => pcr(s, p),
        "偏最小二乘回归（PLS1）" => pls1(s, p),
        "高斯过程回归（GPR）" => gpr(s, p),
        "线性支持向量分类（概率）" => linear_svc(s, p),
        "感知机分类（概率）" => perceptron(s, p),
        "最近质心分类（概率）" => nearest_centroid(s, p),
        "梯度提升分类（概率）" => gbrt_classifier(s, p),
        "随机森林分类（概率）" => rf_classifier(s, p),
        "袋装决策树回归（Bagging）" => bagging(s, p),
        "岭分类（概率）" => ridge_classifier(s, p),
        "弹性网分类（概率）" => elasticnet_classifier(s, p),
        "距离加权 K 近邻回归" => dw_knn(s, p, false),
        "距离加权 K 近邻分类（概率）" => dw_knn(s, p, true),
        "偏最小二乘判别（概率）" => pls_da(s, p),
        "二次多项式逻辑回归（概率）" => poly_logistic(s, p),
        "高斯混合模型评分" => gmm_score(s, p),
        "K-Means 聚类距离" => kmeans_1d(s, p, false),
        "K-Medoids 聚类距离" => kmeans_1d(s, p, true),
        "单变量优选回归" => best_single_feature(s, p),
        "Theil-Sen 稳健回归" => theil_sen(s, p),
        "RANSAC 线性回归" => ransac(s, p),
        "L1 逻辑回归（概率）" => l1_logistic(s, p),
        "决策树桩回归（Stump）" => stump(s, p),
        "交互项岭回归（二次响应面）" => interaction_ridge(s, p),
        "核密度分类（KDE Bayes）" => kde_classifier(s, p),
        "极端随机树回归（Extra Trees）" => extra_trees(s, p),
        // neural (15)
        "动量法多层感知机" => momentum_mlp(s, p),
        "Adam 多层感知机" => adam_mlp(s, p),
        "ReLU 多层感知机" => relu_mlp(s, p),
        "学习向量量化（LVQ 概率）" => lvq(s, p),
        "自组织映射量化误差（SOM）" => som_quant(s, p),
        "回声状态网络（ESN）" => esn(s, p),
        "模糊神经网络（ANFIS 简化）" => fuzzy_nn(s, p),
        "随机傅里叶特征网络（RFF）" => rff(s, p),
        "CMAC 小脑模型网络" => cmac(s, p),
        "投影寻踪回归（PPR）" => ppr(s, p),
        "Sigmoid 极限学习机" => sigmoid_elm(s, p),
        "径向基函数分类（概率）" => rbf_classifier(s, p),
        "极限学习机分类（概率）" => elm_classifier(s, p),
        "竞争学习网络" => competitive(s, p),
        "K-Means 初始化 RBF 网络" => kmeans_rbf(s, p),
        // evaluation & numerics (10)
        "熵权法综合评价" => entropy_weight(s, p),
        "TOPSIS 贴近度" => topsis(s, p),
        "变异系数法综合评价" => cv_weight(s, p),
        "CRITIC 赋权综合评价" => critic(s, p),
        "秩和比综合评价（RSR）" => rsr(s, p),
        "牛顿迭代平方根" => newton_sqrt(s, p),
        "二分法平方根" => bisection_sqrt(s, p),
        "三次样条插值（Catmull-Rom）" => catmull_rom(s, p),
        "滚动线性回归斜率" => rolling_slope(s, p),
        "霍尔特双指数平滑" => holt(s, p),
        _ => Err(AppError::algo(format!("未知算法：{}", name))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fft_haar_and_dct_are_correct() {
        // FFT of a pure cosine: A*cos(2π k0 t/N) → peaks at k0 and N-k0
        let n = 64usize;
        let x: Vec<f64> = (0..n).map(|i| (2.0 * PI * 5.0 * i as f64 / n as f64).cos()).collect();
        let (re, im, m) = spectrum(&x);
        assert_eq!(m, 64);
        let mags: Vec<f64> = (0..m).map(|k| (re[k] * re[k] + im[k] * im[k]).sqrt() / m as f64).collect();
        let peak = mags.iter().enumerate().skip(1).take(31).max_by(|a, b| a.1.partial_cmp(b.1).unwrap()).unwrap().0;
        assert_eq!(peak, 5);
        assert!((mags[5] - 0.5).abs() < 1e-9);
        // Haar round-trip
        let mut v = vec![0.0; 16];
        for (i, val) in x.iter().take(16).enumerate() { v[i] = *val; }
        let orig = v.clone();
        haar_fwd(&mut v);
        haar_inv(&mut v);
        for (a, b) in v.iter().zip(orig.iter()) { assert!((a - b).abs() < 1e-9); }
        // DCT-II constant signal → DC coefficient equals the mean, AC ~ 0
        let s = Samples { names: vec!["x".into()], cols: vec![vec![3.0; 8]] };
        let d = dct2(&s, &Value::Null).unwrap();
        assert!((d.values[0] - 3.0).abs() < 1e-9, "dc={}", d.values[0]);
        assert!(d.values[1..].iter().all(|v| v.abs() < 1e-9));
    }

    #[test]
    fn transforms_and_filters_behave() {
        let s = Samples { names: vec!["x".into()], cols: vec![vec![1.0, 2.0, 3.0, 4.0, 100.0, 6.0, 7.0]] };
        let z = zscore(&s, &Value::Null).unwrap().values;
        assert!(z.iter().map(|v| v * v).sum::<f64>() > 0.0);
        let mf = median_filter(&s, &serde_json::json!({"window": 3})).unwrap().values;
        assert_eq!(mf[4], 6.0, "outlier removed by median filter: {:?}", mf);
        let sm = sma(&Samples { names: vec!["x".into()], cols: vec![vec![2.0; 10]] }, &serde_json::json!({"window": 5})).unwrap();
        assert!(sm.values.iter().all(|v| (v - 2.0).abs() < 1e-9));
        let ew = ewma(&Samples { names: vec!["x".into()], cols: vec![vec![10.0, 20.0]] }, &serde_json::json!({"smooth": 0.5})).unwrap();
        assert!((ew.values[1] - 15.0).abs() < 1e-12);
        let ns = newton_sqrt(&Samples { names: vec!["x".into()], cols: vec![vec![2.0, 9.0, 16.0]] }, &Value::Null).unwrap();
        for (got, want) in ns.values.iter().zip([2.0f64.sqrt(), 3.0, 4.0]) {
            assert!((got - want).abs() < 1e-12);
        }
        let bs = bisection_sqrt(&Samples { names: vec!["x".into()], cols: vec![vec![2.0, 9.0, 16.0]] }, &Value::Null).unwrap();
        for (got, want) in bs.values.iter().zip([2.0f64.sqrt(), 3.0, 4.0]) {
            assert!((got - want).abs() < 1e-12);
        }
    }

    #[test]
    fn finance_formulas() {
        let s = Samples {
            names: vec!["face".into(), "coupon".into(), "ytm".into(), "n".into()],
            cols: vec![vec![100.0], vec![0.05], vec![0.04], vec![3.0]],
        };
        let price = bond_price(&s, &Value::Null).unwrap().values[0];
        let expect = 5.0 / 1.04 + 5.0 / 1.04f64.powi(2) + 105.0 / 1.04f64.powi(3);
        assert!((price - expect).abs() < 1e-9, "price={}", price);
        let mac = bond_duration(&s, &Value::Null, false).unwrap().values[0];
        let wsum = 5.0 / 1.04 + 2.0 * 5.0 / 1.04f64.powi(2) + 3.0 * 105.0 / 1.04f64.powi(3);
        assert!((mac - wsum / expect).abs() < 1e-9);
        let eps = Samples { names: vec!["rate".into(), "m".into()], cols: vec![vec![0.12], vec![12.0]] };
        let e = ear(&eps, &serde_json::json!({"periods": 12})).unwrap().values[0];
        assert!((e - (1.01f64.powi(12) - 1.0)).abs() < 1e-12);
    }

    #[test]
    fn ml_pack_learns() {
        let n = 160usize;
        let x1: Vec<f64> = (0..n).map(|i| i as f64 / 20.0 - 4.0).collect();
        let x2: Vec<f64> = (0..n).map(|i| (((i * 37) % 101) as f64) / 50.0 - 1.0).collect();
        let y: Vec<f64> = (0..n).map(|i| 2.0 + 1.5 * x1[i] - 0.8 * x2[i]).collect();
        let s = Samples { names: vec!["x1".into(), "x2".into(), "y".into()], cols: vec![x1.clone(), x2.clone(), y.clone()] };
        for (name, params) in [
            ("贝叶斯岭回归", serde_json::json!({"max_iter": 20})),
            ("主成分回归（PCR）", serde_json::json!({"n_components": 2})),
            ("偏最小二乘回归（PLS1）", serde_json::json!({"n_components": 2})),
            ("高斯过程回归（GPR）", serde_json::json!({"max_train": 80, "noise": 0.05})),
            ("袋装决策树回归（Bagging）", serde_json::json!({"n_trees": 8, "max_depth": 4, "min_samples_leaf": 5})),
            ("单变量优选回归", serde_json::json!({})),
            ("Theil-Sen 稳健回归", serde_json::json!({"max_train": 80})),
            ("RANSAC 线性回归", serde_json::json!({"max_train": 120, "threshold": 0.5})),
            ("决策树桩回归（Stump）", serde_json::json!({"min_samples_leaf": 10})),
            ("交互项岭回归（二次响应面）", serde_json::json!({"alpha": 0.001})),
            ("极端随机树回归（Extra Trees）", serde_json::json!({"n_trees": 10, "max_depth": 4, "min_samples_leaf": 5})),
            ("动量法多层感知机", serde_json::json!({"epochs": 120, "hidden": 10})),
            ("Adam 多层感知机", serde_json::json!({"epochs": 120, "hidden": 10})),
            ("ReLU 多层感知机", serde_json::json!({"epochs": 120, "hidden": 12})),
            ("回声状态网络（ESN）", serde_json::json!({"max_train": 100})),
            ("模糊神经网络（ANFIS 简化）", serde_json::json!({})),
            ("随机傅里叶特征网络（RFF）", serde_json::json!({"features": 24})),
            ("CMAC 小脑模型网络", serde_json::json!({"resolution": 8})),
            ("投影寻踪回归（PPR）", serde_json::json!({"projections": 6})),
            ("Sigmoid 极限学习机", serde_json::json!({})),
            ("K-Means 初始化 RBF 网络", serde_json::json!({"centers": 6})),
        ] {
            let out = run(name, &params, &s).unwrap_or_else(|e| panic!("{}: {}", name, e.message));
            assert_eq!(out.values.len(), n, "{}", name);
            let r2 = crate::algo::r2_score(&y, &out.values);
            assert!(r2 > 0.5, "{} r2={}", name, r2);
        }
    }

    #[test]
    fn classifiers_learn() {
        let n = 160usize;
        let x1: Vec<f64> = (0..n).map(|i| i as f64 / 16.0 - 5.0).collect();
        let x2: Vec<f64> = (0..n).map(|i| (((i * 13) % 41) as f64) / 10.0 - 2.0).collect();
        let y: Vec<f64> = (0..n).map(|i| if 2.0 * x1[i] - x2[i] > 0.0 { 1.0 } else { 0.0 }).collect();
        let s = Samples { names: vec!["x1".into(), "x2".into(), "y".into()], cols: vec![x1, x2, y.clone()] };
        for (name, params) in [
            ("线性支持向量分类（概率）", serde_json::json!({"epochs": 200})),
            ("感知机分类（概率）", serde_json::json!({"epochs": 50})),
            ("最近质心分类（概率）", serde_json::json!({})),
            ("梯度提升分类（概率）", serde_json::json!({"n_estimators": 20, "min_samples_leaf": 8})),
            ("随机森林分类（概率）", serde_json::json!({"n_trees": 8, "min_samples_leaf": 8})),
            ("岭分类（概率）", serde_json::json!({"alpha": 0.1})),
            ("弹性网分类（概率）", serde_json::json!({"alpha": 0.05})),
            ("距离加权 K 近邻分类（概率）", serde_json::json!({"k": 5})),
            ("偏最小二乘判别（概率）", serde_json::json!({"n_components": 2})),
            ("二次多项式逻辑回归（概率）", serde_json::json!({"epochs": 200})),
            ("L1 逻辑回归（概率）", serde_json::json!({"epochs": 200})),
            ("核密度分类（KDE Bayes）", serde_json::json!({})),
            ("学习向量量化（LVQ 概率）", serde_json::json!({"epochs": 20})),
            ("径向基函数分类（概率）", serde_json::json!({})),
            ("极限学习机分类（概率）", serde_json::json!({})),
        ] {
            let out = run(name, &params, &s).unwrap_or_else(|e| panic!("{}: {}", name, e.message));
            assert_eq!(out.values.len(), n, "{}", name);
            let acc = out.values.iter().zip(y.iter()).filter(|(p, t)| (**p > 0.5) == (**t > 0.5)).count() as f64 / n as f64;
            assert!(acc > 0.8, "{} acc={}", name, acc);
        }
    }

    #[test]
    fn evaluation_methods_rank_consistently() {
        // two benefit criteria, one strongly informative
        let s = Samples {
            names: vec!["a".into(), "b".into(), "c".into()],
            cols: vec![
                vec![1.0, 2.0, 3.0, 4.0, 5.0],
                vec![10.0, 20.0, 30.0, 40.0, 50.0],
                vec![3.0, 1.0, 4.0, 2.0, 5.0],
            ],
        };
        for name in ["熵权法综合评价", "TOPSIS 贴近度", "变异系数法综合评价", "CRITIC 赋权综合评价", "秩和比综合评价（RSR）"] {
            let out = run(name, &serde_json::json!({}), &s).unwrap_or_else(|e| panic!("{}: {}", name, e.message));
            assert_eq!(out.values.len(), 5, "{}", name);
            assert!(out.values.iter().all(|v| v.is_finite()), "{}", name);
        }
        // entropy weight gives criterion b the largest weight (highest contrast) → rows ordered
        let e = entropy_weight(&s, &Value::Null).unwrap().values;
        assert!(e[4] > e[0], "entropy score should rise: {:?}", e);
    }
}
