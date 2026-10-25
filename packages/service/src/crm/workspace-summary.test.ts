// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { apiKeyWorkspace } from "../plugins/testing";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { ensureWorkspace } from "./bootstrap";
import { getObject } from "./objects";
import { createRecord } from "./records";
import { getWorkspaceSummary } from "./workspace";

/** The workspace home shows record activity only to callers that may read records. */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

describe("workspace summary", { skip }, () => {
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

  test("record activity needs a person or records:read", async () => {
    const pluginsOnly = await getWorkspaceSummary(
      apiKeyWorkspace(fixture.organizationId, ["plugins:run"]),
    );
    assert.deepEqual(pluginsOnly.activity, []);
    assert.equal(pluginsOnly.workspace.role, "api_key");
    const reader = await getWorkspaceSummary(
      apiKeyWorkspace(fixture.organizationId, ["records:read"]),
    );
    assert.ok(reader.activity.length > 0);
    const person = await getWorkspaceSummary(fixture.workspace);
    assert.ok(person.activity.length > 0);
    assert.equal(person.workspace.role, "owner");
  });
});
