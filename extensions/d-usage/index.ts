/**
 * @duanz/pi-d-usage
 *
 * 为 pi-web 顶栏注入全量用量胶囊与主题自适应弹窗（AGY 配额 + Pi 会话/全局 + Magpie 渠道）：
 *   1. 自动定位本机 @agegr/pi-web 安装目录
 *   2. 自愈式注入 public/sw.js（兼容 vanilla pi-web 与已打中文补丁的 pi-web）及 .next HTML 缓存
 *   3. 内置零外部依赖 Node 采集器（多会话文件锁防并发），按 60s 周期原子写入 public/pi-web-usage-data.json
 *   4. 本机未安装 agy 或 Magpie 时自动优雅降级，只保留 Pi 原生统计
 *   5. 提供 /usage-panel [status|inject|eject|refresh] 命令；eject 可无损移除注入
 */

import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { collectUsage, type CollectSummary } from "./src/collector";
import { ejectUsage, injectUsage, inspectInjectStatus } from "./src/injector";
import { clearPiWebRootCache, locatePiWebRoot, type PiWebPaths } from "./src/pi-web-locator";

// jiti 以 CJS 加载扩展，禁止使用 import.meta
declare const __dirname: string | undefined;

const WATCH_DEBOUNCE_MS = 800; // 文件事件防抖：usage.jsonl 高频写入时合并为一次采集
const WATCH_MIN_GAP_MS = 8_000; // 两次自动采集最小间隔（文件锁 + 本函数双保险）
const BOOTSTRAP_COOLDOWN_MS = 5 * 60_000;
const INSPECT_COOLDOWN_MS = 5 * 60_000;
const RUNTIME_SYMBOL = Symbol.for("duanz:pi-d-usage:runtime");

interface BootResult {
  paths: PiWebPaths | null;
  collect: CollectSummary | null;
  healed: boolean;
  newlyCreatedData: boolean;
  error?: string;
}

interface DUsageRuntime {
  collectWatchers: FSWatcher[];
  collectTimer: ReturnType<typeof setTimeout> | null;
  lastCollectAt: number;
  bootstrappedAt: number;
  lastInspectAt: number;
  bootInFlight: Promise<BootResult> | null;
  lastBootResult: BootResult | null;
  activeSessions: Set<symbol>;
}

function getRuntime(): DUsageRuntime {
  const g = globalThis as Record<symbol, DUsageRuntime | undefined>;
  if (!g[RUNTIME_SYMBOL]) {
    g[RUNTIME_SYMBOL] = {
      collectWatchers: [],
      collectTimer: null,
      lastCollectAt: 0,
      bootstrappedAt: 0,
      lastInspectAt: 0,
      bootInFlight: null,
      lastBootResult: null,
      activeSessions: new Set<symbol>(),
    };
  }
  return g[RUNTIME_SYMBOL];
}

function stopGlobalTimer(): void {
  const runtime = getRuntime();
  for (const w of runtime.collectWatchers) { try { w.close(); } catch {} }
  runtime.collectWatchers = [];
  if (runtime.collectTimer) {
    clearTimeout(runtime.collectTimer);
    runtime.collectTimer = null;
  }
}

function scheduleCollect(): void {
  const runtime = getRuntime();
  if (runtime.collectTimer) clearTimeout(runtime.collectTimer);
  runtime.collectTimer = setTimeout(() => {
    runtime.collectTimer = null;
    const curState = readState();
    if (curState.disabled) { stopGlobalTimer(); return; }
    const now = Date.now();
    if (now - runtime.lastCollectAt < WATCH_MIN_GAP_MS) { scheduleCollect(); return; }
    runtime.lastCollectAt = now;
    const paths = locatePiWebRoot();
    if (!paths) return;
    void collectUsage(paths, { force: false }).catch(() => {});
  }, WATCH_DEBOUNCE_MS);
  if (typeof runtime.collectTimer.unref === "function") runtime.collectTimer.unref();
}

function ensureGlobalTimer(): void {
  const runtime = getRuntime();
  if (runtime.collectWatchers.length) return;
  const state = readState();
  if (state.disabled) return;
  const magpieDir = process.env.MAGPIE_CONFIG_DIR ?? join(homedir(), ".config", "magpie");
  const targets = [magpieDir, join(homedir(), ".config/magpie/routing")];
  for (const dir of targets) {
    if (!existsSync(dir)) continue;
    try {
      const w = watch(dir, (_ev, _fn) => scheduleCollect());
      w.on("error", () => {});
      runtime.collectWatchers.push(w);
    } catch {}
  }
}

async function runBootstrapGlobal(forceCollect = false): Promise<BootResult> {
  const runtime = getRuntime();
  const state = readState();
  if (state.disabled) {
    return { paths: locatePiWebRoot(), collect: null, healed: false, newlyCreatedData: false };
  }

  const now = Date.now();
  if (!forceCollect) {
    if (runtime.bootInFlight) return runtime.bootInFlight;
    if (runtime.lastBootResult && now - runtime.bootstrappedAt < BOOTSTRAP_COOLDOWN_MS) {
      return runtime.lastBootResult;
    }
  }

  const job = (async (): Promise<BootResult> => {
    const paths = locatePiWebRoot();
    if (!paths) {
      return { paths: null, collect: null, healed: false, newlyCreatedData: false };
    }

    let healed = false;
    try {
      const code = loadFrontendAsset();
      const inj = injectUsage(paths, code);
      if (inj.swMode === "failed") {
        return {
          paths,
          collect: null,
          healed: false,
          newlyCreatedData: false,
          error: inj.error || "sw.js 注入失败",
        };
      }
      healed = inj.swUpdated || inj.htmlUpdated > 0;
    } catch (err) {
      return {
        paths,
        collect: null,
        healed: false,
        newlyCreatedData: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    let collect: CollectSummary | null = null;
    try {
      collect = await collectUsage(paths, { force: forceCollect });
    } catch {
      // Non-fatal: collector errors shouldn't break session startup
    }

    return {
      paths,
      collect,
      healed,
      newlyCreatedData: Boolean(collect?.newlyCreated),
    };
  })();

  if (!forceCollect) runtime.bootInFlight = job;
  try {
    const res = await job;
    runtime.lastBootResult = res;
    runtime.bootstrappedAt = Date.now();
    if (!res.error) runtime.lastInspectAt = runtime.bootstrappedAt;
    return res;
  } finally {
    if (runtime.bootInFlight === job) runtime.bootInFlight = null;
  }
}

interface PluginState {
  disabled?: boolean;
}

function getStatePath(): string {
  return join(homedir(), ".cache", "pi-web-usage", "state.json");
}

function readState(): PluginState {
  const p = getStatePath();
  if (!existsSync(p)) return {};
  try {
    const data = JSON.parse(readFileSync(p, "utf8"));
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function writeState(next: PluginState): void {
  const p = getStatePath();
  mkdirSync(join(homedir(), ".cache", "pi-web-usage"), { recursive: true });
  writeFileSync(p, JSON.stringify(next, null, 2) + "\n", "utf8");
}

function getPackageRoot(): string {
  if (typeof __dirname === "string" && __dirname) {
    return resolve(__dirname);
  }
  return process.cwd();
}

function loadFrontendAsset(): string {
  const assetPath = join(getPackageRoot(), "assets", "pi-web-usage.js");
  return readFileSync(assetPath, "utf8");
}

function formatStatusReport(paths: PiWebPaths | null, state: PluginState): string {
  if (!paths) {
    return [
      "d-usage 状态：未检测到 @agegr/pi-web 安装目录",
      "可设置环境变量 PI_WEB_DIR=/path/to/@agegr/pi-web 后运行 /usage-panel inject",
    ].join("\n");
  }
  const st = inspectInjectStatus(paths);
  const ageStr = st.dataJsonMtimeMs
    ? `${Math.max(0, Math.round((Date.now() - st.dataJsonMtimeMs) / 1000))} 秒前更新`
    : "尚未生成";

  return [
    `d-usage 状态：${state.disabled ? "已禁用 (ejected)" : "已启用"}`,
    `pi-web 目录：${paths.rootDir}`,
    `sw.js 注入：${st.swInjected ? `已注入 (${st.swMode})` : "未注入"}`,
    `app/index.html：${st.appHtmlInjected ? "已注入" : "未注入"}`,
    `route-cache HTML：${st.routeCacheInjectedCount}/${st.routeCacheHtmlCount} 已注入`,
    `数据快照：${st.dataJsonExists ? `${paths.dataJsonPath} (${ageStr})` : "不存在"}`,
  ].join("\n");
}

export default function (pi: ExtensionAPI) {
  const runtime = getRuntime();
  const sessionToken = Symbol("d-usage-session");
  runtime.activeSessions.add(sessionToken);

  let notifiedBoot = false;
  let bootNote = "";
  let bootSeverity: "info" | "warning" = "info";

  // 加载时立即后台自愈 + 首轮采集 + 启动进程级唯一定时采集
  void runBootstrapGlobal(false).then((res) => {
    if (res.error) {
      bootNote = `d-usage 注入异常：${res.error}`;
      bootSeverity = "warning";
    } else if (res.newlyCreatedData) {
      bootNote =
        "d-usage 已注入并首次生成 /pi-web-usage-data.json；请重启一次 pi-web 服务以让静态路由生效";
      bootSeverity = "info";
    } else if (res.healed) {
      bootNote = "d-usage 已自动补全顶栏用量面板注入";
      bootSeverity = "info";
    }
  });
  ensureGlobalTimer();

  pi.on("session_start", () => {
    runtime.activeSessions.add(sessionToken);
    ensureGlobalTimer();
  });

  pi.on("agent_start", async (_event, ctx: ExtensionContext) => {
    if (!notifiedBoot && bootNote && ctx?.hasUI) {
      notifiedBoot = true;
      ctx.ui.notify(bootNote, bootSeverity);
    }

    const state = readState();
    if (state.disabled) return;
    ensureGlobalTimer();

    // 若 pi-web 刚升级覆盖了产物，按冷却周期自检并重注，避免高频 I/O
    const now = Date.now();
    if (now - runtime.lastInspectAt < INSPECT_COOLDOWN_MS) return;
    runtime.lastInspectAt = now;

    const paths = locatePiWebRoot();
    if (!paths) return;
    const st = inspectInjectStatus(paths);
    if (!st.swInjected || !st.appHtmlInjected || st.routeCacheInjectedCount < st.routeCacheHtmlCount) {
      try {
        const res = injectUsage(paths, loadFrontendAsset());
        if ((res.swUpdated || res.htmlUpdated > 0) && ctx?.hasUI) {
          ctx.ui.notify("检测到 pi-web 文件变化，已自动恢复顶栏用量面板注入", "info");
        }
      } catch {
        // Ignore
      }
    }
  });

  pi.on("session_shutdown", () => {
    runtime.activeSessions.delete(sessionToken);
    if (runtime.activeSessions.size === 0) {
      stopGlobalTimer();
    }
  });

  pi.registerCommand("usage-panel", {
    description: "管理 pi-web 顶部用量面板：/usage-panel [status|inject|eject|refresh]",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const sub = (args || "status").trim().toLowerCase().split(/\s+/)[0] || "status";

      if (sub === "eject" || sub === "disable" || sub === "off") {
        stopGlobalTimer();
        clearPiWebRootCache();
        runtime.bootstrappedAt = 0;
        runtime.lastInspectAt = 0;
        runtime.lastBootResult = null;
        writeState({ disabled: true });
        const paths = locatePiWebRoot();
        if (!paths) {
          ctx.ui.notify("未找到 pi-web 目录，已标记为禁用状态", "info");
          return;
        }
        const res = ejectUsage(paths, true);
        ctx.ui.notify(
          `已移除 d-usage 注入：sw.js=${res.swRemoved ? "已清理" : "无需改动"}, HTML=${res.htmlCleaned} 个, dataJson=${res.dataRemoved ? "已删除" : "无需删除"}`,
          "info",
        );
        return;
      }

      if (sub === "inject" || sub === "enable" || sub === "on") {
        writeState({ disabled: false });
        clearPiWebRootCache();
        runtime.bootstrappedAt = 0;
        runtime.lastInspectAt = 0;
        ensureGlobalTimer();
        const paths = locatePiWebRoot();
        if (!paths) {
          ctx.ui.notify("未检测到 @agegr/pi-web 目录，无法注入（可设置 PI_WEB_DIR 环境变量）", "error");
          return;
        }
        const inj = injectUsage(paths, loadFrontendAsset());
        if (inj.swMode === "failed") {
          ctx.ui.notify(`注入失败：${inj.error || "未知原因"}`, "error");
          return;
        }
        const col = await collectUsage(paths, { force: true });
        const restartHint = col.newlyCreated ? "（首次创建静态 JSON，需重启一次 pi-web 服务生效）" : "";
        ctx.ui.notify(
          `d-usage 注入完成 [${inj.swMode}]：sw.js=${inj.swUpdated ? "已更新" : "最新"}, HTML=${inj.htmlUpdated}/${inj.htmlTotal} 已更新${restartHint}`,
          "info",
        );
        return;
      }

      if (sub === "refresh") {
        clearPiWebRootCache();
        const paths = locatePiWebRoot();
        if (!paths) {
          ctx.ui.notify("未检测到 @agegr/pi-web 目录", "error");
          return;
        }
        const col = await collectUsage(paths, { force: true });
        ctx.ui.notify(
          `数据刷新完成：AGY=${col.agyAvailable ? (col.agyOk ? "正常" : "缓存/异常") : "未安装"}, Magpie=${col.magpieAvailable ? `${col.magpieQuotas} 个渠道` : "未安装"}`,
          "info",
        );
        return;
      }

      // default: status
      const paths = locatePiWebRoot();
      ctx.ui.notify(formatStatusReport(paths, readState()), "info");
    },
  });
}
