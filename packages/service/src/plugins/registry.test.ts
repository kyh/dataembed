import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import type { PluginServerApi } from "@repo/plugin-sdk/server";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { listRegisteredFieldTypes, registerFieldType } from "../crm/field-types";
import {
  createPluginRegistry,
  getPluginRegistry,
  PLUGIN_SERVERS,
  resolveFieldType,
} from "./registry";

/** The first-party plugins load together without collisions, and collisions are refused. */

const fakePlugin = (id: string, setup: (api: PluginServerApi) => void) =>
  definePluginServer(
    definePluginManifest({
      category: "productivity",
      defaultEnabled: false,
      description: "Test plugin",
      icon: "box",
      id,
      name: id,
      secrets: {},
      settings: {},
    }),
    setup,
  );

const noopAction = (id: string) => ({
  description: "Does nothing",
  execute: () => Promise.resolve({ kind: "result" as const }),
  icon: "box",
  id,
  input: z.object({}),
  target: "workspace" as const,
  title: id,
});

/** A plugin registering one field type. */
const withType = (pluginId: string, type: string) =>
  fakePlugin(pluginId, (api) => {
    api.fieldTypes.register({
      config: z.object({}),
      description: "Test type",
      filterVariant: "text",
      icon: "box",
      label: "Gauge",
      type,
    });
  });

describe("plugin registry", () => {
  test("loads every first-party plugin once, keyed by its manifest id", () => {
    const { plugins } = getPluginRegistry();
    assert.deepEqual(
      [...plugins.keys()],
      PLUGIN_SERVERS.map((definition) => definition.manifest.id),
    );
    assert.equal(getPluginRegistry(), getPluginRegistry());
  });

  test("registers plugin field types through the shared field-type registry", () => {
    const { plugins } = getPluginRegistry();
    for (const plugin of plugins.values()) {
      for (const type of plugin.fieldTypes) {
        const definition = resolveFieldType(type);
        assert.equal(definition?.pluginId, plugin.manifest.id);
        assert.equal(definition?.managedColumn, null, `${type} is overlay-only`);
        assert.ok(type.startsWith(`${plugin.manifest.id}/`), `${type} is namespaced`);
      }
    }
    const types = listRegisteredFieldTypes().map((definition) => definition.type);
    assert.equal(new Set(types).size, types.length);
  });

  test("refuses duplicate plugin ids", () => {
    const plugin = fakePlugin("zz-duplicate-plugin", () => null);
    assert.throws(() => createPluginRegistry([plugin, plugin]), /Duplicate plugin/u);
  });

  test("refuses duplicate action ids within a plugin", () => {
    const plugin = fakePlugin("zz-duplicate-action", (api) => {
      api.actions.register(noopAction("same"));
      api.actions.register(noopAction("same"));
    });
    assert.throws(() => createPluginRegistry([plugin]), /Duplicate action/u);
  });

  test("refuses a field type id that is already registered", () => {
    const fieldType = {
      config: z.object({}),
      description: "Test type",
      filterVariant: "text" as const,
      icon: "box",
      label: "Thing",
      type: "thing",
    };
    const plugin = fakePlugin("zz-duplicate-type", (api) => {
      api.fieldTypes.register(fieldType);
      api.fieldTypes.register(fieldType);
    });
    assert.throws(() => createPluginRegistry([plugin]), /already registered/u);
  });

  test("loading a plugin again replaces its field types; another plugin can't claim them", () => {
    createPluginRegistry([withType("zz-reloaded", "gauge")]);
    // A re-evaluated registry module loads the same plugin again.
    const reloaded = createPluginRegistry([withType("zz-reloaded", "gauge")]);
    assert.deepEqual(reloaded.plugins.get("zz-reloaded")?.fieldTypes, ["zz-reloaded/gauge"]);
    assert.equal(resolveFieldType("zz-reloaded/gauge")?.pluginId, "zz-reloaded");
    // The first-party plugins load again too (what the dev server does after an edit).
    assert.doesNotThrow(() => createPluginRegistry(PLUGIN_SERVERS));

    // Another plugin's load doesn't free them: the id is still taken.
    createPluginRegistry([withType("zz-other", "dial")]);
    const gauge = resolveFieldType("zz-reloaded/gauge");
    assert.ok(gauge);
    assert.throws(
      () => registerFieldType({ ...gauge, pluginId: "zz-other" }),
      /Field type "zz-reloaded\/gauge" is already registered\./u,
    );
  });
});
