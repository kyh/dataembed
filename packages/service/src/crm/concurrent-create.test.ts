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
 * succeed with distinct slugs, three requests for one name make one (names are unique), no
 * request's rollback drops the table or column another request's metadata uses, and no table or
 * column is left without metadata.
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

/** Three labels, distinct as names, that all derive the slug of `base`: "Score", "Score!", … */
const labelsOfOneSlug = (base: string, round: number) =>
  [0, 1, 2].map((index) => `${base}${"!".repeat(round * 3 + index)}`);

/** Three "Score" attributes, named apart but of one slug, requested at once. */
const createScoresAtOnce = (workspace: WorkspaceContext, objectId: string, labels: string[]) =>
  Promise.allSettled(
    labels.map((label) =>
      createAttribute(workspace, { config: {}, label, object: objectId, type: "number" }),
    ),
  );

/** Three "Projects" objects, named apart but of one slug, requested at once. */
const createProjectsAtOnce = (workspace: WorkspaceContext, labels: string[]) =>
  Promise.allSettled(
    labels.map((labelPlural) =>
      createObject(workspace, { icon: "folder", labelPlural, labelSingular: "Project" }),
    ),
  );

/** Every table in the managed schema belongs to an object. */
const assertNoTableWithoutObject = async (workspace: WorkspaceContext) => {
  const { objects } = await listObjects(workspace);
  const [managed] = objects;
  assert.ok(managed);
  const tables = await physicalTables(managed.sourceSchema);
  assert.deepEqual(
    [...tables].filter((table) => !objects.some((object) => object.sourceTable === table)),
    [],
    "no table without its object",
  );
};

/** Columns described by metadata but missing, and columns no metadata describes. */
const columnDrift = async (workspace: WorkspaceContext, object: string) => {
  const { attributes, object: row } = await getObject(workspace, object);
  const columns = await physicalColumns(row.sourceSchema, row.sourceTable);
  const described = new Set(attributes.flatMap((attribute) => attribute.columnName ?? []));
  return {
    missing: [...described].filter((column) => !columns.has(column)),
    orphaned: [...columns].filter((column) => !described.has(column)),
  };
};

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

  test("three attributes of one slug get their own columns", async () => {
    const companies = await getObject(fixture.workspace, "companies");
    for (let round = 0; round < ROUNDS; round += 1) {
      assertAllCreated(
        await createScoresAtOnce(
          fixture.workspace,
          companies.object.id,
          labelsOfOneSlug("Score", round),
        ),
      );
    }
    const updated = await getObject(fixture.workspace, "companies");
    const scores = updated.attributes.filter((row) => row.label.startsWith("Score"));
    assert.equal(scores.length, ROUNDS * 3);
    assert.equal(new Set(scores.map((row) => row.slug)).size, scores.length);
    assert.ok(scores.some((row) => row.slug === "score"));
    assert.ok(scores.some((row) => row.slug === "score_3"));
    assert.deepEqual(await columnDrift(fixture.workspace, "companies"), {
      missing: [],
      orphaned: [],
    });
    const page = await listRecords(fixture.workspace, { object: "companies" });
    assert.ok(page.rows.length > 0);
  });

  test("three attributes of one label make one column; the others are a CONFLICT and leave none", async () => {
    const companies = await getObject(fixture.workspace, "companies");
    for (let round = 0; round < ROUNDS; round += 1) {
      const label = `Rank ${round}`;
      const outcomes = await createScoresAtOnce(fixture.workspace, companies.object.id, [
        label,
        label.toUpperCase(),
        ` ${label} `,
      ]);
      assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
      for (const outcome of outcomes) {
        if (outcome.status === "rejected") {
          assert.ok(isConflict(outcome.reason), String(outcome.reason));
        }
      }
    }
    const updated = await getObject(fixture.workspace, "companies");
    assert.equal(updated.attributes.filter((row) => /^rank \d$/iu.test(row.label)).length, ROUNDS);
    assert.deepEqual(await columnDrift(fixture.workspace, "companies"), {
      missing: [],
      orphaned: [],
    });
  });

  test("three objects of one slug get their own tables", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const created = assertAllCreated(
        await createProjectsAtOnce(fixture.workspace, labelsOfOneSlug("Projects", round)),
      );
      assert.equal(new Set(created.map((made) => made?.object.slug)).size, 3);
      for (const made of created) {
        assert.ok(made);
        const page = await listRecords(fixture.workspace, { object: made.object.id });
        assert.deepEqual(page.rows, []);
        const columns = await physicalColumns(made.object.sourceSchema, made.object.sourceTable);
        assert.ok(columns.has("name"));
      }
    }
    await assertNoTableWithoutObject(fixture.workspace);
  });

  test("three objects of one name make one table; the others are a CONFLICT and leave none", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const name = `Tasks ${round}`;
      const outcomes = await createProjectsAtOnce(fixture.workspace, [
        name,
        name.toLowerCase(),
        `${name}\t`,
      ]);
      assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
      for (const outcome of outcomes) {
        if (outcome.status === "rejected") {
          assert.ok(isConflict(outcome.reason), String(outcome.reason));
        }
      }
    }
    const { objects } = await listObjects(fixture.workspace);
    assert.equal(
      objects.filter((object) => /^tasks \d$/iu.test(object.labelPlural)).length,
      ROUNDS,
    );
    await assertNoTableWithoutObject(fixture.workspace);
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
