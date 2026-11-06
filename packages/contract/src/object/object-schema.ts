import { z } from "zod";

import type { Attribute } from "../crm/attribute-schema";
import {
  attributeConfigInputSchema,
  attributeConfigPatchSchema,
  attributeTypeSchema,
} from "../crm/attribute-schema";
import { attributeRefSchema, objectRefSchema } from "../crm/ref-schema";
import { objectIconSchema } from "../icon";
import type { View } from "../crm/view-schema";

/** Where an object's table came from: created by dataembed, or imported from a database. */
export const OBJECT_ORIGINS = ["managed", "introspected"] as const;

/** A CRM object: a table exposed with labels, attributes and views. */
export interface CrmObject {
  approxRows: number | null;
  canDelete: boolean;
  canInsert: boolean;
  canUpdate: boolean;
  color: string | null;
  dataSourceId: string;
  description: string | null;
  icon: string;
  id: string;
  labelAttributeId: string | null;
  labelPlural: string;
  labelSingular: string;
  origin: (typeof OBJECT_ORIGINS)[number];
  position: number;
  /** Null when the table has no usable key: the object is read-only with no record pages. */
  primaryKey: string[] | null;
  slug: string;
  sourceSchema: string;
  sourceTable: string;
}

/** A count of an object's records in its own words, lowercase: "1 company", "3 companies". */
export const recordCount = (
  object: Pick<CrmObject, "labelPlural" | "labelSingular">,
  count: number,
) => `${count} ${(count === 1 ? object.labelSingular : object.labelPlural).toLowerCase()}`;

/** An object as `objects.list` lists it: with how many of its fields show. */
export interface ListedObject extends CrmObject {
  /** Its attributes that aren't hidden. */
  visibleFieldCount: number;
}

export interface ObjectWithSchema {
  attributes: Attribute[];
  object: CrmObject;
  views: View[];
}

/** An object's or attribute's slug: lowercase, set when it is made and never changed. */
export const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(63)
  .regex(/^[a-z][a-z0-9_]*$/u, "Lowercase letters, digits and underscores, starting with a letter");

export const objectRefInput = z.object({ object: objectRefSchema });

export const createObjectInput = z.object({
  description: z.string().max(500).optional(),
  icon: objectIconSchema.default("box"),
  labelPlural: z.string().trim().min(1).max(80),
  labelSingular: z.string().trim().min(1).max(80),
  /** Derived from the plural label when omitted. */
  slug: slugSchema.optional(),
});
export type CreateObjectInput = z.infer<typeof createObjectInput>;

export const updateObjectInput = z.object({
  description: z.string().max(500).nullable().optional(),
  icon: objectIconSchema.optional(),
  labelAttribute: attributeRefSchema
    .nullable()
    .optional()
    .describe("The attribute whose value names a record; null for none"),
  labelPlural: z.string().trim().min(1).max(80).optional(),
  labelSingular: z.string().trim().min(1).max(80).optional(),
  object: objectRefSchema,
  /**
   * Key columns (column names, in order) for a keyless imported table or view, which makes its
   * records addressable. Accepted for introspected objects only, and only when the columns are
   * unique together and never NULL in the live table (BAD_REQUEST says which check failed). An
   * object that already has a key can't be re-keyed once field values or activity are stored
   * under its record ids (CONFLICT). Owners and admins only.
   */
  primaryKey: z
    .array(z.string().min(1))
    .min(1)
    .max(8)
    .optional()
    .describe("Key column names, in order, for an imported table or view without a key"),
});
export type UpdateObjectInput = z.infer<typeof updateObjectInput>;

export const createAttributeInput = z.object({
  config: attributeConfigInputSchema.default({}),
  description: z.string().max(500).optional(),
  label: z.string().trim().min(1).max(80),
  object: objectRefSchema,
  /** Derived from the label when omitted. */
  slug: slugSchema.optional(),
  /**
   * Core type or `<pluginId>/<type>`. On managed objects core types become real columns; on
   * connected databases every new attribute is overlay-stored (no DDL against your database).
   */
  type: attributeTypeSchema.describe(
    "A core type (text, number, select, record_reference, …) or a plugin type <pluginId>/<type>",
  ),
});
export type CreateAttributeInput = z.infer<typeof createAttributeInput>;

/** An attribute of an object. */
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
