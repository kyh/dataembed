import { z } from "zod";

import { AGENT_READ, agentWrite } from "../access.ts";
import { activityIdsSchema } from "../activity/activity-schema.ts";
import { workspaceProcedure } from "../base.ts";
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
  delete: workspaceProcedure({
    summary: "Delete a saved query",
    description:
      "Deletes the person's own saved query, or their own version of everyone's (which shows again). Undo brings it back.",
    access: agentWrite("write", SAVED_QUERY_READS, { destructive: true, forOneself: true }),
  })
    .input(savedQueryRefInput)
    .output(z.object({ activityIds: activityIdsSchema })),

  deleteForEveryone: workspaceProcedure({
    summary: "Delete a saved query for everyone",
    description: "Deletes a query saved for everyone, only when asked to. Undo brings it back.",
    access: agentWrite("admin", SAVED_QUERY_READS, { destructive: true }),
  })
    .input(savedQueryRefInput)
    .output(z.object({ activityIds: activityIdsSchema })),

  list: workspaceProcedure({
    summary: "List saved queries",
    description:
      "The SQL queries the person saved for themselves and those saved for everyone, by name: each one's text and data source.",
    access: AGENT_READ,
  }).output(z.object({ queries: z.array(savedQuerySchema) })),

  run: workspaceProcedure({
    summary: "Run a saved query",
    description:
      "Runs a saved query on its data source as sql_query does: read-only, for at most 30 s.",
    access: AGENT_READ,
  })
    .errors({
      SQL_ERROR: { data: sqlErrorData, message: "The database refused the query" },
    })
    .input(runSavedQueryInput)
    .output(sqlResultSchema),

  save: workspaceProcedure({
    summary: "Save a query",
    description:
      "Saves a query for the person only, the default: a new one, or with id a change to one (to everyone's, their own version over it).",
    access: agentWrite("write", SAVED_QUERY_READS, { forOneself: true }),
  })
    .input(saveQueryInput)
    .output(savedQueryWrittenSchema),

  saveForEveryone: workspaceProcedure({
    summary: "Save a query for everyone",
    description:
      "Saves a query for everyone, only when asked to: a new one, or with id a change to one, which replaces the person's own version of it.",
    access: agentWrite("admin", SAVED_QUERY_READS),
  })
    .input(saveQueryInput)
    .output(savedQueryWrittenSchema),
};
