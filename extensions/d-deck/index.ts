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
import { specFromParams, titleFromSpec } from "./lib/spec";

declare const __dirname: string | undefined;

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

/** Rust 版渲染器 deck-rs：与 deck.py 输出逐字节一致，只有本地图内嵌（需 PIL 缩图）交给 python。 */
function findRustRenderer(pyRenderer: string): string | null {
	const candidates: string[] = [];
	if (process.env.D_DECK_RENDERER_RS) candidates.push(process.env.D_DECK_RENDERER_RS);
	candidates.push(join(dirname(pyRenderer), "deck-rs"));
	try {
		if (typeof __dirname === "string") candidates.push(join(__dirname, "assets", "deck-rs"));
	} catch {}
	for (const c of candidates) {
		if (existsSync(c)) return c;
	}
	return null;
}

/** 先跑 deck-rs；不存在、退出码 3（需内嵌本地图）或其它失败时回退 python3 deck.py。 */
function renderDeck(rustBin: string | null, pyRenderer: string, specPath: string, outPath: string, cwd: string): string {
	if (rustBin) {
		try {
			return execFileSync(rustBin, [specPath, "-o", outPath], {
				cwd,
				encoding: "utf8",
				timeout: 60000,
			});
		} catch {
			// 回退 python：退出码 3 = 本地图需内嵌；其余失败也交给 python 报原始错误
		}
	}
	return execFileSync("python3", [pyRenderer, specPath, "-o", outPath], {
		cwd,
		encoding: "utf8",
		timeout: 60000,
	});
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

function isPiWebHost(): boolean {
	return Boolean(process.env.PI_WEB_HOSTNAME || process.env.PI_WEB_ALLOWED_HOSTS);
}

/** pi-web 卡片没加载出来时退回的极简面板：按 Enter 关闭，结果按「取消」处理。 */
function fallbackDeckComponent(outPath: string, done: (v?: string) => void) {
	return {
		invalidate() {},
		render(_width: number): string[] {
			return [
				"决策台卡片没有加载出来。",
				`独立页面：${outPath}`,
				"按 Enter 关闭（回复里仍会给决策台链接）。",
			];
		},
		handleInput(data: string) {
			if (data === "\r" || data === "\n" || data === "\x1b" || data === "q") done(undefined);
		},
	};
}

export default function dDeck(pi: ExtensionAPI) {
	// pi-web：给 d_deck 挂一张对话内卡片（CLI 忽略这两条消息）
	try {
		(pi as any).events?.emit("pi-web/v1/tool-card", { tool: "d_deck", entry: "./web/deck-card.ts" });
	} catch {}

	pi.registerTool({
		name: "d_deck",
		label: "生成决策台",
		description:
			"把需要用户拍板的选择渲染成交互式决策台 HTML（卡片 + 选项 + 推荐 + 一键复制）。" +
			"下一步取决于用户选择时用：选方案/范围/优先级/口径、要用户补信息、做不做；" +
			"用户说「列清单 / 给选项 / 对比」也直接出卡。只传结构化数据，HTML 由代码生成。",
		promptSnippet: "有岔路需要用户拍板时生成决策台 HTML",
		promptGuidelines: [
			"总判据：下一步是否取决于用户的选择。没岔路（唯一解、可回滚小改、纯查询）就直接做，不硬出卡；有分量的岔路（多方案对比 / 大改动 / 范围或优先级 / 代价不明 / 要用户补信息 / 需求模糊）调 d_deck，不要只在回复里列文字选项；「出方案 / 列改动 / 给建议」只要含待拍板选项（做不做 / 选哪条）就调 d_deck，不要用展示页结尾「说一声做哪几条 / 要我做吗 / 你选哪个」代替（展示页只当背景）。用户说「列清单 / 给选项 / 对比」也直接出卡。",
			"简单岔路（无权衡的是/否或二选一）用 ask_user 或直接问；需求模糊先 grill 或先调研再出卡；猜错要返工的未知（谁 / 哪个账号 / 粒度 / 代价）先问清楚。",
			"一卡一事：每个独立分叉一张卡；选项写清代价，推荐项 recommended: true（单选卡只能一个）。",
			"badge 含义：a 立即做 / b 需权衡 / c 需给信息 / d 你来办；b 类选项写清代价，d 类写清要用户办什么。",
			"灵活用法：卡内可用 compare 表 / subItems / image / gallery / links / macros 搭配；结构化字段不够用时把整篇 deck.py 简写稿塞进 rawSpec，或在卡内用 rawLines 追加任意简写稿行。",
			"硬约束：出卡后回复一句话即可（说明卡片已出、等用户拍板），不要附决策台链接或路径，等用户选择确认后再动手，不把推荐项当默认同意；用户说「直接做」就直接做。",
			"pi-web 里决策台会以对话内卡片出现，用户可在卡片上直接「填入输入框」或「直接发送」，不用再让用户复制粘贴。",
		],
		parameters: Type.Object({
			title: Type.Optional(Type.String({ description: "页面标题（用 rawSpec 时可不填）" })),
			subtitle: Type.Optional(Type.String({ description: "副标题" })),
			output: Type.Optional(
				Type.String({
					description: "输出 HTML 路径（相对 cwd 或绝对路径）；默认 docs/<标题>.html",
				}),
			),
			hero: Type.Optional(
				Type.Union([
					Type.String({ description: "页面顶部大图路径或 URL" }),
					Type.Object({ src: Type.String(), caption: Type.Optional(Type.String()) }),
				]),
			),
			record: Type.Optional(
				Type.Boolean({ description: "是否在复制内容末尾附「决策记录」，默认 true；false 关闭" }),
			),
			rawSpec: Type.Optional(
				Type.String({
					description:
						"整篇 deck.py 简写稿直通（# 标题 / > 副标题 / ## a1 卡 / multi / cmp / sub / img / gal / link / * 推荐 / - 普通 / +试点 / -other 等）。用了 rawSpec 就忽略 cards；Struct 字段不够用时的自由发挥出口。",
				}),
			),
			cards: Type.Optional(
				Type.Array(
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
					hideOther: Type.Optional(Type.Boolean({ description: "隐藏自动追加的「其他（我自己指定）」选项" })),
					hideIgnore: Type.Optional(Type.Boolean({ description: "隐藏自动追加的「忽略/跳过」选项" })),
					rawLines: Type.Optional(
						Type.Array(Type.String(), {
							description:
								"追加到该卡的 deck.py 简写稿原始行（进阶：cmp/sub/gal/link/ph/*条/-条/+宏观 等任意语法）",
						}),
					),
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
			const spec = specFromParams(params);

			let outPath: string;
			if (asText(params.output)) {
				const o = isAbsolute(params.output) ? params.output : resolve(cwd, params.output);
				outPath = o.endsWith(".html") ? o : `${o}.html`;
				if (existsSync(outPath)) outPath = uniquePath(outPath.replace(/\.html$/, ""), ".html");
			} else {
				const title = asText(params.title) || titleFromSpec(spec, "deck");
				outPath = uniquePath(resolve(cwd, "docs", slugify(title)), ".html");
			}
			mkdirSync(dirname(outPath), { recursive: true });
			const specPath = outPath.replace(/\.html$/, ".deck.md");
			writeFileSync(specPath, spec, "utf8");

			const renderer = findRenderer();
			const rustRenderer = findRustRenderer(renderer);
			let stdout = "";
			try {
				stdout = renderDeck(rustRenderer, renderer, specPath, outPath, cwd);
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
			const mode = asText(params.rawSpec) ? "rawSpec" : "structured";
			const baseDetails = { path: outPath, specPath, mode, cards: cards.length, options: optionCount };
			const summaryLine = `决策台已生成：${outPath}\n（${mode === "rawSpec" ? "简写稿直通" : `${cards.length} 张卡，${optionCount} 个选项`}；简写稿 ${specPath}）`;
			const linkLine = `回复时只给决策台的 Markdown 链接，如 [打开决策台](${outPath}) ，不要写裸路径或反引号包裹的路径；等用户选择确认后再动手。`;
			const tail = stdout.trim() ? `\n${stdout.trim()}` : "";

			// pi-web：把决策台搬进对话内卡片。不阻塞等待卡片：工具立即返回，
			// 用户在卡片上操作后再把结果填进输入框或作为用户消息送回会话。
			const canCard =
				isPiWebHost() &&
				Boolean(ctx) &&
				(ctx as any).hasUI &&
				(ctx as any).mode === "tui" &&
				typeof (ctx as any).ui?.custom === "function";
			if (canCard) {
				const ui = (ctx as any).ui;
				const choicePromise: Promise<unknown> = ui.custom(
					(_tui: any, _theme: any, _kb: any, done: (v?: string) => void) => {
						try {
							(pi as any).events?.emit("pi-web/v1/claim-ui", { toolCallId: _toolCallId });
						} catch {}
						return fallbackDeckComponent(outPath, done);
					},
				);
				Promise.resolve(choicePromise)
					.then((choice) => {
						let picked: { action?: string; prompt?: string } | null = null;
						if (typeof choice === "string" && choice) {
							try {
								picked = JSON.parse(choice);
							} catch {
								picked = { action: "send", prompt: choice };
							}
						}
						if (!picked || !picked.prompt) return;
						if (picked.action === "fill") {
							const setText = ui.setEditorText;
							if (typeof setText === "function") {
								try {
									setText.call(ui, picked.prompt);
									return;
								} catch {}
							}
							picked.action = "send";
						}
						if (picked.action === "send") {
							try {
								pi.sendUserMessage(
									`${picked.prompt}\n\n` +
										`（以上是用户在决策台卡片上点「直接发送」确认的选择，按它执行；不用再问。）`,
									{ deliverAs: "steer" },
								);
							} catch {}
						}
					})
					.catch(() => {});
				return {
					content: [
						{
							type: "text",
							text:
								`${summaryLine}\n` +
								"卡片已显示在对话里：用户可点「填入输入框」或「直接发送」，也可以不理卡片直接继续发消息。不要等卡片回应。回复里不用再附决策台链接（卡片左上角有全屏按钮），回复一句话即可，等用户选择确认后再动手。\n" +
								`${tail}`.trimStart(),
						},
					],
					details: baseDetails,
				};
			}

			return {
				content: [
					{
						type: "text",
						text: `${summaryLine}\n${linkLine}${tail}`,
					},
				],
				details: baseDetails,
			};
		},
	});
}
