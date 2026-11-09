import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";

import { getAuth } from "./auth";

// SameSite is the cross-site half of /api/orpc's CSRF defense (oRPC ships no CSRF token), and
// nothing else in the gate catches loosening it to "none". Read the resolved attributes, not the
// config literal: a plugin or a better-auth default can decide them too.
describe("session cookie", () => {
  // Starting better-auth seeds the OAuth provider's resource, which opens the app pool.
  after(async () => {
    await db.$client.end({ timeout: 2 });
  });

  test("is SameSite Lax or Strict, never None", async () => {
    const { authCookies } = await getAuth().$context;
    const sameSite = String(authCookies.sessionToken.attributes.sameSite).toLowerCase();

    assert.ok(
      sameSite === "lax" || sameSite === "strict",
      `session cookie sameSite must be lax or strict, got ${sameSite}`,
    );
  });
});
