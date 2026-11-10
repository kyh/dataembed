"use client";

import { useState } from "react";
import { ORPCError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { ErrorLocation } from "@repo/contract/sql/error-location";
import { errorLocation } from "@repo/contract/sql/error-location";
import type { SqlResult } from "@repo/contract/sql/sql-schema";
import { MAX_SQL_ROWS, sqlErrorData } from "@repo/contract/sql/sql-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/** What a run reads: the text as typed and the source as named when it started. */
export interface SqlRunTarget {
  source: Pick<DataSource, "id" | "name">;
  sql: string;
}

interface Started {
  /** Numbers this console's runs from 1: a result's grid is keyed by it. */
  id: number;
  target: SqlRunTarget;
}

export type SqlRunDone = Started & { phase: "done"; result: SqlResult };

export type SqlRun =
  | { phase: "idle" }
  /** `previous` stays on screen, dimmed, until this run answers. */
  | (Started & { phase: "running"; previous: SqlRunDone | null })
  | SqlRunDone
  /** `location` is where in `target.sql` the error is, when Postgres says. */
  | (Started & { location: ErrorLocation | null; message: string; phase: "failed" });

export type SqlRunEvent =
  | { kind: "start"; target: SqlRunTarget }
  | { kind: "answered"; result: SqlResult }
  /** `error` is what the call rejected with, as it came. */
  | { error: unknown; kind: "refused" };

/** A refusal's words, and where in `sql` it points when it's the database's (SQL_ERROR). */
const failureOf = (sql: string, { error }: Extract<SqlRunEvent, { kind: "refused" }>) => {
  const data =
    error instanceof ORPCError && error.code === "SQL_ERROR"
      ? sqlErrorData.safeParse(error.data)
      : null;
  const position = data?.success ? data.data.position : null;
  return {
    location: position === null ? null : errorLocation(sql, position),
    message: error instanceof Error ? error.message : "The query didn't run. Try again.",
  };
};

/**
 * One run at a time, never a blank one; an answer lands only on the run that asked. A transition
 * the run doesn't admit returns the same object.
 */
export const nextRun = (run: SqlRun, event: SqlRunEvent): SqlRun => {
  switch (event.kind) {
    case "start": {
      if (run.phase === "running" || event.target.sql.trim() === "") {
        return run;
      }
      return {
        id: run.phase === "idle" ? 1 : run.id + 1,
        phase: "running",
        previous: run.phase === "done" ? run : null,
        target: event.target,
      };
    }
    case "answered": {
      return run.phase === "running"
        ? { id: run.id, phase: "done", result: event.result, target: run.target }
        : run;
    }
    case "refused": {
      return run.phase === "running"
        ? {
            ...failureOf(run.target.sql, event),
            id: run.id,
            phase: "failed",
            target: run.target,
          }
        : run;
    }
    default: {
      return event satisfies never;
    }
  }
};

/**
 * The console's run. The mutation is transport only (so nothing retries or refetches a run): its
 * state is read from `run`, never the mutation's. `start` is null exactly when a run can't start
 * now; it never rejects, and answers how the run settled.
 */
export const useSqlRun = (draft: SqlRunTarget) => {
  const workspace = useWorkspaceSlug();
  const query = useMutation(orpc.sql.query.mutationOptions({ meta: { errorToast: false } }));
  const [run, setRun] = useState<SqlRun>({ phase: "idle" });

  const answerOf = async (): Promise<SqlRunEvent> => {
    try {
      const result = await query.mutateAsync({
        dataSource: draft.source.id,
        limit: MAX_SQL_ROWS,
        sql: draft.sql,
        workspace,
      });
      return { kind: "answered", result };
    } catch (error) {
      return { error, kind: "refused" };
    }
  };

  const running = nextRun(run, { kind: "start", target: draft });
  const start =
    running === run
      ? null
      : async () => {
          // Before any await: the button and ⌘↵ see the run start in the same event.
          setRun(running);
          const settled = nextRun(running, await answerOf());
          setRun((current) => (current === running ? settled : current));
          return settled;
        };
  return { run, start };
};
