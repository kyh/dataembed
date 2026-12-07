import { ORPCError } from "@orpc/server";
import { roleCeiling, scopeReaches } from "@repo/contract/access";
import {
  ACCESS_MODE_LABELS,
  canChangeSchema,
  canWriteRows,
} from "@repo/contract/data-source/data-source-schema";
import { errorLocation } from "@repo/contract/sql/error-location";
import type {
  SqlExecuteInput,
  SqlExplainInput,
  SqlQueryInput,
} from "@repo/contract/sql/sql-schema";
import { statementsOf } from "@repo/contract/sql/sql-statements";
import type { StatementClass } from "@repo/contract/sql/statement-kind";
import { commandClass, statementKind, widestClass } from "@repo/contract/sql/statement-kind";
import { formatCount } from "@repo/contract/text";
import { db } from "@repo/db/drizzle-client";

import { logBestEffort } from "../activity/activity-log.ts";
import type { DataSourceRow } from "../data-source/data-source-dto.ts";
import { openSource } from "../data-source/source-handle.ts";
import { syncAfterResponse } from "../data-source/table-sync.ts";
import { badRequest, forbidden } from "../errors.ts";
import { requireDataSourceRef } from "../object/metadata.ts";
import { SQL_STATEMENT_TIMEOUT_MS } from "../postgres/limits.ts";
import { SqlError } from "../postgres/sql-console.ts";
import { hasScope, scopeRefusal } from "../workspace/procedure-access.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { planOf } from "./plan.ts";

/** A script runs at most this many statements: a run is one transaction, held open while it lasts. */
export const MAX_SCRIPT_STATEMENTS = 100;

const whereOf = (sql: string, position: number) => {
  const location = errorLocation(sql, position);

  return location
    ? `at line ${location.line}, column ${location.column + 1}`
    : `at character ${position}`;
};

const stateOf = (error: SqlError, sql: string, position: number | null) =>
  `(SQLSTATE ${error.code}${position === null ? "" : `, ${whereOf(sql, position)}`})`;

const sqlError = (error: SqlError, sql: string) =>
  new ORPCError("SQL_ERROR", {
    cause: error,
    data: { code: error.code, position: error.position },
    message: `${error.message} ${stateOf(error, sql, error.position)}`,
  });

const failedAt = (statement: number | null, count: number) => {
  if (statement === null) {
    return "The commit failed, so nothing ran";
  }

  return count === 1
    ? "Nothing ran"
    : `Statement ${formatCount(statement + 1)} of ${formatCount(count)} failed, so nothing ran`;
};

const scriptError = (error: SqlError, sql: string, script: readonly { from: number }[]) => {
  const from = error.statement === null ? null : (script[error.statement]?.from ?? null);
  const position = from === null || error.position === null ? null : from + error.position;

  return new ORPCError("SQL_ERROR", {
    cause: error,
    data: { code: error.code, position, statement: error.statement },
    message: `${failedAt(error.statement, script.length)}: ${error.message} ${stateOf(error, sql, position)}`,
  });
};

export const runSqlQuery = async (
  workspace: WorkspaceContext,
  input: SqlQueryInput,
  signal?: AbortSignal,
) => {
  const row = await requireDataSourceRef(db, workspace.workspaceId, input.dataSource);

  try {
    const handle = await openSource(row);

    return await handle.sql(input.sql, {
      params: input.params,
      rowCap: input.limit,
      signal,
      timeoutMs: SQL_STATEMENT_TIMEOUT_MS,
    });
  } catch (error) {
    throw error instanceof SqlError ? sqlError(error, input.sql) : error;
  }
};

const TRANSACTION_REFUSAL =
  "BEGIN, COMMIT and ROLLBACK don't run here: a run is its own transaction, and Run all can run a whole script in one.";

const schemaRefusal = (workspace: WorkspaceContext, row: DataSourceRow) => {
  if (!hasScope(workspace, "admin")) {
    return scopeReaches(roleCeiling(workspace.role), "admin")
      ? scopeRefusal(workspace, "admin")
      : "Only workspace owners and admins can run SQL that changes the schema (CREATE, ALTER, DROP, TRUNCATE…) or anything but rows.";
  }

  return canChangeSchema(row.accessMode)
    ? null
    : `${row.name} doesn't allow schema changes: an admin sets its access to "${ACCESS_MODE_LABELS.schema_write}" in Settings → Data sources.`;
};

const reachRefusal = (workspace: WorkspaceContext, row: DataSourceRow, reach: StatementClass) => {
  switch (reach) {
    case "read": {
      return null;
    }

    case "transaction": {
      return TRANSACTION_REFUSAL;
    }

    case "write":
    case "schema": {
      if (!canWriteRows(row.accessMode)) {
        return `${row.name} is read-only: an admin allows writes in Settings → Data sources.`;
      }

      if (!hasScope(workspace, "write")) {
        return scopeRefusal(workspace, "write");
      }

      return reach === "schema" ? schemaRefusal(workspace, row) : null;
    }

    default: {
      const exhaustive: never = reach;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const requireReach = (workspace: WorkspaceContext, row: DataSourceRow, reach: StatementClass) => {
  const refusal = reachRefusal(workspace, row, reach);

  if (refusal === TRANSACTION_REFUSAL) {
    throw badRequest(refusal);
  }

  if (refusal !== null) {
    throw forbidden(refusal);
  }
};

const grantedReach = (workspace: WorkspaceContext, row: DataSourceRow) =>
  (schemaRefusal(workspace, row) === null ? "schema" : "write") satisfies StatementClass;

const scriptOf = (sql: string) => {
  const script = statementsOf(sql);

  if (script.length === 0) {
    throw badRequest("There's no statement to run: the SQL is only comments or blank.");
  }

  if (script.length > MAX_SCRIPT_STATEMENTS) {
    throw badRequest(
      `A run holds at most ${formatCount(MAX_SCRIPT_STATEMENTS)} statements; this has ${formatCount(script.length)}.`,
    );
  }

  return script;
};

/**
 * Runs the script in one transaction, all or nothing, then logs one entry for it: its SQL, what
 * each statement ran and the rows it changed. A run that changed the schema syncs the source.
 */
export const runSqlExecute = async (
  workspace: WorkspaceContext,
  input: SqlExecuteInput,
  signal?: AbortSignal,
) => {
  const row = await requireDataSourceRef(db, workspace.workspaceId, input.dataSource);
  const script = scriptOf(input.sql);
  requireReach(workspace, row, widestClass(script.map(({ sql }) => statementKind(sql).class)));
  let statements;

  try {
    const handle = await openSource(row);

    statements = await handle.sqlScript(script, {
      reach: grantedReach(workspace, row),
      rowCap: input.limit,
      signal,
      timeoutMs: SQL_STATEMENT_TIMEOUT_MS,
    });
  } catch (error) {
    throw error instanceof SqlError ? scriptError(error, input.sql, script) : error;
  }

  if (statements.some(({ command }) => commandClass(command) === "schema")) {
    await syncAfterResponse(row);
  }

  const activityIds = await logBestEffort(
    workspace,
    [
      {
        body: {
          dataSource: { id: row.id, name: row.name },
          kind: "sql_executed",
          sql: input.sql,
          statements: statements.map(({ command, rowCount }) => ({ command, rowCount })),
        },
        objectId: null,
        recordId: null,
      },
    ],
    `the SQL run on ${row.name}`,
  );

  return { activityIds, statements };
};

/**
 * The plan of one statement. Plain EXPLAIN never runs it; ANALYZE does, so a statement that writes
 * needs what running it would (in a transaction that always rolls back).
 */
export const runSqlExplain = async (
  workspace: WorkspaceContext,
  input: SqlExplainInput,
  signal?: AbortSignal,
) => {
  const row = await requireDataSourceRef(db, workspace.workspaceId, input.dataSource);
  const script = scriptOf(input.sql);

  if (script.length > 1) {
    throw badRequest("Explain one statement at a time.");
  }

  const [statement] = script;
  const kind = statementKind(input.sql);

  if (statement === undefined || kind.verb.startsWith("EXPLAIN")) {
    throw badRequest("Write the statement without EXPLAIN: the plan is EXPLAIN's.");
  }

  const writes = kind.class !== "read";

  if (input.analyze || kind.class === "transaction") {
    requireReach(workspace, row, kind.class);
  }

  try {
    const handle = await openSource(row);

    const json = await handle.sqlPlan(statement.sql, {
      analyze: input.analyze,
      signal,
      timeoutMs: SQL_STATEMENT_TIMEOUT_MS,
      writes,
    });

    return planOf(json, input.analyze);
  } catch (error) {
    throw error instanceof SqlError ? sqlError(error, statement.sql) : error;
  }
};
