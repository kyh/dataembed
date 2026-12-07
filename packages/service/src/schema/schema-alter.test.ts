import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import { refusalReasonOf } from "@repo/contract/error-data";
import { runInOrder } from "@repo/contract/run-in-order";
import type { schemaAlterInput } from "@repo/contract/schema/schema-alter-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSources } from "@repo/db/drizzle-schema";
import { members } from "@repo/db/drizzle-schema-auth";
import type { z } from "zod";

import { agentPrincipal } from "../testing/agent-sessions.ts";
import { approvedRun } from "../testing/approvals.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import type { PgProxy } from "../testing/pg-proxy.ts";
import { startPgProxy, targetOf } from "../testing/pg-proxy.ts";
import { routerClientFor, sessionClientFor } from "../testing/router-client.ts";
import { sourceDatabaseUrl } from "../testing/source-database.ts";
import { until } from "../testing/timing.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { previewSchemaAlter } from "./schema-alter.ts";

const FIXTURE = (S: string) => `
  CREATE TYPE ${S}.stage AS ENUM ('lead', 'won');
  CREATE TABLE ${S}.companies (id int4 PRIMARY KEY, name text, size text, stage ${S}.stage);
  CREATE TABLE ${S}.deals (id int4 PRIMARY KEY, company_id int4, amount text, title text);
  CREATE TABLE ${S}.scratch (id int4 PRIMARY KEY, note text);
  CREATE TABLE ${S}.leftover (id int4 PRIMARY KEY);
  CREATE FUNCTION ${S}.touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
  CREATE TRIGGER deals_touch BEFORE UPDATE ON ${S}.deals FOR EACH ROW EXECUTE FUNCTION ${S}.touch();
  INSERT INTO ${S}.companies VALUES (1, 'Acme', '10', 'lead');
  INSERT INTO ${S}.deals VALUES (1, 1, '12.5', 'First');
`;

type Alter = z.input<typeof schemaAlterInput>;

const refusedWith = async (call: Promise<unknown>, code: string, message?: RegExp) => {
  await assert.rejects(call, (error: Error) => {
    assert.ok(error instanceof ORPCError, String(error));
    assert.equal(error.code, code, error.message);

    if (message) {
      assert.match(error.message, message);
    }

    return true;
  });
};

describe("schema alter", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let colleague: TestWorkspace;

  const owner = () => sessionClientFor(fixture.owner.userId);
  const workspace = () => fixture.owner.slug;

  const alter = async (input: Alter) =>
    await owner().schema.alter({ ...input, workspace: workspace() });

  const preview = async (input: Alter) =>
    await owner().schema.previewAlter({ ...input, workspace: workspace() });

  const setAccess = (accessMode: AccessMode) =>
    db.update(dataSources).set({ accessMode }).where(eq(dataSources.id, fixture.dataSourceId));

  const catalog = async (text: string, params: string[] = []) =>
    await fixture.customer.unsafe(text, [fixture.schema, ...params]);

  const columnOf = async (table: string, column: string) => {
    const [row] = await catalog(
      "SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = $3",
      [table, column],
    );

    return row ?? null;
  };

  const indexNames = async (table: string) => {
    const rows = await catalog(
      "SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = $2 ORDER BY indexname",
      [table],
    );

    return rows.map((row) => String(row.indexname));
  };

  const fieldsOf = async (object: string) => {
    const { fields } = await owner().objects.get({ object, workspace: workspace() });

    return fields;
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    colleague = await createTestWorkspace("Colleague");
    await db.insert(members).values({
      createdAt: new Date(),
      id: randomUUID(),
      workspaceId: fixture.owner.workspaceId,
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

  test("a preview shows each op's statement, our names quoted, and runs nothing", async () => {
    const { S } = fixture;

    const answer = await preview({
      object: "deals",
      ops: [
        { column: "title", op: "renameColumn", to: "name" },
        { column: "amount", op: "setColumnType", type: "numeric" },
        { column: "amount", nullable: false, op: "setNullable" },
        { column: "amount", default: "0", op: "setDefault" },
        { columns: ["company_id", "amount"], op: "createIndex", where: "amount > 0" },
        { columns: ["company_id"], method: "hash", name: "deals_company_hash", op: "createIndex" },
        {
          columns: ["company_id"],
          op: "addForeignKey",
          onDelete: "set_null",
          references: { columns: ["id"], object: "companies" },
        },
        { columns: ["name"], op: "addUnique" },
        { expression: "amount >= 0", op: "addCheck" },
        { enabled: false, name: "deals_touch", op: "setTrigger" },
        { enabled: true, op: "setRowLevelSecurity" },
      ],
    });

    assert.deepEqual(answer, {
      refusal: null,
      statements: [
        `ALTER TABLE ${S}."deals" RENAME COLUMN "title" TO "name"`,
        `ALTER TABLE ${S}."deals" ALTER COLUMN "amount" TYPE numeric USING "amount"::numeric`,
        `ALTER TABLE ${S}."deals" ALTER COLUMN "amount" SET NOT NULL`,
        `ALTER TABLE ${S}."deals" ALTER COLUMN "amount" SET DEFAULT 0`,
        `CREATE INDEX "deals_company_id_amount_idx" ON ${S}."deals" USING btree ("company_id", "amount") WHERE amount > 0`,
        `CREATE INDEX "deals_company_hash" ON ${S}."deals" USING hash ("company_id")`,
        `ALTER TABLE ${S}."deals" ADD CONSTRAINT "deals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES ${S}."companies" ("id") ON UPDATE NO ACTION ON DELETE SET NULL`,
        `ALTER TABLE ${S}."deals" ADD CONSTRAINT "deals_name_key" UNIQUE ("name")`,
        `ALTER TABLE ${S}."deals" ADD CONSTRAINT "deals_check" CHECK (amount >= 0)`,
        `ALTER TABLE ${S}."deals" DISABLE TRIGGER "deals_touch"`,
        `ALTER TABLE ${S}."deals" ENABLE ROW LEVEL SECURITY`,
      ],
    });
    assert.ok(await columnOf("deals", "title"));
    assert.deepEqual(
      await previewSchemaAlter(fixture.owner.workspace, {
        object: "deals",
        ops: [{ column: "title", op: "dropColumn" }],
      }),
      { refusal: null, statements: [`ALTER TABLE ${S}."deals" DROP COLUMN "title"`] },
    );
  });

  test("ops run in one transaction, then the source is read again; a rename keeps its field", async () => {
    const original = await fieldsOf("deals");
    const title = original.find((field) => field.sourceColumn === "title");
    assert.ok(title);

    const { object, statements } = await alter({
      object: "deals",
      ops: [
        { column: "title", op: "renameColumn", to: "name" },
        { column: "amount", op: "setColumnType", type: "numeric" },
        { column: "amount", nullable: false, op: "setNullable" },
        { column: "amount", default: "0", op: "setDefault" },
        { columns: ["company_id", "amount"], op: "createIndex", where: "amount > 0" },
        { columns: ["company_id"], method: "hash", name: "deals_company_hash", op: "createIndex" },
        {
          columns: ["company_id"],
          op: "addForeignKey",
          references: { columns: ["id"], object: "companies" },
        },
        { columns: ["name"], op: "addUnique" },
        { expression: "amount >= 0", name: "amount_positive", op: "addCheck" },
        { enabled: false, name: "deals_touch", op: "setTrigger" },
        { enabled: true, op: "setRowLevelSecurity" },
      ],
    });

    assert.equal(object.slug, "deals");
    assert.equal(statements.length, 11);
    assert.deepEqual(await columnOf("deals", "amount"), {
      column_default: "0",
      data_type: "numeric",
      is_nullable: "NO",
    });
    assert.equal(await columnOf("deals", "title"), null);
    assert.deepEqual(await indexNames("deals"), [
      "deals_company_hash",
      "deals_company_id_amount_idx",
      "deals_name_key",
      "deals_pkey",
    ]);

    const changed = await fieldsOf("deals");
    const renamed = changed.find((field) => field.id === title.id);
    assert.equal(renamed?.sourceColumn, "name");
    assert.equal(renamed?.missing, false);
    assert.equal(changed.find((field) => field.sourceColumn === "amount")?.sourceType, "numeric");

    const structure = await owner().objects.structure({
      object: "deals",
      workspace: workspace(),
    });

    assert.equal(structure.rowLevelSecurity.enabled, true);
    assert.equal(structure.triggers.find((one) => one.name === "deals_touch")?.enabled, false);
    assert.deepEqual(structure.constraints.map((one) => one.name).toSorted(), [
      "amount_positive",
      "deals_company_id_fkey",
      "deals_name_key",
      "deals_pkey",
    ]);

    const logged = await db.query.activity.findMany({
      where: { kind: "schema_changed", workspaceId: fixture.owner.workspaceId },
    });

    assert.ok(
      logged.some((entry) => JSON.stringify(entry.payload).includes("renamed title to name")),
    );
  });

  test("dropping undoes what the adds made: constraints, indexes, a trigger back on, RLS off", async () => {
    await alter({
      object: "deals",
      ops: [
        { name: "deals_company_id_fkey", op: "dropConstraint" },
        { name: "amount_positive", op: "dropConstraint" },
        { name: "deals_company_hash", op: "dropIndex" },
        { enabled: true, name: "deals_touch", op: "setTrigger" },
        { enabled: false, op: "setRowLevelSecurity" },
        { column: "amount", default: null, op: "setDefault" },
        { column: "amount", nullable: true, op: "setNullable" },
      ],
    });

    const structure = await owner().objects.structure({
      object: "deals",
      workspace: workspace(),
    });

    assert.equal(structure.rowLevelSecurity.enabled, false);
    assert.equal(structure.triggers.find((one) => one.name === "deals_touch")?.enabled, true);
    assert.deepEqual(structure.constraints.map((one) => one.name).toSorted(), [
      "deals_name_key",
      "deals_pkey",
    ]);
    assert.deepEqual(await columnOf("deals", "amount"), {
      column_default: null,
      data_type: "numeric",
      is_nullable: "YES",
    });
  });

  test("an enum takes a value and renames one, named by a column of its type", async () => {
    const { S } = fixture;

    const { statements } = await alter({
      object: "companies",
      ops: [
        { after: "lead", column: "stage", op: "addEnumValue", value: "qualified" },
        { column: "stage", from: "won", op: "renameEnumValue", to: "closed won" },
      ],
    });

    assert.deepEqual(statements, [
      `ALTER TYPE ${S}."stage" ADD VALUE E'qualified' AFTER E'lead'`,
      `ALTER TYPE ${S}."stage" RENAME VALUE E'won' TO E'closed won'`,
    ]);

    const structure = await owner().objects.structure({
      object: "companies",
      workspace: workspace(),
    });

    assert.deepEqual(structure.enums.find((one) => one.column === "stage")?.values, [
      "lead",
      "qualified",
      "closed won",
    ]);
    await refusedWith(
      alter({ object: "companies", ops: [{ column: "name", op: "addEnumValue", value: "x" }] }),
      "BAD_REQUEST",
      /doesn't hold an enum/u,
    );
  });

  test("a failing op rolls back the ones before it: nothing of the call stands", async () => {
    await assert.rejects(
      alter({
        object: "companies",
        ops: [
          { columns: ["size"], name: "companies_size_idx", op: "createIndex" },
          { column: "name", op: "setColumnType", type: "integer" },
        ],
      }),
    );
    assert.deepEqual(await indexNames("companies"), ["companies_pkey"]);
    const name = await columnOf("companies", "name");
    assert.equal(name?.data_type, "text");
  });

  test("names come from the table as it stands; an expression stays one expression", async () => {
    await refusedWith(
      preview({ object: "companies", ops: [{ column: "nope", op: "dropColumn" }] }),
      "BAD_REQUEST",
      /has no column nope/u,
    );
    await refusedWith(
      preview({ object: "companies", ops: [{ name: "nope", op: "dropIndex" }] }),
      "BAD_REQUEST",
      /no index named nope/u,
    );
    await refusedWith(
      preview({ object: "companies", ops: [{ name: "companies_pkey", op: "dropIndex" }] }),
      "BAD_REQUEST",
      /primary key's index/u,
    );

    await runInOrder(
      ["size <> '' ); DROP TABLE companies; --", "(size", "a /* b */"],
      async (expression) => {
        await refusedWith(
          preview({ object: "companies", ops: [{ expression, op: "addCheck" }] }),
          "BAD_REQUEST",
          /semicolon|parentheses|comment/u,
        );
      },
    );

    await refusedWith(
      preview({
        object: "companies",
        ops: [
          { op: "renameTable", to: "firms" },
          { column: "size", op: "dropColumn" },
        ],
      }),
      "BAD_REQUEST",
      /comes last/u,
    );
  });

  test("renaming a table keeps its object; dropping a column or a table leaves them missing", async () => {
    const { objects } = await owner().objects.list({ workspace: workspace() });
    const scratch = objects.find((object) => object.sourceTable === "scratch");
    assert.ok(scratch);

    const renamed = await alter({
      object: scratch.slug,
      ops: [
        { column: "note", op: "dropColumn" },
        { op: "renameTable", to: "notes" },
      ],
    });

    assert.equal(renamed.object.id, scratch.id);
    assert.equal(renamed.object.sourceTable, "notes");
    const fields = await fieldsOf(scratch.slug);
    assert.equal(fields.find((field) => field.sourceColumn === "note")?.missing, true);

    const dropped = await alter({ object: "leftover", ops: [{ op: "dropTable" }] });
    assert.equal(dropped.object.missing, true);
    await refusedWith(
      alter({ object: "leftover", ops: [{ op: "dropTable" }] }),
      "PRECONDITION_FAILED",
    );
  });

  test("a source that doesn't allow schema changes previews with its refusal and refuses the alter", async () => {
    const op = { object: "companies", ops: [{ column: "size", op: "dropColumn" as const }] };

    await runInOrder(["read_only", "read_write"] as const, async (accessMode) => {
      await setAccess(accessMode);

      try {
        const { refusal } = await preview(op);
        assert.match(refusal ?? "", /doesn't allow schema changes/u, accessMode);
        await refusedWith(alter(op), "FORBIDDEN", /doesn't allow schema changes/u);
      } finally {
        await setAccess("schema_write");
      }
    });

    assert.ok(await columnOf("companies", "size"));
  });

  test("it takes the admin scope: a member may preview, not alter; an agent's call waits for approval", async () => {
    const op = {
      object: "companies",
      ops: [{ column: "size", op: "setColumnType" as const, type: "integer" as const }],
      workspace: workspace(),
    };

    const asMember = sessionClientFor(colleague.userId);
    const previewed = await asMember.schema.previewAlter(op);
    assert.equal(previewed.statements.length, 1);
    await refusedWith(asMember.schema.alter(op), "FORBIDDEN", /owners and admins/u);

    const copilot = await agentPrincipal(fixture.owner.workspaceId, fixture.owner.userId, "owner");

    const ran = await approvedRun(owner(), workspace(), routerClientFor(copilot).schema.alter(op));
    assert.deepEqual(ran.run, { outcome: null, state: "succeeded" });
    const size = await columnOf("companies", "size");
    assert.equal(size?.data_type, "integer");
  });

  describe("when the sync after the SQL fails", () => {
    let proxy: PgProxy;
    let proxied: ConnectedFixture;

    before(async () => {
      proxy = await startPgProxy(targetOf(sourceDatabaseUrl()));
      proxied = await createConnectedFixture(FIXTURE, {
        via: { host: "127.0.0.1", port: proxy.port },
      });
      await db
        .update(dataSources)
        .set({ accessMode: "schema_write" })
        .where(eq(dataSources.id, proxied.dataSourceId));
    });

    after(async () => {
      try {
        await proxied.remove();
      } finally {
        await proxy.close();
      }
    });

    test("it is schema-ran, logged on the object, and the sync it started finds the change", async () => {
      const client = sessionClientFor(proxied.owner.userId);
      const { slug } = proxied.owner;
      proxy.addRule({ action: { kind: "kill" }, match: /pg_relation_is_updatable/u, once: true });

      await assert.rejects(
        client.schema.alter({
          object: "scratch",
          ops: [{ column: "note", op: "renameColumn", to: "remark" }],
          workspace: slug,
        }),
        (error: Error) => {
          assert.ok(error instanceof ORPCError, String(error));
          assert.equal(error.code, "PRECONDITION_FAILED", error.message);
          assert.equal(refusalReasonOf(error), "schema-ran", JSON.stringify(error.data));
          assert.match(error.message, /Don't make this change again\./u);

          return true;
        },
      );

      const columns = await proxied.customer.unsafe(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'scratch' AND column_name = 'remark'",
        [proxied.schema],
      );

      assert.equal(columns.length, 1);
      const { object: scratch } = await client.objects.get({ object: "scratch", workspace: slug });

      const logged = await db.query.activity.findMany({
        where: { kind: "schema_changed", workspaceId: proxied.owner.workspaceId },
      });

      assert.deepEqual(
        logged.map((entry) => entry.objectId),
        [scratch.id],
      );
      await until(async () => {
        const row = await db.query.dataSources.findFirst({ where: { id: proxied.dataSourceId } });

        return row?.syncClaimedAt === null;
      }, "the sync it started ends");

      const { fields } = await client.objects.get({ object: "scratch", workspace: slug });
      assert.ok(fields.some((one) => one.sourceColumn === "remark" && !one.missing));
    });
  });
});
