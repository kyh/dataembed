// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { db } from "@repo/db/drizzle-client";

import { DataSourceError } from "../datasource/errors";
import { createExternalSource } from "../datasource/open";
import { evictExternalPool } from "../datasource/pool-cache";
import { postgresTypeMap } from "../datasource/type-map";
import type { ObjectBinding } from "../datasource/source";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { customerConnection } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { closeTestPools } from "../testing/workspace-fixture";
import { getObject, updateObject } from "./objects";
import { listRecords, updateRecord } from "./records";

const FIXTURE = (S: string) => `
CREATE TABLE ${S}.tickets (
  id int NOT NULL,
  code text NOT NULL,
  nick text,
  handle text NOT NULL,
  note text
);
INSERT INTO ${S}.tickets (id, code, nick, handle, note) VALUES
  (1, 'A', 'ann', 'h-1', 'first'),
  (2, 'A', NULL, 'h-2', 'second'),
  (3, 'B', 'bo', 'h-3', 'third'),
  (4, 'A', 'cy', 'h-4', NULL);
CREATE VIEW ${S}.ticket_view AS SELECT id, handle, note FROM ${S}.tickets;
CREATE TABLE ${S}.dupes (code text NOT NULL, label text);
INSERT INTO ${S}.dupes VALUES ('x', 'one'), ('x', 'two'), ('y', 'three');
`;

after(async () => {
  await closeTestPools();
});

describe("designating a key", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let tickets: ObjectWithSchema;
  let ticketView: ObjectWithSchema;

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    tickets = await getObject(fixture.owner.workspace, "tickets");
    ticketView = await getObject(fixture.owner.workspace, "ticket_view");
  });

  after(async () => {
    await fixture.remove();
  });

  test("refuses a column with duplicate values", async () => {
    assert.equal(tickets.object.primaryKey, null);
    await assert.rejects(
      updateObject(fixture.owner.workspace, { object: tickets.object.id, primaryKey: ["code"] }),
      hasCode("BAD_REQUEST", /"code" has 2 duplicate values — choose columns that are unique/u),
    );
  });

  test("refuses a nullable column holding NULL", async () => {
    await assert.rejects(
      updateObject(fixture.owner.workspace, { object: tickets.object.id, primaryKey: ["nick"] }),
      hasCode("BAD_REQUEST", /"nick" has 1 empty value/u),
    );
    await assert.rejects(
      updateObject(fixture.owner.workspace, {
        object: tickets.object.id,
        primaryKey: ["code", "note"],
      }),
      hasCode("BAD_REQUEST", /"code" \+ "note" have 1 empty value/u),
    );
    const unchanged = await getObject(fixture.owner.workspace, "tickets");
    assert.equal(unchanged.object.primaryKey, null);
  });

  test("accepts a unique NOT NULL column on a keyless table and on a view", async () => {
    const { object } = await updateObject(fixture.owner.workspace, {
      object: tickets.object.id,
      primaryKey: ["handle"],
    });
    assert.deepEqual(object.primaryKey, ["handle"]);
    const viewKeyed = await updateObject(fixture.owner.workspace, {
      object: ticketView.object.id,
      primaryKey: ["handle"],
    });
    assert.deepEqual(viewKeyed.object.primaryKey, ["handle"]);
    const composite = await updateObject(fixture.owner.workspace, {
      object: ticketView.object.id,
      primaryKey: ["id", "handle"],
    });
    assert.deepEqual(composite.object.primaryKey, ["id", "handle"]);
    const page = await listRecords(fixture.owner.workspace, { object: "tickets" });
    assert.deepEqual(page.rows.map((row) => row.id).toSorted(), ["h-1", "h-2", "h-3", "h-4"]);
  });

  test("a key change clears the object's record activity; re-sending the key keeps it", async () => {
    const note = tickets.attributes.find((row) => row.columnName === "note");
    assert.ok(note);
    const activityOf = () => db.query.activity.findMany({ where: { objectId: tickets.object.id } });
    await updateRecord(fixture.owner.workspace, {
      object: "tickets",
      recordId: "h-2",
      values: { [note.id]: "Call back" },
    });
    const logged = await activityOf();
    assert.equal(logged.length, 1);
    const { object } = await updateObject(fixture.owner.workspace, {
      object: tickets.object.id,
      primaryKey: ["id"],
    });
    assert.deepEqual(object.primaryKey, ["id"]);
    assert.deepEqual(await activityOf(), []);
    await updateRecord(fixture.owner.workspace, {
      object: "tickets",
      recordId: "2",
      values: { [note.id]: "Called" },
    });
    const same = await updateObject(fixture.owner.workspace, {
      labelSingular: "Support ticket",
      object: tickets.object.id,
      primaryKey: ["id"],
    });
    assert.deepEqual(same.object.primaryKey, ["id"]);
    const kept = await activityOf();
    assert.deepEqual(kept.map((entry) => entry.kind).toSorted(), [
      "object_updated",
      "record_updated",
    ]);
    await updateObject(fixture.owner.workspace, {
      object: tickets.object.id,
      primaryKey: ["handle"],
    });
    const rekeyed = await activityOf();
    assert.deepEqual(
      rekeyed.map((entry) => entry.kind),
      ["object_updated"],
      "settings entries name no record, so they stay",
    );
  });

  test("a delete matching more rows than requested rolls back", async () => {
    const { connection } = customerConnection(fixture.schema);
    const cacheKey = `test:${randomUUID()}`;
    const source = createExternalSource(
      {
        accessMode: "read_write",
        ca: null,
        cacheKey,
        database: connection.database,
        host: connection.host,
        maxConnections: 1,
        password: () => connection.password,
        port: connection.port,
        sslMode: "disable",
        statementTimeoutMs: 5000,
        username: connection.username,
      },
      { allowPrivateHosts: true },
    );
    // A key designated before the duplicates appeared (the checks above prevent it now).
    const binding: ObjectBinding = {
      columns: [
        postgresTypeMap.bindColumn({ isArray: false, name: "code", sourceType: "text" }),
        postgresTypeMap.bindColumn({ isArray: false, name: "label", sourceType: "text" }),
      ],
      primaryKey: ["code"],
      schema: fixture.schema,
      table: "dupes",
    };
    try {
      await assert.rejects(
        source.writer.delete(binding, ["x"]),
        (error: Error) =>
          error instanceof DataSourceError &&
          error.code === "validation" &&
          /more rows than requested/u.test(error.message),
      );
      const [left] = await fixture.customer.unsafe(
        `SELECT count(*)::int AS n FROM ${fixture.S}.dupes WHERE code = 'x'`,
      );
      assert.equal(left?.n, 2);
      const deleted = await source.writer.delete(binding, ["y"]);
      assert.deepEqual(deleted, { count: 1, recordIds: ["y"] });
      assert.deepEqual(await source.reader.checkKey(binding, ["code"]), {
        duplicates: 1,
        nulls: 0,
      });
    } finally {
      await evictExternalPool(cacheKey);
    }
  });
});
