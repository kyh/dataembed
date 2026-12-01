import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isAdditivePlace, LAYOUT_SURFACES, PLACE_IDS, PLACES, placesOf } from "./places.ts";

describe("place catalog", () => {
  test("PLACE_IDS lists the catalog's keys, each once", () => {
    assert.deepEqual(PLACE_IDS.toSorted(), Object.keys(PLACES).toSorted());
    assert.equal(new Set(PLACE_IDS).size, PLACE_IDS.length);
  });

  test("every surface has a place", () => {
    for (const surface of LAYOUT_SURFACES) {
      assert.ok(placesOf(surface).length > 0, surface);
    }
  });

  test("beside is the only exclusive place", () => {
    assert.deepEqual(
      PLACE_IDS.filter((place) => !isAdditivePlace(place)),
      ["beside"],
    );
  });

  test("a record page's place is record.<region>, camelCase; the others are one word", () => {
    for (const place of PLACE_IDS) {
      const parts = place.split(".");
      const expected = PLACES[place].surface === "record" ? ["record", parts[1]] : [parts[0]];
      assert.deepEqual(parts, expected, place);
      assert.match(parts.at(-1) ?? "", /^[a-z]+(?:[A-Z][a-z]+)*$/u, place);
    }
  });
});
