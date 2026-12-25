# 数统 V3.0 — 前端 ↔ Rust 命令契约（api_contracts，简版）

> 真源：`src/cmd/*.rs` 的 `#[tauri::command]`。本文档为工程师契约，字段名即 JSON 键名。
> 全局约定：
> 1. 所有命令返回 `Result<T, AppError>`；`AppError` 序列化为 `{ "code": "E_XXX", "message": "中文可读", "detail": "可选英文细节" }`。前端只显示 `message`，`detail` 放可展开「详情」。
> 2. 大量数组绝不整包下发：样本数组（`Vec<f64>` × n_trials）永远留在 Rust；前端只拿「行/指标/分箱/网格（每序列 ≤ 400 点）」。
> 3. Tauri 2 全局对象：`window.__TAURI__.core.invoke` / `window.__TAURI__.event.listen` / `window.__TAURI__.webview.getCurrentWebview()`；`tauri.conf.json` 必须 `app.withGlobalTauri = true`（无打包器，不能 import npm 包）。
> 4. 所有重活命令一律 `async fn` + `tauri::async_runtime::spawn_blocking`（Tauri 2 同步命令跑在主线程，会卡界面）。
> 5. 取消：`AppState.cancel: Arc<AtomicBool>`；`run_simulation` 在每 2048 次迭代检查一次。
> 6. 事件（`app.emit`）：`run_progress { phase, done, total, pct }`（节流 50ms）、`state_stale { stale, reason }`。

## 错误码表

| code | 含义 | 何时 |
|---|---|---|
| `E_IMPORT` | 导入/解析失败 | 空文件、无表头、编码乱码、xlsx 损坏、（.xls 不支持） |
| `E_IO` | 读写失败 | 路径无权限、被占用、磁盘满 |
| `E_STATE` | 调用顺序非法 | 未导入数据就 `run_simulation`、未运行取结果 |
| `E_VALIDATION` | 参数非法 | 列名空/重名/超 40 字、分布参数个数或非有限、分位数越界 |
| `E_FORMULA` | 公式/自定义指标错误 | 带 `pos`（0 基字符下标）与 `message` |
| `E_ALGO` | 算法/参数硬类型错误 | 字段 `errors:[{key, message}]` 放进 `detail` |
| `E_CANCELLED` | 用户取消（非错误，不弹错） | `cancel_run` 后 |
| `E_PROJECT` | 项目文件不合法 | 损坏、版本不支持、格式不对 |
| `E_INTERNAL` | 兜底 | 任何未归类错误；绝不把 panic 文本/路径堆栈直出（release 为 `panic=abort`，业务路径必须走 `Result`） |

---

## 1. 元信息与偏好

### `app_info() -> AppInfo`
```json
{ "name":"数统 V3.0", "version":"3.0.0", "engine":"Rust 1.100 / Tauri 2.13", "webview":"<tauri::webview_version()>",
  "exe_dir":"C:\\...\\release\\数统V3", "prefs_dir":"C:\\Users\\x\\AppData\\Roaming\\数统\\v3",
  "selftest":false, "guismoke":false }
```
`selftest`/`guismoke` 由启动参数决定，前端用 `guismoke==true` 触发冒烟自检（见 §10 selftest）。

### `get_settings() -> Settings`
```json
{ "theme":"ink", "lang":"zh", "sidebar_collapsed":false,
  "window": {"w":1320,"h":840,"maximized":false}, "last_export_dir":"...", "last_open_dir":"...",
  "editor": {"col_w":96,"first_col_w":160,"row_h":30} }
```
### `set_settings(patch: Partial<Settings>) -> Settings`
只回写出现的键（`#[serde(default)]` + `Option<T>`）。写入 `%APPDATA%/数统/v3/prefs.json`（原子写：同名 `.tmp` + rename）；`SHUTONG_PREFS_DIR` 可重定向。**严禁写程序目录与仓库目录**。

---

## 2. 数据层（① 数据）

### `import_file(path: Option<String>) -> ImportResult`
`path == null` → 内部用 `rfd::AsyncFileDialog` 弹原生框（取消返回 `E_CANCELLED`，前端静默）。支持扩展名 `.csv/.xlsx/.xlsm/.json`。
```json
{ "source_path":"C:\\...\\示例数据_销售利润.csv", "file_name":"示例数据_销售利润.csv", "size":38211, "mtime":1734600000.0,
  "datasets":[{"id":"ds0","name":"Sheet1","sheet":"Sheet1","rows":5000,"cols":6,"memory_bytes":18874368}],
  "active":"ds0",
  "warnings":["「备注」列包含非数值文本，已识别为分类列"] }
```
失败语义：**不产生半状态**（先在临时 `ParsedFile` 里完成解析，成功后一次性塞进 `AppState`）。多文件拖拽由前端取 `paths[0]` 并 Toast。

### `list_datasets() -> Vec<DatasetBrief>`
`{id, name, sheet, rows, cols, memory_bytes, missing_pct, active:true}`
### `select_dataset(id) -> DatasetBrief`
切换数据集 → 重置列配置、清空结果（`stale` 重置）、清空拟合缓存。

### `get_schema() -> SchemaView`
```json
{ "dataset":"Sheet1", "rows":5000, "cols":6, "missing_pct":0.0047, "active_dataset":"ds0",
  "counts":{"enabled":6,"output":2,"missing":141,"outliers":20},
  "columns":[
    {"index":1,"name":"售价","dtype":"numeric","confidence":0.97,"enabled":true,"is_output":true,
     "user_override":null,"missing":0,"outliers":12,
     "dist":{"dist":"auto","params":null,"source":"auto","label":"自动拟合"},
     "stats":{"min":650.0,"max":2100.0,"mean":1290.4,"std":180.2}} ] }
```
`dtype ∈ numeric|categorical|datetime|bool|empty`；`dist.source ∈ auto|manual|empirical|pert`；`dist.dist == "auto"` 表示跟随自动拟合。
`label`：chip 文案由 Rust 生成（`"自动拟合"` / `"正态(0.0, 1.0)"` / `"经验分布"`），避免前端两套规则。

### `update_column(col: String, patch: ColumnPatch) -> SchemaView`
```json
ColumnPatch = { "type_override": "numeric"|null, "enabled": true, "is_output": false,
                "dist": {"dist":"norm","params":[0,1]} | {"dist":"auto"} | null }
```
`is_output=true` 只允许 numeric/bool（其他 → `E_VALIDATION`，message「只有数值列或布尔列可以作为输出变量」）。任一项与结果相关的变化 → `state.stale = true`。
### `rename_column(col, new_name) -> SchemaView`
校验：非空、≤40 字、不重名、不与保留字冲突；**同步改写** `formula.bindings`（`=旧列名` → 新名）与 `algorithm.params` 中的列名引用；成功后有结果则清空结果并 `warnings.push("结果已清空，请重新运行")`。
### `delete_column(col) -> SchemaView`
至少留 1 列（否则 `E_VALIDATION`）；公式绑定中引用该列 → 该绑定行标记失效（不整条删除）。

### `bulk_columns(op: String) -> SchemaView`
`op ∈ enable_all | disable_all | clear_output | outputs_from_dist`。

### `get_preview(offset: u32, limit: u32) -> PreviewPage`
```json
{ "offset":0, "total":5000, "columns":[{"name":"售价","dtype":"numeric"}, ...],
  "rows":[["1299.0","812.4","31","12","1","2025-03-02"], ...] }
```
预览最多 1000 行（`offset+limit ≤ 1000`，超出截断到 1000）。**值以字符串下发**（Rust 已完成格式：数值保留原始精度不补零，千分位/小数位由前端 `fmt` 处理，前端只做展示格式化；缺失为 `null`）。

---

## 3. 模型层（③）

### `get_model() -> ModelView`
```json
{ "mode":"fit",
  "fit": {"outputs":["售价","成本"], "recommendations":[
     {"column":"售价","dist":"norm","params":[1290.4,180.2],"kind":"continuous","aic":-312.4,"failed":false,"fail_reason":"",
      "top3":[{"name":"norm","aic":-312.4,"gof":0.021},{"name":"lognorm","aic":-301.2,"gof":0.034}]} ] },
  "formula": {"expr":"(price - cost) * qty - 50",
              "bindings":[{"var":"price","kind":"column","column":"售价","ok":true,"note":""},
                          {"var":"qty","kind":"dist","dist":"norm","params":[30,5],"ok":true,"note":""}],
              "check":{"ok":true,"pos":null,"message":"","n_vars":3}},
  "algorithm": {"name":"利润模型","params":{"price_col":"","cost_col":"","qty_col":"","fixed_cost":0.0}},
  "algorithm_memory": {"净现值（NPV）": {"initial_col":"","rate_col":"","cf_cols":[],"guess":0.3}} }
```
`algorithm_memory` = 会话记忆（切算法不丢参数）。
### `set_model(patch: Partial<ModelView>) -> ModelView`
可只传 `{"mode":"formula"}` 或 `{"formula":{"expr":"..."}}`；`algorithm.name` 变化时把旧参数存进 `algorithm_memory`，新算法优先从 `algorithm_memory` 取，否则用默认。
### `fit_preview(columns: Option<Vec<String>>, force: bool) -> Vec<FitPreview>`
- `columns == null` → 当前所有 `is_output` 列。
- **缓存**：key = `(dataset_id, col, dtype, 数据指纹)`；`force=false` 命中即返（≤150ms，无重算）。`run_simulation` 在 fit 模式**复用**同一缓存（PRD F-416）。
- 失败语义同 `fitting.py`：样本 <30 / 全部失败 / KS `p < 0.05`（strict）→ `failed:true` + `fail_reason`（中文，直接可显示）+ 回退 empirical，但 `top3` 仍返回。

### `validate_formula(expr: String, bindings: Vec<String>) -> FormulaCheck`
`bindings` 为「每行一条文本」原样上报（`price = 售价` / `qty : 正态, 30, 5`），Rust 解析。
```json
{ "ok":false, "pos":12, "message":"未知变量 qty2", "n_vars":3, "undefined":["qty2"],
  "bindings":[{"var":"price","kind":"column","column":"售价","ok":true,"note":""},
              {"var":"qty2","kind":"dist","dist":null,"params":null,"ok":false,"note":"未知分布「正态」的别名..."}] }
```
`pos` 是 `expr` 的字符（char）下标，前端用于高亮并聚焦。

### `list_algorithms() -> Vec<AlgoMeta>`
一项：
```json
{ "name":"利润模型", "name_en":"Profit Model", "group":"common", "group_label_key":"algo.group.common",
  "icon":"profit", "desc_key":"algo.desc.profit", "desc":"利润 =（单价 - 单位成本）× 销量 - 固定成本…",
  "min_inputs":3, "output_roles":["加权和"], "example":"(price-cost)*qty - fixed_cost",
  "defaults":{"price_col":"","cost_col":"","qty_col":"","fixed_cost":0.0},
  "params":[{"key":"price_col","kind":"str","basic":true,"default":"","choices":null,"min":null,"max":null,"step":null,"label_key":"algo.p.profit.price_col"},
            {"key":"fixed_cost","kind":"number","basic":true,"default":0.0,"min":0.0,"max":1e9,"step":1.0,"label_key":"algo.p.fixed_cost"}] }
```
`kind ∈ number|int|bool|enum|str|numlist|list|json`；`basic` 由 `algo_meta::ALGO_BASIC` 表决定（同 V1.4 `assign_basic` 规则：最多 6 个 basic，其余折叠）。
### `get_algorithm_meta(name) -> AlgoMeta`（同上一项；用于算法库弹窗）
### `validate_algorithm(name, params: Value) -> AlgoCheck`
```json
{ "ok":false, "errors":[{"key":"hidden","message":"需要整数，收到 \"8\""}], "warnings":[{"key":"min_inputs","message":"至少需要 3 个输入变量，当前 1 个"}],
  "normalized":{"hidden":8,"lr":0.05} }
```
硬类型错误（`int` 传字符串 / `bool` 传数字 / `enum` 不在 choices）→ `ok:false` 且**拦截运行**；`min_inputs` 只是 warning。

---

## 4. 参数层（④）

### `list_metrics() -> Vec<MetricMeta>`
`{key, label_key:"metric.mean", group:"center|dispersion|range_shape|interval_risk", desc_key:"metric.mean.desc", default_on:true}`
分组与顺序严格：中心位置(count,mean,median,mode) / 离散程度(std,var,sem,range,cv,iqr) / 范围与形状(min,max,skew,kurt) / 区间与风险(percentiles,ci,risk_prob,var_risk,cvar_risk)。

### `set_params(patch: Partial<ParamsView>) -> ParamsView`
```json
{ "n_trials":100000, "seed":42, "percentiles":[5,25,50,75,95], "confidence":95.0,
  "risk":{"enabled":true,"threshold":1200.0,"direction":"gt"},
  "target_rel_pct":1.0, "metrics":["count","mean",...], "show_histogram":true,
  "errors":[{"field":"percentiles","message":"分位数需在 (0,100) 内"}] }
```
校验全在 Rust：`n_trials ∈ [1,1e9]`、`seed: Option<u64>`、分位 `p ∈ (0,100)` 去重升序、`confidence ∈ (0,100)` 开区间（允许 97.5）、`target_rel_pct ∈ [0.01,100]`、`threshold` 有限数。任一非法：`errors` 里回，并**不写入**该字段（保留上次有效值），`ParamsView.errors` 非空即预检卡显示「! 需修正」。
### `list_custom_metrics() -> Vec<CustomMetric>` → `{name, expr, description, key:"custom:<name>"}`
### `validate_custom_metric(expr) -> ExprCheck` → `{ok, value: 0.0, pos, message}`（用内置 1000 点标准正态样本试算；`value` 用于「试算值」展示）
### `save_custom_metric(m: {name, expr, description}) -> Vec<CustomMetric>`
校验：name 非空/≤24 字/不重名/不含 `:`；expr ≤400 字且通过白名单；保存后**自动加入 `metrics` 选中集**，落 `custom_metrics.json`（原子写）。
### `delete_custom_metric(name) -> Vec<CustomMetric>`（同时从 `metrics` 移除；有结果则 `stale`）

### `precheck() -> Precheck`
`{ "peak_memory_bytes":18874368, "outputs":2, "metrics_selected":19, "mode_ok":true, "messages":[{"level":"warning","message":"暂无"}] }`

---

## 5. 运行与结果（⑤）

### `run_simulation() -> RunResult`（async，spawn_blocking）
配置全部取自 `AppState`（不信任前端传参 → 不可绕过校验）。返回即终态（同步返回结果摘要，进度走事件）。
```json
{ "run_id":7, "status":"done", "elapsed_ms":612, "mode":"fit", "algorithm":"", "n_trials":100000, "seed_used":42,
  "variables":["售价"], "dist_source":"自动拟合（正态）",
  "warnings":[], "stale":false, "n_rows":24 }
```
取消：置 `cancel=true` → 循环内检测 → 返回 `E_CANCELLED` 且 **不写入任何结果**（先把结果攒在局部变量，成功才提交）。
随机种子：`seed == None` 时用 `rand::random::<u64>()` 生成并写回 `params.seed_used`（下次同种子可复现）。

### `get_results() -> ResultsView`
```json
{ "meta":{"run_id":7,"status":"done","mode":"fit","algorithm":"","n_trials":100000,"seed_used":42,"elapsed_ms":612,"ran_at":"2026-12-20 12:04","stale":false},
  "variables":["售价","成本"],
  "rows":[{"variable":"售价","metric_key":"mean","label":"均值","label_en":"Mean","value":1284.63,"display":"1284.630000","num":1284.63,"group":"center"},
          {"variable":"售价","metric_key":"percentiles","label":"分位数 P5","value":1082.4,"display":"1082.400000","num":1082.4,"group":"interval_risk"} ],
  "kpis":[{"variable":"售价","kind":"mean|std|p_high|var_lower|cvar_lower|prob","label":"均值","display":"1,284.63","value":1284.63}],
  "mini_hist":{"售价":{"lo":650.0,"hi":2100.0,"counts":[..30 个..],"mean":1284.63,"var_lower":1082.4,"var_upper":1496.2,"threshold":1200.0}},
  "edited":{"applied":false,"n_manual":0,"n_formula":0} }
```
- 宽表展开规则（与 V1.4 `format_metric` 一致）：`percentiles` 拆为 `分位数 P5`… 每项一行；`ci` 拆 `95% 置信区间下限/上限`；`var_risk` 拆 `VaR（风险价值）下尾/上尾`；`cvar_risk` 拆 `CVaR（期望损失）下尾/上尾`；`risk_prob` 一行。`display` 6 位小数（同 `_num6`）；不适用 → `"—"`。
- KPI 5 张固定口径：均值 / 标准差 / 最高分位数（`max(percentiles)`，默认 P95） / `VaR(c 下尾)` / `CVaR(c 下尾)`；`risk.enabled` 时追加 `prob`（达标率 `P(X>t)` 或 `P(X<t)`）。

### `get_diagnostics() -> Diagnostics`
```json
{ "sensitivity":{"output":"利润","mode":"formula","n":100000,"r2":0.83,
   "rows":[{"input":"售价","rho":0.62,"src":0.58,"rank":1},{"input":"成本","rho":-0.41,"src":-0.44,"rank":2}],
   "notes":[{"code":"collinear","arg":"0.1","message":"输入变量高度相关（条件数 1.2e8），SRC 解读需谨慎"}]},
  "convergence":[{"variable":"售价","n":100000,"mc_se":1.26,"half_width":2.47,"rel_precision_pct":0.19,"target_rel_pct":1.0,"reached":true,"required_n":2010,
                  "series":{"points":[1,2,4,...],"mc_se":[..],"half":[..],"rel":[..]}}] }
```
`notes[].message` 由 Rust 用 `note_zh` 模板渲染；`code` 留给前端做 i18n（英文时用 `code+arg` 走 JS 表）。`sensitivity == null`（fit 模式）→ 前端显示说明卡。改 `target_rel_pct` 后**只重算 convergence**（`required_n` 与 `reached`，≤100ms，不重跑）。

---

## 6. 项目（`.stproj`）

### `save_project(path: Option<String>) -> SavedPath`
`{ "path":"C:\\...\\销售利润.stproj", "saved_at":"2026-12-20 12:04:11" }`；`path == null` → 原生另存框。写 `version: 2`、`app: "数统 v3.0"`；`result_sheet` 原样透传（读入时保留在 `AppState.project_result_sheet`，写出时若未编辑则原值写回）。

### `open_project(path: Option<String>) -> ProjectOpen`
```json
{ "ok":true, "path":"...", "warnings":["项目中的算法「X」不存在，已回退到「加权求和」","列「备注」不在数据中，已忽略"],
  "relocation":{"path":"D:\\old\\销售利润.csv","file_name":"销售利润.csv","size":38211,"mtime":1734600000.0} }
```
`relocation != null` 表示数据文件找不到：此时项目内容已在 `pending_project` 暂存，**当前状态完全不变**（PRD：取消则状态完全不变）。
### `relocate_data(path: String) -> ProjectOpen`（用户重选文件后调用；校验 size/mtime 不匹配只 warning 不阻断）
### `abort_open_project() -> bool`（丢弃 `pending_project`，状态不变）
### `recent_list() -> Vec<Recent>` / `recent_add(path)` / `recent_remove(path)` —— P1（F-438），P0 可只做 `recent_list` 返 `[]`。

---

## 7. 导出

### `export_results(fmt: "csv"|"xlsx", dir: String, base_name: String) -> ExportOut`
```json
{ "files":["C:\\...\\数统结果_售价_20261220_1204.csv","C:\\...\\数统结果_售价_20261220_1204_samples.csv"], "bytes":48213, "elapsed_ms":120 }
```
- 默认 `base_name` 由 Rust 给（命令 `default_export_name(kind, variable)` → `"数统结果_售价_20261220_1204"` / `"数统图表_histogram_20261220_1204"`），前端只预填进命名弹窗。
- CSV：UTF-8-SIG（`\u{FEFF}` 前缀）；注入防护（文本以 `= + - @ \t` 开头前置 `'`）。
- XLSX：`统计汇总` / `抽样明细` /（formula·algorithm）`敏感性分析`；表头蓝底白字、冻结首行、列宽自适应、数字格式；文档属性 title/subject/description/keywords。
- 100k 抽样明细：CSV ≤1.5s、XLSX ≤3s（流式写，不先建全量字符串）。
### `export_edited(fmt, dir, base_name) -> ExportOut`（编辑副本：显示值为主；XLSX 保留 basic 样式）
### `pick_directory(current: Option<String>) -> Option<String>`（`rfd` 目录选择；`None`=取消）

---

## 8. 图表（做图工坊）

### `chart_catalog() -> ChartCatalog`
```json
{ "sources":[{"id":"result","label_key":"chart.src.result"},{"id":"samples","label_key":"chart.src.samples"},{"id":"sensitivity","label_key":"chart.src.sens"},{"id":"convergence","label_key":"chart.src.conv"},{"id":"column","label_key":"chart.src.column"}],
  "families":[{"id":"general","label_key":"chart.fam.general","types":["bar","barh","stacked","line","area","pie","doughnut","scatter","bubble","radar","combo","histogram","box","heatmap","waterfall"]},
              {"id":"mc","label_key":"chart.fam.mc","types":["fan","tornado","convergence","cdf"]}],
  "types":{"histogram":{"label_key":"chart.t.histogram","sources":["result","samples","column"],"options":["bins","kde","cumulative","refs","palette","x_range","log_y"]}, "...":{} },
  "palettes":{"aurora":["#2DD4BF","#6366F1","#38BDF8","#FBBF24","#FB7185","#A78BFA","#A3E635","#94A3B8"], "tide":[...], "ember":[...], "mono":[...]} }
```
`types[*].sources` 即「数据源不可用 → 置灰 + 原因」的判据；无结果时 result/samples/convergence 全不可用，原因 `chart.reason.no_result`。

### `chart_data(req: ChartRequest) -> ChartData`
```json
ChartRequest = { "type":"histogram", "source":"result", "variable":"售价", "x_variable":null, "column":null,
                 "bins":30, "kde":true, "cumulative":false, "sort":"none", "top_n":0,
                 "palette":"aurora", "log_x":false, "log_y":false,
                 "refs":[{"kind":"mean"},{"kind":"var_lower"},{"kind":"threshold"},{"kind":"custom","value":1200.0,"label":"目标"}],
                 "series_filter":null }
```
`refs[].kind ∈ mean|median|var_lower|var_upper|cvar_lower|cvar_upper|threshold|min|max|custom`；`value` 由 Rust 求（`custom` 用传入值）。
```json
ChartData = { "type":"histogram", "title_key":"chart.t.histogram", "subtitle":"售价 · n=10,000",
  "x":{"label":"售价","type":"linear|category","min":900.0,"max":1700.0,"log":false,"ticks":null},
  "y":{"label":"频数","min":0.0,"max":null,"log":false},
  "categories":null,
  "series":[{"name":"售价","kind":"bar|line|area|scatter|bubble|pie|box|heat|range|waterfall","values":[12,58,...],
             "axis":"left|right","color_index":0,
             "extra":{"kde":{"x":[..],"y":[..]},"five":{"min":0,"q1":0,"med":0,"q3":0,"max":0,"outliers":[]},
                      "lo":[..],"hi":[..],"size":[..]}}],
  "matrix":null,
  "refs":[{"kind":"mean","value":1284.63,"label":"均值 1,284.63"}],
  "meta":{"n":10000,"bins":30,"points":30,"units":[]},
  "notes":[] }
```
各图型映射（Rust 侧算数据，前端只画）：

| type | 源 | series / 字段 |
|---|---|---|
| `histogram` | result/samples/column | `series[0].values`=频数（`bins` 个）；`extra.kde`（可选）；`cumulative` 时改累积频数 |
| `cdf` | samples/result | `series[0].values`=F(x)（≤400 点抽样） |
| `bar` / `barh` | result | `categories`=指标名，`values`=指标数值（`hist_stat` 或每变量一指标）；`barh` 仅方向不同 |
| `stacked` | result/samples | 多 series 堆叠（每变量/每组一列） |
| `line` / `area` | result/column | `x`=类别/序号，`values` 数值 |
| `pie` / `doughnut` | result | `categories` + `series[0].values`（占比由 JS 归一） |
| `scatter` / `bubble` | samples | `series[0].values`=x 样本（≤2000 点等距抽样），`extra.lo`=y；`bubble` 另加 `extra.size` |
| `radar` | result | `categories`=归一化指标名，每变量一个 series，值 0~1 归一 |
| `combo` | result | 两个 series，其一 `axis:"right"` |
| `box` | result/samples | `categories`=变量；`extra.five` 每变量五数概括 + 离群点（≤50） |
| `heatmap` | result | `categories`=变量名（行列相同），`matrix[i][j]`=Pearson r（−1..1） |
| `waterfall` | result | `categories` 步进项，`values` 有符号增量（起点=0，含合计列 `is_total`） |
| `fan` | convergence | `x`=n 检查点，`series`=均值/Top（此处用 `mc_se`）/`extra.lo`/`extra.hi` = ±z·se 带 |
| `tornado` | sensitivity | `categories`=输入变量（按 |ρ| 降序），`values`=ρ（有符号），`extra.lo`=SRC |
| `convergence` | convergence | `x`=n，`series[0]`=标准误，`series[1]`=相对精度%，`refs`=目标精度线 |

### `save_chart_export(ext: "png"|"svg", payload: String, dir: Option<String>, base_name: Option<String>) -> SavedPath`
`payload`：`png` = `data:image/png;base64,...` 去掉前缀后的 base64；`svg` = 完整 SVG 文本。Rust 写盘（`dir==null` → 上次目录 / 用户目录）。≤500ms。
### `export_chart_csv(req: ChartRequest, dir: Option<String>, base_name: Option<String>) -> SavedPath`
把 `ChartData` 的 `categories`/`series`（或 `matrix`）落成宽表 CSV（UTF-8-SIG）。
### `default_export_name(kind: "result"|"edited"|"chart", what: String) -> String`
→ `"数统结果_售价_20261220_1204"` / `"数统图表_histogram_20261220_1204"`。

---

## 9. 编辑抽屉（F-429 精要）

模型（Rust `sheet.rs`）：`Copy { cols: Vec<String>, cells: Vec<Cell> }`，`Cell { raw: String, display: String, value: f64, err: Option<CellErr>, kind: Blank|Num|Text|Formula }`；`CellErr ∈ Div0|Value|Ref|Name|Circ`。列标 A..Z, AA..；行号 1..；A1 引用；区域 `A1:C3`。

### `editor_open() -> EditorMeta`
`{ "cols":["变量","指标","数值","调整后","备注"], "row_count":24, "col_w":[160,96,96,96,96], "row_h":30, "n_edits":0, "dirty":false, "source":"result" }`
副本来自当前结果宽表（每行 `变量/指标/数值`，其余列空）。打开 ≤150ms（2000×20）。
### `editor_page(offset: u32, limit: u32) -> EditorPage`
`{ "offset":0, "rows":[{"r":1,"cells":["售价","均值","1284.630000","",""],"marks":[0,0,0,0,0],"raws":[null,null,null,null,null]}] }`
`marks`: 0=普通 1=手改 2=公式；`raws[i]`=公式文本（`=C2*1.1`）或手改原值（用于 tooltip 显示原值）。
### `editor_set(row: u32, col: u32, text: String) -> EditorPatch`
```json
{ "ok":true, "error":null, "changed":[{"r":2,"c":3,"display":"1413.09","mark":1},{"r":2,"c":2,"display":"1284.63","mark":0}],
  "n_edits":1, "undo_depth":1, "redo_depth":0, "selection":"D2", "stats":{"sum":1413.09,"count":1} }
```
`text` 以 `=` 开头 → 公式编译；编译失败 → `ok:false, error:{pos,message}` 且不写入。公式重算按依赖传播（拓扑序）；循环引用 → 环上所有格 `#CIRC!`。
撤销栈 ≥100 步（PRD 要求 ≥50）。
### `editor_undo() -> EditorPatch` / `editor_redo() -> EditorPatch`（同结构，`changed` 为回滚的格）
### `editor_apply() -> ResultsView`（主结果表改按编辑副本渲染；`edited.applied=true`，带 `n_manual/n_formula`）
### `editor_revert() -> ResultsView`（还原原始结果，副本丢弃）
### `editor_close(discard: bool) -> bool`（`discard=false` 且 dirty → `E_VALIDATION`，前端弹确认）

---

## 10. 自检与冒烟

### `smoke_report(ok: bool, detail: String) -> ()`
前端在 `main.js` 检测 `app_info().guismoke == true` 时：完成首屏渲染后自检 DOM 关键节点（`#shell`, `#topbar`, `.sidebar`, `#statusbar`, `.page[data-page="data"]`, 无 emoji 图标、无未捕获 JS 错误），然后 `invoke('smoke_report', {ok, detail})`。Rust 收到后打印 `GUISMOKE OK`/`GUISMOKE FAIL: ...` 并 `std::process::exit(0|2)`；另有 12s 看门狗线程兜底 exit 2。

### 进程级参数（`main.rs` 最前面，**不构建窗口**）
- `--version` → 打印 `数统 V3.0.0 (Aurora)` 退出 0。
- `--selftest` → 无窗口跑：生成合成数据 → 写临时 CSV → 导入 → 列画像 → fit 预览 → 公式校验 → 算法（利润模型/NPV/OLS/MLP）→ 统计 19 指标 → 导出 CSV+XLSX 到临时目录 → 项目存/读往返 → 断言片段 → 打印 `SELFTEST OK` 退出 0（任何断言失败打印 `SELFTEST FAIL: ...` 退出 1）。
- `--guismoke` → 正常建窗口 + 上面 `smoke_report` 流程。
- `--selftest-perf` → 可选：打印 100k fit 端到端耗时（不含 WebView）。

---

## 附录 Z：工程师实现补充（V3.0 交付，QA 二轮修复后同步）

1. **`pick_file(current: Option<String>) -> Option<String>`**：`rfd` 原生单文件选择（取消返回 `null`）；供项目重定位（`relocate_data`）使用。数据导入仍走 `import_file(path)`（`path=null` 时内部弹框）。
2. **`.stproj` schema 以 V1.4 `app/core/project.py` 为准**（与本文 §6 的字段集一致，见 README §2.2）：`data{path,file_name,size,mtime,dataset}`、`columns{type_override,enabled,is_output,dist:{dist,params}|null}`（自动拟合写 `null`）、`formula{expr,vars}`（`var:{column}` / `{dist,params}`）、`algorithm{name,params}`、`custom_metrics[{name,expr,description}]`、`sampling{n_trials,seed}`、顶层 `metrics / percentiles / risk{threshold_enabled,threshold,direction,confidence(0-100)} / convergence{target_rel_pct} / ui{show_histogram}`、`result_sheet` 透传。V3 读端**双兼容**（优先 V1.4 键；仍可读早期草稿的 `formula.bindings`、`sampling.*` 嵌套参数、`risk.enabled`、`data.name`、0–1 小数 confidence）。
3. **导出语义**：`export_results` 的 `_samples.csv` 与 XLSX「抽样明细」为**输出样本**（列名与结果变量一致：算法模式=算法输出变量、公式模式=`公式结果`、fit 模式=输出变量）。XLSX `docProps/core.xml` 写入 Title(=导出基名) / Subject(`算法：<名>`|`公式：<expr>`|`模式：数据拟合`) / Description(算法参数 JSON 或 模式/n/seed) / Keywords(`数统 V3.0; mode=…; n=…; seed=…[; algorithm=…]`) / Creator(`数统 V3.0`)，对齐 V1.4 `_apply_run_meta_props`。
4. **`get_results().meta` 追加字段**：`formula_expr: String`（公式模式，否则空）与 `algorithm_params?: Value`（算法模式）——仅供导出文档属性写入，前端可忽略。
5. **自定义指标方言**：`validate_custom_metric` 与指标计算同时接受 V1.4 聚合方言（`mean() median() std() var() sem() cv() iqr() min() max() sum() count() quantile(p) percentile(p) prob_gt(v) prob_lt(v) skew() kurt()` + `n pi e`）与 `x` 数组表达式（逐样本求值后取均值，如 `sqrt(max(x, 0))`）。
6. **`chart_catalog().sources[*].label_key`**：统一为 `chart.src.{result|samples|sensitivity|convergence|column}`（与 `source.id` 一致）；旧键 `chart.src.sens` / `chart.src.conv` 保留为别名。

---

## 附录 V3.1 — 自建算法命令与 `algo_metrics`

### 新增命令（52 → 56）
| 命令 | 入参 | 返回 |
|---|---|---|
| `test_custom_algorithm` | `{ algo: {name, description?, output_name?, expr, params:[{key,label?,kind,default}]} }` | `{ ok, message, pos, required_inputs, sample, used_params }` |
| `save_custom_algorithm` | `{ algo: CustomAlgo, original_name?: string }` | `Vec<AlgoMeta>`（全部 59 内置 + 自建；当前选中算法同步新默认参数） |
| `delete_custom_algorithm` | `{ name: string }` | `Vec<AlgoMeta>`（若删除当前/默认算法则回退） |
| `set_default_algorithm` | `{ name: string }` | `Settings`（`default_algorithm` 持久化到 `prefs.json`） |

- `AlgoMeta` 追加字段：`custom: bool`、`script: string`（自建算法脚本；内置为空）。分组 `group` 新增 `finance` / `opt` / `custom`，`group_label_key` 相应为 `algo.group.<group>`。
- `Settings` / `SettingsPatch` 追加 `default_algorithm`（空串表示内置默认「加权求和」）。
- `CustomAlgoCheck`: `{ ok, message, pos: number|null, required_inputs, sample: number[], used_params: string[] }`；`pos` 为脚本字符下标，前端换算为行列。
- 自建算法脚本语言：逐行 `name = expr` 中间变量 + 最后一行输出；输入 `x1..xN`；参数按 key 引用；运算符 `+ - * / ^ < <= > >= == !=`；函数 `abs sqrt exp ln log log10 log2 pow mod min max round floor ceil sign sin cos tan asin acos atan sinh cosh tanh hypot clamp if`。

### `ResultsView.algo_metrics`（`#[serde(default)]`，fit/公式模式为空数组）
```json
{ "key":"r2", "label":"R²", "label_en":"R²", "value":0.91, "display":"0.9123",
  "note":"决定系数：1 为完美拟合，≤ 0 表示不优于均值预测", "note_en":"...", "group":"拟合与误差" }
```
- 仅算法模式计算；随 `get_results` / `editor_apply` / `editor_revert` / `export_edited` 返回（编辑副本的 `export_edited` 返回空数组）。
- `export_results("xlsx")` 在 `algo_metrics` 非空时追加「算法指标」sheet（表头：指标 / 指标(EN) / 分组 / 数值 / 显示值 / 说明）。
- `RunPlan` 增加 `custom_algo: Option<CustomAlgo>`（由 `AppInner::build_plan` 解析）；`RunOutput` / `RunResult` 增加 `algo_metrics: Vec<AlgoMetric>`。
- `.stproj` 写出追加可选 `custom_algorithms` 数组；打开时先合并（规范化 + 脚本校验通过且同名不存在）再解析 `algorithm.name`。

---

## 附录 V3.2 — 抽样引擎、45 分布、27 图表、算法指标表行

### 参数与运行
- `ParamsView.sampling_engine: "mc" | "lhs" | "halton" | "mcmc" | "is"`（`set_params({sampling_engine})`）；`RunPlan.sampling_engine` / `RunMeta.sampling_engine` 回传本次运行引擎；`.stproj` 的 `sampling.engine` 仅在非 `mc` 时写出，打开时经 `set_params` 恢复。
- `sampler.rs`：`sample_variable(engine, Source, n, dim, seed)`；`dist::inv_cdf(dist, params, u)` 为闭式分位函数（20+ 连续分布），其余走 8192 点参考分位；`mcmc` / `is` 对离散与经验分布回退分层分位映射。
- `dist::ALL_DISTS: [&str; 45]`；`CONTINUOUS_POOL: [&str; 20]`；`DISCRETE_POOL: [&str; 6]`。新增键：`invgauss,gpd,loglogistic,halfnorm,halflogistic,lomax,kumaraswamy,erlang,nakagami,skewnorm,burr12,genlogistic,maxwell,chi,betaprime,frechet,loguniform,bernoulli,zipf,logseries`（参数顺序见 `DIST_PARAMS` / `dist::param_names`）。

### 算法与统计指标
- `ALGOS: [AlgoDef; 159]`；新增分组 `signal`（信号与变换 16）、`stats`（统计变换 16）、`classic`（综合评价与数值 10）；`finance` 25、`ml` 48、`nn` 25。
- 算法指标新增家族：`spectral`（`spec_dominant/spec_centroid/spec_entropy/spec_dc/spec_peak/spec_active`）、`wavelet`（`wav_energy/wav_rms/wav_peak/wav_crest/wav_std`）；全部回归/分类新算法纳入 `regression` / `classification` 家族。
- `ResultsView.rows` 追加算法指标行：`variable=输出变量`、`metric_key="algo:<key>"`、`label/label_en/value/display/num` 同 `algo_metrics`、`group="算法指标"`；`algo_metrics` 卡片数据保持不变。

### 图表
- `ChartCatalog.types` 27 项：新增 `step,lollipop,pareto,funnel,treemap,candlestick,qq,gauge`；`ChartCatalog.palettes` 6 套：`aurora,tide,ember,mono,forest,candy`。
- `qq` 请求返回 `series[0].values=理论分位`、`extra.lo=样本分位`、`extra.line={slope,intercept}`；`candlestick` 返回 `extra.{o,h,l,c}`；`gauge` 仅 `source=convergence`，`extra.{value,target,reached,progress}`。
- 工坊渲染选项（纯前端 `ChartView.opt`，不进入 Rust 契约）：`colors,fontFamily,fontScale,showGrid,gridX,gridOpacity,gridStyle,lineWidth,showPoints,zoom,hidden`。

---

## 附录 V3.3 — 21 抽样引擎、459 算法、43 图型、图表导出与退出命令

### 抽样引擎
- `sampler::ENGINES: [&str; 21]`：`mc, lhs, halton, mcmc, is, inv, strat, mlhs, sobol, faure, hammersley, lattice, antithetic, control, rejection, slice, amh, hmc, tis, ais, systematic`。
- `sample_variable(engine, src, n, dim, seed)`：`dim` 仅对 `halton/sobol/faure/hammersley/lattice` 使用（低差异维度）；链式与重要性引擎在离散/经验/不适定密度下回退为分层分位映射；`ParamsView.sampling_engine` / `RunMeta.sampling_engine` 透传规范化后的键。
- 新别名：`inverse→inv, stratified→strat, median_lhs→mlhs, hamm→hammersley, korobov→lattice, anti→antithetic, cv→control, reject→rejection, adaptive→amh, hamiltonian→hmc, t_is→tis, adaptive_is→ais, sys→systematic`。

### 算法
- `algo_meta::ALGOS: [AlgoDef; 459]`；分组保持不变（`common 15, finance 70, opt 29, signal 76, stats 76, classic 20, ml 118, nn 55`），新增图标键 `sig3/stat3/fin3/opt3/ml3/nn3/cls3`。
- `algo::run` 分派顺序：base(29) → `algo_ext2`(100) → `algo_ext`(30) → `algo_ext3`(300)；未知名称返回 `E_ALGO 未知算法`。
- `algo_ext3::run(name, p, s)` 覆盖 300 个新算法（`tools/gen_ext3.py` 生成 `src/algo_ext3_dispatch.rs` 与 `ALGOS` 片段）。`FLOAT_KEYS` 新增 `vol0,premium_call,premium_put,k_put,k_call,k1,k2,k3,net,ratio,growth,growth_pct,rho,q,r,shift,clip,bw,noise_ratio,forget,service,damping,v,cost,radius`。

### 图表
- `ChartCatalog.types` 43 项：追加 `density, pp, violin, ridgeline, errorbar, stackarea, rose, dumbbell, bullet, hexbin, contour, corr, spectrum, scalogram, roc, residual`；来源：`density/pp/spectrum/scalogram` 支持 `result|column`，`hexbin/contour` 使用 `variable`(x) + `x_variable`(y)，其余 `result`。
- 新 `ChartData` 约定（`chart_ext.rs`）：
  - density：`series[0].values=密度`，`extra.xvals=网格 x`，`refs` 含 `kind=mode`；pp/roc/residual：`series[0].kind="scatter"`，`values=x`，`extra.lo=y`（pp/roc `extra.diag=true`，roc `extra.line=true, extra.auc`，residual `extra.zero=true`）。
  - violin：`extra.violins=[{name,y[],w[],lo,q1,med,q3,hi,n}]`；ridgeline：`extra.ridges=[{name,x[],y[]}], extra.lo/hi`；errorbar：`values=均值, extra.lo/hi`；dumbbell：`values=中位数, extra.lo/hi`；bullet：`values=均值, extra.ranges=[[lo,q1],[q1,q3],[q3,hi]], extra.targets`；
  - hexbin：`extra.cx/cy/s/vmax`；contour/scalogram：`matrix` + `meta`（`nx,ny,xmin,xmax,ymin,ymax,vmax` / `rows,cols,vmax`）；corr：`matrix` + `categories`；spectrum：`categories=归一化频率`, `values=幅度`, `extra.peak`。
- 渲染器选项扩展（纯前端 `ChartView.opt`）：`customTheme{bg,text1,text2,text3,grid,axis}`, `bgColor`, `tickScale`, `gridWidth`, `axisWidth`, `zeroLine`, `colors`(可来自自定义系列色板)。
- 导出：`ChartView.exportCanvas(cfg)` / `exportImage(cfg)` / `exportSVG(cfg)`，`cfg={width,height,title,subtitle,legend[],legendShow,legendPos,legendLayout,legendSize,transparent,titleSize,subSize,mime}`。`save_chart_export` 的 `ext` 支持 `png|jpg|jpeg|svg`（png/jpg 自动剥离 data URL 前缀并 base64 解码）。

### 退出与项目
- 新增命令 `quit_app()` → `app.exit(0)`；能力 `capabilities/default.json` 追加 `core:window:allow-destroy`。
- `.stproj` 版本：`app` 字段写 `数统 v3.3`、`version: 2`（仍与 V1.4 双向兼容，V1.4 忽略未知字段）；`project.rs` / `project_compat_tests` 同步断言。

---

## 附录 V3.4 — 算法统计指标并入「统计指标」选择面板

### 新命令
- `algo_metrics_catalog(algo?: string) -> AlgoMetricsCatalog`：`{algo, items:[{key,label,label_en,group}]}`；`algo` 省略或空串时取当前 `model.algorithm.name`；未知算法返回校验错误（`未知算法：<name>`）。`items` 来自 `algo_metrics::catalog(algo, is_custom)`，覆盖全部 459 个内置算法与自建算法（自建按 `自定义输出` 画像），键集与顺序和 `algo_metrics::compute` 的实际输出一致。

### 参数、计划与结果
- `ParamsView.algo_metrics: BTreeMap<String, Vec<String>>`（`#[serde(default)]`，默认 `{}`）：按算法名保存所选算法指标键。**算法名不在映射中 = 该算法全部指标参与计算**（与 V3.3 行为完全一致）；显式空数组 = 该算法不计算任何算法指标。
- `set_params({algo_metrics: {算法名: [key...]}})`：整表替换；仅接受已知内置/自建算法与 `catalog` 内的键（去重并按目录顺序归一化，未知算法/未知键静默丢弃）；某算法显式勾选全部目录键等价于默认（不写入该条目）；内容变化时置 `stale`。
- `RunPlan.algo_metrics: Option<Vec<String>>`：激活算法在映射中的条目（缺省 `None` = 全部）。`engine.rs` 计算全量后调用 `algo_metrics::filter_selected(all, selected)`。
- `RunOutput.algo_metrics` / `ResultsView.algo_metrics` 仅包含所选键；`ResultsView.rows` 中 `group="算法指标"`、`metric_key="algo:<key>"` 行同步过滤；XLSX 导出在 `algo_metrics` 非空时才写「算法指标」sheet（仅所选行）；为空时结果页不渲染算法统计指标卡片。
- `.stproj`：映射非空时在顶层写 `"algo_metrics": {算法名:[keys]}`；打开项目时读取并整表替换（V1.4 项目无此键 → 重置为 `{}`，即回到全选）；`app` 字段写 `数统 v3.4`。

### 前端契约
- `state.algoMetricCatalog = {algo, items}`；`actions.refreshAlgoMetricCatalog(algo?)` 在 `initApp`、`refreshModel`、`setModel` 后刷新。
- 统计指标面板（`params.js`）：`GROUPS` 末尾增加 `algo` 分组；标题文案 `params.metric_group_algo`（`算法指标 · 当前算法：{name}`）；每张卡片为 `button.metric-card[data-metric="<key>"]`，选中带 `is-on`；徽标 `params.metrics_count` 的分子/分母均计入算法指标；「全选」将 19 项+自定义全选并把当前算法重置为默认（全选）；「清空」清空 19 项+自定义并将当前算法设为 `[]`。切换算法后卡片组随当前算法目录变化，切回时恢复该算法此前勾选。


---

## 附录 V3.5 — 759 算法、Excel 风格表格与做图高级样式

### 算法库
- `algo_meta::ALGOS: [AlgoDef; 759]`；分组计数：`common 15, finance 115, opt 54, signal 136, stats 136, classic 30, ml 188, nn 85`；`algo_meta::check_consistency` 759；`FLOAT_KEYS: [&str; 75]`（新增 `span`, `theta`）。
- `algo::run` 分派顺序：base(29) → `algo_ext2`(100) → `algo_ext`(30) → `algo_ext3`(300) → `algo_ext4`(300)；`algo_ext4::{sig4,stat4,fin4,opt4,ml4,nn4,cls4}(s,p,kind)` + `algo_ext4_dispatch.rs`（`tools/gen_ext4.py` 生成）。
- `algo_metrics::family_of`：ext4 名称未加入专属家族 → `profile`（输出分布画像 `out_*` 11 项）；`every_builtin_has_selectable_metric_catalog` 覆盖 759。

### 编辑器表格（`sheet.rs` / `cmd.rs` / `editor.js`）
- 模型：快照式撤销栈 `undo/redo: Vec<Hist{before,after}>`（上限 200）；`styles: Vec<Vec<CellStyle>>`、`merges: Vec<[r0,c0,r1,c1]>`（0 基）；`EditorRow.styles`、`EditorPage.merges`。
- 命令（参数行/列均为 1 基，区域坐标 1 基含端点）：
  - `editor_set_range(row, col, block: Vec<Vec<String>>)`：粘贴块；任一公式非法则整块回滚 `{ok:false,error}`。
  - `editor_clear_range(r0,c0,r1,c1)`、`editor_fill(src:[4], dst:[4], mode?: "auto"|"copy"|"series")`。
  - `editor_style(r0,c0,r1,c1, patch:{bold?,italic?,align?,color?,bg?,numfmt?})`；`numfmt` 取值 `""|0|0.0|0.00|0.000|0.0%|0.00%|#,##0|#,##0.00|sci|int`。
  - `editor_merge(r0,c0,r1,c1, unmerge)`、`editor_insert_rows(at,count)`、`editor_delete_rows(at,count)`、`editor_insert_cols(at,count)`、`editor_delete_cols(at,count)`、`editor_sort(r0,c0,r1,c1,col,asc)`、`editor_find(query,match_case)->[[r,c]]`、`editor_replace_all(query,replace,match_case)`。
  - 既有命令 `editor_open/editor_page/editor_set/editor_undo/editor_redo/editor_apply/editor_revert/editor_close` 语义保持；`editor_page` 单次最多 5000 行并返回 `styles`、`merges`。
- 公式新增：`COUNTA, PRODUCT, MEDIAN, STDEV, VAR, POWER, SQRT, MOD, INT, SIGN, EXP, LN, LOG10, AND, OR, NOT, LEN, LEFT, RIGHT, MID, UPPER, LOWER, CONCAT, CONCATENATE, COUNTIF`；`$A$1` 绝对引用兼容（解析忽略 `$`）；`COUNTIF` 按范围+条件懒求值。
- 导出：`export_edited` 仍以 `sheet.to_result_rows()` 生成行（含数字格式后的显示值）；编辑样式不写入 XLSX 样式。

### 列配置网格（纯前端 + 既有 `update_column/rename_column/bulk_columns`）
- `.cfg-sheet` 网格 10 列；状态含排序 `sortCol/sortDir`、筛选、选区、内部剪贴板、撤销/重做（逆操作列表 `{t:'patch',col,patch,inv}` / `{t:'rename',from,to}`）；粘贴类型识别 `auto/numeric/categorical/datetime/bool`、布尔 `TRUE/FALSE/1/0/是/否/启用/停用…`。

### 做图样式（前端 `ChartView.opt`，不进入 Rust 契约）
- 新增选项：`barRadius(0-12), barGap(0-80 %), barOpacity(0-1), smooth(bool), lineDash("solid"|"dashed"|"dotted"|"dashdot"), markerShape("circle"|"square"|"diamond"|"triangle"|"none"), markerSize(1-8), areaOpacity(0-1), dataLabels(bool), dataLabelSize(8-16), dataLabelDecimals(0-4), tickCount(2-10), axisTitleX, axisTitleY`。
- 导出 `exportCanvas/exportImage/exportSVG` 共用同一渲染器与 `view.opt`；自定义轴标题存在时不绘制数据自带轴标签。

---

## 附录 V3.6 — 科研级做图、独立手动绘图、原始数据编辑/清洗、底栏进度

### 1. 命令契约（Tauri，`rename_all = "snake_case"`；入参 snake_case）
| 命令 | 说明 | 关键参数 → 返回 |
|---|---|---|
| `open_draw_window` | **async**，创建/聚焦独立手动绘图窗口（单例 label `draw` → `draw.html`，标题「数统 · 独立窗口做图」，1280×860） | `()` → `StudioWindowInfo{created,label:"draw",title}`（已存在时 `created:false` 并 unminimize/show/focus；同步命令会死锁，必须 async） |
| `save_draw_project` | **async**，保存 `.sdraw` 工程（原生保存对话框或显式路径） | `(path?: string, content: string)` → `SavedPath{path,saved_at}`；自动补 `.sdraw` 后缀 |
| `open_draw_project` | **async**，打开 `.sdraw`/`.json` 工程（原生打开对话框或显式路径） | `(path?: string)` → `DrawProject{path,content}` |
| `raw_open` | 为当前活动数据集创建/取得原始数据编辑副本 | `()` → `EditorMeta`（`source:"raw"`，`col_w`/`row_h`）；错误：未导入数据 `E_STATE` |
| `raw_page` | 读取原始数据编辑副本分页 | `(offset?:u32, limit?:u32)` → `EditorPage`（rows≤5000，`cells` 为显示文本，`raws`/`marks`） |
| `raw_set` / `raw_set_range` / `raw_clear_range` | 单元格/区域写入或清空（1-based，区域含端点） | 同 `editor_*` 对应命令 → `EditorPatch`；非法公式语法按普通文本保存（`from_raw` 容错） |
| `raw_fill` | 填充柄（平铺复制/数字等差序列） | `(src:[4], dst:[4], mode?:"auto"\|"copy"\|"series")` → `EditorPatch` |
| `raw_insert_rows` / `raw_delete_rows` / `raw_insert_cols` / `raw_delete_cols` | 行/列增删（至少保留 1 行 1 列） | `(at, count)` → `EditorPatch` |
| `raw_rename_col` | 重命名列（空/重名/超 60 字拒绝） | `(col, name)` → `EditorPatch` |
| `raw_sort` | 按列排序整表（区域+排序列+asc） | `(r0,c0,r1,c1,col,asc)` → `EditorPatch` |
| `raw_find` / `raw_replace_all` | 查找 / 全部替换（区分大小写可选） | 同 `editor_find` / `editor_replace_all` |
| `raw_undo` / `raw_redo` | 撤销/重做（200 步，快照含冻结/条件格式字段但 raw 模式不使用） | `()` → `EditorPatch` |
| `raw_apply` | 应用修改：写受管 CSV、重建画像、失效旧结果、清空编辑副本 | `()` → `SchemaView`；空行/空列返回 `E_VALIDATION` |
| `raw_close` | 放弃并关闭编辑副本（不修改数据集） | `()` → `bool` |
| `clean_scan` | 按选项检测并返回清洗报告（不修改数据集） | `(options?: CleanOptions)` → `CleanReport` |
| `clean_apply` | 执行清洗并替换活动数据集 | `(options?: CleanOptions)` → `CleanApplyResult{report, schema}`；清洗后无数据行返回 `E_VALIDATION` |

### 2. 数据结构（`src/clean.rs` / `src/model.rs`）
- `RawData { headers: Vec<String>, rows: Vec<Vec<String>> }`（文本表表示，缺失为空串）。
- `CleanOptions { trim_whitespace=true, normalize_missing=true, remove_duplicates=true, missing_strategy:"median"|"keep"|"drop"|"mean"|"mode"|"ffill", outlier_strategy:"winsorize"|"none"|"remove", outlier_k=1.5, drop_empty_cols=false }`（全部 `#[serde(default)]` 可选传入）。
- `CleanReport { before_rows, after_rows, before_cols, after_cols, missing_total, missing_filled, missing_dropped_rows, duplicates_removed, trimmed_cells, placeholders_normalized, outliers_detected, outliers_winsorized, outliers_removed_rows, empty_cols_removed, columns:[CleanColumnReport{name,kind:"numeric"|"text",missing,filled,outliers,winsorized,trimmed}], actions:[String], notes:[String] }`。
- `CleanApplyResult { report: CleanReport, schema: SchemaView }`。
- `DrawProject { path: String, content: String }`（`.sdraw` JSON 内容：`{format:"shutong-draw",version:1,width:1600,height:1000,grid:bool,shapes:[...]}`）。
- 受管数据文件：`<prefs_dir>/datasets/<dataset_id>/<安全化数据集名>.csv`；`Dataset.source_path` 指向该文件，`size/mtime` 同步更新；列画像按列名保留 `enabled/is_output/user_override` 与显式 `dist`；`AppInner.raw_edit: Option<SheetModel>` 在切换数据集/应用/关闭时清空。
- `AppInner::apply_raw_table(raw, prefs_dir)`：写 CSV（UTF-8，csv crate）→ `io::build_dataset` 重推断类型 → `io::profile_column` 重建画像 → 替换活动数据集 → `invalidate()`（存在结果时置 stale，dirty=true）。
- 版本：`APP_VERSION = "3.6.0"`；`short_version()` 仍用于 XLSX 属性（`数统 V3.6`）；`.stproj` `app = 数统 v3.6`。

### 3. 渲染器扩展（前端 `ChartView.opt` / `drawChart`）
- `figure`：`{title,subtitle,showTitle,showSubtitle,titleSize,subSize,titleBold,titleItalic,legend:[{name,color}],showLegend,legendPos:"bottom"|"top",legendLayout:"row"|"col",legendSize}`；省略 `figure` 时保持旧行为（纯图表主体）。
- `labelOffsets`：`{[key]:{dx,dy}}`，`key ∈ title|subtitle|legend|axisX|axisY|xTicks|yTicks|dataLabels`，偏移为相对画布宽高的归一化比例；渲染器在 `layout.labels` 返回各标签命中矩形（含 `ann:<id>`）。拖动交互在前端（`studio.js`：pointerdown 命中 → 更新偏移/标注坐标 → `view.paint()`；双击复位；`重置标签位置` 清空）。
- `annotations`：`[{id,text,x,y,size,bold,italic,color}]`（x/y 为全画布归一化坐标，绘制于最上层并进入 `layout.labels`）。
- `xTickRotate`（度）、`axisSize`（轴标题基准字号）、`fontFamily`（完整 CSS 字体栈；兼容 `sans/serif/mono`）；`axisTitleX/axisTitleY` 为空时直角坐标图默认显示数据自带 X/Y 轴标题。
- 导出：`exportCanvas(cfg)` / `exportImage` / `exportSVG` 统一使用 `opt.figure` + `includeTitle`/`includeLegend` 开关，保留标签偏移、标注与旋转；`chartToCanvas`（报告用）不传 `figure`，输出纯图表主体（报告既有行为不变）。SVG 上下文新增 `translate`/`rotate` 与字体族/字重/斜体输出。

### 4. 前端状态与页面
- `AppInner`/`store.state` 不变；新增 `window.__studioOverlay`（工坊调试句柄：`._view`、`._st`）与 `window.__draw`（绘图调试句柄：`shapes/selected/tool/dimensions/exportImage/projectJson/...`）仅用于自动化验收。
- 底栏进度：`#sb-prog` / `#sb-prog-fill` / `#sb-prog-pct` / `#sb-prog-eta`；`main.js` 监听 `run:start`、`run:done`、`run_progress`，文案键 `status.eta`（`剩余 {s} 秒` / `{s}s left`）、`status.eta_done`（`完成` / `Done`）。
- i18n：新增 `status.*`、`raw.*`、`clean.*`、`studio.*`（科研排版/预设/标注）、`draw.*` 键，zh/en 严格同集（`tests/i18n_tests.rs` 校验）。

## 附录 V3.7 — 1359 算法、手动绘图白板增强

### 1. 新增命令 `draw_pick_image`
| 命令 | 说明 | 关键参数 → 返回 |
|---|---|---|
| `draw_pick_image` | **async**，读取本地图片为 base64 data URL，供独立绘图窗口插入。支持 PNG/JPG/JPEG/WebP/BMP/GIF；无 `path` 时弹出原生文件选择对话框；文件上限 16 MB | `(path?: string)` → `DrawImage{name: String, data_url: String}`；`data_url` 形如 `data:image/png;base64,<...>`；错误：不支持的扩展名 / 超限 / 读失败 `E_VALIDATION` |

- `DrawImage`（`src/model.rs`）：`{ name, data_url }`，`#[derive(Debug, Clone, Serialize, Deserialize, Default)]`。
- 前端 `ui/js/draw/draw.js` 的 `insertImage(path = null)` 调用该命令；`path` 可显式传入（QA 驱动）或留空走原生对话框；图片按画布等比缩放（≤760×560）放入。

### 2. 绘图工程 `.sdraw` v2
- 结构：`{format:"shutong-draw", version:2, width:1600, height:1000, grid:bool, snap:bool, zoom:number, shapes:[...]}`（v1 工程可向下兼容读取）。
- 形状：统一 `{type, x, y, w, h, stroke, fill, lineWidth, dash, opacity, text?, fontSize?, fontFamily?, bold?, italic?, src?}`；`type ∈ select|pen|line|arrow|darrow|rect|roundrect|ellipse|diamond|triangle|text|image`；`src` 为 base64 data URL（图片对象）。
- 命令 `save_draw_project` / `open_draw_project` 契约不变（V3.6 附录），仅 `content` 内的 `version` 升为 2 并新增 `snap`/`zoom` 字段。

### 3. `window.__draw` 调试接口（V3.7 增强，仅供自动化验收）
```
get shapes / get selection / get selected / get tool / get zoom / get dimensions
setTool(name) / doUndo() / doRedo() / deleteSelection() / duplicateSelection()
zOrder(op) / redraw() / boxOf(shape) / getHandles()
exportImage(kind, opts) / saveProject() / openProject() / buildSvg() / projectJson() / insertImage(path?)
```
- `dimensions` → `{W:1600, H:1000, scale, zoom}`；`getHandles()` → `[{id, x, y}, ...]`（8 个缩放手柄）。
- 工具集合：`select|pen|line|arrow|darrow|rect|roundrect|ellipse|diamond|triangle|text`（11 个）。

### 4. 算法包 ext5
- `src/algo_ext5.rs` 暴露 `sig5 / stat5 / fin5 / opt5 / ml5 / nn5 / cls5` 七个 `pub fn(&Samples, &Value, u32) -> AppResult<AlgoOut>`；`src/algo_ext5_dispatch.rs` 由 `tools/gen_ext5.py` 生成名字→kind 映射。
- 分派链：`algo::run` 在 `algo_ext4` 之后转 `algo_ext5`；`algo_meta::ALGOS: [AlgoDef; 1359]`；`check_consistency()` 校验长度 1359 与分组计数。
- 数值稳定性：stat5:98 游程 Z 退化→0；opt5:48 Exponential 改负指数；nn5:38 softmax 减最大值稳定；cls5:9 Lambert W₋₁ 定义域钳制。

### 5. 版本
- `APP_VERSION = "3.7.0"`（`env!("CARGO_PKG_VERSION")`）；`short_version()` → `"3.7"`（XLSX/PDF 属性「数统 V3.7」）；`tauri.conf.json` 窗口标题「数统 V3.7」；底栏 `v3.7.0 · Aurora`。

## 附录 V3.9 — 绘图 PDF/渐变/阴影、raw 样式命令、分列 as_text、VLOOKUP

### 1. SH1 新增 5 个 `raw_*` 薄命令（全部 `EditorPatch`，1-based 闭区间）
| 命令 | 入参 | 返回 | 校验 |
|---|---|---|---|
| `raw_style` | `r0,c0,r1,c1: u32`, `patch: serde_json::Value` | `EditorPatch` | 仅允许 `bold/italic/align/color/bg`；出现 `numfmt` 键一律 `E_VALIDATION`（原始数据抽屉不开放数字格式） |
| `raw_border` | `r0,c0,r1,c1: u32`, `edges: String`, `color: String`, `style: String` | `EditorPatch` | `edges ∈ {none,outer,all,top,bottom,left,right}`；`style ∈ {solid,dashed,dotted}` |
| `raw_validation_add` | `r0,c0,r1,c1: u32`, `kind: String`, `items: Vec<String>`, `min: Option<f64>`, `max: Option<f64>`, `allow_blank: bool`, `message: String` | `EditorPatch` | `kind ∈ {list,number,date}`；list 不可空；`min<=max` |
| `raw_validation_clear` | `r0,c0,r1,c1: u32` | `EditorPatch` | 1-based 坐标 |
| `raw_freeze` | `rows: u32`, `cols: u32` | `EditorPatch` | `0<=rows,cols<=50`，超限 `E_VALIDATION` |

所有 `EditorPatch` 均由 `SheetModel::patch_ok/patch_err/finish()` 生成，保证 `freeze / cf_rules / validations / validations_removed` 字段完整回显；行/列坐标 0 视为 `E_VALIDATION`，`r0>r1` 或 `c0>c1` 为干净 no-op。视图态全部不写 `.stproj`/XLSX，进入既有 undo/redo 快照。

### 2. SH2 `set_range` 可选参数（不新增命令）
- `editor_set_range(row, col, block, src_row?, src_col?, as_text?: Option<bool>)`、`raw_set_range(row, col, block, as_text?: Option<bool>)`。
- `as_text = Some(true)` 时调用 `SheetModel::set_range_as_text()`，内部 `assign_cell(..., force_text=true)`：数字串跳过 `parse::<f64>()` 以 `CellKind::Text`（marks=1）写入，公式（以 `=` 开头）仍按公式解析；任一项失败整批 `restore(&before)` 回滚。省略参数与 `None` 完全兼容 V3.8 行为。

### 3. SH3 VLOOKUP 精确匹配（仅扩展求值器与白名单）
- `src/sheet.rs` `known` 加入 `"VLOOKUP"`；`eval_ast()` 在 eager flatten 之前惰性取 `SExpr::Range` 坐标；第 2 参非 `Range` 返回 `#REF!`，返回列越界返回 `#REF!`。
- 支持 3 参 `VLOOKUP(lookup_value, table_array, col_index_num)` 与 4 参 `VLOOKUP(..., 0/FALSE)`；其余第 4 参、参数个数错误、未命中均返回 `#VALUE!`（`CellErr::Value`，不改 `CellErr` 枚举）；不做近似匹配/通配符。

### 4. `.sdraw` v2 可选字段（DR2/DR3，version 仍为 2）
- 形状对象新增可选键：`gradient: { from: #RRGGBB, to: #RRGGBB, angle: 0..360 }`（0° 左→右，90° 上→下，顺时针；`fill === 'none'` 时不生效）、`shadow: { color: #RRGGBB, blur: number, offsetX: number, offsetY: number }`（6 位色，透明度复用 shape `opacity`）。
- Canvas 与 SVG 共用 `gradientEndpoints(sh)` 端点公式（`gradientUnits="userSpaceOnUse"`）与 `shadowOf(sh)` 参数；SVG `<defs><linearGradient>` / `<filter><feDropShadow>` 的 id 由 `svgDefId(prefix,index,token)` 保证单次导出内唯一。
- 旧工程无上述键走纯色/无阴影；V3.8 回读 V3.9 工程忽略未知键。

### 5. DR1 绘图 PDF 导出（复用既有命令）
- `export_pdf_report(dir: Option<String>, base_name: Option<String>, title: String, pages: Vec<String>) -> ExportOut{files, bytes, elapsed_ms}` 契约不变；绘图窗口 `exportImage('pdf')` 以 `renderOffscreen(scale, grid, false)` 的 `data:image/jpeg;base64,...` 作为 `pages` 单元素传入，UI 提示取 `files[0]`；单页 A4 竖版 letterbox 留白。

### 6. 版本与调试接口
- `APP_VERSION = "3.9.0"`，`--version` → `数统 V3.9.0 (Aurora)`；窗口标题「数统 V3.9」；状态栏 `v3.9.0 · Aurora`；XLSX 文档属性 creator `数统 V3.9`。
- `window.__draw` 新增 `effects` / `svgDefs` / `setEffect(kind, patch)`；`window.__editor` 新增 `appliedStyle` / `sharedMenuNames`；`window.__rawEditor` 新增 `styles` / `freeze` / `validations` / `cfRules` / `splitPreview` / `appliedStyle`。

## 附录 V4.0 — 独立窗口数据分布统计图

### 1. 唯一新命令 `chart_source_meta`
- 签名：`chart_source_meta() -> AppResult<ChartSourceMeta>`；无入参，只读，不修改 `AppState`。
- 返回 `ChartSourceMeta`（`src/model.rs`）：`{ hasResult: bool, resultVariables: string[], columns: string[], defaultVariable: string }`。
  - `resultVariables` = `AppInner.result.variables`（无结果时空数组）。
  - `columns` = 当前活动数据集数值列名（`dtype == "numeric"`）。
  - `defaultVariable` = `resultVariables[0]` 或首个数值列，无则空串。
- 注册于 `src/lib.rs`；独立绘图窗口通过 `call('chart_source_meta')` 枚举数据源，取数仍复用既有 `chart_data(req: ChartRequest)`。

### 2. 向后兼容可选字段
- `ChartRequest.values: Option<Vec<f64>>`（`#[serde(default)]`）：CSV 等外部数值数组直接入图；`fetch_samples()` 最优先取该字段（非空即生效，优先于 `source='column'` / `variable` / `inner.result`），不写 `AppInner`。前端 CSV 解析上限 `MAX_POINTS = 100000`，超出截断并提示。
- `ChartData.meta.stats`（内嵌既有 `meta: serde_json::Value`，不新增结构字段）：分布类图表（`histogram/density/cdf/box/violin/qq/pp/ridgeline`）在取到有效样本后注入 `{n, mean, median, sd, q1, q3, min, max}`，`sd` 为样本标准差（ddof=1），统计复用 `mathx`；空数组时 `stats` 为 `null`。旧调用方忽略该键。

### 3. 图表对象 `type:'chart'`（`.sdraw` v2 可选键，version 仍为 2）
- 字段：`{type:'chart', x, y, w, h, name?, opacity?, layerId?, groupId?, rotate?, skewX?, skewY?, chart?, opts?, data?, thumb?, rev?}`。
- `chart`：`{kind, source, variable?, column?, bins?, kde?, cumulative?, refs?, palette?}`；`kind` 严格取 8 类 `histogram/density/cdf/box/violin/qq/pp/ridgeline`。
- `opts`：`{colors?, themeSnap?, figure?}`（配色、主题快照、标题/图例），保证跨主题/设备回读观感一致。
- `data`：完整自包含 `ChartData` 真源；`thumb`：PNG dataURL 仅作 `data` 缺失时的回退预览；`rev`：数据/参数版本号，缩放只改 `w/h` 不动 `rev`。
- 全部新增键可选；V3.9 读取 V4.0 工程对未知 `type:'chart'` 安全跳过，V4.0 读取旧工程行为不变。

### 4. 导出与调试接口
- 单源不变式：Canvas 主渲染、PNG/JPEG、SVG、PDF 统一由 `chartToCanvas(data, opt, cfg)` 生成离屏画布并 `toDataURL('image/png')`；SVG 以 `<image href="data:image/png;base64,…" preserveAspectRatio="none">` 嵌入；PDF 复用 `export_pdf_report`，入参与 `ExportOut{files,bytes,elapsed_ms}` 返回结构不变。
- `window.__draw` 新增 `chartTypes` / `chartObjects` / `chartCache` / `chartSourceMeta` / `dataSources` / `csvValues` / `insertChart(spec)` / `refreshChart(idOrShape)`；原有 `effects` / `svgDefs` / `setEffect` / `boxOf` 等保持不变。
- 版本链路：`APP_VERSION = "4.0.0"`，`--version` → `数统 V4.0.0 (Aurora)`；窗口标题「数统 V4.0」；状态栏 `v4.0.0 · Aurora`；XLSX 文档属性 creator `数统 V4.0`。

## 附录 V4.3 — CF 单条管理与 raw CF 对等（4 个薄命令）

| 命令 | 入参 | 返回 | 契约 |
|---|---|---|---|
| `editor_cf_remove` | `id: u32` | `EditorPatch` | 按 `CfRule.id` 删除单条规则；命中 `cf_removed=1`；`id` 不存在返回 `E_VALIDATION("规则不存在")` 且规则/撤销栈零改动 |
| `editor_cf_move` | `id: u32`, `dir: String` | `EditorPatch` | `dir ∈ {up,down}` 与相邻规则交换优先级；不存在/非法 dir/边界返回 `E_VALIDATION` 且零改动；`cf_rules` 回显最新顺序 |
| `raw_cf_add` | `kind: String`, `r0,c0,r1,c1: u32`, `op: Option<String>`, `v1,v2: Option<f64>`, `color: Option<String>`, `colors: Option<Vec<String>>` | `EditorPatch` | 逐行镜像 `editor_cf_add`，转调 `g.raw_edit.cf_add`；行列 0 返回 `E_VALIDATION` |
| `raw_cf_clear` | `r0,c0,r1,c1: u32` | `EditorPatch` | 逐行镜像 `editor_cf_clear`，按区域相交批量删除并回显 `cf_removed` |

四命令均在 `src/lib.rs` 注册，`SheetModel::cf_remove_by_id`/`cf_move` 为纯薄封装（非法入参在 `snapshot()` 前 `?` 原子拒绝）；`CfRule`/`EditorPatch` 结构不变，零模型/导出契约变更。版本链路 4.3.0（`数统 V4.3.0 (Aurora)` / 标题「数统 V4.3」/ XLSX creator「数统 V4.3」）。

## 附录 V4.4 — raw CF 单条管理与优先级（2 个薄命令）

| 命令 | 入参 | 返回 | 契约 |
|---|---|---|---|
| `raw_cf_remove` | `id: u32` | `EditorPatch` | 锁 `g.raw_edit`，转调 `SheetModel::cf_remove_by_id(id)`；命中 `cf_removed=1`；不存在返回 `E_VALIDATION("规则不存在")` 且零改动 |
| `raw_cf_move` | `id: u32`, `dir: String` | `EditorPatch` | 锁 `g.raw_edit`，转调 `SheetModel::cf_move(id, &dir)`；`dir ∈ {up,down}`；不存在/非法 dir/边界返回 `E_VALIDATION` 且零改动 |

两命令均注册于 `src/lib.rs`，`EditorPatch`/`CfRule` 结构不变，非法入参在 `snapshot()` 前原子拒绝；`openCfManager()` 以 `${prefix}_cf_*` 统一调用，两抽屉完全对等。版本链路 4.4.0（`数统 V4.4.0 (Aurora)` / 标题「数统 V4.4」/ XLSX creator「数统 V4.4」）。

## 附录 V5.0 — `.sdraw` version:3（纯前端，后端零命令）

- `.sdraw` 升 `version:3`，新增可选 `pages: Array<{id,name,width,height,background,shapes,layers,activeLayer,nextGroup,userGuides,showRulers}>`、`activePage: number` 与 shape 可选 `filterChain: Array<{kind,value,enabled}>`（7 类固定顺序 `blur→brightness→contrast→saturate→hue-rotate→sepia→invert`）。
- **兼容镜像**：v3 顶层 `shapes`/`layers`/`userGuides` 始终同步 `pages[activePage]`，保证 V4.x `openProject()` 对 `Array.isArray(d.shapes)` 的硬校验通过；v2 读为单页 `pages[0]`。
- **滤镜单源**：`filteredShapeImageFor(sh)` 离屏一次 `ctx.filter` → PNG dataURL，Canvas `drawImage`、SVG `<image href>` 与 PNG/JPEG/PDF 四导出共享同一 dataURL；无 `<feGaussianBlur>` 双写；`ctx.filter` 不支持时降级不写字段。
- **多页导出复用**：`export_pdf_report(pages: Vec<String>)` 入参与 `ExportOut` 返回不变（≤30 页）；`save_chart_export` 逐页调用，入参与返回不变；`.stproj` schema 不变；版本链路 5.0.0（`数统 V5.0.0 (Aurora)` / 标题「数统 V5.0」/ XLSX creator「数统 V5.0」）。

## 附录 V5.1 — 工作簿壳层命令与跨表求值（6 个新命令）

| 命令 | 入参 | 返回 | 契约 |
|---|---|---|---|
| `sheet_add` | `name: String` | `WorkbookView` | 名称去重后追加空 `SheetModel`，`active` 指向新表并重绑 `edit`；首次调用把当前 `edit` 作为 `Sheet1` 纳入工作簿 |
| `sheet_remove` | `idx: u32` | `WorkbookView` | 至少保留 1 表（否则 `E_VALIDATION`）；`idx` 钳制到末表；移除后 `active` 跟随调整并重绑 `edit` |
| `sheet_rename` | `idx: u32`, `name: String` | `WorkbookView` | 空名/越界返回 `E_VALIDATION`；名称去重；同步改写全部表中 `Sheet旧名!` 公式文本 |
| `sheet_switch` | `idx: u32` | `WorkbookView` | 仅改 `active` 并重绑 `edit`，不产生单元格撤销记录；越界返回 `E_VALIDATION` |
| `sheet_copy` | `idx: u32` | `WorkbookView` | 深拷贝 `SheetModel` 并插入其后，自动命名为 `原名 (2)`（去重），`active` 指向副本 |
| `sheet_move` | `idx: u32`, `to: u32` | `WorkbookView` | 移动工作表到目标位置，`active` 按表名跟随，不产生单元格撤销记录 |

`WorkbookView = { names: Vec<String>, active: usize, sheet: String }`；`EditorMeta` 新增可选 `workbook: Option<WorkbookView>`（加法式，旧调用方忽略）；`EditorPage`/`EditorPatch` 已含可选 `sheet: Option<String>`。既有 117 个单表命令签名零改动。

- **跨表求值**：`parse_formula()` 识别 `SheetName!A1` / `'My Sheet'!A1:C5`；`eval_ast()`/`cell_value()`/`flatten_range()` 的 cache/visiting 键为 `(sheet_idx,r,c)`，循环返回 `#CIRC!`、未知表返回 `#REF!`；`editor_page` 自动同步 `edit` 入工作簿并两轮重算全部表。
- **`.stproj` 可选 `workbook`**：`{activeSheet, sheets:[{name,cols,rows,raws,styles,merges,freeze,cf_rules,validations}]}`；`open_from_doc()` 缺该键读为单表，`check_v14_compat.py` → `V14_COMPAT OK`；数据透视表为纯前端视图态，配置与结果均不写盘。
- **导出**：`export_workbook_sheets(path, sheets, title)` 遍历多 sheet 写 XLSX，缺省 `export_edited` 入参与返回结构不变；版本链路 5.1.0（`数统 V5.1.0 (Aurora)` / 标题「数统 V5.1」）。

---

## 附录 V5.2 — 工作簿导出、批注/超链接、高级排序与查找

所有新命令沿用 `AppResult<T>`；既有命令入参与返回结构不变。

| 命令 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `export_workbook_xlsx` | `dir?: Option<String>`, `base_name?: Option<String>` | `ExportOut` | 先同步活动表，随后导出工作簿全部工作表；typed 写数值/布尔/公式/样式/冻结/合并/批注/超链接 |
| `editor_comment_set` | `row: u32`, `col: u32`, `text: String` | `EditorPatch` | 1-based 坐标；空文本删除批注；可撤销，回显 `comments` |
| `editor_link_set` | `row: u32`, `col: u32`, `url: String`, `display?: Option<String>` | `EditorPatch` | 1-based 坐标；空 URL 删除超链接；前端仅放行 http/https/mailto |
| `editor_sort_multi` | `r0,c0,r1,c1: u32`, `keys: Vec<SortKey>`, `has_header: bool` | `EditorPatch` | `SortKey { col: u32, asc: bool }`；多关键字稳定排序，可选保留表头 |
| `editor_find_adv` | `query: String`, `match_case: bool`, `mode: String`, `include_formulas: bool` | `Vec<[usize; 2]>` | `mode` ∈ `text \| regex \| wildcard`；返回 1-based 命中坐标 |
| `editor_replace_adv` | `query`, `replace: String`, `match_case: bool`, `mode: String`, `include_formulas: bool` | `EditorPatch` | 非法正则返回 `AppError::validation`，不 panic |

### `.stproj` 附加式兼容扩展
- 工作簿模式：`workbook.sheets[i]` 可选 `comments: [[r,c,text],...]`、`links: [[r,c,url,display,tooltip],...]`。
- 单表模式：顶层可选 `comments` / `links`（同结构）；V1.4 读取器忽略未知键。打开时暂存于 `AppInner.pending_*`，由 `editor_open` 应用至新建的 `edit` 与 `workbook.sheets[0]`。

### `.sdraw` v3 页面尺寸
- `pages[i]` 可选 `width`、`height`、`background`（px）；`doc.unit` ∈ `px | mm | in` 仅影响标尺与尺寸提示。顶层 `shapes/layers/userGuides` 仍为 `pages[activePage]` 镜像，兼容 V4.x 读取器。

---

## 附录 V5.3 — 命名区域、行列尺寸与扩展函数

所有新命令沿用 `AppResult<T>`；既有命令入参与返回结构不变（仅 `editor_validation_add` 末尾追加可选 `source`）。

| 命令 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `name_add` | `name: String`, `ref_text: String`, `sheet: Option<String>` | `Vec<DefinedName>` | 名称 `^[A-Za-z_][A-Za-z0-9_.]*$` 且不与 A1 冲突；`ref_text` 支持 `A1`、`A1:B5`、`Sheet!A1:B5`、`'My Sheet'!A1`；非法返回 `AppError::validation` |
| `name_remove` | `name: String` | `Vec<DefinedName>` | 删除命名区域，返回剩余列表 |
| `name_list` | — | `Vec<DefinedName>` | 列出全部命名区域 |
| `editor_col_width` | `col: u32`, `width: f64` | `EditorPatch` | 1-based 列宽（px），纳入 undo/redo |
| `editor_row_height` | `row: u32`, `height: f64` | `EditorPatch` | 1-based 行高（px），纳入 undo/redo |
| `editor_autofit_col` | `col: u32` | `EditorPatch` | 按内容自动适配列宽，钳制 48..420 |
| `editor_autofit_row` | `row: u32` | `EditorPatch` | 自动适配行高，钳制 24..160 |
| `editor_dimensions_reset` | — | `EditorPatch` | 清除自定义行高/列宽 |

### `.stproj` 附加式扩展
- 顶层可选 `defined_names: [{name, sheet, ref_text}, ...]`；V1.4 读取器忽略该键。
- 工作表对象可选 `col_widths` / `row_heights`（索引→像素 map），`EditorMeta` 加法式新增 `row_heights`。

### 公式语义
- 未定义裸标识符由 `#VALUE!` 调整为 `#NAME?`（Excel 一致）；命名区域解析不区分大小写。
- 新增 17 个函数：`SUMIFS`、`AVERAGEIF`、`MAXIFS`、`MINIFS`、`IFS`、`SWITCH`、`SUBTOTAL`、`ROUNDUP`、`ROUNDDOWN`、`CEILING`、`FLOOR`、`TEXT`、`VALUE`、`ISNUMBER`、`ISBLANK`、`ISERROR`、`COUNTBLANK`；`MAXIFS`/`MINIFS` 从 `±∞` 折叠、无命中返回 `0.0`。

### SVG / Canvas 图案填充
- `.sdraw` v3 对象可选 `pattern: {kind,angle,spacing,color,bg,scale}` 与 `fill:'pattern'`；`kind` ∈ `hatch|crosshatch|dots|checker|brick`；可选 `lineCap`/`lineJoin`/`miterLimit`/`startArrow`/`endArrow`。
