// Kept through renames, so links stay good. A random suffix keeps two "Acme"s apart, and no
// top-level page of the app has the shape `isWorkspaceSlug` checks.
import { randomBytes } from "node:crypto";

import { asciiSlug } from "./slugs";

/** The base for a name that has no ASCII letters or digits ("李明"). */
export const FALLBACK_WORKSPACE_SLUG = "workspace";

const MAX_BASE_LENGTH = 40;
const SUFFIX_LENGTH = 6;
const BASE36 = 36;

export const slugify = (text: string) => asciiSlug(text, "-");

export const workspaceSlug = (name: string, suffix: string) => {
  const base = slugify(name).slice(0, MAX_BASE_LENGTH).replace(/-+$/u, "");
  return `${base || FALLBACK_WORKSPACE_SLUG}-${suffix}`;
};

export const randomSlugSuffix = () =>
  Array.from(randomBytes(SUFFIX_LENGTH), (byte) => (byte % BASE36).toString(BASE36)).join("");
