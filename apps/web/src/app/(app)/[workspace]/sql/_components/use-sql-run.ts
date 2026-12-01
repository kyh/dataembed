"use client";

import { ORPCError } from "@orpc/client";
import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { ErrorLocation } from "@repo/contract/sql/error-location";
import { errorLocation, locationAt } from "@repo/contract/sql/error-location";
import type {
  SqlExecuteInput,
  SqlExecuteResult,
  SqlQueryInput,
  SqlResult,
  SqlStatementResult,
} from "@repo/contract/sql/sql-schema";
import { MAX_SQL_ROWS, sqlExecuteErrorData } from "@repo/contract/sql/sql-schema";
import type { SqlStatement } from "@repo/contract/sql/sql-statements";
import { statementKind } from "@repo/contract/sql/statement-kind";
import { mutationOptions, useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

/**
 * `each` runs the statements one at a time, each in its own transaction; `transaction` sends them
 * as one script, all or nothing.
 */
export type SqlRunMode = "each" | "transaction";

/**
 * What a run reads: the source as named when it started, and its statements, in order, from the
 * editor's text as it was (an error's line and column are counted in it).
 */
export interface SqlRunTarget {
  document: string;
  mode: SqlRunMode;
  source: Pick<DataSource, "id" | "name">;
  statements: readonly SqlStatement[];
}

/** What a statement that ran through `sql.execute` changed, as Postgres counted it. */
interface SqlWritten {
  command: string;
  rowCount: number | null;
}

export interface SqlAnswer {
  result: SqlResult;
  statement: SqlStatement;
  written: SqlWritten | null;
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
  | { kind: "answered"; result: SqlResult; written: SqlWritten | null }
  | { kind: "script"; results: readonly SqlStatementResult[] }
  | { error: unknown; kind: "refused" }
  | { kind: "stopped" };

/** The statement a running run waits on: in a script, its first. */
export const statementRunning = (run: SqlRun) =>
  run.phase === "running" ? run.target.statements.at(run.answers.length) : undefined;

const writtenOf = ({ command, rowCount }: SqlStatementResult) => ({ command, rowCount });

type Refused = Extract<SqlRunEvent, { kind: "refused" }>;

interface Refusal {
  message: string;
  position: number | null;
  statement: number | null;
}

const refusalData = ({ error }: Refused) => {
  const data =
    error instanceof ORPCError && error.code === "SQL_ERROR"
      ? sqlExecuteErrorData.partial().safeParse(error.data).data
      : undefined;

  return {
    message: error instanceof Error ? error.message : "The query didn't run. Try again.",
    position: data?.position ?? null,
    statement: data?.statement ?? null,
  } satisfies Refusal;
};

const locationOf = (target: SqlRunTarget, statement: SqlStatement, { position }: Refusal) => {
  if (position === null) {
    return null;
  }

  if (target.mode === "transaction") {
    return errorLocation(target.document, position);
  }

  const inStatement = errorLocation(statement.sql, position);

  return inStatement === null
    ? null
    : locationAt(target.document, statement.from + inStatement.offset);
};

const refusalOf = (target: SqlRunTarget, running: SqlStatement, event: Refused) => {
  const refusal = refusalData(event);

  const statement =
    target.mode === "transaction"
      ? (target.statements.at(refusal.statement ?? 0) ?? running)
      : running;

  return { location: locationOf(target, statement, refusal), message: refusal.message, statement };
};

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
      return answered(run, [
        ...answers,
        { result: event.result, statement, written: event.written },
      ]);
    }

    case "script": {
      const script = target.statements.flatMap((each, index) => {
        const result = event.results[index];

        return result ? [{ result, statement: each, written: writtenOf(result) }] : [];
      });

      return answered(run, script);
    }

    case "refused": {
      return {
        ...refusalOf(target, statement, event),
        answers: target.mode === "transaction" ? [] : answers,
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

interface Sent<T> {
  input: T & { workspace: string };
  signal: AbortSignal;
}

const queryMutationOptions = mutationOptions<SqlResult, Error, Sent<SqlQueryInput>>({
  meta: { errorToast: false },
  mutationFn: async ({ input, signal }) => await orpc.sql.query.call(input, { signal }),
  mutationKey: orpc.sql.query.mutationKey(),
});

const executeMutationOptions = mutationOptions<SqlExecuteResult, Error, Sent<SqlExecuteInput>>({
  meta: { errorToast: false },
  mutationFn: async ({ input, signal }) => await orpc.sql.execute.call(input, { signal }),
  mutationKey: orpc.sql.execute.mutationKey(),
});

const TRANSACTION_CONTROL =
  "BEGIN, COMMIT and ROLLBACK don't run here: each run is its own transaction. Turn on “In one transaction” to run a script all or nothing.";

/** What the console sent, as its query log keeps it. */
export interface SqlSent {
  durationMs: number;
  outcome: "failed" | "ran" | "stopped";
  rows: number | null;
  sql: string;
  via: "execute" | "query";
}

/**
 * The console's run. The query mutation is transport only (so nothing retries or refetches a run):
 * its state is read from `run`, never the mutation's; a write goes through `sql.execute`'s own
 * mutation, so its declared reads refetch. `start` answers null when the run can't start (one is
 * going, or there's nothing to run); otherwise it never rejects, and answers how the run settled.
 * `stop` aborts the statement under way, which the server cancels; leaving the page does too.
 * `onSent` hears each call as it settles.
 */
export const useSqlRun = (source: SqlRunTarget["source"], onSent: (sent: SqlSent) => void) => {
  const workspace = useWorkspaceSlug();
  const query = useMutation(queryMutationOptions);

  const execute = useMutation(executeMutationOptions);

  const [run, setRun] = useState<SqlRun>({ phase: "idle" });
  const going = useRef<AbortController | null>(null);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the run under way (its AbortController): leaving the page stops its statement, which only a cleanup sees
  useEffect(() => () => going.current?.abort(), []);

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

  const executed = async (sql: string, signal: AbortSignal) => {
    const input: SqlExecuteInput & { workspace: string } = {
      dataSource: source.id,
      limit: MAX_SQL_ROWS,
      sql,
      workspace,
    };

    return await timed<SqlExecuteResult>(
      sql,
      "execute",
      signal,
      async () => await execute.mutateAsync({ input, signal }),
      ({ statements }) =>
        statements.reduce((total, each) => total + (each.rowCount ?? each.rows.length), 0),
    );
  };

  const answerOf = async (statement: SqlStatement, signal: AbortSignal) => {
    const reach = statementKind(statement.sql).class;

    if (reach === "transaction") {
      return { error: new Error(TRANSACTION_CONTROL), kind: "refused" } satisfies SqlRunEvent;
    }

    if (reach === "read") {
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

      return { kind: "answered", result, written: null } satisfies SqlRunEvent;
    }

    const { statements } = await executed(statement.sql, signal);
    const [result] = statements;

    if (!result) {
      throw new Error("The statement ran but answered nothing.");
    }

    return { kind: "answered", result, written: writtenOf(result) } satisfies SqlRunEvent;
  };

  const eventOf = async (running: SqlRun, statement: SqlStatement, signal: AbortSignal) => {
    try {
      if (running.phase === "running" && running.target.mode === "transaction") {
        const { statements } = await executed(running.target.document, signal);

        return { kind: "script", results: statements } satisfies SqlRunEvent;
      }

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

    const next = nextRun(current, await eventOf(current, statement, signal));
    setRun((shown) => (shown === current ? next : shown));

    return await settledFrom(next, signal);
  };

  const settle = async (running: SqlRun, controller: AbortController) => {
    const current = await settledFrom(running, controller.signal);

    if (going.current === controller) {
      going.current = null;
    }

    return current;
  };

  const start = async (target: Omit<SqlRunTarget, "source">) => {
    const running = nextRun(run, { kind: "start", target: { ...target, source } });

    if (running === run) {
      return null;
    }

    const controller = new AbortController();
    going.current = controller;
    setRun(running);

    return await settle(running, controller);
  };

  const stop = () => going.current?.abort();

  return { run, start, stop };
};
