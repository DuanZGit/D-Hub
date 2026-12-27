# d-effort

Model-aware automatic reasoning levels for pi. It rates each user turn with a configured decision model (or a SystemOne-compatible bridge), then maps the result onto levels the active model declares as supported.

## Install

```sh
pi install npm:@duanz/pi-d-effort
```

The extension uses pi's native `ctx.modelRegistry.classify()` API and decision-model catalog. Set `D_EFFORT_CLASSIFIER=provider/modelId` to select the decision model, for example a configured `typesafe/jev-latest` or `openrouter/typesafe/jev-1.14`. The decision model must already be authenticated in pi. Alternatively, set `D_EFFORT_URL` to a SystemOne-compatible bridge that accepts `state` and `questions`, and returns `answers.effort.score` from 0 to 3.

```sh
D_EFFORT_CLASSIFIER=typesafe/jev-latest pi
```

No local service is required. `D_EFFORT_URL` is only for installations that already run a compatible bridge.

## How it chooses a level

The decision score maps across the active model's declared `thinkingLevelMap` keys whose values are not `null`. This respects provider-specific capability declarations, including DeepSeek's `max` tier. If the model has no level map, the extension uses pi's generic `low`, `medium`, `high`, and `max` levels. A model without reasoning support is skipped.

Set per-model mappings with `D_EFFORT_MODEL_MAP`, a JSON object keyed by `provider/modelId`, provider ID, or `*`. Each value is four levels corresponding to classifier scores 0, 1, 2, and 3. Unsupported entries are moved to the nearest declared level.

```sh
D_EFFORT_MODEL_MAP='{"openai/gpt-5.1":["low","medium","high","high"],"deepseek/example":["low","high","high","max"]}' pi
```

## Magpie ownership

For the `magpie` provider, this extension does not classify the turn. Magpie is the sole decision-maker, so other clients and agents using the same Magpie group keep the same `effort=auto` behavior. If a Magpie-compatible provider is configured under another provider ID, list it in `D_EFFORT_MAGPIE_PROVIDERS` (comma-separated).

Magpie's `decide=` URL is the integration point for a shared external classifier. Magpie does not expose a plugin registration API for new `decide` classifiers; gateway middleware is not the classifier extension point.

After each assistant message the extension reads Magpie's routing log (`~/.config/magpie/routing/<YYYY-MM-DD>.jsonl`) and shows what the gateway picked: `Magpie · high · tier 2` (tier is the classifier's 0–3 score), `Magpie · 直通 max` when the gateway passed Pi's effort through without judging, or `Magpie · gateway decides` when no routing line matched. Set `MAGPIE_ROUTING_DIR` if the routing log lives elsewhere.

## Commands and settings

- `/effort` — show state and current level
- `/effort off` — stop automatic changes for this session
- `/effort auto` — resume automatic selection
- `D_EFFORT_TIMEOUT_MS` — request timeout (default 1800 ms)
- `D_EFFORT_CLASSIFIER` — decision model as `provider/modelId` (required unless `D_EFFORT_URL` is set)
- `D_EFFORT_URL` — optional SystemOne-compatible bridge endpoint
- `D_EFFORT_MAGPIE_PROVIDERS` — provider IDs that remain Magpie-owned (default `magpie`)
- `D_EFFORT_MODEL_MAP` — per-model four-tier mapping
- `MAGPIE_ROUTING_DIR` — Magpie routing-log directory (default `~/.config/magpie/routing`)

When the classifier times out or returns an invalid response, the extension keeps the current level. It never silently lowers the level on failure.

## License

MIT © DuanZ
