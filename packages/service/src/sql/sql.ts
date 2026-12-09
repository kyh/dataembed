import { ORPCError } from "@orpc/server";
import { errorLocation } from "@repo/contract/sql/error-location";
import type { SqlExplainInput, SqlQueryInput } from "@repo/contract/sql/sql-schema";
import { statementsOf } from "@repo/contract/sql/sql-statements";
import { statementKind } from "@repo/contract/sql/statement-kind";
import { db } from "@repo/db/drizzle-client";

import { openSource } from "../data-source/source-handle.ts";
import { badRequest } from "../errors.ts";
import { requireDataSourceRef } from "../object/metadata.ts";
import { SQL_STATEMENT_TIMEOUT_MS } from "../postgres/limits.ts";
import { SqlError } from "../postgres/sql-console.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { planOf } from "./plan.ts";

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

const READ_ONLY_REFUSAL =
  "SQL here only reads: change rows in a table or with a record action, and the schema with your own database tools.";

/**
 * The plan of one statement, in a READ ONLY transaction. Plain EXPLAIN never runs it; ANALYZE does,
 * so it times only a statement that reads.
 */
export const runSqlExplain = async (
  workspace: WorkspaceContext,
  input: SqlExplainInput,
  signal?: AbortSignal,
) => {
  const row = await requireDataSourceRef(db, workspace.workspaceId, input.dataSource);
  const script = statementsOf(input.sql);

  if (script.length === 0) {
    throw badRequest("There's no statement to explain: the SQL is only comments or blank.");
  }

  if (script.length > 1) {
    throw badRequest("Explain one statement at a time.");
  }

  const [statement] = script;
  const kind = statementKind(input.sql);

  if (statement === undefined || kind.verb.startsWith("EXPLAIN")) {
    throw badRequest("Write the statement without EXPLAIN: the plan is EXPLAIN's.");
  }

  if (kind.class === "transaction" || (input.analyze && kind.class !== "read")) {
    throw badRequest(READ_ONLY_REFUSAL);
  }

  try {
    const handle = await openSource(row);

    const json = await handle.sqlPlan(statement.sql, {
      analyze: input.analyze,
      signal,
      timeoutMs: SQL_STATEMENT_TIMEOUT_MS,
    });

    return planOf(json, input.analyze);
  } catch (error) {
    throw error instanceof SqlError ? sqlError(error, statement.sql) : error;
  }
};
