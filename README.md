# D-Hub

<p align="center"><a href="./README.zh-CN.md">中文</a> | <strong>English</strong></p>

<p align="center"><strong>A personal agent toolkit: pi extensions, standalone plugins and skills, in one repo</strong><br><sub>Single source of truth · each extension ships as its own npm package · skills are backed up on GitHub only</sub></p>

<p align="center"><img src="https://raw.githubusercontent.com/DuanZGit/D-Hub/master/docs/covers/dhub.png" alt="D-Hub cover" width="880"></p>

<p align="center">
<a href="https://www.npmjs.com/org/duanz"><img src="https://img.shields.io/badge/npm-%40duanz-black.svg?style=flat-square" alt="npm"></a>
<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-black.svg?style=flat-square" alt="license"></a>
<a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D20-black.svg?style=flat-square" alt="Node"></a>
<a href="https://github.com/DuanZGit/D-Hub"><img src="https://img.shields.io/badge/GitHub-DuanZGit%2FD--Hub-181717?style=flat-square&logo=github" alt="GitHub"></a>
</p>

<p align="center">
<code>pi install npm:@duanz/pi-d-usage</code>
</p>

---

## What this solves

Stop hunting through a dozen repos for one small tool. This is the collection I built for myself: an extension that names your sessions, a guard that keeps destructive commands from running, a floating layer that narrates the agent's thinking, a top-bar usage panel, and dozens of `SKILL.md` files.

## 30-second start

```bash
pi install npm:@duanz/pi-d-usage      # pi-web top-bar usage panel
pi install npm:@duanz/pi-d-restart    # safe pi-web restart
```

Restart pi-web once after installing. **Install only what you need** — no all-in-one bundle.

## What's inside

Three kinds of things, split by how they load:

| Kind | What it is | How it activates |
|---|---|---|
| **Extensions** `extensions/` | TypeScript extensions running inside the pi process: hooks, tools, commands | Install as a pi package, or drop into `~/.pi/agent/extensions/` |
| **Plugins** `plugins/` | Standalone CLI tools / service-level integrations | See each README |
| **Skills** `skills/` | Behavior guides driven by `SKILL.md`, loaded on demand by the model | Copy into `~/.pi/agent/skills/` |

## Install

Each extension is its own npm package:

| Package | What it does |
|---|---|
| `@duanz/pi-d-usage` | pi-web top-bar usage panel (AGY quotas / Pi sessions / Magpie channels) |
| `@duanz/pi-auto-name` | Automatic session naming |
| `@duanz/pi-d-split` | Split a session at a cut point |
| `@duanz/pi-d-deck` | Render decisions as an interactive HTML decision deck |
| `@duanz/pi-d-effort` | Map automatic reasoning decisions to levels supported by the active model; Magpie requests stay Magpie-owned |
| `@duanz/pi-d-live` | Stream thinking and tool calls into a floating layer |
| `@duanz/pi-pi-cmd-guard` | Block destructive commands |
| `@duanz/pi-pi-web-patch-keeper` | Replay local patches after a pi-web upgrade |
| `@duanz/pi-skill-search` | Look up local skills on demand |
| `@duanz/pi-skill-trigger` | Match skills to the task automatically |
| `@duanz/pi-goal-guard` | Pin the goal into the system prompt with `/goal` |
| `@duanz/pi-sol-pi-stats` | Token / context usage in the status bar |
| `@duanz/pi-d-restart` | Safe pi-web restart |
| `@duanz/pi-webshare` | Share a session or file as a public temporary link |

```bash
pi install npm:@duanz/pi-d-split
pi install npm:@duanz/pi-d-restart
```

**To hack on the source**:

```bash
git clone https://github.com/DuanZGit/D-Hub ~/projects/D-Hub
```

**Skills** are hand-picked — just copy the directory:

```bash
cp -r ~/projects/D-Hub/skills/ask-me ~/.pi/agent/skills/
```

> Do not install this repo with `pi install git:...`. The root `package.json` is private and carries no extension manifest, so the git route can't load it — that's deliberate, to avoid pulling a dozen extensions at once.
> Skills aren't bundled into any package either: loading dozens of skills into context isn't worth it. Take the one you need.

## Extensions

Each extension fixes one concrete problem, independently — install only what you need.

| Extension | Problem it solves | Hook |
|---|---|---|
| [d-effort](extensions/d-effort/) | Selects reasoning levels from the active model's declared capabilities; Magpie-routed Pi requests remain Magpie-owned | `before_agent_start` / command `/effort` |
| [d-deck](extensions/d-deck/) | Render choices that need a decision as an interactive HTML deck, from the `d_deck` tool or a shorthand draft | Tool `d_deck` |
| [d-usage](extensions/d-usage/) | All-in-one usage pill and theme-adaptive popover for the pi-web top bar: AGY quotas, Pi session / 7-day totals, Magpie channel quotas and warnings, with a built-in collector | `agent_start` / command `/usage-panel` |
| [auto-name](extensions/auto-name/) | Names a session from its first sentence. When a completion notification pops up, you can actually tell **which session** finished | `agent_start` |
| [pi-web-patch-keeper](extensions/pi-web-patch-keeper/) | A pi-web upgrade overwrites my local patches; this extension replays them on load and prompts a restart | On load |
| [pi-cmd-guard](extensions/pi-cmd-guard/) | Blocks commands that would wreck things: `cat .env`, bare `env`, `systemctl restart pi-web` | `tool_call` |
| [d-split](extensions/d-split/) | When a conversation drifts, split it into two independent sessions at a cut point — the original doesn't change by a single byte | Tool `d_split` |
| [d-live](extensions/d-live/) | Rewrites thinking and tool calls into an "inner monologue", pushed over local SSE to a floating strip at the top of the UI | `message_update` / `tool_execution_start` |
| [goal-guard](extensions/goal-guard/) | `/goal <one line>` pins this session's goal into the system prompt, so long sessions don't wander off | Command |
| [skill-search](extensions/skill-search/) | Look up all local skills and get back which one fits plus its `SKILL.md` path | Tool |
| [skill-trigger](extensions/skill-trigger/) | Match a skill to the task automatically, skipping the manual pick | Session start |
| [sol-pi-stats](extensions/sol-pi-stats/) | Token / context usage in the status bar | Status bar |
| [webshare](extensions/webshare/) | Turn the current session or any file into a public temporary link on your own domain, no size limit | Command `/webshare` |

## Plugins

### [d-effort-magpie](plugins/d-effort-magpie/)

A Magpie System One classifier provider plugin. It connects routing groups to the D-Effort classifier bridge so Pi, Claude Code, OpenCode and other agents share task-aware reasoning levels. Set a group's classifier to `d-effort/router` after installation. The Pi extension yields when the provider is Magpie to prevent double classification.

### [d-restart](plugins/d-restart/)

A safe restart for pi-web. A plain `systemctl restart` kills every running session; d-restart instead:

1. Snapshots each busy session
2. Restarts the service
3. Waits for the port to be ready, then wakes every session back up to continue

```bash
d-restart                  # restart, resumes automatically
d-restart --dry-run        # show which sessions it would touch
```

Once installed there's a matching agent tool — no terminal switch needed.

## Skills

`SKILL.md`-style skills covering everyday work: de-AI-toning writing, diagrams and charts, travel itineraries, coffee extraction, mechanical-principle visualisation, plus a set of workflow meta-skills (`ask-me`, `d-showme`, the `ponytail` family).

| Skill | Purpose |
|---|---|
| [ask-me](skills/ask-me/) | Not sure which skill fits? Lists candidates for the current task |
| [d-showme](skills/d-showme/) | The explanation ladder plus one-page sheet rendering and document reading pages |
| [d-deck](skills/d-deck/) | Interactive decision deck HTML from a shorthand draft or the `d_deck` tool |
| [code-archaeology](skills/code-archaeology/) | Dig through Git history before writing code; separate intentional design, legacy cruft and dead problems |
| [ponytail](skills/ponytail/) | The laziest thing that still works; with `-audit`/`-debt`/`-gain`/`-help`/`-review` |
| [DK](skills/DK/) | Everyday decisions: cooking, nutrition, home appliances and gadgets |
| [gushen](skills/gushen/) | Daily orders + research Q&A |
| [teardown](skills/teardown/) | Turn a real machine into a disassemblable 3D interactive manual |
| [video-watch](skills/video-watch/) | Compress a video into a timestamped grid so the model can actually "see" the frames |
| [coffee](skills/coffee/) | Extraction tracking, calibration and troubleshooting, plus deployment of the coffee.duanz.xin PWA |
| [lieflat-less-ai-tone](skills/lieflat-less-ai-tone/) | Rewrite text to remove AI tells, by rule |
| [write-prose](skills/write-prose/) | Code-repo prose standard: comments, READMEs, prompts and error messages state contracts only; strip process narration |
| [agy-delegate](skills/agy-delegate/) | Hand a task to the local Antigravity CLI (`agy`), spending Google AI Pro quota instead of the pi model quota |
| [huashu-flash](skills/huashu-flash/) | Make a site or app load faster: define "usable", measure a baseline, tie metrics to felt speed, then speed it up |
| [svg-diagram](skills/svg-diagram/) · [fireworks-tech-graph](skills/fireworks-tech-graph/) | Diagrams and tech charts |
| [handoff](skills/handoff/) | Compress the current session into a handoff doc for the next agent |
| [trip-planner](skills/trip-planner/) · [jianhao-travel-planner](skills/jianhao-travel-planner/) | Multi-day domestic trip planning |
| [magpie-quota](skills/magpie-quota/) · [magpie-setup](skills/magpie-setup/) | Subscription quota lookup and setup |
| [agnes-multimodal](skills/agnes-multimodal/) | Image/video generation routing for Agnes |
| [ui-ux-pro-max](skills/ui-ux-pro-max/) · [taste](skills/taste/) | UI and aesthetic judgement |
| [travel-photo-abstraction](skills/travel-photo-abstraction/) | Abstracting travel photos |

## Repo layout

```
D-Hub/
├── extensions/          # pi extensions, one directory each
│   ├── d-usage/
│   ├── auto-name/
│   ├── pi-cmd-guard/
│   └── ...
├── plugins/             # standalone plugins
│   ├── d-effort-magpie/
│   └── d-restart/
├── skills/              # SKILL.md skills
│   ├── ask-me/
│   └── ...
├── docs/covers/         # cover image per package
├── scripts/             # generates each package's package.json / README / covers, bulk publish
├── package.json         # repo root (private), not a pi package
└── LICENSE
```

## Updates

```bash
pi update npm:@duanz/pi-d-split   # update one
pi update --extensions            # update all
```

After changing source, to release:

```bash
node scripts/gen-packages.mjs     # sync sub-package versions and package.json
python3 scripts/gen-readme.py     # regenerate per-package READMEs
python3 scripts/gen-covers.py     # regenerate covers
node scripts/publish-all.mjs      # publish to npm (one package: pass its directory name)
```

This repo is the **single source of truth**; the npm packages are artifacts generated from it.

## Notes

- These tools were made for my own workflow; no compatibility is promised to anyone else.
- No secrets, accounts or personal config live in this repo; extensions that need credentials read them from the local environment.
- Skills are not published to npm — GitHub is the backup, install is by copying the directory.

## License

[MIT](./LICENSE)
