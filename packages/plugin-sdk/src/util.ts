/**
 * Helpers plugins share (they import only the SDK, the contract, ui and datagrid): which field is
 * a record's website, reading web URLs, coercing a model's loose answers into field values, and
 * bounded concurrency. Client-safe.
 */
import { z } from "zod";

import type { Attribute, SelectOption } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isCalendarDate } from "@repo/contract/crm/value-schema";

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/iu;

/**
 * Parses an http(s) URL, accepting a bare domain (`acme.com/about`) as https. Null for anything
 * else (mailto:, javascript:, a host without a dot, garbage).
 */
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

/** Slugs that name a record's web identity when the attribute is plain text. */
const WEB_IDENTITY_SLUGS = new Set(["domain", "homepage", "url", "website"]);

/**
 * The attribute holding a record's web identity (its website, or its domain): a `url` attribute
 * with a website-like slug, else the first `url` attribute, else a text attribute slugged
 * website/domain/url/homepage. Only single-valued attributes whose column is there count, and with
 * `writableOnly` only those a new record can be given (`writable.create`, as the server reports
 * it). Null when there is none.
 */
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

const textSchema = z
  .string()
  .transform((text) => text.trim())
  .pipe(z.string().min(1));
const numberSchema = z.union([
  z.number(),
  textSchema.transform((text) => Number(text.replaceAll(/[\s,]/gu, ""))).pipe(z.number()),
]);
const booleanSchema = z.union([
  z.boolean(),
  textSchema
    .transform((text) => text.toLowerCase())
    .pipe(z.enum(["true", "false", "yes", "no"]))
    .transform((text) => text === "true" || text === "yes"),
]);
const DATE_PATTERN = /^(?<date>\d{4}-\d{2}-\d{2})(?:$|T)/u;

/** Text from a model's answer: a string that isn't blank, trimmed. */
export const coerceText = (raw: JsonValue): string | null => textSchema.safeParse(raw).data ?? null;

/** A number from a model's answer: a finite number, or text that reads as one (`"1,200"`). */
export const coerceNumber = (raw: JsonValue): number | null =>
  numberSchema.safeParse(raw).data ?? null;

/** A yes or no from a model's answer: a boolean, or `true`/`false`/`yes`/`no` in any case. */
export const coerceBoolean = (raw: JsonValue): boolean | null =>
  booleanSchema.safeParse(raw).data ?? null;

/**
 * A `YYYY-MM-DD` day from text that starts with one (`2025-01-31`, `2025-01-31T09:30:00Z`), when
 * it is a real calendar day.
 */
export const coerceDate = (text: string): string | null => {
  const date = DATE_PATTERN.exec(text.trim())?.groups?.date;
  return date !== undefined && isCalendarDate(date) ? date : null;
};

/**
 * The option `text` names: the value of the first option whose value or label it matches,
 * ignoring case and surrounding whitespace. Null for none.
 */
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
 * Maps `items` through `fn` with at most `limit` calls in flight, preserving input order in the
 * result. `fn` should handle its own errors: once a call rejects, no further item starts, and the
 * map rejects with that first error after the calls already in flight have settled (so nothing
 * it started is still running when the caller sees the failure).
 */
export const mapWithConcurrency = async <TItem, TResult>(
  items: readonly TItem[],
  limit: number,
  fn: (item: TItem, index: number) => Promise<TResult>,
): Promise<TResult[]> => {
  const results: TResult[] = Array.from({ length: items.length });
  /** Rejections, in the order they happened: the first one stops every worker. */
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
