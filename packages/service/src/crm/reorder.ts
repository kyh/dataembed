// Objects, fields and views reorder alike, against the rows locked for the write: a ref named twice
// is the list's own mistake; an unknown ref or a missing row means the list changed since the
// caller read it (`listChanged`).
import type { SQLWrapper } from "@repo/db";
import { sql } from "@repo/db";

import { badRequest, listChanged } from "./errors";

interface Placed {
  id: string;
  position: number;
}

interface Listing<T> {
  find: (ref: string) => T | null;
  /** Names a row named twice. */
  label: (row: T) => string;
  /** One of the rows, as "view of Deals". */
  noun: string;
  unknown: (ref: string) => string;
}

export const positionCase = (column: SQLWrapper, ordered: readonly Placed[]) => {
  const cases = ordered.map((row, position) => sql`WHEN ${row.id}::uuid THEN ${position}`);
  return sql`(CASE ${column} ${sql.join(cases, sql` `)} END)::integer`;
};

export const planReorder = <T extends Placed>(
  locked: readonly T[],
  refs: readonly string[],
  { find, label, noun, unknown }: Listing<T>,
) => {
  const seen = new Set<string>();
  const ordered = refs.map((ref) => {
    const row = find(ref);
    if (!row) {
      throw listChanged(unknown(ref));
    }
    if (seen.has(row.id)) {
      throw badRequest(`${label(row)} is given more than once.`);
    }
    seen.add(row.id);
    return row;
  });
  if (ordered.length !== locked.length) {
    throw listChanged(
      `Name every ${noun} in its new order: ${locked.length} of them, not ${ordered.length}.`,
    );
  }
  const moved = ordered.flatMap((row, position) =>
    row.position === position ? [] : [{ position, row }],
  );
  return { ids: ordered.map((row) => row.id), moved, ordered };
};
