import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { organization, user } from "@repo/db/drizzle-schema-auth";

import { ensureWorkspace } from "../crm/bootstrap";
import { managedSchemaName } from "../datasource/managed/schema-manager";
import { getManagedPool } from "../datasource/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { createORPCContext } from "../orpc-context";
import { dbSuiteSkip } from "../testing/db-suite";
import type { SignedUpPerson } from "../testing/people";
import { asPerson, signUp } from "../testing/people";
import { routerClientFor } from "../testing/router-client";
import { closeTestPools } from "../testing/workspace-fixture";
import { resolveWorkspace } from "../workspace/resolve-workspace";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { apiKeyStillValid } from "./api-key-auth";
import { createApiKey } from "./api-keys";

/**
 * A key acts with its creator's standing as it is now, through the team procedures: a demoted
 * admin's key loses admin power, leaving revokes it for good (also when the person is invited
 * back), and a ban pauses it until it is lifted.
 */

/** The principal a request with this key carries. */
const principalOf = async (token: string) => {
  const context = await createORPCContext({
    headers: new Headers({ authorization: `Bearer ${token}` }),
  });
  return context.principal;
};

/** The workspace context a request with this key resolves to (throws as the API would). */
const asKey = async (token: string) => await resolveWorkspace(await principalOf(token), null);

/** The API as this key. */
const clientOf = async (token: string) => routerClientFor(await principalOf(token));

const revokedAt = async (id: string) => {
  const row = await db.query.apiKey.findFirst({ columns: { revokedAt: true }, where: { id } });
  return row?.revokedAt ?? null;
};

/** The organization and role a key resolves with. */
const resolved = async (token: string) => {
  const workspace = await asKey(token);
  return { organizationId: workspace.organizationId, role: workspace.role };
};

describe("API keys and their creator's standing", { skip: dbSuiteSkip }, () => {
  let owner: SignedUpPerson;
  let bob: SignedUpPerson;
  let organizationId = "";
  const people: string[] = [];

  /** Owner invites Bob with `role`; Bob accepts. */
  const invite = async (role: "admin" | "member") => {
    const { invitation } = await asPerson(owner).workspace.invite({
      email: bob.email,
      role,
    });
    await asPerson(bob).workspace.acceptInvitation({ id: invitation.id });
  };

  /** A key Bob creates while an admin. */
  const bobsKey = async (name: string) => {
    const bobAdmin = createWorkspaceContext({
      actor: { id: bob.id, name: "Bob", type: "user" },
      organizationId,
      role: "admin",
      userId: bob.id,
    });
    return await createApiKey(bobAdmin, {
      name,
      scopes: ["records:read", "schema:read", "schema:write"],
    });
  };

  before(async () => {
    owner = await signUp("Owner");
    bob = await signUp("Bob");
    people.push(owner.id, bob.id);
    ({ organizationId } = owner);
    await ensureWorkspace(organizationId);
  });

  after(async () => {
    const memberships = await db.query.member.findMany({
      columns: { organizationId: true },
      where: { userId: { in: people } },
    });
    const organizations = [
      ...new Set([organizationId, ...memberships.map((row) => row.organizationId)]),
    ];
    for (const id of organizations) {
      await getManagedPool().unsafe(
        `DROP SCHEMA IF EXISTS ${quoteIdent(managedSchemaName(id))} CASCADE`,
      );
    }
    await db.delete(organization).where(inArray(organization.id, organizations));
    await db.delete(user).where(inArray(user.id, people));
    await closeTestPools();
  });

  test("a demoted admin's key keeps member access but loses admin power", async () => {
    await invite("admin");
    const { apiKey: created, token } = await bobsKey("Bob's schema key");
    const asAdmin = await resolved(token);
    assert.equal(asAdmin.role, "admin");

    await asPerson(owner).workspace.updateMemberRole({ email: bob.email, role: "member" });

    const key = await asKey(token);
    assert.equal(key.role, "member");
    const client = await clientOf(token);
    const askAdmin = "Only workspace owners and admins can do this. Ask an owner or admin.";
    await assert.rejects(client.objects.delete({ object: "deals" }), {
      code: "FORBIDDEN",
      message: askAdmin,
    });
    await assert.rejects(client.attributes.delete({ attribute: "amount", object: "deals" }), {
      code: "FORBIDDEN",
      message: askAdmin,
    });
    await assert.rejects(client.objects.update({ object: "companies", primaryKey: ["name"] }), {
      code: "FORBIDDEN",
      message:
        "Only workspace owners and admins can change an object's key. Ask an owner or admin.",
    });
    const page = await client.records.list({ object: "companies" });
    assert.ok(page.rows.length > 0);
    assert.equal(await revokedAt(created.id), null, "a demotion doesn't revoke");
  });

  test("leaving revokes the keys, and coming back doesn't revive them", async () => {
    const { apiKey: created, token } = await bobsKey("Bob's leaving key");
    assert.deepEqual(await asPerson(bob).workspace.leave({}), { left: true });
    assert.ok(await revokedAt(created.id), "leaving revokes the key");
    await assert.rejects(asKey(token), {
      code: "UNAUTHORIZED",
      message: "This API key has been revoked.",
    });

    // A key leaving missed is refused (and revoked) once Bob is back: a new membership.
    await db.update(apiKey).set({ revokedAt: null }).where(eq(apiKey.id, created.id));
    await invite("member");
    assert.equal(await apiKeyStillValid(created.id, organizationId), false);
    assert.ok(await revokedAt(created.id), "a key from before the current membership is revoked");
    await assert.rejects(asKey(token), {
      code: "UNAUTHORIZED",
      message: "This API key has been revoked.",
    });
    // Presented first, such a key says why.
    await db.update(apiKey).set({ revokedAt: null }).where(eq(apiKey.id, created.id));
    await assert.rejects(asKey(token), {
      code: "UNAUTHORIZED",
      message: "This API key's creator left the workspace. Create a new key.",
    });
    assert.ok(await revokedAt(created.id), "revoked for good on sight");
  });

  test("a ban pauses the creator's keys until it is lifted", async () => {
    const owners = createWorkspaceContext({
      actor: { id: owner.id, name: "Owner", type: "user" },
      organizationId,
      role: "owner",
      userId: owner.id,
    });
    const { apiKey: created, token } = await createApiKey(owners, {
      name: "Owner's reader",
      scopes: ["records:read"],
    });
    const suspended = "This API key's creator is suspended.";

    await db.update(user).set({ banExpires: null, banned: true }).where(eq(user.id, owner.id));
    await assert.rejects(asKey(token), { code: "UNAUTHORIZED", message: suspended });
    assert.equal(await apiKeyStillValid(created.id, organizationId), false);

    const tomorrow = new Date(Date.now() + 86_400_000);
    await db.update(user).set({ banExpires: tomorrow }).where(eq(user.id, owner.id));
    await assert.rejects(asKey(token), { code: "UNAUTHORIZED", message: suspended });

    const yesterday = new Date(Date.now() - 86_400_000);
    await db.update(user).set({ banExpires: yesterday }).where(eq(user.id, owner.id));
    const afterExpiry = await resolved(token);
    assert.equal(afterExpiry.role, "owner", "an expired ban is over");

    await db.update(user).set({ banExpires: null, banned: false }).where(eq(user.id, owner.id));
    const unbanned = await resolved(token);
    assert.equal(unbanned.organizationId, organizationId);
    assert.equal(await apiKeyStillValid(created.id, organizationId), true);
    assert.equal(await revokedAt(created.id), null, "a ban doesn't revoke");
  });
});
