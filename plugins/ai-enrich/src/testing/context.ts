import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { PluginContext } from "@repo/plugin-sdk/server";
import { makePluginContext } from "@repo/plugin-sdk/testing";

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

/** The SDK's test context (`makePluginContext`) as ai-enrich, with kv in memory. */
export const makeContext = (overrides: Partial<PluginContext> = {}): PluginContext =>
  makePluginContext<Record<never, never>>({ kv: memoryKv(), pluginId: "ai-enrich", ...overrides });
