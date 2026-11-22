import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ObjectCapability, WriteAccess } from "@repo/contract/object/object-schema";
import type { BundledPluginInfo } from "@repo/contract/plugin/plugin-schema";
import type { PluginActionInfo } from "@repo/contract/action/action-schema";

import type { ObjectCapabilities, PluginNeedingSetup } from "./plugins-needing-setup";
import { pluginsNeedingSetup } from "./plugins-needing-setup";

const NO_AI = "AI isn't available on this deployment yet.";

const action = (
  pluginId: string,
  target: PluginActionInfo["target"],
  requires: PluginActionInfo["requires"],
) =>
  ({
    description: "",
    icon: "search",
    id: `${pluginId}-${target}`,
    input: {},
    pluginId,
    requires,
    target,
    title: "Act",
  }) satisfies PluginActionInfo;

const plugin = (
  id: string,
  actions: PluginActionInfo[],
  overrides: Partial<BundledPluginInfo> = {},
) =>
  ({
    actions,
    category: "data",
    contributions: [],
    description: "",
    icon: "search",
    id,
    name: id,
    origin: "bundled",
    settings: { schema: {}, values: {} },
    status: { byDefault: true, reason: NO_AI, state: "needs_configuration" },
    tier: "default",
    ...overrides,
  }) satisfies BundledPluginInfo;

const allowing = (...writes: ObjectCapability[]) => {
  const answer = (write: ObjectCapability) =>
    (writes.includes(write)
      ? { allowed: true }
      : { allowed: false, message: "Not granted.", reason: "not_permitted" }) satisfies WriteAccess;

  return {
    labelPlural: "Companies",
    writeAccess: { delete: answer("delete"), insert: answer("insert"), update: answer("update") },
  } satisfies ObjectCapabilities;
};

const readOnly = allowing();
const writable = allowing("delete", "insert", "update");

const ids = (plugins: PluginNeedingSetup[]) => plugins.map((entry) => entry.id);

describe("pluginsNeedingSetup", () => {
  test("an object action counts where the object is offered it (actionOfferProblem)", () => {
    const search = plugin("web-search", [action("web-search", "object", ["insert"])]);
    assert.deepEqual(ids(pluginsNeedingSetup([search], readOnly)), []);
    assert.deepEqual(pluginsNeedingSetup([search], allowing("insert")), [
      { icon: "search", id: "web-search", name: "web-search", reason: NO_AI },
    ]);
  });

  test("actions on a field or on records count too, where the object is offered them", () => {
    const column = plugin("column", [action("column", "field", ["update"])]);
    const selection = plugin("selection", [action("selection", "records", ["update"])]);
    assert.deepEqual(ids(pluginsNeedingSetup([column, selection], writable)), [
      "column",
      "selection",
    ]);
    assert.deepEqual(ids(pluginsNeedingSetup([column, selection], readOnly)), []);
  });

  test("a workspace action alone doesn't count", () => {
    const tidy = plugin("tidy", [action("tidy", "workspace", [])]);
    assert.deepEqual(ids(pluginsNeedingSetup([tidy], writable)), []);
  });

  test("plugins that are ready or turned off don't need setup, reading their state", () => {
    const actions = [action("web-search", "object", ["insert"])];
    const ready = plugin("ready", actions, { status: { byDefault: true, state: "enabled" } });
    const off = plugin("off", actions, { status: { state: "disabled" } });
    assert.deepEqual(ids(pluginsNeedingSetup([ready, off], writable)), []);
  });
});
