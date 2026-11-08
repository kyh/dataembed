import "./testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { like } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimit } from "@repo/db/drizzle-schema-auth";

import type { RateLimit } from "./rate-limit";
import { takeClientRateLimit, takeRateLimit } from "./rate-limit";
import { dbSuiteSkip } from "./testing/db-suite";

/**
 * Per-person and per-IP limits on the Postgres counters: a window from the first counted call,
 * every call counted once even when they race, refusals until the window ends, and one count per
 * person or IP.
 */
const limit: RateLimit = {
  id: `test-${randomUUID()}`,
  max: 3,
  message: "Slow down.",
  windowMs: 60_000,
};

const tooMany = { code: "TOO_MANY_REQUESTS", message: "Slow down." };

describe("rate limits", { skip: dbSuiteSkip }, () => {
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

  test("counts a client IP on its own, apart from a person with the same id", async () => {
    const ip = "203.0.113.7";
    const now = Date.now();
    for (let call = 0; call < 3; call += 1) {
      await takeClientRateLimit(limit, ip, now);
    }
    await assert.rejects(takeClientRateLimit(limit, ip, now), tooMany);
    await takeRateLimit(limit, ip, now);
  });
});
