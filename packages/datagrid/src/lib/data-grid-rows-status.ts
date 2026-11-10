import type { FinalFailure, RetryableFailure } from "@repo/contract/failure";
import type { RecordTotal } from "@repo/contract/record/record-schema";

/**
 * The grid's rows as a load status: the only load input of `DataGrid` and `DataGridRowCount`, so
 * a grid can't page past its last row, hide a failure, or offer a retry that can't help.
 */

/**
 * A read that failed: `retry` only where another try may answer differently. The plugin SDK's
 * `ReadFailure` in shape, so a host passes `readStateOf`'s failures as they are.
 */
export type RowsFailure =
  | { failure: FinalFailure; kind: "unavailable" }
  | { failure: RetryableFailure; kind: "failed"; retry: () => void };

/** Pages past the loaded rows. */
export type MoreRows =
  | { kind: "none" }
  /** The grid calls `load` itself as the viewport nears the last loaded row. */
  | { kind: "available"; load: () => void }
  | { kind: "loading" }
  /** Never retried on scroll: only by its Try again. */
  | { kind: "failed"; read: RowsFailure };

export type GridRowsStatus =
  /** No answer yet; pass no rows. */
  | { kind: "loading" }
  /** The first page failed; pass no rows. */
  | { kind: "failed"; read: RowsFailure }
  /** The rows shown answer the previous query while a changed one loads: they never page. */
  | { kind: "replacing"; total: RecordTotal | null }
  | { kind: "ready"; more: MoreRows; total: RecordTotal | null };

/** Rows already in hand: no paging, no total but their count. */
export const ALL_ROWS_LOADED: GridRowsStatus = {
  kind: "ready",
  more: { kind: "none" },
  total: null,
};

/** The next page loads once the last rendered row is this close to the last loaded one. */
export const END_REACHED_THRESHOLD = 10;

/** The rows a page was last asked for; null when armed. */
export type EndLatch = readonly unknown[] | null;

/** The latch after a render, and the page to ask for now, if any. */
export interface EndReached {
  latch: EndLatch;
  load: (() => void) | null;
}

/**
 * The end-of-rows latch: asks for the next page once per set of loaded rows (a new page or a new
 * query is a new array), at once with no rows loaded, and re-arms while a page loads or after it
 * fails, so a page cancelled meanwhile is asked for again. `DataGrid`'s; exported for its test.
 */
export const endReached = (
  status: GridRowsStatus,
  latch: EndLatch,
  { lastRenderedIndex, rows }: { lastRenderedIndex: number; rows: readonly unknown[] },
): EndReached => {
  if (status.kind !== "ready") {
    return { latch, load: null };
  }
  const { more } = status;
  switch (more.kind) {
    case "none": {
      return { latch, load: null };
    }
    case "loading":
    case "failed": {
      return { latch: null, load: null };
    }
    case "available": {
      const isNearEnd = lastRenderedIndex >= rows.length - 1 - END_REACHED_THRESHOLD;
      return isNearEnd && latch !== rows ? { latch: rows, load: more.load } : { latch, load: null };
    }
    default: {
      return more satisfies never;
    }
  }
};
