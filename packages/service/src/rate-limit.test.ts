import "./testing/trusted-proxy-env.ts";

import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import { eq, inArray, like } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimits } from "@repo/db/drizzle-schema-auth";

import { APP_URL } from "./auth/app-url.ts";
import { getAuth } from "./auth/auth.ts";
import type { RateLimit } from "./rate-limit.ts";
import { RATE_LIMITS, takeRateLimit } from "./rate-limit.ts";
import { dbSuiteSkip } from "./testing/db-suite.ts";
import { until } from "./testing/timing.ts";

const limit: RateLimit<"person"> = {
  id: `test-${randomUUID()}`,
  max: 3,
  message: "Slow down.",
  per: "person",
  windowMs: 60_000,
};

const tooMany = { code: "TOO_MANY_REQUESTS", message: "Slow down." };

describe("rate limits", { skip: dbSuiteSkip }, () => {
  after(async () => {
    await db.delete(rateLimits).where(like(rateLimits.key, `%|${limit.id}`));
    await db.$client.end({ timeout: 2 });
  });

  test("allows `max` calls in a window, refuses the rest until it ends", async () => {
    const person = randomUUID();
    const start = Date.now();

    await runInOrder(
      Array.from({ length: 3 }, (_, call) => call),
      async (call) => {
        await takeRateLimit(limit, { person }, start + call * 1000);
      },
    );

    await assert.rejects(takeRateLimit(limit, { person }, start + 30_000), tooMany);
    await assert.rejects(takeRateLimit(limit, { person }, start + 59_999), tooMany);
    await takeRateLimit(limit, { person }, start + 60_000);
    await takeRateLimit(limit, { person }, start + 60_001);
  });

  test("counts racing calls once each, and each person on their own", async () => {
    const person = randomUUID();
    const now = Date.now();

    const outcomes = await Promise.allSettled(
      Array.from({ length: 8 }, async () => {
        await takeRateLimit(limit, { person }, now);
      }),
    );

    assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 3);
    await takeRateLimit(limit, { person: randomUUID() }, now);
  });

  test("counts each subject apart, under limits that share an id", async () => {
    const byAddress: RateLimit<"address"> = { ...limit, per: "address" };
    const subject = "203.0.113.7";
    const now = Date.now();

    await runInOrder(
      Array.from({ length: 3 }, (_, call) => call),
      async () => {
        await takeRateLimit(byAddress, { address: subject }, now);
      },
    );

    await assert.rejects(takeRateLimit(byAddress, { address: subject }, now), tooMany);
    await takeRateLimit(limit, { person: subject }, now);
  });

  test("our longest window outlives better-auth pruning its own counters", async () => {
    const longest: RateLimit<"person"> = {
      ...limit,
      max: 1,
      windowMs: Math.max(...Object.values(RATE_LIMITS).map(({ windowMs }) => windowMs)),
    };

    const person = randomUUID();
    await takeRateLimit(longest, { person }, Date.now() - longest.windowMs + 60_000);
    const pruned = `stale|${randomUUID()}`;
    const ip = `198.18.${randomInt(256)}.${randomInt(1, 255)}`;
    const signIn = `${ip}|/sign-in/email-otp`;
    await db.insert(rateLimits).values([
      { count: 1, id: randomUUID(), key: pruned, lastRequest: 0 },
      { count: 1, id: randomUUID(), key: signIn, lastRequest: Date.now() - 61_000 },
    ]);

    try {
      await getAuth().handler(
        new Request(`${APP_URL}/api/auth/sign-in/email-otp`, {
          body: JSON.stringify({ email: `${randomUUID()}@example.com`, otp: "000000" }),
          headers: { "content-type": "application/json", origin: APP_URL, "x-forwarded-for": ip },
          method: "POST",
        }),
      );
      await until(async () => {
        const rows = await db.select().from(rateLimits).where(eq(rateLimits.key, pruned));

        return rows.length === 0;
      }, "better-auth pruned its rows");
      await assert.rejects(takeRateLimit(longest, { person }), tooMany);
    } finally {
      await db.delete(rateLimits).where(inArray(rateLimits.key, [pruned, signIn]));
    }
  });
});
