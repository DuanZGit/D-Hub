import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const DECISION_LEVELS = ["low", "medium", "high", "max"] as const;
type DecisionLevel = (typeof DECISION_LEVELS)[number];
type ThinkingLevel = "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
type ModelLike = {
	provider: string;
	id: string;
	reasoning?: boolean;
	thinkingLevelMap?: Partial<Record<ThinkingLevel | "off", string | null>>;
};
type State = {
	message: string;
	opening_task?: string;
	previous_user_message?: string;
	previous_assistant_reply?: string;
	recent_tool_results?: string;
	previous_message_reasoning?: string;
};

const THINKING_ORDER: ThinkingLevel[] = ["minimal", "low", "medium", "high", "xhigh", "max"];
const MODEL_MAP = parseModelMap(process.env.D_EFFORT_MODEL_MAP ?? "{}");
const ENDPOINT = (process.env.D_EFFORT_URL ?? "http://127.0.0.1:18998/bridge").replace(/\/$/, "");
const TIMEOUT_MS = positiveInt(process.env.D_EFFORT_TIMEOUT_MS, 1800);
const MAGPIE_PROVIDERS = new Set(
	(process.env.D_EFFORT_MAGPIE_PROVIDERS ?? "magpie").split(",").map((v) => v.trim()).filter(Boolean),
);
const LABELS = ["low", "medium", "high", "max"];

function positiveInt(raw: string | undefined, fallback: number): number {
	const value = Number(raw);
	return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function parseModelMap(raw: string): Record<string, unknown> {
	try {
		const value: unknown = JSON.parse(raw);
		return value && typeof value === "object" && !Array.isArray(value)
			? value as Record<string, unknown>
			: {};
	} catch {
		return {};
	}
}

function mapKey(model: ModelLike): string {
	return `${model.provider}/${model.id}`;
}

function supportedLevels(model: ModelLike): ThinkingLevel[] {
	if (model.reasoning === false) return [];
	const map = model.thinkingLevelMap;
	if (!map) return ["low", "medium", "high", "max"];
	return THINKING_ORDER.filter((level) => map[level] != null);
}

function configuredMapping(model: ModelLike): ThinkingLevel[] | undefined {
	const raw = MODEL_MAP[mapKey(model)] ?? MODEL_MAP[model.provider] ?? MODEL_MAP["*"];
	if (!Array.isArray(raw)) return undefined;
	const valid = raw.filter((level): level is ThinkingLevel =>
		typeof level === "string" && THINKING_ORDER.includes(level as ThinkingLevel),
	);
	return valid.length === DECISION_LEVELS.length ? valid : undefined;
}

function chooseLevel(score: unknown, model: ModelLike): ThinkingLevel | undefined {
	const allowed = supportedLevels(model);
	if (!allowed.length) return undefined;
	const configured = configuredMapping(model);
	if (configured) {
		const supported = configured.map((level) =>
			allowed.includes(level) ? level : nearestSupported(level, allowed),
		);
		return supported[clampScore(score)];
	}
	// Spread the four decision tiers across the model's actual declared capabilities.
	const position = clampScore(score) * (allowed.length - 1) / (DECISION_LEVELS.length - 1);
	return allowed[Math.round(position)];
}

function clampScore(score: unknown): number {
	const value = Number(score);
	return Number.isFinite(value) ? Math.max(0, Math.min(3, Math.round(value))) : 1;
}

function nearestSupported(target: ThinkingLevel, allowed: ThinkingLevel[]): ThinkingLevel {
	const targetIndex = THINKING_ORDER.indexOf(target);
	return allowed.reduce((best, level) =>
		Math.abs(THINKING_ORDER.indexOf(level) - targetIndex) < Math.abs(THINKING_ORDER.indexOf(best) - targetIndex)
			? level
			: best,
	);
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part) => {
		if (!part || typeof part !== "object") return "";
		const item = part as { type?: string; text?: string };
		return item.type === "text" ? item.text ?? "" : "";
	}).filter(Boolean).join("\n");
}

function recentContext(entries: unknown[], prompt: string) {
	const messages = entries.map((entry) => {
		if (!entry || typeof entry !== "object") return undefined;
		const message = (entry as { message?: unknown }).message;
		if (!message || typeof message !== "object") return undefined;
		const item = message as { role?: string; content?: unknown };
		return { role: item.role, text: textOf(item.content) };
	}).filter((x): x is { role: string | undefined; text: string } => Boolean(x?.text));
	const users = messages.filter((m) => m.role === "user" && m.text !== prompt);
	const assistants = messages.filter((m) => m.role === "assistant");
	const tools = messages.filter((m) => m.role === "tool").slice(-3);
	return {
		previous_user_message: users.at(-1)?.text.slice(-1200),
		previous_assistant_reply: assistants.at(-1)?.text.slice(-1200),
		recent_tool_results: tools.map((m) => m.text.slice(-1200)).join("\n---\n").slice(-2400),
	};
}

async function classify(state: State, signal?: AbortSignal): Promise<number> {
	const response = await fetch(ENDPOINT, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			state,
			questions: { effort: { type: "score", criteria: LABELS } },
		}),
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (!response.ok) throw new Error(`classifier HTTP ${response.status}`);
	const body = await response.json() as {
		answers?: { effort?: { score?: unknown; label?: unknown } };
	};
	const answer = body.answers?.effort;
	if (!answer || !Number.isFinite(Number(answer.score))) throw new Error("classifier returned no effort score");
	return clampScore(answer.score);
}

export default function dEffort(pi: ExtensionAPI) {
	let automatic = true;
	let lastAutoLevel: ThinkingLevel | undefined;

	pi.registerCommand("effort", {
		description: "查看/控制本会话的自动推理档位",
		handler: async (args, ctx) => {
			const action = args.trim().toLowerCase();
			if (action === "off") {
				automatic = false;
				ctx.ui.notify("d-effort 已关闭；手动选择的档位会保留", "info");
				return;
			}
			if (action === "auto" || action === "on") {
				automatic = true;
				ctx.ui.notify("d-effort 已开启", "info");
				return;
			}
			ctx.ui.notify(
				`d-effort: ${automatic ? "auto" : "off"}; 当前 ${ctx.thinkingLevel}; 最近自动档位 ${lastAutoLevel ?? "尚无"}`,
				"info",
			);
		},
	});

	pi.on("before_agent_start", async (event, ctx) => {
		if (!automatic || event.messageType !== "user") return;
		const prompt = event.prompt?.trim();
		const model = ctx.model as ModelLike | undefined;
		if (!prompt || !model || !model.reasoning) return;
		// Magpie 的 effort=auto 是跨 Agent 的唯一判档入口。Pi 不重复请求决策模型。
		if (MAGPIE_PROVIDERS.has(model.provider)) return;

		const context = recentContext(ctx.sessionManager.getBranch(), prompt);
		const state: State = {
			message: prompt.slice(0, 6000),
			opening_task: prompt.slice(0, 1200),
			...context,
			previous_message_reasoning: ctx.thinkingLevel,
		};
		try {
			const score = await classify(state, ctx.signal);
			const level = chooseLevel(score, model);
			if (!level || level === ctx.thinkingLevel) return;
			pi.setThinkingLevel(level);
			lastAutoLevel = level;
			ctx.ui.setStatus("d-effort", `auto · ${level} · ${model.provider}/${model.id}`);
		} catch (error) {
			// Fail open: a failed classifier preserves the user's current setting.
			ctx.ui.setStatus("d-effort", "classifier unavailable · keeping current level");
			console.warn(`[d-effort] ${error instanceof Error ? error.message : String(error)}`);
		}
	});
}

export const __test = { supportedLevels, chooseLevel, clampScore, nearestSupported, configuredMapping };
export type { ModelLike, ThinkingLevel };
