import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ORPCError } from "@orpc/client";

import { isStandingRefusal, refreshAfterRefusal } from "./team-refusals";

describe("isStandingRefusal", () => {
  test("a refusal because the viewer lost a role, their membership or their session is one", () => {
    for (const code of ["FORBIDDEN", "NOT_FOUND", "UNAUTHORIZED"]) {
      assert.equal(isStandingRefusal(new ORPCError(code, { message: "No." })), true, code);
    }
  });

  test("other failures aren't", () => {
    for (const code of ["BAD_REQUEST", "CONFLICT", "TOO_MANY_REQUESTS", "INTERNAL_SERVER_ERROR"]) {
      assert.equal(isStandingRefusal(new ORPCError(code, { message: "No." })), false, code);
    }
    assert.equal(isStandingRefusal(new Error("Network down")), false);
  });
});

describe("refreshAfterRefusal", () => {
  test("re-reads the page after a refusal of the viewer's standing, and only then", () => {
    let refreshes = 0;
    const onError = refreshAfterRefusal(() => {
      refreshes += 1;
      return Promise.resolve();
    });
    onError(new ORPCError("BAD_REQUEST", { message: "Already a member." }));
    assert.equal(refreshes, 0);
    onError(new ORPCError("FORBIDDEN", { message: "Ask an owner or admin." }));
    assert.equal(refreshes, 1);
  });
});
