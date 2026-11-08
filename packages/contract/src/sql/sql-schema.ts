/** Read-only SQL against a data source: what a query takes and what it answers. Client-safe. */
import { z } from "zod";

import { dataSourceRefInput } from "../data-source/data-source-schema";

/** Rows a query returns at most. */
export const MAX_SQL_ROWS = 1000;
/** Rows a query returns unless it asks for another number. */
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

/** A result's column: its name, and its type as Postgres names it (`numeric(10,2)`, `text[]`). */
export const sqlColumnSchema = z.object({ name: z.string(), type: z.string() });
export type SqlColumn = z.infer<typeof sqlColumnSchema>;

export const sqlResultSchema = z.object({
  columns: z.array(sqlColumnSchema),
  /** How long the statement took, in milliseconds. */
  durationMs: z.number(),
  /** Each row's values as Postgres writes them as text (null for NULL), in column order. */
  rows: z.array(z.array(z.string().nullable())),
  /**
   * More rows matched than `limit`, or values were cut to fit: a value holds at most 10,000
   * characters, a result about 2 million.
   */
  truncated: z.boolean(),
});
export type SqlResult = z.infer<typeof sqlResultSchema>;

/**
 * The data of a SQL_ERROR: the SQLSTATE (`42703`: an unknown column), and where in the query's
 * text the error is (characters, from 1), when the server says.
 */
export const sqlErrorData = z.object({
  code: z.string(),
  position: z.number().int().positive().nullable(),
});
export type SqlErrorData = z.infer<typeof sqlErrorData>;
