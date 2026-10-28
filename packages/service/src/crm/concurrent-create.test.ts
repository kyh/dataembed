// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { getManagedPool } from "../datasource/pool-cache";
import type { TestWorkspace } from "../testing/workspace-fixture";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { createAttribute } from "./attributes";
import { ensureWorkspace } from "./bootstrap";
import { createObject, getObject, listObjects } from "./objects";
import { listRecords } from "./records";

/**
 * Concurrent creates on the managed source: three requests deriving the same slug at once all
 * succeed with distinct slugs, no request's rollback drops the table or column another request's
 * metadata uses, and no table or column is left without metadata.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";
const ROUNDS = 4;

const isConflict = (reason: Error) => "code" in reason && reason.code === "CONFLICT";

/** Names of a managed schema's tables, or of a table's columns, from the catalog. */
const catalogNames = async (sql: string, params: string[]) => {
  const rows = await getManagedPool().unsafe(sql, params);
  return new Set(rows.map((row) => String(row.name)));
};

const physicalColumns = (schema: string, table: string) =>
  catalogNames(
    "SELECT column_name::text AS name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2",
    [schema, table],
  );

const physicalTables = (schema: string) =>
  catalogNames(
    "SELECT table_name::text AS name FROM information_schema.tables WHERE table_schema = $1",
    [schema],
  );

/** Every create succeeded; returns what they made. */
const assertAllCreated = <T>(outcomes: PromiseSettledResult<T>[]) =>
  outcomes.map((outcome) => {
    assert.equal(
      outcome.status,
      "fulfilled",
      outcome.status === "rejected" ? String(outcome.reason) : "",
    );
    return outcome.status === "fulfilled" ? outcome.value : null;
  });

/** The same "Score" attribute requested three times at once. */
const createScoresAtOnce = (workspace: WorkspaceContext, objectId: string) =>
  Promise.allSettled(
    [0, 1, 2].map(() =>
      createAttribute(workspace, { config: {}, label: "Score", object: objectId, type: "number" }),
    ),
  );

/** The same "Projects" object requested three times at once. */
const createProjectsAtOnce = (workspace: WorkspaceContext) =>
  Promise.allSettled(
    [0, 1, 2].map(() =>
      createObject(workspace, {
        icon: "folder",
        labelPlural: "Projects",
        labelSingular: "Project",
      }),
    ),
  );

describe("concurrent creates on the managed source", { skip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace();
    await ensureWorkspace(fixture.organizationId);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("three attributes with one label get their own columns", async () => {
    const companies = await getObject(fixture.workspace, "companies");
    for (let round = 0; round < ROUNDS; round += 1) {
      assertAllCreated(await createScoresAtOnce(fixture.workspace, companies.object.id));
    }
    const updated = await getObject(fixture.workspace, "companies");
    const scores = updated.attributes.filter((row) => row.label === "Score");
    assert.equal(scores.length, ROUNDS * 3);
    assert.equal(new Set(scores.map((row) => row.slug)).size, scores.length);
    assert.ok(scores.some((row) => row.slug === "score"));
    assert.ok(scores.some((row) => row.slug === "score_3"));
    const columns = await physicalColumns(updated.object.sourceSchema, updated.object.sourceTable);
    const described = new Set(updated.attributes.flatMap((row) => row.columnName ?? []));
    assert.deepEqual(
      [...described].filter((column) => !columns.has(column)),
      [],
      "missing",
    );
    assert.deepEqual(
      [...columns].filter((column) => !described.has(column)),
      [],
      "orphaned",
    );
    const page = await listRecords(fixture.workspace, { object: "companies" });
    assert.ok(page.rows.length > 0);
  });

  test("three objects with one name get their own tables", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const created = assertAllCreated(await createProjectsAtOnce(fixture.workspace));
      assert.equal(new Set(created.map((made) => made?.object.slug)).size, 3);
      for (const made of created) {
        assert.ok(made);
        const page = await listRecords(fixture.workspace, { object: made.object.id });
        assert.deepEqual(page.rows, []);
        const columns = await physicalColumns(made.object.sourceSchema, made.object.sourceTable);
        assert.ok(columns.has("name"));
      }
    }
    const { objects } = await listObjects(fixture.workspace);
    const [managed] = objects;
    assert.ok(managed);
    const tables = await physicalTables(managed.sourceSchema);
    assert.deepEqual(
      [...tables].filter((table) => !objects.some((object) => object.sourceTable === table)),
      [],
      "no table without its object",
    );
  });

  test("an explicit slug that is taken is a CONFLICT naming the object", async () => {
    const companies = await getObject(fixture.workspace, "companies");
    await assert.rejects(
      createAttribute(fixture.workspace, {
        config: {},
        label: "Score again",
        object: companies.object.id,
        slug: "score",
        type: "number",
      }),
      (error: Error) =>
        isConflict(error) && error.message === 'Another field on Companies already uses "score".',
    );
  });

  test("Postgres system column names are reserved", async () => {
    const companies = await getObject(fixture.workspace, "companies");
    const { attribute } = await createAttribute(fixture.workspace, {
      config: {},
      label: "xmin",
      object: companies.object.id,
      type: "text",
    });
    assert.equal(attribute.slug, "xmin_2");
    await assert.rejects(
      createAttribute(fixture.workspace, {
        config: {},
        label: "Ctid",
        object: companies.object.id,
        slug: "ctid",
        type: "text",
      }),
      (error: Error) =>
        "code" in error &&
        error.code === "BAD_REQUEST" &&
        /ctid is reserved by Postgres/u.test(error.message),
    );
    const page = await listRecords(fixture.workspace, { object: "companies" });
    assert.ok(page.rows.every((row) => attribute.id in row.values));
  });
});
