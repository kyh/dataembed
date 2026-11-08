import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";

import { agentCatalog, excludedOperations, procedureAt } from "./agent-catalog";

/**
 * Procedures whose outputs are still compile-time types (`type<T>()`): nothing checks them. The
 * plugins ones answer a bundled plugin's DTO; workspace plugins' are zod.
 */
const TYPED_ONLY: ReadonlySet<string> = new Set([
  "plugins.get",
  "plugins.list",
  "plugins.listActions",
  "plugins.runAction",
  "plugins.setEnabled",
  "plugins.setSecrets",
  "plugins.updateSettings",
  "records.create",
  "records.delete",
  "records.get",
  "records.list",
  "records.related",
  "records.search",
  "records.update",
  "records.updateMany",
]);

test("every output is one zod schema, which strips what a handler returns to what it declares", () => {
  const paths = [...agentCatalog(), ...excludedOperations()].map((entry) => entry.path);
  for (const path of paths) {
    const outputs = procedureAt(path)["~orpc"].outputSchemas ?? [];
    assert.equal(outputs.length, 1, path.join("."));
    assert.equal(
      outputs.every((schema) => schema instanceof z.ZodType),
      !TYPED_ONLY.has(path.join(".")),
      path.join("."),
    );
  }
});
