# Rust 迁移后的宿主精简

本文件记录宿主精简子代理**当时的局部交付与验证**：以迁移提交 `c5f4fae` 为基线，只修改以下四个宿主文件，新增本说明和 `tests/host-properties.mjs`，局部 **1196 → 1095 行，净减 101 行（8.4%）**。这不能代表全量代码删减。主会话最终统一口径为 **6309 → 6419 行，增长 1.7435%**，整体未达删半。下文未构建说明及中间产物指纹均属于当时阶段，最终统一状态见末节。

## 四文件局部行数

统计口径：`wc -l` 的物理行，含空行、类型与注释；测试和文档不计入运行时删减。

| 文件 | 修改前 | 修改后 | 净减少 |
| --- | ---: | ---: | ---: |
| `extensions/skill-trigger/index.ts` | 190 | 139 | 51 |
| `extensions/d-usage/src/collector.ts` | 596 | 553 | 43 |
| `extensions/skill-search/index.ts` | 309 | 303 | 6 |
| `extensions/pi-web-patch-keeper/index.ts` | 101 | 100 | 1 |
| 合计 | 1196 | 1095 | 101（8.4%） |

其中 skill-trigger 头部说明压缩贡献 22 行，另有 1 行空行清理；其余变更包括接口声明、重复实现、单次调用包装和分支精简。新增行为测试另占 457 行，文档亦为新增，所以整个工作树的总行数增加。没有通过挪动宿主逻辑到新文件来制造删减。

## 删除依据与语义边界

### skill-trigger

- 删除 `Partial<SkillTriggerNativeApi>` 和同名接口副本，直接使用 native 的必需导出。迁移提交已将 `@duanz/pi-rust-core: ^1.0.1` 列为运行依赖；`src/lib.rs`、生成装载器和声明均提供两个接口。原先的可选调用不能挽救 native 包本身加载失败，只会为缺少接口的残缺版本保留第二份策略。
- 删除 JS `shouldBlock` 重复实现，直接调用 `skillTriggerShouldBlock`。Rust 已完整处理工具白名单、fetch_content 本地豁免、allow 标记、关闭开关和已读状态。
- 保留 JSON 序列化 try/catch，循环对象、BigInt、空输入仍得到空文本；native 调用异常仍传播，未扩大 catch 的边界。
- 保留会话 reset、已读集合、提醒计数、每规则五次上限、系统已加载技能检测和所有提示内容。原有“任一工具输入出现路径即标记已读”的行为也保留，未在精简中改变门禁规则。

### d-usage collector

- 删除迁移遗留的 `todayRoutingReqs++` 分支。旧变量已删除，今天的 routing 记录会触发 ReferenceError，阻止写入数据；Rust `d_usage_aggregate_magpie` 已对 routing 单独计数并跳过 token 聚合。归一化记录中的 `routing` 字段继续传给 Rust。
- 删除 `recent7DayKeys` 给数组附加的无读者 `cutoffSec` 属性；采集器已有独立的本地时间 cutoff 计算，JSON 序列化也不包含数组的该属性。
- 内联仅剩 native 调用的 `parseAgyPayload` 以及只拼一个路径的 `getCacheDir`，保持原来的解析与错误处理位置。
- 合并两段相同的 pgrep 调用与 PID 解析。只有执行失败才尝试命令行匹配；首个命令成功但返回空/非法文本时仍停止。
- 逆向 JSONL 读取使用已有的 `end` 边界保留余段，去掉重复 `firstNewline` 状态及分支。chunk 来自 Buffer.concat，不会被下次读取重写；保留的 view 最多延长当前 chunk 的存活期。
- 合并新鲜数据跳过与锁冲突的相同摘要。字段和值保持原样，包括原有的占位 available/ok 值；没有趁机重定义摘要。
- 保留 agy 定位与显式环境覆盖、TTL、force、超时、旧结果降级；配额遮蔽、告警和排序；本地日历及 Date 解析；256 KiB 逆向读取、坏行跳过；锁抢占、清理及 finally 释放；原子写与 cn-assets 兼容副本。

### skill-search

- `safeReaddir` 已将不存在/不可读目录映射为空列表，去掉其调用前两层重复存在性判断。扫描根、来源、遍历顺序与插件路径保持相同。
- 展开排名结果的立即执行包装，保留 try/catch 和 Array.isArray。native 报错、返回非法 JSON、返回非数组或没有命中时，仍返回带路径的全量名单。
- 扫描、frontmatter、去重、用户/项目/包来源、隐藏技能标记、结果截断、limit 边界、描述和路径格式仍有职责。Rust 仅负责排名，不能用删半指标删除这些宿主功能。

### pi-web-patch-keeper

- Rust 仅在 applied > 0 时返回非空 pendingNote，因此去掉重复检查 changed 及其本地类型声明。
- 空通知仍不覆盖尚未展示的通知；agent_start 展示后清空，UI 异常仍吞掉。
- 关闭开关、脚本存在检查、状态读写、节流、60 秒子进程超时、stderr 错误信息和日志仍保留。这里已是 I/O 薄层，无依据继续删。

## 阅读范围

完整阅读了四个目标文件、`extensions/d-usage/index.ts` 的采集入口与状态使用、`src/pi-web-locator.ts` 的原子写实现，以及四个对应 Rust 模块、`src/lib.rs` 和 native JS 装载器。检查了 Pi 宿主的扩展装载/注册入口与事件声明、仓库内引用和生成包依赖。Git 历史包含初始提交 `f011004`、采集器引入提交 `d52c7e4` 和迁移提交 `c5f4fae`；迁移前后的差异显示 routing 计数分支为何失效。

## 子代理当时的行为验证

测试使用 Node 内置 `node:test`、`assert`、`stripTypeScriptTypes` 与 VM 模块；执行真实宿主源码及真实 locator 的原子写，未用源码 contains 代替行为。运行需要提供这些内置 API 的 Node，当前验证环境为 v26.15.0；包声明的最低 Node 20 未在本轮验证。

```sh
node --experimental-vm-modules --test tests/host-properties.mjs
TZ=Asia/Shanghai node --experimental-vm-modules --test tests/host-properties.mjs
TZ=America/New_York node --experimental-vm-modules --test tests/host-properties.mjs
```

- 每轮宿主用例分别使用边界替身和现有 native 模块执行，当前共 21 项全部通过，两种时区各通过 21 项。
- 同一套用例通过 `DHUB_TEST_REV=c5f4fae` 读取 Git 基线执行：19 通过，2 失败；两处均为 routing 场景的 `todayRoutingReqs is not defined`，分别来自替身组和真实 native 组。修复后两个场景均通过。
- 覆盖门禁工具与本地资源豁免、标记和关闭开关、无效/循环/BigInt 输入、已读状态和会话重置、提醒上限；七日本地边界与未来日期跳过；跨 chunk 中文长行、CRLF、空行与坏 JSON；配额遮蔽、告警豁免与排序；缓存跳过、force、陈旧结果；活锁/死锁/坏锁、写失败释放锁和临时文件清理；技能路径、隐藏技能、无命中/异常兜底；补丁节流、坏状态、状态写失败、子进程失败和一次性通知。
- `git diff --check` 通过。

`DHUB_NATIVE_MODULE=/绝对路径/已有模块` 可指定现有 `.node` 或包入口，未设置时尝试 `native/pi-rust-core/index.js`。缺少默认 native 时仍运行边界替身用例，并显式跳过 native 集成；显式指定了不可用模块则报错。测试不会构建或安装依赖。

本轮开始验证时已有 linux-x64-gnu native 文件 SHA-256 为 `df3a10be6729224e221c29d7ca468cbad9d28b3963a84a5e28d2fb3cc67d1a55`；期间并行任务更新了该二进制，末轮显式指定 `.node` 验证 21 项通过时的指纹为 `6ee6337286ee6cb966e3b5c61e2b532c49f01d3c385762a107946d6059d9ea6b`。通过只在内存中拦截默认 native 装载，还验证了无 native 时 11 项通过、1 项集成测试跳过。

## 剩余限制与工作树归属

测试在隔离临时 home、模拟子进程和固定时钟下执行，不运行真实 apply.py，不重启服务，也不访问真实 agy 账号。真实 native 的数据转换和宿主文件 I/O 已验证；真实 Pi/jiti 自动装载、真实 CLI、跨进程锁竞争及 UI 集成未在本轮运行。

工作期间发现 Rust 源码、package.json、基准脚本和其他测试存在并行改动，本轮没有修改或回滚它们。以上行数和语义结论仅归于四个指定宿主文件及本轮新增的两个文件。并行修改的 Rust 源码与现有二进制是否一致，不在本次未构建的验证范围内。

删半仍未完成：余下代码承担宿主事件、状态、输入验证、文件/进程 I/O、配额转换、技能扫描与输出。该子代理当时未找到足够行为证据支持继续删除，按“无法确定保留”的边界保留。进一步迁移职责超出该子任务允许修改的文件范围。

## 主会话最终统一状态

最终代码规模按 `c5f4fae` 对比当前 `extensions/`、`plugins/`、`native/` 的运行时 `.ts`、`.rs`、`.js`、`.mjs`，排除 `assets`、测试和文档，为 **6309 → 6419**，净增 **110 行（1.7435%）**。上面的四文件 **1196 → 1095**仅属局部精简；不可用局部下降代替全量结果，也不可与含前端资产的初审 7994 行混算。

主会话统一 native build 通过，release 完整 `npm test` 再跑为 **164 total / 157 pass / 0 fail / 7 skip**，见 [regression.json](regression.json)；performance-properties 为 **2166 deterministic calls**。release binary SHA-256 为 `6c4e7e90c3785213b0d09bbdd5960180049b81b15e4c914b4c03fa5ac6b988d0`。本文 21 项、时区重跑、基线 19/21 与无 native 的 11+1 skip 均是子代理当时验证，不与最终套件计数相加。

[package-verification.json](package-verification.json) 记录 core **1.0.2** 及消费者 patch bump 后 **13 包独立 npm pack + install 检查通过**。这是本地打包安装证据，不等于已发布，也不能覆盖七项真实集成 skip。当前 core 生产包仅含 `linux-x64-gnu.node`，发布/验收限定 **Linux x64 GNU**，macOS、arm64、musl、Windows 目前不可加载。此次仅整理文档，未重跑构建、测试、pack/install 或基准；统一边界见[最终报告](报告.md)。
