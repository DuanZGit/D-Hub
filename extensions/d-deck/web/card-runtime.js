/**
 * d-deck pi-web 卡片运行时（由 build-card.mjs 内联进 web/deck-card.ts）
 *
 * 把决策台模板的 CSS / 正文 / 脚本搬进 pi-web 的 web card iframe：
 * - 悬浮球「填入输入框」→ card.done({action:"fill", prompt}) → 扩展调 setEditorText 填进对话框
 * - 悬浮球「直接发送」→ card.done({action:"send", prompt}) → 工具结果直接让模型继续执行
 */

const DECK_SVG_COPY =
	'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
const DECK_SVG_SEND =
	'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>';

const CARD_EXTRA_CSS = `
/* 提交按钮不浮动，放在卡片内容末尾；全屏按钮单独固定在左上角 */
.card-action-bar {
  display: flex; gap: 8px; flex-wrap: wrap; justify-content: center;
  padding: 12px 16px 18px;
}
.card-action-bar .dock-fab {
  position: static; right: auto; bottom: auto; margin: 0;
}
.dock-fab.send-fab {
  background: var(--accent) !important;
  border-color: var(--accent) !important;
  color: #fff !important;
}
.dock-fab.done-fab { opacity: .55; pointer-events: none; }
.dock-fab.fs-fab {
  left: 14px; right: auto; top: 12px; bottom: auto;
  padding: 9px 11px; opacity: .72;
}
/* 全屏按钮占左上角，给标题让出位置 */
body { padding-top: 30px; }
.card-sent-note {
  flex-basis: 100%; text-align: center; font-size: 12px;
  color: var(--text-muted, #64748b); padding-top: 2px;
}
.dock-fab.fs-fab:hover { opacity: 1; }
`;

function deckEscHtml(t) {
	return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function deckIsInlineSrc(src) {
	return typeof src === "string" && /^(data:|blob:)/.test(src);
}

function deckRenderError(el, msg) {
	const box = document.createElement("div");
	box.style.cssText = "padding:16px;font:13px/1.6 system-ui,sans-serif;color:#b91c1c;white-space:pre-wrap;";
	box.textContent = `决策台卡片渲染失败：${msg}`;
	el.appendChild(box);
}

function deckShimLocalStorage() {
	try {
		window.localStorage.getItem("__deck_probe__");
		return;
	} catch (e) {}
	try {
		const mem = {};
		Object.defineProperty(window, "localStorage", {
			configurable: true,
			value: {
				getItem(k) {
					return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null;
				},
				setItem(k, v) {
					mem[k] = String(v);
				},
				removeItem(k) {
					delete mem[k];
				},
				clear() {
					for (const k in mem) delete mem[k];
				},
			},
		});
	} catch (e) {}
}

export default function deckCard(card) {
	const tool = (card && card.tool) || {};
	const args = tool.args || {};
	let parsed;
	try {
		parsed = parseSpec(specFromParams(args));
	} catch (err) {
		deckRenderError(card.el, String(err && err.message ? err.message : err));
		return { update() {}, dispose() {} };
	}
	const page = parsed.page;
	const items = parsed.items;

	// 卡片 iframe 里没有网络、也不能读本地相对路径图片：非内联图丢掉并提示
	for (const it of items) {
		let dropped = false;
		if (it.image && !deckIsInlineSrc(it.image.src)) {
			delete it.image;
			dropped = true;
		}
		if (Array.isArray(it.gallery)) {
			const kept = it.gallery.filter((g) => g && deckIsInlineSrc(g.src));
			if (kept.length !== it.gallery.length) dropped = true;
			if (kept.length) it.gallery = kept;
			else delete it.gallery;
		}
		if (dropped) {
			it.desc = (it.desc ? it.desc + "  " : "") + "（配图见独立决策台页面）";
		}
	}

	// 1) 样式
	const styleEl = document.createElement("style");
	styleEl.textContent = DECK_CSS + CARD_EXTRA_CSS;
	document.head.appendChild(styleEl);

	// 2) 正文骨架（占位符与 deck.py 的 render 一致）
	const bodyHtml = DECK_BODY.replace("{{PAGE_TITLE}}", deckEscHtml(page.title)).replace(
		"{{PAGE_SUBTITLE}}",
		deckEscHtml(page.sub.join(" ")),
	);
	card.el.innerHTML = bodyHtml;

	// 3) 数据 + 沙箱 localStorage 兜底
	window.__DECK_ITEMS__ = items;
	window.__DECK_PAGE__ = {
		hero: deckIsInlineSrc(page.hero) ? page.hero : "",
		heroCaption: page.heroCaption || "",
		attachRecord: page.record !== false,
	};
	deckShimLocalStorage();

	// 4) 模板脚本（CSP 允许 inline script）
	const scriptEl = document.createElement("script");
	scriptEl.textContent = DECK_SCRIPT;
	document.body.appendChild(scriptEl);
	if (typeof window.onload === "function") {
		try {
			window.onload();
		} catch (e) {}
	}

	// 5) 跟宿主主题对齐
	try {
		if (card.colorScheme === "dark" || card.colorScheme === "light") {
			window.applyTheme(card.colorScheme);
		}
	} catch (e) {}

	// 6) 交互：悬浮球 = 填入输入框；再加一颗 = 直接发送
	const state = { waiting: card.waiting !== false, action: "" };

	function deckToast(msg) {
		try {
			if (typeof window.showToast === "function") window.showToast(msg);
		} catch (e) {}
	}

	function currentPrompt() {
		const pre = document.getElementById("output-preview");
		return pre ? pre.textContent : "";
	}

	function markDone(action) {
		const fab = document.getElementById("dock-fab");
		const sendFab = document.getElementById("send-fab");
		if (fab) {
			fab.classList.add("done-fab");
			fab.onclick = null;
			fab.innerHTML =
				action === "send"
					? `${DECK_SVG_SEND} 已发送`
					: `${DECK_SVG_COPY} 已填入输入框`;
		}
		if (sendFab) {
			sendFab.classList.add("done-fab");
			sendFab.onclick = null;
			sendFab.innerHTML = `${DECK_SVG_SEND} 已发送`;
		}
		const copyBtn = document.getElementById("copy-btn");
		if (copyBtn) copyBtn.onclick = null;
		if (action === "send") {
			const bar = document.querySelector(".card-action-bar");
			if (bar && !bar.querySelector(".card-sent-note")) {
				const note = document.createElement("div");
				note.className = "card-sent-note";
				note.textContent = "已发送，助手正在处理中…";
				bar.appendChild(note);
			}
		}
	}

	function submit(action) {
		if (state.action) return;
		const prompt = currentPrompt();
		if (!prompt || !prompt.trim()) {
			deckToast("还没有可提交的内容");
			return;
		}
		if (!state.waiting) {
			deckToast("卡片还在同步，请再点一次");
			return;
		}
		const accepted = card.done(JSON.stringify({ action, prompt }));
		if (accepted === false) {
			deckToast("卡片还在同步，请再点一次");
			return;
		}
		state.action = action;
		state.waiting = false;
		markDone(action);
		try {
			if (typeof window.pushHistory === "function") window.pushHistory();
		} catch (e) {}
		deckToast(
			action === "send" ? "已发送，助手接着执行" : "已填入对话框，确认后发送",
		);
	}

	const actionBar = document.createElement("div");
	actionBar.className = "card-action-bar";
	document.body.appendChild(actionBar);
	const fab = document.getElementById("dock-fab");
	if (fab) {
		fab.innerHTML = `${DECK_SVG_COPY} 填入输入框 <span class="fab-count" id="fab-count">${items.length}</span>`;
		fab.title = "把选好的决策提示词填入 pi-web 对话框";
		fab.onclick = () => submit("fill");
		actionBar.appendChild(fab);
	}
	const copyBtn = document.getElementById("copy-btn");
	if (copyBtn) {
		copyBtn.innerHTML = `${DECK_SVG_COPY} 填入输入框`;
		copyBtn.onclick = () => submit("fill");
	}
	const sendFab = document.createElement("button");
	sendFab.id = "send-fab";
	sendFab.className = "dock-fab send-fab";
	sendFab.innerHTML = `${DECK_SVG_SEND} 直接发送`;
	sendFab.title = "把决策提示词直接发给助手，立刻执行";
	sendFab.onclick = () => submit("send");
	actionBar.appendChild(sendFab);
	const fsFab = document.createElement("button");
	fsFab.id = "fs-fab";
	fsFab.className = "dock-fab fs-fab";
	fsFab.innerHTML = "⛶ 全屏";
	fsFab.title = "全屏查看决策台（填入/直接发送照常可用）";
	fsFab.onclick = () => {
		try {
			if (document.fullscreenElement) document.exitFullscreen();
			else document.documentElement.requestFullscreen();
		} catch (e) {}
	};
	document.body.appendChild(fsFab);
	document.addEventListener("fullscreenchange", () => {
		fsFab.innerHTML = document.fullscreenElement ? "⛶ 退出全屏" : "⛶ 全屏";
	});
	window.copyPrompt = () => submit("fill");

	return {
		update(next) {
			if (!next) return;
			if (state.action) return;
			const nextWaiting = next.waiting !== false;
			if (!nextWaiting && state.waiting) {
				state.waiting = false;
				markDone("closed");
				return;
			}
			// 卡片先挂载、请求 id 后到时，要能把可提交状态补回来（此前这里只处理 true→false）
			state.waiting = nextWaiting;
		},
		dispose() {},
	};
}
