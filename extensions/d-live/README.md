# d-live

<p align="center"><a href="./README.zh-CN.md">中文</a> | <strong>English</strong></p>

<p align="center"><img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers/d-live.png" alt="d-live cover" width="880"></p>

<p align="center"><strong>Turns the model's thinking and tool calls into a live progress strip in pi-web</strong><br><sub>Local SSE · sentence-level batching · per-session isolation</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-d-live"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-d-live.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub/blob/master/LICENSE"><img src="https://img.shields.io/npm/l/@duanz%2Fpi-d-live.svg?style=flat-square" alt="license"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center">
<code>pi install npm:@duanz/pi-d-live</code>
</p>

## Why

During a long task the screen shows a spinner and a list of English tool names. The user waits without knowing where the work is going.

d-live takes agent events (`thinking_delta`, `tool_execution_start`), batches them at sentence boundaries, rewrites them with **the current session model** into up to 3 plain lines, and pushes them to a floating strip at the top of pi-web.

## Data flow

```
pi agent events → sentence batching → ctx.modelRegistry.complete() rewrite → local SSE (127.0.0.1:18999/live) → front-end strip
```

- Batching: at least 200 characters before a sentence break, hard cap 500; queue cap of 4 segments drops new ones to stay live
- Rewrite: 25-second hard timeout for narration rewrites, 12 seconds for tool-intent rewrites; no file names, function names, ports, or paths
- Isolation: every push carries a `sid`; the front end plays only the current session
- Tool rows show the last thinking sentence immediately when one exists, then the model rewrites them into what it is looking for and why — slower, but more specific; with neither, no row is shown
- The model chooses 1–2 emoji per line and where to place them; the front end neither adds nor moves them

## Usage

```
/d-live on        # enable (/live is an alias)
/d-live off       # disable
/d-live status    # current state
```

Local endpoints: `GET /live` (SSE), `GET /health`, `GET /ping`.

## Prerequisite

The strip is front-end code and needs a pi-web injection: `cn-assets/d-live.js` is inlined into `public/sw.js` through `patches.json`, replayed after pi-web upgrades by [pi-web-patch-keeper](https://github.com/DuanZGit/D-Hub/tree/master/extensions/pi-web-patch-keeper).

Without that injection the SSE server still runs; nothing shows in the page.

## Limits

- Each rewrite costs tokens from the current model (about 2 seconds per segment); `/d-live off` on token-heavy sessions.
- pi-web only — pure CLI has no injection point.

## License

MIT © DuanZ
