import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isPlace, mapAreaOf, projectionFor } from "./map-area.ts";

const SEATTLE = { latitude: 47.6, longitude: -122.3 };
const MIAMI = { latitude: 25.8, longitude: -80.2 };
const BROOKLYN = { latitude: 40.65, longitude: -73.95 };
const QUEENS = { latitude: 40.73, longitude: -73.79 };
const MONTAUK = { latitude: 41.05, longitude: -71.95 };
const PARIS = { latitude: 48.9, longitude: 2.3 };
const BERLIN = { latitude: 52.5, longitude: 13.4 };
const TORONTO = { latitude: 43.7, longitude: -79.4 };
const TOKYO = { latitude: 35.7, longitude: 139.7 };

const NO_OUTLINES = { features: [], type: "FeatureCollection" as const };

describe("mapAreaOf", () => {
  it("shows the whole US for places across it, and the world once one is outside", () => {
    assert.deepEqual(mapAreaOf([SEATTLE, MIAMI]), { atlas: "us", corner: null });
    assert.deepEqual(mapAreaOf([SEATTLE, MIAMI, TOKYO]), { atlas: "world", corner: null });
    assert.deepEqual(mapAreaOf([SEATTLE, MIAMI, TORONTO]), {
      atlas: "nearby",
      corner: [
        [-122.3, 25.8],
        [-79.4, 47.6],
      ],
    });
    assert.deepEqual(mapAreaOf([]), { atlas: "world", corner: null });
  });

  it("shows only the corner places close together fill", () => {
    assert.deepEqual(mapAreaOf([BROOKLYN, MONTAUK]), {
      atlas: "us",
      corner: [
        [-73.95, 40.65],
        [-71.95, 41.05],
      ],
    });
    assert.equal(mapAreaOf([PARIS, BERLIN]).atlas, "nearby");
  });

  it("draws no outline too close up for it to follow the coast", () => {
    assert.equal(mapAreaOf([BROOKLYN, QUEENS]).atlas, null);
  });

  it("gives one place alone some ground around it", () => {
    const [[west, south], [east, north]] = mapAreaOf([PARIS]).corner ?? [
      [0, 0],
      [0, 0],
    ];

    assert.ok(west < PARIS.longitude && PARIS.longitude < east);
    assert.ok(south < PARIS.latitude && PARIS.latitude < north);
  });
});

describe("projectionFor", () => {
  it("puts a corner's places inside the box, north up", () => {
    const project = projectionFor(mapAreaOf([BROOKLYN, QUEENS]), NO_OUTLINES, {
      height: 300,
      inset: 20,
      width: 400,
    });

    const [brooklynX = 0, brooklynY = 0] = project([BROOKLYN.longitude, BROOKLYN.latitude]) ?? [];

    const [queensX = 0, queensY = 0] = project([QUEENS.longitude, QUEENS.latitude]) ?? [];

    assert.ok(brooklynX >= 19.9 && queensX <= 380.1 && brooklynX < queensX);
    assert.ok(queensY >= 19.9 && brooklynY <= 280.1 && queensY < brooklynY);
  });
});

describe("isPlace", () => {
  it("refuses what isn't on Earth, and the (0, 0) a missing place is stored as", () => {
    assert.equal(isPlace(PARIS), true);
    assert.equal(isPlace({ latitude: 0, longitude: 0 }), false);
    assert.equal(isPlace({ latitude: 0, longitude: 32.5 }), true);
    assert.equal(isPlace({ latitude: 91, longitude: 0 }), false);
  });
});
