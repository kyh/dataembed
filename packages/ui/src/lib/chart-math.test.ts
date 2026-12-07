import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { binsOf, quartilesOf, trendOf, waterfallOf } from "./chart-math.ts";

describe("trendOf", () => {
  it("fits a line through the points", () => {
    assert.deepEqual(
      trendOf([
        { x: 0, y: 1 },
        { x: 1, y: 3 },
        { x: 2, y: 5 },
      ]),
      [
        { x: 0, y: 1 },
        { x: 2, y: 5 },
      ],
    );
  });

  it("draws none when x doesn't vary or there is one point", () => {
    assert.equal(trendOf([{ x: 1, y: 1 }]), null);
    assert.equal(
      trendOf([
        { x: 1, y: 1 },
        { x: 1, y: 4 },
      ]),
      null,
    );
  });
});

describe("binsOf", () => {
  it("counts values into equal bins, the top in the last", () => {
    assert.deepEqual(
      binsOf([0, 1, 2, 3, 4], 2).map((bin) => bin.count),
      [2, 3],
    );
  });

  it("puts equal values in one bin and none in none", () => {
    assert.deepEqual(binsOf([5, 5, 5], 4), [{ count: 3, from: 5, to: 6 }]);
    assert.deepEqual(binsOf([], 4), []);
  });
});

describe("quartilesOf", () => {
  it("interpolates the quartiles", () => {
    assert.deepEqual(quartilesOf([4, 1, 3, 2, 5]), { max: 5, median: 3, min: 1, q1: 2, q3: 4 });
    assert.deepEqual(quartilesOf([1, 2]), { max: 2, median: 1.5, min: 1, q1: 1.25, q3: 1.75 });
    assert.equal(quartilesOf([]), null);
  });
});

describe("waterfallOf", () => {
  it("runs each step from the total before it and ends with the total", () => {
    assert.deepEqual(
      waterfallOf(
        [
          { label: "Start", value: 10 },
          { label: "Churn", value: -3 },
        ],
        "End",
      ),
      [
        { end: 10, kind: "up", label: "Start", start: 0, value: 10 },
        { end: 7, kind: "down", label: "Churn", start: 10, value: -3 },
        { end: 7, kind: "total", label: "End", start: 0, value: 7 },
      ],
    );
  });
});
