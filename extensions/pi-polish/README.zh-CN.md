# pi-polish

<p align="center"><strong>中文</strong> | <a href="./README.md">English</a></p>

<p align="center"><strong>Pi 的行为润色，一个扩展搞定</strong><br><sub>bash 头尾保留 · 超时不杀后台 · edit 回 diff · 进度折叠 · 收尾复核</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-polish"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-polish.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center"><code>pi install npm:@duanz/pi-polish</code></p>

合并自 oppi-lite、tool-result-meta 与 self-evolution-check。

## 它改了什么

1. bash 长输出保留前 1/3 与后 2/3（12,000 字符，按行切），并指向落盘的完整输出。
2. bash 默认 300 秒超时；超时先向进程组发 SIGINT，再只 SIGKILL shell，后台服务继续跑。
3. `edit` 成功后回传改动的行。
4. 回车刷新的进度帧折叠成每行最后一帧。
5. 大的 bash/read 结果附一行「完整、未截断」的事实说明。
6. 一轮结束且工具调用 ≥ 3 次时，让模型做一行收尾复核。

## 环境变量

`OPPI_BASH_TIMEOUT`、`OPPI_MAX_OUTPUT_CHARS`、`OPPI_OUTPUT_DIR`。
