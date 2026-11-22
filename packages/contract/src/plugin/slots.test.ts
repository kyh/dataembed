import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isAdditiveSlot, LAYOUT_SURFACES, SLOT_IDS, SLOTS, slotsOf } from "./slots";

describe("slot catalog", () => {
  test("SLOT_IDS lists the catalog's keys, each once", () => {
    assert.deepEqual(SLOT_IDS.toSorted(), Object.keys(SLOTS).toSorted());
    assert.equal(new Set(SLOT_IDS).size, SLOT_IDS.length);
  });

  test("every surface has a slot", () => {
    for (const surface of LAYOUT_SURFACES) {
      assert.ok(slotsOf(surface).length > 0, surface);
    }
  });

  test("the side panel is the only exclusive slot", () => {
    assert.deepEqual(
      SLOT_IDS.filter((slot) => !isAdditiveSlot(slot)),
      ["shell.sidePanel"],
    );
  });

  test("each id is <surface>.<region>, its prefix its surface and its region camelCase", () => {
    for (const slot of SLOT_IDS) {
      const [surface, region, ...rest] = slot.split(".");
      assert.equal(surface, SLOTS[slot].surface, slot);
      assert.match(region ?? "", /^[a-z]+(?:[A-Z][a-z]+)*$/u, slot);
      assert.deepEqual(rest, [], slot);
    }
  });
});
