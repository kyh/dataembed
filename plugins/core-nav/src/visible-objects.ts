import type { CrmObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";

export const visibleObjects = <T extends Pick<CrmObject, "isHidden" | "missing" | "slug">>(
  objects: readonly T[],
  hidden: readonly string[],
): T[] => {
  const left = new Set(hidden);
  return objects.filter((object) => isListed(object) && !left.has(object.slug));
};

export const withObjectShown = (
  hidden: readonly string[],
  slug: string,
  shown: boolean,
): string[] => {
  const others = hidden.filter((candidate) => candidate !== slug);
  return shown ? others : [...others, slug];
};
