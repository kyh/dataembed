import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { KeyRow } from "./key-state";
import { keyStateOf } from "./key-state";

const NOW = new Date("2026-06-01T12:00:00Z");
const DAY_MS = 86_400_000;
const YESTERDAY = new Date(NOW.getTime() - DAY_MS);
const TOMORROW = new Date(NOW.getTime() + DAY_MS);

const rowOf = ({
  creator,
  key,
}: { creator?: Partial<KeyRow["creator"]>; key?: Partial<KeyRow["key"]> } = {}): KeyRow => ({
  creator: {
    banExpires: null,
    banned: false,
    name: "Ada",
    role: "member",
    userId: "ada",
    ...creator,
  },
  key: {
    createdAt: YESTERDAY,
    createdBy: "ada",
    creatorMemberId: "ada-member",
    expiresAt: null,
    hash: "hash",
    id: "key",
    issuedByConsentId: null,
    issuedByKeyId: null,
    issuedByName: null,
    lastUsedAt: null,
    name: "Script",
    organizationId: "workspace",
    prefix: "de_abcd…",
    revokedAt: null,
    scopes: ["write"],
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
      statusOf(rowOf({ creator: GONE, key: { expiresAt: YESTERDAY, revokedAt: YESTERDAY } })),
      "revoked",
    );
    assert.equal(statusOf(rowOf({ creator: GONE, key: { expiresAt: YESTERDAY } })), "expired");
  });

  test("a key expires the moment its term ends, not a millisecond before", () => {
    assert.equal(statusOf(rowOf({ key: { expiresAt: NOW } })), "expired");
    assert.equal(statusOf(rowOf({ key: { expiresAt: new Date(NOW.getTime() + 1) } })), "active");
  });

  test("its creator gone, from the membership or the account, kills it", () => {
    assert.equal(statusOf(rowOf({ creator: { role: null } })), "dead/creator_left");
    assert.equal(
      statusOf(rowOf({ creator: { name: null, userId: null }, key: { createdBy: null } })),
      "dead/creator_left",
    );
  });

  test("no scope it can act with kills it, even while its creator is suspended", () => {
    assert.equal(
      statusOf(rowOf({ creator: { banned: true }, key: { scopes: ["legacy"] } })),
      "dead/no_scope",
    );
  });

  test("a suspension pauses it while it lasts, with no end or one to come", () => {
    assert.equal(statusOf(rowOf({ creator: { banned: true } })), "paused/creator_suspended");
    assert.equal(
      statusOf(rowOf({ creator: { banExpires: TOMORROW, banned: true } })),
      "paused/creator_suspended",
    );
    assert.equal(statusOf(rowOf({ creator: { banExpires: YESTERDAY, banned: true } })), "active");
  });

  test("an active key acts for its creator with their strongest role and its highest scope", () => {
    const state = keyStateOf(
      rowOf({ creator: { role: "member,admin" }, key: { scopes: ["read", "write"] } }),
      NOW,
    );
    assert.deepEqual(state, {
      acting: { creatorId: "ada", creatorRole: "admin", scope: "write" },
      status: "active",
    });
  });
});
