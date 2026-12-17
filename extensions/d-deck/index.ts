/**
 * d-deck —— 决策台生成工具
 *
 * 模型只提供结构化卡片数据，渲染（模板、徽标、编号、复制提示词）全在代码里。
 * 输出默认写到 <cwd>/docs/<标题>.html，同时保存一份 .deck.md 简写稿。
 *
 * 渲染后端：assets/deck.py + assets/decision-deck-template.html（随包分发）。
 */

import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import process from "node:process";

declare const __dirname: string | undefined;

const MACROS = ["试点", "分步", "延后", "问我", "对比"] as const;

function findRenderer(): string {
	const candidates: string[] = [];
	if (process.env.D_DECK_RENDERER) candidates.push(process.env.D_DECK_RENDERER);
	try {
		if (typeof __dirname === "string") candidates.push(join(__dirname, "assets", "deck.py"));
	} catch {}
	const home = process.env.HOME || "";
	if (home) {
		candidates.push(join(home, ".pi/agent/templates/deck.py"));
		candidates.push(join(home, "projects/D-Hub/extensions/d-deck/assets/deck.py"));
	}
	for (const c of candidates) {
		if (existsSync(c)) return c;
	}
	throw new Error(
		"找不到决策台渲染器 deck.py（可设环境变量 D_DECK_RENDERER 指向它）",
	);
}

function slugify(s: string): string {
	const cleaned = s
		.trim()
		.replace(/[\\/:*?"<>|]/g, "")
		.replace(/\s+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "");
	return cleaned || "deck";
}

function uniquePath(base: string, ext: string): string {
	let p = `${base}${ext}`;
	for (let i = 2; existsSync(p); i++) p = `${base}-${i}${ext}`;
	return p;
}

function asText(v: unknown): string {
	return typeof v === "string" ? v.trim() : "";
}

function oneLine(s: string): string {
	return s.replace(/\r?\n/g, " ").trim();
}

function buildSpec(params: any): string {
	const lines: string[] = [];
	const title = asText(params.title);
	if (!title) throw new Error("title 不能为空");
	lines.push(`# ${oneLine(title)}`);
	const subtitle = asText(params.subtitle);
	if (subtitle) {
		for (const ln of subtitle.split(/\r?\n/)) if (ln.trim()) lines.push(`> ${ln.trim()}`);
	}

	const counters: Record<string, number> = { a: 0, b: 0, c: 0, d: 0 };
	const cards = Array.isArray(params.cards) ? params.cards : [];
	if (cards.length === 0) throw new Error("cards 不能为空，至少一张卡");

	for (const card of cards) {
		const badge = (asText(card.badge) || "b").toLowerCase().slice(0, 1);
		if (!(badge in counters)) {
			throw new Error(`卡「${asText(card.title)}」的 badge 必须是 a/b/c/d 之一`);
		}
		const cardTitle = oneLine(asText(card.title));
		if (!cardTitle) throw new Error("每张卡都要有 title");
		counters[badge] += 1;
		lines.push("");
		lines.push(`## ${badge}${counters[badge]} ${cardTitle}`);

		if (card.multi === true) lines.push("multi");

		const bg = asText(card.background);
		if (bg) {
			for (const ln of bg.split(/\r?\n/)) lines.push(ln);
		}

		const cmp = card.compare;
		if (cmp && Array.isArray(cmp.headers) && cmp.headers.length > 0) {
			lines.push(`cmp: | ${cmp.headers.map((h: any) => oneLine(String(h))).join(" | ")}`);
			for (const row of Array.isArray(cmp.rows) ? cmp.rows : []) {
				if (!Array.isArray(row) || row.length !== cmp.headers.length) {
					throw new Error(`卡「${cardTitle}」的 compare 行长度与表头不一致`);
				}
				lines.push(`cmp: | ${row.map((c: any) => oneLine(String(c))).join(" | ")}`);
			}
		}

		for (const sub of Array.isArray(card.subItems) ? card.subItems : []) {
			const label = oneLine(asText(sub?.label ?? sub));
			if (!label) continue;
			const checked = sub?.defaultChecked !== false;
			lines.push(`${checked ? "sub:" : "sub!:"} ${label}`);
		}

		const ph = asText(card.customPlaceholder);
		if (ph) lines.push(`ph: ${oneLine(ph)}`);

		const img = card.image;
		if (typeof img === "string" && img.trim()) {
			lines.push(`img: ${img.trim()} | `);
		} else if (img && typeof img === "object" && img.src) {
			lines.push(`img: ${String(img.src).trim()} | ${oneLine(asText(img.caption))}`);
		}
		for (const g of Array.isArray(card.gallery) ? card.gallery : []) {
			if (!g?.src) continue;
			lines.push(`gal: ${String(g.src).trim()} | ${oneLine(asText(g.caption))}`);
		}
		for (const l of Array.isArray(card.links) ? card.links : []) {
			if (!l?.url) continue;
			lines.push(`link: ${oneLine(asText(l.label) || String(l.url))} | ${String(l.url).trim()}`);
		}

		const macros = Array.isArray(card.macros) ? card.macros : [];
		if (macros.length > 0) {
			for (const m of macros) {
				if (!MACROS.includes(String(m) as any)) {
					throw new Error(`未知的推进方式「${m}」，可用：${MACROS.join(" / ")}`);
				}
			}
			lines.push(macros.map((m: any) => `+${m}`).join(" "));
		}

		const options = Array.isArray(card.options) ? card.options : [];
		if (options.length === 0) {
			throw new Error(`卡「${cardTitle}」至少要有 1 个选项`);
		}
		let recommendedCount = 0;
		for (const opt of options) {
			const label = oneLine(asText(opt?.label ?? opt));
			if (!label) throw new Error(`卡「${cardTitle}」有选项缺少 label`);
			const detail = oneLine(asText(opt?.detail ?? opt?.note ?? opt?.description));
			const recommended = opt?.recommended === true;
			if (recommended) {
				recommendedCount += 1;
				if (recommendedCount > 1 && card.multi !== true) {
					throw new Error(`卡「${cardTitle}」是单选卡，recommended 只能有一个（多选请设 multi: true）`);
				}
			}
			const marker = recommended ? "*" : "-";
			lines.push(detail ? `${marker} ${label} | ${detail}` : `${marker} ${label}`);
		}
	}
	lines.push("");
	return lines.join("\n");
}

export default function dDeck(pi: ExtensionAPI) {
	pi.registerTool({
		name: "d_deck",
		label: "生成决策台",
		description:
			"把需要用户拍板的选择渲染成交互式决策台 HTML（卡片 + 选项 + 推荐 + 一键复制）。" +
			"下一步取决于用户选择时用：选方案/范围/优先级/口径、要用户补信息、做不做；" +
			"用户说「列清单 / 给选项 / 对比」也直接出卡。只传结构化数据，HTML 由代码生成。",
		promptSnippet: "有岔路需要用户拍板时生成决策台 HTML",
		promptGuidelines: [
			"下一步取决于用户选择时调 d_deck，不要只在回复里列文字选项。",
			"一卡一事：每个独立分叉一张卡；选项写清代价，推荐项 recommended: true（单选卡只能一个）。",
			"badge 含义：a 立即做 / b 需权衡 / c 需给信息 / d 你来办。",
			"出卡后回复只给 HTML 绝对路径，等用户选择确认后再动手。",
		],
		parameters: Type.Object({
			title: Type.String({ description: "页面标题" }),
			subtitle: Type.Optional(Type.String({ description: "副标题" })),
			output: Type.Optional(
				Type.String({
					description: "输出 HTML 路径（相对 cwd 或绝对路径）；默认 docs/<标题>.html",
				}),
			),
			cards: Type.Array(
				Type.Object({
					title: Type.String({ description: "卡片标题" }),
					badge: Type.Optional(
						Type.String({
							description: "徽标字母：a 立即做 / b 需权衡 / c 需给信息 / d 你来办，默认 b",
						}),
					),
					background: Type.Optional(Type.String({ description: "背景说明（多行）" })),
					multi: Type.Optional(Type.Boolean({ description: "是否多选" })),
					options: Type.Array(
						Type.Object({
							label: Type.String({ description: "选项标签" }),
							detail: Type.Optional(Type.String({ description: "选项说明 / 代价" })),
							recommended: Type.Optional(Type.Boolean({ description: "推荐项（默认选中）" })),
						}),
					),
					macros: Type.Optional(
						Type.Array(Type.String(), {
							description: "追加常用推进方式，可含：试点 / 分步 / 延后 / 问我 / 对比",
						}),
					),
					compare: Type.Optional(
						Type.Object({
							headers: Type.Array(Type.String()),
							rows: Type.Array(Type.Array(Type.String())),
						}),
					),
					subItems: Type.Optional(
						Type.Array(
							Type.Object({
								label: Type.String(),
								defaultChecked: Type.Optional(Type.Boolean()),
							}),
						),
					),
					customPlaceholder: Type.Optional(Type.String({ description: "自定义输入框提示语" })),
					image: Type.Optional(Type.String({ description: "配图路径或 URL" })),
					gallery: Type.Optional(
						Type.Array(
							Type.Object({ src: Type.String(), caption: Type.Optional(Type.String()) }),
						),
					),
					links: Type.Optional(
						Type.Array(
							Type.Object({ label: Type.String(), url: Type.String() }),
						),
					),
				}),
			),
		}),
		async execute(
			_toolCallId: string,
			params: any,
			_signal?: AbortSignal,
			_onUpdate?: unknown,
			ctx?: ExtensionToolContext,
		) {
			const cwd = ctx?.cwd ? resolve(ctx.cwd) : process.cwd();
			const spec = buildSpec(params);

			let outPath: string;
			if (asText(params.output)) {
				const o = isAbsolute(params.output) ? params.output : resolve(cwd, params.output);
				outPath = o.endsWith(".html") ? o : `${o}.html`;
				if (existsSync(outPath)) outPath = uniquePath(outPath.replace(/\.html$/, ""), ".html");
			} else {
				outPath = uniquePath(resolve(cwd, "docs", slugify(asText(params.title))), ".html");
			}
			mkdirSync(dirname(outPath), { recursive: true });
			const specPath = outPath.replace(/\.html$/, ".deck.md");
			writeFileSync(specPath, spec, "utf8");

			const renderer = findRenderer();
			let stdout = "";
			try {
				stdout = execFileSync("python3", [renderer, specPath, "-o", outPath], {
					cwd,
					encoding: "utf8",
					timeout: 60000,
				});
			} catch (err: any) {
				const msg = [err?.stderr, err?.stdout, err?.message].filter(Boolean).join("\n");
				throw new Error(`决策台渲染失败：${msg.trim()}`);
			}
			if (!existsSync(outPath) || statSync(outPath).size === 0) {
				throw new Error(`渲染器没有产出文件：${outPath}`);
			}
			const cards = Array.isArray(params.cards) ? params.cards : [];
			const optionCount = cards.reduce(
				(n: number, c: any) => n + (Array.isArray(c?.options) ? c.options.length : 0),
				0,
			);
			return {
				content: [
					{
						type: "text",
						text:
							`决策台已生成：${outPath}\n` +
							`（${cards.length} 张卡，${optionCount} 个选项；简写稿 ${specPath}）\n` +
							`回复时只给这个 HTML 绝对路径，等用户选择确认后再动手。` +
							(stdout.trim() ? `\n${stdout.trim()}` : ""),
					},
				],
				details: { path: outPath, specPath, cards: cards.length, options: optionCount },
			};
		},
	});
}
