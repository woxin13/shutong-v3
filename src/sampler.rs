//! Sampling engines for the simulation core (21 classic samplers).
//!
//! Core engines:
//!   * `mc`          — classic per-variable pseudo-random Monte Carlo stream
//!   * `lhs`         — Latin Hypercube Sampling (stratified, shuffled strata + jitter)
//!   * `halton`      — randomized Halton low-discrepancy sequence (QMC)
//!   * `mcmc`        — Random-walk Metropolis-Hastings chain against the log-density
//!   * `is`          — Importance Sampling with a widened normal proposal + systematic resampling
//! Added in V3.3 (16 classic algorithms):
//!   * `inv`         — Inverse transform sampling (exact F⁻¹(u), reference quantiles otherwise)
//!   * `strat`       — Stratified sampling (one independent draw per equiprobable stratum)
//!   * `mlhs`        — Median Latin Hypercube (stratum midpoints, shuffled strata)
//!   * `sobol`       — Sobol low-discrepancy sequence (Joe–Kuo direction numbers + digital shift)
//!   * `faure`       — Faure sequence (Pascal-matrix digit scrambling in prime base)
//!   * `hammersley`  — Hammersley point set (uniform coordinate + radical inverse)
//!   * `lattice`     — Korobov rank-1 lattice rule (golden-ratio generator, random shift)
//!   * `antithetic`  — Antithetic variates (pairs u, 1−u)
//!   * `control`     — Control variates (sample mean corrected to a reference mean)
//!   * `rejection`   — Rejection sampling (normal envelope proposal, log-density ratio)
//!   * `slice`       — Slice sampling (step-out + shrinkage, log-density only)
//!   * `amh`         — Adaptive Metropolis-Hastings (Robbins–Monro proposal scaling)
//!   * `hmc`         — Hamiltonian Monte Carlo (leapfrog integration of −log p)
//!   * `tis`         — Heavy-tailed Student-t importance sampling
//!   * `ais`         — Adaptive two-stage Gaussian-mixture importance sampling
//!   * `systematic`  — Systematic sampling (equally spaced grid with random start)
//!
//! All engines are deterministic given the seed and work for every supported distribution
//! (continuous, discrete, empirical) by falling back to stratified quantile mapping.

use crate::dist;
use crate::error::{AppError, AppResult};
use crate::mathx;
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use std::f64::consts::PI;

pub const ENGINES: [&str; 21] = [
    "mc", "lhs", "halton", "mcmc", "is", "inv", "strat", "mlhs", "sobol", "faure", "hammersley", "lattice", "antithetic",
    "control", "rejection", "slice", "amh", "hmc", "tis", "ais", "systematic",
];

pub fn normalize_engine(s: &str) -> &'static str {
    match s.trim().to_ascii_lowercase().as_str() {
        "lhs" | "latin" => "lhs",
        "halton" | "qmc" | "quasi" => "halton",
        "mcmc" | "metropolis" => "mcmc",
        "is" | "importance" => "is",
        "inv" | "inverse" | "itm" | "inverse_transform" => "inv",
        "strat" | "stratified" => "strat",
        "mlhs" | "median_lhs" => "mlhs",
        "sobol" => "sobol",
        "faure" => "faure",
        "hammersley" | "hamm" => "hammersley",
        "lattice" | "korobov" => "lattice",
        "antithetic" | "anti" => "antithetic",
        "control" | "cv" | "control_variates" => "control",
        "rejection" | "reject" => "rejection",
        "slice" => "slice",
        "amh" | "adaptive" | "adaptive_mh" => "amh",
        "hmc" | "hamiltonian" => "hmc",
        "tis" | "t_is" | "student_t_is" => "tis",
        "ais" | "adaptive_is" => "ais",
        "systematic" | "sys" => "systematic",
        _ => "mc",
    }
}

#[derive(Clone, Copy)]
pub enum Source<'a> {
    Dist { dist: &'a str, params: &'a [f64] },
    Empirical { obs: &'a [f64] },
}

fn normal01(rng: &mut StdRng) -> f64 {
    let u1 = rng.gen::<f64>().max(1e-12);
    let u2 = rng.gen::<f64>();
    (-2.0 * u1.ln()).sqrt() * (2.0 * PI * u2).cos()
}

fn sorted_finite(mut v: Vec<f64>) -> Vec<f64> {
    v.retain(|x| x.is_finite());
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    v
}

/// Reference sample used for quantile mapping (sorted ascending).
fn reference(src: Source, seed: u64, m: usize) -> Vec<f64> {
    match src {
        Source::Empirical { obs } => sorted_finite(obs.to_vec()),
        Source::Dist { dist, params } => {
            let mut rng = StdRng::seed_from_u64(seed ^ 0xA5A5_5A5A_1234_5678);
            let v = dist::sample(dist, params, m, &mut rng).unwrap_or_default();
            sorted_finite(v)
        }
    }
}

/// Apply uniforms through an exact inverse CDF when available, otherwise reference quantiles.
fn map_uniforms(src: Source, us: Vec<f64>, seed: u64) -> AppResult<Vec<f64>> {
    if let Source::Dist { dist, params } = src {
        let out: Vec<Option<f64>> = us.iter().map(|u| dist::inv_cdf(dist, params, *u)).collect();
        if out.iter().all(|v| v.is_some()) {
            return Ok(out.into_iter().map(|v| v.unwrap()).collect());
        }
    }
    let sorted = reference(src, seed, 8192);
    if sorted.is_empty() {
        return Err(AppError::validation("无法生成参考分布样本"));
    }
    Ok(us.into_iter().map(|u| map_u(&sorted, u)).collect())
}

fn map_u(sorted: &[f64], u: f64) -> f64 {
    if sorted.is_empty() {
        return f64::NAN;
    }
    let u = u.clamp(1e-9, 1.0 - 1e-9);
    mathx::quantile_sorted(sorted, u * 100.0)
}

/// Radical inverse in the given base (van der Corput / Halton coordinate).
fn radical_inverse(mut k: u64, base: u64) -> f64 {
    let mut f = 1.0f64 / base as f64;
    let mut r = 0.0f64;
    while k > 0 {
        r += (k % base) as f64 * f;
        k /= base;
        f /= base as f64;
    }
    r
}

fn nth_prime(idx: usize) -> u64 {
    // 0-based index → prime; simple trial division is plenty for ≤ 256 dimensions.
    let mut found = 0usize;
    let mut n = 1u64;
    loop {
        n += 1;
        let mut is_p = true;
        let mut d = 2u64;
        while d * d <= n {
            if n % d == 0 {
                is_p = false;
                break;
            }
            d += 1;
        }
        if is_p {
            if found == idx {
                return n;
            }
            found += 1;
        }
    }
}

fn smallest_prime_ge(n: usize) -> u64 {
    let mut cand = n.max(2) as u64;
    loop {
        let mut is_p = true;
        let mut d = 2u64;
        while d * d <= cand {
            if cand % d == 0 {
                is_p = false;
                break;
            }
            d += 1;
        }
        if is_p {
            return cand;
        }
        cand += 1;
    }
}

fn clamp_u(u: f64) -> f64 {
    u.clamp(1e-12, 1.0 - 1e-12)
}

// ---------------------------------------------------------------------------
// Uniform generators (QMC / stratified / variance reduction)
// ---------------------------------------------------------------------------

fn lhs_uniforms(n: usize, seed: u64) -> Vec<f64> {
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4C48_534C_4853_0001);
    let mut strata: Vec<usize> = (0..n).collect();
    for i in (1..n).rev() {
        let j = rng.gen_range(0..=i);
        strata.swap(i, j);
    }
    strata
        .into_iter()
        .map(|s| ((s as f64 + rng.gen::<f64>()) / n as f64).clamp(1e-12, 1.0 - 1e-12))
        .collect()
}

fn strat_uniforms(n: usize, seed: u64) -> Vec<f64> {
    let mut rng = StdRng::seed_from_u64(seed ^ 0x5354_5241_5400_0001);
    (0..n).map(|i| clamp_u((i as f64 + rng.gen::<f64>()) / n as f64)).collect()
}

fn mlhs_uniforms(n: usize, seed: u64) -> Vec<f64> {
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4D4C_4853_0000_0001);
    let mut strata: Vec<usize> = (0..n).collect();
    for i in (1..n).rev() {
        let j = rng.gen_range(0..=i);
        strata.swap(i, j);
    }
    strata.into_iter().map(|s| clamp_u((s as f64 + 0.5) / n as f64)).collect()
}

fn systematic_uniforms(n: usize, seed: u64) -> Vec<f64> {
    let mut rng = StdRng::seed_from_u64(seed ^ 0x5359_5354_454D_0001);
    let u0 = rng.gen::<f64>();
    (0..n).map(|i| clamp_u((i as f64 + u0) / n as f64)).collect()
}

fn inv_uniforms(n: usize, seed: u64) -> Vec<f64> {
    let mut rng = StdRng::seed_from_u64(seed ^ 0x494E_5654_5241_0001);
    // low-discrepancy order with a random offset; exact F⁻¹ is monotone so the set is well spread
    let u0 = rng.gen::<f64>();
    (0..n).map(|i| clamp_u((i as f64 + u0) / n as f64)).collect()
}

fn antithetic_uniforms(n: usize, seed: u64) -> Vec<f64> {
    if n == 0 {
        return Vec::new();
    }
    let half = (n + 1) / 2;
    let base = lhs_uniforms(half, seed ^ 0x414E_5449_5448_0001);
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let u = base[i / 2];
        out.push(if i % 2 == 0 { u } else { 1.0 - u });
    }
    out
}

fn halton_uniforms(n: usize, dim: usize, seed: u64) -> Vec<f64> {
    let prime = nth_prime(dim);
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4841_4C54_4F4E_0002);
    // Cranley–Patterson rotation keeps low discrepancy while making the stream seed-dependent.
    let shift = rng.gen::<f64>();
    let mut out = Vec::with_capacity(n);
    for k in 0..n {
        let u = (radical_inverse(k as u64 + 1, prime) + shift).fract();
        out.push(clamp_u(u));
    }
    out
}

/// Sobol sequence: dimension 1 uses van der Corput base 2; dimensions 2..8 use the
/// standard Joe–Kuo primitive polynomials and initial direction numbers, then a digital shift.
fn sobol_uniforms(n: usize, dim: usize, seed: u64) -> Vec<f64> {
    let mut rng = StdRng::seed_from_u64(seed ^ 0x534F_424F_4C00_0001);
    let shift = rng.gen::<u32>();
    // (initial m values, polynomial coefficient a); dimensions 2..8
    const DIR: [(&[u32], u32); 7] = [
        (&[1], 0),
        (&[1, 3], 1),
        (&[1, 3, 1], 1),
        (&[1, 1, 1], 2),
        (&[1, 3, 5, 13], 1),
        (&[1, 1, 5, 5], 4),
        (&[1, 3, 3, 9, 7], 2),
    ];
    if dim >= 8 {
        // beyond the tabulated directions fall back to a shifted radical-inverse sequence
        let prime = nth_prime(dim);
        let rot = rng.gen::<f64>();
        return (0..n).map(|k| clamp_u((radical_inverse(k as u64 + 1, prime) + rot).fract())).collect();
    }
    let mut v = [0u32; 32];
    if dim == 0 {
        for (j, slot) in v.iter_mut().enumerate() {
            *slot = 1u32 << (31 - j);
        }
    } else {
        let (m, a) = DIR[dim - 1];
        let s = m.len();
        for j in 1..=s {
            v[j - 1] = m[j - 1] << (32 - j);
        }
        for j in (s + 1)..=32 {
            let mut val = v[j - s - 1] ^ (v[j - s - 1] >> s);
            for kk in 1..s {
                if (a >> (s - 1 - kk)) & 1 != 0 {
                    val ^= v[j - kk - 1];
                }
            }
            v[j - 1] = val;
        }
    }
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let k = i as u64 + 1;
        let g = k ^ (k >> 1);
        let mut x: u32 = 0;
        for j in 0..32usize {
            if (g >> j) & 1 != 0 {
                x ^= v[j];
            }
        }
        let u = ((x ^ shift) as f64) / 4294967296.0;
        out.push(clamp_u(u));
    }
    out
}

fn binom_mod(j: usize, k: usize, base: u64) -> u64 {
    if k > j {
        return 0;
    }
    let k = k.min(j - k);
    let mut c: u128 = 1;
    for i in 0..k {
        c = c * (j - i) as u128 / (i + 1) as u128;
        c %= base as u128;
    }
    (c % base as u128) as u64
}

/// Faure sequence in the smallest prime base ≥ dimension+1 (Pascal-matrix digit scrambling).
fn faure_uniforms(n: usize, dim: usize, seed: u64) -> Vec<f64> {
    let base = smallest_prime_ge(dim + 1);
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4641_5552_4500_0001);
    let shift = rng.gen::<f64>();
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let mut k = i as u64;
        let mut digits: Vec<u32> = Vec::new();
        loop {
            digits.push((k % base) as u32);
            k /= base;
            if k == 0 || digits.len() >= 24 {
                break;
            }
        }
        let m = digits.len();
        let mut u = 0.0f64;
        let mut f = 1.0f64 / base as f64;
        for kk in 0..m {
            let mut acc: u64 = 0;
            for j in kk..m {
                let b = binom_mod(j, kk, base);
                let cpow = (dim as u64).pow((j - kk) as u32) % base;
                acc = (acc + (b * digits[j] as u64 % base) * cpow) % base;
            }
            u += acc as f64 * f;
            f /= base as f64;
        }
        out.push(clamp_u((u + shift).fract()));
    }
    out
}

fn hammersley_uniforms(n: usize, dim: usize, seed: u64) -> Vec<f64> {
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4841_4D4D_0000_0001);
    let shift = rng.gen::<f64>();
    let base = if dim == 0 { 2 } else { nth_prime(dim) };
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let u = if dim == 0 {
            (i as f64 + 0.5 + shift) / n as f64
        } else {
            (radical_inverse(i as u64 + 1, base) + shift).fract()
        };
        out.push(clamp_u(u));
    }
    out
}

/// Rank-1 Korobov lattice: u_i = frac((i·a + shift)/m), golden-ratio generator per dimension.
fn lattice_uniforms(n: usize, dim: usize, seed: u64) -> Vec<f64> {
    let m = (n.max(2) as u64).next_power_of_two();
    let phi = 1.618_033_988_749_894_9f64;
    let a0 = ((m as f64 / phi).round() as u64).max(1) | 1;
    let mut a = (a0 + 2 * dim as u64) % m;
    if a % 2 == 0 {
        a += 1;
    }
    if a == 0 {
        a = 1;
    }
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4C41_5454_4943_0001);
    let shift = rng.gen_range(0..m);
    (0..n)
        .map(|i| {
            let x = ((i as u64).wrapping_mul(a).wrapping_add(shift)) % m;
            clamp_u(((x as f64) + 0.5) / m as f64)
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Continuous reference stats for density-based engines
// ---------------------------------------------------------------------------

struct DensityRef {
    name: String,
    params: Vec<f64>,
    mean: f64,
    sd: f64,
    median: f64,
}

fn density_ref(src: Source, seed: u64) -> Option<DensityRef> {
    let (d, params) = match src {
        Source::Dist { dist, params } => (dist, params),
        Source::Empirical { .. } => return None,
    };
    if dist::is_discrete(d) {
        return None;
    }
    let mut rng = StdRng::seed_from_u64(seed ^ 0xD1A5_0000_0001_0001);
    let v = sorted_finite(dist::sample(d, params, 2048, &mut rng).ok()?);
    if v.len() < 16 {
        return None;
    }
    let mean = mathx::mean(&v);
    let sd = mathx::std_dev(&v, 1);
    if !(sd > 0.0) || !sd.is_finite() || !mean.is_finite() {
        return None;
    }
    Some(DensityRef { name: d.to_string(), params: params.to_vec(), mean, sd, median: v[v.len() / 2] })
}

/// Find a starting point with finite log-density inside the support.
fn find_start(r: &DensityRef) -> Option<f64> {
    let cands = [r.median, r.median + 0.1 * r.sd, r.median - 0.1 * r.sd, r.mean - 0.5 * r.sd, r.mean + 0.5 * r.sd];
    for c in cands {
        if dist::logpdf(&r.name, &r.params, c).is_finite() {
            return Some(c);
        }
    }
    None
}

// ---------------------------------------------------------------------------
// Chain-based samplers (log-density only)
// ---------------------------------------------------------------------------

fn mcmc_sample(src: Source, n: usize, seed: u64) -> Option<Vec<f64>> {
    let r = density_ref(src, seed)?;
    let (dn, pr) = (r.name.as_str(), r.params.as_slice());
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4D43_4D43_0003);
    let step = 0.55 * r.sd;
    let mut x = find_start(&r)?;
    let mut lp = dist::logpdf(dn, pr, x);
    let burn = 400usize.min(n.max(50));
    let total = burn + n;
    let mut out = Vec::with_capacity(n);
    for t in 0..total {
        let prop = x + step * normal01(&mut rng);
        let lpp = dist::logpdf(dn, pr, prop);
        if lpp.is_finite() {
            let d = lpp - lp;
            if d >= 0.0 || rng.gen::<f64>() < d.exp() {
                x = prop;
                lp = lpp;
            }
        }
        if t >= burn {
            out.push(x);
        }
    }
    if out.len() == n && out.iter().filter(|v| v.is_finite()).count() * 2 >= n {
        Some(out)
    } else {
        None
    }
}

/// Slice sampling (Neal 2003): step-out + shrinkage with a fixed window width.
fn slice_sample(src: Source, n: usize, seed: u64) -> Option<Vec<f64>> {
    let r = density_ref(src, seed ^ 0x534C_0001_0001)?;
    let (dn, pr) = (r.name.as_str(), r.params.as_slice());
    let mut rng = StdRng::seed_from_u64(seed ^ 0x534C_4943_4501_0002);
    let mut x = find_start(&r)?;
    let mut lp = dist::logpdf(dn, pr, x);
    let w = 2.0 * r.sd;
    let burn = 300usize.min(n.max(60));
    let mut out = Vec::with_capacity(n);
    for t in 0..(burn + n) {
        // slice level: log-slice y = lp - Exp(1) = lp + ln(u)
        let y = lp + rng.gen::<f64>().max(1e-300).ln();
        let mut l = x - rng.gen::<f64>() * w;
        let mut rr = l + w;
        let max_steps = 48usize;
        let mut j = (rng.gen::<f64>() * max_steps as f64) as usize;
        let mut k = max_steps - 1 - j;
        while j > 0 && dist::logpdf(dn, pr, l) > y {
            l -= w;
            j -= 1;
        }
        while k > 0 && dist::logpdf(dn, pr, rr) > y {
            rr += w;
            k -= 1;
        }
        let mut accepted = x;
        for _ in 0..200 {
            let xp = l + rng.gen::<f64>() * (rr - l);
            let lpp = dist::logpdf(dn, pr, xp);
            if lpp >= y {
                accepted = xp;
                break;
            }
            if xp < x {
                l = xp;
            } else {
                rr = xp;
            }
        }
        x = accepted;
        let lpn = dist::logpdf(dn, pr, x);
        if lpn.is_finite() {
            lp = lpn;
        }
        if t >= burn {
            out.push(x);
        }
    }
    if out.len() == n && out.iter().all(|v| v.is_finite()) {
        Some(out)
    } else {
        None
    }
}

/// Adaptive Metropolis-Hastings: random-walk proposal with Robbins–Monro scale adaptation.
fn amh_sample(src: Source, n: usize, seed: u64) -> Option<Vec<f64>> {
    let r = density_ref(src, seed ^ 0x414D_4800_0001_0001)?;
    let (dn, pr) = (r.name.as_str(), r.params.as_slice());
    let mut rng = StdRng::seed_from_u64(seed ^ 0x414D_4800_0001_0002);
    let mut x = find_start(&r)?;
    let mut lp = dist::logpdf(dn, pr, x);
    let mut scale = 0.9 * r.sd;
    let burn = 500usize.min(n.max(100)) + 100;
    let mut acc = 0usize;
    let mut block = 0usize;
    let mut out = Vec::with_capacity(n);
    for t in 0..(burn + n) {
        let prop = x + scale * normal01(&mut rng);
        let lpp = dist::logpdf(dn, pr, prop);
        let accept = if lpp.is_finite() {
            let d = lpp - lp;
            d >= 0.0 || rng.gen::<f64>() < d.exp()
        } else {
            false
        };
        if accept {
            x = prop;
            lp = lpp;
            acc += 1;
        }
        block += 1;
        if block >= 50 {
            let rate = acc as f64 / block as f64;
            acc = 0;
            block = 0;
            let gain = if t < burn { 0.6 } else { 0.05 };
            scale *= ((rate - 0.44) * gain).exp();
            scale = scale.clamp(0.05 * r.sd, 8.0 * r.sd);
        }
        if t >= burn {
            out.push(x);
        }
    }
    if out.len() == n && out.iter().all(|v| v.is_finite()) {
        Some(out)
    } else {
        None
    }
}

/// Hamiltonian Monte Carlo in 1D (leapfrog with numeric gradient of −log f).
fn hmc_sample(src: Source, n: usize, seed: u64) -> Option<Vec<f64>> {
    let r = density_ref(src, seed ^ 0x484D_4300_0001_0001)?;
    // Flat densities inside a bounded box have zero gradient → HMC cannot move; use quantile fallback.
    if matches!(r.name.as_str(), "uniform" | "loguniform") {
        return None;
    }
    let (dn, pr) = (r.name.as_str(), r.params.as_slice());
    let mut rng = StdRng::seed_from_u64(seed ^ 0x484D_4300_0001_0002);
    let mut x = find_start(&r)?;
    let mut lpx = dist::logpdf(dn, pr, x);
    let sd = r.sd;
    let eps = 0.09 * sd;
    let leap = 12usize;
    let h = 1e-4 * sd.max(1e-3);
    let grad = |xx: f64| -> f64 {
        let l1 = dist::logpdf(dn, pr, xx + h);
        let l0 = dist::logpdf(dn, pr, xx - h);
        if l1.is_finite() && l0.is_finite() {
            -(l1 - l0) / (2.0 * h)
        } else {
            f64::NAN
        }
    };
    let burn = 140usize;
    let mut out = Vec::with_capacity(n);
    let mut acc = 0usize;
    for t in 0..(burn + n) {
        let mut q = x;
        let p0 = normal01(&mut rng);
        let mut p = p0;
        let mut g = grad(q);
        let mut ok = g.is_finite();
        if ok {
            p -= 0.5 * eps * g;
            for l in 0..leap {
                q += eps * p;
                g = grad(q);
                if !g.is_finite() || !q.is_finite() {
                    ok = false;
                    break;
                }
                if l == leap - 1 {
                    p -= 0.5 * eps * g;
                } else {
                    p -= eps * g;
                }
            }
        }
        if ok {
            let lpq = dist::logpdf(dn, pr, q);
            if lpq.is_finite() {
                let log_a = (lpq - 0.5 * p * p) - (lpx - 0.5 * p0 * p0);
                if log_a >= 0.0 || rng.gen::<f64>().max(1e-300).ln() < log_a {
                    x = q;
                    lpx = lpq;
                    acc += 1;
                }
            }
        }
        if t == 60 && acc < 2 {
            // chain is stuck (discontinuous / peculiar density) → let the caller fall back
            return None;
        }
        if t >= burn {
            out.push(x);
        }
    }
    if out.len() == n && out.iter().all(|v| v.is_finite()) {
        Some(out)
    } else {
        None
    }
}

// ---------------------------------------------------------------------------
// Rejection sampling
// ---------------------------------------------------------------------------

fn rejection_sample(src: Source, n: usize, seed: u64) -> Option<Vec<f64>> {
    let r = density_ref(src, seed ^ 0x5245_4A00_0001_0001)?;
    let (dn, pr) = (r.name.as_str(), r.params.as_slice());
    let mut rng = StdRng::seed_from_u64(seed ^ 0x5245_4A00_0001_0002);
    let psd = 1.2 * r.sd;
    let norm_c = psd * (2.0 * PI).sqrt();
    // Envelope M = sup f(x)/g(x) estimated on a finer reference quantile grid.
    let mut m = 0.0f64;
    let refv = sorted_finite(dist::sample(dn, pr, 2048, &mut rng).ok()?);
    if refv.len() < 16 {
        return None;
    }
    for i in 1..200usize {
        let q = i as f64 / 200.0;
        let x = refv[((refv.len() - 1) as f64 * q) as usize];
        let lp = dist::logpdf(dn, pr, x);
        if !lp.is_finite() {
            continue;
        }
        let z = (x - r.mean) / psd;
        let ratio = (lp + 0.5 * z * z + norm_c.ln()).exp();
        if ratio.is_finite() && ratio > m {
            m = ratio;
        }
    }
    if !(m > 0.0) || !m.is_finite() {
        return None;
    }
    let log_m = (m * 1.12 + 1e-12).ln();
    let mut out = Vec::with_capacity(n);
    let max_tries = (n * 60).clamp(6000, 400_000);
    let mut tries = 0usize;
    while out.len() < n && tries < max_tries {
        tries += 1;
        let z = normal01(&mut rng);
        let x = r.mean + psd * z;
        let lp = dist::logpdf(dn, pr, x);
        if !lp.is_finite() {
            continue;
        }
        let log_ratio = lp + 0.5 * z * z + norm_c.ln() - log_m;
        if log_ratio >= 0.0 || rng.gen::<f64>().max(1e-300).ln() < log_ratio {
            out.push(x);
        }
    }
    let eff = out.len() as f64 / tries.max(1) as f64;
    if out.len() == n && eff > 0.02 {
        Some(out)
    } else {
        None
    }
}

// ---------------------------------------------------------------------------
// Importance sampling family
// ---------------------------------------------------------------------------

fn weighted_resample(xs: &[f64], lws: &[f64], n: usize, rng: &mut StdRng) -> Option<Vec<f64>> {
    if xs.len() < 16 {
        return None;
    }
    let max_lw = lws.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    if !max_lw.is_finite() {
        return None;
    }
    let ws: Vec<f64> = lws.iter().map(|lw| (lw - max_lw).clamp(-700.0, 0.0).exp()).collect();
    let total: f64 = ws.iter().sum();
    if !(total > 0.0) || !total.is_finite() {
        return None;
    }
    let sum2: f64 = ws.iter().map(|w| w * w).sum();
    let ess = total * total / sum2.max(1e-300);
    if ess < 4.0 {
        return None;
    }
    let m = xs.len();
    let mut cum = Vec::with_capacity(m);
    let mut acc = 0.0f64;
    for w in &ws {
        acc += w / total;
        cum.push(acc);
    }
    let mut out = Vec::with_capacity(n);
    let u0 = rng.gen::<f64>() / n as f64;
    let mut j = 0usize;
    for k in 0..n {
        let target = u0 + k as f64 / n as f64;
        while j + 1 < m && cum[j] < target {
            j += 1;
        }
        out.push(xs[j]);
    }
    Some(out)
}

fn importance_sample(src: Source, n: usize, seed: u64) -> Option<Vec<f64>> {
    let r = density_ref(src, seed ^ 0x4953_0000_0001_0001)?;
    let (dn, pr) = (r.name.as_str(), r.params.as_slice());
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4953_4953_0004);
    let psd = 2.2 * r.sd;
    let norm_c = psd * (2.0 * PI).sqrt();
    let m = (n * 2).max(128);
    let mut xs: Vec<f64> = Vec::with_capacity(m);
    let mut lws: Vec<f64> = Vec::with_capacity(m);
    for _ in 0..m {
        let z = normal01(&mut rng);
        let x = r.mean + psd * z;
        let lp = dist::logpdf(dn, pr, x);
        if lp.is_finite() {
            let lq = -0.5 * z * z - norm_c.ln();
            xs.push(x);
            lws.push(lp - lq);
        }
    }
    weighted_resample(&xs, &lws, n, &mut rng)
}

/// Heavy-tailed Student-t (ν = 4) importance sampling.
fn tis_sample(src: Source, n: usize, seed: u64) -> Option<Vec<f64>> {
    let r = density_ref(src, seed ^ 0x5449_5300_0001_0001)?;
    let (dn, pr) = (r.name.as_str(), r.params.as_slice());
    let mut rng = StdRng::seed_from_u64(seed ^ 0x5449_5300_0001_0002);
    let s = 1.6 * r.sd;
    let nu = 4.0f64;
    let t_const = mathx::log_gamma((nu + 1.0) / 2.0) - mathx::log_gamma(nu / 2.0) - 0.5 * (nu * PI).ln() - s.ln();
    let m = (n * 2).max(128);
    let mut xs: Vec<f64> = Vec::with_capacity(m);
    let mut lws: Vec<f64> = Vec::with_capacity(m);
    for _ in 0..m {
        let z = normal01(&mut rng);
        let chi2: f64 = (0..4).map(|_| { let g = normal01(&mut rng); g * g }).sum();
        let t = z / (chi2 / nu).sqrt();
        let x = r.mean + s * t;
        let lp = dist::logpdf(dn, pr, x);
        if lp.is_finite() {
            let lq = t_const - 0.5 * (nu + 1.0) * (1.0 + t * t / nu).ln();
            xs.push(x);
            lws.push(lp - lq);
        }
    }
    weighted_resample(&xs, &lws, n, &mut rng)
}

/// Adaptive two-stage Gaussian-mixture importance sampling (defensive mixture).
fn ais_sample(src: Source, n: usize, seed: u64) -> Option<Vec<f64>> {
    let r = density_ref(src, seed ^ 0x4149_5300_0001_0001)?;
    let (dn, pr) = (r.name.as_str(), r.params.as_slice());
    let mut rng = StdRng::seed_from_u64(seed ^ 0x4149_5300_0001_0002);
    let sd0 = 2.0 * r.sd;
    let c0 = sd0 * (2.0 * PI).sqrt();
    // Stage 1: weighted moments under the defensive Gaussian N(mean, sd0²)
    let m1 = (n * 2).max(256);
    let mut sw = 0.0f64;
    let mut swx = 0.0f64;
    let mut swx2 = 0.0f64;
    for _ in 0..m1 {
        let z = normal01(&mut rng);
        let x = r.mean + sd0 * z;
        let lp = dist::logpdf(dn, pr, x);
        if !lp.is_finite() {
            continue;
        }
        let lq = -0.5 * z * z - c0.ln();
        let w = (lp - lq).exp();
        if w.is_finite() && w >= 0.0 {
            sw += w;
            swx += w * x;
            swx2 += w * x * x;
        }
    }
    if !(sw > 0.0) || !sw.is_finite() {
        return None;
    }
    let mu1 = swx / sw;
    let var1 = (swx2 / sw - mu1 * mu1).max(0.0);
    let sd1 = var1.sqrt().clamp(0.3 * r.sd, 4.0 * r.sd);
    // Stage 2: mixture 0.5·N(mean, sd0²) + 0.5·N(mu1, sd1²)
    let c1 = sd1 * (2.0 * PI).sqrt();
    let m2 = (n * 2).max(128);
    let mut xs: Vec<f64> = Vec::with_capacity(m2);
    let mut lws: Vec<f64> = Vec::with_capacity(m2);
    for _ in 0..m2 {
        let z = normal01(&mut rng);
        let x = if rng.gen::<f64>() < 0.5 { r.mean + sd0 * z } else { mu1 + sd1 * z };
        let lp = dist::logpdf(dn, pr, x);
        if !lp.is_finite() {
            continue;
        }
        let za = (x - r.mean) / sd0;
        let zb = (x - mu1) / sd1;
        let la = -0.5 * za * za - c0.ln();
        let lb = -0.5 * zb * zb - c1.ln();
        let mx = la.max(lb);
        let lq = mx + ((la - mx).exp() + (lb - mx).exp()).ln() - 2.0f64.ln();
        xs.push(x);
        lws.push(lp - lq);
    }
    weighted_resample(&xs, &lws, n, &mut rng)
}

/// Control variates: draw with LHS then shift the whole sample so its mean matches a
/// larger reference sample mean (constant control with known reference expectation).
fn control_sample(src: Source, n: usize, seed: u64) -> AppResult<Vec<f64>> {
    let us = lhs_uniforms(n, seed ^ 0x4356_0000_0001_0001);
    let xs = map_uniforms(src, us, seed)?;
    // Discrete / empirical samples must stay on their support lattice → no shift.
    let continuous_dist = match src {
        Source::Dist { dist, .. } => !dist::is_discrete(dist),
        Source::Empirical { .. } => false,
    };
    if !continuous_dist || xs.is_empty() {
        return Ok(xs);
    }
    let refv = reference(src, seed ^ 0x4356_0000_0001_0002, 4096);
    if refv.is_empty() {
        return Ok(xs);
    }
    let target = mathx::mean(&refv);
    let current = mathx::mean(&xs);
    if !target.is_finite() || !current.is_finite() {
        return Ok(xs);
    }
    let delta = target - current;
    if delta.abs() > 8.0 * mathx::std_dev(&refv, 1).max(1e-12) {
        return Ok(xs);
    }
    Ok(xs.into_iter().map(|v| v + delta).collect())
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

fn mc_direct(src: Source, n: usize, seed: u64) -> AppResult<Vec<f64>> {
    match src {
        Source::Dist { dist: d, params } => {
            let mut rng = StdRng::seed_from_u64(seed);
            dist::sample(d, params, n, &mut rng).map_err(|e| AppError::validation(format!("抽样失败：{}", e)))
        }
        Source::Empirical { obs } => {
            let mut rng = StdRng::seed_from_u64(seed);
            Ok(dist::sample_empirical(obs, n, &mut rng))
        }
    }
}

fn chain_or_fallback(opt: Option<Vec<f64>>, src: Source, n: usize, seed: u64, tag: u64) -> AppResult<Vec<f64>> {
    match opt {
        Some(v) if v.len() == n => Ok(v),
        _ => map_uniforms(src, strat_uniforms(n, seed ^ tag), seed),
    }
}

/// Engine-aware sampling for variable index `dim` (0-based); `seed` should already be the child seed.
pub fn sample_variable(engine: &str, src: Source, n: usize, dim: usize, seed: u64) -> AppResult<Vec<f64>> {
    if n == 0 {
        return Ok(Vec::new());
    }
    let eng = normalize_engine(engine);
    match eng {
        "mc" => mc_direct(src, n, seed),
        "lhs" => map_uniforms(src, lhs_uniforms(n, seed), seed),
        "halton" => map_uniforms(src, halton_uniforms(n, dim, seed), seed),
        "inv" => map_uniforms(src, inv_uniforms(n, seed), seed),
        "strat" => map_uniforms(src, strat_uniforms(n, seed), seed),
        "mlhs" => map_uniforms(src, mlhs_uniforms(n, seed), seed),
        "systematic" => map_uniforms(src, systematic_uniforms(n, seed), seed),
        "sobol" => map_uniforms(src, sobol_uniforms(n, dim, seed), seed),
        "faure" => map_uniforms(src, faure_uniforms(n, dim, seed), seed),
        "hammersley" => map_uniforms(src, hammersley_uniforms(n, dim, seed), seed),
        "lattice" => map_uniforms(src, lattice_uniforms(n, dim, seed), seed),
        "antithetic" => map_uniforms(src, antithetic_uniforms(n, seed), seed),
        "control" => control_sample(src, n, seed),
        "mcmc" => chain_or_fallback(mcmc_sample(src, n, seed), src, n, seed, 0x4D43_4D43),
        "slice" => chain_or_fallback(slice_sample(src, n, seed), src, n, seed, 0x534C_4943),
        "amh" => chain_or_fallback(amh_sample(src, n, seed), src, n, seed, 0x414D_4800),
        "hmc" => chain_or_fallback(hmc_sample(src, n, seed), src, n, seed, 0x484D_4300),
        "rejection" => chain_or_fallback(rejection_sample(src, n, seed), src, n, seed, 0x5245_4A00),
        "is" => chain_or_fallback(importance_sample(src, n, seed), src, n, seed, 0x4953_4953),
        "tis" => chain_or_fallback(tis_sample(src, n, seed), src, n, seed, 0x5449_5300),
        "ais" => chain_or_fallback(ais_sample(src, n, seed), src, n, seed, 0x4149_5300),
        _ => mc_direct(src, n, seed),
    }
}

/// Backwards-compatible entry point (dimension 0).
pub fn sample_with_engine(engine: &str, src: Source, n: usize, seed: u64) -> AppResult<Vec<f64>> {
    sample_variable(engine, src, n, 0, seed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mean(v: &[f64]) -> f64 {
        v.iter().sum::<f64>() / v.len() as f64
    }

    #[test]
    fn all_engines_are_deterministic_and_reasonable() {
        let n = 4000usize;
        assert_eq!(ENGINES.len(), 21);
        for eng in ENGINES {
            let seed = 42u64;
            let a = sample_variable(eng, Source::Dist { dist: "norm", params: &[10.0, 2.0] }, n, 0, seed)
                .unwrap_or_else(|e| panic!("{} failed: {}", eng, e.message));
            let b = sample_variable(eng, Source::Dist { dist: "norm", params: &[10.0, 2.0] }, n, 0, seed).unwrap();
            assert_eq!(a.len(), n, "{}", eng);
            assert_eq!(a, b, "{} not deterministic", eng);
            let m = mean(&a);
            let sd = mathx::std_dev(&a, 1);
            assert!((m - 10.0).abs() < 0.25, "{} mean={}", eng, m);
            assert!((sd - 2.0).abs() < 0.35, "{} sd={}", eng, sd);
        }
    }

    #[test]
    fn lhs_is_stratified_and_quasi_sequences_are_uniform() {
        let n = 2000usize;
        let lhs = sample_variable("lhs", Source::Dist { dist: "uniform", params: &[0.0, 1.0] }, n, 0, 7).unwrap();
        let mut sorted = lhs.clone();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
        for (i, v) in sorted.iter().enumerate() {
            let lo = i as f64 / n as f64;
            let hi = (i + 1) as f64 / n as f64;
            assert!(*v >= lo - 2e-3 && *v <= hi + 2e-3, "stratum {} violated: {}", i, v);
        }
        for eng in ["halton", "sobol", "faure", "hammersley", "lattice", "mlhs", "strat", "systematic", "inv", "antithetic", "control"] {
            let h = sample_variable(eng, Source::Dist { dist: "uniform", params: &[0.0, 1.0] }, n, 1, 7).unwrap();
            let m = mean(&h);
            assert!((m - 0.5).abs() < 0.02, "{} mean {}", eng, m);
            assert!(h.iter().all(|v| *v >= 0.0 && *v <= 1.0), "{} out of range", eng);
        }
        // Sobol / Faure coordinates across dimensions must differ (not identical streams)
        let d0 = sample_variable("sobol", Source::Dist { dist: "uniform", params: &[0.0, 1.0] }, 64, 0, 9).unwrap();
        let d1 = sample_variable("sobol", Source::Dist { dist: "uniform", params: &[0.0, 1.0] }, 64, 1, 9).unwrap();
        assert!(d0.iter().zip(d1.iter()).any(|(a, b)| (a - b).abs() > 1e-6));
        let f0 = sample_variable("faure", Source::Dist { dist: "uniform", params: &[0.0, 1.0] }, 64, 0, 9).unwrap();
        let f2 = sample_variable("faure", Source::Dist { dist: "uniform", params: &[0.0, 1.0] }, 64, 2, 9).unwrap();
        assert!(f0.iter().zip(f2.iter()).any(|(a, b)| (a - b).abs() > 1e-6));
    }

    #[test]
    fn fallbacks_cover_discrete_and_empirical_for_every_engine() {
        for eng in ENGINES {
            let d = sample_variable(eng, Source::Dist { dist: "poisson", params: &[6.0] }, 600, 1, 3).unwrap();
            assert_eq!(d.len(), 600, "{}", eng);
            let m = mean(&d);
            assert!((m - 6.0).abs() < 0.6, "{} poisson mean {}", eng, m);
            let obs = vec![1.0, 2.0, 3.0, 4.0, 5.0];
            let e = sample_variable(eng, Source::Empirical { obs: &obs }, 300, 0, 5).unwrap();
            assert_eq!(e.len(), 300, "{}", eng);
            assert!(e.iter().all(|v| *v >= 1.0 && *v <= 5.0), "{} empirical out of range", eng);
        }
    }

    #[test]
    fn aliases_normalize_to_canonical_engines() {
        assert_eq!(normalize_engine("QMC"), "halton");
        assert_eq!(normalize_engine("inverse"), "inv");
        assert_eq!(normalize_engine("sobol"), "sobol");
        assert_eq!(normalize_engine("Hammer"), "mc");
        assert_eq!(normalize_engine("korobov"), "lattice");
        assert_eq!(normalize_engine("unknown-engine"), "mc");
        for e in ENGINES {
            assert_eq!(normalize_engine(e), e);
        }
    }
}
