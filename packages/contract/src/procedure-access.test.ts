import assert from "node:assert/strict";
import { test } from "node:test";

import { mayCall } from "./procedure-access";

test("a person may call a procedure when their role's ceiling reaches the scope it declares", () => {
  // Members work with records and fields; deleting one is for owners and admins.
  assert.equal(mayCall(["attributes", "update"], "member"), true);
  assert.equal(mayCall(["attributes", "delete"], "member"), false);
  assert.equal(mayCall(["attributes", "delete"], "admin"), true);
  assert.equal(mayCall(["dataSources", "create"], "owner"), true);
  // Deleting the workspace is for its owners only.
  assert.equal(mayCall(["workspace", "delete"], "admin"), false);
  assert.equal(mayCall(["workspace", "delete"], "owner"), true);
  // Outside any workspace: every person signed in.
  assert.equal(mayCall(["workspace", "create"], "member"), true);
});
