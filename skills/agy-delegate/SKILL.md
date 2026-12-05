---
name: agy-delegate
description: >-
  把活交给本机 Antigravity CLI（agy）跑：Gemini 4 Neon/Carbon/Hydrogen、Orchestrator、
  Claude Opus 5.5 / Sonnet 5.5，走 Google AI Pro 会员额度而不是 pi 的模型额度。
  Use when 用户说「用 agy / 用 Antigravity / 用 Gemini 会员额度 / 让 Gemini 4 干这个」，
  或想省 pi 当前模型的额度、要 Claude 模型但不想花 Anthropic 额度、
  要一个能自己读写文件跑命令的长任务子代理。
  关键前提：agy 必须以官方程序原样运行（headless 调用），禁止把它的 OAuth token 当模型接口转出去。
---

# agy-delegate

`agy` 是 Google Antigravity 官方 CLI，本机已登录 Google AI Pro。本技能负责**合规地把它当子代理用**。

## 硬边界（违反就封号，不是灰色地带）

官方 FAQ 明确：

- **允许**：`agy -p` headless 单轮调用；由另一个 harness 把它当 tool / subagent 调；`agy acp` 起 ACP 服务给第三方 UI 封装；用官方 agents / MCP / skills / rules / hooks / plugins 定制。
- **禁止**：把 OAuth token / entitlement 抽出来塞进第三方软件当模型端点；改或绕过 Antigravity 运行时；把 harness 变成 raw model proxy 喂给外部 agent loop；共享、池化、转售账号。

所以：**永远走 `agy` 可执行文件本身**。不要读 `~/.gemini/antigravity-cli/antigravity-oauth-token`，不要配成 pi 的 provider，不要拿它做 OpenAI 兼容反代。

## 调用方式

本机 `~/.local/bin/agy` 是 wrapper，已内置 `socks5h://127.0.0.1:7890`（mihomo）出口。出口地区必须是 Antigravity 支持的国家，大陆 IP 不通。

```bash
# 单轮问答，人读
agy -p "问题或任务"

# 机器读：带 conversation_id 和 token 用量
agy -p "任务" --output-format json

# 指定模型与思考强度
agy -p "任务" --model gemini-4-neon-high --effort high

# 续上一轮对话（同一 workspace 内）
agy -c -p "接着上面的继续"

# 从别的目录跑，额外授权目录
agy -p "任务" --add-dir /path/to/repo

# 让它在目标目录里跑（cwd 就是它的 workspace，会问 trust）
cd /path/to/repo && agy -p "任务" --mode accept-edits
```

常用参数：

| 参数 | 作用 |
|---|---|
| `-p, --print` | 单轮非交互，输出后退出 |
| `--output-format text\|json\|stream-json` | `json` 含 usage，`stream-json` 配 `--input-format stream-json` 做多轮管道 |
| `--model` | 见下方模型清单 |
| `--effort low\|medium\|high\|xhigh\|max` | 推理强度 |
| `--mode accept-edits\|auto\|plan` | 写文件权限档位；`plan` 只出方案不动文件 |
| `--add-dir` | 追加可访问目录（可重复） |
| `-c, --continue` | 接最近一次会话 |
| `--json-schema` | 强制结构化输出（传 schema 字符串或文件路径） |
| `--dangerously-skip-permissions` | 全自动不询问；**只在一次性容器或明确授权的目录用** |

## 可用模型

`agy models` 实时查。AI Pro 档常见：

- `gemini-4-neon-{low,medium,high,xhigh}` — 旗舰，日常首选
- `gemini-4-carbon-*` / `gemini-4-hydrogen-*` — 长上下文与快速档
- `gemini-pro-orchestrator{,-neon,-argon}` — 自动编排
- `claude-opus-5-5-*` / `claude-sonnet-5-5-*` — 会员内附带的 Claude 额度

## 什么时候值得走它

- pi 当前模型额度紧张，而 AI Pro 池子还有余量。
- 需要 Claude Opus / Sonnet 但不想动 Anthropic 的钱。
- 长跑、能自己读文件跑命令的活：agy 自带工具循环，一轮里能干完很多步，回来只交结论。
- 想要第二意见：同一任务让 Gemini 4 Neon 独立做一遍，和 pi 的结果对照。

## 额度

AI Pro 是 **5 小时滚动刷新 + 周上限**，不是无限。`agy -p --output-format json` 会回 `usage`，用它记账。Magpie 侧额度：`magpie accounts antigravity`（未登记时为空，需 `magpie accounts add antigravity` 走一次登录）。

## 交付纪律

1. 调用前说清「这活交给 agy，用哪个模型」，不要静默换执行者。
2. `json` 模式拿 `response` 和 `usage`；把 `usage` 报给用户，别把 12k input 说成「几乎没花钱」。
3. 让 agy 改文件时，**先在 `--mode plan` 出一版方案给用户看**，确认后再 `accept-edits`。生产目录一律先备份。
4. agy 的输出是 markdown，路径常带 `file://` 前缀；转述时换成可点绝对路径。
5. agy 报 403 / `PERMISSION_DENIED` → 先查出口 IP 地区，再查账号是否被停；不要反复重试刷风控。
