import { z } from "zod";

import type {
  JobDefinition,
  JobStepResult,
  PluginContext,
  RunHandle,
} from "@repo/plugin-sdk/server";

import { mapWithConcurrency } from "../lib/concurrency";
import { extractableFields } from "../records/fields";
import { dedupeMode, findUrlAttribute } from "../records/url-attribute";
import { fuseRankedLists, fusedResultSchema } from "../search/fusion";
import { NO_PROVIDER_MESSAGE, resolveProviders } from "../search/providers/resolve-providers";
import { searchAll } from "../search/search-all";
import { parseSettings } from "../settings";
import type { CandidateOutcome, ExtractTarget } from "./extract";
import { processCandidate, writableLabelAttribute } from "./extract";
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

export const findRecordsJobInput = z.object({
  limit: z.number().int().min(1).max(100),
  /** Object id. */
  object: z.string().min(1),
  query: z.string().min(1).max(2000),
});
export type FindRecordsJobInput = z.infer<typeof findRecordsJobInput>;

const findRecordsState = z.object({
  /** Fused results while searching; the remaining extraction queue afterwards. */
  candidates: z.array(fusedResultSchema),
  created: z.number().int(),
  failed: z.number().int(),
  /** Field slugs the plan chose; null = every extractable field. */
  fieldSlugs: z.array(z.string()).nullable(),
  phase: z.enum(["search", "extract"]),
  queries: z.array(z.string()),
  queryIndex: z.number().int(),
  recordIds: z.array(z.string()),
  skipped: z.number().int(),
});
type FindRecordsState = z.infer<typeof findRecordsState>;
type StepResult = JobStepResult<FindRecordsState>;

/** The object and how records are written to it, re-read each step so edits apply mid-run. */
const loadTarget = async (ctx: PluginContext, objectId: string) => {
  const schema = await ctx.objects.get(objectId);
  if (!schema) {
    throw new Error("The object no longer exists.");
  }
  const { attributes, object } = schema;
  if (!object.canInsert) {
    throw new Error(`${object.labelPlural} doesn't accept new records.`);
  }
  const urlAttribute = findUrlAttribute(attributes);
  const labelAttribute = writableLabelAttribute(object, attributes, urlAttribute);
  const setSeparately = new Set([labelAttribute?.id, urlAttribute?.attribute.id]);
  const fields = extractableFields(
    attributes.filter((attribute) => !setSeparately.has(attribute.id)),
  );
  return { fields, labelAttribute, object, urlAttribute };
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

/** The state before planning; also what a run cancelled before its plan ends with. */
const initialState = (plan: {
  fieldSlugs: string[] | null;
  queries: string[];
}): FindRecordsState => ({
  candidates: [],
  created: 0,
  failed: 0,
  fieldSlugs: plan.fieldSlugs,
  phase: "search",
  queries: plan.queries,
  queryIndex: 0,
  recordIds: [],
  skipped: 0,
});

const planStep = async (
  ctx: PluginContext,
  input: FindRecordsJobInput,
  run: RunHandle,
): Promise<StepResult> => {
  if (await run.isCancelled()) {
    return finishCancelled(run, initialState({ fieldSlugs: null, queries: [] }));
  }
  const { fields, object } = await loadTarget(ctx, input.object);
  const settings = parseSettings(ctx.settings);
  const model = await ctx.ai.model();

  let plan = fallbackPlan(input.query);
  if (model) {
    try {
      plan = await planSearch({
        fields,
        maxQueries: settings.maxQueries,
        model,
        object,
        query: input.query,
        signal: ctx.signal,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown error";
      await run.log("warn", `Planning failed (${reason}); searching for the request as written.`);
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
  const providers = await resolveProviders(ctx);
  if (providers.length === 0) {
    throw new Error(NO_PROVIDER_MESSAGE);
  }
  const { urlAttribute } = await loadTarget(ctx, input.object);
  const { failures, lists } = await searchAll({
    limit: Math.min(MAX_PER_QUERY, Math.max(MIN_PER_QUERY, input.limit)),
    providers,
    queries: [query],
    signal: ctx.signal,
  });
  if (ctx.signal.aborted) {
    // The providers' errors are just the abort. Unless it was a cancel, the step's time ran
    // out: search this query again next step.
    return (await run.isCancelled()) ? finishCancelled(run, state) : { done: false, state };
  }
  for (const failure of failures) {
    await run.log("warn", `${failure.provider}: ${failure.error}`);
  }

  const fused = fuseRankedLists(state.candidates, lists, {
    keyBy: dedupeMode(urlAttribute),
  }).slice(0, MAX_FUSED);
  const queryIndex = state.queryIndex + 1;
  const searched = queryIndex >= queryCount;
  const candidates = searched
    ? fused.slice(0, Math.min(MAX_QUEUE, input.limit * QUEUE_FACTOR))
    : fused;
  if (searched) {
    await run.log("info", `Found ${candidates.length} candidate pages.`);
  }
  if (searched && candidates.length === 0) {
    return { done: true, result: resultOf(state), state: { ...state, candidates, queryIndex } };
  }
  return {
    done: false,
    progress: {
      done: 0,
      label: searched ? "Reading pages" : `Searched ${queryIndex} of ${queryCount} queries`,
      total: input.limit,
    },
    state: { ...state, candidates, phase: searched ? "extract" : "search", queryIndex },
  };
};

const logOutcome = async (run: RunHandle, url: string, outcome: CandidateOutcome) => {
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

const extractStep = async (
  ctx: PluginContext,
  input: FindRecordsJobInput,
  run: RunHandle,
  state: FindRecordsState,
): Promise<StepResult> => {
  const { fields, labelAttribute, object, urlAttribute } = await loadTarget(ctx, input.object);
  const chosen = state.fieldSlugs === null ? null : new Set(state.fieldSlugs);
  const target: ExtractTarget = {
    fields: chosen ? fields.filter((field) => chosen.has(field.attribute.slug)) : fields,
    labelAttribute,
    model: await ctx.ai.model(),
    object,
    query: input.query,
    urlAttribute,
  };

  const wanted = input.limit - state.created;
  const batch = state.candidates.slice(0, Math.min(EXTRACT_BATCH, wanted));
  const outcomes = await mapWithConcurrency(batch, EXTRACT_BATCH, async (candidate) => {
    if (ctx.signal.aborted || (await run.isCancelled())) {
      return null;
    }
    const outcome = await processCandidate({ candidate, ctx, signal: ctx.signal, target });
    await logOutcome(run, candidate.url, outcome);
    return outcome;
  });

  const next = { ...state };
  // Candidates not started (cancelled, or out of step time) stay queued, at the front.
  next.candidates = [
    ...batch.filter((_, index) => outcomes[index] === null),
    ...state.candidates.slice(batch.length),
  ];
  for (const outcome of outcomes) {
    if (outcome?.kind === "created") {
      next.created += 1;
      next.recordIds = [...next.recordIds, outcome.recordId];
    } else if (outcome?.kind === "skipped") {
      next.skipped += 1;
    } else if (outcome?.kind === "failed") {
      next.failed += 1;
    }
  }

  // Unless it was a cancel, the step's time ran out: the next step takes the queue from here.
  if (outcomes.includes(null) && (await run.isCancelled())) {
    return finishCancelled(run, next);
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
 * (its signal aborts without a cancel) keeps its unfinished work for the next step.
 */
export const findRecordsJob: JobDefinition<typeof findRecordsJobInput, typeof findRecordsState> = {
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
