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
import { createObject, getObject } from "./objects";
import { listRecords } from "./records";

/**
 * Concurrent creates on the managed source: two requests deriving the same slug at once both
 * succeed with distinct slugs (or one gets CONFLICT), and no request's rollback drops the table
 * or column another request's metadata uses.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";
const ROUNDS = 4;

const isConflict = (reason: Error) => "code" in reason && reason.code === "CONFLICT";

/** Column names of a managed table, from the catalog. */
const physicalColumns = async (schema: string, table: string) => {
  const rows = await getManagedPool().unsafe(
    "SELECT column_name::text AS name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2",
    [schema, table],
  );
  return new Set(rows.map((row) => String(row.name)));
};

/** Every outcome succeeded or is a CONFLICT, and at least one succeeded. */
const assertSettled = (outcomes: PromiseSettledResult<unknown>[]) => {
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") {
      assert.ok(
        outcome.reason instanceof Error && isConflict(outcome.reason),
        String(outcome.reason),
      );
    }
  }
  assert.ok(outcomes.some((outcome) => outcome.status === "fulfilled"));
};

/** The same "Score" attribute requested twice at once. */
const createScoresAtOnce = (workspace: WorkspaceContext, objectId: string) =>
  Promise.allSettled(
    [0, 1].map(() =>
      createAttribute(workspace, { config: {}, label: "Score", objectId, type: "number" }),
    ),
  );

/** The same "Projects" object requested twice at once. */
const createProjectsAtOnce = (workspace: WorkspaceContext) =>
  Promise.allSettled(
    [0, 1].map(() =>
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

  test("two attributes with one label get their own columns", async () => {
    const companies = await getObject(fixture.workspace, "companies");
    for (let round = 0; round < ROUNDS; round += 1) {
      assertSettled(await createScoresAtOnce(fixture.workspace, companies.object.id));
    }
    const updated = await getObject(fixture.workspace, "companies");
    const scores = updated.attributes.filter((row) => row.label === "Score");
    assert.ok(scores.length >= ROUNDS, `created ${scores.length}`);
    assert.equal(new Set(scores.map((row) => row.slug)).size, scores.length);
    assert.ok(scores.some((row) => row.slug === "score"));
    assert.ok(scores.some((row) => row.slug === "score_2"));
    const columns = await physicalColumns(updated.object.sourceSchema, updated.object.sourceTable);
    for (const row of updated.attributes) {
      if (row.storage === "column" && row.columnName) {
        assert.ok(columns.has(row.columnName), `column ${row.columnName} exists`);
      }
    }
    const page = await listRecords(fixture.workspace, { object: "companies" });
    assert.ok(page.rows.length > 0);
  });

  test("two objects with one name get their own tables", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const outcomes = await createProjectsAtOnce(fixture.workspace);
      assertSettled(outcomes);
      for (const outcome of outcomes) {
        if (outcome.status === "fulfilled") {
          const page = await listRecords(fixture.workspace, { object: outcome.value.object.id });
          assert.deepEqual(page.rows, []);
          const columns = await physicalColumns(
            outcome.value.object.sourceSchema,
            outcome.value.object.sourceTable,
          );
          assert.ok(columns.has("name"));
        }
      }
    }
  });

  test("an explicit slug that is taken is a CONFLICT naming the object", async () => {
    const companies = await getObject(fixture.workspace, "companies");
    await assert.rejects(
      createAttribute(fixture.workspace, {
        config: {},
        label: "Score again",
        objectId: companies.object.id,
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
      objectId: companies.object.id,
      type: "text",
    });
    assert.equal(attribute.slug, "xmin_2");
    await assert.rejects(
      createAttribute(fixture.workspace, {
        config: {},
        label: "Ctid",
        objectId: companies.object.id,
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
