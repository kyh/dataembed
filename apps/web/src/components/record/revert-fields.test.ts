import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { revertFields } from "./revert-fields";

describe("revertFields", () => {
  const before = { email: "ada@old.example", name: "Ada", phone: "1" };

  test("puts back only the failed save's fields", () => {
    // The failed save wrote email; a later save (still in flight) wrote phone.
    const current = { email: "not-an-email", name: "Ada", phone: "2" };
    assert.deepEqual(revertFields(current, before, { email: "not-an-email" }), {
      email: "ada@old.example",
      name: "Ada",
      phone: "2",
    });
  });

  test("keeps a field a later save changed again", () => {
    const current = { email: "ada@new.example", name: "Ada", phone: "1" };
    assert.deepEqual(revertFields(current, before, { email: "not-an-email" }), current);
  });

  test("drops a field that had no value before the save", () => {
    assert.deepEqual(revertFields({ name: "Ada", tags: ["a"] }, { name: "Ada" }, { tags: ["a"] }), {
      name: "Ada",
    });
  });

  test("compares structured values by content", () => {
    const current = { tags: ["a", "b"] };
    assert.deepEqual(revertFields(current, { tags: ["a"] }, { tags: ["a", "b"] }), { tags: ["a"] });
  });
});
