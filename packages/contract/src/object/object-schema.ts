import { z } from "zod";

import { attributeConfigPatchSchema, attributeSchema } from "../crm/attribute-schema";
import { attributeRefSchema, objectRefSchema } from "../crm/ref-schema";
import { objectIconSchema } from "../icon";
import { viewSchema } from "../crm/view-schema";

export const crmObjectSchema = z.object({
  approxRows: z.number().nullable(),
  canDelete: z.boolean(),
  canInsert: z.boolean(),
  canUpdate: z.boolean(),
  color: z.string().nullable(),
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
  /** Null when the table has no usable key: the object is read-only with no record pages. */
  primaryKey: z.array(z.string()).nullable(),
  slug: z.string(),
  sourceSchema: z.string(),
  sourceTable: z.string(),
});
export type CrmObject = z.infer<typeof crmObjectSchema>;

export const isListed = (object: Pick<CrmObject, "isHidden" | "missing">) =>
  !object.isHidden && !object.missing;

export const recordCount = (
  object: Pick<CrmObject, "labelPlural" | "labelSingular">,
  count: number,
) => `${count} ${(count === 1 ? object.labelSingular : object.labelPlural).toLowerCase()}`;

export const listedObjectSchema = crmObjectSchema.extend({
  visibleFieldCount: z.number(),
});
export type ListedObject = z.infer<typeof listedObjectSchema>;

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

export const updateObjectInput = z.object({
  description: z.string().max(500).nullable().optional(),
  icon: objectIconSchema.optional(),
  /** Owners and admins only: hiding a table changes what everyone's sidebar lists. */
  isHidden: z
    .boolean()
    .optional()
    .describe(
      "Hides the table from the sidebar, home page and command menu (it stays readable and writable)",
    ),
  labelAttribute: attributeRefSchema
    .nullable()
    .optional()
    .describe("The attribute whose value names a record; null for none"),
  labelPlural: z.string().trim().min(1).max(80).optional(),
  labelSingular: z.string().trim().min(1).max(80).optional(),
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
  description: z.string().max(500).nullable().optional(),
  isHidden: z.boolean().optional().describe("Hidden fields are left out everywhere in the app"),
  label: z.string().trim().min(1).max(80).optional(),
});
export type UpdateAttributeInput = z.infer<typeof updateAttributeInput>;

export const reorderAttributesInput = z.object({
  attributes: z
    .array(attributeRefSchema)
    .min(1)
    .max(500)
    .describe("Every attribute of the object, in the new order"),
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
