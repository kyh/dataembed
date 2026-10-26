import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { PluginActionInfo, PluginInfo } from "@repo/contract/plugin/plugin-schema";

import type { ObjectCapabilities } from "./plugins-needing-setup";
import { pluginsNeedingSetup } from "./plugins-needing-setup";

const attribute = (id: string, type: string): Attribute => ({
  columnName: null,
  config: {},
  description: null,
  drift: "ok",
  id,
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: id,
  objectId: "o",
  pgType: null,
  position: 0,
  slug: id,
  storage: "overlay",
  type,
});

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
  readOnly: false,
  requires,
  target,
  title: "Act",
});

const plugin = (
  id: string,
  actions: PluginActionInfo[],
  overrides: Partial<PluginInfo> = {},
): PluginInfo => ({
  actions,
  category: "data",
  description: "",
  enabled: true,
  fieldTypes: [],
  icon: "search",
  id,
  name: id,
  secrets: [],
  settings: [],
  status: "needs_configuration",
  statusMessage: null,
  ...overrides,
});

const readOnly: ObjectCapabilities = { canDelete: false, canInsert: false, canUpdate: false };
const writable: ObjectCapabilities = { canDelete: true, canInsert: true, canUpdate: true };

const ids = (plugins: PluginInfo[]) => plugins.map((entry) => entry.id);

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
    assert.deepEqual(ids(pluginsNeedingSetup([fill], [attribute("name", "text")], writable)), []);
    assert.deepEqual(
      ids(
        pluginsNeedingSetup(
          [fill],
          [attribute("name", "text"), attribute("summary", "enrich/ai")],
          writable,
        ),
      ),
      ["fill"],
    );
  });

  test("a plugin whose fields the object has counts whatever the object allows", () => {
    const enrich = plugin("ai-enrich", [action("ai-enrich", "object", ["update"])]);
    assert.deepEqual(
      ids(pluginsNeedingSetup([enrich], [attribute("summary", "ai-enrich/ai")], readOnly)),
      ["ai-enrich"],
    );
  });

  test("actions on records or attributes alone don't count", () => {
    const columns = plugin("columns", [action("columns", "attribute", [])]);
    assert.deepEqual(ids(pluginsNeedingSetup([columns], [], writable)), []);
  });

  test("plugins that are ready or turned off don't need setup", () => {
    const actions = [action("web-search", "object", ["insert"])];
    const ready = plugin("ready", actions, { status: "ready" });
    const off = plugin("off", actions, { enabled: false });
    assert.deepEqual(ids(pluginsNeedingSetup([ready, off], [], writable)), []);
  });
});
