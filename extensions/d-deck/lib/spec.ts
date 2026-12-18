/**
 * 决策台简写稿：结构化参数 → deck.py 语法文本，以及简写稿解析。
 * 与 assets/deck.py 的 parse/buildSpec 保持同构；index.ts 和 pi-web 卡片共用这一份。
 */

export const MACROS = ["试点", "分步", "延后", "问我", "对比"] as const;

const MACRO_ITEMS: Record<string, [string, string]> = {
	试点: ["先小范围试一次再定", "先拿一个最小样本跑通，看结果再决定要不要铺开"],
	分步: ["拆成几步，每步做完给我看", "每一步单独验收，不对就在这一步停"],
	延后: ["记成待办，以后再说", "现在不做，写进待办，不占当前进度"],
	问我: ["先给我更多信息再定", "补充背景 / 数据 / 样例后再选，选中后在输入框写想看什么"],
	对比: ["把两三个方案都做个小样对比", "多花一点时间，各出一份小样并排看"],
};

const BADGE: Record<string, [string, string]> = {
	a: ["badge-a", "立即做"],
	b: ["badge-b", "需权衡"],
	c: ["badge-c", "需给信息"],
	d: ["badge-d", "你来办"],
};

function asText(v: unknown): string {
	return typeof v === "string" ? v.trim() : "";
}

function oneLine(s: string): string {
	return s.replace(/\r?\n/g, " ").trim();
}

function split2(s: string): [string, string] {
	const i = s.indexOf("|");
	if (i < 0) return [s.trim(), ""];
	return [s.slice(0, i).trim(), s.slice(i + 1).trim()];
}

export function buildSpec(params: any): string {
	const lines: string[] = [];
	const title = asText(params.title);
	if (!title) throw new Error("title 不能为空");
	lines.push(`# ${oneLine(title)}`);
	const subtitle = asText(params.subtitle);
	if (subtitle) {
		for (const ln of subtitle.split(/\r?\n/)) if (ln.trim()) lines.push(`> ${ln.trim()}`);
	}
	const hero = params.hero;
	if (typeof hero === "string" && hero.trim()) {
		lines.push(`hero: ${hero.trim()} | `);
	} else if (hero && typeof hero === "object" && hero.src) {
		lines.push(`hero: ${String(hero.src).trim()} | ${oneLine(asText(hero.caption))}`);
	}
	if (params.record === false) lines.push("record: off");

	const counters: Record<string, number> = { a: 0, b: 0, c: 0, d: 0 };
	const cards = Array.isArray(params.cards) ? params.cards : [];
	if (cards.length === 0) throw new Error("cards 不能为空，至少一张卡");

	for (const card of cards) {
		const rawTitle = oneLine(asText(card.title));
		const titleBadge = /^([a-dA-D])\d+\b/.exec(rawTitle);
		const badge = (asText(card.badge) || titleBadge?.[1] || "b").toLowerCase().slice(0, 1);
		if (!(badge in counters)) {
			throw new Error(`卡「${rawTitle}」的 badge 必须是 a/b/c/d 之一`);
		}
		// 模型有时把徽标编号写进标题（如 "a1 选方案"）；编号已由代码生成，标题里去掉重复前缀
		const cardTitle = rawTitle.replace(/^[a-dA-D]\d+\s*[·.:：、-]?\s*/, "").trim() || rawTitle;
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
		if (card.hideOther === true) lines.push("-other");
		if (card.hideIgnore === true) lines.push("-ignore");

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
		for (const raw of Array.isArray(card.rawLines) ? card.rawLines : []) {
			const ln = String(raw).trim();
			if (ln) lines.push(ln);
		}
	}
	lines.push("");
	return lines.join("\n");
}

export function specFromParams(params: any): string {
	const raw = asText(params.rawSpec);
	if (!raw) return buildSpec(params);
	// 整篇简写稿直通（deck.py 语法）：给模型留完全自由发挥的出口
	const hasTitle = /^#\s+\S/m.test(raw);
	if (!hasTitle) {
		const title = asText(params.title);
		if (!title) throw new Error("rawSpec 缺少 # 标题，也没传 title");
		return `# ${oneLine(title)}\n${raw}`;
	}
	return raw;
}

export function titleFromSpec(spec: string, fallback: string): string {
	const m = /^#\s+(.+)$/m.exec(spec);
	return m && m[1].trim() ? m[1].trim() : fallback;
}

export interface DeckPage {
	title: string;
	sub: string[];
	hero: string;
	heroCaption: string;
	record: boolean;
}

export interface DeckItem {
	id: string;
	badge: string;
	badgeText: string;
	title: string;
	desc: string;
	options: Array<{ key: string; label: string; note: string }>;
	defaultOpt: string;
	multi?: boolean;
	image?: { src: string; caption: string };
	gallery?: Array<{ src: string; caption: string }>;
	links?: Array<{ label: string; url: string }>;
	compare?: { headers: string[] | null; rows: string[][] };
	subItems?: Array<{ key: string; label: string; checked: boolean }>;
	isChecklist?: boolean;
	customPlaceholder?: string;
}

/** 解析 deck.py 简写稿；结构不合法时抛 Error（与 deck.py sys.exit 对应）。 */
export function parseSpec(text: string): { page: DeckPage; items: DeckItem[] } {
	const page: DeckPage = { title: "", sub: [], hero: "", heroCaption: "", record: true };
	const items: DeckItem[] = [];
	let cur: any = null;

	const para = (line: string) => {
		if (cur) cur._desc.push(line);
	};

	for (const raw of text.split(/\r?\n/)) {
		const line = raw.replace(/\s+$/, "");
		const s = line.trim();
		if (cur === null && s.startsWith("# ") && !s.startsWith("## ")) {
			page.title = s.slice(2).trim();
			continue;
		}
		if (cur === null && s.startsWith(">")) {
			page.sub.push(s.slice(1).trim());
			continue;
		}
		if (cur === null && s.startsWith("hero:")) {
			const [src, cap] = split2(s.slice(5));
			page.hero = src;
			page.heroCaption = cap;
			continue;
		}
		if (cur === null && s.startsWith("record:")) {
			page.record = !["off", "no", "false", "0"].includes(s.slice(7).trim().toLowerCase());
			continue;
		}
		if (s.startsWith("## ")) {
			const head = s.slice(3).trim();
			const m = /^([a-dA-D])(\d+)\s+(.*)$/.exec(head);
			if (!m) throw new Error(`卡片标题要以 a1/b2/c3/d1 这类编号开头：${head}`);
			const letter = m[1].toLowerCase();
			const num = m[2];
			const title = m[3].trim();
			const [badge, word] = BADGE[letter];
			cur = {
				id: `${letter}${num}`,
				badge,
				badgeText: `${letter}${num} · ${word}`,
				title,
				_desc: [],
				options: [],
				_other: true,
				_ignore: true,
			};
			items.push(cur);
			continue;
		}
		if (cur === null) continue;
		if (s === "multi") {
			cur.multi = true;
		} else if (s.startsWith("img:")) {
			const [src, cap] = split2(s.slice(4));
			cur.image = { src, caption: cap };
		} else if (s.startsWith("gal:")) {
			const [src, cap] = split2(s.slice(4));
			(cur.gallery ||= []).push({ src, caption: cap });
		} else if (s.startsWith("link:")) {
			const [lab, url] = split2(s.slice(5));
			(cur.links ||= []).push({ label: lab, url });
		} else if (s.startsWith("cmp:")) {
			const cells = s.slice(4).split("|").map((c) => c.trim());
			const cmp = (cur.compare ||= { headers: null, rows: [] });
			if (cmp.headers === null) cmp.headers = cells;
			else cmp.rows.push(cells);
		} else if (s.startsWith("sub!:") || s.startsWith("sub:")) {
			const off = s.startsWith("sub!:");
			const lab = off ? s.slice(5).trim() : s.slice(4).trim();
			const subs = (cur.subItems ||= []);
			subs.push({ key: `s${subs.length + 1}`, label: lab, checked: !off });
			cur.isChecklist = true;
		} else if (s.startsWith("ph:")) {
			cur.customPlaceholder = s.slice(3).trim();
		} else if (s === "-other" || s === "-ignore") {
			cur[`_${s.slice(1)}`] = false;
		} else if (/^(?:\+\S+\s*)+$/.test(s)) {
			const names = Array.from(s.matchAll(/\+(\S+)/g), (mm) => mm[1]);
			for (const name of names) {
				if (!(name in MACRO_ITEMS)) {
					throw new Error(`未知的推进方式 +${name}，可用：${Object.keys(MACRO_ITEMS).map((k) => "+" + k).join(" ")}`);
				}
				const [lab, note] = MACRO_ITEMS[name];
				cur.options.push({ key: `o${cur.options.length + 1}`, label: lab, note });
			}
		} else if (s.startsWith("* ") || s.startsWith("- ")) {
			let [lab, note] = split2(s.slice(2));
			if (s[0] === "*") {
				if (!lab.includes("推荐")) lab += "（推荐）";
				if ("defaultOpt" in cur && !cur.multi) {
					throw new Error(`${cur.id} 有多个推荐项，单选卡只能有一个（多选卡请先写 multi）`);
				}
			}
			const opt = { key: `o${cur.options.length + 1}`, label: lab, note };
			cur.options.push(opt);
			if (s[0] === "*") {
				(cur._defaults ||= []).push(opt.key);
				if (!("defaultOpt" in cur)) cur.defaultOpt = opt.key;
			}
		} else {
			para(s);
		}
	}

	for (const it of items as any[]) {
		const paras = (it._desc as string[]).join("\n").trim();
		delete it._desc;
		it.desc = paras.replace(/\n{2,}/g, "\n\n").replace(/\n\n/g, "<br><br>").replace(/\n/g, "");
		if (it._other) {
			it.options.push({ key: "other", label: "其他（我自己指定）", note: "选中后在下方输入框填写你的要求" });
		}
		delete it._other;
		if (it._ignore) {
			it.options.push({ key: "ignore", label: "忽略/跳过", note: "暂不处理，维持现状" });
		}
		delete it._ignore;
		delete it._defaults;
		if (!("defaultOpt" in it)) {
			it.defaultOpt = it.options.length ? it.options[0].key : "ignore";
		}
		if (it.compare && !it.compare.rows.length) delete it.compare;
	}
	if (!page.title) throw new Error("缺少页面标题（第一行写 # 标题）");
	if (!items.length) throw new Error("一张卡都没有（用 ## a1 标题 开卡）");
	return { page, items: items as DeckItem[] };
}
