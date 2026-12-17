# D-Effort for Magpie

This OpenCode provider plugin registers a real Magpie System One classifier provider named `d-effort/router`. It forwards Magpie's `/systemone` requests to the shared classifier bridge at `http://127.0.0.1:18998/bridge`.

## Install

```sh
magpie plugin add ./plugins/d-effort-magpie
magpie plugin login d-effort
```

For npm installation after publication:

```sh
magpie plugin add npm:@duanz/magpie-d-effort
```

The bridge must be running on the Magpie host. It uses SiliconFlow SemIf, OpenRouter, then local Decima according to its environment; see the bridge configuration in `classifier-bridge.py`. Set `D_EFFORT_BRIDGE_URL` in Magpie's process environment to use another bridge URL.

Use `d-effort/router` as the classifier of a routing group with `effort=auto`:

```sh
magpie group set 1214-dev classifier=d-effort/router
```

A Magpie group makes one decision for each client (Pi, Claude Code, OpenCode, and others). Pi's `@duanz/pi-d-effort` extension detects provider `magpie` and yields to this classifier, so a Pi request is not judged twice.

## Why this is a Magpie plugin

Magpie's Provider Plugin API accepts `decide: true` and a decision model marked `decides: true`. The plugin host routes System One calls to the provider plugin's own fetch. This plugin exposes exactly that interface; it is not a Gateway Middleware.

## Bridge operation

The package includes the bridge and its stdlib property tests. For a local service, run:

```sh
python3 classifier-bridge.py
```

By default the bridge listens on `127.0.0.1:18998`. Configure upstream credentials through the environment or the documented key files. Never bind it to a public interface without putting an authenticated gateway in front.

Run its tests with:

```sh
python3 -m unittest tests/test_classifier_bridge.py
```

## License

MIT © DuanZ
