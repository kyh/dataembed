import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member } from "@repo/db/drizzle-schema-auth";

import { listRecords } from "../crm/records";
import { deleteWorkspace } from "../crm/team";
import { customerAdmin } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
  membershipOf,
  salesSchemaOf,
} from "../testing/workspace-fixture";
import { NOT_A_MEMBER_MESSAGE, resolveWorkspace } from "./resolve-workspace";
import type { WorkspaceContext } from "./workspace-context";

/** How many companies a workspace has (a page holds them all here). */
const companiesOf = async (workspace: WorkspaceContext) => {
  const page = await listRecords(workspace, { limit: 200, object: "companies" });
  return page.rows.length;
};

const schemaExists = async (schema: string) => {
  const [row] = await customerAdmin().unsafe("SELECT to_regnamespace($1)::text AS oid", [schema]);
  return row?.oid !== null && row?.oid !== undefined;
};

describe("workspace membership", { skip: dbSuiteSkip }, () => {
  let alice: TestWorkspace;
  let bob: TestWorkspace;

  before(async () => {
    alice = await createTestWorkspace("Alice");
    bob = await createTestWorkspace("Bob");
    await connectSalesSample(alice.organizationId);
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
      routerClientFor({ kind: "session", session: fakeSession({ userId: bob.userId }) });
    const workspace = alice.slug;
    const page = await bobsTab().records.list({ object: "companies", workspace });
    assert.ok(page.rows.length > 0);
    const refusals: [string, () => Promise<object>][] = [
      [
        "create an API key",
        () => bobsTab().apiKeys.create({ name: "Mine", scope: "read", workspace }),
      ],
      ["sync a data source", () => bobsTab().dataSources.sync({ dataSource: "Sales", workspace })],
      [
        "delete a field",
        () => bobsTab().attributes.delete({ attribute: "amount", object: "deals", workspace }),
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
        scope: "read",
        workspace,
      });
      assert.equal(created.name, "Admin's");
      assert.deepEqual(await bobsTab().dataSources.sync({ dataSource: "Sales", workspace }), {
        added: 0,
        missing: 0,
        tables: 0,
      });
    } finally {
      await db
        .update(member)
        .set({ role: "member" })
        .where(eq(member.id, await membershipOf(alice.organizationId, bob.userId)));
    }
  });

  test("a page of a workspace the person left can't act in it, nor in any other", async () => {
    // Bob leaves Alice's workspace; his tab still shows it.
    await db
      .delete(member)
      .where(and(eq(member.organizationId, alice.organizationId), eq(member.userId, bob.userId)));
    await connectSalesSample(bob.organizationId);
    const session = fakeSession({ activeOrganizationId: alice.organizationId, userId: bob.userId });
    const tab = routerClientFor({ kind: "session", session });
    const [bobs, alices] = [await companiesOf(bob.workspace), await companiesOf(alice.workspace)];

    const workspace = alice.slug;
    for (const attempt of [
      () => tab.records.create({ object: "companies", records: [{ values: {} }], workspace }),
      () => tab.records.list({ object: "companies", workspace }),
      () => tab.workspace.get({ workspace }),
    ]) {
      await assert.rejects(attempt(), { code: "FORBIDDEN", message: NOT_A_MEMBER_MESSAGE });
    }
    assert.equal(await companiesOf(alice.workspace), alices, "nothing was written there");
    assert.equal(await companiesOf(bob.workspace), bobs, "nor in his own workspace");

    const own = await tab.workspace.get({ workspace: bob.slug });
    assert.equal(own.workspace.id, bob.organizationId);
    await assert.rejects(tab.workspace.get({ workspace: "" }), { code: "BAD_REQUEST" });
  });

  test("deleting a workspace leaves the databases it connected as they are", async () => {
    const doomed = await createTestWorkspace("Doomed");
    await connectSalesSample(doomed.organizationId);
    const schema = salesSchemaOf(doomed.organizationId);
    assert.equal(await schemaExists(schema), true);
    assert.deepEqual(await deleteWorkspace(doomed.workspace, "Doomed's workspace"), {
      deleted: true,
    });
    assert.equal(await schemaExists(schema), true);
    const gone = await db.query.organization.findFirst({ where: { id: doomed.organizationId } });
    assert.equal(gone, undefined);
    await doomed.remove();
  });
});
