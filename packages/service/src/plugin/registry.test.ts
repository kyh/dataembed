import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { fieldRef } from "@repo/contract/field/field-ref";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { DemoServerBinding } from "@repo/plugin-sdk/contributions/demos";
import type { PluginLoadErrorCode } from "@repo/plugin-sdk/errors";
import type { Contributes, PluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import type { PluginServerDefinition } from "@repo/plugin-sdk/server";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { createPluginRegistry, getPluginRegistry } from "./registry.ts";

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

const demo = {
  description: "Sales.",
  icon: "layout-template",
  id: "sales",
  tables: ["deals"],
  title: "Sales",
} as const;

const refuses = (code: PluginLoadErrorCode, build: () => void) => {
  assert.throws(build, { code, name: "PluginLoadError" });
};

const board = {
  description: "A board.",
  icon: "square-kanban",
  id: "board",
  options: z.object({ groupBy: fieldRef({ types: ["select"] }) }),
  title: "Board",
} as const;

describe("plugin registry", () => {
  test("loads all 10 bundled plugins in bundled order, once", () => {
    const { plugins } = getPluginRegistry();
    assert.deepEqual(
      [...plugins.keys()],
      BUNDLED_MANIFESTS.map((manifest) => manifest.id),
    );
    assert.equal(plugins.size, 11);
    assert.equal(getPluginRegistry(), getPluginRegistry());
  });

  test("two registries don't interfere, and the app's never sees a test type", () => {
    const first = registryWith([{ manifest: testManifest("zz-board", { viewTypes: [board] }) }]);
    const second = registryWith([]);
    assert.equal(first.viewTypes.get("zz-board/board")?.pluginId, "zz-board");
    assert.equal(second.viewTypes.has("zz-board/board"), false);
    assert.equal(getPluginRegistry().viewTypes.has("zz-board/board"), false);
  });

  test("is frozen shallowly, its demos too", () => {
    const registry = getPluginRegistry();
    assert.ok(Object.isFrozen(registry));
    assert.ok(Object.isFrozen(registry.demos));
  });
});

describe("plugin load errors", () => {
  test("invalid_manifest: a server entry built from another manifest, or none listed", () => {
    const listed = testManifest("zz-listed", {});
    const other = testManifest("zz-listed", {});
    refuses("invalid_manifest", () => {
      registryWith([{ manifest: listed, server: definePluginServer(other, {}) }]);
    });
    refuses("invalid_manifest", () => {
      createPluginRegistry([listed], {});
    });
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

    refuses("bad_settings_schema", () => {
      registryWith([{ manifest }]);
    });
  });

  test("bad_options_schema: panel options that don't parse {}; a nested or defaulted reference", () => {
    const panel = { icon: "box", id: "panel", place: "home", title: "Panel" } as const;
    refuses("bad_options_schema", () => {
      registryWith([
        {
          manifest: testManifest("zz-panel", {
            panels: [{ ...panel, options: z.object({ size: z.number() }) }],
          }),
        },
      ]);
    });
    refuses("bad_options_schema", () => {
      registryWith([
        {
          manifest: testManifest("zz-nested", {
            panels: [
              {
                ...panel,
                options: z.object({ inner: z.object({ field: fieldRef() }).optional() }),
              },
            ],
          }),
        },
      ]);
    });
    refuses("bad_options_schema", () => {
      registryWith([
        {
          manifest: testManifest("zz-defaulted", {
            panels: [{ ...panel, options: z.object({ field: fieldRef().default("name") }) }],
          }),
        },
      ]);
    });
  });

  test("a view type's options may require a field (no {} rule)", () => {
    const registry = registryWith([{ manifest: testManifest("zz-board", { viewTypes: [board] }) }]);
    assert.deepEqual(
      registry.viewTypes.get("zz-board/board")?.fieldRefs,
      new Map([["groupBy", { many: false, types: ["select"] }]]),
    );
  });

  test("duplicate_id: a plugin listed twice", () => {
    const plain = testManifest("zz-plain", {});
    refuses("duplicate_id", () => {
      registryWith([{ manifest: plain }, { manifest: plain }]);
    });
  });

  test("unbound_contribution: a declared demo of a plugin listed with no server entry", () => {
    refuses("unbound_contribution", () => {
      registryWith([
        {
          manifest: testManifest("zz-demo", {
            demos: [{ ...demo, tables: [] }],
          }),
        },
      ]);
    });
  });

  test("bad_demo: a template binding a table its demo doesn't declare, leaving a slot unfilled, or naming an unknown view type", () => {
    const manifest = testManifest("zz-demo", { demos: [demo] });

    const bound = (template: DemoServerBinding["template"]) =>
      registryWith([
        {
          manifest,
          server: definePluginServer(manifest, { demos: { sales: { sql: "", template } } }),
        },
      ]);

    const page = {
      body: {
        kind: "spec",
        spec: {
          data: { deals: { input: { object: { $object: "deal" } }, procedure: "records.list" } },
          root: { columns: [{ $field: "deal.amount" }], data: "deals", type: "recordTable" },
        },
      },
      icon: "layers",
      id: "pipeline",
      title: "Pipeline",
    };

    const template = (extra: JsonObject = {}) => ({
      bindings: { deal: "deals", "deal.amount": "amount" },
      document: {
        format: 1,
        plugins: [
          { description: "Deals", icon: "layers", id: "ws-deals", name: "Deals", pages: [page] },
        ],
        ...extra,
      },
    });

    assert.doesNotThrow(() => {
      bound(
        template({
          fields: [
            { field: { $field: "deal.amount" }, object: { $object: "deal" }, type: "currency" },
          ],
        }),
      );
    });
    refuses("bad_demo", () => {
      bound({ ...template(), bindings: { deal: "people", "deal.amount": "amount" } });
    });
    refuses("bad_demo", () => {
      bound({ ...template(), bindings: { deal: "deals" } });
    });
    refuses("bad_demo", () => {
      bound(
        template({
          views: [{ name: "Gantt", object: { $object: "deal" }, type: "zz-demo/gantt" }],
        }),
      );
    });
  });

  test("bad_action_input: an action input JSON Schema can't express", () => {
    const manifest = testManifest("zz-action", {});

    const withInput = (input: z.ZodObject) =>
      registryWith([
        {
          manifest,
          server: definePluginServer(manifest, {
            actions: {
              stamp: {
                description: "Stamps a date.",
                execute: async () => await Promise.resolve({ kind: "result" }),
                icon: "calendar-clock",
                input,
                target: "workspace",
                title: "Stamp",
              },
            },
          }),
        },
      ]);

    assert.doesNotThrow(() => withInput(z.object({ at: z.iso.date() })));
    refuses("bad_action_input", () => {
      withInput(z.object({ at: z.date() }));
    });
  });

  test("unknown_field_type: a `when` or a reference naming no registered type", () => {
    const tab = { icon: "box", id: "tab", place: "record.tabs", title: "Tab" } as const;
    refuses("unknown_field_type", () => {
      registryWith([
        {
          manifest: testManifest("zz-when", {
            panels: [{ ...tab, when: { fieldTypes: ["zz-missing/type"] } }],
          }),
        },
      ]);
    });
    refuses("unknown_field_type", () => {
      registryWith([
        {
          manifest: testManifest("zz-ref", {
            panels: [
              {
                ...tab,
                options: z.object({ field: fieldRef({ types: ["gauge"] }).optional() }),
              },
            ],
          }),
        },
      ]);
    });
    assert.doesNotThrow(() =>
      registryWith([
        {
          manifest: testManifest("zz-select", {
            panels: [{ ...tab, when: { fieldTypes: ["select"] } }],
          }),
        },
      ]),
    );
  });
});
