/**
 * A workspace's slug. Nothing routes by it, but the organization table needs a unique one, so a
 * random suffix follows the name: two "Acme" workspaces don't collide, and a collision anyway is
 * retried with a new suffix (`createWorkspace`).
 */
import { randomBytes } from "node:crypto";

import { asciiSlug } from "./slugs";

/** The base for a name that has no ASCII letters or digits ("李明"). */
export const FALLBACK_WORKSPACE_SLUG = "workspace";

const MAX_BASE_LENGTH = 40;
const SUFFIX_LENGTH = 6;
const BASE36 = 36;

/** "Café Ünited!" → "cafe-united" (`asciiSlug` with hyphens); "" when nothing is left. */
export const slugify = (text: string) => asciiSlug(text, "-");

/** `name`'s slug (at most 40 characters), or `FALLBACK_WORKSPACE_SLUG`, then `-` and `suffix`. */
export const workspaceSlug = (name: string, suffix: string) => {
  const base = slugify(name).slice(0, MAX_BASE_LENGTH).replace(/-+$/u, "");
  return `${base || FALLBACK_WORKSPACE_SLUG}-${suffix}`;
};

/** Six random base-36 characters ("k3x9q0"). */
export const randomSlugSuffix = () =>
  Array.from(randomBytes(SUFFIX_LENGTH), (byte) => (byte % BASE36).toString(BASE36)).join("");
