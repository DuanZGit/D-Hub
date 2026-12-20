/**
 * pi-web-patch-keeper —— pi-web 被升级冲掉的本地补丁，自动重放。
 *
 * 背景：pi-web 的「完成通知显示项目名 + 会话名」等改动只能改在编译产物里
 * （.next/server/chunks、.next/static、public/sw.js），npm 升级会整包覆盖。
 * 所有改动登记在 ~/.pi/agent/.cn-patches/patches.json，由 apply.py 重放。
 *
 * 本扩展只做一件事：扩展加载时跑一次 apply.py。它幂等——已应用的跳过，
 * 只有被升级冲掉的才会被写回。有重放就在下个 agent_start 提醒你重启 pi-web。
 *
 * 环境变量：
 *   PI_WEB_PATCH_OFF=1        关闭
 *   PI_WEB_PATCH_INTERVAL_H   两次检查最小间隔小时数（默认 6）
 *
 * 日志：~/.pi/agent/.cn-patches/keeper.log
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { piWebPatchKeeperParseOutput } from "@duanz/pi-rust-core";
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PATCH_DIR = join(homedir(), ".pi", "agent", ".cn-patches");
const APPLY = join(PATCH_DIR, "apply.py");
const PATCH_GATE = [
	process.env.PI_WEB_PATCH_GATE,
	join(homedir(), "projects", "D-Hub", "scripts", "patch-gate.mjs"),
	join(homedir(), ".pi", "agent", "git", "github.com", "DuanZGit", "D-Hub", "scripts", "patch-gate.mjs"),
]
	.filter((candidate): candidate is string => Boolean(candidate))
	.find((candidate) => existsSync(candidate));
const STATE_FILE = join(PATCH_DIR, "keeper-state.json");
const LOG_FILE = join(PATCH_DIR, "keeper.log");

const INTERVAL_HOURS = process.env.PI_WEB_PATCH_INTERVAL_H ?? "6";

let pendingNote: string | null = null;

function log(line: string) {
	try {
		appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
	} catch {
		// 日志写不进去不影响主流程
	}
}

function runApply(): Promise<string> {
	// 有统一闸门时走 --apply-only：它会在改动前做快照与语法预检，失败回滚；
	// 没有安装 D-Hub 仓库时退回旧的 apply.py，保持扩展独立可用。
	const command = PATCH_GATE
		? { file: process.execPath, args: [PATCH_GATE, "--apply-only", "--patch-dir", PATCH_DIR] }
		: { file: "python3", args: [APPLY] };
	return new Promise((resolve, reject) => {
		execFile(command.file, command.args, { timeout: 60_000 }, (err, stdout, stderr) => {
			if (err) reject(new Error(`${err.message} ${stderr}`.trim()));
			else resolve(String(stdout));
		});
	});
}

function throttleDecision() {
	let state: string | null = null;
	try {
		state = readFileSync(STATE_FILE, "utf8");
	} catch {
		// 状态读取失败时按首次检查处理
	}
	return JSON.parse(
		piWebPatchKeeperParseOutput(
			JSON.stringify({ phase: "throttle", state, now: Date.now(), intervalHours: INTERVAL_HOURS }),
		),
	) as { throttleElapsed: boolean; stateAt: number };
}

async function checkAndReplay() {
	if (process.env.PI_WEB_PATCH_OFF === "1") return;
	if (!existsSync(APPLY)) return log("skip: apply.py 不存在");
	const decision = throttleDecision();
	if (!decision.throttleElapsed) return log("skip: 节流中");

	try {
		writeFileSync(STATE_FILE, `${JSON.stringify({ at: decision.stateAt })}\n`, "utf8");
	} catch {
		// 状态写不了就退化成每次都检查，仍然幂等
	}

	const output = await runApply();
	const result = JSON.parse(
		piWebPatchKeeperParseOutput(JSON.stringify({ phase: "output", output })),
	) as { applied: number; broken: number; logOutput: string; pendingNote: string | null };
	log(`applied=${result.applied} broken=${result.broken} :: ${result.logOutput}`);

	// Rust 仅在 applied > 0 时生成通知；无变化不覆盖尚未展示的通知。
	if (result.pendingNote) pendingNote = result.pendingNote;
}

export default function (pi: ExtensionAPI) {
	void checkAndReplay().catch((err: Error) => log(`error ${err.message}`));

	pi.on("agent_start", (_event, ctx: ExtensionContext) => {
		if (!pendingNote) return;
		const message = pendingNote;
		pendingNote = null;
		try {
			ctx.ui.notify(message, "warning");
		} catch {
			// 没有 UI 就只留日志
		}
	});
}
