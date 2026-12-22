import { z } from "zod";

import { fieldRefSchema } from "../field/field-ref.ts";
import { fieldConfigPatchSchema, fieldSchema, fieldTypeSchema } from "../field/field-schema.ts";
import { objectIconSchema } from "../icon.ts";
import { formatCount } from "../text.ts";
import { viewSchema } from "../view/view-schema.ts";
import { objectRefSchema } from "./object-ref.ts";

export const recordWriteSchema = z.enum(["create", "update", "delete"]);

export type RecordWrite = z.infer<typeof recordWriteSchema>;

/**
 * Checked in this order, and each refuses every write: the table is gone; Postgres or dataembed
 * never writes this relation kind (foreign table, materialized view); the source is read-only; the
 * database grants no write at all (not_permitted); the object has no key. Past them, each write the
 * database doesn't grant is refused as not_permitted, with one message naming every refused write.
 * So all refused writes of an object share one {reason, message}.
 */
export const WRITE_REFUSAL_REASONS = [
  "table_missing",
  "relation_read_only",
  "source_read_only",
  "not_permitted",
  "no_key",
  "read_scope",
] as const;

const writeRefusalSchema = z.object({
  message: z.string(),
  reason: z.enum(WRITE_REFUSAL_REASONS),
});

export type WriteRefusal = z.infer<typeof writeRefusalSchema>;

const writeAccessSchema = z.discriminatedUnion("allowed", [
  z.object({ allowed: z.literal(true) }),
  writeRefusalSchema.extend({ allowed: z.literal(false) }),
]);

export type WriteAccess = z.infer<typeof writeAccessSchema>;

const keyColumnsSchema = z.tuple([z.string()], z.string());

export type KeyColumns = z.infer<typeof keyColumnsSchema>;

export const toKeyColumns = (columns: readonly string[]) => {
  const [first, ...rest] = columns;

  return (first === undefined ? null : [first, ...rest]) satisfies KeyColumns | null;
};

export const isKeyColumn = (object: { keyColumns: readonly string[] | null }, columnName: string) =>
  object.keyColumns?.includes(columnName) ?? false;

export const dataObjectSchema = z.object({
  approxRecords: z.number().nullable(),
  dataSourceId: z.string(),
  description: z.string().nullable(),
  icon: z.string(),
  hidden: z.boolean(),
  id: z.string(),
  /**
   * Null while keyless: its rows are listed with display-only ids, with no record pages and no
   * writes. Set once, by a person or by a sync finding the table's own key, and never changed.
   */
  keyColumns: keyColumnsSchema.nullable(),
  labelFieldId: z.string().nullable(),
  labelPlural: z.string(),
  labelSingular: z.string(),
  missing: z.boolean(),
  position: z.number(),
  slug: z.string(),
  sourceSchema: z.string(),
  sourceTable: z.string(),
  writeAccess: z.object({
    create: writeAccessSchema,
    delete: writeAccessSchema,
    update: writeAccessSchema,
  }),
});

export type DataObject = z.infer<typeof dataObjectSchema>;

/** The refusal the object's refused writes share, or null when every write is allowed. */
export const writeRefusalOf = (access: DataObject["writeAccess"]) => {
  for (const write of recordWriteSchema.options) {
    const answer = access[write];

    if (!answer.allowed) {
      return { message: answer.message, reason: answer.reason };
    }
  }

  return null;
};

/** Whether the object's records take each write, as agents are told it. */
export const allowedWritesOf = (access: DataObject["writeAccess"]) =>
  ({
    create: access.create.allowed,
    delete: access.delete.allowed,
    update: access.update.allowed,
  }) satisfies Record<RecordWrite, boolean>;

const REFUSED_VERBS = {
  create: "created",
  delete: "deleted",
  update: "edited",
} as const satisfies Record<RecordWrite, string>;

/** How a refused write is worded, wherever it is refused: running it, or offering what needs it. */
export const refusedWriteMessage = (
  object: Pick<DataObject, "labelPlural">,
  write: RecordWrite,
  refusal: WriteRefusal,
) => `Records of ${object.labelPlural} can't be ${REFUSED_VERBS[write]}. ${refusal.message}`;

/** How a keyless object is explained wherever it shows: its writes' `no_key` refusal included. */
export const keylessMessage = (object: Pick<DataObject, "labelPlural">) =>
  `${object.labelPlural} has no key, so its records can be listed but not opened or changed until an owner or admin sets one.`;

export const isListed = (object: Pick<DataObject, "hidden" | "missing">) =>
  !object.hidden && !object.missing;

export type RecordNouns = Pick<DataObject, "labelPlural" | "labelSingular">;

export const recordCount = (object: RecordNouns, count: number) =>
  `${formatCount(count)} ${(count === 1 ? object.labelSingular : object.labelPlural).toLowerCase()}`;

/** A record write's toast, from the grid or a record's page: "Deal updated", "3 deals deleted". */
export const recordsChanged = (
  object: RecordNouns,
  count: number,
  verb: "deleted" | "duplicated" | "updated",
) => `${count === 1 ? object.labelSingular : recordCount(object, count)} ${verb}`;

/** The confirm before records are deleted, from the grid or a record's page. */
export const deleteRecordsPrompt = (object: RecordNouns, count: number) => ({
  description: `${count === 1 ? "It's" : "They're"} deleted from your database. This can't be undone.`,
  title:
    count === 1
      ? `Delete this ${object.labelSingular.toLowerCase()}?`
      : `Delete ${recordCount(object, count)}?`,
});

export const objectSummarySchema = dataObjectSchema.extend({
  visibleFieldCount: z.number(),
});

export type ObjectSummary = z.infer<typeof objectSummarySchema>;

export const objectDetailSchema = z.object({
  fields: z.array(fieldSchema),
  object: dataObjectSchema,
  views: z.array(viewSchema),
});

export type ObjectDetail = z.infer<typeof objectDetailSchema>;

/** Set when made, never changed. */
export const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(63)
  .regex(/^[a-z][a-z0-9_]*$/u, "Lowercase letters, digits and underscores, starting with a letter");

export const objectRefInput = z.object({ object: objectRefSchema });

/** The longest name a field or object takes, from a form or an import alike. */
export const MAX_LABEL_LENGTH = 80;

export const updateObjectInput = z.object({
  description: z
    .string()
    .max(500)
    .nullable()
    .optional()
    .describe("What the object holds; null clears it"),
  hidden: z
    .boolean()
    .optional()
    .describe(
      "Hides the table from the sidebar, home page and command menu (it stays readable and writable)",
    ),
  icon: objectIconSchema.optional().describe("The icon shown beside the object's name"),
  labelField: fieldRefSchema
    .nullable()
    .optional()
    .describe("The field whose value names a record; null for none"),
  labelPlural: z
    .string()
    .trim()
    .min(1)
    .max(MAX_LABEL_LENGTH)
    .optional()
    .describe("The object's name, plural, e.g. Companies; unique in the workspace. Its slug stays"),
  labelSingular: z
    .string()
    .trim()
    .min(1)
    .max(MAX_LABEL_LENGTH)
    .optional()
    .describe("One record's name, e.g. Company"),
  object: objectRefSchema,
});

export type UpdateObjectInput = z.infer<typeof updateObjectInput>;

export const setObjectKeyInput = z.object({
  object: objectRefSchema,
  /** Accepted only when the columns are unique together and never NULL in the live table. */
  keyColumns: z.array(z.string().min(1)).min(1).max(8).describe("Key column names, in order"),
});

export type SetObjectKeyInput = z.infer<typeof setObjectKeyInput>;

export const fieldRefInput = z.object({
  field: fieldRefSchema,
  object: objectRefSchema,
});

export type FieldRefInput = z.infer<typeof fieldRefInput>;

export const updateFieldInput = fieldRefInput.extend({
  config: fieldConfigPatchSchema
    .optional()
    .describe("Only the parts to change; they are merged into the stored config"),
  description: z
    .string()
    .max(500)
    .nullable()
    .optional()
    .describe("What the field holds; null clears it"),
  hidden: z.boolean().optional().describe("Hidden fields are left out everywhere in the app"),
  type: fieldTypeSchema
    .optional()
    .describe(
      "How to show it, from its column's own family: text as long_text, email, phone, url or select; a number as currency",
    ),
  label: z
    .string()
    .trim()
    .min(1)
    .max(MAX_LABEL_LENGTH)
    .optional()
    .describe("The field's name, unique among the object's fields. Its slug stays"),
});

export type UpdateFieldInput = z.infer<typeof updateFieldInput>;

export const reorderFieldsInput = z.object({
  fields: z
    .array(fieldRefSchema)
    .min(1)
    .max(500)
    .describe("Every field of the object, in the new order"),
  object: objectRefSchema,
});

export type ReorderFieldsInput = z.infer<typeof reorderFieldsInput>;

export const reorderObjectsInput = z.object({
  objects: z
    .array(objectRefSchema)
    .min(1)
    .max(500)
    .describe("Every object of the workspace, each once, in the new order"),
});

export type ReorderObjectsInput = z.infer<typeof reorderObjectsInput>;
