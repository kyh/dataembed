/**
 * Slugs for workspaces people create from the switcher. Nothing routes by them, but better-auth
 * needs one that is unique, so a random suffix follows the name: two "Acme" workspaces don't
 * collide, and a collision anyway is retried with a new suffix.
 */

/** The base for a name that has no ASCII letters or digits ("李明"). */
export const FALLBACK_WORKSPACE_SLUG = "workspace";

const MAX_BASE_LENGTH = 40;
const SUFFIX_LENGTH = 6;
const BASE36 = 36;

/** "Café Ünited!" → "cafe-united": ASCII, lowercase, hyphens; "" when nothing is left. */
const slugBase = (name: string): string =>
  name
    .normalize("NFKD")
    .replaceAll(/[̀-ͯ]/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .slice(0, MAX_BASE_LENGTH)
    .replaceAll(/^-+|-+$/gu, "");

/** `name`'s slug base, or `FALLBACK_WORKSPACE_SLUG`, then `-` and `suffix`. */
export const workspaceSlug = (name: string, suffix: string): string =>
  `${slugBase(name) || FALLBACK_WORKSPACE_SLUG}-${suffix}`;

/** Six random base-36 characters ("k3x9q0"). */
export const randomSlugSuffix = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(SUFFIX_LENGTH)), (byte) =>
    (byte % BASE36).toString(BASE36),
  ).join("");
