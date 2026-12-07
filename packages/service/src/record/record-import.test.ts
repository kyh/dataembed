import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import { importRefusedData } from "@repo/contract/record/import-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, dataSources } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { callAgentTool } from "../agent-tools/call.ts";
import { findAgentTool } from "../agent-tools/registry.ts";
import { getObject } from "../object/objects.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { sessionClientFor } from "../testing/router-client.ts";
import { closeTestPools, testKeyPrincipal } from "../testing/workspace.fixture.ts";

const FIXTURE = (S: string) => `
  CREATE TABLE ${S}.squads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text);
  CREATE TABLE ${S}.people (
    id serial PRIMARY KEY,
    email text,
    name text NOT NULL CHECK (name <> 'Refused'),
    team text,
    squad_id uuid REFERENCES ${S}.squads (id)
  );
  INSERT INTO ${S}.squads (name) VALUES ('Red'), ('Blue'), ('Twin'), ('Twin');
`;

const SEED = [
  ["ann@example.com", "Ann", "a"],
  ["bob@example.com", "Bob", "b"],
  ["shared@example.com", "Shared 1", "c"],
  ["shared@example.com", "Shared 2", "c"],
] as const;

const peopleSchema = z.array(
  z.object({ email: z.string().nullable(), name: z.string(), team: z.string().nullable() }),
);

const presentedCounts = {
  inserted: z.number(),
  object: z.string(),
  skipped: z.number(),
  updated: z.number(),
};

const checkedPresented = z.strictObject({
  ...presentedCounts,
  dryRun: z.literal(true),
  failed: z.number(),
  failures: z.array(
    z.strictObject({ field: z.string().optional(), message: z.string(), row: z.number() }),
  ),
});

const writtenPresented = z.strictObject({
  ...presentedCounts,
  activityIds: z.array(z.string()),
  dryRun: z.literal(false),
});

describe("records.import", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let objectId: string;
  let teamId: string;
  let squadId: string;

  const owner = () => sessionClientFor(fixture.owner.userId);

  const importRows = async (rows: JsonObject[], options: JsonObject = {}) =>
    await owner().records.import({
      object: "people",
      rows,
      workspace: fixture.owner.slug,
      ...options,
    });

  const people = async () =>
    peopleSchema.parse(
      await fixture.customer.unsafe(
        `SELECT email, name, team FROM ${fixture.S}.people ORDER BY id`,
      ),
    );

  const accessOf = (accessMode: "read_only" | "read_write") =>
    db.update(dataSources).set({ accessMode }).where(eq(dataSources.id, fixture.dataSourceId));

  const entriesOf = (kind: "record_updated" | "records_imported") =>
    db
      .select({ id: activity.id, payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.objectId, objectId), eq(activity.kind, kind)));

  const importEntries = async () => {
    const entries = await entriesOf("records_imported");

    return entries.map((entry) => entry.payload);
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    const described = await getObject(fixture.owner.workspace, "people");
    objectId = described.object.id;
    teamId = described.fields.find((row) => row.sourceColumn === "team")?.id ?? "";
    squadId = described.fields.find((row) => row.sourceColumn === "squad_id")?.id ?? "";
  });

  beforeEach(async () => {
    await fixture.customer.unsafe(`TRUNCATE ${fixture.S}.people RESTART IDENTITY`);

    await runInOrder(SEED, async ([email, name, team]) => {
      await fixture.customer.unsafe(
        `INSERT INTO ${fixture.S}.people (email, name, team) VALUES ($1, $2, $3)`,
        [email, name, team],
      );
    });

    await db.delete(activity).where(eq(activity.objectId, objectId));
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a dry run counts what the batch would do and lists what fails, writing nothing", async () => {
    const stored = await people();

    const result = await importRows(
      [
        { email: "cy@example.com", name: "Cy" },
        { email: "ann@example.com", name: "Ann" },
        { email: "dee@example.com" },
        { email: "shared@example.com", name: "Shared" },
        { email: "cy@example.com", name: "Cy again" },
        {},
        { email: "ann@example.com", name: "Ann again" },
      ],
      { dryRun: true, match: ["email"], onConflict: "skip" },
    );

    assert.deepEqual(
      { inserted: result.inserted, skipped: result.skipped, updated: result.updated },
      { inserted: 1, skipped: 1, updated: 0 },
    );
    assert.ok(result.dryRun);
    assert.equal(result.failed, 5);
    assert.deepEqual(
      result.failures.map((failure) => failure.index),
      [2, 3, 4, 5, 6],
    );

    const [required, several, repeatedNew, empty, repeatedRecord] = result.failures.map(
      (failure) => failure.message,
    );

    assert.match(required ?? "", /Name is required/u);
    assert.match(several ?? "", /matches several people by Email/u);
    assert.match(repeatedNew ?? "", /earlier row has the same email.+can't create two people/u);
    assert.match(empty ?? "", /no values/u);
    assert.match(repeatedRecord ?? "", /same record as an earlier row/u);
    assert.ok(!("activityIds" in result), "a dry run has nothing to undo");
    assert.deepEqual(await people(), stored);
    assert.deepEqual(await importEntries(), []);
  });

  test("a batch that only skips rows logs nothing", async () => {
    const result = await importRows([{ email: "bob@example.com", name: "Robert" }], {
      match: ["email"],
      onConflict: "skip",
    });

    assert.ok(!result.dryRun);
    assert.equal(result.skipped, 1);
    assert.deepEqual(result.activityIds, []);
    assert.ok(!("failures" in result), "a written batch has no failures");
    assert.deepEqual(await importEntries(), []);
  });

  test("a read-only source refuses the batch before matching, even one that would only skip", async () => {
    await accessOf("read_only");

    try {
      await assert.rejects(
        importRows([{ email: "bob@example.com", name: "Robert" }], {
          dryRun: true,
          match: ["email"],
          onConflict: "skip",
        }),
        hasCode("FORBIDDEN", /read-only/u),
      );
    } finally {
      await accessOf("read_write");
    }
  });

  test("onConflict error fails the batch on a match, and nothing of it is written", async () => {
    const stored = await people();
    await assert.rejects(
      importRows(
        [
          { email: "cy@example.com", name: "Cy" },
          { email: "bob@example.com", name: "Robert" },
        ],
        { match: ["email"] },
      ),
      (error: Error) =>
        hasCode(
          "BAD_REQUEST",
          /^A person with this email exists already .*wrote nothing/u,
        )(error) &&
        error instanceof ORPCError &&
        importRefusedData.safeParse(error.data).data?.index === 1,
    );
    assert.deepEqual(await people(), stored);
  });

  test("a key the column can't hold fails its row, not the call", async () => {
    const squads = await getObject(fixture.owner.workspace, "squads");
    const idField = squads.fields.find((row) => row.sourceColumn === "id")?.id;
    const rows = [{ id: "not-a-uuid", name: "X" }];

    const squadCount = async () =>
      await fixture.customer.unsafe(`SELECT count(*)::int AS n FROM ${fixture.S}.squads`);

    const stored = await squadCount();

    const checked = await owner().records.import({
      dryRun: true,
      object: "squads",
      rows,
      workspace: fixture.owner.slug,
    });

    assert.ok(checked.dryRun);
    assert.equal(checked.failed, 1);
    assert.deepEqual(
      checked.failures.map(({ fieldId, index }) => ({ fieldId, index })),
      [{ fieldId: idField, index: 0 }],
    );
    assert.match(checked.failures[0]?.message ?? "", /expects a UUID/u);

    await assert.rejects(
      owner().records.import({ object: "squads", rows, workspace: fixture.owner.slug }),
      (error: Error) =>
        hasCode("BAD_REQUEST", /expects a UUID.+wrote nothing/u)(error) &&
        error instanceof ORPCError &&
        importRefusedData.safeParse(error.data).data?.index === 0,
    );
    assert.deepEqual(await squadCount(), stored);
  });

  test("onConflict skip leaves a matching record as it is", async () => {
    const result = await importRows(
      [
        { email: "bob@example.com", name: "Robert" },
        { email: "cy@example.com", name: "Cy" },
      ],
      { match: ["email"], onConflict: "skip" },
    );

    assert.deepEqual(
      { inserted: result.inserted, skipped: result.skipped, updated: result.updated },
      { inserted: 1, skipped: 1, updated: 0 },
    );
    const rows = await people();
    assert.equal(rows.find((row) => row.email === "bob@example.com")?.name, "Bob");
    assert.ok(rows.some((row) => row.name === "Cy"));
  });

  test("onConflict update writes the values given, logged as an edit and the batch's counts", async () => {
    const result = await importRows(
      [
        { email: "ann@example.com", team: "z" },
        { email: "cy@example.com", name: "Cy", team: "z" },
      ],
      { match: ["email"], onConflict: "update" },
    );

    assert.ok(!result.dryRun);
    assert.deepEqual(
      { inserted: result.inserted, skipped: result.skipped, updated: result.updated },
      { inserted: 1, skipped: 0, updated: 1 },
    );
    const rows = await people();
    assert.deepEqual(
      rows.find((row) => row.email === "ann@example.com"),
      { email: "ann@example.com", name: "Ann", team: "z" },
      "the values left out are kept",
    );
    assert.deepEqual(await importEntries(), [{ inserted: 1, skipped: 0, updated: 1 }]);
    const edits = await entriesOf("record_updated");
    assert.deepEqual(
      edits.map((entry) => entry.id),
      result.activityIds,
      "the edit is what the import returns",
    );
    assert.deepEqual(
      edits.map((entry) => entry.payload),
      [{ changes: [{ after: "z", fieldId: teamId, before: "a" }] }],
      "only the field that changed, from what it held",
    );
  });

  test("rows match by the key unless told otherwise; undo puts back what they updated", async () => {
    const result = await importRows(
      [
        { id: 2, name: "Bobby" },
        { id: 99, name: "Ninety-nine" },
      ],
      { onConflict: "update" },
    );

    assert.ok(!result.dryRun);
    assert.deepEqual(
      { inserted: result.inserted, updated: result.updated },
      { inserted: 1, updated: 1 },
    );

    const [row] = await fixture.customer.unsafe(
      `SELECT (SELECT name FROM ${fixture.S}.people WHERE id = 2) AS two,
              (SELECT name FROM ${fixture.S}.people WHERE id = 99) AS ninety_nine`,
    );

    assert.deepEqual(z.object({ ninety_nine: z.string(), two: z.string() }).parse(row), {
      ninety_nine: "Ninety-nine",
      two: "Bobby",
    });
    await owner().activity.undo({ activityIds: result.activityIds, workspace: fixture.owner.slug });
    const rows = await people();
    assert.equal(rows[1]?.name, "Bob", "the updated record has its name back");
    assert.ok(
      rows.some((stored) => stored.name === "Ninety-nine"),
      "the record it added stays",
    );
    const [batch] = await entriesOf("records_imported");
    assert.ok(batch);
    await assert.rejects(
      owner().activity.undo({ activityIds: [batch.id], workspace: fixture.owner.slug }),
      hasCode("BAD_REQUEST", /import isn't undone/u),
    );
  });

  test("a row the database refuses rolls the whole batch back", async () => {
    const stored = await people();
    await assert.rejects(
      importRows(
        [
          { email: "ann@example.com", name: "Annie" },
          { email: "cy@example.com", name: "Refused" },
        ],
        { match: ["email"], onConflict: "update" },
      ),
      (error: Error) => "code" in error && error.code !== "INTERNAL_SERVER_ERROR",
    );
    assert.deepEqual(await people(), stored);
    assert.deepEqual(await importEntries(), []);
  });

  test("a reference given by its record's name imports as that record's id", async () => {
    const squads = z
      .array(z.object({ id: z.string(), name: z.string() }))
      .parse(await fixture.customer.unsafe(`SELECT id::text, name FROM ${fixture.S}.squads`));

    const red = squads.find((squad) => squad.name === "Red")?.id ?? "";
    const blue = squads.find((squad) => squad.name === "Blue")?.id ?? "";

    const checked = await importRows(
      [
        { name: "Cy", squad_id: "Red" },
        { name: "Dee", squad_id: blue },
        { name: "Eve", squad_id: "Green" },
        { name: "Fay", squad_id: "Twin" },
      ],
      { dryRun: true },
    );

    assert.ok(checked.dryRun);
    assert.equal(checked.inserted, 2);
    assert.deepEqual(
      checked.failures.map(({ fieldId, index, message }) => ({ fieldId, index, message })),
      [
        { fieldId: squadId, index: 2, message: "No squad has the name “Green”." },
        {
          fieldId: squadId,
          index: 3,
          message: "Several squads have the name “Twin”: give the one you mean by its id.",
        },
      ],
    );

    await importRows([
      { name: "Cy", squad_id: "Red" },
      { name: "Dee", squad_id: blue },
    ]);

    const stored = z
      .array(z.object({ name: z.string(), squad: z.string() }))
      .parse(
        await fixture.customer.unsafe(
          `SELECT name, squad_id::text AS squad FROM ${fixture.S}.people WHERE squad_id IS NOT NULL ORDER BY id`,
        ),
      );

    assert.deepEqual(stored, [
      { name: "Cy", squad: red },
      { name: "Dee", squad: blue },
    ]);
  });

  test("an agent's import names each failing row from 1, its field by slug", async () => {
    const tool = findAgentTool("records_import");
    assert.ok(tool);

    const importAsAgent = async (dryRun: boolean, rows: JsonObject[]) =>
      await callAgentTool(
        testKeyPrincipal(fixture.owner, "write"),
        tool,
        {
          dryRun,
          match: ["email"],
          object: "people",
          rows,
        },
        "https://crm.example.com",
      );

    const rows: JsonObject[] = [
      { email: "cy@example.com", name: "Cy" },
      { email: "dee@example.com" },
    ];

    const checked = await importAsAgent(true, rows);
    assert.ok(checked.kind === "ran", checked.text);
    const presented = checkedPresented.parse(JSON.parse(checked.text));
    assert.equal(presented.inserted, 1);
    assert.deepEqual(presented.failures, [{ field: "name", message: "Name is required.", row: 2 }]);
    assert.equal(presented.object, "people");
    const refused = await importAsAgent(false, rows);
    assert.equal(refused.kind, "failed");
    assert.match(refused.text, /^Row 2: Name is required\. The batch wrote nothing/u);
    const written = await importAsAgent(false, rows.slice(0, 1));
    assert.ok(written.kind === "ran", written.text);
    assert.equal(writtenPresented.parse(JSON.parse(written.text)).inserted, 1);
  });
});
