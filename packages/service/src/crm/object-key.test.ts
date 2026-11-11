// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { db } from "@repo/db/drizzle-client";

import { authenticateApiKey } from "../api-keys/api-key-auth";
import { createApiKey } from "../api-keys/api-keys";
import { heldAs } from "../testing/approvals";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { routerClientFor } from "../testing/router-client";
import { closeTestPools } from "../testing/workspace-fixture";
import { getObject, setObjectKey } from "./objects";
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
CREATE TABLE ${S}.pairs (id int NOT NULL, handle text NOT NULL);
INSERT INTO ${S}.pairs VALUES (1, 'p-1'), (2, 'p-2');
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
      setObjectKey(fixture.owner.workspace, { object: tickets.object.id, primaryKey: ["code"] }),
      hasCode("BAD_REQUEST", /"code" has 2 duplicate values — choose columns that are unique/u),
    );
  });

  test("refuses a nullable column holding NULL", async () => {
    await assert.rejects(
      setObjectKey(fixture.owner.workspace, { object: tickets.object.id, primaryKey: ["nick"] }),
      hasCode("BAD_REQUEST", /"nick" has 1 empty value/u),
    );
    await assert.rejects(
      setObjectKey(fixture.owner.workspace, {
        object: tickets.object.id,
        primaryKey: ["code", "note"],
      }),
      hasCode("BAD_REQUEST", /"code" \+ "note" have 1 empty value/u),
    );
    const unchanged = await getObject(fixture.owner.workspace, "tickets");
    assert.equal(unchanged.object.primaryKey, null);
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
        primaryKey: ["handle"],
        workspace: fixture.owner.slug,
      }),
    );
    assert.match(held.summary, /^Set an object's key/u);
    const waiting = await getObject(fixture.owner.workspace, "tickets");
    assert.equal(waiting.object.primaryKey, null);
  });

  test("accepts a unique NOT NULL column on a keyless table, and columns together on a view", async () => {
    const { object } = await setObjectKey(fixture.owner.workspace, {
      object: tickets.object.id,
      primaryKey: ["handle"],
    });
    assert.deepEqual(object.primaryKey, ["handle"]);
    const composite = await setObjectKey(fixture.owner.workspace, {
      object: ticketView.object.id,
      primaryKey: ["id", "handle"],
    });
    assert.deepEqual(composite.object.primaryKey, ["id", "handle"]);
    const page = await listRecords(fixture.owner.workspace, { object: "tickets" });
    assert.deepEqual(page.rows.map((row) => row.id).toSorted(), ["h-1", "h-2", "h-3", "h-4"]);
  });

  test("a key is set once: re-sending it changes nothing, another is refused", async () => {
    const note = tickets.attributes.find((row) => row.columnName === "note");
    assert.ok(note);
    const activityOf = async () => {
      const entries = await db.query.activity.findMany({ where: { objectId: tickets.object.id } });
      return entries.map((entry) => entry.id);
    };
    await updateRecord(fixture.owner.workspace, {
      object: "tickets",
      recordId: "h-2",
      values: { [note.id]: "Call back" },
    });
    const logged = await activityOf();
    assert.equal(logged.length, 1);
    const same = await setObjectKey(fixture.owner.workspace, {
      object: tickets.object.id,
      primaryKey: ["handle"],
    });
    assert.deepEqual(same.object.primaryKey, ["handle"]);
    await assert.rejects(
      setObjectKey(fixture.owner.workspace, { object: tickets.object.id, primaryKey: ["id"] }),
      hasCode("CONFLICT", `Tickets already has a key, "handle", and a key can't be changed.`),
    );
    // Its values repeat, so a scan would refuse duplicates: the key's answer comes first.
    await assert.rejects(
      setObjectKey(fixture.owner.workspace, { object: tickets.object.id, primaryKey: ["code"] }),
      hasCode("CONFLICT", /already has a key/u),
    );
    await assert.rejects(
      setObjectKey(fixture.owner.workspace, {
        object: ticketView.object.id,
        primaryKey: ["handle", "id"],
      }),
      hasCode("CONFLICT", /already has a key, "id" \+ "handle"/u),
    );
    assert.deepEqual(await activityOf(), logged, "the record's activity stays");
  });

  test("of two keys designated at once, one wins and the other is refused", async () => {
    const pairs = await getObject(fixture.owner.workspace, "pairs");
    assert.equal(pairs.object.primaryKey, null);
    const designate = (primaryKey: string[]) =>
      setObjectKey(fixture.owner.workspace, { object: pairs.object.id, primaryKey });
    const attempts = [designate(["id"]), designate(["handle"])];
    const settled = await Promise.allSettled(attempts);
    const won = settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    const [winner] = won;
    assert.equal(won.length, 1);
    assert.ok(winner?.object.primaryKey);
    const lost = attempts[settled.findIndex((result) => result.status === "rejected")];
    assert.ok(lost);
    await assert.rejects(lost, hasCode("CONFLICT", /already has a key/u));
    const keyed = await getObject(fixture.owner.workspace, "pairs");
    assert.deepEqual(keyed.object.primaryKey, winner.object.primaryKey);
    assert.deepEqual(
      keyed.attributes.filter((row) => row.isPrimaryKey).map((row) => row.columnName),
      winner.object.primaryKey,
    );
    await designate(winner.object.primaryKey);
  });
});
