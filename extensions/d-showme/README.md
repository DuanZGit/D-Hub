# @duanz/pi-d-showme

[d-showme](https://github.com/DuanZGit/D-Hub) 的 pi 扩展版：把「解释形态阶梯（L0–L4）+ 一页纸排版 + 模板骨架 + 验收」做成工具 `d_showme`，由模型自动按场景调用，不再占用 AGENTS.md 规则空间。

## 工具

| action | 作用 |
| --- | --- |
| `render` | 把 am 扩展 Markdown 草稿渲染成单文件 HTML（`am.mjs` 快路），并自动跑验收；落盘到 `file` 或默认 `explain/<标题>.html` |
| `route` | Rust 核心按内容形状打分推荐展示台骨架（`lattice`、`petri`、`atlas` 等）及用法提示 |
| `audit` | 确定性 HTML 验收（Rust 核心）：缺 viewport、外链 script/css/img、裸 `href="#..."` 锚点、表格缺横向滚动 CSS、内联 JS 语法检查 |
| `bundle` | 把模板引用的 `three.min.js` 内联回单文件并自动验收 |
| `help` | 查 am 草稿 / 组件语法（`topic=list` 列出全部） |

## 结构

- 重逻辑（路由打分、HTML 静态审计）在 Rust napi 核心 [`native/pi-rust-core`](../../native/pi-rust-core/)（`dShowmeRoute`、`dShowmeAuditHtml`），与 `@duanz/pi-d-deck` 共用同一核心包。
- TypeScript 薄壳只负责：调 `am.mjs` / `bundle.mjs`、内联 JS 语法编译检查、把结果整理成模型可读的报告与 `promptGuidelines`（自动注入系统提示 `<rules>`，每轮生效）。
- 模板、three.js、脚本与参考文档打包在 `assets/`（约 2.4MB），可用 `D_SHOWME_ASSETS` 环境变量覆盖资产目录。

## 附件卡片说明

pi-web 只给经 `write` / `edit` 登记过的路径出附件卡片。工具 `promptGuidelines` 已指导模型先 `write` 目标路径占位、再 `d_showme(action=render, file=...)` 覆盖生成，链接照常可点、卡片照常出现。
