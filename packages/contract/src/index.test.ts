import assert from "node:assert/strict";
import { test } from "node:test";

import { getAsyncIteratorObjectSchemasDetails, ProcedureContract } from "@orpc/contract";
import { z } from "zod";

import { getAccess } from "./access";
import { contract } from "./index";

/**
 * Every procedure of the contract, by its dotted path: walked here rather than through the agent
 * catalog, which only knows the callers it sorts (agents and people).
 */
const everyProcedure = () =>
  Object.entries(contract).flatMap(([namespace, router]) =>
    Object.entries(router).map(([name, procedure]: [string, unknown]) => {
      const path = `${namespace}.${name}`;
      assert.ok(procedure instanceof ProcedureContract, `${path}: a namespace holds procedures`);
      return { path, procedure };
    }),
  );

test("every output is one zod schema, or a stream of one, which strips what a handler returns to what it declares", () => {
  const procedures = everyProcedure();
  const callers = new Set(procedures.map(({ procedure }) => getAccess(procedure)?.callers));
  assert.deepEqual(
    [...callers].toSorted(),
    ["agents", "anyone", "people"],
    "the walk reaches every kind of caller",
  );
  for (const { path, procedure } of procedures) {
    const outputs = procedure["~orpc"].outputSchemas ?? [];
    assert.equal(outputs.length, 1, path);
    const checked = getAsyncIteratorObjectSchemasDetails(outputs)?.yieldSchemas ?? outputs;
    assert.ok(
      checked.every((schema) => schema instanceof z.ZodType),
      path,
    );
  }
});
