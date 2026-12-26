import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { idByNameOf, regionIdOf, regionNameOf } from "./geo-regions.ts";

const world = idByNameOf([
  { id: "840", name: "United States of America" },
  { id: "276", name: "Germany" },
]);

const states = idByNameOf([{ id: "06", name: "California" }]);

describe("regionIdOf", () => {
  it("reads a country by either ISO code or the atlas's name", () => {
    assert.equal(regionIdOf("us", "world", world), "840");
    assert.equal(regionIdOf("DEU", "world", world), "276");
    assert.equal(regionIdOf(" germany ", "world", world), "276");
  });

  it("reads a state by its postal code or name", () => {
    assert.equal(regionIdOf("ca", "us", states), "06");
    assert.equal(regionIdOf("California", "us", states), "06");
  });

  it("matches nothing it doesn't know", () => {
    assert.equal(regionIdOf("Atlantis", "world", world), null);
    assert.equal(regionIdOf("ZZ", "us", states), null);
  });
});

describe("regionNameOf", () => {
  it("names a country the map has no shape for, and a state by the atlas's name", () => {
    assert.equal(regionNameOf("492", "world", new Map()), "Monaco");
    assert.equal(regionNameOf("06", "us", new Map([["06", "California"]])), "California");
    assert.equal(regionNameOf("99", "us", new Map()), null);
  });
});
