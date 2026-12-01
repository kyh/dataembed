import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { INVITATION_STATUSES } from "@repo/contract/invitation/invitation-schema";

import { invitationState } from "./invitation-state.ts";

describe("invitationState", () => {
  test("an open invitation sent to the viewer can be accepted", () => {
    assert.equal(invitationState({ alreadyMember: false, forYou: true, status: "open" }), "accept");
  });

  test("an open invitation sent to another address asks for the other account", () => {
    assert.equal(
      invitationState({ alreadyMember: false, forYou: false, status: "open" }),
      "wrong-account",
    );
  });

  test("someone already in the workspace is never offered to join it again", () => {
    for (const status of INVITATION_STATUSES) {
      assert.equal(
        invitationState({ alreadyMember: true, forYou: true, status }),
        "already-member",
        status,
      );
    }
  });

  test("a closed invitation says what became of it", () => {
    for (const status of ["accepted", "declined", "expired", "revoked"] as const) {
      assert.equal(invitationState({ alreadyMember: false, forYou: true, status }), status);
    }
  });
});
