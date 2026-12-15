/**
 * pi-cmd-guard — 命令级硬拦截
 *
 * 目的：把「会打印明文密钥的命令」变成发不出去，而不是执行完再遮蔽。
 * 触发点：tool_call（bash），返回 { block: true } 后命令根本不执行。
 *
 * 覆盖场景：2026-11-05 事故（sudo systemctl cat caddy 把 Environment=ALI_ACCESS_KEY_SECRET 打进上下文）。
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

/** Rust 返回空串表示放行，否则返回 JSON {name,why,alt}。 */
export function piCmdGuardCheck(command: string): string {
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
