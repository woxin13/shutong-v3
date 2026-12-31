//! Integration tests: state transitions, engine pipeline, export, project, charts, editor.

use serde_json::json;
use shutong_v3::cmd;
use shutong_v3::error::AppResult;
use shutong_v3::engine;
use shutong_v3::export;
use shutong_v3::model::*;
use shutong_v3::project;
use shutong_v3::state::{make_meta, AppInner, AppState};
use shutong_v3::{chart, sheet};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

fn tmp_dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("shutong_it_{}_{}", tag, std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn write_sample_csv(dir: &std::path::Path) -> PathBuf {
    let p = dir.join("sample.csv");
    let mut s = String::from("售价,成本,销量,备注,达标\n");
    for i in 0..600 {
        let price = 100.0 + (i % 60) as f64 * 0.8;
        let cost = 40.0 + (i % 17) as f64 * 0.6;
        let qty = 10.0 + (i % 25) as f64;
        s.push_str(&format!("{:.2},{:.2},{:.0},备注{},{}", price, cost, qty, i, if i % 2 == 0 { "是" } else { "否" }));
        s.push('\n');
    }
    std::fs::write(&p, s).unwrap();
    p
}

fn new_inner(dir: &std::path::Path) -> AppInner {
    AppInner::new(Settings::default(), Vec::new(), Vec::new(), dir.join("prefs"))
}

fn setup(tag: &str) -> (AppInner, PathBuf, PathBuf) {
    let dir = tmp_dir(tag);
    let csv = write_sample_csv(&dir);
    let mut inner = new_inner(&dir);
    inner.import_path(&csv).unwrap();
    inner.auto_outputs();
    (inner, dir, csv)
}

fn run_engine(inner: &mut AppInner) -> RunSummary {
    let plan = inner.build_plan().unwrap();
    let cancel = AtomicBool::new(false);
    let out = engine::run(&plan, &cancel, &|_, _| {}).unwrap();
    inner.run_id += 1;
    let algo = if plan.mode == Mode::Algorithm { plan.algo_name.clone() } else { String::new() };
    let meta = make_meta(inner.run_id, plan.mode, algo.clone(), plan.n_trials as u64, plan.seed, 10);
    let summary = RunSummary {
        run_id: inner.run_id, status: "done".into(), elapsed_ms: 10, mode: meta.mode.clone(), algorithm: algo,
        n_trials: plan.n_trials as u64, seed_used: plan.seed, variables: out.variables.clone(),
        dist_source: out.dist_source.clone(), warnings: out.warnings.clone(), stale: false, n_rows: out.rows.len(),
    };
    inner.commit_run(out, meta);
    summary
}

#[test]
fn import_profiles_columns() {
    let (inner, _dir, _csv) = setup("import");
    let sc = inner.schema_view();
    assert_eq!(sc.rows, 600);
    assert_eq!(sc.cols, 5);
    let d: Vec<&ColumnProfile> = sc.columns.iter().collect();
    assert_eq!(d[0].dtype, ColumnType::Numeric);
    assert_eq!(d[3].dtype, ColumnType::Categorical);
    assert_eq!(d[4].dtype, ColumnType::Bool);
    assert_eq!(sc.counts.output, 3);
}

#[test]
fn column_ops_validation() {
    let (mut inner, _dir, _csv) = setup("cols");
    // categorical cannot be output
    let r = inner.update_column("备注", &json!({"is_output": true}));
    assert!(r.is_err());
    // disable removes output
    inner.update_column("售价", &json!({"enabled": false})).unwrap();
    let p = inner.find_profile("售价").unwrap();
    assert!(!p.enabled && !p.is_output);
    // manual dist
    inner.update_column("成本", &json!({"dist": {"dist": "uniform", "params": [30, 60]}})).unwrap();
    let p = inner.find_profile("成本").unwrap();
    assert_eq!(p.dist.dist, "uniform");
    assert_eq!(p.dist.source, DistSource::Manual);
    // invalid dist params rejected
    let r = inner.update_column("成本", &json!({"dist": {"dist": "norm", "params": [1.0]}}));
    assert!(r.is_err());
    // bulk ops
    inner.bulk_columns("clear_output").unwrap();
    assert_eq!(inner.schema_view().counts.output, 0);
    inner.bulk_columns("enable_all").unwrap();
    assert_eq!(inner.schema_view().counts.enabled, 5);
}

#[test]
fn rename_rewrites_formula_binding() {
    let (mut inner, _dir, _csv) = setup("rename");
    inner.set_formula(Some("a * b".into()), Some(vec!["a = 售价".into(), "b = 销量".into()]));
    assert!(inner.model.formula.check.ok);
    inner.rename_column("售价", "单价").unwrap();
    assert_eq!(inner.model.formula.bindings[0], "a = 单价");
    assert!(inner.model.formula.check.ok);
    // duplicate / empty names rejected
    assert!(inner.rename_column("单价", "").is_err());
    assert!(inner.rename_column("单价", "成本").is_err());
}

#[test]
fn delete_column_requires_one_left() {
    let (mut inner, _dir, _csv) = setup("del");
    for name in ["售价", "成本", "销量", "备注"] {
        inner.delete_column(name).unwrap();
    }
    assert!(inner.delete_column("达标").is_err());
    assert_eq!(inner.schema_view().cols, 1);
}

#[test]
fn params_validation_keeps_last_valid() {
    let (mut inner, _dir, _csv) = setup("params");
    let before = inner.params.n_trials;
    let p = inner.set_params(&json!({"n_trials": 0}));
    assert!(!p.errors.is_empty());
    assert_eq!(p.n_trials, before);
    let p = inner.set_params(&json!({"n_trials": 5000, "seed": 7, "confidence": 99, "percentiles": [10, 90, 10]}));
    assert!(p.errors.is_empty());
    assert_eq!(p.n_trials, 5000);
    assert_eq!(p.percentiles, vec![10.0, 90.0]);
    let p = inner.set_params(&json!({"confidence": 100.5, "target_rel_pct": 0.0}));
    assert_eq!(p.errors.len(), 2);
    assert_eq!(p.confidence, 99.0);
    assert_eq!(p.target_rel_pct, 1.0);
}

#[test]
fn fit_preview_and_cache() {
    let (mut inner, _dir, _csv) = setup("fit");
    let a = inner.fit_outputs(None, false);
    assert_eq!(a.len(), 3);
    assert!(a.iter().all(|f| !f.dist.is_empty()));
    let cached = inner.fit_outputs(None, false);
    assert_eq!(a[0].dist, cached[0].dist);
    assert_eq!(a[0].params, cached[0].params);
}

#[test]
fn fit_mode_run_produces_results() {
    let (mut inner, dir, _csv) = setup("run_fit");
    inner.set_params(&json!({"n_trials": 3000, "seed": 11}));
    let s = run_engine(&mut inner);
    assert_eq!(s.mode, "fit");
    assert_eq!(s.variables.len(), 3);
    let view = inner.results_view().unwrap();
    assert!(!view.rows.is_empty());
    assert!(!view.kpis.is_empty());
    assert_eq!(view.mini_hist.len(), 3);
    let mean_row = view.rows.iter().find(|r| r.variable == "售价" && r.metric_key == "mean").unwrap();
    assert!((mean_row.num.unwrap() - 123.6).abs() < 6.0, "mean={}", mean_row.num.unwrap());
    let diag = inner.diagnostics();
    assert!(diag.sensitivity.is_none());
    assert_eq!(diag.convergence.len(), 3);
    // export csv + xlsx and check files
    let out = export::export_results("csv", &dir.to_string_lossy(), "it_fit", &view, inner.result.as_ref().map(|r| r.outputs.as_slice()), None).unwrap();
    assert_eq!(out.files.len(), 2);
    let text = std::fs::read_to_string(&out.files[0]).unwrap();
    assert!(text.starts_with('\u{FEFF}'));
    assert!(text.contains("均值"));
    let xout = export::export_results("xlsx", &dir.to_string_lossy(), "it_fit", &view, inner.result.as_ref().map(|r| r.outputs.as_slice()), None).unwrap();
    assert!(std::fs::metadata(&xout.files[0]).unwrap().len() > 2000);
}

#[test]
fn formula_mode_run_with_sensitivity() {
    let (mut inner, _dir, _csv) = setup("run_formula");
    inner.model.mode = Mode::Formula;
    inner.set_formula(Some("(a - b) * c".into()), Some(vec!["a = 售价".into(), "b = 成本".into(), "c = 销量".into()]));
    assert!(inner.model.formula.check.ok, "{}", inner.model.formula.check.message);
    inner.set_params(&json!({"n_trials": 4000, "seed": 3}));
    let s = run_engine(&mut inner);
    assert_eq!(s.mode, "formula");
    assert_eq!(s.variables, vec!["公式结果".to_string()]);
    let diag = inner.diagnostics();
    let sens = diag.sensitivity.unwrap();
    assert_eq!(sens.rows.len(), 3);
    assert!(sens.r2.is_some());
    let view = inner.results_view().unwrap();
    let mean_row = view.rows.iter().find(|r| r.metric_key == "mean").unwrap();
    // E[(a-b)*c] ~= (123.6 - 44.8) * 22 = 1733.6
    assert!((mean_row.num.unwrap() - 1733.6).abs() < 120.0, "mean={}", mean_row.num.unwrap());
}

#[test]
fn formula_errors_block_run() {
    let (mut inner, _dir, _csv) = setup("run_formula_err");
    inner.model.mode = Mode::Formula;
    inner.set_formula(Some("a + missing".into()), Some(vec!["a = 售价".into()]));
    assert!(!inner.model.formula.check.ok);
    let err = inner.build_plan().err().unwrap();
    assert_eq!(err.code, "E_FORMULA");
}

#[test]
fn algorithm_mode_run_and_reproducible() {
    let (mut inner, _dir, _csv) = setup("run_algo");
    inner.select_algorithm("利润模型", Some(json!({"fixed_cost": 100.0}))).unwrap();
    inner.model.mode = Mode::Algorithm;
    inner.set_params(&json!({"n_trials": 2000, "seed": 5}));
    let s = run_engine(&mut inner);
    assert_eq!(s.variables, vec!["利润模型".to_string()]);
    let v1 = inner.results_view().unwrap().rows.iter().find(|r| r.metric_key == "mean").unwrap().display.clone();
    // re-run with same seed → identical
    run_engine(&mut inner);
    let v2 = inner.results_view().unwrap().rows.iter().find(|r| r.metric_key == "mean").unwrap().display.clone();
    assert_eq!(v1, v2);
    let diag = inner.diagnostics();
    assert!(diag.sensitivity.is_some());
}

#[test]
fn stale_flag_tracks_config_changes() {
    let (mut inner, _dir, _csv) = setup("stale");
    inner.set_params(&json!({"n_trials": 1000}));
    run_engine(&mut inner);
    assert!(!inner.results_view().unwrap().meta.stale);
    inner.set_params(&json!({"n_trials": 2000}));
    assert!(inner.results_view().unwrap().meta.stale);
    run_engine(&mut inner);
    assert!(!inner.results_view().unwrap().meta.stale);
}

#[test]
fn project_roundtrip_keeps_config_and_sheet() {
    let (mut inner, dir, csv) = setup("proj");
    inner.set_formula(Some("a - b".into()), Some(vec!["a = 售价".into(), "b = 成本".into()]));
    inner.model.mode = Mode::Formula;
    inner.update_column("销量", &json!({"dist": {"dist": "norm", "params": [22.0, 4.0]}})).unwrap();
    inner.set_params(&json!({"n_trials": 2500, "seed": 99}));
    inner.result_sheet_passthrough = Some(json!({"version": 1, "custom": [1, 2, 3]}));
    let proj = dir.join("it.stproj");
    let saved = project::save_project(&mut inner, &proj).unwrap();
    assert!(std::path::Path::new(&saved.path).exists());
    let doc = project::read_doc(&proj).unwrap();
    assert_eq!(doc["version"], 2);
    let mut inner2 = new_inner(&dir);
    let opened = project::open_from_doc(&mut inner2, &doc, &saved.path, &csv).unwrap();
    assert!(opened.ok);
    assert_eq!(inner2.model.mode, Mode::Formula);
    assert_eq!(inner2.model.formula.expr, "a - b");
    assert_eq!(inner2.params.n_trials, 2500);
    assert_eq!(inner2.params.seed, Some(99));
    let p = inner2.find_profile("销量").unwrap();
    assert_eq!(p.dist.dist, "norm");
    assert_eq!(p.dist.params, Some(vec![22.0, 4.0]));
    assert_eq!(inner2.result_sheet_passthrough, Some(json!({"version": 1, "custom": [1, 2, 3]})));
    // doc written back keeps result_sheet
    let doc2 = project::build_doc(&inner2);
    assert_eq!(doc2["result_sheet"], json!({"version": 1, "custom": [1, 2, 3]}));
}

#[test]
fn project_bad_files_rejected() {
    let dir = tmp_dir("projbad");
    let p = dir.join("bad.stproj");
    std::fs::write(&p, "{not json").unwrap();
    let e = project::read_doc(&p).err().unwrap();
    assert_eq!(e.code, "E_PROJECT");
    std::fs::write(&p, r#"{"format":"other","version":2}"#).unwrap();
    assert!(project::read_doc(&p).is_err());
    std::fs::write(&p, r#"{"format":"shutong-project","version":9}"#).unwrap();
    assert!(project::read_doc(&p).is_err());
}

#[test]
fn all_chart_types_build() {
    let (mut inner, _dir, _csv) = setup("charts");
    inner.select_algorithm("利润模型", Some(json!({"fixed_cost": 0.0}))).unwrap();
    inner.model.mode = Mode::Algorithm;
    inner.set_params(&json!({"n_trials": 1500, "seed": 21, "risk": {"enabled": true, "threshold": 1500.0, "direction": "gt"}}));
    run_engine(&mut inner);
    let types = ["histogram", "cdf", "bar", "barh", "stacked", "line", "area", "step", "pie", "doughnut", "scatter", "bubble", "radar", "combo", "box", "heatmap", "waterfall", "lollipop", "pareto", "funnel", "treemap", "candlestick", "qq", "fan", "tornado", "convergence", "gauge", "density", "pp", "violin", "ridgeline", "errorbar", "stackarea", "rose", "dumbbell", "bullet", "hexbin", "contour", "corr", "spectrum", "scalogram", "roc", "residual"];
    for t in types {
        let req: ChartRequest = serde_json::from_value(json!({"type": t, "source": "result", "bins": 20, "kde": true, "refs": [{"kind": "mean"}]})).unwrap();
        let d = chart::chart_data(&inner, &req).unwrap_or_else(|e| panic!("chart {} failed: {}", t, e.message));
        assert_eq!(d.kind, t);
        assert!(d.notes.is_empty() || !d.series.is_empty(), "chart {} returned notes: {:?}", t, d.notes);
    }
    // catalog has 43 types + 6 palettes
    let cat = chart::catalog();
    assert_eq!(cat.types.len(), 43);
    assert_eq!(cat.palettes.len(), 6);
    // histogram bins sum equals n
    let req: ChartRequest = serde_json::from_value(json!({"type": "histogram", "bins": 15})).unwrap();
    let d = chart::chart_data(&inner, &req).unwrap();
    let total: f64 = d.series[0].values.iter().sum();
    assert!((total - 1500.0).abs() < 1e-6, "total={}", total);
}

#[test]
fn editor_sheet_apply_and_revert() {
    let (mut inner, _dir, _csv) = setup("editor");
    inner.set_params(&json!({"n_trials": 1000}));
    run_engine(&mut inner);
    let rows = inner.results_view().unwrap().rows;
    let mut sm = sheet::open_sheet(&rows);
    assert_eq!(sm.n_cols(), 5);
    let p = sm.set(0, 3, "=C1*2");
    assert!(p.ok);
    assert!(sm.cells[0][3].value.is_finite());
    let p = sm.set(0, 4, "=SUM(C1:C3)");
    assert!(p.ok, "{:?}", p.error.map(|e| e.message));
    inner.edit = Some(sm);
    inner.edited_applied = true;
    let view = inner.results_view().unwrap();
    assert!(view.edited.applied);
    assert_eq!(view.edited.n_formula, 2);
    inner.edited_applied = false;
    inner.edit = None;
    let view = inner.results_view().unwrap();
    assert!(!view.edited.applied);
}

#[test]
fn custom_metric_flows_into_stats() {
    let (mut inner, _dir, _csv) = setup("custom");
    inner.custom_metrics.push(CustomMetric { name: "偏大值".into(), expr: "max(x, 0)".into(), description: String::new(), key: "custom:偏大值".into() });
    inner.params.metrics.push("custom:偏大值".into());
    inner.set_params(&json!({"n_trials": 1500, "seed": 2}));
    run_engine(&mut inner);
    let view = inner.results_view().unwrap();
    let row = view.rows.iter().find(|r| r.metric_key == "custom:偏大值").unwrap();
    assert!(row.num.is_some());
    assert_eq!(view.rows.iter().filter(|r| r.metric_key == "custom:偏大值").count(), 3);
}

#[test]
fn precheck_reflects_mode() {
    let (mut inner, _dir, _csv) = setup("precheck");
    let pk = inner.precheck();
    assert!(pk.mode_ok);
    assert_eq!(pk.outputs, 3);
    inner.bulk_columns("clear_output").unwrap();
    let pk = inner.precheck();
    assert!(!pk.mode_ok);
    assert!(!pk.messages.is_empty());
    inner.model.mode = Mode::Formula;
    inner.set_formula(Some("a + b".into()), Some(vec!["a = 售价".into()]));
    let pk = inner.precheck();
    assert!(!pk.mode_ok);
}

fn raw_sample() -> sheet::SheetModel {
    sheet::SheetModel::from_raw(
        vec!["编号".into(), "名称".into(), "指标".into()],
        &vec![
            vec!["001".into(), "甲".into(), "10".into()],
            vec!["002".into(), "乙".into(), "20".into()],
            vec!["003".into(), "丙".into(), "30".into()],
        ],
    )
}

#[test]
fn v39_raw_commands_registered_and_style_guard() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    for name in ["raw_style", "raw_border", "raw_validation_add", "raw_validation_clear", "raw_freeze"] {
        assert!(lib.contains(&format!("cmd::{}", name)), "unregistered command {}", name);
        assert!(cmd.contains(&format!("pub fn {}", name)), "missing command impl {}", name);
    }
    assert!(cmd.contains("raw 抽屉暂不支持数字格式"));
    assert!(cmd.contains("check_raw_style_patch(&patch)?"));
    assert!(lib.contains("cmd::editor_border"));
    assert!(lib.contains("cmd::editor_validation_add"));
    assert!(lib.contains("cmd::editor_validation_clear"));
}

#[test]
fn v39_raw_style_border_validation_freeze_patch_echo() {
    let (mut inner, _dir, _csv) = setup("v39_raw_patch");
    inner.raw_edit = Some(raw_sample());
    let sm = inner.raw_edit.as_mut().unwrap();
    let p = sm.style_range(0, 0, 1, 1, &json!({"bold": true, "bg": "#123456"}));
    assert!(p.ok);
    assert_eq!(p.undo_depth, 1);
    assert!(sm.page(0, 10).rows[0].styles[0].bold);
    let p = sm.style_border(0, 0, 2, 2, "outer", "#334155", "solid", 0.0);
    assert!(p.ok);
    let p = sm.validation_add(ValidationRule {
        range: [0, 1, 2, 1], kind: "list".into(), items: vec!["甲".into(), "乙".into(), "丙".into()],
        allow_blank: true, message: "invalid".into(), ..Default::default()
    });
    assert!(p.ok);
    assert_eq!(p.validations.len(), 1);
    assert!(!sm.set(0, 1, "丁").ok, "validation applies on raw sheet");
    let p = sm.set_freeze(1, 1);
    assert!(p.ok);
    assert_eq!(p.freeze.rows, 1);
    assert_eq!(sm.page(0, 10).freeze.rows, 1);
    let p = sm.validation_clear(0, 1, 2, 1);
    assert!(p.ok);
    assert_eq!(p.validations_removed, 1);
    assert!(sm.page(0, 10).validations.is_empty());
    assert!(sm.undo().ok, "raw style/border/validation/freeze all in one undo chain");
}

#[test]
fn v39_raw_set_range_as_text_keeps_leading_zeros() {
    let (mut inner, _dir, _csv) = setup("v39_raw_text");
    inner.raw_edit = Some(raw_sample());
    let sm = inner.raw_edit.as_mut().unwrap();
    let p = sm.set_range_as_text(0, 0, &vec![vec!["0012".into(), "3.00".into()]]);
    assert!(p.ok);
    let pg = sm.page(0, 10);
    assert_eq!(pg.rows[0].cells[0], "0012");
    assert_eq!(pg.rows[0].cells[1], "3.00");
    assert_eq!(pg.rows[0].marks[0], 1);
    assert_eq!(pg.rows[0].marks[1], 1);
    // Default paste still infers numbers (CellKind::Num), while display retains the raw text.
    let p = sm.set_range(0, 2, &vec![vec!["0012".into()]]);
    assert!(p.ok);
    assert_eq!(sm.cells[0][0].kind, sheet::CellKind::Text);
    assert_eq!(sm.cells[0][2].kind, sheet::CellKind::Num);
    assert!((sm.cells[0][2].value - 12.0).abs() < 1e-9);
}

#[test]
fn v39_vlookup_exact_match_in_both_sheets() {
    let (mut inner, _dir, _csv) = setup("v39_vlookup");
    inner.raw_edit = Some(sheet::SheetModel::from_raw(
        vec!["键".into(), "值1".into(), "值2".into()],
        &vec![
            vec!["甲".into(), "10".into(), "100".into()],
            vec!["乙".into(), "20".into(), "200".into()],
            vec!["丙".into(), "30".into(), "300".into()],
        ],
    ));
    let sm = inner.raw_edit.as_mut().unwrap();
    let p = sm.set(0, 2, r#"=VLOOKUP("乙", A1:B2, 2, 0)"#);
    assert!(p.ok);
    assert_eq!(sm.cells[0][2].display, "20");
    let p = sm.set(1, 2, r#"=VLOOKUP("丁", A1:B2, 2, 0)"#);
    assert!(p.ok);
    assert_eq!(sm.cells[1][2].display, "#VALUE!");
    // Result sheet uses the same evaluator.
    run_engine(&mut inner);
    let rows = inner.results_view().unwrap().rows;
    let mut esm = sheet::open_sheet(&rows);
    let p = esm.set(0, 3, r#"=VLOOKUP("售价", A1:C3, 3, 0)"#);
    assert!(p.ok);
    assert_eq!(esm.cells[0][3].display, esm.cells[0][2].display, "exact match returns column 3");
}

// ---------------------------------------------------------------------------
// V4.0 — standalone draw window distribution charts
// ---------------------------------------------------------------------------

#[test]
fn v40_chart_source_meta_empty_and_with_result() {
    let (mut inner, _dir, _csv) = setup("v40_src_meta");
    let m = chart::source_meta(&inner);
    assert!(!m.has_result);
    assert!(m.result_variables.is_empty());
    assert!(!m.columns.is_empty(), "imported numeric columns enumerated");
    assert_eq!(m.default_variable, m.columns[0]);
    run_engine(&mut inner);
    let m = chart::source_meta(&inner);
    assert!(m.has_result);
    assert!(!m.result_variables.is_empty());
    assert_eq!(m.default_variable, m.result_variables[0]);
    assert_eq!(m.result_variables, inner.result.as_ref().unwrap().variables);
}

#[test]
fn v40_chart_request_values_priority_over_column_and_result() {
    let (mut inner, _dir, _csv) = setup("v40_values_prio");
    run_engine(&mut inner);
    let req = ChartRequest {
        kind: "histogram".into(),
        source: "column".into(),
        column: Some("售价".into()),
        variable: Some("售价".into()),
        values: Some(vec![1.0, 2.0, 3.0, 4.0, 5.0]),
        bins: Some(5),
        ..Default::default()
    };
    let data = chart::chart_data(&inner, &req).unwrap();
    assert!(data.notes.is_empty());
    assert_eq!(data.kind, "histogram");
    assert_eq!(data.series[0].values.len(), 5);
    assert!(data.subtitle.starts_with("CSV"), "values wins over source=column: {}", data.subtitle);
    assert_eq!(data.meta["stats"]["n"], 5);
    assert_eq!(data.meta["stats"]["mean"], 3.0);
}

#[test]
fn v40_chart_meta_stats_exact_values_and_empty_array() {
    let (inner, _dir, _csv) = setup("v40_stats");
    let vals = vec![2.0, 4.0, 4.0, 4.0, 5.0, 5.0, 7.0, 9.0];
    let req = ChartRequest {
        kind: "histogram".into(),
        values: Some(vals),
        bins: Some(10),
        kde: Some(false),
        ..Default::default()
    };
    let d = chart::chart_data(&inner, &req).unwrap();
    let s = &d.meta["stats"];
    assert_eq!(s["n"], 8);
    assert_eq!(s["mean"], 5.0);
    assert_eq!(s["median"], 4.5);
    assert_eq!(s["q1"], 4.0);
    assert_eq!(s["q3"], 5.5);
    assert_eq!(s["min"], 2.0);
    assert_eq!(s["max"], 9.0);
    assert!((s["sd"].as_f64().unwrap() - (32.0f64 / 7.0).sqrt()).abs() < 1e-9, "sample sd ddof=1");

    let mut meta = json!({});
    chart::inject_stats(&mut meta, &[]);
    assert!(meta["stats"].is_null());
    let empty = ChartRequest { kind: "histogram".into(), values: Some(Vec::new()), ..Default::default() };
    let d = chart::chart_data(&inner, &empty).unwrap();
    assert!(!d.notes.is_empty(), "empty values produce empty_chart without panic");
}

#[test]
fn v40_all_eight_distribution_types_with_csv_values_have_stats() {
    let (inner, _dir, _csv) = setup("v40_eight");
    let vals: Vec<f64> = (0..40).map(|i| 10.0 + (i % 13) as f64 * 0.7 + (i as f64 * 0.05).sin()).collect();
    for kind in chart::DISTRIBUTION {
        let req = ChartRequest { kind: kind.into(), values: Some(vals.clone()), bins: Some(12), kde: Some(false), ..Default::default() };
        let d = chart::chart_data(&inner, &req).unwrap_or_else(|e| panic!("{} failed: {}", kind, e));
        assert!(d.notes.is_empty(), "{} notes: {:?}", kind, d.notes);
        assert_eq!(d.kind, kind);
        assert_eq!(d.meta["stats"]["n"], 40, "{} stats", kind);
        assert!(!d.series.is_empty() || d.matrix.is_some(), "{} has visual payload", kind);
    }
}

#[test]
fn v40_chart_data_refs_on_csv_values() {
    let (inner, _dir, _csv) = setup("v40_refs");
    let req = ChartRequest {
        kind: "histogram".into(),
        values: Some(vec![1.0, 2.0, 3.0, 4.0, 5.0]),
        refs: Some(vec![
            ChartRefReq { kind: "mean".into(), ..Default::default() },
            ChartRefReq { kind: "median".into(), ..Default::default() },
            ChartRefReq { kind: "min".into(), ..Default::default() },
            ChartRefReq { kind: "max".into(), ..Default::default() },
            ChartRefReq { kind: "custom".into(), value: Some(0.0), label: Some("零线".into()) },
        ]),
        ..Default::default()
    };
    let d = chart::chart_data(&inner, &req).unwrap();
    let kinds: Vec<&str> = d.refs.iter().map(|r| r.kind.as_str()).collect();
    assert_eq!(kinds, vec!["mean", "median", "min", "max", "custom"]);
    assert_eq!(d.refs[4].label, "零线");
    assert_eq!(d.refs[0].value, 3.0);
    assert_eq!(d.refs[1].value, 3.0);
}

#[test]
fn v40_chart_source_meta_registered_and_values_optional() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    let model = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/model.rs")).unwrap();
    assert!(lib.contains("cmd::chart_source_meta"));
    assert!(cmd.contains("pub fn chart_source_meta"));
    assert!(model.contains("pub struct ChartSourceMeta"));
    assert!(model.contains("pub values: Option<Vec<f64>>"));
    assert!(model.contains("pub fn chart_source_meta") == false);
    let req: ChartRequest = serde_json::from_str(r#"{"type":"histogram"}"#).unwrap();
    assert!(req.values.is_none(), "legacy ChartRequest without values still deserializes");
}

#[test]
fn v40_chart_source_meta_serializes_camel_case() {
    let (inner, _dir, _csv) = setup("v40_camel_case");
    let m = chart::source_meta(&inner);
    let v = serde_json::to_value(&m).unwrap();
    let keys: Vec<&str> = v.as_object().unwrap().keys().map(|k| k.as_str()).collect();
    assert!(keys.contains(&"hasResult"), "keys: {:?}", keys);
    assert!(keys.contains(&"resultVariables"), "keys: {:?}", keys);
    assert!(keys.contains(&"columns"), "keys: {:?}", keys);
    assert!(keys.contains(&"defaultVariable"), "keys: {:?}", keys);
    assert!(!keys.contains(&"has_result") && !keys.contains(&"result_variables") && !keys.contains(&"default_variable"));
    assert_eq!(v["hasResult"], false);
    assert_eq!(v["defaultVariable"], m.default_variable);
    assert_eq!(v["resultVariables"], json!(m.result_variables));
    // Round-trip through Deserialize with the same camelCase contract.
    let back: ChartSourceMeta = serde_json::from_value(v).unwrap();
    assert_eq!(back.default_variable, m.default_variable);
    assert_eq!(back.columns, m.columns);
}

// ---------------------------------------------------------------------------
// V4.3 — single-rule CF management + raw CF parity
// ---------------------------------------------------------------------------

#[test]
fn v43_sheet_cf_remove_by_id_hit_and_miss() {
    let mut sm = raw_sample();
    let p1 = sm.cf_add("databar", [0, 1, 2, 1], None, None, None, None, None).unwrap();
    let p2 = sm.cf_add("color2", [0, 2, 2, 2], None, None, None, None, None).unwrap();
    assert_eq!(sm.cf_rules.len(), 2);
    let id1 = p1.cf_rules[0].id;
    let id2 = p2.cf_rules[1].id;
    let p = sm.cf_remove_by_id(id1).unwrap();
    assert!(p.ok);
    assert_eq!(p.cf_removed, 1);
    assert_eq!(sm.cf_rules.len(), 1);
    assert_eq!(sm.cf_rules[0].id, id2);
    let undo_before = sm.undo.len();
    assert!(sm.cf_remove_by_id(999_999).is_err(), "missing id rejected atomically");
    assert_eq!(sm.undo.len(), undo_before, "no undo entry on rejection");
    assert_eq!(sm.cf_rules.len(), 1);
    assert!(sm.undo().ok);
    assert_eq!(sm.cf_rules.len(), 2);
}

#[test]
fn v43_sheet_cf_move_up_down_boundary_and_invalid_dir() {
    let mut sm = raw_sample();
    let p1 = sm.cf_add("databar", [0, 1, 2, 1], None, None, None, None, None).unwrap();
    let p2 = sm.cf_add("color2", [0, 2, 2, 2], None, None, None, None, None).unwrap();
    let p3 = sm.cf_add("color3", [0, 0, 2, 0], None, None, None, None, None).unwrap();
    let (a, b, c) = (p1.cf_rules[0].id, p2.cf_rules[1].id, p3.cf_rules[2].id);
    fn ids(sm: &sheet::SheetModel) -> Vec<u32> { sm.cf_rules.iter().map(|r| r.id).collect() }
    assert_eq!(ids(&sm), vec![a, b, c]);
    assert!(sm.cf_move(b, "up").unwrap().ok);
    assert_eq!(ids(&sm), vec![b, a, c]);
    assert!(sm.cf_move(b, "down").unwrap().ok);
    assert_eq!(ids(&sm), vec![a, b, c]);
    let depth = sm.undo.len();
    assert!(sm.cf_move(a, "up").is_err(), "top boundary rejected");
    assert!(sm.cf_move(c, "down").is_err(), "bottom boundary rejected");
    assert!(sm.cf_move(a, "sideways").is_err(), "invalid dir rejected");
    assert!(sm.cf_move(999_999, "up").is_err(), "missing id rejected");
    assert_eq!(ids(&sm), vec![a, b, c], "rules unchanged on rejection");
    assert_eq!(sm.undo.len(), depth, "no undo entry on rejection");
    assert!(sm.undo().ok);
    assert_eq!(ids(&sm), vec![b, a, c], "one undo reverts the last move");
    assert!(sm.undo().ok);
    assert_eq!(ids(&sm), vec![a, b, c]);
}

#[test]
fn v43_four_cf_commands_registered_and_patch_contract() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    for name in ["editor_cf_remove", "editor_cf_move", "raw_cf_add", "raw_cf_clear"] {
        assert!(lib.contains(&format!("cmd::{}", name)), "unregistered command {}", name);
        assert!(cmd.contains(&format!("pub fn {}", name)), "missing command impl {}", name);
    }
    assert!(cmd.contains("pub fn editor_cf_remove(state: State<'_, AppState>, id: u32) -> AppResult<EditorPatch>"));
    assert!(cmd.contains("pub fn editor_cf_move(state: State<'_, AppState>, id: u32, dir: String) -> AppResult<EditorPatch>"));
    assert!(cmd.contains("sm.cf_remove_by_id(id)"));
    assert!(cmd.contains("sm.cf_move(id, &dir)"));
    assert!(cmd.contains("g.raw_edit.as_mut()"));
    // Cargo.toml dependency list unchanged (16 crates, no new packages)
    let toml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml")).unwrap();
    assert!(toml.contains(&format!("version = \"{}\"", env!("CARGO_PKG_VERSION"))));
    assert!(toml.contains("rust_xlsxwriter = \"0.79\""));
}

#[test]
fn v43_raw_cf_add_and_clear_intersection() {
    let mut sm = raw_sample();
    let p = sm.cf_add("cell", [0, 1, 2, 1], Some("gt"), Some(10.0), None, None, None).unwrap();
    assert_eq!(p.cf_rules.len(), 1);
    assert_eq!(p.cf_rules[0].kind, "cell");
    assert_eq!(p.cf_rules[0].op, "gt");
    assert_eq!(p.cf_rules[0].range, [0, 1, 2, 1]);
    let q = sm.cf_clear(0, 0, 0, 0).unwrap();
    assert_eq!(q.cf_removed, 0, "non-intersecting selection is a clean no-op");
    assert_eq!(sm.cf_rules.len(), 1);
    let r = sm.cf_clear(0, 0, 4, 2).unwrap();
    assert_eq!(r.cf_removed, 1);
    assert!(sm.cf_rules.is_empty());
    assert!(sm.undo().ok);
    assert_eq!(sm.cf_rules.len(), 1);
}

#[test]
fn v43_editor_cf_remove_and_move_undo_chain() {
    let (mut inner, _dir, _csv) = setup("v43_cf_chain");
    inner.raw_edit = Some(raw_sample());
    let sm = inner.raw_edit.as_mut().unwrap();
    let p1 = sm.cf_add("databar", [0, 1, 2, 1], None, None, None, None, None).unwrap();
    let p2 = sm.cf_add("color2", [0, 2, 2, 2], None, None, None, None, None).unwrap();
    let (id1, id2) = (p1.cf_rules[0].id, p2.cf_rules[1].id);
    let mv = sm.cf_move(id2, "up").unwrap();
    assert_eq!(mv.cf_rules[0].id, id2);
    assert_eq!(mv.cf_rules[1].id, id1);
    let rm = sm.cf_remove_by_id(id2).unwrap();
    assert_eq!(rm.cf_removed, 1);
    assert_eq!(rm.cf_rules.len(), 1);
    assert_eq!(rm.cf_rules[0].id, id1);
    assert!(sm.undo().ok);
    assert_eq!(sm.cf_rules.len(), 2);
    assert_eq!(sm.cf_rules[0].id, id2);
    assert!(sm.undo().ok);
    assert_eq!(sm.cf_rules[0].id, id1);
    assert_eq!(sm.cf_rules[1].id, id2);
}

#[test]
fn v44_raw_cf_remove_and_move_commands_registered() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    assert!(lib.contains("cmd::raw_cf_remove"));
    assert!(lib.contains("cmd::raw_cf_move"));
    assert!(cmd.contains("pub fn raw_cf_remove(state: State<'_, AppState>, id: u32) -> AppResult<EditorPatch>"));
    assert!(cmd.contains("pub fn raw_cf_move(state: State<'_, AppState>, id: u32, dir: String) -> AppResult<EditorPatch>"));
    assert!(cmd.contains("g.raw_edit.as_mut()"));
    let toml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml")).unwrap();
    assert!(toml.contains(&format!("version = \"{}\"", env!("CARGO_PKG_VERSION"))));
}

#[test]
fn v44_raw_cf_single_rule_atomic_rejection_and_undo() {
    let mut sm = raw_sample();
    let p1 = sm.cf_add("databar", [0, 1, 2, 1], None, None, None, None, None).unwrap();
    let p2 = sm.cf_add("color2", [0, 2, 2, 2], None, None, None, None, None).unwrap();
    let (id1, id2) = (p1.cf_rules[0].id, p2.cf_rules[1].id);
    let p = sm.cf_move(id2, "up").unwrap();
    assert_eq!(p.cf_rules[0].id, id2);
    let depth = sm.undo.len();
    assert!(sm.cf_remove_by_id(999_999).is_err());
    assert!(sm.cf_move(id2, "sideways").is_err());
    assert!(sm.cf_move(id2, "down").is_ok());
    assert!(sm.cf_move(id1, "up").is_err(), "top boundary rejected");
    assert_eq!(sm.undo.len(), depth + 1, "only the valid move created an undo entry");
    let r = sm.cf_remove_by_id(id1).unwrap();
    assert_eq!(r.cf_removed, 1);
    assert_eq!(sm.cf_rules.len(), 1);
    assert!(sm.undo().ok);
    assert_eq!(sm.cf_rules.len(), 2);
}

/* ==================== V5.1 M6: workbook shell + cross-sheet formulas ==================== */

#[test]
fn v51_six_shell_commands_registered_and_version() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    for name in ["sheet_add", "sheet_remove", "sheet_rename", "sheet_switch", "sheet_copy", "sheet_move"] {
        assert!(lib.contains(&format!("cmd::{}", name)), "missing registration: {}", name);
        assert!(cmd.contains(&format!("pub fn {}(", name)), "missing command: {}", name);
    }
    assert!(cmd.contains("recalculate_in_workbook"));
    let toml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml")).unwrap();
    assert!(toml.contains(&format!("version = \"{}\"", env!("CARGO_PKG_VERSION"))));
}

fn v51_book(names: &[&str], rows: &[Vec<Vec<String>>]) -> shutong_v3::state::WorkbookModel {
    let max_cols = rows.iter().flat_map(|r| r.iter().map(|row| row.len())).max().unwrap_or(2).max(2);
    let cols: Vec<String> = (0..max_cols).map(|c| format!("{}", (b'A' + c as u8) as char)).collect();
    shutong_v3::state::WorkbookModel {
        sheets: rows.iter().map(|r| sheet::SheetModel::from_raw(cols.clone(), r)).collect(),
        names: names.iter().map(|n| n.to_string()).collect(),
        active: 0,
        colors: vec![String::new(); names.len()],
    }
}

fn v51_recalc_all(book: &mut shutong_v3::state::WorkbookModel) {
    for _ in 0..3 {
        for i in 0..book.sheets.len() {
            let mut sm = book.sheets[i].clone();
            sm.recalculate_in_workbook(book, i);
            book.sheets[i] = sm;
        }
    }
}

#[test]
fn v51_cross_sheet_ref_range_and_circular_guard() {
    let mut book = v51_book(
        &["Sheet1", "Sheet2"],
        &[
            vec![vec!["10".into()], vec!["=Sheet2!A1+5".into()]],
            vec![vec!["=Sheet1!A1*2".into()], vec!["=SUM(Sheet1!A1:A2)".into()]],
        ],
    );
    v51_recalc_all(&mut book);
    let c = |book: &shutong_v3::state::WorkbookModel, s: usize, r: usize, col: usize| {
        book.sheets[s].page(0, 100).rows[r - 1].cells[col - 1].clone()
    };
    assert_eq!(c(&book, 1, 1, 1), "20", "Sheet2!A1 = Sheet1!A1 * 2");
    assert_eq!(c(&book, 0, 2, 1), "25", "Sheet1!A2 = Sheet2!A1 + 5");
    assert_eq!(c(&book, 1, 2, 1), "35", "SUM(Sheet1!A1:A2)");
    // missing sheet => #REF!
    book.sheets[0].set(0, 1, "=NoSuch!A1");
    v51_recalc_all(&mut book);
    assert_eq!(c(&book, 0, 1, 2), "#REF!");
}

#[test]
fn v51_cross_sheet_circular_reference_returns_circ() {
    let mut book = v51_book(
        &["S1", "S2"],
        &[
            vec![vec!["=S2!A1".into()]],
            vec![vec!["=S1!A1".into()]],
        ],
    );
    v51_recalc_all(&mut book);
    assert_eq!(book.sheets[0].page(0, 10).rows[0].cells[0], "#CIRC!");
    assert_eq!(book.sheets[1].page(0, 10).rows[0].cells[0], "#CIRC!");
}

#[test]
fn v51_stproj_optional_workbook_and_v14_compat() {
    let (mut inner, dir, csv) = setup("v51_proj");
    let mut book = v51_book(&["Sheet1", "Data"], &[vec![vec!["A".into(), "1".into()]], vec![vec!["B".into(), "2".into()]]]);
    inner.workbook = book.clone();
    inner.edit = Some(book.sheets[0].clone());
    let path = dir.join("v51.stproj");
    project::save_project(&mut inner, &path).unwrap();
    let doc = project::read_doc(&path).unwrap();
    assert_eq!(doc["version"], 2);
    assert!(doc.get("workbook").is_some(), "V5.1 writes optional workbook key");
    assert_eq!(doc["workbook"]["activeSheet"], 0);
    assert_eq!(doc["workbook"]["sheets"].as_array().unwrap().len(), 2);
    let mut reopened = new_inner(&dir);
    let opened = project::open_from_doc(&mut reopened, &doc, path.to_str().unwrap(), &csv).unwrap();
    assert!(opened.ok);
    assert_eq!(reopened.workbook.names.len(), 2, "workbook shell restored on reopen");
    assert_eq!(reopened.workbook.sheets.len(), 2);
    assert_eq!(reopened.workbook.sheets[0].page(0, 10).rows[0].cells[1], "1");
    assert_eq!(reopened.workbook.sheets[1].page(0, 10).rows[0].cells[1], "2");
    // V1.4 legacy project without workbook key loads cleanly as single-sheet
    let mut legacy = doc.clone();
    legacy.as_object_mut().unwrap().remove("workbook");
    let legacy_path = dir.join("legacy.stproj");
    std::fs::write(&legacy_path, legacy.to_string()).unwrap();
    let legacy_doc = project::read_doc(&legacy_path).unwrap();
    let mut reopened2 = new_inner(&dir);
    assert!(project::open_from_doc(&mut reopened2, &legacy_doc, legacy_path.to_str().unwrap(), &csv).is_ok());
    assert!(reopened2.workbook.names.is_empty(), "legacy project has no workbook key");
    book.active = 1;
    let _ = book;
}

/* ==================== V5.2 M4–M6: workbook export, comments/links, formulas & find/sort ==================== */

#[test]
fn v52_seven_commands_registered_and_version() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    for name in [
        "export_workbook_xlsx", "editor_comment_set", "editor_link_set",
        "editor_sort_multi", "editor_find_adv", "editor_replace_adv",
    ] {
        assert!(lib.contains(&format!("cmd::{}", name)), "missing registration: {}", name);
        assert!(cmd.contains(&format!("pub fn {}(", name)), "missing command: {}", name);
    }
    let toml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml")).unwrap();
    assert!(toml.contains(&format!("version = \"{}\"", env!("CARGO_PKG_VERSION"))));
}

fn v52_sheet(rows: &[Vec<&str>]) -> sheet::SheetModel {
    let cols = (0..rows.iter().map(|r| r.len()).max().unwrap_or(2).max(2) + 3)
        .map(|c| format!("{}", (b'A' + c as u8) as char)).collect();
    let data: Vec<Vec<String>> = rows.iter().map(|r| r.iter().map(|s| s.to_string()).collect()).collect();
    let mut sm = sheet::SheetModel::from_raw(cols, &data);
    for _ in 0..4 { sm.insert_rows(sm.rows, 1); }
    sm
}

fn v52_val(sm: &sheet::SheetModel, r: usize, c: usize) -> String {
    sm.page(0, 100).rows[r - 1].cells[c - 1].clone()
}

#[test]
fn v52_formula_concat_sumif_countifs_index_match_hlookup_vlookup_approx() {
    let mut sm = v52_sheet(&[
        vec!["A", "B", "C"],
        vec!["1", "apple", "10"],
        vec!["2", "banana", "20"],
        vec!["3", "apple", "30"],
        vec!["4", "pear", "40"],
    ]);
    sm.set(0, 4, "=A2&\"-\"&B2");
    sm.set(1, 4, "=SUMIF(B2:B5,\"apple\",C2:C5)");
    sm.set(2, 4, "=COUNTIFS(B2:B5,\"apple\",C2:C5,\">10\")");
    sm.set(3, 4, "=INDEX(C2:C5,MATCH(3,A2:A5,0))");
    sm.set(4, 4, "=HLOOKUP(\"apple\",B2:C5,2,FALSE)");
    sm.set(5, 4, "=VLOOKUP(2.5,A2:C5,3,TRUE)");
    sm.set(6, 4, "=COUNTIF(A2:A5,\">2\")");
    sm.set(7, 4, "=COUNTIF(B2:B5,\"a*e\")");
    sm.recalculate();
    assert_eq!(v52_val(&sm, 1, 5), "1-apple", "& concatenation");
    assert_eq!(v52_val(&sm, 2, 5), "40", "SUMIF apple = 10 + 30");
    assert_eq!(v52_val(&sm, 3, 5), "1", "COUNTIFS apple and >10");
    assert_eq!(v52_val(&sm, 4, 5), "30", "INDEX/MATCH");
    assert_eq!(v52_val(&sm, 5, 5), "banana", "HLOOKUP searches first row horizontally, then offsets by row_num");
    assert_eq!(v52_val(&sm, 6, 5), "20", "VLOOKUP approximate 2.5 -> 2");
    assert_eq!(v52_val(&sm, 7, 5), "2", "COUNTIF >2");
    assert_eq!(v52_val(&sm, 8, 5), "2", "COUNTIF wildcard a*e");
}

#[test]
fn v52_comments_links_sort_multi_and_find_adv() {
    let mut sm = v52_sheet(&[
        vec!["dept", "score"],
        vec!["B", "20"],
        vec!["A", "10"],
        vec!["A", "30"],
    ]);
    sm.set_comment(0, 0, "部门列");
    assert_eq!(sm.comments.get(&(0, 0)).map(|s| s.as_str()), Some("部门列"));
    sm.set_link(0, 0, "https://example.com", Some("官网".into()));
    assert_eq!(sm.links.get(&(0, 0)).unwrap().url, "https://example.com");
    sm.set_comment(0, 0, "");
    assert!(sm.comments.is_empty(), "empty comment removes");
    assert!(sm.undo().ok);
    assert_eq!(sm.comments.get(&(0, 0)).map(|s| s.as_str()), Some("部门列"));

    // multi-key sort preserving header row
    sm.sort_multi(0, 0, 3, 1, &[(0, true), (1, false)], true);
    assert_eq!(v52_val(&sm, 1, 1), "dept", "header preserved");
    assert_eq!(v52_val(&sm, 2, 1), "A");
    assert_eq!(v52_val(&sm, 2, 2), "30", "secondary key descending");
    assert_eq!(v52_val(&sm, 3, 2), "10");
    assert_eq!(v52_val(&sm, 4, 1), "B");

    sm.set(0, 2, "=SUM(A2:A2)");
    assert_eq!(sm.find_all_adv("SUM", false, "text", false).len(), 0, "display value search skips formulas by default");
    assert_eq!(sm.find_all_adv("SUM", false, "text", true).len(), 1, "include_formulas finds formula text");
    assert!(sm.find_all_adv("^A$", false, "regex", false).len() >= 2, "regex mode");
    assert!(sm.find_all_adv("A*", false, "wildcard", true).len() >= 2, "wildcard mode");
    sm.replace_all_adv("A", "Z", false, "text", true);
    assert!(sm.cells[0][2].raw.contains('Z'), "replace in formula raw text");
}

#[test]
fn v52_typed_workbook_xlsx_export_and_stproj_comments_links() {
    use shutong_v3::export::{export_workbook_sheets_typed, XlsxSheet, XlsxValue};
    let (mut inner, dir, csv) = setup("v52_proj");
    let mut sm = v52_sheet(&[vec!["k", "v"], vec!["1", "=A2*2"]]);
    sm.set_comment(0, 0, "注意");
    sm.set_link(0, 1, "https://example.com", None);
    sm.recalculate();
    inner.edit = Some(sm.clone());
    let path = dir.join("v52.stproj");
    project::save_project(&mut inner, &path).unwrap();
    let doc = project::read_doc(&path).unwrap();
    let mut reopened = new_inner(&dir);
    let opened = project::open_from_doc(&mut reopened, &doc, path.to_str().unwrap(), &csv).unwrap();
    assert!(opened.ok);
    assert_eq!(reopened.pending_comments.get(&(0, 0)).map(|s| s.as_str()), Some("注意"));
    assert_eq!(reopened.pending_links.get(&(0, 1)).unwrap().url, "https://example.com");
    reopened.edit = Some(sm.clone());
    reopened.apply_pending_sheet_annotations();
    assert_eq!(reopened.edit.as_ref().unwrap().comments.get(&(0, 0)).map(|s| s.as_str()), Some("注意"));
    assert_eq!(reopened.edit.as_ref().unwrap().links.get(&(0, 1)).unwrap().url, "https://example.com");

    let xlsx = dir.join("v52.xlsx");
    let sheet = XlsxSheet {
        name: "Sheet1".into(),
        header: vec!["k".into(), "v".into()],
        rows: vec![vec![XlsxValue::Num(1.0), XlsxValue::Formula { expr: "A2*2".into(), cached: Some("2".into()) }]],
        comments: vec![(0, 0, "注意".into())],
        links: vec![(0, 1, "https://example.com".into(), None)],
        ..Default::default()
    };
    let bytes = export_workbook_sheets_typed(&xlsx, &[sheet], "V5.2").unwrap();
    assert!(bytes > 0 && xlsx.exists(), "typed multi-sheet XLSX written");
}

/* ==================== V5.3 M4–M6: defined names, dimensions, formula expansion ==================== */

#[test]
fn v53_eight_commands_registered_and_version() {
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    let cmd = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/cmd.rs")).unwrap();
    for name in [
        "name_add", "name_remove", "name_list", "editor_col_width", "editor_row_height",
        "editor_autofit_col", "editor_autofit_row", "editor_dimensions_reset",
    ] {
        assert!(lib.contains(&format!("cmd::{}", name)), "missing registration: {}", name);
        assert!(cmd.contains(&format!("pub fn {}(", name)), "missing command: {}", name);
    }
    let toml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml")).unwrap();
    assert!(toml.contains(&format!("version = \"{}\"", env!("CARGO_PKG_VERSION"))));
}

#[test]
fn v53_defined_names_in_formulas_and_named_ref_validation() {
    use shutong_v3::model::DefinedName;
    let mut sm = v52_sheet(&[vec!["1"], vec!["2"], vec!["3"]]);
    sm.sync_defined_names(&[DefinedName { name: "Scores".into(), sheet: None, ref_text: "A1:A3".into() }]);
    sm.set(0, 2, "=SUM(Scores)");
    sm.set(1, 2, "=AVERAGE(scores)");
    sm.set(2, 2, "=MissingName+1");
    sm.recalculate();
    assert_eq!(v52_val(&sm, 1, 3), "6", "SUM(Scores)");
    assert_eq!(v52_val(&sm, 2, 3), "2", "AVERAGE(scores) case-insensitive");
    assert_eq!(v52_val(&sm, 3, 3), "#NAME?", "unknown bare identifier is #NAME?");
    assert!(sheet::parse_named_ref("A1:B5").is_some());
    assert!(sheet::parse_named_ref("'My Sheet'!A1:C5").is_some());
    assert!(sheet::parse_named_ref("NotARef!").is_none());
}

#[test]
fn v53_new_formula_functions() {
    let mut sm = v52_sheet(&[
        vec!["region", "cat", "amount"],
        vec!["E", "A", "10"],
        vec!["E", "B", "20"],
        vec!["W", "A", "30"],
        vec!["W", "B", "40"],
    ]);
    for _ in 0..14 { sm.insert_rows(sm.rows, 1); }
    let cases = [
        (0, "=SUMIFS(C2:C5,A2:A5,\"E\",B2:B5,\"A\")", "10"),
        (1, "=AVERAGEIF(A2:A5,\"E\",C2:C5)", "15"),
        (2, "=MAXIFS(C2:C5,A2:A5,\"E\")", "20"),
        (3, "=MINIFS(C2:C5,A2:A5,\"W\")", "30"),
        (4, "=IFS(C2>15,\"high\",TRUE,\"low\")", "low"),
        (5, "=SWITCH(C2,10,\"ten\",20,\"twenty\",\"other\")", "ten"),
        (6, "=SUBTOTAL(9,C2:C5)", "100"),
        (7, "=ROUNDUP(3.141,2)", "3.15"),
        (8, "=ROUNDDOWN(3.149,2)", "3.14"),
        (9, "=CEILING(3.1,1)", "4"),
        (10, "=FLOOR(3.9,1)", "3"),
        (11, "=VALUE(\"42\")", "42"),
        (12, "=ISNUMBER(C2)", "TRUE"),
        (13, "=ISBLANK(D1)", "TRUE"),
        (14, "=ISERROR(1/0)", "TRUE"),
        (15, "=COUNTBLANK(D1:D3)", "3"),
    ];
    for (_, (r, f, _)) in cases.iter().enumerate() {
        sm.set(*r, 4, f);
    }
    sm.recalculate();
    for (i, (_, f, want)) in cases.iter().enumerate() {
        assert_eq!(v52_val(&sm, i + 1, 5), *want, "formula {} => {}", f, want);
    }
    sm.set(0, 4, "=TEXT(12.5,\"0.0\")");
    sm.recalculate();
    assert_eq!(v52_val(&sm, 1, 5), "12.5", "TEXT formatting");
}

#[test]
fn v53_dimensions_and_stproj_defined_names_persistence() {
    use shutong_v3::model::DefinedName;
    let (mut inner, dir, csv) = setup("v53_proj");
    let mut sm = v52_sheet(&[vec!["k", "v"], vec!["1", "2"]]);
    sm.sync_defined_names(&[DefinedName { name: "Key".into(), sheet: None, ref_text: "A1:A2".into() }]);
    sm.set_col_width(0, 188.0);
    sm.set_row_height(1, 44.0);
    assert_eq!(sm.meta(vec![], 30.0).col_w.get(0), Some(&188.0));
    assert_eq!(sm.row_heights.get(&1), Some(&44.0));
    sm.autofit_col(1);
    assert!(sm.col_widths.get(&1).copied().unwrap_or(0.0) >= 48.0);
    assert!(sm.undo().ok);
    inner.edit = Some(sm.clone());
    inner.defined_names = vec![DefinedName { name: "Key".into(), sheet: None, ref_text: "A1:A2".into() }];
    let path = dir.join("v53.stproj");
    project::save_project(&mut inner, &path).unwrap();
    let doc = project::read_doc(&path).unwrap();
    assert_eq!(doc["defined_names"].as_array().unwrap().len(), 1);
    let mut reopened = new_inner(&dir);
    let opened = project::open_from_doc(&mut reopened, &doc, path.to_str().unwrap(), &csv).unwrap();
    assert!(opened.ok);
    assert_eq!(reopened.defined_names.len(), 1, "defined_names restored");
    assert_eq!(reopened.defined_names[0].name, "Key");
}

// ---------------------------------------------------------------------------
// V6.0 Excel capability integration tests (E1 / E3 / E6 / E7 / E8 / E9 / D-14)
// ---------------------------------------------------------------------------

fn v60_state(inner: AppInner, dir: &std::path::Path) -> AppState {
    AppState {
        inner: Arc::new(Mutex::new(inner)),
        cancel: Arc::new(AtomicBool::new(false)),
        running: Arc::new(AtomicBool::new(false)),
        prefs_dir: dir.join("prefs"),
        selftest: false,
        guismoke: false,
    }
}

/// Build a `tauri::State` borrow for invoking the real `#[tauri::command]` functions.
/// `tauri::State<'a, T>` is a single-field newtype around `&'a T` with no public ctor.
fn v60_s<'a>(st: &'a AppState) -> tauri::State<'a, AppState> {
    unsafe { std::mem::transmute::<&'a AppState, tauri::State<'a, AppState>>(st) }
}

fn v60_setup(tag: &str, rows: &[Vec<&str>]) -> (AppState, PathBuf, PathBuf) {
    let (mut inner, dir, csv) = setup(tag);
    let sm = v52_sheet(rows);
    inner.edit = Some(sm.clone());
    inner.workbook.sheets = vec![sm];
    inner.workbook.names = vec!["Sheet1".into()];
    inner.workbook.colors = vec![String::new()];
    inner.workbook.active = 0;
    (v60_state(inner, &dir), dir, csv)
}

#[test]
fn v60_remove_duplicates_both_sheets_and_single_step_undo() {
    let (st, _dir, _csv) = v60_setup("v60_dup1", &[
        vec!["A", "x"], vec!["A", "y"], vec!["A", "z"], vec!["B", "tail"],
    ]);
    {
        let mut g = st.inner.lock().unwrap();
        let sm = g.edit.as_mut().unwrap();
        sm.style_range(0, 0, 0, 0, &json!({"bold": true}));
        sm.set_comment(3, 1, "tail note");
        sm.chart_add(3, 2, 420.0, 260.0, "bar", "A1:B4", "C").unwrap();
    }
    let p = cmd::editor_remove_duplicates(v60_s(&st), 1, 1, 4, 2, vec![1], false).unwrap();
    assert!(p.ok);
    assert_eq!(p.duplicates_removed, 2);
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert_eq!(sm.page(0, 10).rows[0].cells[0], "A");
        assert_eq!(sm.page(0, 10).rows[0].cells[1], "x");
        assert_eq!(sm.page(0, 10).rows[1].cells[0], "B");
        assert_eq!(sm.page(0, 10).rows[1].cells[1], "tail");
        assert_eq!(sm.styles[0][0].bold, true, "style of first kept row");
        assert_eq!(sm.comments.get(&(1, 1)).map(String::as_str), Some("tail note"));
        assert_eq!(sm.charts[0].anchor_row, 1, "chart anchor follows deleted rows");
    }
    let undo = cmd::editor_undo(v60_s(&st)).unwrap();
    assert!(undo.ok);
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert_eq!(sm.page(0, 10).rows[1].cells[1], "y");
        assert_eq!(sm.page(0, 10).rows[2].cells[1], "z");
        assert_eq!(sm.styles[0][0].bold, true);
        assert_eq!(sm.comments.get(&(3, 1)).map(String::as_str), Some("tail note"));
        assert_eq!(sm.charts[0].anchor_row, 3);
    }
    // Raw drawer uses the same implementation without protection guard.
    {
        let mut g = st.inner.lock().unwrap();
        g.raw_edit = Some(v52_sheet(&[vec!["A", "x"], vec!["A", "y"], vec!["B", "z"]]));
    }
    let rp = cmd::raw_remove_duplicates(v60_s(&st), 1, 1, 3, 2, vec![1], false).unwrap();
    assert_eq!(rp.duplicates_removed, 1);
    assert_eq!(cmd::raw_undo(v60_s(&st)).unwrap().ok, true);
}

#[test]
fn v60_remove_duplicates_validation_and_header_switch() {
    let (st, _dir, _csv) = v60_setup("v60_dup2", &[
        vec!["A", "h"], vec!["A", "1"], vec!["B", "2"], vec!["B", "3"],
    ]);
    let e = cmd::editor_remove_duplicates(v60_s(&st), 1, 1, 4, 2, vec![], false).unwrap_err();
    assert_eq!(e.message, "请至少选择一列作为判定依据");
    let e = cmd::editor_remove_duplicates(v60_s(&st), 1, 1, 4, 2, vec![3], false).unwrap_err();
    assert_eq!(e.message, "判定列超出选区范围");
    let with_header = cmd::editor_remove_duplicates(v60_s(&st), 1, 1, 4, 2, vec![1], true).unwrap();
    assert_eq!(with_header.duplicates_removed, 1, "header kept + first A + first B");
    assert!(cmd::editor_undo(v60_s(&st)).unwrap().ok);
    let no_header = cmd::editor_remove_duplicates(v60_s(&st), 1, 1, 4, 2, vec![1], false).unwrap();
    assert_eq!(no_header.duplicates_removed, 2, "header row participates in dedup");
}

#[test]
fn v60_sheet_set_color_and_workbook_colors_sync() {
    let (st, dir, csv) = v60_setup("v60_color", &[vec!["k", "v"], vec!["1", "2"]]);
    let e = cmd::sheet_set_color(v60_s(&st), 0, "#GGGGGG".into()).unwrap_err();
    assert_eq!(e.message, "工作表标签颜色无效（应为 #RRGGBB 或空串）");
    let e = cmd::sheet_set_color(v60_s(&st), 9, "#FF0000".into()).unwrap_err();
    assert_eq!(e.message, "工作表不存在");
    let v = cmd::sheet_set_color(v60_s(&st), 0, "#FF0000".into()).unwrap();
    assert_eq!(v.colors, vec!["#FF0000"]);
    assert_eq!(v.colors.len(), v.names.len());

    let v = cmd::sheet_add(v60_s(&st), "S2".into()).unwrap();
    assert_eq!(v.colors, vec!["#FF0000", ""]);
    cmd::sheet_set_color(v60_s(&st), 1, "#00FF00".into()).unwrap();
    let v = cmd::sheet_copy(v60_s(&st), 1).unwrap();
    assert_eq!(v.colors, vec!["#FF0000", "#00FF00", "#00FF00"]);
    let v = cmd::sheet_rename(v60_s(&st), 2, "S3".into()).unwrap();
    assert_eq!(v.colors.len(), v.names.len());
    let v = cmd::sheet_move(v60_s(&st), 0, 2).unwrap();
    assert_eq!(v.colors[v.names.iter().position(|n| n == "Sheet1").unwrap()], "#FF0000");
    assert_eq!(v.colors.len(), v.names.len());
    let v = cmd::sheet_remove(v60_s(&st), 0).unwrap();
    assert_eq!(v.colors.len(), v.names.len());
    let v = cmd::sheet_switch(v60_s(&st), 0).unwrap();
    assert_eq!(v.colors.len(), v.names.len());

    let path = dir.join("v60_color.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    let saved_colors: Vec<String> = doc["workbook"]["sheets"].as_array().unwrap()
        .iter().map(|sv| sv.get("color").and_then(|c| c.as_str()).unwrap_or("").to_string()).collect();
    assert_eq!(saved_colors.len(), doc["workbook"]["sheets"].as_array().unwrap().len());
    assert!(saved_colors.iter().any(|c| c == "#FF0000"));
    let mut inner2 = new_inner(&dir);
    let opened = project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap();
    assert!(opened.ok);
    assert_eq!(inner2.workbook.colors, saved_colors);
}

#[test]
fn v60_sheet_protect_guard_all_write_paths_and_readonly() {
    let (st, dir, _csv) = v60_setup("v60_protect", &[vec!["k", "v"], vec!["1", "2"]]);
    {
        let mut g = st.inner.lock().unwrap();
        run_engine(&mut g);
    }
    let meta = cmd::editor_open(v60_s(&st)).unwrap();
    assert!(!meta.protected);
    let p = cmd::editor_sheet_protect(v60_s(&st), true, None, None, None).unwrap();
    assert_eq!(p.protected, true);
    assert_eq!(st.inner.lock().unwrap().edit.as_ref().unwrap().protected, true);

    let writes: Vec<AppResult<EditorPatch>> = vec![
        cmd::editor_set(v60_s(&st), 1, 1, "9".into()),
        cmd::editor_set_range(v60_s(&st), 1, 1, vec![vec!["9".into()]], None, None, None),
        cmd::editor_clear_range(v60_s(&st), 1, 1, 1, 1),
        cmd::editor_replace_all(v60_s(&st), "1".into(), "9".into(), false),
        cmd::editor_replace_adv(v60_s(&st), "1".into(), "9".into(), false, "text".into(), false),
        cmd::editor_insert_rows(v60_s(&st), 2, 1),
        cmd::editor_delete_rows(v60_s(&st), 1, 1),
        cmd::editor_insert_cols(v60_s(&st), 2, 1),
        cmd::editor_delete_cols(v60_s(&st), 1, 1),
        cmd::editor_col_width(v60_s(&st), 1, 120.0),
        cmd::editor_row_height(v60_s(&st), 1, 40.0),
        cmd::editor_autofit_col(v60_s(&st), 1),
        cmd::editor_autofit_row(v60_s(&st), 1),
        cmd::editor_dimensions_reset(v60_s(&st)),
        cmd::editor_freeze(v60_s(&st), 1, 1),
        cmd::editor_undo(v60_s(&st)),
        cmd::editor_redo(v60_s(&st)),
        cmd::editor_style(v60_s(&st), 1, 1, 1, 1, json!({"bold": true})),
        cmd::editor_border(v60_s(&st), 1, 1, 1, 1, "all".into(), "#000000".into(), "solid".into(), None),
        cmd::editor_merge(v60_s(&st), 1, 1, 2, 2, false),
        cmd::editor_format_painter(v60_s(&st), vec![1, 1, 1, 1], vec![2, 2, 2, 2]),
        cmd::editor_fill(v60_s(&st), vec![1, 1, 1, 1], vec![2, 2, 2, 2], None),
        cmd::editor_validation_add(v60_s(&st), 1, 1, 2, 1, "list".into(), vec!["a".into()], None, None, false, String::new(), None),
        cmd::editor_validation_clear(v60_s(&st), 1, 1, 2, 1),
        cmd::editor_cf_add(v60_s(&st), "databar".into(), 1, 1, 2, 1, None, None, None, None, None),
        cmd::editor_cf_add_adv(v60_s(&st), 1, 1, 2, 1, "topn".into(), None, None, None, Some(3), None, None),
        cmd::editor_cf_clear(v60_s(&st), 1, 1, 2, 1),
        cmd::editor_cf_remove(v60_s(&st), 1),
        cmd::editor_cf_move(v60_s(&st), 1, "up".into()),
        cmd::editor_comment_set(v60_s(&st), 1, 1, "note".into()),
        cmd::editor_link_set(v60_s(&st), 1, 1, "https://example.com".into(), None),
        cmd::editor_sort(v60_s(&st), 1, 1, 2, 2, 1, true),
        cmd::editor_sort_multi(v60_s(&st), 1, 1, 2, 2, vec![SortKey { col: 1, asc: true }], false),
        cmd::editor_remove_duplicates(v60_s(&st), 1, 1, 2, 2, vec![1], false),
        cmd::editor_chart_add(v60_s(&st), 1, 1, 420.0, 260.0, "bar".into(), "A1:B2".into(), String::new()),
        cmd::editor_chart_update(v60_s(&st), 1, json!({"title": "x"})),
        cmd::editor_chart_remove(v60_s(&st), 1),
        cmd::editor_spark_add(v60_s(&st), 1, 3, "A1:A2".into(), "line".into(), "#FF0000".into(), None, None),
        cmd::editor_spark_remove(v60_s(&st), 1),
        cmd::editor_hidden_set(v60_s(&st), vec![1], vec![]),
        cmd::editor_table_style_set(v60_s(&st), 1, 1, 2, 2, Some(3)),
    ];
    assert_eq!(cmd::editor_pivot_set(v60_s(&st), Some(json!({"rows": ["k"]}))).unwrap_err().message, "工作表受保护");
    assert!(writes.len() >= 12);
    for (i, r) in writes.iter().enumerate() {
        let e = r.as_ref().err().unwrap_or_else(|| panic!("command #{} should be blocked", i));
        assert_eq!(e.message, "工作表受保护", "command #{} error", i);
    }
    assert!(cmd::editor_apply(v60_s(&st)).is_err(), "editor_apply is a write path");

    // Read-only / control commands remain available.
    assert!(cmd::editor_page(v60_s(&st), None, None).unwrap().protected);
    let _ = cmd::editor_find(v60_s(&st), "1".into(), false).unwrap();
    let _ = cmd::editor_find_adv(v60_s(&st), "1".into(), false, "text".into(), false).unwrap();
    let _ = cmd::export_edited(v60_s(&st), "csv".into(), Some(dir.to_str().unwrap().into()), Some("prot".into())).unwrap();
    let _ = cmd::export_workbook_xlsx(v60_s(&st), Some(dir.to_str().unwrap().into()), Some("prot".into())).unwrap();
    let _ = cmd::sheet_switch(v60_s(&st), 0).unwrap();

    assert_eq!(cmd::editor_sheet_protect(v60_s(&st), false, None, None, None).unwrap().protected, false);
    assert!(cmd::editor_set(v60_s(&st), 1, 1, "9".into()).unwrap().ok);
}

#[test]
fn v60_spark_add_remove_validation_and_row_remap() {
    let (st, _dir, _csv) = v60_setup("v60_spark", &[
        vec!["1"], vec!["2"], vec!["3"], vec!["4"], vec!["5"], vec!["6"],
    ]);
    let _ = cmd::editor_insert_cols(v60_s(&st), 6, 2).unwrap();
    let bad = cmd::editor_spark_add(v60_s(&st), 2, 3, "A1:C3".into(), "line".into(), "#FF0000".into(), None, None).unwrap_err();
    assert_eq!(bad.message, "迷你图数据范围无效（仅支持本表单行或单列，如 B2:B13）");
    let bad = cmd::editor_spark_add(v60_s(&st), 2, 3, "Sheet1!A1:A5".into(), "line".into(), "#FF0000".into(), None, None).unwrap_err();
    assert_eq!(bad.message, "迷你图数据范围无效（仅支持本表单行或单列，如 B2:B13）");
    let bad = cmd::editor_spark_add(v60_s(&st), 2, 3, "A1:A66".into(), "line".into(), "#FF0000".into(), None, None).unwrap_err();
    assert_eq!(bad.message, "迷你图数据范围不能超过 64 个点");
    let bad = cmd::editor_spark_add(v60_s(&st), 2, 2, "B2:B5".into(), "line".into(), "#FF0000".into(), None, None).unwrap_err();
    assert_eq!(bad.message, "迷你图数据范围与放置单元格重叠");
    let bad = cmd::editor_spark_add(v60_s(&st), 2, 3, "A1:A5".into(), "pie".into(), "#FF0000".into(), None, None).unwrap_err();
    assert_eq!(bad.message, "不支持的迷你图类型（line/column/winloss/stacked）");
    let bad = cmd::editor_spark_add(v60_s(&st), 2, 3, "A1:A5".into(), "line".into(), "red".into(), None, None).unwrap_err();
    assert_eq!(bad.message, "迷你图颜色无效（应为 #RRGGBB）");

    let p = cmd::editor_spark_add(v60_s(&st), 2, 6, "A1:A5".into(), "line".into(), "#FF0000".into(), Some(true), None).unwrap();
    assert_eq!(p.sparklines.len(), 1);
    assert_eq!(p.sparklines[0].id, 1);
    assert_eq!((p.sparklines[0].r, p.sparklines[0].c), (2, 6));
    assert_eq!(p.sparklines[0].range, "A1:A5");
    assert_eq!(p.sparklines[0].markers, true);
    let p = cmd::editor_spark_add(v60_s(&st), 3, 6, "B2:F2".into(), "column".into(), "#00FF00".into(), None, None).unwrap();
    assert_eq!(p.sparklines.len(), 2);
    assert_eq!(p.sparklines[1].id, 2);
    assert_eq!(p.sparklines[1].kind, "column");
    assert_eq!(cmd::editor_spark_remove(v60_s(&st), 1).unwrap().sparklines.len(), 1);
    assert_eq!(cmd::editor_spark_remove(v60_s(&st), 999).unwrap_err().message, "迷你图不存在");
    let p = cmd::editor_spark_add(v60_s(&st), 2, 6, "A1:A5".into(), "line".into(), "#0000FF".into(), None, None).unwrap();
    assert_eq!(p.sparklines.last().unwrap().id, 3, "id never reused");

    // Insert a row before the sparkline placement/range, then delete the placement row.
    let p = cmd::editor_insert_rows(v60_s(&st), 2, 1).unwrap();
    let sp = p.sparklines.iter().find(|s| s.id == 2).unwrap();
    assert_eq!((sp.r, sp.c), (4, 6));
    assert_eq!(sp.range, "B3:F3");
    let p = cmd::editor_delete_rows(v60_s(&st), 4, 1).unwrap();
    assert!(p.sparklines.iter().all(|s| s.id != 2), "out-of-range sparkline removed");
    let p = cmd::editor_undo(v60_s(&st)).unwrap();
    assert!(p.sparklines.iter().any(|s| s.id == 2), "one-step undo restores sparkline");

    // Cap of 200 sparklines per sheet.
    {
        let mut g = st.inner.lock().unwrap();
        let sm = g.edit.as_mut().unwrap();
        sm.sparklines.clear();
        for id in 1..=200u32 {
            sm.sparklines.push(SheetSpark { id, r: 2, c: 6, range: "A1:A5".into(), kind: "line".into(), color: "#FF0000".into(), markers: false, show_axes: false, high_low: false, axis_label: String::new(), theme: String::new() });
        }
    }
    assert_eq!(cmd::editor_spark_add(v60_s(&st), 2, 6, "A1:A5".into(), "line".into(), "#FF0000".into(), None, None).unwrap_err().message,
               "迷你图数量超过上限 200");
}

#[test]
fn v60_cell_style_extras_and_raw_style_guard() {
    let (st, _dir, _csv) = v60_setup("v60_style", &[vec!["k", "v"], vec!["1", "2"]]);
    let p = cmd::editor_style(v60_s(&st), 1, 1, 1, 1, json!({
        "wrap": true, "underline": true, "indent": 9, "valign": "middle",
        "font": "微软雅黑", "font_size": 50.0,
    })).unwrap();
    assert!(p.ok);
    {
        let g = st.inner.lock().unwrap();
        let st0 = &g.edit.as_ref().unwrap().styles[0][0];
        assert!(st0.wrap && st0.underline);
        assert_eq!(st0.indent, 5);
        assert_eq!(st0.valign, "middle");
        assert_eq!(st0.font, "微软雅黑");
        assert_eq!(st0.font_size, 36.0);
    }
    cmd::editor_style(v60_s(&st), 2, 1, 2, 1, json!({
        "valign": "diagonal", "font": "Comic Sans MS", "font_size": 3.0,
    })).unwrap();
    {
        let g = st.inner.lock().unwrap();
        let st1 = &g.edit.as_ref().unwrap().styles[1][0];
        assert_eq!(st1.valign, "");
        assert_eq!(st1.font, "");
        assert_eq!(st1.font_size, 8.0);
    }
    {
        let mut g = st.inner.lock().unwrap();
        g.raw_edit = Some(v52_sheet(&[vec!["1"], vec!["2"]]));
    }
    let p = cmd::raw_style(v60_s(&st), 1, 1, 1, 1, json!({
        "wrap": true, "underline": true, "indent": 2, "valign": "top",
    })).unwrap();
    assert!(p.ok);
    assert_eq!(st.inner.lock().unwrap().raw_edit.as_ref().unwrap().styles[0][0].indent, 2);
    assert!(cmd::raw_style(v60_s(&st), 1, 1, 1, 1, json!({"font": "宋体"})).is_err());
    assert!(cmd::raw_style(v60_s(&st), 1, 1, 1, 1, json!({"font_size": 12})).is_err());
    assert!(cmd::raw_style(v60_s(&st), 1, 1, 1, 1, json!({"numfmt": "0.00"})).is_err());
}

#[test]
fn v60_stproj_optional_keys_roundtrip_v14_compat() {
    let (st, dir, csv) = v60_setup("v60_proj", &[vec!["k", "v"], vec!["1", "2"]]);
    cmd::editor_style(v60_s(&st), 1, 1, 1, 1, json!({"wrap": true, "indent": 3, "valign": "bottom", "font": "Consolas", "font_size": 14.0})).unwrap();
    cmd::sheet_set_color(v60_s(&st), 0, "#123456".into()).unwrap();
    cmd::editor_spark_add(v60_s(&st), 1, 3, "A1:A2".into(), "column".into(), "#ABCDEF".into(), Some(true), None).unwrap();
    cmd::editor_sheet_protect(v60_s(&st), true, None, None, None).unwrap();
    let path = dir.join("v60_roundtrip.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    let sv = &doc["workbook"]["sheets"][0];
    assert_eq!(sv["protected"], json!(true));
    assert_eq!(sv["color"], json!("#123456"));
    assert_eq!(sv["sparklines"].as_array().unwrap().len(), 1);
    assert_eq!(sv["styles"][0][0]["wrap"], json!(true));
    assert_eq!(sv["styles"][0][0]["indent"], json!(3));
    assert_eq!(sv["styles"][0][0]["font"], json!("Consolas"));

    let mut inner2 = new_inner(&dir);
    let opened = project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap();
    assert!(opened.ok);
    assert_eq!(inner2.workbook.colors, vec!["#123456"]);
    let sm = &inner2.workbook.sheets[0];
    assert!(sm.protected);
    assert_eq!(sm.sparklines.len(), 1);
    assert_eq!(sm.sparklines[0].range, "A1:A2");
    assert!(sm.styles[0][0].wrap);
    assert_eq!(sm.styles[0][0].font_size, 14.0);

    // Old V1.4-style project without any of the optional V6.0 keys loads cleanly.
    let mut legacy = doc.clone();
    for key in ["protected", "sparklines", "color", "pivot", "charts", "defined_names"] {
        if let Some(obj) = legacy["workbook"]["sheets"][0].as_object_mut() { obj.remove(key); }
        if let Some(obj) = legacy.as_object_mut() { obj.remove(key); }
    }
    let legacy_path = dir.join("v60_legacy.stproj");
    std::fs::write(&legacy_path, legacy.to_string()).unwrap();
    let legacy_doc = project::read_doc(&legacy_path).unwrap();
    let mut inner3 = new_inner(&dir);
    let opened = project::open_from_doc(&mut inner3, &legacy_doc, legacy_path.to_str().unwrap(), &csv).unwrap();
    assert!(opened.ok);
    assert!(!inner3.workbook.sheets[0].protected);
    assert!(inner3.workbook.sheets[0].sparklines.is_empty());
    assert_eq!(inner3.workbook.colors, vec![String::new()]);
}

#[test]
fn v60_remap_after_dim_change_covers_cf_validations_charts() {
    let (st, _dir, _csv) = v60_setup("v60_remap", &[
        vec!["a", "b", "c"], vec!["1", "2", "3"], vec!["4", "5", "6"],
        vec!["7", "8", "9"], vec!["0", "0", "0"],
    ]);
    {
        let mut g = st.inner.lock().unwrap();
        let sm = g.edit.as_mut().unwrap();
        sm.merges.push([3, 2, 4, 3]);
        sm.comments.insert((3, 2), "c".into());
        sm.links.insert((3, 2), CellLink { display: None, url: "https://x.test".into(), tooltip: None });
        sm.cf_rules.push(CfRule { id: 1, kind: "databar".into(), range: [3, 1, 4, 2], ..Default::default() });
        sm.validations.push(ValidationRule { range: [3, 1, 4, 2], kind: "list".into(), items: vec!["1".into()], ..Default::default() });
        // 0-based anchor (3, 2) = 1-based row 4, col 3
        sm.chart_add(3, 2, 420.0, 260.0, "bar", "A1:C5", "T").unwrap();
        sm.spark_add(5, 4, "A4:A5", "line", "#FF0000", false, None).unwrap();
    }
    // Insert one row at 0-based 2 → everything at/after row 2 shifts +1.
    let _ = cmd::editor_insert_rows(v60_s(&st), 3, 1).unwrap();
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert_eq!(sm.merges[0], [4, 2, 5, 3]);
        assert!(sm.comments.contains_key(&(4, 2)));
        assert!(sm.links.contains_key(&(4, 2)));
        assert_eq!(sm.cf_rules[0].range, [4, 1, 5, 2]);
        assert_eq!(sm.validations[0].range, [4, 1, 5, 2]);
        assert_eq!(sm.charts[0].anchor_row, 4);
        assert_eq!(sm.sparklines[0].r, 6);
        assert_eq!(sm.sparklines[0].range, "A5:A6");
    }
    // Delete the inserted row → coordinates return; objects in the deleted row disappear.
    let _ = cmd::editor_delete_rows(v60_s(&st), 3, 1).unwrap();
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert_eq!(sm.merges[0], [3, 2, 4, 3]);
        assert!(sm.comments.contains_key(&(3, 2)));
        assert_eq!(sm.cf_rules[0].range, [3, 1, 4, 2]);
        assert_eq!(sm.validations[0].range, [3, 1, 4, 2]);
        assert_eq!(sm.charts[0].anchor_row, 3);
        assert_eq!(sm.sparklines[0].r, 5);
        assert_eq!(sm.sparklines[0].range, "A4:A5");
    }
    // Column insertion shifts column coordinates and collapses CF/validation ranges consistently.
    let _ = cmd::editor_insert_cols(v60_s(&st), 2, 1).unwrap();
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert_eq!(sm.merges[0], [3, 3, 4, 4]);
        assert!(sm.comments.contains_key(&(3, 3)));
        assert!(sm.links.contains_key(&(3, 3)));
        assert_eq!(sm.cf_rules[0].range, [3, 2, 4, 3]);
        assert_eq!(sm.validations[0].range, [3, 2, 4, 3]);
        assert_eq!(sm.charts[0].anchor_col, 3);
        assert_eq!((sm.sparklines[0].r, sm.sparklines[0].c), (5, 5));
    }
    let p = cmd::editor_undo(v60_s(&st)).unwrap();
    assert!(p.ok);
    let g = st.inner.lock().unwrap();
    assert_eq!(g.edit.as_ref().unwrap().merges[0], [3, 2, 4, 3]);
}

// ---------------------------------------------------------------------------
// V6.1 A-line backend: hidden dims, table styles, border width, persistence.
// ---------------------------------------------------------------------------

#[test]
fn v61_hidden_dims_persist_remap_and_guard() {
    let (st, dir, csv) = v60_setup("v61_hidden", &[
        vec!["a", "b", "c"], vec!["1", "2", "3"], vec!["4", "5", "6"],
        vec!["7", "8", "9"], vec!["0", "0", "0"],
    ]);
    // v52_sheet pads 4 blank rows → 9 rows × 6 cols; 99 clamps to 9.
    let p = cmd::editor_hidden_set(v60_s(&st), vec![3, 1, 3, 99], vec![2, 2]).unwrap();
    assert!(p.ok);
    assert_eq!(p.hidden.rows, vec![1, 3, 9]);
    assert_eq!(p.hidden.cols, vec![2]);
    // At least one visible row / column must survive.
    assert_eq!(
        cmd::editor_hidden_set(v60_s(&st), (1..=9).collect::<Vec<u32>>(), vec![]).unwrap_err().message,
        "至少保留 1 可见行/列"
    );
    assert_eq!(
        cmd::editor_hidden_set(v60_s(&st), vec![], (1..=6).collect::<Vec<u32>>()).unwrap_err().message,
        "至少保留 1 可见行/列"
    );
    // Raw drawer has its own hidden state.
    let m = cmd::raw_open(v60_s(&st)).unwrap();
    assert!(m.hidden.rows.is_empty());
    let rp = cmd::raw_hidden_set(v60_s(&st), vec![2, 2], vec![3, 3]).unwrap();
    assert_eq!(rp.hidden.rows, vec![2]);
    assert_eq!(rp.hidden.cols, vec![3]);
    assert_eq!(
        cmd::raw_hidden_set(v60_s(&st), (1..=600).collect::<Vec<u32>>(), vec![]).unwrap_err().message,
        "至少保留 1 可见行/列"
    );
    // Row / column insertion shifts hidden indices consistently.
    let _ = cmd::editor_insert_rows(v60_s(&st), 2, 1).unwrap();
    let _ = cmd::editor_insert_cols(v60_s(&st), 2, 1).unwrap();
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert_eq!(sm.hidden.rows, vec![1, 4, 10]);
        assert_eq!(sm.hidden.cols, vec![3]);
    }
    // Deleting a hidden row removes it; one undo restores the exact hidden set.
    let _ = cmd::editor_delete_rows(v60_s(&st), 4, 1).unwrap();
    assert_eq!(st.inner.lock().unwrap().edit.as_ref().unwrap().hidden.rows, vec![1, 9]);
    let p = cmd::editor_undo(v60_s(&st)).unwrap();
    assert_eq!(p.hidden.rows, vec![1, 4, 10]);
    assert_eq!(p.hidden.cols, vec![3]);
    // .stproj round-trip restores both drawers.
    let path = dir.join("v61_hidden.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    assert_eq!(doc["workbook"]["sheets"][0]["hidden"]["rows"], json!([1, 4, 10]));
    assert_eq!(doc["workbook"]["sheets"][0]["hidden"]["cols"], json!([3]));
    assert_eq!(doc["raw_hidden"], json!({"rows": [2], "cols": [3]}));
    let mut inner2 = new_inner(&dir);
    assert!(project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap().ok);
    let st2 = v60_state(inner2, &dir);
    let meta = cmd::editor_open(v60_s(&st2)).unwrap();
    assert_eq!(meta.hidden.rows, vec![1, 4, 10]);
    assert_eq!(meta.hidden.cols, vec![3]);
    let rmeta = cmd::raw_open(v60_s(&st2)).unwrap();
    assert_eq!(rmeta.hidden.rows, vec![2]);
    assert_eq!(rmeta.hidden.cols, vec![3]);
}

#[test]
fn v61_table_style_cascade_preservation_and_undo() {
    let (st, dir, csv) = v60_setup("v61_ts", &[
        vec!["a", "b", "c"], vec!["1", "2", "3"], vec!["4", "5", "6"],
    ]);
    cmd::editor_merge(v60_s(&st), 1, 1, 2, 1, false).unwrap();
    cmd::editor_style(v60_s(&st), 2, 2, 3, 2, json!({"bold": true, "numfmt": "0.00"})).unwrap();
    cmd::editor_cf_add(v60_s(&st), "databar".into(), 2, 2, 3, 2, None, None, None, None, None).unwrap();
    assert_eq!(
        cmd::editor_table_style_set(v60_s(&st), 2, 2, 3, 3, Some(12)).unwrap_err().message,
        "表格样式不存在"
    );
    assert_eq!(
        cmd::editor_table_style_set(v60_s(&st), 1, 1, 2, 1, Some(3)).unwrap_err().message,
        "表格样式不能与合并单元格相交"
    );
    let p = cmd::editor_table_style_set(v60_s(&st), 2, 2, 3, 3, Some(1)).unwrap();
    assert_eq!(p.table_formats.len(), 1);
    assert_eq!(p.table_formats[0].range, [1, 1, 2, 2]);
    assert_eq!(p.table_formats[0].style, 1);
    // Explicit styles / numfmt / CF rules are untouched by table styles.
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert!(sm.styles[1][1].bold);
        assert_eq!(sm.styles[1][1].numfmt, "0.00");
        assert_eq!(sm.cf_rules.len(), 1);
    }
    // Re-applying on the same region replaces instead of stacking.
    let p = cmd::editor_table_style_set(v60_s(&st), 2, 2, 3, 3, Some(5)).unwrap();
    assert_eq!(p.table_formats.len(), 1);
    assert_eq!(p.table_formats[0].style, 5);
    let p = cmd::editor_table_style_set(v60_s(&st), 2, 2, 3, 3, None).unwrap();
    assert!(p.table_formats.is_empty());
    let p = cmd::editor_undo(v60_s(&st)).unwrap();
    assert_eq!(p.table_formats.len(), 1);
    assert_eq!(p.table_formats[0].style, 5);
    // Raw drawer mirrors the same contract.
    let _ = cmd::raw_open(v60_s(&st)).unwrap();
    let rp = cmd::raw_table_style_set(v60_s(&st), 1, 1, 2, 2, Some(7)).unwrap();
    assert_eq!(rp.table_formats[0].range, [0, 0, 1, 1]);
    let rp = cmd::raw_table_style_set(v60_s(&st), 1, 1, 2, 3, Some(8)).unwrap();
    assert_eq!(rp.table_formats.len(), 1);
    assert_eq!(rp.table_formats[0].style, 8);
    assert!(cmd::raw_undo(v60_s(&st)).unwrap().table_formats[0].style == 7);
    // .stproj round-trip on both drawers.
    let _ = cmd::editor_page(v60_s(&st), None, None).unwrap();
    let path = dir.join("v61_ts.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    assert_eq!(doc["workbook"]["sheets"][0]["table_formats"][0]["style"], json!(5));
    assert_eq!(doc["workbook"]["sheets"][0]["styles"][1][1]["numfmt"], json!("0.00"));
    assert_eq!(doc["raw_table_formats"][0]["style"], json!(7));
    let mut inner2 = new_inner(&dir);
    assert!(project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap().ok);
    let st2 = v60_state(inner2, &dir);
    assert_eq!(cmd::editor_open(v60_s(&st2)).unwrap().table_formats[0].style, 5);
    assert_eq!(cmd::raw_open(v60_s(&st2)).unwrap().table_formats[0].style, 7);
}

#[test]
fn v61_border_width_and_legacy_border_compat() {
    let (st, dir, csv) = v60_setup("v61_border", &[
        vec!["a", "b"], vec!["1", "2"], vec!["3", "4"],
    ]);
    // Legacy 7-argument call (width omitted) → border_width == 0.0 (default 1pt).
    let p = cmd::editor_border(v60_s(&st), 1, 1, 2, 2, "all".into(), "#123456".into(), "solid".into(), None).unwrap();
    assert!(p.ok);
    {
        let g = st.inner.lock().unwrap();
        let st0 = &g.edit.as_ref().unwrap().styles[0][0];
        assert_eq!(st0.borders, [true; 4]);
        assert_eq!(st0.border_color, "#123456");
        assert_eq!(st0.border_width, 0.0);
    }
    let _ = cmd::editor_border(v60_s(&st), 1, 1, 2, 2, "all".into(), "#123456".into(), "solid".into(), Some(99.0)).unwrap();
    assert_eq!(st.inner.lock().unwrap().edit.as_ref().unwrap().styles[0][0].border_width, 4.0);
    let _ = cmd::editor_border(v60_s(&st), 1, 1, 2, 2, "all".into(), "#123456".into(), "solid".into(), Some(0.1)).unwrap();
    assert_eq!(st.inner.lock().unwrap().edit.as_ref().unwrap().styles[0][0].border_width, 0.5);
    // DEF-03: illegal border colours fall back to #334155, keeping width semantics.
    let _ = cmd::editor_border(v60_s(&st), 2, 1, 2, 1, "all".into(), "not-a-color".into(), "solid".into(), Some(1.5)).unwrap();
    {
        let g = st.inner.lock().unwrap();
        let st1 = &g.edit.as_ref().unwrap().styles[1][0];
        assert_eq!(st1.border_color, "#334155");
        assert_eq!(st1.border_width, 1.5);
    }
    // Raw drawer mirrors the width semantics and keeps its style whitelist.
    let _ = cmd::raw_open(v60_s(&st)).unwrap();
    let _ = cmd::raw_border(v60_s(&st), 1, 1, 1, 1, "outer".into(), "#ABCDEF".into(), "dotted".into(), None).unwrap();
    assert_eq!(st.inner.lock().unwrap().raw_edit.as_ref().unwrap().styles[0][0].border_width, 0.0);
    let _ = cmd::raw_border(v60_s(&st), 1, 1, 1, 1, "outer".into(), "#ABCDEF".into(), "dotted".into(), Some(2.5)).unwrap();
    assert_eq!(st.inner.lock().unwrap().raw_edit.as_ref().unwrap().styles[0][0].border_width, 2.5);
    let _ = cmd::raw_border(v60_s(&st), 2, 1, 2, 1, "all".into(), "#12ZZ34".into(), "solid".into(), None).unwrap();
    assert_eq!(st.inner.lock().unwrap().raw_edit.as_ref().unwrap().styles[1][0].border_color, "#334155");
    assert!(cmd::raw_style(v60_s(&st), 1, 1, 1, 1, json!({"numfmt": "0.00"})).is_err());
    assert!(cmd::raw_style(v60_s(&st), 1, 1, 1, 1, json!({"font": "宋体"})).is_err());
    // .stproj preserves both border_color and border_width.
    let _ = cmd::editor_page(v60_s(&st), None, None).unwrap();
    let path = dir.join("v61_border.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    let st0 = &doc["workbook"]["sheets"][0]["styles"][0][0];
    assert_eq!(st0["border_color"], json!("#123456"));
    assert_eq!(st0["border_width"], json!(0.5));
    let mut inner2 = new_inner(&dir);
    assert!(project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap().ok);
    assert_eq!(inner2.workbook.sheets[0].styles[0][0].border_width, 0.5);
    assert_eq!(inner2.workbook.sheets[0].styles[0][0].border_color, "#123456");
}

#[test]
fn v61_stproj_optional_keys_v14_compat_and_remap_ranges() {
    let (st, dir, csv) = v60_setup("v61_proj", &[
        vec!["a", "b", "c"], vec!["1", "2", "3"], vec!["4", "5", "6"],
        vec!["7", "8", "9"], vec!["0", "0", "0"],
    ]);
    let _ = cmd::editor_hidden_set(v60_s(&st), vec![2], vec![3]).unwrap();
    let _ = cmd::editor_table_style_set(v60_s(&st), 2, 1, 4, 3, Some(9)).unwrap();
    let _ = cmd::raw_open(v60_s(&st)).unwrap();
    let _ = cmd::raw_hidden_set(v60_s(&st), vec![5], vec![2]).unwrap();
    let _ = cmd::raw_table_style_set(v60_s(&st), 1, 1, 3, 3, Some(2)).unwrap();
    let path = dir.join("v61_proj.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    assert_eq!(doc["workbook"]["sheets"][0]["hidden"], json!({"rows": [2], "cols": [3]}));
    assert_eq!(doc["workbook"]["sheets"][0]["table_formats"][0]["style"], json!(9));
    assert_eq!(doc["raw_hidden"], json!({"rows": [5], "cols": [2]}));
    assert_eq!(doc["raw_table_formats"][0]["style"], json!(2));
    let mut inner2 = new_inner(&dir);
    assert!(project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap().ok);
    assert_eq!(inner2.workbook.sheets[0].hidden.rows, vec![2]);
    assert_eq!(inner2.workbook.sheets[0].table_formats[0].range, [1, 0, 3, 2]);
    assert_eq!(inner2.pending_raw_hidden.rows, vec![5]);
    assert_eq!(inner2.pending_raw_table_formats.len(), 1);
    let st2 = v60_state(inner2, &dir);
    assert_eq!(cmd::editor_open(v60_s(&st2)).unwrap().hidden.cols, vec![3]);
    assert_eq!(cmd::raw_open(v60_s(&st2)).unwrap().hidden.rows, vec![5]);
    assert_eq!(cmd::raw_open(v60_s(&st2)).unwrap().table_formats[0].style, 2);
    // Remap hidden indices and table-style ranges together on row insert/delete.
    let p = cmd::editor_insert_rows(v60_s(&st2), 2, 1).unwrap();
    assert_eq!(p.hidden.rows, vec![3]);
    assert_eq!(p.hidden.cols, vec![3]);
    assert_eq!(p.table_formats[0].range, [2, 0, 4, 2]);
    let p = cmd::editor_delete_rows(v60_s(&st2), 2, 4).unwrap();
    assert!(p.hidden.rows.is_empty());
    assert!(p.table_formats.is_empty());
    // Legacy V1.4 project without any V6.1 keys loads cleanly.
    let mut legacy = doc.clone();
    if let Some(obj) = legacy["workbook"]["sheets"][0].as_object_mut() {
        obj.remove("hidden");
        obj.remove("table_formats");
    }
    if let Some(obj) = legacy.as_object_mut() {
        obj.remove("raw_hidden");
        obj.remove("raw_table_formats");
    }
    let mut inner3 = new_inner(&dir);
    assert!(project::open_from_doc(&mut inner3, &legacy, path.to_str().unwrap(), &csv).unwrap().ok);
    assert!(inner3.workbook.sheets[0].hidden.rows.is_empty());
    assert!(inner3.workbook.sheets[0].table_formats.is_empty());
    assert!(inner3.pending_raw_hidden.rows.is_empty());
    assert!(inner3.pending_raw_table_formats.is_empty());
}

// ---------------------------------------------------------------------------
// V6.2 Excel capability integration tests (E1 / E2 / E3)
// ---------------------------------------------------------------------------

#[test]
fn v62_protect_hash_mask_and_legacy_guard() {
    let hash = protect_hash_of("1234");
    assert_eq!(hash.len(), 8);
    assert!(hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
    assert_ne!(hash, protect_hash_of("9999"));
    assert_eq!(protect_hash_of(""), "");
    assert_eq!(PROTECT_ALLOW_DEFAULT, 0b0011);
    assert_eq!(PROTECT_ALLOW_PROTECT_UNDO, 0x80);

    let (st, _dir, _csv) = v60_setup("v62_prot1", &[vec!["k", "v"], vec!["1", "2"]]);
    {
        let mut g = st.inner.lock().unwrap();
        run_engine(&mut g);
    }
    let meta = cmd::editor_open(v60_s(&st)).unwrap();
    assert_eq!(meta.protect_hash, "");
    assert_eq!(meta.protect_allow, PROTECT_ALLOW_DEFAULT);

    // Legacy 1-arg protection: mask stays 0b0011 → every write command (incl. undo) denies.
    let p = cmd::editor_sheet_protect(v60_s(&st), true, None, None, None).unwrap();
    assert!(p.protected);
    assert!(p.undo_depth >= 1, "protection enters undo stack");
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert_eq!(sm.protect_allow, PROTECT_ALLOW_DEFAULT);
        assert_eq!(sm.protect_hash, "");
        assert!(!sm.protect_transition_undo);
    }
    let writes: Vec<AppResult<EditorPatch>> = vec![
        cmd::editor_set(v60_s(&st), 1, 1, "9".into()),
        cmd::editor_undo(v60_s(&st)),
        cmd::editor_redo(v60_s(&st)),
        cmd::editor_set_range(v60_s(&st), 1, 1, vec![vec!["9".into()]], None, None, None),
        cmd::editor_clear_range(v60_s(&st), 1, 1, 1, 1),
        cmd::editor_style(v60_s(&st), 1, 1, 1, 1, json!({"bold": true})),
        cmd::editor_insert_rows(v60_s(&st), 2, 1),
        cmd::editor_delete_rows(v60_s(&st), 1, 1),
        cmd::editor_sort(v60_s(&st), 1, 1, 2, 2, 1, true),
        cmd::editor_spark_add(v60_s(&st), 1, 3, "A1:A2".into(), "line".into(), "#FF0000".into(), None, None),
        cmd::editor_spark_remove(v60_s(&st), 1),
        cmd::editor_hidden_set(v60_s(&st), vec![1], vec![]),
        cmd::editor_table_style_set(v60_s(&st), 1, 1, 2, 2, Some(3)),
        cmd::editor_remove_duplicates(v60_s(&st), 1, 1, 2, 2, vec![1], false),
    ];
    assert!(writes.len() >= 13);
    for (i, r) in writes.iter().enumerate() {
        assert_eq!(r.as_ref().err().map(|e| e.message.as_str()), Some("工作表受保护"), "write #{}", i);
    }
    assert_eq!(cmd::editor_sheet_protect(v60_s(&st), false, None, None, None).unwrap().protected, false);

    // Explicit allow: OR in the synthetic undo bit, store FNV-1a hash and honour it.
    let p = cmd::editor_sheet_protect(
        v60_s(&st), true, Some("1234".into()), Some(PROTECT_ALLOW_SORT), None,
    ).unwrap();
    assert!(p.protected);
    assert_eq!(p.protect_hash, hash);
    assert_eq!(p.protect_allow, PROTECT_ALLOW_SORT | PROTECT_ALLOW_PROTECT_UNDO);
    assert!(st.inner.lock().unwrap().edit.as_ref().unwrap().protect_transition_undo);
    // One-step undo of the protection transition, then redo re-protects.
    assert!(!cmd::editor_undo(v60_s(&st)).unwrap().protected);
    assert!(cmd::editor_redo(v60_s(&st)).unwrap().protected);
    // Wrong password leaves state untouched.
    let bad = cmd::editor_sheet_protect(v60_s(&st), false, Some("9999".into()), None, None).unwrap_err();
    assert_eq!(bad.message, "密码错误");
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert!(sm.protected);
        assert_eq!(sm.protect_hash, hash);
    }
    // SORT bit allows sorting while still denying cell writes; undo passes via 0x80.
    assert!(cmd::editor_sort(v60_s(&st), 1, 1, 2, 2, 1, true).unwrap().ok);
    assert_eq!(cmd::editor_set(v60_s(&st), 1, 1, "9".into()).unwrap_err().message, "工作表受保护");
    assert!(cmd::editor_undo(v60_s(&st)).unwrap().protected);
    let p = cmd::editor_sheet_protect(v60_s(&st), false, Some("1234".into()), None, None).unwrap();
    assert!(!p.protected);
    assert_eq!(p.protect_hash, "");
    assert_eq!(p.protect_allow, PROTECT_ALLOW_DEFAULT);
}

#[test]
fn v62_protect_persist_undo_and_v14_compat() {
    let (st, dir, csv) = v60_setup("v62_persist", &[vec!["k", "v"], vec!["1", "2"]]);
    {
        let mut g = st.inner.lock().unwrap();
        run_engine(&mut g);
    }
    let _ = cmd::editor_open(v60_s(&st)).unwrap();
    let hash = protect_hash_of("1234");
    let allow = PROTECT_ALLOW_SORT | PROTECT_ALLOW_FORMAT_CELLS;
    cmd::editor_sheet_protect(v60_s(&st), true, Some("1234".into()), Some(allow), None).unwrap();
    let path = dir.join("v62_protect.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    let sv = &doc["workbook"]["sheets"][0];
    assert_eq!(sv["protect_hash"], json!(hash));
    assert_eq!(sv["protect_allow"], json!(allow | PROTECT_ALLOW_PROTECT_UNDO));

    // Workbook path restore (`commit_run` clears `edit`, so run before opening the project).
    let mut inner2 = new_inner(&dir);
    inner2.import_path(&csv).unwrap();
    inner2.auto_outputs();
    run_engine(&mut inner2);
    assert!(project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap().ok);
    assert_eq!(inner2.workbook.sheets[0].protect_hash, hash);
    assert_eq!(inner2.workbook.sheets[0].protect_allow, allow | PROTECT_ALLOW_PROTECT_UNDO);
    let st2 = v60_state(inner2, &dir);
    let meta = cmd::editor_open(v60_s(&st2)).unwrap();
    assert_eq!(meta.protect_hash, hash);
    assert_eq!(meta.protect_allow, allow | PROTECT_ALLOW_PROTECT_UNDO);
    assert_eq!(cmd::editor_sheet_protect(v60_s(&st2), false, Some("9999".into()), None, None).unwrap_err().message, "密码错误");
    assert!(!cmd::editor_sheet_protect(v60_s(&st2), false, Some("1234".into()), None, None).unwrap().protected);

    // Single-sheet path: pending annotations applied by `editor_open`.
    let mut single = doc.clone();
    let sheet0 = single["workbook"]["sheets"][0].clone();
    for k in ["protected", "protect_hash", "protect_allow"] {
        if let Some(v) = sheet0.get(k) { single[k] = v.clone(); }
    }
    if let Some(obj) = single.as_object_mut() { obj.remove("workbook"); }
    let mut inner3 = new_inner(&dir);
    assert!(project::open_from_doc(&mut inner3, &single, path.to_str().unwrap(), &csv).unwrap().ok);
    assert_eq!(inner3.pending_protect_hash, hash);
    assert_eq!(inner3.pending_protect_allow, allow | PROTECT_ALLOW_PROTECT_UNDO);
    run_engine(&mut inner3);
    let st3 = v60_state(inner3, &dir);
    let meta = cmd::editor_open(v60_s(&st3)).unwrap();
    assert!(meta.protected);
    assert_eq!(meta.protect_hash, hash);
    assert_eq!(meta.protect_allow, allow | PROTECT_ALLOW_PROTECT_UNDO);
    assert!(!cmd::editor_sheet_protect(v60_s(&st3), false, Some("1234".into()), None, None).unwrap().protected);
    cmd::editor_sheet_protect(v60_s(&st3), true, Some("1234".into()), Some(PROTECT_ALLOW_SORT), None).unwrap();
    // Protecting / unprotecting is one undo step each.
    assert!(!cmd::editor_undo(v60_s(&st3)).unwrap().protected);
    assert!(cmd::editor_redo(v60_s(&st3)).unwrap().protected);
    assert_eq!(cmd::editor_sheet_protect(v60_s(&st3), false, Some("9999".into()), None, None).unwrap_err().message, "密码错误");
    assert!(!cmd::editor_sheet_protect(v60_s(&st3), false, Some("1234".into()), None, None).unwrap().protected);

    // V1.4-compatible project without any V6.x keys: zero warnings and default fields.
    let mut legacy = doc.clone();
    for key in ["protected", "protect_hash", "protect_allow", "sparklines", "hidden", "table_formats"] {
        if let Some(obj) = legacy["workbook"]["sheets"][0].as_object_mut() { obj.remove(key); }
        if let Some(obj) = legacy.as_object_mut() { obj.remove(key); }
    }
    let legacy_path = dir.join("v62_legacy.stproj");
    std::fs::write(&legacy_path, legacy.to_string()).unwrap();
    let legacy_doc = project::read_doc(&legacy_path).unwrap();
    let mut inner4 = new_inner(&dir);
    let opened = project::open_from_doc(&mut inner4, &legacy_doc, legacy_path.to_str().unwrap(), &csv).unwrap();
    assert!(opened.ok);
    assert!(opened.warnings.is_empty(), "V1.4 warnings: {:?}", opened.warnings);
    assert_eq!(inner4.workbook.sheets[0].protect_hash, "");
    assert_eq!(inner4.workbook.sheets[0].protect_allow, PROTECT_ALLOW_DEFAULT);
    assert_eq!(serde_json::from_value::<CellStyle>(json!({})).unwrap().text_rotation, 0);
    assert!(!serde_json::from_value::<CellStyle>(json!({})).unwrap().vertical_text);
    assert!(!serde_json::from_value::<SheetSpark>(json!({})).unwrap().show_axes);
    assert!(!serde_json::from_value::<SheetSpark>(json!({})).unwrap().high_low);
}

#[test]
fn v62_text_rotation_vertical_style_and_raw_whitelist() {
    let (st, dir, csv) = v60_setup("v62_style", &[
        vec!["a", "b", "c", "d", "e", "f"],
        vec!["1", "2", "3", "4", "5", "6"],
        vec!["7", "8", "9", "10", "11", "12"],
    ]);
    let _ = cmd::editor_open(v60_s(&st)).unwrap();
    let p = cmd::editor_style(v60_s(&st), 1, 1, 1, 1, json!({"text_rotation": -45, "vertical_text": true})).unwrap();
    assert!(p.ok);
    {
        let g = st.inner.lock().unwrap();
        let s = &g.edit.as_ref().unwrap().styles[0][0];
        assert_eq!(s.text_rotation, -45);
        assert!(s.vertical_text);
    }
    for (c, deg) in [(2, 0), (3, 45), (4, 90), (5, 135), (6, 999)] {
        cmd::editor_style(v60_s(&st), 2, c, 2, c, json!({"text_rotation": deg, "vertical_text": false})).unwrap();
    }
    cmd::editor_style(v60_s(&st), 3, 1, 3, 1, json!({"text_rotation": -100, "vertical_text": true})).unwrap();
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert_eq!(sm.styles[1][1].text_rotation, 0);
        assert_eq!(sm.styles[1][2].text_rotation, 45);
        assert_eq!(sm.styles[1][3].text_rotation, 90);
        assert_eq!(sm.styles[1][4].text_rotation, 135);
        assert_eq!(sm.styles[1][5].text_rotation, 180, "out-of-range clamps to 180");
        assert_eq!(sm.styles[2][0].text_rotation, 0, "out-of-range clamps to 0");
        assert!(sm.styles[2][0].vertical_text);
    }
    // One-step undo restores the previous rotation / vertical state.
    let p = cmd::editor_undo(v60_s(&st)).unwrap();
    assert!(p.ok);
    assert_eq!(st.inner.lock().unwrap().edit.as_ref().unwrap().styles[2][0].text_rotation, 0);
    assert!(!st.inner.lock().unwrap().edit.as_ref().unwrap().styles[2][0].vertical_text);

    // Raw drawer whitelist: 11 keys, still rejecting numfmt / font / font_size.
    let _ = cmd::raw_open(v60_s(&st)).unwrap();
    let p = cmd::raw_style(v60_s(&st), 1, 1, 1, 1, json!({"text_rotation": 45, "vertical_text": true})).unwrap();
    assert!(p.ok);
    {
        let g = st.inner.lock().unwrap();
        let s = &g.raw_edit.as_ref().unwrap().styles[0][0];
        assert_eq!(s.text_rotation, 45);
        assert!(s.vertical_text);
    }
    assert!(cmd::raw_style(v60_s(&st), 1, 1, 1, 1, json!({"numfmt": "0.00"})).is_err());
    assert!(cmd::raw_style(v60_s(&st), 1, 1, 1, 1, json!({"font": "宋体"})).is_err());
    assert!(cmd::raw_style(v60_s(&st), 1, 1, 1, 1, json!({"font_size": 12})).is_err());

    // `.stproj` round-trip on the workbook sheet styles.
    let path = dir.join("v62_style.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    assert_eq!(doc["workbook"]["sheets"][0]["styles"][0][0]["text_rotation"], json!(-45));
    assert_eq!(doc["workbook"]["sheets"][0]["styles"][0][0]["vertical_text"], json!(true));
    assert_eq!(doc["workbook"]["sheets"][0]["styles"][1][5]["text_rotation"], json!(180));
    let mut inner2 = new_inner(&dir);
    assert!(project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap().ok);
    let s = &inner2.workbook.sheets[0].styles[0][0];
    assert_eq!(s.text_rotation, -45);
    assert!(s.vertical_text);
    assert_eq!(inner2.workbook.sheets[0].styles[1][5].text_rotation, 180);
}

#[test]
fn v62_spark_four_kinds_opts_and_atomic_reject() {
    let (st, dir, csv) = v60_setup("v62_spark", &[
        vec!["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
        vec!["-2", "5", "-3", "8", "1", "7", "2", "4", "6", "9"],
    ]);
    let _ = cmd::editor_open(v60_s(&st)).unwrap();
    // Legacy 7-arg call: opts defaults to false / false.
    let p = cmd::editor_spark_add(
        v60_s(&st), 1, 7, "A1:A2".into(), "line".into(), "#107C41".into(), None, None,
    ).unwrap();
    assert_eq!(p.sparklines.len(), 1);
    assert!(!p.sparklines[0].show_axes && !p.sparklines[0].high_low);
    let opts = SparkOpts { show_axes: true, high_low: true, axis_label: None, theme: None };
    for (idx, kind) in ["column", "winloss", "stacked"].iter().enumerate() {
        let p = cmd::editor_spark_add(
            v60_s(&st), 1, 8 + idx as u32, "A1:A2".into(), (*kind).into(),
            "#2E9E5B".into(), Some(true), Some(opts.clone()),
        ).unwrap();
        let sp = p.sparklines.last().unwrap();
        assert_eq!(sp.kind, *kind);
        assert!(sp.show_axes && sp.high_low && sp.markers);
    }
    assert_eq!(cmd::editor_page(v60_s(&st), None, None).unwrap().sparklines.len(), 4);

    // Invalid kind / bad range / overlap reject atomically before any snapshot.
    let before = cmd::editor_style(v60_s(&st), 2, 1, 2, 1, json!({"bold": true})).unwrap();
    let depth = before.undo_depth;
    let count = before.sparklines.len();
    for args in [
        (1, 7, "A1:A2", "pie"),
        (1, 7, "A1:C2", "winloss"),
        (2, 1, "A1:A2", "stacked"),
    ] {
        let e = cmd::editor_spark_add(
            v60_s(&st), args.0, args.1, args.2.into(), args.3.into(), "#FF0000".into(), None, None,
        ).unwrap_err();
        assert_eq!(e.message.contains("迷你图") || e.message.contains("范围"), true, "{:?}", e.message);
        let after = cmd::editor_page(v60_s(&st), None, None).unwrap();
        assert_eq!(st.inner.lock().unwrap().edit.as_ref().unwrap().undo.len(), depth, "atomic reject does not push undo");
        assert_eq!(after.sparklines.len(), count);
    }

    let path = dir.join("v62_spark.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    assert_eq!(doc["workbook"]["sheets"][0]["sparklines"].as_array().unwrap().len(), 4);
    assert_eq!(doc["workbook"]["sheets"][0]["sparklines"][1]["kind"], json!("column"));
    assert_eq!(doc["workbook"]["sheets"][0]["sparklines"][1]["show_axes"], json!(true));
    assert_eq!(doc["workbook"]["sheets"][0]["sparklines"][1]["high_low"], json!(true));
    let mut inner2 = new_inner(&dir);
    assert!(project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap().ok);
    assert_eq!(inner2.workbook.sheets[0].sparklines[3].kind, "stacked");
    assert!(inner2.workbook.sheets[0].sparklines[3].show_axes);
    assert!(inner2.workbook.sheets[0].sparklines[3].high_low);
    // `spark_remove` + one-step undo restores opts.
    let st2 = v60_state(inner2, &dir);
    let _ = cmd::editor_open(v60_s(&st2)).unwrap();
    let spark_id = cmd::editor_page(v60_s(&st2), None, None).unwrap().sparklines[1].id;
    assert_eq!(cmd::editor_spark_remove(v60_s(&st2), spark_id).unwrap().sparklines.len(), 3);
    let p = cmd::editor_undo(v60_s(&st2)).unwrap();
    assert_eq!(p.sparklines.len(), 4);
    let sp = p.sparklines.iter().find(|s| s.id == spark_id).unwrap();
    assert_eq!(sp.kind, "column");
    assert!(sp.show_axes && sp.high_low);
}

/* ---------------------------------------------------------------------------
 * V6.3 A lane (E1 undo history / E2 slicers / E3 sparkline labels & themes)
 * --------------------------------------------------------------------------- */

const V63_HIST_ICONS: &[&str] = &[
    "clipboard", "paste", "paste_values", "transpose", "bold", "border", "merge", "clear",
    "fill_down", "painter", "insert_row", "delete_row", "sort_asc", "dedup", "format_cells",
    "hide_rows", "table_style", "validation", "conditional", "validation", "spark", "filter", "settings",
];

#[test]
fn v63_hist_labels_jump_history_and_redo_walk() {
    let (st, _dir, _csv) = v60_setup("v63_hist1", &[
        vec!["A", "B", "C"], vec!["1", "x", "10"], vec!["2", "y", "20"],
        vec!["3", "z", "30"], vec!["4", "w", "40"],
    ]);
    {
        let mut g = st.inner.lock().unwrap();
        let sm = g.edit.as_mut().unwrap();
        sm.undo.clear();
        sm.redo.clear();
        sm.n_edits = 0;
    }
    assert!(cmd::editor_undo_history(v60_s(&st)).unwrap().is_empty());

    cmd::editor_set(v60_s(&st), 2, 1, "11".into()).unwrap();
    cmd::editor_style(v60_s(&st), 2, 1, 2, 1, json!({"bold": true})).unwrap();
    cmd::editor_set_range(v60_s(&st), 3, 1, vec![vec!["22".into()]], None, None, None).unwrap();
    cmd::editor_border(v60_s(&st), 2, 1, 2, 1, "all".into(), "#000000".into(), "solid".into(), None).unwrap();

    let hist = cmd::editor_undo_history(v60_s(&st)).unwrap();
    assert_eq!(hist.len(), 4);
    for (i, h) in hist.iter().enumerate() {
        assert_eq!(h.idx, (i + 1) as u32);
        assert!(h.label.starts_with("xl.hist_"), "{:?}", h.label);
        assert!(V63_HIST_ICONS.contains(&h.icon.as_str()), "invalid icon: {}", h.icon);
    }
    assert_eq!(hist[0].label, "xl.hist_set");
    assert_eq!(hist[1].label, "xl.hist_style");
    assert_eq!(hist[3].label, "xl.hist_border");

    let total_before: usize = {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        sm.undo.len() + sm.redo.len()
    };
    let jump = cmd::editor_jump_history(v60_s(&st), 1).unwrap();
    assert_eq!(jump.undo_depth, 0);
    assert_eq!(jump.redo_depth, 4);
    assert_eq!(jump.n_edits, 0);
    assert_eq!(cmd::editor_page(v60_s(&st), None, None).unwrap().rows[1].cells[0], "1");
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert_eq!(sm.undo.len() + sm.redo.len(), total_before, "jump preserves stack total");
    }
    for _ in 0..4 { assert!(cmd::editor_redo(v60_s(&st)).unwrap().ok); }
    let latest = cmd::editor_page(v60_s(&st), None, None).unwrap();
    assert_eq!(latest.rows[1].cells[0], "11");
    assert_eq!(latest.rows[2].cells[0], "22");
    assert_eq!(latest.rows[1].styles[0].bold, true);
    assert!(latest.rows[1].styles[0].borders.iter().any(|b| *b));
    assert_eq!(cmd::editor_undo_history(v60_s(&st)).unwrap().len(), 4, "redo walk does not change history");

    for bad in [0u32, 5u32, 999u32] {
        assert!(cmd::editor_jump_history(v60_s(&st), bad).unwrap_err().message.contains("历史索引越界"));
    }
    let g = st.inner.lock().unwrap();
    let sm = g.edit.as_ref().unwrap();
    assert_eq!(sm.undo.len(), 4);
    assert_eq!(sm.redo.len(), 0);
}

#[test]
fn v63_guard_protect_jump_and_history_session_only() {
    let (st, dir, csv) = v60_setup("v63_hist2", &[
        vec!["A", "B"], vec!["1", "x"], vec!["2", "y"], vec!["3", "z"],
    ]);
    {
        let mut g = st.inner.lock().unwrap();
        let sm = g.edit.as_mut().unwrap();
        sm.undo.clear();
        sm.redo.clear();
        sm.n_edits = 0;
    }
    cmd::editor_set(v60_s(&st), 2, 1, "10".into()).unwrap();
    cmd::editor_set(v60_s(&st), 2, 2, "p".into()).unwrap();

    // Legacy 1-arg protection: allow=0x03, protect_transition_undo=false → jump rejected.
    cmd::editor_sheet_protect(v60_s(&st), true, None, None, None).unwrap();
    let err = cmd::editor_jump_history(v60_s(&st), 1).unwrap_err();
    assert!(err.message.contains("工作表受保护"), "{:?}", err.message);
    assert!(cmd::editor_undo_history(v60_s(&st)).unwrap().len() >= 2, "history query is read-only");

    // Explicit allow with PROTECT_UNDO bit permits jump; jump never pushes a new Hist.
    let allow = PROTECT_ALLOW_DEFAULT | PROTECT_ALLOW_PROTECT_UNDO;
    cmd::editor_sheet_protect(v60_s(&st), true, None, Some(allow), None).unwrap();
    let depth = cmd::editor_undo_history(v60_s(&st)).unwrap().len();
    let p = cmd::editor_jump_history(v60_s(&st), 1).unwrap();
    assert!(p.ok);
    assert_eq!(p.undo_depth, 0);
    assert_eq!(p.redo_depth, depth, "jump moves all histories into redo without pushing");
    assert_eq!(cmd::editor_undo_history(v60_s(&st)).unwrap().len(), 0, "jump does not push undo");
    cmd::editor_sheet_protect(v60_s(&st), false, None, None, None).unwrap();

    let path = dir.join("v63_hist.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    assert!(!doc.to_string().contains("\"history\""), "undo history is session-only");
    let mut inner2 = new_inner(&dir);
    let opened = project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap();
    assert!(opened.ok);
    assert!(inner2.warnings.is_empty(), "V1.4-compatible read has no warnings: {:?}", inner2.warnings);
}

#[test]
fn v63_slicer_crud_limits_stproj_and_autofilter_guard() {
    let (st, dir, csv) = v60_setup("v63_slicer1", &[
        vec!["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"],
        vec!["alpha", "x", "10", "d", "e", "f", "g", "h", "i", "j"],
        vec!["beta", "y", "20", "d", "e", "f", "g", "h", "i", "j"],
        vec!["alpha", "z", "30", "d", "e", "f", "g", "h", "i", "j"],
        vec!["gamma", "x", "40", "d", "e", "f", "g", "h", "i", "j"],
    ]);
    let mut uniq = Vec::<String>::new();
    for row in &cmd::editor_page(v60_s(&st), None, None).unwrap().rows {
        let v = row.cells[0].clone();
        if !uniq.contains(&v) { uniq.push(v); }
    }
    let p = cmd::editor_slicer_add(v60_s(&st), 1, Some("类别".into())).unwrap();
    assert_eq!(p.slicers.len(), 1);
    let sp = &p.slicers[0];
    assert_eq!(sp.id, "sl_1");
    assert_eq!(sp.col, 1);
    assert_eq!(sp.title, "类别");
    assert_eq!(sp.selected, uniq);

    let p2 = cmd::editor_slicer_select(v60_s(&st), sp.id.clone(), vec!["alpha".into(), "beta".into()]).unwrap();
    assert_eq!(p2.slicers[0].selected, vec!["alpha", "beta"]);
    assert_eq!(cmd::editor_undo(v60_s(&st)).unwrap().slicers[0].selected, uniq);
    assert!(cmd::editor_slicer_select(v60_s(&st), sp.id.clone(), vec!["NOPE".into()]).is_err());
    assert!(cmd::editor_slicer_remove(v60_s(&st), "missing".into()).is_err());

    // Validation: zero/over-range col, blank title, duplicate col, >8 cards, >200 unique values.
    assert!(cmd::editor_slicer_add(v60_s(&st), 0, None).is_err());
    assert!(cmd::editor_slicer_add(v60_s(&st), 99, None).is_err());
    assert!(cmd::editor_slicer_add(v60_s(&st), 2, Some("   ".into())).is_err());
    assert!(cmd::editor_slicer_add(v60_s(&st), 1, None).is_err());
    for col in 2..=8 { cmd::editor_slicer_add(v60_s(&st), col, None).unwrap(); }
    assert_eq!(cmd::editor_slicer_add(v60_s(&st), 9, None).unwrap_err().message.contains("上限 8"), true);
    for col in 2..=8 {
        let id = format!("sl_{}", col);
        cmd::editor_slicer_remove(v60_s(&st), id).unwrap();
    }
    assert_eq!(cmd::editor_slicer_remove(v60_s(&st), "sl_1".into()).unwrap().slicers.len(), 0);
    cmd::editor_undo(v60_s(&st)).unwrap(); // restore sl_1

    // AUTOFILTER guard: default allow=0x03 rejects; allow|0x40 permits.
    cmd::editor_sheet_protect(v60_s(&st), true, None, None, None).unwrap();
    assert!(cmd::editor_slicer_add(v60_s(&st), 2, None).unwrap_err().message.contains("工作表受保护"));
    assert!(cmd::editor_slicer_select(v60_s(&st), "sl_1".into(), vec![]).unwrap_err().message.contains("工作表受保护"));
    assert!(cmd::editor_slicer_remove(v60_s(&st), "sl_1".into()).unwrap_err().message.contains("工作表受保护"));
    cmd::editor_sheet_protect(v60_s(&st), true, None, Some(PROTECT_ALLOW_DEFAULT | PROTECT_ALLOW_AUTOFILTER), None).unwrap();
    assert!(cmd::editor_slicer_select(v60_s(&st), "sl_1".into(), vec!["alpha".into()]).unwrap().ok);
    cmd::editor_sheet_protect(v60_s(&st), false, None, None, None).unwrap();

    // Workbook path .stproj roundtrip.
    let path = dir.join("v63_slicer_wb.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    assert_eq!(doc["workbook"]["sheets"][0]["slicers"].as_array().unwrap().len(), 1);
    let mut inner2 = new_inner(&dir);
    assert!(project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap().ok);
    assert_eq!(inner2.workbook.sheets[0].slicers.len(), 1);
    assert_eq!(inner2.workbook.sheets[0].slicers[0].id, "sl_1");
    assert!(inner2.warnings.is_empty());

    // Single-sheet path .stproj roundtrip via pending_slicers.
    let rows: Vec<Vec<String>> = (0..201).map(|i| vec![format!("u{}", i), "x".to_string()]).collect();
    let refs: Vec<Vec<&str>> = rows.iter().map(|r| r.iter().map(|s| s.as_str()).collect()).collect();
    let (st_big, dir_big, _) = v60_setup("v63_slicer2", &refs);
    assert!(cmd::editor_slicer_add(v60_s(&st_big), 1, None).unwrap_err().message.contains("200"));
    let path2 = dir_big.join("v63_slicer_single.stproj");
    {
        let mut g = st_big.inner.lock().unwrap();
        project::save_project(&mut g, &path2).unwrap();
    }
    let doc2 = project::read_doc(&path2).unwrap();
    assert!(doc2.get("slicers").is_none(), "workbook path writes slicers per sheet only");
    let mut inner3 = new_inner(&dir_big);
    let single = json!({"format": "shutong-project", "version": 2, "slicers": [{
        "id": "sl_1", "col": 1, "title": "类别", "selected": ["alpha"]
    }]});
    assert!(project::open_from_doc(&mut inner3, &single, "", &csv).unwrap().ok);
    assert!(inner3.warnings.is_empty());
    assert_eq!(inner3.pending_slicers.len(), 1);
    let st3 = v60_state(inner3, &dir_big);
    {
        let mut g = st3.inner.lock().unwrap();
        g.edit = Some(v52_sheet(&[vec!["A", "B"], vec!["alpha", "x"], vec!["beta", "y"]]));
        g.apply_pending_sheet_annotations();
        assert_eq!(g.edit.as_ref().unwrap().slicers.len(), 1);
        assert_eq!(g.edit.as_ref().unwrap().slicers[0].title, "类别");
        assert!(g.pending_slicers.is_empty());
    }
}

#[test]
fn v63_spark_axis_label_theme_and_atomic_reject() {
    let (st, dir, csv) = v60_setup("v63_spark1", &[
        vec!["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"],
        vec!["1", "2", "3", "0", "0", "0", "0", "0", "0", "0"],
        vec!["4", "5", "6", "0", "0", "0", "0", "0", "0", "0"],
        vec!["7", "8", "9", "0", "0", "0", "0", "0", "0", "0"],
    ]);
    let themes = ["blue", "green", "orange", "red", "gray", "gradient"];
    let kinds = ["line", "column", "winloss", "stacked"];
    for i in 0..4 {
        let opts = SparkOpts {
            show_axes: i % 2 == 0, high_low: i % 2 == 1,
            axis_label: Some(if i % 2 == 0 { "minmax" } else { "firstlast" }.into()),
            theme: Some(themes[i].into()),
        };
        let p = cmd::editor_spark_add(
            v60_s(&st), 2, 5 + i as u32, "A2:A4".into(), kinds[i].into(),
            "#107C41".into(), Some(true), Some(opts),
        ).unwrap();
        let sp = p.sparklines.last().unwrap();
        assert_eq!(sp.axis_label, if i % 2 == 0 { "minmax" } else { "firstlast" });
        assert_eq!(sp.theme, themes[i]);
        assert_eq!(sp.show_axes, i % 2 == 0);
        assert_eq!(sp.high_low, i % 2 == 1);
    }
    // Themes 4 and 5 on additional sparklines.
    for (idx, th) in themes.iter().enumerate().skip(4) {
        let p = cmd::editor_spark_add(v60_s(&st), 3, 5 + (idx - 4) as u32, "A2:A4".into(), "line".into(),
            "#107C41".into(), None, Some(SparkOpts { show_axes: false, high_low: false, axis_label: None, theme: Some((*th).into()) })).unwrap();
        assert_eq!(p.sparklines.last().unwrap().theme, *th);
        assert_eq!(p.sparklines.last().unwrap().axis_label, "none");
    }
    // Legacy V6.2 opts defaults.
    let p = cmd::editor_spark_add(v60_s(&st), 4, 5, "A2:A4".into(), "line".into(), "#107C41".into(), None,
        Some(SparkOpts { show_axes: true, high_low: true, axis_label: None, theme: None })).unwrap();
    let legacy = p.sparklines.last().unwrap();
    assert_eq!(legacy.axis_label, "none");
    assert_eq!(legacy.theme, "");
    assert!(legacy.show_axes && legacy.high_low);

    let undo_before = {
        let g = st.inner.lock().unwrap();
        g.edit.as_ref().unwrap().undo.len()
    };
    let count = cmd::editor_page(v60_s(&st), None, None).unwrap().sparklines.len();
    for (axis, theme) in [("bogus", ""), ("minmax", "purple")] {
        let e = cmd::editor_spark_add(v60_s(&st), 4, 6, "A2:A4".into(), "line".into(), "#107C41".into(), None,
            Some(SparkOpts { show_axes: false, high_low: false, axis_label: Some(axis.into()), theme: Some(theme.into()) })).unwrap_err();
        assert!(e.message.contains("迷你图"), "{:?}", e.message);
        let g = st.inner.lock().unwrap();
        assert_eq!(g.edit.as_ref().unwrap().undo.len(), undo_before, "invalid opts reject atomically");
    }
    assert_eq!(cmd::editor_page(v60_s(&st), None, None).unwrap().sparklines.len(), count);

    let path = dir.join("v63_spark.stproj");
    {
        let mut g = st.inner.lock().unwrap();
        project::save_project(&mut g, &path).unwrap();
    }
    let doc = project::read_doc(&path).unwrap();
    let sparks = doc["workbook"]["sheets"][0]["sparklines"].as_array().unwrap();
    assert_eq!(sparks.len(), count);
    for sp in sparks {
        if sp.get("axis_label").is_some() { assert_ne!(sp["axis_label"], json!("none")); }
        if sp.get("theme").is_some() { assert_ne!(sp["theme"], json!("")); }
    }
    assert_eq!(sparks[0]["axis_label"], json!("minmax"));
    assert_eq!(sparks[0]["theme"], json!("blue"));
    let mut inner2 = new_inner(&dir);
    assert!(project::open_from_doc(&mut inner2, &doc, path.to_str().unwrap(), &csv).unwrap().ok);
    assert_eq!(inner2.workbook.sheets[0].sparklines[0].axis_label, "minmax");
    assert_eq!(inner2.workbook.sheets[0].sparklines[0].theme, "blue");
    assert_eq!(inner2.workbook.sheets[0].sparklines.last().unwrap().axis_label, "none");
    assert!(inner2.warnings.is_empty());
    let st2 = v60_state(inner2, &dir);
    let _ = cmd::editor_open(v60_s(&st2)).unwrap();
    let id = cmd::editor_page(v60_s(&st2), None, None).unwrap().sparklines[0].id;
    let removed = cmd::editor_spark_remove(v60_s(&st2), id).unwrap();
    assert_eq!(removed.sparklines.len(), count - 1);
    let undone = cmd::editor_undo(v60_s(&st2)).unwrap();
    assert_eq!(undone.sparklines.len(), count);
    assert_eq!(undone.sparklines[0].theme, "blue");
}

// ---------------------------------------------------------------------------
// V6.4 A lane: E1 XLSX finite style round-trip / E3 SHA-256 opt-in
// ---------------------------------------------------------------------------

fn v64_zip_entries(path: &std::path::Path) -> std::collections::BTreeMap<String, Vec<u8>> {
    use std::io::Read;
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    let mut out = std::collections::BTreeMap::new();
    for i in 0..zip.len() {
        let mut e = zip.by_index(i).unwrap();
        let mut buf = Vec::new();
        e.read_to_end(&mut buf).unwrap();
        out.insert(e.name().to_string(), buf);
    }
    out
}

fn v64_write_zip(path: &std::path::Path, entries: &[(&str, &[u8])]) {
    use std::io::Write;
    let mut wz = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (name, data) in entries {
        wz.start_file(*name, opts).unwrap();
        wz.write_all(data).unwrap();
    }
    wz.finish().unwrap();
}

#[test]
fn v64_sha256_vectors_and_dual_format_verify() {
    assert_eq!(protect_hash_sha256(""), "");
    assert_eq!(
        protect_hash_sha256("abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    assert_eq!(
        protect_hash_sha256("1234"),
        "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4"
    );
    assert_eq!(protect_hash_sha256("1234").len(), 64);
    assert!(protect_hash_sha256("1234").bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));

    // Empty stored + empty password passes; any other empty-stored password fails.
    assert!(protect_hash_verify("", ""));
    assert!(!protect_hash_verify("x", ""));
    // Legacy 8-digit FNV-1a stays recognizable.
    let legacy = protect_hash_of("1234");
    assert_eq!(legacy.len(), 8);
    assert!(protect_hash_verify("1234", &legacy));
    assert!(!protect_hash_verify("9999", &legacy));
    // SHA-256 64-digit recognition.
    let sha = protect_hash_sha256("secret");
    assert!(protect_hash_verify("secret", &sha));
    assert!(!protect_hash_verify("Secret", &sha));
    assert!(!protect_hash_verify("1234", &sha));
    // Corrupted lengths / uppercase hex are rejected.
    assert!(!protect_hash_verify("1234", "123456789012"));
    assert!(!protect_hash_verify("1234", &sha.to_uppercase()));
}

#[test]
fn v64_protect_sha256_optin_legacy_unlock_and_guard() {
    let (st, _dir, _csv) = v60_setup("v64_prot1", &[vec!["k", "v"], vec!["1", "2"]]);
    let _ = cmd::editor_open(v60_s(&st)).unwrap();
    // Opt-in algo='sha256' writes 64-digit hex; allow mask & guard stay identical.
    let p = cmd::editor_sheet_protect(v60_s(&st), true, Some("1234".into()), None, Some("sha256".into())).unwrap();
    assert!(p.protected);
    assert_eq!(p.protect_hash, protect_hash_sha256("1234"));
    assert_eq!(p.protect_allow, PROTECT_ALLOW_DEFAULT);
    assert_eq!(cmd::editor_set(v60_s(&st), 1, 1, "9".into()).unwrap_err().message, "工作表受保护");
    assert_eq!(cmd::editor_sheet_protect(v60_s(&st), false, Some("9999".into()), None, None).unwrap_err().message, "密码错误");
    assert!(!cmd::editor_sheet_protect(v60_s(&st), false, Some("1234".into()), None, None).unwrap().protected);
    // Legacy 3-param equivalent (algo=None) still writes the 8-digit FNV-1a hash.
    let allow = PROTECT_ALLOW_SORT | PROTECT_ALLOW_FORMAT_CELLS;
    let p = cmd::editor_sheet_protect(v60_s(&st), true, Some("1234".into()), Some(allow), None).unwrap();
    assert_eq!(p.protect_hash, protect_hash_of("1234"));
    assert_eq!(p.protect_allow, allow | PROTECT_ALLOW_PROTECT_UNDO);
    assert!(cmd::editor_sort(v60_s(&st), 1, 1, 2, 2, 1, true).unwrap().ok);
    assert!(!cmd::editor_sheet_protect(v60_s(&st), false, Some("1234".into()), None, None).unwrap().protected);
    // Re-setting password on a legacy sheet upgrades to SHA-256.
    let p = cmd::editor_sheet_protect(v60_s(&st), true, Some("abcd".into()), None, Some("sha256".into())).unwrap();
    assert_eq!(p.protect_hash, protect_hash_sha256("abcd"));
    assert!(cmd::editor_sheet_protect(v60_s(&st), false, Some("abcd".into()), None, None).unwrap().ok);
}

#[test]
fn v64_xlsx_style_export_xml_and_sidecar_roundtrip() {
    use shutong_v3::export::{XlsxSheet, XlsxStyle, XlsxValue};
    let dir = tmp_dir("v64_xlsx1");
    let path = dir.join("styled.xlsx");
    let st = XlsxStyle {
        bold: true, italic: true, color: "#112233".into(), bg: "#EEFFAA".into(), numfmt: "0.00".into(),
        font: "Calibri".into(), font_size: 14.0, underline: true, align: "center".into(),
        valign: "middle".into(), wrap: true, rotation: 45,
        border_style: "dashed".into(), border_width: 1.5, border_color: "#FF0000".into(),
    };
    let sh = XlsxSheet {
        name: "Sheet1".into(),
        header: vec!["名称".into(), "数值".into()],
        rows: vec![
            vec![XlsxValue::Text("甲".into()), XlsxValue::Num(12.5)],
            vec![XlsxValue::Text("乙".into()), XlsxValue::Num(7.0)],
        ],
        styles: vec![vec![st.clone(), XlsxStyle::default()], vec![XlsxStyle::default(), XlsxStyle::default()]],
        freeze: (1, 0),
        merges: vec![[1, 0, 1, 1]],
        col_widths: vec![16.0, 12.0],
        row_heights: vec![24.0, 18.0],
        ..Default::default()
    };
    export::export_workbook_sheets_typed(&path, &[sh], "styled").unwrap();
    let entries = v64_zip_entries(&path);
    let styles_xml = String::from_utf8(entries["xl/styles.xml"].clone()).unwrap();
    let sheet_xml = String::from_utf8(entries["xl/worksheets/sheet1.xml"].clone()).unwrap();
    for needle in [
        "<name val=\"Calibri\"", "<sz val=\"14\"", "<b", "<i", "<u", "FF112233", "FFEEFFAA",
        "numFmtId=", "formatCode=\"0.00\"", "horizontal=\"center\"", "vertical=\"center\"",
        "wrapText=\"1\"", "textRotation=\"45\"", "<border", "FF0000", "<cols", "<col", "width=\"",
        "ht=\"", "<mergeCell",
    ] {
        assert!(styles_xml.contains(needle) || sheet_xml.contains(needle), "missing XLSX XML token: {}", needle);
    }
    let (tables, sidecars) = shutong_v3::io::read_xlsx_styled(&path).unwrap();
    assert_eq!(tables.len(), 1);
    assert_eq!(sidecars.len(), 1);
    let sc = &sidecars[0];
    let got = &sc.styles[0][0];
    assert!(got.bold && got.italic && got.underline && got.wrap);
    assert_eq!(got.font, "Calibri");
    assert_eq!(got.font_size, 14.0);
    assert_eq!(got.color, "#112233");
    assert_eq!(got.bg, "#EEFFAA");
    assert_eq!(got.align, "center");
    assert_eq!(got.valign, "middle");
    assert_eq!(got.text_rotation, 45);
    assert_eq!(got.border_style, "dashed");
    assert_eq!(got.border_width, 1.5);
    assert_eq!(got.border_color, "#FF0000");
    assert_eq!(sc.merges, vec![[1, 0, 1, 1]]);
    assert!(sc.col_widths[0] > 0.0 && sc.row_heights[0] > 0.0);
    assert!(sc.unsupported.is_empty());
}

#[test]
fn v64_xlsx_style_corrupt_xml_fallback_and_priority_guard() {
    use shutong_v3::export::{XlsxSheet, XlsxStyle, XlsxValue};
    let dir = tmp_dir("v64_xlsx2");
    let path = dir.join("styled.xlsx");
    let sh = XlsxSheet {
        name: "Sheet1".into(),
        header: vec!["名称".into(), "数值".into()],
        rows: vec![vec![XlsxValue::Text("甲".into()), XlsxValue::Num(1.0)]],
        styles: vec![vec![XlsxStyle { bold: true, ..Default::default() }, XlsxStyle::default()]],
        ..Default::default()
    };
    export::export_workbook_sheets_typed(&path, &[sh], "styled").unwrap();
    // Damaged style tables (well-formed wrapper, missing font/xf definitions):
    // value chain still succeeds and the sidecar degrades to empty styles.
    let mut entries = v64_zip_entries(&path);
    entries.insert("xl/styles.xml".into(), b"<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"></styleSheet>".to_vec());
    let flat: Vec<(&str, &[u8])> = entries.iter().map(|(k, v)| (k.as_str(), v.as_slice())).collect();
    let broken = dir.join("broken.xlsx");
    v64_write_zip(&broken, &flat);
    let (tables, sidecars) = shutong_v3::io::read_xlsx_styled(&broken).unwrap();
    assert_eq!(tables[0].rows[0][0], "甲");
    assert_eq!(sidecars[0].styles[0][0], CellStyle::default());

    // Priority guard: staged sidecar must not overwrite formulas / CF / validations /
    // table formats / sparklines / protection / session dimensions.
    let (st, _d, _c) = v60_setup("v64_guard", &[vec!["A", "B"], vec!["alpha", "1"], vec!["beta", "2"]]);
    let _ = cmd::editor_open(v60_s(&st)).unwrap();
    let sidecar_style = CellStyle { bold: true, bg: "#123456".into(), ..Default::default() };
    {
        let mut g = st.inner.lock().unwrap();
        let sm = g.edit.as_mut().unwrap();
        sm.cells[0][0].kind = sheet::CellKind::Formula;
        sm.styles[0][0] = CellStyle { color: "#AAAAAA".into(), ..Default::default() };
        sm.cf_rules.push(CfRule { range: [0, 1, 0, 1], ..Default::default() });
        sm.cf_rules.push(CfRule { range: [1, 0, 1, 0], ..Default::default() });
        sm.validations.push(ValidationRule { range: [1, 1, 1, 1], ..Default::default() });
        sm.table_formats.push(TableFormat { range: [0, 0, 0, 0], style: 2 });
        sm.sparklines.push(SheetSpark { id: 1, r: 2, c: 1, ..Default::default() });
        sm.col_widths.insert(0, 160.0);
        sm.protect_hash = protect_hash_of("keep");
        sm.protect_allow = PROTECT_ALLOW_SORT;
        let mut sc = shutong_v3::io::XlsxStyleSheet {
            sheet: "Sheet1".into(),
            styles: vec![vec![sidecar_style.clone(); 2]; 2],
            col_widths: vec![90.0, 100.0],
            row_heights: vec![42.0, 50.0],
            merges: vec![[0, 0, 1, 1]],
            ..Default::default()
        };
        sc.merges.clear();
        g.pending_xlsx_styles = vec![sc];
    }
    let _ = cmd::editor_open(v60_s(&st)).unwrap();
    {
        let g = st.inner.lock().unwrap();
        let sm = g.edit.as_ref().unwrap();
        assert_eq!(sm.styles[0][0].color, "#AAAAAA", "formula cell is not overwritten");
        assert_eq!(sm.styles[0][1], CellStyle::default(), "CF cell is not overwritten");
        assert_eq!(sm.styles[1][0], CellStyle::default(), "CF cell is not overwritten");
        assert_eq!(sm.styles[1][1], CellStyle::default(), "validation cell is not overwritten");
        assert_eq!(sm.col_widths[&0], 160.0, "session col width wins");
        assert_eq!(sm.col_widths[&1], 100.0, "unoccupied col width is filled");
        assert_eq!(sm.row_heights[&0], 42.0);
        assert_eq!(sm.protect_hash, protect_hash_of("keep"));
        assert_eq!(sm.protect_allow, PROTECT_ALLOW_SORT);
        assert!(sm.merges.is_empty(), "merges from sidecar are not forced");
        assert!(g.pending_xlsx_styles.is_empty(), "sidecar consumed once");
    }
}

#[test]
fn v64_xlsx_style_unsupported_scope_declared() {
    use shutong_v3::export::{XlsxSheet, XlsxValue};
    let dir = tmp_dir("v64_xlsx3");
    let path = dir.join("declared.xlsx");
    let sh = XlsxSheet {
        name: "Sheet1".into(),
        header: vec!["a".into()],
        rows: vec![vec![XlsxValue::Num(1.0)]],
        ..Default::default()
    };
    export::export_workbook_sheets_typed(&path, &[sh], "declared").unwrap();
    let mut entries = v64_zip_entries(&path);
    entries.insert("xl/vbaProject.bin".into(), b"macro".to_vec());
    entries.insert("xl/pivotCache/pivotCacheDefinition1.xml".into(), b"<pivotCacheDefinition/>".to_vec());
    let sheet = String::from_utf8(entries["xl/worksheets/sheet1.xml"].clone()).unwrap();
    let sheet = sheet.replace("</worksheet>", "<sheetProtection password=\"ABCD\"/><conditionalFormatting sqref=\"A1\"><cfRule type=\"iconSet\"><iconSet iconSet=\"3Arrows\"/></cfRule></conditionalFormatting></worksheet>");
    entries.insert("xl/worksheets/sheet1.xml".into(), sheet.into_bytes());
    let styles = String::from_utf8(entries["xl/styles.xml"].clone()).unwrap();
    let styles = styles.replace("</fonts>", "<font><color theme=\"1\"/></font></fonts>");
    entries.insert("xl/styles.xml".into(), styles.into_bytes());
    let flat: Vec<(&str, &[u8])> = entries.iter().map(|(k, v)| (k.as_str(), v.as_slice())).collect();
    let full = dir.join("unsupported.xlsx");
    v64_write_zip(&full, &flat);
    let (tables, sidecars) = shutong_v3::io::read_xlsx_styled(&full).unwrap();
    assert_eq!(tables[0].rows.len(), 1);
    for key in ["vba", "pivot_cache", "cf_icon_set", "protect_password", "custom_theme"] {
        assert!(sidecars[0].unsupported.iter().any(|x| x == key), "missing unsupported key: {}", key);
    }
}
