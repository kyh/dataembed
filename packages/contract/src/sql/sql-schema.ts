import { z } from "zod";

import { dataSourceRefInput } from "../data-source/data-source-schema.ts";

export const MAX_SQL_ROWS = 1000;
const DEFAULT_SQL_ROWS = 200;

const MAX_SQL_PARAMS = 20;

export const sqlQueryInput = dataSourceRefInput.extend({
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_SQL_ROWS)
    .default(DEFAULT_SQL_ROWS)
    .describe(`Rows to return at most (at most ${MAX_SQL_ROWS})`),
  params: z
    .array(z.string().nullable())
    .max(MAX_SQL_PARAMS)
    .optional()
    .describe("Text for $1, $2…; cast it ($1::date)"),
  sql: z
    .string()
    .min(1)
    .max(100_000)
    .describe("One statement that reads: SELECT, WITH, VALUES, TABLE, EXPLAIN or SHOW"),
});

export type SqlQueryInput = z.infer<typeof sqlQueryInput>;

const sqlColumnSchema = z.object({ name: z.string(), type: z.string() });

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

export const sqlExplainInput = dataSourceRefInput.extend({
  analyze: z
    .boolean()
    .default(false)
    .describe("Run it to time each step (EXPLAIN ANALYZE); only a statement that reads"),
  sql: z.string().min(1).max(100_000).describe("One statement, without EXPLAIN"),
});

export type SqlExplainInput = z.infer<typeof sqlExplainInput>;

const planNodeSchema = z.object({
  actual: z
    .object({
      loops: z.number(),
      rows: z.number(),
      startupMs: z.number(),
      totalMs: z.number(),
    })
    .nullable()
    .describe("Measured by ANALYZE, per loop, as Postgres reports them"),
  depth: z
    .number()
    .int()
    .nonnegative()
    .describe("0 for the plan's root; a step's children follow it, one deeper"),
  details: z
    .array(z.object({ name: z.string(), value: z.string() }))
    .describe("What else Postgres says of the step (Filter, Index Cond, Sort Key…), as text"),
  nodeType: z.string(),
  planRows: z.number(),
  planWidth: z.number(),
  relation: z.string().nullable().describe("The table or index it reads, and its alias"),
  startupCost: z.number(),
  totalCost: z.number(),
});

export type PlanNode = z.infer<typeof planNodeSchema>;

export const sqlExplainResultSchema = z.object({
  analyzed: z.boolean(),
  executionMs: z.number().nullable(),
  /** The plan's steps in order, each followed by its children. */
  nodes: z.array(planNodeSchema),
  planningMs: z.number().nullable(),
});

export type SqlExplainResult = z.infer<typeof sqlExplainResultSchema>;

const sqlAssistTaskSchema = z.discriminatedUnion("kind", [
  z.object({
    instruction: z.string().trim().min(1).max(2000),
    kind: z.literal("edit"),
    sql: z.string().max(20_000),
  }),
  z.object({
    error: z.string().min(1).max(2000),
    kind: z.literal("fix"),
    sql: z.string().min(1).max(20_000),
  }),
  z.object({
    after: z.string().max(4000),
    before: z.string().max(8000),
    kind: z.literal("complete"),
  }),
]);

export type SqlAssistTask = z.infer<typeof sqlAssistTaskSchema>;

export const sqlAssistInput = dataSourceRefInput.extend({ task: sqlAssistTaskSchema });

export type SqlAssistInput = z.infer<typeof sqlAssistInput>;

export const sqlAssistResultSchema = z.object({ sql: z.string() });
