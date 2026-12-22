import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ObjectDetail } from "@repo/contract/object/object-schema";
import { db } from "@repo/db/drizzle-client";

import { authenticateApiKey } from "../api-key/api-key-auth.ts";
import { createApiKey } from "../api-key/api-keys.ts";
import { listRecords } from "../record/record-reads.ts";
import { updateRecords } from "../record/record-writes.ts";
import { heldAs } from "../testing/approvals.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { getObject, setObjectKey } from "./objects.ts";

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
CREATE TABLE ${S}.pairs (id int NOT NULL, handle text NOT NULL);
INSERT INTO ${S}.pairs VALUES (1, 'p-1'), (2, 'p-2');
`;

after(async () => {
  await closeTestPools();
});

describe("designating a key", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let tickets: ObjectDetail;
  let ticketView: ObjectDetail;

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    tickets = await getObject(fixture.owner.workspace, "tickets");
    ticketView = await getObject(fixture.owner.workspace, "ticket_view");
  });

  after(async () => {
    await fixture.remove();
  });

  test("refuses a column with duplicate values", async () => {
    assert.equal(tickets.object.keyColumns, null);
    await assert.rejects(
      setObjectKey(fixture.owner.workspace, { object: tickets.object.id, keyColumns: ["code"] }),
      hasCode("BAD_REQUEST", /"code" has 2 duplicate values — choose columns that are unique/u),
    );
  });

  test("refuses a nullable column holding NULL", async () => {
    await assert.rejects(
      setObjectKey(fixture.owner.workspace, { object: tickets.object.id, keyColumns: ["nick"] }),
      hasCode("BAD_REQUEST", /"nick" has 1 empty value/u),
    );
    await assert.rejects(
      setObjectKey(fixture.owner.workspace, {
        object: tickets.object.id,
        keyColumns: ["code", "note"],
      }),
      hasCode("BAD_REQUEST", /"code" \+ "note" have 1 empty value/u),
    );
    const unchanged = await getObject(fixture.owner.workspace, "tickets");
    assert.equal(unchanged.object.keyColumns, null);
  });

  test("a key can't be changed, so an API key's call waits for approval", async () => {
    const { token } = await createApiKey(fixture.owner.workspace, {
      name: "Key script",
      scope: "admin",
    });

    const found = await authenticateApiKey(token);
    assert.ok(found.ok);

    const held = await heldAs(
      routerClientFor({ key: found.key, kind: "api_key" }).objects.setKey({
        object: "tickets",
        keyColumns: ["handle"],
        workspace: fixture.owner.slug,
      }),
    );

    assert.match(held.summary, /^Set an object's key/u);
    const waiting = await getObject(fixture.owner.workspace, "tickets");
    assert.equal(waiting.object.keyColumns, null);
  });

  test("accepts a unique NOT NULL column on a keyless table, and columns together on a view", async () => {
    const { object } = await setObjectKey(fixture.owner.workspace, {
      object: tickets.object.id,
      keyColumns: ["handle"],
    });

    assert.deepEqual(object.keyColumns, ["handle"]);

    const composite = await setObjectKey(fixture.owner.workspace, {
      object: ticketView.object.id,
      keyColumns: ["id", "handle"],
    });

    assert.deepEqual(composite.object.keyColumns, ["id", "handle"]);
    const page = await listRecords(fixture.owner.workspace, { object: "tickets" });
    assert.deepEqual(page.records.map((row) => row.id).toSorted(), ["h-1", "h-2", "h-3", "h-4"]);
  });

  test("a key is set once: re-sending it changes nothing, another is refused", async () => {
    const note = tickets.fields.find((row) => row.sourceColumn === "note");
    assert.ok(note);

    const activityOf = async () => {
      const entries = await db.query.activity.findMany({ where: { objectId: tickets.object.id } });

      return entries.map((entry) => entry.id);
    };

    await updateRecords(fixture.owner.workspace, {
      object: "tickets",
      records: [{ recordId: "h-2", values: { [note.id]: "Call back" } }],
    });
    const logged = await activityOf();
    assert.equal(logged.length, 1);

    const same = await setObjectKey(fixture.owner.workspace, {
      object: tickets.object.id,
      keyColumns: ["handle"],
    });

    assert.deepEqual(same.object.keyColumns, ["handle"]);
    await assert.rejects(
      setObjectKey(fixture.owner.workspace, { object: tickets.object.id, keyColumns: ["id"] }),
      hasCode("CONFLICT", `Tickets already has a key, "handle", and a key can't be changed.`),
    );
    await assert.rejects(
      setObjectKey(fixture.owner.workspace, { object: tickets.object.id, keyColumns: ["code"] }),
      hasCode("CONFLICT", /already has a key/u),
    );
    await assert.rejects(
      setObjectKey(fixture.owner.workspace, {
        object: ticketView.object.id,
        keyColumns: ["handle", "id"],
      }),
      hasCode("CONFLICT", /already has a key, "id" \+ "handle"/u),
    );
    assert.deepEqual(await activityOf(), logged, "the record's activity stays");
  });

  test("of two keys designated at once, one wins and the other is refused", async () => {
    const pairs = await getObject(fixture.owner.workspace, "pairs");
    assert.equal(pairs.object.keyColumns, null);

    const designate = async (keyColumns: string[]) =>
      await setObjectKey(fixture.owner.workspace, { object: pairs.object.id, keyColumns });

    const attempts = [designate(["id"]), designate(["handle"])];
    const settled = await Promise.allSettled(attempts);
    const won = settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    const [winner] = won;
    assert.equal(won.length, 1);
    assert.ok(winner?.object.keyColumns);
    const lost = attempts[settled.findIndex((result) => result.status === "rejected")];
    assert.ok(lost);
    await assert.rejects(lost, hasCode("CONFLICT", /already has a key/u));
    const keyed = await getObject(fixture.owner.workspace, "pairs");
    assert.deepEqual(keyed.object.keyColumns, winner.object.keyColumns);
    assert.deepEqual(
      keyed.fields.filter((row) => row.isPrimaryKey).map((row) => row.sourceColumn),
      winner.object.keyColumns,
    );
    await designate(winner.object.keyColumns);
  });
});
