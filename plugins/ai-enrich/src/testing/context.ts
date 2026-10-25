import type { PluginContext } from "@repo/plugin-sdk/server";

const unavailable = () => Promise.reject(new Error("Not available in this test"));

/**
 * A `PluginContext` for unit tests: a fixed actor and workspace, no AI, pages that never load,
 * and every other service rejecting. Override the parts a test exercises.
 */
export const makeContext = (overrides: Partial<PluginContext> = {}): PluginContext => {
  const logged: string[] = [];
  const log = (message: string) => {
    logged.push(message);
  };
  return {
    actor: { id: "user-1", name: "Ada", type: "user" },
    ai: { model: () => Promise.resolve(null), modelId: () => Promise.resolve(null) },
    kv: { delete: unavailable, get: unavailable, set: unavailable },
    log: { error: log, info: log, warn: log },
    objects: { createAttribute: unavailable, get: unavailable, list: unavailable },
    pluginId: "ai-enrich",
    records: {
      create: unavailable,
      get: unavailable,
      getMany: unavailable,
      list: unavailable,
      setCells: unavailable,
      update: unavailable,
    },
    runs: { start: unavailable },
    secrets: { get: () => Promise.resolve(null) },
    settings: {},
    signal: new AbortController().signal,
    web: { fetchPage: () => Promise.resolve(null) },
    workspace: { id: "workspace-1", name: "Test" },
    ...overrides,
  };
};
