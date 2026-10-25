import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { member } from "@repo/db/drizzle-schema-auth";

import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { authenticateApiKey, generateApiKey } from "./api-key-auth";
import { createApiKey } from "./api-keys";

/**
 * A key records the membership it was made under, so leaving (even with a re-invitation) is a
 * missing row, not a comparison of timestamps written by two clocks (the app's for members, the
 * database's for keys). Keys made before that column keep the timestamp rule.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const revokedAt = async (id: string) => {
  const row = await db.query.apiKey.findFirst({ columns: { revokedAt: true }, where: { id } });
  return row?.revokedAt ?? null;
};

describe("API keys and the membership they were made under", { skip }, () => {
  let owner: TestWorkspace;
  let colleague: TestWorkspace;

  /** Adds the colleague to the owner's workspace as an admin; returns the membership id. */
  const join = async () => {
    const id = randomUUID();
    await db.insert(member).values({
      createdAt: new Date(),
      id,
      organizationId: owner.organizationId,
      role: "admin",
      userId: colleague.userId,
    });
    return id;
  };

  /** A key as stored before keys recorded their membership (`creator_member_id` null). */
  const legacy = async (createdAt: Date) => {
    const generated = generateApiKey();
    const [row] = await db
      .insert(apiKey)
      .values({
        createdAt,
        createdBy: owner.userId,
        creatorMemberId: null,
        hash: generated.hash,
        name: "Legacy",
        organizationId: owner.organizationId,
        prefix: generated.prefix,
        scopes: ["records:read"],
      })
      .returning();
    assert.ok(row);
    return { id: row.id, token: generated.token };
  };

  before(async () => {
    owner = await createTestWorkspace("Owner");
    colleague = await createTestWorkspace("Colleague");
  });

  after(async () => {
    await colleague.remove();
    await owner.remove();
    await closeTestPools();
  });

  test("a key made just after joining works, even when the app's clock runs ahead", async () => {
    // The membership's time comes from the app (better-auth), the key's from the database.
    await db
      .update(member)
      .set({ createdAt: new Date(Date.now() + 300) })
      .where(and(eq(member.organizationId, owner.organizationId), eq(member.userId, owner.userId)));
    const { apiKey: created, token } = await createApiKey(owner.workspace, {
      name: "Fresh",
      scopes: ["records:read"],
    });
    const result = await authenticateApiKey(token);
    assert.equal(result.ok, true);
    assert.equal(await revokedAt(created.id), null);
  });

  test("leaving and being invited back leaves the old key dead", async () => {
    const membershipId = await join();
    const asColleague = createWorkspaceContext({
      actor: { id: colleague.userId, name: "Colleague", type: "user" },
      organizationId: owner.organizationId,
      role: "admin",
      userId: colleague.userId,
    });
    const { apiKey: created, token } = await createApiKey(asColleague, {
      name: "Colleague's",
      scopes: ["records:read"],
    });
    const stored = await db.query.apiKey.findFirst({ where: { id: created.id } });
    assert.equal(stored?.creatorMemberId, membershipId);
    const whileMember = await authenticateApiKey(token);
    assert.equal(whileMember.ok, true);

    // Left without the leave hook running, then invited back: a new membership.
    await db.delete(member).where(eq(member.id, membershipId));
    await join();
    assert.deepEqual(await authenticateApiKey(token), {
      message: "This API key's creator left the workspace. Create a new key.",
      ok: false,
    });
    assert.ok(await revokedAt(created.id), "revoked for good");
    assert.deepEqual(await authenticateApiKey(token), {
      message: "This API key has been revoked.",
      ok: false,
    });
  });

  test("a key from before the membership column keeps the timestamp rule", async () => {
    const later = await legacy(new Date(Date.now() + 3_600_000));
    const current = await authenticateApiKey(later.token);
    assert.equal(current.ok, true);

    const older = await legacy(new Date(Date.now() - 86_400_000));
    assert.deepEqual(await authenticateApiKey(older.token), {
      message: "This API key was created before its creator left the workspace. Create a new key.",
      ok: false,
    });
    assert.ok(await revokedAt(older.id));
  });
});
