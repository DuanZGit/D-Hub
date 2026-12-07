# d-usage

<p align="center"><strong>English</strong> | <a href="./README.md">中文</a></p>

<p align="center"><img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers/d-usage.png" alt="d-usage cover" width="880"></p>

<p align="center"><strong>All-in-one usage pill & theme-adaptive popover for the pi-web top bar</strong><br><sub>AGY quotas · Pi sessions & 7-day summary · Magpie channels · Built-in Node collector · Self-healing · Clean eject</sub></p>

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
2. **AGY quotas**: Automatically unlocks 5-hour & weekly quota gauges and reset timers when the `agy` CLI (or `AGY_BIN`) is available.
3. **Magpie channels**: Automatically unlocks channel balances & 7-day gateway stats when `~/.config/magpie` (or `MAGPIE_CONFIG_DIR`) exists.

## Features

- **Zero external daemon required**: Built-in pure Node collector (60s interval with cross-session lockfile coordination) atomically writes `<pi-web>/public/pi-web-usage-data.json`.
- **Self-healing dual-mode injector**: Works on both vanilla `pi-web` `sw.js` and custom-patched `sw.js` without disturbing existing patches, and re-applies automatically after `pi-web` upgrades.
- **Theme-native UI**: Uses `pi-web` CSS custom properties (`--bg`, `--bg-panel`, `--text`, `--border`, `--accent`), supporting bar alignment, compact badge mode, optional hiding of the native stats widget, and mobile-friendly layouts.

> On very first install, once `public/pi-web-usage-data.json` is created for the first time, restart `pi-web` once so Next.js registers the static JSON asset. Subsequent updates and self-healing injections work without restarting.

## Commands

- `/usage-panel status`: Inspect detected `pi-web` directory, injection state, and snapshot freshness
- `/usage-panel refresh`: Force an immediate data collection pass
- `/usage-panel inject`: Re-enable and re-inject frontend assets
- `/usage-panel eject`: Stop collector and cleanly strip all injected code/assets without affecting other patches

> Before uninstalling via `pi remove npm:@duanz/pi-d-usage`, run `/usage-panel eject` to remove the injected client hooks cleanly.

## Environment Variables

| Variable | Description |
| --- | --- |
| `PI_WEB_DIR` | Override `@agegr/pi-web` installation directory |
| `AGY_BIN` | Override path to `agy` CLI |
| `MAGPIE_CONFIG_DIR` | Override Magpie config directory (default `~/.config/magpie`) |

## License

MIT © DuanZ
