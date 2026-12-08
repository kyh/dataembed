import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import { db } from "@repo/db/drizzle-client";

import { authenticateApiKey } from "../api-key/api-key-auth.ts";
import { createApiKey } from "../api-key/api-keys.ts";
import { getObject } from "../object/objects.ts";
import { heldAs } from "../testing/approvals.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { createRecord, fieldId } from "../testing/records.ts";
import { routerClientFor, sessionClientFor } from "../testing/router-client.ts";
import { sourceConnection } from "../testing/source-database.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
  salesSchemaOf,
} from "../testing/workspace.fixture.ts";

type Client = ReturnType<typeof routerClientFor>;

interface TheirIds {
  activity: string;
  allowance: string;
  approval: string;
  dataSource: string;
  object: string;
  schema: string;
  view: string;
}

const BY_ID_CALLS: {
  call: (client: Client, workspace: string, theirs: TheirIds) => Promise<object>;
  label: string;
}[] = [
  {
    call: async (client, workspace, theirs) =>
      await client.activity.undo({ activityIds: [theirs.activity], workspace }),
    label: "activity.undo",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.approvals.get({ approvalId: theirs.approval, workspace }),
    label: "approvals.get",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.approvals.approve({ approvalId: theirs.approval, workspace }),
    label: "approvals.approve",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.approvals.reject({ approvalId: theirs.approval, workspace }),
    label: "approvals.reject",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.allowances.revoke({ allowanceId: theirs.allowance, workspace }),
    label: "allowances.revoke",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.views.update({ object: "companies", view: theirs.view, workspace }),
    label: "views.update under one's own object",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.views.update({ object: theirs.object, view: theirs.view, workspace }),
    label: "views.update under their object",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.views.delete({ object: "companies", view: theirs.view, workspace }),
    label: "views.delete",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.dataSources.get({ dataSource: theirs.dataSource, workspace }),
    label: "dataSources.get",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.dataSources.test({ dataSource: theirs.dataSource, workspace }),
    label: "dataSources.test",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.dataSources.sync({ dataSource: theirs.dataSource, workspace }),
    label: "dataSources.sync",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.dataSources.update({
        dataSource: theirs.dataSource,
        name: "Hijacked",
        workspace,
      }),
    label: "dataSources.update",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.dataSources.updateConnection({
        ...(await sourceConnection(theirs.schema)),
        accessMode: "read_only",
        dataSource: theirs.dataSource,
        workspace,
      }),
    label: "dataSources.updateConnection",
  },
  {
    call: async (client, workspace, theirs) =>
      await client.dataSources.disconnect({ dataSource: theirs.dataSource, workspace }),
    label: "dataSources.disconnect",
  },
];

describe("a workspace's ids under another workspace's slug", { skip: dbSuiteSkip }, () => {
  let mine: TestWorkspace;
  let theirs: TestWorkspace;
  let theirIds: TheirIds;

  const theirOwner = () => sessionClientFor(theirs.userId);

  const theirAdminKey = async () => {
    const { token } = await createApiKey(theirs.workspace, {
      name: "Their script",
      scope: "admin",
    });

    const found = await authenticateApiKey(token);
    assert.ok(found.ok);

    return routerClientFor({ key: found.key, kind: "api_key" });
  };

  before(async () => {
    mine = await createTestWorkspace("Mine");
    theirs = await createTestWorkspace("Theirs");
    await connectSalesSample(mine.workspaceId);
    const dataSource = await connectSalesSample(theirs.workspaceId);
    const workspace = theirs.slug;

    const companies = await getObject(theirs.workspace, "companies");
    const nameId = fieldId(companies, "name");

    const { record } = await createRecord(theirs.workspace, {
      object: "companies",
      values: { [nameId]: "Theirs Co" },
    });

    const {
      activityIds: [activity],
    } = await theirOwner().records.update({
      object: "companies",
      records: [{ recordId: record.id, values: { [nameId]: "Theirs Renamed Co" } }],
      workspace,
    });

    assert.ok(activity !== undefined && activity !== "", "the rename's activity entry");

    const { view } = await theirOwner().views.create({
      name: "Their view",
      object: "companies",
      workspace,
    });

    const key = await theirAdminKey();
    const allowed = await heldAs(key.apiKeys.revoke({ key: "No such key", workspace }));
    await theirOwner().approvals.approve({ always: true, approvalId: allowed.id, workspace });

    const {
      allowances: [allowance],
    } = await theirOwner().allowances.list({ workspace });

    assert.ok(allowance, "the allowance");

    const pending = await heldAs(key.workspaces.setName({ name: "Never renamed", workspace }));

    theirIds = {
      activity,
      allowance: allowance.id,
      approval: pending.id,
      dataSource: dataSource.id,
      object: companies.object.id,
      schema: salesSchemaOf(theirs.workspaceId),
      view: view.id,
    };
  });

  after(async () => {
    await mine.remove();
    await theirs.remove();
    await closeTestPools();
  });

  test("each by-id call is NOT_FOUND, and leaves the other workspace's rows as they were", async () => {
    const client = sessionClientFor(mine.userId);

    await runInOrder(BY_ID_CALLS, async ({ call, label }) => {
      await assert.rejects(call(client, mine.slug, theirIds), hasCode("NOT_FOUND"), label);
    });

    const workspace = theirs.slug;

    const { approval } = await theirOwner().approvals.get({
      approvalId: theirIds.approval,
      workspace,
    });

    assert.equal(approval.status, "pending");
    const { allowances } = await theirOwner().allowances.list({ workspace });
    assert.deepEqual(
      allowances.map(({ id }) => id),
      [theirIds.allowance],
    );
    const view = await db.query.views.findFirst({ where: { id: theirIds.view } });
    assert.equal(view?.name, "Their view");

    const { dataSource } = await theirOwner().dataSources.get({
      dataSource: theirIds.dataSource,
      workspace,
    });

    assert.deepEqual([dataSource.name, dataSource.accessMode], ["Sales", "read_write"]);
    const { workspace: renamed } = await theirOwner().workspaces.get({ workspace });
    assert.equal(renamed.name, "Theirs's workspace");

    const undone = await theirOwner().activity.undo({
      activityIds: [theirIds.activity],
      workspace,
    });

    assert.equal(undone.activityIds.length, 1, "the entry was still theirs to undo");
  });
});
