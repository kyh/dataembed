import { z } from "zod";

import { dataSourceRefInput } from "../data-source/data-source-schema.ts";
import { identifierSchema } from "../data-source/postgres-connection.ts";
import { objectRefSchema } from "../object/object-ref.ts";

/** `replace` drops the target's tables of those names first; `into_empty` refuses if one exists. */
export const TABLE_COPY_MODES = ["into_empty", "replace"] as const;

const tableCopyModeSchema = z.enum(TABLE_COPY_MODES);

export type TableCopyMode = z.infer<typeof tableCopyModeSchema>;

/** As stored: `interrupted` is read from a running copy whose runner went silent, never stored. */
export const STORED_TABLE_COPY_STATES = ["running", "succeeded", "failed"] as const;

const tableCopyStateSchema = z.enum([...STORED_TABLE_COPY_STATES, "interrupted"]);

const MAX_COPIED_TABLES = 100;

const copySelectionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("tables"),
    objects: z
      .array(objectRefSchema)
      .min(1)
      .max(MAX_COPIED_TABLES)
      .describe("Objects of the source data source"),
  }),
  z.object({
    kind: z.literal("schema"),
    schema: identifierSchema.describe("Every table of this schema of the source"),
  }),
]);

export const createTableCopyInput = z.object({
  dataSource: dataSourceRefInput.shape.dataSource.describe("The data source copied from"),
  mode: tableCopyModeSchema.describe(
    "into_empty refuses if the target has a table of the same name; replace drops it first",
  ),
  select: copySelectionSchema.describe("What to copy: some tables, or a whole schema"),
  target: dataSourceRefInput.shape.dataSource.describe(
    "The Postgres data source copied to; its access must allow schema changes",
  ),
  targetSchema: identifierSchema.describe("One of the target's schemas"),
});

export type CreateTableCopyInput = z.infer<typeof createTableCopyInput>;

export const plannedCopySchema = z.object({
  /** Why it would be refused now, else null. */
  refusal: z.string().nullable(),
  tables: z.array(
    z.object({
      approxRows: z.number().nullable(),
      from: z.string(),
      /** The target has a table of that name now: replace drops it, into_empty refuses. */
      replaces: z.boolean(),
      to: z.string(),
    }),
  ),
});

export const tableCopySchema = z.object({
  error: z.string().nullable(),
  finishedAt: z.string().nullable(),
  from: z.object({ id: z.string(), name: z.string() }),
  id: z.string(),
  mode: tableCopyModeSchema,
  startedAt: z.string(),
  state: tableCopyStateSchema,
  tables: z.array(
    z.object({
      /** Rows copied so far; null before it starts. */
      rows: z.number().nullable(),
      /** Foreign keys to tables left out of the copy, which it doesn't make. */
      skippedForeignKeys: z.array(z.string()),
      from: z.string(),
      to: z.string(),
    }),
  ),
  to: z.object({ id: z.string(), name: z.string() }),
});

export type TableCopy = z.infer<typeof tableCopySchema>;

export const tableCopyRefInput = z.object({ tableCopyId: z.uuid().describe("The copy's id") });
