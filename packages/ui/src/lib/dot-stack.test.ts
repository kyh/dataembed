import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { daysInReach, stackDots } from "./dot-stack.ts";

const BOX = { height: 200, width: 600 };

const unitOf = (from: string, to: string, width = BOX.width) =>
  stackDots([from, to], { ...BOX, width })?.unit;

describe("stackDots", () => {
  it("takes the finest column the span has room for", () => {
    assert.equal(unitOf("2026-03-01", "2026-03-31"), "day");
    assert.equal(unitOf("2026-01-01", "2026-12-31"), "week");
    assert.equal(unitOf("2024-01-01", "2026-12-31"), "month");
    assert.equal(unitOf("2024-01-01", "2026-12-31", 300), "quarter");
    assert.equal(unitOf("1980-01-01", "2026-12-31"), "year");
    assert.equal(unitOf("1900-01-01", "2026-12-31"), "decade");
  });

  it("stacks a column's days from the floor up, in order, inside the box", () => {
    const stack = stackDots(["2026-01-05", "2026-01-05", "2026-01-08", "2026-01-05"], BOX);
    assert.ok(stack);
    const [first, second, later] = stack.dots;
    assert.ok(first && second && later);
    assert.ok(first.y > second.y || first.x < second.x);
    assert.ok(later.x > first.x);

    for (const { x, y } of stack.dots) {
      assert.ok(x >= 0 && x <= BOX.width && y >= 0 && y <= BOX.height);
    }
  });

  it("packs a crowded column abreast, and never past the top", () => {
    const stack = stackDots(
      Array.from({ length: 500 }, () => "2026-01-05"),
      { height: 100, width: 60 },
    );

    assert.ok(stack);
    assert.ok(Math.min(...stack.dots.map(({ y }) => y)) >= 0);
    assert.ok(stack.size > 0);
  });

  it("labels the first column and each new year, with room between", () => {
    const stack = stackDots(["2024-02-01", "2026-12-31"], BOX);
    assert.deepEqual(
      stack?.ticks.map(({ label }) => label),
      ["2024", "2025", "2026"],
    );
  });

  it("labels days, when a column is one", () => {
    const stack = stackDots(["2026-03-01", "2026-03-28"], BOX);
    assert.deepEqual(
      stack?.ticks.slice(0, 2).map(({ label }) => label),
      ["Mar 1", "Mar 4"],
    );
  });

  it("finds a day on the axis, and none outside it", () => {
    const stack = stackDots(["2026-01-01", "2026-01-10"], BOX);
    assert.equal(stack?.xOf("2026-01-01"), 30);
    assert.equal(stack?.xOf("2026-02-01"), null);
  });

  it("has nothing to stack without a day", () => {
    assert.equal(stackDots([], BOX), null);
  });
});

describe("daysInReach", () => {
  it("leaves out a year typed wrong, and keeps a century of history", () => {
    const days = ["1899-04-01", "2026-01-05", "2026-02-01", "2026-03-01"];
    assert.deepEqual([...daysInReach([...days, "9999-12-30", "0202-05-01"])], days);
    assert.equal(daysInReach([]).size, 0);
  });
});
