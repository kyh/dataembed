import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { planReorder, undoneMoves } from "./reorder.ts";
import { hasCode, listChanged } from "./testing/errors.ts";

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

const namedTwice = (thrown: Error) =>
  hasCode("BAD_REQUEST", "Alpha is given more than once.")(thrown) &&
  !("data" in thrown && thrown.data !== undefined);

describe("planReorder", () => {
  test("only the rows whose place changes move", () => {
    assert.deepEqual(planReorder(rows, ["Beta", "a", "c"], listing), [
      { after: 0, before: 1, id: "b" },
      { after: 1, before: 0, id: "a" },
    ]);
  });

  test("a row named twice is the list's mistake; an unknown or missing one, a changed list", () => {
    assert.throws(() => planReorder(rows, ["a", "Alpha", "c"], listing), namedTwice);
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

describe("undoneMoves", () => {
  const moves = [
    { after: 0, before: 1, id: "b" },
    { after: 1, before: 0, id: "a" },
  ];

  const reordered = [
    { id: "b", position: 0 },
    { id: "a", position: 1 },
    { id: "c", position: 2 },
  ];

  test("puts every moved row back, as a reorder of its own", () => {
    assert.deepEqual(undoneMoves(reordered, moves, "The views' order"), [
      { after: 1, before: 0, id: "b" },
      { after: 0, before: 1, id: "a" },
    ]);
  });

  test("refuses the whole undo once any moved row moved again or is gone", () => {
    const changedAgain = hasCode(
      "CONFLICT",
      "The views' order changed again since, so there is nothing left to undo.",
    );

    assert.throws(
      () =>
        undoneMoves(
          [
            { id: "b", position: 0 },
            { id: "a", position: 2 },
          ],
          moves,
          "The views' order",
        ),
      changedAgain,
    );
    assert.throws(
      () => undoneMoves([{ id: "b", position: 0 }], moves, "The views' order"),
      changedAgain,
    );
  });
});
