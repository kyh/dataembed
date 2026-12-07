import assert from "node:assert/strict";
import { test } from "node:test";

import { holdsUpdate, percentOf } from "./update-state.ts";

test("a download in flight or done, or an install in flight, is held from a new check", () => {
  assert.ok(holdsUpdate({ downloadPercent: 10, status: "downloading" }));
  assert.ok(holdsUpdate({ status: "downloaded", version: "1.2.0" }));
  assert.ok(holdsUpdate({ status: "installing", version: "1.2.0" }));
  assert.ok(!holdsUpdate({ status: "available", version: "1.2.0" }));
  assert.ok(!holdsUpdate({ status: "idle" }));
  assert.ok(!holdsUpdate({ message: "offline", status: "error" }));
});

test("progress is a whole percent, never past 100", () => {
  assert.equal(percentOf(0, 0), 0);
  assert.equal(percentOf(1, 3), 33);
  assert.equal(percentOf(3, 3), 100);
  assert.equal(percentOf(5, 3), 100);
});
