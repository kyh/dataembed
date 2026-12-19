import { z } from "zod";

import { fieldRefSchema } from "../field/field-ref.ts";
import type { FieldType } from "../field/field-schema.ts";
import { fieldConfigPatchSchema, fieldTypeSchema } from "../field/field-schema.ts";
import { iconNameSchema } from "../icon.ts";
import { objectRefSchema } from "../object/object-ref.ts";
import { jsonObjectSchema } from "../value/value-schema.ts";
import { TABLE_VIEW_TYPE } from "../view/view-schema.ts";
import { typeIdSchema } from "./type-id.ts";

const MAX_SETUP_OBJECTS = 20;
const MAX_SETUP_FIELDS = 100;
const MAX_SETUP_VIEWS = 20;

const setupObjectSchema = z.strictObject({
  icon: iconNameSchema,
  object: objectRefSchema,
});

const setupFieldSchema = z.strictObject({
  config: fieldConfigPatchSchema
    .optional()
    .describe("Only the parts to set: a select's option labels and colors, a currency's code"),
  field: fieldRefSchema,
  object: objectRefSchema,
  type: fieldTypeSchema
    .optional()
    .describe(
      "How to show it, from its column's own family: text as long_text, email, phone, url or select; a number as currency",
    ),
});

const setupViewSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  object: objectRefSchema,
  options: jsonObjectSchema
    .optional()
    .describe("The view type's own options, e.g. a board's { groupBy: \"stage\" }"),
  type: typeIdSchema.default(TABLE_VIEW_TYPE),
});

/**
 * What a template sets up when installed, besides its plugin: once, for everyone, over the objects
 * its slots name. After that they are the workspace's own, changed like any other.
 */
export const templateSetupFields = {
  fields: z
    .array(setupFieldSchema)
    .max(MAX_SETUP_FIELDS)
    .optional()
    .describe("Field displays set when the template is installed (plugins_install)"),
  objects: z
    .array(setupObjectSchema)
    .max(MAX_SETUP_OBJECTS)
    .optional()
    .describe("Object icons, in sidebar order, set when the template is installed"),
  views: z
    .array(setupViewSchema)
    .max(MAX_SETUP_VIEWS)
    .optional()
    .describe("Views every member gets when the template is installed"),
};

export const SETUP_KEYS = ["fields", "objects", "views"] as const;

export type TemplateSetup = z.infer<z.ZodObject<typeof templateSetupFields>>;

const FAMILIES: readonly (readonly FieldType[])[] = [
  ["text", "long_text", "email", "phone", "url", "select"],
  ["number", "currency"],
];

/** The types a field may be shown as: its own family's, so the column's values still read. */
export const displayTypesOf = (type: FieldType) =>
  FAMILIES.find((family) => family.includes(type)) ?? [type];
