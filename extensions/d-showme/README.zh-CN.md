# @duanz/pi-d-showme

d-showme 的 pi 扩展版：把「解释形态阶梯（L0–L4）+ 一页纸排版 + 模板骨架 + 验收」做成工具 `d_showme`，由模型按场景自动调用，不占 AGENTS.md 固有空间。

## 工具 action

- `render`：am 扩展 Markdown 草稿 → 单文件 HTML（调用内置 `am.mjs`），自动验收；未指定 `file` 时默认写到 `<cwd>/explain/<标题>.html`。
- `route`：Rust 核心对候选展示台骨架（`lattice`、`petri`、`atlas` 等）打分推荐，返回路径与套法。
- `audit`：Rust 核心做静态检查（viewport、外链脚本/样式/图片、裸 `#` 锚点、表格横向溢出样式），TS 层补内联 `<script>` 语法检查（经典脚本用 `vm.Script`，module 脚本走 `node --input-type=module --check`）。
- `bundle`：调用内置 `bundle.mjs` 把 `three.min.js` 内联进 HTML 并复验。
- `help`：透传 `am.mjs help <topic>` 或 `am.mjs list`。

## 架构

- **Rust 重逻辑**：`native/pi-rust-core` 导出 `dShowmeRoute`（13 条骨架规则打分）与 `dShowmeAuditHtml`（正则/字符串静态检查，零 Node 依赖），与 d-deck 共用同一个 `@duanz/pi-rust-core` npm 包（napi 多平台预编译 `.node`）。
- **TS 编排与规则注入**：`index.ts` 注册工具并通过 `promptGuidelines` 把选档刹车、`write` 交付附件卡片、零外链/390px 不溢出/禁裸锚点、拍板转 `d_deck`、长文档事实账本写进每轮系统提示，替代 AGENTS.md 里的 d-showme 段落。
- **资产自包含**：`assets/` 内置 `scripts/am.mjs`、`scripts/bundle.mjs`、`templates/`（含 `three.min.js`）与 `references/`，发布包离线可用；环境变量 `D_SHOWME_ASSETS` 可指定外部资产目录。

## 使用示例

```jsonc
// 快路一页纸
{ "action": "render", "markdown": "---\ntitle: 本周复盘\n---\n# 本周复盘\n\n结论……", "file": "explain/weekly.html" }
// 动效骨架推荐
{ "action": "route", "query": "网格网络拓扑节点状态传播动效" }
```
