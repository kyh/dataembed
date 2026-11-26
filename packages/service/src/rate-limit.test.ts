import "./testing/trusted-proxy-env";

import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { eq, inArray, like } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimits } from "@repo/db/drizzle-schema-auth";

import { APP_URL } from "./auth/app-url";
import { getAuth } from "./auth/auth";
import type { RateLimit } from "./rate-limit";
import { RATE_LIMITS, takeClientRateLimit, takeRateLimit } from "./rate-limit";
import { dbSuiteSkip } from "./testing/db-suite";
import { until } from "./testing/timing";

const limit: RateLimit = {
  id: `test-${randomUUID()}`,
  max: 3,
  message: "Slow down.",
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

    for (let call = 0; call < 3; call += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
      await takeRateLimit(limit, person, start + call * 1000);
    }

    await assert.rejects(takeRateLimit(limit, person, start + 30_000), tooMany);
    await assert.rejects(takeRateLimit(limit, person, start + 59_999), tooMany);
    await takeRateLimit(limit, person, start + 60_000);
    await takeRateLimit(limit, person, start + 60_001);
  });

  test("counts racing calls once each, and each person on their own", async () => {
    const person = randomUUID();
    const now = Date.now();

    const outcomes = await Promise.allSettled(
      Array.from({ length: 8 }, () => takeRateLimit(limit, person, now)),
    );

    assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 3);
    await takeRateLimit(limit, randomUUID(), now);
  });

  test("counts a client IP on its own, apart from a person with the same id", async () => {
    const ip = "203.0.113.7";
    const now = Date.now();

    for (let call = 0; call < 3; call += 1) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await takeClientRateLimit(limit, ip, now);
    }

    await assert.rejects(takeClientRateLimit(limit, ip, now), tooMany);
    await takeRateLimit(limit, ip, now);
  });

  test("our longest window outlives better-auth pruning its own counters", async () => {
    const longest: RateLimit = {
      ...limit,
      max: 1,
      windowMs: Math.max(...Object.values(RATE_LIMITS).map(({ windowMs }) => windowMs)),
    };

    const person = randomUUID();
    await takeRateLimit(longest, person, Date.now() - longest.windowMs + 60_000);
    const pruned = `stale|${randomUUID()}`;
    const ip = `198.18.${randomInt(256)}.${randomInt(1, 255)}`;
    const signIn = `${ip}|/sign-in/email`;
    await db.insert(rateLimits).values([
      { count: 1, id: randomUUID(), key: pruned, lastRequest: 0 },
      { count: 1, id: randomUUID(), key: signIn, lastRequest: Date.now() - 61_000 },
    ]);

    try {
      await getAuth().handler(
        new Request(`${APP_URL}/api/auth/sign-in/email`, {
          body: JSON.stringify({ email: `${randomUUID()}@example.com`, password: "wrong" }),
          headers: { "content-type": "application/json", origin: APP_URL, "x-forwarded-for": ip },
          method: "POST",
        }),
      );
      await until(async () => {
        const rows = await db.select().from(rateLimits).where(eq(rateLimits.key, pruned));

        return rows.length === 0;
      }, "better-auth pruned its rows");
      await assert.rejects(takeRateLimit(longest, person), tooMany);
    } finally {
      await db.delete(rateLimits).where(inArray(rateLimits.key, [pruned, signIn]));
    }
  });
});
