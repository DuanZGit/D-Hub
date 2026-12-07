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
import { dirname, join, resolve } from "node:path";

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

function resolveWhichPiWeb(): string | null {
  for (const binName of ["pi-web", "pi-web-server"]) {
    try {
      const out = execFileSync("which", [binName], {
        encoding: "utf8",
        timeout: 2000,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (!out) continue;
      const real = realpathSync(out.split("\n")[0].trim());
      const root = walkUpToPiWebRoot(dirname(real));
      if (root) return root;
    } catch {
      // Ignore missing binary
    }
  }
  return null;
}

function resolveNpmGlobalRoots(): string[] {
  const roots: string[] = [];
  const home = homedir();
  const staticCandidates = [
    join(home, ".npm-global", "lib", "node_modules", "@agegr", "pi-web"),
    join(home, ".local", "share", "pnpm", "global", "5", "node_modules", "@agegr", "pi-web"),
    join(home, ".bun", "install", "global", "node_modules", "@agegr", "pi-web"),
    "/usr/local/lib/node_modules/@agegr/pi-web",
    "/usr/lib/node_modules/@agegr/pi-web",
  ];
  for (const c of staticCandidates) roots.push(c);

  try {
    const npmRoot = execFileSync("npm", ["root", "-g"], {
      encoding: "utf8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (npmRoot) roots.unshift(join(npmRoot, "@agegr", "pi-web"));
  } catch {
    // npm may not be in PATH
  }
  return roots;
}

/** Auto-detect the installed `@agegr/pi-web` root directory. */
export function locatePiWebRoot(explicitDir?: string): PiWebPaths | null {
  const candidates: (string | null | undefined)[] = [
    explicitDir,
    process.env.PI_WEB_DIR,
    process.env.PI_WEB_ROOT,
  ];

  // Check if running directly inside a pi-web Node process
  if (process.argv[1]) {
    candidates.push(walkUpToPiWebRoot(dirname(process.argv[1])));
  }
  candidates.push(walkUpToPiWebRoot(process.cwd()));

  try {
    if (typeof require === "function") {
      const resolvedPkg = require.resolve("@agegr/pi-web/package.json");
      candidates.push(dirname(resolvedPkg));
    }
  } catch {
    // Not in local Node module resolution path
  }

  candidates.push(resolveWhichPiWeb());
  for (const g of resolveNpmGlobalRoots()) candidates.push(g);

  for (const cand of candidates) {
    if (isValidPiWebRoot(cand)) {
      const rootDir = resolve(cand);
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
  }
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
