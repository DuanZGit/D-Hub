# D-Effort for Magpie

This OpenCode provider plugin registers a Magpie System One classifier provider named `d-effort/router`. It forwards Magpie's `/systemone` requests to the shared classifier bridge at `http://127.0.0.1:18998/bridge`.

## Install

```sh
magpie plugin add ./plugins/d-effort-magpie
magpie plugin login d-effort
```

Or install from npm:

```sh
magpie plugin add npm:@duanz/magpie-d-effort
```

The bridge must be running on the Magpie host. By default it tries SiliconFlow SemIf, then OpenRouter, then local Decima in order; see `classifier-bridge.py` for configuration. Set `D_EFFORT_BRIDGE_URL` in Magpie's process environment to use another bridge URL.

Use `d-effort/router` as the classifier of a routing group with `effort=auto`:

```sh
magpie group set 1214-dev classifier=d-effort/router
```

A Magpie group makes one decision for each client (Pi, Claude Code, OpenCode, and others). Pi's `@duanz/pi-d-effort` extension detects provider `magpie` and yields to this classifier, so a Pi request is not judged twice.

## Plugin interface

Magpie's Provider Plugin API accepts `decide: true` and a decision model marked `decides: true`. The plugin host routes System One calls to the provider plugin's own fetch. This plugin implements that interface; it is not a Gateway Middleware.

## Bridge operation

The package includes the bridge and its stdlib property tests. For a local service, run:

```sh
python3 classifier-bridge.py
```

By default the bridge listens on `127.0.0.1:18998`. Upstream credentials come from the bridge's environment variables or key files; see `classifier-bridge.py` for the variables and default paths. Never bind it to a public interface without putting an authenticated gateway in front.

Run its tests with:

```sh
python3 -m unittest tests/test_classifier_bridge.py
```

## License

MIT © DuanZ
