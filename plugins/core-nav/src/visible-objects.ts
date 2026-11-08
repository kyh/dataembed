import type { CrmObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";

/**
 * Which objects the sidebar lists: those the workspace lists (`isListed`: not hidden by an admin,
 * their table not missing), in its order, but those its options leave out by slug. A slug no
 * object has (a deleted object's) changes nothing.
 */
export const visibleObjects = <T extends Pick<CrmObject, "isHidden" | "missing" | "slug">>(
  objects: readonly T[],
  hidden: readonly string[],
): T[] => {
  const left = new Set(hidden);
  return objects.filter((object) => isListed(object) && !left.has(object.slug));
};

/** The hidden slugs once the object at `slug` is shown, or left out. */
export const withObjectShown = (
  hidden: readonly string[],
  slug: string,
  shown: boolean,
): string[] => {
  const others = hidden.filter((candidate) => candidate !== slug);
  return shown ? others : [...others, slug];
};
