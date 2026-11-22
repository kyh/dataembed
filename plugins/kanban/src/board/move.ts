import type { InfiniteData } from "@tanstack/react-query";

import type { SortItem } from "@repo/contract/filter/filter-schema";
import type { JsonValue, recordValuesInput } from "@repo/contract/value/value-schema";
import type { CrmRecord, RecordPage } from "@repo/contract/record/record-schema";
import { withTotal } from "@repo/contract/record/record-schema";
import { z } from "zod";

export type ColumnPages = InfiniteData<RecordPage, string | undefined>;

interface CardPlace {
  page: number;
  row: number;
}

interface PlacedCard extends CardPlace {
  card: CrmRecord;
}

export const hasCard = (data: ColumnPages | undefined, recordId: string) =>
  data?.pages.some((page) => page.records.some((row) => row.id === recordId)) ?? false;

const withoutCard: (data: ColumnPages | undefined, recordId: string) => ColumnPages | undefined = (
  data: ColumnPages | undefined,
  recordId: string,
) => {
  if (!data || !hasCard(data, recordId)) {
    return data;
  }

  return {
    ...data,
    pages: data.pages.map((page, index) => {
      const next = { ...page, records: page.records.filter((row) => row.id !== recordId) };

      return index === 0 ? withTotal(next, -1) : next;
    }),
  };
};

const numericSchema = z.union([z.number(), z.boolean().transform(Number)]);
const textSchema = z.string();

const textOf = (value: JsonValue) => {
  const text = textSchema.safeParse(value);

  return text.success ? text.data : JSON.stringify(value);
};

const compareValues = (a: JsonValue | undefined, b: JsonValue | undefined) => {
  if (a === undefined || a === null || a === "" || b === undefined || b === null || b === "") {
    const aEmpty = a === undefined || a === null || a === "";
    const bEmpty = b === undefined || b === null || b === "";

    return Number(aEmpty) - Number(bEmpty);
  }

  const aNumber = numericSchema.safeParse(a);
  const bNumber = numericSchema.safeParse(b);

  if (aNumber.success && bNumber.success) {
    return aNumber.data - bNumber.data;
  }

  return textOf(a).localeCompare(textOf(b));
};

export const compareRows = (sorts: readonly SortItem[]) => (a: CrmRecord, b: CrmRecord) => {
  for (const { field: fieldId, direction } of sorts) {
    const order = compareValues(a.values[fieldId], b.values[fieldId]);

    if (order !== 0) {
      return direction === "asc" ? order : -order;
    }
  }

  return 0;
};

const hasMore = (data: ColumnPages) => (data.pages.at(-1)?.nextCursor ?? null) !== null;

const firstCard: (data: ColumnPages, test: (card: CrmRecord) => boolean) => PlacedCard | null = (
  data: ColumnPages,
  test: (card: CrmRecord) => boolean,
) => {
  for (const [page, { records }] of data.pages.entries()) {
    for (const [row, card] of records.entries()) {
      if (test(card)) {
        return { card, page, row };
      }
    }
  }

  return null;
};

const placeOf: (
  data: ColumnPages,
  row: CrmRecord,
  compare: ((a: CrmRecord, b: CrmRecord) => number) | null,
) => CardPlace | null = (
  data: ColumnPages,
  row: CrmRecord,
  compare: ((a: CrmRecord, b: CrmRecord) => number) | null,
) => {
  if (compare === null) {
    return { page: 0, row: 0 };
  }

  const next = firstCard(data, (existing) => compare(row, existing) < 0);

  if (next) {
    return next;
  }

  const lastLoaded = data.pages.flatMap((page) => page.records).at(-1);

  if (hasMore(data) && (lastLoaded === undefined || compare(row, lastLoaded) > 0)) {
    return null;
  }

  const last = data.pages.length - 1;

  return { page: last, row: data.pages[last]?.records.length ?? 0 };
};

const withCardAt: (data: ColumnPages, row: CrmRecord, at: CardPlace | null) => ColumnPages = (
  data: ColumnPages,
  row: CrmRecord,
  at: CardPlace | null,
) => ({
  ...data,
  pages: data.pages.map((page, index) => {
    const records =
      index === at?.page
        ? [...page.records.slice(0, at.row), row, ...page.records.slice(at.row)]
        : page.records;

    const next = { ...page, records };

    return index === 0 ? withTotal(next, 1) : next;
  }),
});

export const withCard: (
  data: ColumnPages | undefined,
  row: CrmRecord,
  compare: ((a: CrmRecord, b: CrmRecord) => number) | null,
) => ColumnPages | undefined = (
  data: ColumnPages | undefined,
  row: CrmRecord,
  compare: ((a: CrmRecord, b: CrmRecord) => number) | null,
) => (!data || data.pages.length === 0 ? data : withCardAt(data, row, placeOf(data, row, compare)));

/**
 * The server cursor knows nothing of a card the board put into the loaded pages, so the next page
 * may bring it again: it keeps its first place, with the values read last.
 */
export const cardsOf: (data: ColumnPages | undefined) => CrmRecord[] = (
  data: ColumnPages | undefined,
) => {
  const byId = new Map<string, CrmRecord>();

  for (const row of data?.pages.flatMap((page) => page.records) ?? []) {
    byId.set(row.id, row);
  }

  return [...byId.values()];
};

export interface CardMove {
  /** The sorts the columns' cards follow; null when the view has none (the card lands first). */
  compare: ((a: CrmRecord, b: CrmRecord) => number) | null;
  from: ColumnPages | undefined;
  row: CrmRecord;
  to: ColumnPages | undefined;
}

export interface CardMoved {
  from: PlacedCard;
  /** What `to` gained: the card, only its count (it sorts past the loaded cards), or nothing. */
  to: "card" | "count" | "nothing";
}

const gainOf: (to: ColumnPages | undefined, recordId: string) => CardMoved["to"] = (
  to: ColumnPages | undefined,
  recordId: string,
) => {
  if (!to || to.pages.length === 0) {
    return "nothing";
  }

  return hasCard(to, recordId) ? "card" : "count";
};

export const moveCardInPages = ({ compare, from, row, to }: CardMove) => {
  const placed = from ? firstCard(from, (card) => card.id === row.id) : null;
  const moved = withCard(withoutCard(to, row.id), row, compare);

  return {
    from: withoutCard(from, row.id),
    to: moved,
    undo: placed && { from: placed, to: gainOf(moved, row.id) },
  };
};

const withoutCount: (data: ColumnPages) => ColumnPages = (data: ColumnPages) => ({
  ...data,
  pages: data.pages.map((page, index) => (index === 0 ? withTotal(page, -1) : page)),
});

/**
 * Undoes one failed move only, whatever other moves in flight did since: a card that left the place
 * this move put it in stays where a later move took it.
 */
export const undoCardMove = (
  { from, to }: Pick<CardMove, "from" | "to">,
  { from: place, to: gained }: CardMoved,
) => {
  const { card } = place;
  const shown = hasCard(to, card.id);

  if (gained === "card" && !shown) {
    return { from, to };
  }

  const back = withoutCard(from, card.id);

  return {
    from: back && withCardAt(back, card, place),
    to: to && gained === "count" && !shown ? withoutCount(to) : withoutCard(to, card.id),
  };
};

export const withStoredCard: (
  data: ColumnPages | undefined,
  row: CrmRecord,
) => ColumnPages | undefined = (data: ColumnPages | undefined, row: CrmRecord) =>
  data
    ? {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          records: page.records.map((existing) => (existing.id === row.id ? row : existing)),
        })),
      }
    : data;

const groupValueSchema = z.string().nullable();

export type WrittenValues = z.input<typeof recordValuesInput>;

export const groupValueOf = (values: WrittenValues, groupById: string) => {
  const value = groupValueSchema.safeParse(values[groupById] ?? null);

  return value.success ? value.data : null;
};
