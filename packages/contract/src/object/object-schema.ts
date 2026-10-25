import { z } from "zod";

import type { Attribute } from "../crm/attribute-schema";
import { attributeConfigSchema, attributeTypeSchema } from "../crm/attribute-schema";
import type { View } from "../crm/view-schema";

export const objectOriginSchema = z.enum(["managed", "introspected"]);
export type ObjectOrigin = z.infer<typeof objectOriginSchema>;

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
  origin: ObjectOrigin;
  position: number;
  /** Null when the table has no usable key: the object is read-only with no record pages. */
  primaryKey: string[] | null;
  slug: string;
  sourceSchema: string;
  sourceTable: string;
}

export interface ObjectWithSchema {
  attributes: Attribute[];
  object: CrmObject;
  views: View[];
}

const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(63)
  .regex(/^[a-z][a-z0-9_]*$/u, "Lowercase letters, digits and underscores, starting with a letter");

/** Lucide icon name in kebab-case. */
const iconSchema = z
  .string()
  .trim()
  .max(60)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u, "Icon names are kebab-case");

export const objectRefInput = z.object({
  /** Object id or slug. */
  object: z.string().min(1).max(100),
});
export type ObjectRefInput = z.infer<typeof objectRefInput>;

export const createObjectInput = z.object({
  description: z.string().max(500).optional(),
  icon: iconSchema.default("box"),
  labelPlural: z.string().trim().min(1).max(80),
  labelSingular: z.string().trim().min(1).max(80),
  /** Derived from the plural label when omitted. */
  slug: slugSchema.optional(),
});
export type CreateObjectInput = z.infer<typeof createObjectInput>;

export const updateObjectInput = z.object({
  description: z.string().max(500).nullable().optional(),
  icon: iconSchema.optional(),
  id: z.uuid(),
  labelAttributeId: z.uuid().nullable().optional(),
  labelPlural: z.string().trim().min(1).max(80).optional(),
  labelSingular: z.string().trim().min(1).max(80).optional(),
  /**
   * Key columns (column names, in order) for a keyless imported table or view, which makes its
   * records addressable. Accepted for introspected objects only, and only when the columns are
   * unique together and never NULL in the live table (BAD_REQUEST says which check failed). An
   * object that already has a key can't be re-keyed once field values or activity are stored
   * under its record ids (CONFLICT).
   */
  primaryKey: z.array(z.string().min(1)).min(1).max(8).optional(),
});
export type UpdateObjectInput = z.infer<typeof updateObjectInput>;

export const objectIdInput = z.object({ id: z.uuid() });

export const reorderInput = z.object({
  ids: z
    .array(z.uuid())
    .min(1)
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length, "Each id can appear once"),
});

export const createAttributeInput = z.object({
  config: attributeConfigSchema.default({}),
  description: z.string().max(500).optional(),
  label: z.string().trim().min(1).max(80),
  objectId: z.uuid(),
  /** Derived from the label when omitted. */
  slug: slugSchema.optional(),
  /**
   * Core type or `<pluginId>/<type>`. On managed objects core types become real columns; on
   * connected databases every new attribute is overlay-stored (no DDL against your database).
   */
  type: attributeTypeSchema,
});
export type CreateAttributeInput = z.infer<typeof createAttributeInput>;

export const updateAttributeInput = z.object({
  config: attributeConfigSchema.optional(),
  description: z.string().max(500).nullable().optional(),
  id: z.uuid(),
  isHidden: z.boolean().optional(),
  label: z.string().trim().min(1).max(80).optional(),
});
export type UpdateAttributeInput = z.infer<typeof updateAttributeInput>;

export const attributeIdInput = z.object({ id: z.uuid() });
