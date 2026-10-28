// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import postgres from "postgres";

import { closeExternalPools } from "../datasource/pool-cache";
import { connectedSuiteSkip, customerConnection } from "../testing/connected-source";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { createDataSource } from "./data-sources";
import { importTables } from "./import";
import { getObject } from "./objects";
import { getRecords, updateRecords } from "./records";

/**
 * How many source transactions a lookup by id costs, counted on a database of its own (its
 * `pg_stat_database` counters see nothing else): ids that aren't in canonical form, or name no
 * record, are settled by one more query however many there are.
 */
const customerUrl = process.env.TEST_DATASOURCE_URL ?? process.env.TEST_POSTGRES_URL;

describe("record lookups by id", { skip: connectedSuiteSkip }, () => {
  const database = `crm_it_${randomBytes(4).toString("hex")}`;
  const admin = postgres(customerUrl ?? "", { max: 1, onnotice: () => null });
  let owner: TestWorkspace;
  let nameId = "";

  /**
   * Committed and rolled-back transactions on the database so far. The source's pools are closed
   * first: a backend reports its counts when it exits, and is gone once they're in.
   */
  const transactions = async () => {
    await closeExternalPools();
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const [row] = await admin.unsafe(
        `SELECT numbackends, xact_commit + xact_rollback AS n FROM pg_stat_database WHERE datname = $1`,
        [database],
      );
      if (Number(row?.numbackends) === 0) {
        return Number(row?.n);
      }
      await sleep(50);
    }
    throw new Error("The source's connections didn't close.");
  };

  /** Source transactions `work` ran (whether it succeeded or not). */
  const countTransactions = async (work: () => Promise<void>) => {
    const start = await transactions();
    await work().catch(() => null);
    return (await transactions()) - start;
  };

  before(async () => {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    const url = new URL(customerUrl ?? "");
    url.pathname = `/${database}`;
    const seed = postgres(url.toString(), { max: 1, onnotice: () => null });
    await seed.unsafe(
      `CREATE TABLE public.people (id int PRIMARY KEY, name text NOT NULL);
       INSERT INTO public.people SELECT g, 'Person ' || g FROM generate_series(1, 20) AS g;`,
    );
    await seed.end();
    owner = await createTestWorkspace();
    const { dataSource } = await createDataSource(owner.workspace, {
      ...customerConnection("public"),
      database,
      name: "Lookups",
    });
    await importTables(owner.workspace, {
      dataSource: dataSource.id,
      tables: [{ schema: "public", table: "people" }],
    });
    const people = await getObject(owner.workspace, "people");
    nameId = people.attributes.find((row) => row.columnName === "name")?.id ?? "";
  });

  after(async () => {
    await owner.remove();
    await closeExternalPools();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.end();
    await closeTestPools();
  });

  test("500 ids with no record cost one query more than a canonical id", async () => {
    const ws = owner.workspace;
    const missing = Array.from({ length: 500 }, (_, index) => String(100_000 + index));
    const canonical = await countTransactions(async () => {
      await getRecords(ws, { object: "people", recordIds: ["1"] });
    });
    // One query, plus the transaction a new connection runs at startup.
    assert.ok(canonical >= 1 && canonical <= 2, `a canonical id cost ${canonical}`);
    assert.equal(
      await countTransactions(async () => {
        const records = await getRecords(ws, { object: "people", recordIds: missing });
        assert.deepEqual(records, []);
      }),
      canonical + 1,
    );
    assert.equal(
      await countTransactions(async () => {
        await getRecords(ws, { object: "people", recordIds: ["01", "002", ...missing] });
      }),
      canonical + 1,
    );
    await assert.rejects(
      updateRecords(ws, {
        object: "people",
        updates: missing.map((recordId) => ({ recordId, values: { [nameId]: "x" } })),
      }),
      { code: "NOT_FOUND" },
    );
    assert.equal(
      await countTransactions(async () => {
        await updateRecords(ws, {
          object: "people",
          updates: missing.map((recordId) => ({ recordId, values: { [nameId]: "x" } })),
        });
      }),
      canonical + 1,
    );
    const records = await getRecords(ws, { object: "people", recordIds: ["01", "002", "3"] });
    assert.deepEqual(
      records.map((record) => record.id),
      ["1", "2", "3"],
    );
  });
});
