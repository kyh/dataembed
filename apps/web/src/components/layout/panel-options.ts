/**
 * How the web reads a section's options for the edit mode's preview: the bundled panel's own
 * schema, after dropping the attributes it names that the object no longer has, as the server
 * does (`crm/layouts.ts`). The server parses again on every save, so this only shapes the preview.
 */
import type { AttributeRefField, RefAttribute } from "@repo/contract/crm/attribute-ref";
import { attributeRefFields, sanitizeAttributeRefs } from "@repo/contract/crm/attribute-ref";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import type { z } from "zod";

import { appRegistry } from "@/plugins/registry";

/** Each options schema's attribute-naming fields, read once. */
const refFields = new WeakMap<z.ZodObject, ReadonlyMap<string, AttributeRefField>>();

const refFieldsOf = (schema: z.ZodObject) => {
  const known = refFields.get(schema);
  if (known) {
    return known;
  }
  const fields = attributeRefFields(schema);
  refFields.set(schema, fields);
  return fields;
};

/**
 * The options parser of a page whose object has `attributes` (none for the shell and home). A
 * section this version of the app doesn't ship keeps its options as stored (deploy skew).
 */
export const panelOptionsParser =
  (attributes: readonly RefAttribute[]): OptionsParser =>
  (id, options) => {
    const panel = appRegistry.panel(id);
    if (!panel) {
      return { ok: true, options: options ?? {} };
    }
    const schema = panel.optionsSchema;
    if (!schema) {
      return { ok: true, options: {} };
    }
    const parsed = schema.safeParse(
      sanitizeAttributeRefs(options ?? {}, refFieldsOf(schema), attributes),
    );
    if (!parsed.success) {
      return { message: parsed.error.issues[0]?.message ?? "Invalid options", ok: false };
    }
    // Options schemas convert to JSON Schema (the registry checks it), so their output is JSON.
    return { ok: true, options: jsonObjectSchema.parse(parsed.data) };
  };
