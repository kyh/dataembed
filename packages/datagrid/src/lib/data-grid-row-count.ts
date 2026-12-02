import { countLabel } from "@repo/contract/record/record-schema";
import { formatCount } from "@repo/contract/text";

import type { GridRowsStatus } from "./data-grid-rows-status.ts";

export interface RowNoun {
  one: string;
  other: string;
}

/**
 * "50 of ~1,200 rows", or "100+ rows" with no total while pages remain; null until the rows load.
 * `noun` is null where the page already names the rows ("Deals | 30").
 */
export const rowCountText = (
  status: GridRowsStatus,
  loadedRowCount: number,
  noun: RowNoun | null,
) => {
  if (status.kind === "loading" || status.kind === "failed") {
    return null;
  }

  const { total } = status;
  const count = total?.count ?? loadedRowCount;
  const label = noun === null ? "" : ` ${count === 1 ? noun.one : noun.other}`;

  if (total === null) {
    const hasMore = status.kind === "ready" && status.more.kind !== "none";

    return `${formatCount(count)}${hasMore ? "+" : ""}${label}`;
  }

  const totalText = `${countLabel(total)}${label}`;

  return loadedRowCount < count ? `${formatCount(loadedRowCount)} of ${totalText}` : totalText;
};

/** Whether an exact count is worth offering: the total is an estimate or a floor. */
export const isCountable = (status: GridRowsStatus) =>
  (status.kind === "ready" || status.kind === "replacing") &&
  status.total !== null &&
  status.total.kind !== "exact";
