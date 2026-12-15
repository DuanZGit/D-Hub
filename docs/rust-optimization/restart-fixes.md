# d-restart 性质反例修复

本文主体记录子代理**当时的定向修复与验证**，保留初始故障、22 项定向测试及 R10 原断言失败证据。主会话此后统一构建并完成 release 回归，`npm test` 为 **164 total / 157 pass / 0 fail / 7 skip**；R10 最终作为可执行协议反例通过，未修复服务端幂等。见末节及[最终报告](报告.md)。

本轮只修改 `plugins/d-restart/scripts/d-restart.mjs`、`plugins/d-restart/extensions/d-restart.ts` 和本报告。Rust 的 `session_id_of` 仍负责兼容文件名解析，无需修改或重新构建。没有修改共享测试、发布、commit、运行真实 HTTP 恢复、systemd 或服务重启。

## 读取与调用链

已完整读取守护脚本、扩展、Rust helper、两份性质测试，读取 `invariants.md` 的 restart 反例及 `/tmp/dhub-properties-current.tap` 的实际失败。修复前按 restart 名称过滤复现：22 项，14 pass、8 fail。失败为 history 的活动 parent 链性质，以及 R03/R04/R05/R08/R09/R10/R11。

调用链为：

1. 命令别名、`d_restart` 工具、裸重启拦截均调用扩展的 `restartCommand`；工具和命令由 `triggerSafeRestart` 启动脚本。
2. 脚本 `main` 使用 `systemd-run --user` 派发独立单元；保留原 detached fallback。daemon 分支调用 `runDaemon`。
3. `runDaemon` 清点运行任务及活跃子代理的父会话 → 保存快照 → 延迟 → `restartService` → 就绪轮询 → 修复父/子 JSONL → `probeSession` → `deliverWithRetry` → 全部成功后清理本次快照。
4. 子代理仍只补中断结果，恢复 prompt 仍只投递父会话；`followUp`、最多三次尝试、1500/4000 ms 退避保持原协议。

另外只读检查了安装宿主的 `dist/core/session-manager.js`、`dist/modes/rpc/rpc-mode.js` 和已安装 `/api/agent/[id]` 路由：SessionManager 从 header.id 加载会话身份，按最后一个非 header 条目选择 leaf；RPC get_state 返回 sessionId/sessionFile；POST 路由将 prompt 交给 session.send，RPC prompt 使用 streamingBehavior。没有执行这些宿主入口。

## 根因与修复

### R03：多个中断结果成为兄弟分支

原先每个结果都以 assistant.id 为 parent，两个 toolCall 的文件虽有两条结果，最终 leaf 回溯只见第二条。

现在先沿真实活动 leaf 的 parent 链查找最后一批 assistant toolCall，再从当前 leaf 连续追加结果：`leaf → result0 → result1`。因此原有活动链及已有结果仍可回溯，新增结果也全部可见。生成 ID 会排除已有条目 ID。

### R04：无 LF 的尾记录被直接拼接

原先有效的末行 JSON 没有换行时，append 把两个 JSON 对象拼在同一行。

现在一次追加整批结果，按原文件是否以 LF 结尾补分隔符；原字节作为前缀保留。没有待补结果时不补写换行。

### R05：部分 batch 和尾部元数据漏修复

原先只在最后一条恰好是 assistant 时修复；`assistant(tc0,tc1) → result(tc0)` 不会补 tc1。

现在在活动 parent 链收集已有 toolResult，只补最后一批仍缺失的调用；元数据条目可以处在链尾。其他分支的结果不算本链已完成。到新的 user/assistant 轮次或 compaction 就停止，不修旧批次。重复修复逐字节不变，parent 环有 visited 防护。文件存在不完整 JSON 时记录检查失败并保留原字节，不尝试截断重写。

### R08：重启命令失败后仍发成功通知

原先 catch 后继续探活，旧服务仍响应便会发送成功消息、删除快照。

现在命令失败即终止接力，保留快照，不发送恢复/成功 prompt。

### R09：共享快照被替换后恢复 foreign 会话

原先重启后重新读取共享路径，另一 daemon 写入 foreign 会话就会改变恢复对象。

现在恢复使用本次捕获的内存快照；快照附加随机 runId，清理前比较磁盘内容与本次写入内容，已被替换的快照保留。替换后仍只恢复原收件人，不删除 foreign 快照。

这修复了给出的重定向/误清理反例，没有建立跨进程事务或全局重启互斥：比较与 unlink 之间仍有竞争窗口；全局路径被覆盖后也不保证旧 daemon 的失败快照另有持久副本。严格多 daemon 协议需要独立的锁/每次运行快照设计，本次不据 R09 通过宣称它已被证明。

### R11：running census 失败仍继续重启

现在初次清点网络错误、非成功 HTTP、无法解析/格式错误的 ID 清单，以及读取清点会话状态的 HTTP/网络错误均终止重启。正常 running ID 去重。已明确报告活跃子代理的父会话仍有兜底纳入路径。

### 恢复 session header 身份

三个扩展入口统一从 `ctx.sessionManager.getSessionId()` 获取 caller 身份；SessionManager 本身从 header.id 加载它，文件重命名不会改变身份。兼容兜底使用 manager 的 getSessionFile，再调用原 Rust 文件名 helper。官方上下文无需存在 ctx.sessionFile。

daemon 保留 running 清单提供的 API 路由 ID，同时用 state.sessionId 辨认 caller；父会话兜底路径也作相同判断，避免 header 身份与路由别名不同导致 caller 收到普通后台恢复消息。

## R10：初始错误不变量与协议反例证据

当时失败名为 `R10 lost acknowledgments cannot enqueue the same recovery prompt twice`，`accepted.length` 为 **2**，原断言要求 **1**。该 exactly-once 命题在所用协议模型下是假不变量；以下保留当时定位依据。

测试的执行轨迹是：第一次 POST 已将 URL 放入 accepted，然后抛 `simulated lost ACK after enqueue`；客户端捕获异常后依原恢复协议重试，第二次成功，再放入 accepted。这不是简单的请求次数 bug：同一个客户端异常也可能发生在服务端入队之前，客户端无法据此判断应不应该重试。

测试替身没有实现请求去重协议，也不按请求 key 去重。只给客户端加一个 key 仍不能让这条性质成立。停止异常重试、把未知结果当成功，或假称已经恢复，会破坏现有网络失败重试和确认后清理快照的协议。`history-properties` 还明确要求网络错误后能继续尝试、最多三次。

因此该子代理当时保留原断言失败及重试语义，未自行修改共享测试。主会话最终将 R10 改为可执行协议反例，断言重复投递 **2 次**并通过，保留了这条故障轨迹。要保证 ACK 丢失后也只入队一次，仍需定义并实现服务端持久去重/可查询的投递确认协议；本轮未修复服务端幂等。HTTP/RPC 请求相关性 ID 本身不足以证明入队幂等。

## 子代理当时的定向验证

只运行名称过滤的宿主替身测试：

```sh
node --check plugins/d-restart/scripts/d-restart.mjs
node --test --test-name-pattern='^(d-restart/|R[0-9]{2} )' \
  tests/history-properties.mjs tests/invariant-properties.mjs
```

该阶段修复后 22 项，**21 pass、1 fail（当时旧断言的 R10）**。R03/R04/R05/R08/R09/R11 和历史活动链反例全部通过；原有快照失败保留、就绪超时、followUp、退避、父子代理恢复、别名和脚本定位性质均通过。此处保留历史计数，不代表 release 当前失败数。

另以 stdin 执行 `node --input-type=module --test-name-pattern='^restart-fix/'`，从共享 history 测试只读提取原 host/restartHost，使用原源码与内存 fs/fetch/时钟/exec 替身，未落盘或编辑测试。6 项全部通过：

- 378 组 batch：1–6 个调用的全部完成子集，分别组合无 LF、LF、CRLF；含链尾 session_info、非活动分支结果，检查完整活动链、原字节前缀和二次幂等。
- 不完整 JSON 尾部、parent 环、新 user/assistant 轮次、compaction 不被重写。
- manager 返回 header 身份，文件名身份不同且 ctx.sessionFile 不存在时，命令、工具、裸重启拦截三个入口均传 header caller。
- 快照在模拟 restart 时被 foreign 替换，只恢复本次会话，foreign 文件仍保留。
- census HTTP 失败、非法清单、逐会话 HTTP 失败均不执行重启。
- 重复路由 ID 只投递一次，正常路径及子代理父会话兜底均按 header 身份识别 caller。

未验证真实 CGroup 生存、真实服务重启、HTTP 入队持久化、Pi 对已载入会话的重放和并发写文件。这些集成边界不能由内存替身测试替代。子会话的原 8192-byte header 扫描与 30 分钟选择范围没有扩张。

## 主会话最终统一状态

主会话统一 native build 通过，release 完整 `npm test` 再跑为 **164 total / 157 pass / 0 fail / 7 skip**，见 [regression.json](regression.json)；release binary SHA-256 为 `6c4e7e90c3785213b0d09bbdd5960180049b81b15e4c914b4c03fa5ac6b988d0`。performance-properties 报告 **2166 deterministic calls**。本次文档整理未重跑构建或测试；上述 21/22 及 stdin 6 项均为子代理当时的定向结果。

当前 R10 名称为 `protocol counterexample: lost acknowledgments permit duplicate recovery delivery`，`assert.equal(h.accepted.length, 2)` 并检查两次内容相同。通过表示原 exactly-once 不变量已被可执行反例否定，没有实现服务端去重；不能写成“ACK 丢失重复恢复已修复”。

[package-verification.json](package-verification.json) 记录 core **1.0.2** 及消费者 patch bump 后 **13 包独立 npm pack + install 检查通过**；这不补齐真实 Pi/HTTP/systemd 的七项 skip，也不表示发布完成。完整边界与性能证据归属见[最终报告](报告.md)。
