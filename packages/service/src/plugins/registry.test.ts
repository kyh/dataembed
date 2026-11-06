import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { BUNDLED_SERVERS } from "@repo/bundled-plugins/server";
import { attributeRef } from "@repo/contract/crm/attribute-ref";
import { CORE_ATTRIBUTE_TYPES } from "@repo/contract/crm/attribute-schema";
import type { PluginLoadErrorCode } from "@repo/plugin-sdk/errors";
import type { Contributes, PluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import type { PluginServerDefinition } from "@repo/plugin-sdk/server";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { createPluginRegistry, getPluginRegistry, registeredFieldType } from "./registry";

/** The bundled plugins load together; what the compiler can't see is refused, each by its code. */

const coreFields = BUNDLED_MANIFESTS.find((manifest) => manifest.id === "core-fields");
assert.ok(coreFields);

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

/** A registry of core-fields (for the core types) and the plugins given, with their servers. */
const registryWith = (
  plugins: readonly { manifest: PluginManifest; server?: PluginServerDefinition | null }[],
) =>
  createPluginRegistry(
    [coreFields, ...plugins.map((plugin) => plugin.manifest)],
    Object.fromEntries([
      ["core-fields", BUNDLED_SERVERS["core-fields"]],
      ...plugins.map((plugin) => [plugin.manifest.id, plugin.server ?? null] as const),
    ]),
  );

const refuses = (code: PluginLoadErrorCode, build: () => void) =>
  assert.throws(build, { code, name: "PluginLoadError" });

const score = {
  description: "A score.",
  filterVariant: "number",
  icon: "star",
  id: "score",
  label: "Score",
  storage: "overlay",
} as const;

describe("plugin registry", () => {
  test("loads all 13 bundled plugins in bundled order, once", () => {
    const { plugins } = getPluginRegistry();
    assert.deepEqual(
      [...plugins.keys()],
      BUNDLED_MANIFESTS.map((manifest) => manifest.id),
    );
    assert.equal(plugins.size, 13);
    assert.equal(getPluginRegistry(), getPluginRegistry());
  });

  test("holds the 15 core field types under core-fields, and the AI field as an overlay type", () => {
    const { fieldTypes } = getPluginRegistry();
    assert.deepEqual([...fieldTypes.keys()], [...CORE_ATTRIBUTE_TYPES, "ai-enrich/ai"]);
    for (const type of CORE_ATTRIBUTE_TYPES) {
      assert.equal(fieldTypes.get(type)?.pluginId, "core-fields", type);
    }
    const ai = registeredFieldType("ai-enrich/ai");
    assert.equal(ai?.managedColumn, null);
    assert.equal(ai?.cellAction, "run-cells");
    assert.equal(ai?.pluginName, "AI fields");
    assert.equal(registeredFieldType("ai-enrich/missing"), null);
  });

  test("two registries don't interfere, and the app's never sees a test type", () => {
    const gauge = testManifest("zz-gauge", { fieldTypes: [{ ...score, id: "gauge" }] });
    const first = registryWith([
      {
        manifest: gauge,
        server: definePluginServer(gauge, (api) => api.fieldTypes.bind("gauge", {})),
      },
    ]);
    const second = registryWith([]);
    assert.equal(first.fieldTypes.get("zz-gauge/gauge")?.pluginId, "zz-gauge");
    assert.equal(second.fieldTypes.has("zz-gauge/gauge"), false);
    assert.equal(registeredFieldType("zz-gauge/gauge"), null);
  });

  test("is frozen shallowly, and its schemas still parse and convert after load", () => {
    const registry = getPluginRegistry();
    assert.ok(Object.isFrozen(registry));
    assert.ok(Object.isFrozen(registry.templates));
    assert.ok(Object.isFrozen(registry.eventHandlers["record.created"]));
    for (const { manifest } of registry.plugins.values()) {
      assert.ok(Object.isFrozen(manifest), manifest.id);
      assert.equal(manifest.settings.safeParse({}).success, true, manifest.id);
      assert.doesNotThrow(() => z.toJSONSchema(manifest.settings, { io: "input" }), manifest.id);
    }
    const ai = registry.fieldTypes.get("ai-enrich/ai")?.pluginConfig;
    assert.ok(ai);
    assert.equal(ai.safeParse({ prompt: "Summarize" }).success, true);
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
    const board = testManifest("zz-board", {
      viewTypes: [
        {
          description: "A board.",
          icon: "square-kanban",
          id: "board",
          options: z.object({ groupBy: attributeRef({ types: ["select"] }) }),
          title: "Board",
        },
      ],
    });
    const registry = registryWith([{ manifest: board }]);
    assert.deepEqual(
      registry.viewTypes.get("zz-board/board")?.attributeRefs,
      new Map([["groupBy", { many: false, types: ["select"] }]]),
    );
  });

  test("duplicate_id: a plugin listed twice, a full id twice, a bind twice, an action twice", () => {
    const plain = testManifest("zz-plain", {});
    refuses("duplicate_id", () => registryWith([{ manifest: plain }, { manifest: plain }]));
    const typed = testManifest("zz-typed", { fieldTypes: [score] });
    const bindTwice = definePluginServer(typed, (api) => {
      api.fieldTypes.bind("score", {});
      api.fieldTypes.bind("score", {});
    });
    refuses("duplicate_id", () => registryWith([{ manifest: typed, server: bindTwice }]));
    const action = {
      description: "Does nothing.",
      execute: () => Promise.resolve({ kind: "result" as const }),
      icon: "box",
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

  test("core_only: a plugin that isn't core declaring column storage", () => {
    const column = testManifest("zz-column", {
      fieldTypes: [{ ...score, storage: { column: "numeric" } }],
    });
    refuses("core_only", () =>
      registryWith([
        {
          manifest: column,
          server: definePluginServer(column, (api) => api.fieldTypes.bind("score", {})),
        },
      ]),
    );
  });

  test("unbound_contribution: a declared field type or template no server binds", () => {
    refuses("unbound_contribution", () =>
      registryWith([{ manifest: testManifest("zz-unbound", { fieldTypes: [score] }) }]),
    );
    refuses("unbound_contribution", () =>
      registryWith([
        {
          manifest: testManifest("zz-template", {
            templates: [{ description: "Sales.", id: "sales", objects: [], title: "Sales" }],
          }),
        },
      ]),
    );
  });

  test("undeclared_binding: a bind of an id the manifest doesn't declare", () => {
    const listed = testManifest("zz-undeclared", { fieldTypes: [score] });
    const binding = testManifest("zz-undeclared", { fieldTypes: [{ ...score, id: "gauge" }] });
    // The listed manifest, with a setup typed against one declaring another type.
    const server = {
      manifest: listed,
      setup: definePluginServer(binding, (api) => api.fieldTypes.bind("gauge", {})).setup,
    };
    refuses("undeclared_binding", () => registryWith([{ manifest: listed, server }]));
  });

  test("unknown_action: a cell action its plugin doesn't register", () => {
    const manifest = testManifest("zz-cells", {
      fieldTypes: [{ ...score, cellAction: "compute" }],
    });
    refuses("unknown_action", () =>
      registryWith([
        {
          manifest,
          server: definePluginServer(manifest, (api) => api.fieldTypes.bind("score", {})),
        },
      ]),
    );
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

  test("the bundled servers are listed for every bundled plugin", () => {
    assert.deepEqual(
      Object.keys(BUNDLED_SERVERS).toSorted(),
      BUNDLED_MANIFESTS.map((manifest) => manifest.id).toSorted(),
    );
  });
});
