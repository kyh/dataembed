import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { z } from "zod";

import type { PluginLoadErrorCode } from "./errors";
import { definePluginManifest } from "./manifest";

const base = {
  category: "views",
  description: "A test plugin.",
  icon: "table",
  name: "Test",
  tier: "default",
} as const;

const throwsCode = (code: PluginLoadErrorCode, define: () => void) =>
  assert.throws(define, { code, name: "PluginLoadError" });

describe("definePluginManifest", () => {
  test("a bad plugin or local id is invalid_manifest", () => {
    throwsCode("invalid_manifest", () => definePluginManifest({ ...base, id: "Bad_Id" }));
    throwsCode("invalid_manifest", () =>
      definePluginManifest({
        ...base,
        contributes: {
          samples: [{ description: "", icon: "database", id: "Sales", tables: [], title: "Sales" }],
        },
        id: "test",
      }),
    );
  });

  test("an empty when condition is invalid_manifest", () => {
    for (const when of [{ attributeTypes: [] }, { objects: [] }]) {
      throwsCode("invalid_manifest", () =>
        definePluginManifest({
          ...base,
          contributes: {
            panels: [{ icon: "table", id: "tab", slot: "record.tabs", title: "Tab", when }],
          },
          id: "test",
        }),
      );
    }
  });

  test("a bundled plugin's id never takes a workspace plugin's ws- prefix", () => {
    throwsCode("invalid_manifest", () => definePluginManifest({ ...base, id: "ws-pipeline" }));
  });

  test("a local id declared twice within a kind is duplicate_id; across kinds it isn't", () => {
    const panel = { icon: "table", id: "board", slot: "home.main", title: "Board" } as const;
    throwsCode("duplicate_id", () =>
      definePluginManifest({ ...base, contributes: { panels: [panel, panel] }, id: "test" }),
    );
    assert.doesNotThrow(() =>
      definePluginManifest({
        ...base,
        contributes: {
          panels: [panel],
          viewTypes: [
            {
              description: "A board",
              icon: "table",
              id: "board",
              options: z.object({}),
              title: "Board",
            },
          ],
        },
        id: "test",
      }),
    );
  });

  test("the result is frozen shallowly, and its zod schemas still parse and convert", () => {
    const options = z.object({ size: z.number().default(3) });
    const settings = z.object({ limit: z.number().int().default(5).meta({ title: "Limit" }) });
    const manifest = definePluginManifest({
      ...base,
      contributes: {
        panels: [{ icon: "table", id: "panel", options, slot: "home.main", title: "Panel" }],
      },
      id: "test",
      settings,
    });
    assert.ok(Object.isFrozen(manifest));
    assert.ok(Object.isFrozen(manifest.contributes));
    assert.ok(Object.isFrozen(manifest.contributes.panels));
    assert.ok(Object.isFrozen(manifest.secrets));
    assert.equal(Object.isFrozen(manifest.settings), false);
    assert.deepEqual(manifest.settings.parse({}), { limit: 5 });
    assert.deepEqual(options.parse({}), { size: 3 });
    assert.equal(z.toJSONSchema(manifest.settings, { io: "input" }).type, "object");
    assert.deepEqual(definePluginManifest({ ...base, id: "bare" }).settings.parse({}), {});
  });
});
