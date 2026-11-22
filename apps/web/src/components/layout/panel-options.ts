import type { AttributeRefOption, RefAttribute } from "@repo/contract/crm/attribute-ref";
import { attributeRefOptions, sanitizeAttributeRefs } from "@repo/contract/crm/attribute-ref";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import type { z } from "zod";

import { appRegistry } from "@/plugins/registry";

const refOptions = new WeakMap<z.ZodObject, ReadonlyMap<string, AttributeRefOption>>();

const refOptionsOf = (schema: z.ZodObject) => {
  const known = refOptions.get(schema);

  if (known) {
    return known;
  }

  const refs = attributeRefOptions(schema);
  refOptions.set(schema, refs);

  return refs;
};

/** A section this build doesn't ship keeps its options as stored (deploy skew). */
export const panelOptionsParser = (attributes: readonly RefAttribute[]) =>
  ((id, options) => {
    const panel = appRegistry.panel(id);

    if (!panel) {
      return { ok: true, options: options ?? {} };
    }

    const schema = panel.optionsSchema;

    if (!schema) {
      return { ok: true, options: {} };
    }

    const parsed = schema.safeParse(
      sanitizeAttributeRefs(options ?? {}, refOptionsOf(schema), attributes),
    );

    if (!parsed.success) {
      return { message: parsed.error.issues[0]?.message ?? "Invalid options", ok: false };
    }

    return { ok: true, options: jsonObjectSchema.parse(parsed.data) };
  }) satisfies OptionsParser;
