// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ConnectedFixture } from "../testing/connected-source";
import { connectedSuiteSkip, createConnectedFixture } from "../testing/connected-source";
import { closeTestPools } from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { introspectDataSource } from "./data-sources";

/** Who may see a connected database's tables: introspection lists every table, so admins only. */
const FIXTURE = (S: string) => `
CREATE TABLE ${S}.customers (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE ${S}.payroll (id int PRIMARY KEY, salary numeric NOT NULL);
`;

const hasCode = (code: string, message?: string) => (error: Error) =>
  "code" in error && error.code === code && (message === undefined || error.message === message);

describe("data source introspection", { skip: connectedSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE, ["customers"]);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("is refused to members and allowed to admins", async () => {
    const asRole = (role: string) =>
      createWorkspaceContext({
        actor: { id: fixture.owner.userId, name: "Someone", type: "user" },
        organizationId: fixture.owner.organizationId,
        role,
        userId: fixture.owner.userId,
      });
    await assert.rejects(
      introspectDataSource(asRole("member"), fixture.dataSourceId),
      hasCode("FORBIDDEN", "Only workspace admins can manage data sources."),
    );
    const { tables } = await introspectDataSource(asRole("admin"), fixture.dataSourceId);
    assert.deepEqual(tables.map((table) => table.name).toSorted(), ["customers", "payroll"]);
    const customers = tables.find((table) => table.name === "customers");
    assert.ok(customers?.importedObjectId, "an imported table names its object");
  });
});
