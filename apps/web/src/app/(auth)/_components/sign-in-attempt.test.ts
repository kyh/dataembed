import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";

import type { SignInAttempt, SignInEvent } from "./sign-in-attempt.ts";
import { attemptOnLoad, inFlight, nextAttempt } from "./sign-in-attempt.ts";

const idle: SignInAttempt = { kind: "idle" };
const failed: SignInAttempt = { kind: "failed", message: "Too many requests" };
const notApproved: SignInAttempt = { email: null, kind: "notApproved" };

const byEmail: SignInAttempt = {
  email: "ada@example.com",
  kind: "submitting",
  name: "Ada",
  via: "email",
};

const enteringCode: SignInAttempt = { email: "ada@example.com", kind: "code", name: "Ada" };
const byGithub: SignInAttempt = { kind: "submitting", via: "github" };
const leaving: SignInAttempt = { by: "page", kind: "redirecting", via: "email" };

const startEmail: SignInEvent = {
  email: "ada@example.com",
  name: "Ada",
  type: "start",
  via: "email",
};

const startGithub: SignInEvent = { type: "start", via: "github" };

const refused = (code: string, message?: string) =>
  ({
    answer: { data: null, error: { code, message, status: 403 } },
    type: "answered",
  }) satisfies SignInEvent;

const answered = (data: Record<string, boolean | string | null>) =>
  ({
    answer: { data, error: null },
    type: "answered",
  }) satisfies SignInEvent;

const failureOf = (attempt: SignInAttempt | null) =>
  attempt?.kind === "failed" ? attempt.message : null;

describe("attemptOnLoad", () => {
  test("the gate's code offers the waitlist, for an address the page never saw", () => {
    assert.deepEqual(attemptOnLoad({ error: SIGN_UP_NOT_APPROVED }), notApproved);
  });

  test("any other code, the first of several, says the sign-in didn't finish", () => {
    assert.deepEqual(attemptOnLoad({ error: ["state_mismatch", "x"] }), {
      kind: "failed",
      message: "That sign-in didn't finish (state_mismatch). Try again.",
    });
  });

  test("anything that isn't a code's shape opens on nothing", () => {
    for (const error of [undefined, [], "", "<b>hi</b>", "x".repeat(65)]) {
      assert.deepEqual(attemptOnLoad({ error }), idle);
    }
  });
});

describe("nextAttempt", () => {
  test("one attempt at a time: starting while one is in flight is refused", () => {
    for (const busy of [byEmail, byGithub, leaving]) {
      assert.equal(nextAttempt(busy, startEmail), null);
      assert.equal(nextAttempt(busy, startGithub), null);
    }
  });

  test("a new attempt clears the last notice", () => {
    for (const settled of [idle, failed, notApproved]) {
      assert.deepEqual(nextAttempt(settled, startEmail), byEmail);
      assert.deepEqual(nextAttempt(settled, startGithub), byGithub);
    }
  });

  test("the gate's refusal names the address typed; GitHub's has none", () => {
    assert.deepEqual(nextAttempt(byEmail, refused(SIGN_UP_NOT_APPROVED)), {
      email: "ada@example.com",
      kind: "notApproved",
    });
    assert.deepEqual(nextAttempt(byGithub, refused(SIGN_UP_NOT_APPROVED)), notApproved);
  });

  test("any other refusal says the server's words, or its status", () => {
    assert.deepEqual(
      nextAttempt(byEmail, refused("TOO_MANY_REQUESTS", "Too many requests")),
      failed,
    );
    assert.match(failureOf(nextAttempt(byEmail, refused("X"))) ?? "", /403/u);
  });

  test("no answer at all fails with a way to try again", () => {
    for (const submitting of [byEmail, byGithub]) {
      assert.match(
        failureOf(nextAttempt(submitting, { type: "unreachable" })) ?? "",
        /connection/u,
      );
    }
  });

  test("a code sent waits for it to be entered, with the name typed", () => {
    assert.deepEqual(nextAttempt(byEmail, answered({ success: true })), enteringCode);
    assert.equal(inFlight(enteringCode), null);
  });

  test("an accepted code leaves: by the page, or by the auth client when it hands off", () => {
    assert.deepEqual(nextAttempt(enteringCode, answered({ token: "t" })), leaving);
    assert.deepEqual(
      nextAttempt(enteringCode, answered({ redirect: true, url: "/oauth2/consent" })),
      { by: "auth-client", kind: "redirecting", via: "email" },
    );
    assert.deepEqual(
      nextAttempt(byGithub, answered({ redirect: true, url: "https://github.com/login" })),
      { by: "auth-client", kind: "redirecting", via: "github" },
    );
  });

  test("Claude hands off like GitHub, and says Claude when it didn't start", () => {
    const byClaude: SignInAttempt = { kind: "submitting", via: "claude" };

    assert.deepEqual(
      nextAttempt(
        byClaude,
        answered({ redirect: true, url: "https://auth.claude.com/oauth/authorize" }),
      ),
      { by: "auth-client", kind: "redirecting", via: "claude" },
    );
    assert.deepEqual(nextAttempt(byClaude, answered({ url: "https://auth.claude.com" })), {
      kind: "failed",
      message: "Claude sign-in didn't start. Try again.",
    });
  });

  test("a code the gate turns away offers the waitlist; any other refusal stays to try again", () => {
    assert.deepEqual(nextAttempt(enteringCode, refused(SIGN_UP_NOT_APPROVED)), {
      email: "ada@example.com",
      kind: "notApproved",
    });
    assert.equal(nextAttempt(enteringCode, refused("INVALID_OTP")), null);
    assert.equal(nextAttempt(enteringCode, { type: "unreachable" }), null);
  });

  test("going back from the code starts over; back from anything else does nothing", () => {
    assert.deepEqual(nextAttempt(enteringCode, { type: "back" }), idle);

    for (const other of [idle, byEmail, failed]) {
      assert.equal(nextAttempt(other, { type: "back" }), null);
    }
  });

  test("GitHub answering without handing off fails", () => {
    assert.match(failureOf(nextAttempt(byGithub, answered({}))) ?? "", /GitHub/u);
  });

  test("an answer to nothing is refused", () => {
    for (const settledOrLeaving of [idle, leaving]) {
      assert.equal(nextAttempt(settledOrLeaving, refused("X")), null);
      assert.equal(nextAttempt(settledOrLeaving, answered({})), null);
      assert.equal(nextAttempt(settledOrLeaving, { type: "unreachable" }), null);
    }
  });

  test("a page restored from the back/forward cache in flight is usable again", () => {
    for (const busy of [byEmail, byGithub, leaving]) {
      assert.deepEqual(nextAttempt(busy, { type: "restored" }), idle);
    }

    for (const settled of [idle, failed]) {
      assert.equal(nextAttempt(settled, { type: "restored" }), null);
    }
  });
});

describe("inFlight", () => {
  test("names the way an attempt is in flight by, else null", () => {
    assert.deepEqual(
      [idle, byEmail, byGithub, leaving].map((attempt) => inFlight(attempt)),
      [null, "email", "github", "email"],
    );
  });
});
