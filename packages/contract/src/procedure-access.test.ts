import assert from "node:assert/strict";
import { test } from "node:test";

import { mayCall } from "./procedure-access.ts";

test("a person may call a procedure when their role's ceiling reaches the scope it declares", () => {
  assert.equal(mayCall(["fields", "update"], "member"), true);
  assert.equal(mayCall(["fields", "delete"], "member"), false);
  assert.equal(mayCall(["fields", "delete"], "admin"), true);
  assert.equal(mayCall(["dataSources", "connect"], "owner"), true);
  assert.equal(mayCall(["workspaces", "delete"], "admin"), false);
  assert.equal(mayCall(["workspaces", "delete"], "owner"), true);
  assert.equal(mayCall(["workspaces", "create"], "member"), true);
});

test("a visitor may call only the reads a page shows", () => {
  assert.equal(mayCall(["records", "list"], "visitor"), true);
  assert.equal(mayCall(["records", "update"], "visitor"), false);
  assert.equal(mayCall(["members", "list"], "visitor"), false);
  assert.equal(mayCall(["sql", "query"], "visitor"), false);
  assert.equal(mayCall(["views", "update"], "visitor"), false);
  assert.equal(mayCall(["workspaces", "create"], "visitor"), false);
});
