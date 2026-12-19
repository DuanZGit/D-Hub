# auto-name

<p align="center"><strong>中文</strong> | <a href="./README.md">English</a></p>

<p align="center"><img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers/auto-name.png" alt="auto-name cover" width="880"></p>

<p align="center"><strong>会话聊到一定量，标题自己换成能看懂的那句</strong><br><sub>两层命名 · 首条消息秒命名 · 每 3 条用户消息精修一次 · 手动改过的名字不再被覆盖</sub></p>

<p align="center">
<a href="https://www.npmjs.com/package/@duanz/pi-auto-name"><img src="https://img.shields.io/npm/v/@duanz%2Fpi-auto-name.svg?style=flat-square" alt="npm"></a>
<a href="https://github.com/DuanZGit/D-Hub/blob/master/LICENSE"><img src="https://img.shields.io/npm/l/@duanz%2Fpi-auto-name.svg?style=flat-square" alt="license"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
<img src="https://img.shields.io/badge/pi-extension-34d399?style=flat-square" alt="pi extension">
</p>

<p align="center">
<code>pi install npm:@duanz/pi-auto-name</code>
</p>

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

## License

MIT © DuanZ
