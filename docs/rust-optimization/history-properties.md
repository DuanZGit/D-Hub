# 历史修复 → property tests

本清单登记 **截至 `c5f4fae240bface21cdd83261516af973034f690` 的相关路径可见 Git 历史**，范围为现存 11 个 Pi 扩展和 `plugins/d-restart`，共 12 个包；`skills/` 排除。共枚举 **38 个提交**，包含没有 `fix` 字样的修复、功能提交内夹带的修复、文档/分发改动以及后来删除的旧插件。入库前发生的修复无法从这个仓库还原，不能冒充已经逐个找到其原始提交。这是限定路径的历史追溯覆盖，不是全历史每个 bug 的完整证明。

测试文件：[`tests/history-properties.mjs`](../../tests/history-properties.mjs)。**初始 baseline 审计**为 **80 项：61 通过、12 失败、7 明确跳过**；失败名、输入、来源与指纹保留于末尾，属于修复前证据。主会话最终统一 native build 通过，`npm test` 为 **164 total / 157 pass / 0 fail / 7 skip**，performance-properties 为 **2166 deterministic calls**；这是整套测试结果，不是本文件单独的测试数。最终状态及契约说明见末节和[最终报告](报告.md)。

## 运行和证据边界

```sh
cd /home/duanz/projects/D-Hub
DHUB_NATIVE_MODULE=/tmp/dhub-optimization-baseline/index.js \
  node --test --test-reporter=spec tests/history-properties.mjs

# 只复现一个失败；选项必须放在文件名前
DHUB_NATIVE_MODULE=/tmp/dhub-optimization-baseline/index.js \
  node --test --test-name-pattern='d-live/human-fallback-retains-tail' \
  tests/history-properties.mjs
```

`DHUB_NATIVE_MODULE` 接受已经存在的绝对路径或相对当前目录的 `index.js` / `.node`。不设置时先找仓库的 `native/pi-rust-core/index.js`，再从现有 Pi 安装查找 `@duanz/pi-rust-core`；找不到直接报错，不能静默换成 JS 实现来制造通过。`DHUB_PI_ROOT` 可指定提供现有 `jiti` 的 pi-web 安装，默认 `~/.npm-global/lib/node_modules/@agegr/pi-web`。测试使用 `node:test`、`node:assert/strict` 和 Node 内置模块；TypeScript 转译借用已经安装的 Pi `jiti`，没有安装新依赖。实测 Node `v26.15.0`。

固定 seed 的 xorshift 生成消息、标题、句子、链、usage 行、账本等多组输入；每个性质独立重置 seed。其余生命周期性质使用多次事件、重试次数、成功/失败时序、多个会话组成输入矩阵。测试不会调用 cargo/npm build。

证据分三层：

- **native 行为**：实际加载所选 N-API 模块并调用导出函数；检查守恒、不变量或和提交中的真实 JS 函数做差分。差分 oracle 通过 `git show c5f4fae^:<path>` 读取原实现，再转译执行；没有用源码正则代替函数执行。
- **宿主替身**：转译并执行当前扩展的注册函数，收集真实 `pi.on` / command / tool 回调；注入内存文件系统、时钟、HTTP 响应、模型响应和命令记录器。所有业务回调保持原函数体。Pi 会话持久化、真实网络和真实 systemd 尚未验证。
- **未测试**：明确的 `test.skip` 集成入口。模型是否真的写得自然、浏览器是否正确重连/渲染、systemd 是否跨 CGroup 存活，都不计作宿主替身已验证。

内存文件系统不会回退读取用户文件，HTTP 和命令若未注入实现就报错。原生崩溃探针单独启动受超时限制的子进程，并通过 `ulimit -c 0` 禁止 core dump；它仅加载选定模块调用文本函数。d-restart 守护脚本仅去掉 CLI 的 `main().catch(...)` 自动调用尾部，再暴露原函数用于测试；守护流程、修复和重试函数体全部执行原代码。宿主回调不会启动真实服务器、分享文件或重启服务。

## 可见历史枚举方法

先运行完整路径日志，再逐类检查 `git show <hash> -- <path>` 和源实现；没有按提交标题筛选 `fix`。

```sh
git log --all --format='%H %s' --name-status -- \
  extensions plugins d-restart/native native

git log --all --format='%h %s' -- \
  extensions plugins d-restart/native native
```

`d-restart/native` 按请求纳入查询；现有 Rust 真正位于 `native/pi-rust-core`，因此也纳入。表内短哈希来自上述完整哈希日志，可在本仓库唯一解析。分类含“修复”的提交必须落实到下面的修复约束和测试，纯文档/分发项说明排除理由，旧插件删除历史也不漏记。

| 哈希 | 路径/性质 | 处理及测试映射 |
| --- | --- | --- |
| `c5f4fae` | 12 包逻辑迁往 Rust，跨语言重构 | 全部 native、宿主性质；原 JS 是差分 oracle；不是另一个历史修复原点 |
| `38ff26f` | 全包英文 README 默认、描述和 patch 版本 | 文档/分发，无运行时 bug 性质 |
| `970d920` | d-restart：遗漏活跃子代理父会话、子会话悬挂 toolCall，修复 | R03–R05 |
| `e42b178` | d-live / d-usage：watch 替换轮询；共享启动、节流和探测缓存 | L09、U03；真实 OS watch/安装探测缓存路径仍未测试 |
| `ac95359` | d-usage 截图折叠 | 纯文档 |
| `facd4f6` | d-usage 主题截图、版本号 | 纯文档/分发 |
| `d52c7e4` | 新增 d-usage，含配额、用量聚合、锁、注入 | U01–U03；浏览器注入、真实锁争用等列为未测试 |
| `258da67` | d-live / webshare README 与封面同步 | 纯文档 |
| `2d9162d` | d-live：ctx stale 导致异步改写拒绝/假退出失败，修复 | L06 |
| `88c2647` | 新增 webshare | W01；没有独立修复提交，保留首版契约 |
| `7a39dd9` | d-live：模型工具行人称/复述指令，修复 | L07；真实模型表达质量未测试 |
| `cceb133` | d-live：空泛占位不落行，修复 | L07、L08；前端迟到完成态 DOM 未测试 |
| `d6dca66` | d-live：中文想法优先、技术串脱敏、意图超时改为 12 秒，修复/调参 | L02、L03、L07；真实模型时延收益未测试 |
| `e18e65d` | d-restart：streaming 时恢复 prompt 被拒，修复 | R01；请求体实际带 followUp，真实 HTTP 接受情况未测试 |
| `418e705` | d-restart：探活、退避重试、cause 诊断、失败保留快照，修复 | R01、R02、R06 |
| `42faaf4` | d-live：单页 URL sid 陈旧导致空白，修复 | L04 |
| `c05a82b` | d-live：英文脚本名外漏、目的文案，修复 | L03；该路径 diff 仅脚本占位和提示词，标题提到的跨会话记忆删除不能仅凭标题认定；当前轮次隔离另由 L05 执行验证 |
| `cc0582a` | d-live：句首 thinking 等英文词外漏，修复 | L01 |
| `19f93af` | d-live：切句尾渣/单独 emoji 占行，修复 | L01 |
| `4d0a7af` | d-live：多余花括号导致加载失败，修复 | L00；真实转译、执行注册，未用括号匹配充当测试 |
| `02a620f` | d-live：目标来自最后用户消息，不能拿目录名凑，修复 | L05；输出每句含目标的自然语言质量未测试 |
| `d77189e` | d-live：提示词矛盾、死 owner 阻挡、开轮抢占和重置，修复/文案 | L05、L10；目标文案与主题色实际效果未测试 |
| `37b2b0b` | auto-name：首轮 settled 补标题、阈值 6→3，修复 | A02、A03 |
| `9c69ce9` | auto-name：用户计数、钉住、相似度锚定、按会话锁，修复 | A01、A03–A06 |
| `53f9629` | d-live：长句分割、非 bash 工具意图；emoji 和显示调参 | L01、L02、L07；呼吸灯、转圈/耗时 CSS 未测试 |
| `96ab313` | d-split：命令时间轴列工作目录；分类规则入工具描述 | S04；模型自动归类选择未测试 |
| `6f2634c` | d-split：moveTo、原会话标题、占比提醒 | S02、S03、S05 |
| `e3edc01` | d-live：判档回显；同进程共享、多实例去重、噪声过滤、轮次隔离等隐含修复 | L03、L05、L09–L11；不能仅因 feat 标题漏掉这些修复 |
| `da88024` | 中英 README、封面、pi.image 元数据 | 文档/分发 |
| `6b32590` | skills 不发 npm；同提交 d-restart 新增可见倒计时 | skills 改动排除；d-restart 的可见性修正由 R07 验证 |
| `511222f` | d-live：文件 sid 优先、按页分流，修复 | L04；标题中的浏览器 events 拦截/切页重连在本路径 diff 无实现，列为前端未测试 |
| `1496e80` | d-split：wake 默认 both 的参数描述修正 | S03 的真实默认行为，加 schema 注册结果断言；不靠源码搜索 |
| `d532585` | d-split：A/B 可见分割标记、默认两边唤醒，修复/体验 | S02、S03 |
| `b668329` | d-restart：安装源迁往 D-Hub | R07 的实际 fallback 解析；不是守护流程修复 |
| `f011004` | 仓库改造：导入 10 个现存包，删除旧连接插件 | 初始包中已有的事故防线逐包登记于下表；不伪造入库前哈希 |
| `c0857e8` | 旧 dsh-dhub 连接插件新增，后来删除 | 属于完整路径日志，但不属于现存 12 包；不以当前 native 函数冒充该插件测试 |
| `74db820` | 旧 Pi/Codex 同步插件：孤立代理项清洗、立刻持久化 session id，修复 | 完整枚举保留；两个实现均于 `f011004` 删除，明确不在现存 12 包测试范围 |
| `f2deb9b` | 旧 Pi/Codex 同步插件首次加入 | 同上，已删除、范围外 |

## 修复约束、性质与可执行测试

表中测试名都是 `tests/history-properties.mjs` 的真实 `node:test` 名称，可用 `--test-name-pattern` 选择。一个提交涉及几个独立约束就逐项列出；同一性质可以保护多个提交。宿主替身检查通过不等于真实 Pi/HTTP/systemd 集成通过。

### auto-name

| ID / 来源 | 修复约束与 property | 可执行测试名 | 层次 |
| --- | --- | --- | --- |
| A01 `9c69ce9` | 只计含非空人类文本的 user/message；插入 assistant、工具、纯图、空文本不推进阈值；字符串、文本块及 JS 空白语义一致 | `auto-name/count-user-text-only`；`auto-name/count-JS-whitespace-boundaries` | native + 原 JS 差分 |
| A02 `37b2b0b`、导入版 | 首个合格用户主题生成临时名；跳过短命令/仅代码/图片标记；agent_start 暂无条目时 settled 补写，补写不消费模型命名基线 | `auto-name/quick-title-first-eligible`；`auto-name/settled-recovers-first-title` | native / 宿主替身 |
| A03 `37b2b0b`、`9c69ce9` | 默认新增 3 条用户文本才 POST；失败保持旧 count；节流边界和异常路径不能永久锁死会话 | `auto-name/default-step-three-and-failed-request-keeps-baseline`；`auto-name/debounce-and-exception-release-session-lock` | 宿主替身 |
| A04 `9c69ce9` | 手动改名后永久 pinned，后续轮次不再请求命名 | `auto-name/manual-rename-pins-persistently` | 宿主替身 |
| A05 `9c69ce9` | 标题 Dice 用二元组多重集合；对称且位于 [0,1]，归一化等价标题保留原名并推进 count；不能把未被原 JS 删除的字符丢掉 | `auto-name/similarity-dice-multiset`；`auto-name/similarity-preserves-non-punctuation-Unicode`；`auto-name/similar-title-anchors-and-advances-count` | native / 宿主替身 |
| A06 `9c69ce9` | 同 sid 同时最多一个请求，另一个 sid 可并行；并行完成后两个会话的状态都应保留 | `auto-name/single-flight-per-session-allows-other-session`；`auto-name/concurrent-session-state-survives-both-completions` | 宿主替身；后者发现既有丢状态问题 |

### d-live

| ID / 来源 | 修复约束与 property | 可执行测试名 | 层次 |
| --- | --- | --- | --- |
| L00 `4d0a7af` | 模块能被 Pi 转译器解析执行并注册关键事件和别名 | `d-live/extension-parses-and-registers-hooks` | 宿主替身 |
| L01 `19f93af`、`cc0582a` | 真实改写链过滤英文前缀；切出的短尾/emoji 并回上一行；输出保留完整内容和顺序 | `d-live/rewrite-filters-English-prefix-and-merges-emoji-fragment` | 宿主替身，模型返回值替身 |
| L02 `53f9629`、`d6dca66` | 分句只能消费分隔标点/外缘空白，不能丢正文或 emoji；BMP 边界保持旧实现；极小 limit 仍应有进展；中文想法应取最后一句、长句保留末尾正文、去首人称 | `d-live/split-conserves-content-and-order`；`d-live/split-BMP-historical-boundaries`；`d-live/split-one-unit-astral-makes-progress`；`d-live/human-fallback-retains-tail`；`d-live/human-fallback-last-sentence-and-pronouns` | native + 原 JS 差分；崩溃探针隔离 |
| L03 `e3edc01`、`c05a82b`、`d6dca66` | 压缩/记忆注入不能冒充想法；脚本名、路径和重定向目标不能变成播报对象 | `d-live/noise-never-becomes-fallback`；`d-live/tool-description-does-not-leak-script-or-redirection` | native |
| L04 `511222f`、`42faaf4` | 单页面容忍陈旧 sid；多页面按 sid 分流；文件 UUID 优先于陈旧 API id | `d-live/single-page-stale-id-and-multi-page-isolation`；`d-live/file-session-id-wins-over-stale-api-id` | 宿主 SSE 响应替身，无真实监听 |
| L05 `e3edc01`、`d77189e`、`02a620f` | 传给改写模型的任务来自最后真实 user 消息，跳过系统恢复消息；不用 cwd 编造；新一轮不携带上一轮 history | `d-live/latest-user-task-and-round-history-isolation` | 宿主替身；只验证模型输入和状态重置 |
| L06 `2d9162d` | ctx getter 失效不令 rewrite chain 拒绝/永久占 pending；恢复上下文后下一次改写还能发出 | `d-live/stale-context-chain-recovers-and-drains-pending` | 宿主替身；Node 会把逃逸的未处理拒绝计为失败 |
| L07 `53f9629`、`cceb133`、`7a39dd9` | 没有实质想法不落泛泛工具行；模型回复含人称或念指令就丢弃 | `d-live/empty-fallback-and-bad-model-intent-stay-invisible` | 宿主替身 |
| L08 `cceb133` | 工具已完成后迟到的意图仍带相同 tid，完成事件先于迟到事件 | `d-live/late-intent-keeps-tool-id-after-completion` | 宿主替身；DOM 完成态未测试 |
| L09 `e3edc01`、`e42b178` | 相同文件/事件不重复回显；watch 防抖；跨日新文件重置 offset | `d-live/watch-event-debounces-and-rotates-day` | 内存 fs/时钟替身；不是 OS watch 证明 |
| L10 `e3edc01`、`d77189e` | 多份扩展共享一个绑定和心跳；死 owner 在 TTL 后可接管；重复处理只出一条事件 | `d-live/shared-listener-heartbeat-and-owner-takeover` | 宿主替身 |
| L11 `e3edc01` | 一轮工具步数、失败数守恒；重复 agent_end 只发一次结论 | `d-live/round-summary-counts-failures-once` | 宿主替身 |

### d-split

| ID / 来源 | 修复约束与 property | 可执行测试名 | 层次 |
| --- | --- | --- | --- |
| S01 `f011004` 的导入契约、`c5f4fae` | leaf→parent 链不依赖文件排列；环终止、缺父终止、重复 id 遵循最后记录；第 N 个用户切点只数用户，越界/超长数字不解析成错误下标 | `d-split/chain-follows-leaf-not-file-order`；`d-split/chain-cycle-missing-parent-and-duplicate-id`；`d-split/cut-ordinal-counts-users-and-id-cuts-exactly` | native |
| S02 `d532585`、导入契约 | A/B 正文按原链精确分区，不重不漏；原文件字节不变；两边首节点有可见标记；B compaction 外部回指改挂到本段节点 | `d-split/partition-preserves-original-and-repairs-B-compaction` | 实际 tool 回调 + 内存文件系统 |
| S03 `d532585`、`1496e80`、`6f2634c` | 默认双方各唤醒一次；注册 schema 的描述与默认一致；moveTo 的文件归属和 header cwd 一起变化；nameOriginal 只追加 session_info | `d-split/default-both-wake-move-cwd-and-original-title`；`d-split/wake-description-agrees-with-runtime-default` | 宿主替身，HTTP 为替身 |
| S04 `96ab313` | 查时间轴不写会话；斜杠命令列已有工作目录 | `d-split/timeline-lists-workspaces-without-writing-session` | 宿主替身 |
| S05 `6f2634c` | A 段占比按实际链条目数计算；小 A 提醒中的百分比一致；末尾/不存在/0 切点和相对 moveTo 在创建新会话前拒绝 | `d-split/small-A-share-warning-matches-counts`；`d-split/invalid-cut-or-relative-move-rejects-before-session-write` | 宿主替身 |

占比性质只检查计算与提醒条件；当前文案将小 A 叫“切点很靠后”的方向性措辞未作通过声明。也没有宣称验证任意 compaction 状态在真实 Pi 中能无损重放。

### d-restart

| ID / 来源 | 修复约束与 property | 可执行测试名 | 层次 |
| --- | --- | --- | --- |
| R01 `418e705`、`e18e65d` | 恢复 POST 必须 followUp；网络错误和 HTTP 失败最多 3 次，按 1500/4000ms 退避；一旦成功停止重试 | `d-restart/followUp-and-bounded-retry-on-HTTP-and-network-errors` | 原守护函数 + HTTP/时钟替身 |
| R02 `418e705` | 保留底层 cause/code；cause 链有深度上限 | `d-restart/error-description-keeps-bounded-cause-chain` | 原 JS 函数行为 |
| R03 `970d920` | 活跃子代理父会话即使 isPromptRunning=false 也纳入，重复信号只恢复一次；只向父会话发 prompt | `d-restart/subagent-parent-fallback-and-child-repair-without-child-prompt` | 原 daemon 流程 + 宿主替身 |
| R04 `970d920` | 仅修复 parentSession 匹配且足够新的子会话，其他父会话/过期文件不碰 | `d-restart/child-selection-only-recent-matching-parent` | 原 JS + 内存 fs |
| R05 `970d920`、导入版 | 每个未闭合 toolCall 都有一次中断 toolResult；再次运行幂等；合成结果应全部留在活动 parent 链，不能仅最后一个可见 | `d-restart/dangling-tool-results-idempotent-and-complete`；`d-restart/all-synthetic-results-reachable-on-active-parent-chain` | 原 JS + 内存 fs；后者发现既有分支错误 |
| R06 `418e705` | 先探活后 POST；探活一直失败不投递；任何恢复失败保留快照，全部成功才删 | `d-restart/failed-delivery-keeps-snapshot-and-probes-before-post`；`d-restart/unready-agent-never-receives-recovery-prompt`；R03 的成功清理断言 | 原 daemon 流程 + 宿主替身 |
| R07 `b668329`、`6b32590`、导入版 | CJS 能定位同包或 D-Hub fallback 脚本；三个命令别名都可用；倒计时可见且清理；session id 从文件名末段提取 | `d-restart/CJS-script-resolution-aliases-and-countdown`；`d-restart/D-Hub-install-fallback-resolves-script`；`d-restart/session-id-filename-tail` | 宿主替身 / native |

### 其他包与首版事故防线

这些包在可见历史里没有独立的后续 bug-fix 提交；初始导入的注释明确描述既往事故/约束，因此按实际源语义固化性质，来源写 `f011004`，不杜撰修复哈希。d-usage 和 webshare 是之后首次加入的包，分别用它们的新增提交作来源。

| ID / 包 / 来源 | 约束与 property | 可执行测试名 | 层次 |
| --- | --- | --- | --- |
| U01 d-usage `d52c7e4` | 普通调用各 token 分类、每日/渠道/模型总量守恒；routing 只加 routing_requests，不加普通请求/用量；分区可加、置换不改今日总量；命中率分母含 input+cacheRead+cacheWrite；recent 上限 8 | `d-usage/additive-totals-exclude-routing-and-preserve-daily-groups`；`d-usage/partition-and-permutation-invariant-today` | native，输入是 collector 已规范化的行 |
| U02 d-usage `d52c7e4` | AGY fraction 截到 [0,1]，周/5h 排序稳定；snake/camel 的 nullish 别名遵循原 JS；渠道/模型总量并列时保持首见顺序再截前 8 | `d-usage/AGY-clamps-fractions-and-stable-window-order`；`d-usage/AGY-nullish-aliases-match-historical-semantics`；`d-usage/equal-total-top-eight-retains-first-seen-order` | native / 原 JS 差分 |
| U03 d-usage `e42b178` | 进程共享 bootstrap/watchers；事件合并采集；退出一个会话不拆其他会话 watcher，最后一个退出后全关 | `d-usage/watchers-shared-and-closed-after-last-session` | 宿主替身；collector/injector/locator 都是明确替身 |
| G01 goal-guard `f011004` | 任意目标（引号、反斜线、控制字、换行、Unicode）JSON 往返不损坏；systemPrompt 保留原文和目标；show/set/clear 行为一致 | `goal-guard/command-JSON-and-prompt-retain-user-text`；`goal-guard/hook-set-show-clear` | native / 宿主替身 |
| T01 skill-trigger `f011004` | 只门禁 web_search 和带 HTTP 的 fetch_content；本地资源、已读技能、allow 标记和 off 放行；输入序列化保留值和门禁语义 | `skill-trigger/gate-truth-table-and-exemptions`；`skill-trigger/input-json-semantic-roundtrips` | native |
| T02 skill-trigger `f011004` | 观察技能加载后解禁；新 session 清空；软提醒每会话最多 5 次且隐藏显示 | `skill-trigger/session-reset-and-five-reminder-budget` | 宿主替身 |
| C01 pi-cmd-guard `f011004` | 裸重启、环境泄露、密钥文件、proc environ 等原事故命令阻断；安全查询与文档引用放行；EnvironmentFiles 等属性必须遵循原边界 | `pi-cmd-guard/blocks-documented-dangerous-command-families`；`pi-cmd-guard/quoted-documentation-and-safe-commands-allowed`；`pi-cmd-guard/property-boundaries-match-original-command-behavior` | native / 原 JS 差分 |
| C02 pi-cmd-guard `f011004` | tool_call 只拦 bash；返回实际 block/reason；off 关闭 | `pi-cmd-guard/hook-only-bash-and-off-switch` | 宿主替身 |
| Q01 skill-search `f011004` | 名称精确命中优先于长描述；不硬凑无关项；返回路径/来源/隐藏状态完整且遵循 limit；无命中列名册而不泄漏正文 | `skill-search/exact-name-outranks-long-description-and-retains-path`；`skill-search/fallback-lists-hidden-skill-path-without-body` | native / 宿主替身 |
| P01 pi-web-patch-keeper `f011004` | 准确解析已重放/失效计数；6 小时边界节流；只有变更才提示且仅提示一次 | `pi-web-patch-keeper/output-counts-and-throttle-boundary`；`pi-web-patch-keeper/replay-notice-delivered-once` | native / 宿主替身；apply.py 替身 |
| O01 sol-pi-stats `f011004` | 每条 placeholder 都累计，不按包去重；按唯一包计数；坏行/其他事件不计；ctx stale 时同步静默，不挂异步计时器 | `sol-pi-stats/sums-every-placeholder-not-unique-package`；`sol-pi-stats/stale-context-is-synchronous-and-silent` | native / 宿主替身 |
| W01 webshare `88c2647` | 仅取首个完整分享 URL，空 token 不算链接；命令传当前会话文件，两个别名一致，结果可见 | `webshare/url-extraction-is-first-complete-share-link`；`webshare/host-argv-and-visible-result-without-real-publish` | native / 宿主替身，未实际发布 |

命令门禁沿用原源码承认的窄范围：它会抹掉引号内容，不声称防住任意 shell 语法、`bash -c`、命令替换或所有敏感输出。测试输入都为人工/生成的虚构命令，没有执行这些危险命令。skill-trigger 的“读过技能”按现有观察事件语义测试，不声称验证读取成功、凭据访问或完整搜索路由。

`skillTriggerInputStrings` 的对象属性顺序不属于门禁语义；性质比较反序列化值及实际门禁结果，避免把合法 JSON 排序差异误报为安全 bug。VM 中返回数组先转为普通 JSON 值再严格比较，避免跨 realm 原型产生测试假失败。没有为消除运行时缺陷而改预期。

## 明确未测试的依赖

以下 7 项在测试文件中明确 `test.skip`，计数不能并入通过项：

| 可执行 skip 名 | 尚未验证的内容 |
| --- | --- |
| `integration/Pi-real-reload-and-session-persistence` | 真实 Pi 加载/卸载顺序、会话状态并发落盘、JSONL 分支/compaction 的真实重放、真实包解析和安装兼容性 |
| `integration/HTTP-streaming-followUp-actually-accepted` | streaming 会话实际接受 followUp 并执行；真实端口就绪和 HTTP 超时 |
| `integration/systemd-cgroup-daemon-survives-restart` | systemd-run 独立单元、detached fallback、CGroup 生存、真实服务重启后恢复 |
| `integration/d-live-browser-session-reconnect-and-late-completion-DOM` | 浏览器仅识别目标 events 请求、切换会话重连、迟到意图的完成态 DOM、实际 SSE 连接关闭 |
| `integration/d-live-model-output-target-name-and-CSS-theme` | 真模型每句都回扣目标、不复述指令、风格质量；主题色、呼吸节奏、手机布局和转圈/耗时显示 |
| `integration/d-usage-real-fs-watch-atomic-replace-and-midnight` | OS fs.watch 丢事件/原子替换/跨日竞态、routing 半行/超大文件、真实 collector 锁和缓存、AGY CLI/Magpie 文件解析、Pi 安装定位缓存失效和 npm fallback |
| `integration/d-usage-browser-inject-eject-and-front-end-theme` | sw.js/.next 注入与移除可逆性、静态 JSON 路由、实际 Pi 原生用量展示、前端截图和主题 |

## 初始 baseline 确认失败与源语义证据

以下表格及其中“当前 JS”等描述均指初始审计时的实现；原始失败证据予以保留，不代表最终候选仍失败。

2026-12-15 使用 `/tmp/dhub-optimization-baseline/index.js` 实测 **80 tests / 61 pass / 12 fail / 7 skip / 0 cancelled**，命令退出码 1。该轮只运行自身测试；未做 cargo/npm build、publish 或 commit。baseline 指纹：

```text
index.js
0a94d3138734f717086cd10810b69df1f11415b21d1e8c2fde939c806811e4d9
pi_rust_core.linux-x64-gnu.node
df3a10be6729224e221c29d7ca468cbad9d28b3963a84a5e28d2fb3cc67d1a55
```

**10 个 native 差异，2 个原有 JS 宿主缺陷**。这是一份 baseline 记录，不是对其他代理正在修改的工作树 native 产物的认证；需要用同一命令切 `DHUB_NATIVE_MODULE` 重跑目标二进制。

| 失败测试名 | 最小现象/反例 | 预期证据与归因 |
| --- | --- | --- |
| `auto-name/count-JS-whitespace-boundaries` | 纯 `U+FEFF` 用户文本计为 1，原 JS 为 0 | `9c69ce9` 的 `plainText(...).trim()`；Rust `str::trim` 与 JS whitespace 集不同 |
| `auto-name/similarity-preserves-non-punctuation-Unicode` | `a\u200Cb` 和 `ab` 得 1，原 JS 得 0 | `9c69ce9 normalizeTitle` 仅删空白/P/S；Rust 字母数字白名单额外删掉 format/部分 combining mark |
| `auto-name/concurrent-session-state-survives-both-completions` | B 请求先完成，A 后完成，状态文件最后仅剩 A | `9c69ce9` 引入跨会话并行；当前 JS 每个请求持有 loadState 快照并整图写回。按会话独立状态要求应保留 A/B；是旧 JS 缺陷，非 Rust 优化新引入 |
| `d-live/split-BMP-historical-boundaries` | seed `0x51017` 的 `max=13` 分割位置不同 | `53f9629 splitLong` 反查标点最低下标 8；baseline Rust 从 7 开始，改变句边界 |
| `d-live/split-one-unit-astral-makes-progress` | `dLiveSplitLong('🧩甲',1)` 在隔离子进程 Rust slice 越界并 abort | 原 JS 循环每次消费至少一个 UTF-16 单元会终止；合法 u32 limit 不应令宿主进程崩溃。此失败不是测试 timeout；探针也有 1500ms 超时兜底 |
| `d-live/human-fallback-retains-tail` | 长中文想法仅返回 `…。` | `d6dca66`/pre-Rust `humanFromSeg` 明确 `t = '…' + t.slice(-25)`；baseline `suffix_utf16` 的 scan 在跳过前缀时返回 None，导致整个尾部为空 |
| `d-live/human-fallback-last-sentence-and-pronouns` | `第一句。正在核对页面配色` 返回两句，原 JS 只保留末句 | pre-Rust `humanFromSeg` 的末句正则与 baseline “最后一个终止标点前起算”算法不等价；测试也覆盖去首人称契约，不强制保留原 JS 对“我们”的错误部分删除 |
| `d-usage/AGY-nullish-aliases-match-historical-semantics` | snake 字段为 null、camel 为 0.5/epoch 时得到 0%/空 reset | `d52c7e4 parseAgyPayload` 使用 `??`；Rust `Option::or_else` 对 Some(Null) 不回退 |
| `webshare/url-extraction-is-first-complete-share-link` | 仅 `https://share.duanz.xin:1218/` 也被当分享链接 | `88c2647` 明确 URL 后缀 `\S+`；Rust 只匹配前缀 |
| `d-restart/all-synthetic-results-reachable-on-active-parent-chain` | 两个 toolCall 写了两条结果，但从最新 leaf 回溯只见第二个 | `fixDanglingToolCall` 声明补全所有 toolCall 防止重放 400；当前 JS 给每个合成结果同一个 parentId，形成兄弟分支，沿活动 parent 链漏第一条。是旧 JS 修复仍不完整，非 Rust 缺陷 |
| `pi-cmd-guard/property-boundaries-match-original-command-behavior` | `systemctl show pi-web -p EnvironmentName` 被误拦 | `f011004`/pre-Rust 的 `Environment\b(?!Files)` 有右词边界；baseline Rust 少右边界，且多属性贪婪匹配也需按旧行为复核 |
| `d-usage/equal-total-top-eight-retains-first-seen-order` | 12 个完全并列渠道，前 8 名及其顺序随 HashMap 改变 | `d52c7e4` 是 `Array.from(Map.values()).sort(...).slice(0,8)`，相同分数保持插入顺序；Rust 从 HashMap 收集丢失首见顺序 |

首个长中文尾部丢失问题和随后 native 崩溃、两个宿主问题已在初审工作过程中报告。上述失败的复现、哈希、性质及证据保留，用于追溯修复前状态。初始审计任务当时仅新增指定测试和清单；后续运行时修复与统一验证由主会话汇总。

## 主会话最终状态

release 完整回归已记录于 [regression.json](regression.json)：**164 total / 157 pass / 0 fail / 7 skip**，binary SHA-256 为 `6c4e7e90c3785213b0d09bbdd5960180049b81b15e4c914b4c03fa5ac6b988d0`。performance-properties 为 **2166 deterministic calls**。此前主会话已统一 native build 通过；此次文档整理没有重跑构建或测试。[package-verification.json](package-verification.json) 记录 core **1.0.2** 及消费者 patch bump 后 **13 包独立 npm pack + install 检查通过**。最终性能 JSON 与回归的 release 指纹一致：env 管道 native **128.08x**、caller **124.83x**，混合合成 **2.4663x**，完整 34 项数值见[最终报告](报告.md)；这些不能作为应用端到端 100x 的证据。

原失败表是审计记录；最终通过应按现测试契约解读：

- `invariants.md` 的 R10 原 exactly-once 是假不变量，现测试断言重复入队 **2 次**并通过，作为可执行协议反例。没有修复服务端幂等，也不能据此承诺恢复恰好一次。
- U03 对不可表示的聚合由原 JS 的 Infinity/JSON null 改为明确 N-API `InvalidArg`（`numeric overflow`），是刻意的兼容改变；可表示的总量仍须保持数值。
- `invariants.md` 的 A05 要求标题不拆 emoji 的 surrogate pair、输出 well-formed；旧 JS 裸 slice 会产生孤立 surrogate，现行为属于刻意安全增强，不是逐码元完全兼容。
- d-live 完整去掉首部“我们”，避免旧 JS 只去“我”留下“们”，同样是增强。

上面的 **7 个真实集成 skip** 继续构成最终边界，不能计入 157 个通过项。38 个可见提交的性质映射不等于每个历史 bug 或整个系统的形式化证明。性能、统一代码行数及各子代理当时验证的归属见[最终报告](报告.md)。
