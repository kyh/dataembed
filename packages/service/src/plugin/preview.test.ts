import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { salesWorkspace as sales } from "@repo/contract/plugin/sales-workspace";
import { uiSpecSchema } from "@repo/contract/plugin/ui-spec";

import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { sessionClientFor } from "../testing/router-client.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  alterSalesSample,
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
} from "../testing/workspace.fixture.ts";

describe("portable workspace plugins", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  before(async () => {
    fixture = await createTestWorkspace();
    await connectSalesSample(fixture.workspaceId);
    await alterSalesSample(
      fixture.workspaceId,
      "CREATE TABLE opportunities (id serial PRIMARY KEY, value numeric, note text); CREATE TABLE accounts (id serial PRIMARY KEY, account_name text); INSERT INTO opportunities (value) VALUES (900)",
    );
  });
  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });
  test("one sales workspace resolves against two schemas before a private install", async () => {
    const { slug: workspace, userId } = fixture;
    const { plugins, activity, records } = sessionClientFor(userId);

    const preview = async (bindings: Record<string, string>) =>
      await plugins.preview({ workspace, manifest: sales, bindings });

    const sample = await preview({
      deal: "deals",
      "deal.amount": "amount",
      company: "companies",
      "company.name": "name",
    });

    const custom = {
      deal: "opportunities",
      "deal.amount": "value",
      company: "accounts",
      "company.name": "account_name",
    };

    await assert.rejects(preview({ ...custom, "deal.amount": "note" }), hasCode("BAD_REQUEST"));
    await assert.rejects(preview({ ...custom, "company.name": "value" }), hasCode("BAD_REQUEST"));
    await assert.rejects(preview({}), hasCode("BAD_REQUEST"));
    const { manifest } = await preview(custom);
    assert.notDeepEqual(manifest, sample.manifest);
    await assert.rejects(plugins.get({ workspace, pluginId: sales.id }), hasCode("NOT_FOUND"));
    const { plugin, activityIds } = await plugins.create({ workspace, manifest });
    assert.equal(plugin.version, "mine");
    const { plugin: installed } = await plugins.get({ workspace, pluginId: sales.id });
    assert.equal(installed.origin, "workspace");
    assert.equal(installed.pages[0]?.shortcut, "Alt+1");
    const body = installed.pages[0]?.body;
    assert.equal(body?.kind, "spec");
    const spec = uiSpecSchema.parse(body.spec);
    assert.deepEqual(spec.data?.deals?.input, { object: "opportunities" });
    assert.deepEqual(spec.root, { type: "recordTable", columns: ["value"], data: "deals" });
    const { records: rows } = await records.list({ workspace, object: "opportunities" });
    assert.ok(Object.values(rows[0]?.values ?? {}).includes(900));
    const viewer = sessionClientFor(await addMember(fixture.workspaceId, "viewer"));
    const ref = { workspace, pluginId: sales.id };
    await assert.rejects(viewer.plugins.get(ref), hasCode("NOT_FOUND"));
    await viewer.plugins.preview({ workspace, manifest: sales, bindings: custom });
    await assert.rejects(viewer.plugins.create({ workspace, manifest }), hasCode("FORBIDDEN"));
    const shared = await plugins.saveForEveryone(ref);
    const sharedCopy = await viewer.plugins.get(ref);
    assert.equal(sharedCopy.plugin.origin, "workspace");
    await activity.undo({ workspace, activityIds: shared.activityIds });
    await assert.rejects(viewer.plugins.get(ref), hasCode("NOT_FOUND"));
    await activity.undo({ workspace, activityIds });
    await assert.rejects(plugins.get(ref), hasCode("NOT_FOUND"));
  });
});
