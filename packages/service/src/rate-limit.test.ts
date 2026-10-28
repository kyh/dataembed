import "./testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { like } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimit } from "@repo/db/drizzle-schema-auth";

import type { RateLimit } from "./rate-limit";
import { takeRateLimit } from "./rate-limit";

/**
 * Per-person limits on the Postgres counters: a window from the first counted call, every call
 * counted once even when they race, refusals until the window ends, and one count per person.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const limit: RateLimit = {
  id: `test-${randomUUID()}`,
  max: 3,
  message: "Slow down.",
  windowMs: 60_000,
};

const tooMany = (error: Error) =>
  "code" in error && error.code === "TOO_MANY_REQUESTS" && error.message === "Slow down.";

describe("rate limits", { skip }, () => {
  after(async () => {
    await db.delete(rateLimit).where(like(rateLimit.key, `%|${limit.id}`));
    await db.$client.end({ timeout: 2 });
  });

  test("allows `max` calls in a window, refuses the rest until it ends", async () => {
    const person = randomUUID();
    const start = 1_000_000_000_000;
    for (let call = 0; call < 3; call += 1) {
      await takeRateLimit(limit, person, start + call * 1000);
    }
    await assert.rejects(takeRateLimit(limit, person, start + 30_000), tooMany);
    await assert.rejects(takeRateLimit(limit, person, start + 59_999), tooMany);
    // The window runs from its first call, whatever came after.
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
});
