import type { FieldRefOption, RefField } from "@repo/contract/field/field-ref";
import { fieldRefOptions, sanitizeFieldRefs } from "@repo/contract/field/field-ref";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import type { z } from "zod";

import { appRegistry } from "#/plugin-host/registry.ts";

const refOptions = new WeakMap<z.ZodObject, ReadonlyMap<string, FieldRefOption>>();

const refOptionsOf = (schema: z.ZodObject) => {
  const known = refOptions.get(schema);

  if (known) {
    return known;
  }

  const refs = fieldRefOptions(schema);
  refOptions.set(schema, refs);

  return refs;
};

/** A section this build doesn't ship keeps its options as stored (deploy skew). */
export const panelOptionsParser = (fields: readonly RefField[]) =>
  ((id, options) => {
    const panel = appRegistry.panel(id);

    if (!panel) {
      return { ok: true, options: options ?? {} };
    }

    const schema = panel.optionsSchema;

    if (!schema) {
      return { ok: true, options: {} };
    }

    const parsed = schema.safeParse(sanitizeFieldRefs(options ?? {}, refOptionsOf(schema), fields));

    if (!parsed.success) {
      return { message: parsed.error.issues[0]?.message ?? "Invalid options", ok: false };
    }

    return { ok: true, options: jsonObjectSchema.parse(parsed.data) };
  }) satisfies OptionsParser;
