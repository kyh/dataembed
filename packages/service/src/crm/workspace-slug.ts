/**
 * A workspace's slug: the first segment of every page of it (`/acme-k3x9q0/objects/companies`)
 * and what the browser names its calls' workspace by. Made once, when the workspace is, and kept
 * through renames, so links stay good. A random suffix follows the name: two "Acme" workspaces
 * don't collide, a collision anyway is retried with a new suffix (`createWorkspace`), and the
 * slug always has the shape `isWorkspaceSlug` checks, which no top-level page of the app has.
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
