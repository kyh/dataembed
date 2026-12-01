import { z } from "zod";

import { objectRefSchema } from "../object/object-ref.ts";
import { crmObjectSchema } from "../object/object-schema.ts";
import { columnNameSchema, MAX_SQL_NAME_LENGTH, sqlNameSchema } from "./schema-change-schema.ts";

/** Types a column can be changed to; each converts with a cast of the old value. */
export const ALTER_COLUMN_TYPES = [
  "text",
  "varchar",
  "smallint",
  "integer",
  "bigint",
  "numeric",
  "real",
  "double precision",
  "boolean",
  "date",
  "time",
  "timestamp",
  "timestamptz",
  "interval",
  "uuid",
  "json",
  "jsonb",
  "bytea",
  "inet",
] as const;

const alterColumnTypeSchema = z.enum(ALTER_COLUMN_TYPES);

export type AlterColumnType = z.infer<typeof alterColumnTypeSchema>;

export const INDEX_METHODS = ["btree", "hash", "gin", "gist", "brin", "spgist"] as const;

const indexMethodSchema = z.enum(INDEX_METHODS);

export type IndexMethod = z.infer<typeof indexMethodSchema>;

export const REFERENTIAL_ACTIONS = [
  "no_action",
  "restrict",
  "cascade",
  "set_null",
  "set_default",
] as const;

const referentialActionSchema = z.enum(REFERENTIAL_ACTIONS);

export type ReferentialAction = z.infer<typeof referentialActionSchema>;

const MAX_EXPRESSION_LENGTH = 2000;

const MAX_INDEX_COLUMNS = 32;

const existingNameSchema = z.string().min(1).max(MAX_SQL_NAME_LENGTH);

const columnRef = existingNameSchema.describe("A column of the table, by its name");

const columnsSchema = z.array(columnRef).min(1).max(MAX_INDEX_COLUMNS);

const sqlExpressionSchema = z.string().trim().min(1).max(MAX_EXPRESSION_LENGTH);

const newName = sqlNameSchema.optional().describe("Default: from the table and columns");

const schemaAlterOpSchema = z.discriminatedUnion("op", [
  z.object({ column: columnRef, op: z.literal("dropColumn") }),
  z.object({
    column: columnRef,
    op: z.literal("renameColumn"),
    to: columnNameSchema.describe("The new name"),
  }),
  z.object({
    array: z.boolean().default(false).describe("An array of the type"),
    column: columnRef,
    op: z.literal("setColumnType"),
    type: alterColumnTypeSchema.describe("Converted with a cast of each value"),
  }),
  z.object({
    column: columnRef,
    nullable: z.boolean().describe("false adds NOT NULL"),
    op: z.literal("setNullable"),
  }),
  z.object({
    column: columnRef,
    default: sqlExpressionSchema.nullable().describe("An SQL expression; null drops it"),
    op: z.literal("setDefault"),
  }),
  z.object({
    cascade: z.boolean().default(false).describe("Also drop what depends on it"),
    op: z.literal("dropTable"),
  }),
  z.object({ op: z.literal("renameTable"), to: sqlNameSchema.describe("The new name") }),
  z.object({
    columns: columnsSchema.describe("The indexed columns, in order"),
    method: indexMethodSchema.default("btree").describe("The index type"),
    name: newName,
    op: z.literal("createIndex"),
    unique: z.boolean().default(false).describe("Refuse duplicate values"),
    where: sqlExpressionSchema.optional().describe("A partial index's predicate"),
  }),
  z.object({ name: existingNameSchema.describe("The index's name"), op: z.literal("dropIndex") }),
  z.object({
    columns: columnsSchema.describe("This table's columns, in order"),
    name: newName,
    onDelete: referentialActionSchema
      .default("no_action")
      .describe("When the referenced row is deleted"),
    onUpdate: referentialActionSchema
      .default("no_action")
      .describe("When the referenced key changes"),
    op: z.literal("addForeignKey"),
    references: z
      .object({
        columns: columnsSchema.describe("Its key or unique columns, in order"),
        object: objectRefSchema.describe("The object whose table it points at"),
      })
      .describe("What the key points at"),
  }),
  z.object({
    columns: columnsSchema.describe("Columns unique together"),
    name: newName,
    op: z.literal("addUnique"),
  }),
  z.object({
    expression: sqlExpressionSchema.describe("An SQL condition every row must meet"),
    name: newName,
    op: z.literal("addCheck"),
  }),
  z.object({
    name: existingNameSchema.describe("The constraint's name"),
    op: z.literal("dropConstraint"),
  }),
  z.object({
    after: z.string().min(1).max(MAX_SQL_NAME_LENGTH).optional().describe("Default: last"),
    column: columnRef.describe("A column of the enum type"),
    op: z.literal("addEnumValue"),
    value: z.string().min(1).max(MAX_SQL_NAME_LENGTH).describe("The new value"),
  }),
  z.object({
    column: columnRef.describe("A column of the enum type"),
    from: z.string().min(1).max(MAX_SQL_NAME_LENGTH).describe("The current value"),
    op: z.literal("renameEnumValue"),
    to: z.string().min(1).max(MAX_SQL_NAME_LENGTH).describe("Its new name"),
  }),
  z.object({
    enabled: z.boolean().describe("true turns the trigger on, false off"),
    name: existingNameSchema.describe("The trigger's name"),
    op: z.literal("setTrigger"),
  }),
  z.object({
    enabled: z.boolean().describe("true turns row-level security on, false off"),
    op: z.literal("setRowLevelSecurity"),
  }),
]);

export type SchemaAlterOp = z.infer<typeof schemaAlterOpSchema>;

const MAX_ALTER_OPS = 20;

export const schemaAlterInput = z.object({
  object: objectRefSchema.describe("The object whose table changes"),
  ops: z
    .array(schemaAlterOpSchema)
    .min(1)
    .max(MAX_ALTER_OPS)
    .describe("In order, in one transaction; dropTable or renameTable only last"),
});

export type SchemaAlterInput = z.infer<typeof schemaAlterInput>;

export const schemaAlterResultSchema = z.object({
  object: crmObjectSchema,
  statements: z.array(z.string()),
});

const NO_SEMICOLON = /;/u;
const COMMENT = /--|\/\*/u;

const outsideQuotes = (expression: string) => {
  let plain = "";
  let quote: string | null = null;

  for (const char of expression) {
    if (quote === null && (char === "'" || char === '"')) {
      quote = char;
    } else if (char === quote) {
      quote = null;
    } else if (quote === null) {
      plain += char;
    }
  }

  return quote === null ? plain : null;
};

const balanced = (plain: string) => {
  let depth = 0;

  for (const char of plain) {
    depth += char === "(" ? 1 : 0;
    depth -= char === ")" ? 1 : 0;

    if (depth < 0) {
      return false;
    }
  }

  return depth === 0;
};

/** Why `expression` isn't one SQL expression that stays inside its clause, or null. */
export const expressionProblem = (expression: string) => {
  const plain = outsideQuotes(expression);

  if (plain === null) {
    return "A quote in the expression is never closed.";
  }

  if (NO_SEMICOLON.test(plain) || COMMENT.test(plain)) {
    return "An expression can't hold a semicolon or a comment: it's one expression, not statements.";
  }

  return balanced(plain) ? null : "The expression's parentheses don't balance.";
};
