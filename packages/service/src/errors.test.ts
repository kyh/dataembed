import "./testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { workspaces } from "@repo/db/drizzle-schema-auth";
import postgres from "postgres";

import { isUniqueViolation, toClientError } from "./errors.ts";
import { causesOf, isDatabaseUnavailable, toDataSourceError } from "./postgres/driver-error.ts";
import { connectionKindOf, DataSourceError } from "./postgres/errors.ts";
import { dbSuiteSkip } from "./testing/db-suite.ts";
import { closeTestPools } from "./testing/workspace.fixture.ts";

after(async () => {
  await closeTestPools();
});

const rejectionOf = async (work: PromiseLike<unknown>) => {
  try {
    await work;

    return null;
  } catch (error) {
    return error instanceof Error ? error : null;
  }
};

const raised = async (sqlstate: string) => {
  const failure = await rejectionOf(
    db.execute(
      sql.raw(
        `DO $$ BEGIN RAISE EXCEPTION 'raised for the test' USING ERRCODE = '${sqlstate}'; END $$`,
      ),
    ),
  );

  assert.ok(failure instanceof Error, `${sqlstate} raised`);

  return failure;
};

describe("an unavailable database", { skip: dbSuiteSkip }, () => {
  test("is a connection that failed, or a server out of resources or shutting down, however wrapped", async () => {
    await runInOrder(["08006", "53200", "53300", "57P01", "57P02", "57P03"], async (sqlstate) => {
      const failure = await raised(sqlstate);
      assert.equal(isDatabaseUnavailable(failure), true, sqlstate);
      assert.ok(failure.cause instanceof postgres.PostgresError);

      const wrapped = new DataSourceError({ code: "query" }, "The database rejected the query.", {
        cause: failure.cause,
      });

      assert.equal(isDatabaseUnavailable(wrapped), true, `${sqlstate}, wrapped`);
    });

    const refused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), {
      code: "ECONNREFUSED",
    });

    assert.equal(isDatabaseUnavailable(refused), true);
    assert.equal(isDatabaseUnavailable(new Error("query failed", { cause: refused })), true);
  });

  test("a data source refusing or ending sessions is a connection failure, not a rejected query", async () => {
    await runInOrder(["08006", "53300", "57P01", "57P02", "57P03"], async (sqlstate) => {
      const failure = await raised(sqlstate);
      const error = toDataSourceError(failure.cause);
      assert.equal(error.code, "connection", sqlstate);
      assert.equal(connectionKindOf(error), "unreachable", sqlstate);
    });
  });

  test("a data source that deadlocks or fails serialization is busy: the source's BAD_GATEWAY, not our outage", async () => {
    await runInOrder(["40001", "40P01"], async (sqlstate) => {
      const failure = await raised(sqlstate);
      const error = toDataSourceError(failure.cause);
      assert.equal(error.code, "busy", sqlstate);
      const client = toClientError(error);
      assert.ok(client instanceof Error && "code" in client);
      assert.equal(client.code, "BAD_GATEWAY", sqlstate);
    });
  });

  test("isn't a query the server rejected, nor anything else", async () => {
    await runInOrder(["22P05", "23505", "40001", "57014"], async (sqlstate) => {
      assert.equal(isDatabaseUnavailable(await raised(sqlstate)), false, sqlstate);
    });

    assert.equal(isDatabaseUnavailable(new Error("plain")), false);
    assert.equal(isDatabaseUnavailable("08006"), false);
  });

  test("a cause chain is walked at most 10 deep, and an error that is its own cause once", () => {
    const loop = new Error("loop");
    loop.cause = loop;
    assert.deepEqual(causesOf(loop), [loop]);
    let deep: Error = new Error("innermost");

    for (let depth = 0; depth < 20; depth += 1) {
      deep = new Error(`wrapping ${depth}`, { cause: deep });
    }

    assert.equal(causesOf(deep).length, 10);
  });
});

describe("unique violations", { skip: dbSuiteSkip }, () => {
  test("are recognized raw, wrapped by drizzle, and wrapped by a source", async () => {
    const slug = `unique-${randomUUID()}`;
    const row = { createdAt: new Date(), name: "Twice", slug };
    await db.insert(workspaces).values({ ...row, id: randomUUID() });

    try {
      const failure = await rejectionOf(db.insert(workspaces).values({ ...row, id: randomUUID() }));

      assert.ok(failure instanceof Error);
      assert.equal(isUniqueViolation(failure), true);
      assert.ok(failure.cause instanceof postgres.PostgresError);
      assert.equal(isUniqueViolation(failure.cause), true);

      const wrapped = new DataSourceError({ code: "unique_violation" }, "Already taken.", {
        cause: failure.cause,
      });

      assert.equal(isUniqueViolation(wrapped), true);
      const client = toClientError(wrapped);
      assert.ok(client instanceof Error && "code" in client);
      assert.equal(client.code, "CONFLICT");
      assert.equal(isUniqueViolation(new Error("other")), false);
      assert.equal(isUniqueViolation("23505"), false);
    } finally {
      await db.delete(workspaces).where(eq(workspaces.slug, slug));
    }
  });
});
