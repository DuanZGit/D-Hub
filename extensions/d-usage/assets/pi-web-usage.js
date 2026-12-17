/* pi-web-usage —— Pi-Web 顶栏全量用量胶囊 & 主题自适应可视化面板
 *
 * 聚合数据源：
 *   1. /pi-web-usage-data.json  (Magpie 付费订阅套餐余量 + 网关今日/7日统计与渠道额度)
 *   2. /api/sessions & /api/sessions/stats (Pi-Web 会话与近 7 天全站用量)
 *   3. 顶栏原生 Session info 按钮 title (当前会话实时流式 Token / 花费 / 上下文占比)
 *
 * 样式完全基于 pi-web 原生 CSS 变量 (--bg / --bg-panel / --border / --text / --accent 等)，
 * 自动适配全部 12 套浅色/深色主题。
 */
(function () {
  "use strict";
  if (window.__piWebUsage) return;
  window.__piWebUsage = true;

  var PREFS_KEY = "piWebUsage:prefs:v1";
  var DATA_URL = "/pi-web-usage-data.json";
  var POLL_MS = 30000;
  var PI_CACHE_MS = 30000;
  var DAYS_WINDOW = 7;

  var DEFAULT_PREFS = {
    pos: "right",          // "left" | "center" | "right"
    compact: false,        // false | true
    showSubs: true,
    showPi: true,
    showMagpie: true,
    hideNativeStats: false,
    tab: "overview",       // "overview" | "subs" | "pi" | "magpie"
    subsFilter: "paid",    // "paid" | "all"
    magpieFilter: "active",// "active" | "alert" | "all"
    showSettings: false
  };

  function loadPrefs() {
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return Object.assign({}, DEFAULT_PREFS);
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return Object.assign({}, DEFAULT_PREFS);
      var out = Object.assign({}, DEFAULT_PREFS, parsed);
      if (parsed.showSubs === undefined && parsed.showAgy !== undefined) out.showSubs = parsed.showAgy;
      if (out.pos !== "left" && out.pos !== "center" && out.pos !== "right") out.pos = "right";
      if (out.tab === "agy") out.tab = "subs";
      if (["overview", "subs", "pi", "magpie"].indexOf(out.tab) === -1) out.tab = "overview";
      if (["paid", "all"].indexOf(out.subsFilter) === -1) out.subsFilter = "paid";
      if (["active", "alert", "all"].indexOf(out.magpieFilter) === -1) out.magpieFilter = "active";
      return out;
    } catch (e) {
      return Object.assign({}, DEFAULT_PREFS);
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (e) {}
  }

  var prefs = loadPrefs();

  var state = {
    open: false,
    loadingSnapshot: false,
    snapshot: null,
    snapshotStatus: 0,
    snapshotError: null,
    loadingPi: false,
    piError: null,
    piFetchedAt: 0,
    sessions: [],
    statsMap: {},
    currentSid: null,
    liveCurrent: null,
    lastLiveTitle: "",
    lastPillHtml: "",
    lastPopHtml: "",
    hoverDayIdx: null,
    hoverPiIdx: null
  };

  // ── 工具函数 ───────────────────────────────────────────────
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtTok(n) {
    n = Number(n) || 0;
    if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e8) return (n / 1e8).toFixed(2) + "亿";
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2) + "M";
    if (n >= 1e4) return (n / 1e3).toFixed(1) + "k";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "k";
    return String(Math.round(n));
  }

  function fmtTokEn(n) {
    n = Number(n) || 0;
    if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 100e6 ? 0 : 1) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 100e3 ? 0 : 1) + "k";
    return String(Math.round(n));
  }

  function fmtNum(n) {
    return (Number(n) || 0).toLocaleString("en-US");
  }

  function fmtCost(c) {
    c = Number(c) || 0;
    if (c <= 0) return "$0.00";
    if (c < 0.01) return "$" + c.toFixed(4);
    if (c < 1000) return "$" + c.toFixed(2);
    return "$" + c.toFixed(0);
  }

  function fmtDuration(ms) {
    ms = Number(ms) || 0;
    if (ms <= 0) return "—";
    var sec = Math.floor(ms / 1000);
    if (sec < 60) return sec + "s";
    var min = Math.floor(sec / 60);
    if (min < 10) return min + "m" + (sec % 60) + "s";
    if (min < 60) return min + "m";
    var hr = Math.floor(min / 60);
    return hr + "h" + (min % 60) + "m";
  }

  function fmtCountdown(iso, isEpoch) {
    if (!iso || isEpoch || String(iso).indexOf("1970-01-01") === 0) {
      return "满额 · 未触发";
    }
    var ms = Date.parse(iso);
    if (!isFinite(ms)) return String(iso);
    var diff = ms - Date.now();
    if (diff <= 0) return "即将重置";
    var mins = Math.floor(diff / 60000);
    var days = Math.floor(mins / 1440);
    var hrs = Math.floor((mins % 1440) / 60);
    var remM = mins % 60;
    if (days > 0) return days + "天 " + hrs + "小时";
    if (hrs > 0) return hrs + "小时 " + remM + "分";
    return remM + "分钟";
  }

  function fmtCnTime(iso) {
    if (!iso || String(iso).indexOf("1970-01-01") === 0) return "—";
    var ms = Date.parse(iso);
    if (!isFinite(ms)) return String(iso);
    try {
      return new Intl.DateTimeFormat("zh-CN", {
        timeZone: "Asia/Shanghai",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).format(new Date(ms));
    } catch (e) {
      return new Date(ms).toLocaleString();
    }
  }

  function fmtAgeSec(tsSec) {
    if (!tsSec) return "—";
    var diff = Math.max(0, Math.round(Date.now() / 1000 - tsSec));
    if (diff < 5) return "刚刚";
    if (diff < 60) return diff + "秒前";
    if (diff < 3600) return Math.floor(diff / 60) + "分钟前";
    return Math.floor(diff / 3600) + "小时前";
  }

  function cnDayKey(dateInput) {
    var d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (!isFinite(d.getTime())) return "";
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).format(d);
    } catch (e) {
      var shifted = new Date(d.getTime() + 8 * 3600 * 1000);
      return shifted.toISOString().slice(0, 10);
    }
  }

  function recent7DayKeys() {
    var keys = [];
    var now = Date.now();
    for (var i = DAYS_WINDOW - 1; i >= 0; i--) {
      keys.push(cnDayKey(now - i * 86400000));
    }
    return keys;
  }

  function toneByPct(pct) {
    if (pct == null || !isFinite(pct)) return "var(--text-dim)";
    if (pct <= 20) return "var(--pwu-bad)";
    if (pct <= 50) return "var(--pwu-warn)";
    return "var(--pwu-ok)";
  }

  function getSidFromUrl() {
    try {
      var sp = new URLSearchParams(location.search);
      var s = sp.get("session");
      if (s && /^[0-9a-f-]{8,}$/i.test(s)) return s;
    } catch (e) {}
    return null;
  }

  // ── 注入样式（基于 pi-web CSS 变量） ─────────────────────────
  function injectStyles() {
    if (document.getElementById("pwusage-style")) return;
    var st = document.createElement("style");
    st.id = "pwusage-style";
    st.textContent = [
      ":root {",
      "  --pwu-ok: #15803d;",
      "  --pwu-warn: #b45309;",
      "  --pwu-bad: #b91c1c;",
      "  --pwu-c1: var(--accent);",
      "  --pwu-c2: #0284c7;",
      "  --pwu-c3: #16a34a;",
      "  --pwu-c4: #d97706;",
      "  --pwu-card: color-mix(in srgb, var(--bg-panel) 55%, var(--bg));",
      "  --pwu-track: color-mix(in srgb, var(--border) 60%, transparent);",
      "  --pwu-shadow: 0 16px 42px rgba(0, 0, 0, 0.14), 0 2px 10px rgba(0, 0, 0, 0.08);",
      "}",
      "html.dark, [data-theme='dark'], [data-theme='pine'], [data-theme='slate'], [data-theme='dusk'], [data-theme='ember'], [data-theme='contrast-dark'], [data-theme='zenburn'] {",
      "  --pwu-ok: #4ade80;",
      "  --pwu-warn: #fbbf24;",
      "  --pwu-bad: #f87171;",
      "  --pwu-c1: var(--accent);",
      "  --pwu-c2: #38bdf8;",
      "  --pwu-c3: #4ade80;",
      "  --pwu-c4: #fbbf24;",
      "  --pwu-card: color-mix(in srgb, var(--bg) 48%, var(--bg-panel));",
      "  --pwu-track: color-mix(in srgb, var(--border) 68%, transparent);",
      "  --pwu-shadow: 0 20px 52px rgba(0, 0, 0, 0.52), 0 0 0 1px color-mix(in srgb, var(--border) 65%, transparent);",
      "}",
      "html.pwusage-hide-native [data-pwusage-native-stats='1'] { display: none !important; }",
      "#pwusage-slot {",
      "  flex: 1 1 0;",
      "  min-width: 0;",
      "  display: flex;",
      "  align-items: center;",
      "  height: 100%;",
      "  padding: 0 6px;",
      "  overflow: hidden;",
      "  container-type: inline-size;",
      "}",
      "#pwusage-slot.pwu-pos-left { justify-content: flex-start; }",
      "#pwusage-slot.pwu-pos-center { justify-content: center; }",
      "#pwusage-slot.pwu-pos-right { justify-content: flex-end; }",
      "#pwusage-slot.pwu-mobile { flex: 0 0 auto; padding: 0 4px; justify-content: flex-end; container-type: normal; }",
      "#pwusage-pill {",
      "  display: inline-flex;",
      "  align-items: center;",
      "  gap: 5px;",
      "  height: 25px;",
      "  max-width: 100%;",
      "  padding: 0 7px;",
      "  border-radius: 6px;",
      "  border: 1px solid color-mix(in srgb, var(--border) 82%, transparent);",
      "  background: color-mix(in srgb, var(--bg) 72%, var(--bg-panel));",
      "  color: var(--text-muted);",
      "  font-family: var(--font-mono);",
      "  font-size: 11px;",
      "  line-height: 1;",
      "  font-variant-numeric: tabular-nums;",
      "  white-space: nowrap;",
      "  overflow: hidden;",
      "  cursor: pointer;",
      "  transition: background .15s ease, border-color .15s ease, color .15s ease, box-shadow .15s ease;",
      "}",
      "#pwusage-pill:hover {",
      "  color: var(--text);",
      "  background: var(--bg-hover);",
      "  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));",
      "}",
      "#pwusage-pill.is-open {",
      "  color: var(--text);",
      "  background: var(--bg-selected);",
      "  border-color: var(--accent);",
      "  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 30%, transparent);",
      "}",
      ".pwu-pill-grp { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }",
      ".pwu-pill-sep { width: 1px; height: 12px; background: var(--border); opacity: .75; flex-shrink: 0; }",
      ".pwu-pill-lbl { color: var(--text-dim); font-weight: 600; font-size: 10px; }",
      ".pwu-pill-bar { width: 16px; height: 4px; border-radius: 99px; background: var(--pwu-track); overflow: hidden; display: inline-flex; }",
      ".pwu-pill-bar > i { display: block; height: 100%; border-radius: 99px; transition: width .25s ease; }",
      ".pwu-pill-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--pwu-warn); box-shadow: 0 0 6px var(--pwu-warn); flex-shrink: 0; }",
      ".pwu-pill-chev { transition: transform .16s ease; opacity: .7; flex-shrink: 0; }",
      "#pwusage-pill.is-open .pwu-pill-chev { transform: rotate(180deg); opacity: 1; color: var(--accent); }",
      "@container (max-width: 405px) { .pwu-cq-mag { display: none !important; } }",
      "@container (max-width: 280px) { .pwu-cq-pi { display: none !important; } }",
      "@container (max-width: 190px) { .pwu-cq-bar { display: none !important; } }",
      "@container (max-width: 120px) { .pwu-cq-agy-c { display: none !important; } }",
      "#pwusage-popover {",
      "  position: fixed;",
      "  z-index: 600;",
      "  width: min(680px, calc(100vw - 16px));",
      "  max-height: min(80vh, 720px);",
      "  display: none;",
      "  flex-direction: column;",
      "  background: var(--bg-panel);",
      "  color: var(--text);",
      "  border: 1px solid var(--border);",
      "  border-radius: 12px;",
      "  box-shadow: var(--pwu-shadow);",
      "  font-family: var(--font-ui);",
      "  font-size: 12px;",
      "  overflow: hidden;",
      "  animation: pwuIn .14s cubic-bezier(.2,0,0,1);",
      "}",
      "#pwusage-popover.is-open { display: flex; }",
      "@keyframes pwuIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }",
      ".pwu-head {",
      "  display: flex;",
      "  align-items: center;",
      "  gap: 8px;",
      "  padding: 10px 14px;",
      "  border-bottom: 1px solid var(--border);",
      "  background: color-mix(in srgb, var(--bg-panel) 80%, var(--bg));",
      "  flex-wrap: wrap;",
      "}",
      ".pwu-title-wrap { display: flex; align-items: center; gap: 7px; margin-right: 4px; }",
      ".pwu-title { font-weight: 700; font-size: 13px; color: var(--text); }",
      ".pwu-age { font-family: var(--font-mono); font-size: 10px; color: var(--text-dim); padding: 2px 6px; border-radius: 99px; background: var(--bg-subtle); border: 1px solid color-mix(in srgb, var(--border) 60%, transparent); }",
      ".pwu-tabs { display: inline-flex; align-items: center; gap: 2px; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 2px; }",
      ".pwu-tab {",
      "  border: none; background: transparent; color: var(--text-muted); font-size: 11px; font-weight: 500;",
      "  padding: 4px 9px; border-radius: 6px; cursor: pointer; transition: all .12s ease; white-space: nowrap;",
      "}",
      ".pwu-tab:hover { color: var(--text); background: var(--bg-hover); }",
      ".pwu-tab.is-active { background: var(--accent); color: var(--accent-contrast); font-weight: 600; }",
      ".pwu-actions { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; }",
      ".pwu-icon-btn {",
      "  display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px;",
      "  border-radius: 6px; border: 1px solid transparent; background: transparent; color: var(--text-muted); cursor: pointer;",
      "}",
      ".pwu-icon-btn:hover { color: var(--text); background: var(--bg-hover); border-color: var(--border); }",
      ".pwu-icon-btn.is-active { color: var(--accent); background: var(--bg-selected); border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); }",
      ".pwu-settings {",
      "  padding: 10px 14px;",
      "  border-bottom: 1px solid var(--border);",
      "  background: color-mix(in srgb, var(--bg) 60%, var(--bg-panel));",
      "  display: flex; flex-direction: column; gap: 8px;",
      "}",
      ".pwu-set-row { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap; }",
      ".pwu-set-grp { display: inline-flex; align-items: center; gap: 8px; flex-wrap: nowrap; }",
      ".pwu-set-lbl { font-size: 11px; color: var(--text-muted); font-weight: 500; white-space: nowrap; }",
      ".pwu-seg { display: inline-flex; gap: 2px; background: var(--bg-panel); border: 1px solid var(--border); border-radius: 7px; padding: 2px; }",
      ".pwu-seg button { border: none; background: transparent; color: var(--text-muted); font-size: 11px; padding: 3px 8px; border-radius: 5px; cursor: pointer; }",
      ".pwu-seg button.is-on { background: var(--accent); color: var(--accent-contrast); font-weight: 600; }",
      ".pwu-chk-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }",
      ".pwu-chip-btn { border: 1px solid var(--border); background: var(--bg-panel); color: var(--text-muted); font-size: 11px; padding: 3px 8px; border-radius: 99px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; }",
      ".pwu-chip-btn.is-on { border-color: var(--accent); color: var(--text); background: color-mix(in srgb, var(--accent) 14%, var(--bg-panel)); }",
      ".pwu-body { padding: 12px 14px 14px; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 10px; }",
      ".pwu-notice { padding: 8px 10px; border-radius: 8px; font-size: 11px; border: 1px solid color-mix(in srgb, var(--pwu-warn) 45%, var(--border)); background: color-mix(in srgb, var(--pwu-warn) 10%, var(--bg-panel)); color: var(--text); }",
      ".pwu-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }",
      ".pwu-grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }",
      "@media (max-width: 600px) { .pwu-grid-2 { grid-template-columns: 1fr; } .pwu-grid-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }",
      "@media (max-width: 640px) {",
      "  #pwusage-popover { left: 4px !important; right: 4px !important; width: auto !important; max-width: calc(100vw - 8px); border-radius: 10px; max-height: calc(100dvh - 56px); overflow-x: hidden; }",
      "  .pwu-head { padding: 8px 10px; gap: 6px; }",
      "  .pwu-title { font-size: 12px; }",
      "  .pwu-age { font-size: 9px; padding: 1px 5px; }",
      "  .pwu-tabs { order: 3; width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; scrollbar-width: none; }",
      "  .pwu-tabs::-webkit-scrollbar { display: none; }",
      "  .pwu-tab { flex: 1 0 auto; padding: 7px 10px; font-size: 12px; }",
      "  .pwu-actions { gap: 2px; }",
      "  .pwu-icon-btn { width: 32px; height: 32px; }",
      "  .pwu-settings { padding: 8px 10px; gap: 6px; }",
      "  .pwu-set-row { gap: 6px 8px; }",
      "  .pwu-seg button { padding: 6px 10px; font-size: 12px; }",
      "  .pwu-chip-btn { padding: 6px 10px; font-size: 12px; }",
      "  .pwu-body { padding: 10px 10px 12px; gap: 8px; overflow-x: hidden; }",
      "  .pwu-card { padding: 9px 10px; border-radius: 9px; }",
      "  .pwu-qcard { min-width: 0; overflow: hidden; }",
      "  .pwu-qcard > div { min-width: 0; }",
      "  .pwu-card-hd { flex-wrap: wrap; gap: 6px; }",
      "  .pwu-card-title { font-size: 12px; white-space: normal; }",
      "  .pwu-grid-2 { gap: 8px; grid-template-columns: minmax(0, 1fr); }",
      "  .pwu-grid-4 { gap: 6px; }",
      "  .pwu-qcard { padding: 9px 10px; gap: 6px; min-width: 0; overflow: hidden; }",
      "  .pwu-qcard span { white-space: normal !important; overflow-wrap: anywhere; text-overflow: clip !important; }",
      "  .pwu-qcard .pwu-badge { white-space: nowrap !important; }",
      "  .pwu-kv-grid { gap: 5px 8px; font-size: 11px; }",
      "  .pwu-kv-k { white-space: normal; }",
      "  .pwu-kpi { padding: 7px 8px; }",
      "  .pwu-kpi-v { font-size: 14px; }",
      "  .pwu-sess-row { padding: 8px; }",
      "  .pwu-sess-name { font-size: 12px; }",
      "  .pwu-table { font-size: 10px; }",
      "  .pwu-table th, .pwu-table td { padding: 5px 6px; }",
      "}",
      ".pwu-card {",
      "  background: var(--pwu-card); border: 1px solid color-mix(in srgb, var(--border) 80%, transparent);",
      "  border-radius: 10px; padding: 10px 12px; min-width: 0;",
      "}",
      ".pwu-card-hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }",
      ".pwu-card-title { font-weight: 600; font-size: 12px; color: var(--text); display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
      ".pwu-badge { font-family: var(--font-mono); font-size: 10px; padding: 2px 6px; border-radius: 99px; border: 1px solid var(--border); color: var(--text-muted); background: var(--bg-subtle); white-space: nowrap; }",
      ".pwu-badge-accent { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); }",
      ".pwu-badge-ok { border-color: color-mix(in srgb, var(--pwu-ok) 45%, var(--border)); color: var(--pwu-ok); background: color-mix(in srgb, var(--pwu-ok) 12%, transparent); }",
      ".pwu-badge-warn { border-color: color-mix(in srgb, var(--pwu-warn) 45%, var(--border)); color: var(--pwu-warn); background: color-mix(in srgb, var(--pwu-warn) 12%, transparent); }",
      ".pwu-badge-bad { border-color: color-mix(in srgb, var(--pwu-bad) 45%, var(--border)); color: var(--pwu-bad); background: color-mix(in srgb, var(--pwu-bad) 12%, transparent); }",
      ".pwu-rings { display: flex; align-items: center; justify-content: space-around; gap: 8px; }",
      ".pwu-ring-item { display: flex; flex-direction: column; align-items: center; gap: 4px; text-align: center; min-width: 0; }",
      ".pwu-ring-lbl { font-size: 11px; color: var(--text-muted); font-weight: 500; }",
      ".pwu-ring-sub { font-family: var(--font-mono); font-size: 10px; color: var(--text-dim); }",
      ".pwu-kpi { background: var(--pwu-card); border: 1px solid color-mix(in srgb, var(--border) 75%, transparent); border-radius: 8px; padding: 8px 10px; }",
      ".pwu-kpi-k { font-size: 10px; color: var(--text-dim); }",
      ".pwu-kpi-v { font-family: var(--font-mono); font-variant-numeric: tabular-nums; font-size: 15px; font-weight: 700; color: var(--text); margin-top: 2px; }",
      ".pwu-kpi-s { font-family: var(--font-mono); font-size: 10px; color: var(--text-muted); margin-top: 2px; }",
      ".pwu-bar-track { height: 6px; border-radius: 99px; background: var(--pwu-track); overflow: hidden; display: flex; width: 100%; }",
      ".pwu-bar-fill { height: 100%; transition: width .25s ease; }",
      ".pwu-legend { display: flex; flex-wrap: wrap; gap: 6px 12px; margin-top: 6px; font-size: 11px; color: var(--text-muted); font-family: var(--font-mono); font-variant-numeric: tabular-nums; }",
      ".pwu-leg-dot { display: inline-block; width: 7px; height: 7px; border-radius: 2px; margin-right: 4px; vertical-align: middle; }",
      ".pwu-kv-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px 10px; margin-top: 8px; font-size: 11px; }",
      ".pwu-kv { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; }",
      ".pwu-kv-k { color: var(--text-dim); white-space: nowrap; }",
      ".pwu-kv-v { font-family: var(--font-mono); font-variant-numeric: tabular-nums; color: var(--text); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
      ".pwu-chart-tip { font-family: var(--font-mono); font-size: 10px; color: var(--text-muted); min-height: 15px; }",
      ".pwu-svg-bar { cursor: pointer; transition: opacity .12s ease; }",
      ".pwu-svg-bar:hover { opacity: .82; }",
      ".pwu-list { display: flex; flex-direction: column; gap: 6px; }",
      ".pwu-sess-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 8px; border-radius: 7px; border: 1px solid color-mix(in srgb, var(--border) 60%, transparent); background: var(--bg); cursor: pointer; text-align: left; width: 100%; color: inherit; }",
      ".pwu-sess-row:hover { background: var(--bg-hover); border-color: var(--accent); }",
      ".pwu-sess-name { font-size: 11px; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }",
      ".pwu-sess-meta { font-family: var(--font-mono); font-size: 10px; color: var(--text-muted); white-space: nowrap; }",
      ".pwu-qcard { background: var(--bg); border: 1px solid color-mix(in srgb, var(--border) 75%, transparent); border-radius: 9px; padding: 8px 10px; display: flex; flex-direction: column; gap: 5px; }",
      ".pwu-qcard.is-alert { border-color: color-mix(in srgb, var(--pwu-warn) 55%, var(--border)); }",
      ".pwu-qcard.is-stale { opacity: .72; }",
      ".pwu-table { width: 100%; border-collapse: collapse; font-family: var(--font-mono); font-size: 10px; font-variant-numeric: tabular-nums; }",
      ".pwu-table th { text-align: left; color: var(--text-dim); font-weight: 500; padding: 4px 5px; border-bottom: 1px solid var(--border); }",
      ".pwu-table td { padding: 4px 5px; border-bottom: 1px solid color-mix(in srgb, var(--border) 45%, transparent); color: var(--text-muted); white-space: nowrap; }",
      ".pwu-table tr:last-child td { border-bottom: none; }",
      ".pwu-empty { text-align: center; padding: 18px 10px; color: var(--text-dim); font-size: 11px; }"
    ].join("\n");
    document.head.appendChild(st);
  }

  // ── 解析原生 Session info 按钮获取当前会话实时流式数据 ──────
  function parseLocaleNumber(raw) {
    var cleaned = String(raw || "").replace(/[^\d.]/g, "");
    var val = Number(cleaned);
    return isFinite(val) ? val : 0;
  }

  function findNativeStatsButton() {
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      if (b.id === "pwusage-pill") continue;
      if (b.getAttribute("data-mobile-toolbar-stats") === "true") {
        if (b.offsetParent !== null || b.getBoundingClientRect().width > 0 || b.getAttribute("data-pwusage-native-stats") === "1") return b;
      }
      var al = b.getAttribute("aria-label") || "";
      var ttl = b.getAttribute("title") || "";
      if (al === "Session info" || al === "会话信息" ||
          (ttl.indexOf("|") !== -1 && (/\bInput:/i.test(ttl) || /输入\s*:/.test(ttl) || /\$\d/.test(ttl)))) {
        if (b.getBoundingClientRect().width > 0 || b.getAttribute("data-pwusage-native-stats") === "1") {
          return b;
        }
      }
    }
    return null;
  }

  function readLiveNativeStats() {
    var btn = findNativeStatsButton();
    if (!btn) return null;
    if (btn.getAttribute("data-pwusage-native-stats") !== "1") {
      btn.setAttribute("data-pwusage-native-stats", "1");
    }
    var title = btn.getAttribute("title") || "";
    if (!title) return null;
    var parts = title.split(/\s*\|\s*/);
    var out = {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cost: 0,
      contextPct: null,
      contextWindow: 0
    };
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (/^(?:Input|输入)\s*:/i.test(p)) {
        out.input = parseLocaleNumber(p.split(":").slice(1).join(":"));
      } else if (/^(?:Output|输出)\s*:/i.test(p)) {
        out.output = parseLocaleNumber(p.split(":").slice(1).join(":"));
      } else if (/^(?:Cache\s*Read|缓存读取|读取缓存)\s*:/i.test(p)) {
        out.cacheRead = parseLocaleNumber(p.split(":").slice(1).join(":"));
      } else if (/^(?:Cache\s*Write|缓存写入|写入缓存)\s*:/i.test(p)) {
        out.cacheWrite = parseLocaleNumber(p.split(":").slice(1).join(":"));
      } else if (/^(?:Cost|费用|花费)\s*:/i.test(p) || /\$\d/.test(p)) {
        var mCost = p.match(/\$\s*([\d,.]+)/);
        if (mCost) out.cost = Number(mCost[1].replace(/,/g, "")) || 0;
      } else if (/^(?:Context|上下文)\s*:/i.test(p) || /%\s*\/\s*[\d,.]+/.test(p)) {
        var mCtx = p.match(/([\d.]+|\?)\s*%\s*\/\s*([\d,.\s]+)/);
        if (mCtx) {
          out.contextPct = mCtx[1] === "?" ? null : Number(mCtx[1]);
          out.contextWindow = parseLocaleNumber(mCtx[2]);
        }
      }
    }
    if (!out.input && !out.output && !out.cacheRead && !out.contextWindow) return null;
    return out;
  }

  // ── 数据拉取 ───────────────────────────────────────────────
  function fetchSnapshot() {
    if (state.loadingSnapshot) return Promise.resolve();
    state.loadingSnapshot = true;
    return fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store", credentials: "same-origin", priority: "low" })
      .then(function (res) {
        state.snapshotStatus = res.status;
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (json) {
        state.snapshot = json;
        state.snapshotError = null;
      })
      .catch(function (err) {
        state.snapshotError = err && err.message ? err.message : "读取失败";
      })
      .finally(function () {
        state.loadingSnapshot = false;
        renderAll();
      });
  }

  function postSessionStats(ids, lowPriority) {
    if (!ids || !ids.length) return Promise.resolve({});
    var options = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: ids.slice(0, 200) }),
      cache: "no-store",
      credentials: "same-origin"
    };
    if (lowPriority) options.priority = "low";
    return fetch("/api/sessions/stats", options).then(function (r) {
      if (!r.ok) throw new Error("stats HTTP " + r.status);
      return r.json();
    }).then(function (d) {
      return (d && d.stats) || {};
    });
  }

  function fetchPiStats(force) {
    if (state.loadingPi) return Promise.resolve();
    if (!force && state.piFetchedAt && Date.now() - state.piFetchedAt < PI_CACHE_MS) {
      return Promise.resolve();
    }
    state.loadingPi = true;
    return fetch("/api/sessions", { cache: "no-store", credentials: "same-origin", priority: "low" })
      .then(function (r) {
        if (!r.ok) throw new Error("sessions HTTP " + r.status);
        return r.json();
      })
      .then(function (d) {
        var list = (d && Array.isArray(d.sessions)) ? d.sessions : [];
        state.sessions = list;
        var cutoff = Date.now() - 8 * 86400000;
        var ids = [];
        var seen = {};
        if (state.currentSid) {
          ids.push(state.currentSid);
          seen[state.currentSid] = true;
        }
        for (var i = 0; i < list.length && ids.length < 200; i++) {
          var s = list[i];
          if (!s || !s.id || seen[s.id]) continue;
          var mt = Date.parse(s.modified || s.created || "");
          if (isFinite(mt) && mt >= cutoff) {
            ids.push(s.id);
            seen[s.id] = true;
          }
        }
        if (ids.length === 0 && list.length > 0) {
          for (var j = 0; j < Math.min(20, list.length); j++) {
            if (list[j] && list[j].id) ids.push(list[j].id);
          }
        }
        return postSessionStats(ids, true);
      })
      .then(function (stats) {
        state.statsMap = Object.assign({}, state.statsMap, stats);
        state.piFetchedAt = Date.now();
        state.piError = null;
      })
      .catch(function (err) {
        state.piError = err && err.message ? err.message : "Pi 统计读取失败";
      })
      .finally(function () {
        state.loadingPi = false;
        renderAll();
      });
  }

  function fetchCurrentSessionOnly(sid) {
    if (!sid) return;
    postSessionStats([sid]).then(function (stats) {
      if (stats && stats[sid]) {
        state.statsMap = Object.assign({}, state.statsMap, stats);
        renderAll();
      }
    }).catch(function () {});
  }

  function refreshAll(force) {
    fetchSnapshot();
    fetchPiStats(!!force);
  }

  function scheduleInitialPiStats() {
    var observer = null;
    var scheduled = false;
    var fallbackTimer = setTimeout(runWhenReady, 5000);

    function runWhenReady() {
      if (scheduled) return;
      scheduled = true;
      if (observer) observer.disconnect();
      clearTimeout(fallbackTimer);
      var run = function () { fetchPiStats(false); };
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(run, { timeout: 1200 });
      } else {
        setTimeout(run, 100);
      }
    }

    function isUiReady() {
      var model = document.querySelector(".model-selector button");
      return Boolean(
        document.querySelector(".session-tree-row") &&
        model && model.textContent && model.textContent.trim() &&
        model.getAttribute("aria-busy") !== "true"
      );
    }

    observer = new MutationObserver(function () {
      if (isUiReady()) runWhenReady();
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-busy"]
    });
    if (isUiReady()) runWhenReady();
  }

  // ── 聚合计算 ───────────────────────────────────────────────
  function getCurrentSessionSummary() {
    var sid = state.currentSid;
    var apiStat = sid ? state.statsMap[sid] : null;
    var live = state.liveCurrent;
    if (!sid && !live) return null;

    var tokens = {
      input: live ? live.input : (apiStat && apiStat.tokens ? apiStat.tokens.input || 0 : 0),
      output: live ? live.output : (apiStat && apiStat.tokens ? apiStat.tokens.output || 0 : 0),
      cacheRead: live ? live.cacheRead : (apiStat && apiStat.tokens ? apiStat.tokens.cacheRead || 0 : 0),
      cacheWrite: live ? live.cacheWrite : (apiStat && apiStat.tokens ? apiStat.tokens.cacheWrite || 0 : 0)
    };
    if (apiStat && apiStat.tokens) {
      if ((apiStat.tokens.input || 0) > tokens.input) tokens.input = apiStat.tokens.input;
      if ((apiStat.tokens.output || 0) > tokens.output) tokens.output = apiStat.tokens.output;
      if ((apiStat.tokens.cacheRead || 0) > tokens.cacheRead) tokens.cacheRead = apiStat.tokens.cacheRead;
      if ((apiStat.tokens.cacheWrite || 0) > tokens.cacheWrite) tokens.cacheWrite = apiStat.tokens.cacheWrite;
    }
    tokens.total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
    var denom = tokens.input + tokens.cacheRead + tokens.cacheWrite;
    var hitRate = denom > 0 ? Math.round((tokens.cacheRead / denom) * 1000) / 10 : 0;
    var cost = Math.max(live ? live.cost : 0, apiStat ? apiStat.cost || 0 : 0);

    var sessMeta = null;
    for (var i = 0; i < state.sessions.length; i++) {
      if (state.sessions[i].id === sid) { sessMeta = state.sessions[i]; break; }
    }

    return {
      sid: sid,
      name: (sessMeta && sessMeta.name) || (sessMeta && sessMeta.firstMessage ? sessMeta.firstMessage.slice(0, 48) : ""),
      model: apiStat && apiStat.model ? apiStat.model : null,
      thinkingLevel: apiStat && apiStat.thinkingLevel ? apiStat.thinkingLevel : null,
      toolCalls: apiStat ? apiStat.toolCalls || 0 : 0,
      totalActiveMs: apiStat ? apiStat.totalActiveMs || 0 : 0,
      tokens: tokens,
      hitRate: hitRate,
      cost: cost,
      contextPct: live ? live.contextPct : null,
      contextWindow: live ? live.contextWindow : 0
    };
  }

  function computePiAggregate() {
    var keys = recent7DayKeys();
    var todayKey = keys[keys.length - 1];
    var dayMap = {};
    for (var i = 0; i < keys.length; i++) {
      dayMap[keys[i]] = {
        date: keys[i],
        label: keys[i].slice(5),
        sessions: 0,
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0,
        cost: 0
      };
    }

    var modelMap = {};
    var topSessions = [];
    var total7d = { sessions: 0, tokens: 0, cost: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

    for (var j = 0; j < state.sessions.length; j++) {
      var s = state.sessions[j];
      var st = state.statsMap[s.id];
      if (!st || !st.tokens) continue;
      var dk = cnDayKey(s.modified || s.created);
      if (!dayMap[dk]) continue;

      var tk = st.tokens;
      var tot = (tk.input || 0) + (tk.output || 0) + (tk.cacheRead || 0) + (tk.cacheWrite || 0);
      var cost = Number(st.cost) || 0;

      var slot = dayMap[dk];
      slot.sessions += 1;
      slot.input += tk.input || 0;
      slot.output += tk.output || 0;
      slot.cacheRead += tk.cacheRead || 0;
      slot.cacheWrite += tk.cacheWrite || 0;
      slot.total += tot;
      slot.cost += cost;

      total7d.sessions += 1;
      total7d.tokens += tot;
      total7d.cost += cost;
      total7d.input += tk.input || 0;
      total7d.output += tk.output || 0;
      total7d.cacheRead += tk.cacheRead || 0;
      total7d.cacheWrite += tk.cacheWrite || 0;

      var mLabel = st.model ? ((st.model.provider ? st.model.provider + "/" : "") + (st.model.modelId || "")) : "unknown";
      if (!modelMap[mLabel]) modelMap[mLabel] = { model: mLabel, sessions: 0, tokens: 0, cost: 0 };
      modelMap[mLabel].sessions += 1;
      modelMap[mLabel].tokens += tot;
      modelMap[mLabel].cost += cost;

      topSessions.push({
        id: s.id,
        name: s.name || (s.firstMessage || "未命名会话").replace(/\s+/g, " ").slice(0, 42),
        tokens: tot,
        cost: cost,
        model: mLabel,
        day: dk.slice(5)
      });
    }

    topSessions.sort(function (a, b) { return b.tokens - a.tokens; });
    var models = Object.keys(modelMap).map(function (k) { return modelMap[k]; });
    models.sort(function (a, b) { return b.tokens - a.tokens; });

    var days = keys.map(function (k) { return dayMap[k]; });
    return {
      today: dayMap[todayKey],
      total7d: total7d,
      days: days,
      models: models.slice(0, 6),
      topSessions: topSessions.slice(0, 6)
    };
  }

  // ── SVG 图表组件 ──────────────────────────────────────────
  function svgGaugeIcon() {
    return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--accent);flex-shrink:0" aria-hidden="true">' +
      '<path d="M12 14l4-4"/>' +
      '<path d="M3.34 19a10 10 0 1 1 17.32 0"/>' +
      '</svg>';
  }

  function svgDonut(pct, size, strokeW, color, titleText, subText) {
    var safePct = pct == null || !isFinite(pct) ? 0 : Math.max(0, Math.min(100, Number(pct)));
    var r = 42;
    var c = 2 * Math.PI * r;
    var dash = (c * safePct) / 100;
    var centerText = pct == null || !isFinite(pct) ? "—" : Math.round(safePct) + "%";
    return (
      '<div class="pwu-ring-item">' +
      '<svg width="' + size + '" height="' + size + '" viewBox="0 0 100 100" aria-hidden="true">' +
      '<circle cx="50" cy="50" r="' + r + '" fill="none" stroke="var(--pwu-track)" stroke-width="' + strokeW + '"/>' +
      '<circle cx="50" cy="50" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="' + strokeW + '"' +
      ' stroke-linecap="round" stroke-dasharray="' + dash.toFixed(2) + ' ' + c.toFixed(2) + '" transform="rotate(-90 50 50)"/>' +
      '<text x="50" y="54" text-anchor="middle" fill="var(--text)" font-family="var(--font-mono)" font-size="21" font-weight="700">' + esc(centerText) + '</text>' +
      '</svg>' +
      '<div class="pwu-ring-lbl">' + esc(titleText) + '</div>' +
      '<div class="pwu-ring-sub">' + esc(subText) + '</div>' +
      '</div>'
    );
  }

  function svgStackedBars(days, seriesKeys, colors, attrKind, hoverIdx) {
    if (!days || !days.length) return '<div class="pwu-empty">暂无 7 天数据</div>';
    var maxTotal = 1;
    for (var i = 0; i < days.length; i++) {
      var t = Number(days[i].total) || 0;
      if (t > maxTotal) maxTotal = t;
    }
    var W = 420;
    var H = 104;
    var padL = 4;
    var padR = 4;
    var padT = 8;
    var padB = 20;
    var plotH = H - padT - padB;
    var colW = (W - padL - padR) / days.length;
    var barW = Math.min(30, colW * 0.56);

    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:' + H + 'px;display:block;overflow:visible">';
    for (var g = 0; g <= 2; g++) {
      var gy = padT + (plotH * g) / 2;
      svg += '<line x1="0" y1="' + gy.toFixed(1) + '" x2="' + W + '" y2="' + gy.toFixed(1) + '" stroke="var(--border)" stroke-opacity="0.35" stroke-dasharray="2 3"/>';
    }

    for (var d = 0; d < days.length; d++) {
      var day = days[d];
      var x = padL + d * colW + (colW - barW) / 2;
      var curY = padT + plotH;
      var active = hoverIdx === d;
      svg += '<g class="pwu-svg-bar" data-chart="' + esc(attrKind) + '" data-idx="' + d + '">';
      svg += '<rect x="' + (padL + d * colW).toFixed(1) + '" y="0" width="' + colW.toFixed(1) + '" height="' + H + '" fill="' + (active ? "var(--bg-hover)" : "transparent") + '" rx="4" opacity="' + (active ? "0.5" : "0") + '"/>';

      var tot = Number(day.total) || 0;
      if (tot > 0) {
        for (var s = 0; s < seriesKeys.length; s++) {
          var val = Number(day[seriesKeys[s]]) || 0;
          if (val <= 0) continue;
          var segH = Math.max(1.5, (val / maxTotal) * plotH);
          curY -= segH;
          if (curY < padT) { segH -= (padT - curY); curY = padT; }
          svg += '<rect x="' + x.toFixed(1) + '" y="' + curY.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + segH.toFixed(1) + '" rx="2" fill="' + colors[s] + '"/>';
        }
      } else {
        svg += '<rect x="' + x.toFixed(1) + '" y="' + (padT + plotH - 2).toFixed(1) + '" width="' + barW.toFixed(1) + '" height="2" rx="1" fill="var(--pwu-track)"/>';
      }

      svg += '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (H - 4) + '" text-anchor="middle" fill="' + (active ? "var(--text)" : "var(--text-dim)") + '" font-family="var(--font-mono)" font-size="10" font-weight="' + (active ? "700" : "400") + '">' + esc(day.label) + '</text>';
      svg += '</g>';
    }
    svg += '</svg>';
    return svg;
  }

  // ── 渲染顶栏胶囊（折叠态） ────────────────────────────────
  function renderPillHtml(isMobile) {
    var snap = state.snapshot;
    var cur = getCurrentSessionSummary();
    var piAgg = computePiAggregate();
    var magToday = snap && snap.magpie && snap.magpie.today ? snap.magpie.today : null;
    var hasAlert = getSubsForView(snap, "paid").some(function (q) { return q.alert && !q.stale; });

    if (prefs.compact || isMobile) {
      var minPct = paidSubsMonthlyAvgPct(snap);
      var badgeTxt = minPct != null ? Math.round(minPct) + "%" : (cur ? fmtCost(cur.cost) : "用量");
      var badgeCol = minPct != null ? toneByPct(minPct) : "var(--text)";
      return svgGaugeIcon() +
        '<span style="font-weight:600;color:' + badgeCol + '">' + esc(badgeTxt) + '</span>' +
        (hasAlert ? '<span class="pwu-pill-dot" title="存在渠道额度预警"></span>' : '') +
        '<svg class="pwu-pill-chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 12 15 18 9"/></svg>';
    }

    var segs = [];
    segs.push(svgGaugeIcon());

    var magAvail = !(snap && snap.magpie && snap.magpie.available === false);

    if (prefs.showSubs && magAvail) {
      var paidSubs = getSubsForView(snap, "paid");
      if (paidSubs.length) {
        var worstPct = paidSubsMonthlyAvgPct(snap);
        var worstName = "月均";
        var tipLines = [];
        for (var si = 0; si < paidSubs.length; si++) {
          var sq = paidSubs[si];
          var sp = subQuotaMonthlyPct(sq);
          tipLines.push((sq.name || sq.provider) + (sp != null ? " 剩 " + Math.round(sp) + "%" : "") + (sq.alert ? " ⚠" : ""));
        }
        var wCol = toneByPct(worstPct);
        segs.push(
          '<span class="pwu-pill-grp" title="付费订阅月额度剩余（均值）\n' + esc(tipLines.join("\n")) + '">' +
            '<span class="pwu-pill-lbl">订阅</span>' +
            (worstPct != null
              ? '<span class="pwu-pill-bar pwu-cq-bar"><i style="width:' + Math.max(4, Math.min(100, worstPct)) + '%;background:' + wCol + '"></i></span>' +
                '<span style="color:' + wCol + ';font-weight:600">' + Math.round(worstPct) + '%</span>'
              : '<span style="color:var(--text)">' + paidSubs.length + '</span>') +
            (worstName ? '<span class="pwu-pill-grp pwu-cq-agy-c" style="margin-left:2px;color:var(--text-dim)">' + esc(worstName) + '</span>' : '') +
          '</span>'
        );
      } else {
        segs.push('<span class="pwu-pill-grp"><span class="pwu-pill-lbl">订阅</span><span>' + (state.snapshotStatus === 404 ? "待重启" : "…") + '</span></span>');
      }
    }

    if (prefs.showPi) {
      if (segs.length > 1) segs.push('<span class="pwu-pill-sep pwu-cq-pi"></span>');
      if (cur && cur.tokens.total > 0) {
        segs.push(
          '<span class="pwu-pill-grp pwu-cq-pi">' +
            '<span style="color:var(--text-muted)">↑' + fmtTokEn(cur.tokens.input) + ' ↓' + fmtTokEn(cur.tokens.output) + '</span>' +
            '<span style="color:var(--pwu-ok);font-weight:600">' + cur.hitRate.toFixed(0) + '%</span>' +
            (cur.cost > 0 ? '<span style="color:var(--text);font-weight:600">' + fmtCost(cur.cost) + '</span>' : '') +
          '</span>'
        );
      } else if (piAgg.today && piAgg.today.total > 0) {
        segs.push(
          '<span class="pwu-pill-grp pwu-cq-pi">' +
            '<span class="pwu-pill-lbl">Pi</span>' +
            '<span>今日 ' + fmtTokEn(piAgg.today.total) + '</span>' +
            (piAgg.today.cost > 0 ? '<span style="color:var(--text);font-weight:600">' + fmtCost(piAgg.today.cost) + '</span>' : '') +
          '</span>'
        );
      } else {
        segs.push('<span class="pwu-pill-grp pwu-cq-pi"><span class="pwu-pill-lbl">Pi</span><span>就绪</span></span>');
      }
    }

    if (prefs.showMagpie && magAvail && magToday) {
      if (segs.length > 1) segs.push('<span class="pwu-pill-sep pwu-cq-mag"></span>');
      segs.push(
        '<span class="pwu-pill-grp pwu-cq-mag" title="Magpie 今日 ' + fmtNum(magToday.requests) + ' 次请求">' +
          '<span class="pwu-pill-lbl">M</span>' +
          '<span>' + fmtNum(magToday.requests) + '</span>' +
          '<span style="color:var(--text-dim)">·</span>' +
          '<span>' + fmtTokEn(magToday.total_tokens) + '</span>' +
          (hasAlert ? '<span class="pwu-pill-dot" title="有渠道额度紧缺或临期"></span>' : '') +
        '</span>'
      );
    }

    segs.push('<svg class="pwu-pill-chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 12 15 18 9"/></svg>');
    return segs.join("");
  }

  // ── 渲染弹窗四个 Tab ───────────────────────────────────────
  function renderSnapshotBanner() {
    if (state.snapshotStatus === 404) {
      return '<div class="pwu-notice">本地数据文件 <code>/pi-web-usage-data.json</code> 暂未就绪（等待 <code>pi-web</code> 重启加载静态资源，Pi 会话统计已正常可用）。</div>';
    }
    if (state.snapshotError && !state.snapshot) {
      return '<div class="pwu-notice">快照加载异常：' + esc(state.snapshotError) + '</div>';
    }
    return "";
  }

  // ── Magpie 付费订阅套餐 ──────────────────────────────────
  function getSubsForView(snap, filter) {
    var mag = snap && snap.magpie;
    var all = mag && Array.isArray(mag.quotas) ? mag.quotas : [];
    return all.filter(function (q) {
      if (!q) return false;
      if (q.kind === "balance") return false;
      if (q.kind && q.kind !== "subscription" && q.kind !== "plan") return false;
      if (filter === "paid") return q.paid != null ? q.paid === true : !q.free_plan;
      return true;
    });
  }

  function subQuotaWorstPct(q) {
    var wins = (q && q.windows) || [];
    var min = null;
    for (var i = 0; i < wins.length; i++) {
      var w = wins[i];
      if (!w || w.aside || w.free || !w.has_pct) continue;
      if (min === null || w.remain_pct < min) min = w.remain_pct;
    }
    return min;
  }

  // 付费订阅的“月额度”窗口：排除 5 小时/周 等短窗口，取周期最长的那一档
  function subQuotaMonthlyWindow(q) {
    var wins = (q && q.windows) || [];
    var best = null;
    var bestScore = -1;
    for (var i = 0; i < wins.length; i++) {
      var w = wins[i];
      if (!w || w.aside || w.free || !w.has_pct) continue;
      var nm = String(w.name || "");
      if (/5\s*(小时|hours?)|7\s*(天|days?)|weekly|requests?\s*\/\s*5h/i.test(nm)) continue;
      var score = 1;
      if (/月|month/i.test(nm)) score = 100000;
      var resetMs = w.resets_at ? Date.parse(w.resets_at) : NaN;
      if (isFinite(resetMs)) score += Math.max(0, resetMs - Date.now()) / 1000;
      if (score > bestScore) { bestScore = score; best = w; }
    }
    return best;
  }

  function subQuotaMonthlyPct(q) {
    var w = subQuotaMonthlyWindow(q);
    return w ? w.remain_pct : null;
  }

  function paidSubsMonthlyAvgPct(snap) {
    var paid = getSubsForView(snap, "paid");
    var sum = 0, n = 0;
    for (var i = 0; i < paid.length; i++) {
      var p = subQuotaMonthlyPct(paid[i]);
      if (p != null) { sum += p; n++; }
    }
    return n ? sum / n : null;
  }

  function paidSubsMinPct(snap) {
    var paid = getSubsForView(snap, "paid");
    var min = null;
    for (var i = 0; i < paid.length; i++) {
      var p = subQuotaMonthlyPct(paid[i]);
      if (p != null && (min === null || p < min)) min = p;
    }
    return min;
  }

  function renderSubCard(q, big) {
    var wins = (q.windows || []).slice();
    wins.sort(function (a, b) { return (a.aside ? 1 : 0) - (b.aside ? 1 : 0); });
    var cls = "pwu-qcard" + (q.alert ? " is-alert" : "") + (q.stale ? " is-stale" : "");
    var h = '<div class="' + cls + '"' + (big ? ' style="padding:10px 12px"' : '') + '>';
    h += '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0">' +
      '<span style="font-weight:600;font-size:11px;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1 1 auto">' + esc(q.name || q.provider) + '</span>' +
      (q.alert ? '<span class="pwu-badge pwu-badge-warn" style="flex:0 0 auto">紧缺/临期</span>' : (q.stale ? '<span class="pwu-badge" style="flex:0 0 auto">久未更新</span>' : (q.plan ? '<span class="pwu-badge" style="flex:0 0 auto">' + esc(q.plan) + '</span>' : ''))) +
    '</div>';
    h += '<div style="font-family:var(--font-mono);font-size:10px;color:var(--text-dim);display:flex;justify-content:space-between;gap:6px;min-width:0">' +
      '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0">' + esc(q.user || q.provider) + '</span>' +
      (q.balance ? '<span style="color:var(--text);font-weight:600;white-space:nowrap;flex:0 0 auto">' + esc(q.balance) + '</span>' : '') +
    '</div>';
    if (q.error) {
      h += '<div style="font-size:10px;color:var(--pwu-bad);line-height:1.4">' + esc(q.error) + '</div>';
    }
    if (!wins.length && !q.error) {
      h += '<div style="font-size:10px;color:var(--text-dim)">暂无窗口数据</div>';
    }
    for (var i = 0; i < wins.length; i++) {
      var win = wins[i];
      if (win.text) {
        h += '<div style="font-size:10px;color:var(--text-muted);display:flex;justify-content:space-between;gap:6px;min-width:0"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(win.name) + '</span><span style="font-family:var(--font-mono);text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1 1 auto">' + esc(win.display || "") + '</span></div>';
        continue;
      }
      if (!win.has_pct) {
        h += '<div style="font-size:10px;color:var(--text-muted);display:flex;justify-content:space-between;gap:6px;min-width:0"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(win.name) + '</span><span style="font-family:var(--font-mono);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;flex:1 1 auto">' + esc(win.display || (win.balance != null ? String(win.balance) + " " + win.unit : "")) + '</span></div>';
        continue;
      }
      var col = toneByPct(win.remain_pct);
      var rightTxt = win.display ? win.display + " (" + Math.round(win.remain_pct) + "%)" : ("剩 " + win.remain_pct.toFixed(0) + "%");
      var showExp = false;
      if (win.runs_out_at && win.runs_out > 0 && win.runs_out_at !== win.resets_at) {
        var expMs = Date.parse(win.runs_out_at);
        if (isFinite(expMs) && expMs > Date.now() && expMs <= Date.now() + 14 * 86400000) showExp = true;
      }
      h += '<div>' +
        '<div style="display:flex;justify-content:space-between;gap:6px;font-size:10px;margin-bottom:2px;min-width:0">' +
          '<span style="color:var(--text-muted);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(win.name) + (win.aside ? ' <span style="color:var(--text-dim)">· 附加</span>' : '') + '</span>' +
          '<span style="font-family:var(--font-mono);color:' + col + ';min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;flex:1 1 auto">' + esc(rightTxt) + '</span>' +
        '</div>' +
        '<div class="pwu-bar-track" style="height:4px"><div class="pwu-bar-fill" style="width:' + Math.max(0, Math.min(100, win.remain_pct)) + '%;background:' + col + '"></div></div>' +
        (showExp ? '<div style="font-family:var(--font-mono);font-size:9px;color:var(--pwu-warn);margin-top:2px">临期：' + fmtNum(Math.round(win.runs_out)) + ' ' + esc(win.unit) + ' · ' + esc(fmtCountdown(win.runs_out_at, false)) + '后过期</div>' : '') +
        (win.resets_at ? '<div style="font-family:var(--font-mono);font-size:9px;color:var(--text-dim);margin-top:2px">重置：' + esc(fmtCountdown(win.resets_at, false)) + '</div>' : '') +
      '</div>';
    }
    h += '</div>';
    return h;
  }

  function renderCurrentSessionCard(cur) {
    if (!cur) {
      return '<div class="pwu-card"><div class="pwu-card-hd"><div class="pwu-card-title">当前 Pi 会话</div><span class="pwu-badge">未选择</span></div><div class="pwu-empty">打开或新建会话后显示实时 Token 与上下文占用</div></div>';
    }
    var t = cur.tokens;
    var tot = Math.max(1, t.total);
    var wIn = (t.input / tot) * 100;
    var wOut = (t.output / tot) * 100;
    var wCr = (t.cacheRead / tot) * 100;
    var wCw = (t.cacheWrite / tot) * 100;
    var modelTxt = cur.model ? ((cur.model.provider ? cur.model.provider + "/" : "") + (cur.model.modelId || "")) : "未知模型";
    var ctxPct = cur.contextPct;
    var ctxCol = ctxPct != null ? (ctxPct > 90 ? "var(--pwu-bad)" : (ctxPct > 70 ? "var(--pwu-warn)" : "var(--accent)")) : "var(--accent)";

    return (
      '<div class="pwu-card">' +
        '<div class="pwu-card-hd">' +
          '<div class="pwu-card-title" title="' + esc(modelTxt) + '">' + esc(cur.name || "当前 Pi 会话") + '</div>' +
          (cur.thinkingLevel ? '<span class="pwu-badge pwu-badge-accent">思考: ' + esc(cur.thinkingLevel) + '</span>' : '<span class="pwu-badge">实时</span>') +
        '</div>' +
        '<div style="font-family:var(--font-mono);font-size:10px;color:var(--text-muted);margin-bottom:8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(modelTxt) + '</div>' +
        '<div class="pwu-bar-track" style="height:8px">' +
          (wIn > 0 ? '<div class="pwu-bar-fill" style="width:' + wIn.toFixed(2) + '%;background:var(--pwu-c1)" title="Input"></div>' : '') +
          (wOut > 0 ? '<div class="pwu-bar-fill" style="width:' + wOut.toFixed(2) + '%;background:var(--pwu-c2)" title="Output"></div>' : '') +
          (wCr > 0 ? '<div class="pwu-bar-fill" style="width:' + wCr.toFixed(2) + '%;background:var(--pwu-c3)" title="Cache Read"></div>' : '') +
          (wCw > 0 ? '<div class="pwu-bar-fill" style="width:' + wCw.toFixed(2) + '%;background:var(--pwu-c4)" title="Cache Write"></div>' : '') +
        '</div>' +
        '<div class="pwu-legend">' +
          '<span><i class="pwu-leg-dot" style="background:var(--pwu-c1)"></i>入 ' + fmtTokEn(t.input) + '</span>' +
          '<span><i class="pwu-leg-dot" style="background:var(--pwu-c2)"></i>出 ' + fmtTokEn(t.output) + '</span>' +
          '<span><i class="pwu-leg-dot" style="background:var(--pwu-c3)"></i>缓存读 ' + fmtTokEn(t.cacheRead) + '</span>' +
          (t.cacheWrite > 0 ? '<span><i class="pwu-leg-dot" style="background:var(--pwu-c4)"></i>缓存写 ' + fmtTokEn(t.cacheWrite) + '</span>' : '') +
        '</div>' +
        (cur.contextWindow > 0 ? (
          '<div style="margin-top:8px">' +
            '<div style="display:flex;justify-content:space-between;font-size:10px;color:var(--text-dim);margin-bottom:3px">' +
              '<span>上下文窗口</span>' +
              '<span style="font-family:var(--font-mono);color:var(--text)">' + (ctxPct != null ? ctxPct.toFixed(1) + "%" : "?") + ' / ' + fmtTokEn(cur.contextWindow) + '</span>' +
            '</div>' +
            '<div class="pwu-bar-track"><div class="pwu-bar-fill" style="width:' + Math.min(100, ctxPct || 0) + '%;background:' + ctxCol + '"></div></div>' +
          '</div>'
        ) : '') +
        '<div class="pwu-kv-grid">' +
          '<div class="pwu-kv"><span class="pwu-kv-k">总 Tokens</span><span class="pwu-kv-v">' + fmtNum(t.total) + '</span></div>' +
          '<div class="pwu-kv"><span class="pwu-kv-k">缓存命中</span><span class="pwu-kv-v" style="color:var(--pwu-ok)">' + cur.hitRate.toFixed(1) + '%</span></div>' +
          '<div class="pwu-kv"><span class="pwu-kv-k">预估花费</span><span class="pwu-kv-v">' + fmtCost(cur.cost) + '</span></div>' +
          '<div class="pwu-kv"><span class="pwu-kv-k">工具</span><span class="pwu-kv-v">' + cur.toolCalls + '次 · ' + fmtDuration(cur.totalActiveMs) + '</span></div>' +
        '</div>' +
      '</div>'
    );
  }

  function renderOverviewTab() {
    var snap = state.snapshot;
    var mag = snap && snap.magpie;
    var piAgg = computePiAggregate();
    var cur = getCurrentSessionSummary();
    var html = renderSnapshotBanner();

    var paidSubs = getSubsForView(snap, "paid");
    if (paidSubs.length) {
      html += '<div class="pwu-card">' +
        '<div class="pwu-card-hd">' +
          '<div class="pwu-card-title">订阅渠道余量</div>' +
          '<span class="pwu-badge pwu-badge-accent">' + paidSubs.length + ' 个</span>' +
        '</div>' +
        '<div class="pwu-grid-2">';
      for (var i = 0; i < paidSubs.length; i++) {
        html += renderSubCard(paidSubs[i], false);
      }
      html += '</div></div>';
    }

    var alerts = getSubsForView(snap, "paid").filter(function (q) { return q.alert && !q.stale; }).slice(0, 5);

    var magToday = mag && mag.today ? mag.today : null;
    var piToday = piAgg.today;

    var rightCard = '<div class="pwu-card">' +
      '<div class="pwu-card-hd">' +
        '<div class="pwu-card-title">今日全平台概览</div>' +
        '<span class="pwu-badge ' + (mag && mag.alive ? "pwu-badge-ok" : "") + '">' + (mag && mag.alive ? "Magpie 在线" : "Pi-Web") + '</span>' +
      '</div>' +
      '<div class="pwu-kv-grid" style="margin-top:0">' +
        '<div class="pwu-kv"><span class="pwu-kv-k">Pi 今日会话</span><span class="pwu-kv-v">' + (piToday ? piToday.sessions : 0) + ' 个</span></div>' +
        '<div class="pwu-kv"><span class="pwu-kv-k">Pi 今日花费</span><span class="pwu-kv-v">' + (piToday ? fmtCost(piToday.cost) : "$0.00") + '</span></div>' +
        '<div class="pwu-kv"><span class="pwu-kv-k">Pi 今日消耗</span><span class="pwu-kv-v">' + (piToday ? fmtTok(piToday.total) : "0") + '</span></div>' +
        '<div class="pwu-kv"><span class="pwu-kv-k">Pi 7日花费</span><span class="pwu-kv-v">' + fmtCost(piAgg.total7d.cost) + '</span></div>' +
        '<div class="pwu-kv"><span class="pwu-kv-k">Pi 7日消耗</span><span class="pwu-kv-v">' + fmtTok(piAgg.total7d.tokens) + '</span></div>' +
        '<div class="pwu-kv"><span class="pwu-kv-k">Pi 7日会话</span><span class="pwu-kv-v">' + piAgg.total7d.sessions + ' 个</span></div>' +
      '</div>';

    if (magToday) {
      rightCard += '<div style="margin-top:9px;padding-top:8px;border-top:1px solid color-mix(in srgb,var(--border) 55%,transparent)">' +
        '<div class="pwu-kv-grid" style="margin-top:0">' +
          '<div class="pwu-kv"><span class="pwu-kv-k">Magpie 今日</span><span class="pwu-kv-v">' + fmtNum(magToday.requests) + ' 次</span></div>' +
          '<div class="pwu-kv"><span class="pwu-kv-k">网关吞吐</span><span class="pwu-kv-v">' + fmtTok(magToday.total_tokens) + '</span></div>' +
          '<div class="pwu-kv"><span class="pwu-kv-k">网关命中率</span><span class="pwu-kv-v" style="color:var(--pwu-ok)">' + magToday.cache_hit_rate + '%</span></div>' +
          '<div class="pwu-kv"><span class="pwu-kv-k">平均延迟</span><span class="pwu-kv-v">' + fmtNum(magToday.avg_latency_ms) + ' ms</span></div>' +
        '</div></div>';
    }

    if (alerts.length) {
      var nowMsOv = Date.now();
      var expHorizonOv = nowMsOv + 7 * 86400000;
      rightCard += '<div style="margin-top:9px;padding-top:8px;border-top:1px solid color-mix(in srgb,var(--border) 55%,transparent)">' +
        '<div style="font-size:10px;color:var(--text-dim);margin-bottom:5px">渠道紧缺 / 临期预警（点击看全部）</div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:5px">';
      for (var a = 0; a < alerts.length; a++) {
        var aq = alerts[a];
        var minWin = null;
        var soonExpireIso = null;
        var soonExpireMs = Infinity;
        for (var w = 0; w < (aq.windows || []).length; w++) {
          var ww = aq.windows[w];
          if (ww.aside) continue;
          if (ww.has_pct && (minWin === null || ww.remain_pct < minWin)) minWin = ww.remain_pct;
          if (ww.runs_out_at && ww.runs_out > 0 && ww.runs_out_at !== ww.resets_at) {
            var ems = Date.parse(ww.runs_out_at);
            if (isFinite(ems) && ems >= nowMsOv && ems <= expHorizonOv && ems < soonExpireMs) {
              soonExpireMs = ems;
              soonExpireIso = ww.runs_out_at;
            }
          }
        }
        var chipSub = "";
        if (minWin !== null && minWin <= 25) {
          chipSub = '<span style="font-family:var(--font-mono);color:' + (minWin <= 5 ? "var(--pwu-bad)" : "var(--pwu-warn)") + '">剩' + Math.round(minWin) + '%</span>';
        } else if (soonExpireIso) {
          chipSub = '<span style="font-family:var(--font-mono);color:var(--pwu-warn)">' + esc(fmtCountdown(soonExpireIso, false)) + '后过期</span>';
        }
        rightCard += '<button type="button" class="pwu-chip-btn" data-jump-tab="magpie" data-magpie-filter="alert" style="border-color:color-mix(in srgb,var(--pwu-warn) 50%,var(--border))">' +
          '<span class="pwu-pill-dot" style="width:5px;height:5px"></span>' +
          '<span>' + esc(aq.name) + '</span>' +
          chipSub +
        '</button>';
      }
      rightCard += '</div></div>';
    }
    rightCard += '</div>';

    html += '<div class="pwu-grid-2">' + renderCurrentSessionCard(cur) + rightCard + '</div>';
    return html;
  }

  function renderSubsTab() {
    var snap = state.snapshot;
    var mag = snap && snap.magpie;
    var html = renderSnapshotBanner();
    if (!mag) {
      return html + '<div class="pwu-card"><div class="pwu-empty">暂无 Magpie 订阅数据</div></div>';
    }
    var paidCount = getSubsForView(snap, "paid").length;
    var allCount = getSubsForView(snap, "all").length;
    var list = getSubsForView(snap, prefs.subsFilter);
    html += '<div class="pwu-card">' +
      '<div class="pwu-card-hd">' +
        '<div class="pwu-card-title">订阅渠道余量（独立单位 · 不混算）</div>' +
        '<div class="pwu-seg">' +
          '<button type="button" data-subs-filter="paid" class="' + (prefs.subsFilter === "paid" ? "is-on" : "") + '">付费套餐 (' + paidCount + ')</button>' +
          '<button type="button" data-subs-filter="all" class="' + (prefs.subsFilter === "all" ? "is-on" : "") + '">全部订阅 (' + allCount + ')</button>' +
        '</div>' +
      '</div>';
    if (list.length) {
      html += '<div class="pwu-grid-2">';
      for (var i = 0; i < list.length; i++) {
        html += renderSubCard(list[i], true);
      }
      html += '</div>';
    } else {
      html += '<div class="pwu-empty">当前筛选下没有订阅套餐记录</div>';
    }
    html += '</div>';
    return html;
  }

  function renderPiTab() {
    var cur = getCurrentSessionSummary();
    var agg = computePiAggregate();
    var html = "";

    if (state.piError) {
      html += '<div class="pwu-notice">' + esc(state.piError) + '</div>';
    }

    var curHit = cur ? cur.hitRate : 0;
    var curRight = cur
      ? '<div class="pwu-card">' +
          '<div class="pwu-card-hd"><div class="pwu-card-title">当前会话缓存效率</div><span class="pwu-badge pwu-badge-ok">命中率</span></div>' +
          '<div style="display:flex;align-items:center;gap:14px">' +
            svgDonut(curHit, 78, 8, "var(--pwu-ok)", "缓存命中", fmtTokEn(cur.tokens.cacheRead) + " 读取") +
            '<div class="pwu-list" style="flex:1;min-width:0">' +
              '<div class="pwu-kv"><span class="pwu-kv-k">Input</span><span class="pwu-kv-v">' + fmtNum(cur.tokens.input) + '</span></div>' +
              '<div class="pwu-kv"><span class="pwu-kv-k">Output</span><span class="pwu-kv-v">' + fmtNum(cur.tokens.output) + '</span></div>' +
              '<div class="pwu-kv"><span class="pwu-kv-k">Cache Read</span><span class="pwu-kv-v">' + fmtNum(cur.tokens.cacheRead) + '</span></div>' +
              '<div class="pwu-kv"><span class="pwu-kv-k">Cache Write</span><span class="pwu-kv-v">' + fmtNum(cur.tokens.cacheWrite) + '</span></div>' +
              '<div class="pwu-kv"><span class="pwu-kv-k">会话花费</span><span class="pwu-kv-v">' + fmtCost(cur.cost) + '</span></div>' +
            '</div>' +
          '</div>' +
        '</div>'
      : '<div class="pwu-card"><div class="pwu-card-hd"><div class="pwu-card-title">当前会话缓存效率</div></div><div class="pwu-empty">暂无当前会话</div></div>';

    html += '<div class="pwu-grid-2">' + renderCurrentSessionCard(cur) + curRight + '</div>';

    html += '<div class="pwu-grid-4">' +
      '<div class="pwu-kpi"><div class="pwu-kpi-k">今日会话</div><div class="pwu-kpi-v">' + (agg.today ? agg.today.sessions : 0) + '</div><div class="pwu-kpi-s">7日 ' + agg.total7d.sessions + ' 个</div></div>' +
      '<div class="pwu-kpi"><div class="pwu-kpi-k">今日 Tokens</div><div class="pwu-kpi-v">' + fmtTok(agg.today ? agg.today.total : 0) + '</div><div class="pwu-kpi-s">入 ' + fmtTokEn(agg.today ? agg.today.input : 0) + ' / 出 ' + fmtTokEn(agg.today ? agg.today.output : 0) + '</div></div>' +
      '<div class="pwu-kpi"><div class="pwu-kpi-k">近 7 日总 Tokens</div><div class="pwu-kpi-v">' + fmtTok(agg.total7d.tokens) + '</div><div class="pwu-kpi-s">缓存 ' + fmtTokEn(agg.total7d.cacheRead) + '</div></div>' +
      '<div class="pwu-kpi"><div class="pwu-kpi-k">近 7 日花费</div><div class="pwu-kpi-v">' + fmtCost(agg.total7d.cost) + '</div><div class="pwu-kpi-s">今日 ' + fmtCost(agg.today ? agg.today.cost : 0) + '</div></div>' +
    '</div>';

    var hDay = state.hoverPiIdx != null && agg.days[state.hoverPiIdx] ? agg.days[state.hoverPiIdx] : null;
    var tipTxt = hDay
      ? hDay.date + " · " + hDay.sessions + " 个会话 · 总计 " + fmtTok(hDay.total) + " · 花费 " + fmtCost(hDay.cost)
      : "悬停或点击柱子查看当日 Pi 会话统计";

    html += '<div class="pwu-card">' +
      '<div class="pwu-card-hd">' +
        '<div class="pwu-card-title">Pi-Web 近 7 天每日消耗</div>' +
        '<div class="pwu-chart-tip" id="pwu-pi-tip">' + esc(tipTxt) + '</div>' +
      '</div>' +
      svgStackedBars(agg.days, ["cacheRead", "input", "output", "cacheWrite"], ["var(--pwu-c3)", "var(--pwu-c1)", "var(--pwu-c2)", "var(--pwu-c4)"], "pi", state.hoverPiIdx) +
      '<div class="pwu-legend">' +
        '<span><i class="pwu-leg-dot" style="background:var(--pwu-c3)"></i>Cache Read</span>' +
        '<span><i class="pwu-leg-dot" style="background:var(--pwu-c1)"></i>Input</span>' +
        '<span><i class="pwu-leg-dot" style="background:var(--pwu-c2)"></i>Output</span>' +
        '<span><i class="pwu-leg-dot" style="background:var(--pwu-c4)"></i>Cache Write</span>' +
      '</div>' +
    '</div>';

    var modelsHtml = '<div class="pwu-card"><div class="pwu-card-hd"><div class="pwu-card-title">7 日模型分布</div><span class="pwu-badge">Top ' + agg.models.length + '</span></div>';
    if (agg.models.length) {
      var mMax = Math.max(1, agg.models[0].tokens);
      modelsHtml += '<div class="pwu-list">';
      for (var m = 0; m < agg.models.length; m++) {
        var mod = agg.models[m];
        var wPct = Math.max(3, (mod.tokens / mMax) * 100);
        modelsHtml += '<div>' +
          '<div style="display:flex;justify-content:space-between;font-size:10px;margin-bottom:2px">' +
            '<span style="font-family:var(--font-mono);color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:66%">' + esc(mod.model) + '</span>' +
            '<span style="font-family:var(--font-mono);color:var(--text-muted)">' + fmtTok(mod.tokens) + ' · ' + fmtCost(mod.cost) + '</span>' +
          '</div>' +
          '<div class="pwu-bar-track" style="height:4px"><div class="pwu-bar-fill" style="width:' + wPct.toFixed(1) + '%;background:var(--accent)"></div></div>' +
        '</div>';
      }
      modelsHtml += '</div>';
    } else {
      modelsHtml += '<div class="pwu-empty">暂无统计</div>';
    }
    modelsHtml += '</div>';

    var sessHtml = '<div class="pwu-card"><div class="pwu-card-hd"><div class="pwu-card-title">7 日高消耗会话</div><span class="pwu-badge">点击跳转</span></div>';
    if (agg.topSessions.length) {
      sessHtml += '<div class="pwu-list">';
      for (var x = 0; x < agg.topSessions.length; x++) {
        var ts = agg.topSessions[x];
        sessHtml += '<button type="button" class="pwu-sess-row" data-open-session="' + esc(ts.id) + '">' +
          '<span class="pwu-sess-name">' + esc(ts.name) + '</span>' +
          '<span class="pwu-sess-meta">' + fmtTokEn(ts.tokens) + (ts.cost > 0 ? " · " + fmtCost(ts.cost) : "") + '</span>' +
        '</button>';
      }
      sessHtml += '</div>';
    } else {
      sessHtml += '<div class="pwu-empty">暂无会话统计</div>';
    }
    sessHtml += '</div>';

    html += '<div class="pwu-grid-2">' + modelsHtml + sessHtml + '</div>';
    return html;
  }

  function renderMagpieTab() {
    var snap = state.snapshot;
    var mag = snap && snap.magpie;
    var html = renderSnapshotBanner();
    if (!mag) {
      return html + '<div class="pwu-card"><div class="pwu-empty">暂无 Magpie 数据</div></div>';
    }

    var td = mag.today || {};
    html += '<div class="pwu-grid-4">' +
      '<div class="pwu-kpi"><div class="pwu-kpi-k">今日主模型调用</div><div class="pwu-kpi-v">' + fmtNum(td.requests) + '</div><div class="pwu-kpi-s">路由判档 ' + fmtNum(td.routing_requests) + ' 次</div></div>' +
      '<div class="pwu-kpi"><div class="pwu-kpi-k">今日总吞吐</div><div class="pwu-kpi-v">' + fmtTok(td.total_tokens) + '</div><div class="pwu-kpi-s">入 ' + fmtTokEn(td.input_tokens) + ' / 出 ' + fmtTokEn(td.output_tokens) + '</div></div>' +
      '<div class="pwu-kpi"><div class="pwu-kpi-k">缓存命中率</div><div class="pwu-kpi-v" style="color:var(--pwu-ok)">' + (td.cache_hit_rate || 0) + '%</div><div class="pwu-kpi-s">命中 ' + fmtTokEn(td.cache_read_tokens) + '</div></div>' +
      '<div class="pwu-kpi"><div class="pwu-kpi-k">平均延迟</div><div class="pwu-kpi-v">' + fmtNum(td.avg_latency_ms) + '<span style="font-size:10px;font-weight:400">ms</span></div><div class="pwu-kpi-s">' + (mag.alive ? "网关在线" : "网关离线") + '</div></div>' +
    '</div>';

    var days = mag.daily_7d || [];
    var hDay = state.hoverDayIdx != null && days[state.hoverDayIdx] ? days[state.hoverDayIdx] : null;
    var tip = hDay
      ? hDay.date + " · " + fmtNum(hDay.requests) + " 次 · 总计 " + fmtTok(hDay.total) + " (缓存读 " + fmtTokEn(hDay.cache_read) + ")"
      : "悬停或点击柱子查看当日 Magpie 吞吐（已剔除路由判档）";

    html += '<div class="pwu-card">' +
      '<div class="pwu-card-hd">' +
        '<div class="pwu-card-title">Magpie 近 7 天网关吞吐</div>' +
        '<div class="pwu-chart-tip" id="pwu-mag-tip">' + esc(tip) + '</div>' +
      '</div>' +
      svgStackedBars(days, ["cache_read", "input", "output"], ["var(--pwu-c3)", "var(--pwu-c1)", "var(--pwu-c2)"], "magpie", state.hoverDayIdx) +
      '<div class="pwu-legend">' +
        '<span><i class="pwu-leg-dot" style="background:var(--pwu-c3)"></i>Cache Read</span>' +
        '<span><i class="pwu-leg-dot" style="background:var(--pwu-c1)"></i>Input</span>' +
        '<span><i class="pwu-leg-dot" style="background:var(--pwu-c2)"></i>Output</span>' +
      '</div>' +
    '</div>';

    // 今日渠道与模型分布
    var provs = mag.by_provider_today || [];
    var provCard = '<div class="pwu-card"><div class="pwu-card-hd"><div class="pwu-card-title">今日调用分布（按渠道）</div></div>';
    if (provs.length) {
      var pMax = Math.max(1, provs[0].total);
      provCard += '<div class="pwu-list">';
      for (var p = 0; p < Math.min(6, provs.length); p++) {
        var pr = provs[p];
        provCard += '<div>' +
          '<div style="display:flex;justify-content:space-between;font-size:10px;margin-bottom:2px">' +
            '<span style="font-family:var(--font-mono);color:var(--text)">' + esc(pr.provider) + '</span>' +
            '<span style="font-family:var(--font-mono);color:var(--text-muted)">' + pr.requests + '次 · ' + fmtTokEn(pr.total) + ' · ' + pr.cache_hit_rate + '%</span>' +
          '</div>' +
          '<div class="pwu-bar-track" style="height:4px"><div class="pwu-bar-fill" style="width:' + Math.max(3, (pr.total / pMax) * 100).toFixed(1) + '%;background:var(--accent)"></div></div>' +
        '</div>';
      }
      provCard += '</div>';
    } else {
      provCard += '<div class="pwu-empty">今日暂无调用</div>';
    }
    provCard += '</div>';

    // 渠道额度池
    var allQuotas = Array.isArray(mag.quotas) ? mag.quotas : [];
    var activeCount = allQuotas.filter(function (q) { return !q.stale; }).length;
    var alertCount = allQuotas.filter(function (q) { return q.alert && !q.stale; }).length;
    var filtered = allQuotas.filter(function (q) {
      if (prefs.magpieFilter === "alert") return q.alert && !q.stale;
      if (prefs.magpieFilter === "active") return !q.stale;
      return true;
    });

    var quotaSection = '<div class="pwu-card">' +
      '<div class="pwu-card-hd">' +
        '<div class="pwu-card-title">渠道额度池（独立单位 · 不混算）</div>' +
        '<div class="pwu-seg">' +
          '<button type="button" data-magpie-filter="active" class="' + (prefs.magpieFilter === "active" ? "is-on" : "") + '">活跃 (' + activeCount + ')</button>' +
          '<button type="button" data-magpie-filter="alert" class="' + (prefs.magpieFilter === "alert" ? "is-on" : "") + '">预警 (' + alertCount + ')</button>' +
          '<button type="button" data-magpie-filter="all" class="' + (prefs.magpieFilter === "all" ? "is-on" : "") + '">全部 (' + allQuotas.length + ')</button>' +
        '</div>' +
      '</div>';

    if (filtered.length) {
      quotaSection += '<div class="pwu-grid-2">';
      for (var q = 0; q < filtered.length; q++) {
        var item = filtered[q];
        var cls = "pwu-qcard" + (item.alert ? " is-alert" : "") + (item.stale ? " is-stale" : "");
        quotaSection += '<div class="' + cls + '">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0">' +
            '<span style="font-weight:600;font-size:11px;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1 1 auto">' + esc(item.name) + '</span>' +
            (item.alert ? '<span class="pwu-badge pwu-badge-warn" style="flex:0 0 auto">紧缺/临期</span>' : (item.stale ? '<span class="pwu-badge" style="flex:0 0 auto">久未更新</span>' : (item.plan ? '<span class="pwu-badge" style="flex:0 0 auto">' + esc(item.plan) + '</span>' : ''))) +
          '</div>' +
          '<div style="font-family:var(--font-mono);font-size:10px;color:var(--text-dim);display:flex;justify-content:space-between;gap:6px;min-width:0">' +
            '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0">' + esc(item.user || item.provider) + '</span>' +
            (item.balance ? '<span style="color:var(--text);font-weight:600;white-space:nowrap;flex:0 0 auto">' + esc(item.balance) + '</span>' : '') +
          '</div>';

        var wins = item.windows || [];
        for (var w = 0; w < wins.length; w++) {
          var win = wins[w];
          if (win.text) {
            quotaSection += '<div style="font-size:10px;color:var(--text-muted);display:flex;justify-content:space-between;gap:6px;min-width:0"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(win.name) + '</span><span style="font-family:var(--font-mono);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;flex:1 1 auto">' + esc(win.display || "") + '</span></div>';
            continue;
          }
          if (!win.has_pct) {
            quotaSection += '<div style="font-size:10px;color:var(--text-muted);display:flex;justify-content:space-between;gap:6px;min-width:0"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(win.name) + '</span><span style="font-family:var(--font-mono);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;flex:1 1 auto">' + esc(win.display || (win.balance != null ? String(win.balance) + " " + win.unit : "")) + '</span></div>';
            continue;
          }
          var col = toneByPct(win.remain_pct);
          var rightTxt = win.display ? win.display + " (" + Math.round(win.remain_pct) + "%)" : ("剩 " + win.remain_pct.toFixed(0) + "%");
          var showExp = false;
          if (win.runs_out_at && win.runs_out > 0 && win.runs_out_at !== win.resets_at) {
            var expMs = Date.parse(win.runs_out_at);
            if (isFinite(expMs) && expMs > Date.now() && expMs <= Date.now() + 14 * 86400000) {
              showExp = true;
            }
          }
          quotaSection += '<div>' +
            '<div style="display:flex;justify-content:space-between;gap:6px;font-size:10px;margin-bottom:2px;min-width:0">' +
              '<span style="color:var(--text-muted);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(win.name) + '</span>' +
              '<span style="font-family:var(--font-mono);color:' + col + ';min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;flex:1 1 auto">' + esc(rightTxt) + '</span>' +
            '</div>' +
            '<div class="pwu-bar-track" style="height:4px"><div class="pwu-bar-fill" style="width:' + Math.max(0, Math.min(100, win.remain_pct)) + '%;background:' + col + '"></div></div>' +
            (showExp ? '<div style="font-family:var(--font-mono);font-size:9px;color:var(--pwu-warn);margin-top:2px">临期：' + fmtNum(Math.round(win.runs_out)) + ' ' + esc(win.unit) + ' · ' + esc(fmtCountdown(win.runs_out_at, false)) + '后过期</div>' : '') +
          '</div>';
        }
        quotaSection += '</div>';
      }
      quotaSection += '</div>';
    } else {
      quotaSection += '<div class="pwu-empty">当前筛选下没有渠道额度记录</div>';
    }
    quotaSection += '</div>';

    // 最近 8 条调用流水
    var calls = mag.recent_calls || [];
    var callsCard = '<div class="pwu-card"><div class="pwu-card-hd"><div class="pwu-card-title">最近主模型调用流水</div><span class="pwu-badge">最新 ' + calls.length + ' 条</span></div>';
    if (calls.length) {
      callsCard += '<div style="overflow-x:auto"><table class="pwu-table"><thead><tr><th>时间</th><th>渠道</th><th>模型</th><th>入 / 出 / 缓存</th><th>耗时</th><th>状态</th></tr></thead><tbody>';
      for (var c = 0; c < calls.length; c++) {
        var rc = calls[c];
        var okStatus = rc.status >= 200 && rc.status < 300;
        callsCard += '<tr>' +
          '<td>' + esc(rc.time) + '</td>' +
          '<td style="color:var(--text)">' + esc(rc.provider) + '</td>' +
          '<td style="max-width:150px;overflow:hidden;text-overflow:ellipsis">' + esc(rc.model) + '</td>' +
          '<td>' + fmtTokEn(rc.in) + ' / ' + fmtTokEn(rc.out) + ' / ' + fmtTokEn(rc.cache_read) + '</td>' +
          '<td>' + fmtNum(rc.ms) + 'ms</td>' +
          '<td style="color:' + (okStatus ? "var(--pwu-ok)" : "var(--pwu-bad)") + '">' + rc.status + '</td>' +
        '</tr>';
      }
      callsCard += '</tbody></table></div>';
    } else {
      callsCard += '<div class="pwu-empty">暂无最近调用记录</div>';
    }
    callsCard += '</div>';

    html += provCard + quotaSection + callsCard;
    return html;
  }

  function renderPopoverHtml() {
    var snap = state.snapshot;
    var ageStr = snap && snap.generated_at ? fmtAgeSec(snap.generated_at) : (state.loadingSnapshot ? "同步中" : "未就绪");
    var magAvail = !(snap && snap.magpie && snap.magpie.available === false);
    var activeTab = prefs.tab;
    if ((activeTab === "subs" && !magAvail) || (activeTab === "magpie" && !magAvail)) {
      activeTab = "overview";
    }
    var tabs = [{ id: "overview", label: "总览" }];
    if (magAvail) tabs.push({ id: "subs", label: "订阅渠道" });
    tabs.push({ id: "pi", label: "Pi 会话" });
    if (magAvail) tabs.push({ id: "magpie", label: "Magpie 渠道" });
    var tabsHtml = '<div class="pwu-tabs">';
    for (var i = 0; i < tabs.length; i++) {
      var tb = tabs[i];
      tabsHtml += '<button type="button" class="pwu-tab' + (activeTab === tb.id ? " is-active" : "") + '" data-tab="' + tb.id + '">' + tb.label + '</button>';
    }
    tabsHtml += '</div>';

    var settingsHtml = "";
    if (prefs.showSettings) {
      settingsHtml = '<div class="pwu-settings">' +
        '<div class="pwu-set-row">' +
          '<div class="pwu-set-grp">' +
            '<span class="pwu-set-lbl">顶栏位置</span>' +
            '<div class="pwu-seg">' +
              '<button type="button" data-pos="left" class="' + (prefs.pos === "left" ? "is-on" : "") + '">靠左</button>' +
              '<button type="button" data-pos="center" class="' + (prefs.pos === "center" ? "is-on" : "") + '">居中</button>' +
              '<button type="button" data-pos="right" class="' + (prefs.pos === "right" ? "is-on" : "") + '">中右</button>' +
            '</div>' +
          '</div>' +
          '<div class="pwu-set-grp">' +
            '<span class="pwu-set-lbl">胶囊样式</span>' +
            '<div class="pwu-seg">' +
              '<button type="button" data-compact="0" class="' + (!prefs.compact ? "is-on" : "") + '">标准胶囊</button>' +
              '<button type="button" data-compact="1" class="' + (prefs.compact ? "is-on" : "") + '">极简图标</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="pwu-set-row">' +
          '<span class="pwu-set-lbl">胶囊显示项</span>' +
          '<div class="pwu-chk-row">' +
            (magAvail ? '<button type="button" class="pwu-chip-btn ' + (prefs.showSubs ? "is-on" : "") + '" data-toggle="showSubs">订阅渠道</button>' : '') +
            '<button type="button" class="pwu-chip-btn ' + (prefs.showPi ? "is-on" : "") + '" data-toggle="showPi">Pi 会话</button>' +
            (magAvail ? '<button type="button" class="pwu-chip-btn ' + (prefs.showMagpie ? "is-on" : "") + '" data-toggle="showMagpie">Magpie 今日</button>' : '') +
            '<button type="button" class="pwu-chip-btn ' + (prefs.hideNativeStats ? "is-on" : "") + '" data-toggle="hideNativeStats">隐藏原右上角统计</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }

    var bodyHtml = "";
    if (activeTab === "subs") bodyHtml = renderSubsTab();
    else if (activeTab === "pi") bodyHtml = renderPiTab();
    else if (activeTab === "magpie") bodyHtml = renderMagpieTab();
    else bodyHtml = renderOverviewTab();

    return '<div class="pwu-head">' +
        '<div class="pwu-title-wrap">' +
          svgGaugeIcon() +
          '<span class="pwu-title">用量总览</span>' +
          '<span class="pwu-age">' + esc(ageStr) + '</span>' +
        '</div>' +
        tabsHtml +
        '<div class="pwu-actions">' +
          '<button type="button" class="pwu-icon-btn" data-action="refresh" title="立即刷新数据" aria-label="刷新">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>' +
          '</button>' +
          '<button type="button" class="pwu-icon-btn ' + (prefs.showSettings ? "is-active" : "") + '" data-action="settings" title="位置与显示开关" aria-label="开关与位置">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.4 1.15H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>' +
          '</button>' +
          '<button type="button" class="pwu-icon-btn" data-action="close" title="关闭 (Esc)" aria-label="关闭">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
          '</button>' +
        '</div>' +
      '</div>' +
      settingsHtml +
      '<div class="pwu-body">' + bodyHtml + '</div>';
  }

  // ── 挂载与定位 ─────────────────────────────────────────────
  function applyRootFlags() {
    var has = document.documentElement.classList.contains("pwusage-hide-native");
    if (prefs.hideNativeStats && !has) document.documentElement.classList.add("pwusage-hide-native");
    else if (!prefs.hideNativeStats && has) document.documentElement.classList.remove("pwusage-hide-native");
  }

  function ensurePopover() {
    var pop = document.getElementById("pwusage-popover");
    if (pop) return pop;
    pop = document.createElement("div");
    pop.id = "pwusage-popover";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "用量总览");

    pop.addEventListener("click", function (ev) {
      var target = ev.target;
      if (!target || !target.closest) return;

      var tabBtn = target.closest("[data-tab]");
      if (tabBtn) {
        prefs.tab = tabBtn.getAttribute("data-tab") || "overview";
        savePrefs();
        if (prefs.tab === "pi") fetchPiStats(false);
        renderAll();
        return;
      }

      var jumpBtn = target.closest("[data-jump-tab]");
      if (jumpBtn) {
        prefs.tab = jumpBtn.getAttribute("data-jump-tab") || "overview";
        var mf = jumpBtn.getAttribute("data-magpie-filter");
        if (mf) prefs.magpieFilter = mf;
        savePrefs();
        renderAll();
        return;
      }

      var actBtn = target.closest("[data-action]");
      if (actBtn) {
        var act = actBtn.getAttribute("data-action");
        if (act === "close") setOpen(false);
        else if (act === "settings") { prefs.showSettings = !prefs.showSettings; savePrefs(); renderAll(); }
        else if (act === "refresh") refreshAll(true);
        return;
      }

      var posBtn = target.closest("[data-pos]");
      if (posBtn) {
        prefs.pos = posBtn.getAttribute("data-pos") || "right";
        savePrefs();
        renderAll();
        positionPopover();
        return;
      }

      var cmpBtn = target.closest("[data-compact]");
      if (cmpBtn) {
        prefs.compact = cmpBtn.getAttribute("data-compact") === "1";
        savePrefs();
        renderAll();
        positionPopover();
        return;
      }

      var togBtn = target.closest("[data-toggle]");
      if (togBtn) {
        var key = togBtn.getAttribute("data-toggle");
        if (key in prefs) {
          prefs[key] = !prefs[key];
          savePrefs();
          applyRootFlags();
          renderAll();
          positionPopover();
        }
        return;
      }

      var sfBtn = target.closest("[data-subs-filter]");
      if (sfBtn) {
        prefs.subsFilter = sfBtn.getAttribute("data-subs-filter") || "paid";
        savePrefs();
        renderAll();
        return;
      }

      var mfBtn = target.closest("[data-magpie-filter]");
      if (mfBtn) {
        prefs.magpieFilter = mfBtn.getAttribute("data-magpie-filter") || "active";
        savePrefs();
        renderAll();
        return;
      }

      var barEl = target.closest("[data-chart][data-idx]");
      if (barEl) {
        var cKind = barEl.getAttribute("data-chart");
        var idx = Number(barEl.getAttribute("data-idx"));
        if (cKind === "magpie") state.hoverDayIdx = idx;
        else if (cKind === "pi") state.hoverPiIdx = idx;
        renderAll();
        return;
      }

      var sessBtn = target.closest("[data-open-session]");
      if (sessBtn) {
        var sid = sessBtn.getAttribute("data-open-session");
        if (sid) {
          setOpen(false);
          try {
            var u = new URL(location.href);
            u.searchParams.set("session", sid);
            location.href = u.toString();
          } catch (e) {}
        }
      }
    });

    pop.addEventListener("mousemove", function (ev) {
      var barEl = ev.target && ev.target.closest ? ev.target.closest("[data-chart][data-idx]") : null;
      if (!barEl) return;
      var cKind = barEl.getAttribute("data-chart");
      var idx = Number(barEl.getAttribute("data-idx"));
      if (cKind === "magpie" && state.hoverDayIdx !== idx) {
        state.hoverDayIdx = idx;
        var days = (state.snapshot && state.snapshot.magpie && state.snapshot.magpie.daily_7d) || [];
        var tip = document.getElementById("pwu-mag-tip");
        if (tip && days[idx]) {
          var d = days[idx];
          tip.textContent = d.date + " · " + fmtNum(d.requests) + " 次 · 总计 " + fmtTok(d.total) + " (缓存读 " + fmtTokEn(d.cache_read) + ")";
        }
      } else if (cKind === "pi" && state.hoverPiIdx !== idx) {
        state.hoverPiIdx = idx;
        var agg = computePiAggregate();
        var ptip = document.getElementById("pwu-pi-tip");
        if (ptip && agg.days[idx]) {
          var pd = agg.days[idx];
          ptip.textContent = pd.date + " · " + pd.sessions + " 个会话 · 总计 " + fmtTok(pd.total) + " · 花费 " + fmtCost(pd.cost);
        }
      }
    });

    document.body.appendChild(pop);
    return pop;
  }

  function positionPopover() {
    if (!state.open) return;
    var pop = document.getElementById("pwusage-popover");
    var pill = document.getElementById("pwusage-pill");
    if (!pop || !pill) return;

    var vw = window.innerWidth;
    var rect = pill.getBoundingClientRect();
    var top = Math.max(8, Math.round(rect.bottom + 6));
    pop.style.top = top + "px";

    if (vw <= 640) {
      pop.style.left = "8px";
      pop.style.right = "8px";
      pop.style.width = "auto";
      var mh = Math.max(200, window.innerHeight - top - 8);
      pop.style.maxHeight = mh + "px";
      return;
    }

    pop.style.maxHeight = "";

    var pw = Math.min(680, vw - 16);
    pop.style.width = pw + "px";
    pop.style.right = "auto";
    var left;
    if (prefs.pos === "left") left = rect.left;
    else if (prefs.pos === "center") left = rect.left + rect.width / 2 - pw / 2;
    else left = rect.right - pw;
    left = Math.max(8, Math.min(vw - pw - 8, Math.round(left)));
    pop.style.left = left + "px";
  }

  function setOpen(next) {
    state.open = !!next;
    var pill = document.getElementById("pwusage-pill");
    var pop = ensurePopover();
    if (pill) {
      pill.classList.toggle("is-open", state.open);
      pill.setAttribute("aria-expanded", state.open ? "true" : "false");
    }
    pop.classList.toggle("is-open", state.open);
    if (state.open) {
      refreshAll(false);
      renderAll();
      positionPopover();
    }
  }

  function findHeaderMount() {
    var fileBtns = document.querySelectorAll('button[aria-controls="file-panel"]');
    var desktopBar = null;
    var desktopFileBtn = null;
    var mobileBar = null;
    var mobileFileBtn = null;

    for (var i = 0; i < fileBtns.length; i++) {
      var fb = fileBtns[i];
      if (fb.closest("#file-panel") || fb.classList.contains("file-panel-expand-button")) continue;
      var r = fb.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      var mob = fb.closest('[data-mobile-toolbar="true"]');
      if (mob) {
        if (!mobileBar) {
          mobileBar = mob;
          mobileFileBtn = fb;
        }
      } else if (fb.parentElement && !desktopBar) {
        desktopBar = fb.parentElement;
        desktopFileBtn = fb;
      }
    }

    if (desktopBar && desktopFileBtn) {
      var anchor = desktopFileBtn;
      var kids = desktopBar.children;
      for (var k = 0; k < kids.length; k++) {
        var ch = kids[k];
        if (ch.id === "pwusage-slot") continue;
        var al = ch.getAttribute("aria-label") || "";
        var ttl = ch.getAttribute("title") || "";
        if (al === "Debug" || al === "调试" || ttl === "Debug" || ttl === "调试" ||
            (ch.tagName === "BUTTON" && ch.style && ch.style.marginLeft === "auto")) {
          anchor = ch;
          break;
        }
      }
      return { bar: desktopBar, anchor: anchor, mobile: false };
    }

    if (mobileBar && mobileFileBtn) {
      return { bar: mobileBar, anchor: mobileFileBtn, mobile: true };
    }
    return null;
  }

  function ensureSlot() {
    var target = findHeaderMount();
    if (!target) return null;
    var slot = document.getElementById("pwusage-slot");
    if (!slot) {
      slot = document.createElement("div");
      slot.id = "pwusage-slot";
      var pill = document.createElement("button");
      pill.id = "pwusage-pill";
      pill.type = "button";
      pill.setAttribute("aria-haspopup", "dialog");
      pill.setAttribute("aria-expanded", state.open ? "true" : "false");
      pill.title = "点击查看付费订阅余量 / Pi 会话 / Magpie 全量用量";
      pill.addEventListener("click", function (ev) {
        ev.stopPropagation();
        setOpen(!state.open);
      });
      slot.appendChild(pill);
    }

    var nextCls = target.mobile ? "pwu-mobile" : ("pwu-pos-" + prefs.pos);
    if (slot.className !== nextCls) slot.className = nextCls;
    if (slot.parentElement !== target.bar || slot.nextElementSibling !== target.anchor) {
      target.bar.insertBefore(slot, target.anchor);
    }
    return slot;
  }

  function renderAll(forcePop) {
    injectStyles();
    applyRootFlags();
    var nativeBtn = findNativeStatsButton();
    var liveTitle = nativeBtn ? (nativeBtn.getAttribute("title") || "") : "";
    var liveChanged = liveTitle !== state.lastLiveTitle;
    state.lastLiveTitle = liveTitle;
    state.liveCurrent = readLiveNativeStats();

    var slot = ensureSlot();
    if (slot) {
      var pill = document.getElementById("pwusage-pill");
      if (pill) {
        var isMob = slot.classList.contains("pwu-mobile");
        var nextPill = renderPillHtml(isMob);
        if (nextPill !== state.lastPillHtml) {
          pill.innerHTML = nextPill;
          state.lastPillHtml = nextPill;
        }
        pill.classList.toggle("is-open", state.open);
      }
    }

    if (state.open && (forcePop !== false || liveChanged)) {
      var pop = ensurePopover();
      var nextPop = renderPopoverHtml();
      if (nextPop !== state.lastPopHtml) {
        var body = pop.querySelector(".pwu-body");
        var scrollTop = body ? body.scrollTop : 0;
        pop.innerHTML = nextPop;
        state.lastPopHtml = nextPop;
        var newBody = pop.querySelector(".pwu-body");
        if (newBody && scrollTop) newBody.scrollTop = scrollTop;
      }
      positionPopover();
    }
  }

  // ── 事件绑定与路由/DOM 监听 ─────────────────────────────────
  var mountQueued = false;
  function scheduleSync(forcePop) {
    if (mountQueued) return;
    mountQueued = true;
    requestAnimationFrame(function () {
      mountQueued = false;
      var newSid = getSidFromUrl();
      if (newSid !== state.currentSid) {
        state.currentSid = newSid;
        if (newSid) fetchCurrentSessionOnly(newSid);
      }
      renderAll(!!forcePop);
    });
  }

  function hookHistory() {
    var origPush = history.pushState;
    var origReplace = history.replaceState;
    history.pushState = function () {
      var ret = origPush.apply(this, arguments);
      scheduleSync();
      return ret;
    };
    history.replaceState = function () {
      var ret = origReplace.apply(this, arguments);
      scheduleSync();
      return ret;
    };
    window.addEventListener("popstate", scheduleSync);
  }

  function start() {
    injectStyles();
    applyRootFlags();
    state.currentSid = getSidFromUrl();
    hookHistory();

    document.addEventListener("pointerdown", function (ev) {
      if (!state.open) return;
      var pop = document.getElementById("pwusage-popover");
      var pill = document.getElementById("pwusage-pill");
      if (pop && pop.contains(ev.target)) return;
      if (pill && pill.contains(ev.target)) return;
      setOpen(false);
    });

    // 捕获阶段拦截：面板打开时 Esc 只关面板，不能冒泡给 pi-web（否则会触发 abort 中止正在输出的会话）
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && state.open) {
        setOpen(false);
        ev.stopImmediatePropagation();
        ev.preventDefault();
      }
    }, true);

    window.addEventListener("resize", function () {
      scheduleSync();
      if (state.open) positionPopover();
    });

    var obs = new MutationObserver(function (mutations) {
      var needSync = false;
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        var t = m.target;
        if (t && t.closest && (t.closest("#pwusage-slot") || t.closest("#pwusage-popover"))) {
          continue;
        }
        if (m.type === "attributes") {
          if (t === document.documentElement || (t && t.getAttribute && t.getAttribute("data-pwusage-native-stats") === "1")) {
            needSync = true;
            break;
          }
          continue;
        }
        var slot = document.getElementById("pwusage-slot");
        if (!slot || !slot.isConnected || !findNativeStatsButton()) {
          needSync = true;
          break;
        }
      }
      if (needSync) scheduleSync(false);
    });
    obs.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["title", "data-theme", "class"]
    });

    scheduleSync();
    fetchSnapshot();
    scheduleInitialPiStats();
    setInterval(function () {
      fetchSnapshot();
      if (state.open) fetchPiStats(true);
    }, POLL_MS);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
