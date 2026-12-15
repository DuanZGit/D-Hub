/**
 * SoL-Pi 状态栏（常驻）+ /sol 明细
 *
 * NVIDIA 的 sol-pi 插件只在自己省下东西时闪 4 秒（src/sol-pi/tui.ts: STATUS_DURATION_MS=4000），
 * 之后把状态清掉。这里把 observation-pack 的 ledger 汇总成一条常驻状态：
 *
 *   ⚡SoL 省 36M tok · 22 包          （状态栏）
 *   /sol                              （明细：包数、累计避免量、金额区间、Top 包）
 *
 * 数据源：<sessionDir>/sol-pi/<sessionId>/observation-pack/ledger.jsonl
 *   event=placeholder 的行里 removedTokens = 该次请求少发的 token（同一个包每次请求各记一条）
 *
 * 约束（与 antigravity-quota 一致）：事件驱动、不设定时器；只在同步阶段读缓存，
 * 不 await，避免会话重载后 ctx stale；异常静默。
 */
import { solPiStatsRender } from "@duanz/pi-rust-core";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const KEY = "sol-pi-stats";

type Stats = { inputJson: string };

/** 同一份 ledger 只在 (size, mtime) 变化时重新读取；价格每次取当前模型。 */
const cache = new Map<string, { stamp: string; ledger: string }>();

export function collect(ctx: any): Stats | null {
	try {
		const dir = ctx?.sessionManager?.getSessionDir?.();
		const sid = ctx?.sessionManager?.getSessionId?.();
		if (!dir || !sid) return null;
		const ledger = join(dir, "sol-pi", sid, "observation-pack", "ledger.jsonl");

		const stat = statSync(ledger);
		const stamp = `${stat.size}:${stat.mtimeMs}`;
		const hit = cache.get(ledger);
		const contents = hit?.stamp === stamp ? hit.ledger : readFileSync(ledger, "utf8");
		if (hit?.stamp !== stamp) cache.set(ledger, { stamp, ledger: contents });

		return { inputJson: JSON.stringify({
			ledger: contents,
			inputPrice: Number(ctx?.model?.cost?.input) || 0,
			cacheReadPrice: Number(ctx?.model?.cost?.cacheRead) || 0,
		}) };
	} catch {
		return null;
	}
}

export function statusText(stats: Stats | null): string {
	return solPiStatsRender(stats?.inputJson ?? "null", "status");
}

export function detailText(stats: Stats | null): string {
	return solPiStatsRender(stats?.inputJson ?? "null", "detail");
}

export default function (pi: ExtensionAPI) {
	const render = (ctx: any) => {
		try {
			const text = statusText(collect(ctx));
			ctx.ui.setStatus(KEY, text || undefined);
		} catch {
			/* ctx stale 或读不到 ledger：下个事件再试 */
		}
	};

	pi.on("session_start", (_e: any, ctx: any) => render(ctx));
	pi.on("turn_start", (_e: any, ctx: any) => render(ctx));
	pi.on("turn_end", (_e: any, ctx: any) => render(ctx));

	pi.registerCommand("sol", {
		description: "查看 SoL-Pi 本会话省下的 token（observation-pack 汇总）",
		handler: async (_a: any, ctx: any) => {
			try {
				ctx.ui.notify(detailText(collect(ctx)), "info");
			} catch {
				/* ctx 失效则静默 */
			}
		},
	});
}
