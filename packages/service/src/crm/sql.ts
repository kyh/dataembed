import type { SqlQueryInput, SqlResult } from "@repo/contract/sql/sql-schema";
import { db } from "@repo/db/drizzle-client";
import { ORPCError } from "@orpc/server";

import { SQL_STATEMENT_TIMEOUT_MS, SqlError } from "../datasource/sql-console";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { requireDataSourceRef } from "./metadata";
import { openSource } from "./sources";

/** The message names the SQLSTATE and position too: agents see the message alone. */
const sqlError = (error: SqlError) =>
  new ORPCError("SQL_ERROR", {
    cause: error,
    data: { code: error.code, position: error.position },
    message: `${error.message} (SQLSTATE ${error.code}${error.position === null ? "" : `, at character ${error.position}`})`,
  });

export const runSqlQuery = async (
  workspace: WorkspaceContext,
  input: SqlQueryInput,
): Promise<SqlResult> => {
  const row = await requireDataSourceRef(db, workspace.organizationId, input.dataSource);
  try {
    return await openSource(row).sql(input.sql, {
      rowCap: input.limit,
      timeoutMs: SQL_STATEMENT_TIMEOUT_MS,
    });
  } catch (error) {
    throw error instanceof SqlError ? sqlError(error) : error;
  }
};
