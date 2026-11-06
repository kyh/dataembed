import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { BUNDLED_SERVERS } from "@repo/bundled-plugins/server";
import { attributeRef } from "@repo/contract/crm/attribute-ref";
import type { Contributes } from "@repo/plugin-sdk/manifest";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

import { createPluginRegistry, getPluginRegistry } from "../plugins/registry";
import { describeViewType } from "./view-types";

/** View types as the registry resolves them, from their declarations' options. */

const coreFields = BUNDLED_MANIFESTS.find((manifest) => manifest.id === "core-fields");
assert.ok(coreFields);

const withViewTypes = (viewTypes: NonNullable<Contributes["viewTypes"]>) =>
  createPluginRegistry(
    [
      coreFields,
      definePluginManifest({
        category: "views",
        contributes: { viewTypes },
        description: "Test views.",
        icon: "table",
        id: "test-views",
        name: "Test views",
        tier: "default",
      }),
    ],
    { "core-fields": BUNDLED_SERVERS["core-fields"], "test-views": null },
  );

const viewType = (options: z.ZodObject) => ({
  description: "A test view.",
  icon: "table" as const,
  id: "grid",
  options,
  title: "Grid",
});

describe("view types", () => {
  test("a view type's options may require a field: unlike a panel's, they needn't parse {}", () => {
    const registry = withViewTypes([
      viewType(z.object({ groupBy: attributeRef({ types: ["select"] }) })),
    ]);
    const grid = registry.viewTypes.get("test-views/grid");
    assert.ok(grid);
    assert.deepEqual(grid.optionsSchema.required, ["groupBy"]);
    assert.deepEqual(grid.attributeRefs.get("groupBy"), { many: false, types: ["select"] });
  });

  test("a reference nested in an option, or a single one with a default, is refused", () => {
    assert.throws(
      () => withViewTypes([viewType(z.object({ nested: z.object({ by: attributeRef() }) }))]),
      { code: "bad_options_schema", name: "PluginLoadError" },
    );
    assert.throws(
      () => withViewTypes([viewType(z.object({ by: attributeRef().default("name") }))]),
      { code: "bad_options_schema", name: "PluginLoadError" },
    );
  });

  test("agents get each type with its options' JSON Schema, references marked", () => {
    const registry = getPluginRegistry();
    const board = registry.viewTypes.get("kanban/board");
    const table = registry.viewTypes.get("table");
    assert.ok(board && table);
    assert.deepEqual(describeViewType(table), {
      description: table.declaration.description,
      options: table.optionsSchema,
      title: "Table",
      type: "table",
    });
    const described = describeViewType(board);
    assert.equal(described.type, "kanban/board");
    assert.equal(described.title, "Board");
    assert.deepEqual(described.options.required, ["groupBy"]);
    assert.deepEqual(
      z
        .object({ properties: z.object({ groupBy: z.record(z.string(), z.unknown()) }) })
        .parse(described.options).properties.groupBy["x-dataembed-attribute"],
      { types: ["select"] },
    );
  });
});
