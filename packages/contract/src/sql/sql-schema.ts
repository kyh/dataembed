import { z } from "zod";

import { dataSourceRefInput } from "../data-source/data-source-schema";

export const MAX_SQL_ROWS = 1000;
export const DEFAULT_SQL_ROWS = 200;

export const sqlQueryInput = dataSourceRefInput.extend({
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_SQL_ROWS)
    .default(DEFAULT_SQL_ROWS)
    .describe(`Rows to return at most (at most ${MAX_SQL_ROWS})`),
  sql: z
    .string()
    .min(1)
    .max(100_000)
    .describe("One statement that reads: SELECT, WITH, VALUES, TABLE, EXPLAIN or SHOW"),
});
export type SqlQueryInput = z.infer<typeof sqlQueryInput>;

export const sqlColumnSchema = z.object({ name: z.string(), type: z.string() });
export type SqlColumn = z.infer<typeof sqlColumnSchema>;

export const sqlResultSchema = z.object({
  columns: z.array(sqlColumnSchema),
  durationMs: z.number(),
  /** Postgres's text output; null for NULL. */
  rows: z.array(z.array(z.string().nullable())),
  /** Or values were cut to fit: one holds at most 10,000 characters, a result about 2 million. */
  truncated: z.boolean(),
});
export type SqlResult = z.infer<typeof sqlResultSchema>;

/** `position` counts characters from 1, when the server says. */
export const sqlErrorData = z.object({
  code: z.string(),
  position: z.number().int().positive().nullable(),
});
export type SqlErrorData = z.infer<typeof sqlErrorData>;
