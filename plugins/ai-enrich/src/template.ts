import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";

const REFERENCE = /\{\{\s*(?<slug>[a-z][a-z0-9_]*)\s*\}\}/gu;
const VALUE_MAX_CHARS = 2000;
const EMPTY = "(empty)";

const primitiveSchema = z.union([z.string(), z.number(), z.boolean()]);

/** One attribute value as prompt text: lists joined, objects as JSON, blanks as "(empty)". */
export const formatValue = (value: JsonValue | undefined): string => {
  if (value === undefined || value === null) {
    return EMPTY;
  }
  if (Array.isArray(value)) {
    return value.length > 0 ? value.map(formatValue).join(", ") : EMPTY;
  }
  const primitive = primitiveSchema.safeParse(value);
  const text = primitive.success ? String(primitive.data).trim() : JSON.stringify(value);
  return text.length > 0 ? text.slice(0, VALUE_MAX_CHARS) : EMPTY;
};

/** The distinct attribute slugs a prompt references with `{{slug}}`, in order of appearance. */
export const promptReferences = (prompt: string): string[] => [
  ...new Set(
    [...prompt.matchAll(REFERENCE)].flatMap((match) =>
      match.groups?.slug ? [match.groups.slug] : [],
    ),
  ),
];

/**
 * Replaces every `{{slug}}` with that attribute's value on the record (see `formatValue`).
 * A slug the object doesn't have becomes `(unknown field "slug")` so the model isn't misled
 * by a literal placeholder.
 */
export const renderPrompt = (
  prompt: string,
  valuesBySlug: ReadonlyMap<string, JsonValue>,
): string =>
  prompt.replaceAll(REFERENCE, (_match, slug: string) =>
    valuesBySlug.has(slug) ? formatValue(valuesBySlug.get(slug)) : `(unknown field "${slug}")`,
  );
