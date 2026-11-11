import "./test-env";

import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import postgres from "postgres";

import { createConnectedFixture } from "./connected-source";
import { customerDatabaseUrl } from "./customer-database";
import { dbSuiteSkip } from "./db-suite";
import { closeTestPools } from "./workspace-fixture";

// A setup that fails undoes what it did, so the suite fails instead of hanging on its connection.
describe("the connected-source fixture", { skip: dbSuiteSkip }, () => {
  const customer = postgres(customerDatabaseUrl(), { max: 1, onnotice: () => null });

  after(async () => {
    await customer.end({ timeout: 1 });
    await closeTestPools();
  });

  const schemaExists = async (S: string) => {
    const [row] = await customer.unsafe("SELECT to_regnamespace($1)::text AS oid", [S]);
    return row?.oid !== null;
  };

  test("a fixture SQL that fails drops the schema", async () => {
    let S = "";
    await assert.rejects(
      createConnectedFixture((schema) => {
        S = schema;
        return `CREATE TABLE ${schema}.t (id int PRIMARY KEY); SELEC 1`;
      }),
      { code: "42601" },
    );
    assert.equal(await schemaExists(S), false);
  });

  test("a connection that fails removes the workspace and drops the schema", async () => {
    let S = "";
    await assert.rejects(
      createConnectedFixture(
        (schema) => {
          S = schema;
          return `CREATE TABLE ${schema}.t (id int PRIMARY KEY)`;
        },
        // Nothing listens on port 1, so the connection is refused.
        { via: { host: "127.0.0.1", port: 1 } },
      ),
      { code: "BAD_REQUEST" },
    );
    assert.equal(await schemaExists(S), false);
    // The data source went with its workspace.
    const sources = await db.query.dataSource.findMany({
      where: { name: `Fixture ${S.slice(1, -1)}` },
    });
    assert.deepEqual(sources, []);
  });
});
