import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import { refusalReasonOf } from "@repo/contract/error-data";
import type { newColumnSchema, schemaChangeInput } from "@repo/contract/schema/schema-op-schema";
import { ORPCError } from "@orpc/server";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSource } from "@repo/db/drizzle-schema";
import { member } from "@repo/db/drizzle-schema-auth";
import type { z } from "zod";

import { recordHealth, startSync } from "../data-source/source-health";
import { agentPrincipal } from "../testing/agent-sessions";
import { approvedRun } from "../testing/approvals";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { customerDatabaseUrl } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode, tableChanged } from "../testing/errors";
import type { PgProxy } from "../testing/pg-proxy";
import { startPgProxy, targetOf } from "../testing/pg-proxy";
import { routerClientFor, sessionClientFor } from "../testing/router-client";
import { until } from "../testing/timing";
import type { TestWorkspace } from "../testing/workspace.fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture";

const FIXTURE = (S: string) => `
  CREATE TABLE ${S}.companies (id int4 PRIMARY KEY, name text);
  CREATE TABLE ${S}.deals (id int4 PRIMARY KEY, name text);
  INSERT INTO ${S}.companies VALUES (1, 'Acme');
  INSERT INTO ${S}.deals VALUES (1, 'First');
`;

type Change = z.input<typeof schemaChangeInput>;

type Column = z.input<typeof newColumnSchema>;

const refusedWith = async (call: Promise<unknown>, code: string) => {
  await assert.rejects(call, (error: Error) => {
    assert.ok(error instanceof ORPCError, String(error));
    assert.equal(error.code, code, error.message);

    return true;
  });
};

const toDeals = (...columns: Column[]) =>
  ({
    columns,
    target: { kind: "object", object: "deals" },
  }) satisfies Change;

const ranButNotSetUp = (error: Error) => {
  assert.ok(error instanceof ORPCError, String(error));
  assert.equal(error.code, "PRECONDITION_FAILED", error.message);
  assert.equal(refusalReasonOf(error), "schema-ran", JSON.stringify(error.data));
  assert.match(error.message, /Don't make this change again\./u);

  return true;
};

const schemaChangesOn = async (organizationId: string, column: string) => {
  const logged = await db.query.activity.findMany({
    where: { kind: "schema_changed", organizationId },
  });

  return logged.filter((entry) => JSON.stringify(entry.payload).includes(column));
};

describe("schema changes", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let colleague: TestWorkspace;

  const owner = () => sessionClientFor(fixture.owner.userId);
  const workspace = () => fixture.owner.slug;
  const apply = (change: Change) => owner().schema.change({ ...change, workspace: workspace() });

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

  const objectOf = async (table: string) => {
    const { objects } = await owner().objects.list({ workspace: workspace() });
    const found = objects.find((object) => object.sourceTable === table);
    assert.ok(found, table);

    return found;
  };

  const noteTo = (object: string) => ({
    columns: [{ name: "note", type: "text" as const }],
    target: { kind: "object" as const, object },
    workspace: workspace(),
  });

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

  test("two changes made at once are both set up: neither's sync is refused for the other's", async () => {
    const [website, stars] = await Promise.all([
      added(toDeals({ name: "website", type: "url" })),
      added(toDeals({ config: { max: 4 }, name: "stars", type: "rating" })),
    ]);

    assert.deepEqual(
      [website.field.type, stars.field.type, stars.field.config.max],
      ["url", "rating", 4],
    );
    const site = await fieldOf("deals", "website");
    const rating = await fieldOf("deals", "stars");
    assert.deepEqual([site.type, rating.type], ["url", "rating"]);
  });

  test("the sync after a change records how it went on the source: a failure shown before is cleared", async () => {
    const row = await db.query.dataSource.findFirst({ where: { id: fixture.dataSourceId } });
    assert.ok(row);
    const attempt = await startSync(row, "asked");
    assert.ok(attempt);
    await recordHealth(row, {
      cause: new Error("x"),
      kind: "syncFailed",
      startedAt: attempt.startedAt,
    });

    const stateNow = async () => {
      const got = await owner().dataSources.get({
        dataSource: fixture.dataSourceId,
        workspace: workspace(),
      });

      return got.dataSource.health.state;
    };

    assert.equal(await stateNow(), "sync_failed");
    await added(toDeals({ name: "next_step", type: "text" }));
    assert.equal(await stateNow(), "ok");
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
        ["title", "text", "Title"],
        ["id", "text", "Id"],
        ["created_at", "timestamp", "Created at"],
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

  test("a column gone under its field is added again as that field", async () => {
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.deals ADD COLUMN nickname text`);
    await fixture.sync();
    const synced = await fieldOf("deals", "nickname");
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.deals DROP COLUMN nickname`);
    await fixture.sync();
    const gone = await fieldOf("deals", "nickname");
    assert.equal(gone.drift, "missing");

    const { field } = await added(toDeals({ name: "nickname", type: "text" }));

    assert.equal(field.id, synced.id);
    assert.equal(field.drift, "ok");
    assert.equal(await hasColumn("deals", "nickname"), true);
  });

  test("a table gone under its object is created again as that object", async () => {
    await fixture.customer.unsafe(`CREATE TABLE ${fixture.S}.archive (id int4 PRIMARY KEY)`);
    await fixture.sync();
    const synced = await objectOf("archive");
    await fixture.customer.unsafe(`DROP TABLE ${fixture.S}.archive`);
    await fixture.sync();
    const gone = await objectOf("archive");
    assert.equal(gone.missing, true);

    const { object } = await apply({
      columns: [{ name: "reason", type: "text" }],
      target: {
        dataSource: fixture.dataSourceId,
        kind: "newTable",
        label: synced.labelPlural,
        schema: fixture.schema,
        table: "archive",
      },
    });

    assert.equal(object.id, synced.id);
    assert.equal(object.missing, false);
    assert.deepEqual(await columnsOf("archive"), ["id", "created_at", "reason"]);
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

    assert.deepEqual(ran.run, { outcome: null, state: "succeeded" });

    const logged = await db.query.activity.findMany({
      where: { agentSessionId: copilot.agentSessionId, kind: "schema_changed" },
    });

    assert.equal(logged.length, 1);
    assert.match(JSON.stringify(logged[0]?.payload), /by_copilot/u);
  });

  test("a column the database has already is a conflict", async () => {
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.deals ADD COLUMN unsynced text`);
    await assert.rejects(apply(toDeals({ name: "unsynced", type: "text" })), (error: Error) => {
      assert.ok(error instanceof ORPCError, String(error));
      assert.equal(error.code, "CONFLICT", error.message);
      assert.match(error.message, /nothing ran/u);

      return true;
    });
  });

  test("fields that can't be set up once the SQL ran: schema-ran, all or none, logged on the object", async () => {
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.deals ADD COLUMN deal_notes text`);
    await assert.rejects(
      apply(toDeals({ label: "Deal notes", name: "remarks", type: "email" })),
      ranButNotSetUp,
    );
    assert.equal(await hasColumn("deals", "remarks"), true);
    const remarks = await fieldOf("deals", "remarks");
    assert.deepEqual([remarks.label, remarks.type], ["Remarks", "text"]);
    const dealNotes = await fieldOf("deals", "deal_notes");
    assert.equal(dealNotes.label, "Deal notes");

    const { object: deals } = await owner().objects.get({
      object: "deals",
      workspace: workspace(),
    });

    const logged = await schemaChangesOn(fixture.owner.organizationId, "remarks");
    assert.deepEqual(
      logged.map((entry) => entry.objectId),
      [deals.id],
    );
    await until(async () => {
      const row = await db.query.dataSource.findFirst({ where: { id: fixture.dataSourceId } });

      return row?.syncClaimedAt === null;
    }, "the sync it started ends");
  });

  describe("when the sync after the SQL fails", () => {
    let proxy: PgProxy;
    let proxied: ConnectedFixture;

    before(async () => {
      proxy = await startPgProxy(targetOf(customerDatabaseUrl()));
      proxied = await createConnectedFixture(FIXTURE, {
        via: { host: "127.0.0.1", port: proxy.port },
      });
      await db
        .update(dataSource)
        .set({ accessMode: "schema_write" })
        .where(eq(dataSource.id, proxied.dataSourceId));
    });

    after(async () => {
      try {
        await proxied.remove();
      } finally {
        await proxy.close();
      }
    });

    test("it is schema-ran, logged on the object, and the sync it started finds the column", async () => {
      const client = sessionClientFor(proxied.owner.userId);
      const { slug } = proxied.owner;
      proxy.addRule({ action: { kind: "kill" }, match: /pg_relation_is_updatable/u, once: true });
      await assert.rejects(
        client.schema.change({
          ...toDeals({ name: "contact_email", type: "email" }),
          workspace: slug,
        }),
        ranButNotSetUp,
      );

      const columns = await proxied.customer.unsafe(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'deals' AND column_name = 'contact_email'",
        [proxied.schema],
      );

      assert.equal(columns.length, 1);
      const { object: deals } = await client.objects.get({ object: "deals", workspace: slug });
      const logged = await schemaChangesOn(proxied.owner.organizationId, "contact_email");
      assert.deepEqual(
        logged.map((entry) => entry.objectId),
        [deals.id],
      );
      await until(async () => {
        const { attributes } = await client.objects.get({ object: "deals", workspace: slug });

        return attributes.some((one) => one.columnName === "contact_email");
      }, "the sync it started finds the column");
    });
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
    const client = sessionClientFor(colleague.userId);
    const preview = await client.schema.preview(change);
    assert.equal(preview.refusal, null);
    await refusedWith(client.schema.change(change), "FORBIDDEN");
    assert.equal(await hasColumn("deals", "by_member"), false);
  });

  describe("an object that takes no columns", () => {
    test("a view is refused as one, in a preview too", async () => {
      await fixture.customer.unsafe(
        `CREATE VIEW ${fixture.S}.deal_names AS SELECT id, name FROM ${fixture.S}.deals`,
      );
      await fixture.sync();
      const view = await objectOf("deal_names");
      assert.equal(view.takesColumns, false);
      const isView = hasCode("BAD_REQUEST", /is a view, not a table/u);
      await assert.rejects(owner().schema.preview(noteTo(view.slug)), isView);
      await assert.rejects(owner().schema.change(noteTo(view.slug)), isView);
    });

    test("a table gone from its database is table-changed, in a preview too", async () => {
      await fixture.customer.unsafe(`CREATE TABLE ${fixture.S}.leads (id int4 PRIMARY KEY)`);
      await fixture.sync();
      await fixture.customer.unsafe(`DROP TABLE ${fixture.S}.leads`);
      await fixture.sync();
      const gone = await objectOf("leads");
      assert.equal(gone.missing, true);
      assert.equal(gone.takesColumns, false);
      const isGone = tableChanged(/is gone from its database/u);
      await assert.rejects(owner().schema.preview(noteTo(gone.slug)), isGone);
      await assert.rejects(owner().schema.change(noteTo(gone.slug)), isGone);
    });
  });
});
