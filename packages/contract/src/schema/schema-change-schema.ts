import { z } from "zod";

import { dataSourceRefInput } from "../data-source/data-source-schema.ts";
import { identifierSchema } from "../data-source/postgres-connection.ts";
import { fieldConfigInputSchema, fieldSchema, fieldTypeSchema } from "../field/field-schema.ts";
import { objectRefSchema } from "../object/object-ref.ts";
import { crmObjectSchema, updateFieldInput, updateObjectInput } from "../object/object-schema.ts";
import { asciiSlug } from "../text.ts";

/** Postgres's `NAMEDATALEN` - 1: it cuts longer names. */
export const MAX_SQL_NAME_LENGTH = 63;
const SQL_NAME = /^[a-z_][a-z0-9_]*$/u;

const SYSTEM_COLUMNS: ReadonlySet<string> = new Set([
  "cmax",
  "cmin",
  "ctid",
  "tableoid",
  "xmax",
  "xmin",
]);

/** Lowercase, so nobody has to quote it in SQL. */
export const sqlNameSchema = z
  .string()
  .max(MAX_SQL_NAME_LENGTH, `Keep it to ${MAX_SQL_NAME_LENGTH} characters.`)
  .regex(SQL_NAME, "Use lowercase letters, digits and _, starting with a letter or _.");

export const columnNameSchema = sqlNameSchema.refine(
  (name) => !SYSTEM_COLUMNS.has(name),
  "Postgres keeps that name for a column of its own.",
);

export const toSqlName = (label: string) => {
  const name = asciiSlug(label, "_").slice(0, MAX_SQL_NAME_LENGTH);

  return /^[0-9]/u.test(name) ? `_${name}`.slice(0, MAX_SQL_NAME_LENGTH) : name;
};

export const NEW_TABLE_COLUMNS = ["id", "created_at"] as const;

export const newColumnSchema = z.object({
  config: fieldConfigInputSchema
    .pick({ currency: true, max: true, options: true, reference: true })
    .default({})
    .describe("A select needs options (its CHECK list); a record_reference reference"),
  label: updateFieldInput.shape.label.describe("Field name (default: from name)"),
  name: columnNameSchema.describe("Column name"),
  type: fieldTypeSchema.describe("Field type (not json)"),
});

export type NewColumn = z.infer<typeof newColumnSchema>;

const schemaTargetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("object"),
    object: objectRefSchema.describe("The object whose table gets the columns"),
  }),
  z.object({
    dataSource: dataSourceRefInput.shape.dataSource,
    kind: z.literal("newTable"),
    label: updateObjectInput.shape.labelPlural.describe("Object name (default: from table)"),
    schema: identifierSchema.default("public").describe("One of the data source's schemas"),
    table: sqlNameSchema.describe("Table name"),
  }),
]);

export type SchemaTarget = z.infer<typeof schemaTargetSchema>;

export const MAX_NEW_COLUMNS = 50;

export const changeSchemaInput = z.object({
  columns: z
    .array(newColumnSchema)
    .max(MAX_NEW_COLUMNS)
    .default([])
    .describe(
      "Nullable columns: at least one for an object; a new table has id and created_at too",
    ),
  target: schemaTargetSchema.describe(
    "Where the columns go: an object's table (kind object), or a new table (kind newTable)",
  ),
});

export type ChangeSchemaInput = z.infer<typeof changeSchemaInput>;

export const schemaPreviewSchema = z.object({
  refusal: z.string().nullable(),
  /** Run in order, in one transaction. */
  statements: z.array(z.string()),
});

export type SchemaPreview = z.infer<typeof schemaPreviewSchema>;

export const schemaChangeResultSchema = z.object({
  fields: z.array(fieldSchema),
  object: crmObjectSchema,
});

export type SchemaChangeResult = z.infer<typeof schemaChangeResultSchema>;
