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
          "Runs one statement that reads (SELECT, WITH, VALUES, TABLE, EXPLAIN, SHOW) against a data source, read-only, for at most 30 s: each object is a table of it. Answers each column's name and Postgres type and at most limit rows, values as Postgres writes them (timestamps in UTC); truncated: more rows matched, or values were cut. A refused query is SQL_ERROR: its message names the SQLSTATE, line and column; data.position counts characters from 1.",
        summary: "Run a read-only SQL query",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .input(sqlQueryInput)
    .output(sqlResultSchema),
};
