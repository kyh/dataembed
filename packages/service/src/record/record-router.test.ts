import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { getObject } from "../object/objects";
import { dbSuiteSkip } from "../testing/db-suite";
import { asKey } from "../testing/people";
import type { TestWorkspace } from "../testing/workspace.fixture";
import {
  connectSalesSample,
  closeTestPools,
  createTestWorkspace,
  insertTestKey,
} from "../testing/workspace.fixture";

describe("record writes through the router", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let nameId = "";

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

  test("a write key gets the records back as stored", async () => {
    const { token } = await insertTestKey(fixture, "write", { name: "Importer" });
    const client = asKey(token);

    const {
      records: [created],
    } = await client.records.create({
      object: "companies",
      records: [{ values: { [nameId]: "Readable Co" } }],
      workspace: fixture.slug,
    });

    assert.ok(created);
    assert.equal(created.values[nameId], "Readable Co");

    const { records: unchanged } = await client.records.update({
      object: "companies",
      records: [{ recordId: created.id, values: {} }],
      workspace: fixture.slug,
    });

    assert.deepEqual(unchanged, [created]);

    const { records } = await client.records.update({
      object: "companies",
      records: [
        { recordId: created.id, values: { [nameId]: "Read Co" } },
        { recordId: created.id, values: { [nameId]: "Renamed Co" } },
      ],
      workspace: fixture.slug,
    });

    assert.deepEqual(
      records.map((written) => [written.id, written.values[nameId]]),
      [
        [created.id, "Renamed Co"],
        [created.id, "Renamed Co"],
      ],
    );
    await assert.rejects(
      client.records.update({
        object: "companies",
        records: [{ recordId: "00000000-0000-4000-8000-000000000000", values: {} }],
        workspace: fixture.slug,
      }),
      { code: "NOT_FOUND" },
    );
  });
});
