import { z } from "zod";

import { activityIdsSchema } from "../activity/activity-schema.ts";
import { dataSourceRefInput } from "../data-source/data-source-schema.ts";
import type { LayerValues } from "../layer/layer-schema.ts";
import { audienceSchema } from "../layer/layer-schema.ts";
import { keyedPath, keyOf } from "../layer/layers.ts";
import { sqlQueryInput } from "../sql/sql-schema.ts";

/** Each person's, and everyone's: a layer holds at most this many. */
export const MAX_SAVED_QUERIES = 200;

const SAVED_QUERY_PATH = "query";

export const savedQueryPath = (id: string) => keyedPath(SAVED_QUERY_PATH, id);

const savedQueryIdSchema = z.uuid().describe("A saved query's id, as saved_queries_list lists it");

const savedQueryNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .describe("What the saved query is called");

const storedSavedQuerySchema = z.object({
  dataSource: z.uuid(),
  name: savedQueryNameSchema,
  sql: sqlQueryInput.shape.sql,
});

export const savedQuerySchema = storedSavedQuerySchema.extend({
  dataSource: z.string().describe("The data source it runs on"),
  id: z.uuid(),
  overridesEveryone: z
    .boolean()
    .describe("The person's own version over everyone's: deleting it shows everyone's again"),
  source: audienceSchema.describe("me: the person's own; everyone: saved for everyone"),
});

export type SavedQuery = z.infer<typeof savedQuerySchema>;

/** The saved queries layered values hold, by name; a value that no longer parses is left out. */
export const savedQueriesOf = (values: LayerValues) =>
  Object.entries(values).flatMap(([path, value]) => {
    const id = keyOf(path, SAVED_QUERY_PATH);
    const query = storedSavedQuerySchema.safeParse(value);

    return id !== null && query.success ? [{ id, query: query.data }] : [];
  });

export const savedQueryRefInput = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe("A saved query's id or name, as saved_queries_list lists it"),
});

export const saveQueryInput = dataSourceRefInput.extend({
  id: savedQueryIdSchema.optional().describe("Change this saved query; omit to save a new one"),
  name: savedQueryNameSchema,
  sql: sqlQueryInput.shape.sql,
});

export type SaveQueryInput = z.infer<typeof saveQueryInput>;

export const runSavedQueryInput = savedQueryRefInput.extend({
  limit: sqlQueryInput.shape.limit,
});

export const savedQueryWrittenSchema = z.object({
  activityIds: activityIdsSchema,
  query: savedQuerySchema,
});
