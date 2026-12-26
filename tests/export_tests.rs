//! D2 / D3 — export semantics: XLSX document properties + output-sample detail sheets.

use calamine::{open_workbook_auto, Reader};
use serde_json::json;
use shutong_v3::engine;
use shutong_v3::export;
use shutong_v3::model::*;
use shutong_v3::state::{make_meta, AppInner};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

/// Mirror `export::short_version()` (`6.0.0` → `6.0`) without hardcoding a release.
fn short_version() -> String {
    env!("CARGO_PKG_VERSION").split('.').take(2).collect::<Vec<_>>().join(".")
}

fn tmp_dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("shutong_ex_{}_{}", tag, std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn write_csv(dir: &Path) -> PathBuf {
    let p = dir.join("export.csv");
    let mut s = String::from("售价,成本,销量\n");
    for i in 0..500 {
        let price = 100.0 + (i % 50) as f64;
        let cost = 55.0 + (i % 17) as f64 * 0.5;
        let qty = 20.0 + (i % 15) as f64;
        s.push_str(&format!("{:.2},{:.2},{:.0}\n", price, cost, qty));
    }
    std::fs::write(&p, s).unwrap();
    p
}

fn new_inner(dir: &Path) -> AppInner {
    AppInner::new(Settings::default(), Vec::new(), Vec::new(), dir.join("prefs"))
}

/// Run the engine and commit results the same way `cmd::run_simulation` does.
fn run_and_commit(inner: &mut AppInner, run_id: u64) -> ResultsView {
    let plan = inner.build_plan().expect("plan");
    let out = engine::run(&plan, &AtomicBool::new(false), &|_, _| {}).expect("engine");
    let algo = if plan.mode == Mode::Algorithm { plan.algo_name.clone() } else { String::new() };
    let mut meta = make_meta(run_id, plan.mode, algo, plan.n_trials as u64, plan.seed, 12);
    if plan.mode == Mode::Formula {
        meta.formula_expr = plan.formula_expr.clone();
    }
    if plan.mode == Mode::Algorithm {
        meta.algorithm_params = Some(plan.algo_params.clone());
    }
    inner.commit_run(out, meta);
    inner.results_view().unwrap()
}

fn algo_state(tag: &str, n_trials: u64) -> (AppInner, PathBuf, ResultsView) {
    let dir = tmp_dir(tag);
    let csv = write_csv(&dir);
    let mut inner = new_inner(&dir);
    inner.import_path(&csv).unwrap();
    inner.auto_outputs();
    inner.select_algorithm("利润模型", Some(json!({"fixed_cost": 50.0}))).unwrap();
    inner.model.mode = Mode::Algorithm;
    inner.set_params(&json!({"n_trials": n_trials, "seed": 42}));
    let view = run_and_commit(&mut inner, 7);
    (inner, dir, view)
}

fn read_zip_text(path: &Path, entry: &str) -> String {
    let f = std::fs::File::open(path).unwrap();
    let mut zip = zip::ZipArchive::new(f).unwrap();
    let mut file = zip.by_name(entry).unwrap_or_else(|e| panic!("missing {} in xlsx: {}", entry, e));
    let mut s = String::new();
    file.read_to_string(&mut s).unwrap();
    s
}

// ---------------------------------------------------------------------------
// D3: `_samples.csv` / XLSX「抽样明细」 must contain OUTPUT sample columns
// ---------------------------------------------------------------------------

#[test]
fn samples_csv_contains_output_variables_algorithm_mode() {
    let (inner, dir, view) = algo_state("csv_algo", 600);
    let outputs = inner.result.as_ref().unwrap().outputs.clone();
    let out = export::export_results("csv", &dir.to_string_lossy(), "alg", &view, Some(&outputs), None).unwrap();
    assert_eq!(out.files.len(), 2, "summary + samples: {:?}", out.files);
    let samples_path = out.files.iter().find(|f| f.ends_with("_samples.csv")).expect("_samples.csv");
    let text = std::fs::read_to_string(samples_path).unwrap();
    let text = text.trim_start_matches('\u{FEFF}');
    let mut lines = text.lines();
    let header = lines.next().unwrap();
    assert_eq!(header, "利润模型", "output variable column expected, got: {}", header);
    assert_eq!(lines.count(), 600, "sample rows must equal n_trials");

    // fit mode: outputs are the fitted columns themselves
    let dir2 = tmp_dir("csv_fit");
    let csv = write_csv(&dir2);
    let mut inner2 = new_inner(&dir2);
    inner2.import_path(&csv).unwrap();
    inner2.auto_outputs();
    inner2.set_params(&json!({"n_trials": 300, "seed": 1}));
    let view2 = run_and_commit(&mut inner2, 1);
    let outputs2 = inner2.result.as_ref().unwrap().outputs.clone();
    let out2 = export::export_results("csv", &dir2.to_string_lossy(), "fit", &view2, Some(&outputs2), None).unwrap();
    let sp2 = out2.files.iter().find(|f| f.ends_with("_samples.csv")).unwrap();
    let t2 = std::fs::read_to_string(sp2).unwrap();
    let head2 = t2.trim_start_matches('\u{FEFF}').lines().next().unwrap().to_string();
    assert_eq!(head2, "售价,成本,销量");
}

#[test]
fn xlsx_samples_sheet_uses_output_variables() {
    let (inner, dir, view) = algo_state("xlsx_algo", 400);
    let outputs = inner.result.as_ref().unwrap().outputs.clone();
    let sens = inner.result.as_ref().unwrap().sens.clone();
    let out = export::export_results("xlsx", &dir.to_string_lossy(), "algx", &view, Some(&outputs), sens.as_ref()).unwrap();
    let path = PathBuf::from(&out.files[0]);

    let mut wb = open_workbook_auto(&path).unwrap();
    let names = wb.sheet_names().to_vec();
    assert_eq!(names, vec!["统计汇总".to_string(), "抽样明细".to_string(), "算法指标".to_string(), "敏感性分析".to_string()]);

    let range = wb.worksheet_range("抽样明细").unwrap();
    let mut rows = range.rows();
    let head = rows.next().expect("header row");
    let first = match &head[0] {
        calamine::Data::String(s) => s.clone(),
        other => panic!("unexpected header cell: {:?}", other),
    };
    assert_eq!(first, "利润模型");
    assert_eq!(range.rows().count(), 401, "1 header + 400 samples");
    // algorithm-specific indicators sheet is added for algorithm runs
    let am = wb.worksheet_range("算法指标").unwrap();
    let mut am_rows = am.rows();
    let head = am_rows.next().expect("metrics header");
    assert_eq!(matches!(&head[0], calamine::Data::String(s) if s == "指标"), true);
    let labels: Vec<String> = am_rows.filter_map(|r| match &r[0] { calamine::Data::String(s) => Some(s.clone()), _ => None }).collect();
    assert!(labels.iter().any(|s| s.contains("均值")), "metrics: {:?}", labels);
}

// ---------------------------------------------------------------------------
// D2: XLSX document properties (docProps/core.xml)
// ---------------------------------------------------------------------------

#[test]
fn xlsx_doc_properties_follow_run_meta_algorithm() {
    let (inner, dir, view) = algo_state("props_algo", 300);
    let outputs = inner.result.as_ref().unwrap().outputs.clone();
    let out = export::export_results("xlsx", &dir.to_string_lossy(), "数统结果_利润模型_test", &view, Some(&outputs), None).unwrap();
    let core = read_zip_text(Path::new(&out.files[0]), "docProps/core.xml");

    assert!(core.contains("<dc:title>数统结果_利润模型_test</dc:title>"), "core.xml: {}", core);
    assert!(core.contains("<dc:subject>算法：利润模型</dc:subject>"), "subject missing: {}", core);
    assert!(core.contains("算法参数：") && core.contains("fixed_cost"), "description missing params: {}", core);
    assert!(core.contains("mode=algorithm"), "keywords missing mode: {}", core);
    assert!(core.contains("n=300") && core.contains("seed=42"), "keywords missing n/seed: {}", core);
    assert!(core.contains("algorithm=利润模型"), "keywords missing algorithm: {}", core);
    assert!(core.contains(&format!("<dc:creator>数统 V{}</dc:creator>", short_version())), "creator missing: {}", core);
}

#[test]
fn xlsx_doc_properties_follow_run_meta_formula() {
    let dir = tmp_dir("props_formula");
    let csv = write_csv(&dir);
    let mut inner = new_inner(&dir);
    inner.import_path(&csv).unwrap();
    inner.auto_outputs();
    inner.model.mode = Mode::Formula;
    inner.set_formula(Some("a + b * 2".into()), Some(vec!["a = 售价".into(), "b = 成本".into()]));
    assert!(inner.model.formula.check.ok);
    inner.set_params(&json!({"n_trials": 250, "seed": 9}));
    let view = run_and_commit(&mut inner, 3);
    let outputs = inner.result.as_ref().unwrap().outputs.clone();
    let out = export::export_results("xlsx", &dir.to_string_lossy(), "数统结果_公式_test", &view, Some(&outputs), None).unwrap();
    let core = read_zip_text(Path::new(&out.files[0]), "docProps/core.xml");
    assert!(core.contains("<dc:subject>公式：a + b * 2</dc:subject>"), "core: {}", core);
    assert!(core.contains("mode=formula"), "core: {}", core);
    assert!(core.contains("n=250") && core.contains("seed=9"), "core: {}", core);
    assert!(core.contains("<dc:title>数统结果_公式_test</dc:title>"), "core: {}", core);
    assert!(core.contains(&format!("<dc:creator>数统 V{}</dc:creator>", short_version())), "core: {}", core);
    // samples sheet carries the formula output variable
    let mut wb = open_workbook_auto(Path::new(&out.files[0])).unwrap();
    let range = wb.worksheet_range("抽样明细").unwrap();
    let head = range.rows().next().unwrap();
    match &head[0] {
        calamine::Data::String(s) => assert_eq!(s, "公式结果"),
        other => panic!("unexpected: {:?}", other),
    }
}
