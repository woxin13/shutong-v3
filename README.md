# 数统 V5.0（Aurora）— Rust + Tauri 2 重写版

> 用 **Rust + Tauri 2** 重写「数统」蒙特卡洛模拟工具，并以 **Aurora 设计系统** 全面重塑界面与窗口体验（深色 ink / 浅色 paper 双主题、无边框自绘 56px 顶栏、极光渐变、玻璃拟态浮层、全内联 SVG 图标、中英双语、1120×720 不破版）。
> 旧版 `montecarlo_tool/` 保持只读未改动；本目录是全新扁平工程（crate 根 = `shutong_v3/`）。

---

## 1. 快速开始

```powershell
# 1) 构建（必须 GNU host 工具链 + MinGW gcc，见 .cargo/config.toml）
powershell -File scripts\build.ps1

# 2) 测试（全量 cargo test，详见 §4）
powershell -File scripts\test.ps1

# 3) 打包到 release\数统V3\（exe 改名 数统V3.exe + WebView2Loader.dll）
powershell -File scripts\package.ps1

# 4) 运行
.\release\数统V3\数统V3.exe
.\release\数统V3\数统V3.exe --version      # 数统 V5.0.0 (Aurora)
.\release\数统V3\数统V3.exe --selftest     # 无窗口核心链路自检 → SELFTEST OK
.\release\数统V3\数统V3.exe --guismoke     # 建窗口 + 前端自检 → GUISMOKE OK（由 smoke_report 回传）

# 受限会话（禁止 Chromium 沙箱的 Agent / 容器 / 部分 RDP 环境）里 WebView2 会崩溃，可临时绕过：
# $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--no-sandbox"; .\release\数统V3\数统V3.exe --guismoke
# 普通桌面会话不需要任何环境变量（详见 §7.1）。
```

构建环境要点（硬约束）：
- `cargo +stable-x86_64-pc-windows-gnu build --release`；默认 msvc 缺链接器不可用。
- `PATH` 需前置 `C:\Users\ASUS\.cargo\bin` 与 `D:\qt\Tools\mingw1310_64\bin`。
- `.cargo/config.toml` 指定 `linker = D:\qt\Tools\mingw1310_64\bin\gcc.exe`。
- 运行要求：系统已安装 **Microsoft Edge WebView2 Runtime**（Win11 自带；本机 159.0.4402.55）。GNU 构建产物 `WebView2Loader.dll` 必须与 exe 同目录。
- 版本锁定：`Cargo.lock` 入库（`calamine 0.26` 需 `zip = "=2.2.2"`，否则 zip 2.6 的泛型变更会导致编译失败——已锁定）。

---

## 2. 功能总览（对照 PRD P0）

### 2.1 视觉与壳（Aurora）
| 项 | 状态 | 说明 |
|---|---|---|
| Aurora Token（ink 默认深色 / paper 浅色） | ✅ | `ui/css/tokens.css`；组件/页面 CSS 只使用 `var(--*)`、`transparent`、`currentColor`、`color-mix()`（唯一例外说明见 §7.4）。⚠ token `--fs-*` 采用 `字重 字号/行高` 顺序（CSS `font` 简写要求字重在前），否则 `font: var(--fs-body) var(--font-ui)` 会被浏览器整条忽略（修复前退回默认 16px 字体） |
| 无边框自绘 56px 顶栏 | ✅ | `decorations:false`；拖动（mousedown 内同步 `startDragging()`）、双击最大化、最小化/最大化(还原)/关闭三按钮；`dirty` 时关闭拦截确认 |
| 左侧 5 步导航（可折叠） | ✅ | 数据 / 数据配置 / 模型与算法 / 参数与指标 / 结果与导出；折叠状态记忆到 `prefs.json` |
| 玻璃拟态浮层 | ✅ | 顶栏、抽屉、Toast、Tooltip、弹窗；卡片/页面不使用 backdrop-filter |
| 极光渐变强调（同屏 ≤3 处） | ✅ | 主按钮、激活导航、KPI 下划线/图表主色 |
| 微动效 | ✅ | 按钮 hover、抽屉、弹窗、切页 fadeUp、分段滑块、卡片选中、Toast 弹入、图表入场；支持 `prefers-reduced-motion` 与 `data-reduced=1` |
| 图标 | ✅ | 全内联 SVG（`ui/js/icons.js` 约 60 个，stroke=currentColor），**无 emoji、无图标字体** |
| 中英双语 | ✅ | `ui/js/i18n.js`（zh/en 键集完全一致，测试强制）+ `applyI18n()`；领域标签（指标/分布/算法名）由 Rust / JS 词表提供 |
| 1120×720 适配 | ✅ | 自适应网格 + 媒体查询；`min-width:0` 防溢出；实测 1120×720 无横向滚动、无文字裁切（见 §5 审计） |
| Toast / 空态 / 加载态 / 虚拟表 | ✅ | 5 页各有空态；Toast 堆叠 ≤3；`vtable` 固定行高 + 行池（DOM 行 ≤40） |
| 无原生控件 | ✅ | 开关/分段/复选/滑块均为自绘组件 |

页面：
1. **数据总览**：发光拖拽区（Tauri `onDragDropEvent` 真实路径 + 点击 rfd 对话框）、4 个统计瓦片、数据集切换、列类型 chips、虚拟预览表。
2. **数据配置（抽屉，不遮顶栏）**：列画像（序号/内联改名/类型下拉/置信度条/缺失/异常/数值统计/启用+输出开关/分布 chip）、分布 popover（自动拟合 / 经验分布 / 25 种分布 + 参数校验）、批量（启用全部/禁用全部/清空输出/分布→输出）、删除确认。
3. **模型与算法**：三段模式控件；拟合推荐卡（最优分布+参数+AIC+KS p+Top3；类型/最优标签为纯文本，无按钮/胶囊底色）；公式编辑器（等宽 + 实时校验条 + 绑定解析列表 + 位置提示）；**1359 个内置算法**卡片（搜索 + 分组筛选，库弹窗动态计数）+ 动态参数表单 + JSON 双向同步 + 校验/警告条；**自建算法工坊**（安全表达式脚本、参数表、试算、保存/编辑/重命名/删除、设为默认算法）。
4. **参数与指标**：运行参数（迭代次数/种子/置信水平/目标精度/**21 种经典抽样引擎：MC / LHS / Halton / MCMC / IS / 逆变换 / 分层 / MLHS / Sobol / Faure / Hammersley / 格点 / 对偶变量 / 控制变量 / 拒绝采样 / 切片 / 自适应 MH / HMC / 重尾 t 重要性 / 自适应重要性 / 系统抽样**/分位数 chips/风险阈值+方向/迷你分布图开关，错误内联）+ 预检卡 + 自定义指标（新建/试算/删除）+ 19 指标分组卡片（默认选中 12 项：含 VaR/CVaR）+ **算法指标分组（V3.4）**：「算法指标 · 当前算法：<名称>」以同款卡片列出当前算法的专属指标（利润模型等通用算法 11 项、回归 8 项、分类 10 项、Black-Scholes 8 项、频谱 6 项、小波 6 项……），可逐项勾选/全选/清空，计入「已选 x / y」，并按算法分别记忆选择（默认全选）。
5. **结果与导出**：变量 chips、5–6 张 KPI 卡（30px 数值 + 极光下划线 + 30 桶迷你分布条）、**算法统计指标卡（按当前算法与所选算法指标计算，6–12 项领域指标瓦片）**、虚拟结果表（搜索/排序/Ctrl+C TSV；**算法指标同时作为 `算法指标` 行并入统计指标表**）、敏感性卡、收敛卡（目标精度即时重算）、过期琥珀条、底部操作栏。
6. **做图工坊**：**43 种图形**（V3.3 新增核密度、正态 P-P、小提琴、山脊、误差棒、堆叠面积、玫瑰、哑铃、子弹、六边形分箱、二维密度等高线、相关矩阵热图、频谱、小波时频、ROC、残差图）、**按当前算法推荐图表**（拟合/公式/回归/分类/频谱/小波/时间序列/金融/综合评价映射 + 推荐区与 ★ 标记）、6 套主题感知配色 + **完全自定义配色**（背景/文字/网格/坐标轴颜色、自定义系列色板、网格线宽/坐标轴线宽/零参考线/刻度字号）、图例（显示/位置/方向/字号）、字体（字族/缩放）自定义、**科研级导出**（PNG/JPEG/SVG；1280×800 / 2K / 4K / A4 300 DPI 3508×2480 / A4 600 DPI 7016×4960 / A4 1200 DPI 14032×9920 / 自定义，含标题/副标题/图例/透明背景，按目标像素原生渲染）。

### 2.2 Rust 后端（真实计算）
| 模块 | 状态 | 说明 |
|---|---|---|
| 导入 | ✅ | CSV（UTF-8 BOM → UTF-8 → GB18030 嗅探 + `, ; \t` 分隔符嗅探）、XLSX/XLSM（calamine，每 sheet 一数据集）、JSON（records / 列式 / columns+rows）；失败不产生半状态 |
| 列画像 | ✅ | 类型推断（numeric / categorical / datetime / bool / empty）+ 置信度 + 缺失 + 离群（3σ）+ 数值统计；`type_override` 可重算类型 |
| 分布 | ✅ | **45 种**：12 核心连续 + 5 离散 + PERT + 7 个连续仅手动参数 + **V3.2 新增 20 种**（invgauss/gpd/loglogistic/halfnorm/halflogistic/lomax/kumaraswamy/erlang/nakagami/skewnorm/burr12/genlogistic/maxwell/chi/betaprime/frechet/loguniform/bernoulli/zipf/logseries）；`logpdf` 全量、`cdf` 连续闭式（偏正态 Owen T）、20 个新分布均有采样/拟合单测 |
| 自动拟合 | ✅ | 连续候选池 **20**（经典 12 + 逆高斯/GPD/对数逻辑斯蒂/半正态/洛马克斯/爱尔朗/中上/偏正态）+ 离散池 **6**（+伯努利）；AIC 排序 + Top3 + KS p（连续，p<0.05 回退经验分布并给中文原因）；n<30 → 经验分布；缓存 |
| 19 指标 | ✅ | 口径按架构 §4.2（ddof=1、无偏 skew/kurt、线性分位、VaR/CVaR 上下尾、risk_prob 严格不等号、percentile bootstrap CI 独立流 `seed^0xC1`）；`—` 边界规则 |
| 主公式 | ✅ | 递归下降解析（无 eval）；`+ - * / ^`、比较 `< <= > >= == !=`（返回 1/0）、`abs sqrt exp ln log log10 log2 min max pow mod round floor ceil sign sin cos tan asin acos atan sinh cosh tanh hypot clamp if`；绑定 `var = 列` / `var : 分布, p1, p2` |
| **自定义指标（双语言方言）** | ✅ | 同时支持 **V1.4 聚合方言**（`mean() median() std() var() sem() cv() iqr() min() max() sum() count() quantile(p) percentile(p) prob_gt(v) prob_lt(v) skew() kurt()` + `n pi e`，例：`quantile(95) - quantile(5)`、`std() / mean()`、`prob_gt(100)`）与 **V3 数组表达式**（`x` 为样本数组，例：`sqrt(max(x, 0))` 取均值）。`validate_custom_metric` 用 1000 点 N(0,1)（固定种子）试算 |
| 模拟引擎 | ✅ | 三模式；**21 种可替换抽样引擎**：`mc` / `lhs` / `halton` / `mcmc` / `is` + V3.3 新增 16 种经典算法 `inv` 逆变换、`strat` 分层、`mlhs` 中位拉丁超立方、`sobol`、`faure`、`hammersley`、`lattice` Korobov 格点、`antithetic` 对偶变量、`control` 控制变量、`rejection` 拒绝采样、`slice` 切片抽样、`amh` 自适应 Metropolis、`hmc` 哈密顿蒙特卡洛、`tis` 重尾 t 重要性抽样、`ais` 自适应重要性抽样、`systematic` 系统抽样；闭式分布走 F⁻¹(u)、其余参考分位映射，离散/经验自动回退分层分位；每变量独立子流（mc 与 V3.1 逐值一致）；取消检查（E_CANCELLED 不写状态）、`run_progress`、同 seed 逐值可复现；**同时保留输入样本（图表用）与输出样本（导出用）** |
| 1359 内置算法 | ✅ | `algo_meta` 1359 项元数据 + 硬类型校验 + `min_inputs` 警告 + 一致性自检；`algo_ext3.rs`、`algo_ext4.rs`、`algo_ext5.rs` 分别提供 300、300、600 项扩展包，且由 `all_1359_algorithms_are_callable` 做全量真实调用验证。 |
| 自建算法 | ✅ | 安全表达式脚本（逐样本求值，无外部代码执行）：输入 `x1…xN`、按名引用参数（number/int/bool）、`变量 = 表达式` 中间变量、最后一行为输出、比较与 `if/clamp` 等函数；自动推导最少输入数；保存前后端复验；`custom_algorithms.json` 持久化 + `.stproj` 内嵌随项目携带；可编辑/重命名/删除/设为默认；上限 100 个 |
| 算法统计指标 | ✅ | `algo_metrics.rs` 按算法家族自动计算并随结果返回：回归 8 项（含全部新增回归/MLP）、分类 9 项+混淆矩阵（含全部新增分类器）、Black-Scholes 8 项、期权收益 8 项、比率与收益/回撤/SGR 6–10 项、决策量/IRR 8–9 项、**频谱 7 项**（主频/谱质心/谱熵/直流/峰值/有效频点）、**小波 6 项**、通用与自建 11 项输出分布画像；大样本等距抽样至多 5 万；结果页独立卡片 + **并入主统计指标表（group=算法指标，metric_key=algo:*）** + XLSX「算法指标」sheet；**V3.4 起在「参数与指标」的统计指标面板内按当前算法逐项选择**（`ParamsView.algo_metrics` 按算法名映射保存勾选键，缺省=全选；`algo_metrics_catalog` 返回当前算法可选目录；未勾选项不计算、不入表、不进入 XLSX） |
| 敏感性 | ✅ | Spearman ρ（平均秩）+ SRC（标准化 OLS + 1e-10 岭）+ R² + 条件数（Jacobi）→ notes；仅公式/算法模式且输入 ≥2 |
| 收敛 | ✅ | 检查点（n≤200 → 1..n；否则 100 几何 + 100 线性、≤200、末点 n）；Welford 单遍；`mc_se/half(z=1.96)/rel%/reached/required_n`；改目标精度仅重算 `required_n/reached` |
| **`.stproj`（V1.4 双向兼容）** | ✅ | 读写均按 **V1.4 `app/core/project.py` schema**：`data{path,file_name,size,mtime,dataset}`、`columns{type_override,enabled,is_output,dist:{dist,params}|null}`（自动拟合写 `null`，V1.4 不再报 `unknown_dist:auto`）、`formula{expr,vars}`（`var:{column}` / `{dist,params}`）、`algorithm{name,params}`、`custom_metrics[{name,expr,description}]`、`sampling{n_trials,seed}`、顶层 `metrics / percentiles / risk{threshold_enabled,threshold,direction,confidence(0-100)} / convergence{target_rel_pct} / ui{show_histogram}`、`result_sheet` 透传。读取双兼容（V1.4 键优先，兼容 V3 旧草稿 `formula.bindings`、`sampling.*` 嵌套参数、`risk.enabled`、`data.name`、小数 confidence）。空 `algorithm.name` 不告警（D9）。原子写（tmp+rename）；缺列/未知算法 warning；数据缺失 → relocation（`relocate_data`/`abort_open_project`）期间状态不变 |
| 导出 | ✅ | CSV（UTF-8-SIG、汇总 `变量,指标,指标(EN),数值,显示值,分组` + `_samples.csv`、注入防护）；**`_samples.csv` 与 XLSX「抽样明细」为输出样本列**（算法模式=算法输出变量、公式模式=`公式结果`、fit 模式=输出变量）；XLSX 3–4 sheet（统计汇总 / 抽样明细 / 算法指标[算法模式] / 敏感性分析）+ **文档属性**（Title=导出名、Subject=`算法：<名>`/`公式：<expr>`/`模式：数据拟合`、Description=算法参数 JSON / 模式 n seed、Keywords=`数统 V3.1; mode=…; n=…; seed=…[; algorithm=…]`、Creator=`数统 V3.1`，对齐 V1.4 `_apply_run_meta_props`）；`export_edited` |
| 编辑抽屉（sheet.rs） | ✅ | A1 网格、公式子集 9 函数、5 错误值、#CIRC!、IF 惰性 / IFERROR、依赖重算、撤销/重做（≥50）。前端**按真实字体测量自动列宽**（VaR/CVaR 长标签完整显示） |
| 图表数据（chart.rs + chart_ext.rs） | ✅ | **43 型** ChartData：V3.2 的 27 型 + **V3.3 新增 16 型**（density / pp / violin / ridgeline / errorbar / stackarea / rose / dumbbell / bullet / hexbin / contour / corr / spectrum / scalogram / roc / residual）；catalog（5 数据源；2 族；43 型；**6 配色**）；`chart_ext.rs` 负责新图型的数据计算（KDE、Spearman 无关的 Pearson 矩阵、FFT 幅度谱、Morlet 小波时频、ROC/AUC、残差、六边形分箱、二维核密度等高线）；渲染器同步实现 13 个自绘新图型与 3 个直角坐标扩展（PP/ROC/残差/密度） |
| 偏好 | ✅ | `%APPDATA%/数统/v3/prefs.json`（含 `default_algorithm`）+ `custom_metrics.json` + `custom_algorithms.json`（原子写；`SHUTONG_PREFS_DIR` 可重定向）；`.stproj` 的 `sampling.engine` 非默认时写出并在打开时恢复 |

### 2.3 做图工坊（全屏覆盖层，三栏）
- 左：图表类型 **2 列网格**（可用性由 catalog 驱动置灰，1120 下全部标签完整显示）、数据源、变量列表。中：标题/副标题 + 缩放 + 高 DPI Canvas 舞台 + 玻璃 Tooltip + 图例。右：4 套配色、分箱滑块、KDE/累积、参考线、排序、图例开关。
- Canvas 自研渲染（`ui/js/charts/render.js`）：同一 `drawChart()` 驱动 Canvas2D 与 `SvgCtx` 记录器（SVG 导出同源）；入场动画（rAF + 460ms 安全落帧）；ResizeObserver + rAF 节流；hover 命中 + 十字线；PNG(≥2000px)/SVG/CSV 导出。

### 2.4 CLI 自检
- `--version` → `数统 V5.0.0 (Aurora)`（exit 0）
- `--selftest`（无窗口）：导入 → 列画像 → 拟合 → 公式（正/反例）→ 算法（利润模型/NPV/OLS + 1359 项元数据一致性 + 算法指标自检）→ 19 指标 → 引擎 → CSV+XLSX 导出回读 → 项目往返 → `SELFTEST OK`。
- `--guismoke`：建窗 → 前端自检 DOM/console/emoji → `smoke_report` → `GUISMOKE OK` exit 0 / `GUISMOKE FAIL` exit 2；25s 看门狗兜底。

### 2.5 V5.0.0 新增能力（M1–M3）
- **M1 真对象滤镜链**：7 类 `ctx.filter`（blur/brightness/contrast/saturate/hue-rotate/sepia/invert）按固定顺序拼接，`.sdraw` v3 可选 `filterChain`；单源离屏 `filteredShapeImageFor()` 生成 PNG dataURL，Canvas/SVG/PNG/JPEG/PDF 全消费同一位图，零双写分叉；32 项缓存、`pad=ceil(blur)+8`、超采样与不支持降级；纳入属性刷。
- **M2 浮动泊坞窗**：默认 10 页签 260px 停靠态不变，页签拖出 >12px 生成 `.v50-float-docker`，可拖动、最小化、停靠回右/左/底、z-order 递增与视口 clamp；会话态不写盘。
- **M3 多页文档**：`.sdraw` 升 `version:3`（`pages[]`/`activePage`，顶层 `shapes/layers/userGuides` 为 `pages[activePage]` 同步镜像，V4.x 读 v3 不崩；v2 读为单页 `pages[0]`）；pageBar 激活、页面缩略图、增删复制重排各一步撤销、每页状态隔离；多页 PDF 复用 `export_pdf_report(pages)`（≤30 页），PNG/JPEG/SVG 支持当前页或全部页。详见 `docs/v5.0_features.md`。

### 2.6 V4.4.0 新增能力
- **Excel 对等与审核（F1–F3）**：① raw 抽屉 CF 单条按 id 删除/优先级移动（`raw_cf_remove`/`raw_cf_move` 两个薄命令，与结果抽屉完全对等）；② 粘贴转置（`gridkit.transposeBlock()` 纯函数 + 「开始→剪贴板」独立按钮，粘贴浮层仍为 4 模式）；③ 公式审核**双向追踪**（正向 `precedents` + 已加载页反向 `dependents`，`extractFormulaRefs()` 只读解析 A1 引用，`.v44-trace-layer` `pointer-events:none` 蓝色高亮与连接线，不改求值、不产生撤销、不进导出）。
- **CorelDRAW 细节与快捷键（F4–F5）**：① 状态栏增页面 `1/1` 与当前图层、属性栏保留全部 `#draw-prop-*` 并按工具/对象追加 `.v44-context-extra`；② 两界面只读可搜索快捷键映射表（单一真源读取 `TOOL_SHORTCUT` 与抽屉键位语义，不做重映射）。10 页签、7 选项卡、4 粘贴模式零回归。详见 `docs/v4.4_features.md`。

### 2.6 V4.3.0 新增能力
- **Excel 剩余 P1（X1–X3）**：①「开始→样式」10 预设单元格样式库（严格限 `style_range()` 6 键、不含边框、raw 去 numfmt、一次一步撤销）；② 粘贴后 Excel 式浮动选项（保留源格式/仅值/仅公式/仅格式，内部剪贴板 `styles` 快照，零新命令）；③ 条件格式单条按 id 删除与优先级上移/下移（`editor_cf_remove`/`editor_cf_move`）+ raw 抽屉 CF 对等（`raw_cf_add`/`raw_cf_clear`），共 4 个薄命令、非法入参原子拒绝、均返回 `EditorPatch`。
- **CorelDRAW 剩余 P1（D1–D2）**：①「效果」泊坞窗 8 个参数化效果预设（仅组合既有 opacity/gradient/shadow，单源渲染、零新 `.sdraw` 字段）；②「对象」泊坞窗可折叠符号库（4 分类 × 6 = 24 个自绘通用矢量预设，单击/拖入插入，全部映射既有 shape 类型）；泊坞窗仍 10 页签、Ribbon 仍 7 页。详见 `docs/v4.3_features.md`。

### 2.6 V4.2.0 新增能力
- **CorelDRAW 深化（V1–V3）**：① 画布内旋转/倾斜手柄（上中上方 28px 旋转圆柄 + 上中/右中外侧 14px 倾斜方块，物理分离原 8 缩放手柄，45° 吸附 ±5° 且 Alt 禁用、一步撤销，V3.8 D2 未变换几何边界不变）；② 径向渐变 + 2–8 色停靠点与 fx/fy 中心偏移（Canvas/SVG 共用 `gradientStops`/`radialGradientGeom`，径向 SVG id `rg-` + `svgDefToken` 唯一；`type` 缺省 linear、无 stops 由 from/to 推导两点，V3.9 观感不变）；③ 左下角单页导航栏 `1 / 1`（四按钮禁用，不进导出）。
- **Excel 深化（V4–V6）**：① 查找全部结果列表（两抽屉复用 `editor_find`/`raw_find`，仅可见行、点击定位高亮）；② 条件格式规则管理面板（仅结果抽屉，列出/跳转/新建/按区域相交批量清除，复用 `editor_cf_add`/`editor_cf_clear`）；③ 只读打印预览（A4 纵横/缩放/页边距/分页/页码 + `window.print()` + `@media print`）与 Ribbon 冻结窗格快捷入口（两抽屉）。全部纯前端、零 Rust 逻辑改动、零新命令。详见 `docs/v4.2_features.md`。

### 2.6 V4.1.0 新增能力
- **界面一比一复刻（R1–R3，零 Rust 逻辑改动）**：① 独立绘图窗口重组为 CorelDRAW 式布局——菜单栏（9 项可下拉）+ 属性栏 + 左侧 48px 单列窄工具箱（含吸管/属性刷）+ 顶部/左侧标尺 + 画布 + 右侧 260px 10 页签泊坞窗（原 15 个面板全量映射、无控件丢失）+ 底部 32 色横向调色板（左键填充/右键轮廓）+ 状态栏；② 两个表格编辑抽屉共用 `gridui.js::buildRibbon(ctx)` 重组为 Excel 式布局——QAT + 7 选项卡真分组功能区（「开始」7 组：剪贴板/字体/对齐/数字/样式/单元格/编辑，raw 抽屉过滤 numfmt）+ 名称框/公式栏 + 网格 + 单页签 Sheet 标签栏 + 状态栏汇总与缩放滑块。
- **配套能力（R4–R6）**：① 标尺与可拖拽用户参考线（`.sdraw` v2 可选 `userGuides`/`showRulers`，独立 `userGuides` 不污染临时智能对齐 `guides`，4px 吸附、不进导出）；② 吸管取色（`I`）与对象属性刷（`K`，`copiedStyle` 不含几何/图层/变换）；③ 状态栏选区实时汇总（仅可见行数值格）与序列填充面板（等差/等比/日期/工作日 + 预览 + 前端生成一次写入）。所有既有控件 `id`/`data-act` 与 `window.__draw`/`__editor`/`__rawEditor` 调试接口零回归。详见 `docs/v4.1_features.md`。

### 2.6 V4.0.0 新增能力
- **独立绘图窗口 · 数据分布统计图（C1–C6）**：① 数据通道——侧栏「数据」面板支持「仿真结果变量 / 数据集列 / CSV 文件」三来源，复用共享 `AppState` 的 `chart_data`，新增唯一只读薄命令 `chart_source_meta`，CSV 前端解析经可选字段 `ChartRequest.values` 传入（≤100000 点截断）；② 8 类分布统计图——`histogram / density / cdf / box / violin / qq / pp / ridgeline`，统计全部由 Rust `chart_data`/`chart_ext`/`mathx` 计算、渲染全部复用 `charts/render.js` 的 `chartToCanvas`；③ 统计辅助——`ChartData.meta.stats` 内嵌 `{n,mean,median,sd,q1,q3,min,max}`（样本标准差），支持均值/中位数/最小/最大/自定义参考线与 Q-Q 正态拟合线；④ 图表作为可编辑对象——`type:'chart'` 接入选择/移动/缩放/图层/z-order/复制/删除/撤销重做，`data` 自包含、`thumb` 仅回退，改类型/参数一键刷新 `rev++`；⑤ 四导出（PNG/JPEG/SVG/PDF）统一 `chartToCanvas → dataURL` 单源，SVG 以 `<image href="data:image/png;base64,…">` 嵌入；⑥ `.sdraw` 保持 version:2、新增字段全可选，V3.9 安全跳过未知 chart 对象，`.stproj` schema 与导出契约不变、无新增 crate。

### 2.6 V3.9.0 新增能力
- **独立绘图窗口（DR1–DR3）**：① 导出 PDF（复用 `export_pdf_report`，单页 A4 位图，1–4× 倍率）；② 线性渐变填充（起止色 + 0–360° 角度，Canvas/SVG 共享端点）；③ 单色阴影（color/blur/offsetX/offsetY，Canvas `shadow*` 与 SVG `<feDropShadow>` 参数同源）。`.sdraw` 仍为 version:2，新键均可选、双向兼容。
- **表格能力（SH1–SH3）**：① 原始数据编辑抽屉补齐样式（不含 numfmt）/边框/数据验证/冻结（5 个 `raw_*` 薄命令 + `gridui.js` 共享菜单）；② 文本分列（5 种分隔符 + 连续符合并 + 全部按文本导入 + 预览，两抽屉，整批原子写入）；③ VLOOKUP 精确匹配（仅精确匹配，未命中 `#VALUE!`，函数库与 i18n 双语文案同步）。

### 2.7 V3.8.0 新增能力
- **独立绘图窗口对齐 CorelDRAW（6 项，纯前端）**：① 参数化形状——正多边形/星形（顶点 3–24、星形内半径比 0.10–0.95，中心=外接矩形中心）；② 对象变换面板——旋转 ±360°、水平/垂直倾斜 ±45°，以对象自身几何中心为轴（Canvas 与 SVG 同构变换，选择框仍按未变换几何）；③ 多对象对齐与等距分布——6 向对齐（≥2）+ 横/纵等距分布（≥3，首尾不动）；④ 组合/解除组合（`Ctrl+G`/`Ctrl+Shift+G`，groupId 扁平分组，整组移动/缩放/复制/层级/样式，拒绝嵌套）；⑤ 图层管理（新建/重命名/显隐/锁定/上下移/删除，隐藏层不导出、锁定层点击穿透）；⑥ 路径节点编辑（拖动/增删节点、尖角↔平滑控制柄、C/Q 贝塞尔，nodes 真源 + points 双写兼容旧版）。`.sdraw` 保持 version:2，新字段全部可选、旧工程双向兼容。详见 `docs/v3.8_features.md`。
- **表格能力对齐 Excel（6 项）**：① 筛选（按值复选 + 8 种条件，多列 AND，纯视图态，两个编辑抽屉）；② 数字格式面板（常规/整数/小数/百分比/货币/日期/科学计数/自定义，日期按 Excel 序列号基准 1899-12-30）；③ 边框面板（7 预设/3 线型/颜色，含合并区外周、相邻边不叠粗）；④ 数据验证（下拉列表/数值范围/日期范围，任一项无效整批原子回滚）；⑤ 函数库面板（34 个真实函数四类浏览 + 模板插入）；⑥ 名称框（A1/区域跳转）+ F5 定位（常量/公式/空/错误/条件格式/数据验证）。T1/T5/T6 两个抽屉都做，T2/T3/T4 仅结果编辑抽屉；新增 3 条后端命令 editor_border / editor_validation_add / editor_validation_clear。
- **共享前端模块**：新增 `ui/js/editor/gridkit.js`（纯函数）与 `ui/js/editor/gridui.js`（两编辑器共享 DOM/弹层），避免筛选/函数库/定位三份重复实现。

### 2.8 V3.7.0 新增能力
- **算法库 759 → 1359（+600 个真实可调用算法）**：新增七大族 600 个算法——signal 115（ALMA/LSMA/VWMA/McGinley/T3/VIDYA/FRAMA、布林带/唐奇安/肯特纳通道、Parkinson/Garman-Klass/Rogers-Satchell/Yang-Zhang 波动率等）、stats 115（Yeo-Johnson 变换族、对数/平方根/双曲变换、滚动互相关等）、finance 90（EBIT/EBITDA 利润率、费用率、有效税率、下尾比、财务健康分等）、opt 60（Ackley/Rastrigin/Griewank/Rosenbrock/Schwefel/Levy/Michalewicz 等经典测试函数）、ml 130（多项式趋势、LOESS、岭多项式、弹性网一步等）、nn 50（GELU/ELU/CELU/LeakyReLU/ReLU、Dropout 期望缩放等）、cls 40（erfcx/erfinv/erfc⁻¹、不完全伽马/贝塔等特殊函数）。分派链 `algo::run → … → algo_ext5`，元数据 `ALGOS[1359]` 与 `check_consistency()` / `all_1359_algorithms_are_callable` 全量校验。详见 `docs/v3.7_features.md`。
- **独立窗口做图 · 手动绘图白板增强**：11 工具（选择/画笔/直线/箭头/双向箭头/矩形/圆角矩形/椭圆/菱形/三角形/文本）、插入图片（`draw_pick_image`，PNG/JPG/WebP/BMP/GIF ≤16 MB）、单选 8 手柄 resize、Shift 多选与框选、整体移动/方向键微移、25 px 网格吸附与智能对齐、缩放与适应画布、复制/剪切/粘贴/副本、z-order、描边/填充/线宽/线型/透明度、17 字体/字号/粗斜体、PNG（1×–3×+透明背景）/SVG/JPEG 导出、`.sdraw` v2 工程、撤销重做。
- **数值稳定性修复**：游程 Z 单调序列退化、Exponential 函数正指数溢出、softmax 未稳定化、Lambert W₋₁ 定义域越界——4 处修复保证每个算法 kind 在典型数据上均产出有限值。

### 2.9 V3.6.0 新增能力
- **底栏运算进度条 + 剩余秒数**：状态栏最左侧新增进度条（百分比 + 已用/估算剩余，形如「剩余 12 秒」，完成时显示「完成」后自动隐藏）；运行期间每 25ms 更新，按平均吞吐外推 ETA（≥1 秒取整）。
- **做图工坊 · 科研级升级**：画布内统一绘制标题/副标题/图例（WYSIWYG，导出同源）；**18 种中西文字体**（雅黑/宋体/黑体/楷体/仿宋/等线/思源宋体/Times/Georgia/Cambria/Garamond/Palatino/Arial/Segoe UI/Calibri/Verdana/Consolas/Courier New）；标题/副标题/轴标题/刻度/图例/数据标签字号与标题粗斜体；**标题、副标题、图例、X/Y 轴标题、X/Y 刻度标签组、数据标签组、自由文本标注均可直接在画布上拖动**（双击复位、可一键重置）；**科研标注**（可拖动、可编辑文本/字号/颜色/粗斜体，随 PNG/JPEG/SVG 导出保留）；X 轴刻度旋转 0–90°；新增 6 套科研配色（Okabe-Ito、Nature NPG、Science AAAS、Lancet、NEJM、Viridis）；**4 个期刊风格预设**（Nature / Science / IEEE / 色盲友好）+ 恢复默认；导出支持标题/图例开关并保留拖动后的位置与标注。
- **独立窗口做图（手动绘图）**：与自动做图的「做图工坊」完全不同——在独立 WebView 窗口（`draw.html`，标题「数统 · 独立窗口做图」）内由用户**自己绘制**：画笔/直线/箭头/矩形/椭圆/文本（7 种工具）、填充/无填充、线宽/线型、9 种字体与字号/粗斜体、网格、选择移动、Delete 删除、清空（二次确认）、撤销/重做（80 步）；导出 **PNG（2× 3200×2000）/ JPEG / SVG 矢量**，工程可保存/打开为 `.sdraw`；单例窗口（再次触发聚焦已有窗口），关闭不影响主窗口。
- **结果编辑器 Excel 进阶**（V3.6 前序交付并保留）：冻结窗格（前 N 行 / 前 M 列，随撤销）、条件格式（数据条、2/3 色色阶、大于/小于/介于/等于/重复值、清除）、格式刷、复制/填充/内部粘贴时公式相对引用偏移（`$` 绝对、越界 `#REF!`）。
- **数据配置 · 原始数据 Excel 级编辑**：数据配置页/列配置抽屉新增「编辑原始数据」——虚拟化表格（表头 `A · 列名`、列宽拖拽、表头双击重命名）、公式栏、单元格/区域编辑、键盘导航/Shift 扩选、Ctrl+C/X/V（TSV，内部剪贴板兜底）、填充柄（自动序列/复制）、下方插行/删除行/右侧插列/删除列、按列 A→Z / Z→A 排序、查找/替换（区分大小写）、撤销/重做（200 步，覆盖改值/粘贴/插删/改名/排序/填充）、选区数值统计；应用后自动重建列画像（保留原启用/输出/类型覆盖/分布设置，新数值列默认输出）、旧结果标记「已过期」，并将修改结果写入**受管 CSV 副本**（`<prefs>/datasets/<id>/<数据集名>.csv`），**不改用户原始文件**，项目保存/重开后仍加载修改后的数据。
- **数据配置 · 自动清洗**：「自动清洗」弹窗实时检测并预览——首尾空白/缺失标记（NA、null、- 等）归一化、完全重复行删除、缺失值策略（保留 / 删除行 / 中位数·均值·众数 / 前向填充）、IQR 异常值处理（缩尾 Winsorize / 删除行，k 可调 0.5–5，默认 1.5）、全空列删除；显示行/列前后变化、逐列诊断表与执行的操作清单；应用后同样重建画像、写入受管 CSV 并重置旧结果，附「清洗完成」报告。
- **最近项目 / PDF 报告**（V3.6 前序交付并保留）：顶栏项目名弹层与数据页空态最近项目卡片（≤10 条、去重、exists 标注、移除/清空）；结果页「导出 PDF 报告」A4 150DPI 多页图像型 PDF（纯 Rust PDF 1.4 写入器，不新增依赖）。

---

## 3. 架构与文件清单

```
shutong_v3/
├─ Cargo.toml / Cargo.lock / build.rs / tauri.conf.json / .cargo/config.toml
├─ capabilities/default.json         # core:window start-dragging/minimize/toggle-maximize/is-maximized/close/set-size/inner-size
├─ icons/ (icon.ico, 32x32.png, 128x128.png, icon.png)
├─ src/  (Rust ~12k 行含测试)
│  ├─ main.rs  lib.rs  error.rs  model.rs  prefs.rs  selftest.rs
│  ├─ mathx.rs  io.rs  dist.rs  stats.rs  formula.rs  sheet.rs
│  ├─ algo.rs  algo_meta.rs  engine.rs  sens.rs  conv.rs
│  ├─ chart.rs  export.rs  project.rs  state.rs  cmd.rs
│  └─ cmd.rs：**52 个 #[tauri::command]**（含 `pick_file`）
├─ ui/  (无打包器，静态 ES Modules；产品入口 index.html)
│  ├─ index.html
│  ├─ css/ tokens.css reset.css base.css components.css shell.css pages.css charts.css
│  └─ js/ main.js api.js store.js dom.js icons.js i18n.js layers.js widgets.js actions.js
│     ├─ pages/ data.js config.js model.js params.js results.js
│     ├─ studio/ studio.js   editor/ editor.js   charts/ palettes.js render.js
│     └─ preview-boot.js preview-mock.js   ← 仅 QA 预览 harness（产品不加载）
├─ tests/
│  ├─ integration_tests.rs (17)   export_tests.rs (4)   i18n_tests.rs (5)   project_compat_tests.rs (7)
│  └─ fixtures/ v14_{formula,algorithm,custom,v1}.stproj   ← 由 V1.4 project 模块真实生成
├─ tools/  gen_v14_fixtures.py  check_v14_compat.py  cdp_shots.mjs  qa_v31.mjs  qa_v32.mjs  qa_v31_shots.mjs   ← 开发期校验/截图脚本（不参与运行时）
├─ fixtures/示例数据_销售利润.csv (5000×6)
├─ scripts/ build.ps1 test.ps1 package.ps1 screenshot.ps1
├─ release/数统V3/ 数统V3.exe WebView2Loader.dll
├─ screenshots/（真实 app 截图，见 §5）
└─ README.md
```

命令层（56 个，均返回 `Result<T, AppError>`，入参 `rename_all="snake_case"`）：
`app_info, get_settings, set_settings, import_file, list_datasets, select_dataset, get_schema, update_column, rename_column, delete_column, bulk_columns, get_preview, get_model, set_model, fit_preview, validate_formula, list_algorithms, get_algorithm_meta, validate_algorithm, save_custom_algorithm, delete_custom_algorithm, test_custom_algorithm, set_default_algorithm, list_metrics, set_params, list_custom_metrics, validate_custom_metric, save_custom_metric, delete_custom_metric, precheck, run_simulation, cancel_run, get_results, get_diagnostics, save_project, open_project, relocate_data, abort_open_project, export_results, export_edited, pick_directory, pick_file, default_export_name, chart_catalog, chart_data, save_chart_export, export_chart_csv, editor_open, editor_page, editor_set, editor_undo, editor_redo, editor_apply, editor_revert, editor_close, smoke_report`
（`pick_file` 为实现在契约之外新增、由数据重定位使用，已补记到 `docs/api_contracts.md` 附录。）

错误码：`E_IMPORT / E_IO / E_STATE / E_VALIDATION / E_FORMULA / E_ALGO / E_CANCELLED / E_PROJECT / E_INTERNAL`。

关键工程决策：重活命令 `async fn` + `spawn_blocking`，`MutexGuard` 不跨 await（`editor_open` 单 guard 内完成全部读取——修复了曾在真实 app 中触发的重入锁死）；样本数组不出 Rust；`withGlobalTauri:true`；拖拽走 `onDragDropEvent`；`decorations:false` + 不透明窗口（D3）；release `opt-level=3, strip=true, panic="abort"`。

---

V3.6 新增文件：`src/clean.rs`、`ui/draw.html`、`ui/css/draw.css`、`ui/js/draw/draw.js`、`ui/js/raw/raw_editor.js`、`ui/js/raw/clean.js`；新增命令见 `docs/api_contracts.md` V3.6 附录；移除旧独立自动工坊页 `ui/studio.html`/`ui/js/studio-window.js`（独立窗口改为手动绘图，自动做图仍在主窗口做图工坊）。

## 4. 验证结果

### 4.1 V3.8.0 实测（详见 `docs/v3.8_qa_report.md`）

| 项 | 结果 |
|---|---|
| `cargo +stable-x86_64-pc-windows-gnu test` | **178 passed / 0 failed**：lib 单元 144 + `export_tests` 4 + `i18n_tests` 5 + `integration_tests` 17 + `project_compat_tests` 8 |
| 产物 | `release/数统V3/数统V3.exe` **18,990,080 B（18.99 MiB）** |
| `--version` / `--selftest` | `数统 V3.9.0 (Aurora)` exit 0 / `SELFTEST OK` exit 0 |
| 绘图 P0（D1–D6，U1–U24） | 参数化形状、变换面板、对齐分布、组合、图层、节点编辑；`.sdraw` version:2 可选键双向兼容 |
| 表格 P0（T1–T6，U25–U48） | 筛选、数字格式、边框、数据验证、函数库、名称框/定位；T1/T5/T6 双编辑器、T2/T3/T4 结果抽屉 |
| 兼容/通用（U49–U54） | 版本链路 3.8.0、i18n zh/en 同集、无新增 crate、`.sdraw`/`.stproj`/导出格式不变、V1.4 兼容 |

### 4.2 V3.7.0 实测（详见 `docs/v3.7_qa_report.md`）

| 项 | 结果 |
|---|---|
| `cargo +stable-x86_64-pc-windows-gnu test` | **166 passed / 0 failed**：lib 单元 132 + `export_tests` 4 + `i18n_tests` 5 + `integration_tests` 17 + `project_compat_tests` 8 |
| 产物 | `release/数统V3/数统V3.exe` **18,949,120 B（18.95 MiB）** |
| `--version` / `--selftest` | `数统 V3.7.0 (Aurora)` exit 0 / `SELFTEST OK` exit 0 |
| 真实端到端（`tools/qa_v37.mjs`，1320×860，真实 WebView2 + 真实 Rust 后端） | **25 / 25 通过，0 console error / 0 exception**：1359 算法启动与分组扩展、新算法实运行、11 工具/17 字体绘图板、Shift 正方形约束、CJK 文本、8 手柄 resize、Shift 多选与框选、复制粘贴、z-order、方向键微移、样式与透明度、zoom、插入图片、PNG 1× 透明 / SVG 矢量 / JPEG 导出、`.sdraw` v2 保存打开、删除/撤销/重做、关闭绘窗后主窗响应 |
| 进度条专项 | 150 万次运行采样 89 点、80 个非零宽度（21%→60%→…）、ETA「剩余 2 秒 / 1 秒」→「完成」→ PROGRESS OK |
| 截图 | `screenshots/v37/v37_01_main_1359_algorithms.png`、`v37_02_draw_board_tools.png`、`v37_03_draw_scientific_schematic.png` |

### 4.3 V3.6 实测（历史记录）

| 项 | 结果 |
|---|---|
| `cargo +stable-x86_64-pc-windows-gnu test` | **165 passed / 0 failed**：lib 单元 131（含 `clean` 7 项、759 算法全量可调用、算法指标/抽样/图型/编辑器冻结与条件格式/公式偏移等）+ `export_tests` 4 + `i18n_tests` 5 + `integration_tests` 17 + `project_compat_tests` 8 |
| `cargo build --release` | 成功（GNU host + gcc 13.1） |
| 产物 | `release/数统V3/数统V3.exe` **18,112,512 B（17.27 MiB）** + `WebView2Loader.dll` 160,880 B |
| SHA256 (exe) | `6e48889bdf3e5f8dfd6d9a771001ec118edc98d6a2f5dd565d59760a7d45d42d` |
| `--version` | `数统 V3.6.0 (Aurora)` exit 0 |
| `--selftest` | `SELFTEST OK` exit 0 |
| `--guismoke`（`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--no-sandbox`） | **`GUISMOKE OK` exit 0** |
| V1.4 兼容（`python tools/check_v14_compat.py`） | `V14_COMPAT OK  (mode=formula vars=4 metrics=6 custom=1 warnings=[])` |
| 真实端到端（`tools/qa_v36.mjs`，1320×860，真实 WebView2 + 真实 Rust 后端） | **45 / 45 通过，0 console error / 0 exception**：① 启动 3.6.0 + 759 算法；② 运行 20 万次利润模型期间抓拍进度条与「剩余 N 秒」，结束显示「完成」并自动隐藏；③ 做图工坊：画布内标题/副标题/图例/轴标题/刻度/数据标签全部可命中，18 字体切换（Times New Roman）、Nature 预设（NPG 调色板 `#E64B35` + Arial）与恢复默认、主/副标题编辑与字号滑块、添加/编辑标注、拖动图例/标题/X 刻度标签组/标注（双击标题复位）、X 刻度旋转 45°、SVG/PNG 导出包含标题与标注文本、UI「导出图表」落盘 1280×800 PNG；④ 原始数据编辑器：虚拟表格头 7 格、公式栏清空值、插行/撤销（5001→5000）、表头双击重命名/撤销、A→Z 排序/撤销、复制粘贴、应用后列缺失 1→`results.meta.stale=true`、受管 CSV 落盘；⑤ 自动清洗：弹窗摘要卡片、策略切换重扫、应用中位数填充缺失（缺失 1→0）、「清洗完成」报告与后端 `clean_scan` 结构；⑥ 独立窗口做图：`draw.html` 独立目标（非 studio.html）、7 工具/9 字体、鼠标真实绘制路径/矩形/箭头/椭圆/文本 `P < 0.01 显著`、选择移动、Delete+撤销、颜色样式、UI 导出 PNG/SVG/JPEG 并校验魔数与内容、`.sdraw` 保存/打开、二次打开 `created:false` 单例、关闭后主窗口仍响应；⑦ 最近项目保存/排序/清理与 PDF 1.4+`/DCTDecode`+`%%EOF` 回归 |
| 真实回归（`tools/qa_v35.mjs`，版本断言兼容 3.6.0） | **19 / 19 通过，0 console error**：V3.5 列配置网格、结果编辑器基础能力、工坊高级样式控件与画布重绘全量回归通过 |
| 已知瞬态 | `cargo test` 首次偶发 `failed to write asset … os error 5`（Windows 资源占用），重试即过 |

---

## 5. 截图证据（`screenshots/`，**真实 app + 真实后端**，均为 WebView2 真实窗口渲染）

生成方式：`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--no-sandbox --remote-debugging-port=9333 --remote-allow-origins=*"` 启动打包后的 `数统V3.exe`（隔离 `SHUTONG_PREFS_DIR`），由 `node tools/cdp_shots.mjs` 经 CDP 驱动真实前端（`actions.js`）与真实 Rust 命令，`Page.captureScreenshot` 截屏；数据为真实 `fixtures/示例数据_销售利润.csv`（5000×6），KPI/敏感性/收敛为真实计算结果（利润模型 10000 次 seed 42：均值 1,960.62 / 标准差 787.95 / P95 3,294.19 / VaR95 713.48 / CVaR95 423.69）。视口 1120×720（`Emulation.setDeviceMetricsOverride`）或 1320×840。

| 文件 | 视口 | 内容 |
|---|---|---|
| `01_data_ink_1120.png` | 1120×720 深色 | 数据页：真实预览行（105.96/56.61/46/14.4/否/2024-01-01…）、瓦片、chips |
| `02_columns_drawer_1120.png` | 1120×720 | 列配置抽屉：6 列画像（真实 μ/σ/[min,max]）、类型/置信度/开关/分布 |
| `03_model_fit_1120.png` | 1120×720 | 拟合推荐：真实后端 AIC/参数/Top3（四列各不相同） |
| `04_model_formula_1120.png` | 1120×720 | 公式模式：`(price - cost) * qty - 50` + 绑定解析 + 通过条 |
| `05_model_algorithm_1120.png` | 1120×720 | 算法模式：29 卡（分组 chips 正常中文）+ 利润模型参数表单 |
| `06_params_metrics_1120.png` | 1120×720 | 参数与指标：运行参数、预检、19 指标卡（12 默认选中） |
| `07_results_ink_1120.png` | 1120×720 深色 | 结果页：5 KPI + 真实迷你分布条 + 16 行虚拟表 + 操作栏 |
| `08_results_paper_1120.png` | 1120×720 浅色 paper | 同上，paper 主题 |
| `09_results_en_1120.png` | 1120×720 英文 | 结果页英文（导航/标题/表头切换，无原始 key） |
| `v31_01_algo_focus_1120.png` | 1120×720 | 输入框聚焦修复：仅外层 `.field__box` 显示 1px 青绿描边 + 3px 光环，框内无第二重矩形 |
| `v31_03_builder_1120.png` | 1120×720 | 新建自建算法弹窗：名称/输出名/说明/脚本/函数提示/参数表，示例脚本试算通过 |
| `v31_04_custom_selected_1120.png` | 1120×720 | 自建算法「示例利润」选中：自建徽标、设为默认/编辑/删除、最少输入 3、参数 fixed |
| `v31_05_results_custom_1120.png` | 1120×720 | 自建算法运行结果：5 KPI + 「算法统计指标」11 项（输出均值/中位数/标准差/变异系数/P5/P95/最小/最大/正负概率等） |
| `v31_07_library_modal_1120.png` | 1120×720 | 算法库弹窗：60 个算法（含自建标签）、动态计数与新建入口 |
| `v31_09_bs_algo_1320.png` / `v31_10_bs_metrics_1320.png` | 1320×840 | 新增 Black-Scholes 算法参数表单；运行后「算法统计指标」8 项（理论价/内在价值/时间价值/价内概率/Delta/Gamma/Vega） |
| `v31_11_builder_1320.png` | 1320×840 | 新建自建算法弹窗（1320 宽） |
| `v32_01_algo_list_1120.png` | 1120×720 | 算法库 159 个：9 组筛选 chips + 新算法卡片（FFT/小波/统计/综合评价） |
| `v32_02_results_fft_metrics_1120.png` / `v32_02b_results_fft_top_1120.png` | 1120×720 | FFT 幅度谱运行结果：频谱指标卡 6 项（主频索引/谱质心/谱熵/直流/峰值/有效频点）+ 下方统计指标表含「算法指标」行 |
| `v32_03_config_invgauss_1120.png` | 1120×720 | 不透明抽屉（无重影）+ 新分布「逆高斯分布(2, 0, 1.5)」 |
| `v32_04_params_engine_1120.png` | 1120×720 | 参数页：抽样引擎下拉（mc/lhs/halton/mcmc/is）与引擎说明 |
| `v32_05_studio_custom_1120.png` | 1120×720 | 工坊自定义：ember 配色、网格关闭/纵向网格、衬线字体 125%、图例置顶纵向 16px、线宽/透明度 |
| `v32_06_studio_qq_1320.png` | 1320×840 | 正态 Q-Q 图：160 分位点 + 四分位参考线 |
| `v32_07_studio_candlestick_1320.png` | 1320×840 | K 线图：24 根 OHLC 蜡烛（红涨绿跌按配色） |
| `v32_08_studio_treemap_1320.png` | 1320×840 | 矩形树图（单输出按指标绝对值分解） |
| `v32_09_studio_funnel_1320.png` | 1320×840 | 漏斗图（Top10 正值指标） |
| `v32_10_studio_gauge_1320.png` | 1320×840 | 精度仪表盘（目标达成度 47.9%） |
| `v33_01_fit_plain_1120.png` | 1120×720 | 拟合推荐面板：类型与「最优 分布」改为纯文本（无胶囊/按钮底色与边框） |
| `v33_02_config_plain_1120.png` | 1120×720 | 数据配置抽屉：「数值 ▾」与「自动拟合」为纯文本标签（无按钮/胶囊样式） |
| `v33_03_algo_list_1120.png` | 1120×720 | 算法库 759 个（9 组筛选 + 新增算法卡片 + 图标字形） |
| `v33_04_params_engines_1120.png` | 1120×720 | 参数页：21 种抽样引擎下拉与说明 |
| `v33_05_results_sobol_1120.png` | 1120×720 | Sobol 引擎运行结果（2,000 次 · 种子 42）+ 11 项算法统计指标 |
| `v33_06_studio_spectrum_1120.png` | 1120×720 | 频谱图（FFT 幅度谱）与算法推荐图表区 |
| `v33_07_studio_scalogram_1120.png` | 1120×720 | Morlet 小波时频图（16 尺度 × 200 时间点） |
| `v33_08_studio_roc_1120.png` | 1120×720 | ROC 曲线（AUC 标注与对角线） |
| `v33_09_studio_violin_1120.png` | 1120×720 | 小提琴图（3 个变量的核密度 + 四分位箱 + 中位数） |
| `v33_10_studio_custom_colors_1120.png` / `v33_11_studio_custom_hist_1120.png` | 1120×720 | 完全自定义配色：自定义背景 `#3b0a45` + 系列色 `#ff00ff` 重绘直方图与控件面板 |
| `v34_01_params_algo_metrics_all_1120.png` | 1120×720 | 统计指标面板新增「算法指标 · 当前算法：利润模型」分组：11 张卡片默认全选（徽标 30/30） |
| `v34_02_params_algo_metrics_off_1120.png` | 1120×720 | 取消勾选「输出变异系数」后 29/30，仅所选 9 项算法指标将参与计算 |
| `v34_03_results_algo_metrics_filtered_1120.png` | 1120×720 | 结果页「算法统计指标」卡：按当前算法与所选指标计算 9 项（未勾选 2 项不出现） |
| `v35_01_config_grid_1320.png` | 1320×860 | 列配置 Excel 风格网格：10 列、表头排序、单元格选区与启用/输出勾选 |
| `v35_02_editor_excel_1320.png` | 1320×860 | 结果编辑抽屉：格式工具栏、合并/插行/数字格式、查找条、公式栏 `=ROUND(SQRT(16)+POWER(2,3),0)` |
| `v35_03_studio_advanced_1320.png` | 1320×860 | 工坊高级样式：数据标签、圆角柱、平滑曲线、X/Y 轴标题「时间/利润」 |
| `v36_01_progress_eta_1320.png` | 1320×860 | 底栏左侧运算进度条（60% · 剩余 1 秒）+ 顶栏「运行中」；150 万次利润模型运行中 |
| `v36_02_studio_research_1320.png` | 1320×860 | 科研级做图工坊：画布内标题/副标题/图例、宋体字体、Arial 预设按钮、拖动后的图例与标注 `** p < 0.01` |
| `v36_03_raw_editor_1320.png` | 1320×860 | 数据配置 · 原始数据 Excel 编辑器：表头 `A · 售价` 等、公式栏、插行/删行/排序/复制/查找工具栏、虚拟化 5000 行 |
| `v36_04_auto_clean_1320.png` | 1320×860 | 自动清洗弹窗：选项开关/缺失值策略/异常值缩尾、检测摘要卡片、执行操作与分列诊断表 |
| `v36_05_draw_window.png` | 1080×720 | 独立窗口做图（手动绘图）：椭圆/箭头/矩形/手绘路径/文本 `P < 0.01`、7 工具、色板、字体与导出按钮 |
| `10_studio_histogram_1120.png` | 1120×720 | 做图工坊：利润模型直方图（真实输出样本）+ KDE + 均值线 |
| `11_studio_tornado_1120.png` | 1120×720 | 龙卷风图：数据源显示「敏感性」，图例 ρ（真实敏感性）+「1 个系列 · 样本 5」 |
| `12_studio_convergence_1120.png` | 1120×720 | 收敛诊断图（真实收敛数据） |
| `13_studio_pie_1120.png` | 1120×720 | 饼图（真实均值占比） |
| `14_editor_drawer_1120.png` | 1120×720 | 编辑抽屉：16 行含 `VaR（风险价值）下尾/上尾`、`CVaR（期望损失）下尾/上尾` 完整显示（B 列自适应 156px） |
| `20_data_ink_1320.png` | 1320×840 深色 | 数据页 |
| `21_results_ink_1320.png` | 1320×840 深色 | 结果页 |
| `22_studio_histogram_1320.png` | 1320×840 | 做图工坊直方图 |
| `preview_chart_types_grid.png` | — | **仅展示性**：预览 harness（`ui/preview.html`，合成数据）生成的 18 型图表缩略拼图；真实数据的 19 型可点可渲染已由 QA 在 harness 与真实 app 中复核 |

> 说明：`screenshots/` 全部为真实 app 截图（含真实计算值）；`preview_chart_types_grid.png` 除外并已明确标注。旧的 mock 合成数据截图已全部替换。

---

## 6. 预览 harness（仅 QA / 无头预览用，不进入产品）

```bash
cd shutong_v3/ui && python -m http.server 8765 --bind 127.0.0.1
# http://127.0.0.1:8765/preview.html#data | #data-empty | #config | #model-fit | #model-formula |
#   #model-algo | #params | #results | #results-paper | #results-en | #studio | #studio-<type> | #editor
```
`preview.html` = `index.html` 仅换入口脚本为 `preview-boot.js`（mock `window.__TAURI__`，合成数据）。产品 `index.html` 不引用任何 mock 文件。截图已改用真实 app（§5），harness 保留供无 WebView2 环境做布局/交互回归。

---

## 7. 已知限制 / 环境问题 / 降级项

### 7.1 `--guismoke` 与 WebView2 沙箱（环境限制，非应用缺陷）
- **现象**：在受限会话（Agent/容器/部分 RDP）直接运行 `数统V3.exe --guismoke` → `GUISMOKE FAIL: timeout` exit 2。此时 WebView2 浏览器进程（3 个 `msedgewebview2.exe`）**会启动**，但在 ~4s 后以 `0x80000003`（STATUS_BREAKPOINT @ `msedge.dll+0x8dee1d6`）崩溃，窗口白屏；Crashpad 有对应 dump。
- **根因**：该会话禁止 Chromium 沙箱（受管/受限进程策略），WebView2 渲染进程无法创建沙箱而主动 CHECK 失败。**最小探针 `tauri_probe`（无业务代码）崩溃签名完全一致**，与本应用无关。
- **绕过**：`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--no-sandbox"` → WebView2 正常渲染，`--guismoke` → **`GUISMOKE OK` exit 0**；本报告 §4/§5 的真实端到端与截图均在该变量下完成。
- **普通桌面会话**（非受限）：无需任何环境变量，直接运行即可。`--no-sandbox` 会削弱 WebView2 沙箱隔离，**不要默认内置**，仅在受限会话临时使用。
- 残留风险（P3）：极少数无法使用 `--no-sandbox` 的受管环境会看到白屏无提示。

### 7.2 计算 / 算法
- 拟合候选池按授权降级为「连续 12 + 离散 5」；其余 7 个连续分布仅手动参数抽样（部分 `cdf` 未实现）。
- 1359 个内置算法全部纯 Rust、无降级；NN 为紧凑全批量实现，不承诺与 V1.4 逐值一致（同版本同 seed 逐值可复现有测试）。
- V3.3 抽样引擎：链式/重要性方法（切片、AMH、HMC、拒绝、IS/TIS/AIS、MCMC）仅对连续分布生效，离散与经验分布自动回退分层分位映射；HMC 对均匀/对数均匀分布退化时回退；`control` 对离散/经验样本不做均值平移。
- 抽样引擎：非闭式分位分布（gamma/beta/gpd/偏正态等）在网格类引擎下用 8192 点参考分位映射；`sobol` 仅内置 1–8 维方向数，更高维回退带旋转的根倒序序列。
- V3.3 图表：43 型中 `corr` 在单变量结果下回退为滞后 1 期自相关矩阵；`hexbin`/`contour` 缺第二变量时回退为同一序列的 (t, t+1) 散点；`roc` 要求目标变量为 0/1；`scalogram` 最多取 200 个时间点；新图型默认提供 tooltip 或仅静态渲染（内部布局不参与通用 hitTest 的部分图型悬停为空）。
- V3.3 导出：PNG/JPEG 通过离屏 Canvas 按目标像素原生绘制（逻辑宽 1280 等比缩放）；SVG 为 1600×1000 矢量图（不含标题/图例）；超大预设（1200 DPI 约 1.4 亿像素）内存占用较高，低内存环境建议使用 300/600 DPI。
- V3.3 修复：
- 图表：帕累托/漏斗取当前变量指标、矩形树图在单输出时按指标绝对值分解；新增 8 型图形均支持 PNG/SVG 导出，但 CSV 导出数据列仍为原 ChartData 结构。
- 自建算法为**安全表达式脚本**（不执行外部 Python 代码，V1.4 的「自建 Python 算法」在 Rust 版不做）；语言支持逐行赋值、比较/逻辑结果（1/0）与 `if/clamp/pow/mod` 等函数，无循环与自定义函数。
- 算法统计指标基于本次模拟的输入/输出样本；回归/分类指标的目标列取 `y_var`（缺省为最后一个输入列）。大样本等距抽样至多 50,000 个样本计算。
- V3.4 算法指标选择：按算法名分别记忆（`ParamsView.algo_metrics: {算法名: [勾选键]}`，未出现的算法=全选），随 `.stproj` 顶层 `algo_metrics` 持久化；该键为 V3.4 扩展，V1.4 打开时忽略（V1.4 项目无此键 → 打开后回到默认全选）。某算法全部勾选与缺省等价（写出/读回均归一化为不写该算法条目）；未知算法/未知键在 `set_params` 时被丢弃。回归/分类在缺目标列时会回退为输出分布画像（`out_*`），这些回退键不在可选目录内，若用户显式勾选了子集则回退画像不会显示。
- 自定义指标：V1.4 聚合方言已在 V3 实现并测试（`formula::eval_custom_over`）；V1.4 支持的条件表达式/布尔运算（`a if b else c`、`and/or`、比较）V3 未实现；V3 的 `x` 表达式被 V1.4 `validate_definition` 拒绝（跨版本请用 V1.4 聚合方言）。
- 算法 `desc` 仅中文（英文界面用 `name_en`）。

- V3.5 算法库：新增 300 个公式型/统计型算法（ext4），NN 为激活函数与随机特征岭回归（不含训练型网络），ML K-Means 确定性 20 次迭代；classic 素数计数 n≤2×10⁵、φ(n)≤10⁵、组合数 n≤60；新算法多数落入通用输出画像（11 项指标）。
- V3.5 表格（「Excel 级」为能力对齐非逐功能克隆）：结果编辑器已实现多选区/剪贴板 TSV/填充柄/格式（加粗·斜体·对齐·字色·底色·数字格式）/合并/插删行列/排序/查找替换/扩展函数/撤销重做；**未实现**条件格式、冻结窗格、多工作表、图表、数据透视、批注、格式随 XLSX 导出、复制/填充/排序时公式相对引用自动改写；编辑器单次加载最多 5000 行。列配置撤销仅覆盖网格编辑（勾选/类型/重命名/粘贴/填充），不覆盖顶部批量按钮与分布气泡。
- V3.5 做图样式：高级参数在直方图、柱/条/堆叠/组合/瀑布/折线/面积/阶梯/密度/KDE 等主图族生效；箱线、雷达、热力等专用图型部分不消费柱/线参数；柱圆角为分段折线近似；坐标轴自定义标题覆盖默认轴标签。
- V3.5 已知：某次会话中出现的编辑器样式/撤销测试失败为测试时序抖动（延长等待后 19/19 稳定通过），后端与前端逻辑经单元测试与多次复跑验证。

- V3.6 独立窗口做图：为手动绘图板（非自动图表工坊）；对象为轻量矢量（不提供图层/对齐吸附/图片插入/曲线节点编辑）；文本编辑为双击进入、Ctrl+Enter 提交；`.sdraw` 工程为本机文件（不嵌入 `.stproj`）；导出默认写入上次导出目录（未设置时为用户目录）。
- V3.6 做图工坊：可拖动标签覆盖标题、副标题、图例、X/Y 轴标题、X/Y 刻度标签组、数据标签组与自由文本标注；饼图/雷达/热力/频谱等专用图型的轴标签仍走各自分支（标题、图例、标注与导出始终生效）；拖动的偏移量不随单张图表记忆回写 `.stproj`（会话内保持）；`X 轴刻度旋转` 在直角坐标/分类轴上生效。
- V3.6 原始数据编辑/自动清洗：`undo` 上限 200 步；网格一次加载 5000 行；原始编辑器不提供单元格样式/合并（仅数据编辑）；应用后数据写入 `<prefs>/datasets/<数据集 id>/<数据集名>.csv` 并将项目数据路径指向该受管副本（原始文件不被修改；跨机迁移 `.stproj` 需同时携带该副本或重定位数据）；空行/全空列需通过「自动清洗」删除；自动清洗不提供按列自定义规则（P1）。
- V3.6 进度条 ETA 为平均吞吐外推（开始阶段可能跳动，完成时归零）；取消运行后进度条直接复位。

### 7.3 杂项
- 工坊缩放为按钮式（无滚轮/拖拽平移）；P1 剩余：完整 Excel 编辑（多工作表/条件格式写入 XLSX）、图层与对齐吸附等。
- V3.2 修复：抽屉/编辑抽屉/底部操作栏/顶栏/Toast/Tooltip/图表 Tooltip/工坊顶栏由半透明玻璃改为不透明实色，消除被遮挡页面图标透出的重影；工坊配色改用 `html[data-theme]` 主题感知色板并强制重绘（修复切换配色图形不变）；Q-Q 图补上散点分支。
- V3.1 修复：输入框聚焦时全局 `:focus-visible` 在 `.field__box` 内部再画一圈轮廓（「重叠的框在输入框里面」）——改为仅由外层 wrapper 的 `:focus-within` 呈现焦点；未改值的失焦提交不再把已完成结果误标为「已过期」。
- `cargo test` 偶发 `failed to write asset … os error 5（拒绝访问）`：`tauri::generate_context!()` 嵌入资源时 Windows 文件占用瞬态，重试即过。
- 1120×720 下结果页的敏感性/收敛卡排在表格下方（`.results-layout` 单列，`@media max-width:1180px`），需纵向滚动；底部操作栏为 sticky。

### 7.4 设计系统实现说明（与 `ui_design_system.md` 的出入）
- `tokens.css` 的 `--fs-*` 调整为 `字重 字号/行高`（如 `--fs-body:400 13.5px/22px`），使 `font: var(--fs-body) var(--font-ui)` 成为合法简写；数值本身与设计规范一致（13.5/22 400 等）。规范里的顺序按 CSS 语法会被整条忽略。
- 颜色集中于 `tokens.css` 与 `charts/palettes.js`；其余 CSS 无字面色值（原 `components.css` 的 `#fff` 开关滑块已改为 `var(--text-on-accent)`）。例外：`charts/render.js` 的 `getTheme()` 保留与 token 等值的十六进制兜底常量、`SvgCtx` 以 `#000` 作未设置前的占位；canvas 绘制需要具体颜色字符串。
- `ui/js/preview-boot.js` / `preview-mock.js` 为 QA 预览 harness（产品不加载，未同步 V3.1 新算法）。

---

## 8. 快捷键

| 键 | 动作 |
|---|---|
| `F5` | 运行 / 取消运行 |
| `Ctrl+1..5` | 切换 5 页 |
| `Ctrl+S` / `Ctrl+O` | 保存项目 / 打开项目 |
| `Esc` | 关闭最上层浮层 |
| 结果表 `Ctrl+C` | 复制选中行（或当前筛选全部）为 TSV |
| 编辑抽屉 | 方向键、Enter/直接键入编辑、Delete 清空、`Ctrl+Z`/`Ctrl+Y`/`Ctrl+Shift+Z`、Tab |

---

## 9. QA 第二轮缺陷修复记录（D1–D9）

| 项 | 级别 | 修复 | 验证 |
|---|---|---|---|
| D1 `.stproj` V1.4 双向不兼容 | P0 | `src/project.rs` 重写：读写 V1.4 schema（`formula.vars`、顶层 metrics/percentiles/risk/convergence/ui、`data.dataset`、columns dist=null 表自动）；读端双兼容旧 V3 草稿键；`confidence` 小数/百分比兼容；custom_metrics 先于 params 载入；`serde_json` 启用 `preserve_order` 保持变量顺序。新增自定义指标 V1.4 聚合方言评估 | `project_compat_tests`(7)、4 个 V1.4 真实 fixture、`tools/check_v14_compat.py` → `V14_COMPAT OK … warnings=[]` |
| D2 XLSX 文档属性为空 | P1 | `export.rs::write_doc_props`：Title/Subject/Description/Keywords/Category/Creator（对齐 `_apply_run_meta_props` 语义；`RunMeta` 增加 `formula_expr`/`algorithm_params` 供写入） | `export_tests::xlsx_doc_properties_follow_run_meta_{algorithm,formula}` |
| D3 抽样明细只有输入样本 | P1 | `RunOutput/RunResult` 新增 `outputs`（输出样本）；`_samples.csv` 与 XLSX「抽样明细」改用输出样本；图表仍用输入样本（`sample_of` 输出优先，直方图在算法/公式模式显示真实输出分布） | `export_tests::{samples_csv_contains_output_variables_algorithm_mode, xlsx_samples_sheet_uses_output_variables, xlsx_doc_properties_follow_run_meta_formula}` |
| D4 工坊数据源显示原始 key | P2 | `chart.rs` catalog source label_key 统一为 `chart.src.sensitivity` / `chart.src.convergence`（保留 sens/conv 别名）；i18n 补键；新增 i18n 扫描测试 | `i18n_tests`(5)；真实 app 龙卷风图审计 `srcLabel="敏感性"`、`rawKeys=[]` |
| D5 中文界面混英文 "series"；harness `en` 误判 | P3 | 工坊徽标按语言输出「N 个系列 · 样本 X」/「N series · n=X」；`preview-boot.js` 改 token 分词（`#studio-convergence` 不再误判 en） | 真实 app 工坊徽标 `1 个系列 · 样本 5`；`#studio-convergence` 预览正常 |
| D6 1120 截断 | P2 | 工坊类型网格 3→2 列 + 11.5px 字；1120 侧栏 224/246px；编辑抽屉按 canvas `measureText` 自动列宽（clamp 72–320）；指标卡名允许 2 行；最小字号 10.5→11px；**根因修复：`--fs-*` token 顺序使 `font` 简写生效**（此前全站退回 16px 默认字体，是截断主因）；`var_risk/cvar_risk` 默认选中 | 真实 app 1120 审计：`ctypeEll=[]`、`editor clipped=[]`、`params clipped=[]`、`sw=cw=1120`；`14_editor_drawer_1120.png` |
| D7 截图过期/口径 | P3 | 全部换成真实 app + 真实后端 + 真实 fixture 截图（1120×720 与 1320×840，含 05 算法页正确 i18n）；mock 仅保留 1 张明确标注的 `preview_chart_types_grid.png` | §5 |
| D8 文档偏差 | P3 | README：命令数 52（含 `pick_file`）；§7.1 根因更正（沙箱崩溃 0x80000003，非"无子进程"）；颜色表述收紧并改 `#fff`；`lib.rs` 注释 25s；测试组织说明；`api_contracts.md` 附录补 `pick_file` 与实现补充 | 本文档 |
| D9 空算法名误报 | P3 | V1.4 公式项目 `algorithm.name=""` 时静默保留当前算法，不再 warning | `project_compat_tests::v14_formula_project_restores_all_fields_and_runs`（`warnings.is_empty()`） |
| 附带发现 | — | 真实 app 中打开编辑抽屉时 `editor_open` 重入 `Mutex` 死锁（单测/预览未覆盖）→ 改为单 guard 内完成；真实端到端已覆盖编辑抽屉 | `14_editor_drawer_1120.png` 与 CDP 审计 |

---

## 10. 与旧版（V1.4 Python）的差异

- 运行时不再依赖 Python/NumPy/SciPy：全部计算在 Rust（`--selftest` 可脱离界面验证）。
- `.stproj` 与 V1.4 双向兼容（同一 schema；V1.4 可读 V3 写出的项目，V3 可读 V1.4 项目）；项目文件读写统一 v2 写出、v1/v2 均可读；`result_sheet` 原样透传。
- 统计口径与 V1.4 对齐（V3 单元测试 + QA 独立 SciPy 复核）；不承诺浮点位级一致。
- 视觉为 Aurora 设计系统全新实现；旧版为传统桌面样式。
