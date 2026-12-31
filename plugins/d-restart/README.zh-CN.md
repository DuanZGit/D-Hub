# d-restart

<p align="center"><strong>中文</strong> | <a href="./README.md">English</a></p>

<p align="center"><img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers/d-restart.png" alt="d-restart cover" width="880"></p>

<p align="center"><strong>重启前先记下谁在干活，重启完再把它们叫醒</strong><br><sub>忙碌会话快照 · 就绪后自动接力 · 补回被打断的工具调用</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-d-restart"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-d-restart.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub/blob/master/LICENSE"><img src="https://img.shields.io/npm/l/@duanz%2Fpi-d-restart.svg?style=flat-square" alt="license"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center">
<code>pi install npm:@duanz/pi-d-restart</code>
</p>

## 它解决什么

直接 `systemctl restart pi-web` 会掐断所有正在跑的会话——对话断在半路，工具调用悬空，回来还得自己解释「刚才做到哪了」。

d-restart 把这件事变成一次无损交接：**重启前快照，重启后接力。**

## 它做了什么

1. 调 pi-web 本地 API 列出所有正在跑任务的会话（`/api/agent/running`）；同时读 `subagentsActiveSessionIds`，把挂着活跃子代理的父会话兜底纳入（这类会话的 `isPromptRunning` 可能读不到）
2. 把会话清单写进快照文件
3. 等几秒，让触发重启的那个回复先落到磁盘
4. 把 pi-web cgroup 里已脱离父进程的后台任务（`nohup ... &` 起的脚本等）搬进共用的 transient unit `pi-web-orphans.service`，重启后继续存活；该单元跨重启复用，旧版本遗留的空占位单元 `pi-web-orphans-<时间戳>.service` 会被停掉。迁出的进程写进快照，并在恢复通知里列出
5. 重启服务
6. 轮询端口直到服务真的起来
7. 给每个会话发一条「继续」指令，让它自己往下跑；如果带了重启原因，原因会写进这条通知。子代理不单独续跑——它的驱动者是父会话里那个已被打断的 Agent 工具调用
8. 补回被打断的 `toolCall`（补一条 `isError` 的 `toolResult`），父会话和刚中断的子代理会话文件都会修，避免重放时模型报 400

守护进程用 `systemd-run --user` 派发到独立 unit，否则重启 pi-web 会把它自己一起掐死。

## 用法

三种触发方式，效果一样：

| 方式 | 用法 |
| --- | --- |
| Agent 工具 | 模型自己调 `d_restart`（改完插件让它重启时，传 `reason` 让恢复的会话知道原因） |
| 斜杠命令 | `/d-restart [原因]`（简写 `/restart`；`/d-restart --force [原因]` 强制重启） |
| 命令行 | `node <包目录>/scripts/d-restart.mjs`，或 PATH 上的 `d-restart` 包装脚本 |

命令行参数：

```bash
node <包目录>/scripts/d-restart.mjs --delay 3 --caller <sessionId> --reason "更新插件"
node <包目录>/scripts/d-restart.mjs --dry-run        # 只看当前有几个忙碌会话，不重启
node <包目录>/scripts/d-restart.mjs --force --reason "健康探针：无响应"   # 接口读不到会话时也强制重启（服务卡死时用）
node <包目录>/scripts/d-restart.mjs --cleanup-orphans-only   # 只停掉空的 pi-web-orphans-<时间戳> 占位单元，不重启
```

## 配置

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PI_WEB_PORT` | 自动探测 | 探测 `~/.pi/agent/pi-web-run/*.json`，失败退回 `30142` |
| `PI_WEB_SERVICE` | `pi-web.service` | systemd user unit 名 |
| `PI_WEB_RESTART_CMD` | 空 | 自定义重启命令，设置后优先于 systemctl |
| `PI_SAFE_RESTART_STATE` | `~/.pi/agent/state/piweb-restarting-sessions.json` | 快照文件 |
| `PI_SAFE_RESTART_LOG` | `/tmp/piweb-safe-restart.log` | 日志 |

非 systemd 环境（docker / pm2）：

```bash
export PI_WEB_RESTART_CMD="docker restart pi-web"
export PI_WEB_PORT=30142
```

## 限制

- **Linux + systemd user** 是默认路径。macOS 没有 systemd，靠 `PI_WEB_RESTART_CMD` 兜底，但守护进程只能是普通 detached 进程，重启命令若把整个进程树带走就失效。
- 依赖 pi-web 的 `/api/agent/running` 与 `/api/agent/:id` 接口。
- 快照只存会话 ID 和 session 文件路径，不存对话内容——内容本来就在 session 文件里。

## 排障

```bash
tail -f /tmp/piweb-safe-restart.log
```

常见失败：

- `共扫描到 0 个正在忙碌的会话` —— 扫描时没有会话在跑任务，重启继续但不会恢复任何会话
- `扫描运行中会话失败，取消重启以保全任务` —— pi-web 接口不可达或返回异常，检查端口和 `systemctl --user status pi-web`；确认是服务卡死就加 `--force` 重跑（跳过会话快照直接重启，重启后不会自动接续）
- `超时 60s 未能探测到 pi-web 恢复就绪` —— 服务没起来，先手动 `systemctl --user status pi-web`
- `会话 ... 探活 15s 仍不可用` 或 `恢复下发最终失败` —— 会话重启后没响应，或下发重试 3 次仍失败；快照保留供排查

## License

MIT © DuanZ
