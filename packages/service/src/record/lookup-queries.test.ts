import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import postgres from "postgres";

import { connectDataSource } from "../data-source/data-sources.ts";
import { getObject } from "../object/objects.ts";
import { closeSourcePools } from "../postgres/pool-cache.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { sourceConnection, sourceDatabaseUrl } from "../testing/source-database.ts";
import { until } from "../testing/timing.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { canonicalRecordIds, deleteRecords, updateRecords } from "./records.ts";

describe("record lookups by id", { skip: dbSuiteSkip }, () => {
  const database = `crm_it_${randomBytes(4).toString("hex")}`;
  const admin = postgres(sourceDatabaseUrl(), { max: 1, onnotice: () => {} });
  let owner: TestWorkspace;
  let nameId = "";

  const transactions = async () => {
    await closeSourcePools();
    let count = 0;
    await until(
      async () => {
        const [row] = await admin.unsafe(
          `SELECT numbackends, xact_commit + xact_rollback AS n FROM pg_stat_database WHERE datname = $1`,
          [database],
        );

        count = Number(row?.n);

        return Number(row?.numbackends) === 0;
      },
      "the source's connections closed",
      5000,
      50,
    );

    return count;
  };

  const countTransactions = async (work: (run: number) => Promise<void>) => {
    const costs: number[] = [];

    await runInOrder(
      Array.from({ length: 3 }, (_, run) => run),
      async (run) => {
        const start = await transactions();
        await work(run);
        costs.push((await transactions()) - start);
      },
    );

    return Math.min(...costs);
  };

  before(async () => {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    const url = new URL(sourceDatabaseUrl());
    url.pathname = `/${database}`;
    const connected = await sourceConnection("public");
    const seed = postgres(url.toString(), { max: 1, onnotice: () => {} });
    await seed.unsafe(
      `CREATE TABLE public.people (id int PRIMARY KEY, name text NOT NULL);
       INSERT INTO public.people SELECT g, 'Person ' || g FROM generate_series(1, 20) AS g;
       GRANT SELECT, INSERT, UPDATE, DELETE ON public.people TO ${connected.connection.username};`,
    );
    await seed.end();
    owner = await createTestWorkspace();
    await connectDataSource(owner.workspace, {
      ...connected,
      connection: { ...connected.connection, database },
      name: "Lookups",
    });
    const people = await getObject(owner.workspace, "people");
    nameId = people.fields.find((row) => row.sourceColumn === "name")?.id ?? "";
  });

  after(async () => {
    await owner.remove();
    await closeSourcePools();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.end();
    await closeTestPools();
  });

  test("500 ids with no record cost one query more than a canonical id", async () => {
    const { workspace } = owner;
    const missing = Array.from({ length: 500 }, (_, index) => String(100_000 + index));

    const canonical = await countTransactions(async () => {
      await canonicalRecordIds(workspace, "people", ["1"]);
    });

    assert.ok(canonical >= 1 && canonical <= 2, `a canonical id cost ${canonical}`);
    assert.equal(
      await countTransactions(async () => {
        await assert.rejects(canonicalRecordIds(workspace, "people", missing), {
          code: "NOT_FOUND",
        });
      }),
      canonical + 1,
    );
    assert.equal(
      await countTransactions(async () => {
        await assert.rejects(canonicalRecordIds(workspace, "people", ["01", "002", ...missing]), {
          code: "NOT_FOUND",
        });
      }),
      canonical + 1,
    );
    assert.deepEqual(await canonicalRecordIds(workspace, "people", ["01", "002", "3"]), [
      "1",
      "2",
      "3",
    ]);
  });

  test("an update or a delete runs one transaction on the source, however its ids are spelled", async () => {
    const { workspace } = owner;
    const missing = Array.from({ length: 500 }, (_, index) => String(100_000 + index));

    const canonical = await countTransactions(async () => {
      await canonicalRecordIds(workspace, "people", ["1"]);
    });

    const update = async (recordIds: readonly string[]) =>
      await updateRecords(workspace, {
        object: "people",
        records: recordIds.map((recordId) => ({ recordId, values: { [nameId]: "x" } })),
      });

    assert.equal(
      await countTransactions(async () => {
        await update(["1"]);
      }),
      canonical,
    );
    assert.equal(
      await countTransactions(async () => {
        await update(["01", "002"]);
      }),
      canonical,
    );
    assert.equal(
      await countTransactions(async () => {
        await assert.rejects(update(missing), { code: "NOT_FOUND" });
      }),
      canonical,
    );
    assert.equal(
      await countTransactions(async (run) => {
        const { deleted } = await deleteRecords(workspace, {
          object: "people",
          recordIds: [`0${11 + run}`],
        });

        assert.equal(deleted, 1);
      }),
      canonical,
    );
  });
});
