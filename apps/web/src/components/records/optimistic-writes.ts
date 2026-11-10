import { hashKey } from "@tanstack/react-query";
import type { DataTag, InfiniteData, QueryClient, QueryKey } from "@tanstack/react-query";
import { getIsSameJsonValue } from "@repo/datagrid/lib/data-grid-values";

import type { z } from "zod";

import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { recordValuesInput } from "@repo/contract/crm/value-schema";
import type {
  RecordPage,
  ReferenceLabels,
  updateRecordInput,
} from "@repo/contract/record/record-schema";

type Values = Readonly<Record<string, JsonValue>>;

/** One record's part of a save, as the mutation was called with it: parsed here. */
type SavedValues = Pick<z.input<typeof updateRecordInput>, "recordId" | "values">;

/** How a read holds records: every row it shows, rewritten by `map`. */
export type RowsIn<TData> = (data: TData, map: (row: RecordRow) => RecordRow) => TData;

/** `records.list`, a page at a time: the grid's rows. */
export const listRows: RowsIn<InfiniteData<RecordPage, string | undefined>> = (data, map) => ({
  ...data,
  pages: data.pages.map((page) => ({ ...page, rows: page.rows.map(map) })),
});

/** `records.get`: the one record a record page or a peek shows. */
export const recordRow: RowsIn<{ record: RecordRow; referenceLabels: ReferenceLabels }> = (
  data,
  map,
) => ({ ...data, record: map(data.record) });

/** One save's mark on one row: what the row held, and the values the save showed on it. */
interface RowWrite {
  readonly before: Values;
  readonly written: Values;
}

/** A save in flight on one read. Hand it back to `stored` or `refused`; it settles once. */
export interface WriteInFlight {
  readonly queryKey: QueryKey;
  /** By record id, each row it showed its values on; a record not loaded there has none. */
  readonly rows: ReadonlyMap<string, RowWrite>;
}

/** What one save settling does to a row of its read. */
type Settled =
  /** Stored, no other save to the record in flight here: the row shows what was stored. */
  | { kind: "confirmed"; stored: RecordRow }
  /** Stored while another save to it runs: the stored row would put back that save's old value. */
  | { kind: "superseded" }
  /** Refused: its fields go back, only where they still show its value. */
  | { kind: "reverted"; write: RowWrite };

/** Field by field: restoring `before` whole would wipe edits other saves made since. */
const revertWrite = (current: Values, { before, written }: RowWrite): Record<string, JsonValue> =>
  Object.fromEntries(
    Object.entries(current).flatMap(([key, value]): [string, JsonValue][] => {
      const undone = key in written && getIsSameJsonValue(value, written[key]);
      if (!undone) {
        return [[key, value]];
      }
      const previous = before[key];
      return previous === undefined ? [] : [[key, previous]];
    }),
  );

const rowAfter = (row: RecordRow, settled: Settled): RecordRow => {
  switch (settled.kind) {
    case "confirmed": {
      return settled.stored;
    }
    case "superseded": {
      return row;
    }
    case "reverted": {
      return { ...row, values: revertWrite(row.values, settled.write) };
    }
    default: {
      return settled satisfies never;
    }
  }
};

/** Per query client, so tests and clients never share saves; per read by its key's hash. */
const inFlight = new WeakMap<QueryClient, Map<string, Set<WriteInFlight>>>();

const savesOn = (queryClient: QueryClient, queryKey: QueryKey) => {
  const reads = inFlight.get(queryClient) ?? new Map<string, Set<WriteInFlight>>();
  inFlight.set(queryClient, reads);
  const hash = hashKey(queryKey);
  const saves = reads.get(hash) ?? new Set<WriteInFlight>();
  reads.set(hash, saves);
  return saves;
};

/** Read-only: asking about a read must not leave an entry behind. */
const savesIn = (queryClient: QueryClient, queryKey: QueryKey): readonly WriteInFlight[] => [
  ...(inFlight.get(queryClient)?.get(hashKey(queryKey)) ?? []),
];

/** False when it had settled already: TanStack runs `onError` after an `onSuccess` that threw. */
const settle = (queryClient: QueryClient, write: WriteInFlight) => {
  const reads = inFlight.get(queryClient);
  const hash = hashKey(write.queryKey);
  const saves = reads?.get(hash);
  if (!saves?.delete(write)) {
    return false;
  }
  if (saves.size === 0) {
    reads?.delete(hash);
  }
  return true;
};

/**
 * Optimistic saves of record values on one read (the grid's pages, or the record a page or a
 * peek shows): a save's values show at once, its stored record replaces the row, and a refused
 * save takes back what it showed. Wire `start` to `onMutate`, `stored` to `onSuccess` (before
 * the MutationCache applies the write's `invalidates`) and `refused` to `onError`.
 *
 * - A save settles once: a second `stored` or `refused` does nothing.
 * - A stored record replaces its row only once no other save in flight on that read marked the
 *   record, so the first answer doesn't put back the second edit's old value; saves to other
 *   records or other reads never hold it back.
 * - A refused save touches only the rows it marked, and only the fields still showing its value
 *   (a later save's edit stays); a field with no value before goes.
 * - A row not loaded at `start` gets no mark, but a stored record still replaces it once loaded.
 * - Values that don't parse show nothing: the server refuses them.
 * - Marks and reverts act on the read the save started on; `stored` also confirms on the read the
 *   surface shows now (a filter, sort or search changed mid-save): `meta.updated` only marks it
 *   stale, so it would keep showing the old value.
 */
export const optimisticWrites = <TData, TError>(
  queryClient: QueryClient,
  queryKey: DataTag<QueryKey, TData, TError>,
  rowsIn: RowsIn<TData>,
) => {
  const rewrite = (key: QueryKey, map: (row: RecordRow) => RecordRow) => {
    queryClient.setQueryData<TData>(key, (data) => (data === undefined ? data : rowsIn(data, map)));
  };
  return {
    refused: (write: WriteInFlight | undefined) => {
      if (write === undefined || !settle(queryClient, write)) {
        return;
      }
      rewrite(write.queryKey, (row) => {
        const mark = write.rows.get(row.id);
        return mark ? rowAfter(row, { kind: "reverted", write: mark }) : row;
      });
    },
    start: async (updates: readonly SavedValues[]): Promise<WriteInFlight> => {
      await queryClient.cancelQueries({ queryKey });
      const shown = new Map(
        updates.map(({ recordId, values }) => {
          const parsed = recordValuesInput.safeParse(values);
          return [recordId, parsed.success ? parsed.data : {}] as const;
        }),
      );
      const rows = new Map<string, RowWrite>();
      const data = queryClient.getQueryData(queryKey);
      if (data !== undefined) {
        const marked = rowsIn(data, (row) => {
          const written = shown.get(row.id);
          if (written === undefined) {
            return row;
          }
          rows.set(row.id, { before: row.values, written });
          return { ...row, values: { ...row.values, ...written } };
        });
        queryClient.setQueryData(queryKey, marked);
      }
      const write: WriteInFlight = { queryKey, rows };
      savesOn(queryClient, queryKey).add(write);
      return write;
    },
    stored: (write: WriteInFlight, records: readonly RecordRow[]) => {
      if (!settle(queryClient, write)) {
        return;
      }
      const byId = new Map(records.map((record) => [record.id, record] as const));
      const confirm = (key: QueryKey) => {
        const saves = savesIn(queryClient, key);
        rewrite(key, (row) => {
          const stored = byId.get(row.id);
          if (stored === undefined) {
            return row;
          }
          const othersWriting = saves.some((other) => other.rows.has(row.id));
          return rowAfter(
            row,
            othersWriting ? { kind: "superseded" } : { kind: "confirmed", stored },
          );
        });
      };
      confirm(write.queryKey);
      if (hashKey(queryKey) !== hashKey(write.queryKey)) {
        confirm(queryKey);
      }
    },
  };
};
