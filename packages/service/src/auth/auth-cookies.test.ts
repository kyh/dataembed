import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";

import { getAuth } from "./auth";

describe("session cookie", () => {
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
