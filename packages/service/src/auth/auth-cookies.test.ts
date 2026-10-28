import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";

import { getAuth } from "./auth";

/**
 * SameSite is the cross-SITE half of the defense for `/api/orpc`: oRPC ships no
 * CSRF token and the route sets no CORS headers, so a forged cross-site POST is
 * harmless only while the browser refuses to attach this cookie to it. The
 * same-site *cross-origin* case — a sibling subdomain, another port — does get
 * the cookie, and is covered instead by the route's own origin check. Nothing
 * else in the gate can catch a regression here: typecheck and build are happy
 * with any valid value, and loosening it to `"none"` silently re-opens CSRF for
 * every mutation in the app.
 *
 * Read the *resolved* attributes rather than the config literal: a plugin, a
 * `crossSubDomainCookies` option, or a better-auth default can decide this too,
 * and asserting the literal against itself would prove nothing.
 */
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
