import { execFile } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { open as openAsync, readFile as readFileAsync } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { atomicWriteFile, type PiWebPaths } from "./pi-web-locator";

const execFileAsync = promisify(execFile);

const AGY_CACHE_TTL_SEC = 180;
const AGY_TIMEOUT_MS = 25000;
const CHUNK_SIZE = 262144; // 256 KB
const STALE_HOURS = 14 * 24;
const ALERT_EXPIRY_DAYS = 7;
const FRESH_SKIP_SEC = 45;
const LOCK_STALE_MS = 60000;

const EMAIL_RE = /([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

export const AGY_DESC_ZH =
  "同一组内的模型共用一份周限额和一份 5 小时限额。额度按 token 成本等比扣减，所以任务越短、模型越省，额度就撑得越久。5 小时限额用来削峰，把全平台容量更均匀地分给所有用户；周限额则直接对应你个人的订阅档位。";

function maskEmails(text: unknown): string {
  if (typeof text !== "string" || !text.includes("@")) {
    return typeof text === "string" ? text : "";
  }
  return text.replace(EMAIL_RE, (_m, local: string, domain: string) => {
    if (local.length <= 1) return `***@${domain}`;
    const prefix = local.length > 3 ? local.slice(0, 3) : local.slice(0, 1);
    return `${prefix}***@${domain}`;
  });
}

function parseIsoSec(raw: unknown): number | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let s = raw.trim();
  // Normalize >3 fractional second digits cleanly so Date.parse handles nanosecond timestamps
  s = s.replace(/\.(\d{3})\d+/, ".$1");
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms / 1000 : null;
}

function localDayKey(sec: number): string {
  const d = new Date(sec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatHms(sec: number): string {
  const d = new Date(sec * 1000);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function localIsoNow(nowSec: number): string {
  const d = new Date(nowSec * 1000);
  const offMin = -d.getTimezoneOffset();
  const sign = offMin >= 0 ? "+" : "-";
  const absMin = Math.abs(offMin);
  const oh = String(Math.floor(absMin / 60)).padStart(2, "0");
  const om = String(absMin % 60).padStart(2, "0");
  return `${localDayKey(nowSec)}T${formatHms(nowSec)}${sign}${oh}:${om}`;
}

function recent7DayKeys(nowSec: number): string[] {
  const base = new Date(nowSec * 1000);
  base.setHours(0, 0, 0, 0);
  const keys: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(base.getTime() - i * 86400000);
    keys.push(localDayKey(d.getTime() / 1000));
  }
  const cutoffSec = (base.getTime() - 6 * 86400000) / 1000;
  return Object.assign(keys, { cutoffSec }) as string[];
}

function findAgyBinary(): string | null {
  if (process.env.AGY_BIN !== undefined) {
    return process.env.AGY_BIN && existsSync(process.env.AGY_BIN) ? process.env.AGY_BIN : null;
  }
  const home = homedir();
  const direct = [
    join(home, ".local", "bin", "agy"),
    "/usr/local/bin/agy",
    "/usr/bin/agy",
  ];
  for (const p of direct) {
    if (p && existsSync(p)) return p;
  }
  const pathEnv = process.env.PATH || "";
  for (const dir of pathEnv.split(":")) {
    if (!dir) continue;
    const cand = join(dir, "agy");
    if (existsSync(cand)) return cand;
  }
  return null;
}

function parseAgyPayload(raw: any, nowSec: number) {
  const cmdData = raw?.command?.data || raw?.commandData || {};
  const rawGroups = Array.isArray(cmdData.groups)
    ? cmdData.groups
    : (Array.isArray(cmdData.quotaGroups) ? cmdData.quotaGroups : []);

  const groups: any[] = [];
  let g5h: number | null = null;
  let gWk: number | null = null;
  let c5h: number | null = null;
  let cWk: number | null = null;
  let minPct: number | null = null;

  for (const g of rawGroups) {
    const gName = String(g?.name || "Unknown");
    const gDesc = String(g?.description || "");
    const rawBuckets = Array.isArray(g?.buckets) ? g.buckets : [];
    const buckets: any[] = [];

    for (const b of rawBuckets) {
      const bName = String(b?.name || "");
      const fracRaw = b?.remaining_fraction ?? b?.remainingFraction;
      let remPct = 0;
      let frac = 0;
      if (typeof fracRaw === "number" && Number.isFinite(fracRaw)) {
        frac = Math.max(0, Math.min(1, fracRaw));
        remPct = Math.round(frac * 1000) / 10;
      }

      const winRaw = String(b?.window || "").toLowerCase();
      const bLow = bName.toLowerCase();
      let winType = "other";
      if (winRaw === "5h" || bLow.includes("five") || bLow.includes("5")) winType = "5h";
      else if (winRaw === "weekly" || bLow.includes("week")) winType = "weekly";

      const resetRaw = b?.reset_time ?? b?.resetTime;
      const resetStr = resetRaw ? String(resetRaw) : "";
      const isEpoch = resetStr.startsWith("1970-01-01");

      buckets.push({
        id: String(b?.id || `${gName.toLowerCase().includes("gemini") ? "gemini" : "claude"}-${winType}`),
        name: bName,
        window: winType,
        remaining_fraction: Math.round(frac * 1e6) / 1e6,
        remaining_pct: remPct,
        reset_time: resetStr,
        is_epoch_reset: isEpoch,
      });

      if (minPct === null || remPct < minPct) minPct = remPct;
      if (gName.toLowerCase().includes("gemini")) {
        if (winType === "5h") g5h = remPct;
        else if (winType === "weekly") gWk = remPct;
      } else if (gName.toLowerCase().includes("claude")) {
        if (winType === "5h") c5h = remPct;
        else if (winType === "weekly") cWk = remPct;
      }
    }

    const order: Record<string, number> = { "5h": 0, weekly: 1 };
    buckets.sort((a, b) => (order[a.window] ?? 2) - (order[b.window] ?? 2));

    groups.push({
      name: gName,
      description: gDesc,
      buckets,
    });
  }

  return {
    available: true,
    ok: true,
    stale: false,
    fetched_at: Math.trunc(nowSec),
    description: AGY_DESC_ZH,
    description_raw: String(cmdData.description || ""),
    groups,
    summary: {
      gemini_5h: g5h,
      gemini_weekly: gWk,
      claude_5h: c5h,
      claude_weekly: cWk,
      min_pct: minPct,
    },
    error: null,
  };
}

async function collectAgy(nowSec: number, prevAgy: any, force: boolean) {
  const prevOk = prevAgy && typeof prevAgy === "object" && prevAgy.ok && Array.isArray(prevAgy.groups) && prevAgy.groups.length > 0;
  const prevTs = prevAgy && typeof prevAgy.fetched_at === "number" ? prevAgy.fetched_at : 0;

  const agyBin = findAgyBinary();
  if (!agyBin) {
    return {
      available: false,
      ok: false,
      stale: false,
      fetched_at: null,
      description: AGY_DESC_ZH,
      groups: [],
      summary: null,
      error: "未检测到 agy CLI",
    };
  }

  if (!force && prevOk && !prevAgy.stale && nowSec - prevTs < AGY_CACHE_TTL_SEC) {
    return {
      ...prevAgy,
      available: true,
      description: prevAgy.description || AGY_DESC_ZH,
    };
  }

  try {
    const { stdout } = await execFileAsync(agyBin, ["usage", "--json"], {
      timeout: AGY_TIMEOUT_MS,
      encoding: "utf8",
      maxBuffer: 2 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout);
    return parseAgyPayload(parsed, nowSec);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    if (prevOk) {
      return {
        ...prevAgy,
        available: true,
        stale: true,
        error: errMsg.slice(0, 200),
      };
    }
    return {
      available: true,
      ok: false,
      stale: true,
      fetched_at: null,
      description: AGY_DESC_ZH,
      groups: [],
      summary: null,
      error: errMsg.slice(0, 200),
    };
  }
}

async function checkMagpieAlive(): Promise<{ alive: boolean; pid: number | null }> {
  try {
    const { stdout } = await execFileAsync("pgrep", ["-x", "magpie"], {
      timeout: 2000,
      encoding: "utf8",
    });
    const first = stdout.trim().split(/\s+/)[0];
    if (first && /^\d+$/.test(first)) {
      return { alive: true, pid: Number(first) };
    }
  } catch {
    // Not exact match; fallback check
    try {
      const { stdout } = await execFileAsync("pgrep", ["-f", "(^|/)magpie( |$)"], {
        timeout: 2000,
        encoding: "utf8",
      });
      const first = stdout.trim().split(/\s+/)[0];
      if (first && /^\d+$/.test(first)) {
        return { alive: true, pid: Number(first) };
      }
    } catch {
      // Not running
    }
  }
  return { alive: false, pid: null };
}

function collectMagpieQuotas(quotasFile: string, nowSec: number): any[] {
  if (!existsSync(quotasFile)) return [];
  let raw: Record<string, any>;
  try {
    const parsed = JSON.parse(readFileSync(quotasFile, "utf8"));
    if (!parsed || typeof parsed !== "object") return [];
    raw = parsed;
  } catch {
    return [];
  }

  const expiryHorizon = nowSec + ALERT_EXPIRY_DAYS * 86400;
  const items: { sortStale: number; sortNotAlert: number; sortNegTs: number; entry: any }[] = [];

  for (const [rawKey, q] of Object.entries(raw)) {
    if (!q || typeof q !== "object" || rawKey.startsWith("_")) continue;
    const readAt = typeof q.readAt === "string" ? q.readAt : null;
    const readTs = parseIsoSec(readAt);
    const ageHours = readTs !== null ? Math.round(((nowSec - readTs) / 3600) * 10) / 10 : 9999.0;
    const stale = ageHours > STALE_HOURS;

    const windowsOut: any[] = [];
    let hasAlert = false;

    for (const w of Array.isArray(q.windows) ? q.windows : []) {
      if (!w || typeof w !== "object") continue;
      const used = w.used;
      const limit = w.limit;
      const unit = String(w.unit || "");
      const isText = unit === "text";
      let usedPct: number | null = null;
      let remainPct: number | null = null;
      let hasPct = false;

      if (!isText && typeof used === "number" && Number.isFinite(used)) {
        usedPct = Math.round(used * 10) / 10;
        remainPct = Math.round(Math.max(0, Math.min(100, 100 - used)) * 10) / 10;
        hasPct = true;
      }

      const aside = Boolean(w.aside);
      const resetsAt = w.resetsAt;
      const runsOutAt = w.runsOutAt;
      const runsOut = w.runsOut;
      const runsOutTs = parseIsoSec(runsOutAt);
      const isDailyResetSame = Boolean(resetsAt && runsOutAt && String(resetsAt) === String(runsOutAt));

      if (!aside && hasPct && remainPct !== null && remainPct <= 25.0) {
        hasAlert = true;
      }
      if (
        !aside &&
        !isDailyResetSame &&
        runsOutTs !== null &&
        runsOutTs >= nowSec &&
        runsOutTs <= expiryHorizon &&
        typeof runsOut === "number" &&
        runsOut > 0
      ) {
        hasAlert = true;
      }

      windowsOut.push({
        name: String(w.name || ""),
        used_pct: usedPct,
        remain_pct: remainPct,
        has_pct: hasPct,
        text: isText,
        amount: w.amount ?? null,
        limit: limit ?? null,
        unit,
        balance: w.balance ?? null,
        display: w.display != null ? maskEmails(String(w.display)) : "",
        resets_at: resetsAt ?? null,
        runs_out_at: runsOutAt ?? null,
        runs_out: runsOut ?? null,
        aside,
      });
    }

    const prov = String(q.provider || rawKey.split("/")[0] || "");
    const alert = !stale && hasAlert;
    items.push({
      sortStale: stale ? 1 : 0,
      sortNotAlert: alert ? 0 : 1,
      sortNegTs: -(readTs || 0),
      entry: {
        key: maskEmails(String(rawKey)),
        provider: prov,
        name: maskEmails(String(q.name || prov)),
        plan: q.plan != null ? maskEmails(String(q.plan)) : "",
        user: maskEmails(String(q.user || "")),
        balance: q.balance ?? null,
        until: q.until ?? null,
        read_at: readAt,
        age_hours: ageHours,
        stale,
        alert,
        windows: windowsOut,
      },
    });
  }

  items.sort((a, b) => a.sortStale - b.sortStale || a.sortNotAlert - b.sortNotAlert || a.sortNegTs - b.sortNegTs);
  return items.map((x) => x.entry);
}

async function* iterJsonlReverse(filePath: string): AsyncGenerator<string> {
  const fh = await openAsync(filePath, "r");
  try {
    const st = await fh.stat();
    let pos = st.size;
    let remainder = Buffer.alloc(0);
    const readBuf = Buffer.alloc(CHUNK_SIZE);

    while (pos > 0) {
      const readLen = Math.min(CHUNK_SIZE, pos);
      pos -= readLen;
      await fh.read(readBuf, 0, readLen, pos);
      const chunk = Buffer.concat([readBuf.subarray(0, readLen), remainder]);

      // Split on 0x0a ('\n') in reverse
      let end = chunk.length;
      let firstNewline = -1;
      for (let i = chunk.length - 1; i >= 0; i--) {
        if (chunk[i] === 0x0a) {
          if (i + 1 < end) {
            const slice = chunk.subarray(i + 1, end).toString("utf8").trim();
            if (slice) yield slice;
          }
          end = i;
          firstNewline = i;
        }
      }
      if (firstNewline === -1) {
        remainder = chunk;
      } else {
        remainder = Buffer.from(chunk.subarray(0, end));
      }
    }
    const tail = remainder.toString("utf8").trim();
    if (tail) yield tail;
  } finally {
    await fh.close();
  }
}

async function collectMagpieUsage(usageFile: string, nowSec: number) {
  const todayStr = localDayKey(nowSec);
  const dayKeys = recent7DayKeys(nowSec);
  const daySet = new Set(dayKeys);

  const baseToday = new Date(nowSec * 1000);
  baseToday.setHours(0, 0, 0, 0);
  const cutoffSec = (baseToday.getTime() - 6 * 86400000) / 1000;

  const dailyMap = new Map<string, { requests: number; input: number; output: number; cache_read: number; cache_write: number; total: number }>();
  for (const dk of dayKeys) {
    dailyMap.set(dk, { requests: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, total: 0 });
  }

  const provToday = new Map<string, { requests: number; input: number; output: number; cache_read: number; cache_write: number; total: number }>();
  const modelToday = new Map<string, { model: string; provider: string; requests: number; total: number }>();
  const recentCalls: any[] = [];

  let todayReqs = 0;
  let todayRoutingReqs = 0;
  let todayIn = 0;
  let todayOut = 0;
  let todayCr = 0;
  let todayCw = 0;
  let todayLat = 0;

  if (existsSync(usageFile)) {
    for await (const line of iterJsonlReverse(usageFile)) {
      let row: any;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (!row || typeof row !== "object") continue;

      const ts = parseIsoSec(row.t);
      if (ts === null) continue;
      if (ts < cutoffSec - 300) break;
      if (ts < cutoffSec) continue;

      const rowDay = localDayKey(ts);
      if (!daySet.has(rowDay)) continue;

      if (row.kind === "routing") {
        if (rowDay === todayStr) todayRoutingReqs++;
        continue;
      }

      const inT = Number(row.in || 0) || 0;
      const outT = Number(row.out || 0) || 0;
      const crT = Number(row.cache_read || 0) || 0;
      const cwT = Number(row.cache_write || 0) || 0;
      const totT = inT + outT + crT + cwT;
      const ms = Number(row.ms || 0) || 0;
      const prov = String(row.provider || "unknown");
      const model = String(row.served || row.model || "");

      const dSlot = dailyMap.get(rowDay)!;
      dSlot.requests++;
      dSlot.input += inT;
      dSlot.output += outT;
      dSlot.cache_read += crT;
      dSlot.cache_write += cwT;
      dSlot.total += totT;

      if (rowDay === todayStr) {
        todayReqs++;
        todayIn += inT;
        todayOut += outT;
        todayCr += crT;
        todayCw += cwT;
        todayLat += ms;

        let pSlot = provToday.get(prov);
        if (!pSlot) {
          pSlot = { requests: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, total: 0 };
          provToday.set(prov, pSlot);
        }
        pSlot.requests++;
        pSlot.input += inT;
        pSlot.output += outT;
        pSlot.cache_read += crT;
        pSlot.cache_write += cwT;
        pSlot.total += totT;

        const mKey = `${model}\0${prov}`;
        let mSlot = modelToday.get(mKey);
        if (!mSlot) {
          mSlot = { model, provider: prov, requests: 0, total: 0 };
          modelToday.set(mKey, mSlot);
        }
        mSlot.requests++;
        mSlot.total += totT;
      }

      if (recentCalls.length < 8) {
        recentCalls.push({
          time: formatHms(ts),
          provider: prov,
          model,
          agent: String(row.agent || "api"),
          in: inT,
          out: outT,
          cache_read: crT,
          ms,
          status: Number(row.status || 200),
        });
      }
    }
  }

  const todayDenom = todayIn + todayCr + todayCw;
  const todayHit = todayDenom > 0 ? Math.round((todayCr / todayDenom) * 1000) / 10 : 0.0;
  const todayTotal = todayIn + todayOut + todayCr + todayCw;
  const avgMs = todayReqs > 0 ? Math.round(todayLat / todayReqs) : 0;

  const byProvider = Array.from(provToday.entries())
    .map(([provider, st]) => {
      const denom = st.input + st.cache_read + st.cache_write;
      const hit = denom > 0 ? Math.round((st.cache_read / denom) * 1000) / 10 : 0.0;
      return {
        provider,
        requests: st.requests,
        input: st.input,
        output: st.output,
        cache_read: st.cache_read,
        total: st.total,
        cache_hit_rate: hit,
      };
    })
    .sort((a, b) => b.total - a.total || b.requests - a.requests)
    .slice(0, 8);

  const byModel = Array.from(modelToday.values())
    .sort((a, b) => b.total - a.total || b.requests - a.requests)
    .slice(0, 8);

  const daily7d = dayKeys.map((dk) => {
    const st = dailyMap.get(dk)!;
    return {
      date: dk,
      label: dk.slice(5),
      requests: st.requests,
      input: st.input,
      output: st.output,
      cache_read: st.cache_read,
      total: st.total,
    };
  });

  return {
    today: {
      requests: todayReqs,
      routing_requests: todayRoutingReqs,
      input_tokens: todayIn,
      output_tokens: todayOut,
      cache_read_tokens: todayCr,
      cache_write_tokens: todayCw,
      total_tokens: todayTotal,
      cache_hit_rate: todayHit,
      avg_latency_ms: avgMs,
    },
    by_provider_today: byProvider,
    by_model_today: byModel,
    daily_7d: daily7d,
    recent_calls: recentCalls,
  };
}

function getCacheDir(): string {
  return join(homedir(), ".cache", "pi-web-usage");
}

function tryAcquireLock(): (() => void) | null {
  const cacheDir = getCacheDir();
  mkdirSync(cacheDir, { recursive: true });
  const lockPath = join(cacheDir, "collector.lock.json");

  const attemptCreate = () => {
    const fd = openSync(lockPath, "wx", 0o644);
    try {
      writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now() }));
    } finally {
      closeSync(fd);
    }
    return () => {
      try {
        unlinkSync(lockPath);
      } catch {
        // Ignore
      }
    };
  };

  try {
    return attemptCreate();
  } catch (err: any) {
    if (err?.code !== "EEXIST") return null;
    try {
      const info = JSON.parse(readFileSync(lockPath, "utf8"));
      const age = Date.now() - Number(info?.ts || 0);
      let pidAlive = false;
      if (typeof info?.pid === "number" && info.pid > 0) {
        try {
          process.kill(info.pid, 0);
          pidAlive = true;
        } catch {
          pidAlive = false;
        }
      }
      if (!pidAlive || age > LOCK_STALE_MS) {
        unlinkSync(lockPath);
        return attemptCreate();
      }
    } catch {
      try {
        unlinkSync(lockPath);
        return attemptCreate();
      } catch {
        return null;
      }
    }
    return null;
  }
}

export interface CollectSummary {
  skipped: boolean;
  newlyCreated: boolean;
  agyOk: boolean;
  agyAvailable: boolean;
  magpieAvailable: boolean;
  magpieAlive: boolean;
  magpieQuotas: number;
  outputPath: string;
}

/** Collect AGY + Magpie usage (gracefully skipping unavailable sources) and write JSON atomically. */
export async function collectUsage(
  paths: PiWebPaths,
  options: { force?: boolean } = {},
): Promise<CollectSummary> {
  const force = Boolean(options.force);
  const existedBefore = existsSync(paths.dataJsonPath);

  if (!force && existedBefore) {
    try {
      const st = statSync(paths.dataJsonPath);
      if (Date.now() - st.mtimeMs < FRESH_SKIP_SEC * 1000) {
        return {
          skipped: true,
          newlyCreated: false,
          agyOk: true,
          agyAvailable: true,
          magpieAvailable: true,
          magpieAlive: false,
          magpieQuotas: 0,
          outputPath: paths.dataJsonPath,
        };
      }
    } catch {
      // Proceed to collect
    }
  }

  const release = tryAcquireLock();
  if (!release) {
    return {
      skipped: true,
      newlyCreated: false,
      agyOk: true,
      agyAvailable: true,
      magpieAvailable: true,
      magpieAlive: false,
      magpieQuotas: 0,
      outputPath: paths.dataJsonPath,
    };
  }

  try {
    let prev: any = {};
    if (existsSync(paths.dataJsonPath)) {
      try {
        prev = JSON.parse(await readFileAsync(paths.dataJsonPath, "utf8")) || {};
      } catch {
        prev = {};
      }
    }

    const nowSec = Date.now() / 1000;
    const agyData = await collectAgy(nowSec, prev.agy, force);

    const magpieDir = process.env.MAGPIE_CONFIG_DIR ?? join(homedir(), ".config", "magpie");
    const quotasFile = join(magpieDir, "quotas.json");
    const usageFile = join(magpieDir, "usage.jsonl");
    const hasMagpie = existsSync(quotasFile) || existsSync(usageFile);

    let magpieData: any;
    if (!hasMagpie) {
      magpieData = {
        available: false,
        ok: false,
        alive: false,
        pid: null,
        today: null,
        by_provider_today: [],
        by_model_today: [],
        daily_7d: [],
        recent_calls: [],
        quotas: [],
      };
    } else {
      const { alive, pid } = await checkMagpieAlive();
      const quotas = collectMagpieQuotas(quotasFile, nowSec);
      const usage = await collectMagpieUsage(usageFile, nowSec);
      magpieData = {
        available: true,
        ok: true,
        alive,
        pid,
        ...usage,
        quotas,
      };
    }

    const payload = {
      schema_version: 1,
      generated_at: Math.trunc(nowSec),
      generated_iso: localIsoNow(nowSec),
      agy: agyData,
      magpie: magpieData,
    };

    const jsonText = JSON.stringify(payload);
    atomicWriteFile(paths.dataJsonPath, jsonText, 0o644);

    // Sync cn-assets copy if that directory already exists (compatibility)
    const cnAssetsDir = join(homedir(), ".pi", "agent", "cn-assets");
    if (existsSync(cnAssetsDir)) {
      try {
        atomicWriteFile(join(cnAssetsDir, "pi-web-usage-data.json"), jsonText, 0o644);
      } catch {
        // Non-fatal
      }
    }

    return {
      skipped: false,
      newlyCreated: !existedBefore,
      agyOk: Boolean(agyData.ok),
      agyAvailable: Boolean(agyData.available),
      magpieAvailable: Boolean(magpieData.available),
      magpieAlive: Boolean(magpieData.alive),
      magpieQuotas: Array.isArray(magpieData.quotas) ? magpieData.quotas.length : 0,
      outputPath: paths.dataJsonPath,
    };
  } finally {
    release();
  }
}
