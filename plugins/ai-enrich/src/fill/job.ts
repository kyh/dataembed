import { z } from "zod";

import type { CellStatus, JsonValue } from "@repo/contract/crm/value-schema";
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
/** What a run that stopped without saying why tells its cells. */
const STOPPED_ERROR = "The run stopped.";
/** Cell statuses that mean a run still holds the cell: the only ones a release overwrites. */
const HELD_STATUSES = ["queued", "running"] as const satisfies readonly CellStatus[];

const fillJobInput = z.object({
  attributeIds: z.array(z.string().min(1)).min(1).max(50),
  /** Object id. */
  object: z.string().min(1),
  /** Column scans only: skip cells that already hold a value. */
  onlyEmpty: z.boolean(),
  /**
   * Explicit cells: these records × `attributeIds`, always recomputed, each marked `running` as
   * it is filled (a caller may mark them `queued` first, for feedback before the run starts; an
   * event handler doesn't, see `auto-run.ts`). Null scans every record of the object page by page.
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
  /**
   * Loaded cells waiting to be computed: marked `queued` on a column scan; explicit cells only
   * when the caller marked them (an event handler doesn't).
   */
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

/**
 * Cells this run may still hold as `queued`: the queue, plus explicit cells not loaded yet. A
 * release moves only those still queued or running, so an explicit cell nobody marked is left
 * as it is.
 */
const queuedCells = (input: FillJobInput, state: FillState, attributeIds: string[]): CellRef[] => [
  ...state.pending,
  ...(input.recordIds ? cellsOf(input.recordIds.slice(state.offset), attributeIds) : []),
];

type CellRelease = Pick<CellWrite, "error" | "status">;

/** `cells` in `setCells`-sized chunks, each with `write` applied. */
const releaseChunks = (cells: readonly CellRef[], write: CellRelease): CellWrite[][] => {
  const chunks: CellWrite[][] = [];
  for (let start = 0; start < cells.length; start += RELEASE_CHUNK) {
    chunks.push(cells.slice(start, start + RELEASE_CHUNK).map((cell) => ({ ...cell, ...write })));
  }
  return chunks;
};

/**
 * Moves this run's cells out of `queued`/`running` (to idle on cancel, failed on error). Each
 * write is conditional on the cell still being queued or running, checked atomically by the
 * record service, so a cell another run finished meanwhile keeps its value. With `bestEffort`,
 * a chunk that can't be written is logged and the rest still go; the raw error stays in the
 * server log (the run log is read by the workspace).
 */
const releaseCells = async (
  ctx: PluginContext,
  objectId: string,
  cells: readonly CellRef[],
  write: CellRelease,
  { bestEffort = false }: { bestEffort?: boolean } = {},
) => {
  for (const chunk of releaseChunks(cells, write)) {
    try {
      await ctx.records.setCells({ cells: chunk, object: objectId, onlyIfStatus: HELD_STATUSES });
    } catch (error) {
      if (!bestEffort) {
        throw error;
      }
      console.warn(`[plugin:${ctx.pluginId}] couldn't release ${chunk.length} cells`, error);
      ctx.log.warn(`${chunk.length} cells couldn't be released; run them again to clear them.`);
    }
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
    total: state.total ?? (page.total === null ? null : page.total.count * attributeIds.length),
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

const isHeld = (status: CellStatus | undefined) =>
  status !== undefined && HELD_STATUSES.some((held) => held === status);

/**
 * The cells a column scan's last step may have loaded and started before it threw: the page
 * after the saved cursor (the step loads one only when the saved queue is empty), where still
 * queued or running. With `onlyEmpty`, cells holding a value are skipped: this run never queued
 * those. None when that page can't be read.
 */
const heldOnNextPage = async (
  ctx: PluginContext,
  input: FillJobInput,
  state: FillState,
  attributeIds: string[],
): Promise<CellRef[]> => {
  if (input.recordIds || state.exhausted || state.pending.length > 0 || attributeIds.length === 0) {
    return [];
  }
  try {
    const page = await ctx.records.list({
      attributeIds,
      cursor: state.cursor ?? undefined,
      limit: PAGE_SIZE,
      object: input.object,
    });
    return page.rows.flatMap((row) =>
      attributeIds.flatMap((attributeId) =>
        isHeld(row.cells[attributeId]?.status) &&
        (!input.onlyEmpty || isEmptyValue(row.values[attributeId]))
          ? [{ attributeId, recordId: row.id }]
          : [],
      ),
    );
  } catch (error) {
    console.warn(`[plugin:${ctx.pluginId}] couldn't read the cells of a stopped run`, error);
    return [];
  }
};

/**
 * The run's attributes that are still AI attributes of its object: a deleted object's or
 * attribute's cells are gone, and writing one would fail its whole chunk. All of them when the
 * object can't be read.
 */
const liveAttributeIds = async (ctx: PluginContext, input: FillJobInput): Promise<string[]> => {
  try {
    const schema = await ctx.objects.get(input.object);
    return schema ? liveAiAttributeIds(schema.attributes, input.attributeIds) : [];
  } catch (error) {
    console.warn(`[plugin:${ctx.pluginId}] couldn't read the object of a stopped run`, error);
    return input.attributeIds;
  }
};

/**
 * Releases what an ended run still holds (the engine's `onAbandon` for a run it ended without a
 * settling step, and a step that fails the run): its queued cells (the saved queue and the
 * explicit cells not loaded yet), including the head batch a failed step may have started. With
 * `lastStepFailed` on a column scan whose saved queue was empty, the step that threw may also
 * have loaded and started the next page, which the saved state doesn't list yet, so that page's
 * held cells are released too. Otherwise no step has thrown since the last one that returned, so
 * nothing is in flight past the saved cursor and that page isn't touched; that holds whatever
 * ended the run, the plugin being turned off or the starter losing access included. Every
 * release is conditional on the cell still being queued or running, so finished cells, this
 * run's or another's, keep their values. A cell another run still holds can still be released
 * with it (cells don't record their run). Best effort: every chunk is tried.
 */
const abandon: NonNullable<FillJob["onAbandon"]> = async ({
  ctx,
  error,
  input,
  lastStepFailed,
  outcome,
  state,
}) => {
  const current = state ?? initialState(input);
  const attributeIds = await liveAttributeIds(ctx, input);
  const live = new Set(attributeIds);
  const queued = queuedCells(input, current, attributeIds).filter((cell) =>
    live.has(cell.attributeId),
  );
  const loaded = lastStepFailed ? await heldOnNextPage(ctx, input, current, attributeIds) : [];
  const write: CellRelease =
    outcome === "cancelled"
      ? { error: null, status: "idle" }
      : { error: error ?? STOPPED_ERROR, status: "failed" };
  await releaseCells(ctx, input.object, [...queued, ...loaded], write, { bestEffort: true });
};

type FillJob = JobDefinition<typeof fillJobInput, typeof fillState>;

const step = async (
  ctx: PluginContext,
  input: FillJobInput,
  run: RunHandle,
  previous: FillState | null,
): Promise<JobStepResult<FillState>> => {
  const state = previous ?? initialState(input);
  const resolved = await resolveFillScope(ctx, input.object);
  if (!resolved.ok) {
    // Final (AI isn't configured, or the object is gone): release the run's cells as an ended
    // run does, failed with the reason, and fail the run without a retry.
    const { error } = resolved;
    await abandon({ ctx, error, input, lastStepFailed: false, outcome: "failed", state });
    return { done: true, failure: error, progress: progressOf(state), state };
  }
  const { scope } = resolved;
  const attributeIds = liveAiAttributeIds(scope.attributes, input.attributeIds);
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
 * most that one batch. Fails the run, without a retry, when AI isn't configured or the object is
 * gone, marking its queued cells failed.
 * Cancellation is checked at the start of each step and before each cell: the untouched cells
 * go back to idle and the step returns `done` with `result.cancelled: true`. A run the engine
 * ends without such a step (its starter lost access, the plugin was turned off, its retries ran
 * out) releases its cells in `onAbandon`: idle when cancelled, failed with the run's error.
 * Every release only moves cells that are still queued or running (`onlyIfStatus`), so it never
 * overwrites a cell another run already finished.
 */
export const fillJob: FillJob = {
  id: FILL_JOB_ID,
  input: fillJobInput,
  onAbandon: abandon,
  state: fillState,
  step: ({ ctx, input, run, state }) => step(ctx, input, run, state),
};
