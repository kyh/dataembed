import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { KeyRow } from "./key-state.ts";
import { keyStateOf } from "./key-state.ts";

const NOW = new Date("2026-06-01T12:00:00Z");
const DAY_MS = 86_400_000;
const YESTERDAY = new Date(NOW.getTime() - DAY_MS);

const rowOf = ({
  creator,
  issuance,
  key,
}: {
  creator?: Partial<KeyRow["creator"]>;
  issuance?: Partial<KeyRow["issuance"]>;
  key?: Partial<KeyRow["key"]>;
} = {}) =>
  ({
    creator: {
      name: "Ada",
      role: "member",
      userId: "ada",
      ...creator,
    },
    issuance: {
      apiKeyId: "key",
      createdAt: YESTERDAY,
      createdByUserId: "ada",
      createdByMemberId: "ada-member",
      issuedByConnectedAppId: null,
      issuedByApiKeyId: null,
      issuedByName: null,
      revokedAt: null,
      scope: "write",
      updatedAt: YESTERDAY,
      workspaceId: "workspace",
      ...issuance,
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
  }) satisfies KeyRow;

const statusOf = (row: KeyRow) => {
  const state = keyStateOf(row, NOW);

  return state.status === "dead" ? `${state.status}/${state.reason}` : state.status;
};

const GONE = { name: null, role: null, userId: null };

describe("keyStateOf", () => {
  test("revoked wins over everything, then expired", () => {
    assert.equal(
      statusOf(
        rowOf({ creator: GONE, issuance: { revokedAt: YESTERDAY }, key: { expiresAt: YESTERDAY } }),
      ),
      "revoked",
    );
    assert.equal(statusOf(rowOf({ creator: GONE, key: { expiresAt: YESTERDAY } })), "expired");
  });

  test("a key expires the moment its term ends, not a millisecond before", () => {
    assert.equal(statusOf(rowOf({ key: { expiresAt: NOW } })), "expired");
    assert.equal(statusOf(rowOf({ key: { expiresAt: new Date(NOW.getTime() + 1) } })), "active");
  });

  test("its creator gone kills it", () => {
    assert.equal(statusOf(rowOf({ creator: GONE })), "dead/creator_left");
  });

  test("an active key acts for its creator with their role and its scope", () => {
    const state = keyStateOf(rowOf({ creator: { role: "admin" } }), NOW);
    assert.deepEqual(state, {
      acting: { creatorId: "ada", creatorRole: "admin", scope: "write" },
      status: "active",
    });
  });
});
