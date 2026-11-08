/** Read-only SQL against a data source: the SQL console and `sql_query`. */
import { openapi } from "@orpc/openapi";

import { access } from "../access";
import { workspaceBase } from "../base";
import { sqlErrorData, sqlQueryInput, sqlResultSchema } from "./sql-schema";

export const sqlContract = {
  query: workspaceBase
    .errors({
      SQL_ERROR: {
        data: sqlErrorData,
        message: "The database refused the query",
      },
    })
    .meta(
      openapi({
        description:
          "Runs one SQL statement that reads (SELECT, WITH, VALUES, TABLE, EXPLAIN or SHOW) against a data source: each object is a table of its data source, as workspace_describe lists them. Answers the columns (name and Postgres type) and at most limit rows, every value as Postgres writes it as text (null for NULL; timestamps in UTC); truncated says more rows matched, or long values were cut. It runs in a read-only transaction that is always rolled back, for at most 30 seconds. A query the database refuses is SQL_ERROR with its message, SQLSTATE and position in the text.",
        summary: "Run a read-only SQL query",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .input(sqlQueryInput)
    .output(sqlResultSchema),
};
