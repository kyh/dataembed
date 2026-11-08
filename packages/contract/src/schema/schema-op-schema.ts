/**
 * Schema changes in a data source (`schema.preview`, `schema.change`): columns added to an
 * object's table, or a new table with its columns. One list of columns for both, so a tool's
 * schema names a column's shape once. Client-safe.
 */
import { z } from "zod";

import {
  attributeConfigInputSchema,
  attributeSchema,
  attributeTypeSchema,
} from "../crm/attribute-schema";
import { objectRefSchema } from "../crm/ref-schema";
import { dataSourceRefInput } from "../data-source/data-source-schema";
import { crmObjectSchema } from "../object/object-schema";

/** The longest name Postgres keeps whole (`NAMEDATALEN` - 1). */
const MAX_SQL_NAME_LENGTH = 63;
const SQL_NAME = /^[a-z_][a-z0-9_]*$/u;
/** Columns every table has already, which no column of ours may be called. */
const SYSTEM_COLUMNS: ReadonlySet<string> = new Set([
  "cmax",
  "cmin",
  "ctid",
  "tableoid",
  "xmax",
  "xmin",
]);

/** A name dataembed gives a table or column: lowercase, so nobody has to quote it in SQL. */
export const sqlNameSchema = z
  .string()
  .max(MAX_SQL_NAME_LENGTH, `Keep it to ${MAX_SQL_NAME_LENGTH} characters.`)
  .regex(SQL_NAME, "Use lowercase letters, digits and _, starting with a letter or _.");

export const columnNameSchema = sqlNameSchema.refine(
  (name) => !SYSTEM_COLUMNS.has(name),
  "Postgres keeps that name for a column of its own.",
);

/** The SQL name a label suggests (`"Deal stage"` → `deal_stage`), or "" when it has no letter. */
export const toSqlName = (label: string) => {
  const name = label
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "_")
    .replaceAll(/^_+|_+$/gu, "")
    .slice(0, MAX_SQL_NAME_LENGTH);
  return /^[0-9]/u.test(name) ? `_${name}`.slice(0, MAX_SQL_NAME_LENGTH) : name;
};

/** Columns every new table starts with: its key, and when each row was made. */
export const NEW_TABLE_COLUMNS = ["id", "created_at"] as const;

export const newColumnSchema = z.object({
  config: attributeConfigInputSchema
    .pick({ currency: true, max: true, options: true, reference: true })
    .default({})
    .describe("A select needs options (its CHECK list); a record_reference reference"),
  label: z.string().trim().min(1).max(80).optional().describe("Field name (default: from name)"),
  name: columnNameSchema.describe("Column name"),
  type: attributeTypeSchema.describe("Field type (not json)"),
});
export type NewColumn = z.infer<typeof newColumnSchema>;

/** Where the columns go: an object's table, or a new table. */
export const schemaTargetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("object"),
    object: objectRefSchema.describe("The object whose table gets the columns"),
  }),
  z.object({
    dataSource: dataSourceRefInput.shape.dataSource,
    kind: z.literal("newTable"),
    label: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe("Object name (default: from table)"),
    schema: z
      .string()
      .min(1)
      .max(MAX_SQL_NAME_LENGTH)
      .default("public")
      .describe("One of the data source's schemas"),
    table: sqlNameSchema.describe("Table name"),
  }),
]);
export type SchemaTarget = z.infer<typeof schemaTargetSchema>;

/** Columns one change adds at most. */
export const MAX_NEW_COLUMNS = 50;

export const schemaChangeInput = z.object({
  columns: z
    .array(newColumnSchema)
    .max(MAX_NEW_COLUMNS)
    .default([])
    .describe(
      "Nullable columns: at least one for an object; a new table has id and created_at too",
    ),
  target: schemaTargetSchema,
});
export type SchemaChangeInput = z.infer<typeof schemaChangeInput>;

export const schemaPreviewSchema = z.object({
  /** Why applying it would be refused now (the source doesn't allow schema changes), or null. */
  refusal: z.string().nullable(),
  /** The statements applying it runs, in order, in one transaction. */
  statements: z.array(z.string()),
});
export type SchemaPreview = z.infer<typeof schemaPreviewSchema>;

export const schemaChangeResultSchema = z.object({
  /** The fields of the columns added, in order. */
  attributes: z.array(attributeSchema),
  /** The object whose table took the columns, or the new table's. */
  object: crmObjectSchema,
});
export type SchemaChangeResult = z.infer<typeof schemaChangeResultSchema>;
