# d-usage

<p align="center"><a href="./README.zh-CN.md">中文</a> | <strong>English</strong></p>

<p align="center"><img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers/d-usage.png" alt="d-usage cover" width="880"></p>

<p align="center"><strong>All-in-one usage pill & theme-adaptive popover for the pi-web top bar</strong><br><sub>Magpie paid subscription quotas · Pi sessions & 7-day summary · Magpie channels · Built-in Node collector · Self-healing · Clean eject</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-d-usage"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-d-usage.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub/blob/master/LICENSE"><img src="https://img.shields.io/npm/l/@duanz%2Fpi-d-usage.svg?style=flat-square" alt="license"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center">
<code>pi install npm:@duanz/pi-d-usage</code>
</p>

## Why

Checking remaining quota, current context usage, or recent spending during a session shouldn't mean leaving `pi-web` for a terminal command.

d-usage embeds an adaptive usage pill and multi-tab popover directly into the `pi-web` top bar, backed by a built-in pure Node collector:

1. **Pi sessions & 7-day trends**: Works out of the box on any `pi-web` setup for current session tokens, context usage, cost, cache hit rate, and 7-day session totals.
2. **Paid subscription quotas**: Reads Magpie's paid subscription/plan quotas (subscription windows, balances, reset countdowns) from the local gateway `/v1/magpie/quotas`, falling back to `~/.config/magpie/quotas.json`.
3. **Magpie channels**: Automatically unlocks channel balances & 7-day gateway stats when Magpie quota/usage data exists under `~/.config/magpie` (or `MAGPIE_CONFIG_DIR`).

## Features

- **Zero external daemon required**: Built-in pure Node collector (watches Magpie data with debounce, coordinated across sessions by a lockfile) atomically writes `<pi-web>/public/pi-web-usage-data.json`.
- **Self-healing dual-mode injector**: Works on both vanilla `pi-web` `sw.js` and custom-patched `sw.js` without disturbing existing patches, and re-applies automatically after `pi-web` upgrades.
- **12-theme adaptive UI**: Uses `pi-web` CSS custom properties (`--bg`, `--bg-panel`, `--text`, `--border`, `--accent`), supporting bar alignment, compact badge mode, optional hiding of the native stats widget, and mobile-friendly layouts.

## Screenshots

The popover lays out four usage domains on one panel and follows both light and dark themes. Dark is shown by default; light versions are collapsed.

**Overview**: paid subscription quota cards + the current Pi session + today's platform-wide throughput

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/overview-dark-opt.png" alt="d-usage overview dark" width="760">
</p>

**Pi session**: current session tokens / cache hit rate / context window, plus a 7-day stacked bar chart and top-spend sessions

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/session-dark-opt.png" alt="d-usage session dark" width="760">
</p>

**Subscription quotas**: paid Magpie subscription/plan windows with remaining %, balances, reset times and countdowns

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/agy-dark-opt.png" alt="d-usage agy dark" width="760">
</p>

**Magpie channels**: today's calls / throughput / cache hit / latency, 7-day gateway throughput, per-channel distribution and quota pool

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/magpie-dark-opt.png" alt="d-usage magpie dark" width="760">
</p>

**Top-bar pill**: the always-on capsule in both themes

<p align="center">
<img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/shots/d-usage/pill-dark-opt.png" alt="d-usage pill dark" width="560">
</p>

<details><summary>Light theme (click to expand)</summary>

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

## Commands

- `/usage-panel status`: Inspect detected `pi-web` directory, injection state, and snapshot freshness
- `/usage-panel refresh`: Force an immediate data collection pass
- `/usage-panel inject`: Re-enable and re-inject frontend assets
- `/usage-panel eject`: Stop collector and cleanly strip all injected code/assets without affecting other patches

> Before uninstalling via `pi remove npm:@duanz/pi-d-usage`, run `/usage-panel eject` to remove the injected client hooks cleanly.

## Environment Variables

| Variable | Description |
| --- | --- |
| `PI_WEB_DIR` | Override `@agegr/pi-web` installation directory (default: auto-detected from `PATH`, global `node_modules`, etc.) |
| `AGY_BIN` | Override path to `agy` CLI (default: `~/.local/bin/agy`, then `PATH`) |
| `MAGPIE_GATEWAY_URL` | Override Magpie gateway base URL (default `http://127.0.0.1:3425`) |
| `MAGPIE_CONFIG_DIR` | Override Magpie config directory (default `~/.config/magpie`) |

## License

MIT © DuanZ
