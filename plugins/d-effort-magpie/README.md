# D-Effort for Magpie

This OpenCode provider plugin registers a Magpie System One classifier provider named `d-effort/router`. It forwards Magpie's `/systemone` requests to a shared classifier bridge: a local one at `http://127.0.0.1:18998` if this host runs it, otherwise the LAN bridge on the UG machine at `http://192.168.5.242:18998`.

## Install

```sh
magpie plugin add ./plugins/d-effort-magpie
magpie plugin login d-effort
```

Or install from npm:

```sh
magpie plugin add npm:@duanz/magpie-d-effort
```

One bridge serves several machines: machines that do not run the bridge themselves install the plugin and sign in, and the plugin finds the LAN bridge on its own. Set `D_EFFORT_BRIDGE_BASE` (for example `http://192.168.5.242:18998`) in Magpie's process environment to pin a bridge instead of probing.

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

By default the bridge listens on `127.0.0.1:18998`. To serve other machines set `CLASSIFIER_BRIDGE_BIND` to a reachable address (such as `0.0.0.0`) together with `CLASSIFIER_BRIDGE_ALLOW`, a comma-separated IP/CIDR allowlist (`127.0.0.1/32,192.168.5.0/24,10.7.0.0/24`). A non-loopback bind without an allowlist refuses to start; sources outside the allowlist get 403. Requests carry no authentication, so keep the bind on trusted networks. Upstream credentials come from the bridge's environment variables or key files; see `classifier-bridge.py` for the variables and default paths. Never bind it to a public interface without putting an authenticated gateway in front.

Run its tests with:

```sh
python3 -m unittest tests/test_classifier_bridge.py
```

## License

MIT © DuanZ
