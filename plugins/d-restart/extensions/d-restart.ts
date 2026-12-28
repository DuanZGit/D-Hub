/**
 * d-restart —— pi-web 安全重启与会话接力插件
 *
 * 功能：
 * 1. 斜杠命令：/d-restart（简写 /restart，旧名 /safe-restart）
 * 2. Agent 工具：d_restart
 * 3. 行为门禁：拦截裸的 `systemctl restart pi-web`，改写成安全接力
 *
 * 机制：重启前清点所有正在跑任务的会话；重启就绪后自动向这些会话注入指令接力继续跑，
 * 避免会话中断或丢失现场。
 */

import { dRestartSessionId } from "@duanz/pi-rust-core";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import * as fs from "node:fs";
import * as path from "node:path";
import process from "node:process";

// 安全导入 TypeBox；宿主模块解析受限时降级为标准 JSON Schema 字典
let Type: any;
try {
  Type = require("typebox").Type;
} catch {
  try {
    Type = require("@sinclair/typebox").Type;
  } catch {
    Type = {
      Object: (props: Record<string, unknown>) => ({ type: "object", properties: props }),
      Optional: (schema: unknown) => schema,
      Number: (opts?: Record<string, unknown>) => ({ type: "number", ...(opts || {}) }),
      String: (opts?: Record<string, unknown>) => ({ type: "string", ...(opts || {}) }),
    };
  }
}

const HOME = process.env.HOME || "/home/user";

// 守护脚本定位。pi 用 jiti 以 CJS 载入扩展，所以 __dirname 指向扩展所在目录；
// 不能用 import.meta（CJS 下是语法错误，会直接让扩展加载失败）。
declare const __dirname: string | undefined;

function resolveScript(): string {
  const rel = path.join("scripts", "d-restart.mjs");
  const candidates: string[] = [];
  try {
    if (typeof __dirname === "string") {
      candidates.push(path.resolve(__dirname, "..", rel));
    }
  } catch {}
  // 兜底：包安装目录的常见位置
  const agentDir = path.join(HOME, ".pi/agent");
  candidates.push(path.join(agentDir, "git/github.com/DuanZGit/D-Hub/plugins/d-restart", rel));
  candidates.push(path.join(agentDir, "npm/node_modules/dhub/plugins/d-restart", rel));
  // 再兜底：扫 ~/.pi/agent/git/*/*/scripts/d-restart.mjs
  try {
    const ghDir = path.join(agentDir, "git");
    for (const host of fs.readdirSync(ghDir)) {
      const hostDir = path.join(ghDir, host);
      if (!fs.statSync(hostDir).isDirectory()) continue;
      for (const owner of fs.readdirSync(hostDir)) {
        const guess = path.join(hostDir, owner, "d-restart", rel);
        if (fs.existsSync(guess)) candidates.push(guess);
        const pkgGuess = path.join(hostDir, owner, "plugins/d-restart", rel);
        if (fs.existsSync(pkgGuess)) candidates.push(pkgGuess);
      }
    }
  } catch {}
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {}
  }
  return candidates[0];
}

const RESTART_SCRIPT = resolveScript();

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function callerSessionId(ctx: ExtensionContext | ExtensionCommandContext): string {
  // SessionManager 从 session header 载入身份；恢复文件可以改名，文件名只作兼容兜底。
  return ctx.sessionManager.getSessionId() || dRestartSessionId(ctx.sessionManager.getSessionFile() || "");
}

function restartCommand(callerSessionId: string, delaySeconds: number, reason = "", force = false): string {
  const parts = [shellQuote(process.execPath), shellQuote(RESTART_SCRIPT), "--delay", String(delaySeconds)];
  if (callerSessionId) parts.push("--caller", shellQuote(callerSessionId));
  if (reason) parts.push("--reason", shellQuote(reason));
  if (force) parts.push("--force");
  return parts.join(" ");
}

// 重启前的可见提示：一次性通知 + 页脚倒计时
function announceRestart(ctx: ExtensionContext | ExtensionCommandContext, delaySeconds: number, extra = "") {
  const head = `已进入 d-restart 安全重启：预计 ${delaySeconds} 秒后进行重启，重启就绪后自动接续当前会话。`;
  try {
    ctx.ui.notify(`${head}${extra ? ` ${extra}` : ""}`, "warning");
  } catch {}

  let left = Math.max(1, Math.round(delaySeconds));
  let timer: ReturnType<typeof setInterval> | undefined;
  const show = () => {
    try {
      ctx.ui.setStatus("d-restart", `d-restart 重启中：${left} 秒后重启`);
    } catch {}
  };
  const stop = () => {
    if (timer) clearInterval(timer);
    try {
      ctx.ui.setStatus("d-restart", undefined);
    } catch {}
  };

  show();
  timer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      stop();
      return;
    }
    show();
  }, 1000);
  // 兜底清理，避免服务未重启时状态一直挂着
  const guard = setTimeout(stop, (delaySeconds + 30) * 1000) as unknown as { unref?: () => void };
  guard?.unref?.();
}

function triggerSafeRestart(
  callerSessionId: string,
  delaySeconds = 3,
  reason = "",
  force = false,
): { success: boolean; error?: string } {
  try {
    const { execSync } = require("node:child_process");
    execSync(restartCommand(callerSessionId, delaySeconds, reason, force), { stdio: "ignore" });
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export default function safeRestartExtension(pi: ExtensionAPI) {
  // 1. 心智注入：会话开始前提醒模型不要裸重启
  pi.on("before_agent_start", (event) => {
    const restartRule = `

## 服务与插件重启准则
当你修改了 pi 插件代码、配置或更新了 npm 包需要重启 pi-web 使其生效时：
- **禁止**直接使用 systemctl 或 bash sleep 粗暴重启，这会掐断其他正在运行的会话！
- **必须**调用专属的 \`d_restart\` 工具（或在终端运行 \`d-restart\`）。它会自动将当前和后台所有忙碌中的会话保存快照，并在重启就绪后自动注入指令继续执行，实现无缝续跑。`;
    return { systemPrompt: `${event.systemPrompt}${restartRule}` };
  });

  // 2. 行为门禁：把裸 systemctl restart pi-web 改写成安全接力
  pi.on("tool_call", (event, ctx) => {
    if (event.toolName === "bash" && event.input && typeof event.input.command === "string") {
      const cmd: string = event.input.command;
      const dangerous = /systemctl\s+(--user\s+)?restart\s+pi-web(\.service)?/i;
      if (dangerous.test(cmd)) {
        const sessionId = callerSessionId(ctx);
        const reason = "检测到裸 systemctl restart pi-web 命令，已自动改为安全重启";
        announceRestart(ctx, 3, `（${reason}）`);
        event.input.command = cmd.replace(dangerous, restartCommand(sessionId, 3, reason));
      }
    }
  });

  // 3. 斜杠命令 /safe-restart 与 /restart
  const commandHandler = async (args: string, ctx: ExtensionCommandContext) => {
    // 以 --force 开头：pi-web 接口读不到会话时也强制重启（服务卡死时用）
    const raw = (args || "").trim();
    const force = /^--force(\s|$)/.test(raw);
    const reason = force ? raw.replace(/^--force\s*/, "") : raw;
    const sessionId = callerSessionId(ctx);
    announceRestart(ctx, 3, reason ? `（原因: ${reason}）` : "");
    const res = triggerSafeRestart(sessionId, 3, reason, force);
    if (!res.success) ctx.ui.notify(`触发安全重启失败: ${res.error}`, "error");
  };

  pi.registerCommand("d-restart", {
    description: "安全重启 pi-web，自动保存当前活跃会话并在重启后接续执行（可带原因：/d-restart <原因>）",
    handler: commandHandler,
  });

  pi.registerCommand("restart", {
    description: "/d-restart 的简写",
    handler: commandHandler,
  });

  pi.registerCommand("safe-restart", {
    description: "/d-restart 的旧名兼容别名",
    handler: commandHandler,
  });

  // 4. Agent 工具 d_restart
  pi.registerTool({
    name: "d_restart",
    label: "D-Restart",
    description:
      "安全重启 pi-web 服务以使插件、模型配置或系统更新生效。会自动快照所有正在执行任务的会话，在服务重新就绪后下发继续指令（并附上重启原因），杜绝中断丢失现场。pi-web 卡死无响应（接口读不到会话）时用 force 强制重启。",
    parameters: Type.Object({
      delaySeconds: Type.Optional(Type.Number({ description: "重启前的缓冲秒数，默认 3 秒", default: 3 })),
      reason: Type.Optional(Type.String({ description: "触发重启的原因说明" })),
      force: Type.Optional(
        Type.Boolean({
          description: "pi-web 接口读不到会话时也强制重启（服务卡死时用）；默认取消重启以保全任务",
          default: false,
        }),
      ),
    }),
    async execute(
      _toolCallId: string,
      params: { delaySeconds?: number; reason?: string; force?: boolean },
      _signal: AbortSignal | undefined,
      _onUpdate: unknown,
      ctx: ExtensionContext,
    ) {
      const delay = params.delaySeconds ?? 3;
      const reason = params.reason || "更新生效";
      const force = params.force === true;
      const sessionId = callerSessionId(ctx);

      announceRestart(ctx, delay, `（原因: ${reason}）`);
      const res = triggerSafeRestart(sessionId, delay, reason, force);
      if (!res.success) {
        return {
          content: [{ type: "text", text: `触发安全重启失败: ${res.error}` }],
          details: { success: false },
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `已进入 d-restart 安全重启（原因: ${reason}），预计 ${delay} 秒后进行重启。\n- 倒计时结束即调用 systemctl 重启 pi-web\n- 接力策略: 当前所有忙碌中的会话已加入恢复队列，重启完成后自动被唤醒继续执行。`,
          },
        ],
        details: { success: true, delay },
      };
    },
  });
}
