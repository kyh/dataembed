import "./test-env.ts";

import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import postgres from "postgres";

import { createConnectedFixture } from "./connected-source.ts";
import { dbSuiteSkip } from "./db-suite.ts";
import { sourceDatabaseUrl } from "./source-database.ts";
import { closeTestPools } from "./workspace.fixture.ts";

describe("the connected-source fixture", { skip: dbSuiteSkip }, () => {
  const customer = postgres(sourceDatabaseUrl(), { max: 1, onnotice: () => {} });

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
        { via: { host: "127.0.0.1", port: 1 } },
      ),
      { code: "BAD_REQUEST" },
    );
    assert.equal(await schemaExists(S), false);

    const sources = await db.query.dataSources.findMany({
      where: { name: `Fixture ${S.slice(1, -1)}` },
    });

    assert.deepEqual(sources, []);
  });
});
