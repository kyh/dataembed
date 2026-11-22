import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { TableConstraint } from "@repo/contract/object/structure-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource } from "@repo/db/drizzle-schema";

import { authenticateApiKey } from "../api-keys/api-key-auth";
import { createApiKey } from "../api-keys/api-keys";
import { customerAdmin } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode, tableChanged } from "../testing/errors";
import { routerClientFor, sessionClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace.fixture";
import {
  alterSalesSample,
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
  salesSchemaOf,
} from "../testing/workspace.fixture";

const EXTRAS = `
  CREATE TYPE deal_priority AS ENUM ('low', 'high', 'it''s urgent');
  CREATE DOMAIN deal_priority_domain AS deal_priority;
  ALTER TABLE deals ADD COLUMN priority deal_priority_domain;
  ALTER TABLE deals ADD COLUMN tags deal_priority[];
  ALTER TABLE deals ADD CONSTRAINT deals_name_unique UNIQUE (name);
  CREATE INDEX deals_open_by_company ON deals USING btree (company, lower(name)) INCLUDE (stage)
    WHERE stage <> 'lost';
  CREATE INDEX deals_name_hash ON deals USING hash (name);
  CREATE FUNCTION deals_touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
  CREATE TRIGGER deals_touch BEFORE INSERT OR UPDATE ON deals FOR EACH ROW EXECUTE FUNCTION deals_touch();
  CREATE TRIGGER deals_audit AFTER DELETE ON deals FOR EACH STATEMENT EXECUTE FUNCTION deals_touch();
  ALTER TABLE deals DISABLE TRIGGER deals_audit;
  ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
  CREATE POLICY deals_read ON deals FOR SELECT TO PUBLIC USING (stage <> 'lost');
  CREATE POLICY deals_write ON deals AS RESTRICTIVE FOR UPDATE USING (true) WITH CHECK (amount >= 0);
`;

const named = <T extends { name: string }>(items: readonly T[], name: string) => {
  const found = items.find((item) => item.name === name);
  assert.ok(found, name);

  return found;
};

const foreignKeysOf = (constraints: readonly TableConstraint[]) =>
  constraints.flatMap((constraint) => (constraint.type === "foreign_key" ? [constraint] : []));

describe("objects.structure and objects.diagram", { skip: dbSuiteSkip }, () => {
  let owner: TestWorkspace;

  const client = () => sessionClientFor(owner.userId);

  const structureOf = (object: string) =>
    client().objects.structure({ object, workspace: owner.slug });

  before(async () => {
    owner = await createTestWorkspace("Structure");
    await connectSalesSample(owner.organizationId);
    await alterSalesSample(owner.organizationId, EXTRAS);
  });

  after(async () => {
    await owner.remove();
    await closeTestPools();
  });

  test("reads the Sales tables' keys, foreign keys and checks, naming each target's object", async () => {
    const companies = await structureOf("companies");
    assert.equal(companies.kind, "table");
    assert.equal(companies.table, "companies");
    assert.equal(companies.schema, salesSchemaOf(owner.organizationId));

    assert.deepEqual(
      companies.constraints.filter((constraint) => constraint.type === "primary_key"),
      [{ columns: ["id"], name: "companies_pkey", type: "primary_key" }],
    );

    const industry = companies.constraints.find((constraint) => constraint.type === "check");
    assert.ok(industry?.type === "check");
    assert.match(industry.expression, /industry = ANY \(ARRAY\['software'::text/u);

    const deals = await structureOf("deals");

    assert.deepEqual(foreignKeysOf(deals.constraints), [
      {
        columns: ["company"],
        name: "deals_company_fkey",
        onDelete: "set_null",
        onUpdate: "no_action",
        references: {
          columns: ["id"],
          object: "companies",
          schema: salesSchemaOf(owner.organizationId),
          table: "companies",
        },
        type: "foreign_key",
      },
    ]);
    assert.deepEqual(
      deals.constraints.map((constraint) => constraint.type),
      ["primary_key", "foreign_key", "unique", "check"],
      "keys first, then foreign keys, unique and checks",
    );
  });

  test("reads indexes with their columns, expressions, included columns, method and predicate", async () => {
    const { indexes } = await structureOf("deals");

    assert.deepEqual(named(indexes, "deals_pkey"), {
      columns: ["id"],
      include: [],
      method: "btree",
      name: "deals_pkey",
      predicate: null,
      primary: true,
      unique: true,
    });
    assert.equal(indexes[0]?.name, "deals_pkey", "the key's index first");
    assert.deepEqual(named(indexes, "deals_open_by_company"), {
      columns: ["company", "lower(name)"],
      include: ["stage"],
      method: "btree",
      name: "deals_open_by_company",
      predicate: "stage <> 'lost'::text",
      primary: false,
      unique: false,
    });
    assert.equal(named(indexes, "deals_name_hash").method, "hash");
    assert.equal(named(indexes, "deals_name_unique").unique, true);
  });

  test("reads triggers, row-level security with its policies, and enum columns through domains and arrays", async () => {
    const deals = await structureOf("deals");

    assert.deepEqual(
      deals.triggers.map(({ definition, ...trigger }) => trigger),
      [
        {
          enabled: false,
          events: ["delete"],
          function: `${salesSchemaOf(owner.organizationId)}.deals_touch`,
          level: "statement",
          name: "deals_audit",
          timing: "after",
        },
        {
          enabled: true,
          events: ["insert", "update"],
          function: `${salesSchemaOf(owner.organizationId)}.deals_touch`,
          level: "row",
          name: "deals_touch",
          timing: "before",
        },
      ],
    );
    assert.match(named(deals.triggers, "deals_touch").definition, /^CREATE TRIGGER deals_touch /u);

    assert.deepEqual(deals.rowLevelSecurity, {
      enabled: true,
      forced: false,
      policies: [
        {
          command: "select",
          name: "deals_read",
          permissive: true,
          roles: ["public"],
          using: "stage <> 'lost'::text",
          withCheck: null,
        },
        {
          command: "update",
          name: "deals_write",
          permissive: false,
          roles: ["public"],
          using: "true",
          withCheck: "amount >= 0::numeric",
        },
      ],
    });

    assert.deepEqual(
      deals.enums.map(({ column, values }) => ({ column, values })),
      [
        { column: "priority", values: ["low", "high", "it's urgent"] },
        { column: "tags", values: ["low", "high", "it's urgent"] },
      ],
    );
    assert.match(deals.enums[0]?.type ?? "", /deal_priority$/u);

    const people = await structureOf("people");
    assert.deepEqual(people.triggers, []);
    assert.deepEqual(people.enums, []);
    assert.deepEqual(people.rowLevelSecurity, { enabled: false, forced: false, policies: [] });
  });

  test("an agent reads it with the read scope, on a read-only source too", async () => {
    const { token } = await createApiKey(owner.workspace, { name: "Reader", scope: "read" });
    const found = await authenticateApiKey(token);
    assert.ok(found.ok);
    const agent = routerClientFor({ key: found.key, kind: "api_key" });

    const [source] = await db
      .update(dataSource)
      .set({ accessMode: "read_only" })
      .where(eq(dataSource.organizationId, owner.organizationId))
      .returning();

    try {
      const people = await agent.objects.structure({ object: "people", workspace: owner.slug });
      assert.deepEqual(
        foreignKeysOf(people.constraints).map((constraint) => constraint.references.object),
        ["companies"],
      );
    } finally {
      await db
        .update(dataSource)
        .set({ accessMode: "schema_write" })
        .where(eq(dataSource.id, source?.id ?? ""));
    }

    await assert.rejects(
      agent.objects.diagram({ workspace: owner.slug }),
      hasCode("FORBIDDEN"),
      "the diagram is for people: workspace_describe has what an agent needs",
    );
  });

  test("a table gone from its database is refused as changed, before and after a sync knows it", async () => {
    await customerAdmin().unsafe(
      `CREATE TABLE "${salesSchemaOf(owner.organizationId)}".notes (id int PRIMARY KEY)`,
    );
    await alterSalesSample(owner.organizationId, "SELECT 1");
    const notes = await structureOf("notes");
    assert.equal(notes.table, "notes");

    await customerAdmin().unsafe(`DROP TABLE "${salesSchemaOf(owner.organizationId)}".notes`);
    await assert.rejects(structureOf("notes"), tableChanged(/notes is gone/u));
    await alterSalesSample(owner.organizationId, "SELECT 1");

    const [synced] = await db
      .select({ drift: crmObject.drift })
      .from(crmObject)
      .where(eq(crmObject.sourceTable, "notes"));

    assert.equal(synced?.drift, "missing");
    await assert.rejects(structureOf("notes"), tableChanged(/notes is gone/u));
  });

  test("the diagram has every object with its fields, references naming their target", async () => {
    const { objects } = await client().objects.diagram({ workspace: owner.slug });
    const slugs = objects.map(({ object }) => object.slug);
    assert.deepEqual(slugs.slice(0, 3).toSorted(), ["companies", "deals", "people"]);

    const companies = objects.find(({ object }) => object.slug === "companies");
    const people = objects.find(({ object }) => object.slug === "people");
    const company = people?.attributes.find((attribute) => attribute.columnName === "company");

    assert.equal(company?.config.reference?.targetObjectId, companies?.object.id);
    assert.deepEqual(company?.config.reference?.targetColumns, ["id"]);
    assert.equal(
      people?.attributes.find((attribute) => attribute.columnName === "id")?.isPrimaryKey,
      true,
    );
  });
});
