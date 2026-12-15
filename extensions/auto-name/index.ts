/**
 * auto-name —— 会话聊到一定量就自动重新生成标题。
 *
 * 两层命名：
 *   1. agent 刚启动、会话还没有名字时，用第一条用户消息的前 N 字直接设名
 *      （零模型成本，通知/侧栏立刻可辨识）；
 *   2. 每轮 agent 彻底跑完后检查一次，距上次命名新增 ≥ AUTO_NAME_STEP 条
 *      用户消息就调 pi-web 的 POST /api/sessions/:id/auto-name 精修。
 * 首轮的 agent_start 常常拿不到会话条目（还没落盘），所以在 agent_settled
 * 里补一次临时名，保证只跑一轮就结束的会话也有名字。
 * 只在 pi-web 里生效；CLI 下没有 PI_SESSION_ID，扩展自己跳过。
 *
 * 三条纪律（借鉴 DeepSeek Harness 的 session-title 设计）：
 *   - 钉住：用户手动改过名之后，本会话永久停止自动命名；
 *   - 锚定：新标题与旧标题高度相似时保留旧标题，避免同主题反复换措辞；
 *   - 单飞：同一会话同时只允许一次命名，不同会话互不阻塞。
 *
 * 环境变量：
 *   AUTO_NAME_STEP      新增多少条用户消息触发一次精修（默认 3）
 *   AUTO_NAME_DEBOUNCE  两次命名最小间隔秒数（默认 300）
 *   AUTO_NAME_KEEP_SIM  新旧标题相似度 ≥ 该值就保留旧标题（默认 0.7，0 关闭）
 *   AUTO_NAME_OFF=1     临时关闭
 *   PI_WEB_PORT         实例端口（默认先试 30142，再试 30152）
 *
 * 状态与日志：~/.pi/agent/auto-name-state.json / auto-name.log
 * 解钉：删掉状态文件里该 sessionId 的条目即可恢复自动命名。
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { autoNameCountUsers, autoNameQuickName, autoNameSimilarity } from "@duanz/pi-rust-core";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const AGENT_DIR = join(homedir(), ".pi", "agent");
const STATE_FILE = join(AGENT_DIR, "auto-name-state.json");
const LOG_FILE = join(AGENT_DIR, "auto-name.log");

const STEP = Math.max(1, Number(process.env.AUTO_NAME_STEP ?? 3));
const QUICK_NAME_MAX = Math.max(6, Number(process.env.AUTO_NAME_QUICK_MAX ?? 24));
const DEBOUNCE_MS = Math.max(0, Number(process.env.AUTO_NAME_DEBOUNCE ?? 300)) * 1000;
const KEEP_SIM = Math.min(1, Math.max(0, Number(process.env.AUTO_NAME_KEEP_SIM ?? 0.7)));
const CANDIDATE_PORTS = [
	process.env.PI_WEB_PORT,
	"30142",
	"30152",
].filter((p): p is string => !!p);

type SessionState = {
	/** 已计入的合格用户消息数（不是会话条目数） */
	count: number;
	/** 上次命名时间 */
	at: number;
	/** 扩展自己写进去的标题，用来识别用户手动改名 */
	name?: string;
	/** 用户手动改过名：本会话永久停止自动命名 */
	pinned?: boolean;
};
type StateMap = Record<string, SessionState>;

function log(line: string) {
	try {
		const stamp = new Date().toISOString();
		appendFileSync(LOG_FILE, `${stamp} ${line}\n`);
	} catch {
		// 日志写不进去不影响主流程
	}
}

function loadState(): StateMap {
	try {
		return JSON.parse(readFileSync(STATE_FILE, "utf8")) as StateMap;
	} catch {
		return {};
	}
}

function sameState(a: SessionState | undefined, b: SessionState | undefined): boolean {
	return a?.count === b?.count && a?.at === b?.at && a?.name === b?.name && a?.pinned === b?.pinned;
}

/** 同步重读、只替换本会话；迟到的请求不能覆盖本会话的新结果或钉住标记。 */
function saveState(sessionId: string, next: SessionState, expected: SessionState | undefined): boolean {
	try {
		const state = loadState();
		if (state[sessionId]?.pinned || !sameState(state[sessionId], expected)) return false;
		state[sessionId] = next;
		writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
		return true;
	} catch (error) {
		log(`state save failed: ${error instanceof Error ? error.message : String(error)}`);
		return false;
	}
}

async function resolvePort(sessionId: string): Promise<string | null> {
	for (const port of CANDIDATE_PORTS) {
		try {
			const res = await fetch(`http://127.0.0.1:${port}/api/sessions/${sessionId}`, {
				signal: AbortSignal.timeout(3000),
			});
			if (res.ok) return port;
		} catch {
			// 端口不在或不是 pi-web，继续试下一个
		}
	}
	return null;
}

/** 按会话 id 加锁：A 会话在命名时，B 会话照常可以命名。 */
const inFlight = new Set<string>();



export default function autoName(pi: ExtensionAPI) {
	if (process.env.AUTO_NAME_OFF === "1") return;

	// 首条消息就把会话名定下来，短会话的通知标题才不会是“任务完成”。
	pi.on("agent_start", (_event, ctx) => {
		try {
			if (ctx.sessionManager.getSessionName()) return;
			const name = autoNameQuickName(JSON.stringify(ctx.sessionManager.getEntries()), QUICK_NAME_MAX);
			if (!name) return;
			const sessionId = process.env.PI_SESSION_ID ?? ctx.sessionManager.getSessionId();
			const last = sessionId ? loadState()[sessionId] : undefined;
			if (last?.pinned) return;
			pi.setSessionName(name);
			if (!sessionId) return;
			saveState(sessionId, {
				count: last?.count ?? 0,
				at: last?.at ?? 0,
				name,
				pinned: last?.pinned,
			}, last);
		} catch (error) {
			log(`quick name failed: ${error instanceof Error ? error.message : String(error)}`);
		}
	});

	pi.on("agent_settled", async (_event, ctx: ExtensionContext) => {
		const sessionId = process.env.PI_SESSION_ID ?? ctx.sessionManager.getSessionId();
		if (!sessionId) return;
		if (inFlight.has(sessionId)) return;

		const last = loadState()[sessionId];

		// 钉住：用户手动改过名，本会话不再自动命名。
		if (last?.pinned) return;

		const currentName = ctx.sessionManager.getSessionName() ?? "";
		if (last?.name && currentName && currentName !== last.name) {
			saveState(sessionId, { ...last, pinned: true }, last);
			log(`pinned ${sessionId}: user renamed "${last.name}" -> "${currentName}"`);
			return;
		}

		const count = autoNameCountUsers(JSON.stringify(ctx.sessionManager.getEntries()));
		const baseline = last?.count ?? 0;

		// 首轮的 agent_start 常常拿不到条目，补一次临时名。
		// 只在扩展自己没写过名字时补，避免跟手动清空名字的操作打架。
		if (!currentName && !last?.name) {
			const quick = autoNameQuickName(JSON.stringify(ctx.sessionManager.getEntries()), QUICK_NAME_MAX);
			if (quick) {
				pi.setSessionName(quick);
				saveState(sessionId, { count: baseline, at: last?.at ?? 0, name: quick, pinned: last?.pinned }, last);
				log(`quick ${sessionId}: "${quick}"`);
				return;
			}
		}
		if (count - baseline < STEP) return;
		if (last && Date.now() - last.at < DEBOUNCE_MS) return;

		// POST 会先在宿主设置候选标题再返回；该标题不算手动改名。
		const stillCurrent = (candidate?: string): boolean => {
			if (!sameState(loadState()[sessionId], last)) return false;
			const name = ctx.sessionManager.getSessionName() ?? "";
			if (name && name !== currentName && name !== candidate) {
				saveState(sessionId, { count: baseline, at: last?.at ?? 0, name: last?.name, pinned: true }, last);
				log(`pinned ${sessionId}: user renamed during request to "${name}"`);
				return false;
			}
			return true;
		};

		inFlight.add(sessionId);
		try {
			const port = await resolvePort(sessionId);
			if (!port) {
				log(`skip ${sessionId}: no pi-web answered`);
				return;
			}

			if (!stillCurrent()) return;
			const res = await fetch(`http://127.0.0.1:${port}/api/sessions/${sessionId}/auto-name`, {
				method: "POST",
				signal: AbortSignal.timeout(95_000),
			});
			const body = (await res.json().catch(() => ({}))) as { title?: string; error?: string };

			const title = body.title?.trim();
			if (!stillCurrent(title)) return;
			if (!res.ok || !title) {
				log(`fail ${sessionId}: HTTP ${res.status} ${body.error ?? ""}`);
				// 命名失败不推进基线，下一轮再试；但记时间防止刷屏重试
				saveState(sessionId, { count: baseline, at: Date.now(), name: last?.name, pinned: last?.pinned }, last);
				return;
			}

			// 锚定：新标题与旧标题高度相似就保留旧的，避免同主题反复换措辞。
			if (last?.name && KEEP_SIM > 0) {
				const score = autoNameSimilarity(last.name, title);
				if (score >= KEEP_SIM) {
					if (!saveState(sessionId, { count, at: Date.now(), name: last.name, pinned: last?.pinned }, last)) return;
					if (ctx.sessionManager.getSessionName() !== last.name) pi.setSessionName(last.name);
					log(`keep ${sessionId}: ${baseline} -> ${count} sim=${score.toFixed(2)} "${last.name}" (新候选 "${title}")`);
					return;
				}
			}

			if (!saveState(sessionId, { count, at: Date.now(), name: title, pinned: last?.pinned }, last)) return;
			log(`ok ${sessionId}: ${baseline} -> ${count} "${title}"`);
		} catch (error) {
			log(`error ${sessionId}: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			inFlight.delete(sessionId);
		}
	});
}
