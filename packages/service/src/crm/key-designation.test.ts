// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";

import type { ObjectBinding } from "../datasource/adapter";
import { DataSourceError } from "../datasource/errors";
import { createExternalAdapter } from "../datasource/postgres/adapter";
import { bindColumn } from "../datasource/postgres/type-map";
import type { ConnectedFixture } from "../testing/connected-source";
import {
  connectedSuiteSkip,
  createConnectedFixture,
  customerConnection,
} from "../testing/connected-source";
import { closeTestPools } from "../testing/workspace-fixture";
import { createAttribute } from "./attributes";
import { getObject, updateObject } from "./objects";
import { listRecords, updateRecord } from "./records";

/**
 * Designating a key for an imported keyless table or view: the columns must be unique and never
 * NULL in the live table, an object holding overlay values or events keeps its key, and a delete
 * that would remove more rows than asked (a key that stopped being unique) changes nothing.
 */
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

const hasCode = (code: string, message?: RegExp) => (error: Error) =>
  "code" in error && error.code === code && (!message || message.test(error.message));

describe("designating a key", { skip: connectedSuiteSkip }, () => {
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
    await closeTestPools();
  });

  test("refuses a column with duplicate values", async () => {
    assert.equal(tickets.object.primaryKey, null);
    await assert.rejects(
      updateObject(fixture.owner.workspace, { id: tickets.object.id, primaryKey: ["code"] }),
      hasCode("BAD_REQUEST", /"code" has 2 duplicate values — choose columns that are unique/u),
    );
  });

  test("refuses a nullable column holding NULL", async () => {
    await assert.rejects(
      updateObject(fixture.owner.workspace, { id: tickets.object.id, primaryKey: ["nick"] }),
      hasCode("BAD_REQUEST", /"nick" has 1 empty value/u),
    );
    await assert.rejects(
      updateObject(fixture.owner.workspace, {
        id: tickets.object.id,
        primaryKey: ["code", "note"],
      }),
      hasCode("BAD_REQUEST", /"code" \+ "note" have 1 empty value/u),
    );
    const unchanged = await getObject(fixture.owner.workspace, "tickets");
    assert.equal(unchanged.object.primaryKey, null);
  });

  test("accepts a unique NOT NULL column on a keyless table and on a view", async () => {
    const { object } = await updateObject(fixture.owner.workspace, {
      id: tickets.object.id,
      primaryKey: ["handle"],
    });
    assert.deepEqual(object.primaryKey, ["handle"]);
    const viewKeyed = await updateObject(fixture.owner.workspace, {
      id: ticketView.object.id,
      primaryKey: ["handle"],
    });
    assert.deepEqual(viewKeyed.object.primaryKey, ["handle"]);
    const composite = await updateObject(fixture.owner.workspace, {
      id: ticketView.object.id,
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
      objectId: tickets.object.id,
      type: "text",
    });
    await updateRecord(fixture.owner.workspace, {
      object: "tickets",
      recordId: "h-2",
      values: { [attribute.id]: "Call back" },
    });
    await assert.rejects(
      updateObject(fixture.owner.workspace, { id: tickets.object.id, primaryKey: ["id"] }),
      hasCode("CONFLICT", /would attach them to other records/u),
    );
    // Re-sending the current key is not a change.
    const same = await updateObject(fixture.owner.workspace, {
      id: tickets.object.id,
      labelSingular: "Ticket",
      primaryKey: ["handle"],
    });
    assert.deepEqual(same.object.primaryKey, ["handle"]);
  });

  test("a delete matching more rows than requested rolls back", async () => {
    const connection = customerConnection(fixture.schema);
    const adapter = createExternalAdapter(
      {
        accessMode: "read_write",
        cacheKey: `test:${randomUUID()}`,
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
        bindColumn({ isArray: false, name: "code", pgType: "text" }),
        bindColumn({ isArray: false, name: "label", pgType: "text" }),
      ],
      primaryKey: ["code"],
      schema: fixture.schema,
      table: "dupes",
    };
    try {
      await assert.rejects(
        adapter.delete(binding, ["x"]),
        (error: Error) =>
          error instanceof DataSourceError &&
          error.code === "validation" &&
          /more rows than requested/u.test(error.message),
      );
      const [left] = await fixture.customer.unsafe(
        `SELECT count(*)::int AS n FROM ${fixture.S}.dupes WHERE code = 'x'`,
      );
      assert.equal(left?.n, 2);
      assert.deepEqual(await adapter.delete(binding, ["y"]), { count: 1, recordIds: ["y"] });
      assert.deepEqual(await adapter.checkKey(binding, ["code"]), { duplicates: 1, nulls: 0 });
    } finally {
      await adapter.close();
    }
  });
});
