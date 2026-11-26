import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";

import postgres from "postgres";

import { connectDataSource } from "../data-source/data-sources";
import { getObject } from "../object/objects";
import { closeSourcePools } from "../postgres/pool-cache";
import { dbSuiteSkip } from "../testing/db-suite";
import { sourceConnection, sourceDatabaseUrl } from "../testing/source-database";
import { until } from "../testing/timing";
import type { TestWorkspace } from "../testing/workspace.fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture";
import { canonicalRecordIds, deleteRecords, updateRecords } from "./records";

describe("record lookups by id", { skip: dbSuiteSkip }, () => {
  const database = `crm_it_${randomBytes(4).toString("hex")}`;
  const admin = postgres(sourceDatabaseUrl(), { max: 1, onnotice: () => null });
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

    for (let run = 0; run < 3; run += 1) {
      // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
      const start = await transactions();
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await work(run);
      // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
      costs.push((await transactions()) - start);
    }

    return Math.min(...costs);
  };

  before(async () => {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    const url = new URL(sourceDatabaseUrl());
    url.pathname = `/${database}`;
    const seed = postgres(url.toString(), { max: 1, onnotice: () => null });
    await seed.unsafe(
      `CREATE TABLE public.people (id int PRIMARY KEY, name text NOT NULL);
       INSERT INTO public.people SELECT g, 'Person ' || g FROM generate_series(1, 20) AS g;`,
    );
    await seed.end();
    owner = await createTestWorkspace();
    const connected = sourceConnection("public");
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

    const update = (recordIds: readonly string[]) =>
      updateRecords(workspace, {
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
