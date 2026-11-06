// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { getManagedPool } from "../datasource/postgres/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { routerClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import { deleteObject, getObject } from "./objects";
import { listRecords } from "./records";

/**
 * Deleting a managed object runs all of its DDL — the reference columns on other tables and its
 * own table — in one transaction: when a lock can't be had, nothing changes anywhere.
 */
const columnExists = async (schema: string, table: string, column: string) => {
  const rows = await getManagedPool().unsafe(
    "SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = $3",
    [schema, table, column],
  );
  return rows.length === 1;
};

describe("deleting a managed object", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace();
    await bootstrapTestWorkspace(fixture.organizationId);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a lock timeout on one referencing table leaves every table and field in place", async () => {
    const companies = await getObject(fixture.workspace, "companies");
    const deals = await getObject(fixture.workspace, "deals");
    const schema = companies.object.sourceSchema;
    const pool = getManagedPool();
    // Another transaction reading deals holds ACCESS SHARE until it ends.
    const reserved = await pool.reserve();
    try {
      await reserved.unsafe("BEGIN");
      await reserved.unsafe(
        `SELECT 1 FROM ${quoteIdent(schema)}.${quoteIdent(deals.object.sourceTable)} LIMIT 1`,
      );
      // As the API answers it: the router maps the source's timeout (`toClientError`).
      const copilot = routerClientFor({
        kind: "copilot",
        organizationId: fixture.organizationId,
        userId: fixture.userId,
      });
      await assert.rejects(
        copilot.objects.delete({ object: companies.object.id }),
        hasCode("GATEWAY_TIMEOUT"),
      );
    } finally {
      await reserved.unsafe("ROLLBACK");
      reserved.release();
    }
    assert.equal(await columnExists(schema, "people", "company"), true);
    assert.equal(await columnExists(schema, "deals", "company"), true);
    assert.equal(await columnExists(schema, "companies", "name"), true);
    const people = await getObject(fixture.workspace, "people");
    assert.ok(people.attributes.some((row) => row.slug === "company"));
    const page = await listRecords(fixture.workspace, { object: "people" });
    assert.ok(page.rows.length > 0);

    assert.deepEqual(await deleteObject(fixture.workspace, companies.object.id), { deleted: true });
    assert.equal(await columnExists(schema, "people", "company"), false);
    assert.equal(await columnExists(schema, "deals", "company"), false);
    const remaining = await getObject(fixture.workspace, "people");
    assert.ok(remaining.attributes.every((row) => row.slug !== "company"));
  });
});
