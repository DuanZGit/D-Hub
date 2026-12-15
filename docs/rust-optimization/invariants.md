# 12 个 Pi 包：隐含不变量、证明边界与反例

本轮最终仍不能支持“安全删除一半运行时代码”：统一口径为 `c5f4fae` 的 **6309 → 6419 行，增长 1.7435%**。主会话统一 native build 通过，`npm test` 为 **164 total / 157 pass / 0 fail / 7 skip**，performance-properties 为 **2166 deterministic calls**。本文保留初始审计的 **58 项：29 通过、29 失败**及原始反例，不能将它们读成当前候选的失败清单。最终状态和契约修订见末节及[最终报告](报告.md)；下面的人工数学证明仍只针对写明前提的局部算法。

## 范围与复现

初始审计子任务只写入 `tests/invariant-properties.mjs` 和本文件，当时运行时代码只读，没有删除、构建、安装依赖、发布、提交或真实重启。下文的测试身份、逐包反例和删减候选均保留该阶段观察；后续运行时修复及统一构建由主会话完成。此次文档整理仅修改指定目录下 Markdown。

12 个包为 `auto-name`、`d-live`、`d-split`、`d-usage`、`goal-guard`、`pi-cmd-guard`、`pi-web-patch-keeper`、`skill-search`、`skill-trigger`、`sol-pi-stats`、`webshare`，以及 `plugins/d-restart`。共同边界是 `native/pi-rust-core`。初审曾按这 12 包的入口、d-usage 三个辅助 TS 文件及前端资产、重启脚本、Rust src 共 30 个运行时文件统计为 **7,994 行**；该口径含前端资产，只作历史记录。最终统一口径为 `extensions/`、`plugins/`、`native/` 的 `.ts`、`.rs`、`.js`、`.mjs`，排除 `assets`、测试和文档；相对 `c5f4fae` 为 **6309 → 6419**，不能与初审分母混算。

测试只使用 Node 内置模块；TypeScript 隔离测试使用内置 `stripTypeScriptTypes`，本轮 Node 为 `v26.15.0`。生成器固定 seed `0x5eedc0de`，每组独立派生。Rust HashMap 自带的随机哈希种子不由该 seed 控制，U04 因此重复建立 24 次映射，检验其输入顺序契约。

```bash
cd /home/duanz/projects/D-Hub
ulimit -c 0
node --test --test-reporter=spec tests/invariant-properties.mjs

# 显式切换待测基线：相对路径按仓库根解析，也接受绝对路径或可 require 的包名。
DHUB_NATIVE_MODULE=./native/pi-rust-core/pi_rust_core.linux-x64-gnu.node \
  node --test --test-reporter=spec tests/invariant-properties.mjs

# 单独查看一个反例或一个证明对应的性质。
node --test --test-name-pattern='^R03 ' tests/invariant-properties.mjs
```

初始审计完整运行返回非零退出码；当时没有 TODO、skip 或允许失败开关。A09 特意断言一个三角不等式反例成立，它验证的是“Dice 距离不构成度量”。最终 R10 同样改为可执行协议反例，断言重复投递 2 次；U03 明确区分可表示总量与应抛错的溢出，修订理由见末节。`DHUB_NATIVE_MODULE` 选择被测实现，不会编译它，也不把两个 Rust 构建互相一致当作与 JavaScript 等价的证明。旧 JS 的语义依据是提交 `38ff26f` 中对应实现，另用 JS 内置 `Number`、`trim`、正则与 `toFixed` 作小型参考。

初始审计实测身份（不是最终候选指纹）：

- 该子任务当时末次复跑 Native artifact SHA-256：`6ee6337286ee6cb966e3b5c61e2b532c49f01d3c385762a107946d6059d9ea6b`。验收期间并行任务替换了初测 artifact（原 SHA-256 为 `df3a10be6729224e221c29d7ca468cbad9d28b3963a84a5e28d2fb3cc67d1a55`）；本轮没有执行构建。显式使用 `DHUB_NATIVE_MODULE` 对新 artifact 完整复跑，仍为 29 pass、29 fail。复跑前后核对 artifact、恢复脚本及两个隔离测试入口的哈希，期间没有变化。
- Rust src 组合 SHA-256：`10add34b1f9b1ba44391cdc655c16b3b173cb9ecd5df56c31f8a612b90ce7f55`。组合方式是文件名排序后，依次输入文件名、NUL、原文件字节。
- 重启脚本 SHA-256：`62eb8f548087d31d3a2288385b2659b88fb6baa6132046f10eb13d2243219112`。
- `META` 每次打印实际 Node、seed、模块位置和指纹。源码指纹与二进制指纹一起记录，不能证明该二进制由这些源码构建；本轮授权禁止构建。

Node/Rust 性质调用真实 `.node`。可能 panic 的调用和循环图用带 4 秒超时的独立 Node 子进程。恢复测试执行实际脚本函数，剔除顶层 `main()`，文件系统、时钟、HTTP 和命令执行均替换为显式的内存桩。真实会话、服务及公网入口没有参与测试；恢复测试的结论限定于这些受控故障模型。

## 局部数学证明

以下是人工、带前提的算法证明，没有使用证明助手；不宣称整个插件或 FFI 已经获得形式化验证。库函数终止、分配成功、标准库契约以及 I/O 最终返回，都必须作为相应证明的前提。

### F1：goal JSON 转义的往返正确性

对象为 `native/pi-rust-core/src/goal_guard.rs::escape_json`。前提：输入已经是有限的 Rust Unicode scalar 字符串，且分配成功。对每个 scalar，普通字符原样保留，双引号、反斜线与控制字符映射到 JSON 规定的转义，U+0000..U+001F 的其余字符映射到四位十六进制转义。每个输出片段均被 JSON 字符串解析器解码成对应的一个原字符；对输入长度作归纳，拼接片段的解析结果等于原串。因此 `parse_command` 返回可解析 JSON，`set` 分支的 goal 等于 Rust trim 后的输入。G01 检查控制字符和组合输入。

这个命题没有证明 Rust trim 与 JS trim 相同；G02 的 BOM 反例否定该扩张。`build_prompt` 的前缀保留由字符串拼接定义直接成立，G03 检查。文本被拼入提示也不能推出模型必然服从目标。

### F2：session parent 回溯在环图中终止

对象为 `d_split.rs::d_split_chain_indices`。前提：有限节点数组，解析、HashMap/HashSet 操作及分配终止；有效 ID 为非空字符串。令 U 为最后一次覆盖后的唯一有效 ID 数。

循环不变量：`seen` 恰好包含已加入反向路径的 ID；路径索引均在输入数组内，并指向该 ID 最后出现的节点。查不到节点或遇到 seen 成员立即退出；否则插入一个新 ID、增加一个索引。每次成功迭代使自然数变元 `U - |seen|` 严格减少。因此成功迭代最多 U 次，不会在自环或多节点环上无限走。反转只改变顺序，不破坏唯一性或索引合法性。相邻输出节点仍满足后者的 parent 指向前者。D01/D02 是有限运行验证。

“会终止”不能推出“找到了无环、以 null 为根的合法 session”。最小反例 `[{id:'a',parentId:'a'}]` 返回 `[0]`，其首节点仍指向自身。重复 ID 采用后写覆盖语义；它不证明原文件的 ID 唯一。

### F3：cut ordinal 不会因溢出解析成另一个有效序号

对象为 `d_split.rs::d_split_resolve_cut`。前提：有限数组，`user` 已归一化为布尔值。用户索引表只含真实输入索引。正十进制去前导零后，`parse::<usize>` 和 `checked_sub(1)` 失败均返回 unresolved；成功后还需通过 `users.get` 的边界检查。因此返回的 ordinal index 必须是第 n 个用户节点，无法经整数回绕变成较小的有效索引。D03 包含 500 位序号。

数字形状 ID 的歧义是既定优先级：输入 `'1'` 按用户序号解释，即使节点 ID 也叫 `'1'`。该行为不能用于证明任意字符串 ID 都可按原值访问。

### F4：ranking 得分有限且本实现的同分排序稳定

对象为 `skill_search.rs`。前提：有限且可解析的 scalar JSON、字符串字段，64 位 usize，分配成功；所审查的 IDF、长度惩罚、加权公式不变；f64 使用 IEEE 754 最近值、同距取偶数舍入，Rust `sort_by` 满足稳定排序契约。

设记录数 N>0、词项数 T、文档频率 0≤df≤N。`idf=ln(1+N/(1+df))` 为有限正数，且不超过 `ln(1+N)`。描述长度使用 UTF-16 单元数。长度均非负，平均长度与每个文档长度在公式中分别下限钳制为 1。长度惩罚分母至少 `1.2×0.25+1=1.3`，故 `0<penalty≤2.2/1.3`。按实数算术，得分公式的上界为：

```text
40 + 8 T ln(1+N) + 1.5 × (2.2/1.3) × 4 ln(1+N)
```

不能把这个实数等式上界直接当成 f64 的逐位等式。排除浮点溢出可用更松的机器界限：每个长度转成 f64 不超过 2^64；长度累加若到达 2^128，该处半 ULP 已大于任一增量，最近值舍入不会再令它增长，单步也不可能从该阈值以下跳过 2^129。因此平均长度始终有限。IDF 保守界取 45；长度惩罚分母至少为 1，故惩罚保守界取 3。每项名称增量≤360，最终四项描述增量总计≤810，均小于 1024。得分累加若到达 2^66，半 ULP 已大于这些增量，同理不可能跨过 2^67，更不可能达到 f64 溢出量级。各除数严格为正，故这些中间量不会产生 NaN 或 Infinity。正分过滤后，有限分数具有可比较关系，稳定排序使完全相同分数的记录保持扫描顺序。截取后条数≤limit，保留的是原记录对象。K01/K02 验证这些可观察后果。这里证明的是有限性；加法停滞本身也说明任意大 corpus 上不能假设实数公式与机器得分精确相等。

这个证明不覆盖含孤立 surrogate 的 JSON（K03），不证明扫描顺序在文件系统上稳定，也不证明 `Math.log` 与 Rust `ln` 在近乎同分时逐位相同。没有跨语言任意近分输入的排序等价证明。NAPI 的 u32 参数也不等于 JS 任意 Number；测试生成的 limit 都是显式非负整数。

### F5：d-split 的 scalar 截断不会制造半个 surrogate

对象为 `d_split.rs::one_line`。前提：有效 Rust 字符串，有限 max。循环逐个 scalar 遍历，每个宽度为 1 或 2 个 UTF-16 单元，仅在累计宽度≤max 时加入。归纳得 prefix 是原清理串的完整 scalar 前缀，UTF-16 长度≤max；发生截断才加一个单元的省略号，输出长度≤max+1。有限字符遍历保证终止。D04 包含跨 surrogate pair 的边界，D05 检查时间轴后 k 行。

这是一项明确的 scalar 安全契约。`JS.slice(0,1)` 可以产生 emoji 的半个 surrogate，Rust 字符串无法原样承载它；“逐码元完全相同”与“输出始终为合法 scalar 字符串”在该输入上不能同时成立。不能把 d-split 的完整 scalar 截断与 auto-name 的 lossy 截断都统称为“兼容”。

### F6：归一化后的 bigram Dice 有界、对称

对象为 `auto_name.rs::similarity` 的 bigram 核心。前提：已经得到两个有限 UTF-16 序列，计数与长度加法不溢出。对于每种 bigram g，交集计数 `min(A_g,B_g)` 对称，且总交集 I 满足 `0≤I≤min(m-1,n-1)`。非空分母 D=(m-1)+(n-1) 时，`0≤2I≤D`，故 `0≤2I/D≤1`；零分母和空归一化串按代码返回 0，相同非空序列提前返回 1。A06 运行验证这些性质。

该证明与归一化选了哪些字符无关，因而不能证明 JS/Rust 的归一化等价；A07 给出反例。也不能把 `1-similarity` 当作满足三角不等式的距离：`ab → abc → bc` 两段距离各为 1/3，而 `ab → bc` 距离为 1，A09 验证该反例。

### F7：有界非负整数用量的守恒

对象为 `d_usage.rs` 的 Magpie 聚合。前提：输入已归一化，token 字段为非负整数，每个参与累加的总和≤2^53，日期分组已确定，routing 行单独计数。初始各桶为 0；每个非 routing 行给全局与相应分组加入同一组数。对处理行数归纳可得总 token=input+output+cacheRead+cacheWrite，分组总数守恒；在这个整数范围内 f64 加法精确。缓存分母明确为 input+cacheRead+cacheWrite，不包含 output。U02 覆盖这些等式；U01 覆盖 quota 的 [0,1] clamp 和窗口顺序。

放宽到“每个输入单独有限”不足以证明总和有限，U03 否定；允许负数也不能推出缓存命中率在 [0,100]。Top-8 截断后，所有 provider/model 结果的总和通常不再等于全局总和，U02 故意只生成最多四个 provider 来检查完整分组。

### F8：单个 dangling toolCall 的受限修复幂等

对象为 `plugins/d-restart/scripts/d-restart.mjs::fixDanglingToolCall`。前提：文件是有效 JSONL、末尾有 LF、最后记录为一个仅含一个 toolCall 的 assistant、生成 ID 新鲜、没有并发写、append 成功。首次调用追加一个 parent 指向 assistant 的 toolResult；第二次调用读到最后角色为 toolResult，不进入追加分支。因此文件在第二次调用后逐字节不变，且最后叶路径包含唯一补结果。R02 检查。

R03/R04/R05 分别去掉单调用、末尾 LF、尾部仍为 assistant 的前提，得到实际反例。这个局部证明不支持“任意中断现场都能恢复”。

### F9：恢复重试有界，但不蕴含 exactly-once

对象为 `deliverWithRetry`。前提：每次 await 最终成功或抛错。循环次数由长度为 3 的 delays 数组限定，最多三次 POST，首个成功 HTTP 响应提前返回。快照清理位于所有恢复循环之后，已计入 failed 或 readiness 超时的执行不会进入成功清理路径，前提是本进程没有被杀、状态文件没有被其他进程替换。R06/R07 运行验证这些路径。

接收方已入队而响应丢失时，第二次 POST 仍可再入队；R10 是端点不提供额外去重保证时的最小故障模型。因此有重试并不证明“恰好恢复一次”，HTTP 2xx 也不能证明任务已执行完。

### F10：重复 port resolver 可合并的条件等价

对象为 `extensions/auto-name/index.ts:86` 和 `extensions/d-split/index.ts:209` 的 `resolvePort`。前提：传入相同 sessionId、相同有序端口列表，fetch/AbortSignal 不观察调用文件或反射函数源码。两者逐项构造同一 URL、使用同一 3000ms 超时，串行 await；异常或非 ok 继续，首个 ok 返回该端口，否则 null。对候选端口位置归纳，两个函数产生相同请求轨迹和返回值。X01 用实际提取的两个函数验证正常、失败、抛错及完全不可达的四组轨迹。有限轨迹验证不是这个归纳证明本身。

## 逐包不变量、信任边界和最小反例

表中“通过”“失败”“反例”如未特别说明，均指上面初审指纹的测试对象及当时源码；它们作为原始证据保留，不表示最终候选仍失败或源码仍相同。表外的源码推演明确单列，不作为实测故障计数。最终统一结果和 A05/U03/R10 等契约的解释见末节。

### 1. goal-guard

源：`extensions/goal-guard/index.ts`、`native/pi-rust-core/src/goal_guard.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| 参数到 JSON 不破坏控制字符、引号和反斜线 | 有限 scalar 域由 F1 证明 | G01 通过 |
| JS 用户输入 trim 与 Rust trim 相同 | `\uFEFFclear\uFEFF` 被识别为 set，JS 为 clear | G02 失败 |
| 插入目标时原 systemPrompt 前缀保留 | 字符串拼接定义；不涉及模型行为 | G03 通过 |

目标保存在模块级 `goal`，事件没有按 sessionId 索引。会话隔离依赖加载器为每个会话提供隔离的模块状态。源码层反例：若两个会话共享同一模块，A 设置目标后 B 的 `before_agent_start` 读到同一值；没有在真实 Pi 加载器上验证这个前提，不能据此断言当前部署一定串会话。

### 2. auto-name

源：`extensions/auto-name/index.ts`、`native/pi-rust-core/src/auto_name.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| 只有含文本的 user message 计数；拼接计数可加 | 对独立过滤谓词逐项求和；图片不贡献文本 | A01 通过 |
| 一条异常字符串不抹掉其他用户消息 | `[user('valid'), user('\uD800')]` 使整体 serde 解析失败，实际计数 0，应为 2 | A02 失败 |
| whitespace-only 判定沿用 JS | `user('\uFEFF')` 实际计数 1，应为 0 | A03 失败 |
| 不截断时保留有效 scalar 内容，跳过短 slash 指令 | 完整字符串直接返回 | A04 通过 |
| 有效 emoji 截断不凭空产生 U+FFFD | `quickName([user('😀x')],1)` 返回 `�…` | A05 失败 |
| Dice 分数有限、对称、在 [0,1] | F6；空归一化串的自相似为 0 | A06 通过 |
| JS 与 Rust 归一化等价 | `a\u200Db` 与 `ab`：旧 JS bigram 无交集，Rust 直接归一成相同串，返回 1 | A07 失败 |
| 不同 session 异步完成后，状态文件同时保留双方 | A、B 都先 load `{}`，跨 await 后各写自己快照；末次写覆盖前次 | A08 失败 |
| 该相似度可当 metric distance | F6 中 `ab,abc,bc` 为反例 | A09 通过反例见证 |

A05 的 API 最小输入用 limit=1；生产默认 limit=24 同样可触发：23 个 `a` 后接 `😀x`，第 24 个 UTF-16 单元恰好落在 pair 中间。测试同时列出该用例，但同一性质在第一个失败断言后即停止。

`inFlight` 只保证同一模块实例内的同一 session 不重入；它不是文件锁。手动 pinning 还依赖“手动改名恰好等于上次自动标题”不会发生，否则从值相等无法判断改名来源。这是观测信息不足的反例，不是 similarity 算法能解决的问题。

### 3. d-split

源：`extensions/d-split/index.ts`、`native/pi-rust-core/src/d_split.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| 回溯环图会终止、索引有效且无重复 | F2；不保证输入树合法 | D01 通过 |
| 重复 ID 的选择一致 | 最后一次覆盖；无匹配叶返回空 | D02 通过 |
| ordinal 不溢出，返回真实 user index | F3；数字 ID 按序号优先 | D03 通过 |
| 摘要按 UTF-16 上限但不劈开 scalar | F5；它与 JS 裸 slice 在 pair 中间有意不同 | D04 通过 |
| timeline 后 k 行保持原编号 | 先编号后截尾；k=0 输出空 | D05 通过 |

拆分后 parent 完整性的条件证明：输入 chain 已唯一且每个非首节点指向前一节点；注入 fresh note 为 null 根，首节点改指 note，其他节点顺序保留。按新数组位置作为 rank，每条 parent 边均指向更小 rank，因此 A、B 各自无环；B 中指向分段外的 `firstKeptEntryId` 改指 note，便不会悬空。该证明依赖原 chain 的相邻边性质、有效引用以及 fresh ID；没有对全部写文件、HTTP 唤醒与 compaction 重放做集成验证。

`shortId` 的绝对终止也有隐藏前提“随机源最终给出未占用 ID”。反例是随机源永远返回某个已占用的 8 位 ID；`for(;;)` 会永远重试。因此只能在随机源公平等额外假设下讨论概率终止，不能给无条件终止证明。A 写完、B 写失败时没有跨文件事务，留下单边结果是另一条源码故障轨迹；未向真实文件系统注入故障。

### 4. d-live

源：`extensions/d-live/index.ts`、`native/pi-rust-core/src/d_live.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| BMP 无分隔文本以正 limit 分割，不丢文字，每行≤limit+1 | 每轮消费至少一个 BMP 单元；末尾可能加句号 | L01 通过 |
| 公共 native API 对任意有效 Unicode 和 limit 均不 abort | `dLiveSplitLong('😀',1)`：prefix 为空，对空 slice 取 `[..=0]`，SIGABRT | L02 失败 |
| 超过 26 单元仍保留最后 25 单元内容 | 27 个 `甲` 实际只剩 `…。` | L03 失败 |
| 取最后一句与旧 JS 相同 | `前面的句子。现在检查恢复链路` 实际保留两句，旧 JS 只取尾句 | L04 失败 |
| 噪音标记 acp 名称边界一致 | `<acpfoo ordinary text` 被错误识别为 noise，旧 `/\b/` 不匹配 | L05 失败 |
| 短中文文件名描述确定且保留对象 | `/fixture/中文.ts` → `看一眼 中文` | L06 通过 |

L02 发生在公共 `.node` API；当前 TS `splitLong` 默认传 22，没有证明 limit=1 可从该默认 UI 路径到达。不能把这个 API 崩溃直接描述为“默认每次字幕都会崩”。L03 的根因是 `suffix_utf16` 使用 scan：当首字符位于 skip 之前就返回 None，迭代器立即终止，后面的合法 suffix 无机会输出。

SSE 会话路由的“严格隔离”也有明确反例轨迹：仅一个 client 时 `solo=true`，sid 不同仍发给它；多 client 时 unknown sid 也不按真实会话过滤。这些是代码中的显式退化策略，不能作为认证或隐私隔离保证。owner 心跳和去重还依赖系统时钟前进；时钟回拨会延长 TTL。尚未做真实浏览器 SSE 集成测试。

### 5. d-usage

源：`extensions/d-usage/index.ts`、`src/collector.ts`、`src/injector.ts`、`src/pi-web-locator.ts`、前端资产、`native/pi-rust-core/src/d_usage.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| quota 分数有限且 clamp 至 [0,100]，同窗口不重排 | clamp/乘法/稳定排序；summary min 来自同一桶集 | U01 通过 |
| routing 不混入业务 token，总量按已归一化非负整数守恒 | F7 | U02 通过 |
| 每字段有限足以保证累计有限 | 一行 input=output=`Number.MAX_VALUE`，total 序列化成 null | U03 失败 |
| 同分 provider 保持首次出现顺序 | 两行 z、a，各 1 token；HashMap 导出后可返回 a、z | U04 失败 |

U03 同时否定过强的“任何有限输入都得到有限输出”，它不是声称 JS 对该溢出输入一定表现不同。负 token、超过安全整数范围、字段转换是否接受字符串，需要与业务输入 schema 分开约束。

collector 到 native 之间的日期、排序和数值归一化是信任边界。反向 JSONL 扫描遇到足够旧的时间就 break，隐含日志按时间追加；源码反例是顺序为“新 A、旧 B、新 C”，反扫 C 后在 B 提前结束而漏掉 A。有限行级解析没有证明此输入前提。锁文件过期接管也依赖一个收集任务不会活跃超过 stale 阈值，反例是首任务超时但仍活着，第二任务接管后发生并行写。

注入器还依赖目标 pi-web 资产结构与定位锚点。若待匹配锚点出现零次或多次，不能从字符串替换推出整套页面语义正确；例如生成资产重复包含同一注入锚点即反驳“锚点必唯一”。本轮只审计这项前提，没有改写/运行注入器去触碰实际资产。上述源码故障轨迹不是 U01/U02 已执行集成验证的范围。

### 6. sol-pi-stats

源：`extensions/sol-pi-stats/index.ts`、`native/pi-rust-core/src/sol_pi_stats.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| 仅 placeholder 事件贡献量，重复包 ID 累计发送次数，坏行跳过 | 对行过滤与相同 ID 聚合；负量钳制为 0，但仍记发送 | S01 通过 |
| ledger 字段 Number 转换与旧 JS 相同 | removedTokens=`'0x10'` 应为 16，实际 status 为空 | S02 失败 |
| 金额格式化与 JS toFixed 一致 | 1M tokens × $1.125/M，JS 为 `$1.13`，Rust 为 `$1.12` | S03 失败 |
| ledger 未变时价格缓存仍反映当前模型 | 同 size/mtime，inputPrice 从 1 改 2，缓存仍是 1 | S04 失败 |
| 无数据会清掉先前 status | 先显示 10，再变 0，空 text 分支不调用 setStatus，旧状态残留 | S05 失败 |

size+mtime 也不是文件内容指纹：同长度改写并保留 mtime，内容不同仍可命中缓存。这是 cache stamp 唯一性前提的源码反例。按包 ID 的总和不必等于 avoided，因为无字符串 ID 的 placeholder 也贡献 avoided；不能把该等式当成全域守恒。

### 7. skill-search

源：`extensions/skill-search/index.ts`、`native/pi-rust-core/src/skill_search.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| 同分结果稳定，path/source/mode 及扩展字段完整返回 | F4 的稳定排序与原记录选取 | K01 通过 |
| 给定 corpus/query/整数 limit，结果确定、有限、有界 | F4；短描述与同样 term 命中比较也检查 | K02 通过 |
| 一条坏 Unicode 不吞掉整个 corpus | valid alpha 加另一条 description=`'\uD800'`，实际返回空数组 | K03 失败 |

扫描器必须把 real skill 身份归一化后去重。最初读取的实现使用 `ino + ':' + 原路径`，同 inode 的两个路径仍不同，两个软链可重复计入 corpus；并行任务已修改扫描器，不能把该旧实现结论直接套到未读取的后续修改。`HEAD_BYTES` 那个 slice 的单位是 JS UTF-16 单元而非字节，且此前已整文件读取；名字不能证明读取量有 8192 bytes 的硬上限。frontmatter 结束标记若在截断点之后会被忽略，这是头部解析域的最小结构反例。

排序稳定仅相对当前输入数组成立；文件系统枚举顺序不同会改变平分结果的顺序。返回 path 不意味着技能正文可信、更不意味着已经读取正文；formatter 的提示不能替代 read 成功的证据。

### 8. skill-trigger

源：`extensions/skill-trigger/index.ts`、`native/pi-rust-core/src/skill_trigger.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| off/read/非门禁工具优先放行；local fetch 不误拦 | 对分支条件逐一代入为有限真值表；不是通用授权证明 | T01 通过 |
| scalar 结构 JSON 规范化后保留结构 | serde 的有效 JSON 解析/编码契约；不要求对象键顺序相同 | T02 通过 |
| JS stringify 接受的孤立 surrogate 不被抹掉 | 字符串 `'\uD800'` 实际规范化为空串 | T03 失败 |

“技能已读”依赖实际成功 read，而当前观察点是 `tool_execution_start`，并按任意工具输入中的路径片段记状态。开始执行后 read 失败仍可留下“已读”状态，是成功性前提的源码反例；这不是对技能完成加载的证明。策略提示的忽略本地服务、原生 URL 判定和单个 RULES[0] 文案也应分清契约：添加第二条规则时，`some(skillRead)` 不能证明当前工具所需的那条技能已读。用户可控的提示/路径文本不是授权身份，本审查没有执行任何门禁绕过或外站请求。

### 9. pi-cmd-guard

源：`extensions/pi-cmd-guard/index.ts`、`native/pi-rust-core/src/pi_cmd_guard.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| 对固定字符串给确定结果；覆盖规则返回结构化理由 | 有限规则序列首个匹配；缓存理由不依赖命令内容 | C01 通过 |

此模块的证明对象是字符串分类。去引号投影不保留完整 shell 执行语义，良性源码见证是 `echo "甲"` 与 `echo "乙"`：被遮掉的内容长度相同，投影一致，按 echo 语义输出却不同。这只反驳“投影保留完整执行语义”，不能据此推断具体安全规则一定漏拦。正则覆盖所有变量展开、动态命令构造及 shell 语法的命题，本轮既没有证明，也没有提供可执行的安全规避反例；它超出了 C01 所验证的分类契约。

包装器只接 `tool_call` 且 toolName 为 bash，其他执行入口不在这个分类函数的保证域内。规则集的覆盖性与“选中规则的理由确定”是两项不同性质；C01 只验证后者和一条已覆盖规则。

### 10. pi-web-patch-keeper

源：`extensions/pi-web-patch-keeper/index.ts`、`native/pi-rust-core/src/pi_web_patch_keeper.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| 有限有效时间下，now 增加不会使已到期状态退回未到期 | 对固定 at 和有限非负 interval，阈值比较单调 | P01 通过 |
| 无效 interval 沿用 JS NaN 行为 | `'invalid'`：JS `Math.max(0,NaN)` 仍为 NaN，比较 false；Rust f64 max 取 0，实际 true | P02 失败 |
| at 的转换与 JS Number 相同 | at=`'0x10'`、now=100、interval=0：JS true，Rust false | P03 失败 |
| 输出解析找首个合法数字匹配 | `' 处替换已处理\n1 处替换已处理'`，Rust 只看第一个 suffix，实际 applied=0，旧 JS 为 1 | P04 失败 |

外部 apply.py 的幂等性是依赖契约，扩展没有证明它。状态在执行 apply 前写入；若 apply 失败，下次可被节流直到间隔届满，这个顺序本身就反驳“失败会立即重试”。pendingNote 在 notify 之前清空；notify 抛错时提示丢失，是通知至少一次保证的反例。并行任务已修改部分 TS，实际行为需按后续代码重新跑性质。

### 11. webshare

源：`extensions/webshare/index.ts`、`native/pi-rust-core/src/webshare.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| 返回首个固定前缀链接并在 ASCII whitespace 结束 | find 取最小位置，后续 find 取最早分隔；有限输入终止 | W01 通过 |
| URL 边界使用 JS 的全部 whitespace 语义 | 链接后接 BOM 与 tail，Rust 把 tail 也收入链接，旧 `\S+` 在 BOM 前停止 | W02 失败 |

固定前缀的 substring 不构成 URL 安全解析。分享脚本退出成功只说明子进程退出码，不证明上传内容正确或分享地址可访问。`args.trim().split(/\s+/)` 也不支持带空格路径的 shell quoting；参数 `'a b.pdf'` 会被拆成多个 argv，这是路径单参数前提的源码反例。没有执行 share、上传或删除操作。

### 12. d-restart

源：`plugins/d-restart/extensions/d-restart.ts`、`scripts/d-restart.mjs`、`native/pi-rust-core/src/d_restart.rs`。

| 隐含契约 / 信任边界 | 证明或反例 | 可执行性质 |
| --- | --- | --- |
| 常规 POSIX session 文件名取得末尾 ID | basename、去 .jsonl、末段 `_` 的确定组合 | R01 通过 |
| 单 toolCall、LF、无并发下补结果后幂等 | F8 | R02 通过 |
| 多工具的所有补结果都在最后 leaf 的 parent 链 | 两个补结果 parent 都是 assistant，最后 leaf 只能回溯出 tc1，tc0 成为兄弟分支 | R03 失败 |
| 无 LF 的尾记录仍可安全追加 | assistant JSON 与 result JSON 直接拼接，一行两个对象 | R04 失败 |
| 部分完成的一批 toolCall 能补剩余结果 | tc0 已有 result，tc1 缺失；只看最后角色导致完全不修复 | R05 失败 |
| HTTP 成功前重试，恢复使用 followUp，确认后清理 | F9 的受限路径；503、503、200 最终三次请求 | R06 通过 |
| 明确失败或服务不就绪时保留快照 | F9；只证明这两个故障分支 | R07 通过 |
| restart 命令失败不会宣告升级成功 | 命令抛错被捕获后，旧服务仍响应 ready，仍发成功恢复通知并清理 | R08 失败 |
| 快照属于本次运行，不被另一 daemon 替换 | 同一个全局快照路径被改为 foreign session 后，恢复了 foreign | R09 失败 |
| POST 的 ACK 丢失不重复入队 | 首次已入队但抛丢 ACK 异常，下一次再入队，无请求去重 key | R10 失败 |
| 清点活跃任务失败时不执行破坏性重启 | 初次 running 请求失败，仍执行 restart，空快照无法保全原任务 | R11 失败 |

R08/R09/R10/R11 在初审中给出了受控反例，不是声称真实端点一定发生相同故障或绝对没有服务器端去重。其中 **R10 的原 exactly-once 命题是假不变量**：最终测试改为断言重复入队 2 次并通过，保留了协议反例，没有修复服务端幂等。若要建立 exactly-once 保证，仍须独立提供端点幂等协议及证明。

附加恢复前提的源码反例：两个 daemon 共用一个 state 文件没有所有权标识；`findChildSessionFiles` 只读取 8192 bytes 的首段，超过这个长度的首行 header 解析不全；child 的 mtime 比 30 分钟更旧会被排除；存在文件不意味着其最后一条已经完整落盘。独立 systemd unit 的 CGroup 存活保证也不能由 detached fallback 推出；脚本没有证明 fallback 会脱离原服务的 kill 范围。execSync 没有 timeout，因此 F9 不适用于整个 daemon 的无条件终止。

## 安全删减：证据和数量

### 已确认的局部死代码

`extensions/d-live/index.ts:115–122` 的 `projectOf` 共 8 行。模块内只有声明这一次词项出现，未 export、没有调用或保存引用；仓库检索也没有消费者。函数声明体没有顶层执行副作用。在普通模块语义、没有外部源码反射/插桩依赖的前提下，删除一个不可达且不导出的函数不会改变现有运行路径。这是可审查的死代码候选，本轮未删除。

复核：

```bash
rg -n '\bprojectOf\b' extensions native plugins scripts
```

### 已证明有条件等价的重复实现

`extensions/auto-name/index.ts:86–98` 与 `extensions/d-split/index.ts:209–221` 各有 13 行 `resolvePort`，F10 给出等价条件，X01 验证提取后的请求轨迹。抽为共享 helper 可移除一份函数体，仍需计入新文件导出、imports 和包分发依赖；不能把两份 26 行都记作净删除。跨包 helper 还需确定分发归属，不能直接删掉某个包内函数令其消费者失效。

上述按初审分母计算，8 行死码加“一份重复函数体”至多 21 行，扣除新 imports 后更少，约 0.26%；当时距离 50% 所需的 3,997 行没有证据支持。这些是初审候选和历史计算，不作为最终候选的可删行数。最终统一运行时代码为 **6309 → 6419，增长 1.7435%**；[simplification.md](simplification.md) 的四文件 **1196 → 1095（减 8.4%）**仅为局部精简，整体未达删半。

### 不应据此认定可安全删除的内容

- NAPI/TS 薄包装和导出：本仓库未找到调用不能证明外部 npm 消费者不存在，ABI 和 JS API 都是信任边界；`META` 记录 23 个当前出口。
- JS/Rust 的字符处理与数值转换：A05/A07/P02/P03/S03/W02 已给反例，不能因为功能名字相近就合并为同一语义。
- cmdIntent/toolIntent/roundSummary 的相似异步调用：提示、输出过滤、fallback、超时和事件作用不同，未获得观察等价证明。
- 故障捕获、恢复快照、session parent 修补：R03–R11 表明这里本就缺少强保证，删掉分支不能以“正常路径测试通过”为证据。
- skills、文档、忽略的备份、锁文件、二进制和生成物：均不计入运行时删减，不能拿它们补到 50%。

初审当时建议先修 native API panic 与 JSONL 链路，再定 surrogate/数值兼容契约，随后处理状态并发与恢复协议；该审计子任务本身未更改实现。主会话此后统一修复并验证，最终契约及仍未覆盖的协议边界见下文。删减仍需独立的等价证据。

## 结果解释与未覆盖边界

初始审计 58 项性质：29 pass、29 fail、0 skip、0 todo。初始失败 ID 为 G02；A02/A03/A05/A07/A08；K03；L02/L03/L04/L05；U03/U04；S02/S03/S04/S05；T03；P02/P03/P04；W02；R03/R04/R05/R08/R09/R10/R11。多个失败共享根因，不能把它们直接叫作 29 个独立漏洞。这是初审统计，最终统一测试状态见下节。

这份清单列出了本轮在 12 包中识别的不变量、输入前提和故障模型，不声称已穷尽所有平台隐式行为。没有验证真实 Pi 的模块隔离、真实 HTTP 入队/持久化协议、systemd CGroup、浏览器页面、第三方 share/apply 脚本或所有生成资产。有关这些依赖的反例按源码轨迹或受控模型标识，没有把未运行的路径写成已实测。

所有普遍命题只能来自上述带前提的证明；固定 seed 的随机测试、24 次 HashMap 检查、与旧 JS 的有限样本比较都不能升级为形式化证明。后续二进制或并行源码变化后，以 META 指纹重新界定结果，再重跑相关性质。

## 主会话最终状态与契约解释

主会话统一 native build 通过，release 完整 `npm test` 再跑为 **164 total / 157 pass / 0 fail / 7 skip**，performance-properties 为 **2166 deterministic calls**。这些是整套最终结果，不是初审 58 项的重新计数；本次只整理文档，没有重跑耗时任务。[benchmark.json](benchmark.json) 与 [regression.json](regression.json) 的 release binary SHA-256 一致：`6c4e7e90c3785213b0d09bbdd5960180049b81b15e4c914b4c03fa5ac6b988d0`。[package-verification.json](package-verification.json) 记录 core **1.0.2** 及消费者 patch bump 后 **13 包独立 npm pack + install 检查通过**，不等于发布完成。

- **R10：反驳假不变量。** 旧测试要求 ACK 丢失后只入队一次；在没有端点去重保证的模型下不成立。现测试 `protocol counterexample: lost acknowledgments permit duplicate recovery delivery` 明确 `assert.equal(h.accepted.length, 2)` 并检查重复内容一致，通过表示反例成立。客户端仍保留有界重试；服务端幂等未修复，不能声称 exactly-once。
- **U03：刻意兼容改变。** 原 JS 对两个有限 MAX_VALUE 求和为 Infinity，JSON 序列化变 null。现可表示总量保持数值，不可表示聚合明确抛 N-API `InvalidArg`，消息含 `numeric overflow`。当前 U03 分别检查正常总量与溢出异常；没有用夹上限或丢记录伪造总数。
- **A05：刻意安全增强。** 标题截断保证不拆 emoji 的 surrogate pair，不凭空制造 U+FFFD，输出 `isWellFormed()`；旧 JS 裸 slice 会留下孤立 surrogate。这不能称为逐 UTF-16 单元完全兼容，也未证明所有组合 emoji 的 grapheme cluster 完整性。F5 中将 auto-name 描述为 lossy 的句子仅指初审实现。
- **“我们”：完整去掉词组是增强。** 避免旧 JS 只去“我”而残留“们”，不保留该历史缺陷。

初审反例及上述契约修订的依据均保留，不把最终通过解释为全部原命题获证。七项真实集成 skip 及具体边界见[历史性质清单](history-properties.md#明确未测试的依赖)和[最终报告](报告.md)：真实 Pi 生命周期/持久化、streaming HTTP、systemd CGroup、d-live 浏览器重连/DOM、真模型与 CSS、d-usage OS watch/跨日/真实采集、d-usage 浏览器注入/主题。它们不计入通过项。

历史覆盖限定于指定路径的 38 个可追溯提交，不是全历史每个 bug 的证明。最终性能只覆盖 native CPU 与调用序列化边界，env 管道 native **128.08x**、caller **124.83x**，混合合成 **2.4663x**；全量运行时代码增长 **1.7435%**，整体未达删半，详见[最终报告](报告.md)。
