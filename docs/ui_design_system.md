# 数统 V3.0 — Aurora 设计系统落地规范（ui_design_system，简版）

> 本文是给工程师的「照抄级」规范：Token CSS、DOM 骨架、类名约定、组件最小结构、动效与可访问性。
> 视觉语义与全部数值以 PRD §3 为权威；本文只负责**怎么写成代码**。

## 1. 唯一真源：`ui/css/tokens.css`

```css
:root{
  /* ---- 表面与文字 ---- */
  --bg-canvas:#070C16; --bg-base:#0B1220; --bg-side:#0A1120; --bg-elev-1:#101A2E; --bg-elev-2:#14203A;
  --bg-glass:rgba(13,21,38,.72);
  --stroke-1:rgba(148,163,184,.12); --stroke-2:rgba(148,163,184,.24); --stroke-focus:rgba(45,212,191,.70);
  --text-1:#E8EEF9; --text-2:#A3B3C9; --text-3:#6F8199; --text-on-accent:#05141C;
  --accent-teal:#2DD4BF; --accent-sky:#38BDF8; --accent-indigo:#6366F1;
  --grad-aurora:linear-gradient(135deg,#2DD4BF 0%,#38BDF8 46%,#6366F1 100%);
  --grad-aurora-soft:linear-gradient(135deg,rgba(45,212,191,.14),rgba(99,102,241,.14));
  --glow-aurora:0 0 0 1px rgba(45,212,191,.32),0 10px 36px -10px rgba(99,102,241,.55);
  --success:#34D399; --success-bg:rgba(52,211,153,.12);
  --warning:#FBBF24; --warning-bg:rgba(251,191,36,.12);
  --danger:#FB7185;  --danger-bg:rgba(251,113,133,.12);
  --info:#60A5FA;    --info-bg:rgba(96,165,250,.12);
  /* ---- 排版 ---- */
  --font-ui:"Microsoft YaHei UI","Microsoft YaHei","Segoe UI Variable Text","Segoe UI","PingFang SC",system-ui,sans-serif;
  --font-mono:"Cascadia Mono","Cascadia Code",Consolas,"SF Mono",Menlo,monospace;
  --fs-kpi:30px/34px 650; --fs-display:26px/34px 650; --fs-h1:24px/32px 600; --fs-h2:17px/24px 600;
  --fs-h3:14.5px/22px 600; --fs-body:13.5px/22px 400; --fs-small:12.5px/18px 400; --fs-caption:11.5px/16px 500; --fs-mono:12.5px/20px 450;
  /* ---- 间距/圆角/阴影/尺寸 ---- */
  --s1:4px;--s2:8px;--s3:12px;--s4:16px;--s5:20px;--s6:24px;--s7:32px;--s8:40px;
  --r-xs:6px;--r-sm:8px;--r-md:12px;--r-lg:16px;--r-xl:20px;--r-full:999px;
  --shadow-1:0 1px 2px rgba(2,6,23,.28),0 2px 6px -2px rgba(2,6,23,.22);
  --shadow-2:0 10px 30px -12px rgba(2,6,23,.55),0 2px 6px rgba(2,6,23,.25);
  --shadow-3:0 28px 72px -20px rgba(2,6,23,.65),0 4px 12px rgba(2,6,23,.28);
  --hi:inset 0 1px 0 rgba(255,255,255,.055);
  --h-top:56px; --h-status:28px; --w-side:216px; --w-side-collapsed:64px;
  /* ---- 动效 ---- */
  --dur-1:120ms; --dur-2:180ms; --dur-3:240ms; --dur-4:320ms;
  --ease-std:cubic-bezier(.2,.8,.2,1); --ease-out:cubic-bezier(0,0,.2,1); --ease-in:cubic-bezier(.4,0,1,1); --ease-spring:cubic-bezier(.34,1.56,.64,1);
  /* ---- 图表 ---- */
  --c1:#2DD4BF;--c2:#6366F1;--c3:#38BDF8;--c4:#FBBF24;--c5:#FB7185;--c6:#A78BFA;--c7:#A3E635;--c8:#94A3B8;
  --chart-grid:rgba(148,163,184,.10); --chart-axis:var(--stroke-1);
  --z-side:10;--z-top:20;--z-drawer:40;--z-studio:45;--z-modal:50;--z-pop:60;--z-toast:70;--z-tip:80;
}
html[data-theme="paper"]{
  --bg-canvas:#EDF1F8; --bg-base:#F7F9FC; --bg-side:#FFFFFF; --bg-elev-1:#FFFFFF; --bg-elev-2:#FFFFFF;
  --bg-glass:rgba(255,255,255,.78);
  --stroke-1:#E3E9F3; --stroke-2:#CBD5E3; --stroke-focus:rgba(13,148,136,.70);
  --text-1:#0E1A2B; --text-2:#475569; --text-3:#7B8BA1; --text-on-accent:#FFFFFF;
  --accent-teal:#0D9488; --accent-sky:#0284C7; --accent-indigo:#4F46E5;
  --grad-aurora:linear-gradient(135deg,#14B8A6 0%,#0EA5E9 46%,#4F46E5 100%);
  --grad-aurora-soft:linear-gradient(135deg,rgba(20,184,166,.10),rgba(79,70,229,.10));
  --glow-aurora:0 0 0 1px rgba(13,148,136,.28),0 10px 28px -12px rgba(79,70,229,.35);
  --success:#059669; --success-bg:rgba(5,150,105,.10); --warning:#D97706; --warning-bg:rgba(217,119,6,.10);
  --danger:#E11D48; --danger-bg:rgba(225,29,72,.08); --info:#2563EB; --info-bg:rgba(37,99,235,.08);
  --shadow-1:0 1px 2px rgba(15,23,42,.06),0 4px 12px -6px rgba(15,23,42,.10);
  --shadow-2:0 10px 30px -12px rgba(15,23,42,.18),0 2px 6px rgba(15,23,42,.08);
  --shadow-3:0 28px 72px -20px rgba(15,23,42,.28),0 4px 12px rgba(15,23,42,.10);
  --hi:inset 0 1px 0 #fff; --chart-grid:rgba(15,23,42,.07);
  --chart-axis:#DDE4EF;
}
```
硬约束（评审一票否决）：**`base.css / components.css / shell.css / pages.css` 里不得出现任何字面色值**（只允许 `var(--*)`、`transparent`、`currentColor`、`inherit`）。颜色只允许出现在 `tokens.css` 与 `js/charts/palettes.js`。

## 2. 设计系统层叠顺序（`ui/css/`）

`tokens.css → reset.css → base.css（排版/滚动条/焦点环/动画 keyframes） → components.css（按钮/输入/开关/分段/徽章/卡片/表格/抽屉/弹窗/popover/toast/tooltip/tabs/进度条） → shell.css（顶栏/侧栏/状态栏/页面切换） → pages.css（5 页 + 工坊 + 编辑抽屉） → charts.css（canvas 容器/tooltip）`。`index.html` 里按此顺序 `<link>`，无打包器、无 `@import`。

基础规则：
```css
html,body{height:100%;margin:0}
body{background:var(--bg-canvas);color:var(--text-1);font:var(--fs-body) var(--font-ui);
     -webkit-font-smoothing:antialiased;overflow:hidden;user-select:none}
.num{font-variant-numeric:tabular-nums}
.mono{font-family:var(--font-mono);font-size:var(--fs-mono)}
h1{font:var(--fs-h1) var(--font-ui);letter-spacing:-.005em;margin:0}
:focus-visible{outline:2px solid var(--stroke-focus);outline-offset:2px;border-radius:var(--r-sm)}
::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-thumb{background:rgba(148,163,184,.28);border-radius:999px}
::-webkit-scrollbar-track{background:transparent}
html[data-reduced="1"] *,html[data-reduced="1"] *::before{transition-duration:0ms!important;animation-duration:0ms!important}
@media (prefers-reduced-motion:reduce){*,*::before{transition-duration:0ms!important;animation-duration:0ms!important}}
```

## 3. 主壳 DOM 骨架（`#app`）

```html
<div id="app" class="shell">
  <header class="topbar" id="topbar">          <!-- 56px, bg-glass + blur, z-top, data-tauri-drag-region -->
    <div class="topbar__brand">…brand svg 24 + <span>数统</span></div>
    <span class="divider-v"></span>
    <div class="topbar__project"><span class="proj-name" title="">未命名项目</span><span class="dirty-dot"></span></div>
    <span class="divider-v"></span>
    <span class="pill pill--state" data-state="ready|running|stale|done"><i class="dot"></i><span>就绪</span></span>
    <div class="topbar__spacer"></div>
    <div class="segmented segmented--sm" id="lang-switch">…</div>
    <button class="icon-btn" id="theme-toggle" aria-label="主题"></button>
    <button class="btn btn--ghost" id="btn-studio">做图</button>
    <button class="btn btn--primary" id="btn-run"><svg…/><span>运行</span><kbd>F5</kbd></button>
    <div class="winctrl">
      <button class="winctrl__btn" data-win="min"></button><button class="winctrl__btn" data-win="max"></button><button class="winctrl__btn" data-win="close"></button>
    </div>
  </header>
  <div class="runbar" id="runbar" hidden><div class="runbar__fill"></div></div> <!-- 2px 流光 -->
  <div class="body">
    <nav class="sidebar" id="sidebar">…5 个 .nav-item + .sidebar__foot</nav>
    <main class="content" id="content">
      <section class="page" data-page="data" hidden>…</section>
      <section class="page" data-page="config" hidden>…</section>  <!-- ② 实为抽屉，页面仅占位 -->
      <section class="page" data-page="model" hidden>…</section>
      <section class="page" data-page="params" hidden>…</section>
      <section class="page" data-page="results" hidden>…</section>
    </main>
  </div>
  <footer class="statusbar" id="statusbar">
    <span id="sb-left">就绪</span><span class="sb-spacer"></span><span id="sb-right">v3.0.0 · Aurora</span>
  </footer>
  <div class="layer-root" id="layers"></div>   <!-- drawer / modal / popover / toast 挂载点 -->
</div>
```
> ②「数据配置」与「结果编辑」是 `.drawer`（`position:fixed;top:var(--h-top);right:0;height:calc(100% - var(--h-top))`，**不遮顶栏**）；工坊是 `.studio`（`position:fixed;inset:0;z:var(--z-studio)`）。

## 4. 组件类名与最小结构（`components.css`）

| 组件 | 类名 | 结构/状态 |
|---|---|---|
| 按钮 | `.btn` + `.btn--primary|--secondary|--ghost|--danger` + `.btn--sm|--lg` | 高度 34（sm 28 / lg 40）；`[disabled]` 去渐变；`aria-busy` 时图标旋转 |
| 图标按钮 | `.icon-btn`（32×32，圆角 8） | 内联 `<svg class="ico">`，`currentColor` |
| 输入 | `.field` > `.field__box` > `input.input` + `.field__affix` + `.field__err` | `[data-invalid="1"]` → 红描边 + 内联红字（**永不弹窗**） |
| 开关 | `.switch[role="switch"][aria-checked]` > `.switch__track` > `.switch__thumb` | 空格/回车翻转；`input` 隐藏但保留焦点 |
| 分段 | `.segmented` > `.segmented__thumb` + `button.segmented__item[aria-selected]` | 滑块 `translateX` 180ms |
| 徽章 | `.badge badge--num|--cat|--date|--bool|--empty` + `.badge--ok|--warn|--err` | 20 高，12% 语义底 |
| 胶囊 | `.pill` + `.pill--state` | 运行中 `.dot` 呼吸（1.4s，仅 running） |
| 卡片 | `.card` + `.card--hover`（仅可点击卡） | `--bg-elev-1`+`--stroke-1`+`--shadow-1`+`--hi`，圆角 16 |
| 虚拟表 | `.vtable` > `.vtable__head`（粘性）+ `.vtable__body` > `.vtable__row`（绝对定位） | 行高 32（紧凑 28）；DOM 行节点 ≤40；`.cell.num` 右对齐 |
| 抽屉 | `.drawer` > `.drawer__edge`(渐变边) + `.drawer__head/.drawer__body/.drawer__foot`；`.scrim` | `translateX(16px)+opacity` 240ms；Esc 关闭；焦点圈定 |
| 弹窗 | `.modal` > `.modal__card`(max-w 440/560/640/720) | 仅确认/重定位/导出命名；表单错误一律内联 |
| Popover | `.popover` > `.popover__arrow` | 锚定，`--shadow-2`，180ms |
| Toast | `.toast-host` > `.toast toast--ok|--info|--warn|--err` | 堆叠 ≤3，4s（err 6s），hover 暂停，`--ease-spring` 入场 |
| Tooltip | `.tip`（`data-tip` 属性，委托到 `#tip-layer`） | 延迟 350ms，玻璃，max-w 280 |
| Tabs | `.tabs` > `.tabs__ink` + `.tab[aria-selected]` | 2px 渐变指示 180ms |
| 进度条 | `.runbar` / `.progress` > `.progress__fill` | 流光 `1.6s linear infinite`（仅运行中） |
| 骨架 | `.skel`（`.skel--card/.skel--row`） | shimmer 1.2s；>120ms 才出现 |
| 空态 | `.empty` > `.empty__art` + `.empty__title` + `.empty__hint` + `.empty__cta` | 插画为内联 SVG |

## 5. 页面 DOM 约定（每页同构）

```html
<section class="page" data-page="results">
  <div class="page__head"><h1 data-i18n="page.results.title">结果</h1><div class="page__actions">…</div></div>
  <p class="page__sub" data-i18n="page.results.sub">…</p>
  <div class="page__body">…</div>
</section>
```
- 页面切换类：`.page.is-enter`（`opacity:0;transform:translateY(8px)` → `opacity:1;transform:none`，240ms `--ease-out`）。
- 每个 `.page` 首屏由 `views/*.js` 的 `mount(root)` 构建一次 DOM，之后只 `update()`；**切页不重建**（≤50ms）。
- 事件委托：根节点 `#app` 上一个 `click` 委托 + 一个 `keydown` 委托；`data-act="…"` 标动作，避免上千 listener。

## 6. 关键动效清单（全部 ≤320ms）

| 场景 | 实现 | 时长/缓动 |
|---|---|---|
| 按钮 hover/active | `transform:translateY(-1px)` + `--glow-aurora` / `translateY(0)` | 120ms `--ease-std` |
| 抽屉进入/退出 | `transform:translateX(24px);opacity:0` → `none` / 反向 | 240ms `--ease-out` / 180ms `--ease-in` |
| 弹窗 | `scale(.98)+opacity:0` → `1` | 180ms `--ease-out` |
| 切页 | 淡入 + 8px 上移 | 240ms |
| 分段滑块 | `transform:translateX` | 180ms `--ease-std` |
| 卡片选中 | `box-shadow` 渐变描边 + 勾 `scale(0→1)` | 120ms `--ease-spring`（每动作 1 次） |
| 全选 stagger | 每卡 `transition-delay: i*20ms`，总量 ≤320ms | — |
| Toast | `translateY(12px)+opacity` + 弹入 | 180ms `--ease-spring` |
| 图表入场 | bar 自底 `scaleY`(clip) 240ms / line 描边 `stroke-dashoffset` 320ms | 仅首次渲染 |
| 骨架 shimmer | `background-position` | 1.2s linear infinite |

动效实现原则：只动 `transform/opacity`；用 `classList.toggle` 触发 CSS transition，不写 `requestAnimationFrame` 补间（除图表）。

## 7. 图标与品牌（`ui/js/icons.js`）

- 统一 `export const ICONS = { name: '<path d="…"/>' , … }`（24 网格、`stroke-width:1.75`、`round`、`fill:none`、`stroke="currentColor"`）；`icon(name, size=18)` 返回 `<svg class="ico" width height viewBox="0 0 24 24">…</svg>`。
- 约 40 个：import, table, sliders, model, params, results, chart, play, stop, save, open, recent, lang, sun, moon, search, filter, copy, export, download, close, plus, minus, check, warn, error, info, trash, edit, undo, redo, fx, zoom, reset, collapse, expand, folder, refresh, settings, sparkle, drag。
- 品牌标 `brandMark(size)`：圆角方块 + 双峰分布曲线 + 极光渐变描边（`<linearGradient>` 定义在 sprite 顶部 `<defs>`，id `g-aurora`）。
- **禁止 emoji 作为图标**；禁止图标字体。

## 8. 可访问性与键盘

- 每个页面第一个可聚焦元素在切换时 `focus({preventScroll:true})`（不抢输入框）。
- 抽屉/弹窗打开：记录 `document.activeElement`，关闭后归位；`Tab` 循环圈定在层内（`[inert]` 标记其余 `.body`）。
- 所有图标按钮必须有 `aria-label`（i18n）；截断文本必须带 `title` 或 `data-tip`。
- 对比度：正文 `--text-2` ≥4.5:1；`--text-3` 仅用于 ≥12px 非关键信息。
- 快捷键表（PRD §4.11）全部在 `main.js` 的 `keydown` 委托里实现；先判 `e.ctrlKey/metaKey`，再查 `KEYMAP`；输入框内不劫持 `Ctrl+Z/Y/C/V`（除编辑抽屉）。

## 9. 文件组织（ES Modules，**单文件 ≤400 行**，超了就拆）

```
ui/js/
  main.js        启动：app_info → get_settings → 应用主题/语言 → mount shell → 首屏 page → 注册快捷键/事件 → 冒烟
  api.js         invoke 封装：api.call('get_schema') → 统一解包 {code,message} → throw AppErr；on('run_progress', cb)
  store.js       极简 store：{state, set(patch), subscribe(key, fn)}；state 只存「Rust 快照 + 纯 UI 态（当前页/层/表单缓冲）」
  i18n.js        UI 壳文案表（zh/en 成对）+ t(key) + applyI18n(root)；领域标签由 Rust 下发，前端不重复
  dom.js         h(tag, attrs, children)、qs/qsa、fmt.num/fmt.pct、debounce、clamp、escapeHtml
  icons.js       图标表 + icon() + brandMark()
  toast.js modal.js drawer.js popover.js tip.js   五类浮层（统一挂 #layers，统一 Esc 处理栈）
  widgets.js     vtable（虚拟表）、numberField、switchEl、segmented、badge、pill（都返回 DOM 节点）
  pages/data.js config.js model.js params.js results.js
  studio/studio.js  studio-data.js  studio-panel.js
  editor/editor.js  editor-grid.js  editor-formula.js
  charts/palettes.js  charts/scene.js  charts/render.js  charts/svg.js  charts/interact.js
```
路由：无 URL 路由；`store.state.page ∈ data|config|model|params|results`，`router.go(page)` 只切 `hidden` + `is-enter`。

## 10. 1120×720 适配要点（评审必查）

- 内容区 `padding:24px 28px`，`@media (max-width:1200px){ padding:20px }`。
- 指标卡网格 `grid-template-columns:repeat(auto-fill,minmax(148px,1fr))` → 1120 下自然 4 列。
- 算法卡 `repeat(auto-fill,minmax(210px,1fr))` → 3 列降 2 列（不设固定列数）。
- 所有 `grid/flex` 子项加 `min-width:0`（防长文本撑破）；文本容器 `.trunc{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` + `title`。
- 顶栏按钮不换行：`white-space:nowrap`；`kbd` 在 <1200px 隐藏。
- 页面根 `overflow-y:auto; overflow-x:hidden`；**禁止任何横向滚动**。
- 表单单列最大宽 `880px; margin-inline:auto`。
