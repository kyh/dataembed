import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import { createRouterClient } from "@orpc/server";

import type { ORPCContext } from "../orpc";
import { appRouter } from "../root-router";

/**
 * `requireSession` sits on the implementer, so it runs before input validation:
 * an anonymous caller is told to sign in, not how its input was wrong. Moving it
 * onto the procedure would still typecheck and flip those answers to BAD_REQUEST.
 *
 * None of these calls reach a handler, so nothing queries: postgres-js connects
 * lazily, and whatever `POSTGRES_URL` the `test` script sets is never dialled.
 */

const mockSession = {
  session: {
    createdAt: new Date("2024-01-01"),
    expiresAt: new Date("2099-01-01"),
    id: "session-1",
    ipAddress: null,
    token: "token",
    updatedAt: new Date("2024-01-01"),
    userAgent: null,
    userId: "user-1",
  },
  user: {
    createdAt: new Date("2024-01-01"),
    email: "test@example.com",
    emailVerified: true,
    id: "user-1",
    image: null,
    name: "Test User",
    updatedAt: new Date("2024-01-01"),
  },
} satisfies NonNullable<ORPCContext["session"]>;

const callerFor = (session: ORPCContext["session"]) =>
  createRouterClient(appRouter, { context: { db, headers: new Headers(), session } });

describe("procedure authorization", () => {
  test("rejects unauthenticated callers before validating input", async () => {
    const anonymous = callerFor(null);

    await assert.rejects(anonymous.search.claimSessions({ sessionIds: [] }), {
      code: "UNAUTHORIZED",
    });
    await assert.rejects(anonymous.search.listSessions({ limit: 0 }), { code: "UNAUTHORIZED" });
  });

  test("validates the input of a signed-in caller", async () => {
    const signedIn = callerFor(mockSession);

    await assert.rejects(signedIn.search.claimSessions({ sessionIds: [] }), {
      code: "BAD_REQUEST",
    });
    await assert.rejects(signedIn.search.listSessions({ limit: 0 }), { code: "BAD_REQUEST" });
  });

  test("leaves public procedures open to anonymous callers", async () => {
    const anonymous = callerFor(null);

    await assert.rejects(anonymous.search.getSession({ sessionId: "nope" }), {
      code: "BAD_REQUEST",
    });
  });
});
