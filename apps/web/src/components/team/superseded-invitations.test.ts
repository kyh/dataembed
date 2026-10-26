import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { PendingInvitation } from "@repo/contract/workspace/workspace-schema";

import { supersededInvitations } from "./superseded-invitations";

/** When the tests run: after the past invitations ran out, before the open ones do. */
const NOW = Date.parse("2026-10-10T12:00:00.000Z");
const PAST = "2026-10-08T00:00:00.000Z";
const FUTURE = "2026-10-15T00:00:00.000Z";

const invitation = (
  id: string,
  email: string,
  expired: boolean,
  expiresAt: string = expired ? PAST : FUTURE,
): PendingInvitation => ({
  createdAt: "2026-10-01T00:00:00.000Z",
  email,
  expired,
  expiresAt,
  id,
  inviterName: "Olive Owner",
  role: "member",
});

describe("supersededInvitations", () => {
  test("picks the expired invitations to the same address, whatever its case", () => {
    const list = [
      invitation("old", "ada@example.com", true),
      invitation("other", "bob@example.com", true),
      invitation("open", "ada@example.com", false),
    ];
    assert.deepEqual(
      supersededInvitations(list, " Ada@Example.com ", "new", NOW).map(({ id }) => id),
      ["old"],
    );
  });

  test("never picks the new invitation itself", () => {
    const list = [invitation("same", "ada@example.com", true)];
    assert.deepEqual(supersededInvitations(list, "ada@example.com", "same", NOW), []);
  });

  test("decides expiry at call time: one that ran out since the list was read counts", () => {
    const list = [
      invitation("ran-out", "ada@example.com", false, PAST),
      invitation("at-the-moment", "ada@example.com", false, new Date(NOW).toISOString()),
      invitation("open", "ada@example.com", false, FUTURE),
    ];
    assert.deepEqual(
      supersededInvitations(list, "ada@example.com", "new", NOW).map(({ id }) => id),
      ["ran-out", "at-the-moment"],
    );
  });

  test("defaults to the current time", () => {
    const list = [invitation("ran-out", "ada@example.com", false, "2000-01-01T00:00:00.000Z")];
    assert.deepEqual(
      supersededInvitations(list, "ada@example.com", "new").map(({ id }) => id),
      ["ran-out"],
    );
  });
});
