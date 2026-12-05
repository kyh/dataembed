import "./test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { waitlist } from "@repo/db/drizzle-schema";
import { rateLimits } from "@repo/db/drizzle-schema-auth";

import { RATE_LIMITS, rateLimitKey } from "../rate-limit.ts";
import { dbSuiteSkip } from "./db-suite.ts";
import { authFetch } from "./oauth.ts";
import { routerClientFor } from "./router-client.ts";
import { testClientAddress } from "./test-client.ts";
import { until } from "./timing.ts";
import { closeTestPools } from "./workspace.fixture.ts";

const email = `${randomUUID()}@example.com`;

describe("the test client", { skip: dbSuiteSkip }, () => {
  after(async () => {
    await db
      .delete(rateLimits)
      .where(
        inArray(rateLimits.key, [
          `${testClientAddress()}|/ok`,
          rateLimitKey(RATE_LIMITS.waitlistJoin, { address: testClientAddress() }),
        ]),
      );
    await db.delete(waitlist).where(eq(waitlist.email, email));
    await closeTestPools();
  });

  test("better-auth counts this process's requests under its own address", async () => {
    await authFetch("/ok");
    await until(async () => {
      const rows = await db
        .select()
        .from(rateLimits)
        .where(eq(rateLimits.key, `${testClientAddress()}|/ok`));

      return rows.length === 1;
    }, "a rate-limit row under the test client's address");
  });

  test("the app's own limits count its calls under the same address", async () => {
    await routerClientFor({ kind: "anonymous" }).waitlist.join({ email });

    const rows = await db
      .select()
      .from(rateLimits)
      .where(
        eq(
          rateLimits.key,
          rateLimitKey(RATE_LIMITS.waitlistJoin, { address: testClientAddress() }),
        ),
      );

    assert.equal(rows.length, 1);
  });
});
