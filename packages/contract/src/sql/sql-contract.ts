import { openapi } from "@orpc/openapi";

import { access, AGENT_READ } from "../access";
import { workspaceBase } from "../base";
import { SCHEMA_READS } from "../object/object-contract";
import {
  sqlAssistInput,
  sqlAssistResultSchema,
  sqlErrorData,
  sqlExecuteErrorData,
  sqlExecuteInput,
  sqlExecuteResultSchema,
  sqlExplainInput,
  sqlExplainResultSchema,
  sqlQueryInput,
  sqlResultSchema,
} from "./sql-schema";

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

  execute: workspaceBase
    .errors({
      SQL_ERROR: { data: sqlExecuteErrorData, message: "The database refused the statement" },
    })
    .meta(
      openapi({
        description:
          "Runs SQL that changes a data source, in one transaction, all or nothing, for at most 30 s. Changing rows needs write; anything else (CREATE, ALTER, DROP, TRUNCATE…) admin and a source that allows schema changes. Nothing undoes it: show the person the SQL first. Answers each statement's command, rows affected and rows returned; a refusal names the statement, SQLSTATE, line and column.",
        summary: "Run SQL that writes",
      }),
      access({
        callers: "agents",
        destructive: true,
        invalidates: [
          "activity",
          "dataSources",
          ...SCHEMA_READS,
          "plugins.listActions",
          "workspace.get",
        ],
        irreversible: true,
        kind: "write",
        scope: "write",
      }),
    )
    .input(sqlExecuteInput)
    .output(sqlExecuteResultSchema),

  explain: workspaceBase
    .errors({ SQL_ERROR })
    .meta(
      openapi({
        description:
          "The plan Postgres would run one statement with: its steps in order, with estimated cost and rows; analyze runs it to time each (a write rolls back, and needs write).",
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
          "Runs one statement that reads (SELECT, WITH, VALUES, TABLE, EXPLAIN, SHOW) against a data source, read-only, for at most 30 s: each object is a table of it. Answers each column's name and Postgres type and at most limit rows, values as Postgres writes them (timestamps in UTC); truncated: more rows matched, or values were cut. A refused query's error names the SQLSTATE, line and column.",
        summary: "Run a read-only SQL query",
      }),
      access(AGENT_READ),
    )
    .input(sqlQueryInput)
    .output(sqlResultSchema),
};
