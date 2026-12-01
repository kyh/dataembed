import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access.ts";
import { activityIdsSchema } from "../activity/activity-schema.ts";
import { workspaceBase } from "../base.ts";
import { sqlErrorData, sqlResultSchema } from "../sql/sql-schema.ts";
import {
  runSavedQueryInput,
  savedQueryRefInput,
  savedQuerySchema,
  savedQueryWrittenSchema,
  saveQueryInput,
} from "./saved-query-schema.ts";

const SAVED_QUERY_READS = ["savedQueries", "activity"] as const;

export const savedQueryContract = {
  delete: workspaceBase
    .meta(
      openapi({
        description:
          "Deletes the person's own saved query, or their own version of everyone's (which shows again). Undo brings it back.",
        summary: "Delete a saved query",
      }),
      access({
        callers: "agents",
        destructive: true,
        forOneself: true,
        invalidates: SAVED_QUERY_READS,
        kind: "write",
        scope: "write",
      }),
    )
    .input(savedQueryRefInput)
    .output(z.object({ activityIds: activityIdsSchema })),

  deleteForEveryone: workspaceBase
    .meta(
      openapi({
        description: "Deletes a query saved for everyone, only when asked to. Undo brings it back.",
        summary: "Delete a saved query for everyone",
      }),
      access({
        callers: "agents",
        destructive: true,
        invalidates: SAVED_QUERY_READS,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(savedQueryRefInput)
    .output(z.object({ activityIds: activityIdsSchema })),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The SQL queries the person saved for themselves and those saved for everyone, by name: each one's text and data source.",
        summary: "List saved queries",
      }),
      access(AGENT_READ),
    )
    .output(z.object({ queries: z.array(savedQuerySchema) })),

  run: workspaceBase
    .errors({
      SQL_ERROR: { data: sqlErrorData, message: "The database refused the query" },
    })
    .meta(
      openapi({
        description:
          "Runs a saved query on its data source as sql_query does: read-only, for at most 30 s.",
        summary: "Run a saved query",
      }),
      access(AGENT_READ),
    )
    .input(runSavedQueryInput)
    .output(sqlResultSchema),

  save: workspaceBase
    .meta(
      openapi({
        description:
          "Saves a query for the person only, the default: a new one, or with id a change to one (to everyone's, their own version over it).",
        summary: "Save a query",
      }),
      access({
        callers: "agents",
        forOneself: true,
        invalidates: SAVED_QUERY_READS,
        kind: "write",
        scope: "write",
      }),
    )
    .input(saveQueryInput)
    .output(savedQueryWrittenSchema),

  saveForEveryone: workspaceBase
    .meta(
      openapi({
        description:
          "Saves a query for everyone, only when asked to: a new one, or with id a change to one, which replaces the person's own version of it.",
        summary: "Save a query for everyone",
      }),
      access({
        callers: "agents",
        invalidates: SAVED_QUERY_READS,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(saveQueryInput)
    .output(savedQueryWrittenSchema),
};
