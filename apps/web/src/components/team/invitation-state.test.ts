import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { invitationState } from "./invitation-state";

const closed = (status: "expired" | "accepted" | "canceled" | "rejected") =>
  invitationState({ alreadyMember: false, forYou: true, status });

describe("invitationState", () => {
  test("an open invitation sent to the viewer can be accepted", () => {
    assert.equal(
      invitationState({ alreadyMember: false, forYou: true, status: "pending" }),
      "accept",
    );
  });

  test("an open invitation sent to another address asks for the other account", () => {
    assert.equal(
      invitationState({ alreadyMember: false, forYou: false, status: "pending" }),
      "wrong-account",
    );
  });

  test("someone already in the workspace is never offered to join it again", () => {
    for (const status of ["pending", "accepted", "expired", "canceled", "rejected"] as const) {
      assert.equal(
        invitationState({ alreadyMember: true, forYou: true, status }),
        "already-member",
        status,
      );
    }
  });

  test("a closed invitation says what became of it", () => {
    assert.equal(closed("expired"), "expired");
    assert.equal(closed("accepted"), "accepted");
    assert.equal(closed("canceled"), "revoked");
    assert.equal(closed("rejected"), "declined");
  });
});
