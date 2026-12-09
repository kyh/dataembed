import { openapi } from "@orpc/openapi";

import { access, AGENT_READ } from "../access.ts";
import { workspaceBase } from "../base.ts";
import {
  sqlAssistInput,
  sqlAssistResultSchema,
  sqlErrorData,
  sqlExplainInput,
  sqlExplainResultSchema,
  sqlQueryInput,
  sqlResultSchema,
} from "./sql-schema.ts";

const SQL_ERROR = { data: sqlErrorData, message: "The database refused the query" };

export const sqlContract = {
  assist: workspaceBase
    .meta(
      openapi({
        description:
          "Asks the workspace's model for SQL in the console: an edit of the selection or the tab by an instruction, a fix of a failed statement, or the text that continues it at the caret. Each call is AI use, metered like a thread.",
        summary: "Write SQL with AI",
      }),
      access({
        callers: "people",
        invalidates: ["ai.usage"],
        kind: "write",
        openWorld: true,
        reason: "Inline AI for a person typing in the SQL console.",
      }),
    )
    .input(sqlAssistInput)
    .output(sqlAssistResultSchema),

  explain: workspaceBase
    .errors({ SQL_ERROR })
    .meta(
      openapi({
        description:
          "The plan Postgres would run one statement with: its steps in order, with estimated cost and rows; analyze runs it to time each, for a statement that reads only.",
        summary: "Explain a SQL statement",
      }),
      access(AGENT_READ),
    )
    .input(sqlExplainInput)
    .output(sqlExplainResultSchema),

  query: workspaceBase
    .errors({ SQL_ERROR })
    .meta(
      openapi({
        description:
          "Runs one statement that reads (SELECT, WITH, VALUES, TABLE, EXPLAIN, SHOW) against a data source, in a READ ONLY transaction, for at most 30 s; raw SQL never writes: each object is a table of it. Answers each column's name and Postgres type and at most limit rows, values as Postgres writes them (timestamps in UTC); truncated: more rows matched, or values were cut. A refusal names the SQLSTATE, line and column.",
        summary: "Run a read-only SQL query",
      }),
      access(AGENT_READ),
    )
    .input(sqlQueryInput)
    .output(sqlResultSchema),
};
