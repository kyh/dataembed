import { z } from "zod";

import { attributeConfigPatchSchema, attributeSchema } from "../crm/attribute-schema";
import { attributeRefSchema, objectRefSchema } from "../crm/ref-schema";
import { objectIconSchema } from "../icon";
import { viewSchema } from "../view/view-schema";
import { formatCount } from "../text";

export const objectCapabilitySchema = z.enum(["insert", "update", "delete"]);

export type ObjectCapability = z.infer<typeof objectCapabilitySchema>;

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
] as const;

export const writeRefusalSchema = z.object({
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

export const isKeyColumn = (object: { primaryKey: readonly string[] | null }, columnName: string) =>
  object.primaryKey?.includes(columnName) ?? false;

export const crmObjectSchema = z.object({
  approxRows: z.number().nullable(),
  dataSourceId: z.string(),
  description: z.string().nullable(),
  icon: z.string(),
  id: z.string(),
  isHidden: z.boolean(),
  labelAttributeId: z.string().nullable(),
  labelPlural: z.string(),
  labelSingular: z.string(),
  missing: z.boolean(),
  position: z.number(),
  /**
   * Null while keyless: its rows are listed with display-only ids, with no record pages and no
   * writes. Set once, by a person or by a sync finding the table's own key, and never changed.
   */
  primaryKey: keyColumnsSchema.nullable(),
  slug: z.string(),
  sourceSchema: z.string(),
  sourceTable: z.string(),
  /**
   * Whether `schema.change` may add columns to it: a table (not a view) still in its database, in
   * a source that allows schema changes.
   */
  takesColumns: z.boolean(),
  writeAccess: z.object({
    delete: writeAccessSchema,
    insert: writeAccessSchema,
    update: writeAccessSchema,
  }),
});

export type CrmObject = z.infer<typeof crmObjectSchema>;

/** The refusal the object's refused writes share, or null when every write is allowed. */
export const writeRefusalOf = (access: CrmObject["writeAccess"]) => {
  for (const write of objectCapabilitySchema.options) {
    const answer = access[write];

    if (!answer.allowed) {
      return { message: answer.message, reason: answer.reason };
    }
  }

  return null;
};

const REFUSED_VERBS = {
  delete: "deleted",
  insert: "created",
  update: "edited",
} as const satisfies Record<ObjectCapability, string>;

/** How a refused write is worded, wherever it is refused: running it, or offering what needs it. */
export const refusedWriteMessage = (
  object: Pick<CrmObject, "labelPlural">,
  write: ObjectCapability,
  refusal: WriteRefusal,
) => `Records of ${object.labelPlural} can't be ${REFUSED_VERBS[write]}. ${refusal.message}`;

/** How a keyless object is explained wherever it shows: its writes' `no_key` refusal included. */
export const keylessMessage = (object: Pick<CrmObject, "labelPlural">) =>
  `${object.labelPlural} has no key, so its records can be listed but not opened or changed until an owner or admin sets one.`;

export const isListed = (object: Pick<CrmObject, "isHidden" | "missing">) =>
  !object.isHidden && !object.missing;

export type RecordNouns = Pick<CrmObject, "labelPlural" | "labelSingular">;

export const recordCount = (object: RecordNouns, count: number) =>
  `${formatCount(count)} ${(count === 1 ? object.labelSingular : object.labelPlural).toLowerCase()}`;

/** A record write's toast, from the grid or a record's page: "Deal updated", "3 deals deleted". */
export const recordsChanged = (object: RecordNouns, count: number, verb: "deleted" | "updated") =>
  `${count === 1 ? object.labelSingular : recordCount(object, count)} ${verb}`;

/** The confirm before records are deleted, from the grid or a record's page. */
export const deleteRecordsPrompt = (object: RecordNouns, count: number) => ({
  description: `${count === 1 ? "It's" : "They're"} deleted from your database. This can't be undone.`,
  title:
    count === 1
      ? `Delete this ${object.labelSingular.toLowerCase()}?`
      : `Delete ${recordCount(object, count)}?`,
});

export const listedObjectSchema = crmObjectSchema.extend({
  visibleFieldCount: z.number(),
});

export type ListedObject = z.infer<typeof listedObjectSchema>;

/** A data source's tables as SQL names them: what a query is completed from. */
export const sourceTablesSchema = z.object({
  /** The schema an unqualified table name is read from. */
  defaultSchema: z.string(),
  tables: z.array(z.object({ columns: z.array(z.string()), name: z.string(), schema: z.string() })),
});

export type SourceTables = z.infer<typeof sourceTablesSchema>;

export const objectWithSchemaSchema = z.object({
  attributes: z.array(attributeSchema),
  object: crmObjectSchema,
  views: z.array(viewSchema),
});

export type ObjectWithSchema = z.infer<typeof objectWithSchemaSchema>;

/** Set when made, never changed. */
export const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(63)
  .regex(/^[a-z][a-z0-9_]*$/u, "Lowercase letters, digits and underscores, starting with a letter");

export const objectRefInput = z.object({ object: objectRefSchema });

/** The longest name a field or object takes, from a form, a schema change or an import alike. */
export const MAX_LABEL_LENGTH = 80;

export const updateObjectInput = z.object({
  description: z
    .string()
    .max(500)
    .nullable()
    .optional()
    .describe("What the object holds; null clears it"),
  icon: objectIconSchema.optional().describe("The icon shown beside the object's name"),
  isHidden: z
    .boolean()
    .optional()
    .describe(
      "Hides the table from the sidebar, home page and command menu (it stays readable and writable)",
    ),
  labelAttribute: attributeRefSchema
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
  primaryKey: z.array(z.string().min(1)).min(1).max(8).describe("Key column names, in order"),
});

export type SetObjectKeyInput = z.infer<typeof setObjectKeyInput>;

export const attributeRefInput = z.object({
  attribute: attributeRefSchema,
  object: objectRefSchema,
});

export type AttributeRefInput = z.infer<typeof attributeRefInput>;

export const updateAttributeInput = attributeRefInput.extend({
  config: attributeConfigPatchSchema
    .optional()
    .describe("Only the parts to change; they are merged into the stored config"),
  description: z
    .string()
    .max(500)
    .nullable()
    .optional()
    .describe("What the field holds; null clears it"),
  isHidden: z.boolean().optional().describe("Hidden fields are left out everywhere in the app"),
  label: z
    .string()
    .trim()
    .min(1)
    .max(MAX_LABEL_LENGTH)
    .optional()
    .describe("The field's name, unique among the object's fields. Its slug stays"),
});

export type UpdateAttributeInput = z.infer<typeof updateAttributeInput>;

export const reorderAttributesInput = z.object({
  attributes: z
    .array(attributeRefSchema)
    .min(1)
    .max(500)
    .describe("Every field of the object, in the new order"),
  object: objectRefSchema,
});

export type ReorderAttributesInput = z.infer<typeof reorderAttributesInput>;

export const reorderObjectsInput = z.object({
  objects: z
    .array(objectRefSchema)
    .min(1)
    .max(500)
    .describe("Every object of the workspace, each once, in the new order"),
});

export type ReorderObjectsInput = z.infer<typeof reorderObjectsInput>;
