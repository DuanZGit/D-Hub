const ID = "d-effort";

// Magpie treats this OpenCode provider plugin as a native System One decision provider.
// It forwards classifier requests to the shared bridge, so every agent using a group
// with classifier=d-effort/router receives the same routing decision.
export const DEffortMagpie = async () => ({
  config: async (cfg) => {
    cfg.provider ??= {};
    cfg.provider[ID] = {
      name: "D-Effort",
      api: "http://127.0.0.1:18998/v1",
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
  loader: async () => ({
    apiKey: "local-bridge",
    baseURL: "http://127.0.0.1:18998/v1",
    async fetch(_url, init) {
      const endpoint = process.env.D_EFFORT_BRIDGE_URL ?? "http://127.0.0.1:18998/bridge";
      return fetch(endpoint, {
        method: init.method ?? "POST",
        headers: { "content-type": "application/json" },
        body: init.body,
        signal: init.signal,
      });
    },
  }),
});
