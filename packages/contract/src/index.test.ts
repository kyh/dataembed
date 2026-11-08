import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";

import { agentCatalog, excludedOperations, procedureAt } from "./agent-catalog";

/**
 * Namespaces some of whose outputs are still compile-time types (`type<T>()`): nothing checks
 * those. Procedures added to them since declare zod outputs like everyone else's.
 */
const TYPED_ONLY_NAMESPACES: ReadonlySet<string> = new Set(["plugins", "records"]);

test("every output is one zod schema, which strips what a handler returns to what it declares", () => {
  const paths = [...agentCatalog(), ...excludedOperations()].map((entry) => entry.path);
  const typedOnly = new Set<string>();
  for (const path of paths) {
    const [namespace] = path;
    const outputs = procedureAt(path)["~orpc"].outputSchemas ?? [];
    assert.equal(outputs.length, 1, path.join("."));
    const zod = outputs.every((schema) => schema instanceof z.ZodType);
    if (!zod) {
      typedOnly.add(namespace);
    }
    assert.ok(zod || TYPED_ONLY_NAMESPACES.has(namespace), path.join("."));
  }
  assert.deepEqual(typedOnly, TYPED_ONLY_NAMESPACES);
});
