import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { projectsWorkspace } from "@repo/contract/plugin/projects-workspace";
import { uiSpecSchema } from "@repo/contract/plugin/ui-spec";
import { previewPluginInput } from "@repo/contract/plugin/workspace-plugin-schema";

import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { sessionClientFor } from "../testing/router-client.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  alterSalesDemo,
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
} from "../testing/workspace.fixture.ts";
import { previewWorkspacePlugin } from "./workspace-plugins.ts";

describe("portable workspace plugins", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  before(async () => {
    fixture = await createTestWorkspace();
    await connectSalesDemo(fixture.workspaceId);
    await alterSalesDemo(
      fixture.workspaceId,
      "CREATE TABLE opportunities (id serial PRIMARY KEY, value numeric, note text); CREATE TABLE accounts (id serial PRIMARY KEY, account_name text); INSERT INTO opportunities (value) VALUES (900)",
    );
  });
  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });
  test("one projects plugin resolves against two schemas before a private install", async () => {
    const { slug: workspace, userId } = fixture;
    const { plugins, activity, records } = sessionClientFor(userId);

    const preview = async (bindings: Record<string, string>) =>
      await previewWorkspacePlugin(
        fixture.workspace,
        previewPluginInput.parse({ bindings, manifest: projectsWorkspace }),
      );

    const other = await preview({
      project: "companies",
      "project.capacity": "employees",
      developer: "companies",
      "developer.name": "name",
    });

    const custom = {
      project: "opportunities",
      "project.capacity": "value",
      developer: "accounts",
      "developer.name": "account_name",
    };

    await assert.rejects(
      preview({ ...custom, "project.capacity": "note" }),
      hasCode("BAD_REQUEST"),
    );
    await assert.rejects(preview({ ...custom, "developer.name": "value" }), hasCode("BAD_REQUEST"));
    await assert.rejects(preview({}), hasCode("BAD_REQUEST"));
    const { manifest } = await preview(custom);
    assert.notDeepEqual(manifest, other.manifest);
    await assert.rejects(
      plugins.get({ workspace, pluginId: projectsWorkspace.id }),
      hasCode("NOT_FOUND"),
    );
    const { plugin, activityIds } = await plugins.create({ workspace, manifest });
    assert.equal(plugin.version, "mine");
    const { plugin: installed } = await plugins.get({ workspace, pluginId: projectsWorkspace.id });
    assert.equal(installed.origin, "workspace");
    assert.equal(installed.pages[0]?.shortcut, "Alt+1");
    const body = installed.pages[0]?.body;
    assert.equal(body?.kind, "spec");
    const spec = uiSpecSchema.parse(body.spec);
    assert.deepEqual(spec.data?.projects?.input, { object: "opportunities" });
    assert.deepEqual(spec.root, { type: "recordTable", columns: ["value"], data: "projects" });
    const { records: rows } = await records.list({ workspace, object: "opportunities" });
    assert.ok(Object.values(rows[0]?.values ?? {}).includes(900));
    const viewer = sessionClientFor(await addMember(fixture.workspaceId, "viewer"));
    const ref = { workspace, pluginId: projectsWorkspace.id };
    await assert.rejects(viewer.plugins.get(ref), hasCode("NOT_FOUND"));
    await viewer.plugins.preview({ workspace, manifest: projectsWorkspace, bindings: custom });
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
