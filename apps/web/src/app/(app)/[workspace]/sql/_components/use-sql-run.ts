"use client";

import { ORPCError } from "@orpc/client";
import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { ErrorLocation } from "@repo/contract/sql/error-location";
import { errorLocation, locationAt } from "@repo/contract/sql/error-location";
import type { SqlResult } from "@repo/contract/sql/sql-schema";
import { MAX_SQL_ROWS, sqlErrorData } from "@repo/contract/sql/sql-schema";
import type { SqlStatement } from "@repo/contract/sql/sql-statements";
import { statementKind } from "@repo/contract/sql/statement-kind";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { useAbortableRun } from "#/hooks/use-abortable-run.ts";
import { orpc } from "#/orpc/client.ts";

import { abortableMutationOptions } from "./abortable-mutation.ts";

/**
 * What a run reads: the source as named when it started, and its statements, in order, from the
 * editor's text as it was (an error's line and column are counted in it).
 */
export interface SqlRunTarget {
  document: string;
  source: Pick<DataSource, "id" | "name">;
  statements: readonly SqlStatement[];
}

export interface SqlAnswer {
  result: SqlResult;
  statement: SqlStatement;
}

interface Started {
  /** The statements answered so far, in order. */
  answers: readonly SqlAnswer[];
  /** Numbers this console's runs from 1: a result's grid is keyed by it. */
  id: number;
  target: SqlRunTarget;
}

type SqlRunDone = Started & { phase: "done" };

export type SqlRunFailed = Started & {
  location: ErrorLocation | null;
  message: string;
  phase: "failed";
  statement: SqlStatement;
};

export type SqlRun =
  | { phase: "idle" }
  | (Started & { phase: "running"; previous: SqlRunDone | null })
  | SqlRunDone
  | SqlRunFailed
  | (Started & { phase: "stopped" });

export type SqlRunEvent =
  | { kind: "start"; target: SqlRunTarget }
  | { kind: "answered"; result: SqlResult }
  | { error: unknown; kind: "refused" }
  | { kind: "stopped" };

/** The statement a running run waits on. */
export const statementRunning = (run: SqlRun) =>
  run.phase === "running" ? run.target.statements.at(run.answers.length) : undefined;

type Refused = Extract<SqlRunEvent, { kind: "refused" }>;

const positionOf = ({ error }: Refused) =>
  error instanceof ORPCError && error.code === "SQL_ERROR"
    ? (sqlErrorData.partial().safeParse(error.data).data?.position ?? null)
    : null;

const locationOf = (target: SqlRunTarget, statement: SqlStatement, position: number | null) => {
  const inStatement = position === null ? null : errorLocation(statement.sql, position);

  return inStatement === null
    ? null
    : locationAt(target.document, statement.from + inStatement.offset);
};

const refusalOf = (target: SqlRunTarget, statement: SqlStatement, event: Refused) => ({
  location: locationOf(target, statement, positionOf(event)),
  message: event.error instanceof Error ? event.error.message : "The query didn't run. Try again.",
  statement,
});

const answered = (run: Extract<SqlRun, { phase: "running" }>, answers: readonly SqlAnswer[]) => {
  const { id, target } = run;

  return (
    answers.length === target.statements.length
      ? { answers, id, phase: "done", target }
      : { ...run, answers }
  ) satisfies SqlRun;
};

/**
 * One run at a time, never one of no statements; an answer lands only on the run that asked, and
 * the first refusal ends it. A transition the run doesn't admit returns the same object.
 */
export const nextRun = (run: SqlRun, event: SqlRunEvent) => {
  if (event.kind === "start") {
    if (run.phase === "running" || event.target.statements.length === 0) {
      return run;
    }

    return {
      answers: [],
      id: run.phase === "idle" ? 1 : run.id + 1,
      phase: "running",
      previous: run.phase === "done" ? run : null,
      target: event.target,
    } satisfies SqlRun;
  }

  const statement = statementRunning(run);

  if (run.phase !== "running" || statement === undefined) {
    return run;
  }

  const { answers, id, target } = run;

  switch (event.kind) {
    case "answered": {
      return answered(run, [...answers, { result: event.result, statement }]);
    }

    case "refused": {
      return {
        ...refusalOf(target, statement, event),
        answers,
        id,
        phase: "failed",
        target,
      } satisfies SqlRun;
    }

    case "stopped": {
      return { answers, id, phase: "stopped", target } satisfies SqlRun;
    }

    default: {
      return event satisfies never;
    }
  }
};

const queryMutationOptions = abortableMutationOptions(orpc.sql.query);

const READ_ONLY =
  "SQL here only reads: change rows in a table or with a record action, and the schema with your own database tools.";

/** What the console sent, as its query log keeps it. */
export interface SqlSent {
  durationMs: number;
  outcome: "failed" | "ran" | "stopped";
  rows: number | null;
  sql: string;
  via: "query";
}

/**
 * The console's run. The query mutation is transport only (so nothing retries or refetches a run):
 * its state is read from `run`, never the mutation's. Each statement runs alone, read-only; one
 * that writes is refused before it's sent. `start` answers null when the run can't start (one is
 * going, or there's nothing to run); otherwise it never rejects, and answers how the run settled.
 * `stop` aborts the statement under way, which the server cancels; leaving the page does too.
 * `onSent` hears each call as it settles.
 */
export const useSqlRun = (source: SqlRunTarget["source"], onSent: (sent: SqlSent) => void) => {
  const workspace = useWorkspaceSlug();
  const query = useMutation(queryMutationOptions);

  const [run, setRun] = useState<SqlRun>({ phase: "idle" });
  const runs = useAbortableRun();

  const timed = async <T>(
    sql: string,
    via: SqlSent["via"],
    signal: AbortSignal,
    call: () => Promise<T>,
    rowsOf: (answer: T) => number,
  ) => {
    const started = performance.now();

    const sent = (outcome: SqlSent["outcome"], rows: number | null) => {
      onSent({ durationMs: Math.round(performance.now() - started), outcome, rows, sql, via });
    };

    try {
      const answer = await call();
      sent("ran", rowsOf(answer));

      return answer;
    } catch (error) {
      sent(signal.aborted ? "stopped" : "failed", null);
      throw error;
    }
  };

  const answerOf = async (statement: SqlStatement, signal: AbortSignal) => {
    if (statementKind(statement.sql).class !== "read") {
      return { error: new Error(READ_ONLY), kind: "refused" } satisfies SqlRunEvent;
    }

    const result = await timed(
      statement.sql,
      "query",
      signal,
      async () =>
        await query.mutateAsync({
          input: { dataSource: source.id, limit: MAX_SQL_ROWS, sql: statement.sql, workspace },
          signal,
        }),
      ({ rows }) => rows.length,
    );

    return { kind: "answered", result } satisfies SqlRunEvent;
  };

  const eventOf = async (statement: SqlStatement, signal: AbortSignal) => {
    try {
      return await answerOf(statement, signal);
    } catch (error) {
      return signal.aborted
        ? ({ kind: "stopped" } satisfies SqlRunEvent)
        : ({ error, kind: "refused" } satisfies SqlRunEvent);
    }
  };

  const settledFrom: (current: SqlRun, signal: AbortSignal) => Promise<SqlRun> = async (
    current,
    signal,
  ) => {
    const statement = statementRunning(current);

    if (statement === undefined) {
      return current;
    }

    const next = nextRun(current, await eventOf(statement, signal));
    setRun((shown) => (shown === current ? next : shown));

    return await settledFrom(next, signal);
  };

  const start = async (target: Omit<SqlRunTarget, "source">) => {
    const running = nextRun(run, { kind: "start", target: { ...target, source } });

    if (running === run) {
      return null;
    }

    return await runs.start(async (signal) => {
      setRun(running);

      return await settledFrom(running, signal);
    });
  };

  const stop = () => {
    runs.stop();
  };

  return { run, start, stop };
};
