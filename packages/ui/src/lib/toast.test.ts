import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

import { toast, toastManager } from "./toast.ts";

const add = mock.method(toastManager, "add", () => "shown");
const close = mock.method(toastManager, "close", () => {});

const added = () => {
  const options = add.mock.calls.at(-1)?.arguments[0];
  assert.ok(options);

  return options;
};

beforeEach(() => {
  add.mock.resetCalls();
  close.mock.resetCalls();
});

test("a toast goes by itself, except one that loads or is asked to stay", () => {
  toast.success("Saved");
  assert.equal(added().timeout, 4000);
  toast.loading("Saving");
  assert.equal(added().timeout, 0);
  toast.message("Ready", { duration: Number.POSITIVE_INFINITY });
  assert.equal(added().timeout, 0);
});

test("only an error is read out at once", () => {
  toast.error("No");
  assert.equal(added().priority, "high");
  toast.warning("Hm");
  assert.equal(added().priority, "low");
});
