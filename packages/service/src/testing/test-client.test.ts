import "./test-env.ts";

import { after, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimits } from "@repo/db/drizzle-schema-auth";

import { dbSuiteSkip } from "./db-suite.ts";
import { authFetch } from "./oauth.ts";
import { testClientAddress } from "./test-client.ts";
import { until } from "./timing.ts";
import { closeTestPools } from "./workspace.fixture.ts";

describe("the test client", { skip: dbSuiteSkip }, () => {
  after(async () => {
    await db.delete(rateLimits).where(eq(rateLimits.key, `${testClientAddress()}|/ok`));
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
});
