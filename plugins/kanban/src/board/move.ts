/**
 * A card's move between two columns, applied to their loaded pages before the server answers
 * (pure): out of one column, into the other at its sorted place, each total adjusted.
 */
import type { InfiniteData } from "@tanstack/react-query";

import type { SortItem } from "@repo/contract/crm/filter-schema";
import type { JsonValue, RecordRow, recordValuesInput } from "@repo/contract/crm/value-schema";
import type { RecordPage, WrittenRecord } from "@repo/contract/record/record-schema";
import { z } from "zod";

/** One column's loaded pages, as its infinite query caches them. */
export type ColumnPages = InfiniteData<RecordPage, string | undefined>;

const withTotal = (page: RecordPage, delta: number): RecordPage => ({
  ...page,
  total:
    page.total === null ? null : { ...page.total, count: Math.max(0, page.total.count + delta) },
});

/** The column's pages without the card, its total one less. */
export const withoutCard = (
  data: ColumnPages | undefined,
  recordId: string,
): ColumnPages | undefined => {
  if (!data?.pages.some((page) => page.rows.some((row) => row.id === recordId))) {
    return data;
  }
  return {
    ...data,
    pages: data.pages.map((page, index) => {
      const next = { ...page, rows: page.rows.filter((row) => row.id !== recordId) };
      return index === 0 ? withTotal(next, -1) : next;
    }),
  };
};

/** A number, or a boolean as one (false before true). */
const numericSchema = z.union([z.number(), z.boolean().transform(Number)]);
const textSchema = z.string();

/** A value as the text it sorts by. */
const textOf = (value: JsonValue) => {
  const text = textSchema.safeParse(value);
  return text.success ? text.data : JSON.stringify(value);
};

/** Two values in the order Postgres sorts them ascending: empty last. */
const compareValues = (a: JsonValue | undefined, b: JsonValue | undefined): number => {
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

/** How two rows compare under the view's sorts (0 when they tie on every one). */
export const compareRows = (sorts: readonly SortItem[]) => (a: RecordRow, b: RecordRow) => {
  for (const { attributeId, direction } of sorts) {
    const order = compareValues(a.values[attributeId], b.values[attributeId]);
    if (order !== 0) {
      return direction === "asc" ? order : -order;
    }
  }
  return 0;
};

/** Whether the server has cards of the column past its loaded pages ("Load more"). */
const hasMore = (data: ColumnPages) => (data.pages.at(-1)?.nextCursor ?? null) !== null;

/**
 * Where among the loaded pages a card goes: first without `compare`, else before the first loaded
 * card that sorts after it, else last. Null when it sorts past every loaded card of a column with
 * more: the page that holds it brings it, in its place. (A card that ties with the last loaded one
 * stays: the server breaks ties by key, so it may be behind the column's cursor already.)
 */
const placeOf = (
  data: ColumnPages,
  row: RecordRow,
  compare: ((a: RecordRow, b: RecordRow) => number) | null,
) => {
  if (compare === null) {
    return { page: 0, row: 0 };
  }
  for (const [pageIndex, page] of data.pages.entries()) {
    const rowIndex = page.rows.findIndex((existing) => compare(row, existing) < 0);
    if (rowIndex !== -1) {
      return { page: pageIndex, row: rowIndex };
    }
  }
  const lastLoaded = data.pages.flatMap((page) => page.rows).at(-1);
  if (hasMore(data) && (lastLoaded === undefined || compare(row, lastLoaded) > 0)) {
    return null;
  }
  const last = data.pages.length - 1;
  return { page: last, row: data.pages[last]?.rows.length ?? 0 };
};

/**
 * The column's pages with the card added, its total one more: at its sorted place among the
 * loaded cards when `compare` is given (the sorts' fields are loaded), else first. A card that
 * sorts past the loaded cards of a column with more is only counted (`placeOf`).
 */
export const withCard = (
  data: ColumnPages | undefined,
  row: RecordRow,
  compare: ((a: RecordRow, b: RecordRow) => number) | null,
): ColumnPages | undefined => {
  if (!data || data.pages.length === 0) {
    return data;
  }
  const at = placeOf(data, row, compare);
  return {
    ...data,
    pages: data.pages.map((page, index) => {
      const rows =
        index === at?.page
          ? [...page.rows.slice(0, at.row), row, ...page.rows.slice(at.row)]
          : page.rows;
      const next = { ...page, rows };
      return index === 0 ? withTotal(next, 1) : next;
    }),
  };
};

/**
 * A column's cards, in order, each once. The server's cursor doesn't know about a card the board
 * put into the loaded pages (moved or added), so the next page may bring it again: it stays where
 * it was put, with the values read last.
 */
export const cardsOf = (data: ColumnPages | undefined): RecordRow[] => {
  // A Map keeps each id where it first came, with the value set last.
  const byId = new Map<string, RecordRow>();
  for (const row of data?.pages.flatMap((page) => page.rows) ?? []) {
    byId.set(row.id, row);
  }
  return [...byId.values()];
};

export interface CardMove {
  /** The sorts the columns' cards follow; null when their fields aren't loaded (lands first). */
  compare: ((a: RecordRow, b: RecordRow) => number) | null;
  from: ColumnPages | undefined;
  /** The moved card, with its new group value. */
  row: RecordRow;
  to: ColumnPages | undefined;
}

/** Both columns' pages after the move: the card out of `from` and into `to`. */
export const moveCardInPages = ({ compare, from, row, to }: CardMove) => ({
  from: withoutCard(from, row.id),
  to: withCard(withoutCard(to, row.id), row, compare),
});

/** The record a write read back, as a card; null when the write returned only its id. */
export const readBackRow = (record: WrittenRecord): RecordRow | null =>
  record.readBack ? { cells: record.cells, id: record.id, values: record.values } : null;

/** The column's pages with the card a write read back in place of the one shown. */
export const withReadBack = (
  data: ColumnPages | undefined,
  row: RecordRow | null,
): ColumnPages | undefined =>
  data && row
    ? {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          rows: page.rows.map((existing) => (existing.id === row.id ? row : existing)),
        })),
      }
    : data;

const groupValueSchema = z.string().nullable();

/** Record values as a write takes them (`records.update`, `records.create`). */
export type WrittenValues = z.input<typeof recordValuesInput>;

/** The option a write put in the group-by field: a column's value (none, or not one: null). */
export const groupValueOf = (values: WrittenValues, groupById: string) => {
  const value = groupValueSchema.safeParse(values[groupById] ?? null);
  return value.success ? value.data : null;
};
