/** Items `ids` doesn't name go after, as they were. */
export const inOrder = <Item extends { id: string }>(
  items: readonly Item[],
  ids: readonly string[],
) => {
  const rank = new Map(ids.map((id, index) => [id, index]));

  return items.toSorted((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
};
