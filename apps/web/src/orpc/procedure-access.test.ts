import assert from "node:assert/strict";
import { test } from "node:test";

import { isWriteProcedure, mayCall } from "./procedure-access";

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

test("a person may call a procedure when their role reaches the role it declares", () => {
  // Members work with records and fields; deleting one is for owners and admins.
  assert.equal(mayCall(["attributes", "create"], "member"), true);
  assert.equal(mayCall(["attributes", "delete"], "member"), false);
  assert.equal(mayCall(["attributes", "delete"], "admin"), true);
  assert.equal(mayCall(["dataSources", "create"], "owner"), true);
  // Deleting the workspace is for its owners only.
  assert.equal(mayCall(["workspace", "delete"], "admin"), false);
  assert.equal(mayCall(["workspace", "delete"], "owner"), true);
  // Outside any workspace: every person signed in.
  assert.equal(mayCall(["workspace", "create"], "member"), true);
});
