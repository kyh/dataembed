import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, user as userTable } from "@repo/db/drizzle-schema-auth";

import { listRecords } from "../crm/records";
import { deleteWorkspace } from "../crm/team";
import { managedSchemaName } from "../datasource/managed/schema-manager";
import { getManagedPool } from "../datasource/postgres/pool-cache";
import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
  membershipOf,
} from "../testing/workspace-fixture";
import { personHasStanding } from "./membership";
import { NOT_A_MEMBER_MESSAGE, resolveWorkspace } from "./resolve-workspace";
import type { WorkspaceContext } from "./workspace-context";

/**
 * Membership and roles: members read but don't administer; leaving a workspace, or a ban, ends
 * the person's copilot access; a page of a workspace the person left can't act in it, nor in any
 * other; deleting a workspace drops its managed schema.
 */

/** How many companies a workspace has (a page holds them all here). */
const companiesOf = async (workspace: WorkspaceContext) => {
  const page = await listRecords(workspace, { limit: 200, object: "companies" });
  return page.rows.length;
};

const schemaExists = async (schema: string) => {
  const [row] = await getManagedPool().unsafe("SELECT to_regnamespace($1)::text AS oid", [schema]);
  return row?.oid !== null && row?.oid !== undefined;
};

describe("workspace membership", { skip: dbSuiteSkip }, () => {
  let alice: TestWorkspace;
  let bob: TestWorkspace;

  const aliceHasStanding = () => personHasStanding(alice.organizationId, alice.userId);
  const banAlice = (values: { banExpires: Date | null; banned: boolean }) =>
    db.update(userTable).set(values).where(eq(userTable.id, alice.userId));

  before(async () => {
    alice = await createTestWorkspace("Alice");
    bob = await createTestWorkspace("Bob");
    await bootstrapTestWorkspace(alice.organizationId);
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
      { kind: "session", session: fakeSession({ userId: bob.userId }) },
      alice.slug,
    );
    assert.equal(workspace.organizationId, alice.organizationId);
    assert.equal(workspace.role, "member");
  });

  test("members read records but can't administer the workspace", async () => {
    const bobsTab = () =>
      routerClientFor(
        { kind: "session", session: fakeSession({ userId: bob.userId }) },
        new Headers({ [WORKSPACE_HEADER]: alice.slug }),
      );
    const page = await bobsTab().records.list({ object: "companies" });
    assert.ok(page.rows.length > 0);
    const refusals: [string, () => Promise<object>][] = [
      [
        "create an API key",
        () => bobsTab().apiKeys.create({ name: "Mine", scopes: ["records:read"] }),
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
        {
          code: "FORBIDDEN",
          message: "Only workspace owners and admins can do this. Ask an owner or admin.",
        },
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

  test("leaving a workspace ends the person's copilot access", async () => {
    assert.equal(await personHasStanding(alice.organizationId, bob.userId), true);
    await db.delete(member).where(eq(member.userId, bob.userId));
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: bob.organizationId,
      role: "owner",
      userId: bob.userId,
    });
    assert.equal(await personHasStanding(alice.organizationId, bob.userId), false);
    assert.equal(await personHasStanding(alice.organizationId, alice.userId), true);
  });

  test("a ban ends the person's copilot access; an expired or lifted one doesn't", async () => {
    try {
      await banAlice({ banExpires: null, banned: true });
      assert.equal(await aliceHasStanding(), false);
      await banAlice({ banExpires: new Date(Date.now() + 60_000), banned: true });
      assert.equal(await aliceHasStanding(), false);
      await banAlice({ banExpires: new Date(Date.now() - 60_000), banned: true });
      assert.equal(await aliceHasStanding(), true, "an expired ban is over");
    } finally {
      await banAlice({ banExpires: null, banned: false });
    }
    assert.equal(await aliceHasStanding(), true);
  });

  test("a page of a workspace the person left can't act in it, nor in any other", async () => {
    // Bob is no longer a member of Alice's workspace (see above); his tab still shows it.
    await bootstrapTestWorkspace(bob.organizationId);
    const session = fakeSession({ activeOrganizationId: alice.organizationId, userId: bob.userId });
    const pageOf = (slug: string | null) =>
      routerClientFor(
        { kind: "session", session },
        new Headers(slug === null ? {} : { [WORKSPACE_HEADER]: slug }),
      );
    const [bobs, alices] = [await companiesOf(bob.workspace), await companiesOf(alice.workspace)];

    for (const attempt of [
      () => pageOf(alice.slug).records.create({ object: "companies", records: [{ values: {} }] }),
      () => pageOf(alice.slug).records.list({ object: "companies" }),
      () => pageOf(alice.slug).workspace.get({}),
    ]) {
      await assert.rejects(attempt(), { code: "FORBIDDEN", message: NOT_A_MEMBER_MESSAGE });
    }
    assert.equal(await companiesOf(alice.workspace), alices, "nothing was written there");
    assert.equal(await companiesOf(bob.workspace), bobs, "nor in his own workspace");

    const own = await pageOf(bob.slug).workspace.get({});
    assert.equal(own.workspace.id, bob.organizationId);
    await assert.rejects(pageOf(null).workspace.get({}), { code: "BAD_REQUEST" });
  });

  test("deleting a workspace drops its managed schema", async () => {
    const doomed = await createTestWorkspace("Doomed");
    await bootstrapTestWorkspace(doomed.organizationId);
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
