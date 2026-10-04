import { APIError } from "better-auth/api";
import { z } from "zod";

const pgUniqueViolation = z.object({ code: z.literal("23505") });

/**
 * True when a create-organization failure was a slug collision — a concurrent
 * signup claimed the same slug between our availability check and the insert.
 * better-auth surfaces it as an APIError ("...slug already taken"); the Postgres
 * unique constraint can instead raise SQLSTATE 23505. A fresh slug on retry
 * resolves it, so callers retry on this and only this; any other error is fatal.
 */
export const isSlugCollision = (cause: unknown): boolean => {
  if (cause instanceof APIError) {
    return /slug|already (?:exists|taken)/iu.test(cause.message);
  }
  return pgUniqueViolation.safeParse(cause).success;
};

/**
 * Converts a string to a URL-friendly slug.
 *
 * Decomposing to NFKD first separates a letter from its diacritics, so the
 * ASCII filter keeps the base letter ("café" -> "cafe") instead of dropping
 * the pair ("caf"). Scripts with no ASCII base — CJK, Cyrillic, Arabic —
 * still slugify to "", so callers that need a guaranteed-routable slug must
 * supply their own fallback.
 */
export const slugify = (str: string) =>
  str
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036F]/gu, "")
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9\s-]/gu, "")
    .replaceAll(/\s+/gu, "-")
    .replaceAll(/-+/gu, "-")
    .replaceAll(/^-|-$/gu, "");

/** Base slug for organizations whose name slugifies to "" — see `slugify`. */
export const FALLBACK_ORGANIZATION_SLUG = "workspace";
