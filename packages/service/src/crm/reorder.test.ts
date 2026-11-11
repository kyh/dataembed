import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { hasCode } from "../testing/errors";
import { planReorder } from "./reorder";

const rows = [
  { id: "a", name: "Alpha", position: 0 },
  { id: "b", name: "Beta", position: 1 },
  { id: "c", name: "Gamma", position: 2 },
];

const listing = {
  find: (ref: string) => rows.find((row) => row.id === ref || row.name === ref) ?? null,
  label: (row: (typeof rows)[number]) => row.name,
  noun: "view of Deals",
  unknown: (ref: string) => `Deals has no view "${ref}".`,
};

const listChanged = (message: RegExp) => (error: Error) =>
  hasCode("BAD_REQUEST", message)(error) &&
  "data" in error &&
  JSON.stringify(error.data) === JSON.stringify({ reason: "list-changed" });

const namedTwice = (thrown: Error) =>
  hasCode("BAD_REQUEST", "Alpha is given more than once.")(thrown) &&
  !("data" in thrown && thrown.data !== undefined);

describe("planReorder", () => {
  test("only the rows whose place changes move", () => {
    const plan = planReorder(rows, ["Beta", "a", "c"], listing);
    assert.deepEqual(plan.ids, ["b", "a", "c"]);
    assert.deepEqual(
      plan.moved.map(({ position, row }) => [row.id, row.position, position]),
      [
        ["b", 1, 0],
        ["a", 0, 1],
      ],
    );
  });

  test("a row named twice is the list's mistake; an unknown or missing one, a changed list", () => {
    assert.throws(() => planReorder(rows, ["a", "Alpha", "c"], listing), namedTwice);
    // Whatever the list's length: a short one isn't a changed list when it names a row twice.
    assert.throws(() => planReorder(rows, ["a", "a"], listing), namedTwice);
    assert.throws(
      () => planReorder(rows, ["a", "b", "c", "d"], listing),
      listChanged(/^Deals has no view "d"\.$/u),
    );
    assert.throws(
      () => planReorder(rows, ["a", "b"], listing),
      listChanged(/^Name every view of Deals in its new order: 3 of them, not 2\.$/u),
    );
  });
});
