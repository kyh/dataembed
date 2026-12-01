import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";

import { getAuth } from "./auth.ts";

describe("auth cookies", () => {
  after(async () => {
    await db.$client.end({ timeout: 2 });
  });

  test("are SameSite Lax or Strict, never None", async () => {
    const { authCookies } = await getAuth().$context;
    const cookies = Object.entries(authCookies);
    assert.ok(cookies.length > 0);

    for (const [name, cookie] of cookies) {
      const sameSite = String(cookie.attributes.sameSite).toLowerCase();
      assert.ok(sameSite === "lax" || sameSite === "strict", `${name}'s sameSite is ${sameSite}`);
    }
  });
});
