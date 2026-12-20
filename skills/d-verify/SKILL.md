---
name: d-verify
description: >-
  改动验收：改代码 / 配置 / 补丁 / 发布 / 同步副本 / UI 后，按语法、加载、真实路径三层验证，防止「工具报成功但实际没生效」。
  Use when 刚改完插件、补丁、配置、skill、安装副本、发布包或界面，准备回复完成之前；
  或用户问「改完了吗 / 生效了吗 / 发布了吗 / 同步了吗 / 修好了吗」。
---

# d-verify

**「完成」= 看到目标达成的证据，不是工具返回成功。**

## 先跑自动层

- 改动验收：`node ~/projects/D-Hub/scripts/verify.mjs changed`（加 `--full` 跑测试）；服务验收：`node ~/projects/D-Hub/scripts/verify.mjs service`。
- 本地补丁：走 `node ~/projects/D-Hub/scripts/patch-gate.mjs`（预检→备份→应用→安全重启→后台验收，失败自动回滚）；直接跑 `.cn-patches/apply.py` 会被 pi-cmd-guard 拦截。
- 发布：`node ~/projects/D-Hub/scripts/publish-all.mjs --check` 预检，再按脚本发布（发布后自动 `npm view` 核对版本）；直接 `npm publish` 会被拦截。

自动层通过后，下面只补机器判定不了的人工项；跳过哪层，回复里写明哪层没验证。

## 开工前

- **先认真源与安装副本**：`readlink -f <path>` 确认实际读写的是源码仓库，不是软链后的安装层或派生副本（D-Hub skill 真源在 `~/projects/D-Hub/skills/<名>`）。
- **共享文件先看有没有别的会话在改**：`git status --short`、`stat -c '%y %s' <file>`；自上次读取后变过就重读，动手前备份 `.bak-<timestamp>`。
- **提交只选自己的路径**：按文件 `git add <path>...`，不用 `git add -A`；提交前 `git diff --cached` 看有没有夹带别的会话的改动。
- **有副作用的操作先查上一次结果再重试**：短信 / 验证码 / 登录 / 发布 / 付费 / 发信；重试前查日志、接口状态或已有记录，避免重复发送。

## 改完三层验收

### L1 语法与形态

- JS / MJS / CJS：`node --check <file>`
- Python：`python3 -m py_compile <file>`
- JSON：`jq empty <file>`
- 文本补丁：检查目标块完整、没有半截残留；补丁脚本自身返回成功不算通过。

### L2 加载与集成

- 常驻服务（pi-web 等）改完走 `d_restart`，再看日志确认没有 patch / extension 报错（如 `journalctl --user -u pi-web.service --since "2 min ago"`）。
- 服务在听且真实入口可用：`curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:<port>/` 返回 200，进程存活。
- CLI / skill 改动从**安装后的路径**跑一次自检（`--check`、`--help`、脚本入口），不是只在仓库里跑。

### L3 用户真实路径

- 页面 / 卡片：用浏览器打开真实 URL，按用户操作路径点击；390px 手机宽度也看一遍；不只看「DOM 里有节点」。
- 补丁：确认输出页 / 响应里目标行为出现，而不只是目标文件里出现了补丁字符串。
- 数据 / 同步：对派生结果做回读断言（sha256、diff、行数、查询结果）。
- 做不到时明说「这条没验证」，不要写成已通过。

## 典型改动清单

### 补丁（patches.json / reapply / apply.py）

- 入口只有 `patch-gate.mjs`：预检、备份、应用、重启、健康检查与失败回滚由脚本完成，结果看 `~/.pi/agent/state/patch-gate/last-result.json`。
- 人工只验脚本判断不了的效果：打开受影响页面 / 接口看目标行为出现，而不只是文件里出现补丁字符串。

### 发布 npm 包

1. 预检：`node scripts/publish-all.mjs --check`，确认待发布列表就是预期的包。
2. 发布：`node scripts/publish-all.mjs <包名或目录>`；脚本会发布并核对 `npm view` 版本，核对失败按失败处理。
3. D-Hub 改完按 AGENTS.md 同步链走：`gen-packages.mjs` → `publish-all.mjs` → `pi update` → `d_restart`。

### 同步 / 派生副本

- 跑完同步脚本检查**退出码和输出正文**；出现「跳过」「warning」不能当成功。
- 对同步后的目标逐文件 diff 或校验 sha256。
- 改的是真源就回灌安装层；只改安装层会被覆盖。

### Skill

1. 改 `~/projects/D-Hub/skills/<名>/SKILL.md` 真源。
2. 回灌 `~/.config/magpie/library/skills/<名>/`，运行 `magpie library sync`。
3. 更新 `~/.agents/skills/.sources.json` 的 `local_hash`（sha256 前 12 位）；`diff -r` 确认安装层与真源一致。
4. 从安装层跑一次该 skill 的检查入口或触发一次最小调用。

### 界面 / 交付物

- 按用户视角截图或打开：390px 手机、桌面都看布局有无裁切、遮挡、误触。
- 查空状态、长文本、失败状态，不只查 happy path。
- 生成器 / 模板改动后读回生成结果，再打开成品看。

### 常驻服务 / 扩展

- 安装前报内存与 CPU 账（如 Hindsight 实测 726MB PSS）；之前卸载过的说明为什么现在值得再装。

## 回复给用户

说清三件事：改了什么；用哪个信号验证到哪一层；哪一层没验证。
