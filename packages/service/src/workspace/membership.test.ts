import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-contract";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import {
  member,
  organization,
  session as sessionTable,
  user as userTable,
} from "@repo/db/drizzle-schema-auth";

import { authenticateApiKey, generateApiKey } from "../api-keys/api-key-auth";
import { copilotPrincipalIsMember } from "../agent-tools/copilot-auth";
import { revokeKeysMadeBy } from "../api-keys/api-keys";
import type { Session } from "../auth/auth";
import { ensureWorkspace } from "../crm/bootstrap";
import { listRecords } from "../crm/records";
import { deleteWorkspace } from "../crm/team";
import { managedSchemaName } from "../datasource/managed/schema-manager";
import { getManagedPool } from "../datasource/pool-cache";
import { routerClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace, membershipOf } from "../testing/workspace-fixture";
import { resolveWorkspace } from "./resolve-workspace";
import type { WorkspaceContext } from "./workspace-context";

/**
 * Membership and roles: members read but don't administer; leaving a workspace ends the
 * person's API keys and copilot access; a session whose workspace is gone falls back to the
 * person's own; deleting a workspace drops its managed schema.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const hasCode = (code: string, message?: RegExp) => (error: Error) =>
  "code" in error && error.code === code && (!message || message.test(error.message));

/** A better-auth session as `getSession` returns it, active in `activeOrganizationId`. */
const sessionOf = (
  person: TestWorkspace,
  sessionId: string,
  activeOrganizationId: string | null,
): Session => {
  const now = new Date();
  const session = {
    activeOrganizationId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 60_000),
    id: sessionId,
    ipAddress: null,
    token: sessionId,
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
    name: "Bob",
    updatedAt: now,
  };
  return { session, user };
};

/** Inserts a key `createdBy` made in `organizationId`; returns its token. */
const insertKey = async (organizationId: string, createdBy: string) => {
  const generated = generateApiKey();
  await db.insert(apiKey).values({
    createdBy,
    creatorMemberId: await membershipOf(organizationId, createdBy),
    hash: generated.hash,
    name: "Bob's script",
    organizationId,
    prefix: generated.prefix,
    scopes: ["records:read"],
  });
  return generated.token;
};

/** How many companies a workspace has (a page holds them all here). */
const companiesOf = async (workspace: WorkspaceContext) => {
  const page = await listRecords(workspace, { limit: 200, object: "companies" });
  return page.rows.length;
};

const schemaExists = async (schema: string) => {
  const [row] = await getManagedPool().unsafe("SELECT to_regnamespace($1)::text AS oid", [schema]);
  return row?.oid !== null && row?.oid !== undefined;
};

describe("workspace membership", { skip }, () => {
  let alice: TestWorkspace;
  let bob: TestWorkspace;

  before(async () => {
    alice = await createTestWorkspace("Alice");
    bob = await createTestWorkspace("Bob");
    await ensureWorkspace(alice.organizationId);
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: alice.organizationId,
      role: "member",
      userId: bob.userId,
    });
  });

  after(async () => {
    await alice.remove();
    await bob.remove();
    await closeTestPools();
  });

  test("a session carries the membership's role", async () => {
    const workspace = await resolveWorkspace(
      { kind: "session", session: sessionOf(bob, randomUUID(), alice.organizationId) },
      null,
    );
    assert.equal(workspace.organizationId, alice.organizationId);
    assert.equal(workspace.role, "member");
  });

  test("members read records but can't administer the workspace", async () => {
    const bobsTab = () =>
      routerClientFor({
        kind: "session",
        session: sessionOf(bob, randomUUID(), alice.organizationId),
      });
    const page = await bobsTab().records.list({ object: "companies" });
    assert.ok(page.rows.length > 0);
    const refusals: [string, () => Promise<object>][] = [
      [
        "create an API key",
        () => bobsTab().apiKeys.create({ name: "Mine", scopes: ["records:read"] }),
      ],
      [
        "change AI settings",
        () =>
          bobsTab().ai.updateSettings({ model: "anthropic/claude-sonnet-5", provider: "gateway" }),
      ],
      ["delete an object", () => bobsTab().objects.delete({ object: "deals" })],
      [
        "delete a field",
        () => bobsTab().attributes.delete({ attribute: "amount", object: "deals" }),
      ],
    ];
    for (const [action, attempt] of refusals) {
      await assert.rejects(
        attempt(),
        hasCode(
          "FORBIDDEN",
          /^Only workspace owners and admins can do this\. Ask an owner or admin\.$/u,
        ),
        action,
      );
    }
    // A role stored as a list reads as its strongest.
    await db
      .update(member)
      .set({ role: "member,admin" })
      .where(eq(member.id, await membershipOf(alice.organizationId, bob.userId)));
    try {
      const { apiKey: created } = await bobsTab().apiKeys.create({
        name: "Admin's",
        scopes: ["records:read"],
      });
      assert.equal(created.name, "Admin's");
      assert.deepEqual(await bobsTab().objects.delete({ object: "deals" }), { deleted: true });
    } finally {
      await db
        .update(member)
        .set({ role: "member" })
        .where(eq(member.id, await membershipOf(alice.organizationId, bob.userId)));
    }
  });

  test("leaving a workspace ends the person's keys and copilot access", async () => {
    const revoked = await insertKey(alice.organizationId, bob.userId);
    const orphaned = await insertKey(alice.organizationId, bob.userId);
    const authenticated = await authenticateApiKey(revoked);
    assert.equal(authenticated.ok, true);
    const bobPrincipal = {
      attributes: { organizationId: alice.organizationId, threadId: randomUUID() },
      principalId: bob.userId,
    };
    const alicePrincipal = { ...bobPrincipal, principalId: alice.userId };
    assert.equal(await copilotPrincipalIsMember(bobPrincipal), true);

    await revokeKeysMadeBy(db, alice.organizationId, bob.userId);
    assert.deepEqual(await authenticateApiKey(revoked), {
      message: "This API key has been revoked.",
      ok: false,
    });
    // A key the revocation didn't reach (or one made after) stops working with the membership.
    await db
      .update(apiKey)
      .set({ revokedAt: null })
      .where(eq(apiKey.organizationId, alice.organizationId));
    await db.delete(member).where(eq(member.userId, bob.userId));
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: bob.organizationId,
      role: "owner",
      userId: bob.userId,
    });
    assert.deepEqual(await authenticateApiKey(orphaned), {
      message: "This API key's creator left the workspace. Create a new key.",
      ok: false,
    });
    assert.equal(await copilotPrincipalIsMember(bobPrincipal), false);
    assert.equal(await copilotPrincipalIsMember(alicePrincipal), true);
    assert.equal(
      await copilotPrincipalIsMember({ attributes: {}, principalId: alice.userId }),
      false,
    );
  });

  test("a ban ends the person's copilot access; an expired or lifted one doesn't", async () => {
    const principal = {
      attributes: { organizationId: alice.organizationId, threadId: randomUUID() },
      principalId: alice.userId,
    };
    const ban = (values: { banExpires: Date | null; banned: boolean }) =>
      db.update(userTable).set(values).where(eq(userTable.id, alice.userId));
    try {
      await ban({ banExpires: null, banned: true });
      assert.equal(await copilotPrincipalIsMember(principal), false);
      await ban({ banExpires: new Date(Date.now() + 60_000), banned: true });
      assert.equal(await copilotPrincipalIsMember(principal), false);
      await ban({ banExpires: new Date(Date.now() - 60_000), banned: true });
      assert.equal(await copilotPrincipalIsMember(principal), true, "an expired ban is over");
    } finally {
      await ban({ banExpires: null, banned: false });
    }
    assert.equal(await copilotPrincipalIsMember(principal), true);
  });

  test("a session in a workspace the person left falls back to their own", async () => {
    const sessionId = randomUUID();
    await db.insert(sessionTable).values({
      activeOrganizationId: alice.organizationId,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      id: sessionId,
      token: sessionId,
      updatedAt: new Date(),
      userId: bob.userId,
    });
    const workspace = await resolveWorkspace(
      { kind: "session", session: sessionOf(bob, sessionId, alice.organizationId) },
      null,
    );
    assert.equal(workspace.organizationId, bob.organizationId);
    assert.equal(workspace.role, "owner");
    const stored = await db.query.session.findFirst({ where: { id: sessionId } });
    assert.equal(stored?.activeOrganizationId, bob.organizationId);

    // Someone left with no workspace at all gets a new personal one, as its owner.
    const loner = await createTestWorkspace("Loner");
    let personal = "";
    try {
      await db.delete(member).where(eq(member.userId, loner.userId));
      const fallback = await resolveWorkspace(
        { kind: "session", session: sessionOf(loner, randomUUID(), null) },
        null,
      );
      personal = fallback.organizationId;
      assert.notEqual(personal, loner.organizationId);
      assert.equal(fallback.role, "owner");
    } finally {
      await db.delete(organization).where(eq(organization.id, personal));
      await loner.remove();
    }
  });

  test("a tab still showing a workspace the person left can't act in another one", async () => {
    // Bob is no longer a member of Alice's workspace (see above); his tab still shows it.
    await ensureWorkspace(bob.organizationId);
    const session = sessionOf(bob, randomUUID(), alice.organizationId);
    const tabShowing = (organizationId: string | null) =>
      routerClientFor(
        { kind: "session", session },
        new Headers(organizationId ? { [WORKSPACE_HEADER]: organizationId } : {}),
      );
    const companies = await companiesOf(bob.workspace);

    await assert.rejects(
      tabShowing(alice.organizationId).records.create({
        object: "companies",
        records: [{ values: {} }],
      }),
      hasCode(
        "CONFLICT",
        /^This tab is showing a workspace you're no longer a member of\. Reload the page\.$/u,
      ),
    );
    assert.equal(await companiesOf(bob.workspace), companies, "nothing was written");

    const own = await tabShowing(bob.organizationId).workspace.get({});
    assert.equal(own.workspace.id, bob.organizationId);
    const unlabeled = await tabShowing(null).workspace.get({});
    assert.equal(unlabeled.workspace.id, bob.organizationId, "no header: the fallback applies");
  });

  test("deleting a workspace drops its managed schema", async () => {
    const doomed = await createTestWorkspace("Doomed");
    await ensureWorkspace(doomed.organizationId);
    const schema = managedSchemaName(doomed.organizationId);
    assert.equal(await schemaExists(schema), true);
    assert.deepEqual(await deleteWorkspace(doomed.workspace, "Doomed's workspace"), {
      deleted: true,
    });
    assert.equal(await schemaExists(schema), false);
    const gone = await db.query.organization.findFirst({ where: { id: doomed.organizationId } });
    assert.equal(gone, undefined);
    await doomed.remove();
  });
});
