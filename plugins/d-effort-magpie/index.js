const ID = "d-effort";

const LOOPBACK_BASE = "http://127.0.0.1:18998";
// UG 上的桥监听局域网，ROG/其他机器同步到本插件后靠这个地址判档
const LAN_FALLBACK_BASE = "http://192.168.5.242:18998";

const trimBase = (value) => value.replace(/\/+$/, "");

async function reachable(base) {
  try {
    const res = await fetch(`${base}/stats`, { signal: AbortSignal.timeout(400) });
    return res.ok;
  } catch {
    return false;
  }
}

let resolvedBase;

// 先试本机回环，再试局域网里的 UG 桥；都没起来时也指向 UG（它之后起来就能用）
function bridgeBase() {
  const override = process.env.D_EFFORT_BRIDGE_BASE;
  if (override) return Promise.resolve(trimBase(override));
  resolvedBase ??= (async () => {
    if (await reachable(LOOPBACK_BASE)) return LOOPBACK_BASE;
    return LAN_FALLBACK_BASE;
  })();
  return resolvedBase;
}

// Magpie treats this OpenCode provider plugin as a native System One decision provider.
// It forwards classifier requests to the shared bridge, so every agent using a group
// with classifier=d-effort/router receives the same routing decision.
export const DEffortMagpie = async () => ({
  config: async (cfg) => {
    const base = await bridgeBase();
    cfg.provider ??= {};
    cfg.provider[ID] = {
      name: "D-Effort",
      api: `${base}/v1`,
      npm: "@ai-sdk/openai-compatible",
      decide: true,
      models: {
        router: {
          name: "D-Effort Router",
          decides: true,
          limit: { context: 1048576, output: 0 },
        },
      },
    };
  },
  auth: {
    provider: ID,
    single: true,
    methods: [{
      type: "api",
      label: "Local classifier bridge",
      keyless: true,
      authorize: async () => ({ type: "success", key: "local-bridge" }),
    }],
  },
  models: async ({ provider }) => provider.models,
  loader: async () => {
    const base = await bridgeBase();
    return {
      apiKey: "local-bridge",
      baseURL: `${base}/v1`,
      async fetch(_url, init) {
        const endpoint = process.env.D_EFFORT_BRIDGE_URL ?? `${base}/bridge`;
        return fetch(endpoint, {
          method: init.method ?? "POST",
          headers: { "content-type": "application/json" },
          body: init.body,
          signal: init.signal,
        });
      },
    };
  },
});
