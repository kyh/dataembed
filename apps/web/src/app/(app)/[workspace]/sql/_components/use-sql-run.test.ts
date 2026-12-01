import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ORPCError } from "@orpc/client";
import type { SqlResult } from "@repo/contract/sql/sql-schema";
import { statementsOf } from "@repo/contract/sql/sql-statements";

import type { SqlRun, SqlRunEvent, SqlRunMode } from "./use-sql-run.ts";
import { nextRun, statementRunning } from "./use-sql-run.ts";

const SALES = { id: "sales", name: "Sales" };
const OPS = { id: "ops", name: "Ops" };

const target = (document: string, source = SALES, mode: SqlRunMode = "each") => ({
  document,
  mode,
  source,
  statements: statementsOf(document),
});

const start = (document: string, source = SALES) =>
  ({ kind: "start", target: target(document, source) }) satisfies SqlRunEvent;

const script = (document: string) =>
  ({ kind: "start", target: target(document, SALES, "transaction") }) satisfies SqlRunEvent;

const RESULT: SqlResult = {
  columns: [{ name: "n", type: "integer" }],
  durationMs: 3,
  rows: [["1"]],
  truncated: false,
};

const RESULT_ROW = { ...RESULT, command: "SELECT", rowCount: 1 };

const answered: SqlRunEvent = { kind: "answered", result: RESULT, written: null };
const refused = (error: Error | string) => ({ error, kind: "refused" }) satisfies SqlRunEvent;
const stopped: SqlRunEvent = { kind: "stopped" };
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
  test("starts only with a statement, one at a time, numbered from 1", () => {
    assert.equal(nextRun(IDLE, start("  \n-- nothing")), IDLE);
    const running = nextRun(IDLE, start("select 1"));
    assert.deepEqual(running, {
      answers: [],
      id: 1,
      phase: "running",
      previous: null,
      target: target("select 1"),
    });
    assert.equal(nextRun(running, start("select 2")), running);
  });

  test("runs its statements in order, each answered alone, and is done after the last", () => {
    const running = fold([start("select 1;\nselect 2")]);
    assert.equal(statementRunning(running)?.sql, "select 1;");
    const halfway = nextRun(running, answered);
    assert.equal(halfway.phase, "running");
    assert.equal(statementRunning(halfway)?.sql, "select 2");
    const done = nextRun(halfway, answered);
    assert.ok(done.phase === "done");
    assert.deepEqual(
      done.answers.map((answer) => answer.statement.sql),
      ["select 1;", "select 2"],
    );
    assert.equal(statementRunning(done), undefined);
  });

  test("an answer keeps the source the run started with", () => {
    const done = fold([start("select 1"), answered]);
    const next = nextRun(done, start("select 1", OPS));
    assert.ok(next.phase === "running");
    assert.equal(next.target.source.name, "Ops");
    assert.deepEqual(next.previous?.target.source, SALES);
  });

  test("a run after an answer keeps it on screen; after a failure or a stop, nothing", () => {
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
    const halted = fold([start("select pg_sleep(20)"), stopped], done);
    assert.equal(halted.phase, "stopped");
    const afterStop = nextRun(halted, start("select 1"));
    assert.ok(afterStop.phase === "running");
    assert.equal(afterStop.previous, null);
  });

  test("a refusal ends the run at its statement, keeping what was answered before it", () => {
    const failed = fold([start("select 1;\nselect nope;\nselect 3"), answered, refused("No.")]);
    assert.ok(failed.phase === "failed");
    assert.equal(failed.statement.sql, "select nope;");
    assert.equal(failed.answers.length, 1);
  });

  test("a stop ends the run with what was answered before it", () => {
    const halted = fold([start("select 1;\nselect pg_sleep(20)"), answered, stopped]);
    assert.ok(halted.phase === "stopped");
    assert.equal(halted.answers.length, 1);
  });

  test("a refusal from the database points at the character in the editor's text", () => {
    const error = new ORPCError("SQL_ERROR", {
      data: { code: "42703", position: 14 },
      message: 'column "nme" does not exist',
    });

    assert.deepEqual(failure(fold([start("select id,\n  nme\nfrom deals"), refused(error)])), {
      location: { column: 2, line: 2, offset: 13, text: "  nme" },
      message: 'column "nme" does not exist',
    });

    const second = new ORPCError("SQL_ERROR", {
      data: { code: "42703", position: 8 },
      message: 'column "nope" does not exist',
    });

    assert.deepEqual(
      failure(fold([start("select 1;\n  select nope from deals"), answered, refused(second)])),
      {
        location: { column: 9, line: 2, offset: 19, text: "  select nope from deals" },
        message: 'column "nope" does not exist',
      },
    );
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

  test("an answer, a refusal or a stop for no running run changes nothing", () => {
    const done = fold([start("select 1"), answered]);
    const failed = fold([start("select 1"), refused(new Error("No."))]);

    for (const run of [IDLE, done, failed]) {
      assert.equal(nextRun(run, answered), run);
      assert.equal(nextRun(run, refused(new Error("Late."))), run);
      assert.equal(nextRun(run, stopped), run);
    }
  });

  test("a script answers every statement at once, each with what it changed", () => {
    const written = { ...RESULT, command: "UPDATE", rowCount: 3 };

    const done = fold([
      script("update deals set a = 1;\nselect 1"),
      { kind: "script", results: [written, RESULT_ROW] },
    ]);

    assert.ok(done.phase === "done");
    assert.deepEqual(
      done.answers.map((answer) => answer.written),
      [
        { command: "UPDATE", rowCount: 3 },
        { command: "SELECT", rowCount: 1 },
      ],
    );
  });

  test("a script's refusal names its statement and points into the whole text, keeping nothing", () => {
    const error = new ORPCError("SQL_ERROR", {
      data: { code: "42703", position: 32, statement: 1 },
      message: "Statement 2 of 2 failed, so nothing ran",
    });

    const failed = fold([script("update deals set a = 1;\nselect nope"), refused(error)]);
    assert.ok(failed.phase === "failed");
    assert.equal(failed.statement.sql, "select nope");
    assert.deepEqual(failed.answers, []);
    assert.deepEqual(failed.location, { column: 7, line: 2, offset: 31, text: "select nope" });
  });
});
