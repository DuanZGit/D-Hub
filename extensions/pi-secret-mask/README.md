# pi-secret-mask（中文副本）

<p align="center"><a href="./README.zh-CN.md">中文</a> | <strong>English</strong></p>

<p align="center"><strong>Mask secrets before they reach LLM providers</strong><br><sub>placeholders to the model · real values in bash/write · output masked back · 中文文案 fork</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-secret-mask"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-secret-mask.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center"><code>pi install npm:@duanz/pi-secret-mask</code></p>

Fork of [`pi-secret-mask`](https://www.npmjs.com/package/pi-secret-mask) (MIT, author Ayagikei) with
Chinese user-facing text and `AGENT_GUIDANCE`, plus a local patch that re-masks restored tool_call
inputs in `tool_result` so later handlers (context-mode) never see real values.

## Data location

- `~/.pi/agent/pi-secret-mask/config.json` — config (falls back to the legacy
  `~/.pi/agent/extensions/pi-secret-mask/config.json` if the new path is absent)
- `~/.pi/agent/pi-secret-mask/secrets.json` — secrets registered via `/mask-secret`

## Upstream sync

`bash sync-cn.sh [version]` pulls the upstream tarball, replaces `src/` and `extensions/`, then
replays `cn-patch.py`. Any wording the upstream changed is listed for manual confirmation.
