/**
 * Which objects the sidebar lists: all of them, in the workspace's order, but those its options
 * leave out by slug. A slug no object has (a deleted object's) changes nothing.
 */
export const visibleObjects = <T extends { slug: string }>(
  objects: readonly T[],
  hidden: readonly string[],
): T[] => {
  const left = new Set(hidden);
  return objects.filter((object) => !left.has(object.slug));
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
