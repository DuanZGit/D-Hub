import { readFileSync, writeFileSync, existsSync } from "node:fs";

const REPO = {
  type: "git",
  url: "git+https://github.com/DuanZGit/D-Hub.git",
};
const RAW = "https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers";
const bump = process.argv.includes("--bump");

/** 读现有 version；--bump 时 patch +1，否则沿用（缺省 1.0.0） */
function nextVersion(dir) {
  const path = `${dir}/package.json`;
  let current = "1.0.0";
  if (existsSync(path)) {
    try {
      current = JSON.parse(readFileSync(path, "utf8")).version ?? current;
    } catch {
      // 坏文件就当没写过
    }
  }
  if (!bump) return current;
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (!m) return current;
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

function image(slug) {
  return `${RAW}/${slug}.png`;
}

// name -> [description, dir, entry, extra]
const exts = {
  "auto-name": ["Auto-titles your pi sessions: instant title from the first message, refined periodically, manual renames never overwritten", "extensions/auto-name", "./index.ts"],
  "d-live": ["Rewrites the model's thinking and tool calls into plain-language narration, streamed to a floating strip in pi-web", "extensions/d-live", "./index.ts"],
  "d-split": ["Split a drifted conversation into two sessions at a cut point — the original stays byte-for-byte intact", "extensions/d-split", "./index.ts", { typebox: true }],
  "d-deck": ["Render choices that need the user's decision as an interactive HTML decision deck — cards, options, trade-offs, one-click fill/send in pi-web chat", "extensions/d-deck", "./index.ts", { typebox: true, files: ["index.ts", "lib", "web", "assets", "build-card.mjs", "README.md", "README.zh-CN.md"] }],
  "d-showme": ["Render self-contained HTML pages along the L0-L4 explanation ladder (am Markdown one-page render, skeleton routing and mobile/offline HTML audit via Rust core)", "extensions/d-showme", "./index.ts", { typebox: true, noImage: true, files: ["index.ts", "assets", "README.md", "README.zh-CN.md"] }],
  "d-effort": ["Model-aware automatic reasoning levels for pi, with Magpie ownership passthrough", "extensions/d-effort", "./index.ts", { noImage: true, noRustCore: true, peerDependencies: { "@earendil-works/pi-ai": "^1.10.0", "@earendil-works/pi-coding-agent": "*" }, peerDependenciesMeta: { "@earendil-works/pi-coding-agent": { optional: true } } }],
  "d-usage": [
    "All-in-one usage pill and theme-adaptive popover for the pi-web top bar (AGY quotas · Pi sessions & 7-day totals · Magpie channels)",
    "extensions/d-usage",
    "./index.ts",
    { files: ["index.ts", "src", "assets", "README.md", "README.zh-CN.md"] },
  ],
  "goal-guard": ["Pin this session's goal into every system prompt with /goal, so long sessions stop drifting off-topic", "extensions/goal-guard", "./index.ts"],
  "pi-secret-mask": ["Mask secrets before they reach LLM providers (Chinese fork of pi-secret-mask): placeholders to the model, real values in bash/write, output masked back", "extensions/pi-secret-mask", "./extensions/pi-secret-mask.ts", { pkgName: "@duanz/pi-secret-mask", noImage: true, noRustCore: true, files: ["extensions", "src", "README.md", "README.zh-CN.md", "cn-patch.py", "sync-cn.sh"], peerDependencies: { "@earendil-works/pi-ai": "*", "@earendil-works/pi-coding-agent": "*", "typebox": "*" } }],
  "pi-polish": ["Behaviour polish for Pi in one extension — bash head+tail output, timeout that spares background jobs, edit diff, progress collapse, recovery check", "extensions/pi-polish", "./index.ts", { pkgName: "@duanz/pi-polish", noImage: true, noRustCore: true }],
  "pi-cmd-guard": ["Blocks commands that would leak secrets or break things: cat .env, bare env, systemctl restart pi-web", "extensions/pi-cmd-guard", "./index.ts"],
  "pi-web-patch-keeper": ["Local pi-web patches survive upgrades: this extension replays them automatically on load, idempotently", "extensions/pi-web-patch-keeper", "./index.ts"],
  "skill-search": ["On-demand lookup over all local skills — returns which skill fits and its SKILL.md path, without loading the whole catalog", "extensions/skill-search", "./index.ts", { typebox: true }],
  "skill-trigger": ["Matches skills to the task automatically, so the model stops bypassing the one routing rule you set up", "extensions/skill-trigger", "./index.ts"],
  "sol-pi-stats": ["Token and context usage always visible in the status bar, with a /sol breakdown on demand — event-driven, no timers", "extensions/sol-pi-stats", "./index.ts"],
  "webshare": ["Turn the current session or any file into a public temporary link on your own domain, no size limit", "extensions/webshare", "./index.ts"],
};

const corePath = "native/pi-rust-core/package.json";
const core = JSON.parse(readFileSync(corePath, "utf8"));
core.version = nextVersion("native/pi-rust-core");
writeFileSync(corePath, JSON.stringify(core, null, 2) + "\n");
const coreVersion = core.version;
const cargoPath = "native/pi-rust-core/Cargo.toml";
const cargoToml = readFileSync(cargoPath, "utf8").replace(
  /(\[package\][\s\S]*?\nversion = ")[^"]+(")/,
  `$1${coreVersion}$2`,
);
writeFileSync(cargoPath, cargoToml);

let n = 0;
for (const [name, [desc, dir, entry, extra]] of Object.entries(exts)) {
  const pkg = {
    name: extra?.pkgName ?? `@duanz/pi-${name}`,
    version: nextVersion(dir),
    description: desc,
    type: "module",
    keywords: ["pi-package", "pi-extension", "pi-web"],
    license: "MIT",
    author: "DuanZ",
    homepage: `https://github.com/DuanZGit/D-Hub/tree/master/${dir}`,
    repository: { ...REPO, directory: dir },
    files: extra?.files ?? ["index.ts", "README.md", "README.zh-CN.md"],
    pi: extra?.noImage ? { extensions: [entry] } : { extensions: [entry], image: image(name) },
    engines: { node: ">=20" },
  };
  pkg.dependencies = extra?.noRustCore ? undefined : { ...(pkg.dependencies ?? {}), "@duanz/pi-rust-core": `^${coreVersion}` };
  if (extra?.peerDependencies) {
    pkg.peerDependencies = extra.peerDependencies;
    pkg.peerDependenciesMeta = extra.peerDependenciesMeta ?? Object.fromEntries(Object.keys(extra.peerDependencies).map((name) => [name, { optional: true }]));
  }
  if (extra?.typebox) {
    pkg.peerDependencies = { "@earendil-works/pi-coding-agent": "*", typebox: "*" };
    pkg.peerDependenciesMeta = {
      "@earendil-works/pi-coding-agent": { optional: true },
      typebox: { optional: true },
    };
  }
  writeFileSync(`${dir}/package.json`, JSON.stringify(pkg, null, 2) + "\n");
  n++;
}

// d-restart：保留原有 files/scripts/peerDependencies，只同步 name / repository / version / pi.image
const drPath = "plugins/d-restart/package.json";
const dr = JSON.parse(readFileSync(drPath, "utf8"));
dr.name = "@duanz/pi-d-restart";
dr.version = nextVersion("plugins/d-restart");
dr.author = "DuanZ";
dr.homepage = "https://github.com/DuanZGit/D-Hub/tree/master/plugins/d-restart";
dr.repository = { ...REPO, directory: "plugins/d-restart" };
dr.dependencies = { ...(dr.dependencies ?? {}), "@duanz/pi-rust-core": `^${coreVersion}` };
dr.pi = { ...(dr.pi ?? {}), image: image("d-restart") };
dr.files = ["extensions", "scripts", "README.md", "README.zh-CN.md", "LICENSE"];
writeFileSync(drPath, JSON.stringify(dr, null, 2) + "\n");
n++;

// d-effort Magpie provider plugin: standalone npm package, no Pi loader metadata
const dmPath = "plugins/d-effort-magpie/package.json";
const dm = JSON.parse(readFileSync(dmPath, "utf8"));
dm.name = "@duanz/magpie-d-effort";
dm.version = nextVersion("plugins/d-effort-magpie");
dm.author = "DuanZ";
dm.homepage = "https://github.com/DuanZGit/D-Hub/tree/master/plugins/d-effort-magpie";
dm.repository = { ...REPO, directory: "plugins/d-effort-magpie" };
writeFileSync(dmPath, JSON.stringify(dm, null, 2) + "\n");
n++;

// skills 不打包：自建技能只在 GitHub 仓库里做备份，不发 npm

console.log(`wrote ${n} package.json files${bump ? " (bumped patch)" : ""}`);
