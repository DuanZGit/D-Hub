# D-Hub

<p align="center"><strong>中文</strong> | <a href="./README.md">English</a></p>

<p align="center"><strong>个人的 agent 工具箱：pi 扩展、独立插件与技能，一个仓库全收</strong><br><sub>单仓库源码真源 · 每个扩展单独发 npm · 技能只在 GitHub 备份</sub></p>

<p align="center"><img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers/dhub.png" alt="D-Hub cover" width="880"></p>

<p align="center">
<a href="https://www.npmjs.com/org/duanz"><img src="https://img.shields.io/badge/npm-%40duanz-black.svg?style=flat-square" alt="npm"></a>
<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-black.svg?style=flat-square" alt="license"></a>
<a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D20-black.svg?style=flat-square" alt="Node"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
</p>

<p align="center">
<code>pi install npm:@duanz/pi-d-usage</code>
</p>

---

## 它解决什么

不用再从十几个仓库里找某个小工具。这里是我给自己搭的一堆东西：让会话有名字的扩展、防止命令炸机器的守卫、把思考过程推到界面上的浮层、顶栏的用量面板，以及几十个 SKILL.md。

## 30 秒上手

```bash
pi install npm:@duanz/pi-d-usage      # pi-web 顶栏用量面板
pi install npm:@duanz/pi-d-restart    # 安全重启 pi-web
```

装完重启一次 pi-web 生效。**用哪个装哪个**，不整包搬。

## 里面有什么

三类东西，按「怎么用」分开：

| 类型 | 是什么 | 怎么生效 |
|---|---|---|
| **扩展** `extensions/` | 跑在 pi 进程里的 TypeScript 扩展，挂钩子、注册工具、加命令 | 装成 pi 包，或放进 `~/.pi/agent/extensions/` |
| **插件** `plugins/` | 独立的命令行工具 / 服务级集成 | 各自 README |
| **技能** `skills/` | `SKILL.md` 驱动的行为指南，模型按需加载 | 复制到 `~/.pi/agent/skills/` |

## 安装

每个扩展是一个独立的 npm 包：

| 包 | 做什么 |
|---|---|
| `@duanz/pi-d-usage` | pi-web 顶栏用量面板（AGY 配额 / Pi 会话 / Magpie 渠道） |
| `@duanz/pi-auto-name` | 会话自动命名 |
| `@duanz/pi-d-split` | 会话按切点拆分 |
| `@duanz/pi-d-deck` | 把待拍板的选择生成交互式决策台 HTML |
| `@duanz/pi-d-effort` | 按当前模型能力自动映射推理档位；Magpie 请求交由 Magpie 判档 |
| `@duanz/pi-d-live` | 思考与工具调用实时推到界面浮层 |
| `@duanz/pi-pi-cmd-guard` | 拦住危险命令 |
| `@duanz/pi-pi-web-patch-keeper` | 升级后重打本地补丁 |
| `@duanz/pi-skill-search` | 检索本机全部技能 |
| `@duanz/pi-skill-trigger` | 按任务自动匹配技能 |
| `@duanz/pi-goal-guard` | `/goal` 把目标钉进系统提示 |
| `@duanz/pi-sol-pi-stats` | 状态栏 token / 上下文用量 |
| `@duanz/pi-d-restart` | pi-web 安全重启器 |
| `@duanz/pi-webshare` | 会话/文件分享成公网临时链接 |

```bash
pi install npm:@duanz/pi-d-split
pi install npm:@duanz/pi-d-restart
```

**想改源码**：

```bash
git clone https://github.com/DuanZGit/D-Hub ~/projects/D-Hub
```

**技能**手动挑，复制目录就行：

```bash
cp -r ~/projects/D-Hub/skills/ask-me ~/.pi/agent/skills/
```

> 不要用 `pi install git:...` 装这个仓库。根 `package.json` 是 private、不含扩展清单，git 方式装不进来 —— 这是故意的，避免一次性塞进十几个扩展。
> 技能也没打进任何包里：一次塞几十个技能进上下文不划算，用到哪个拿哪个。

## 扩展 extensions

每个扩展解决一个具体问题，彼此独立，可以只装需要的。

| 扩展 | 解决什么 | 钩子 |
|---|---|---|
| [d-effort](extensions/d-effort/) | 按当前模型声明的档位自动选择推理强度；Pi 走 Magpie 时由 Magpie 单独判档 | `before_agent_start` / 命令 `/effort` |
| [d-deck](extensions/d-deck/) | 把要拍板的选择渲染成交互式 HTML 决策台，可用 `d_deck` 工具或简写稿生成 | 工具 `d_deck` | / 命令 `/effort` |
| [d-usage](extensions/d-usage/) | pi-web 顶栏全量用量胶囊与主题自适应弹窗：AGY 配额、Pi 会话/7 日总览、Magpie 渠道额度与预警，自带采集器 | `agent_start` / 命令 `/usage-panel` |
| [auto-name](extensions/auto-name/) | 会话第一句话就自动命名。这样完成通知弹出来时，你能看出**是哪个会话**跑完了 | `agent_start` |
| [pi-web-patch-keeper](extensions/pi-web-patch-keeper/) | pi-web 升级会覆盖我改过的本地补丁，这个扩展在启动时把它们重新打上，并提示重启 | 加载时 |
| [pi-cmd-guard](extensions/pi-cmd-guard/) | 拦住会毁东西的命令：`cat .env`、裸 `env`、`systemctl restart pi-web` | `tool_call` |
| [d-split](extensions/d-split/) | 会话聊偏了就按切点拆成两个独立会话，原会话一个字不动 | 工具 `d_split` |
| [d-live](extensions/d-live/) | 把思考和工具调用实时改写成「内心独白」，经本地 SSE 推到界面顶部浮层 | `message_update` / `tool_execution_start` |
| [goal-guard](extensions/goal-guard/) | `/goal 一句话` 把本次目标钉进系统提示，防止聊着聊着跑题 | 命令 |
| [skill-search](extensions/skill-search/) | 搜本机全部技能，返回该用哪个 + `SKILL.md` 路径 | 工具 |
| [skill-trigger](extensions/skill-trigger/) | 按任务内容自动匹配技能，省掉手动挑的一步 | 会话开始 |
| [sol-pi-stats](extensions/sol-pi-stats/) | 状态栏的 token / 上下文用量 | 状态栏 |
| [webshare](extensions/webshare/) | 把当前会话或任意文件分享成公网临时链接，自建域名不限大小 | 命令 `/webshare` |

## 插件 plugins

### [d-effort-magpie](plugins/d-effort-magpie/)

Magpie System One 分类器插件：把路由组判档接入 D-Effort 判档桥，Pi、Claude Code、OpenCode 等共用一套按任务难度选择思考档位的逻辑。安装后将路由组 classifier 指向 `d-effort/router`。Pi 使用 Magpie 时扩展自动让位，避免重复判档。

### [d-restart](plugins/d-restart/)

pi-web 的安全重启器。普通 `systemctl restart` 会把正在跑的会话全掐断，它做的事是：

1. 逐个快照忙碌会话的现场
2. 重启服务
3. 等端口就绪，再把每个会话叫醒接着干

```bash
d-restart                  # 重启，自动续跑
d-restart --dry-run        # 只看会动哪些会话
```

装好以后在 agent 里也有对应工具，不用切终端。

## 技能 skills

`SKILL.md` 形式的技能，覆盖几块日常：写作去 AI 腔、图解与图表、旅行行程、咖啡萃取、机械原理可视化，以及一批「怎么组织工作流」的元技能（`ask-me`、`d-showme`、`ponytail` 家族）。

| 技能 | 用途 |
|---|---|
| [ask-me](skills/ask-me/) | 不确定用哪个技能时，让它按当前任务列清单 |
| [d-showme](skills/d-showme/) | 解释的形态阶梯 + 一页纸排版 + 文档阅读页 |
| [d-deck](skills/d-deck/) | 交互式决策台 HTML（简写稿或 `d_deck` 工具） |
| [code-archaeology](skills/code-archaeology/) | 写码前挖 Git 历史，分清「有意设计 / 历史遗留 / 已失效问题」 |
| [ponytail](skills/ponytail/) | 最懒但能跑通的方案；附 `-audit`/`-debt`/`-gain`/`-help`/`-review` |
| [DK](skills/DK/) | 做菜、营养、家电数码的日常决策 |
| [gushen](skills/gushen/) | 每日挂单 + 投研问答 |
| [teardown](skills/teardown/) | 把真实机械做成可拆解的 3D 交互说明书 |
| [video-watch](skills/video-watch/) | 把视频压成带时间码的宫格图，真正“看”画面 |
| [coffee](skills/coffee/) | 萃取追踪、设备标定与排障，以及 coffee.duanz.xin 咖啡工坊 PWA 的部署 |
| [lieflat-less-ai-tone](skills/lieflat-less-ai-tone/) | 按规则改写文字里的 AI 痕迹 |
| [write-prose](skills/write-prose/) | 代码仓库写作规范：注释 / README / prompt / 报错只写契约，删思维链残留 |
| [agy-delegate](skills/agy-delegate/) | 把活交给本机 Antigravity CLI（`agy`）跑，用 Google AI Pro 会员额度而不是 pi 额度 |
| [huashu-flash](skills/huashu-flash/) | 给网站或 App 提速：定义「打开到能用」、测基线、找可数的指标再逐步提速 |
| [svg-diagram](skills/svg-diagram/) · [fireworks-tech-graph](skills/fireworks-tech-graph/) | 图解与科技图表 |
| [handoff](skills/handoff/) | 把当前会话压成交接文档给下一个 agent |
| [trip-planner](skills/trip-planner/) · [jianhao-travel-planner](skills/jianhao-travel-planner/) | 国内多日游行程规划 |
| [magpie-quota](skills/magpie-quota/) · [magpie-setup](skills/magpie-setup/) | 订阅额度查询与配置 |
| [agnes-multimodal](skills/agnes-multimodal/) | Agnes 出图 / 出片的调用路由 |
| [ui-ux-pro-max](skills/ui-ux-pro-max/) · [taste](skills/taste/) | 界面设计与审美把关 |
| [travel-photo-abstraction](skills/travel-photo-abstraction/) | 旅行照片抽象化处理 |

## 目录结构

```
D-Hub/
├── extensions/          # pi 扩展，一目录一个
│   ├── d-usage/
│   ├── auto-name/
│   ├── pi-cmd-guard/
│   └── ...
├── plugins/             # 独立插件
│   ├── d-effort-magpie/
│   └── d-restart/
├── skills/              # SKILL.md 技能
│   ├── ask-me/
│   └── ...
├── docs/covers/         # 每个包的封面图
├── scripts/             # 生成各子包 package.json / README / 封面，批量发布
├── package.json         # 仓库根（private），不是 pi 包
└── LICENSE
```

## 更新

```bash
pi update npm:@duanz/pi-d-split   # 更新单个
pi update --extensions            # 更新全部
```

改完源码发版：

```bash
node scripts/gen-packages.mjs     # 同步子包 version 与 package.json
python3 scripts/gen-readme.py     # 重新生成各包 README
python3 scripts/gen-covers.py     # 重新生成封面
node scripts/publish-all.mjs      # 发布到 npm（可只发一个：传目录名）
```

这个仓库是**唯一真源**，npm 上的包都是从这里生成的产物。

## 说明

- 这些是我按自己的工作流做的工具，没有对外承诺的兼容性。
- 密钥、账号和个人配置不放仓库；扩展需要凭据时从本机环境读。
- 技能不发 npm，只在 GitHub 备份，装法是复制目录。

## License

[MIT](./LICENSE)
