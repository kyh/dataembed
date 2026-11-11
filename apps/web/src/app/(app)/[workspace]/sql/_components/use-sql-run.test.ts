import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ORPCError } from "@orpc/client";

import type { SqlResult } from "@repo/contract/sql/sql-schema";

import type { SqlRun, SqlRunEvent, SqlRunTarget } from "./use-sql-run";
import { nextRun } from "./use-sql-run";

const SALES = { id: "sales", name: "Sales" };
const OPS = { id: "ops", name: "Ops" };
const target = (sql: string, source = SALES): SqlRunTarget => ({ source, sql });
const start = (sql: string, source = SALES): SqlRunEvent => ({
  kind: "start",
  target: target(sql, source),
});
const RESULT: SqlResult = {
  columns: [{ name: "n", type: "integer" }],
  durationMs: 3,
  rows: [["1"]],
  truncated: false,
};
const answered: SqlRunEvent = { kind: "answered", result: RESULT };
/** A rejection is whatever was thrown: an error, or anything else. */
const refused = (error: Error | string): SqlRunEvent => ({ error, kind: "refused" });
const IDLE: SqlRun = { phase: "idle" };

const fold = (events: readonly SqlRunEvent[], from: SqlRun = IDLE) => {
  let run = from;
  for (const event of events) {
    run = nextRun(run, event);
  }
  return run;
};

const failure = (run: SqlRun) => {
  assert.ok(run.phase === "failed", run.phase);
  return { location: run.location, message: run.message };
};

describe("an SQL console run", () => {
  test("starts only with text, one at a time, numbered from 1", () => {
    assert.equal(nextRun(IDLE, start("  \n")), IDLE);
    const running = nextRun(IDLE, start("select 1"));
    assert.deepEqual(running, {
      id: 1,
      phase: "running",
      previous: null,
      target: target("select 1"),
    });
    assert.equal(nextRun(running, start("select 2")), running);
  });

  test("an answer keeps the source and text the run started with", () => {
    const done = fold([start("select 1"), answered]);
    assert.deepEqual(done, { id: 1, phase: "done", result: RESULT, target: target("select 1") });
    // The picker moving on to another source starts the next run there, not this one's label.
    const next = nextRun(done, start("select 1", OPS));
    assert.ok(next.phase === "running");
    assert.equal(next.target.source.name, "Ops");
    assert.deepEqual(next.previous?.target.source, SALES);
  });

  test("a run after an answer keeps it on screen; after a failure, nothing", () => {
    const done = fold([start("select 1"), answered]);
    const again = nextRun(done, start("select 2"));
    assert.ok(again.phase === "running");
    assert.equal(again.id, 2);
    assert.equal(again.previous, done);
    const failed = fold([start("select nope"), refused(new Error("No."))], done);
    const afterFailure = nextRun(failed, start("select 1"));
    assert.ok(afterFailure.phase === "running");
    assert.equal(afterFailure.id, 3);
    assert.equal(afterFailure.previous, null);
  });

  test("a refusal from the database points at the character in the text that ran", () => {
    const error = new ORPCError("SQL_ERROR", {
      data: { code: "42703", position: 14 },
      message: 'column "nme" does not exist',
    });
    assert.deepEqual(failure(fold([start("select id,\n  nme\nfrom deals"), refused(error)])), {
      location: { column: 2, line: 2, offset: 13, text: "  nme" },
      message: 'column "nme" does not exist',
    });
  });

  test("any other refusal says what it can, and points nowhere", () => {
    const sql = "select 1";
    const limited = new ORPCError("TOO_MANY_REQUESTS", { message: "Too many queries." });
    assert.deepEqual(failure(fold([start(sql), refused(limited)])), {
      location: null,
      message: "Too many queries.",
    });
    const nowhere = new ORPCError("SQL_ERROR", {
      data: { code: "57014", position: null },
      message: "Stopped after 30 s.",
    });
    assert.equal(failure(fold([start(sql), refused(nowhere)])).location, null);
    assert.deepEqual(failure(fold([start(sql), refused("offline")])), {
      location: null,
      message: "The query didn't run. Try again.",
    });
  });

  test("an answer or refusal for no running run changes nothing", () => {
    const done = fold([start("select 1"), answered]);
    const failed = fold([start("select 1"), refused(new Error("No."))]);
    for (const run of [IDLE, done, failed]) {
      assert.equal(nextRun(run, answered), run);
      assert.equal(nextRun(run, refused(new Error("Late."))), run);
    }
  });
});
