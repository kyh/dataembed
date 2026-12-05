import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import type { createTableCopyInput, TableCopy } from "@repo/contract/table-copy/table-copy-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSources, tableCopies } from "@repo/db/drizzle-schema";
import { members } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { connectDataSource } from "../data-source/data-sources.ts";
import { agentPrincipal } from "../testing/agent-sessions.ts";
import { answerOnceApproved } from "../testing/approvals.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { routerClientFor, sessionClientFor } from "../testing/router-client.ts";
import { sourceConnection } from "../testing/source-database.ts";
import { until } from "../testing/timing.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { getTableCopy } from "./table-copies.ts";

const FIXTURE = (S: string) => `
  CREATE TYPE ${S}.tier AS ENUM ('free', 'pro');
  CREATE TABLE ${S}.companies (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE CHECK (name <> ''),
    tier ${S}.tier DEFAULT 'free',
    tags text[],
    founded date,
    name_length int GENERATED ALWAYS AS (length(name)) STORED
  );
  CREATE INDEX companies_lower_name ON ${S}.companies (lower(name));
  CREATE TABLE ${S}.people (
    id serial PRIMARY KEY,
    company_id bigint REFERENCES ${S}.companies (id) ON DELETE CASCADE,
    email text,
    note text
  );
  CREATE INDEX people_email_partial ON ${S}.people (email) WHERE email IS NOT NULL;
  INSERT INTO ${S}.companies (name, tier, tags, founded)
    VALUES ('Acme', 'pro', '{a,"b c"}', '2001-02-03'), ('Globex', 'free', NULL, NULL);
  INSERT INTO ${S}.people (company_id, email, note)
    VALUES (1, 'ada@acme.test', E'two\\nlines'), (2, NULL, E'tab\\there'), (1, NULL, NULL);
`;

type Copy = z.input<typeof createTableCopyInput>;

const copiedRows = z.array(z.object({ row: jsonObjectSchema }));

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

describe("table copies", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let colleague: TestWorkspace;
  let targetId: string;
  const target = `crm_copy_${randomBytes(4).toString("hex")}`;
  const T = `"${target}"`;

  const owner = () => sessionClientFor(fixture.owner.userId);
  const workspace = () => fixture.owner.slug;

  const copyOf = (mode: Copy["mode"], select: Copy["select"]) =>
    ({
      dataSource: fixture.dataSourceId,
      mode,
      select,
      target: targetId,
      targetSchema: target,
    }) satisfies Copy;

  const BOTH: Copy["select"] = { kind: "tables", objects: ["companies", "people"] };

  const setTargetAccess = (accessMode: AccessMode) =>
    db.update(dataSources).set({ accessMode }).where(eq(dataSources.id, targetId));

  const settled = async (copy: TableCopy) => {
    let latest = copy;

    await until(
      async () => {
        const read = await getTableCopy(fixture.owner.workspace, copy.id);
        latest = read.copy;

        return latest.state !== "running";
      },
      "the copy settles",
      30_000,
      50,
    );

    return latest;
  };

  const rowsOf = async (table: string) =>
    copiedRows
      .parse(
        await fixture.customer.unsafe(
          `SELECT to_jsonb(copied) AS "row" FROM ${T}.${table} AS copied ORDER BY id`,
        ),
      )
      .map(({ row }) => row);

  const constraintsOf = async (table: string) => {
    const rows = await fixture.customer.unsafe(
      `SELECT conname, contype::text, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = '${T}.${table}'::regclass ORDER BY conname`,
    );

    return rows.map((row) => [String(row.conname), String(row.contype)]);
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    await fixture.customer.unsafe(`CREATE SCHEMA ${T}`);
    colleague = await createTestWorkspace("Colleague");
    await db.insert(members).values({
      createdAt: new Date(),
      id: randomUUID(),
      workspaceId: fixture.owner.workspaceId,
      role: "member",
      userId: colleague.userId,
    });

    const { dataSource: created } = await connectDataSource(fixture.owner.workspace, {
      ...sourceConnection(target),
      name: `Copy target ${target}`,
    });

    targetId = created.id;
    await setTargetAccess("schema_write");
  });

  after(async () => {
    await fixture.customer.unsafe(`DROP SCHEMA IF EXISTS ${T} CASCADE`);
    await colleague.remove();
    await fixture.remove();
    await closeTestPools();
  });

  test("a plan names each table and what it becomes, and copies nothing", async () => {
    const plan = await owner().tableCopies.plan({
      ...copyOf("into_empty", BOTH),
      workspace: workspace(),
    });

    assert.deepEqual(plan, {
      refusal: null,
      tables: [
        {
          approxRows: plan.tables[0]?.approxRows ?? null,
          from: `${fixture.schema}.companies`,
          replaces: false,
          to: `${target}.companies`,
        },
        {
          approxRows: plan.tables[1]?.approxRows ?? null,
          from: `${fixture.schema}.people`,
          replaces: false,
          to: `${target}.people`,
        },
      ].toSorted((a, b) => a.from.localeCompare(b.from)),
    });
  });

  test("copy into empty makes the tables, their keys, checks, indexes, foreign keys, enum and rows", async () => {
    const { copy } = await owner().tableCopies.create({
      ...copyOf("into_empty", BOTH),
      workspace: workspace(),
    });

    assert.equal(copy.state, "running");
    const done = await settled(copy);
    assert.equal(done.state, "succeeded", done.error ?? "");
    assert.deepEqual(
      done.tables
        .map((table) => [table.to, table.rows])
        .toSorted(([left], [right]) => String(left).localeCompare(String(right))),
      [
        [`${target}.companies`, 2],
        [`${target}.people`, 3],
      ],
    );

    const companies = await rowsOf("companies");
    assert.deepEqual(
      companies.map((row) => [row.name, row.tier, row.tags, row.founded, row.name_length]),
      [
        ["Acme", "pro", ["a", "b c"], "2001-02-03", 4],
        ["Globex", "free", null, null, 6],
      ],
    );
    const people = await rowsOf("people");
    assert.deepEqual(
      people.map((row) => row.note),
      ["two\nlines", "tab\there", null],
    );
    assert.deepEqual(await constraintsOf("companies"), [
      ["companies_name_check", "c"],
      ["companies_name_key", "u"],
      ["companies_pkey", "p"],
    ]);
    assert.deepEqual(await constraintsOf("people"), [
      ["people_company_id_fkey", "f"],
      ["people_pkey", "p"],
    ]);

    const indexes = await fixture.customer.unsafe(
      "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 ORDER BY indexname",
      [target],
    );

    assert.ok(indexes.some((row) => row.indexname === "companies_lower_name"));
    assert.match(
      String(indexes.find((row) => row.indexname === "people_email_partial")?.indexdef),
      /WHERE \(email IS NOT NULL\)/u,
    );

    const [added] = await fixture.customer.unsafe(
      `INSERT INTO ${T}.people (email) VALUES ('new@acme.test') RETURNING id`,
    );

    assert.equal(Number(added?.id), 4, "the identity carries on past the copied rows");
    await fixture.customer.unsafe(`DELETE FROM ${T}.companies WHERE name = 'Acme'`);
    const cascaded = await rowsOf("people");
    assert.equal(cascaded.length, 2, "the foreign key kept its ON DELETE CASCADE");

    const { objects } = await owner().objects.list({ workspace: workspace() });
    assert.ok(
      objects.some((object) => object.dataSourceId === targetId && object.sourceTable === "people"),
      "the target was synced: its new tables are objects",
    );

    const logged = await db.query.activity.findMany({
      where: { kind: "schema_changed", workspaceId: fixture.owner.workspaceId },
    });

    assert.ok(logged.some((entry) => JSON.stringify(entry.payload).includes("Copied 2 tables")));
  });

  test("into empty refuses a target that has the tables; replace drops and copies them again", async () => {
    const refused = await owner().tableCopies.plan({
      ...copyOf("into_empty", BOTH),
      workspace: workspace(),
    });

    assert.match(refused.refusal ?? "", /already has companies, people/u);
    await refusedWith(
      owner().tableCopies.create({ ...copyOf("into_empty", BOTH), workspace: workspace() }),
      "CONFLICT",
      /copy and replace/u,
    );

    const replacing = await owner().tableCopies.plan({
      ...copyOf("replace", BOTH),
      workspace: workspace(),
    });

    assert.deepEqual(
      [replacing.refusal, replacing.tables.map((table) => table.replaces)],
      [null, [true, true]],
    );

    const { copy } = await owner().tableCopies.create({
      ...copyOf("replace", BOTH),
      workspace: workspace(),
    });

    const done = await settled(copy);
    assert.equal(done.state, "succeeded", done.error ?? "");
    const companies = await rowsOf("companies");
    assert.equal(companies.length, 2);
  });

  test("a foreign key to a table left out is skipped and named", async () => {
    await fixture.customer.unsafe(`DROP TABLE ${T}.people`);

    const { copy } = await owner().tableCopies.create({
      ...copyOf("into_empty", { kind: "tables", objects: ["people"] }),
      workspace: workspace(),
    });

    const done = await settled(copy);
    assert.equal(done.state, "succeeded", done.error ?? "");
    assert.deepEqual(done.tables[0]?.skippedForeignKeys, ["people_company_id_fkey"]);
    assert.deepEqual(await constraintsOf("people"), [["people_pkey", "p"]]);
  });

  test("a failed copy leaves nothing of itself and says why", async () => {
    await fixture.customer.unsafe(`DROP SCHEMA ${T} CASCADE; CREATE SCHEMA ${T}`);
    await fixture.customer.unsafe(`CREATE TYPE ${T}.tier AS ENUM ('free')`);

    const { copy } = await owner().tableCopies.create({
      ...copyOf("into_empty", BOTH),
      workspace: workspace(),
    });

    const done = await settled(copy);
    assert.equal(done.state, "failed");
    assert.match(done.error ?? "", /^Nothing was copied/u);

    const tables = await fixture.customer.unsafe(
      "SELECT tablename FROM pg_tables WHERE schemaname = $1",
      [target],
    );

    assert.equal(tables.length, 0, "its transaction rolled back every table it made");
    await fixture.customer.unsafe(`DROP TYPE ${T}.tier`);
  });

  test("a copy whose function died reads as interrupted, saying it may have committed", async () => {
    const [row] = await db
      .insert(tableCopies)
      .values({
        createdAt: new Date(Date.now() - 3 * 60 * 1000),
        fromDataSourceId: fixture.dataSourceId,
        mode: "into_empty",
        startedByUserId: fixture.owner.userId,
        tables: [],
        toDataSourceId: targetId,
        workspaceId: fixture.owner.workspaceId,
      })
      .returning();

    assert.ok(row);

    const { copy } = await owner().tableCopies.get({ tableCopyId: row.id, workspace: workspace() });

    assert.deepEqual([copy.state, copy.finishedAt], ["interrupted", null]);
    assert.match(copy.error ?? "", /unless it had just committed/u);
  });

  test("a target that doesn't allow schema changes is refused, read-only or not", async () => {
    await runInOrder(["read_only", "read_write"] as const, async (accessMode) => {
      await setTargetAccess(accessMode);

      try {
        const plan = await owner().tableCopies.plan({
          ...copyOf("into_empty", BOTH),
          workspace: workspace(),
        });

        assert.match(plan.refusal ?? "", /doesn't allow schema changes/u, accessMode);
        await refusedWith(
          owner().tableCopies.create({ ...copyOf("into_empty", BOTH), workspace: workspace() }),
          "FORBIDDEN",
        );
      } finally {
        await setTargetAccess("schema_write");
      }
    });
  });

  test("it takes admin: a member plans, not copies; an agent's copy waits for approval", async () => {
    const asMember = sessionClientFor(colleague.userId);
    const input = { ...copyOf("into_empty", BOTH), workspace: workspace() };
    const plan = await asMember.tableCopies.plan(input);
    assert.equal(plan.tables.length, 2);
    await refusedWith(asMember.tableCopies.create(input), "FORBIDDEN", /owners and admins/u);

    const copilot = await agentPrincipal(fixture.owner.workspaceId, fixture.owner.userId, "owner");

    const asker = routerClientFor(copilot);

    const answered = await answerOnceApproved(
      asker,
      owner(),
      workspace(),
      asker.tableCopies.create(input),
    );

    const started = z.object({ copy: z.object({ id: z.string() }) }).parse(answered);

    const { copy } = await owner().tableCopies.get({
      tableCopyId: started.copy.id,
      workspace: workspace(),
    });

    const done = await settled(copy);
    assert.equal(done.state, "succeeded", done.error ?? "");
  });
});
