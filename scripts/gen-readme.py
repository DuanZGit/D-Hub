#!/usr/bin/env python3
"""生成 D-Hub 每个包的中英文 README：README.md = English（npm 默认展示），README.zh-CN.md = 中文。

单一真源：改这里再跑 `python3 scripts/gen-readme.py`。
包级元数据（description / version / pi.image）由 scripts/gen-packages.mjs 负责。
"""
from __future__ import annotations

import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = "https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers"
REPO = "https://github.com/DuanZGit/D-Hub"


def head(slug: str, zh: bool, tagline: str, sub: str) -> str:
    lang = '<p align="center"><a href="./README.zh-CN.md">中文</a> | <strong>English</strong></p>' if not zh else '<p align="center"><strong>中文</strong> | <a href="./README.md">English</a></p>'
    badges = "\n".join(
        [
            f'<a href="https://www.npmjs.com/package/@duanz/pi-{slug}"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-{slug}.svg?style=flat-square" alt="npm"></a>',
            f'<a href="{REPO}/blob/master/LICENSE"><img src="https://img.shields.io/npm/l/@duanz%2Fpi-{slug}.svg?style=flat-square" alt="license"></a>',
            f'<a href="{REPO}"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>',
            '<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">',
        ]
    )
    return f"""# {slug}

{lang}

<p align="center"><img src="{RAW}/{slug}.png" alt="{slug} cover" width="880"></p>

<p align="center"><strong>{tagline}</strong><br><sub>{sub}</sub></p>

<p align="center">
{badges}
</p>

<p align="center">
<code>pi install npm:@duanz/pi-{slug}</code>
</p>
"""


FOOT = """
## License

MIT © DuanZ
"""

PKGS: dict[str, dict] = {}

# ---------------------------------------------------------------- auto-name
PKGS["auto-name"] = {
    "zh": {
        "tagline": "会话聊到一定量，标题自己换成能看懂的那句",
        "sub": "两层命名 · 首条消息秒命名 · 每 3 条用户消息精修一次 · 手动改过的名字不再被覆盖",
        "body": """
## 它解决什么

新会话的标题要么是空的，要么是第一条消息硬截断的十几个字。侧栏里并排二十个会话，长得都一样，回头找的时候全靠运气。手动改名？改一次忘一次。

这个扩展让标题自己长出来，分两层：

1. **零成本起名**：agent 刚启动、会话还没有名字时，直接把第一条用户消息的前 24 个字设成标题。侧栏和完成通知立刻可辨识。首轮启动常常拿不到会话条目，所以一轮跑完时还会补一次，保证只聊一句的会话也有名字。
2. **模型精修**：每轮彻底跑完后检查一次，距上次命名新增 ≥ 3 条用户消息，就调 pi-web 的 `POST /api/sessions/:id/auto-name` 重新生成一次标题。

状态文件按会话记录用户消息数和上次命名时间，不会每轮都去调模型。

## 三条纪律

- **钉住**：你手动改过名字之后，这个会话永久停止自动命名。想恢复自动，删掉状态文件里对应的 sessionId 条目即可。
- **锚定**：新标题和旧标题高度相似（字符二元组重合度 ≥ 0.7）时保留旧标题，同一主题不会被反复换措辞。
- **单飞**：同一会话同时只跑一次命名，不同会话互不阻塞。

## 用法

装完无需配置，在 pi-web 里自动生效：`/reload` 或重启一次即可。

CLI 模式下没有 `PI_SESSION_ID`，扩展自己跳过，不会报错。

## 配置

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `AUTO_NAME_STEP` | `3` | 新增多少条用户消息触发一次精修（工具调用不计） |
| `AUTO_NAME_DEBOUNCE` | `300` | 两次命名的最小间隔（秒） |
| `AUTO_NAME_KEEP_SIM` | `0.7` | 新旧标题相似度达到该值就保留旧标题，设 `0` 关闭 |
| `AUTO_NAME_QUICK_MAX` | `24` | 首层截断的最大字数 |
| `AUTO_NAME_OFF` | 空 | 设为 `1` 临时关闭 |
| `PI_WEB_PORT` | 自动探测 | 先试 `30142`，再试 `30152` |

## 状态与日志

- `~/.pi/agent/auto-name-state.json`：按 sessionId 记录用户消息数、上次命名时间、上次写入的标题与钉住状态
- `~/.pi/agent/auto-name.log`：每次命名的时间、触发原因、结果

## 限制

- 需要 pi-web 的 auto-name 接口，纯 CLI 环境不生效。
- 精修会消耗当前模型的 token，所以有 3 条用户消息 + 300 秒双阈值挡着。
- 相似度判断只能拦住措辞微调；主题真的换了但用词接近时，可能多留一次旧标题。
""",
    },
    "en": {
            "tagline": "Session titles rename themselves once a conversation grows",
            "sub": "Two-tier naming · instant title from the first message · refine every 3 user messages · manual renames are never overwritten",
            "body": """
## Why

A new session title is either empty or the first message cut off mid-sentence. Twenty sessions in the sidebar look identical, and you rename them by hand exactly once.

This extension grows titles on its own, in two tiers:

1. **Free naming** — when the agent starts and the session has no title, take the first 24 characters of the first user message. The sidebar and completion notifications become readable immediately. The first `agent_start` often cannot see the session entries yet, so it also retries once when the turn settles, which covers sessions that end after a single message.
2. **Model refinement** — after each completed turn, if at least 3 new user messages appeared since the last naming, call pi-web's `POST /api/sessions/:id/auto-name` to regenerate.

The user-message count and last naming time are stored per session in the state file, so it does not call a model every turn.

## Three rules

- **Pin** — once you rename a session by hand, automatic naming stops for it permanently. To re-enable, delete that session's entry from the state file.
- **Anchor** — if the new title is highly similar to the current one (character-bigram overlap ≥ 0.7), the old title is kept, so the same topic is not reworded over and over.
- **Single flight** — one naming call per session at a time; different sessions never block each other.

## Usage

Nothing to configure. Works inside pi-web after `/reload` or a restart.

In CLI mode there is no `PI_SESSION_ID`, so the extension skips itself silently.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `AUTO_NAME_STEP` | `3` | New user messages required before a refinement (tool calls do not count) |
| `AUTO_NAME_DEBOUNCE` | `300` | Minimum seconds between renames |
| `AUTO_NAME_KEEP_SIM` | `0.7` | Keep the old title when similarity reaches this value; `0` disables |
| `AUTO_NAME_QUICK_MAX` | `24` | Max characters for the instant title |
| `AUTO_NAME_OFF` | empty | Set to `1` to disable |
| `PI_WEB_PORT` | auto | Tries `30142`, then `30152` |

## State and logs

- `~/.pi/agent/auto-name-state.json` — user-message count, last rename time, last written title, and pin state per session
- `~/.pi/agent/auto-name.log` — one line per rename with trigger and result

## Limits

- Requires pi-web's auto-name endpoint; no effect in pure CLI.
- Refinement costs tokens from the current model, hence the 3-user-message / 300-second gates.
- Similarity only catches rewording; if the topic truly changed but the wording stayed close, an old title may survive one extra round.
""",
    },
}

# ---------------------------------------------------------------- d-live
PKGS["d-live"] = {
    "zh": {
        "tagline": "把模型的思考和工具调用，实时改写成页面顶部的进度播报",
        "sub": "本地 SSE · 按句切段 · 多会话隔离 · 不占终端",
        "body": """
## 它解决什么

长任务里，屏幕上只有一个转圈的 spinner 和一串英文工具名。用户在等，却不知道这件事推进到哪了、下一步往哪走。

d-live 把 agent 事件（`thinking_delta`、`tool_execution_start`）按句切段，用**当前会话的模型**改写成最多 3 行日常话，推到 pi-web 页面顶部的浮层条里播。

## 数据流

```
pi agent 事件 → 按句切段 → ctx.modelRegistry.complete() 改写 → 本地 SSE(127.0.0.1:18999/live) → 前端浮层
```

- 切段：至少 200 字才允许按句号切，硬上限 500 字；队列上限 4 段，超了丢新段，保证实时性
- 改写：播报改写单次硬超时 25 秒，工具意图改写 12 秒；不写文件名、函数名、端口、路径
- 隔离：每条推送带 `sid`，前端只播当前会话的
- 工具行有思考句时先立刻显示最后一句，随后由模型改写成「在哪找什么、为了什么」，慢一点但更具体；两者都没有时该行不显示
- 每行带 1–2 个 emoji，由模型决定放哪、放几个，前端不补也不挪位置

## 用法

```
/d-live on        # 开启（/live 是兼容别名）
/d-live off       # 关闭
/d-live status    # 看当前状态
```

本地端点：`GET /live`（SSE）、`GET /health`、`GET /ping`。

## 前置条件

浮层是前端代码，需要 pi-web 侧注入：`cn-assets/d-live.js` 由 `patches.json` 以 inline 方式注进 `public/sw.js`，由 [pi-web-patch-keeper](https://github.com/DuanZGit/D-Hub/tree/master/extensions/pi-web-patch-keeper) 在 pi-web 升级后重放。

没有这层注入时，扩展的 SSE 服务照常工作，只是页面上看不到浮层。

## 限制

- 每段改写都消耗当前模型 token（实测每段约 2 秒），任务极多时可 `/d-live off`。
- 只面向 pi-web；纯 CLI 没有注入点。
""",
    },
    "en": {
        "tagline": "Turns the model's thinking and tool calls into a live progress strip in pi-web",
        "sub": "Local SSE · sentence-level batching · per-session isolation",
        "body": """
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
""",
    },
}

# ---------------------------------------------------------------- d-split
PKGS["d-split"] = {
    "zh": {
        "tagline": "聊偏了，按一条消息把会话切成两个独立会话",
        "sub": "原会话默认不动（除非改名）· 不给切点先给时间轴",
        "body": """
## 它解决什么

一个会话聊了很久，中途开了个新话题。继续聊下去两边互相污染上下文；从头开新会话，之前那段又带不走。

d-split 按切点把会话拆成两个独立的 `.jsonl`：切点及之前是 A 段，切点之后是 B 段。**原会话文件保持原样**（传 `nameOriginal` 时只在末尾追加一条改名记录），两个新会话各自可以继续。

## 为什么自己写文件

会话是一棵树。`fork_branch` 只能切出「根 → 某条路径」，切不出「切点之后」那一段。所以这里按 `parentId` 链自己拼两段：

- A 段 = 根 .. 切点，开头挂一条注入的 `custom_message` 标记
- B 段 = 切点之后 .. leaf，开头挂一条注入的 `custom_message` 标记（说明「本段由拆分而来，已完成的部分不要重做」）

## 用法

模型调用 `d_split` 工具：

| 参数 | 说明 |
| --- | --- |
| 不传 `cutAt` | 只返回时间轴（序号 / entryId / 角色 / 摘要），用来挑切点 |
| `cutAt` | entryId，或第 N 条用户消息（1 起） |
| `nameA` / `nameB` | 两侧会话标题 |
| `noteB` | 插到 B 开头的说明，省略则自动生成 |
| `wake` | `both`（默认）/ `b` / `none`，拆完要不要自动起跑 |
| `nameOriginal` | 原会话的新标题，以 `session_info` 条目追加到原文件末尾 |
| `moveTo` | 把 B 会话归到另一个工作目录的绝对路径（改写文件位置与 header `cwd`） |

典型流程：先不带 `cutAt` 跑一次，拿到时间轴后挑 2–3 个候选切点给用户确认，再真拆。`/d-split` 命令列出当前分支时间轴和 `moveTo` 可选的工作目录。

## 配置

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `D_SPLIT_OFF` | 空 | 设为 `1` 关闭 |
| `PI_WEB_PORT` | 自动探测 | `30142` → `30152` |
| `SPLIT_TIMELINE_MAX` | `200` | 时间轴最多返回多少条 |

日志：`~/.pi/agent/d-split.log`

## 限制

- 只处理当前分支，不复制其他分支。
- 拆分后 A/B 是两个新文件，原会话仍在列表里（不删）。
- 需要已落盘的会话文件；CLI 或未持久化的会话不支持拆分。
""",
    },
    "en": {
        "tagline": "Split a drifted conversation into two independent sessions at a cut point",
        "sub": "The original session stays intact unless you rename it",
        "body": """
## Why

A session runs long and drifts to a new topic. Continuing mixes both contexts; starting fresh loses the earlier thread.

d-split cuts a session into two independent `.jsonl` files at a cut point: everything up to the cut becomes session A, everything after becomes session B. **The original file is untouched** unless `nameOriginal` is passed, and both new sessions can continue.

## Why it writes files itself

A session is a tree. `fork_branch` can only produce "root → some path"; it cannot extract "everything after a cut point". So this extension rebuilds both halves along the `parentId` chain:

- A = root .. cut point, with a leading injected `custom_message` marker
- B = after cut point .. leaf, with a leading injected `custom_message` marker ("this segment was split off — do not redo completed work")

## Usage

The model calls the `d_split` tool:

| Parameter | Meaning |
| --- | --- |
| no `cutAt` | Return only the timeline (index / entryId / role / summary) so a cut point can be chosen |
| `cutAt` | entryId, or the Nth user message (1-based) |
| `nameA` / `nameB` | Titles for both sessions |
| `noteB` | Note prepended to B; auto-generated when omitted |
| `wake` | `both` (default) / `b` / `none` — whether to start them right away |
| `nameOriginal` | New title for the original session, appended to its file as a `session_info` entry |
| `moveTo` | Absolute path to move session B into another workspace (rewrites the file location and header `cwd`) |

Typical flow: run once without `cutAt`, offer 2–3 candidate cut points, then split. The `/d-split` command lists the current branch timeline and existing workspace directories for `moveTo`.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `D_SPLIT_OFF` | empty | Set to `1` to disable |
| `PI_WEB_PORT` | auto | `30142` → `30152` |
| `SPLIT_TIMELINE_MAX` | `200` | Max timeline entries returned |

Log: `~/.pi/agent/d-split.log`

## Limits

- Works on the current branch only; other branches are not copied.
- After splitting, the original session is still listed (not deleted).
- Requires a persisted session file; CLI or unsaved sessions cannot be split.
""",
    },
}

# ---------------------------------------------------------------- d-usage
PKGS["d-usage"] = {
    "zh": {
        "tagline": "为 pi-web 顶部工具栏提供全量用量胶囊与主题自适应弹窗",
        "sub": "Magpie 付费订阅余量 · Pi 会话/7日总览 · Magpie 渠道 · 零外部定时任务 · 自愈注入 · 无损卸载",
        "body": """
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
""",
    },
    "en": {
        "tagline": "All-in-one usage pill & theme-adaptive popover for the pi-web top bar",
        "sub": "Magpie paid subscription quotas · Pi sessions & 7-day summary · Magpie channels · Built-in Node collector · Self-healing · Clean eject",
        "body": """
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
""",
    },
}

# ---------------------------------------------------------------- goal-guard
PKGS["goal-guard"] = {
    "zh": {
        "tagline": "把本次要达成的事钉进系统提示，长会话不跑偏",
        "sub": "一行目标 · 两条守则 · 只占几十个 token",
        "body": """
## 它解决什么

长会话最大的问题是目标自己蒸发。用户因为一个小问题提了个修改，助手埋头做完，原始目标就没了，全程没人提醒。

写进 `AGENTS.md` 也不够：那段文字在长上下文里会被稀释，而且它说的是「记得回顾目标」这种抽象要求。

goal-guard 把**这一次要达成什么**钉进每一轮的系统提示。目标只有一行，加上两条守则，总共几十个 token，换来的是每轮都被看见。

## 用法

```
/goal 把登录流程改成邮箱验证码       # 设置（后面的话就是目标）
/goal                                # 查看当前目标
/goal clear                          # 清除（也接受「清除」）
```

自动化场景可以用环境变量给初始值：

```bash
GOAL="把 d-reach 的额度计数改成按天" pi
```

## 原理

```ts
pi.on("before_agent_start", (event) => {
  if (!goal) return;
  return { systemPrompt: goalGuardBuildPrompt(event.systemPrompt, goal) };
});
```

系统提示末尾会追加 `## 本会话目标`、目标行和两条守则：

1. 新请求若偏离目标，先用一句话确认再动手（「这偏离了 X：插队做，还是先记成待办？」），不要默默换题
2. 每完成一段工作，回头看一眼目标，说清「离目标还差什么」

## 限制

- 目标保存在扩展的进程内变量里，pi 重启后需要重新 `/goal`。`GOAL` 只在启动时提供初始值。
- 它只负责「让目标每轮可见」，不负责判定目标是否完成。
""",
    },
    "en": {
        "tagline": "Pins the goal of this session into every system prompt",
        "sub": "One line of goal · two rules · a few dozen tokens",
        "body": """
## Why

The main failure of a long session is that the goal evaporates. The user asks for a small fix, the assistant dives in, and the original objective is silently gone with nobody noticing.

Putting it in `AGENTS.md` is not enough: that text gets diluted in a long context, and it only says "remember to revisit the goal" — an abstraction.

goal-guard pins **what this session must achieve** into the system prompt of every turn. One line of goal plus two rules, a few dozen tokens, seen every turn.

## Usage

```
/goal Migrate the login flow to email codes   # set (rest of the line is the goal)
/goal                                        # show current goal
/goal clear                                  # clear (or 清除)
```

For automation, seed it from the environment:

```bash
GOAL="Make d-reach quota counting daily" pi
```

## How

```ts
pi.on("before_agent_start", (event) => {
  if (!goal) return;
  return { systemPrompt: goalGuardBuildPrompt(event.systemPrompt, goal) };
});
```

The prompt is appended with `## 本会话目标`, the goal line, and two rules:

1. If a new request drifts from the goal, confirm in one sentence before acting ("this diverges from X: do it now, or record it as a todo?"), do not silently switch topics
2. After each chunk of work, look back at the goal and state what is still missing

## Limits

- The goal lives in a process variable; after a pi restart you must set it again. `GOAL` only seeds the initial goal at startup.
- It makes the goal visible every turn; it does not judge whether the goal is met.
""",
    },
}

# ---------------------------------------------------------------- pi-cmd-guard
PKGS["pi-cmd-guard"] = {
    "zh": {
        "tagline": "会打印明文密钥的命令，根本发不出去",
        "sub": "tool_call 阶段拦截 · 命令不执行 · 给替代写法",
        "body": """
## 它解决什么

2026-11-05 的事故：一次 `sudo systemctl cat caddy` 把 unit 里的 `Environment=ALI_ACCESS_KEY_SECRET=...` 整行打进了上下文。命令成功执行，密钥随后进了对话记录。

事后遮蔽没有意义——值已经发出去了。所以要拦在**执行之前**。

## 拦截清单

| 规则 | 为什么危险 | 替代写法 |
| --- | --- | --- |
| `systemctl restart/stop/kill pi-web` | 掐断其他正在跑的会话，in-flight 轮次全丢 | `d_restart` 工具或 `d-restart` 命令 |
| `systemctl cat` | unit 里的 `Environment=` 整行带明文 | `systemctl show <unit> -p EnvironmentFiles,ExecStart,WorkingDirectory,User` |
| `systemctl show ... Environment` | 直接 dump 变量值 | `systemctl show <unit> -p EnvironmentFiles` |
| 裸 `env` / `printenv` | dump 当前进程全部环境变量 | `printenv` 接 `cut -d= -f1`（只看变量名） |
| `printenv <敏感变量名>` | 打印该变量明文 | `safe_inspect action=env`（只列变量名） |
| `cat <密钥文件>` | 文件内容就是明文密钥 | `safe_inspect action=secret`（存在/长度/sha8） |
| 读 `/proc/*/environ` | 进程环境块原始字节 | `tr '\\0' '\\n' < /proc/PID/environ` 接 `cut -d= -f1`（只看变量名） |
| `grep` 全环境 | 命中行把值一起打出来 | 先用 `cut -d= -f1` 只取变量名，再筛 |

## 用法

装完即生效，无需配置。

- 关闭：`PI_CMD_GUARD=off`
- 用户自己敲的命令（`!` 开头）不经过这里，仍然可以执行

## 实现

在 `tool_call` 钩子里匹配 bash 命令，返回 `{ block: true, reason }`，命令根本不会执行。规则在 `native/pi-rust-core/src/pi_cmd_guard.rs`，每条是一条正则 + 一句原因 + 一个替代写法。

## 限制

- 只覆盖 `bash` 工具；其他执行路径（用户 `!` 命令、外部脚本）不在范围内。
- 规则是正则，刻意的变形写法可能绕过——这是防误触，不是防攻击。
""",
    },
    "en": {
        "tagline": "Commands that would print plaintext secrets never run",
        "sub": "Blocked at tool_call · with an alternative that works",
        "body": """
## Why

The incident (2026-11-05): one `sudo systemctl cat caddy` printed the unit's `Environment=ALI_ACCESS_KEY_SECRET=...` line straight into context. The command succeeded, and the secret went into the transcript.

Masking afterwards is pointless — the value already left. This blocks **before execution**.

## Rules

| Rule | Why it is dangerous | Instead |
| --- | --- | --- |
| `systemctl restart/stop/kill pi-web` | Kills other running sessions and in-flight turns | `d_restart` tool or `d-restart` |
| `systemctl cat` | Prints `Environment=` with plaintext values | `systemctl show <unit> -p EnvironmentFiles,ExecStart,WorkingDirectory,User` |
| `systemctl show ... Environment` | Dumps variable values | `systemctl show <unit> -p EnvironmentFiles` |
| bare `env` / `printenv` | Dumps the whole process environment | `printenv` piped to `cut -d= -f1` (names only) |
| `printenv <secret-like var>` | Prints that value | `safe_inspect action=env` (lists variable names only) |
| `cat <secret file>` | The file *is* the secret | `safe_inspect action=secret` (existence, length, sha8) |
| Reading `/proc/*/environ` | Raw process environment bytes | `tr '\\0' '\\n' < /proc/PID/environ` piped to `cut -d= -f1` (names only) |
| `grep` over the environment | Matching lines carry the values | `cut -d= -f1` first, then filter variable names |

## Usage

Enabled on install, nothing to configure.

- Disable: `PI_CMD_GUARD=off`
- Commands the user types (`!` prefix) bypass this hook and still work

## How

A `tool_call` hook matches bash commands and returns `{ block: true, reason }`, so the command never runs. Rules live in `native/pi-rust-core/src/pi_cmd_guard.rs`: one regex, one reason, and one alternative per entry.

## Limits

- Covers the `bash` tool only; user `!` commands and external scripts are out of scope.
- Patterns are regexes; deliberate obfuscation can slip through. This is anti-accident, not anti-attacker.
""",
    },
}

# ---------------------------------------------------------------- patch-keeper
PKGS["pi-web-patch-keeper"] = {
    "zh": {
        "tagline": "pi-web 升级会整包覆盖，本地补丁在下次加载时自动重放",
        "sub": "加载即检查 · 幂等 · 被冲掉才写回",
        "body": """
## 它解决什么

pi-web 的本地改动（完成通知显示项目名与会话名、界面文案等）只能改在编译产物里：`.next/server/chunks`、`.next/static`、`public/sw.js`。`npm update` 或重新安装会把这些文件整包覆盖，补丁全丢，而且没人提醒。

## 它做什么

只做一件事：扩展加载时跑一次 `apply.py`，两次运行至少间隔 `PI_WEB_PATCH_INTERVAL_H` 小时。

- 所有改动登记在 `~/.pi/agent/.cn-patches/patches.json`
- `apply.py` 负责重放，**幂等**：已应用的跳过，只有被升级冲掉的才写回
- 有重放发生时，在下一次 `agent_start` 提醒你重启 pi-web

## 用法

1. 建立补丁目录：

```
~/.pi/agent/.cn-patches/
├── patches.json     # 补丁登记表
└── apply.py         # 重放脚本
```

2. 装扩展，重启 pi-web。

扩展本身不判断补丁怎么写，只决定**什么时候跑**。

## 配置

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PI_WEB_PATCH_OFF` | 空 | 设为 `1` 关闭 |
| `PI_WEB_PATCH_INTERVAL_H` | `6` | 两次检查的最小间隔（小时） |

## 状态与日志

- `~/.pi/agent/.cn-patches/keeper-state.json`：上次检查时间
- `~/.pi/agent/.cn-patches/keeper.log`：每次运行、重放了哪些补丁

## 限制

- 需要你自己准备 `patches.json` 与 `apply.py`；这是通用外壳，不含具体补丁内容。
- 有重放后仍需重启 pi-web 才生效（扩展只提醒，不重启）。
""",
    },
    "en": {
        "tagline": "Local pi-web patches survive upgrades by replaying themselves on load",
        "sub": "Checked on load · idempotent · rewrites only what the upgrade wiped",
        "body": """
## Why

Local pi-web changes (project and session names in completion notifications, UI copy) can only live in build artifacts: `.next/server/chunks`, `.next/static`, `public/sw.js`. An `npm update` or reinstall replaces those files wholesale, the patches vanish, and nothing warns you.

## What it does

One thing: run `apply.py` when the extension loads, at most once per `PI_WEB_PATCH_INTERVAL_H` hours.

- All changes are registered in `~/.pi/agent/.cn-patches/patches.json`
- `apply.py` replays them and is **idempotent**: applied patches are skipped; only ones wiped by an upgrade are written back
- When a replay happens, the next `agent_start` reminds you to restart pi-web

## Usage

1. Create the patch directory:

```
~/.pi/agent/.cn-patches/
├── patches.json     # patch registry
└── apply.py         # replay script
```

2. Install the extension and restart pi-web.

The extension does not know how patches are written — only when to run them.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PI_WEB_PATCH_OFF` | empty | Set to `1` to disable |
| `PI_WEB_PATCH_INTERVAL_H` | `6` | Minimum hours between checks |

## State and logs

- `~/.pi/agent/.cn-patches/keeper-state.json` — last check time
- `~/.pi/agent/.cn-patches/keeper.log` — each run and what it replayed

## Limits

- You supply `patches.json` and `apply.py`; this is the shell, not the patches.
- A replay still needs a pi-web restart to take effect (the extension only reminds).
""",
    },
}

# ---------------------------------------------------------------- skill-search
PKGS["skill-search"] = {
    "zh": {
        "tagline": "技能目录不必常驻系统提示，留一个查询入口就够",
        "sub": "按需检索 · 只返回路径 · 不自动注入",
        "body": """
## 它解决什么

pi 的技能目录常驻系统提示。本机 82 个技能全部摊开约 21,164 字符（≈6,500 tokens），**每一轮都在烧**，不管这次用不用得上。

两个现成解法都不合适：

1. 把低频技能设成 `disable-model-invocation` —— 省了 token，但模型**完全看不见**它们，除非用户记得打 `/skill:名字`
2. 把技能索引全量注入每轮上下文 —— 省下的 token 原样花回去

本扩展补的是这条缝：技能目录不必常驻，**只要查询入口常驻**。一个工具 schema 约 120 tokens/轮。

## 用法

模型调用 `skill_search`：

| 参数 | 说明 |
| --- | --- |
| `query` | 任务描述或关键词；省略则列出全部技能名 |
| `limit` | 返回条数，默认 8，限制在 1–30（省略 `query` 时忽略） |

命中的结果包含 `name` / `description` / SKILL.md 绝对路径；省略 `query` 时按来源分组列出全部技能名；一条都没命中时退回列出全部技能及路径。模型拿到路径后用 `read` 读正文再决定，所以路径是必返回字段。

## 三条设计约束

1. **只给路径，不给正文**。论文 SkillRouter 在 80K 候选上实测：只暴露 name + description 会让路由准确率掉 37–44 个百分点，必须 body-aware。
2. **不自动注入**。在 `before_agent_start` 塞提示等于把省下的 token 花回去；工具躺在工具列表里就够。
3. **不碰 frontmatter**。扩展只占 extensions 目录，`uipro update` / `npx impeccable update` 不会覆盖它。

## 配置

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PI_AGENT_DIR` | `~/.pi/agent` | agent 目录；提供用户级与包内技能根目录 |

描述截断长度固定为 200 字符（`index.ts` 里的 `DESC_MAX`）。

## 与 ask-me 技能的关系

`ask-me` 是给人的入口（显式 `/skill:ask-me`），`skill_search` 是给模型的入口。装了本扩展后，`ask-me` 的扫描脚本可以退居备用（Minis / DSH 等没有本扩展的环境仍用它）。
""",
    },
    "en": {
        "tagline": "Skill catalogs do not need to sit in the system prompt — one lookup tool is enough",
        "sub": "On-demand retrieval · paths only · no auto-injection",
        "body": """
## Why

pi keeps the skill catalog in the system prompt. On this machine 82 skills take about 21,164 characters (≈6,500 tokens) **every turn**, whether or not any of them is used.

Both off-the-shelf answers fall short:

1. Marking low-frequency skills `disable-model-invocation` saves tokens but makes them **invisible** to the model unless the user remembers `/skill:name`
2. Injecting the full index each turn spends the savings right back

This extension fills the gap: the catalog does not need to be resident, only the **lookup entry** does. One tool schema is about 120 tokens per turn.

## Usage

The model calls `skill_search`:

| Parameter | Meaning |
| --- | --- |
| `query` | Task description or keywords; omit to list every skill name |
| `limit` | Results to return, default 8, clamped to 1–30 (ignored when `query` is omitted) |

Matched results include `name`, `description`, and the absolute SKILL.md path. With `query` omitted, it returns every skill name grouped by source; if nothing matches, it falls back to listing all skills with paths. The model reads the body with `read` before deciding, so `path` is mandatory.

## Three design constraints

1. **Paths, not bodies.** SkillRouter measured on 80K candidates: exposing only name + description drops routing accuracy by 37–44 points. Retrieval must be body-aware.
2. **No auto-injection.** Stuffing a hint into `before_agent_start` spends the savings again; a tool in the list is enough.
3. **No frontmatter edits.** The extension lives in the extensions directory, so `uipro update` / `npx impeccable update` never clobber it.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PI_AGENT_DIR` | `~/.pi/agent` | Agent dir; supplies user and package skill roots |

Description truncation is fixed at 200 characters (`DESC_MAX` in `index.ts`).

## Relation to ask-me

`ask-me` is the human entry point (`/skill:ask-me`); `skill_search` is the model's. With this extension installed, the `ask-me` scan script becomes a fallback for environments without it (Minis, DSH).
""",
    },
}

# ---------------------------------------------------------------- skill-trigger
PKGS["skill-trigger"] = {
    "zh": {
        "tagline": "该走统一路由的时候，别让模型绕过去",
        "sub": "触发词软注入 · 内置工具硬门禁 · 逃生舱保留",
        "body": """
## 它解决什么

pi 的技能是渐进披露：系统提示里只有 name + description，正文要模型自己决定去 `read`。官方文档原话是 "models don't always do this; use prompting or /skill:name to force it"。

2026-09-25 实测漏过一次：用户说「你去全网看一下」，助手直接调了内置 `web_search` / `fetch_content`，没走 d-reach。后果是额度记账失真、免费通道一个没用、只跑了一轮没有追证轮。

## 两层防线

**层 1 — 软注入**：`before_agent_start` 里检测触发词，命中就往本轮注入一条不显示的提醒（「这个任务该走 d-reach，先读 SKILL.md」）。技能已在系统提示里加载则跳过；每个技能每会话最多提醒 5 次。

**层 2 — 硬门禁**：`tool_call` 里拦住内置 `web_search` / `fetch_content`。本会话还没出现带对应 SKILL.md 路径的工具调用就不放行，并给出该读哪个文件。`session_start` 时清除已读状态。

## 层 2 刻意做窄

1. **只拦这两个内置工具，不碰 bash**。日常 `curl` 全走 bash，拦它需要域名白名单那种易错设计。
2. **本地资源豁免只针对 `fetch_content`**：输入里没有 `http(s)://` 就放行（`file://`、本地图片/视频）；`web_search` 始终受门禁。
3. **逃生舱**：任一输入字段带 `#d-reach:allow` 即放行（需先向用户说明理由）；或把 `PI_SKILL_TRIGGER_GATE` 设为 `off` / `1` / `true` / `no` / `disabled` 整层关掉。

## 扩展新技能

往 `RULES` 加一条用于软注入。硬门禁在任一规则的 SKILL.md 被读过之前拦住 `web_search` / `fetch_content`，拦截文案里引用 `RULES[0]`：

```ts
{
  name: "d-reach",
  path: "/home/you/.pi/agent/skills/d-reach/SKILL.md",
  patterns: /搜一下|全网|search|看看有没有/i,
  hint: "这次要联网查东西，先读 d-reach 的 SKILL.md 再做。",
}
```

## 限制

- 规则是正则，措辞变化可能漏命中——它是兜底，不是保险。
- 硬门禁只对内置工具生效；模型如果改用 bash 里的 `curl`，本扩展不会拦（这是有意的）。
""",
    },
    "en": {
        "tagline": "When a task should route through one skill, do not let the model bypass it",
        "sub": "Soft trigger injection · hard gate on built-in tools · escape hatch kept",
        "body": """
## Why

pi skills are progressively disclosed: the system prompt carries only name + description, and the model decides whether to `read` the body. The docs say it plainly: "models don't always do this; use prompting or /skill:name to force it".

A real miss: the user said "go look this up across the web", and the assistant called the built-in `web_search` / `fetch_content` instead of the unified search router. Quota accounting drifted, no free channels were used, and there was no follow-up verification round.

## Two layers

**Layer 1 — soft injection**: `before_agent_start` matches trigger phrases and injects an invisible reminder for this turn ("this task should go through d-reach; read its SKILL.md first"). It skips skills already loaded in the system prompt and caps reminders at 5 per skill per session.

**Layer 2 — hard gate**: `tool_call` blocks the built-in `web_search` / `fetch_content` until a tool call carrying the matching SKILL.md path has started in this session, and names the file to read. Read state resets on `session_start`.

## Layer 2 is deliberately narrow

1. **Only those two built-in tools; bash untouched.** Daily `curl` runs through bash, and gating it would need an error-prone domain allowlist.
2. **Local resources pass for `fetch_content`**: input without `http(s)://` is allowed (`file://`, local images and videos); `web_search` is always gated.
3. **Escape hatch**: any input field containing `#d-reach:allow` passes (explain to the user first); or `PI_SKILL_TRIGGER_GATE` set to `off` / `1` / `true` / `no` / `disabled` disables the layer.

## Adding a skill

Add one entry to `RULES` for soft injection. The hard gate blocks `web_search` / `fetch_content` until any rule's SKILL.md has been read and cites `RULES[0]` in its message:

```ts
{
  name: "d-reach",
  path: "/home/you/.pi/agent/skills/d-reach/SKILL.md",
  patterns: /search|look up|find out/i,
  hint: "This task needs the web: read d-reach's SKILL.md first.",
}
```

## Limits

- Patterns are regexes; rewording can miss. It is a safety net, not a guarantee.
- The hard gate covers built-in tools only. If the model uses `curl` in bash, this extension stays out of the way (intentionally).
""",
    },
}

# ---------------------------------------------------------------- sol-pi-stats
PKGS["sol-pi-stats"] = {
    "zh": {
        "tagline": "observation-pack 省下的上下文，常驻显示在状态栏",
        "sub": "事件驱动 · 不设定时器 · 异常静默",
        "body": """
## 它解决什么

sol-pi 的 observation-pack 会把大块工具输出折成占位符，省下大量上下文。但它自己只在「省到东西」时闪 4 秒，之后把状态清掉——省下的量到底累计了多少，事后完全看不到。

这个扩展把 ledger 汇总成一条常驻状态：

```
· ⚡SoL 省 36M tok（22 包）
```

想看明细就用 `/sol`：包数、累计避免量、按输入价与缓存价分别估算的金额、Top 5 包。

## 数据源

```
<sessionDir>/sol-pi/<sessionId>/observation-pack/ledger.jsonl
```

`event=placeholder` 的行里 `removedTokens` 是该次请求少发的 token（同一个包每次请求各记一条）。

## 实现要点

- **事件驱动，不设定时器**：跟着会话事件刷新，避免空转
- **只在同步阶段读缓存**：不 `await`，防止会话重载后 `ctx` 失效
- **（size, mtime）缓存**：ledger 没变就不重新读取
- **异常静默**：统计失败不影响会话

## 用法

装完即生效。状态栏常驻；`/sol` 看明细。

## 限制

- 需要 sol-pi / observation-pack 真的在产生 `ledger.jsonl`，否则状态栏不会出现数字。
- 金额是区间估算（按输入价与缓存价推算），不是账单。
""",
    },
    "en": {
        "tagline": "Context saved by observation-pack, always visible in the status bar",
        "sub": "Event-driven · no timers · silent on failure",
        "body": """
## Why

sol-pi's observation-pack folds large tool outputs into placeholders and saves a lot of context. But it only flashes for 4 seconds when it saves something, then clears the status — the cumulative amount is invisible afterwards.

This extension aggregates the ledger into one always-on status line:

```
· ⚡SoL 省 36M tok（22 包）
```

`/sol` shows details: pack count, cumulative tokens avoided, cost estimates at input and cache prices, and the top 5 packs.

## Data source

```
<sessionDir>/sol-pi/<sessionId>/observation-pack/ledger.jsonl
```

In rows with `event=placeholder`, `removedTokens` is what that request avoided sending (one row per pack per request).

## Implementation notes

- **Event-driven, no timers** — refreshes on session events, never idles
- **Reads cache only in sync phases** — no `await`, so a reloaded session cannot leave a stale `ctx`
- **(size, mtime) cache** — an unchanged ledger is not re-read
- **Silent on failure** — stats never break a session

## Usage

Enabled on install. Status line is permanent; `/sol` for details.

## Limits

- Requires sol-pi / observation-pack to actually write `ledger.jsonl`; otherwise no numbers appear.
- Cost figures are estimates from input and cache prices, not a bill.
""",
    },
}

# ---------------------------------------------------------------- d-restart
PKGS["d-restart"] = {
    "zh": {
        "tagline": "重启前先记下谁在干活，重启完再把它们叫醒",
        "sub": "忙碌会话快照 · 就绪后自动接力 · 补回被打断的工具调用",
        "body": """
## 它解决什么

直接 `systemctl restart pi-web` 会掐断所有正在跑的会话——对话断在半路，工具调用悬空，回来还得自己解释「刚才做到哪了」。

d-restart 把这件事变成一次无损交接：**重启前快照，重启后接力。**

## 它做了什么

1. 调 pi-web 本地 API 列出所有正在跑任务的会话（`/api/agent/running`）；同时读 `subagentsActiveSessionIds`，把挂着活跃子代理的父会话兜底纳入（这类会话的 `isPromptRunning` 可能读不到）
2. 把会话清单写进快照文件
3. 等几秒，让触发重启的那个回复先落到磁盘
4. 重启服务
5. 轮询端口直到服务真的起来
6. 给每个会话发一条「继续」指令，让它自己往下跑；如果带了重启原因，原因会写进这条通知。子代理不单独续跑——它的驱动者是父会话里那个已被打断的 Agent 工具调用
7. 补回被打断的 `toolCall`（补一条 `isError` 的 `toolResult`），父会话和刚中断的子代理会话文件都会修，避免重放时模型报 400

守护进程用 `systemd-run --user` 派发到独立 unit，否则重启 pi-web 会把它自己一起掐死。

## 用法

三种触发方式，效果一样：

| 方式 | 用法 |
| --- | --- |
| Agent 工具 | 模型自己调 `d_restart`（改完插件让它重启时，传 `reason` 让恢复的会话知道原因） |
| 斜杠命令 | `/d-restart [原因]`（简写 `/restart`） |
| 命令行 | `node <包目录>/scripts/d-restart.mjs`，或 PATH 上的 `d-restart` 包装脚本 |

命令行参数：

```bash
node <包目录>/scripts/d-restart.mjs --delay 3 --caller <sessionId> --reason "更新插件"
node <包目录>/scripts/d-restart.mjs --dry-run        # 只看当前有几个忙碌会话，不重启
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
- `扫描运行中会话失败，取消重启以保全任务` —— pi-web 接口不可达或返回异常，检查端口和 `systemctl --user status pi-web`
- `超时 60s 未能探测到 pi-web 恢复就绪` —— 服务没起来，先手动 `systemctl --user status pi-web`
- `会话 ... 探活 15s 仍不可用` 或 `恢复下发最终失败` —— 会话重启后没响应，或下发重试 3 次仍失败；快照保留供排查
""",
    },
    "en": {
        "tagline": "Note who is working, restart, then wake every session back up",
        "sub": "Busy-session snapshot · automatic handoff after readiness · interrupted tool calls repaired",
        "body": """
## Why

A plain `systemctl restart pi-web` kills every running session — the conversation stops mid-turn, tool calls dangle, and afterwards the model has to guess where it was.

d-restart turns that into a lossless handoff: **snapshot before, resume after**.

## What it does

1. Lists sessions currently running a task through pi-web's local API (`/api/agent/running`); also reads `subagentsActiveSessionIds` to force-include parent sessions with live subagents, whose `isPromptRunning` may be unreadable
2. Writes the list into a snapshot file
3. Waits a few seconds so the reply that triggered the restart lands on disk
4. Restarts the service
5. Polls the port until it is actually up
6. Sends each session a "continue" instruction so it keeps going, including the restart reason when one was supplied. Subagents are not resumed on their own — their driver is the now-interrupted Agent tool call in the parent session
7. Repairs interrupted `toolCall`s (adds an `isError` `toolResult`), for both parent sessions and the subagent session files killed by the restart, so replay does not 400

The supervisor is dispatched with `systemd-run --user` into its own unit; otherwise restarting pi-web would kill it too.

## Usage

Three triggers, same effect:

| Way | How |
| --- | --- |
| Agent tool | The model calls `d_restart` (pass `reason` so resumed sessions learn why) |
| Slash command | `/d-restart [reason]` (alias `/restart`) |
| CLI | `node <package>/scripts/d-restart.mjs`, or a `d-restart` wrapper on PATH |

CLI flags:

```bash
node <package>/scripts/d-restart.mjs --delay 3 --caller <sessionId> --reason "plugin update"
node <package>/scripts/d-restart.mjs --dry-run        # list busy sessions without restarting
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
- `扫描运行中会话失败，取消重启以保全任务` — pi-web's API is unreachable or returned an error; check the port and `systemctl --user status pi-web`
- `超时 60s 未能探测到 pi-web 恢复就绪` — service did not come up; check `systemctl --user status pi-web`
- `会话 ... 探活 15s 仍不可用` or `恢复下发最终失败` — the session did not respond after restart or delivery failed after 3 retries; the snapshot is kept for inspection
""",
    },
}

# ---------------------------------------------------------------- webshare
PKGS["webshare"] = {
    "zh": {
        "tagline": "把当前会话或任意文件，变成公网临时链接",
        "sub": "自建域名 · 不限大小 · 会话转可读 HTML",
        "body": """
## 它解决什么

内置的 `/share` 走 GitHub gist / Radius，本机没装 `gh` CLI 就用不了；分享大文件也不稳。

webshare 走自建的 `share.duanz.xin`：不限文件大小，会话 JSONL 会转成一份可读的深色 HTML（工具调用可以展开），图片 / PDF / 压缩包原样分享。

## 用法

```
/webshare                 # 分享当前会话（JSONL → 可读 HTML，工具调用可展开）
/webshare <文件路径>      # 原样分享任意文件（图片/PDF/压缩包等）
/webshare --list          # 列出所有还没删的分享
/webshare --rm <token>    # 删掉某个分享（token 或完整链接都行）
```

`/pshare` 是它的别名。

## 依赖

- 本机已装好 `~/.pi/agent/bin/share` 脚本
- `share.duanz.xin` 的公网入口已配置

## 限制

- 分享链接谁拿到都能看，删掉才失效（`--rm`）
- 分享内容不经过 npm / GitHub，全部落在自建服务上
""",
    },
    "en": {
        "tagline": "Turn the current session or any file into a public temporary link",
        "sub": "Self-hosted domain · no size limit · session rendered as readable HTML",
        "body": """
## Why

The built-in `/share` goes through a GitHub gist / Radius and is unusable without `gh` CLI, and it struggles with large files.

webshare uses a self-hosted `share.duanz.xin`: no file-size limit, and a session JSONL is rendered as readable dark HTML (tool calls can be expanded). Images, PDFs and archives are shared as-is.

## Usage

```
/webshare                 # share the current session (JSONL → readable HTML, collapsible tool calls)
/webshare <path>          # share any file as-is (images, PDFs, archives)
/webshare --list          # list live shares
/webshare --rm <token>    # remove a share (token or full URL)
```

`/pshare` is an alias.

## Requirements

- `~/.pi/agent/bin/share` installed locally
- The public entry for `share.duanz.xin` configured

## Limits

- Anyone holding the link can read the share; it stays alive until removed (`--rm`)
- Nothing goes through npm / GitHub — everything lands on the self-hosted service
""",
    },
}

META = {
    "auto-name": "extensions/auto-name",
    "d-live": "extensions/d-live",
    "webshare": "extensions/webshare",
    "d-split": "extensions/d-split",
    "d-usage": "extensions/d-usage",
    "goal-guard": "extensions/goal-guard",
    "pi-cmd-guard": "extensions/pi-cmd-guard",
    "pi-web-patch-keeper": "extensions/pi-web-patch-keeper",
    "skill-search": "extensions/skill-search",
    "skill-trigger": "extensions/skill-trigger",
    "sol-pi-stats": "extensions/sol-pi-stats",
    "d-restart": "plugins/d-restart",
}

if __name__ == "__main__":
    for slug, spec in PKGS.items():
        for lang in ("zh", "en"):
            d = spec[lang]
            text = head(slug, lang == "zh", d["tagline"], d["sub"]) + d["body"] + FOOT
            name = "README.zh-CN.md" if lang == "zh" else "README.md"
            path = os.path.join(ROOT, META[slug], name)
            with open(path, "w", encoding="utf-8") as f:
                f.write(text.lstrip("\n"))
            print(path)
