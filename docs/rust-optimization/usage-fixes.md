# d-usage 兼容修复与数值边界

本文主体为子代理**当时的修复与验证记录**，保留旧测试失败、未构建说明和原 JS 溢出证据。主会话此后已统一 native build 通过，`npm test` 为 **164 total / 157 pass / 0 fail / 7 skip**，performance-properties 为 **2166 deterministic calls**；最终 U03 契约见末节及[最终报告](报告.md)。

本轮只修改 `native/pi-rust-core/src/d_usage.rs` 与本文档。保留借用输入字符串、按组缓存 Gemini/Claude 判断等已有优化；不修改测试、其他 Rust、包清单或 `lib.rs`，不构建、发布、提交。

## 历史依据

- `38ff26f:extensions/d-usage/src/collector.ts` 是原 TS 基线。`parseAgyPayload` 使用 `raw?.command?.data || raw?.commandData || {}`，额度与重置时间使用 `??`，百分比使用 `Math.round(frac * 1000) / 10`。
- 同一版本的 `collectMagpieUsage` 使用 JS `Map` 记录 provider/model 首次出现顺序，按 total 降序、requests 降序稳定排序，再截取前八。日期转换、七日筛选、倒序读文件和原始字段转换由 TS 完成。
- `c5f4fae:extensions/d-usage/src/collector.ts` 将 AGY 与归一化 usage rows 交给 native。对应的 `native/pi-rust-core/src/d_usage.rs` 用 `Option::or_else` 选择字段、用 `HashMap` 的迭代结果生成榜单，再在 JSON 值上排序。这两处分别引入 null 别名与同分排序回归。
- `c5f4fae` 的 AGY 百分比经 `round1(frac * 100)` 计算，相当于先乘 100 再乘 10，浮点运算顺序也改变了结果。

## 修复行为

1. **AGY 别名与回退**：主字段不存在或为 JSON null 时才选择 `remainingFraction` / `resetTime`；主字段为 0、false、空字符串时不选择别名。`command.data` 按 JS 真值选择 `commandData`，空对象、空数组仍为真。重置时间的 0、false、空字符串按基线输出空字符串。
2. **AGY 百分比**：直接使用 `(frac * 1000).round() / 10`。反例 `frac = 0.0055`：基线为 `0.6`，旧 Rust 运算顺序为 `0.5`。额度仍按原业务含义限制在 `[0, 1]`；这与对 token 总数设任意上限是两件事。
3. **provider/model 同分顺序**：HashMap 只负责借用键到连续统计数组下标的索引，统计数组按首次出现顺序追加。对数值统计数组稳定排序，total 与 requests 相同则保留原顺序，取前八后才生成 JSON。未改为名称排序，也没有因哈希种子改变榜单截断结果。
4. **性能路径**：保留字符串借用与组名分类缓存；排序比较器直接比较数值，避免 JSON 字段查找，JSON 只生成前八项。增加的溢出检查按日期/provider/model 分组扫描，不增加逐行字符串复制。尚未测量修改后的实际性能。

## 溢出决策：明确拒绝不可表示的聚合

每个输入数值有限，并不保证它们的和可由有限的 f64/JS Number 表示。`Number.MAX_VALUE + Number.MAX_VALUE` 超出了该范围，返回零、上限值或丢弃部分记录都会伪造用量。

`d_usage_aggregate_magpie` 的成功结果继续是原 JSON 字符串；Rust 返回类型改为 `napi::Result<String>`，以便在越界时通过 N-API 抛出 `InvalidArg`，消息包含 `dUsageAggregateMagpie: numeric overflow`。在排序、截断和 JSON 序列化前检查：

- today 的累计分项、总数、缓存分母、缓存命中率、累计延迟及平均延迟；
- 所有日期分组，包括前几天；
- 所有 provider/model 分组，包括最终榜单前八名以外的项；
- provider 的缓存分母与命中率。

边界是：参与聚合的归一化数值沿原有 f64 求和顺序得到的累计值及派生值必须有限。超出边界时整个调用失败，不返回含有溢出 null 的部分结果，不 clamp token，不跳过记录。现有缺失值与非有限输入的 `finite()` 归零规则未扩展为通用 JS `Number()` 实现；时间、日期筛选和原始行字段转换仍由 TS 完成。

这是对异常数值的显式契约收紧。`collectUsage` 在 usage 聚合完成后才调用 `atomicWriteFile`，且 `finally` 释放锁，所以该错误会中止此次写入；启动路径与 watcher 已有捕获收集失败的分支。直接调用 native 的调用者需要处理异常。以上是源码调用链核对，尚未做新二进制的运行验证。

## U03 初始过强性质的证据

`tests/invariant-properties.mjs` 的 U03 用一行 `{input: Number.MAX_VALUE, output: Number.MAX_VALUE}` 要求 `Number.isFinite(out.today.total_tokens)`。这一断言要求给出无法由该输出类型准确表达的总数。

本轮通过仓库已安装的 jiti，在内存 VM 执行从 `38ff26f` 提取的原 `collectMagpieUsage`，只替换文件流与日期适配：

- 两个字段各为 `Number.MAX_VALUE` 时，原 TS 的 `today.total_tokens === Infinity`；
- `JSON.parse(JSON.stringify(result)).today.total_tokens === null`；
- 因此初始 U03 的要求不是历史兼容契约。当时新实现选择明确抛错，旧 U03 会因此报错；该子代理当时不能宣称它通过。主会话最终已将 U03 改为分别检查可表示数值与明确溢出异常，并统一验证通过。

当时子代理建议主会话将性质限定到可表示的累计结果，或接受可识别的溢出异常，未自行改共享测试。最终主会话采用了分开检查正常总量和溢出异常的契约。不能为了消除初始断言而随意截断总数。

## 子代理当时已完成验证与限制

- 已读取 `tests/history-properties.mjs` 的 AGY null aliases、同分前八、可加性性质，以及 `tests/invariant-properties.mjs` 的 U01–U04。
- 已读取 `/tmp/dhub-properties-current.tap`：它记录 AGY null aliases、同分前八、U03、U04 的失败。它是本轮修改前所选二进制的结果，只用于定位问题。
- 内存执行 `38ff26f` 原 TS 函数并断言：null command 回退和额度/reset 别名、1970 epoch 标记、12 个同分 provider/model 截取首次出现的前八个、MAX_VALUE 求和后的 Infinity/null。另用 JS 运算复现 `0.0055` 的百分比差异。
- 修改后的 Rust 已读回核对；`git diff --check -- native/pi-rust-core/src/d_usage.rs` 通过。
- 尝试用 rustfmt 只解析并输出到 `/dev/null`，但当前 stable 工具链未安装 rustfmt，未完成语法检查，也未安装组件。
- 未执行 cargo/npm 构建，未加载旧 native 来验证新代码，未发布或提交。因此没有新 Rust 的编译、性质测试或性能通过结论。

当时建议主会话统一构建后，使用明确指向新二进制的 `DHUB_NATIVE_MODULE` 重跑 d-usage 历史性质及 U01/U02/U04，单独评审 U03 溢出契约。补充核对建议包括：AGY `0.0055`、command falsy 与空对象、别名主字段 0/false/空字符串、重复更新的 provider/model 同分排序、昨日分组溢出、延迟和缓存分母溢出、未溢出的单个 MAX_VALUE；这些建议本身不构成已执行声明。

## 主会话最终统一状态

统一 native build 已通过，最终 `npm test` 为 **164 total / 157 pass / 0 fail / 7 skip**，performance-properties 为 **2166 deterministic calls**。本次文档整理没有重新构建或运行测试；上述未构建、未测性能的措辞限定于子代理当时阶段。

**U03 是刻意兼容改变**：原 JS 聚合产生 Infinity、JSON 静默变 null；现无法表示的聚合抛 N-API `InvalidArg`，消息含 `dUsageAggregateMagpie: numeric overflow`。当前 U03 检查正常可表示总量和明确溢出异常，通过不代表继续返回旧 null。成功值仍是 JSON 字符串，直接 native 调用者须处理异常；异常中止写入的源码边界仍按正文描述。

最终 release 候选 binary SHA-256 在 [benchmark.json](benchmark.json) 与 [regression.json](regression.json) 中一致：`6c4e7e90c3785213b0d09bbdd5960180049b81b15e4c914b4c03fa5ac6b988d0`。最终基准中 usage 变慢项耗时增加 **1.44%–3.88%**，caller usage-agy 为 **1.03x**，不能把兼容修复描述成所有路径提速。core 1.0.2 及消费者的 13 包独立 pack/install 检查已通过；当前生产包仅含 `linux-x64-gnu.node`，发布/验收限定 **Linux x64 GNU**，不能声称跨平台。七项真实集成 skip 的完整列表与统一性能、代码规模结论见[最终报告](报告.md)；真实 OS watch、锁争用、CLI/文件解析和浏览器注入仍在其边界内。
