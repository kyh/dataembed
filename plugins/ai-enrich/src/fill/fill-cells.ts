import { z } from "zod";

import type { CellWrite } from "@repo/plugin-sdk/server";

import { aiConfigOf } from "../config";
import { mapWithConcurrency } from "../lib/concurrency";
import type { CellTask, FillScope } from "./compute-cell";
import { computeCell } from "./compute-cell";

/** Model calls in flight at once while filling. */
export const FILL_CONCURRENCY = 4;

export const cellRefSchema = z.object({ attributeId: z.string(), recordId: z.string() });
export type CellRef = z.infer<typeof cellRefSchema>;

export interface BatchOutcome {
  failed: number;
  /** The first failure's message, for the run log. */
  firstError: string | null;
  filled: number;
  /** Cells whose record or attribute no longer exists. */
  skipped: number;
  /** Cells not started because the run was cancelled; their status is untouched. */
  unstarted: CellRef[];
}

const INVALID_CONFIG =
  "This AI attribute's configuration is invalid; edit the attribute to fix it.";

/** Writes that mark cells waiting for a run, clearing any earlier error. */
export const queuedWrites = (cells: readonly CellRef[]): CellWrite[] =>
  cells.map((cell) => ({ ...cell, error: null, status: "queued" }));

/** The cross product of records and attributes, records first (fills row by row). */
export const cellsOf = (recordIds: readonly string[], attributeIds: readonly string[]): CellRef[] =>
  recordIds.flatMap((recordId) => attributeIds.map((attributeId) => ({ attributeId, recordId })));

/**
 * Fills a batch of cells: loads their records, marks each `running` as it starts, computes it
 * (see `computeCell`) and writes `done`/`failed` as soon as it finishes, with up to
 * {@link FILL_CONCURRENCY} model calls at once. `isCancelled` is checked before each cell. When a
 * cell's write throws, no further cell starts, and the batch throws once the cells in flight have
 * finished, so nothing it started outlives the step.
 */
export const fillCells = async (options: {
  cells: readonly CellRef[];
  isCancelled: () => Promise<boolean>;
  scope: FillScope;
}): Promise<BatchOutcome> => {
  const { cells, isCancelled, scope } = options;
  const { ctx, object } = scope;
  const attributes = new Map(scope.attributes.map((attribute) => [attribute.id, attribute]));
  const recordIds = [...new Set(cells.map((cell) => cell.recordId))];
  const rows = await ctx.records.getMany({ object: object.id, recordIds });
  const records = new Map(rows.map((row) => [row.id, row]));

  const outcome: BatchOutcome = {
    failed: 0,
    filled: 0,
    firstError: null,
    skipped: 0,
    unstarted: [],
  };
  const tasks: { cell: CellRef; task: CellTask }[] = [];
  const invalid: CellWrite[] = [];
  for (const cell of cells) {
    const attribute = attributes.get(cell.attributeId);
    const record = records.get(cell.recordId);
    const config = attribute ? aiConfigOf(attribute) : null;
    if (!attribute || !record) {
      outcome.skipped += 1;
    } else if (config) {
      tasks.push({ cell, task: { attribute, config, record } });
    } else {
      invalid.push({ ...cell, error: INVALID_CONFIG, status: "failed" });
    }
  }
  if (invalid.length > 0) {
    await ctx.records.setCells({ cells: invalid, object: object.id });
    outcome.failed += invalid.length;
    outcome.firstError = INVALID_CONFIG;
  }

  const writes = await mapWithConcurrency(tasks, FILL_CONCURRENCY, async ({ cell, task }) => {
    if (await isCancelled()) {
      outcome.unstarted.push(cell);
      return null;
    }
    await ctx.records.setCells({
      cells: [{ ...cell, error: null, status: "running" }],
      object: object.id,
    });
    const write = await computeCell(scope, task);
    await ctx.records.setCells({ cells: [write], object: object.id });
    return write;
  });
  for (const write of writes) {
    if (write?.status === "done") {
      outcome.filled += 1;
    } else if (write?.status === "failed") {
      outcome.failed += 1;
      outcome.firstError ??= write.error ?? null;
    }
  }
  return outcome;
};
