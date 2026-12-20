#!/usr/bin/env node
// 改动验收命令：语法检查、包预检、可选测试、pi-web 健康检查。
// 发布与补丁闸门在内部复用这里的健康检查；其余手工验收清单见 skills/d-verify。
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const LOG_ERROR_PATTERNS = [
  /SyntaxError:/,
  /ReferenceError:/,
  /UnhandledPromiseRejection/,
  /Failed to compile/,
  /\bCannot find module\b/,
  /\bERR_PACKAGE_PATH_NOT_EXPORTED\b/,
];

function run(cmd, args, { cwd, timeout = 30000, env } = {}) {
  try {
    const stdout = execFileSync(cmd, args, {
      cwd,
      timeout,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: env ?? process.env,
    });
    return { ok: true, stdout, stderr: "" };
  } catch (error) {
    return {
      ok: false,
      status: error.status ?? 1,
      stdout: String(error.stdout ?? ""),
      stderr: String(error.stderr ?? error.message ?? ""),
    };
  }
}

export function detectPort() {
  if (process.env.PI_WEB_PORT) return Number(process.env.PI_WEB_PORT);
  const runDir = join(homedir(), ".pi", "agent", "pi-web-run");
  if (existsSync(runDir)) {
    try {
      const files = readdirSync(runDir).filter((name) => name.endsWith(".json"));
      if (files.length) {
        const info = JSON.parse(readFileSync(join(runDir, files[0]), "utf8"));
        if (info.port) return Number(info.port);
      }
    } catch {
      // 读不到运行时信息就退回默认端口
    }
  }
  return 30142;
}

export function detectChangedFiles(root = ROOT) {
  const result = run("git", ["-C", root, "status", "--porcelain=v1", "-z", "-uall"]);
  if (!result.ok) throw new Error(`git status 失败: ${result.stderr.trim()}`);
  const fields = result.stdout.split("\0").filter(Boolean);
  const files = [];
  for (let i = 0; i < fields.length; i++) {
    const record = fields[i];
    if (record.length < 4) continue;
    const status = record.slice(0, 2);
    const file = record.slice(3);
    if (file) files.push(file);
    // -z 下重命名/复制记录后面紧跟旧路径，旧路径也要跳过
    if (status.includes("R") || status.includes("C")) i++;
  }
  return files;
}

export function checkSyntaxFile(file, root = ROOT) {
  const abs = resolve(root, file);
  if (!existsSync(abs)) return { name: file, ok: true, skipped: true, detail: "已删除，跳过" };
  const ext = extname(abs).toLowerCase();

  if ([".js", ".mjs", ".cjs", ".ts"].includes(ext)) {
    const result = run(process.execPath, ["--check", abs], { timeout: 30000 });
    return {
      name: file,
      ok: result.ok,
      detail: result.ok ? "node --check" : result.stderr.trim().split("\n").slice(0, 3).join(" "),
    };
  }
  if (ext === ".json") {
    try {
      JSON.parse(readFileSync(abs, "utf8"));
      return { name: file, ok: true, detail: "JSON 可解析" };
    } catch (error) {
      return { name: file, ok: false, detail: error.message };
    }
  }
  if (ext === ".py") {
    const result = run("python3", [
      "-c",
      "import ast,sys; ast.parse(open(sys.argv[1], encoding='utf-8').read(), filename=sys.argv[1])",
      abs,
    ]);
    return {
      name: file,
      ok: result.ok,
      detail: result.ok ? "python ast.parse" : result.stderr.trim().split("\n").slice(0, 3).join(" "),
    };
  }
  if (ext === ".sh") {
    const result = run("bash", ["-n", abs], { timeout: 10000 });
    return { name: file, ok: result.ok, detail: result.ok ? "bash -n" : result.stderr.trim() };
  }
  return null;
}

export function checkServiceLogs(since) {
  const args = ["--user", "-u", "pi-web.service", "--no-pager", "-o", "cat", "-n", "200"];
  if (since) args.push("--since", since);
  const result = run("journalctl", args, { timeout: 15000 });
  if (!result.ok) {
    return { ok: false, errors: [`journalctl 失败: ${result.stderr.trim()}`] };
  }
  const lines = result.stdout.split(/\r?\n/).filter((line) => line.trim());
  const errors = lines.filter((line) => LOG_ERROR_PATTERNS.some((pattern) => pattern.test(line)));
  return { ok: errors.length === 0, errors: errors.slice(-10) };
}

export async function checkServiceHealth({ since, timeoutMs = 5000 } = {}) {
  const checks = [];
  const errors = [];
  const port = detectPort();

  const activeResult = run("systemctl", ["--user", "is-active", "pi-web.service"], { timeout: 5000 });
  const active = activeResult.ok && activeResult.stdout.trim() === "active";
  checks.push({
    name: "systemd pi-web.service",
    ok: active,
    detail: activeResult.stdout.trim() || activeResult.stderr.trim() || "inactive",
  });
  if (!active) errors.push("pi-web.service 未处于 active");

  for (const [name, url] of [
    ["HTTP /", `http://127.0.0.1:${port}/`],
    ["HTTP /api/agent/running", `http://127.0.0.1:${port}/api/agent/running`],
  ]) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      checks.push({ name, ok: response.ok, detail: `HTTP ${response.status}` });
      if (!response.ok) errors.push(`${name} 返回 HTTP ${response.status}`);
    } catch (error) {
      const detail = error?.name === "TimeoutError" ? "请求超时" : String(error?.message ?? error);
      checks.push({ name, ok: false, detail });
      errors.push(`${name} 请求失败: ${detail}`);
    }
  }

  const sinceIso = since ?? new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const logs = checkServiceLogs(sinceIso);
  checks.push({
    name: "journalctl 近时错误",
    ok: logs.ok,
    detail: logs.ok ? `自 ${sinceIso} 无语法/加载错误` : logs.errors.join(" | ").slice(0, 500),
  });
  if (!logs.ok) errors.push(...logs.errors);

  return { ok: errors.length === 0, port, since: sinceIso, checks, errors };
}

export async function verifyChanged({ root = ROOT, full = false } = {}) {
  const files = detectChangedFiles(root);
  const existing = files.filter((file) => existsSync(resolve(root, file)));
  const checks = [];
  const errors = [];

  for (const file of existing) {
    const result = checkSyntaxFile(file, root);
    if (result) {
      checks.push(result);
      if (!result.ok) errors.push(`${file}: ${result.detail}`);
    }
  }

  const rustTouched = existing.some((file) => file.endsWith(".rs"));
  if (rustTouched) {
    const cargo = join(root, "native", "pi-rust-core", "Cargo.toml");
    const result = run("cargo", ["check", "--manifest-path", cargo, "--quiet"], {
      cwd: root,
      timeout: 180000,
    });
    checks.push({
      name: "cargo check native/pi-rust-core",
      ok: result.ok,
      detail: result.ok ? "通过" : (result.stderr || result.stdout).trim().slice(0, 600),
    });
    if (!result.ok) errors.push("Rust 改动 cargo check 失败");
  }

  const touchedPackages = new Set();
  for (const file of files) {
    const match = /^(native|extensions|plugins)\/([^/]+)\//.exec(file);
    if (!match) continue;
    const dir = `${match[1]}/${match[2]}`;
    if (existsSync(join(root, dir, "package.json"))) touchedPackages.add(dir);
  }
  if (touchedPackages.size) {
    const targets = [...touchedPackages].sort();
    const result = run(
      process.execPath,
      [join(root, "scripts", "publish-all.mjs"), "--check", ...targets],
      { cwd: root, timeout: 120000 },
    );
    checks.push({
      name: `发布预检 ${targets.join(", ")}`,
      ok: result.ok,
      detail: result.ok ? "通过" : (result.stderr || result.stdout).trim().slice(0, 600),
    });
    if (!result.ok) errors.push("发布预检失败");
  }

  if (full) {
    const result = run("npm", ["test"], { cwd: root, timeout: 180000 });
    checks.push({
      name: "npm test",
      ok: result.ok,
      detail: result.ok ? "通过" : (result.stderr || result.stdout).trim().slice(0, 800),
    });
    if (!result.ok) errors.push("npm test 失败");
  }

  return {
    ok: errors.length === 0,
    root,
    changedFiles: files,
    checks,
    errors,
    hint:
      files.length === 0
        ? "工作区没有改动；要检查服务健康跑 verify.mjs service"
        : "若改了常驻服务/补丁，还要重启并跑 verify.mjs service 或 patch-gate",
  };
}

function parseArgs(argv) {
  const options = { modes: new Set(), full: false, json: false, root: ROOT, since: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "changed" || arg === "service") options.modes.add(arg);
    else if (arg === "--full") options.full = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--root") options.root = resolve(argv[++i] ?? "");
    else if (arg === "--since") options.since = argv[++i] ?? null;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!options.modes.size) options.modes.add("changed");
  return options;
}

function printHuman(report) {
  if (report.changed) {
    console.log(`验收工作区：${report.changed.root}`);
    if (!report.changed.changedFiles.length) console.log("  没有检测到工作区改动");
    for (const check of report.changed.checks) {
      console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.name}  ${check.detail}`);
    }
    if (!report.changed.ok) console.error(`验收失败：${report.changed.errors.join("; ")}`);
  }
  if (report.service) {
    console.log(`验收 pi-web（端口 ${report.service.port}）：`);
    for (const check of report.service.checks) {
      console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.name}  ${check.detail}`);
    }
    if (!report.service.ok) console.error(`服务验收失败：${report.service.errors.join("; ")}`);
  }
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error("Usage: verify.mjs [changed|service] [--full] [--json] [--root DIR] [--since ISO]");
    process.exit(2);
  }
  if (options.help) {
    console.log("Usage: verify.mjs [changed|service] [--full] [--json] [--root DIR] [--since ISO]");
    console.log("  changed  检查工作区改动的语法与涉及包的发布预检（默认）");
    console.log("  service  检查 pi-web 服务 active、HTTP 入口与近时日志错误");
    console.log("  --full   追加 npm test");
    process.exit(0);
  }

  const report = {};
  if (options.modes.has("changed")) {
    report.changed = await verifyChanged({ root: options.root, full: options.full });
  }
  if (options.modes.has("service")) {
    report.service = await checkServiceHealth({ since: options.since ?? undefined });
  }
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else printHuman(report);
  const ok = Object.values(report).every((item) => item.ok);
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`verify 内部错误: ${error.stack || error}`);
    process.exit(1);
  });
}
