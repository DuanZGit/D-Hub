#!/usr/bin/env node
// 发布 D-Hub 里每个子包到 npm。已存在同版本的自动跳过。
// 用法：
//   node scripts/publish-all.mjs                 发布全部
//   node scripts/publish-all.mjs d-deck          只发布匹配的包
//   node scripts/publish-all.mjs --check         只做预检，不发布
//   node scripts/publish-all.mjs --dry-run       同 --check
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY = "https://registry.npmjs.org";

function collectDirs() {
  const dirs = [];
  const pushChildren = (base) => {
    const abs = join(ROOT, base);
    if (!existsSync(abs)) return;
    for (const name of readdirSync(abs)) {
      const dir = join(base, name);
      if (existsSync(join(ROOT, dir, "package.json"))) dirs.push(dir);
    }
  };
  pushChildren("native");
  pushChildren("extensions");
  pushChildren("plugins");
  // skills 不发 npm，只在仓库里备份
  return dirs;
}

function publishedVersion(name) {
  try {
    return execFileSync("npm", ["view", name, "version", "--registry", REGISTRY], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function waitForPublishedVersion(name, version) {
  let seen = null;
  // npm publish 的 202 表示 registry 已接收但复制可能滞后；实测约 70 秒才在 npm view 可见。
  for (let attempt = 0; attempt < 45; attempt++) {
    seen = publishedVersion(name);
    if (seen === version) return { ok: true, seen };
    if (attempt > 0 && attempt % 5 === 0) console.log(`waiting npm view ${name}@${version} (当前 ${seen ?? "无"})…`);
    if (attempt < 44) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
  }
  return { ok: false, seen };
}

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("-")));
const unknownFlags = [...flags].filter((f) => !["--check", "--dry-run", "--help", "-h"].includes(f));
if (unknownFlags.length) {
  console.error(`Unknown option: ${unknownFlags.join(", ")}`);
  console.error("Usage: publish-all.mjs [--check|--dry-run] [target...]");
  process.exit(2);
}
if (flags.has("--help") || flags.has("-h")) {
  console.log("Usage: publish-all.mjs [--check|--dry-run] [target...]");
  console.log("  --check / --dry-run  preflight only; never publishes");
  console.log("  target              directory, package name, or leaf name (e.g. d-deck)");
  process.exit(0);
}
const checkOnly = flags.has("--check") || flags.has("--dry-run");
const only = args.filter((a) => !a.startsWith("-"));
const allDirs = collectDirs();
const targets = only.length === 0
  ? allDirs
  : allDirs.filter((d) => {
      const pkg = JSON.parse(readFileSync(join(ROOT, d, "package.json"), "utf8"));
      return only.some((o) => d === o || pkg.name === o || d.split("/").pop() === o);
    });

if (only.length && targets.length === 0) {
  console.error(`No package matches: ${only.join(", ")}`);
  process.exit(2);
}

const FORBIDDEN_PACK_PATH = /^(target|node_modules|\.git)\//;
const FORBIDDEN_FILE = /\.(bak|orig|rej)([.-]|$)/i;

function preflight(dir) {
  const errors = [];
  const pkgPath = join(ROOT, dir, "package.json");
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  } catch (e) {
    return { dir, pkg: null, errors: [`package.json 无法解析: ${e.message}`] };
  }
  if (!pkg.name) errors.push("package.json 缺少 name");
  if (!pkg.version || !/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(pkg.version)) {
    errors.push(`版本号不合法: ${pkg.version}`);
  }
  const entries = pkg.pi?.extensions ?? [];
  if (!Array.isArray(entries)) errors.push("pi.extensions 不是数组");
  for (const entry of Array.isArray(entries) ? entries : []) {
    const rel = entry.replace(/^\.\//, "");
    if (!existsSync(join(ROOT, dir, rel))) errors.push(`pi.extensions 入口不存在: ${entry}`);
  }
  try {
    const packRaw = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: join(ROOT, dir),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const pack = JSON.parse(packRaw);
    const files = pack[0]?.files ?? [];
    if (!files.length) errors.push("npm pack 清单为空");
    const bad = files
      .map((f) => f.path)
      .filter((p) => FORBIDDEN_PACK_PATH.test(p) || FORBIDDEN_FILE.test(p));
    if (bad.length) errors.push(`包内容混入构建残留/备份: ${bad.slice(0, 5).join(", ")}`);
    return { dir, pkg, fileCount: files.length, errors };
  } catch (e) {
    const stderr = e.stderr?.toString().trim();
    errors.push(`npm pack --dry-run 失败${stderr ? `: ${stderr.slice(0, 300)}` : ""}`);
    return { dir, pkg, errors };
  }
}

const byName = new Map();
for (const d of targets) {
  const pkg = JSON.parse(readFileSync(join(ROOT, d, "package.json"), "utf8"));
  if (byName.has(pkg.name)) {
    console.error(`Duplicate package name: ${pkg.name} (${byName.get(pkg.name)} and ${d})`);
    process.exit(1);
  }
  byName.set(pkg.name, d);
}
const checks = targets.map(preflight);
const broken = checks.filter((c) => c.errors.length);
for (const c of checks) {
  const label = c.pkg ? `${c.pkg.name}@${c.pkg.version}` : c.dir;
  if (c.errors.length) {
    console.error(`FAIL  ${label}  ${c.dir}`);
    for (const e of c.errors) console.error(`      - ${e}`);
  } else {
    console.log(`${checkOnly ? "check" : "ok   "} ${label}  ${c.dir}  (${c.fileCount} files)`);
  }
}
if (broken.length) {
  console.error(`\n预检失败：${broken.length} 个包，未执行任何发布。`);
  process.exit(1);
}
if (checkOnly) {
  console.log(`\n预检通过：${checks.length} 个包，可以发布。`);
  process.exit(0);
}

if (targets.includes("native/pi-rust-core")) {
  const requiredTriples = ["linux-x64-gnu", "win32-x64-msvc", "darwin-x64", "darwin-arm64"];
  const missing = requiredTriples.filter((triple) =>
    !existsSync(join(ROOT, "native/pi-rust-core", `pi_rust_core.${triple}.node`)),
  );
  if (missing.length) {
    console.error(`Refusing to publish pi-rust-core; missing platform binaries: ${missing.join(", ")}`);
    console.error("Run the native-matrix GitHub Actions workflow and place its artifacts in native/pi-rust-core first.");
    process.exit(1);
  }
}

let ok = 0;
let skipped = 0;
const failed = [];

for (const dir of targets) {
  const pkg = JSON.parse(readFileSync(join(ROOT, dir, "package.json"), "utf8"));
  const current = publishedVersion(pkg.name);
  if (current === pkg.version) {
    console.log(`skip  ${pkg.name}@${pkg.version}（已是这个版本）`);
    skipped++;
    continue;
  }
  console.log(`publish ${pkg.name}@${pkg.version}  ${current ? `(npm 上现有 ${current})` : "(新包)"}`);
  try {
    execFileSync("npm", ["publish", "--access", "public", "--registry", REGISTRY], {
      cwd: join(ROOT, dir),
      stdio: "inherit",
    });
  } catch {
    failed.push(pkg.name);
    continue;
  }
  const verified = waitForPublishedVersion(pkg.name, pkg.version);
  if (!verified.ok) {
    console.error(`verify FAIL ${pkg.name}@${pkg.version}: npm view 返回 ${verified.seen ?? "无"}；registry 可能仍在处理，稍后用 npm view 核对，不要重复发布`);
    failed.push(pkg.name);
    continue;
  }
  console.log(`verify ok ${pkg.name}@${pkg.version}`);
  ok++;
}

console.log(`\n完成：发布 ${ok} 个，跳过 ${skipped} 个${failed.length ? `，失败 ${failed.join(", ")}` : ""}`);
if (failed.length) process.exit(1);
