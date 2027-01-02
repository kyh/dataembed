import assert from "node:assert/strict";
import { test } from "node:test";

import { isInUs } from "./us-border.ts";

const at = (latitude: number, longitude: number) => isInUs({ latitude, longitude });

test("cities near the border are on their own side of it", () => {
  const inside = {
    anchorage: at(61.2, -149.9),
    buffalo: at(42.89, -78.85),
    honolulu: at(21.3, -157.9),
    juneau: at(58.3, -134.4),
    keyWest: at(24.56, -81.78),
    sanDiego: at(32.72, -117.16),
    seattle: at(47.6, -122.3),
  };

  const outside = {
    monterrey: at(25.69, -100.32),
    montreal: at(45.5, -73.57),
    nassau: at(25.05, -77.35),
    tijuana: at(32.51, -117.04),
    toronto: at(43.65, -79.38),
    vancouver: at(49.28, -123.12),
    winnipeg: at(49.9, -97.14),
  };

  assert.deepEqual(new Set(Object.values(inside)), new Set([true]), JSON.stringify(inside));
  assert.deepEqual(new Set(Object.values(outside)), new Set([false]), JSON.stringify(outside));
});

test("a wind farm off the coast counts", () => {
  assert.equal(at(36.9, -75.5), true);
  assert.equal(at(40.9, -70.6), true);
});
