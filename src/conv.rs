//! Convergence diagnostics: MC standard error, half-width, relative precision and required n.

use crate::mathx;
use crate::model::{ConvSeries, Convergence};

const Z95: f64 = 1.959963984540054;

/// Checkpoints: 1..=n when n ≤ 200, otherwise 100 geometric + 100 linear, strictly increasing, last = n.
pub fn checkpoints(n: usize) -> Vec<u64> {
    if n == 0 {
        return Vec::new();
    }
    if n <= 200 {
        return (1..=n as u64).collect();
    }
    let m = ((n as f64) / 200.0).round().max(1.0) as usize;
    let mut pts: Vec<u64> = Vec::new();
    let g = mathx::geomspace(1.0, m as f64, 100);
    for v in g {
        let p = v.round().clamp(1.0, n as f64) as u64;
        if pts.last().map(|l| p > *l).unwrap_or(true) {
            pts.push(p);
        }
    }
    let l = mathx::linspace(m as f64, n as f64, 100);
    for v in l {
        let p = v.round().clamp(1.0, n as f64) as u64;
        if pts.last().map(|x| p > *x).unwrap_or(true) {
            pts.push(p);
        }
    }
    if pts.last().copied() != Some(n as u64) {
        pts.push(n as u64);
    }
    pts
}

/// Compute convergence diagnostics for one output sample.
pub fn compute(variable: &str, samples: &[f64], target_rel_pct: f64) -> Convergence {
    let arr: Vec<f64> = samples.iter().copied().filter(|v| v.is_finite()).collect();
    let n = arr.len();
    if n == 0 {
        return Convergence {
            variable: variable.to_string(),
            n: 0,
            mc_se: f64::NAN,
            half_width: f64::NAN,
            rel_precision_pct: f64::NAN,
            target_rel_pct,
            reached: false,
            required_n: None,
            series: ConvSeries::default(),
        };
    }
    let mean_full = mathx::mean(&arr);
    let std_full = if n > 1 { mathx::std_dev(&arr, 1) } else { 0.0 };
    let mc_se = if n > 1 { std_full / (n as f64).sqrt() } else { 0.0 };
    let half = Z95 * mc_se;
    let rel = if mean_full.abs() > 1e-15 { half / mean_full.abs() } else { f64::INFINITY };
    let rel_pct = rel * 100.0;
    let reached = rel_pct.is_finite() && rel_pct <= target_rel_pct;
    let required_n = if mean_full.abs() > 1e-15 && std_full > 0.0 && target_rel_pct > 0.0 {
        let target = target_rel_pct / 100.0 * mean_full.abs();
        let nreq = (Z95 * std_full / target).powi(2);
        if nreq.is_finite() && nreq > 0.0 {
            Some(nreq.ceil() as u64)
        } else {
            None
        }
    } else {
        None
    };

    // single pass Welford with snapshots at checkpoints
    let pts = checkpoints(n);
    let mut series = ConvSeries::default();
    let mut pi = 0usize;
    let mut mean_run = 0.0f64;
    let mut m2 = 0.0f64;
    for (i, x) in arr.iter().enumerate() {
        let k = (i + 1) as f64;
        let delta = *x - mean_run;
        mean_run += delta / k;
        m2 += delta * (*x - mean_run);
        let idx = i + 1;
        while pi < pts.len() && pts[pi] == idx as u64 {
            let se = if idx > 1 { (m2 / (k - 1.0)).sqrt() / k.sqrt() } else { 0.0 };
            let h = Z95 * se;
            let r = if mean_run.abs() > 1e-15 { h / mean_run.abs() * 100.0 } else { 0.0 };
            series.points.push(idx as u64);
            series.mc_se.push(se);
            series.half.push(h);
            series.rel.push(r);
            series.mean.push(mean_run);
            series.lo.push(mean_run - h);
            series.hi.push(mean_run + h);
            pi += 1;
        }
    }

    Convergence {
        variable: variable.to_string(),
        n: n as u64,
        mc_se,
        half_width: half,
        rel_precision_pct: if rel_pct.is_finite() { rel_pct } else { 0.0 },
        target_rel_pct,
        reached,
        required_n,
        series,
    }
}

/// Recompute `required_n` / `reached` when only the target precision changes.
pub fn retarget(c: &mut Convergence, target_rel_pct: f64) {
    c.target_rel_pct = target_rel_pct;
    c.reached = c.rel_precision_pct.is_finite() && c.rel_precision_pct <= target_rel_pct;
    if c.n > 1 {
        // recover std from mc_se: s = mc_se * sqrt(n)
        let s = c.mc_se * (c.n as f64).sqrt();
        // mean recovered from last checkpoint
        let mean_last = c.series.mean.last().copied().unwrap_or(f64::NAN).abs();
        if mean_last > 1e-15 && s > 0.0 && target_rel_pct > 0.0 {
            let target = target_rel_pct / 100.0 * mean_last;
            let nreq = (Z95 * s / target).powi(2);
            c.required_n = if nreq.is_finite() && nreq > 0.0 { Some(nreq.ceil() as u64) } else { None };
        } else {
            c.required_n = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checkpoint_properties() {
        for &n in &[1usize, 5, 200, 201, 1000, 100000] {
            let p = checkpoints(n);
            assert!(!p.is_empty());
            assert_eq!(*p.last().unwrap(), n as u64);
            for w in p.windows(2) {
                assert!(w[1] > w[0], "strictly increasing for n={}", n);
            }
            assert!(p.len() <= 200, "len={} for n={}", p.len(), n);
        }
    }

    #[test]
    fn convergence_symbolic_properties() {
        let x: Vec<f64> = (1..=1000).map(|i| i as f64).collect();
        let c = compute("x", &x, 5.0);
        assert_eq!(c.n, 1000);
        assert!(c.mc_se > 0.0);
        assert!((c.half_width - Z95 * c.mc_se).abs() < 1e-12);
        assert!(c.reached == (c.rel_precision_pct <= 5.0));
        assert!(c.required_n.is_some());
        assert_eq!(c.series.points.len(), c.series.mc_se.len());
    }

    #[test]
    fn retarget_updates_reached() {
        let x: Vec<f64> = (1..=500).map(|i| i as f64).collect();
        let mut c = compute("x", &x, 100.0);
        assert!(c.reached);
        retarget(&mut c, 0.0001);
        assert!(!c.reached);
        assert!(c.required_n.unwrap() > 500);
    }
}
