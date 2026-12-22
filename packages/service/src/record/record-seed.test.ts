import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ObjectDetail } from "@repo/contract/object/object-schema";
import { inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { listActivity, undoActivity } from "../activity/activity.ts";
import { getObject } from "../object/objects.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { fieldOf } from "../testing/records.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { seedRecords } from "./record-seed.ts";
import { updateRecords } from "./record-writes.ts";

const seededPeopleSchema = z.array(
  z.object({
    amount: z.number().nullable(),
    company_id: z.number(),
    email: z.string(),
    id: z.number(),
    stage: z.string(),
    stage_note: z.string().nullable(),
  }),
);

const FIXTURE = (S: string) => `
CREATE TYPE ${S}.stage AS ENUM ('lead', 'won', 'lost');
CREATE TABLE ${S}.companies (id serial PRIMARY KEY, name text NOT NULL);
INSERT INTO ${S}.companies (name) VALUES ('Acme'), ('Globex');
CREATE TABLE ${S}.people (
  id int PRIMARY KEY,
  name text NOT NULL,
  email varchar(80) UNIQUE NOT NULL,
  company_id int NOT NULL REFERENCES ${S}.companies (id),
  stage ${S}.stage NOT NULL,
  amount numeric(6, 2),
  score numeric(4, 1) CHECK (score <> -1),
  stage_note text CHECK (stage_note IN ('a', 'b')),
  active boolean,
  born date,
  profile jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO ${S}.people (id, name, email, company_id, stage) VALUES (7, 'Existing', 'x@example.com', 1, 'lead');
CREATE TABLE ${S}.offices (id serial PRIMARY KEY, city text);
CREATE TABLE ${S}.desks (id serial PRIMARY KEY, office_id int NOT NULL REFERENCES ${S}.offices (id));
CREATE TABLE ${S}.loose (label text);
`;

describe("seeding test records on a connected Postgres", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let people: ObjectDetail;

  const workspace = () => fixture.owner.workspace;

  const peopleRows = async () =>
    seededPeopleSchema.parse(
      await fixture.customer.unsafe(
        `SELECT id, email, company_id, stage::text AS stage, amount::float8 AS amount, stage_note FROM ${fixture.S}.people ORDER BY id`,
      ),
    );

  const peopleCount = async () => {
    const rows = await peopleRows();

    return rows.length;
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    people = await getObject(workspace(), "people");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a run writes its count in batches, every value fitting its column, logged as one entry", async () => {
    const seeded = await seedRecords(workspace(), { count: 1200, object: "people" });
    assert.equal(seeded.created, 1200);
    assert.equal(seeded.stoppedBy, null);
    assert.equal(seeded.activityIds.length, 1);

    const rows = await peopleRows();
    assert.equal(rows.length, 1201);
    const added = rows.filter((row) => row.id !== 7);
    assert.deepEqual(
      added.map((row) => row.id),
      Array.from({ length: 1200 }, (_, index) => 8 + index),
      "a key without a default counts on from the largest there",
    );
    assert.ok(
      added.every((row) => [1, 2].includes(row.company_id)),
      "references existing records",
    );
    assert.ok(
      added.every((row) => ["lead", "won", "lost"].includes(row.stage)),
      "an enum's options",
    );
    assert.ok(
      added.every((row) => row.amount === null || row.amount <= 9999.99),
      "numeric(6,2)",
    );
    assert.ok(
      added.every((row) => row.stage_note === null),
      "a nullable column a CHECK names is left empty, not guessed at",
    );
    assert.equal(new Set(added.map((row) => row.email)).size, 1200, "unique text stays unique");

    const [entry] = await db
      .select()
      .from(activity)
      .where(inArray(activity.id, seeded.activityIds));

    assert.equal(entry?.kind, "records_seeded");
    assert.equal(entry?.objectId, people.object.id);

    const listed = await listActivity(workspace(), {
      kinds: ["records_seeded"],
      limit: 5,
      object: "people",
    });

    assert.deepEqual(
      listed.entries.map((shown) => [shown.kind, shown.undo.state]),
      [["records_seeded", "undoable"]],
    );
  });

  test("one undo deletes the whole run, and only once", async () => {
    const seeded = await seedRecords(workspace(), { count: 30, object: "people" });
    const kept = await peopleCount();

    const undone = await undoActivity(workspace(), { activityIds: seeded.activityIds });
    assert.equal(undone.activityIds.length, 1);
    assert.equal(await peopleCount(), kept - 30);

    await assert.rejects(
      undoActivity(workspace(), { activityIds: seeded.activityIds }),
      hasCode("CONFLICT", /undid it already/u),
    );
  });

  test("an edit to a seeded record since keeps the whole run", async () => {
    const seeded = await seedRecords(workspace(), { count: 5, object: "people" });

    const [entry] = await db
      .select()
      .from(activity)

      .where(inArray(activity.id, seeded.activityIds));

    assert.ok(entry && "recordIds" in entry.payload);

    const [edited] = entry.payload.recordIds;
    assert.ok(edited !== undefined && edited !== "");

    await updateRecords(workspace(), {
      object: "people",
      records: [{ recordId: edited, values: { [fieldOf(people, "name").id]: "Someone's work" } }],
    });

    const kept = await peopleCount();
    await assert.rejects(
      undoActivity(workspace(), { activityIds: seeded.activityIds }),
      hasCode("CONFLICT", /changed since/u),
    );
    assert.equal(await peopleCount(), kept);
  });

  test("a required reference with nothing to point at, and a keyless table, are refused", async () => {
    await assert.rejects(
      seedRecords(workspace(), { count: 3, object: "desks" }),
      hasCode("BAD_REQUEST", /seed those first/u),
    );

    await assert.rejects(
      seedRecords(workspace(), { count: 3, object: "loose" }),
      hasCode("BAD_REQUEST"),
    );

    const offices = await seedRecords(workspace(), { count: 3, object: "offices" });
    assert.equal(offices.created, 3);
    const desks = await seedRecords(workspace(), { count: 4, object: "desks" });
    assert.equal(desks.created, 4);
  });
});
