import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { attributeRef } from "@repo/contract/crm/attribute-ref";
import type { SampleServerBinding } from "@repo/plugin-sdk/contributions/samples";
import type { PluginLoadErrorCode } from "@repo/plugin-sdk/errors";
import type { Contributes, PluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import type { PluginServerDefinition } from "@repo/plugin-sdk/server";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { createPluginRegistry, getPluginRegistry } from "./registry";

const testManifest = <const C extends Contributes>(id: string, contributes: C) =>
  definePluginManifest({
    category: "data",
    contributes,
    description: "A test plugin.",
    icon: "box",
    id,
    name: id,
    tier: "default",
  });

const registryWith = (
  plugins: readonly { manifest: PluginManifest; server?: PluginServerDefinition | null }[],
) =>
  createPluginRegistry(
    plugins.map((plugin) => plugin.manifest),
    Object.fromEntries(plugins.map((plugin) => [plugin.manifest.id, plugin.server ?? null])),
  );

const sample = {
  description: "Sales.",
  icon: "layout-template",
  id: "sales",
  tables: ["deals"],
  title: "Sales",
} as const;

const refuses = (code: PluginLoadErrorCode, build: () => void) =>
  assert.throws(build, { code, name: "PluginLoadError" });

const board = {
  description: "A board.",
  icon: "square-kanban",
  id: "board",
  options: z.object({ groupBy: attributeRef({ types: ["select"] }) }),
  title: "Board",
} as const;

describe("plugin registry", () => {
  test("loads all 12 bundled plugins in bundled order, once", () => {
    const { plugins } = getPluginRegistry();
    assert.deepEqual(
      [...plugins.keys()],
      BUNDLED_MANIFESTS.map((manifest) => manifest.id),
    );
    assert.equal(plugins.size, 12);
    assert.equal(getPluginRegistry(), getPluginRegistry());
  });

  test("two registries don't interfere, and the app's never sees a test type", () => {
    const first = registryWith([{ manifest: testManifest("zz-board", { viewTypes: [board] }) }]);
    const second = registryWith([]);
    assert.equal(first.viewTypes.get("zz-board/board")?.pluginId, "zz-board");
    assert.equal(second.viewTypes.has("zz-board/board"), false);
    assert.equal(getPluginRegistry().viewTypes.has("zz-board/board"), false);
  });

  test("is frozen shallowly, its samples too", () => {
    const registry = getPluginRegistry();
    assert.ok(Object.isFrozen(registry));
    assert.ok(Object.isFrozen(registry.samples));
  });
});

describe("plugin load errors", () => {
  test("invalid_manifest: a server entry built from another manifest, or none listed", () => {
    const listed = testManifest("zz-listed", {});
    const other = testManifest("zz-listed", {});
    refuses("invalid_manifest", () =>
      registryWith([{ manifest: listed, server: definePluginServer(other, () => null) }]),
    );
    refuses("invalid_manifest", () => createPluginRegistry([listed], {}));
  });

  test("bad_settings_schema: settings that don't parse {}", () => {
    const manifest = definePluginManifest({
      category: "data",
      description: "Needs a setting with no default.",
      icon: "box",
      id: "zz-settings",
      name: "zz-settings",
      settings: z.object({ token: z.string() }),
      tier: "default",
    });
    refuses("bad_settings_schema", () => registryWith([{ manifest }]));
  });

  test("bad_options_schema: panel options that don't parse {}; a nested or defaulted reference", () => {
    const panel = { icon: "box", id: "panel", slot: "home.main", title: "Panel" } as const;
    refuses("bad_options_schema", () =>
      registryWith([
        {
          manifest: testManifest("zz-panel", {
            panels: [{ ...panel, options: z.object({ size: z.number() }) }],
          }),
        },
      ]),
    );
    refuses("bad_options_schema", () =>
      registryWith([
        {
          manifest: testManifest("zz-nested", {
            panels: [
              {
                ...panel,
                options: z.object({ inner: z.object({ field: attributeRef() }).optional() }),
              },
            ],
          }),
        },
      ]),
    );
    refuses("bad_options_schema", () =>
      registryWith([
        {
          manifest: testManifest("zz-defaulted", {
            panels: [{ ...panel, options: z.object({ field: attributeRef().default("name") }) }],
          }),
        },
      ]),
    );
  });

  test("a view type's options may require a field (no {} rule)", () => {
    const registry = registryWith([{ manifest: testManifest("zz-board", { viewTypes: [board] }) }]);
    assert.deepEqual(
      registry.viewTypes.get("zz-board/board")?.attributeRefs,
      new Map([["groupBy", { many: false, types: ["select"] }]]),
    );
  });

  test("duplicate_id: a plugin listed twice, a full id twice, a bind twice, an action twice", () => {
    const plain = testManifest("zz-plain", {});
    refuses("duplicate_id", () => registryWith([{ manifest: plain }, { manifest: plain }]));
    const typed = testManifest("zz-typed", { samples: [sample] });
    const bindTwice = definePluginServer(typed, (api) => {
      api.samples.bind("sales", { sql: "" });
      api.samples.bind("sales", { sql: "" });
    });
    refuses("duplicate_id", () => registryWith([{ manifest: typed, server: bindTwice }]));
    const action = {
      description: "Does nothing.",
      execute: () => Promise.resolve({ kind: "result" as const }),
      icon: "box" as const,
      id: "noop",
      input: z.object({}),
      target: "workspace" as const,
      title: "Noop",
    };
    const twice = definePluginServer(plain, (api) => {
      api.actions.register(action);
      api.actions.register(action);
    });
    refuses("duplicate_id", () => registryWith([{ manifest: plain, server: twice }]));
  });

  test("unbound_contribution: a declared sample no server binds", () => {
    refuses("unbound_contribution", () =>
      registryWith([
        {
          manifest: testManifest("zz-sample", {
            samples: [{ ...sample, tables: [] }],
          }),
        },
      ]),
    );
  });

  test("bad_sample: a binding naming a table its sample doesn't declare, or an unknown view type", () => {
    const manifest = testManifest("zz-sample", { samples: [sample] });
    const bound = (binding: SampleServerBinding) =>
      registryWith([
        {
          manifest,
          server: definePluginServer(manifest, (api) => api.samples.bind("sales", binding)),
        },
      ]);
    assert.doesNotThrow(() => bound({ fields: { "deals.amount": { type: "currency" } }, sql: "" }));
    refuses("bad_sample", () => bound({ fields: { "people.email": { type: "email" } }, sql: "" }));
    refuses("bad_sample", () => bound({ objects: { people: { icon: "user" } }, sql: "" }));
    refuses("bad_sample", () =>
      bound({ sql: "", views: [{ name: "Gantt", table: "deals", type: "zz-sample/gantt" }] }),
    );
  });

  test("undeclared_binding: a bind of an id the manifest doesn't declare", () => {
    const listed = testManifest("zz-undeclared", { samples: [sample] });
    const binding = testManifest("zz-undeclared", { samples: [{ ...sample, id: "pipeline" }] });
    // The listed manifest, with a setup typed against one declaring another sample.
    const server = {
      manifest: listed,
      setup: definePluginServer(binding, (api) => api.samples.bind("pipeline", { sql: "" })).setup,
    };
    refuses("undeclared_binding", () => registryWith([{ manifest: listed, server }]));
  });

  test("unknown_field_type: a `when` or a reference naming no registered type", () => {
    const tab = { icon: "box", id: "tab", slot: "record.tabs", title: "Tab" } as const;
    refuses("unknown_field_type", () =>
      registryWith([
        {
          manifest: testManifest("zz-when", {
            panels: [{ ...tab, when: { attributeTypes: ["zz-missing/type"] } }],
          }),
        },
      ]),
    );
    refuses("unknown_field_type", () =>
      registryWith([
        {
          manifest: testManifest("zz-ref", {
            panels: [
              {
                ...tab,
                options: z.object({ field: attributeRef({ types: ["gauge"] }).optional() }),
              },
            ],
          }),
        },
      ]),
    );
    assert.doesNotThrow(() =>
      registryWith([
        {
          manifest: testManifest("zz-select", {
            panels: [{ ...tab, when: { attributeTypes: ["select"] } }],
          }),
        },
      ]),
    );
  });
});
