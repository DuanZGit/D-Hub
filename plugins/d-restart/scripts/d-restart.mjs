#!/usr/bin/env node
/**
 * piweb-safe-restart —— 安全重启守护进程
 *
 * 流程：
 *   1. 通过 pi-web 本地 HTTP API 清点正在跑任务的会话
 *   2. 把会话快照写入 state 文件
 *   3. 延迟若干秒（让调用方的 HTTP 响应先落地）
 *   4. 重启服务（默认 `systemctl --user restart pi-web.service`）
 *   5. 轮询等待端口就绪
 *   6. 向每个快照会话下发「继续」指令
 *
 * 环境变量：
 *   PI_WEB_PORT          pi-web 端口（默认自动探测 ~/.pi/agent/pi-web-run，再退回 30142）
 *   PI_WEB_SERVICE       systemd 服务名（默认 pi-web.service）
 *   PI_WEB_RESTART_CMD   自定义重启命令，设置后优先于 systemctl
 *   PI_SAFE_RESTART_STATE 快照文件路径
 *   PI_SAFE_RESTART_LOG   日志文件路径（默认 /tmp/piweb-safe-restart.log）
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync, spawn } from "node:child_process";

const HOME = process.env.HOME || "/home/user";
const STATE_FILE = process.env.PI_SAFE_RESTART_STATE || path.join(HOME, ".pi/agent/state/piweb-restarting-sessions.json");
const LOG_FILE = process.env.PI_SAFE_RESTART_LOG || "/tmp/piweb-safe-restart.log";
const SERVICE = process.env.PI_WEB_SERVICE || "pi-web.service";

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    fs.appendFileSync(LOG_FILE, line);
  } catch {}
  process.stdout.write(line);
}

// fetch failed 往往只是外壳，真正的 ECONNREFUSED / socket hang up / timeout 藏在 err.cause 里。
// 把 cause 链挖出来，否则日志永远只有一句没用的 "fetch failed"。
function describeFetchError(err) {
  if (!err) return "unknown error";
  const parts = [err.name || "Error", err.message || String(err)];
  let cause = err.cause;
  let depth = 0;
  while (cause && depth < 3) {
    const code = cause.code ? `,code=${cause.code}` : "";
    parts.push(`cause${depth}[${cause.name || "Error"}${code}]: ${cause.message || String(cause)}`);
    cause = cause.cause;
    depth++;
  }
  return parts.join(" | ");
}

// 自动探测 pi-web 运行端口
function detectPort() {
  if (process.env.PI_WEB_PORT) return Number(process.env.PI_WEB_PORT);
  const runDir = path.join(HOME, ".pi/agent/pi-web-run");
  if (fs.existsSync(runDir)) {
    try {
      const files = fs.readdirSync(runDir).filter((f) => f.endsWith(".json"));
      if (files.length > 0) {
        const info = JSON.parse(fs.readFileSync(path.join(runDir, files[0]), "utf8"));
        if (info.port) return Number(info.port);
      }
    } catch {}
  }
  return 30142;
}

// 沿当前 leaf 的 parent 链查找最后一批 toolCall，只补这条链上仍缺失的结果。
function fixDanglingToolCall(sessionFile) {
  if (!sessionFile || !fs.existsSync(sessionFile)) return;
  try {
    const source = fs.readFileSync(sessionFile, "utf8");
    const entries = source.trim().split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
    const byId = new Map(entries.filter((e) => e.type !== "session" && e.id).map((e) => [e.id, e]));
    // SessionManager 以最后一个非 header 条目为 leaf，元数据条目也在 parent 链内。
    const leaf = entries.findLast((e) => e.type !== "session" && e.id);
    const results = new Set();
    const seen = new Set();
    let entry = leaf;
    while (entry && !seen.has(entry.id)) {
      seen.add(entry.id);
      const msg = entry.message;
      if (msg?.role === "toolResult") {
        results.add(msg.toolCallId);
      } else if (msg?.role === "assistant") {
        const pending = Array.isArray(msg.content)
          ? msg.content.filter((c) => c.type === "toolCall" && !results.has(c.id))
          : [];
        if (pending.length === 0) return;
        log(`发现未闭合的 toolCall (${pending.length} 个)，正在为 ${path.basename(sessionFile)} 注入中断保护...`);
        const ids = new Set(byId.keys());
        let parentId = leaf.id;
        const additions = [];
        for (const tc of pending) {
          let id;
          do { id = crypto.randomBytes(4).toString("hex"); } while (ids.has(id));
          ids.add(id);
          const syntheticResult = {
            type: "message",
            id,
            parentId,
            timestamp: new Date().toISOString(),
            message: {
              role: "toolResult",
              toolCallId: tc.id,
              toolName: tc.name || "unknown",
              content: [
                {
                  type: "text",
                  text: "[System]: Operation interrupted due to pi-web server upgrade/restart. Context preserved.",
                },
              ],
              isError: true,
              timestamp: Date.now(),
            },
          };
          additions.push(JSON.stringify(syntheticResult));
          parentId = id;
        }
        // 一次追加连续链；原文件尾部没有 LF 时先补分隔符，绝不拼接两个 JSON 对象。
        fs.appendFileSync(sessionFile, (source.endsWith("\n") ? "" : "\n") + additions.join("\n") + "\n");
        return;
      } else if (msg || entry.type === "compaction") {
        return;
      }
      entry = byId.get(entry.parentId);
    }
  } catch (err) {
    log(`检查 dangling toolCall 失败: ${err.message}`);
  }
}

// 找出某个父会话派生的子代理会话文件（读每个 jsonl 首行 header 判断 parentSession）。
// 子代理的驱动者是父会话里的 Agent 工具调用：重启会把它掐断，而它的会话文件尾部
// 可能留下未闭合的 toolCall。这里只用于补中断保护，不会把子代理当成独立任务续跑。
function findChildSessionFiles(parentSessionFile, maxAgeMs = 30 * 60 * 1000) {
  if (!parentSessionFile) return [];
  const root = path.join(HOME, ".pi/agent/sessions");
  const found = [];
  const now = Date.now();
  let dirs = [];
  try {
    dirs = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(root, d.name));
  } catch {
    return found;
  }
  for (const dir of dirs) {
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
    } catch {
      continue;
    }
    for (const f of files) {
      const p = path.join(dir, f);
      try {
        const st = fs.statSync(p);
        // 只关心刚被写过的文件：历史子代理的 toolCall 早都闭合了
        if (now - st.mtimeMs > maxAgeMs) continue;
        const fd = fs.openSync(p, "r");
        const buf = Buffer.alloc(8192);
        const n = fs.readSync(fd, buf, 0, buf.length, 0);
        fs.closeSync(fd);
        const firstLine = buf.subarray(0, n).toString("utf8").split("\n")[0];
        const header = JSON.parse(firstLine);
        if (header?.parentSession === parentSessionFile) found.push(p);
      } catch {}
    }
  }
  return found;
}

// 下发指令前先探活这个会话的 agent 入口，确认重启后已经能响应。
async function probeSession(base, id, timeoutMs = 2000) {
  try {
    const res = await fetch(`${base}/api/agent/${id}?systemPrompt=0`, { signal: AbortSignal.timeout(timeoutMs) });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, error: describeFetchError(err) };
  }
}

// 带退避重试的恢复下发：单次 POST 偶发 fetch failed 不再直接放弃整个会话。
async function deliverWithRetry(base, sessionId, message) {
  const delays = [0, 1500, 4000];
  let lastErr = "";
  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (delays[attempt] > 0) await new Promise((r) => setTimeout(r, delays[attempt]));
    try {
      const postRes = await fetch(`${base}/api/agent/${sessionId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // 重启后目标会话多半还在 streaming，普通 prompt 会被 agent 拒掉（prompt_rejected）。
        // followUp 把恢复指令排到当前任务后面，既不打断也能保证一定被处理。
        body: JSON.stringify({ type: "prompt", message, streamingBehavior: "followUp" }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await postRes.json().catch(() => ({}));
      log(`会话 ${sessionId} 恢复下发结果: status=${postRes.status}, attempt=${attempt + 1}, data=${JSON.stringify(data)}`);
      if (postRes.ok) return true;
      lastErr = `HTTP ${postRes.status}`;
    } catch (err) {
      lastErr = describeFetchError(err);
      log(`会话 ${sessionId} 恢复下发失败 (第 ${attempt + 1} 次): ${lastErr}`);
    }
  }
  log(`会话 ${sessionId} 恢复下发最终失败，已重试 ${delays.length} 次: ${lastErr}`);
  return false;
}

function restartService() {
  const custom = process.env.PI_WEB_RESTART_CMD;
  if (custom) {
    log(`正在执行自定义重启命令: ${custom}`);
    execSync(custom, { stdio: "ignore", shell: "/bin/bash" });
    return;
  }
  log(`正在执行 systemctl --user restart ${SERVICE} ...`);
  execSync(`systemctl --user restart ${SERVICE}`, { stdio: "ignore" });
}

async function runDaemon(port, callerSessionId, delaySeconds, reason = "", force = false) {
  const cleanReason = String(reason || "").replace(/\s+/g, " ").trim().slice(0, 200);
  log(`=== 安全重启守护进程启动 (port=${port}, caller=${callerSessionId || "none"}, delay=${delaySeconds}s, reason=${cleanReason || "none"}, force=${force}) ===`);

  const base = `http://127.0.0.1:${port}`;
  const activeSessions = [];

  // 1. 清点正在执行的会话
  let subagentParentIds = [];
  try {
    const res = await fetch(`${base}/api/agent/running`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { runningSessionIds = [], subagentsActiveSessionIds = [] } = await res.json();
    if (![runningSessionIds, subagentsActiveSessionIds].every((ids) => Array.isArray(ids) && ids.every((id) => typeof id === "string" && id))) {
      throw new Error("运行中会话清单格式无效");
    }
    subagentParentIds = subagentsActiveSessionIds;
    for (const id of new Set(runningSessionIds)) {
      const sRes = await fetch(`${base}/api/agent/${id}?systemPrompt=0`, { signal: AbortSignal.timeout(2000) });
      if (!sRes.ok) throw new Error(`读取会话 ${id} 状态失败: HTTP ${sRes.status}`);
      const { state } = await sRes.json();
      if (state?.isPromptRunning) {
        activeSessions.push({
          id,
          sessionFile: state.sessionFile,
          isCaller: id === callerSessionId || state.sessionId === callerSessionId,
        });
      }
    }
  } catch (err) {
    if (!force) {
      log(`扫描运行中会话失败，取消重启以保全任务: ${describeFetchError(err)}`);
      return;
    }
    // --force：服务卡死/无响应时 API 本来就读不到，没有快照也要重启，否则探针永远救不回来
    log(`扫描运行中会话失败，--force 跳过快照继续重启（重启后无法自动接续，需人工续跑）: ${describeFetchError(err)}`);
  }

  // 1b. 兜底：挂着活跃子代理的父会话即使 isPromptRunning 读不到/为 false 也必须纳入，
  //     否则重启后父会话与子代理一起失联。subagentsActiveSessionIds 是 pi-web 专门给的信号。
  const knownIds = new Set(activeSessions.map((s) => s.id));
  for (const id of subagentParentIds) {
    if (knownIds.has(id)) {
      const existing = activeSessions.find((s) => s.id === id);
      if (existing) existing.hasActiveSubagent = true;
      continue;
    }
    let sessionFile;
    let isCaller = id === callerSessionId;
    try {
      const sRes = await fetch(`${base}/api/agent/${id}?systemPrompt=0`, { signal: AbortSignal.timeout(2000) });
      if (sRes.ok) {
        const { state } = await sRes.json();
        sessionFile = state?.sessionFile;
        isCaller ||= state?.sessionId === callerSessionId;
      }
    } catch (err) {
      log(`兜底读取子代理父会话 ${id.slice(0, 8)} 失败: ${describeFetchError(err)}`);
    }
    activeSessions.push({ id, sessionFile, isCaller, hasActiveSubagent: true });
    knownIds.add(id);
    log(`兜底纳入子代理父会话 ${id.slice(0, 8)}${sessionFile ? "" : "（未取到 sessionFile，跳过文件修复）"}`);
  }

  log(`共扫描到 ${activeSessions.length} 个正在忙碌的会话: ${activeSessions.map((s) => s.id.slice(0, 8)).join(", ") || "无"}`);

  // 2. 保存快照
  const dir = path.dirname(STATE_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  // 固定本次恢复对象；共享路径被另一个 daemon 替换时不能改为恢复它的会话。
  const snapshot = { runId: crypto.randomBytes(16).toString("hex"), timestamp: Date.now(), port, callerSessionId, reason: cleanReason, sessions: activeSessions, rescuedOrphans: [] };
  let snapshotText = JSON.stringify(snapshot, null, 2);
  fs.writeFileSync(STATE_FILE, snapshotText);

  // 3. 延迟等待调用方完成响应
  if (delaySeconds > 0) {
    log(`等待 ${delaySeconds} 秒以便调用方结束当前 HTTP 响应...`);
    await new Promise((r) => setTimeout(r, delaySeconds * 1000));
  }

  // 3b. 重启前把 pi-web cgroup 里已脱离父进程的后台任务搬进独立 transient unit，
  //     否则 systemctl restart 会按 control-group 把整个 cgroup 一起杀掉。
  snapshot.rescuedOrphans = await rescueOrphanProcesses();
  snapshotText = JSON.stringify(snapshot, null, 2);
  fs.writeFileSync(STATE_FILE, snapshotText);

  // 4. 执行重启
  try {
    restartService();
    log("重启指令已发出");
  } catch (err) {
    log(`执行重启失败，保留快照并终止恢复: ${err.message}`);
    return;
  }

  // 5. 轮询等待端口就绪
  log(`等待服务重新就绪 (${base})...`);
  const startTime = Date.now();
  let ready = false;
  while (Date.now() - startTime < 60000) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const res = await fetch(`${base}/api/agent/running`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {}
  }

  if (!ready) {
    log("超时 60s 未能探测到 pi-web 恢复就绪，终止接力流程。");
    return;
  }

  log("pi-web 已重新就绪，等待 3 秒缓冲以确保插件与模型池初始化完成...");
  await new Promise((r) => setTimeout(r, 3000));

  // 6. 恢复本次快照内的所有会话
  let failed = 0;
  for (const s of snapshot.sessions || []) {
    log(`正在恢复会话 ${s.id} (caller: ${s.isCaller})...`);
    if (s.sessionFile) fixDanglingToolCall(s.sessionFile);

    // 子代理会话：不续跑（它的驱动者是父会话里已中断的 Agent 工具调用），
    // 但要给它的会话文件补一条中断 toolResult，避免之后在 UI 里打开就 400。
    if (s.hasActiveSubagent && s.sessionFile) {
      const children = findChildSessionFiles(s.sessionFile);
      for (const child of children) fixDanglingToolCall(child);
      if (children.length > 0) {
        log(`子代理父会话 ${s.id.slice(0, 8)}: 已检查 ${children.length} 个子代理会话文件（只补中断保护，不续跑）`);
      }
    }

    // 下发前探活：会话还没被 agent runtime 接管时先等，避免 POST 撞在冷启动的空窗上。
    let probe = await probeSession(base, s.id);
    for (let i = 0; !probe.ok && i < 10; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      probe = await probeSession(base, s.id);
    }
    if (!probe.ok) {
      log(`会话 ${s.id} 探活 15s 仍不可用 (${probe.error || `status=${probe.status}`})，跳过下发以免丢消息。`);
      failed++;
      continue;
    }

    const rescued = snapshot.rescuedOrphans || [];
    const rescuedNote = rescued.length
      ? ` 重启前已把 ${rescued.length} 个后台进程迁到独立 systemd 单元继续运行：${rescued.map((o) => `pid ${o.pid} ${o.cmd}`).join("；")}。`
      : "";
    const monitorNote = " 注意：pi-loop 的 event/hybrid 循环（MonitorCreate 的完成唤醒）会在会话恢复时被自动退休，需要的话请重新挂 Monitor。";
    const message = s.isCaller
      ? cleanReason
        ? `【系统通知】pi-web 服务已安全重启成功，新插件与配置已生效！重启原因：${cleanReason}。后台受影响的其他任务已自动接续。${rescuedNote}${monitorNote}`
        : `【系统通知】pi-web 服务已安全重启成功，新插件与配置已生效！后台受影响的其他任务已自动接续。${rescuedNote}${monitorNote}`
      : cleanReason
        ? `【系统恢复】pi-web 服务已平稳重启，重启原因：${cleanReason}。你刚才的任务现场已自动接续，请检查并继续执行未完成的工作。${rescuedNote}${monitorNote}`
        : `【系统恢复】后台插件升级已完成，pi-web 服务已平稳重启。你刚才的任务现场已自动接续，请检查并继续执行未完成的工作。${rescuedNote}${monitorNote}`;

    const ok = await deliverWithRetry(base, s.id, message);
    if (!ok) failed++;
  }
  if (failed > 0) log(`警告: ${failed} 个会话未完成恢复下发，快照保留在 ${STATE_FILE} 供排查。`);

  // 7. 清理快照（有失败时保留，便于排查）
  if (failed === 0) {
    try {
      // 只清理自己写下的快照，保留其他 daemon 的恢复现场。
      if (fs.readFileSync(STATE_FILE, "utf8") === snapshotText) fs.unlinkSync(STATE_FILE);
    } catch {}
  }
  log("=== 安全重启接力完成 ===");
}

// 把 pi-web.service cgroup 内已被 init 收养（PPID=1）的后台进程搬到独立 transient unit。
// 只搬脱离父进程的孤儿：仍在跑的 bash 工具子进程、next-server 等不能动。
// 2026-12-31：复用固定单元 pi-web-orphans.service，并回收历史空的 pi-web-orphans-<ts>.service，
// 避免每次重启新增一个占位单元。
const ORPHAN_UNIT = "pi-web-orphans";

function orphanUnitProcs(unit) {
  const cg = execSync(`systemctl --user show -p ControlGroup --value ${unit}`, { encoding: "utf8" }).trim();
  if (!cg) return [];
  return fs.readFileSync(`/sys/fs/cgroup${cg}/cgroup.procs`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number);
}

function procCmdline(pid) {
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ").trim();
  } catch {
    return "";
  }
}

function cleanupEmptyOrphanUnits() {
  let units = [];
  try {
    units = execSync("systemctl --user list-units --all --plain --no-legend --type=service 'pi-web-orphans-*.service'", { encoding: "utf8" })
      .trim().split("\n").filter(Boolean)
      .map((line) => line.split(/\s+/).find((field) => field.endsWith(".service")) || "")
      .filter(Boolean);
  } catch {}
  let freed = 0;
  for (const unit of units) {
    if (unit === `${ORPHAN_UNIT}.service`) continue;
    try {
      const real = orphanUnitProcs(unit).filter((pid) => !procCmdline(pid).startsWith("/bin/sleep infinity"));
      if (real.length === 0) {
        execSync(`systemctl --user stop ${unit}`, { stdio: "ignore" });
        try { execSync(`systemctl --user reset-failed ${unit}`, { stdio: "ignore" }); } catch {}
        freed++;
      }
    } catch (err) {
      log(`回收空占位单元 ${unit} 失败: ${err.message}`);
    }
  }
  if (freed > 0) log(`已回收 ${freed} 个空的 pi-web-orphans 占位单元`);
}

async function rescueOrphanProcesses() {
  const moved = [];
  cleanupEmptyOrphanUnits();
  try {
    const cg = execSync(`systemctl --user show -p ControlGroup --value ${SERVICE}`, { encoding: "utf8" }).trim();
    const mainPid = Number(execSync(`systemctl --user show -p MainPID --value ${SERVICE}`, { encoding: "utf8" }).trim());
    if (!cg) return moved;
    const pids = fs.readFileSync(`/sys/fs/cgroup${cg}/cgroup.procs`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number);
    const inCgroup = new Set(pids);
    const orphans = [];
    for (const pid of pids) {
      if (pid === mainPid || pid === process.pid) continue;
      try {
        const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
        // 孤儿进程被 systemd user manager（或 init）收养，父进程不在 cgroup 内；
        // 仍在运行的 bash 子进程、next-server 等父进程在 cgroup 内，不动。
        const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
        if (inCgroup.has(ppid)) continue;
        const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ").trim();
        if (!cmd) continue;
        orphans.push({ pid, cmd: cmd.slice(0, 200) });
      } catch {}
    }
    if (orphans.length === 0) return moved;
    const unit = ORPHAN_UNIT;
    const active = execSync(`systemctl --user is-active ${unit}.service`, { encoding: "utf8" }).trim() === "active";
    if (!active) {
      try { execSync(`systemctl --user reset-failed ${unit}.service`, { stdio: "ignore" }); } catch {}
      execSync(`systemd-run --user --unit=${unit} /bin/sleep infinity`, { stdio: "ignore" });
    }
    let unitCg = "";
    for (let i = 0; i < 25 && !unitCg; i++) {
      await new Promise((r) => setTimeout(r, 200));
      try {
        unitCg = execSync(`systemctl --user show -p ControlGroup --value ${unit}.service`, { encoding: "utf8" }).trim();
      } catch {}
    }
    if (!unitCg) throw new Error("transient unit 未创建 cgroup");
    for (const o of orphans) {
      try {
        fs.writeFileSync(`/sys/fs/cgroup${unitCg}/cgroup.procs`, String(o.pid));
        moved.push(o);
      } catch (err) {
        log(`迁移后台进程 ${o.pid} 失败: ${err.message}`);
      }
    }
    if (moved.length > 0) log(`已迁出 ${moved.length} 个后台进程到 ${unit}.service: ${moved.map((o) => o.pid).join(", ")}`);
  } catch (err) {
    log(`迁出后台进程失败（继续重启）: ${err.message}`);
  }
  return moved;
}

function shellQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--cleanup-orphans-only")) {
    cleanupEmptyOrphanUnits();
    return;
  }
  const isDaemon = args.includes("--daemon");
  const dryRun = args.includes("--dry-run");
  const force = args.includes("--force");

  let delay = 3;
  const delayIdx = args.indexOf("--delay");
  if (delayIdx !== -1 && args[delayIdx + 1]) delay = Number(args[delayIdx + 1]);

  let caller = "";
  const callerIdx = args.indexOf("--caller");
  if (callerIdx !== -1 && args[callerIdx + 1]) caller = args[callerIdx + 1];

  let reason = "";
  const reasonIdx = args.indexOf("--reason");
  if (reasonIdx !== -1 && args[reasonIdx + 1] !== undefined) reason = args[reasonIdx + 1];

  const port = detectPort();

  if (dryRun) {
    console.log(`[Dry-Run] 端口: ${port}`);
    console.log(`[Dry-Run] 服务: ${SERVICE}`);
    const res = await fetch(`http://127.0.0.1:${port}/api/agent/running`);
    const data = await res.json();
    console.log(`[Dry-Run] 活跃会话数: ${data.runningSessionIds?.length || 0}`);
    const subParents = data.subagentsActiveSessionIds || [];
    console.log(
      `[Dry-Run] 挂着活跃子代理的父会话: ${subParents.map((i) => i.slice(0, 8)).join(", ") || "无"}`,
    );
    process.exit(0);
  }

  if (isDaemon) {
    await runDaemon(port, caller, delay, reason, force);
    process.exit(0);
  }

  // 非 daemon 模式：用 systemd-run --user 把守护进程挪出 pi-web.service 的 CGroup，
  // 否则重启 pi-web 会把守护进程一起掐死。
  console.log("[Safe-Restart] 正在通过 systemd-run 脱机启动接力守护进程...");
  const unitName = `piweb-safe-resume-${Date.now()}`;
  const daemonArgs = [
    process.execPath,
    process.argv[1],
    "--daemon",
    "--delay",
    String(delay),
    ...(caller ? ["--caller", caller] : []),
    ...(reason ? ["--reason", reason] : []),
    ...(force ? ["--force"] : []),
  ];

  try {
    execSync(`systemd-run --user --unit=${unitName} ${daemonArgs.map(shellQuote).join(" ")}`, { stdio: "ignore" });
    console.log(
      force
        ? `[Safe-Restart] 已派发至独立单元 ${unitName}.service，服务将在 ${delay} 秒后重启（--force：接口读不到会话时也重启，不接续会话）。`
        : `[Safe-Restart] 已派发至独立单元 ${unitName}.service，服务将在 ${delay} 秒后重启并自动接续所有会话。`,
    );
    process.exit(0);
  } catch (err) {
    console.warn(`[Safe-Restart] systemd-run 派发失败，回退到普通 detached 进程: ${err.message}`);
    const child = spawn(process.execPath, daemonArgs.slice(1), { detached: true, stdio: "ignore" });
    child.unref();
    console.log(`[Safe-Restart] 普通后台守护已调起 (PID: ${child.pid})。`);
    process.exit(0);
  }
}

main().catch((err) => {
  console.error("执行出错:", err);
  process.exit(1);
});
