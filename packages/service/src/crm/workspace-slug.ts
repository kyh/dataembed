// Kept through renames, so links stay good. A random suffix keeps two "Acme"s apart, and no
// top-level page of the app has the shape `isWorkspaceSlug` checks.
import { asciiSlug } from "@repo/contract/text";
import { generateRandomString } from "better-auth/crypto";

/** The base for a name with nothing to spell in Latin letters or digits ("李明"). */
export const FALLBACK_WORKSPACE_SLUG = "workspace";

const MAX_BASE_LENGTH = 40;
const SUFFIX_LENGTH = 6;

export const workspaceSlug = (name: string, suffix: string) => {
  const base = asciiSlug(name, "-").slice(0, MAX_BASE_LENGTH).replace(/-+$/u, "");
  return `${base || FALLBACK_WORKSPACE_SLUG}-${suffix}`;
};

export const randomSlugSuffix = () => generateRandomString(SUFFIX_LENGTH, "a-z", "0-9");
