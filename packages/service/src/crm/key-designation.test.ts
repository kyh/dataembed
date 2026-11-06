// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";

import { DataSourceError } from "../datasource/errors";
import { createExternalSource } from "../datasource/postgres/open";
import { evictExternalPool } from "../datasource/postgres/pool-cache";
import { postgresTypeMap } from "../datasource/postgres/type-map";
import type { ObjectBinding } from "../datasource/source";
import { REFUSE, withAppTrigger } from "../testing/app-trigger";
import type { ConnectedFixture } from "../testing/connected-source";
import {
  createConnectedFixture,
  customerConnection,
  customerDatabaseUrl,
} from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import type { PgProxy } from "../testing/pg-proxy";
import { startPgProxy, targetOf } from "../testing/pg-proxy";
import { cellsOf, createCounter, createSwitch, eventsOf } from "../testing/record-state";
import { timed, until } from "../testing/timing";
import { closeTestPools } from "../testing/workspace-fixture";
import { createAttribute } from "./attributes";
import { getObject, updateObject } from "./objects";
import { listRecords, updateRecord } from "./records";
import { createRecord } from "../testing/records";

/**
 * Designating a key for an imported keyless table or view: the columns must be unique and never
 * NULL in the live table, an object holding overlay values or events keeps its key, and a delete
 * that would remove more rows than asked (a key that stopped being unique) changes nothing.
 */
/** Records nothing: these writes book no intent. */
const noIntent = () => Promise.resolve(null);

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
    fixture = await createConnectedFixture(FIXTURE, ["tickets", "ticket_view", "dupes"]);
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

  test("keeps the key once overlay values are stored under it", async () => {
    const { attribute } = await createAttribute(fixture.owner.workspace, {
      config: {},
      label: "Triage note",
      object: tickets.object.id,
      type: "text",
    });
    await updateRecord(fixture.owner.workspace, {
      object: "tickets",
      recordId: "h-2",
      values: { [attribute.id]: "Call back" },
    });
    await assert.rejects(
      updateObject(fixture.owner.workspace, { object: tickets.object.id, primaryKey: ["id"] }),
      hasCode("CONFLICT", /would attach them to other records/u),
    );
    // Re-sending the current key is not a change.
    const same = await updateObject(fixture.owner.workspace, {
      labelSingular: "Ticket",
      object: tickets.object.id,
      primaryKey: ["handle"],
    });
    assert.deepEqual(same.object.primaryKey, ["handle"]);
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
        source.writer.delete(binding, ["x"], noIntent),
        (error: Error) =>
          error instanceof DataSourceError &&
          error.code === "validation" &&
          /more rows than requested/u.test(error.message),
      );
      const [left] = await fixture.customer.unsafe(
        `SELECT count(*)::int AS n FROM ${fixture.S}.dupes WHERE code = 'x'`,
      );
      assert.equal(left?.n, 2);
      const deleted = await source.writer.delete(binding, ["y"], noIntent);
      assert.deepEqual(deleted.written, { count: 1, recordIds: ["y"] });
      assert.deepEqual(await source.reader.checkKey(binding, ["code"]), {
        duplicates: 1,
        nulls: 0,
      });
    } finally {
      await evictExternalPool(cacheKey);
    }
  });
});

describe("changing a key while the object's first writes land", { skip: dbSuiteSkip }, () => {
  let proxy: PgProxy;
  let fixture: ConnectedFixture;

  before(async () => {
    proxy = await startPgProxy(targetOf(customerDatabaseUrl()));
    fixture = await createConnectedFixture(
      (S) => `CREATE TABLE ${S}.leads (id int PRIMARY KEY, email text NOT NULL UNIQUE);
              INSERT INTO ${S}.leads VALUES (1, 'a@x.io');
              CREATE TABLE ${S}.prospects (id int PRIMARY KEY, email text NOT NULL UNIQUE);
              INSERT INTO ${S}.prospects VALUES (1, 'a@x.io');`,
      ["leads", "prospects"],
      { via: { host: "127.0.0.1", port: proxy.port } },
    );
  });

  after(async () => {
    try {
      await fixture.remove();
    } finally {
      await proxy.close();
    }
  });

  /** The object `slug`, its id and email attributes, and a new overlay attribute. */
  const objectWithNote = async (slug: string) => {
    const loaded = await getObject(fixture.owner.workspace, slug);
    const { attribute } = await createAttribute(fixture.owner.workspace, {
      config: {},
      label: "Note",
      object: loaded.object.id,
      type: "text",
    });
    const column = (name: string) =>
      loaded.attributes.find((row) => row.columnName === name)?.id ?? "";
    return {
      email: column("email"),
      id: column("id"),
      note: attribute.id,
      object: loaded.object,
    };
  };

  test("a write that lands while the new key is checked keeps the old key", async () => {
    const leads = await objectWithNote("leads");
    // The key scan is slow; the object's first write lands meanwhile.
    let scanning = false;
    proxy.addRule({
      action: { kind: "delay", ms: 1500 },
      match: /AS "duplicates"/u,
      onFire: () => {
        scanning = true;
      },
      once: true,
    });
    const changing = timed(
      updateObject(fixture.owner.workspace, { object: leads.object.id, primaryKey: ["email"] }),
    );
    await until(() => scanning, "the key scan reached the proxy");
    await createRecord(fixture.owner.workspace, {
      object: "leads",
      values: { [leads.email]: "b@x.io", [leads.id]: 2, [leads.note]: "kept" },
    });
    const changed = await changing;
    assert.ok(changed.error && hasCode("CONFLICT")(changed.error), String(changed.error));
    const { object } = await getObject(fixture.owner.workspace, "leads");
    assert.deepEqual(object.primaryKey, ["id"]);
    const cells = await cellsOf(leads.object.id, "2");
    assert.deepEqual(
      cells.map((cell) => cell.value),
      ["kept"],
    );
  });

  test("a write proved under the old key books nothing once the key changed", async () => {
    const prospects = await objectWithNote("prospects");
    const hold = await createSwitch(true);
    const refusals = await createCounter();
    try {
      await withAppTrigger(
        "record_value",
        fixture.owner.organizationId,
        `IF ${hold.on} THEN ${refusals.tick} ${REFUSE} END IF;`,
        async () => {
          // Proved under the old key (id 1), its booking held and retried.
          const editing = timed(
            updateRecord(fixture.owner.workspace, {
              object: "prospects",
              recordId: "1",
              values: { [prospects.note]: "under the old key" },
            }),
          );
          await until(async () => (await refusals.count()) > 0, "the edit's booking was refused");
          const changed = await updateObject(fixture.owner.workspace, {
            object: prospects.object.id,
            primaryKey: ["email"],
          });
          assert.deepEqual(changed.object.primaryKey, ["email"]);
          await hold.set(false);
          const edit = await editing;
          assert.ok(edit.error && hasCode("CONFLICT")(edit.error), String(edit.error));
        },
      );
    } finally {
      await hold.drop();
      await refusals.drop();
    }
    assert.deepEqual(await cellsOf(prospects.object.id, "1"), []);
    assert.deepEqual(await eventsOf(prospects.object.id, "1"), []);
    assert.deepEqual(await cellsOf(prospects.object.id, "a@x.io"), []);
  });
});
