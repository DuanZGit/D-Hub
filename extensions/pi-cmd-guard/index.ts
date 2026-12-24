/**
 * pi-cmd-guard — 命令级硬拦截
 *
 * 目的：把「会打印明文密钥的命令」变成发不出去，而不是执行完再遮蔽。
 * 触发点：tool_call（bash），返回 { block: true } 后命令根本不执行。
 *
 * 覆盖场景：2026-11-05 事故（sudo systemctl cat caddy 把 Environment=ALI_ACCESS_KEY_SECRET 打进上下文）。
 * 另外把绕过安全入口的裸命令（npm publish、直接跑旧 apply.py）导流到脚本闸门。
 *
 * 逃生门：PI_CMD_GUARD=off 关闭；或用户自己敲 `!` 命令（user_bash 不经过这里）。
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { piCmdGuardCheck as rustPiCmdGuardCheck } from "@duanz/pi-rust-core";

type BlockReason = {
  name: string;
  why: string;
  alt: string;
};

type WorkflowRule = BlockReason & { pattern: RegExp; skipIf?: RegExp };

// 这两类命令必须走唯一安全入口；密钥相关的底层规则仍在 Rust core 里。
const WORKFLOW_RULES: WorkflowRule[] = [
  {
    name: "直接 npm publish",
    why: "跳过发布预检，可能把构建残留或缺失入口的包发出去，发布后也没核对版本",
    alt: "node ~/projects/D-Hub/scripts/publish-all.mjs <包名或目录>（先 --check 预检；脚本会发布并核对 npm 版本）",
    pattern: /(?:^|[;&|(]\s*|\bsudo\s+)(?:npm|pnpm|yarn)\s+publish\b/,
  },
  {
    name: "直接跑旧补丁脚本",
    why: "绕过快照、重启后健康检查与失败自动回滚",
    alt: "node ~/projects/D-Hub/scripts/patch-gate.mjs（默认预检→备份→应用→安全重启→验收；--check 只预检）",
    pattern:
      /(?:^|[;&|(]\s*|\bsudo\s+)(?:python3?(?:\.\d+)?\s+[^\n|;&]*\.cn-patches\/apply\.py\b|(?:[^\s|;&]*\/)?\.cn-patches\/apply\.py\b)/,
  },
  {
    name: "裸跑浏览器（没套 2G 上限）",
    why: "Chromium 会吃掉整机内存；不套 browser-cap 就没有 MemoryMax=2G 兜底，还会经 D-Bus 自建 scope 逃出限制",
    alt: "~/.local/bin/browser-cap <原命令>（systemd-run --scope -p MemoryMax=2G 并清掉 DBUS_SESSION_BUS_ADDRESS）",
    pattern:
      /(?:^|[;&|(]\s*|\bsudo\s+)(?:(?:npx|pnpm\s+exec|yarn|python3?(?:\.\d+)?\s+-m)\s+)?(?:playwright\b|(?:[^\s|;&]*\/)?(?:chromium|chromium-browser|chrome-headless-shell|headless_shell|google-chrome|google-chrome-stable)\b)/,
    skipIf: /\bbrowser-cap\b/,
  },
];

function stripQuoted(input: string): string {
  let output = "";
  let quote: string | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === "\\" && quote === '"') {
        output += "  ";
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
        output += ch;
      } else {
        output += " ";
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      output += ch;
    } else {
      output += ch;
    }
  }
  return output;
}

/** 返回空串表示放行，否则返回 JSON {name,why,alt}。 */
export function piCmdGuardCheck(command: string): string {
  const probe = stripQuoted(command);
  for (const rule of WORKFLOW_RULES) {
    if (rule.skipIf && rule.skipIf.test(probe)) continue;
    if (rule.pattern.test(probe)) {
      return JSON.stringify({ name: rule.name, why: rule.why, alt: rule.alt });
    }
  }
  return rustPiCmdGuardCheck(command);
}

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", async (event) => {
    if (process.env.PI_CMD_GUARD === "off") return;
    if (event.toolName !== "bash") return;

    const cmd = String((event.input as any)?.command ?? "");
    if (!cmd) return;

    const result = piCmdGuardCheck(cmd);
    if (!result) return;
    const rule = JSON.parse(result) as BlockReason;
    return {
      block: true,
      reason:
        `[cmd-guard] 已拦下「${rule.name}」：${rule.why}。\n` +
        `改用：${rule.alt}\n` +
        `（这条拦截不依赖模型是否记得规则，命令根本没执行。确需放行时让用户自己敲 ! 命令。）`,
    };
  });
}
