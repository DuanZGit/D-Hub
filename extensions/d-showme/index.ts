/**
 * d-showme —— 展示与解释形态工具（Rust 路由与 HTML 验收核心 + am 快路渲染）
 *
 * 模型只给内容草稿 / 查询 / 文件路径，形态选择（L0–L4）、骨架路由、模板内联、
 * am 一页排版和确定性验收（外链、裸锚点、表格横向溢出、内联 JS 语法）由工具完成。
 * 路由打分与 HTML 静态验收在 @duanz/pi-rust-core（Rust napi）里跑。
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import vm from "node:vm";
import process from "node:process";
import { dShowmeAuditHtml, dShowmeRoute } from "@duanz/pi-rust-core";

declare const __dirname: string | undefined;

const DEFAULT_THEME = "auto";

function assetsDir(): string {
	const candidates: string[] = [];
	if (process.env.D_SHOWME_ASSETS) candidates.push(process.env.D_SHOWME_ASSETS);
	try {
		if (typeof __dirname === "string" && __dirname) candidates.push(join(__dirname, "assets"));
	} catch {}
	candidates.push(join(homedir(), ".pi/agent/skills/magpie-skills/.skills/d-showme"));
	for (const c of candidates) {
		if (existsSync(join(c, "scripts", "am.mjs"))) return c;
	}
	throw new Error(`找不到 d-showme assets（scripts/am.mjs），试过：${candidates.join("、")}`);
}

function asText(v: unknown): string {
	return typeof v === "string" ? v.trim() : "";
}

function slugify(s: string): string {
	const cleaned = s
		.trim()
		.replace(/[\\/:*?"<>|]/g, "")
		.replace(/\s+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "")
		.slice(0, 60);
	return cleaned || `page-${Date.now().toString(36)}`;
}

function draftTitle(markdown: string): string {
	const fmTitle = markdown.match(/^title:\s*(.+)$/m)?.[1]?.trim();
	if (fmTitle) return fmTitle.replace(/^["']|["']$/g, "");
	const h1 = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim();
	return h1 || "";
}

function runNode(script: string, args: string[], input?: string, cwd?: string) {
	const r = spawnSync(process.execPath, [script, ...args], {
		input,
		cwd,
		encoding: "utf8",
		timeout: 90000,
		maxBuffer: 32 * 1024 * 1024,
		env: { ...process.env, NO_COLOR: "1", AM_NO_OPEN: "1" },
	});
	return {
		status: r.status ?? (r.error ? 1 : 0),
		stdout: String(r.stdout ?? "").trim(),
		stderr: String(r.stderr ?? (r.error ? r.error.message : "")).trim(),
	};
}

interface AuditResult {
	ok: boolean;
	errors: Array<{ code: string; message: string }>;
	warnings: Array<{ code: string; message: string }>;
	stats: Record<string, number | boolean>;
}

/** 在 Rust 静态审计之上补内联 <script> 语法检查（vm 编译经典脚本，module 脚本交 node --check） */
function fullAudit(html: string): AuditResult {
	const report = JSON.parse(dShowmeAuditHtml(html)) as AuditResult;
	const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
	let m: RegExpExecArray | null;
	let idx = 0;
	let syntaxChecked = 0;
	while ((m = scriptRe.exec(html)) !== null) {
		idx++;
		const attrs = m[1] || "";
		const code = m[2] || "";
		if (/\bsrc\s*=/.test(attrs) || !code.trim()) continue;
		const isModule = /type\s*=\s*["']module["']/i.test(attrs);
		const isDataBlock = /type\s*=\s*["'](?!module)[^"']+["']/i.test(attrs) && !/javascript|module/i.test(attrs);
		if (isDataBlock) continue;
		syntaxChecked++;
		try {
			if (isModule) {
				const r = spawnSync(process.execPath, ["--input-type=module", "--check"], {
					input: code,
					encoding: "utf8",
					timeout: 15000,
				});
				if (r.status !== 0) {
					report.errors.push({
						code: "js-syntax",
						message: `第 ${idx} 个 module <script> 语法错误：${String(r.stderr || "").split("\n").slice(0, 4).join(" ")}`,
					});
				}
			} else {
				new vm.Script(code, { filename: `inline-script-${idx}.js` });
			}
		} catch (e: any) {
			report.errors.push({
				code: "js-syntax",
				message: `第 ${idx} 个内联 <script> 语法错误：${e?.message || String(e)}`,
			});
		}
	}
	report.ok = report.errors.length === 0;
	report.stats.inlineScriptsChecked = syntaxChecked;
	return report;
}

function formatAudit(path: string, report: AuditResult): string {
	const lines = [
		`验收 ${report.ok ? "通过 ✓" : "未通过 ✗"}：${path}`,
		`大小 ${(Number(report.stats.bytes) / 1024).toFixed(0)}KB，表格 ${report.stats.tables}，内联脚本已查 ${report.stats.inlineScriptsChecked ?? 0} 个`,
	];
	for (const e of report.errors) lines.push(`  [错误] ${e.message}`);
	for (const w of report.warnings) lines.push(`  [提醒] ${w.message}`);
	return lines.join("\n");
}

function absOut(cwd: string, p: string): string {
	return isAbsolute(p) ? p : resolve(cwd, p);
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "d_showme",
		label: "展示页生成与验收",
		description:
			"d-showme 扩展工具：解释形态阶梯（L0 短答 / L1 受控语言 / L2 图 / L3 交互页 / L4 自播放页）+ 一页纸排版 + 骨架路由 + 验收。" +
			"action=render：把 am 扩展 Markdown 草稿排成单文件 HTML（首选快路，支持 flow/chart/table/kv/callout/steps/diff/ask 等组件）；" +
			"action=route：按内容形状用 Rust 打分推荐展示台骨架（需动效/滑杆/拓扑/情景库时）；" +
			"action=bundle：把模板引用的 three.min.js 内联回单文件并自动验收；" +
			"action=audit：对手写或改过的 HTML 做确定性检查（外链资源、裸 # 锚点、表格横向溢出 CSS、viewport、内联 JS 语法）；" +
			"action=help：查 am 草稿与组件语法。",
		promptSnippet: "展示信息/解释机制时按形态阶梯渲染自包含 HTML 页并验收",
		promptGuidelines: [
			"汇报、复核、总结、对比、多方案、长清单，或用户要「解释 / 讲清楚 / 说人话 / 怎么运作」时优先用 d_showme：一页纸结论/对比/流程走 action=render（am 草稿），不手写素页、不在对话里堆 Markdown 长表格；要动效、滑杆调参、拓扑点选、可玩情景先 action=route 选骨架。",
			"形态阶梯刹车：默认停在第一档装得下的地方；用户说「简短说 / 一句话 / 别画」、或排错现场正在等结论时停在对话短答（L0/L1）；L4 自播放只在机制 ≥5 个有先后的阶段时用，场景 5–9 个。",
			"d_showme render 落盘后用 write 交付：pi-web 只给 write/edit 过的路径出附件卡片，可先 write 目标路径占位文件再 render 覆盖（避免生成后再 read 全文重写）；对话里只给结论和可点链接 `[标题](/abs/path.html)`，不以「要不要我再做成 X」结尾。",
			"产出默认写 cwd 下 explain/<主题>.html，必须单文件自包含零外链（套展示台骨架改完必须调 action=bundle 内联 three.js）；页内跳转用 button + scrollIntoView()，手写页禁止裸 href=\"#...\"（pi-web 沙箱 iframe 会灰页）；手机 390px 不整页横向滚动，表格须有 overflow-x 容器或 display:block+overflow-x:auto，输入框字号 ≥16px；手写或改动后的页面交付前调 d_showme(action=audit)。",
			"内容里有要用户拍板的选项（做不做 / 选哪条 / 改哪个配置）时，展示页只当背景，拍板改用 d_deck 工具出卡（规则见 d_deck 工具说明）。",
			"读长文档 / PDF 做文档阅读页时：先建事实账本（数字/引语 → 原文页码 → 原句）再写页，>30 页只挑自成一体的一节，默认可见 ≤2500 汉字、≥2 处「先猜再看」、结尾 3 道自测，交付前跑 d_showme(action=audit)。",
		],
		parameters: Type.Object({
			action: Type.Union(
				[
					Type.Literal("render"),
					Type.Literal("route"),
					Type.Literal("audit"),
					Type.Literal("bundle"),
					Type.Literal("help"),
				],
				{ description: "render 草稿排版 / route 骨架推荐 / audit HTML 验收 / bundle 内联模板库 / help 查 am 语法" },
			),
			markdown: Type.Optional(
				Type.String({
					description: "action=render 必填：am 扩展 Markdown 草稿（frontmatter 可写 template: sheet|doc|explorer、theme、title、cols）",
				}),
			),
			file: Type.Optional(
				Type.String({
					description: "输出或待检查 HTML 路径（相对 cwd 或绝对路径）；render 默认 explain/<标题>.html",
				}),
			),
			query: Type.Optional(Type.String({ description: "action=route 必填：一句话描述要讲的内容形状" })),
			topic: Type.Optional(Type.String({ description: "action=help 用：format / flow / chart / explorer / 组件名，或 list 列出全部" })),
			template: Type.Optional(Type.String({ description: "覆盖草稿模板：sheet | doc（explorer 请在 frontmatter 写）" })),
			theme: Type.Optional(Type.String({ description: "覆盖主题：auto | blueprint | shadcn | paper" })),
			style: Type.Optional(Type.String({ description: "STE 受控语言严格度：off | 80（默认只警告） | strict（不达标不出页）" })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const cwd = ctx?.cwd || process.cwd();
			const action = params.action;
			const assets = assetsDir();
			const amScript = join(assets, "scripts", "am.mjs");

			if (action === "help") {
				const topic = asText(params.topic) || "format";
				const args = topic === "list" ? ["list"] : ["help", topic];
				const r = runNode(amScript, args);
				const text = (r.stdout || r.stderr).slice(0, 16000);
				return {
					content: [{ type: "text", text: text || "（无输出）" }],
					details: { action, exitCode: r.status },
				};
			}

			if (action === "route") {
				const query = asText(params.query);
				if (query.length < 4) throw new Error("action=route 需要 query（≥4 字的内容描述）");
				const data = JSON.parse(dShowmeRoute(query)) as any;
				const lines: string[] = [];
				data.candidates.forEach((c: any, i: number) => {
					if (c.file) c.file = join(assets, c.file);
					const head = i === 0 && !data.fallback ? "推荐" : data.fallback && i === 0 ? "默认骨架" : `备选${i}`;
					lines.push(`${head}：${c.title}（${c.kind}）`);
					if (c.file) lines.push(`  路径：${c.file}`);
					lines.push(`  理由：${c.why}${c.hits?.length ? `（命中：${c.hits.join("、")}）` : ""}`);
					lines.push(`  怎么套：${c.how}`);
				});
				lines.push(`提示：${data.hint}`);
				return {
					content: [{ type: "text", text: lines.join("\n") }],
					details: { action, ...data },
				};
			}

			if (action === "render") {
				const markdown = asText(params.markdown);
				if (!markdown) throw new Error("action=render 需要 markdown（am 扩展 Markdown 草稿）");
				const outPath = params.file
					? absOut(cwd, params.file)
					: join(cwd, "explain", `${slugify(draftTitle(markdown))}.html`);
				mkdirSync(dirname(outPath), { recursive: true });
				const args = ["render", "-", "-o", outPath, "--no-open"];
				const template = asText(params.template);
				if (template) args.push("--template", template);
				const theme = asText(params.theme) || DEFAULT_THEME;
				if (theme && theme !== "auto") args.push("--theme", theme);
				const style = asText(params.style);
				if (style) args.push("--style", style);

				const r = runNode(amScript, args, markdown, cwd);
				if (!existsSync(outPath) || statSync(outPath).size === 0) {
					throw new Error(`am 渲染未产出文件（exit ${r.status}）：\n${r.stderr || r.stdout}`);
				}
				const html = readFileSync(outPath, "utf8");
				const audit = fullAudit(html);
				const amLog = [r.stdout, r.stderr].filter(Boolean).join("\n").trim();
				const text =
					`已生成：${outPath}\n` +
					`对话交付请给可点链接 [${basename(outPath)}](${outPath})；若该路径尚未经 write/edit 登记附件，先用 write 写一次或写占位后重跑 render 覆盖。\n` +
					formatAudit(outPath, audit) +
					(amLog ? `\n--- am 输出（exit ${r.status}）---\n${amLog.slice(0, 4000)}` : "");
				return {
					content: [{ type: "text", text }],
					details: { action, path: outPath, bytes: html.length, auditOk: audit.ok, errors: audit.errors, warnings: audit.warnings, exitCode: r.status },
				};
			}

			if (action === "bundle") {
				const f = asText(params.file);
				if (!f) throw new Error("action=bundle 需要 file（已套模板的 HTML 路径）");
				const outPath = absOut(cwd, f);
				const r = runNode(join(assets, "scripts", "bundle.mjs"), [outPath]);
				if (r.status !== 0) throw new Error(`bundle 失败：${r.stderr || r.stdout}`);
				const html = readFileSync(outPath, "utf8");
				const audit = fullAudit(html);
				return {
					content: [{ type: "text", text: `${r.stdout}\n${formatAudit(outPath, audit)}` }],
					details: { action, path: outPath, bytes: html.length, auditOk: audit.ok },
				};
			}

			// audit
			const f = asText(params.file);
			if (!f) throw new Error("action=audit 需要 file（HTML 路径）");
			const outPath = absOut(cwd, f);
			if (!existsSync(outPath)) throw new Error(`文件不存在：${outPath}`);
			const html = readFileSync(outPath, "utf8");
			const audit = fullAudit(html);
			return {
				content: [{ type: "text", text: formatAudit(outPath, audit) }],
				details: { action, path: outPath, ...audit },
			};
		},
	});
}
