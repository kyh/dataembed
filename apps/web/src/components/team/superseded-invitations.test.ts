import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { PendingInvitation } from "@repo/contract/workspace/workspace-schema";

import { supersededInvitations } from "./superseded-invitations";

const invitation = (id: string, email: string, expired: boolean): PendingInvitation => ({
  createdAt: "2026-10-01T00:00:00.000Z",
  email,
  expired,
  expiresAt: "2026-10-08T00:00:00.000Z",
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
      supersededInvitations(list, " Ada@Example.com ", "new").map(({ id }) => id),
      ["old"],
    );
  });

  test("never picks the new invitation itself", () => {
    const list = [invitation("same", "ada@example.com", true)];
    assert.deepEqual(supersededInvitations(list, "ada@example.com", "same"), []);
  });
});
