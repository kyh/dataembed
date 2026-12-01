import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { z } from "zod";

import { getPluginRegistry } from "../plugin/registry.ts";
import { describeViewType } from "./view-types.ts";

describe("view types", () => {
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
        .parse(described.options).properties.groupBy["x-dataembed-field"],
      { types: ["select"] },
    );
  });
});
