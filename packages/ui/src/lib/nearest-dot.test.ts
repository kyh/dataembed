import assert from "node:assert/strict";
import { test } from "node:test";

import { dotForKey, nearestDot, spreadDots } from "./nearest-dot.ts";

const LARGE = { id: "large", r: 20, x: 50, y: 50 };
const SMALL = { id: "small", r: 4, x: 55, y: 50 };

test("a pointer means the smallest dot it's on, else the closest within reach", () => {
  assert.equal(nearestDot([LARGE, SMALL], 55, 50), SMALL);
  assert.equal(nearestDot([LARGE, SMALL], 40, 50), LARGE);
  assert.equal(nearestDot([LARGE, SMALL], 78, 50), LARGE);
  assert.equal(nearestDot([LARGE, SMALL], 120, 50), null);
});

test("dots at one spot are set out around it, and the others stay", () => {
  const spread = spreadDots([
    ...Array.from({ length: 7 }, () => ({ r: 4, x: 50, y: 50 })),
    { r: 4, x: 200, y: 50 },
  ]);

  assert.equal(new Set(spread.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`)).size, 8);
  assert.ok(spread.slice(0, 7).every(({ x, y }) => Math.hypot(x - 50, y - 50) < 28));
  assert.deepEqual(spread.at(-1), { r: 4, x: 200, y: 50 });
});

test("arrows go the way they point, and stay put where nothing is", () => {
  const low = { r: 4, x: 10, y: 90 };
  const high = { r: 4, x: 10, y: 80 };
  const right = { r: 4, x: 30, y: 90 };
  const dots = [low, high, right];

  assert.equal(dotForKey(dots, null, "ArrowRight"), low);
  assert.equal(dotForKey(dots, low, "ArrowUp"), high);
  assert.equal(dotForKey(dots, high, "ArrowDown"), low);
  assert.equal(dotForKey(dots, low, "ArrowRight"), right);
  assert.equal(dotForKey(dots, low, "ArrowLeft"), low);
  assert.equal(dotForKey(dots, high, "PageDown"), right);
  assert.equal(dotForKey(dots, low, "End"), right);
  assert.equal(dotForKey(dots, low, "a"), null);
});
