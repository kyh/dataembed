// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { dbSuiteSkip } from "../testing/db-suite";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import { createRecord } from "../testing/records";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { recentActivity } from "./activity";
import { commentOnRecord } from "./records";
import { getWorkspaceSummary } from "./workspace";

/** The home page's reads: the workspace and its counts, and the activity feed on its own. */
describe("workspace summary and activity", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let recordId: string;

  before(async () => {
    fixture = await createTestWorkspace();
    await bootstrapTestWorkspace(fixture.organizationId);
    const created = await createRecord(fixture.workspace, {
      object: "companies",
      values: { name: "Activity Co" },
    });
    recordId = created.record.id;
    await commentOnRecord(fixture.workspace, {
      message: "Met them today.",
      object: "companies",
      recordId,
    });
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("the summary counts what the workspace holds, with the acted-for person's role", async () => {
    const key = createWorkspaceContext({
      actor: { id: "00000000-0000-4000-8000-00000000a11c", name: "Test key", type: "api_key" },
      organizationId: fixture.organizationId,
      role: "owner",
      scopes: ["plugins:run"],
      userId: fixture.userId,
    });
    const summary = await getWorkspaceSummary(key);
    assert.equal(summary.workspace.role, "owner");
    assert.equal(summary.objectCount, 3);
    assert.equal("activity" in summary, false, "the activity is its own read");
  });

  test("the activity lists the latest record events, newest first, each by its own id", async () => {
    const { activity } = await recentActivity(fixture.workspace);
    assert.deepEqual(
      activity.slice(0, 2).map((event) => [event.kind, event.recordId, event.objectLabel]),
      [
        ["comment", recordId, "Company"],
        ["record_created", recordId, "Company"],
      ],
    );
    // Each event is told apart by its id (two can share a record, a kind and a millisecond).
    assert.equal(new Set(activity.map((event) => event.id)).size, activity.length);
  });
});
