import { z } from "zod";

import type { Attribute, SelectOption } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isCalendarDate } from "@repo/contract/crm/value-schema";

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/iu;

/** An http(s) URL, reading a bare domain (`acme.com/about`) as https; null for anything else. */
export const parseWebUrl = (input: string): URL | null => {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const candidate = HAS_SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (!URL.canParse(candidate)) {
    return null;
  }
  const url = new URL(candidate);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname.includes(".")) {
    return null;
  }
  return url;
};

const WEB_IDENTITY_SLUGS = new Set(["domain", "homepage", "url", "website"]);

/** A record's website or domain attribute; `writableOnly` keeps those a new record can be given. */
export const findWebIdentityAttribute = (
  attributes: readonly Attribute[],
  options: { writableOnly: boolean },
): Attribute | null => {
  const candidates = attributes
    .filter(
      (attribute) =>
        !attribute.isArray &&
        attribute.drift === "ok" &&
        (!options.writableOnly || attribute.writable.create),
    )
    .toSorted((a, b) => a.position - b.position);
  const urlTyped = candidates.filter((attribute) => attribute.type === "url");
  return (
    urlTyped.find((attribute) => WEB_IDENTITY_SLUGS.has(attribute.slug)) ??
    urlTyped[0] ??
    candidates.find(
      (attribute) => attribute.type === "text" && WEB_IDENTITY_SLUGS.has(attribute.slug),
    ) ??
    null
  );
};

const textSchema = z.string().trim().min(1);
const numberSchema = z.union([
  z.number(),
  textSchema.transform((text) => Number(text.replaceAll(/[\s,]/gu, ""))).pipe(z.number()),
]);
const booleanSchema = z.union([
  z.boolean(),
  z
    .string()
    .trim()
    .pipe(z.stringbool({ falsy: ["false", "no"], truthy: ["true", "yes"] })),
]);
const DATE_PATTERN = /^(?<date>\d{4}-\d{2}-\d{2})(?:$|T)/u;

export const coerceText = (raw: JsonValue): string | null => textSchema.safeParse(raw).data ?? null;

/** A number from a model's answer: a finite number, or text that reads as one (`"1,200"`). */
export const coerceNumber = (raw: JsonValue): number | null =>
  numberSchema.safeParse(raw).data ?? null;

/** A yes or no from a model's answer: a boolean, or `true`/`false`/`yes`/`no` in any case. */
export const coerceBoolean = (raw: JsonValue): boolean | null =>
  booleanSchema.safeParse(raw).data ?? null;

/** The real calendar day text starts with (`2025-01-31`, `2025-01-31T09:30:00Z`). */
export const coerceDate = (text: string): string | null => {
  const date = DATE_PATTERN.exec(text.trim())?.groups?.date;
  return date !== undefined && isCalendarDate(date) ? date : null;
};

/** The first option whose value or label `text` matches, ignoring case and outer whitespace. */
export const coerceOption = (
  text: string,
  options: readonly Pick<SelectOption, "label" | "value">[],
): string | null => {
  const wanted = text.trim().toLowerCase();
  const named = options.find(
    ({ label, value }) => value.toLowerCase() === wanted || label.toLowerCase() === wanted,
  );
  return named?.value ?? null;
};

/**
 * Keeps input order with at most `limit` calls in flight. Once a call rejects no item starts, and it
 * rejects with that first error after the calls in flight settle, so none is still running.
 */
export const mapWithConcurrency = async <TItem, TResult>(
  items: readonly TItem[],
  limit: number,
  fn: (item: TItem, index: number) => Promise<TResult>,
): Promise<TResult[]> => {
  const results: TResult[] = Array.from({ length: items.length });
  const errors: unknown[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (errors.length === 0 && next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item !== undefined) {
        try {
          results[index] = await fn(item, index);
        } catch (error) {
          errors.push(error);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (errors.length > 0) {
    throw errors[0];
  }
  return results;
};
