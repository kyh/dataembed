import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ObjectCapability, WriteAccess } from "@repo/contract/object/object-schema";
import type { BundledPluginInfo, PluginActionInfo } from "@repo/contract/plugin/plugin-schema";

import type { ObjectCapabilities } from "./plugins-needing-setup";
import { pluginsNeedingSetup } from "./plugins-needing-setup";

const action = (
  pluginId: string,
  target: PluginActionInfo["target"],
  requires: PluginActionInfo["requires"],
  attributeTypes: string[] = [],
): PluginActionInfo => ({
  attributeTypes,
  description: "",
  icon: "search",
  id: `${pluginId}-${target}`,
  input: {},
  pluginId,
  requires,
  target,
  title: "Act",
});

const plugin = (
  id: string,
  actions: PluginActionInfo[],
  overrides: Partial<BundledPluginInfo> = {},
): BundledPluginInfo => ({
  actions,
  category: "data",
  contributions: [],
  description: "",
  followsDefault: true,
  icon: "search",
  id,
  name: id,
  origin: "bundled",
  settings: { schema: {}, values: {} },
  state: "needs_configuration",
  stateMessage: null,
  tier: "default",
  ...overrides,
});

const allowing = (...writes: ObjectCapability[]): ObjectCapabilities => {
  const answer = (write: ObjectCapability): WriteAccess =>
    writes.includes(write)
      ? { allowed: true }
      : { allowed: false, message: "Not granted.", reason: "not_permitted" };
  return {
    labelPlural: "Companies",
    writeAccess: { delete: answer("delete"), insert: answer("insert"), update: answer("update") },
  };
};

const readOnly = allowing();
const writable = allowing("delete", "insert", "update");

const ids = (plugins: BundledPluginInfo[]) => plugins.map((entry) => entry.id);

describe("pluginsNeedingSetup", () => {
  test("an object action counts where the object is offered it (actionOfferProblem)", () => {
    const search = plugin("web-search", [action("web-search", "object", ["insert"])]);
    assert.deepEqual(ids(pluginsNeedingSetup([search], [], readOnly)), []);
    assert.deepEqual(ids(pluginsNeedingSetup([search], [], allowing("insert"))), ["web-search"]);
  });

  test("a plugin whose fields the object has counts whatever the object allows", () => {
    const enrich = plugin("ai-enrich", [action("ai-enrich", "object", ["update"])]);
    assert.deepEqual(ids(pluginsNeedingSetup([enrich], [{ type: "ai-enrich/ai" }], readOnly)), [
      "ai-enrich",
    ]);
  });

  test("actions on records or attributes alone don't count", () => {
    const columns = plugin("columns", [action("columns", "attribute", [])]);
    assert.deepEqual(ids(pluginsNeedingSetup([columns], [], writable)), []);
  });

  test("plugins that are ready or turned off don't need setup, reading their state", () => {
    const actions = [action("web-search", "object", ["insert"])];
    const ready = plugin("ready", actions, { state: "enabled" });
    const off = plugin("off", actions, { state: "disabled" });
    assert.deepEqual(ids(pluginsNeedingSetup([ready, off], [], writable)), []);
  });
});
