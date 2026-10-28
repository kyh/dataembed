import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { PluginContext } from "@repo/plugin-sdk/server";

const unavailable = () => Promise.reject(new Error("Not available in this test"));
const ignore = () => null;

/** Plugin kv kept in memory. */
const memoryKv = (): PluginContext["kv"] => {
  const store = new Map<string, JsonValue>();
  return {
    delete: (key) => {
      store.delete(key);
      return Promise.resolve();
    },
    get: (key) => Promise.resolve(store.get(key) ?? null),
    set: (key, value) => {
      store.set(key, value);
      return Promise.resolve();
    },
  };
};

/**
 * A `PluginContext` for unit tests: a fixed actor and workspace, no AI, kv in memory, pages that
 * never load, and every other service rejecting. Override the parts a test exercises.
 */
export const makeContext = (overrides: Partial<PluginContext> = {}): PluginContext => ({
  actor: { id: "user-1", name: "Ada", type: "user" },
  ai: { model: () => Promise.resolve(null), modelId: () => Promise.resolve(null) },
  kv: memoryKv(),
  log: { error: ignore, info: ignore, warn: ignore },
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
});
