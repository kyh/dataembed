import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";

import { agentCatalog, excludedOperations, procedureAt } from "./agent-catalog";

test("every output is one zod schema, which strips what a handler returns to what it declares", () => {
  const paths = [...agentCatalog(), ...excludedOperations()].map((entry) => entry.path);
  for (const path of paths) {
    const outputs = procedureAt(path)["~orpc"].outputSchemas ?? [];
    assert.equal(outputs.length, 1, path.join("."));
    assert.ok(outputs[0] instanceof z.ZodType, path.join("."));
  }
});
