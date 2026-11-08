// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { closeTestPools } from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { describeWorkspace } from "./describe";
import { getObject, listObjects, updateObject } from "./objects";
import { listRecords } from "./records";

/**
 * Hiding a table declutters the app, nothing more: only owners and admins hide one, a hidden
 * table is still read like any other, and agents are told it's hidden — with every table's and
 * column's real name, so they can write SQL against them.
 */
const FIXTURE = (S: string) => `
CREATE TABLE ${S}.customers (id int PRIMARY KEY, "Full Name" text NOT NULL);
INSERT INTO ${S}.customers VALUES (1, 'Ann');
CREATE TABLE ${S}.payroll (id int PRIMARY KEY, salary numeric NOT NULL);
`;

describe("hidden tables", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  const hiddenNow = async (slug: string) => {
    const { objects } = await listObjects(fixture.owner.workspace);
    return objects.find((object) => object.slug === slug)?.isHidden;
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("only owners and admins hide a table, and with the admin scope", async () => {
    const asMember = createWorkspaceContext({
      actor: { id: fixture.owner.userId, name: "Member", type: "user" },
      organizationId: fixture.owner.organizationId,
      role: "member",
    });
    await assert.rejects(
      updateObject(asMember, { isHidden: true, object: "payroll" }),
      hasCode("FORBIDDEN", /owners and admins can hide or show a table/u),
    );
    const adminWithWrite = createWorkspaceContext({
      actor: { id: fixture.owner.userId, name: "Script", type: "user" },
      organizationId: fixture.owner.organizationId,
      role: "admin",
      scope: "write",
    });
    await assert.rejects(
      updateObject(adminWithWrite, { isHidden: true, object: "payroll" }),
      hasCode("FORBIDDEN"),
    );
    // A member still renames it: only hiding is an admin's.
    await updateObject(asMember, { labelSingular: "Salary", object: "payroll" });
    assert.equal(await hiddenNow("payroll"), false);
  });

  test("a hidden table is listed, flagged, and read as before", async () => {
    const { object } = await updateObject(fixture.owner.workspace, {
      isHidden: true,
      object: "payroll",
    });
    assert.equal(object.isHidden, true);
    assert.equal(await hiddenNow("payroll"), true);
    const page = await listRecords(fixture.owner.workspace, { object: "payroll" });
    assert.equal(page.rows.length, 0);
    const { object: payroll } = await getObject(fixture.owner.workspace, "payroll");
    assert.equal(payroll.isHidden, true);
  });

  test("agents are told which tables are hidden, and every table's and column's name", async () => {
    const { objects } = await describeWorkspace(fixture.owner.workspace, {});
    const payroll = objects.find((object) => object.slug === "payroll");
    const customers = objects.find((object) => object.slug === "customers");
    assert.equal(payroll?.hidden, true);
    assert.equal(customers?.hidden, undefined);
    assert.equal(customers?.table, `${fixture.schema}.customers`);
    assert.deepEqual(
      customers?.attributes.map((attribute) => [attribute.slug, attribute.column]),
      [
        ["id", "id"],
        ["full_name", "Full Name"],
      ],
    );
  });

  test("an admin shows it again", async () => {
    await updateObject(fixture.owner.workspace, { isHidden: false, object: "payroll" });
    assert.equal(await hiddenNow("payroll"), false);
  });
});
