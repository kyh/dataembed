import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup } from "@repo/contract/crm/filter-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginContext } from "@repo/plugin-sdk/server";
import { findWebIdentityAttribute } from "@repo/plugin-sdk/util";

import { hostKey, normalizeUrl, pageKey } from "../search/url";

/**
 * The attribute holding a record's web identity, and how it's written: a full URL (`website`,
 * `linkedin_url`) or a bare host (`domain`). New records get it set, and candidates whose
 * page or site is already stored there are skipped.
 */
export interface UrlAttribute {
  attribute: Attribute;
  format: "domain" | "url";
}

const formatOf = (attribute: Attribute): UrlAttribute["format"] =>
  attribute.slug.includes("domain") ? "domain" : "url";

/**
 * The writable web-identity attribute (`findWebIdentityAttribute`) and its format. Null when the
 * object has none, in which case records are created without a URL and nothing is deduped.
 */
export const findUrlAttribute = (attributes: readonly Attribute[]): UrlAttribute | null => {
  const match = findWebIdentityAttribute(attributes, { writableOnly: true });
  return match ? { attribute: match, format: formatOf(match) } : null;
};

/** The value to store for `url`: the normalized URL, or its host for domain attributes. */
export const urlAttributeValue = (target: UrlAttribute, url: string): string | null =>
  target.format === "domain" ? hostKey(url) : normalizeUrl(url);

/** Dedupe identity of a URL for this attribute: its host for domains, else its page key. */
const recordKey = (target: UrlAttribute, url: string): string | null =>
  target.format === "domain" ? hostKey(url) : pageKey(url);

/** Whether search results for this object are deduped by site or by page. */
export const dedupeMode = (target: UrlAttribute | null): "page" | "site" =>
  target?.format === "domain" ? "site" : "page";

const storedTextSchema = z.string();

/**
 * The part of a dedupe key every stored spelling of it contains: the host and path, without a
 * trailing slash (`acme.com/` is also stored as `acme.com`), cut at the query (tracking
 * parameters can sit anywhere in it) and at the first percent-escape (a hand-entered value may
 * keep the character unescaped).
 */
const keyStem = (key: string): string => (key.split(/[?%]/u)[0] ?? key).replace(/\/+$/u, "");

/**
 * True when a record already stores this page (or, for domain attributes, this site). Narrows
 * with a substring match on the key's stem (`linkedin.com/in/jane`, not every `linkedin.com`
 * profile), pages through every match, and compares canonical keys exactly, so `acme.com` never
 * matches `notacme.com`, and `http://www.acme.com/` matches a stored `acme.com`.
 */
export const isUrlStored = async (options: {
  ctx: PluginContext;
  object: CrmObject;
  target: UrlAttribute;
  url: string;
}): Promise<boolean> => {
  const { ctx, object, target, url } = options;
  const attributeId = target.attribute.id;
  const wanted = recordKey(target, url);
  if (!wanted) {
    return false;
  }
  const filter: FilterGroup = {
    conditions: [{ attributeId, operator: "iLike", value: keyStem(wanted) }],
    join: "and",
  };
  let cursor: string | undefined;
  do {
    const page = await ctx.records.list({
      attributeIds: [attributeId],
      cursor,
      filter,
      limit: 50,
      object: object.id,
    });
    const stored = page.rows.some((row) => {
      const text = storedTextSchema.safeParse(row.values[attributeId]);
      return text.success && recordKey(target, text.data) === wanted;
    });
    if (stored) {
      return true;
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return false;
};
