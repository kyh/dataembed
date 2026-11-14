import { errorLocation } from "@repo/contract/sql/error-location";
import type { SqlQueryInput, SqlResult } from "@repo/contract/sql/sql-schema";
import { db } from "@repo/db/drizzle-client";
import { ORPCError } from "@orpc/server";

import { SQL_STATEMENT_TIMEOUT_MS } from "../datasource/limits";
import { SqlError } from "../datasource/sql-console";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { requireDataSourceRef } from "./metadata";
import { openSource } from "./sources";

/** A source that counts bytes (SQL_ASCII) can put a position past the text: no line holds it. */
const whereOf = (sql: string, position: number) => {
  const location = errorLocation(sql, position);
  return location
    ? `at line ${location.line}, column ${location.column + 1}`
    : `at character ${position}`;
};

/** Agents see the message alone and can't count characters: it names the line and column. */
const sqlError = (error: SqlError, sql: string) =>
  new ORPCError("SQL_ERROR", {
    cause: error,
    data: { code: error.code, position: error.position },
    message: `${error.message} (SQLSTATE ${error.code}${error.position === null ? "" : `, ${whereOf(sql, error.position)}`})`,
  });

export const runSqlQuery = async (
  workspace: WorkspaceContext,
  input: SqlQueryInput,
): Promise<SqlResult> => {
  const row = await requireDataSourceRef(db, workspace.organizationId, input.dataSource);
  try {
    const handle = await openSource(row);
    return await handle.sql(input.sql, {
      rowCap: input.limit,
      timeoutMs: SQL_STATEMENT_TIMEOUT_MS,
    });
  } catch (error) {
    throw error instanceof SqlError ? sqlError(error, input.sql) : error;
  }
};
