# auto-name / sol-pi-stats 宿主修复

本文主体记录子代理**当时的定向修复与验证**；中间产物指纹、未构建说明和限定测试结果均属于该阶段。主会话此后已统一 native build 通过，`npm test` 为 **164 total / 157 pass / 0 fail / 7 skip**，performance-properties 为 **2166 deterministic calls**。最终状态见末节及[最终报告](报告.md)。

本轮只编辑 `extensions/auto-name/index.ts`、`extensions/sol-pi-stats/index.ts`，新增本文件。已阅读 `tests/history-properties.mjs`、`tests/invariant-properties.mjs` 的对应性质，以及 `history-properties.md`、`invariants.md` 的报告。没有修改 Rust、共享测试、包清单或其他 agent 的文件，没有运行整库测试、build、commit 或 publish。

## 问题与修复

### auto-name：异步请求不能带着旧状态整图覆盖

原流程在 `agent_settled` 开始时读取整个 StateMap，随后依次等待端口探测、POST、响应 JSON，再写回最初那份图。A/B 可以通过按会话锁并行请求，但最后写回者会删除另一个请求已保存的会话状态。修复前实测历史性质 `auto-name/concurrent-session-state-survives-both-completions` 失败，规范性质 A08 同样失败。

现在每次保存同步重读文件，只更新当前 sessionId，保留文件中最新的其他会话条目。保存还比较当前会话的 count、at、name、pinned 与请求开始时的预期状态：发生变化就放弃迟到写入；已 pinned 的条目不再被自动更新。这样既不会把旧图写回，也不会因合并顺序把本次正常成功的新结果丢掉。同会话按原有 `inFlight` 去重，不同会话仍能并行请求。

所有写入入口都走相同保存函数：agent_start 临时名、settled 补名、手动钉住、HTTP 失败、相似标题锚定、正常成功。HTTP 失败保留 count 基线并更新时间；空白候选标题同样按失败处理。已钉住但标题为空时，agent_start 也跳过自动设名。agent_start 与 settled 采用一致的 PI_SESSION_ID 优先级。

端口探测后、POST/响应 JSON 后还检查状态和当前标题。若能观察到请求期间的手动改名，就钉住并停止后续本地命名操作；同会话已有更新时放弃旧请求的本地写入。

### 实际宿主调用与标题锚定

只读追踪了现有 Pi 安装的真实实现：

- `dist/core/extensions/runner.js:createContext` 的 sessionManager、ui、model 是带 `assertActive` 的 getter；`emit` 会 await 扩展处理函数。
- `dist/core/extensions/loader.js` 的 `setSessionName` 转到 runtime；`dist/core/agent-session.js:setSessionName` 同步追加 session_info，再发出变更事件。
- pi-web `.next/server/app/api/sessions/[id]/auto-name/route.js` 的 POST 会等待会话就绪、等待模型生成，然后直接调用 `inner.setSessionName(candidate)`，最后返回 JSON。返回成功前会话名已经改变。

因此，响应里的候选标题出现在当前会话名中时不能被当成手工改名。相似标题锚定也必须读取响应后的实际标题再决定是否恢复旧名。原分支只看请求前的 currentName，真实端点改过标题后可能不恢复；本轮一起修正，并用模拟“宿主已应用候选名”的行为检查验证。

上述追踪没有请求真实端点或调用真实模型，没有改动安装层文件。

### sol-pi-stats：缓存 ledger，价格随当前模型读取

原缓存把 ledger 和模型价格一起封装为 inputJson，仅以文件 size/mtime 判断命中。因此 ledger 未变时切换模型价格仍使用旧价。现在缓存只保存 ledger 文本；每次 collect 都读取当前模型的 input、cacheRead 价格重新封装，价格变化不触发重复读取 ledger。

渲染始终调用 `ctx.ui.setStatus(KEY, text || undefined)`。ledger 为空、token 汇总为零、文件不可读或缺少会话信息时会清掉旧状态。保持同步事件驱动和异常静默，没有新增定时器或 await；失效上下文仍由原有 catch 收敛。RPC 的 setStatus 支持 string/undefined，undefined 用于清除该 key。

## 子代理当时的定向验证

环境为 Node v26.15.0，使用现成 native 产物，未构建。限定测试使用同一个显式模块路径：

```sh
cd /home/duanz/projects/D-Hub
DHUB_NATIVE_MODULE=./native/pi-rust-core/pi_rust_core.linux-x64-gnu.node \
  node --test --test-reporter=spec \
  --test-name-pattern='^A08 |^S0[45] ' tests/invariant-properties.mjs

DHUB_NATIVE_MODULE=./native/pi-rust-core/pi_rust_core.linux-x64-gnu.node \
  node --test --test-reporter=spec \
  --test-name-pattern='^(auto-name/(settled|manual|default|similar-title|single-flight|concurrent|debounce)|sol-pi-stats/stale)' \
  tests/history-properties.mjs

git diff --check -- extensions/auto-name/index.ts extensions/sol-pi-stats/index.ts
```

- 修复前：A08、S04、S05 为 0/3 通过；历史限定宿主性质为 7/8 通过，失败项是跨会话状态保留。断言与真实故障一致，没有发现需要更改预期的不合理测试。
- 修复后：上述规范性质 3/3 通过，历史宿主性质 8/8 通过。包括首轮补名、默认三条阈值、失败不推进基线、持久钉住、相似标题保留、按会话并行、并发状态保留、异常释放锁、节流和 stale 上下文静默。
- 额外通过 stdin 执行 18 项 `host-fix/` 定向行为检查，执行真实 TS 转译后的入口，注入内存文件系统和受控 HTTP promise，调用现成 native。没有写入或修改共享测试。覆盖两种 A/B 完成顺序及成功/失败交错；其他会话补名/钉住；同会话较新结果或 pinned 在迟到成功/失败时保留；端口探测和 POST 期间的可观察手工改名；宿主先应用候选名后的锚定恢复；钉住后空标题；空白候选；价格变化只读一次 ledger 且金额明细刷新；空文件、缺文件、无会话时清除状态。这些检查未留成独立测试文件，长期回归入口为上面的共享性质。
- `git diff --check` 通过。未运行原生其他性质、整库测试或 build，不能将本轮结果解读为整库通过。

所测 native 文件 SHA-256：

```text
6ee6337286ee6cb966e3b5c61e2b532c49f01d3c385762a107946d6059d9ea6b
```

## 遗留边界

1. **同步重读合并不是跨进程事务。** 在同一 JS 事件循环中，重读、比较和写回之间没有 await，已消除测试展示的跨异步边界旧图覆盖。多个进程/worker 恰好同时进入 read-modify-write 仍可能竞争；本轮没有增加跨进程文件锁或原子替换，也未验证进程崩溃时的文件完整性。原 loadState 读到坏 JSON 时返回空图的行为仍存在。状态比较也没有持久版本号，不能检测值完全恢复原样的 ABA。
2. **POST 服务端的手动改名竞态仍有边界。** 端点在模型完成后无条件设置标题。如果用户在模型等待期间改名，而服务端又在响应前覆盖掉手动名，扩展只看到返回的候选名，无法判断曾发生手动改名。本轮保留可观察的手工改名与文件中的 pinned，但无法给服务端提供条件写入语义。解决整个竞态需修改端点或增加标题版本/改名来源协议，超出本轮两个源码文件范围。手动设置成恰好相同的标题同样不可从值比较识别。
3. **ledger 的 size+mtime 仍是缓存假设。** 相同长度改写并保留 mtime 可能读到旧内容；本轮只拆开价格与文件缓存，没有增加内容指纹或缓存淘汰机制。
4. **真实集成与 native 语义另验。** 没有真实 Pi 重载、多 RPC 进程同时落盘、真实 HTTP/模型或浏览器状态栏验证。审查报告中的 Rust Unicode、数值转换和金额舍入性质不在本轮宿主修复内，也未以修改断言隐藏这些问题。

工作树开始时已有其他 agent 的源码、Rust、包清单和测试改动；该子代理没有回滚或覆盖这些文件。当时交付为上述两个源码文件的补丁和本报告，尚未安装或发布。

## 主会话最终统一状态

主会话已统一 native build 通过；最终 `npm test` 为 **164 total / 157 pass / 0 fail / 7 skip**，performance-properties 为 **2166 deterministic calls**。上面的 3/3、8/8 与临时 stdin 18 项均是子代理当时验证，不是另外一份整库最终验收，也不能与 164 相加。

最终性能候选与 release 回归指纹一致，见 [benchmark.json](benchmark.json) 和 [regression.json](regression.json)：`6c4e7e90c3785213b0d09bbdd5960180049b81b15e4c914b4c03fa5ac6b988d0`；正文 `6ee63372…` 仅标识子代理当时产物。此次文档整理未重跑构建或测试。13 包独立 pack/install 已通过，core 为 1.0.2；生产包仅携带 `linux-x64-gnu.node`，当前发布/验收限定 **Linux x64 GNU**，macOS、arm64、musl、Windows 目前不可加载，不能称为跨平台。

七项真实集成继续 skip。独立审查补充确认：auto-name 重读合并只解决**同进程 await 交错**，跨 Pi/RPC 进程仍无文件事务；两个进程持旧图分别写回的源码交错仍可能丢失整图条目或 pinned 状态，不能声称跨进程并发安全。这是源码反例边界，未宣称执行了真实多进程故障测试；宿主替身通过也没有证明服务端标题竞态已解决。完整性能、平台与并发边界见[最终报告](报告.md)。
