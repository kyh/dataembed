import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";

import postgres from "postgres";

import { connectDataSource } from "../data-source/data-sources.ts";
import { listRecords } from "../record/records.ts";
import { heldViewSql, holdReads } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { sourceConnection, sourceDatabaseUrl } from "../testing/source-database.ts";
import { timed, until } from "../testing/timing.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { deleteWorkspace } from "./workspaces.ts";

describe("deleting a workspace", { skip: dbSuiteSkip }, () => {
  const customer = postgres(sourceDatabaseUrl(), { max: 1, onnotice: () => {} });
  const hex = randomBytes(4).toString("hex");
  const schema = `crm_rel_${hex}`;
  const S = `"${schema}"`;
  const role = `de_rel_${hex}`;

  const sessionsOf = async (name: string) => {
    const [row] = await customer.unsafe(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename = $1",
      [name],
    );

    return Number(row?.n);
  };

  before(async () => {
    await customer.unsafe(
      `CREATE SCHEMA "${schema}";
       CREATE TABLE "${schema}".things (id int PRIMARY KEY, name text);
       INSERT INTO "${schema}".things VALUES (1, 'one');
       ${heldViewSql(S, "things")}
       CREATE ROLE ${role} LOGIN PASSWORD 'release-pass';
       GRANT USAGE ON SCHEMA "${schema}" TO ${role};
       GRANT SELECT ON "${schema}".things, "${schema}".held_things TO ${role};`,
    );
  });

  after(async () => {
    await customer.unsafe(
      `DROP SCHEMA IF EXISTS "${schema}" CASCADE; DROP ROLE IF EXISTS ${role};`,
    );
    await customer.end();
  });

  test("releases each source: a connected one's pool is ended", async () => {
    const doomed = await createTestWorkspace("Doomed");

    try {
      const connected = await sourceConnection(schema);
      await connectDataSource(doomed.workspace, {
        ...connected,
        accessMode: "read_only",
        connection: { ...connected.connection, password: "release-pass", username: role },
        name: "Read-only",
      });
      const page = await listRecords(doomed.workspace, { object: "things" });
      assert.equal(page.records.length, 1);
      assert.ok((await sessionsOf(role)) > 0, "the source's pool is open");

      assert.deepEqual(await deleteWorkspace(doomed.workspace, "Doomed's workspace"), {
        deleted: true,
      });
      await until(async () => (await sessionsOf(role)) === 0, "the source's sessions end", 2000);
    } finally {
      await doomed.remove();
    }
  });

  test("answers while a read of a connected source is held, which then runs to its end", async () => {
    const doomed = await createTestWorkspace("Doomed");

    try {
      const connected = await sourceConnection(schema);
      await connectDataSource(doomed.workspace, {
        ...connected,
        accessMode: "read_only",
        connection: { ...connected.connection, password: "release-pass", username: role },
        name: "Read-only",
      });
      const hold = await holdReads(customer, S);

      try {
        const reading = timed(listRecords(doomed.workspace, { object: "held_things" }));
        await until(hold.waiting, "the read is waiting on the lock");
        await deleteWorkspace(doomed.workspace, "Doomed's workspace");
        assert.equal(await hold.waiting(), true, "the delete didn't wait for the read");
        await hold.release();
        const { error } = await reading;
        assert.equal(error, null);
      } finally {
        await hold.release();
      }

      await until(async () => (await sessionsOf(role)) === 0, "the source's sessions end", 2000);
    } finally {
      await doomed.remove();
    }
  });
});

after(async () => {
  await closeTestPools();
});
