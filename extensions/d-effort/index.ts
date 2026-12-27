import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { clampThinkingLevel, getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type Level = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
type Model = Parameters<typeof getSupportedThinkingLevels>[0];
type Registry = ExtensionContext["modelRegistry"];
type State = Record<string, string>;
type Decision = { score: number; inherit: boolean; risky: boolean };
type Saved = { model: string; score: number; level: Level };
const ORDER: Level[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const TIERS = ["low", "medium", "high", "max"];
const ENTRY = "d-effort-decision";
const MODE = "d-effort-mode";
const CRITERIA = [
	"几乎不用想：寒暄、已知事实、一行命令、简单问答",
	"想一下：普通实现、修复、调试，需要少量上下文",
	"认真想：跨文件、原因未知、有权衡或需要方案",
	"深入想：并发、性能、安全、架构、长链路排查",
];
const QUESTIONS = {
	effort: {
		type: "score" as const,
		instructions: "评估 state.message 的推理难度，其他字段只作上下文。用户偏好充分思考：普通修复至少1，跨文件/权衡/方案2，架构/并发/安全/长链路3。工具结果报错时向高评，不确定时向高评。寒暄等简单新问题仍为0。分数范围0到3。",
		criteria: CRITERIA,
	},
	inherit: {
		type: "choice" as const,
		instructions: "当前message是否只是在接续或确认上一轮任务，没有新问题？",
		criteria: { continue: "接续或确认上一轮任务", new: "新问题或新要求" },
	},
	risk: {
		type: "choice" as const,
		instructions: "当前执行是否影响生产、真实资金或暴露凭据？只讨论或写代码为常规。",
		criteria: { risky: "执行影响生产、真实资金或暴露凭据", routine: "常规任务" },
	},
};

function scoreOf(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 3) {
		throw new Error("classifier score must be a finite number in [0,3]");
	}
	return Math.min(3, Math.floor(value + 0.65));
}

/** Pi owns null/omitted level semantics and provider-specific budget support. */
function supported(model: Model): Level[] {
	return getSupportedThinkingLevels(model).filter((level) => level !== "off");
}

function mappingOf(raw: string | undefined, model: Model): Level[] | undefined {
	if (!raw) return;
	const maps = JSON.parse(raw);
	const mapping = maps[`${model.provider}/${model.id}`] ?? maps[model.provider] ?? maps["*"];
	if (mapping === undefined) return;
	if (!Array.isArray(mapping) || mapping.length !== 4 || mapping.some((v) => !ORDER.includes(v) || v === "off")) {
		throw new Error("D_EFFORT_MODEL_MAP requires four non-off Pi levels");
	}
	const fitted = mapping.map((level) => clampThinkingLevel(model, level));
	if (fitted.some((v, i) => v === "off" || (i > 0 && ORDER.indexOf(v) < ORDER.indexOf(fitted[i - 1])))) {
		throw new Error("model mapping must be nondecreasing and keep reasoning enabled");
	}
	return fitted;
}

function chooseLevel(score: number, model: Model, override?: string): Level | undefined {
	const levels = supported(model);
	if (!levels.length) return;
	const custom = mappingOf(override, model);
	if (custom) return custom[scoreOf(score)];
	const targets: Level[] = ["low", "medium", "high", levels.at(-1)!];
	const fitted = clampThinkingLevel(model, targets[scoreOf(score)]);
	return fitted === "off" ? levels[0] : fitted;
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text).join("\n");
}

function history(entries: unknown[], prompt: string): State {
	const messages = entries.flatMap((entry: any) => entry?.type === "message" && entry.message
		? [{ role: entry.message.role, text: textOf(entry.message.content) }] : []);
	// The latest user entry is already appended when before_agent_start fires.
	if (messages.at(-1)?.role === "user" && messages.at(-1)?.text.trim() === prompt.trim()) messages.pop();
	const users = messages.filter((m) => m.role === "user" && m.text);
	const last = (role: string) => messages.filter((m) => m.role === role).at(-1)?.text ?? "";
	return {
		opening_task: (users[0]?.text || prompt).slice(0, 1200),
		previous_user_message: (users.at(-1)?.text ?? "").slice(-1200),
		previous_assistant_reply: last("assistant").slice(-1200),
		recent_tool_results: messages.filter((m) => ["toolResult", "tool"].includes(m.role))
			.slice(-3).map((m) => m.text.slice(-800)).join("\n").slice(-1800),
	};
}

function latest(entries: readonly any[], type: string): any {
	return entries.filter((e) => e.type === "custom" && e.customType === type).at(-1)?.data;
}

function owner(model: Model): boolean {
	const providers = (process.env.D_EFFORT_MAGPIE_PROVIDERS ?? "magpie").split(",").map((s) => s.trim());
	return providers.includes(model.provider);
}

type MagpieRoute = { pick?: string; effort?: string; score?: number };

function localDay(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function tail(file: string, maxBytes: number): string[] {
	let fd: number | undefined;
	try {
		fd = openSync(file, "r");
		const size = fstatSync(fd).size;
		const start = Math.max(0, size - maxBytes);
		const buffer = Buffer.alloc(size - start);
		readSync(fd, buffer, 0, buffer.length, start);
		const lines = buffer.toString("utf8").split("\n");
		if (start > 0) lines.shift();
		return lines;
	} catch {
		return [];
	} finally {
		if (fd !== undefined) closeSync(fd);
	}
}

/**
 * Magpie writes one routing-log line per upstream request. The gateway's tier pick is rule.pick; the
 * classifier's 0..3 score sits on the line that made the decision, later requests of the turn hold it.
 */
function magpieRoute(responseId: string | undefined, sessionId: string, now = new Date()): MagpieRoute | undefined {
	const dir = process.env.MAGPIE_ROUTING_DIR ?? join(homedir(), ".config", "magpie", "routing");
	const days: [string, number][] = [[localDay(now), 4 << 20], [localDay(new Date(now.getTime() - 86400000)), 512 << 10]];
	let matched: MagpieRoute | undefined;
	let sessionRoute: MagpieRoute | undefined;
	let score: number | undefined;
	for (const [day, maxBytes] of days) {
		const lines = tail(join(dir, `${day}.jsonl`), maxBytes);
		for (let i = lines.length - 1; i >= 0; i--) {
			const line = lines[i];
			if (!line.trim()) continue;
			let entry: any;
			try { entry = JSON.parse(line); } catch { continue; }
			const rule = entry.rule ?? {};
			const pick = typeof rule.pick === "string" ? rule.pick : undefined;
			const effort = typeof rule.effort === "string" ? rule.effort : undefined;
			if (entry.session === sessionId) {
				if (score === undefined && typeof rule.classified?.score === "number") score = rule.classified.score;
				if (!sessionRoute && (pick || effort)) sessionRoute = { pick, effort };
			}
			if (responseId && !matched && entry.responseId === responseId) matched = { pick, effort };
		}
	}
	const route = responseId ? matched : sessionRoute;
	return route ? { ...route, score } : undefined;
}

function magpieStatus(route: MagpieRoute | undefined): string {
	if (!route) return "Magpie · gateway decides";
	if (route.pick) return route.score !== undefined ? `Magpie · ${route.pick} · tier ${route.score}` : `Magpie · ${route.pick}`;
	if (route.effort) return `Magpie · 直通 ${route.effort}`;
	return "Magpie · gateway decides";
}

/** A deadline bounds discovery, authentication and transport, including adapters that ignore AbortSignal. */
async function classify(registry: Registry, state: State, sessionId: string, turnSignal?: AbortSignal): Promise<Decision> {
	const timeout = Number(process.env.D_EFFORT_TIMEOUT_MS ?? "1800");
	if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 15000) throw new Error("timeout must be 1..15000ms");
	const ctl = new AbortController();
	let timer: ReturnType<typeof setTimeout>;
	let rejectAbort: (error: Error) => void = () => {};
	const interrupted = new Promise<never>((_, reject) => { rejectAbort = reject; });
	const abort = () => { ctl.abort(); rejectAbort(new Error("d-effort classification aborted or timed out")); };
	turnSignal?.addEventListener("abort", abort, { once: true });
	timer = setTimeout(abort, timeout);
	if (turnSignal?.aborted) abort();
	try {
		return await Promise.race([interrupted, (async () => {
			const endpoint = process.env.D_EFFORT_URL;
			if (endpoint) {
				const response = await fetch(endpoint, {
					method: "POST", headers: { "content-type": "application/json" }, signal: ctl.signal,
					body: JSON.stringify({ state, questions: { effort: QUESTIONS.effort } }),
				});
				if (!response.ok) throw new Error(`bridge HTTP ${response.status}`);
				const body: any = await response.json();
				if (body.meta?.degraded) throw new Error("bridge upstreams unavailable");
				return { score: scoreOf(body.answers?.effort?.score), inherit: false, risky: false };
			}
			const id = process.env.D_EFFORT_CLASSIFIER;
			if (!id || id.indexOf("/") <= 0) throw new Error("set D_EFFORT_CLASSIFIER=provider/modelId or D_EFFORT_URL");
			const slash = id.indexOf("/");
			const model = registry.getModelOfType("classifier", id.slice(0, slash), id.slice(slash + 1));
			if (!model) throw new Error(`classifier ${id} not found`);
			const result = await registry.classify(model, { state, questions: QUESTIONS }, { signal: ctl.signal, sessionId });
			if (result.stopReason !== "stop") throw new Error(result.errorMessage ?? result.stopReason);
			const a = result.answers;
			if (a.effort?.type !== "score" || a.inherit?.type !== "choice" || a.risk?.type !== "choice"
				|| !["continue", "new"].includes(a.inherit.choice) || !["risky", "routine"].includes(a.risk.choice)) {
				throw new Error("incomplete classifier answer");
			}
			return { score: scoreOf(a.effort.score), inherit: a.inherit.choice === "continue", risky: a.risk.choice === "risky" };
		})()]);
	} finally {
		clearTimeout(timer!);
		turnSignal?.removeEventListener("abort", abort);
	}
}

export default function dEffort(pi: ExtensionAPI) {
	let generation = 0;
	const reset = (_event: unknown, ctx: ExtensionContext) => { generation++; ctx.ui.setStatus("d-effort", undefined); };
	pi.on("session_start", reset);
	pi.on("session_switch", reset);
	pi.on("session_tree", reset);
	pi.on("model_select", reset);
	pi.registerCommand("effort", {
		description: "Auto reasoning: /effort, /effort off, /effort auto",
		handler: async (args, ctx) => {
			const mode = args.trim().toLowerCase();
			if (["off", "auto", "on"].includes(mode)) {
				generation++;
				pi.appendEntry(MODE, { automatic: mode !== "off" });
			}
			const automatic = latest(ctx.sessionManager.getBranch(), MODE)?.automatic !== false;
			ctx.ui.notify(`d-effort: ${automatic ? "auto" : "off"}; ${ctx.model && owner(ctx.model) ? "Magpie owns routing" : `Pi ${ctx.thinkingLevel}`}`, "info");
		},
	});
	pi.on("before_agent_start", async (event, ctx) => {
		if (event.messageType !== "user" || !event.prompt?.trim() || !ctx.model?.reasoning) return;
		const model = ctx.model;
		const entries = ctx.sessionManager.getBranch();
		if (latest(entries, MODE)?.automatic === false) { ctx.ui.setStatus("d-effort", "manual"); return; }
		if (owner(model)) { ctx.ui.setStatus("d-effort", "Magpie · gateway decides"); return; }
		if (!supported(model).length) return;
		const epoch = generation;
		const id = `${model.provider}/${model.id}`;
		const sessionId = ctx.sessionManager.getSessionId();
		const current = pi.getThinkingLevel();
		const saved = latest(entries, ENTRY) as Saved | undefined;
		const previous = saved?.model === id ? saved : undefined;
		const state: State = { message: event.prompt.slice(0, 6000), ...history(entries, event.prompt) };
		if (previous) state.previous_message_reasoning = TIERS[previous.score];
		try {
			const decision = await classify(ctx.modelRegistry, state, sessionId, ctx.signal);
			if (epoch !== generation || ctx.signal?.aborted || ctx.sessionManager.getSessionId() !== sessionId
				|| pi.getThinkingLevel() !== current) return;
			let score = decision.score;
			if (decision.inherit && previous) score = Math.max(score, previous.score);
			if (decision.risky) score = Math.max(score, 2);
			const level = chooseLevel(score, model, process.env.D_EFFORT_MODEL_MAP);
			if (!level) return;
			pi.setThinkingLevel(level);
			const effective = pi.getThinkingLevel();
			pi.appendEntry(ENTRY, { model: id, score, level: effective });
			ctx.ui.setStatus("d-effort", `auto · ${effective} · tier ${score}`);
		} catch {
			if (epoch === generation) ctx.ui.setStatus("d-effort", "unavailable · current level retained");
		}
	});
	const showMagpie = (ctx: ExtensionContext, responseId: string | undefined, sessionId: string, epoch: number, attempt = 0) => {
		if (epoch !== generation || ctx.sessionManager.getSessionId() !== sessionId) return;
		const route = magpieRoute(responseId, sessionId);
		// The routing-log line can land a few ms after message_end.
		if (!route && attempt < 4) {
			setTimeout(() => showMagpie(ctx, responseId, sessionId, epoch, attempt + 1), 150 * (attempt + 1));
			return;
		}
		if (epoch !== generation) return;
		ctx.ui.setStatus("d-effort", magpieStatus(route));
	};
	pi.on("message_end", (event, ctx) => {
		const message = event.message as any;
		if (message?.role !== "assistant" || !ctx.model?.reasoning || !owner(ctx.model)) return;
		if (latest(ctx.sessionManager.getBranch(), MODE)?.automatic === false) return;
		const responseId = typeof message.responseId === "string" ? message.responseId : undefined;
		showMagpie(ctx, responseId, ctx.sessionManager.getSessionId(), generation);
	});
}

export const __test = { supported, chooseLevel, scoreOf, mappingOf, textOf, history, classify, owner, magpieRoute, magpieStatus };
