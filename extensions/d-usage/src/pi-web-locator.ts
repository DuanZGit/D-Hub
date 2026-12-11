import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

const CACHE_SYMBOL = Symbol.for("duanz:pi-d-usage:locator-cache");
const CACHE_HIT_TTL_MS = 5 * 60_000;
const CACHE_MISS_TTL_MS = 60_000;

interface LocatorCacheEntry {
  key: string;
  expiresAt: number;
  paths: PiWebPaths | null;
}

function getLocatorCache(): LocatorCacheEntry | null {
  const g = globalThis as Record<symbol, LocatorCacheEntry | undefined>;
  return g[CACHE_SYMBOL] ?? null;
}

function setLocatorCache(entry: LocatorCacheEntry | null): void {
  const g = globalThis as Record<symbol, LocatorCacheEntry | undefined>;
  if (entry) g[CACHE_SYMBOL] = entry;
  else delete g[CACHE_SYMBOL];
}

/** Clear cached `@agegr/pi-web` path lookup (used after install/inject/eject state changes). */
export function clearPiWebRootCache(): void {
  setLocatorCache(null);
}

export interface PiWebPaths {
  rootDir: string;
  publicDir: string;
  swPath: string;
  dataJsonPath: string;
  appHtmlPath: string;
  routeCacheDir: string;
}

/** Validate whether `dir` looks like a `@agegr/pi-web` install root. */
export function isValidPiWebRoot(dir: string | null | undefined): dir is string {
  if (!dir) return false;
  const pkgPath = join(dir, "package.json");
  const swPath = join(dir, "public", "sw.js");
  if (!existsSync(pkgPath) || !existsSync(swPath)) return false;
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    return pkg && pkg.name === "@agegr/pi-web";
  } catch {
    return false;
  }
}

function walkUpToPiWebRoot(startPath: string): string | null {
  let cur = resolve(startPath);
  for (let i = 0; i < 8; i++) {
    if (isValidPiWebRoot(cur)) return cur;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

function buildPiWebPaths(dir: string): PiWebPaths {
  const rootDir = resolve(dir);
  const publicDir = join(rootDir, "public");
  return {
    rootDir,
    publicDir,
    swPath: join(publicDir, "sw.js"),
    dataJsonPath: join(publicDir, "pi-web-usage-data.json"),
    appHtmlPath: join(rootDir, ".next", "server", "app", "index.html"),
    routeCacheDir: join(rootDir, ".next", "server", "route-cache"),
  };
}

/** Pure-JS scan of `PATH` executables for `pi-web` / `pi-web-server` without spawning `which`. */
function* iterPathPiWebCandidates(): Generator<string | null> {
  const rawPath = process.env.PATH;
  if (!rawPath) return;
  const binNames = process.platform === "win32"
    ? ["pi-web.cmd", "pi-web.exe", "pi-web", "pi-web-server.cmd", "pi-web-server.exe", "pi-web-server"]
    : ["pi-web", "pi-web-server"];
  const seenDirs = new Set<string>();
  for (const dir of rawPath.split(delimiter)) {
    if (!dir || seenDirs.has(dir)) continue;
    seenDirs.add(dir);
    for (const binName of binNames) {
      const binPath = join(dir, binName);
      if (!existsSync(binPath)) continue;
      try {
        const real = realpathSync(binPath);
        yield walkUpToPiWebRoot(dirname(real));
      } catch {
        // Ignore dangling symlink or unreadable path entry
      }
    }
  }
}

function* iterStaticNpmGlobalRoots(): Generator<string> {
  const home = homedir();
  yield join(home, ".npm-global", "lib", "node_modules", "@agegr", "pi-web");
  yield join(home, ".local", "share", "pnpm", "global", "5", "node_modules", "@agegr", "pi-web");
  yield join(home, ".bun", "install", "global", "node_modules", "@agegr", "pi-web");
  yield "/usr/local/lib/node_modules/@agegr/pi-web";
  yield "/usr/lib/node_modules/@agegr/pi-web";
}

function resolveNpmGlobalRootFallback(): string | null {
  try {
    const npmRoot = execFileSync("npm", ["root", "-g"], {
      encoding: "utf8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return npmRoot ? join(npmRoot, "@agegr", "pi-web") : null;
  } catch {
    return null;
  }
}

/** Lazy short-circuiting auto-detection of the installed `@agegr/pi-web` root directory with 5min cache. */
export function locatePiWebRoot(explicitDir?: string): PiWebPaths | null {
  const cacheKey = `${explicitDir ?? ""}|${process.env.PI_WEB_DIR ?? ""}|${process.env.PI_WEB_ROOT ?? ""}`;
  const now = Date.now();
  const cached = getLocatorCache();
  if (
    cached &&
    cached.key === cacheKey &&
    now < cached.expiresAt &&
    (!cached.paths || existsSync(cached.paths.swPath))
  ) {
    return cached.paths;
  }

  const pick = (cand: string | null | undefined): PiWebPaths | null => {
    if (!isValidPiWebRoot(cand)) return null;
    const paths = buildPiWebPaths(cand);
    setLocatorCache({ key: cacheKey, expiresAt: now + CACHE_HIT_TTL_MS, paths });
    return paths;
  };

  // Tier 1: explicit args, env vars, argv[1], cwd, Node module resolution (zero subprocess)
  for (const cand of [explicitDir, process.env.PI_WEB_DIR, process.env.PI_WEB_ROOT]) {
    const hit = pick(cand);
    if (hit) return hit;
  }
  if (process.argv[1]) {
    const hit = pick(walkUpToPiWebRoot(dirname(process.argv[1])));
    if (hit) return hit;
  }
  const cwdHit = pick(walkUpToPiWebRoot(process.cwd()));
  if (cwdHit) return cwdHit;

  try {
    if (typeof require === "function") {
      const resolvedPkg = require.resolve("@agegr/pi-web/package.json");
      const reqHit = pick(dirname(resolvedPkg));
      if (reqHit) return reqHit;
    }
  } catch {
    // Not in local Node module resolution path
  }

  // Tier 2: pure-JS PATH binary lookup + realpath walk (replaces execFileSync("which"))
  for (const cand of iterPathPiWebCandidates()) {
    const hit = pick(cand);
    if (hit) return hit;
  }

  // Tier 3: known global install roots before any subprocess
  for (const cand of iterStaticNpmGlobalRoots()) {
    const hit = pick(cand);
    if (hit) return hit;
  }

  // Tier 4: last-resort fallback to `npm root -g` only when all static/PATH tiers missed
  const npmHit = pick(resolveNpmGlobalRootFallback());
  if (npmHit) return npmHit;

  setLocatorCache({ key: cacheKey, expiresAt: now + CACHE_MISS_TTL_MS, paths: null });
  return null;
}

/** Atomically write `content` to `filePath` via same-dir temp file + rename. */
export function atomicWriteFile(filePath: string, content: string | Buffer, mode = 0o644): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = join(dir, `.tmp-pwu-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  try {
    writeFileSync(tmpPath, content);
    chmodSync(tmpPath, mode);
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}
