# d-restart

<p align="center"><a href="./README.zh-CN.md">中文</a> | <strong>English</strong></p>

<p align="center"><img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers/d-restart.png" alt="d-restart cover" width="880"></p>

<p align="center"><strong>Note who is working, restart, then wake every session back up</strong><br><sub>Busy-session snapshot · automatic handoff after readiness · interrupted tool calls repaired</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-d-restart"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-d-restart.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub/blob/master/LICENSE"><img src="https://img.shields.io/npm/l/@duanz%2Fpi-d-restart.svg?style=flat-square" alt="license"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center">
<code>pi install npm:@duanz/pi-d-restart</code>
</p>

## Why

A plain `systemctl restart pi-web` kills every running session — the conversation stops mid-turn, tool calls dangle, and afterwards the model has to guess where it was.

d-restart turns that into a lossless handoff: **snapshot before, resume after**.

## What it does

1. Lists sessions currently running a task through pi-web's local API (`/api/agent/running`); also reads `subagentsActiveSessionIds` to force-include parent sessions with live subagents, whose `isPromptRunning` may be unreadable
2. Writes the list into a snapshot file
3. Waits a few seconds so the reply that triggered the restart lands on disk
4. Moves background tasks already detached from their parent (scripts started with `nohup ... &`, etc.) out of the pi-web cgroup into the shared transient unit `pi-web-orphans.service` so they survive the restart; the unit is reused across restarts, and empty `pi-web-orphans-<timestamp>.service` placeholder units left by earlier versions are stopped. The moved processes are recorded in the snapshot and listed in the resume notice
5. Restarts the service
6. Polls the port until it is actually up
7. Sends each session a "continue" instruction so it keeps going, including the restart reason when one was supplied. Subagents are not resumed on their own — their driver is the now-interrupted Agent tool call in the parent session
8. Repairs interrupted `toolCall`s (adds an `isError` `toolResult`), for both parent sessions and the subagent session files killed by the restart, so replay does not 400

The supervisor is dispatched with `systemd-run --user` into its own unit; otherwise restarting pi-web would kill it too.

## Usage

Three triggers, same effect:

| Way | How |
| --- | --- |
| Agent tool | The model calls `d_restart` (pass `reason` so resumed sessions learn why) |
| Slash command | `/d-restart [reason]` (alias `/restart`; `/d-restart --force [reason]` forces a restart) |
| CLI | `node <package>/scripts/d-restart.mjs`, or a `d-restart` wrapper on PATH |

CLI flags:

```bash
node <package>/scripts/d-restart.mjs --delay 3 --caller <sessionId> --reason "plugin update"
node <package>/scripts/d-restart.mjs --dry-run        # list busy sessions without restarting
node <package>/scripts/d-restart.mjs --force --reason "health probe: unresponsive"   # restart even if the API is unreachable (hung service)
node <package>/scripts/d-restart.mjs --cleanup-orphans-only   # stop empty pi-web-orphans-<timestamp> placeholder units without restarting
```

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PI_WEB_PORT` | auto | Probes `~/.pi/agent/pi-web-run/*.json`, falls back to `30142` |
| `PI_WEB_SERVICE` | `pi-web.service` | systemd user unit |
| `PI_WEB_RESTART_CMD` | empty | Custom restart command, takes precedence over systemctl |
| `PI_SAFE_RESTART_STATE` | `~/.pi/agent/state/piweb-restarting-sessions.json` | Snapshot file |
| `PI_SAFE_RESTART_LOG` | `/tmp/piweb-safe-restart.log` | Log file |

Non-systemd environments (docker / pm2):

```bash
export PI_WEB_RESTART_CMD="docker restart pi-web"
export PI_WEB_PORT=30142
```

## Limits

- **Linux + systemd user** is the default path. macOS has no systemd and falls back to `PI_WEB_RESTART_CMD`, where the supervisor is an ordinary detached process — if the restart command takes the whole process tree down, it dies too.
- Depends on pi-web's `/api/agent/running` and `/api/agent/:id` endpoints.
- The snapshot stores session IDs and file paths only — content already lives in the session files.

## Troubleshooting

```bash
tail -f /tmp/piweb-safe-restart.log
```

Common failures:

- `共扫描到 0 个正在忙碌的会话` — no session was running a task when scanned; the restart proceeds without resuming anything
- `扫描运行中会话失败，取消重启以保全任务` — pi-web's API is unreachable or returned an error; check the port and `systemctl --user status pi-web`, and re-run with `--force` if the service is hung (skips the snapshot, so sessions are not resumed)
- `超时 60s 未能探测到 pi-web 恢复就绪` — service did not come up; check `systemctl --user status pi-web`
- `会话 ... 探活 15s 仍不可用` or `恢复下发最终失败` — the session did not respond after restart or delivery failed after 3 retries; the snapshot is kept for inspection

## License

MIT © DuanZ
