//! Sensitivity analysis: Spearman rank correlation + standardised regression coefficients (SRC).

use crate::mathx;
use crate::model::{KeyMsg, SensRow, Sensitivity};

/// Average ranks (1-based) for ties; NaN entries keep NaN.
pub fn rank_avg(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    let mut idx: Vec<usize> = (0..n).filter(|i| x[*i].is_finite()).collect();
    idx.sort_by(|a, b| x[*a].partial_cmp(&x[*b]).unwrap_or(std::cmp::Ordering::Equal));
    let mut ranks = vec![f64::NAN; n];
    let mut i = 0usize;
    while i < idx.len() {
        let mut j = i;
        while j + 1 < idx.len() && (x[idx[j + 1]] - x[idx[i]]).abs() < 1e-15 {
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

pub fn pearson(a: &[f64], b: &[f64]) -> f64 {
    let n = a.len().min(b.len());
    if n < 2 {
        return f64::NAN;
    }
    let ma = mathx::mean(&a[..n]);
    let mb = mathx::mean(&b[..n]);
    let mut sab = 0.0;
    let mut saa = 0.0;
    let mut sbb = 0.0;
    for i in 0..n {
        let da = a[i] - ma;
        let db = b[i] - mb;
        sab += da * db;
        saa += da * da;
        sbb += db * db;
    }
    if saa <= 0.0 || sbb <= 0.0 {
        return f64::NAN;
    }
    sab / (saa * sbb).sqrt()
}

/// Spearman rho with pairwise deletion of non-finite pairs.
pub fn spearman(x: &[f64], y: &[f64]) -> f64 {
    let n = x.len().min(y.len());
    let mut xs: Vec<f64> = Vec::new();
    let mut ys: Vec<f64> = Vec::new();
    for i in 0..n {
        if x[i].is_finite() && y[i].is_finite() {
            xs.push(x[i]);
            ys.push(y[i]);
        }
    }
    if xs.len() < 3 {
        return f64::NAN;
    }
    let rx = rank_avg(&xs);
    let ry = rank_avg(&ys);
    pearson(&rx, &ry)
}

/// Jacobi eigenvalues for a small symmetric matrix.
fn sym_eigenvalues(a: &[Vec<f64>]) -> Vec<f64> {
    let n = a.len();
    let mut m: Vec<Vec<f64>> = a.to_vec();
    for _ in 0..100 {
        let mut p = 0usize;
        let mut q = 1usize;
        let mut max_off = 0.0f64;
        for i in 0..n {
            for j in i + 1..n {
                if m[i][j].abs() > max_off {
                    max_off = m[i][j].abs();
                    p = i;
                    q = j;
                }
            }
        }
        if max_off < 1e-12 || n < 2 {
            break;
        }
        let theta = (m[q][q] - m[p][p]) / (2.0 * m[p][q]);
        let t = theta.signum() / (theta.abs() + (theta * theta + 1.0).sqrt());
        let c = 1.0 / (t * t + 1.0).sqrt();
        let s = t * c;
        for k in 0..n {
            let mkp = m[k][p];
            let mkq = m[k][q];
            m[k][p] = c * mkp - s * mkq;
            m[k][q] = s * mkp + c * mkq;
        }
        for k in 0..n {
            let mpk = m[p][k];
            let mqk = m[q][k];
            m[p][k] = c * mpk - s * mqk;
            m[q][k] = s * mpk + c * mqk;
        }
    }
    (0..n).map(|i| m[i][i]).collect()
}

/// Compute sensitivity of a single output against multiple inputs.
pub fn compute(output: &str, mode: &str, inputs: &[(String, Vec<f64>)], y: &[f64]) -> Sensitivity {
    let n = y.iter().filter(|v| v.is_finite()).count();
    let mut notes: Vec<KeyMsg> = Vec::new();
    let out_const = {
        let finite: Vec<f64> = y.iter().copied().filter(|v| v.is_finite()).collect();
        finite.len() < 2 || mathx::std_dev(&finite, 1) <= 1e-15
    };
    if out_const {
        notes.push(KeyMsg { key: "no_var_out".into(), arg: None, message: "输出变量为常量，敏感性指标不适用".into() });
    }
    if n < 30 {
        notes.push(KeyMsg { key: "small_n".into(), arg: None, message: format!("样本量偏小（n={}），敏感性结论仅供参考", n) });
    }
    let mut rows: Vec<SensRow> = Vec::new();
    let mut const_inputs: Vec<String> = Vec::new();
    for (name, vals) in inputs {
        let finite: Vec<f64> = vals.iter().copied().filter(|v| v.is_finite()).collect();
        let is_const = finite.len() < 2 || mathx::std_dev(&finite, 1) <= 1e-15;
        if is_const {
            const_inputs.push(name.clone());
            rows.push(SensRow { input: name.clone(), rho: None, src: None, rank: 0 });
            continue;
        }
        let rho = if out_const { f64::NAN } else { spearman(vals, y) };
        rows.push(SensRow {
            input: name.clone(),
            rho: if rho.is_finite() { Some(rho) } else { None },
            src: None,
            rank: 0,
        });
    }
    for nm in &const_inputs {
        notes.push(KeyMsg { key: "const".into(), arg: None, message: format!("输入变量「{}」为常量，ρ/SRC 不适用", nm) });
    }
    // SRC via standardised joint OLS
    let mut r2: Option<f64> = None;
    let d = inputs.len();
    let mut valid_x: Vec<Vec<f64>> = Vec::new();
    for (_, vals) in inputs {
        valid_x.push(vals.clone());
    }
    let mut mean_x = vec![0.0f64; d];
    let mut sd_x = vec![1.0f64; d];
    let mut active: Vec<usize> = Vec::new();
    for j in 0..d {
        let finite: Vec<f64> = valid_x[j].iter().copied().filter(|v| v.is_finite()).collect();
        if finite.len() >= 2 {
            let s = mathx::std_dev(&finite, 1);
            if s > 1e-15 {
                mean_x[j] = mathx::mean(&finite);
                sd_x[j] = s;
                active.push(j);
            }
        }
    }
    let n_pairs = y.len().min(valid_x.iter().map(|v| v.len()).min().unwrap_or(0));
    if !active.is_empty() && !out_const && n_pairs >= 3 {
        let mean_y = mathx::mean(&y[..n_pairs]);
        let sd_y = mathx::std_dev(&y[..n_pairs], 1);
        if sd_y > 1e-15 {
            let mut z: Vec<Vec<f64>> = Vec::with_capacity(n_pairs);
            let mut yz: Vec<f64> = Vec::with_capacity(n_pairs);
            for i in 0..n_pairs {
                let mut row: Vec<f64> = Vec::with_capacity(active.len());
                let mut ok = y[i].is_finite();
                for j in &active {
                    if !valid_x[*j][i].is_finite() {
                        ok = false;
                        break;
                    }
                    row.push((valid_x[*j][i] - mean_x[*j]) / sd_x[*j]);
                }
                if ok {
                    z.push(row);
                    yz.push((y[i] - mean_y) / sd_y);
                }
            }
            let m = z.len();
            if m >= 3 {
                // condition number estimate on Z^T Z
                let k = active.len();
                let mut ztz = vec![vec![0.0f64; k]; k];
                for row in &z {
                    for a in 0..k {
                        for b in 0..k {
                            ztz[a][b] += row[a] * row[b];
                        }
                    }
                }
                for a in 0..k {
                    for b in 0..k {
                        ztz[a][b] /= m as f64;
                    }
                }
                let eigs = sym_eigenvalues(&ztz);
                let mx = eigs.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                let mn = eigs.iter().cloned().fold(f64::INFINITY, f64::min);
                let cond = if mn > 1e-15 { mx / mn } else { f64::INFINITY };
                if cond > 1e8 {
                    notes.push(KeyMsg {
                        key: "collinear".into(),
                        arg: None,
                        message: format!("输入变量高度相关（条件数 {:.1e}），SRC 解读需谨慎", cond),
                    }
                    .with_arg(format!("{:.1e}", cond)));
                }
                // solve normal equations with small ridge (add intercept column of zeros since standardised)
                let (w, _b) = crate::algo::ridge_ols(&z, &yz, 1e-10);
                let mut yhat = vec![0.0f64; m];
                for (i, row) in z.iter().enumerate() {
                    let mut s = 0.0;
                    for (a, wa) in w.iter().enumerate() {
                        s += wa * row[a];
                    }
                    yhat[i] = s;
                }
                let sst: f64 = yz.iter().map(|v| v * v).sum();
                let sse: f64 = yz.iter().zip(yhat.iter()).map(|(a, b)| (a - b) * (a - b)).sum();
                r2 = Some(if sst > 0.0 { 1.0 - sse / sst } else { f64::NAN });
                for (a, j) in active.iter().enumerate() {
                    if let Some(row) = rows.iter_mut().find(|r| r.input == inputs[*j].0) {
                        let v = w[a];
                        row.src = if v.is_finite() { Some(v) } else { None };
                    }
                }
            }
        }
    }
    // ranking by |rho|
    let mut order: Vec<usize> = (0..rows.len()).collect();
    order.sort_by(|a, b| {
        let ra = rows[*a].rho.map(|v| v.abs()).unwrap_or(-1.0);
        let rb = rows[*b].rho.map(|v| v.abs()).unwrap_or(-1.0);
        rb.partial_cmp(&ra).unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut rank = 1usize;
    for i in order {
        if rows[i].rho.is_some() {
            rows[i].rank = rank;
            rank += 1;
        }
    }
    Sensitivity {
        output: output.to_string(),
        mode: mode.to_string(),
        n,
        r2: r2.filter(|v| v.is_finite()),
        rows,
        notes,
    }
}

impl KeyMsg {
    fn with_arg(mut self, arg: String) -> Self {
        self.arg = Some(arg);
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spearman_perfect_monotone() {
        let x: Vec<f64> = (0..50).map(|i| i as f64).collect();
        let y: Vec<f64> = x.iter().map(|v| (v * 0.5).exp()).collect();
        let r = spearman(&x, &y);
        assert!((r - 1.0).abs() < 1e-9);
        let y2: Vec<f64> = x.iter().map(|v| -v).collect();
        assert!((spearman(&x, &y2) + 1.0).abs() < 1e-9);
    }

    #[test]
    fn rank_avg_handles_ties() {
        let r = rank_avg(&[10.0, 20.0, 20.0, 30.0]);
        assert_eq!(r, vec![1.0, 2.5, 2.5, 4.0]);
    }

    #[test]
    fn src_matches_linear_coefficients() {
        let n = 2000;
        let x1: Vec<f64> = (0..n).map(|i| ((i * 7919) % 1000) as f64 / 1000.0).collect();
        let x2: Vec<f64> = (0..n).map(|i| ((i * 104729) % 997) as f64 / 997.0).collect();
        let y: Vec<f64> = (0..n).map(|i| 2.0 * x1[i] + 1.0 * x2[i]).collect();
        let s = compute("y", "formula", &[("x1".into(), x1), ("x2".into(), x2)], &y);
        let r1 = s.rows.iter().find(|r| r.input == "x1").unwrap();
        let r2 = s.rows.iter().find(|r| r.input == "x2").unwrap();
        assert!(r1.rho.unwrap() > 0.7);
        assert!(r1.src.unwrap() > r2.src.unwrap());
        assert!((s.r2.unwrap() - 1.0).abs() < 1e-6);
        assert_eq!(r1.rank, 1);
    }

    #[test]
    fn constant_input_produces_note() {
        let n = 100;
        let x: Vec<f64> = vec![5.0; n];
        let y: Vec<f64> = (0..n).map(|i| i as f64).collect();
        let s = compute("y", "formula", &[("c".into(), x), ("y".into(), y.clone())], &y);
        let row = s.rows.iter().find(|r| r.input == "c").unwrap();
        assert!(row.rho.is_none());
        assert!(s.notes.iter().any(|n| n.key == "const"));
    }
}
