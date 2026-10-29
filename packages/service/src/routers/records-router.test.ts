import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";

import { ensureWorkspace } from "../crm/bootstrap";
import { getObject } from "../crm/objects";
import { dbSuiteSkip } from "../testing/db-suite";
import { asKey } from "../testing/people";
import { readBackOf } from "../testing/records";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace, insertTestKey } from "../testing/workspace-fixture";

/**
 * Record contents need `records:read`: a key that may only write gets back the ids of the records
 * it creates or updates, never their values, so a write (even an empty one) can't read a record.
 */
describe("record writes through the router, by scope", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let nameId = "";

  const clientWithScopes = async (scopes: Scope[]) => {
    const { token } = await insertTestKey(fixture, scopes, { name: "Importer" });
    return asKey(token);
  };

  before(async () => {
    fixture = await createTestWorkspace();
    await ensureWorkspace(fixture.organizationId);
    const companies = await getObject(fixture.workspace, "companies");
    nameId = companies.attributes.find((row) => row.slug === "name")?.id ?? "";
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a write-only key gets back ids, not values, and still can't read", async () => {
    const client = await clientWithScopes(["records:write"]);
    const {
      records: [created],
    } = await client.records.create({
      object: "companies",
      records: [{ values: { [nameId]: "Write-only Co" } }],
    });
    assert.ok(created);
    assert.deepEqual(created, { id: created.id, readBack: false });

    const { record } = await client.records.update({
      object: "companies",
      recordId: created.id,
      values: {},
    });
    assert.deepEqual(record, { id: created.id, readBack: false });
    const { records } = await client.records.updateMany({
      object: "companies",
      updates: [
        { recordId: created.id, values: {} },
        { recordId: created.id, values: { [nameId]: "Renamed Co" } },
      ],
    });
    assert.deepEqual(records, [
      { id: created.id, readBack: false },
      { id: created.id, readBack: false },
    ]);
    await assert.rejects(client.records.list({ object: "companies" }), { code: "FORBIDDEN" });
    await assert.rejects(client.records.get({ object: "companies", recordId: created.id }), {
      code: "FORBIDDEN",
    });
    // A write still says whether its target exists.
    await assert.rejects(
      client.records.update({
        object: "companies",
        recordId: "00000000-0000-4000-8000-000000000000",
        values: {},
      }),
      { code: "NOT_FOUND" },
    );
  });

  test("a key that can also read gets the records back", async () => {
    const client = await clientWithScopes(["records:read", "records:write"]);
    const {
      records: [created],
    } = await client.records.create({
      object: "companies",
      records: [{ values: { [nameId]: "Readable Co" } }],
    });
    assert.ok(created);
    assert.equal(readBackOf(created).values[nameId], "Readable Co");
    const { record } = await client.records.update({
      object: "companies",
      recordId: created.id,
      values: {},
    });
    assert.equal(readBackOf(record).values[nameId], "Readable Co");
    const { records } = await client.records.updateMany({
      object: "companies",
      updates: [{ recordId: created.id, values: { [nameId]: "Read Co" } }],
    });
    assert.equal(readBackOf(records[0]).values[nameId], "Read Co");
  });
});
