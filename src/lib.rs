//! 数统 V3.0 (Aurora) — Rust + Tauri 2 application library.

/// Single source of truth for the displayed version (comes from `Cargo.toml`, currently 5.1.0).
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
/// Product codename shown in `--version` / the status bar.
pub const APP_CODENAME: &str = "Aurora";

pub mod algo;
pub mod algo_ext;
pub mod algo_ext2;
pub mod algo_ext3;
pub mod algo_ext4;
pub mod algo_ext5;
pub mod algo_meta;
pub mod algo_metrics;
pub mod chart;
pub mod chart_ext;
pub mod clean;
pub mod cmd;
pub mod conv;
pub mod custom_algo;
pub mod dist;
pub mod engine;
pub mod error;
pub mod export;
pub mod formula;
pub mod io;
pub mod mathx;
pub mod model;
pub mod pdf;
pub mod prefs;
pub mod project;
pub mod recent;
pub mod sampler;
pub mod selftest;
pub mod sens;
pub mod sheet;
pub mod state;
pub mod stats;

use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

/// Launch the Tauri application.
pub fn run(guismoke: bool) {
    let prefs_dir = prefs::prefs_dir();
    let settings = prefs::load_settings(&prefs_dir);
    let custom = prefs::load_custom_metrics(&prefs_dir);
    let custom_algos = prefs::load_custom_algos(&prefs_dir);
    let inner = state::AppInner::new(settings, custom, custom_algos, prefs_dir.clone());
    let app_state = state::AppState {
        inner: Arc::new(Mutex::new(inner)),
        cancel: Arc::new(AtomicBool::new(false)),
        running: Arc::new(AtomicBool::new(false)),
        prefs_dir,
        selftest: false,
        guismoke,
    };

    if guismoke {
        // 25 s watchdog: GUI smoke must report within the deadline (matches README / --guismoke docs).
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_secs(25));
            {
                use std::io::Write;
                let mut out = std::io::stdout();
                let _ = writeln!(out, "GUISMOKE FAIL: timeout");
                let _ = out.flush();
            }
            std::process::exit(2);
        });
    }

    let builder = tauri::Builder::default()
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            cmd::app_info,
            cmd::get_settings,
            cmd::set_settings,
            cmd::import_file,
            cmd::list_datasets,
            cmd::select_dataset,
            cmd::get_schema,
            cmd::update_column,
            cmd::rename_column,
            cmd::delete_column,
            cmd::bulk_columns,
            cmd::get_preview,
            cmd::get_model,
            cmd::set_model,
            cmd::fit_preview,
            cmd::validate_formula,
            cmd::list_algorithms,
            cmd::get_algorithm_meta,
            cmd::validate_algorithm,
            cmd::save_custom_algorithm,
            cmd::delete_custom_algorithm,
            cmd::test_custom_algorithm,
            cmd::set_default_algorithm,
            cmd::list_metrics,
            cmd::algo_metrics_catalog,
            cmd::set_params,
            cmd::list_custom_metrics,
            cmd::validate_custom_metric,
            cmd::save_custom_metric,
            cmd::delete_custom_metric,
            cmd::precheck,
            cmd::run_simulation,
            cmd::cancel_run,
            cmd::get_results,
            cmd::get_diagnostics,
            cmd::save_project,
            cmd::open_project,
            cmd::relocate_data,
            cmd::abort_open_project,
            cmd::export_results,
            cmd::export_edited,
            cmd::export_workbook_xlsx,
            cmd::pick_directory,
            cmd::pick_file,
            cmd::default_export_name,
            cmd::chart_catalog,
            cmd::chart_source_meta,
            cmd::chart_data,
            cmd::save_chart_export,
            cmd::export_chart_csv,
            cmd::editor_open,
            cmd::editor_page,
            cmd::editor_set,
            cmd::editor_set_range,
            cmd::editor_clear_range,
            cmd::editor_fill,
            cmd::editor_style,
            cmd::editor_merge,
            cmd::editor_insert_rows,
            cmd::editor_delete_rows,
            cmd::editor_insert_cols,
            cmd::editor_delete_cols,
            cmd::editor_sort,
            cmd::editor_sort_multi,
            cmd::editor_find,
            cmd::editor_find_adv,
            cmd::editor_replace_all,
            cmd::editor_replace_adv,
            cmd::editor_col_width,
            cmd::editor_row_height,
            cmd::editor_autofit_col,
            cmd::editor_autofit_row,
            cmd::editor_dimensions_reset,
            cmd::editor_comment_set,
            cmd::editor_link_set,
            cmd::editor_undo,
            cmd::editor_redo,
            cmd::editor_apply,
            cmd::editor_revert,
            cmd::editor_close,
            cmd::smoke_report,
            cmd::quit_app,
            // V3.6 additions
            cmd::recent_projects,
            cmd::recent_remove,
            cmd::recent_clear,
            cmd::export_pdf_report,
            cmd::open_draw_window,
            cmd::editor_freeze,
            cmd::editor_cf_add,
            cmd::editor_cf_clear,
            cmd::editor_cf_remove,
            cmd::editor_cf_move,
            cmd::editor_format_painter,
            // V3.6 extended (raw-data editor, auto cleaning, manual drawing window)
            cmd::raw_open,
            cmd::raw_page,
            cmd::raw_set,
            cmd::raw_set_range,
            cmd::raw_clear_range,
            cmd::raw_fill,
            cmd::raw_insert_rows,
            cmd::raw_delete_rows,
            cmd::raw_insert_cols,
            cmd::raw_delete_cols,
            cmd::raw_rename_col,
            cmd::raw_sort,
            cmd::raw_find,
            cmd::raw_replace_all,
            cmd::raw_undo,
            cmd::raw_redo,
            cmd::raw_apply,
            cmd::raw_close,
            cmd::clean_scan,
            cmd::clean_apply,
            cmd::save_draw_project,
            cmd::open_draw_project,
            cmd::draw_pick_image,
            // V3.8 additions
            cmd::editor_border,
            cmd::editor_validation_add,
            cmd::editor_validation_clear,
            // V3.9 SH1 additions
            cmd::raw_style,
            cmd::raw_border,
            cmd::raw_validation_add,
            cmd::raw_validation_clear,
            cmd::raw_freeze,
            // V4.3 X3 raw CF parity
            cmd::raw_cf_add,
            cmd::raw_cf_clear,
            // V4.4 F1 raw single-rule CF management
            cmd::raw_cf_remove,
            cmd::raw_cf_move,
            // V5.1 M6 workbook shell
            cmd::sheet_add,
            cmd::sheet_remove,
            cmd::sheet_rename,
            cmd::sheet_switch,
            cmd::sheet_copy,
            cmd::sheet_move,
            // V5.3 M4 defined names
            cmd::name_add,
            cmd::name_remove,
            cmd::name_list,
            // V6.0 Excel capabilities (E1 / E3 / E6 / E7)
            cmd::editor_remove_duplicates,
            cmd::raw_remove_duplicates,
            cmd::sheet_set_color,
            cmd::editor_sheet_protect,
            cmd::editor_spark_add,
            cmd::editor_spark_remove,
            // V6.1 Excel capabilities (E1 / E2 / E3)
            cmd::editor_hidden_set,
            cmd::raw_hidden_set,
            cmd::editor_table_style_set,
            cmd::raw_table_style_set,
            // V6.3 A lane (E1 undo history / E2 slicers)
            cmd::editor_undo_history,
            cmd::editor_jump_history,
            cmd::editor_slicer_add,
            cmd::editor_slicer_remove,
            cmd::editor_slicer_select,
        ]);

    if let Err(e) = builder.run(tauri::generate_context!()) {
        eprintln!("数统 V3 启动失败：{}", e);
        std::process::exit(1);
    }
}
