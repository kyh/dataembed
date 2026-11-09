// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import type { newColumnSchema, schemaChangeInput } from "@repo/contract/schema/schema-op-schema";
import { ORPCError } from "@orpc/server";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSource } from "@repo/db/drizzle-schema";
import { member } from "@repo/db/drizzle-schema-auth";
import type { z } from "zod";

import { agentPrincipal } from "../testing/agent-sessions";
import { approvedRun } from "../testing/approvals";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";

/**
 * Schema changes through the router: a preview says what would run and why it would be refused,
 * an apply runs it in the data source and syncs it, so each new column is a field of the type and
 * name asked for and a new table an object with its default view. Refused without the source's
 * schema_write access, and for members, whose role stops at write.
 */
const FIXTURE = (S: string) => `
  CREATE TABLE ${S}.companies (id int4 PRIMARY KEY, name text);
  CREATE TABLE ${S}.deals (id int4 PRIMARY KEY, name text);
  INSERT INTO ${S}.companies VALUES (1, 'Acme');
  INSERT INTO ${S}.deals VALUES (1, 'First');
`;

type Change = z.input<typeof schemaChangeInput>;
type Column = z.input<typeof newColumnSchema>;

const clientOf = (userId: string) =>
  routerClientFor({ kind: "session", session: fakeSession({ name: "Someone", userId }) });

const refusedWith = async (call: Promise<unknown>, code: string) => {
  await assert.rejects(call, (error: Error) => {
    assert.ok(error instanceof ORPCError, String(error));
    assert.equal(error.code, code, error.message);
    return true;
  });
};

/** Columns added to the deals table. */
const toDeals = (...columns: Column[]): Change => ({
  columns,
  target: { kind: "object", object: "deals" },
});

describe("schema changes", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let colleague: TestWorkspace;

  const owner = () => clientOf(fixture.owner.userId);
  const workspace = () => fixture.owner.slug;
  const apply = (change: Change) => owner().schema.change({ ...change, workspace: workspace() });

  /** The one field `change` adds. */
  const added = async (change: Change) => {
    const { attributes, object } = await apply(change);
    const [field, ...more] = attributes;
    assert.ok(field && more.length === 0);
    return { field, object };
  };

  const setAccess = (accessMode: AccessMode) =>
    db.update(dataSource).set({ accessMode }).where(eq(dataSource.id, fixture.dataSourceId));

  const columnsOf = async (table: string) => {
    const rows = await fixture.customer.unsafe(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position",
      [fixture.schema, table],
    );
    return rows.map((row) => String(row.column_name));
  };

  const hasColumn = async (table: string, name: string) => {
    const columns = await columnsOf(table);
    return columns.includes(name);
  };

  const fieldOf = async (object: string, slug: string) => {
    const { attributes } = await owner().objects.get({ object, workspace: workspace() });
    const found = attributes.find((one) => one.slug === slug);
    assert.ok(found, `${object}.${slug}`);
    return found;
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    colleague = await createTestWorkspace("Colleague");
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: fixture.owner.organizationId,
      role: "member",
      userId: colleague.userId,
    });
    await setAccess("schema_write");
  });

  after(async () => {
    await colleague.remove();
    await fixture.remove();
    await closeTestPools();
  });

  test("a preview shows the statements, and runs nothing", async () => {
    const preview = await owner().schema.preview({
      ...toDeals({ name: "amount", type: "currency" }, { name: "won", type: "checkbox" }),
      workspace: workspace(),
    });
    assert.deepEqual(preview, {
      refusal: null,
      statements: [
        `ALTER TABLE ${fixture.S}."deals"\n  ADD COLUMN "amount" numeric,\n  ADD COLUMN "won" boolean`,
      ],
    });
    assert.equal(await hasColumn("deals", "amount"), false);
  });

  test("a select column is its CHECK list, and its field keeps the options' names", async () => {
    const { field, object } = await added(
      toDeals({
        config: {
          options: [
            { color: "blue", label: "New", value: "new" },
            { color: "green", label: "Won", value: "won" },
          ],
        },
        label: "Deal stage",
        name: "stage",
        type: "select",
      }),
    );
    assert.equal(object.slug, "deals");
    assert.equal(field.type, "select");
    assert.equal(field.label, "Deal stage");
    assert.deepEqual(
      field.config.options?.map((option) => [option.value, option.label, option.color]),
      [
        ["new", "New", "blue"],
        ["won", "Won", "green"],
      ],
    );
    await assert.rejects(fixture.customer.unsafe(`UPDATE ${fixture.S}.deals SET stage = 'lost'`));
    // The next sync keeps it all.
    await fixture.sync();
    const stage = await fieldOf("deals", "stage");
    assert.equal(stage.label, "Deal stage");
    assert.deepEqual(
      stage.config.options?.map((option) => option.label),
      ["New", "Won"],
    );
  });

  test("columns take the field types asked for, through the next sync too", async () => {
    const { attributes } = await apply(
      toDeals(
        { name: "contact_email", type: "email" },
        { config: { max: 3 }, name: "score", type: "rating" },
      ),
    );
    assert.deepEqual(
      attributes.map((one) => [one.columnName, one.type, one.label]),
      [
        ["contact_email", "email", "Contact email"],
        ["score", "rating", "Score"],
      ],
    );
    await fixture.sync();
    const email = await fieldOf("deals", "contact_email");
    const score = await fieldOf("deals", "score");
    assert.equal(email.type, "email");
    assert.deepEqual([score.type, score.config.max], ["rating", 3]);
  });

  test("the sync after a change records how it went on the source: a failure shown before is cleared", async () => {
    await db
      .update(dataSource)
      .set({ lastError: "Its tables couldn't be read.", status: "error" })
      .where(eq(dataSource.id, fixture.dataSourceId));
    await added(toDeals({ name: "next_step", type: "text" }));
    const [source] = await db
      .select({ lastError: dataSource.lastError, status: dataSource.status })
      .from(dataSource)
      .where(eq(dataSource.id, fixture.dataSourceId));
    assert.deepEqual(source, { lastError: null, status: "ok" });
  });

  test("a reference is a foreign key to the target's key, linked as a reference", async () => {
    const { field } = await added(
      toDeals({
        config: { reference: { targetObject: "companies" } },
        label: "Company",
        name: "company_id",
        type: "record_reference",
      }),
    );
    const { object: companies } = await owner().objects.get({
      object: "companies",
      workspace: workspace(),
    });
    assert.equal(field.type, "record_reference");
    assert.deepEqual(field.config.reference, {
      columns: ["company_id"],
      targetColumns: ["id"],
      targetObjectId: companies.id,
    });
    assert.equal(field.label, "Company");
  });

  test("a new table is an object with its default view, and the change is logged", async () => {
    const { attributes: made, object } = await apply({
      columns: [
        { label: "Title", name: "title", type: "text" },
        {
          config: { options: [{ color: "red", label: "High", value: "high" }] },
          name: "priority",
          type: "select",
        },
      ],
      target: {
        dataSource: fixture.dataSourceId,
        kind: "newTable",
        label: "Support tickets",
        schema: fixture.schema,
        table: "tickets",
      },
    });
    assert.deepEqual(
      made.map((one) => one.columnName),
      ["title", "priority"],
    );
    assert.equal(object.labelPlural, "Support tickets");
    assert.deepEqual(await columnsOf("tickets"), ["id", "created_at", "title", "priority"]);
    const { attributes, views } = await owner().objects.get({
      object: object.id,
      workspace: workspace(),
    });
    assert.deepEqual(
      attributes.map((one) => [one.columnName, one.type, one.label]),
      [
        ["id", "text", "Id"],
        ["created_at", "timestamp", "Created at"],
        ["title", "text", "Title"],
        ["priority", "select", "Priority"],
      ],
    );
    assert.deepEqual(
      views.map((one) => one.name),
      ["All support tickets"],
    );
    const logged = await db.query.activity.findMany({
      where: { kind: "schema_changed", organizationId: fixture.owner.organizationId },
    });
    const created = logged.find((entry) => entry.objectId === object.id);
    assert.ok(created);
    assert.match(JSON.stringify(created.payload), /CREATE TABLE/u);
  });

  test("an agent's change waits for approval, and is logged as its session's once it runs", async () => {
    const copilot = await agentPrincipal(
      fixture.owner.organizationId,
      fixture.owner.userId,
      "owner",
    );
    const ran = await approvedRun(
      owner(),
      workspace(),
      routerClientFor(copilot).schema.change({
        ...toDeals({ name: "by_copilot", type: "text" }),
        workspace: workspace(),
      }),
    );
    assert.equal(ran.error, null);
    const logged = await db.query.activity.findMany({
      where: { agentSessionId: copilot.agentSessionId, kind: "schema_changed" },
    });
    assert.equal(logged.length, 1);
    assert.match(JSON.stringify(logged[0]?.payload), /by_copilot/u);
  });

  test("a column the database has already is a conflict", async () => {
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.deals ADD COLUMN unsynced text`);
    await refusedWith(apply(toDeals({ name: "unsynced", type: "text" })), "CONFLICT");
  });

  test("invalid changes are refused before anything runs", async () => {
    await refusedWith(apply(toDeals({ name: "stage_two", type: "select" })), "BAD_REQUEST");
    await refusedWith(
      apply(toDeals({ name: "owner_id", type: "record_reference" })),
      "BAD_REQUEST",
    );
    await refusedWith(apply(toDeals({ name: "raw", type: "json" })), "BAD_REQUEST");
    await refusedWith(apply(toDeals()), "BAD_REQUEST");
    await refusedWith(apply(toDeals({ name: "name", type: "text" })), "CONFLICT");
    await refusedWith(
      apply(toDeals({ label: "Deal stage", name: "stage_label", type: "text" })),
      "CONFLICT",
    );
    await refusedWith(
      apply(toDeals({ name: "twice", type: "text" }, { name: "twice", type: "number" })),
      "CONFLICT",
    );
    const columns = await columnsOf("deals");
    assert.equal(columns.includes("stage_two") || columns.includes("twice"), false);
  });

  test("without schema_write the preview says why, and an apply is refused", async () => {
    await setAccess("read_write");
    try {
      const change = toDeals({ name: "refused", type: "text" });
      const preview = await owner().schema.preview({ ...change, workspace: workspace() });
      assert.match(preview.refusal ?? "", /doesn't allow schema changes/u);
      await refusedWith(apply(change), "FORBIDDEN");
      assert.equal(await hasColumn("deals", "refused"), false);
    } finally {
      await setAccess("schema_write");
    }
  });

  test("a member may preview but not apply: it takes the admin scope", async () => {
    const change = { ...toDeals({ name: "by_member", type: "text" }), workspace: workspace() };
    const client = clientOf(colleague.userId);
    const preview = await client.schema.preview(change);
    assert.equal(preview.refusal, null);
    await refusedWith(client.schema.change(change), "FORBIDDEN");
    assert.equal(await hasColumn("deals", "by_member"), false);
  });
});
