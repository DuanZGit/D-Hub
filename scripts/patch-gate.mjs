#!/usr/bin/env node
// 本地 pi-web/node_modules 补丁的唯一安全入口。
// 流程：预检 → 快照目标文件 → apply.py → (默认) 快照会话重启 → 后台 watchdog 健康检查/失败回滚。
// --check 只预检；--apply-only 只做带快照回滚的应用（供 pi-web-patch-keeper 用）；--watch 是重启后的内部值守。
import * as fs from "node:fs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkServiceHealth, ROOT } from "./verify.mjs";

const HOME = process.env.HOME || homedir();
const DEFAULT_PATCH_DIR = process.env.PI_WEB_PATCH_DIR || join(HOME, ".pi", "agent", ".cn-patches");
const DEFAULT_STATE_DIR = process.env.PI_PATCH_GATE_STATE || join(HOME, ".pi", "agent", "state", "patch-gate");
const D_RESTART = join(ROOT, "plugins", "d-restart", "scripts", "d-restart.mjs");
const SCRIPT = fileURLToPath(import.meta.url);

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

function log(stateDir, message) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(join(stateDir, "gate.log"), `[${new Date().toISOString()}] ${message}\n`);
  } catch {
    // 日志失败不改变主流程结果
  }
}

function writeResult(stateDir, result) {
  fs.mkdirSync(stateDir, { recursive: true });
  const path = join(stateDir, "last-result.json");
  const tmp = `${path}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(result, null, 2)}\n`);
  fs.renameSync(tmp, path);
  return path;
}

export function expandPatchSpec(spec, patchDir) {
  const raw = String(spec);
  const expanded = raw.startsWith("~/") ? join(HOME, raw.slice(2)) : resolve(patchDir, raw);
  const hasGlob = /[*?[\]]/.test(expanded);
  if (!hasGlob) return [expanded];
  try {
    return fs.globSync(expanded).map((item) => resolve(item));
  } catch (error) {
    throw new Error(`展开补丁目标失败 ${raw}: ${error.message}`);
  }
}

export function collectTargets(patchDir) {
  const data = JSON.parse(fs.readFileSync(join(patchDir, "patches.json"), "utf8"));
  const specs = [];
  for (const item of data.patches || []) if (item.file) specs.push(item.file);
  for (const item of data.inline || []) if (item.file) specs.push(item.file);
  for (const item of data.copies || []) if (item.target) specs.push(item.target);
  const targets = new Set();
  for (const spec of specs) {
    for (const path of expandPatchSpec(spec, patchDir)) {
      try {
        if (fs.statSync(path).isFile()) targets.add(path);
      } catch {
        // 目标不存在时不纳入快照；apply.py 会报告失效
      }
    }
  }
  return [...targets].sort();
}

function runApply(patchDir, checkOnly) {
  const applyPy = join(patchDir, "apply.py");
  const args = [applyPy, ...(checkOnly ? ["--check"] : [])];
  const result = spawnSync("python3", args, {
    cwd: patchDir,
    encoding: "utf8",
    timeout: 60_000,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) console.error(`执行 apply.py 失败: ${result.error.message}`);
  return {
    ok: result.status === 0,
    status: result.status ?? 1,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
  };
}

export function snapshotTargets(targets, backupDir) {
  fs.mkdirSync(backupDir, { recursive: true });
  const manifest = [];
  targets.forEach((path, index) => {
    const existed = fs.existsSync(path);
    const backup = existed ? `${index}.bak` : null;
    if (existed) fs.copyFileSync(path, join(backupDir, backup));
    manifest.push({
      path,
      existed,
      backup,
      mode: existed ? fs.statSync(path).mode : null,
    });
  });
  const data = { createdAt: new Date().toISOString(), targets: manifest };
  fs.writeFileSync(join(backupDir, "manifest.json"), JSON.stringify(data, null, 2));
  return data;
}

export function readManifest(backupDir) {
  return JSON.parse(fs.readFileSync(join(backupDir, "manifest.json"), "utf8"));
}

export function changedTargets(backupDir, manifest) {
  const changed = [];
  for (const item of manifest.targets) {
    const now = fs.existsSync(item.path);
    if (item.existed) {
      const before = fs.readFileSync(join(backupDir, item.backup));
      const after = now ? fs.readFileSync(item.path) : null;
      if (!after || !before.equals(after)) changed.push(item.path);
    } else if (now) {
      changed.push(item.path);
    }
  }
  return changed;
}

export function restoreSnapshot(backupDir, manifest) {
  const errors = [];
  for (const item of manifest.targets) {
    try {
      if (item.existed) {
        const before = fs.readFileSync(join(backupDir, item.backup));
        fs.writeFileSync(item.path, before);
        if (item.mode) fs.chmodSync(item.path, item.mode);
        if (!fs.readFileSync(item.path).equals(before)) {
          errors.push(`回滚后字节不一致: ${item.path}`);
        }
      } else if (fs.existsSync(item.path)) {
        fs.unlinkSync(item.path);
      }
    } catch (error) {
      errors.push(`回滚失败 ${item.path}: ${error.message}`);
    }
  }
  return errors;
}

function getMainPid() {
  try {
    const pid = execFileSync("systemctl", ["--user", "show", "pi-web.service", "-p", "MainPID", "--value"], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return pid && pid !== "0" ? pid : null;
  } catch {
    return null;
  }
}

function launchWatchdog({ snapshotDir, oldPid, since, timeoutMs, stateDir }) {
  const unitName = `patch-gate-watch-${Date.now()}`;
  const args = [
    SCRIPT,
    "--watch",
    "--snapshot",
    snapshotDir,
    "--old-pid",
    String(oldPid || ""),
    "--since",
    since,
    "--timeout",
    String(timeoutMs),
    "--state-dir",
    stateDir,
  ];
  const sr = spawnSync(
    "systemd-run",
    ["--user", "--collect", `--unit=${unitName}`, "--", process.execPath, ...args],
    { encoding: "utf8", timeout: 15000 },
  );
  if (sr.status === 0) {
    return { launched: true, kind: "systemd", unit: unitName };
  }
  try {
    const child = spawn(process.execPath, args, { detached: true, stdio: "ignore" });
    child.unref();
    return {
      launched: true,
      kind: "detached",
      pid: child.pid,
      warning: `systemd-run 派发失败，回退到普通 detached 进程: ${(sr.stderr || sr.error?.message || "").trim()}`,
    };
  } catch (error) {
    return { launched: false, error: error.message };
  }
}

function dispatchRestart(reason) {
  const result = spawnSync(
    process.execPath,
    [D_RESTART, "--delay", "1", "--reason", reason],
    { encoding: "utf8", timeout: 15000 },
  );
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return { ok: result.status === 0, status: result.status ?? 1, stderr: String(result.stderr ?? "") };
}

async function watchAndVerify({ snapshotDir, oldPid, since, timeoutMs, stateDir }) {
  const manifest = readManifest(snapshotDir);
  const deadline = Date.now() + timeoutMs;
  let lastHealth = null;
  let healthy = false;
  log(stateDir, `watchdog 启动: oldPid=${oldPid || "unknown"} snapshot=${snapshotDir}`);

  while (Date.now() < deadline) {
    const pid = getMainPid();
    if (pid && pid !== oldPid) {
      const health = await checkServiceHealth({ since });
      lastHealth = health;
      if (health.ok) {
        healthy = true;
        break;
      }
    }
    await sleep(1500);
  }

  if (healthy) {
    const result = {
      at: new Date().toISOString(),
      status: "ok",
      snapshot: snapshotDir,
      pid: getMainPid(),
      health: lastHealth,
    };
    const resultPath = writeResult(stateDir, result);
    log(stateDir, `watchdog 验收通过：${resultPath}`);
    try {
      fs.rmSync(snapshotDir, { recursive: true, force: true });
    } catch {
      // 清理失败不算验收失败
    }
    return 0;
  }

  const rollbackErrors = restoreSnapshot(snapshotDir, manifest);
  const healthBefore = lastHealth;
  const restart = dispatchRestart("patch-gate 自动回滚有问题的本地补丁");
  let restoredHealth = null;
  if (restart.ok) {
    const rollbackDeadline = Date.now() + Math.max(30000, Math.min(timeoutMs, 60000));
    while (Date.now() < rollbackDeadline) {
      const health = await checkServiceHealth({ since: new Date().toISOString() });
      restoredHealth = health;
      if (health.ok) break;
      await sleep(1500);
    }
  }
  const result = {
    at: new Date().toISOString(),
    status: rollbackErrors.length ? "rollback-failed" : "rolled-back",
    snapshot: snapshotDir,
    healthBefore,
    rollbackErrors,
    restart,
    restoredHealth,
  };
  const resultPath = writeResult(stateDir, result);
  log(
    stateDir,
    `watchdog 验收失败，已回滚：${resultPath} errors=${JSON.stringify(rollbackErrors)} restored=${restoredHealth?.ok ?? false}`,
  );
  return rollbackErrors.length || !restoredHealth?.ok ? 1 : 0;
}

function parseArgs(argv) {
  const options = {
    patchDir: DEFAULT_PATCH_DIR,
    stateDir: DEFAULT_STATE_DIR,
    mode: "full",
    snapshot: null,
    oldPid: "",
    since: null,
    timeoutMs: 60_000,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--check" || arg === "--dry-run") options.mode = "check";
    else if (arg === "--apply-only") options.mode = "apply-only";
    else if (arg === "--watch") options.mode = "watch";
    else if (arg === "--patch-dir") options.patchDir = resolve(argv[++i] ?? "");
    else if (arg === "--state-dir") options.stateDir = resolve(argv[++i] ?? "");
    else if (arg === "--snapshot") options.snapshot = resolve(argv[++i] ?? "");
    else if (arg === "--old-pid") options.oldPid = argv[++i] ?? "";
    else if (arg === "--since") options.since = argv[++i] ?? null;
    else if (arg === "--timeout") options.timeoutMs = Number(argv[++i]);
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 1000) {
    throw new Error(`非法 --timeout: ${options.timeoutMs}`);
  }
  return options;
}

function printHelp() {
  console.log("Usage: patch-gate.mjs [options]");
  console.log("  默认       预检 → 备份 → 应用补丁 → 安全重启 → 后台校验/失败自动回滚");
  console.log("  --check     只预检，不改文件");
  console.log("  --apply-only 备份 → 应用 → 失败回滚（不重启；patch-keeper 自动重放用）");
  console.log("  --patch-dir <dir>  默认 ~/.pi/agent/.cn-patches");
  console.log("  --state-dir <dir>  默认 ~/.pi/agent/state/patch-gate");
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error("Usage: node scripts/patch-gate.mjs [--check|--apply-only] [--patch-dir DIR] [--state-dir DIR]");
    process.exit(2);
  }
  if (options.help) {
    printHelp();
    process.exit(0);
  }

  if (options.mode === "watch") {
    if (!options.snapshot) {
      console.error("--watch 需要 --snapshot <backupDir>");
      process.exit(2);
    }
    process.exit(
      await watchAndVerify({
        snapshotDir: options.snapshot,
        oldPid: options.oldPid,
        since: options.since ?? new Date().toISOString(),
        timeoutMs: options.timeoutMs,
        stateDir: options.stateDir,
      }),
    );
  }

  const applyPy = join(options.patchDir, "apply.py");
  const patchesJson = join(options.patchDir, "patches.json");
  for (const file of [applyPy, patchesJson]) {
    if (!fs.existsSync(file)) {
      console.error(`补丁文件不存在：${file}`);
      process.exit(1);
    }
  }

  let targets;
  try {
    targets = collectTargets(options.patchDir);
  } catch (error) {
    console.error(`读取补丁清单失败：${error.message}`);
    process.exit(1);
  }

  if (options.mode === "check") {
    const check = runApply(options.patchDir, true);
    if (check.ok) console.log(`预检通过：${targets.length} 个目标文件，补丁清单可应用。`);
    process.exit(check.ok ? 0 : 1);
  }

  fs.mkdirSync(options.stateDir, { recursive: true });
  const backupDir = fs.mkdtempSync(join(options.stateDir, "gate-"));
  const manifest = snapshotTargets(targets, backupDir);
  log(options.stateDir, `gate 开始：mode=${options.mode} targets=${targets.length} backup=${backupDir}`);

  const precheck = runApply(options.patchDir, true);
  if (!precheck.ok) {
    restoreSnapshot(backupDir, manifest);
    fs.rmSync(backupDir, { recursive: true, force: true });
    console.error("预检失败，未改动任何文件。");
    process.exit(1);
  }

  const applied = runApply(options.patchDir, false);
  if (!applied.ok) {
    const errors = restoreSnapshot(backupDir, manifest);
    log(options.stateDir, `apply.py 失败，回滚 errors=${JSON.stringify(errors)}`);
    if (errors.length) console.error(`回滚异常：${errors.join("; ")}`);
    else console.error("apply.py 失败，已恢复全部目标文件。");
    process.exit(1);
  }

  const changed = changedTargets(backupDir, manifest);
  if (!changed.length) {
    console.log("补丁无变化，不重启服务。");
    fs.rmSync(backupDir, { recursive: true, force: true });
    process.exit(0);
  }

  if (options.mode === "apply-only") {
    console.log(`已应用 ${changed.length} 个目标文件（--apply-only 不重启）。`);
    fs.rmSync(backupDir, { recursive: true, force: true });
    process.exit(0);
  }

  const oldPid = getMainPid();
  const since = new Date().toISOString();
  const remainingMs = 60_000;
  const watchdog = launchWatchdog({
    snapshotDir: backupDir,
    oldPid,
    since,
    timeoutMs: remainingMs,
    stateDir: options.stateDir,
  });
  if (!watchdog.launched) {
    const errors = restoreSnapshot(backupDir, manifest);
    log(options.stateDir, `watchdog 启动失败，直接回滚: ${watchdog.error}`);
    console.error(`无法启动重启后验收 watchdog，已回滚：${watchdog.error}${errors.length ? `；回滚异常 ${errors.join("; ")}` : ""}`);
    process.exit(1);
  }
  if (watchdog.warning) console.error(watchdog.warning);

  const restart = dispatchRestart("patch-gate 应用本地补丁");
  if (!restart.ok) {
    try {
      if (watchdog.unit) {
        spawnSync("systemctl", ["--user", "stop", `${watchdog.unit}.service`], { timeout: 5000 });
      }
      log(options.stateDir, `d-restart 派发失败，回滚: ${restart.stderr.trim()}`);
    } catch {
      // 取消失败时仍继续回滚
    }
    const errors = restoreSnapshot(backupDir, manifest);
    fs.rmSync(backupDir, { recursive: true, force: true });
    console.error(`d-restart 派发失败，已回滚${errors.length ? `；回滚异常 ${errors.join("; ")}` : ""}`);
    process.exit(1);
  }

  log(options.stateDir, `已派发重启，watchdog=${watchdog.kind} 待重启后验收`);
  console.log(
    `补丁已应用（${changed.length} 个目标文件），已派发安全重启。` +
      `重启后 watchdog 会自动验收，失败则回滚；结果见 ${join(options.stateDir, "last-result.json")}`,
  );
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`patch-gate 内部错误: ${error.stack || error}`);
    process.exit(1);
  });
}
