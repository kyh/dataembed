import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { authErrorMessage, authResult, isSlugTaken } from "./auth-result";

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

  test("says to wait when rate limited", () => {
    assert.equal(
      authErrorMessage({ message: "Too many requests", status: 429 }, "fallback"),
      "Too many attempts. Wait a minute and try again.",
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
