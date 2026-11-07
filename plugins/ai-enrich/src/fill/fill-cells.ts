import { z } from "zod";

import type { CellWrite } from "@repo/contract/crm/value-schema";
import { attributeErrorData } from "@repo/contract/error-data";
import { mapWithConcurrency } from "@repo/plugin-sdk/util";

import { aiConfigOf } from "../config";
import type { CellTask, FillScope } from "./compute-cell";
import { computeCell } from "./compute-cell";

/** Model calls in flight at once while filling. */
const FILL_CONCURRENCY = 4;

export const cellRefSchema = z.object({ attributeId: z.string(), recordId: z.string() });
export type CellRef = z.infer<typeof cellRefSchema>;

interface BatchOutcome {
  failed: number;
  /** The first failure's message, for the run log. */
  firstError: string | null;
  filled: number;
  /** Cells whose record or attribute no longer exists, or that a later write took over. */
  skipped: number;
  /** Cells not started because the run was cancelled; their status is untouched. */
  unstarted: CellRef[];
}

const INVALID_CONFIG =
  "This AI attribute's configuration is invalid; edit the attribute to fix it.";
const UNFIT_ANSWER = "The model's answer doesn't fit this field.";

/**
 * How the record service refuses a cell for its field (see `RecordsApi.setCells`): a value the
 * field doesn't take as it is now, or a field that is gone. Every other error is a real failure.
 */
const fieldRefusal = z.object({
  code: z.literal("BAD_REQUEST"),
  data: attributeErrorData,
  message: z.string(),
});

/** Writes that mark cells waiting for a run, clearing any earlier error. */
export const queuedWrites = (cells: readonly CellRef[]): CellWrite[] =>
  cells.map((cell) => ({ ...cell, error: null, status: "queued" }));

/** The cross product of records and attributes, records first (fills row by row). */
export const cellsOf = (recordIds: readonly string[], attributeIds: readonly string[]): CellRef[] =>
  recordIds.flatMap((recordId) => attributeIds.map((attributeId) => ({ attributeId, recordId })));

/**
 * What became of one cell's write: stored, not stored (its record is gone, or a later write of the
 * cell came first), or refused by its field.
 */
type WriteResult = { kind: "lost" | "written" } | { kind: "refused"; message: string };

const writeCell = async (scope: FillScope, write: CellWrite): Promise<WriteResult> => {
  try {
    const { written } = await scope.ctx.records.setCells({
      cells: [write],
      object: scope.object.id,
    });
    return { kind: written > 0 ? "written" : "lost" };
  } catch (error) {
    const refusal = fieldRefusal.safeParse(error);
    if (!refusal.success) {
      throw error;
    }
    return { kind: "refused", message: refusal.data.message };
  }
};

/**
 * Marks a cell `running`, computes it and writes the result. A value its field refuses (the field
 * changed since the run read it) fails this cell alone, its old value kept, with the refusal's
 * words. Answers the write that stuck, or null when none did: its record is gone, its field is
 * and refuses even a status, or a later write of the cell came first (a lost mark ends the cell
 * there: the run leaves that write alone).
 */
const fillCell = async (
  scope: FillScope,
  { cell, task }: { cell: CellRef; task: CellTask },
): Promise<CellWrite | null> => {
  const marked = await writeCell(scope, { ...cell, error: null, status: "running" });
  if (marked.kind !== "written") {
    return null;
  }
  const write = await computeCell(scope, task);
  const result = await writeCell(scope, write);
  if (result.kind !== "refused") {
    return result.kind === "written" ? write : null;
  }
  const failed: CellWrite = {
    ...cell,
    error: `${UNFIT_ANSWER} ${result.message}`,
    status: "failed",
  };
  const settled = await writeCell(scope, failed);
  return settled.kind === "written" ? failed : null;
};

/**
 * Fills a batch of cells: loads their records, marks each `running` as it starts, computes it
 * (see `computeCell`) and writes `done`/`failed` as soon as it finishes, with up to
 * {@link FILL_CONCURRENCY} model calls at once. `isCancelled` is checked before each cell. A cell
 * its field refuses settles alone (see `fillCell`). When any other write fails, no further cell
 * starts, and the batch throws once the cells in flight have finished, so nothing it started
 * outlives the step.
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
    const { written } = await ctx.records.setCells({ cells: invalid, object: object.id });
    outcome.failed += written;
    outcome.skipped += invalid.length - written;
    outcome.firstError = written > 0 ? INVALID_CONFIG : null;
  }

  const writes = await mapWithConcurrency(tasks, FILL_CONCURRENCY, async (entry) => {
    if (await isCancelled()) {
      outcome.unstarted.push(entry.cell);
      return null;
    }
    const write = await fillCell(scope, entry);
    if (!write) {
      outcome.skipped += 1;
    }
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
