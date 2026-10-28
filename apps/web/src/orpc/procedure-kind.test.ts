import assert from "node:assert/strict";
import { test } from "node:test";

import { isWriteProcedure } from "./procedure-kind";

test("a procedure is a write unless its declared access says it only reads", () => {
  assert.equal(isWriteProcedure(["workspace", "get"]), false);
  assert.equal(isWriteProcedure(["records", "list"]), false);
  // Tries a connection without saving anything.
  assert.equal(isWriteProcedure(["dataSources", "testConnection"]), false);
  // Signs a stream token for a thread the person has: the copilot's background refresh.
  assert.equal(isWriteProcedure(["agent", "token"]), false);
  assert.equal(isWriteProcedure(["records", "updateMany"]), true);
  assert.equal(isWriteProcedure(["attributes", "update"]), true);
  // Unknown: assumed to change something.
  assert.equal(isWriteProcedure(["records", "somethingNew"]), true);
  assert.equal(isWriteProcedure(["records"]), true);
});
