// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";

import { dbSuiteSkip } from "../testing/db-suite";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { ensureWorkspace } from "./bootstrap";
import { getObject } from "./objects";
import { getWorkspaceSummary } from "./workspace";
import { createRecord } from "../testing/records";
import { createWorkspaceContext } from "../workspace/workspace-context";

/** The workspace home shows record activity only to callers that may read records. */
describe("workspace summary", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace();
    await ensureWorkspace(fixture.organizationId);
    const companies = await getObject(fixture.workspace, "companies");
    const name = companies.attributes.find((attribute) => attribute.slug === "name");
    assert.ok(name);
    await createRecord(fixture.workspace, {
      object: "companies",
      values: { [name.id]: "Activity Co" },
    });
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  /** A key the workspace's owner made, acting with their role and the given scopes. */
  const key = (scopes: Scope[]) =>
    createWorkspaceContext({
      actor: { id: "00000000-0000-4000-8000-00000000a11c", name: "Test key", type: "api_key" },
      organizationId: fixture.organizationId,
      role: "owner",
      scopes,
      userId: fixture.userId,
    });

  test("record activity needs records:read; the role is the acted-for person's", async () => {
    const pluginsOnly = await getWorkspaceSummary(key(["plugins:run"]));
    assert.deepEqual(pluginsOnly.activity, []);
    assert.equal(pluginsOnly.workspace.role, "owner");
    const reader = await getWorkspaceSummary(key(["records:read"]));
    assert.ok(reader.activity.length > 0);
    const person = await getWorkspaceSummary(fixture.workspace);
    assert.ok(person.activity.length > 0);
    // Each event is told apart by its id (two can share a record, a kind and a millisecond).
    assert.equal(new Set(person.activity.map((event) => event.id)).size, person.activity.length);
    assert.equal(person.workspace.role, "owner");
  });
});
