import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { BridgeRow } from "./bridge-status";
import { bridgeRefusalOf, bridgeStatusOf } from "./bridge-status";

const NOW = new Date("2026-11-22T12:00:00.000Z");
const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

const rowOf = (overrides: Partial<BridgeRow> = {}) =>
  ({
    createdAt: at(-3600),
    id: "00000000-0000-4000-8000-0000000000b1",
    lastSeenAt: null,
    name: "Kim's laptop",
    nameKey: "kim's laptop",
    onlineUntil: null,
    organizationId: "00000000-0000-4000-8000-0000000000a1",
    ownerMemberId: "member-1",
    pairedAt: at(-600),
    pairingCodeHash: null,
    pairingExpiresAt: null,
    revokedAt: null,
    targetHost: "localhost",
    targetPort: 10_001,
    tokenHash: "hash",
    updatedAt: at(-600),
    ...overrides,
  }) satisfies BridgeRow;

describe("a bridge's status", () => {
  test("online while its last poll counts, offline after, with when it was last seen", () => {
    const seen = rowOf({ lastSeenAt: at(-10), onlineUntil: at(30) });
    assert.deepEqual(bridgeStatusOf(seen, true, NOW), {
      lastSeenAt: at(-10).toISOString(),
      state: "online",
    });
    assert.deepEqual(
      bridgeStatusOf(rowOf({ lastSeenAt: at(-60), onlineUntil: at(-20) }), true, NOW),
      {
        lastSeenAt: at(-60).toISOString(),
        state: "offline",
      },
    );
    assert.deepEqual(bridgeStatusOf(rowOf(), true, NOW), { lastSeenAt: null, state: "offline" });
  });

  test("a code waits until it expires; revoked and a departed owner come first", () => {
    const pairing = rowOf({ pairingCodeHash: "code", pairingExpiresAt: at(60), tokenHash: null });
    assert.deepEqual(bridgeStatusOf(pairing, true, NOW), {
      expiresAt: at(60).toISOString(),
      state: "pairing",
    });
    assert.deepEqual(bridgeStatusOf({ ...pairing, pairingExpiresAt: at(-1) }, true, NOW), {
      state: "expired",
    });
    assert.deepEqual(bridgeStatusOf(rowOf({ onlineUntil: at(30) }), false, NOW), {
      state: "owner_left",
    });
    assert.deepEqual(bridgeStatusOf(rowOf({ revokedAt: at(-5), tokenHash: null }), false, NOW), {
      at: at(-5).toISOString(),
      state: "revoked",
    });
  });

  test("refuses with a plain sentence naming the source, or not at all while online", () => {
    assert.equal(bridgeRefusalOf("Warehouse's bridge", { lastSeenAt: "x", state: "online" }), null);
    assert.match(
      bridgeRefusalOf("Warehouse's bridge", { lastSeenAt: null, state: "offline" }) ?? "",
      /^Warehouse's bridge is offline\./u,
    );
    assert.match(
      bridgeRefusalOf("Warehouse's bridge", { at: "x", state: "revoked" }) ?? "",
      /was revoked/u,
    );
  });
});
