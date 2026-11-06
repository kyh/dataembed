import { z } from "zod";

import { describeModelError } from "@repo/plugin-sdk/model-error";
import type {
  JobDefinition,
  JobStepResult,
  PluginContext,
  RunHandle,
} from "@repo/plugin-sdk/server";

import { warnRaw } from "../lib/safe-error";
import type { WebSearchSettings } from "../manifest";
import { extractableFields } from "../records/fields";
import { dedupeMode, findUrlAttribute } from "../records/url-attribute";
import type { FusedResult } from "../search/fusion";
import { fuseRankedLists, fusedResultSchema } from "../search/fusion";
import { NO_PROVIDER_MESSAGE, resolveProviders } from "../search/providers/resolve-providers";
import type { ProviderFailure } from "../search/search-all";
import { searchAll } from "../search/search-all";
import type { CandidateOutcome, ExtractTarget } from "./extract";
import { processCandidate, writableLabelAttribute } from "./extract";
import { MAX_LIMIT, MAX_QUERY_CHARS } from "./input";
import type { SearchPlan } from "./plan";
import { fallbackPlan, planSearch } from "./plan";

export const FIND_RECORDS_JOB_ID = "find-records";

/** Candidates handled per step: page fetch + extraction for 4 pages fits the ~20 s budget. */
const EXTRACT_BATCH = 4;
/** Fused results kept while searching; ranks beyond this never reach the extraction queue. */
const MAX_FUSED = 300;
/** Candidates queued for extraction, as a multiple of the record limit (many get skipped). */
const QUEUE_FACTOR = 3;
const MAX_QUEUE = 150;
/** Results asked of each provider per query. */
const MIN_PER_QUERY = 10;
const MAX_PER_QUERY = 50;
/** Failed providers named in the run's failure message. */
const MAX_FAILURE_SUMMARIES = 3;
/**
 * Steps in a row whose time ran out with nothing done. At this many the query (or the batch's
 * unfinished candidates) is given up as timed out, so a provider or page that always outlasts the
 * step budget can't loop the run forever.
 */
const MAX_STALLS = 3;
/**
 * Steps a candidate may be cut short by the step's time. At this many it is given up as "took
 * too long", whatever else its batches finished, so one slow page can't be fetched and read
 * again (another model call each time) on every step until the queue drains.
 */
const MAX_INTERRUPTIONS = 3;

const findRecordsJobInput = z.object({
  limit: z.number().int().min(1).max(MAX_LIMIT),
  /** Object id. */
  object: z.string().min(1),
  query: z.string().min(1).max(MAX_QUERY_CHARS),
});
export type FindRecordsJobInput = z.infer<typeof findRecordsJobInput>;

const findRecordsState = z.object({
  /** Fused results while searching; the remaining extraction queue afterwards. */
  candidates: z.array(fusedResultSchema),
  created: z.number().int(),
  failed: z.number().int(),
  /** Field slugs the plan chose; null = every extractable field. */
  fieldSlugs: z.array(z.string()).nullable(),
  /** Queued candidates cut short by the step's time, by URL (see `MAX_INTERRUPTIONS`). */
  interruptions: z.record(z.string(), z.number().int()),
  phase: z.enum(["search", "extract"]),
  /** Safe summaries of failed provider calls ("Exa timed out"), deduped, at most 3. */
  providerFailures: z.array(z.string()),
  /** Provider calls that answered with a list, even an empty one. */
  providerSuccesses: z.number().int(),
  queries: z.array(z.string()),
  queryIndex: z.number().int(),
  recordIds: z.array(z.string()),
  skipped: z.number().int(),
  /** Steps in a row that ran out of time without progress (see `MAX_STALLS`). */
  stalls: z.number().int(),
});
type FindRecordsState = z.infer<typeof findRecordsState>;
type StepResult = JobStepResult<FindRecordsState>;

/**
 * The object and how records are written to it, re-read each step so edits apply mid-run; or
 * why the run can't go on (`failure`: the object was deleted or stopped accepting records).
 */
const loadTarget = async (ctx: PluginContext, objectId: string) => {
  const schema = await ctx.objects.get(objectId);
  if (!schema) {
    return { failure: "The object no longer exists." } as const;
  }
  const { attributes, object } = schema;
  if (!object.canInsert) {
    return { failure: `${object.labelPlural} doesn't accept new records.` } as const;
  }
  const urlAttribute = findUrlAttribute(attributes);
  const labelAttribute = writableLabelAttribute(object, attributes, urlAttribute);
  const setSeparately = new Set([labelAttribute?.id, urlAttribute?.attribute.id]);
  const fields = extractableFields(
    attributes.filter((attribute) => !setSeparately.has(attribute.id)),
  );
  return { failure: null, fields, labelAttribute, object, urlAttribute };
};

const resultOf = (state: FindRecordsState, cancelled = false) => ({
  cancelled,
  created: state.created,
  failed: state.failed,
  recordIds: state.recordIds,
  skipped: state.skipped,
});

const finishCancelled = async (run: RunHandle, state: FindRecordsState): Promise<StepResult> => {
  await run.log("info", `Cancelled after creating ${state.created} records.`);
  return { done: true, result: resultOf(state, true), state };
};

/** The state before planning; also what a run cancelled or failed before its plan ends with. */
const initialState = (plan: SearchPlan): FindRecordsState => ({
  candidates: [],
  created: 0,
  failed: 0,
  fieldSlugs: plan.fieldSlugs,
  interruptions: {},
  phase: "search",
  providerFailures: [],
  providerSuccesses: 0,
  queries: plan.queries,
  queryIndex: 0,
  recordIds: [],
  skipped: 0,
  stalls: 0,
});

const planStep = async (
  ctx: PluginContext<WebSearchSettings>,
  input: FindRecordsJobInput,
  run: RunHandle,
): Promise<StepResult> => {
  const unplanned = initialState({ fieldSlugs: null, queries: [] });
  if (await run.isCancelled()) {
    return finishCancelled(run, unplanned);
  }
  const [target, model] = await Promise.all([loadTarget(ctx, input.object), ctx.ai.model()]);
  if (target.failure !== null) {
    return { done: true, failure: target.failure, state: unplanned };
  }
  const { fields, object } = target;
  let plan = fallbackPlan(input.query);
  if (model) {
    try {
      plan = await planSearch({
        fields,
        maxQueries: ctx.settings.maxQueries,
        model,
        object,
        query: input.query,
        signal: ctx.signal,
      });
    } catch (error) {
      warnRaw("planning failed", error);
      await run.log(
        "warn",
        `Planning failed. ${describeModelError(error)} Searching for the request as written.`,
      );
    }
  } else {
    await run.log("info", "AI isn't configured: searching for the request as written.");
  }
  await run.log("info", `Searching for: ${plan.queries.join(" · ")}`);

  return {
    done: false,
    progress: { done: 0, label: "Searching the web", total: input.limit },
    state: initialState(plan),
  };
};

/**
 * Adds a search's failures to the run's: each new summary is logged once (the raw error goes to
 * the server log), and at most `MAX_FAILURE_SUMMARIES` are kept for the failure message.
 */
const recordProviderFailures = async (
  run: RunHandle,
  known: readonly string[],
  failures: readonly ProviderFailure[],
) => {
  const summaries = [...known];
  for (const failure of failures) {
    warnRaw(`${failure.provider} search failed`, failure.cause);
    if (!summaries.includes(failure.summary)) {
      summaries.push(failure.summary);
      await run.log("warn", `${failure.summary}.`);
    }
  }
  return summaries.slice(0, MAX_FAILURE_SUMMARIES);
};

const searchStep = async (
  ctx: PluginContext,
  input: FindRecordsJobInput,
  run: RunHandle,
  state: FindRecordsState,
): Promise<StepResult> => {
  const query = state.queries[state.queryIndex];
  const queryCount = state.queries.length;
  if (query === undefined) {
    return { done: false, state: { ...state, phase: "extract" } };
  }
  const [providers, target] = await Promise.all([
    resolveProviders(ctx),
    loadTarget(ctx, input.object),
  ]);
  // A provider key removed (or the model moved off the gateway) since the run started.
  if (providers.length === 0) {
    return { done: true, failure: NO_PROVIDER_MESSAGE, state };
  }
  if (target.failure !== null) {
    return { done: true, failure: target.failure, state };
  }
  const { failures, lists } = await searchAll({
    limit: Math.min(MAX_PER_QUERY, Math.max(MIN_PER_QUERY, input.limit)),
    providers,
    queries: [query],
    signal: ctx.signal,
  });
  if (ctx.signal.aborted) {
    if (await run.isCancelled()) {
      return finishCancelled(run, state);
    }
    // The step's time ran out, and the failures are just the abort: search this query again
    // next step. The last try keeps what arrived and counts the rest as timed out.
    const stalls = state.stalls + 1;
    if (stalls < MAX_STALLS) {
      return { done: false, state: { ...state, stalls } };
    }
  }

  const providerFailures = await recordProviderFailures(run, state.providerFailures, failures);
  const providerSuccesses = state.providerSuccesses + lists.length;
  const fused = fuseRankedLists(state.candidates, lists, {
    keyBy: dedupeMode(target.urlAttribute),
  }).slice(0, MAX_FUSED);
  const queryIndex = state.queryIndex + 1;
  const searched = queryIndex >= queryCount;
  const candidates = searched
    ? fused.slice(0, Math.min(MAX_QUEUE, input.limit * QUEUE_FACTOR))
    : fused;
  const next: FindRecordsState = {
    ...state,
    candidates,
    phase: searched ? "extract" : "search",
    providerFailures,
    providerSuccesses,
    queryIndex,
    stalls: 0,
  };
  if (searched && providerSuccesses === 0 && providerFailures.length > 0) {
    return {
      done: true,
      failure: `Every search provider failed: ${providerFailures.join("; ")}.`,
      state: next,
    };
  }
  if (searched) {
    await run.log("info", `Found ${candidates.length} candidate pages.`);
  }
  if (searched && candidates.length === 0) {
    return { done: true, result: resultOf(next), state: next };
  }
  return {
    done: false,
    progress: {
      done: 0,
      label: searched ? "Reading pages" : `Searched ${queryIndex} of ${queryCount} queries`,
      total: input.limit,
    },
    state: next,
  };
};

type FinishedOutcome = Exclude<CandidateOutcome, { kind: "interrupted" }>;

const logOutcome = async (run: RunHandle, url: string, outcome: FinishedOutcome) => {
  switch (outcome.kind) {
    case "created": {
      await run.log("info", `Created "${outcome.label}" from ${url}`);
      return;
    }
    case "skipped": {
      await run.log("info", `Skipped ${url}: ${outcome.reason}`);
      return;
    }
    default: {
      await run.log("warn", `Failed on ${url}: ${outcome.error}`);
    }
  }
};

/**
 * Counts the batch's finished candidates into the state. Unfinished ones (not started, or cut
 * short by the step's time) go back to the front of the queue, so the next step takes them
 * first; one cut short `MAX_INTERRUPTIONS` times is given up instead (`givenUp`, counted as
 * failed). `stalled`: the step's time ran out before any candidate of the batch finished.
 */
const settleBatch = (
  state: FindRecordsState,
  batch: readonly FusedResult[],
  outcomes: readonly (CandidateOutcome | null)[],
) => {
  const next = { ...state };
  const interruptions = new Map(Object.entries(state.interruptions));
  const requeued: FusedResult[] = [];
  const givenUp: FusedResult[] = [];
  for (const [index, candidate] of batch.entries()) {
    const outcome = outcomes[index] ?? null;
    if (outcome === null) {
      requeued.push(candidate);
      continue;
    }
    if (outcome.kind === "interrupted") {
      const count = (interruptions.get(candidate.url) ?? 0) + 1;
      if (count < MAX_INTERRUPTIONS) {
        interruptions.set(candidate.url, count);
        requeued.push(candidate);
        continue;
      }
      givenUp.push(candidate);
      next.failed += 1;
    } else if (outcome.kind === "created") {
      next.created += 1;
      next.recordIds = [...next.recordIds, outcome.recordId];
    } else if (outcome.kind === "skipped") {
      next.skipped += 1;
    } else {
      next.failed += 1;
    }
    interruptions.delete(candidate.url);
  }
  next.candidates = [...requeued, ...state.candidates.slice(batch.length)];
  next.interruptions = Object.fromEntries(interruptions);
  const stalled = requeued.length > 0 && requeued.length === batch.length;
  next.stalls = stalled ? state.stalls + 1 : 0;
  return { givenUp, next, requeued, stalled };
};

/** Candidates given up as out of time: logged as failed, dropped from the queue's head. */
const logTookTooLong = async (run: RunHandle, candidates: readonly FusedResult[]) => {
  for (const candidate of candidates) {
    await logOutcome(run, candidate.url, { error: "took too long", kind: "failed" });
  }
};

/** The same candidates ran out of time `MAX_STALLS` steps in a row: give up on them. */
const giveUpOnStalled = async (
  run: RunHandle,
  state: FindRecordsState,
  stalled: readonly FusedResult[],
): Promise<FindRecordsState> => {
  await logTookTooLong(run, stalled);
  const urls = new Set(stalled.map((candidate) => candidate.url));
  return {
    ...state,
    candidates: state.candidates.slice(stalled.length),
    failed: state.failed + stalled.length,
    interruptions: Object.fromEntries(
      Object.entries(state.interruptions).filter(([url]) => !urls.has(url)),
    ),
    stalls: 0,
  };
};

const extractStep = async (
  ctx: PluginContext,
  input: FindRecordsJobInput,
  run: RunHandle,
  state: FindRecordsState,
): Promise<StepResult> => {
  const [loaded, model] = await Promise.all([loadTarget(ctx, input.object), ctx.ai.model()]);
  if (loaded.failure !== null) {
    return { done: true, failure: loaded.failure, state };
  }
  const { fields, labelAttribute, object, urlAttribute } = loaded;
  const chosen = state.fieldSlugs === null ? null : new Set(state.fieldSlugs);
  const target: ExtractTarget = {
    fields: chosen ? fields.filter((field) => chosen.has(field.attribute.slug)) : fields,
    labelAttribute,
    model,
    object,
    query: input.query,
    urlAttribute,
  };

  const wanted = input.limit - state.created;
  const batch = state.candidates.slice(0, Math.min(EXTRACT_BATCH, wanted));
  // The whole batch at once; a failure (a log write) is rethrown once every candidate settled,
  // so nothing the step started outlives it.
  const calls = await Promise.allSettled(
    batch.map(async (candidate) => {
      if (ctx.signal.aborted || (await run.isCancelled())) {
        return null;
      }
      const outcome = await processCandidate({ candidate, ctx, target });
      if (outcome.kind !== "interrupted") {
        await logOutcome(run, candidate.url, outcome);
      }
      return outcome;
    }),
  );
  const outcomes = calls.map((call) => {
    if (call.status === "rejected") {
      throw call.reason;
    }
    return call.value;
  });

  const settled = settleBatch(state, batch, outcomes);
  let { next } = settled;
  await logTookTooLong(run, settled.givenUp);
  if (settled.requeued.length > 0 && (await run.isCancelled())) {
    return finishCancelled(run, next);
  }
  if (settled.stalled && next.stalls < MAX_STALLS) {
    return { done: false, state: next };
  }
  if (settled.stalled) {
    next = await giveUpOnStalled(run, next, settled.requeued);
  }

  const done = next.created >= input.limit || next.candidates.length === 0;
  if (done) {
    await run.log(
      "info",
      `Done: created ${next.created}, skipped ${next.skipped}, failed ${next.failed}.`,
    );
  }
  return {
    done,
    progress: {
      done: next.created,
      label: `Created ${next.created} of up to ${input.limit}`,
      total: input.limit,
    },
    result: done ? resultOf(next) : undefined,
    state: next,
  };
};

/**
 * Find records: plan queries (AI) → one search step per query, fused with RRF → extraction
 * steps of 4 pages each until `limit` records exist or the queue runs dry. State carries the
 * remaining queue and counts; every step is safe to re-run (see `processCandidate`). A cancel
 * seen at the start of a step (planning included) or between candidates finishes the run with
 * `result.cancelled: true`; records already created are kept. A step whose time budget runs out
 * (its signal aborts without a cancel) keeps its unfinished work for the next step, and what it
 * finished; a candidate cut short `MAX_INTERRUPTIONS` times, or a query or batch with
 * `MAX_STALLS` such steps in a row without progress, is given up as timed out. The run fails,
 * without a retry, when every provider call failed (with their reasons), or once the object is
 * gone, stops accepting records or has no search provider left.
 */
export const findRecordsJob: JobDefinition<
  typeof findRecordsJobInput,
  typeof findRecordsState,
  WebSearchSettings
> = {
  id: FIND_RECORDS_JOB_ID,
  input: findRecordsJobInput,
  state: findRecordsState,
  step: async ({ ctx, input, run, state }) => {
    if (!state) {
      return planStep(ctx, input, run);
    }
    if (await run.isCancelled()) {
      return finishCancelled(run, state);
    }
    return state.phase === "search"
      ? searchStep(ctx, input, run, state)
      : extractStep(ctx, input, run, state);
  },
};
