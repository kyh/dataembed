import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type {
  CellWrite,
  JobDefinition,
  JobStepResult,
  PluginContext,
  RunHandle,
} from "@repo/plugin-sdk/server";

import type { FillScope } from "./compute-cell";
import type { CellRef } from "./fill-cells";
import { cellRefSchema, cellsOf, fillCells, queuedWrites } from "./fill-cells";
import { liveAiAttributeIds, resolveFillScope } from "./scope";

export const FILL_JOB_ID = "fill";

/** Records loaded per page while scanning a column. */
const PAGE_SIZE = 50;
/** Cells computed per step: about two rounds of concurrent model calls. */
const BATCH_SIZE = 8;
/** Cells per `setCells` call when releasing queued cells. */
const RELEASE_CHUNK = 500;

export const fillJobInput = z.object({
  attributeIds: z.array(z.string().min(1)).min(1).max(50),
  /** Object id. */
  object: z.string().min(1),
  /** Column scans only: skip cells that already hold a value. */
  onlyEmpty: z.boolean(),
  /**
   * Explicit cells: these records × `attributeIds`, already marked `queued` by the caller and
   * always recomputed. Null scans every record of the object page by page.
   */
  recordIds: z.array(z.string().min(1)).max(500).nullable(),
});
export type FillJobInput = z.infer<typeof fillJobInput>;

const fillState = z.object({
  /** Keyset cursor of the next page (column scans). */
  cursor: z.string().nullable(),
  /** Nothing left to load: the queue is all that remains. */
  exhausted: z.boolean(),
  failed: z.number().int(),
  filled: z.number().int(),
  /** Next index into `recordIds` to load (explicit cells). */
  offset: z.number().int(),
  /** Loaded cells waiting to be computed, already marked `queued`. */
  pending: z.array(cellRefSchema),
  /** Cells handled so far: computed, failed or skipped. */
  processed: z.number().int(),
  /** Cells to handle; an estimate for column scans. */
  total: z.number().int().nullable(),
});
type FillState = z.infer<typeof fillState>;

const initialState = (input: FillJobInput): FillState => ({
  cursor: null,
  exhausted: false,
  failed: 0,
  filled: 0,
  offset: 0,
  pending: [],
  processed: 0,
  total: input.recordIds ? input.recordIds.length * input.attributeIds.length : null,
});

const isEmptyValue = (value: JsonValue | undefined): boolean =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

/** Cells still marked `queued` for this run: the queue, plus explicit cells not loaded yet. */
const queuedCells = (input: FillJobInput, state: FillState, attributeIds: string[]): CellRef[] => [
  ...state.pending,
  ...(input.recordIds ? cellsOf(input.recordIds.slice(state.offset), attributeIds) : []),
];

/** Moves this run's queued cells out of `queued` (to idle on cancel, failed on error). */
const releaseCells = async (
  ctx: PluginContext,
  objectId: string,
  cells: readonly CellRef[],
  write: Pick<CellWrite, "error" | "status">,
) => {
  for (let start = 0; start < cells.length; start += RELEASE_CHUNK) {
    const chunk = cells.slice(start, start + RELEASE_CHUNK).map((cell) => ({ ...cell, ...write }));
    await ctx.records.setCells({ cells: chunk, object: objectId });
  }
};

/**
 * Loads the next cells into the queue: the next slice of explicit records, or the next page of
 * a column scan (skipping filled cells when `onlyEmpty`, and marking the rest `queued`).
 */
const loadMore = async (
  scope: FillScope,
  input: FillJobInput,
  state: FillState,
  attributeIds: string[],
): Promise<FillState> => {
  if (input.recordIds) {
    const chunk = input.recordIds.slice(state.offset, state.offset + PAGE_SIZE);
    const offset = state.offset + chunk.length;
    return {
      ...state,
      exhausted: offset >= input.recordIds.length,
      offset,
      pending: [...state.pending, ...cellsOf(chunk, attributeIds)],
    };
  }

  const page = await scope.ctx.records.list({
    attributeIds,
    cursor: state.cursor ?? undefined,
    limit: PAGE_SIZE,
    object: scope.object.id,
  });
  const cells = page.rows.flatMap((row) =>
    attributeIds.flatMap((attributeId) =>
      input.onlyEmpty && !isEmptyValue(row.values[attributeId])
        ? []
        : [{ attributeId, recordId: row.id }],
    ),
  );
  if (cells.length > 0) {
    await scope.ctx.records.setCells({
      cells: queuedWrites(cells),
      object: scope.object.id,
    });
  }
  const skipped = page.rows.length * attributeIds.length - cells.length;
  return {
    ...state,
    cursor: page.nextCursor,
    exhausted: page.nextCursor === null,
    pending: [...state.pending, ...cells],
    processed: state.processed + skipped,
    total: state.total ?? page.total.count * attributeIds.length,
  };
};

const progressOf = (state: FillState) => ({
  done: state.processed,
  label:
    state.failed > 0 ? `${state.filled} filled, ${state.failed} failed` : `${state.filled} filled`,
  total: state.total === null ? null : Math.max(state.total, state.processed),
});

const resultOf = (state: FillState, cancelled: boolean) => ({
  cancelled,
  failed: state.failed,
  filled: state.filled,
  processed: state.processed,
});

/** Returns this run's queued cells to idle and finishes the run as cancelled. */
const finishCancelled = async (options: {
  attributeIds: string[];
  ctx: PluginContext;
  input: FillJobInput;
  run: RunHandle;
  state: FillState;
  unstarted: readonly CellRef[];
}): Promise<JobStepResult<FillState>> => {
  const { attributeIds, ctx, input, run, state, unstarted } = options;
  const remaining = [...unstarted, ...queuedCells(input, state, attributeIds)];
  await releaseCells(ctx, input.object, remaining, { error: null, status: "idle" });
  await run.log(
    "info",
    `Cancelled: ${state.filled} filled, ${remaining.length} left as they were.`,
  );
  return { done: true, progress: progressOf(state), result: resultOf(state, true), state };
};

const step = async (
  ctx: PluginContext,
  input: FillJobInput,
  run: RunHandle,
  previous: FillState | null,
): Promise<JobStepResult<FillState>> => {
  const state = previous ?? initialState(input);
  const resolved = await resolveFillScope(ctx, input.object);
  if (!resolved.ok) {
    try {
      const cells = queuedCells(input, state, input.attributeIds);
      await releaseCells(ctx, input.object, cells, { error: resolved.error, status: "failed" });
    } catch {
      // Best effort: the run fails with the real reason either way.
    }
    throw new Error(resolved.error);
  }
  const { scope } = resolved;
  const attributeIds = liveAiAttributeIds(scope, input.attributeIds);
  if (await run.isCancelled()) {
    return finishCancelled({ attributeIds, ctx, input, run, state, unstarted: [] });
  }

  let next = state;
  if (next.pending.length === 0 && !next.exhausted && attributeIds.length > 0) {
    next = await loadMore(scope, input, next, attributeIds);
  }
  const batch = next.pending.slice(0, BATCH_SIZE);
  const outcome = await fillCells({ cells: batch, isCancelled: () => run.isCancelled(), scope });
  if (outcome.firstError) {
    await run.log("warn", `${outcome.failed} cell(s) failed: ${outcome.firstError}`);
  }
  const handled = batch.length - outcome.unstarted.length;
  next = {
    ...next,
    failed: next.failed + outcome.failed,
    filled: next.filled + outcome.filled,
    pending: next.pending.slice(batch.length),
    processed: next.processed + handled,
  };

  if (outcome.unstarted.length > 0) {
    return finishCancelled({
      attributeIds,
      ctx,
      input,
      run,
      state: next,
      unstarted: outcome.unstarted,
    });
  }

  const done = next.pending.length === 0 && (next.exhausted || attributeIds.length === 0);
  if (done) {
    await run.log("info", `Done: ${next.filled} filled, ${next.failed} failed.`);
  }
  return {
    done,
    progress: progressOf(next),
    result: done ? resultOf(next, false) : undefined,
    state: next,
  };
};

/**
 * Fills AI cells in bounded steps: load a page of cells (explicit records, or a column scan),
 * compute up to {@link BATCH_SIZE} of them, persist the queue. Re-running a step recomputes at
 * most that one batch. Fails the run (marking queued cells failed) when AI isn't configured.
 * Cancellation is checked at the start of each step and before each cell: the untouched cells
 * go back to idle and the step returns `done` with `result.cancelled: true`.
 */
export const fillJob: JobDefinition<typeof fillJobInput, typeof fillState> = {
  id: FILL_JOB_ID,
  input: fillJobInput,
  state: fillState,
  step: ({ ctx, input, run, state }) => step(ctx, input, run, state),
};
