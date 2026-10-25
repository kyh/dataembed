import type { Attribute } from "@repo/contract/crm/attribute-schema";

/** Slugs that name a record's website when the attribute is plain text. */
const WEBSITE_SLUGS = new Set(["domain", "homepage", "url", "website"]);
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/iu;

/**
 * The attribute holding the record's website: a `url` attribute with a website-like slug, else
 * the first `url` attribute, else a text attribute slugged website/domain/url/homepage.
 */
export const findWebsiteAttribute = (attributes: readonly Attribute[]): Attribute | null => {
  const ordered = attributes
    .filter((attribute) => !attribute.isArray && attribute.drift === "ok")
    .toSorted((a, b) => a.position - b.position);
  const urlTyped = ordered.filter((attribute) => attribute.type === "url");
  return (
    urlTyped.find((attribute) => WEBSITE_SLUGS.has(attribute.slug)) ??
    urlTyped[0] ??
    ordered.find((attribute) => attribute.type === "text" && WEBSITE_SLUGS.has(attribute.slug)) ??
    null
  );
};

/** An http(s) URL from a stored website value; bare domains (`acme.com`) become https. */
export const websiteUrl = (value: string): string | null => {
  const trimmed = value.trim();
  const candidate = HAS_SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (trimmed.length === 0 || !URL.canParse(candidate)) {
    return null;
  }
  const url = new URL(candidate);
  return (url.protocol === "http:" || url.protocol === "https:") && url.hostname.includes(".")
    ? url.toString()
    : null;
};
