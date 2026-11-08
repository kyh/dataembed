import assert from "node:assert/strict";
import { describe, test } from "node:test";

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
  destructive: false,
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
  secrets: [],
  settings: { schema: {}, values: {} },
  state: "needs_configuration",
  stateMessage: null,
  tier: "default",
  ...overrides,
});

const readOnly: ObjectCapabilities = { canDelete: false, canInsert: false, canUpdate: false };
const writable: ObjectCapabilities = { canDelete: true, canInsert: true, canUpdate: true };

const ids = (plugins: BundledPluginInfo[]) => plugins.map((entry) => entry.id);

describe("pluginsNeedingSetup", () => {
  test("an object action counts only where the object allows what it requires", () => {
    const search = plugin("web-search", [action("web-search", "object", ["insert"])]);
    assert.deepEqual(ids(pluginsNeedingSetup([search], [], readOnly)), []);
    assert.deepEqual(ids(pluginsNeedingSetup([search], [], { ...readOnly, canInsert: true })), [
      "web-search",
    ]);
  });

  test("every required capability must be there", () => {
    const sync = plugin("sync", [action("sync", "object", ["insert", "update"])]);
    assert.deepEqual(ids(pluginsNeedingSetup([sync], [], { ...readOnly, canInsert: true })), []);
    assert.deepEqual(ids(pluginsNeedingSetup([sync], [], writable)), ["sync"]);
  });

  test("an object action that requires nothing counts on any object", () => {
    const report = plugin("report", [action("report", "object", [])]);
    assert.deepEqual(ids(pluginsNeedingSetup([report], [], readOnly)), ["report"]);
  });

  test("an object action for some attribute types counts only where the object has one", () => {
    // A plugin whose own fields aren't on the object, with an action for another type's fields.
    const fill = plugin("fill", [action("fill", "object", [], ["enrich/ai"])]);
    assert.deepEqual(ids(pluginsNeedingSetup([fill], [{ type: "text" }], writable)), []);
    assert.deepEqual(
      ids(pluginsNeedingSetup([fill], [{ type: "text" }, { type: "enrich/ai" }], writable)),
      ["fill"],
    );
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

  test("a plugin that's on but not working now counts, as its listed actions would fail", () => {
    const actions = [action("web-search", "object", ["insert"])];
    const down = plugin("down", actions, { state: "unavailable" });
    assert.deepEqual(ids(pluginsNeedingSetup([down], [], writable)), ["down"]);
  });
});
