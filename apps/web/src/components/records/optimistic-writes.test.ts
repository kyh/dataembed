import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";

import { revertWrite, withoutWrite, withWrite, writesOver } from "./optimistic-writes";

describe("revertWrite", () => {
  const before = { email: "ada@old.example", name: "Ada", phone: "1" };

  test("puts back only the failed save's fields", () => {
    // The failed save wrote email; a later save (still in flight) wrote phone.
    const current = { email: "not-an-email", name: "Ada", phone: "2" };
    assert.deepEqual(revertWrite(current, { before, written: { email: "not-an-email" } }), {
      email: "ada@old.example",
      name: "Ada",
      phone: "2",
    });
  });

  test("keeps a field a later save changed again", () => {
    const current = { email: "ada@new.example", name: "Ada", phone: "1" };
    assert.deepEqual(revertWrite(current, { before, written: { email: "not-an-email" } }), current);
  });

  test("drops a field that had no value before the save", () => {
    assert.deepEqual(
      revertWrite(
        { name: "Ada", tags: ["a"] },
        { before: { name: "Ada" }, written: { tags: ["a"] } },
      ),
      { name: "Ada" },
    );
  });

  test("compares structured values by content", () => {
    assert.deepEqual(
      revertWrite({ tags: ["a", "b"] }, { before: { tags: ["a"] }, written: { tags: ["a", "b"] } }),
      { tags: ["a"] },
    );
  });
});

const row = (id: string, values: Record<string, JsonValue>): RecordRow => ({
  cells: {},
  id,
  values,
});

describe("overlapping grid saves", () => {
  const loaded = [
    row("1", { email: "ada@old.example", name: "Ada" }),
    row("2", { email: "bob@old.example", name: "Bob" }),
    row("3", { email: "cy@old.example", name: "Cy" }),
  ];
  // Save A writes record 1's name. While it is in flight, save B writes record 1's email and
  // record 2's name.
  const a = writesOver(loaded, [{ recordId: "1", values: { name: "Ada L" } }]);
  const afterA = loaded.map((shown) => withWrite(shown, a));
  const b = writesOver(afterA, [
    { recordId: "1", values: { email: "ada@new.example" } },
    { recordId: "2", values: { name: "Bob B" } },
  ]);
  const afterB = afterA.map((shown) => withWrite(shown, b));

  test("both show at once, and records neither touched stay as they were", () => {
    assert.deepEqual(afterB, [
      row("1", { email: "ada@new.example", name: "Ada L" }),
      row("2", { email: "bob@old.example", name: "Bob B" }),
      loaded[2],
    ]);
  });

  test("the first failing undoes its own field and keeps the other save's edits", () => {
    assert.deepEqual(
      afterB.map((shown) => withoutWrite(shown, a)),
      [
        row("1", { email: "ada@new.example", name: "Ada" }),
        row("2", { email: "bob@old.example", name: "Bob B" }),
        loaded[2],
      ],
    );
  });

  test("the second failing undoes its fields and keeps the first save's edit", () => {
    assert.deepEqual(
      afterB.map((shown) => withoutWrite(shown, b)),
      [row("1", { email: "ada@old.example", name: "Ada L" }), loaded[1], loaded[2]],
    );
  });

  test("a field both wrote keeps the later value when the earlier save fails", () => {
    const again = writesOver(afterA, [{ recordId: "1", values: { name: "Ada Lovelace" } }]);
    const shown = afterA.map((current) => withWrite(current, again));
    assert.deepEqual(
      shown.map((current) => withoutWrite(current, a)),
      shown,
    );
  });
});
