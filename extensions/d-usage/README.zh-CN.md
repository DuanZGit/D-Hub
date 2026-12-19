# d-usage

<p align="center"><strong>中文</strong> | <a href="./README.md">English</a></p>

<p align="center"><img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers/d-usage.png" alt="d-usage cover" width="880"></p>

<p align="center"><strong>为 pi-web 顶部工具栏提供全量用量胶囊与主题自适应弹窗</strong><br><sub>Magpie 付费订阅余量 · Pi 会话/7日总览 · Magpie 渠道 · 零外部定时任务 · 自愈注入 · 无损卸载</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-d-usage"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-d-usage.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub/blob/master/LICENSE"><img src="https://img.shields.io/npm/l/@duanz%2Fpi-d-usage.svg?style=flat-square" alt="license"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center">
<code>pi install npm:@duanz/pi-d-usage</code>
</p>

## 它解决什么

跑长任务时想顺手看一眼额度还剩多少、当前上下文占了多少、最近花了多少钱，得切终端跑命令或者翻几个页面。

d-usage 把全量用量做成一枚嵌在 pi-web 顶栏的胶囊和弹窗，内置纯 Node 后台采集器，装上即用：

1. **当前会话 & 7 日汇总**：所有 `pi-web` 用户默认可用，实时读当前会话上下文 / Token / 花费 / 缓存命中率，并汇总 7 日趋势。
2. **付费订阅余量**：从本地网关 `/v1/magpie/quotas` 读取 Magpie 的付费订阅/套餐余量（各窗口百分比、余额、重置倒计时），失败时回退读取 `~/.config/magpie/quotas.json`。
3. **Magpie 渠道**：若 `~/.config/magpie`（或 `MAGPIE_CONFIG_DIR`）下存在 Magpie 额度/用量数据，自动启用渠道余额预警与 7 日网关吞吐。

## 特性

- **零外部依赖采集**：内置纯 Node 采集器（监听 Magpie 数据目录变化并防抖，多会话共享文件锁防并发），原子写入 `<pi-web>/public/pi-web-usage-data.json`。
- **双模式自愈注入**：兼容原版 `pi-web` `sw.js` 与已打中文补丁的 `sw.js`（不会干扰 `pi-web-zh` / `d-live`），并在 `pi-web` 升级覆盖产物后于下次启动自动恢复注入。
- **12 套主题自适应**：样式全部走 `pi-web` CSS 变量（`--bg`、`--bg-panel`、`--text`、`--border`、`--accent`），支持顶栏位置（靠左 / 居中 / 中右）、标准胶囊 / 极简图标、隐藏原生右上角统计，以及移动端自适应排版。

## 界面

弹窗把四类用量摊在同一屏，全部自适应浅色 / 深色主题。深色为主展示，浅色版本折叠收纳。

**总览**：付费订阅套餐余量卡片 + 当前 Pi 会话 + 全平台今日吞吐

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/overview-dark-opt.png" alt="d-usage overview dark" width="760">
</p>

**Pi 会话**：当前会话 Token / 缓存命中 / 上下文窗口，以及 7 日每日消耗堆叠柱与高消耗会话榜

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/session-dark-opt.png" alt="d-usage session dark" width="760">
</p>

**订阅余量**：Magpie 付费订阅/套餐各窗口余量、余额、重置时间与倒计时

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/agy-dark-opt.png" alt="d-usage agy dark" width="760">
</p>

**Magpie 渠道**：今日调用 / 吞吐 / 缓存命中 / 平均延迟，7 日网关吞吐，按渠道的调用分布与额度池

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/magpie-dark-opt.png" alt="d-usage magpie dark" width="760">
</p>

**顶栏胶囊**：两种主题下的常驻条

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/pill-dark-opt.png" alt="d-usage pill dark" width="560">
</p>

<details><summary>浅色主题（点击展开）</summary>

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/overview-light-opt.png" alt="d-usage overview light" width="760">
</p>

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/session-light-opt.png" alt="d-usage session light" width="760">
</p>

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/agy-light-opt.png" alt="d-usage agy light" width="760">
</p>

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/magpie-light-opt.png" alt="d-usage magpie light" width="760">
</p>

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/pill-light-opt.png" alt="d-usage pill light" width="560">
</p>

</details>

## 命令

- `/usage-panel status`：查看检测到的 `pi-web` 路径、注入状态与数据快照更新时间
- `/usage-panel refresh`：立即强制采集一次最新用量数据
- `/usage-panel inject`：开启并立即重新注入（兼清除禁用状态）
- `/usage-panel eject`：停止采集并从 `sw.js`、HTML 缓存与静态数据中无损移除本扩展注入的代码（不影响其他补丁）

> 若准备彻底移除扩展，建议先在任意会话运行 `/usage-panel eject`，再执行 `pi remove npm:@duanz/pi-d-usage`。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `PI_WEB_DIR` | 手动指定 `@agegr/pi-web` 安装目录（默认自动探测 `PATH`、全局 `node_modules` 等） |
| `AGY_BIN` | 手动指定 `agy` CLI 路径（默认查 `~/.local/bin/agy` 与 `PATH`） |
| `MAGPIE_GATEWAY_URL` | 覆盖 Magpie 网关地址（默认 `http://127.0.0.1:3425`） |
| `MAGPIE_CONFIG_DIR` | 手动指定 Magpie 配置目录（默认 `~/.config/magpie`） |

## License

MIT © DuanZ
