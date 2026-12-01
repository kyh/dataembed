import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import { and, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { members } from "@repo/db/drizzle-schema-auth";

import { deleteWorkspace } from "../member/members.ts";
import { listRecords } from "../record/records.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { checkNameOf, violatesCheck } from "../testing/errors.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { fakeSession } from "../testing/session.ts";
import { sourceAdmin } from "../testing/source-database.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
  membershipOf,
  salesSchemaOf,
} from "../testing/workspace.fixture.ts";
import { NOT_A_MEMBER_MESSAGE } from "./resolve-workspace.ts";
import type { WorkspaceContext } from "./workspace-context.ts";

const companiesOf = async (workspace: WorkspaceContext) => {
  const page = await listRecords(workspace, { limit: 200, object: "companies" });

  return page.records.length;
};

const schemaExists = async (schema: string) => {
  const [row] = await sourceAdmin().unsafe("SELECT to_regnamespace($1)::text AS oid", [schema]);

  return row?.oid !== null && row?.oid !== undefined;
};

describe("workspace membership", { skip: dbSuiteSkip }, () => {
  let alice: TestWorkspace;
  let bob: TestWorkspace;

  before(async () => {
    alice = await createTestWorkspace("Alice");
    bob = await createTestWorkspace("Bob");
    await connectSalesSample(alice.workspaceId);
    await db.insert(members).values({
      createdAt: new Date(),
      id: randomUUID(),
      role: "member",
      userId: bob.userId,
      workspaceId: alice.workspaceId,
    });
  });

  after(async () => {
    await alice.remove();
    await bob.remove();
    await closeTestPools();
  });

  test("members read records; a role changed acts at once; the table refuses one it doesn't know", async () => {
    const bobsTab = () =>
      routerClientFor({ kind: "user", session: fakeSession({ userId: bob.userId }) });

    const workspace = alice.slug;
    const page = await bobsTab().records.list({ object: "companies", workspace });
    assert.ok(page.records.length > 0);
    const seat = eq(members.id, await membershipOf(alice.workspaceId, bob.userId));
    await assert.rejects(
      db
        .update(members)
        .set({ role: sql`'member,admin'` })
        .where(seat),
      violatesCheck(checkNameOf(members, "roles")),
    );
    await db.update(members).set({ role: "admin" }).where(seat);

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
      await db.update(members).set({ role: "member" }).where(seat);
    }
  });

  test("a page of a workspace the person left can't act in it, nor in any other", async () => {
    await db
      .delete(members)
      .where(and(eq(members.workspaceId, alice.workspaceId), eq(members.userId, bob.userId)));
    await connectSalesSample(bob.workspaceId);
    const session = fakeSession({ lastWorkspaceId: alice.workspaceId, userId: bob.userId });
    const tab = routerClientFor({ kind: "user", session });
    const [bobs, alices] = [await companiesOf(bob.workspace), await companiesOf(alice.workspace)];

    const workspace = alice.slug;

    await runInOrder(
      [
        async () =>
          await tab.records.create({ object: "companies", records: [{ values: {} }], workspace }),
        async () => await tab.records.list({ object: "companies", workspace }),
        async () => await tab.workspaces.get({ workspace }),
      ],
      async (attempt) => {
        await assert.rejects(attempt(), { code: "FORBIDDEN", message: NOT_A_MEMBER_MESSAGE });
      },
    );

    assert.equal(await companiesOf(alice.workspace), alices, "nothing was written there");
    assert.equal(await companiesOf(bob.workspace), bobs, "nor in his own workspace");

    const own = await tab.workspaces.get({ workspace: bob.slug });
    assert.equal(own.workspace.id, bob.workspaceId);
    await assert.rejects(tab.workspaces.get({ workspace: "" }), { code: "BAD_REQUEST" });
  });

  test("deleting a workspace leaves the databases it connected as they are", async () => {
    const doomed = await createTestWorkspace("Doomed");
    await connectSalesSample(doomed.workspaceId);
    const schema = salesSchemaOf(doomed.workspaceId);
    assert.equal(await schemaExists(schema), true);
    assert.deepEqual(await deleteWorkspace(doomed.workspace, "Doomed's workspace"), {
      deleted: true,
    });
    assert.equal(await schemaExists(schema), true);
    const gone = await db.query.workspaces.findFirst({ where: { id: doomed.workspaceId } });
    assert.equal(gone, undefined);
    await doomed.remove();
  });
});
