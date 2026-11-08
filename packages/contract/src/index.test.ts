import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";

import { agentCatalog, excludedOperations, procedureAt } from "./agent-catalog";

/** Namespaces whose outputs are still compile-time types (`type<T>()`): nothing checks them. */
const TYPED_ONLY_NAMESPACES: ReadonlySet<string> = new Set(["plugins", "records"]);

test("every output is one zod schema, which strips what a handler returns to what it declares", () => {
  const paths = [...agentCatalog(), ...excludedOperations()].map((entry) => entry.path);
  for (const path of paths) {
    const [namespace] = path;
    const outputs = procedureAt(path)["~orpc"].outputSchemas ?? [];
    assert.equal(outputs.length, 1, path.join("."));
    assert.equal(
      outputs.every((schema) => schema instanceof z.ZodType),
      !TYPED_ONLY_NAMESPACES.has(namespace),
      path.join("."),
    );
  }
});
