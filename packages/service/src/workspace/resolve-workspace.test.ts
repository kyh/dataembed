import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member } from "@repo/db/drizzle-schema-auth";

import type { Session } from "../auth/auth";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { resolveWorkspace } from "./resolve-workspace";

/**
 * A request from a tab showing another workspace than the session's is refused (CONFLICT) and
 * never acts there; the message says whether the person still belongs to the tab's workspace.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const STILL_A_MEMBER =
  "This tab shows a different workspace than the one you're signed in to now. Reload the page.";
const NO_LONGER_A_MEMBER =
  "This tab is showing a workspace you're no longer a member of. Reload the page.";

const conflict = (message: string) => (error: Error) =>
  "code" in error && error.code === "CONFLICT" && error.message === message;

/** A session of `person`, active in `activeOrganizationId`. */
const sessionOf = (person: TestWorkspace, activeOrganizationId: string): Session => {
  const now = new Date();
  const id = randomUUID();
  // The organization plugin's field isn't in better-auth's inferred session type.
  const session = {
    activeOrganizationId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 60_000),
    id,
    ipAddress: null,
    token: id,
    updatedAt: now,
    userAgent: null,
    userId: person.userId,
  };
  const user = {
    createdAt: now,
    email: `${person.userId}@example.com`,
    emailVerified: true,
    id: person.userId,
    image: null,
    name: "Carol",
    updatedAt: now,
  };
  return { session, user };
};

describe("a tab showing another workspace", { skip }, () => {
  let carol: TestWorkspace;
  let team: TestWorkspace;

  const resolve = (expectedOrganizationId: string | null) =>
    resolveWorkspace(
      { apiKey: null, expectedOrganizationId, session: sessionOf(carol, carol.organizationId) },
      "any",
    );

  before(async () => {
    carol = await createTestWorkspace("Carol");
    team = await createTestWorkspace("Team");
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: team.organizationId,
      role: "member",
      userId: carol.userId,
    });
  });

  after(async () => {
    await carol.remove();
    await team.remove();
    await closeTestPools();
  });

  test("one the person still belongs to: refused, without saying they left", async () => {
    await assert.rejects(resolve(team.organizationId), conflict(STILL_A_MEMBER));
  });

  test("no header, or the session's own workspace: acts there", async () => {
    const unlabeled = await resolve(null);
    assert.equal(unlabeled.organizationId, carol.organizationId);
    const own = await resolve(carol.organizationId);
    assert.equal(own.organizationId, carol.organizationId);
  });

  test("one the person was removed from: refused, saying so", async () => {
    await db
      .delete(member)
      .where(and(eq(member.organizationId, team.organizationId), eq(member.userId, carol.userId)));
    await assert.rejects(resolve(team.organizationId), conflict(NO_LONGER_A_MEMBER));
  });
});
