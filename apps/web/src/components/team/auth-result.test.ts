import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  AuthActionError,
  authErrorMessage,
  authResult,
  FRIENDLY_MESSAGES,
  isNotAMemberRefusal,
  isSlugTaken,
  isStandingRefusal,
  refreshAfterRefusal,
  removalRefusal,
} from "./auth-result";

describe("authResult", () => {
  test("returns the data of a successful answer", () => {
    assert.deepEqual(authResult({ data: { id: "inv_1" }, error: null }, "fallback"), {
      id: "inv_1",
    });
  });

  test("throws the server's message for a failed answer", () => {
    assert.throws(
      () =>
        authResult(
          { data: null, error: { code: "FORBIDDEN", message: "Not allowed here", status: 403 } },
          "Couldn't invite them.",
        ),
      { message: "Not allowed here" },
    );
  });

  test("keeps the server's status and code on the thrown error", () => {
    assert.throws(
      () =>
        authResult(
          {
            data: null,
            error: { code: "MEMBER_NOT_FOUND", message: "Member not found", status: 400 },
          },
          "Couldn't leave.",
        ),
      {
        code: "MEMBER_NOT_FOUND",
        message: "That member isn't in this workspace any more.",
        name: "AuthActionError",
        status: 400,
      },
    );
  });

  test("throws the fallback when the server gave no message", () => {
    assert.throws(() => authResult({ data: null, error: { status: 500 } }, "Couldn't invite."), {
      message: "Couldn't invite.",
    });
    assert.throws(
      () => authResult({ data: null, error: { message: "  ", status: 500 } }, "Couldn't invite."),
      { message: "Couldn't invite." },
    );
  });
});

describe("authErrorMessage", () => {
  test("rewords the refusals people run into", () => {
    assert.equal(
      authErrorMessage(
        {
          code: "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION",
          message: "User is already invited to this organization",
          status: 400,
        },
        "fallback",
      ),
      "They're already invited. Resend their invitation from the list instead.",
    );
    assert.equal(
      authErrorMessage(
        { code: "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER", status: 400 },
        "fallback",
      ),
      "You're the only owner. Make someone else an owner before you leave.",
    );
  });

  test("every organization refusal the team pages can hit reads in the app's words", () => {
    // better-auth 1.7.10's ORGANIZATION_ERROR_CODES that a team page can trigger.
    const codes = [
      "YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION",
      "YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE",
      "YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER",
      "YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER",
      "YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_ORGANIZATION",
      "YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_ORGANIZATION",
      "YOU_ARE_NOT_ALLOWED_TO_CANCEL_THIS_INVITATION",
      "YOU_ARE_NOT_ALLOWED_TO_CREATE_A_NEW_ORGANIZATION",
      "YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS",
      "ORGANIZATION_MEMBERSHIP_LIMIT_REACHED",
      "INVITATION_LIMIT_REACHED",
      "INVITATION_NOT_FOUND",
      "INVITER_IS_NO_LONGER_A_MEMBER_OF_THE_ORGANIZATION",
      "MEMBER_NOT_FOUND",
      "USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION",
      "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION",
      "YOU_ARE_NOT_ALLOWED_TO_ACCESS_THIS_ORGANIZATION",
      "YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER",
      "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER",
      "ORGANIZATION_NOT_FOUND",
      "NO_ACTIVE_ORGANIZATION",
      "USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION",
      "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION",
      "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION",
    ];
    for (const code of codes) {
      const message = authErrorMessage(
        { code, message: "Something about this organization", status: 403 },
        "fallback",
      );
      assert.ok(FRIENDLY_MESSAGES.has(code), code);
      assert.doesNotMatch(message, /organization|_/iu, code);
      assert.notEqual(message, "fallback", code);
    }
    assert.equal(
      authErrorMessage(
        { code: "YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION", status: 403 },
        "fallback",
      ),
      "Only workspace admins can invite people.",
    );
  });

  test("no reworded refusal says 'organization'", () => {
    for (const message of FRIENDLY_MESSAGES.values()) {
      assert.doesNotMatch(message, /organization|_/iu, message);
    }
  });

  test("says to try later when rate limited, without promising when", () => {
    assert.equal(
      authErrorMessage({ message: "Too many requests", status: 429 }, "fallback"),
      "Too many attempts. Try again later.",
    );
  });

  test("keeps any other message as the server wrote it", () => {
    assert.equal(
      authErrorMessage({ code: "SOMETHING_NEW", message: "Something new", status: 400 }, "x"),
      "Something new",
    );
  });
});

describe("isSlugTaken", () => {
  test("recognizes better-auth's slug refusals", () => {
    assert.equal(isSlugTaken({ code: "ORGANIZATION_ALREADY_EXISTS", status: 400 }), true);
    assert.equal(isSlugTaken({ code: "ORGANIZATION_SLUG_ALREADY_TAKEN", status: 400 }), true);
    assert.equal(isSlugTaken({ message: "Organization slug already taken", status: 400 }), true);
  });

  test("leaves every other failure alone", () => {
    assert.equal(isSlugTaken({ message: "Too many requests", status: 429 }), false);
    assert.equal(isSlugTaken({ code: "UNAUTHORIZED", status: 401 }), false);
  });
});

const refused = (status: number, code?: string) =>
  new AuthActionError({ code, message: "Refused", status }, "fallback");

describe("isStandingRefusal", () => {
  test("a refusal because the viewer lost a role or their membership refreshes the page", () => {
    assert.equal(
      isStandingRefusal(refused(401, "YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER")),
      true,
    );
    assert.equal(isStandingRefusal(refused(403, "YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS")), true);
    assert.equal(isStandingRefusal(refused(403)), true);
    assert.equal(isStandingRefusal(refused(400, "MEMBER_NOT_FOUND")), true);
    assert.equal(isStandingRefusal(refused(400, "USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION")), true);
  });

  test("other failures don't", () => {
    assert.equal(
      isStandingRefusal(refused(400, "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION")),
      false,
    );
    assert.equal(isStandingRefusal(refused(429)), false);
    assert.equal(isStandingRefusal(refused(500)), false);
    assert.equal(isStandingRefusal(new Error("Failed to fetch")), false);
  });
});

describe("isNotAMemberRefusal", () => {
  test("recognizes a viewer who isn't in the workspace any more", () => {
    assert.equal(isNotAMemberRefusal(refused(400, "MEMBER_NOT_FOUND")), true);
    assert.equal(
      isNotAMemberRefusal(refused(403, "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION")),
      true,
    );
  });

  test("a refusal of a member who may not do this isn't one", () => {
    assert.equal(isNotAMemberRefusal(refused(403, "YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS")), false);
    assert.equal(isNotAMemberRefusal(refused(403)), false);
    assert.equal(isNotAMemberRefusal(new Error("MEMBER_NOT_FOUND")), false);
  });
});

describe("refreshAfterRefusal", () => {
  test("re-reads the page after a refusal of the viewer's standing, and only then", () => {
    let refreshes = 0;
    const onError = refreshAfterRefusal(() => {
      refreshes += 1;
      return Promise.resolve();
    });
    onError(refused(403, "YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_ORGANIZATION"));
    onError(refused(400, "MEMBER_NOT_FOUND"));
    assert.equal(refreshes, 2);
    onError(refused(400, "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION"));
    onError(refused(429));
    onError(new Error("Failed to fetch"));
    assert.equal(refreshes, 2);
  });
});

/** A refused removal, as `authResult` throws it. */
const refusal = (code: string, status: number) =>
  new AuthActionError({ code, message: "server words", status }, "Couldn't remove them.");

describe("removing an owner as an admin", () => {
  test("is refused in the app's words, as a standing refusal that re-reads the team", () => {
    const error = refusal("ONLY_OWNERS_CAN_REMOVE_AN_OWNER", 403);
    assert.equal(error.message, "Only owners can remove an owner.");
    assert.equal(isStandingRefusal(error), true);
    assert.equal(removalRefusal(error), error);
  });

  test("an older server's 'only owner' refusal reads the same for someone else", () => {
    const mapped = removalRefusal(
      refusal("YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER", 400),
    );
    assert.equal(mapped.message, "Only owners can remove an owner.");
    assert.equal(isStandingRefusal(mapped), true);
  });

  test("any other refusal is kept as it is", () => {
    const error = refusal("YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER", 403);
    assert.equal(removalRefusal(error), error);
    const plain = new Error("Failed to fetch");
    assert.equal(removalRefusal(plain), plain);
  });
});
