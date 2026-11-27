import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { fieldRef } from "@repo/contract/field/field-ref";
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

  test("duplicate_id: a theme sharing its id with its plugin's panel", () => {
    refuses("duplicate_id", () => {
      registryWith([
        {
          manifest: testManifest("zz-both", {
            panels: [{ icon: "box", id: "dusk", place: "home", title: "Dusk" }],
            themes: [{ id: "dusk", theme: {}, title: "Dusk" }],
          }),
        },
      ]);
    });
  });

  test("unbound_contribution: a declared sample of a plugin listed with no server entry", () => {
    refuses("unbound_contribution", () => {
      registryWith([
        {
          manifest: testManifest("zz-sample", {
            samples: [{ ...sample, tables: [] }],
          }),
        },
      ]);
    });
  });

  test("bad_sample: a binding naming a table its sample doesn't declare, or an unknown view type", () => {
    const manifest = testManifest("zz-sample", { samples: [sample] });

    const bound = (binding: SampleServerBinding) =>
      registryWith([
        {
          manifest,
          server: definePluginServer(manifest, { samples: { sales: binding } }),
        },
      ]);

    assert.doesNotThrow(() => bound({ fields: { "deals.amount": { type: "currency" } }, sql: "" }));
    refuses("bad_sample", () => {
      bound({ fields: { "people.email": { type: "email" } }, sql: "" });
    });
    refuses("bad_sample", () => {
      bound({ objects: { people: { icon: "user" } }, sql: "" });
    });
    refuses("bad_sample", () => {
      bound({ sql: "", views: [{ name: "Gantt", table: "deals", type: "zz-sample/gantt" }] });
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
