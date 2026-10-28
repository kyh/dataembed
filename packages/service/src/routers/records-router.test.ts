import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { createRouterClient } from "@orpc/server";

import { generateApiKey } from "../api-keys/api-key-auth";
import { ensureWorkspace } from "../crm/bootstrap";
import { getObject } from "../crm/objects";
import { createORPCContext } from "../orpc-context";
import { appRouter } from "../root-router";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";

/**
 * Record contents need `records:read`: a key that may only write gets back the ids of the records
 * it creates or updates, never their values, so a write (even an empty one) can't read a record.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const hasCode = (code: string) => (error: Error) => "code" in error && error.code === code;

describe("record writes through the router, by scope", { skip }, () => {
  let fixture: TestWorkspace;
  let nameId = "";

  const clientWithScopes = async (scopes: Scope[]) => {
    const generated = generateApiKey();
    await db.insert(apiKey).values({
      createdBy: fixture.userId,
      creatorMemberId: fixture.memberId,
      hash: generated.hash,
      name: "Importer",
      organizationId: fixture.organizationId,
      prefix: generated.prefix,
      scopes,
    });
    const context = await createORPCContext({
      headers: new Headers({ authorization: `Bearer ${generated.token}` }),
    });
    return createRouterClient(appRouter, { context });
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
    assert.deepEqual(created, { cells: {}, id: created.id, values: {} });

    const { record } = await client.records.update({
      object: "companies",
      recordId: created.id,
      values: {},
    });
    assert.deepEqual(record, { cells: {}, id: created.id, values: {} });
    const { records } = await client.records.updateMany({
      object: "companies",
      updates: [
        { recordId: created.id, values: {} },
        { recordId: created.id, values: { [nameId]: "Renamed Co" } },
      ],
    });
    assert.deepEqual(records, [
      { cells: {}, id: created.id, values: {} },
      { cells: {}, id: created.id, values: {} },
    ]);
    await assert.rejects(client.records.list({ object: "companies" }), hasCode("FORBIDDEN"));
    await assert.rejects(
      client.records.get({ object: "companies", recordId: created.id }),
      hasCode("FORBIDDEN"),
    );
    // A write still says whether its target exists.
    await assert.rejects(
      client.records.update({
        object: "companies",
        recordId: "00000000-0000-4000-8000-000000000000",
        values: {},
      }),
      hasCode("NOT_FOUND"),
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
    assert.equal(created.values[nameId], "Readable Co");
    const { record } = await client.records.update({
      object: "companies",
      recordId: created.id,
      values: {},
    });
    assert.equal(record.values[nameId], "Readable Co");
    const { records } = await client.records.updateMany({
      object: "companies",
      updates: [{ recordId: created.id, values: { [nameId]: "Read Co" } }],
    });
    assert.equal(records[0]?.values[nameId], "Read Co");
  });
});
