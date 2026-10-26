import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import type { ApiKeyScope } from "@repo/contract/ai/ai-schema";
import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";
import { createRouterClient } from "@orpc/server";

import type { ApiKeyAuthResult } from "../api-keys/api-key-auth";
import type { ORPCContext } from "../orpc";
import { appRouter } from "../root-router";

/**
 * `requireWorkspace` sits on the implementer, so it runs before input validation:
 * an anonymous caller is told to sign in, and an under-scoped API key that it
 * lacks the scope, not how its input was wrong. Moving it onto the procedure
 * would still typecheck and flip those answers to BAD_REQUEST.
 *
 * None of these calls but the last reach a handler or a membership check, so
 * nothing queries: postgres-js connects lazily, and whatever `POSTGRES_URL` the
 * `test` script sets is never dialled. The last looks up memberships (and makes
 * one), so it needs the test database.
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

const keyWith = (scopes: ApiKeyScope[]): ApiKeyAuthResult => ({
  key: { creatorRole: "admin", id: "key-1", name: "Script", organizationId: "org-1", scopes },
  ok: true,
});

const callerFor = (principal: Pick<ORPCContext, "apiKey" | "session">) =>
  createRouterClient(appRouter, { context: { ...principal, db, headers: new Headers() } });

const anonymous = callerFor({ apiKey: null, session: null });

describe("procedure authorization", () => {
  after(async () => {
    // Only the membership lookup dials the database; end the client so the process can exit.
    await db.$client.end({ timeout: 2 });
  });

  test("rejects unauthenticated callers before validating input", async () => {
    await assert.rejects(anonymous.records.list({ limit: 0, object: "" }), {
      code: "UNAUTHORIZED",
    });
    await assert.rejects(anonymous.objects.create({ labelPlural: "", labelSingular: "" }), {
      code: "UNAUTHORIZED",
    });
  });

  test("rejects an invalid API key with its reason", async () => {
    const revoked = callerFor({
      apiKey: { message: "This API key has been revoked.", ok: false },
      session: null,
    });
    await assert.rejects(revoked.records.list({ object: "people" }), {
      code: "UNAUTHORIZED",
      message: "This API key has been revoked.",
    });
  });

  test("rejects an API key without the scope before validating input", async () => {
    const reader = callerFor({ apiKey: keyWith(["records:read"]), session: null });
    await assert.rejects(reader.records.create({ object: "", values: {} }), {
      code: "FORBIDDEN",
    });
    await assert.rejects(reader.objects.list(), { code: "FORBIDDEN" });
  });

  test("keeps session-only procedures away from API keys", async () => {
    const admin = callerFor({
      apiKey: keyWith(["records:read", "records:write", "schema:read", "schema:write"]),
      session: null,
    });
    await assert.rejects(admin.dataSources.list(), { code: "FORBIDDEN" });
    await assert.rejects(admin.apiKeys.list(), { code: "FORBIDDEN" });
    // Reads too, so the refusal doesn't talk about managing settings.
    await assert.rejects(admin.workspace.list(), {
      code: "FORBIDDEN",
      message:
        "This needs a signed-in session: API keys can't use it. Sign in to dataembed instead.",
    });
  });

  test("validates the input of an authorized caller", async () => {
    const reader = callerFor({ apiKey: keyWith(["records:read"]), session: null });
    await assert.rejects(reader.records.list({ limit: 0, object: "" }), { code: "BAD_REQUEST" });
  });

  test(
    "gives a signed-in person who belongs to no workspace a personal one",
    {
      skip: process.env.TEST_POSTGRES_URL
        ? false
        : "looks up memberships: TEST_POSTGRES_URL is unset",
    },
    async () => {
      const userId = randomUUID();
      await db.insert(user).values({ email: `${userId}@example.com`, id: userId, name: "Nomad" });
      try {
        const signedIn = callerFor({
          apiKey: null,
          session: {
            session: { ...mockSession.session, userId },
            user: {
              ...mockSession.user,
              email: `${userId}@example.com`,
              id: userId,
              name: "Nomad",
            },
          },
        });
        const { workspaces } = await signedIn.workspace.list();
        assert.deepEqual(
          workspaces.map((workspace) => [workspace.name, workspace.role, workspace.current]),
          [["Nomad's workspace", "owner", true]],
        );
      } finally {
        const memberships = await db
          .select({ organizationId: member.organizationId })
          .from(member)
          .where(eq(member.userId, userId));
        const organizationIds = memberships.map((row) => row.organizationId);
        if (organizationIds.length > 0) {
          await db.delete(organization).where(inArray(organization.id, organizationIds));
        }
        await db.delete(user).where(eq(user.id, userId));
      }
    },
  );
});
