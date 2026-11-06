// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { ConnectionWarning } from "@repo/contract/data-source/data-source-schema";
import { db } from "@repo/db/drizzle-client";
import postgres from "postgres";

import { customerDatabaseUrl } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { intentsOf } from "../testing/record-state";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { createAttribute } from "./attributes";
import { createDataSource, testDataSource } from "./data-sources";
import { importTables } from "./import";
import { getObject, updateObject } from "./objects";
import { deleteRecords, getRecord, listRecords, setRecordCells, updateRecord } from "./records";
import { openSource } from "./sources";
import { createRecord } from "../testing/records";

/**
 * What record writes need of a customer's database, in a scratch database of the customer
 * cluster written by a role of its own (not a superuser, so revoked privileges apply to it): the
 * functions record writes call (A2), and foreign tables, which are read-only for writes (A8).
 */
const hex = randomBytes(4).toString("hex");
const SCRATCH = `de_scratch_${hex}`;
const ROLE = `de_writer_${hex}`;
const PASSWORD = "writer-pass";
/** What writes to the source need beyond a prove's function. */
const WRITE_ONLY = ["pg_advisory_xact_lock(bigint)", "txid_status(bigint)"];
/** What a prove needs (`PROVE_FUNCTIONS`): every record write takes it, overlay values too. */
const PROVE = "pg_advisory_xact_lock_shared(bigint)";
/** What telling a failover apart reads (the server's identity, `outcome.ts`): not required. */
const IDENTITY = ["pg_control_system()", "pg_walfile_name(pg_lsn)", "pg_current_wal_insert_lsn()"];

const url = new URL(customerDatabaseUrl());
const scratchUrl = new URL(url);
scratchUrl.pathname = `/${SCRATCH}`;
/** The scratch database as the writer's role. */
const writerUrl = new URL(scratchUrl);
writerUrl.username = ROLE;
writerUrl.password = PASSWORD;

/** The functions a connection test's warnings say the role can't run. */
const missingFunctionsOf = (warnings: readonly ConnectionWarning[]) =>
  warnings.flatMap((warning) => (warning.code === "missing_functions" ? warning.functions : []));

/** Matches a FORBIDDEN error whose message names `fn`. */
const refusedNaming = (fn: string) => (error: Error) =>
  "code" in error && error.code === "FORBIDDEN" && error.message.includes(`run ${fn},`);

/** One workspace's object over a scratch table, and an overlay attribute of it. */
interface Target {
  dataSourceId: string;
  nameId: string;
  noteId: string;
  objectId: string;
  workspace: TestWorkspace["workspace"];
}

/** `object` of `owner`'s workspace (on `dataSourceId`), with a new overlay attribute. */
const targetOf = async (
  owner: TestWorkspace,
  dataSourceId: string,
  object: string,
): Promise<Target> => {
  const loaded = await getObject(owner.workspace, object);
  const { attribute } = await createAttribute(owner.workspace, {
    config: {},
    label: "Note",
    object: loaded.object.id,
    type: "text",
  });
  return {
    dataSourceId,
    nameId: loaded.attributes.find((row) => row.columnName === "name")?.id ?? "",
    noteId: attribute.id,
    objectId: loaded.object.id,
    workspace: owner.workspace,
  };
};

describe("what record writes need of a source", { skip: dbSuiteSkip }, () => {
  const admin = postgres(url.toString(), { max: 1, onnotice: () => null });
  const scratch = postgres(scratchUrl.toString(), { max: 1, onnotice: () => null });
  const workspaces: TestWorkspace[] = [];
  let writer: Target;
  let reader: Target;

  /** Connects the scratch schema to a new workspace (`accessMode`) and imports its people. */
  const connect = async (accessMode: "read_only" | "read_write") => {
    const owner = await createTestWorkspace();
    workspaces.push(owner);
    const { dataSource } = await createDataSource(owner.workspace, {
      accessMode,
      connection: {
        ca: null,
        database: SCRATCH,
        host: url.hostname,
        kind: "postgres",
        password: PASSWORD,
        port: Number(url.port || "5432"),
        sslMode: "disable",
        username: ROLE,
      },
      name: `Scratch ${accessMode}`,
      schemas: ["app"],
    });
    await importTables(owner.workspace, {
      dataSource: dataSource.id,
      tables: [{ schema: "app", table: "people" }],
    });
    return await targetOf(owner, dataSource.id, "people");
  };

  const peopleNames = async () => {
    const rows = await scratch.unsafe("SELECT name FROM app.people ORDER BY id");
    return rows.map((row) => String(row.name));
  };

  /** Every write of a row on the read-write source fails, naming `fn`, before any work. */
  const sourceWritesRefused = async (fn: string) => {
    const ws = writer.workspace;
    await assert.rejects(
      createRecord(ws, { object: "people", values: { [writer.nameId]: "Cara" } }),
      refusedNaming(fn),
    );
    await assert.rejects(
      updateRecord(ws, { object: "people", recordId: "1", values: { [writer.nameId]: "Annie" } }),
      refusedNaming(fn),
    );
    await assert.rejects(
      deleteRecords(ws, { object: "people", recordIds: ["2"] }),
      refusedNaming(fn),
    );
    assert.deepEqual(await peopleNames(), ["Ann", "Bob"], "nothing written");
    assert.deepEqual(await intentsOf(writer.objectId), []);
  };

  /** Overlay values of `target`'s records: written after a prove of each record. */
  const writeOverlay = async (target: Target, value: string) => {
    await updateRecord(target.workspace, {
      object: "people",
      recordId: "1",
      values: { [target.noteId]: value },
    });
    await setRecordCells(target.workspace, {
      cells: [{ attributeId: target.noteId, recordId: "2", status: "done", value }],
      object: "people",
    });
  };

  /** Overlay values of `target`'s records are refused, naming `fn`. */
  const overlayRefused = async (target: Target, fn: string) => {
    await assert.rejects(
      updateRecord(target.workspace, {
        object: "people",
        recordId: "1",
        values: { [target.noteId]: "note" },
      }),
      refusedNaming(fn),
    );
    await assert.rejects(
      setRecordCells(target.workspace, {
        cells: [{ attributeId: target.noteId, recordId: "2", status: "done", value: "note" }],
        object: "people",
      }),
      refusedNaming(fn),
    );
  };

  /**
   * A2 for `fn`: revoked, writes are refused as `refused` says, reads work and the connection
   * test names it; granted again, writes work.
   */
  const refusedWhileRevoked = async (fn: string, refused: () => Promise<void>) => {
    await scratch.unsafe(`REVOKE EXECUTE ON FUNCTION pg_catalog.${fn} FROM PUBLIC`);
    try {
      await refused();
      const page = await listRecords(writer.workspace, { object: "people" });
      assert.equal(page.rows.length, 2);
      const tested = await testDataSource(writer.workspace, writer.dataSourceId);
      assert.ok(tested.ok);
      assert.deepEqual(missingFunctionsOf(tested.warnings), [fn]);
    } finally {
      await scratch.unsafe(`GRANT EXECUTE ON FUNCTION pg_catalog.${fn} TO PUBLIC`);
    }
    const { record } = await createRecord(writer.workspace, {
      object: "people",
      values: { [writer.nameId]: "Cara", [writer.noteId]: "after" },
    });
    assert.deepEqual(
      await deleteRecords(writer.workspace, { object: "people", recordIds: [record.id] }),
      { deleted: 1 },
    );
  };

  /**
   * A2b for `fn` (an identity function): revoked once the source's pool probed it, every kind of
   * write still works, its identity without what `fn` reads.
   */
  const writesWithout = async (fn: string) => {
    const ws = writer.workspace;
    // The source's pool probes what its role reads with its first write: before the revoke.
    await updateRecord(ws, {
      object: "people",
      recordId: "1",
      values: { [writer.nameId]: "Ann" },
    });
    const asWriter = postgres(writerUrl.toString(), { max: 1, onnotice: () => null });
    await scratch.unsafe(`REVOKE EXECUTE ON FUNCTION pg_catalog.${fn} FROM PUBLIC`);
    try {
      // The pool's first write meets the refusal, probes again and writes; so does every kind.
      const { record } = await createRecord(ws, {
        object: "people",
        values: { [writer.nameId]: "Dee", [writer.noteId]: "first" },
      });
      await updateRecord(ws, {
        object: "people",
        recordId: record.id,
        values: { [writer.nameId]: "Dee B", [writer.noteId]: "second" },
      });
      await updateRecord(ws, {
        object: "people",
        recordId: record.id,
        values: { [writer.noteId]: "third" },
      });
      const read = await getRecord(ws, { object: "people", recordId: record.id });
      assert.deepEqual(
        [read.record.values[writer.nameId], read.record.values[writer.noteId]],
        ["Dee B", "third"],
      );
      assert.deepEqual(await deleteRecords(ws, { object: "people", recordIds: [record.id] }), {
        deleted: 1,
      });
      assert.deepEqual(await intentsOf(writer.objectId), [], "every write booked");
      const tested = await testDataSource(ws, writer.dataSourceId);
      assert.ok(tested.ok);
      assert.deepEqual(missingFunctionsOf(tested.warnings), [], "not a function writes need");
      // A status read (as a resolution reads it) names the server as the role can: the
      // endpoint for the system identifier, or no timeline.
      const [row] = await asWriter.unsafe(`SELECT txid_current()::text AS "xid"`);
      const source = await db.query.dataSource.findFirst({ where: { id: writer.dataSourceId } });
      assert.ok(source);
      const answer = await openSource(source).commitChecks((check) => check(String(row?.xid)));
      assert.equal(answer.status, "committed");
      assert.match(
        answer.identity ?? "",
        fn === "pg_control_system()" ? /^target:[^/]+\/de_scratch_\w+\/tl:\d+$/u : /^sys:\d+$/u,
      );
    } finally {
      await scratch.unsafe(`GRANT EXECUTE ON FUNCTION pg_catalog.${fn} TO PUBLIC`);
      await asWriter.end();
    }
  };

  before(async () => {
    await admin.unsafe(`CREATE ROLE ${ROLE} LOGIN PASSWORD '${PASSWORD}'`);
    await admin.unsafe(`CREATE DATABASE ${SCRATCH}`);
    await scratch.unsafe(`
      CREATE SCHEMA app AUTHORIZATION ${ROLE};
      CREATE TABLE app.people (
        id int GENERATED BY DEFAULT AS IDENTITY (START WITH 100) PRIMARY KEY,
        name text NOT NULL
      );
      INSERT INTO app.people (id, name) VALUES (1, 'Ann'), (2, 'Bob');
      ALTER TABLE app.people OWNER TO ${ROLE};
    `);
    writer = await connect("read_write");
    reader = await connect("read_only");
  });

  after(async () => {
    try {
      for (const owner of workspaces) {
        await owner.remove();
      }
      await scratch.end();
      await admin.unsafe(`DROP DATABASE IF EXISTS ${SCRATCH} WITH (FORCE)`);
      await admin.unsafe(`DROP ROLE IF EXISTS ${ROLE}`);
    } finally {
      await admin.end();
      await closeTestPools();
    }
  });

  /** Without `fn`, rows can't be written, but a prove (the key taken shared) still runs. */
  const onlySourceWritesRefused = (fn: string) => async () => {
    await sourceWritesRefused(fn);
    await writeOverlay(writer, fn);
    await writeOverlay(reader, fn);
  };

  for (const fn of WRITE_ONLY) {
    test(`A2 a source that doesn't let the role run ${fn} refuses every write of a row, naming it; overlay values still prove`, () =>
      refusedWhileRevoked(fn, onlySourceWritesRefused(fn)));
  }

  test(`A2 a source that doesn't let the role run ${PROVE} refuses every record write, overlay values too, on either source`, () =>
    refusedWhileRevoked(PROVE, async () => {
      await sourceWritesRefused(PROVE);
      await overlayRefused(writer, PROVE);
      await overlayRefused(reader, PROVE);
      const tested = await testDataSource(reader.workspace, reader.dataSourceId);
      assert.ok(tested.ok);
      assert.deepEqual(
        missingFunctionsOf(tested.warnings),
        [PROVE],
        "a read-only source warns too",
      );
    }));

  for (const fn of IDENTITY) {
    test(`A2b a role that may not run ${fn} still writes, its identity without what that reads`, () =>
      writesWithout(fn));
  }

  test("A8 a foreign table imports read-only: no creates, updates or deletes, but overlay values", async () => {
    await scratch.unsafe(`
      CREATE EXTENSION postgres_fdw;
      CREATE SERVER loopback FOREIGN DATA WRAPPER postgres_fdw
        OPTIONS (host '${url.hostname}', port '${url.port || "5432"}', dbname '${SCRATCH}');
      -- password_required off: a server that trusts loopback connections (CI's container) never
      -- asks for the password, and postgres_fdw then refuses a non-superuser's mapping.
      CREATE USER MAPPING FOR ${ROLE} SERVER loopback
        OPTIONS (user '${ROLE}', password '${PASSWORD}', password_required 'false');
      CREATE FOREIGN TABLE app.remote_people (id int, name text)
        SERVER loopback OPTIONS (schema_name 'app', table_name 'people');
      ALTER FOREIGN TABLE app.remote_people OWNER TO ${ROLE};
    `);
    const [owner] = workspaces;
    assert.ok(owner);
    await importTables(owner.workspace, {
      dataSource: writer.dataSourceId,
      tables: [{ schema: "app", table: "remote_people" }],
    });
    const remote = await getObject(owner.workspace, "remote_people");
    assert.deepEqual(
      [remote.object.canInsert, remote.object.canUpdate, remote.object.canDelete],
      [false, false, false],
    );
    await updateObject(owner.workspace, { object: remote.object.id, primaryKey: ["id"] });
    const target = await targetOf(owner, writer.dataSourceId, "remote_people");
    await assert.rejects(
      createRecord(owner.workspace, { object: "remote_people", values: { [target.nameId]: "X" } }),
      (error: Error) =>
        "code" in error &&
        error.code === "FORBIDDEN" &&
        /foreign tables are read-only/u.test(error.message),
    );
    await setRecordCells(owner.workspace, {
      cells: [{ attributeId: target.noteId, recordId: "2", status: "done", value: "remote" }],
      object: "remote_people",
    });
    const { record } = await getRecord(owner.workspace, {
      object: "remote_people",
      recordId: "2",
    });
    assert.equal(record.values[target.noteId], "remote");
  });
});
