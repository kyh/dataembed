// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";

import { getObject } from "../crm/objects";
import { dbSuiteSkip } from "../testing/db-suite";
import { asKey } from "../testing/people";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  connectSalesSample,
  closeTestPools,
  createTestWorkspace,
  insertTestKey,
} from "../testing/workspace-fixture";

/**
 * Writes answer their records as stored (the write's `RETURNING`), so the write scope reads too;
 * the read scope can't write.
 */
describe("record writes through the router, by scope", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let nameId = "";

  const clientWithScope = async (scope: Scope) => {
    const { token } = await insertTestKey(fixture, scope, { name: "Importer" });
    return asKey(token);
  };

  before(async () => {
    fixture = await createTestWorkspace();
    await connectSalesSample(fixture.organizationId);
    const companies = await getObject(fixture.workspace, "companies");
    nameId = companies.attributes.find((row) => row.slug === "name")?.id ?? "";
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a read key can read but not write", async () => {
    const client = await clientWithScope("read");
    await client.records.list({ object: "companies", workspace: fixture.slug });
    await assert.rejects(
      client.records.create({
        object: "companies",
        records: [{ values: { [nameId]: "Read-only Co" } }],
        workspace: fixture.slug,
      }),
      { code: "FORBIDDEN" },
    );
  });

  test("a write key gets the records back as stored", async () => {
    const client = await clientWithScope("write");
    const {
      records: [created],
    } = await client.records.create({
      object: "companies",
      records: [{ values: { [nameId]: "Readable Co" } }],
      workspace: fixture.slug,
    });
    assert.ok(created);
    assert.equal(created.values[nameId], "Readable Co");
    const { record } = await client.records.update({
      object: "companies",
      recordId: created.id,
      values: {},
      workspace: fixture.slug,
    });
    assert.deepEqual(record, created);
    const { records } = await client.records.updateMany({
      object: "companies",
      updates: [
        { recordId: created.id, values: { [nameId]: "Read Co" } },
        { recordId: created.id, values: { [nameId]: "Renamed Co" } },
      ],
      workspace: fixture.slug,
    });
    // A record updated twice answers as it ends up, for each of its updates.
    assert.deepEqual(
      records.map((written) => [written.id, written.values[nameId]]),
      [
        [created.id, "Renamed Co"],
        [created.id, "Renamed Co"],
      ],
    );
    // A write still says whether its target exists.
    await assert.rejects(
      client.records.update({
        object: "companies",
        recordId: "00000000-0000-4000-8000-000000000000",
        values: {},
        workspace: fixture.slug,
      }),
      { code: "NOT_FOUND" },
    );
  });
});
