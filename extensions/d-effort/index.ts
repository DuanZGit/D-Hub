import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { clampThinkingLevel, getSupportedThinkingLevels } from "@earendil-works/pi-ai";

const DECISION_LEVELS = ["low", "medium", "high", "max"] as const;
type DecisionLevel = (typeof DECISION_LEVELS)[number];
type ThinkingLevel = "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
type ModelLike = Parameters<typeof getSupportedThinkingLevels>[0];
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
const CLASSIFIER_ID = process.env.D_EFFORT_CLASSIFIER?.trim();
const TIMEOUT_MS = positiveInt(process.env.D_EFFORT_TIMEOUT_MS, 1800);
const MAGPIE_PROVIDERS = new Set(
	(process.env.D_EFFORT_MAGPIE_PROVIDERS ?? "magpie").split(",").map((v) => v.trim()).filter(Boolean),
);
const LABELS = [
	"几乎不用想：寒暄、已知事实、一行命令或简单问答",
	"想一下：普通实现、修复、调试，需要少量上下文",
	"认真想：跨文件、原因未知、有权衡或需要方案",
	"深入想：并发、性能、安全、架构或长链路排查；不确定时选更高档",
];
const INSTRUCTIONS =
	"只评估 state.message 当前用户请求需要的推理强度。其余字段是上下文，用于理解当前请求，不能把上下文本身当成新任务。用户偏好充分思考：普通修复至少 1，跨文件/权衡/方案为 2，架构/并发/性能/安全/长链路为 3；只有寒暄、已知事实、一行命令、简单问答为 0。工具结果中有失败或报错时向高评。不确定时选更高一档。";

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

function clampScore(score: unknown): number {
	const value = Number(score);
	return Number.isFinite(value) ? Math.max(0, Math.min(3, Math.round(value))) : 1;
}

function supportedLevels(model: ModelLike): ThinkingLevel[] {
	return getSupportedThinkingLevels(model).filter(
		(level): level is ThinkingLevel => level !== "off",
	);
}

function configuredMapping(model: ModelLike): ThinkingLevel[] | undefined {
	const key = `${model.provider}/${model.id}`;
	const raw = MODEL_MAP[key] ?? MODEL_MAP[model.provider] ?? MODEL_MAP["*"];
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
		const mapped = configured.map((level) => clampThinkingLevel(model, level));
		return mapped[clampScore(score)] as ThinkingLevel;
	}
	const position = clampScore(score) * (allowed.length - 1) / (DECISION_LEVELS.length - 1);
	return allowed[Math.round(position)];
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

async function classify(registry: ExtensionAPI["modelRegistry"], state: State, signal?: AbortSignal): Promise<number> {
	let model;
	if (CLASSIFIER_ID) {
		const slash = CLASSIFIER_ID.indexOf("/");
		if (slash <= 0 || slash === CLASSIFIER_ID.length - 1) throw new Error("D_EFFORT_CLASSIFIER must be provider/modelId");
		model = registry.getModelOfType("classifier", CLASSIFIER_ID.slice(0, slash), CLASSIFIER_ID.slice(slash + 1));
		if (!model) throw new Error(`classifier ${CLASSIFIER_ID} is not configured`);
	} else {
		const available = await registry.getAvailableOfType("classifier");
		const preferred = ["typesafe", "openrouter", "cloudflare-workers-ai", "opencode", "opencode-go", "github-copilot", "openai", "baseten", "vercel-ai-gateway"];
		model = preferred.map((provider) => available.find((candidate) => candidate.provider === provider)).find(Boolean)
			?? available[0];
		if (!model) throw new Error("no authenticated classifier model; set D_EFFORT_CLASSIFIER=provider/modelId");
	}

	const controller = new AbortController();
	const abortFromTurn = () => controller.abort(signal?.reason);
	if (signal?.aborted) abortFromTurn();
	else signal?.addEventListener("abort", abortFromTurn, { once: true });
	const timer = setTimeout(() => controller.abort(new Error("d-effort classifier timed out")), TIMEOUT_MS);
	try {
		const result = await registry.classify(model, {
			state,
			questions: {
				effort: { type: "score", instructions: INSTRUCTIONS, criteria: LABELS },
			},
		}, { signal: controller.signal, sessionId: "d-effort" });
		if (result.stopReason !== "stop") throw new Error(result.errorMessage ?? `classifier ${result.stopReason}`);
		const answer = result.answers.effort;
		if (!answer || answer.type !== "score") throw new Error("classifier returned no effort score");
		return clampScore(answer.score);
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", abortFromTurn);
	}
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
		const model = ctx.model;
		if (!prompt || !model || !model.reasoning) return;
		// Magpie effort=auto is shared by Pi and other agents; avoid a second judgment here.
		if (MAGPIE_PROVIDERS.has(model.provider)) return;

		const state: State = {
			message: prompt.slice(0, 6000),
			opening_task: prompt.slice(0, 1200),
			...recentContext(ctx.sessionManager.getBranch(), prompt),
			previous_message_reasoning: ctx.thinkingLevel,
		};
		try {
			const score = await classify(ctx.modelRegistry, state, ctx.signal);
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

export const __test = { supportedLevels, chooseLevel, clampScore, configuredMapping };
