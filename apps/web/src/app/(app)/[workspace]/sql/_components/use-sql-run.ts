"use client";

import { useEffect, useRef, useState } from "react";
import { ORPCError } from "@orpc/client";
import { mutationOptions, useMutation } from "@tanstack/react-query";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { ErrorLocation } from "@repo/contract/sql/error-location";
import { errorLocation, locationAt } from "@repo/contract/sql/error-location";
import type { SqlQueryInput, SqlResult } from "@repo/contract/sql/sql-schema";
import { MAX_SQL_ROWS, sqlErrorData } from "@repo/contract/sql/sql-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import type { SqlStatement } from "@repo/contract/sql/sql-statements";

/**
 * What a run reads: the source as named when it started, and its statements, each run alone, in
 * order, from the editor's text as it was (an error's line and column are counted in it).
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

const refusalOf = (
  { document }: SqlRunTarget,
  statement: SqlStatement,
  { error }: Extract<SqlRunEvent, { kind: "refused" }>,
) => {
  const data =
    error instanceof ORPCError && error.code === "SQL_ERROR"
      ? sqlErrorData.safeParse(error.data)
      : null;

  const position = data?.success ? data.data.position : null;
  const inStatement = position === null ? null : errorLocation(statement.sql, position);

  return {
    location:
      inStatement === null ? null : locationAt(document, statement.from + inStatement.offset),
    message: error instanceof Error ? error.message : "The query didn't run. Try again.",
  };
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
      const answered = [...answers, { result: event.result, statement }];

      return (
        answered.length === target.statements.length
          ? { answers: answered, id, phase: "done", target }
          : { ...run, answers: answered }
      ) satisfies SqlRun;
    }

    case "refused": {
      return {
        ...refusalOf(target, statement, event),
        answers,
        id,
        phase: "failed",
        statement,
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

const queryMutationOptions = mutationOptions<
  SqlResult,
  Error,
  { input: SqlQueryInput & { workspace: string }; signal: AbortSignal }
>({
  meta: { errorToast: false },
  mutationFn: ({ input, signal }) => orpc.sql.query.call(input, { signal }),
  mutationKey: orpc.sql.query.mutationKey(),
});

/**
 * The console's run. The mutation is transport only (so nothing retries or refetches a run): its
 * state is read from `run`, never the mutation's. `start` answers null when the run can't start
 * (one is going, or there's nothing to run); otherwise it never rejects, and answers how the run
 * settled. `stop` aborts the statement under way, which the server cancels; leaving the page does
 * too. `onStatement` hears each statement as it's sent.
 */
export const useSqlRun = (
  source: SqlRunTarget["source"],
  onStatement: (statement: SqlStatement) => void,
) => {
  const workspace = useWorkspaceSlug();
  const query = useMutation(queryMutationOptions);
  const [run, setRun] = useState<SqlRun>({ phase: "idle" });
  const going = useRef<AbortController | null>(null);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the run under way (its AbortController): leaving the page stops its statement, which only a cleanup sees
  useEffect(() => () => going.current?.abort(), []);

  const answerOf = async (statement: SqlStatement, signal: AbortSignal) => {
    try {
      const result = await query.mutateAsync({
        input: { dataSource: source.id, limit: MAX_SQL_ROWS, sql: statement.sql, workspace },
        signal,
      });

      return { kind: "answered", result } satisfies SqlRunEvent;
    } catch (error) {
      return signal.aborted
        ? ({ kind: "stopped" } satisfies SqlRunEvent)
        : ({ error, kind: "refused" } satisfies SqlRunEvent);
    }
  };

  const settle = async (running: SqlRun, controller: AbortController) => {
    let current = running;

    for (
      let statement = statementRunning(current);
      statement !== undefined;
      statement = statementRunning(current)
    ) {
      onStatement(statement);
      const settled = current;
      const next = nextRun(settled, await answerOf(statement, controller.signal));
      setRun((shown) => (shown === settled ? next : shown));
      current = next;
    }

    if (going.current === controller) {
      going.current = null;
    }

    return current;
  };

  const start = (target: Omit<SqlRunTarget, "source">) => {
    const running = nextRun(run, { kind: "start", target: { ...target, source } });

    if (running === run) {
      return null;
    }

    const controller = new AbortController();
    going.current = controller;
    setRun(running);

    return settle(running, controller);
  };

  const stop = () => going.current?.abort();

  return { run, start, stop };
};
