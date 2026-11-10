// One list of columns for both targets, so a tool's schema names a column's shape once.
import { z } from "zod";

import {
  attributeConfigInputSchema,
  attributeSchema,
  attributeTypeSchema,
} from "../crm/attribute-schema";
import { objectRefSchema } from "../crm/ref-schema";
import { dataSourceRefInput } from "../data-source/data-source-schema";
import { crmObjectSchema } from "../object/object-schema";

/** Postgres's `NAMEDATALEN` - 1: it cuts longer names. */
export const MAX_SQL_NAME_LENGTH = 63;
/** A new field's or object's name, as the field and object forms take it. */
export const MAX_LABEL_LENGTH = 80;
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
  const name = label
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "_")
    .replaceAll(/^_+|_+$/gu, "")
    .slice(0, MAX_SQL_NAME_LENGTH);
  return /^[0-9]/u.test(name) ? `_${name}`.slice(0, MAX_SQL_NAME_LENGTH) : name;
};

export const NEW_TABLE_COLUMNS = ["id", "created_at"] as const;

export const newColumnSchema = z.object({
  config: attributeConfigInputSchema
    .pick({ currency: true, max: true, options: true, reference: true })
    .default({})
    .describe("A select needs options (its CHECK list); a record_reference reference"),
  label: z
    .string()
    .trim()
    .min(1)
    .max(MAX_LABEL_LENGTH)
    .optional()
    .describe("Field name (default: from name)"),
  name: columnNameSchema.describe("Column name"),
  type: attributeTypeSchema.describe("Field type (not json)"),
});
export type NewColumn = z.infer<typeof newColumnSchema>;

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
      .max(MAX_LABEL_LENGTH)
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
  refusal: z.string().nullable(),
  /** Run in order, in one transaction. */
  statements: z.array(z.string()),
});
export type SchemaPreview = z.infer<typeof schemaPreviewSchema>;

export const schemaChangeResultSchema = z.object({
  attributes: z.array(attributeSchema),
  object: crmObjectSchema,
});
export type SchemaChangeResult = z.infer<typeof schemaChangeResultSchema>;
