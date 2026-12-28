import { existsSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFile, type PiWebPaths } from "./pi-web-locator";

const HTML_START = "/* @pi-web-usage-html-start */";
const HTML_END = "/* @pi-web-usage-html-end */";

const SW_USAGE_START = "/* @usage-code-start */";
const SW_USAGE_END = "/* @usage-code-end */";
const SW_INJECT_START = "/* @usage-inject-start */";
const SW_INJECT_END = "/* @usage-inject-end */";

const VANILLA_SW_START = "/* @pi-web-usage-sw-start */";
const VANILLA_SW_END = "/* @pi-web-usage-sw-end */";
const VANILLA_NAV_START = "/* @pi-web-usage-nav-start */";
const VANILLA_NAV_END = "/* @pi-web-usage-nav-end */";

export interface InjectResult {
  swMode: "cn-patches" | "vanilla" | "unchanged" | "failed";
  swUpdated: boolean;
  htmlUpdated: number;
  htmlTotal: number;
  error?: string;
}

export interface EjectResult {
  swRemoved: boolean;
  htmlCleaned: number;
  dataRemoved: boolean;
}

export interface InjectStatus {
  swInjected: boolean;
  swMode: "cn-patches" | "vanilla" | "none";
  appHtmlInjected: boolean;
  routeCacheHtmlCount: number;
  routeCacheInjectedCount: number;
  dataJsonExists: boolean;
  dataJsonMtimeMs: number | null;
}

function listRouteCacheHtmlFiles(routeCacheDir: string): string[] {
  const out: string[] = [];
  if (!existsSync(routeCacheDir)) return out;
  const walk = (dir: string, depth: number) => {
    if (depth > 5) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && ent.name === "index.html") {
        // Target APP_PAGE index.html cache files
        if (full.includes("APP_PAGE")) out.push(full);
      }
    }
  };
  walk(routeCacheDir, 0);
  return out;
}

function stripUsageFromHtml(html: string): string {
  let out = html;
  // 1. Strip explicitly marked HTML script tag
  const markedRe = new RegExp(
    `<script>\\s*${escapeRegExp(HTML_START)}[\\s\\S]*?${escapeRegExp(HTML_END)}\\s*</script>`,
    "g",
  );
  out = out.replace(markedRe, "");

  // 2. Also strip any legacy unmarked script containing __piWebUsage (without matching other scripts)
  while (true) {
    const markerIdx = out.indexOf("__piWebUsage");
    if (markerIdx === -1) break;
    const openIdx = out.lastIndexOf("<script>", markerIdx);
    const closeIdx = out.indexOf("</script>", markerIdx);
    if (openIdx === -1 || closeIdx === -1) break;
    // Sanity check: make sure there isn't a closing </script> between openIdx and markerIdx
    const between = out.slice(openIdx, markerIdx);
    if (between.includes("</script>")) break;
    out = out.slice(0, openIdx) + out.slice(closeIdx + 9);
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function makeHtmlScriptTag(frontendCode: string): string {
  const safe = frontendCode.replace(/<\/script/gi, "<\\/script");
  return `<script>${HTML_START}${safe}${HTML_END}</script>`;
}

function injectIntoHtmlFile(filePath: string, frontendCode: string): boolean {
  if (!existsSync(filePath)) return false;
  const orig = readFileSync(filePath, "utf8");
  const tag = makeHtmlScriptTag(frontendCode);
  const cleaned = stripUsageFromHtml(orig);
  let next: string;
  // Keep cn-patches contiguous <script>ZH</script><script>LIVE</script></head> intact
  // so ~/.pi/agent/.cn-patches/apply.py --check sees no drift.
  const zhIdx = cleaned.indexOf("__piWebZh");
  const zhOpen = zhIdx !== -1 ? cleaned.lastIndexOf("<script>", zhIdx) : -1;
  if (zhOpen !== -1 && !cleaned.slice(zhOpen, zhIdx).includes("</script>")) {
    next = `${cleaned.slice(0, zhOpen)}${tag}${cleaned.slice(zhOpen)}`;
  } else {
    next = cleaned.includes("</head>")
      ? cleaned.replace("</head>", `${tag}</head>`)
      : `${tag}${cleaned}`;
  }
  if (next === orig) return false;
  atomicWriteFile(filePath, next, 0o644);
  return true;
}

function ejectFromHtmlFile(filePath: string): boolean {
  if (!existsSync(filePath)) return false;
  const orig = readFileSync(filePath, "utf8");
  const next = stripUsageFromHtml(orig);
  if (next === orig) return false;
  atomicWriteFile(filePath, next, 0o644);
  return true;
}

/** Find balanced `event.respondWith(<expr>)` inside the `request.mode === "navigate"` block. */
function findNavigateRespondWith(src: string): {
  stmtStart: number;
  stmtEnd: number;
  expr: string;
} | null {
  const navMatch = /if\s*\(\s*request\.mode\s*===\s*["']navigate["']\s*\)\s*\{/.exec(src);
  if (!navMatch) return null;
  const blockOpen = navMatch.index + navMatch[0].length;
  const windowSlice = src.slice(blockOpen, blockOpen + 800);
  const rwRel = windowSlice.indexOf("event.respondWith(");
  if (rwRel === -1) return null;

  const stmtStart = blockOpen + rwRel;
  const openParen = stmtStart + "event.respondWith".length;
  let depth = 0;
  let inStr: string | null = null;
  let escaped = false;
  let closeParen = -1;

  for (let i = openParen; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = ch;
      continue;
    }
    if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) {
        closeParen = i;
        break;
      }
    }
  }
  if (closeParen === -1) return null;
  let stmtEnd = closeParen + 1;
  if (src[stmtEnd] === ";") stmtEnd++;
  // 多行 respondWith(...) 的尾随逗号要剥掉，否则包进箭头函数体变成 (expr,) 语法错误
  const expr = src.slice(openParen + 1, closeParen).trim().replace(/,\s*$/, "");
  return { stmtStart, stmtEnd, expr };
}

function buildVanillaSwTail(frontendCode: string): string {
  const encoded = JSON.stringify(frontendCode);
  return [
    "",
    VANILLA_SW_START,
    `const __PWU_CODE = ${encoded};`,
    `async function __pwuWrapNav(request, origRespFn) {`,
    `  let response;`,
    `  try {`,
    `    const ctrl = new AbortController();`,
    `    const t = setTimeout(() => ctrl.abort(), 8000);`,
    `    try {`,
    `      response = await fetch(new Request(request, { cache: "reload" }), { signal: ctrl.signal });`,
    `    } finally {`,
    `      clearTimeout(t);`,
    `    }`,
    `  } catch {`,
    `    return await origRespFn();`,
    `  }`,
    `  if (!response || !response.ok) return await origRespFn();`,
    `  const ctype = response.headers.get("content-type") || "";`,
    `  if (!ctype.includes("text/html")) return response;`,
    `  let body;`,
    `  try {`,
    `    body = await response.clone().text();`,
    `  } catch {`,
    `    return response;`,
    `  }`,
    `  if (body.indexOf(__PWU_CODE) !== -1) return response;`,
    `  if (body.indexOf("__piWebUsage") !== -1) {`,
    `    const m = body.indexOf("__piWebUsage");`,
    `    const s = body.lastIndexOf("<script>", m);`,
    `    const e = body.indexOf("</script>", m);`,
    `    if (s !== -1 && e !== -1) body = body.slice(0, s) + body.slice(e + 9);`,
    `  }`,
    `  const tag = "<script>" + __PWU_CODE + "</script>";`,
    `  const headers = new Headers(response.headers);`,
    `  headers.delete("content-length");`,
    `  headers.delete("content-encoding");`,
    `  const injected = body.includes("</head>") ? body.replace("</head>", tag + "</head>") : tag + body;`,
    `  return new Response(injected, { status: response.status, statusText: response.statusText, headers });`,
    `}`,
    VANILLA_SW_END,
    "",
  ].join("\n");
}

function stripVanillaFromSw(swSrc: string): string {
  let out = swSrc;
  const navRe = new RegExp(
    `${escapeRegExp(VANILLA_NAV_START)}event\\.respondWith\\(__pwuWrapNav\\(request, \\(\\) => \\(([\\s\\S]*?)\\)\\)\\);${escapeRegExp(VANILLA_NAV_END)}`,
  );
  out = out.replace(navRe, (_, expr) => `event.respondWith(${expr});`);
  const tailRe = new RegExp(
    `(?:\\r?\\n)*${escapeRegExp(VANILLA_SW_START)}[\\s\\S]*?${escapeRegExp(VANILLA_SW_END)}(?:\\r?\\n)*`,
    "g",
  );
  out = out.replace(tailRe, "\n");
  return out;
}

function injectIntoCnPatchesSw(swSrc: string, frontendCode: string): { next: string; ok: boolean } {
  let out = stripVanillaFromSw(swSrc);
  const encoded = JSON.stringify(frontendCode);
  const declReplacement = `${SW_USAGE_START}${encoded}${SW_USAGE_END}`;

  // 1. Update or insert USAGE_CODE declaration
  const usageDeclRe = new RegExp(
    `${escapeRegExp(SW_USAGE_START)}[\\s\\S]*?${escapeRegExp(SW_USAGE_END)}`,
  );
  if (usageDeclRe.test(out)) {
    out = out.replace(usageDeclRe, () => declReplacement);
  } else {
    const fnIdx = out.indexOf("async function injectZhIntoHtml");
    if (fnIdx === -1) return { next: swSrc, ok: false };
    out =
      out.slice(0, fnIdx) +
      `const USAGE_CODE = ${declReplacement};\n\n` +
      out.slice(fnIdx);
  }

  // 2. Ensure injectZhIntoHtml appends/hot-swaps USAGE_CODE
  if (!out.includes("body.indexOf(USAGE_CODE)") && !out.includes(SW_INJECT_START)) {
    const tagCheckIdx = out.indexOf("if (!tag) return response;");
    if (tagCheckIdx === -1) return { next: swSrc, ok: false };
    const snippet = [
      SW_INJECT_START,
      `  if (body.indexOf(USAGE_CODE) === -1) {`,
      `    if (body.indexOf("__piWebUsage") !== -1) {`,
      `      const m = body.indexOf("__piWebUsage");`,
      `      const s = body.lastIndexOf("<script>", m);`,
      `      const e = body.indexOf("</script>", m);`,
      `      if (s !== -1 && e !== -1) body = body.slice(0, s) + body.slice(e + 9);`,
      `    }`,
      `    tag += "<script>" + USAGE_CODE + "</script>";`,
      `  }`,
      SW_INJECT_END,
      `  `,
    ].join("\n");
    out = out.slice(0, tagCheckIdx) + snippet + out.slice(tagCheckIdx);
  }

  return { next: out, ok: true };
}

function ejectFromCnPatchesSw(swSrc: string): string {
  let out = swSrc;
  // Remove USAGE_CODE declaration line cleanly (leaving ZH_CODE and LIVE_CODE intact)
  const declLineRe = new RegExp(
    `^[ \\t]*(?:\\/\\/.*\\r?\\n[ \\t]*)?const USAGE_CODE\\s*=\\s*${escapeRegExp(SW_USAGE_START)}[\\s\\S]*?${escapeRegExp(SW_USAGE_END)};[ \\t]*(?:\\r?\\n){0,2}`,
    "m",
  );
  out = out.replace(declLineRe, "");

  // Remove marked inject block if present
  const markedInjectRe = new RegExp(
    `[ \\t]*${escapeRegExp(SW_INJECT_START)}[\\s\\S]*?${escapeRegExp(SW_INJECT_END)}[ \\t]*\\r?\\n?`,
    "g",
  );
  out = out.replace(markedInjectRe, "");

  // Also remove unmarked cn-patches legacy inject block if present
  const legacyBlock = [
    `  if (body.indexOf(USAGE_CODE) === -1) {`,
    `    if (body.indexOf("__piWebUsage") !== -1) {`,
    `      const m = body.indexOf("__piWebUsage");`,
    `      const s = body.lastIndexOf("<script>", m);`,
    `      const e = body.indexOf("</script>", m);`,
    `      if (s !== -1 && e !== -1) body = body.slice(0, s) + body.slice(e + 9);`,
    `    }`,
    `    tag += "<script>" + USAGE_CODE + "</script>";`,
    `  }\n`,
  ].join("\n");
  out = out.replace(legacyBlock, "");
  // Fallback if whitespace differs slightly
  out = out.replace(
    /[ \t]*if\s*\(body\.indexOf\(USAGE_CODE\)\s*===\s*-1\)\s*\{[\s\S]*?tag \+= "<script>" \+ USAGE_CODE \+ "<\/script>";\s*\}\r?\n?/m,
    "",
  );
  return out;
}

function injectIntoVanillaSw(swSrc: string, frontendCode: string): { next: string; ok: boolean } {
  let out = swSrc;
  const tailRe = new RegExp(
    `${escapeRegExp(VANILLA_SW_START)}[\\s\\S]*?${escapeRegExp(VANILLA_SW_END)}`,
  );
  const newTail = buildVanillaSwTail(frontendCode);

  if (!out.includes(VANILLA_NAV_START)) {
    const rw = findNavigateRespondWith(out);
    if (!rw) return { next: swSrc, ok: false };
    const wrapped = `${VANILLA_NAV_START}event.respondWith(__pwuWrapNav(request, () => (${rw.expr})));${VANILLA_NAV_END}`;
    out = out.slice(0, rw.stmtStart) + wrapped + out.slice(rw.stmtEnd);
  }

  if (tailRe.test(out)) {
    const fullTailRe = new RegExp(
      `(?:\\r?\\n)*${escapeRegExp(VANILLA_SW_START)}[\\s\\S]*?${escapeRegExp(VANILLA_SW_END)}(?:\\r?\\n)*`,
    );
    out = out.replace(fullTailRe, () => newTail);
  } else {
    out = out.replace(/\s*$/, "") + newTail;
  }

  return { next: out, ok: true };
}

/** Idempotently inject `frontendCode` into `sw.js` and cached Next.js HTML files. */
export function injectUsage(paths: PiWebPaths, frontendCode: string): InjectResult {
  let swMode: InjectResult["swMode"] = "unchanged";
  let swUpdated = false;
  let htmlUpdated = 0;

  try {
    const swOrig = readFileSync(paths.swPath, "utf8");
    let swNext = swOrig;
    if (swOrig.includes("injectZhIntoHtml")) {
      const res = injectIntoCnPatchesSw(swOrig, frontendCode);
      if (!res.ok) {
        return { swMode: "failed", swUpdated: false, htmlUpdated: 0, htmlTotal: 0, error: "injectZhIntoHtml anchor mismatch" };
      }
      swMode = "cn-patches";
      swNext = res.next;
    } else {
      const res = injectIntoVanillaSw(swOrig, frontendCode);
      if (!res.ok) {
        return { swMode: "failed", swUpdated: false, htmlUpdated: 0, htmlTotal: 0, error: "navigate handler anchor not found in sw.js" };
      }
      swMode = "vanilla";
      swNext = res.next;
    }

    if (swNext !== swOrig) {
      atomicWriteFile(paths.swPath, swNext, 0o644);
      swUpdated = true;
    }
  } catch (err) {
    return {
      swMode: "failed",
      swUpdated: false,
      htmlUpdated: 0,
      htmlTotal: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const htmlTargets = [paths.appHtmlPath, ...listRouteCacheHtmlFiles(paths.routeCacheDir)].filter(
    (p, idx, arr) => existsSync(p) && arr.indexOf(p) === idx,
  );
  for (const hp of htmlTargets) {
    try {
      if (injectIntoHtmlFile(hp, frontendCode)) htmlUpdated++;
    } catch {
      // Ignore individual unreadable HTML cache file
    }
  }

  return {
    swMode,
    swUpdated,
    htmlUpdated,
    htmlTotal: htmlTargets.length,
  };
}

/** Cleanly remove usage panel injections while preserving other patches (zh/d-live). */
export function ejectUsage(paths: PiWebPaths, removeDataJson = true): EjectResult {
  let swRemoved = false;
  let htmlCleaned = 0;
  let dataRemoved = false;

  if (existsSync(paths.swPath)) {
    const swOrig = readFileSync(paths.swPath, "utf8");
    let swNext = stripVanillaFromSw(swOrig);
    swNext = ejectFromCnPatchesSw(swNext);
    if (swNext !== swOrig) {
      atomicWriteFile(paths.swPath, swNext, 0o644);
      swRemoved = true;
    }
  }

  const htmlTargets = [paths.appHtmlPath, ...listRouteCacheHtmlFiles(paths.routeCacheDir)].filter(
    (p, idx, arr) => existsSync(p) && arr.indexOf(p) === idx,
  );
  for (const hp of htmlTargets) {
    try {
      if (ejectFromHtmlFile(hp)) htmlCleaned++;
    } catch {
      // Ignore individual file error
    }
  }

  if (removeDataJson && existsSync(paths.dataJsonPath)) {
    try {
      unlinkSync(paths.dataJsonPath);
      dataRemoved = true;
    } catch {
      // Ignore unlink error
    }
  }

  return { swRemoved, htmlCleaned, dataRemoved };
}

/** Inspect current injection status on disk. */
export function inspectInjectStatus(paths: PiWebPaths): InjectStatus {
  const swSrc = existsSync(paths.swPath) ? readFileSync(paths.swPath, "utf8") : "";
  const isVanilla = swSrc.includes(VANILLA_SW_START) && swSrc.includes(VANILLA_NAV_START);
  const isCn = swSrc.includes("USAGE_CODE") && swSrc.includes("body.indexOf(USAGE_CODE)");
  const swMode: InjectStatus["swMode"] = isCn ? "cn-patches" : isVanilla ? "vanilla" : "none";

  const appHtmlInjected = existsSync(paths.appHtmlPath)
    ? readFileSync(paths.appHtmlPath, "utf8").includes("__piWebUsage")
    : false;

  const rcFiles = listRouteCacheHtmlFiles(paths.routeCacheDir);
  let rcInjected = 0;
  for (const f of rcFiles) {
    try {
      if (readFileSync(f, "utf8").includes("__piWebUsage")) rcInjected++;
    } catch {
      // Ignore
    }
  }

  let dataJsonMtimeMs: number | null = null;
  const dataJsonExists = existsSync(paths.dataJsonPath);
  if (dataJsonExists) {
    try {
      dataJsonMtimeMs = statSync(paths.dataJsonPath).mtimeMs;
    } catch {
      // Ignore
    }
  }

  return {
    swInjected: swMode !== "none",
    swMode,
    appHtmlInjected,
    routeCacheHtmlCount: rcFiles.length,
    routeCacheInjectedCount: rcInjected,
    dataJsonExists,
    dataJsonMtimeMs,
  };
}
