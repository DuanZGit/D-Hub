# pi-polish

<p align="center"><a href="./README.zh-CN.md">中文</a> | <strong>English</strong></p>

<p align="center"><strong>Behaviour polish for Pi in one extension</strong><br><sub>bash output head+tail · timeout that spares background jobs · edit diff · progress collapse · recovery check</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-polish"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-polish.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center"><code>pi install npm:@duanz/pi-polish</code></p>

Merged from oppi-lite, tool-result-meta and self-evolution-check.

## What it changes

1. Long bash output keeps the first 1/3 and last 2/3 (12,000 chars, cut on line boundaries) and points at the saved full output.
2. Bash defaults to a 300 s timeout; on timeout SIGINT goes to the process group, then only the shell gets SIGKILL, so background servers keep running.
3. `edit` returns the changed lines after a successful replacement.
4. Carriage-return progress frames collapse to the last frame written on each line.
5. Large bash/read results get a factual "complete, not truncated" footer.
6. After a settled run with ≥ 3 tool calls, the model is asked for a one-line review.

## Environment

`OPPI_BASH_TIMEOUT`, `OPPI_MAX_OUTPUT_CHARS`, `OPPI_OUTPUT_DIR`.
