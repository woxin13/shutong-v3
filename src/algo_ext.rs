//! 30 newer built-in algorithms: finance & risk (10), decision & optimization (4),
//! machine learning (10) and neural networks (6).
//! All randomness derives from a seeded `StdRng` so results are reproducible.

use crate::algo::{
    build_cart, int_p, num_p, pick, predict_cart, predict_linear, resolve_xy, ridge_fit, sigmoid, solve_linear,
    standardize, std_y, subset_idx, y_stats, AlgoOut, Samples,
};
use crate::error::{AppError, AppResult};
use crate::mathx;
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use serde_json::Value;

fn min_len(cols: &[Vec<f64>]) -> usize {
    cols.iter().map(|c| c.len()).min().unwrap_or(0)
}

fn d2(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b.iter()).map(|(x, y)| (x - y) * (x - y)).sum()
}

// ---------------------------------------------------------------------------
// Finance & risk (10)
// ---------------------------------------------------------------------------

fn simple_return(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let end = pick(s, p, "end_col", 0)?;
    let start = pick(s, p, "start_col", 1)?;
    let n = end.len().min(start.len());
    Ok(AlgoOut {
        values: (0..n).map(|i| if start[i].abs() < 1e-300 { f64::NAN } else { (end[i] - start[i]) / start[i] }).collect(),
        notes: Vec::new(),
    })
}

fn log_return(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let end = pick(s, p, "end_col", 0)?;
    let start = pick(s, p, "start_col", 1)?;
    let n = end.len().min(start.len());
    Ok(AlgoOut {
        values: (0..n).map(|i| if end[i] > 0.0 && start[i] > 0.0 { (end[i] / start[i]).ln() } else { f64::NAN }).collect(),
        notes: Vec::new(),
    })
}

fn sharpe_ratio(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let ret = pick(s, p, "return_col", 0)?;
    let vol = pick(s, p, "vol_col", 1)?;
    let rf = num_p(p, "rf", 0.02);
    let n = ret.len().min(vol.len());
    Ok(AlgoOut {
        values: (0..n).map(|i| if vol[i] > 0.0 { (ret[i] - rf) / vol[i] } else { f64::NAN }).collect(),
        notes: Vec::new(),
    })
}

fn sortino_ratio(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let ret = pick(s, p, "return_col", 0)?;
    let down = pick(s, p, "downside_col", 1)?;
    let target = num_p(p, "target", 0.0);
    let n = ret.len().min(down.len());
    Ok(AlgoOut {
        values: (0..n).map(|i| if down[i] > 0.0 { (ret[i] - target) / down[i] } else { f64::NAN }).collect(),
        notes: Vec::new(),
    })
}

fn calmar_ratio(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let ret = pick(s, p, "return_col", 0)?;
    let mdd = pick(s, p, "mdd_col", 1)?;
    let n = ret.len().min(mdd.len());
    Ok(AlgoOut {
        values: (0..n).map(|i| if mdd[i] > 0.0 { ret[i] / mdd[i] } else { f64::NAN }).collect(),
        notes: Vec::new(),
    })
}

fn drawdown(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let peak = pick(s, p, "peak_col", 0)?;
    let cur = pick(s, p, "current_col", 1)?;
    let n = peak.len().min(cur.len());
    Ok(AlgoOut {
        values: (0..n).map(|i| if peak[i].abs() < 1e-300 { f64::NAN } else { (peak[i] - cur[i]) / peak[i] }).collect(),
        notes: Vec::new(),
    })
}

fn bs_price(s: &Samples, p: &Value, is_call: bool) -> AppResult<AlgoOut> {
    let spot = pick(s, p, "spot_col", 0)?;
    let vol = pick(s, p, "vol_col", 1)?;
    let k = num_p(p, "strike", 100.0);
    let r = num_p(p, "rate", 0.03);
    let t = num_p(p, "maturity", 1.0).max(0.0);
    let n = spot.len().min(vol.len());
    let mut out = Vec::with_capacity(n);
    let df = (-r * t).exp();
    for i in 0..n {
        let (sv, v) = (spot[i], vol[i]);
        if sv <= 0.0 || k <= 0.0 || !v.is_finite() || v < 0.0 {
            out.push(f64::NAN);
            continue;
        }
        let intrinsic = if is_call { (sv - k * df).max(0.0) } else { (k * df - sv).max(0.0) };
        if v <= 1e-12 || t <= 1e-12 {
            out.push(intrinsic);
            continue;
        }
        let st = v * t.sqrt();
        let d1 = ((sv / k).ln() + (r + 0.5 * v * v) * t) / st;
        let d2 = d1 - st;
        let price = if is_call {
            sv * mathx::norm_cdf(d1) - k * df * mathx::norm_cdf(d2)
        } else {
            k * df * mathx::norm_cdf(-d2) - sv * mathx::norm_cdf(-d1)
        };
        out.push(price.max(0.0));
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn bs_call(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    bs_price(s, p, true)
}

fn bs_put(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    bs_price(s, p, false)
}

fn long_call_pl(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let spot = pick(s, p, "spot_col", 0)?;
    let k = num_p(p, "strike", 100.0);
    let premium = num_p(p, "premium", 5.0);
    Ok(AlgoOut { values: spot.iter().map(|v| (v - k).max(0.0) - premium).collect(), notes: Vec::new() })
}

fn long_put_pl(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let spot = pick(s, p, "spot_col", 0)?;
    let k = num_p(p, "strike", 100.0);
    let premium = num_p(p, "premium", 5.0);
    Ok(AlgoOut { values: spot.iter().map(|v| (k - v).max(0.0) - premium).collect(), notes: Vec::new() })
}

// ---------------------------------------------------------------------------
// Decision & optimization (4)
// ---------------------------------------------------------------------------

fn eoq(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let demand = pick(s, p, "demand_col", 0)?;
    let order_cost = pick(s, p, "order_cost_col", 1)?;
    let hold_cost = pick(s, p, "hold_cost_col", 2)?;
    let n = min_len(&[demand.clone(), order_cost.clone(), hold_cost.clone()]);
    Ok(AlgoOut {
        values: (0..n)
            .map(|i| {
                let h = hold_cost[i];
                let d = demand[i];
                let oc = order_cost[i];
                if h <= 0.0 || d < 0.0 || oc < 0.0 {
                    f64::NAN
                } else {
                    (2.0 * d * oc / h).sqrt()
                }
            })
            .collect(),
        notes: Vec::new(),
    })
}

fn newsvendor(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let mu = pick(s, p, "mean_col", 0)?;
    let sd = pick(s, p, "sd_col", 1)?;
    let cu = num_p(p, "underage", 4.0);
    let co = num_p(p, "overage", 1.0);
    let n = mu.len().min(sd.len());
    let denom = cu + co;
    if cu <= 0.0 || co < 0.0 || denom <= 0.0 {
        return Err(AppError::algo("报童模型需要 缺货成本 Cu > 0 且 过剩成本 Co ≥ 0"));
    }
    let z = mathx::norm_ppf((cu / denom).clamp(1e-12, 1.0 - 1e-12));
    Ok(AlgoOut {
        values: (0..n).map(|i| if sd[i] < 0.0 { f64::NAN } else { mu[i] + sd[i] * z }).collect(),
        notes: vec![format!("临界分位数 Cu/(Cu+Co) = {:.4}，z = {:.4}", cu / denom, z)],
    })
}

fn target_profit_qty(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let price = pick(s, p, "price_col", 0)?;
    let unit_cost = pick(s, p, "unit_cost_col", 1)?;
    let fixed = pick(s, p, "fixed_cost_col", 2)?;
    let target = num_p(p, "target_profit", 0.0);
    let n = min_len(&[price.clone(), unit_cost.clone(), fixed.clone()]);
    Ok(AlgoOut {
        values: (0..n)
            .map(|i| {
                let margin = price[i] - unit_cost[i];
                if margin <= 0.0 {
                    f64::NAN
                } else {
                    (fixed[i] + target) / margin
                }
            })
            .collect(),
        notes: Vec::new(),
    })
}

fn sustainable_growth(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let roe = pick(s, p, "roe_col", 0)?;
    let retention = pick(s, p, "retention_col", 1)?;
    let n = roe.len().min(retention.len());
    Ok(AlgoOut {
        values: (0..n)
            .map(|i| {
                let x = roe[i] * retention[i];
                if x >= 1.0 || x <= -1.0 {
                    f64::NAN
                } else {
                    x / (1.0 - x)
                }
            })
            .collect(),
        notes: Vec::new(),
    })
}

// ---------------------------------------------------------------------------
// ML (10)
// ---------------------------------------------------------------------------

/// Weighted least squares with intercept (intercept unpenalised).
fn wls_fit(x: &[Vec<f64>], y: &[f64], w: &[f64], lambda: f64) -> Option<(Vec<f64>, f64)> {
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

fn huber_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let delta = num_p(p, "delta", 1.345).abs().max(1e-6);
    let alpha = num_p(p, "alpha", 1e-4).max(0.0);
    let max_iter = int_p(p, "max_iter", 100).clamp(1, 500) as usize;
    let tol = num_p(p, "tol", 1e-6).abs().max(1e-12);
    let max_train = int_p(p, "max_train", 4000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let m = z.len();
    let mut weights = vec![1.0f64; m];
    let mut wz = vec![0.0f64; xs.len()];
    let mut bz = 0.0f64;
    for _ in 0..max_iter {
        let (nw, nb) = match wls_fit(&z, &yz, &weights, alpha) {
            Some(v) => v,
            None => break,
        };
        wz = nw;
        bz = nb;
        let mut max_change = 0.0f64;
        for i in 0..m {
            let pred = bz + z[i].iter().zip(wz.iter()).map(|(a, b)| a * b).sum::<f64>();
            let r = (yz[i] - pred).abs();
            let wi = if r <= delta { 1.0 } else { delta / r };
            max_change = max_change.max((wi - weights[i]).abs());
            weights[i] = wi;
        }
        if max_change < tol {
            break;
        }
    }
    let d = wz.len();
    let wraw: Vec<f64> = (0..d).map(|j| wz[j] * ys / xs[j]).collect();
    let mut braw = ym + bz * ys;
    for j in 0..d {
        braw -= wraw[j] * xm[j];
    }
    Ok(AlgoOut { values: predict_linear(&xy.x, &wraw, braw), notes: vec![format!("Huber δ = {}；特征：{}", delta, xy.names.join(", "))] })
}

fn polynomial_features(x: &[Vec<f64>], degree: usize) -> Vec<Vec<f64>> {
    x.iter()
        .map(|row| {
            let mut f = Vec::with_capacity(row.len() * degree);
            for v in row {
                let mut p = 1.0f64;
                for _ in 0..degree {
                    p *= *v;
                    f.push(p);
                }
            }
            f
        })
        .collect()
}

fn polynomial_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let degree = int_p(p, "degree", 2).clamp(1, 4) as usize;
    let alpha = num_p(p, "alpha", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 3000).max(10) as usize;
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    if d * degree > 60 {
        return Err(AppError::algo(format!("多项式特征过多（{} 个），请减少特征数或降低 degree", d * degree)));
    }
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let fall = polynomial_features(&xy.x, degree);
    let ft: Vec<Vec<f64>> = idx.iter().map(|i| fall[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (fz, fm, fs) = standardize(&ft);
    let (w, b) = ridge_fit(&fz, &yt, alpha);
    let all_z: Vec<Vec<f64>> = fall
        .iter()
        .map(|row| row.iter().enumerate().map(|(j, v)| if fs[j] > 1e-12 { (v - fm[j]) / fs[j] } else { 0.0 }).collect())
        .collect();
    let pred = predict_linear(&all_z, &w, b);
    Ok(AlgoOut { values: pred, notes: vec![format!("degree = {}（{} 个多项式特征）", degree, d * degree)] })
}

fn linear_svr(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let eps = num_p(p, "epsilon", 0.1).abs();
    let c = num_p(p, "c", 1.0).max(0.0);
    let lr = num_p(p, "lr", 0.05).abs().max(1e-6);
    let epochs = int_p(p, "epochs", 200).clamp(1, 5000) as usize;
    let l2 = num_p(p, "l2", 1e-4).max(0.0);
    let max_train = int_p(p, "max_train", 2000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let m = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut w = vec![0.0f64; d];
    let mut b = 0.0f64;
    for _ in 0..epochs {
        let mut gw = vec![0.0f64; d];
        let mut gb = 0.0f64;
        for i in 0..m {
            let pred = b + z[i].iter().zip(w.iter()).map(|(a, c)| a * c).sum::<f64>();
            let r = yz[i] - pred;
            let sgn = if r > eps { 1.0 } else if r < -eps { -1.0 } else { 0.0 };
            if sgn != 0.0 {
                for j in 0..d {
                    gw[j] += -sgn * c * z[i][j];
                }
                gb += -sgn * c;
            }
        }
        for j in 0..d {
            w[j] -= lr * (gw[j] / m as f64 + l2 * w[j]);
        }
        b -= lr * gb / m as f64;
    }
    let wraw: Vec<f64> = (0..d).map(|j| w[j] * ys / xs[j]).collect();
    let mut braw = ym + b * ys;
    for j in 0..d {
        braw -= wraw[j] * xm[j];
    }
    Ok(AlgoOut { values: predict_linear(&xy.x, &wraw, braw), notes: Vec::new() })
}

fn knn_classifier(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let k = int_p(p, "k", 5).clamp(1, 200) as usize;
    let ref_size = int_p(p, "ref_size", 500).clamp(1, 20000) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let mut rng = StdRng::seed_from_u64(seed);
    let n = xy.x.len();
    let ref_idx = subset_idx(n, ref_size.min(n), &mut rng, true);
    let kk = k.min(ref_idx.len());
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let mut dists: Vec<(f64, f64)> = ref_idx.iter().map(|r| (d2(&xy.x[i], &xy.x[*r]), if xy.y[*r] > 0.5 { 1.0 } else { 0.0 })).collect();
        dists.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let pos: f64 = dists.iter().take(kk).map(|d| d.1).sum();
        out.push(pos / kk as f64);
    }
    Ok(AlgoOut { values: out, notes: vec![format!("k = {}；正类判定阈值 0.5", kk)] })
}

fn class_counts(y: &[f64]) -> (usize, usize) {
    let mut n0 = 0usize;
    let mut n1 = 0usize;
    for v in y {
        if *v > 0.5 {
            n1 += 1;
        } else {
            n0 += 1;
        }
    }
    (n0, n1)
}

fn lda_classifier(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 3000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let (n0, n1) = class_counts(&idx.iter().map(|i| xy.y[*i]).collect::<Vec<f64>>());
    if n0 == 0 || n1 == 0 {
        return Err(AppError::algo("LDA 需要目标变量同时包含 0 与 1 两类样本"));
    }
    let mut mu0 = vec![0.0f64; d];
    let mut mu1 = vec![0.0f64; d];
    for i in &idx {
        let m = if xy.y[*i] > 0.5 { &mut mu1 } else { &mut mu0 };
        for j in 0..d {
            m[j] += xy.x[*i][j];
        }
    }
    for j in 0..d {
        mu0[j] /= n0 as f64;
        mu1[j] /= n1 as f64;
    }
    // pooled within-class covariance
    let mut cov = vec![vec![0.0f64; d]; d];
    for i in &idx {
        let is1 = xy.y[*i] > 0.5;
        let mu = if is1 { &mu1 } else { &mu0 };
        for a in 0..d {
            let da = xy.x[*i][a] - mu[a];
            for b in 0..d {
                cov[a][b] += da * (xy.x[*i][b] - mu[b]);
            }
        }
    }
    let denom = (n0 + n1).saturating_sub(2).max(1) as f64;
    let mut trace = 0.0f64;
    for a in 0..d {
        for b in 0..d {
            cov[a][b] /= denom;
        }
        trace += cov[a][a];
    }
    let ridge = 1e-4 * (trace / d as f64).max(1e-6);
    for a in 0..d {
        cov[a][a] += ridge;
    }
    let mut diff: Vec<f64> = (0..d).map(|j| mu1[j] - mu0[j]).collect();
    let w = solve_linear(&mut cov, &mut diff).ok_or_else(|| AppError::algo("LDA 协方差矩阵奇异，无法求解"))?;
    let mut b = ((n1 as f64 + 1.0) / (n0 as f64 + 1.0)).ln();
    for j in 0..d {
        b -= 0.5 * w[j] * (mu1[j] + mu0[j]);
    }
    let out: Vec<f64> = xy
        .x
        .iter()
        .map(|row| {
            let sc = b + row.iter().zip(w.iter()).map(|(x, wj)| x * wj).sum::<f64>();
            sigmoid(sc)
        })
        .collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn log_det(mut a: Vec<Vec<f64>>) -> Option<f64> {
    let n = a.len();
    let mut logd = 0.0f64;
    for col in 0..n {
        let mut piv = col;
        for r in col + 1..n {
            if a[r][col].abs() > a[piv][col].abs() {
                piv = r;
            }
        }
        if a[piv][col].abs() < 1e-14 {
            return None;
        }
        if piv != col {
            a.swap(piv, col);
        }
        let d = a[col][col];
        if d <= 0.0 {
            return None;
        }
        logd += d.ln();
        for r in col + 1..n {
            let f = a[r][col] / d;
            for c in col..n {
                a[r][c] -= f * a[col][c];
            }
        }
    }
    Some(logd)
}

fn qda_classifier(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_train = int_p(p, "max_train", 3000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let (n0, n1) = class_counts(&idx.iter().map(|i| xy.y[*i]).collect::<Vec<f64>>());
    if n0 < 2 || n1 < 2 {
        return Err(AppError::algo("QDA 需要每一类至少 2 个训练样本"));
    }
    let fit_class = |is_pos: bool| -> (Vec<f64>, Vec<Vec<f64>>, f64, f64) {
        let members: Vec<usize> = idx.iter().cloned().filter(|i| (xy.y[*i] > 0.5) == is_pos).collect();
        let cnt = members.len();
        let mut mu = vec![0.0f64; d];
        for i in &members {
            for j in 0..d {
                mu[j] += xy.x[*i][j];
            }
        }
        for v in mu.iter_mut() {
            *v /= cnt as f64;
        }
        let mut cov = vec![vec![0.0f64; d]; d];
        for i in &members {
            for a in 0..d {
                let da = xy.x[*i][a] - mu[a];
                for b in 0..d {
                    cov[a][b] += da * (xy.x[*i][b] - mu[b]);
                }
            }
        }
        let den = (cnt - 1).max(1) as f64;
        let mut trace = 0.0f64;
        for a in 0..d {
            for b in 0..d {
                cov[a][b] /= den;
            }
            trace += cov[a][a];
        }
        let ridge = 1e-3 * (trace / d as f64).max(1e-6);
        for a in 0..d {
            cov[a][a] += ridge;
        }
        let ld = log_det(cov.clone()).unwrap_or(0.0);
        (mu, cov, ld, cnt as f64)
    };
    let (mu0, cov0, ld0, c0) = fit_class(false);
    let (mu1, cov1, ld1, c1) = fit_class(true);
    let prior0 = ((c0 + 1.0) / (c0 + c1 + 2.0)).ln();
    let prior1 = ((c1 + 1.0) / (c0 + c1 + 2.0)).ln();
    let mut out = Vec::with_capacity(xy.x.len());
    for row in &xy.x {
        let score = |mu: &[f64], cov: &[Vec<f64>], ld: f64, prior: f64| -> f64 {
            let mut diff: Vec<f64> = (0..d).map(|j| row[j] - mu[j]).collect();
            let mut cm = cov.to_vec();
            let quad = match solve_linear(&mut cm, &mut diff) {
                Some(sol) => diff.iter().zip(sol.iter()).map(|(a, b)| a * b).sum::<f64>(),
                None => f64::INFINITY,
            };
            prior - 0.5 * ld - 0.5 * quad
        };
        let l0 = score(&mu0, &cov0, ld0, prior0);
        let l1 = score(&mu1, &cov1, ld1, prior1);
        out.push(sigmoid(l1 - l0));
    }
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn cart_classifier(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let max_depth = int_p(p, "max_depth", 4).clamp(1, 20) as usize;
    let min_leaf = int_p(p, "min_samples_leaf", 20).clamp(1, 100000) as usize;
    let max_thr = int_p(p, "max_thresholds", 16).clamp(1, 64) as usize;
    let mut rng = StdRng::seed_from_u64(int_p(p, "seed", 42) as u64);
    let idx = subset_idx(xy.x.len(), 4000, &mut rng, false);
    let yb: Vec<f64> = xy.y.iter().map(|v| if *v > 0.5 { 1.0 } else { 0.0 }).collect();
    let tree = build_cart(&xy.x, &yb, &idx, 0, max_depth, min_leaf, max_thr);
    let out: Vec<f64> = xy.x.iter().map(|r| predict_cart(&tree, r).clamp(0.0, 1.0)).collect();
    Ok(AlgoOut { values: out, notes: Vec::new() })
}

fn sgd_regressor(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let lr = num_p(p, "lr", 0.01).abs().max(1e-6);
    let epochs = int_p(p, "epochs", 100).clamp(1, 5000) as usize;
    let l2 = num_p(p, "l2", 1e-4).max(0.0);
    let seed = int_p(p, "seed", 42) as u64;
    let max_train = int_p(p, "max_train", 4000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, true);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let m = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut w = vec![0.0f64; d];
    let mut b = 0.0f64;
    let mut order: Vec<usize> = (0..m).collect();
    for epoch in 0..epochs {
        for i in (1..m).rev() {
            let j = rng.gen_range(0..=i);
            order.swap(i, j);
        }
        let eta = lr / (1.0 + 0.02 * epoch as f64);
        for &i in &order {
            let pred = b + z[i].iter().zip(w.iter()).map(|(a, c)| a * c).sum::<f64>();
            let r = yz[i] - pred;
            for j in 0..d {
                w[j] += eta * (r * z[i][j] - l2 * w[j]);
            }
            b += eta * r;
        }
    }
    let wraw: Vec<f64> = (0..d).map(|j| w[j] * ys / xs[j]).collect();
    let mut braw = ym + b * ys;
    for j in 0..d {
        braw -= wraw[j] * xm[j];
    }
    Ok(AlgoOut { values: predict_linear(&xy.x, &wraw, braw), notes: Vec::new() })
}

fn omp_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let k = int_p(p, "n_nonzero", 3).clamp(1, 200) as usize;
    let max_train = int_p(p, "max_train", 4000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let m = z.len();
    let kk = k.min(d);
    let mut selected: Vec<usize> = Vec::new();
    let mut resid = yz.clone();
    let mut wz = vec![0.0f64; d];
    let mut bz = 0.0f64;
    for _ in 0..kk {
        let mut best_j = 0usize;
        let mut best_corr = -1.0f64;
        for j in 0..d {
            if selected.contains(&j) {
                continue;
            }
            let corr: f64 = (0..m).map(|i| z[i][j] * resid[i]).sum::<f64>().abs();
            if corr > best_corr {
                best_corr = corr;
                best_j = j;
            }
        }
        selected.push(best_j);
        let sub: Vec<Vec<f64>> = (0..m).map(|i| selected.iter().map(|j| z[i][*j]).collect()).collect();
        let (coef, b0) = ridge_fit(&sub, &yz, 1e-10);
        for j in 0..d {
            wz[j] = 0.0;
        }
        for (pos, j) in selected.iter().enumerate() {
            wz[*j] = coef[pos];
        }
        bz = b0;
        for i in 0..m {
            let pred = bz + selected.iter().map(|j| wz[*j] * z[i][*j]).sum::<f64>();
            resid[i] = yz[i] - pred;
        }
    }
    let wraw: Vec<f64> = (0..d).map(|j| wz[j] * ys / xs[j]).collect();
    let mut braw = ym + bz * ys;
    for j in 0..d {
        braw -= wraw[j] * xm[j];
    }
    let chosen: Vec<String> = selected.iter().map(|j| xy.names[*j].clone()).collect();
    Ok(AlgoOut { values: predict_linear(&xy.x, &wraw, braw), notes: vec![format!("选中特征：{}", chosen.join(", "))] })
}

fn krr_regression(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let alpha = num_p(p, "alpha", 1.0).max(1e-9);
    let gamma_p = num_p(p, "gamma", 0.0);
    let max_train = int_p(p, "max_train", 300).clamp(10, 1200) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let n = xy.x.len();
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    let gamma = if gamma_p > 0.0 { gamma_p } else { 1.0 / d.max(1) as f64 };
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(n, max_train.min(n), &mut rng, true);
    let m = idx.len();
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (zt, xm, xs) = standardize(&xt);
    let ym = mathx::mean(&yt);
    let yz: Vec<f64> = yt.iter().map(|v| v - ym).collect();
    let za: Vec<Vec<f64>> = xy
        .x
        .iter()
        .map(|row| row.iter().enumerate().map(|(j, v)| if xs[j] > 1e-12 { (v - xm[j]) / xs[j] } else { 0.0 }).collect())
        .collect();
    let k_of = |a: &[f64], b: &[f64]| -> f64 { (-gamma * d2(a, b)).exp() };
    let mut km = vec![vec![0.0f64; m]; m];
    for i in 0..m {
        for j in 0..m {
            km[i][j] = k_of(&zt[i], &zt[j]);
        }
        km[i][i] += alpha;
    }
    let mut rhs = yz.clone();
    let coef = solve_linear(&mut km, &mut rhs).ok_or_else(|| AppError::algo("核岭回归矩阵奇异，请增大 alpha"))?;
    let out: Vec<f64> = za
        .iter()
        .map(|row| {
            let s: f64 = (0..m).map(|t| coef[t] * k_of(row, &zt[t])).sum();
            ym + s
        })
        .collect();
    Ok(AlgoOut { values: out, notes: vec![format!("RBF 核：γ = {:.4}，参考样本 {} 个", gamma, m)] })
}

// ---------------------------------------------------------------------------
// Neural networks (6)
// ---------------------------------------------------------------------------

fn adaline(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let lr = num_p(p, "lr", 0.01).abs().max(1e-6);
    let epochs = int_p(p, "epochs", 50).clamp(1, 5000) as usize;
    let l2 = num_p(p, "l2", 1e-4).max(0.0);
    let max_train = int_p(p, "max_train", 2000).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let m = z.len();
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut w = vec![0.0f64; d];
    let mut b = 0.0f64;
    for _ in 0..epochs {
        let mut gw = vec![0.0f64; d];
        let mut gb = 0.0f64;
        for i in 0..m {
            let pred = b + z[i].iter().zip(w.iter()).map(|(a, c)| a * c).sum::<f64>();
            let err = yz[i] - pred;
            for j in 0..d {
                gw[j] += -err * z[i][j];
            }
            gb += -err;
        }
        for j in 0..d {
            w[j] -= lr * (gw[j] / m as f64 + l2 * w[j]);
        }
        b -= lr * gb / m as f64;
    }
    let wraw: Vec<f64> = (0..d).map(|j| w[j] * ys / xs[j]).collect();
    let mut braw = ym + b * ys;
    for j in 0..d {
        braw -= wraw[j] * xm[j];
    }
    Ok(AlgoOut { values: predict_linear(&xy.x, &wraw, braw), notes: Vec::new() })
}

fn grnn(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let sigma = num_p(p, "sigma", 1.0).abs().max(1e-6);
    let ref_size = int_p(p, "ref_size", 500).clamp(1, 20000) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), ref_size.min(xy.x.len()), &mut rng, true);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (_, xm, xs) = standardize(&xt);
    let za: Vec<Vec<f64>> = xy.x.iter().map(|row| row.iter().enumerate().map(|(j, v)| if xs[j] > 1e-12 { (v - xm[j]) / xs[j] } else { 0.0 }).collect()).collect();
    let zt = &za;
    let ref_z: Vec<Vec<f64>> = idx.iter().map(|i| za[*i].clone()).collect();
    let ref_y: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let inv = 1.0 / (2.0 * sigma * sigma);
    let mut out = Vec::with_capacity(za.len());
    for row in zt {
        let dists: Vec<f64> = ref_z.iter().map(|r| d2(row, r)).collect();
        let mn = dists.iter().cloned().fold(f64::INFINITY, f64::min);
        let mut num = 0.0f64;
        let mut den = 0.0f64;
        for (t, dv) in dists.iter().enumerate() {
            let w = (-(dv - mn) * inv).exp();
            num += w * ref_y[t];
            den += w;
        }
        out.push(if den > 0.0 { num / den } else { f64::NAN });
    }
    Ok(AlgoOut { values: out, notes: vec![format!("σ = {:.3}，参考样本 {} 个", sigma, idx.len())] })
}

fn pnn(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let sigma = num_p(p, "sigma", 0.5).abs().max(1e-6);
    let ref_size = int_p(p, "ref_size", 600).clamp(4, 20000) as usize;
    let seed = int_p(p, "seed", 42) as u64;
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), ref_size.min(xy.x.len()), &mut rng, true);
    let (n0, n1) = class_counts(&idx.iter().map(|i| xy.y[*i]).collect::<Vec<f64>>());
    if n0 == 0 || n1 == 0 {
        return Err(AppError::algo("PNN 需要目标变量同时包含 0 与 1 两类样本"));
    }
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let (_, xm, xs) = standardize(&xt);
    let za: Vec<Vec<f64>> = xy.x.iter().map(|row| row.iter().enumerate().map(|(j, v)| if xs[j] > 1e-12 { (v - xm[j]) / xs[j] } else { 0.0 }).collect()).collect();
    let ref_z: Vec<Vec<f64>> = idx.iter().map(|i| za[*i].clone()).collect();
    let ref_y: Vec<bool> = idx.iter().map(|i| xy.y[*i] > 0.5).collect();
    let prior0 = ((n0 as f64 + 1.0) / (idx.len() as f64 + 2.0)).ln();
    let prior1 = ((n1 as f64 + 1.0) / (idx.len() as f64 + 2.0)).ln();
    let inv = 1.0 / (2.0 * sigma * sigma);
    let mut out = Vec::with_capacity(za.len());
    for row in &za {
        let mut best = [f64::INFINITY; 2];
        for (t, rz) in ref_z.iter().enumerate() {
            let c = if ref_y[t] { 1 } else { 0 };
            let dv = d2(row, rz);
            if dv < best[c] {
                best[c] = dv;
            }
        }
        let mut acc = [0.0f64; 2];
        let mut any = [false; 2];
        for (t, rz) in ref_z.iter().enumerate() {
            let c = if ref_y[t] { 1 } else { 0 };
            let base = if best[c].is_finite() { best[c] } else { 0.0 };
            let w = (-(d2(row, rz) - base) * inv).exp();
            acc[c] += w;
            any[c] = true;
        }
        let l0 = if any[0] { prior0 + acc[0].ln() - best[0] * inv } else { f64::NEG_INFINITY };
        let l1 = if any[1] { prior1 + acc[1].ln() - best[1] * inv } else { f64::NEG_INFINITY };
        out.push(sigmoid(l1 - l0));
    }
    Ok(AlgoOut { values: out, notes: vec![format!("σ = {:.3}，两类参考样本 {} / {}", sigma, n0, n1)] })
}

fn wnn(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let hidden = int_p(p, "hidden", 16).clamp(1, 128) as usize;
    let alpha = num_p(p, "alpha", 0.001).max(0.0);
    let seed = int_p(p, "seed", 42) as u64;
    let max_train = int_p(p, "max_train", 800).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut w = vec![vec![0.0f64; d]; hidden];
    let mut b = vec![0.0f64; hidden];
    for h in 0..hidden {
        for j in 0..d {
            w[h][j] = rng.gen_range(-0.7f64..0.7);
        }
        b[h] = rng.gen_range(-1.0f64..1.0);
    }
    let wavelet = |t: f64| -> f64 {
        let env = (-0.5 * t * t).exp();
        (5.0 * t).cos() * env
    };
    let features = |zrow: &[f64]| -> Vec<f64> {
        (0..hidden)
            .map(|h| {
                let t: f64 = b[h] + zrow.iter().zip(w[h].iter()).map(|(a, c)| a * c).sum::<f64>();
                wavelet(t)
            })
            .collect()
    };
    let ft: Vec<Vec<f64>> = z.iter().map(|r| features(r)).collect();
    let (coef, b0) = ridge_fit(&ft, &yz, alpha);
    let za: Vec<Vec<f64>> = xy.x.iter().map(|row| row.iter().enumerate().map(|(j, v)| if xs[j] > 1e-12 { (v - xm[j]) / xs[j] } else { 0.0 }).collect()).collect();
    let out: Vec<f64> = za
        .iter()
        .map(|row| {
            let f = features(row);
            let s = b0 + f.iter().zip(coef.iter()).map(|(a, c)| a * c).sum::<f64>();
            ym + s * ys
        })
        .collect();
    Ok(AlgoOut { values: out, notes: vec![format!("Morlet 小波元 {} 个，seed = {}", hidden, seed)] })
}

fn cheb_features(z: &[Vec<f64>], order: usize) -> Vec<Vec<f64>> {
    z.iter()
        .map(|row| {
            let mut f = Vec::with_capacity(row.len() * order);
            for v in row {
                // soft-clip standardised value into (-1, 1)
                let u = v / (1.0 + v.abs());
                let mut t_prev = 1.0f64;
                let mut t_cur = u;
                for k in 1..=order {
                    if k == 1 {
                        f.push(t_cur);
                    } else {
                        let t_next = 2.0 * u * t_cur - t_prev;
                        f.push(t_next);
                        t_prev = t_cur;
                        t_cur = t_next;
                    }
                }
            }
            f
        })
        .collect()
}

fn cheb_network(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let order = int_p(p, "order", 4).clamp(1, 8) as usize;
    let alpha = num_p(p, "alpha", 0.001).max(0.0);
    let max_train = int_p(p, "max_train", 3000).max(10) as usize;
    let d = xy.x.first().map(|r| r.len()).unwrap_or(0);
    if d * order > 80 {
        return Err(AppError::algo(format!("切比雪夫特征过多（{} 个），请减少特征数或降低 order", d * order)));
    }
    let mut rng = StdRng::seed_from_u64(42);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (_, xm, xs) = standardize(&xt);
    let za: Vec<Vec<f64>> = xy.x.iter().map(|row| row.iter().enumerate().map(|(j, v)| if xs[j] > 1e-12 { (v - xm[j]) / xs[j] } else { 0.0 }).collect()).collect();
    let fa = cheb_features(&za, order);
    let ft: Vec<Vec<f64>> = idx.iter().map(|i| fa[*i].clone()).collect();
    let (w, b) = ridge_fit(&ft, &yt, alpha);
    Ok(AlgoOut { values: predict_linear(&fa, &w, b), notes: vec![format!("阶数 {}（{} 个切比雪夫特征）", order, d * order)] })
}

fn rvfl(s: &Samples, p: &Value) -> AppResult<AlgoOut> {
    let xy = resolve_xy(s, p)?;
    let hidden = int_p(p, "hidden", 24).clamp(1, 128) as usize;
    let alpha = num_p(p, "alpha", 0.001).max(0.0);
    let seed = int_p(p, "seed", 42) as u64;
    let max_train = int_p(p, "max_train", 800).max(10) as usize;
    let mut rng = StdRng::seed_from_u64(seed);
    let idx = subset_idx(xy.x.len(), max_train, &mut rng, false);
    let xt: Vec<Vec<f64>> = idx.iter().map(|i| xy.x[*i].clone()).collect();
    let yt: Vec<f64> = idx.iter().map(|i| xy.y[*i]).collect();
    let (z, xm, xs) = standardize(&xt);
    let (ym, ys) = y_stats(&yt);
    let yz = std_y(&yt, ym, ys);
    let d = z.first().map(|r| r.len()).unwrap_or(0);
    let mut w = vec![vec![0.0f64; d]; hidden];
    let mut b = vec![0.0f64; hidden];
    for h in 0..hidden {
        for j in 0..d {
            w[h][j] = rng.gen_range(-0.7f64..0.7);
        }
        b[h] = rng.gen_range(-0.5f64..0.5);
    }
    let aug = |zrow: &[f64]| -> Vec<f64> {
        let mut f = Vec::with_capacity(d + hidden);
        f.extend_from_slice(zrow);
        for h in 0..hidden {
            let t: f64 = b[h] + zrow.iter().zip(w[h].iter()).map(|(a, c)| a * c).sum::<f64>();
            f.push(t.tanh());
        }
        f
    };
    let ft: Vec<Vec<f64>> = z.iter().map(|r| aug(r)).collect();
    let (coef, b0) = ridge_fit(&ft, &yz, alpha);
    let za: Vec<Vec<f64>> = xy.x.iter().map(|row| row.iter().enumerate().map(|(j, v)| if xs[j] > 1e-12 { (v - xm[j]) / xs[j] } else { 0.0 }).collect()).collect();
    let out: Vec<f64> = za
        .iter()
        .map(|row| {
            let f = aug(row);
            let s = b0 + f.iter().zip(coef.iter()).map(|(a, c)| a * c).sum::<f64>();
            ym + s * ys
        })
        .collect();
    Ok(AlgoOut { values: out, notes: vec![format!("隐藏单元 {} 个，seed = {}", hidden, seed)] })
}

/// Dispatch for the 30 newer built-in algorithms. Unknown names fall through as an error.
pub fn run(name: &str, p: &Value, s: &Samples) -> AppResult<AlgoOut> {
    match name {
        "简单收益率" => simple_return(s, p),
        "对数收益率" => log_return(s, p),
        "夏普比率" => sharpe_ratio(s, p),
        "索提诺比率" => sortino_ratio(s, p),
        "卡玛比率" => calmar_ratio(s, p),
        "回撤幅度" => drawdown(s, p),
        "布莱克-斯科尔斯看涨期权" => bs_call(s, p),
        "布莱克-斯科尔斯看跌期权" => bs_put(s, p),
        "看涨期权净损益" => long_call_pl(s, p),
        "看跌期权净损益" => long_put_pl(s, p),
        "经济订货批量（EOQ）" => eoq(s, p),
        "报童模型最优订货量" => newsvendor(s, p),
        "目标利润销量" => target_profit_qty(s, p),
        "可持续增长率（SGR）" => sustainable_growth(s, p),
        "Huber 稳健回归" => huber_regression(s, p),
        "多项式回归" => polynomial_regression(s, p),
        "线性支持向量回归（SVR）" => linear_svr(s, p),
        "K近邻分类（概率）" => knn_classifier(s, p),
        "线性判别分析（LDA）" => lda_classifier(s, p),
        "二次判别分析（QDA）" => qda_classifier(s, p),
        "决策树分类（CART）" => cart_classifier(s, p),
        "随机梯度下降回归（SGD）" => sgd_regressor(s, p),
        "正交匹配追踪（OMP）" => omp_regression(s, p),
        "核岭回归（RBF 核）" => krr_regression(s, p),
        "自适应线性神经元（Adaline）" => adaline(s, p),
        "广义回归神经网络（GRNN）" => grnn(s, p),
        "概率神经网络（PNN）" => pnn(s, p),
        "小波神经网络（WNN）" => wnn(s, p),
        "切比雪夫多项式网络（ChebNet）" => cheb_network(s, p),
        "随机向量函数链接网络（RVFL）" => rvfl(s, p),
        _ => Err(AppError::algo(format!("未知算法：{}", name))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn xy_samples() -> (Samples, Vec<f64>) {
        let n = 200usize;
        let x1: Vec<f64> = (0..n).map(|i| (i as f64) / 25.0 - 4.0).collect();
        let x2: Vec<f64> = (0..n).map(|i| (((i * 37) % 101) as f64) / 50.0 - 1.0).collect();
        let y: Vec<f64> = (0..n).map(|i| 2.0 + 1.5 * x1[i] - 0.8 * x2[i] + 0.1 * x1[i] * x1[i]).collect();
        let s = Samples { names: vec!["x1".into(), "x2".into(), "y".into()], cols: vec![x1, x2, y.clone()] };
        (s, y)
    }

    fn r2(y: &[f64], pred: &[f64]) -> f64 {
        crate::algo::r2_score(y, pred)
    }

    #[test]
    fn finance_formulas_are_correct() {
        let s = Samples { names: vec!["p1".into(), "p0".into()], cols: vec![vec![110.0, 90.0], vec![100.0, 100.0]] };
        let r = simple_return(&s, &Value::Null).unwrap();
        assert!((r.values[0] - 0.1).abs() < 1e-12);
        assert!((r.values[1] + 0.1).abs() < 1e-12);
        let lr = log_return(&s, &Value::Null).unwrap();
        assert!((lr.values[0] - 1.1f64.ln()).abs() < 1e-12);
        assert!((lr.values[1] - 0.9f64.ln()).abs() < 1e-12);

        // Black-Scholes call at-the-money sanity: S=100,K=100,r=0.05,T=1,sigma=0.2 -> ~10.4506
        let bs = Samples { names: vec!["s".into(), "v".into()], cols: vec![vec![100.0], vec![0.2]] };
        let p = serde_json::json!({"strike": 100.0, "rate": 0.05, "maturity": 1.0});
        let c = bs_call(&bs, &p).unwrap().values[0];
        let pp = bs_put(&bs, &p).unwrap().values[0];
        assert!((c - 10.4506).abs() < 0.01, "call={}", c);
        // put-call parity: C - P = S - K e^{-rT}
        assert!((c - pp - (100.0 - 100.0 * (-0.05f64).exp())).abs() < 1e-6);

        let opt = Samples { names: vec!["s".into()], cols: vec![vec![120.0, 80.0]] };
        let pl = long_call_pl(&opt, &serde_json::json!({"strike": 100.0, "premium": 5.0})).unwrap();
        assert!((pl.values[0] - 15.0).abs() < 1e-12);
        assert!((pl.values[1] + 5.0).abs() < 1e-12);
    }

    #[test]
    fn decision_models() {
        let s = Samples { names: vec!["d".into(), "s".into(), "h".into()], cols: vec![vec![10000.0], vec![50.0], vec![2.0]] };
        let v = eoq(&s, &Value::Null).unwrap().values[0];
        assert!((v - (2.0 * 10000.0 * 50.0 / 2.0f64).sqrt()).abs() < 1e-9);
        let nv = Samples { names: vec!["mu".into(), "sd".into()], cols: vec![vec![100.0], vec![10.0]] };
        let q = newsvendor(&nv, &serde_json::json!({"underage": 4.0, "overage": 1.0})).unwrap().values[0];
        let z = mathx::norm_ppf(0.8);
        assert!((q - (100.0 + 10.0 * z)).abs() < 1e-6);
        let sg = Samples { names: vec!["roe".into(), "b".into()], cols: vec![vec![0.2], vec![0.5]] };
        let g = sustainable_growth(&sg, &Value::Null).unwrap().values[0];
        assert!((g - 0.1 / 0.9).abs() < 1e-12);
    }

    #[test]
    fn ml_regressors_fit_smooth_target() {
        let (s, y) = xy_samples();
        let regs = [
            ("Huber 稳健回归", serde_json::json!({"max_iter": 60})),
            ("多项式回归", serde_json::json!({"degree": 2})),
            ("线性支持向量回归（SVR）", serde_json::json!({"epochs": 300, "lr": 0.05})),
            ("随机梯度下降回归（SGD）", serde_json::json!({"epochs": 150, "lr": 0.02})),
            ("正交匹配追踪（OMP）", serde_json::json!({"n_nonzero": 2})),
            ("核岭回归（RBF 核）", serde_json::json!({"alpha": 0.01, "max_train": 80})),
            ("自适应线性神经元（Adaline）", serde_json::json!({"epochs": 150, "lr": 0.05})),
            ("广义回归神经网络（GRNN）", serde_json::json!({"sigma": 0.5, "ref_size": 80})),
            ("小波神经网络（WNN）", serde_json::json!({"hidden": 24, "alpha": 0.001, "max_train": 120})),
            ("切比雪夫多项式网络（ChebNet）", serde_json::json!({"order": 2})),
            ("随机向量函数链接网络（RVFL）", serde_json::json!({"hidden": 24, "alpha": 0.001, "max_train": 120})),
        ];
        for (name, params) in &regs {
            let meta = crate::algo_meta::meta_of(name).unwrap_or_else(|| panic!("missing meta {}", name));
            let out = run(name, &params, &s).unwrap_or_else(|e| panic!("{}: {}", name, e.message));
            assert_eq!(out.values.len(), 200, "{}", name);
            assert!(out.values.iter().all(|v| v.is_finite()), "{} produced non-finite", name);
            let score = r2(&y, &out.values);
            assert!(score > 0.5, "{} r2={}", name, r2(&y, &out.values));
            assert_eq!(meta.defaults.as_object().map(|m| m.len()).unwrap_or(0), meta.params.len());
        }
    }

    #[test]
    fn ml_classifiers_learn_separated_classes() {
        let n = 200usize;
        let x1: Vec<f64> = (0..n).map(|i| (i as f64) / 20.0 - 5.0).collect();
        let x2: Vec<f64> = (0..n).map(|i| (((i * 13) % 41) as f64) / 10.0 - 2.0).collect();
        let y: Vec<f64> = (0..n).map(|i| if 2.0 * x1[i] - x2[i] > 0.0 { 1.0 } else { 0.0 }).collect();
        let s = Samples { names: vec!["x1".into(), "x2".into(), "y".into()], cols: vec![x1, x2, y.clone()] };
        for (name, params) in [
            ("K近邻分类（概率）", serde_json::json!({"k": 5})),
            ("线性判别分析（LDA）", serde_json::json!({})),
            ("二次判别分析（QDA）", serde_json::json!({})),
            ("决策树分类（CART）", serde_json::json!({"max_depth": 3, "min_samples_leaf": 5})),
            ("概率神经网络（PNN）", serde_json::json!({"sigma": 0.5, "ref_size": 160})),
        ] {
            let out = run(name, &params, &s).unwrap_or_else(|e| panic!("{}: {}", name, e.message));
            assert_eq!(out.values.len(), n);
            let acc = out
                .values
                .iter()
                .zip(y.iter())
                .filter(|(p, t)| (**p > 0.5) == (**t > 0.5))
                .count() as f64
                / n as f64;
            assert!(acc > 0.85, "{} acc={}", name, acc);
        }
    }
}
