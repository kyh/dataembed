import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { KeyRow } from "./key-state";
import { keyStateOf } from "./key-state";

const NOW = new Date("2026-06-01T12:00:00Z");
const DAY_MS = 86_400_000;
const YESTERDAY = new Date(NOW.getTime() - DAY_MS);

const rowOf = ({
  creator,
  issuer,
  key,
}: {
  creator?: Partial<KeyRow["creator"]>;
  issuer?: Partial<KeyRow["issuer"]>;
  key?: Partial<KeyRow["key"]>;
} = {}): KeyRow => ({
  creator: {
    banExpires: null,
    banned: false,
    name: "Ada",
    role: "member",
    userId: "ada",
    ...creator,
  },
  issuer: {
    createdBy: "ada",
    creatorMemberId: "ada-member",
    issuedByConsentId: null,
    issuedByKeyId: null,
    issuedByName: null,
    keyId: "key",
    organizationId: "workspace",
    revokedAt: null,
    scope: "write",
    ...issuer,
  },
  key: {
    createdAt: YESTERDAY,
    expiresAt: null,
    id: "key",
    lastRequest: null,
    name: "Script",
    start: "de_abcd",
    ...key,
  },
});

const statusOf = (row: KeyRow) => {
  const state = keyStateOf(row, NOW);
  return state.status === "dead" || state.status === "paused"
    ? `${state.status}/${state.reason}`
    : state.status;
};

const GONE = { name: null, role: null, userId: null };

describe("keyStateOf", () => {
  test("revoked wins over everything, then expired", () => {
    assert.equal(
      statusOf(
        rowOf({ creator: GONE, issuer: { revokedAt: YESTERDAY }, key: { expiresAt: YESTERDAY } }),
      ),
      "revoked",
    );
    assert.equal(statusOf(rowOf({ creator: GONE, key: { expiresAt: YESTERDAY } })), "expired");
  });

  test("a key expires the moment its term ends, not a millisecond before", () => {
    assert.equal(statusOf(rowOf({ key: { expiresAt: NOW } })), "expired");
    assert.equal(statusOf(rowOf({ key: { expiresAt: new Date(NOW.getTime() + 1) } })), "active");
  });

  test("its creator gone kills it; suspended pauses it", () => {
    assert.equal(statusOf(rowOf({ creator: GONE })), "dead/creator_left");
    assert.equal(statusOf(rowOf({ creator: { banned: true } })), "paused/creator_suspended");
  });

  test("an active key acts for its creator with their strongest role and its scope", () => {
    const state = keyStateOf(rowOf({ creator: { role: "member,admin" } }), NOW);
    assert.deepEqual(state, {
      acting: { creatorId: "ada", creatorRole: "admin", scope: "write" },
      status: "active",
    });
  });
});
