import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { organization, user } from "@repo/db/drizzle-schema-auth";

import { auth } from "../auth/auth";
import { deleteAttribute } from "../crm/attributes";
import { ensureWorkspace } from "../crm/bootstrap";
import { deleteObject, getObject, updateObject } from "../crm/objects";
import { listRecords } from "../crm/records";
import { managedSchemaName } from "../datasource/managed/schema-manager";
import { getManagedPool } from "../datasource/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { closeTestPools } from "../testing/workspace-fixture";
import { resolveWorkspace } from "../workspace/resolve-workspace";
import type { WorkspaceAccess } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { apiKeyStillValid, authenticateApiKey } from "./api-key-auth";
import { createApiKey } from "./api-keys";

/**
 * A key acts with its creator's standing as it is now, through better-auth's own organization
 * endpoints: a demoted admin's key loses admin power, leaving revokes it for good (also when the
 * person is invited back), and a ban pauses it until it is lifted.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const hasCode = (code: string, message?: string) => (error: Error) =>
  "code" in error && error.code === code && (message === undefined || error.message === message);

/** The `cookie` header for a better-auth `set-cookie` response header. */
const cookieHeaders = (setCookie: string | null) =>
  new Headers({
    cookie: (setCookie ?? "")
      .split(/,(?=\s*[\w.-]+=)/u)
      .map((part) => part.split(";")[0]?.trim() ?? "")
      .filter((part) => part.length > 0)
      .join("; "),
  });

interface Person {
  email: string;
  headers: Headers;
  id: string;
}

const signUp = async (name: string): Promise<Person> => {
  const email = `${randomUUID()}@dataembed.local`;
  const { headers, response } = await auth.api.signUpEmail({
    body: { email, name, password: "password123" },
    returnHeaders: true,
  });
  return { email, headers: cookieHeaders(headers.get("set-cookie")), id: response.user.id };
};

/** The workspace context a request with this key resolves to (throws as the API would). */
const asKey = async (token: string, access: WorkspaceAccess = "schema:write") =>
  await resolveWorkspace({ apiKey: await authenticateApiKey(token), session: null }, access);

const revokedAt = async (id: string) => {
  const row = await db.query.apiKey.findFirst({ columns: { revokedAt: true }, where: { id } });
  return row?.revokedAt ?? null;
};

/** The organization and role a key resolves with. */
const resolved = async (token: string, access: WorkspaceAccess) => {
  const workspace = await asKey(token, access);
  return { organizationId: workspace.organizationId, role: workspace.role };
};

describe("API keys and their creator's standing", { skip }, () => {
  let owner: Person;
  let bob: Person;
  let organizationId = "";
  const people: string[] = [];

  /** Owner invites Bob with `role`; Bob accepts. */
  const invite = async (role: "admin" | "member") => {
    const invitation = await auth.api.createInvitation({
      body: { email: bob.email, organizationId, role },
      headers: owner.headers,
    });
    await auth.api.acceptInvitation({
      body: { invitationId: invitation.id },
      headers: bob.headers,
    });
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
    const membership = await db.query.member.findFirst({ where: { userId: owner.id } });
    organizationId = membership?.organizationId ?? "";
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
    const asAdmin = await resolved(token, "schema:write");
    assert.equal(asAdmin.role, "admin");

    const membership = await db.query.member.findFirst({
      where: { organizationId, userId: bob.id },
    });
    await auth.api.updateMemberRole({
      body: { memberId: membership?.id ?? "", organizationId, role: "member" },
      headers: owner.headers,
    });

    const key = await asKey(token);
    assert.equal(key.role, "member");
    const companies = await getObject(key, "companies");
    const deals = await getObject(key, "deals");
    const amount = deals.attributes.find((row) => row.slug === "amount");
    assert.ok(amount);
    await assert.rejects(
      deleteObject(key, deals.object.id),
      hasCode("FORBIDDEN", "Only workspace admins can delete objects."),
    );
    await assert.rejects(
      deleteAttribute(key, amount.id),
      hasCode("FORBIDDEN", "Only workspace admins can delete fields."),
    );
    await assert.rejects(
      updateObject(key, { id: companies.object.id, primaryKey: ["name"] }),
      hasCode("FORBIDDEN", "Only workspace admins can change an object's key."),
    );
    const page = await listRecords(await asKey(token, "records:read"), { object: "companies" });
    assert.ok(page.rows.length > 0);
    assert.equal(await revokedAt(created.id), null, "a demotion doesn't revoke");
  });

  test("leaving revokes the keys, and coming back doesn't revive them", async () => {
    const { apiKey: created, token } = await bobsKey("Bob's leaving key");
    await auth.api.leaveOrganization({ body: { organizationId }, headers: bob.headers });
    assert.ok(await revokedAt(created.id), "leaving revokes the key");
    await assert.rejects(asKey(token), hasCode("UNAUTHORIZED", "This API key has been revoked."));

    // A key the leave hook missed is refused (and revoked) once Bob is back.
    await db.update(apiKey).set({ revokedAt: null }).where(eq(apiKey.id, created.id));
    await invite("member");
    assert.equal(await apiKeyStillValid(created.id, organizationId), false);
    assert.ok(await revokedAt(created.id), "a key from before the current membership is revoked");
    await assert.rejects(asKey(token), hasCode("UNAUTHORIZED", "This API key has been revoked."));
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
    await assert.rejects(asKey(token, "records:read"), hasCode("UNAUTHORIZED", suspended));
    assert.equal(await apiKeyStillValid(created.id, organizationId), false);

    const tomorrow = new Date(Date.now() + 86_400_000);
    await db.update(user).set({ banExpires: tomorrow }).where(eq(user.id, owner.id));
    await assert.rejects(asKey(token, "records:read"), hasCode("UNAUTHORIZED", suspended));

    const yesterday = new Date(Date.now() - 86_400_000);
    await db.update(user).set({ banExpires: yesterday }).where(eq(user.id, owner.id));
    const afterExpiry = await resolved(token, "records:read");
    assert.equal(afterExpiry.role, "owner", "an expired ban is over");

    await db.update(user).set({ banExpires: null, banned: false }).where(eq(user.id, owner.id));
    const unbanned = await resolved(token, "records:read");
    assert.equal(unbanned.organizationId, organizationId);
    assert.equal(await apiKeyStillValid(created.id, organizationId), true);
    assert.equal(await revokedAt(created.id), null, "a ban doesn't revoke");
  });
});
