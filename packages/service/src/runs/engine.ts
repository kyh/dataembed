/**
 * The run engine: drives plugin jobs (`api.jobs.register`) as durable runs in the `run` table.
 *
 * - `startRun` inserts a queued run (with the starter's actor and scopes) and schedules
 *   `driveRun` in the background.
 * - `driveRun` claims the run with an atomic lease (`lease_token`, `lease_until`), then calls the
 *   job's `step` until it is done: each step gets a fresh `PluginContext` whose signal is the
 *   step's budget (25 s, capped by what is left of the invocation), and its state and progress
 *   are persisted — extending the lease (heartbeat) — before the next one. Every write checks the
 *   lease token, so an invocation that lost its lease stops instead of overwriting.
 * - A step that throws is logged and retried; three failures in a row fail the run (at once for
 *   permanent errors such as a missing scope). A step that returns a `failure` message ends the
 *   run failed with it, without retrying. A cancel request lets the job run one more step
 *   that sees `run.isCancelled()` and cleans up; jobs that stop early report
 *   `result.cancelled: true`, and the run ends `cancelled`.
 * - Before each step the run's starter is checked again: a run started by an API key that was
 *   since revoked, or by a person who left the workspace or is banned, fails instead of writing
 *   on.
 * - When the engine ends a run without a step that settled it (its starter lost access, the
 *   plugin was turned off, retries ran out, a cancel came while a step failed, or the clean-up
 *   step of a run cancelled before it started threw), the job's `onAbandon` runs once so it can
 *   release what the run holds (e.g. cells marked queued), told whether a step had just failed.
 * - When the invocation's budget (~240 s) is spent, the lease is released and the run continues
 *   in a new invocation (`POST /api/runs/:id/continue`, see `continuation.ts`). Readers re-kick
 *   runs whose lease expired (`recoverStaleRuns`), so a crashed invocation resumes on next view.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";

import type { Scope } from "@repo/contract/access";
import { scopeSchema } from "@repo/contract/access";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import type { Run } from "@repo/contract/plugin/plugin-schema";
import { and, eq, inArray, isNull, lt, or, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, run } from "@repo/db/drizzle-schema";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import type { JobStepResult, PluginContext, RunHandle } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { apiKeyStillValid } from "../api-keys/api-key-auth";
import { badRequest, notFound } from "../crm/errors";
import { oauthGrantStillValid } from "../oauth/oauth-auth";
import type { PluginContextOptions, StartJobRequest } from "../plugins/context";
import { createPluginContext } from "../plugins/context";
import { loadInstallation } from "../plugins/installation-store";
import { withDeadline } from "../plugins/deadline";
import { isPermanentFailure, pluginFailureMessage } from "../plugins/plugin-errors";
import type { LoadedPlugin, PluginRegistry, RegisteredJob } from "../plugins/registry";
import { getPluginRegistry } from "../plugins/registry";
import { personHasStanding } from "../workspace/membership";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { scheduleBackground } from "./background";
import { requestContinuation } from "./continuation";
import type { RunRow } from "./run-dto";
import { toRun } from "./run-dto";
import { appendRunEvent, oneLine } from "./run-log";

const STEP_TIMEOUT_MS = 25_000;
const INVOCATION_BUDGET_MS = 240_000;
/** Must outlast a step plus its grace and persistence, or a slow step would look abandoned. */
const LEASE_MS = 60_000;
/** How long a step may keep running after its signal aborted before it is abandoned. */
const STEP_GRACE_MS = 5000;
const MAX_CONSECUTIVE_FAILURES = 3;
/** Waits before retrying a failed step: 1 s, then 2 s. */
const RETRY_DELAY_MS = 1000;
/** `run.isCancelled()` reads the database at most this often per run handle. */
const CANCEL_CHECK_INTERVAL_MS = 1000;
const MAX_TITLE_CHARS = 200;
const MAX_KEY_CHARS = 200;
const MAX_ERROR_CHARS = 1000;
/**
 * A queued run, or one between invocations (lease released for a hand-off), counts as abandoned
 * when nothing touched it for this long.
 */
const UNLEASED_GRACE_MS = 15_000;

export interface EngineOptions {
  /** The invocation's time budget (default 240 s). */
  budgetMs?: number;
  /** Continues a run in a new invocation (default: POST to the app's continue route). */
  handOff?: (runId: string) => Promise<void>;
  leaseMs?: number;
  /** Plugins to run jobs from (default: the app's registry). */
  registry?: PluginRegistry;
  /** One step's time budget (default 25 s). */
  stepTimeoutMs?: number;
}

export interface StartRunInput {
  /** What started it (an action id, `event:record.created`, …). Defaults to the job id. */
  actionId?: string;
  input: JsonObject;
  jobId: string;
  /**
   * Idempotency key: when the plugin already started a run with it in the workspace, that run is
   * returned and nothing starts (`run.key`, unique per plugin and workspace).
   */
  key?: string | null;
  objectId?: string | null;
  pluginId: string;
  title: string;
  /** The starter: its actor is recorded as `startedBy`, its scopes are the run's. */
  workspace: WorkspaceContext;
}

const cancelledResult = z.object({ cancelled: z.literal(true) }).loose();
const isScope = (scope: string): scope is Scope => scopeSchema.safeParse(scope).success;

const registryOf = (options: EngineOptions) => options.registry ?? getPluginRegistry();

const findJob = (registry: PluginRegistry, pluginId: string, jobId: string) => {
  const plugin = registry.plugins.get(pluginId);
  const job = plugin?.jobs.get(jobId);
  return plugin && job ? { job, plugin } : null;
};

// ─── starting ───────────────────────────────────────────────────────────────

const requireObjectId = async (organizationId: string, objectId: string) => {
  if (!z.uuid().safeParse(objectId).success) {
    throw badRequest("A run's object must be an object id.");
  }
  const [row] = await db
    .select({ id: crmObject.id })
    .from(crmObject)
    .where(and(eq(crmObject.organizationId, organizationId), eq(crmObject.id, objectId)));
  if (!row) {
    throw badRequest("The run's object doesn't exist in this workspace.");
  }
};

/** The run a plugin already started in a workspace with an idempotency key, if any. */
const runWithKey = async (organizationId: string, pluginId: string, key: string) => {
  const [row] = await db
    .select()
    .from(run)
    .where(
      and(eq(run.organizationId, organizationId), eq(run.pluginId, pluginId), eq(run.key, key)),
    );
  return row ?? null;
};

/**
 * Queues a run of a plugin job and starts driving it in the background. The input is validated
 * against the job's schema now, so a bad request fails the caller instead of the run. With a
 * `key` the plugin already started a run with in the workspace, that run is returned instead and
 * nothing starts: the INSERT skips on the key's unique index, so concurrent starts make one run.
 */
export const startRun = async (request: StartRunInput, options: EngineOptions = {}) => {
  const { workspace } = request;
  const found = findJob(registryOf(options), request.pluginId, request.jobId);
  if (!found) {
    throw notFound(`Plugin "${request.pluginId}" has no job "${request.jobId}".`);
  }
  const parsed = found.job.input.safeParse(request.input);
  if (!parsed.success) {
    throw badRequest(
      `Invalid input for ${found.plugin.manifest.name}: ${parsed.error.issues[0]?.message ?? "unexpected value"}`,
    );
  }
  const objectId = request.objectId ?? null;
  if (objectId) {
    await requireObjectId(workspace.organizationId, objectId);
  }
  const key = request.key ?? null;
  if (key !== null && (key.length === 0 || key.length > MAX_KEY_CHARS)) {
    throw badRequest(`A run's key must be 1–${MAX_KEY_CHARS} characters.`);
  }
  const [row] = await db
    .insert(run)
    .values({
      actionId: request.actionId ?? request.jobId,
      input: request.input,
      jobId: request.jobId,
      key,
      objectId,
      organizationId: workspace.organizationId,
      pluginId: request.pluginId,
      scopes: workspace.scopes === "all" ? null : [...workspace.scopes],
      startedBy: workspace.actor,
      title: oneLine(request.title, MAX_TITLE_CHARS) || found.plugin.manifest.name,
    })
    .onConflictDoNothing({
      target: [run.organizationId, run.pluginId, run.key],
      where: sql`${run.key} is not null`,
    })
    .returning();
  if (!row) {
    const started =
      key === null ? null : await runWithKey(workspace.organizationId, request.pluginId, key);
    if (!started) {
      throw new Error("The run could not be created.");
    }
    return toRun(started);
  }
  // oxlint-disable-next-line no-use-before-define -- mutually recursive: a run's step can start a run
  scheduleBackground(() => driveRun(row.id, options), `run ${row.id}`);
  return toRun(row);
};

// ─── leases ─────────────────────────────────────────────────────────────────

const leaseUntil = (leaseMs: number) => sql`now() + make_interval(secs => ${leaseMs / 1000})`;

/** Takes the run's lease when it is free (never taken, released or expired). */
const claimRun = async (runId: string, token: string, leaseMs: number) => {
  const [row] = await db
    .update(run)
    .set({
      heartbeatAt: sql`now()`,
      leaseToken: token,
      leaseUntil: leaseUntil(leaseMs),
      startedAt: sql`coalesce(${run.startedAt}, now())`,
      status: "running",
    })
    .where(
      and(
        eq(run.id, runId),
        inArray(run.status, ["queued", "running"]),
        or(isNull(run.leaseUntil), lt(run.leaseUntil, sql`now()`)),
      ),
    )
    .returning();
  return row ?? null;
};

type RunUpdate = PgUpdateSetSource<typeof run>;

/** Updates the run if this invocation still holds its lease; null when it lost it. */
const updateLeased = async (runId: string, token: string, values: RunUpdate) => {
  const [row] = await db
    .update(run)
    .set(values)
    .where(and(eq(run.id, runId), eq(run.leaseToken, token)))
    .returning();
  return row ?? null;
};

const finishValues = (
  status: "cancelled" | "completed" | "failed",
  values: RunUpdate = {},
): RunUpdate => ({
  ...values,
  finishedAt: sql`now()`,
  heartbeatAt: sql`now()`,
  leaseToken: null,
  leaseUntil: null,
  status,
});

/**
 * Builds a plugin context whose `runs.start` reaches this engine — the one way the runtime,
 * event dispatch and the engine itself create contexts.
 */
export const createRuntimeContext = (
  options: Omit<PluginContextOptions, "startJob">,
  engine: EngineOptions = {},
): Promise<PluginContext> =>
  createPluginContext({
    ...options,
    startJob: (request: StartJobRequest): Promise<Run> => startRun(request, engine),
  });

// ─── stepping ───────────────────────────────────────────────────────────────

const runScopes = (row: RunRow): readonly Scope[] | "all" =>
  row.scopes === null ? "all" : row.scopes.filter(isScope);

/** The run's starter, acting again: plugin writes carry the starter's scopes. */
const initiatorOf = (row: RunRow) =>
  createWorkspaceContext({
    actor: row.startedBy,
    organizationId: row.organizationId,
    scopes: runScopes(row),
  });

/** `run.isCancelled()`: true once a cancel was requested (read at most once a second). */
const cancelChecker = (runId: string, cancelling: boolean) => {
  let known = cancelling;
  let checkedAt = Date.now();
  return async () => {
    if (known || Date.now() - checkedAt < CANCEL_CHECK_INTERVAL_MS) {
      return known;
    }
    checkedAt = Date.now();
    const [row] = await db
      .select({ cancelRequestedAt: run.cancelRequestedAt, status: run.status })
      .from(run)
      .where(eq(run.id, runId));
    known = !row || row.cancelRequestedAt !== null || row.status === "cancelled";
    return known;
  };
};

type StepOutcome = { error: unknown; ok: false } | { ok: true; result: JobStepResult<JsonValue> };

interface StepRequest {
  job: RegisteredJob;
  options: EngineOptions;
  plugin: LoadedPlugin;
  row: RunRow;
  signal: AbortSignal;
}

/** Runs one step of the job with a fresh context; never throws. */
const runStep = async ({
  job,
  options,
  plugin,
  row,
  signal,
}: StepRequest): Promise<StepOutcome> => {
  const log = (level: "info" | "warn" | "error", message: string) =>
    appendRunEvent(row.organizationId, row.id, level, message);
  const handle: RunHandle = {
    id: row.id,
    isCancelled: cancelChecker(row.id, row.cancelRequestedAt !== null),
    log,
  };
  try {
    const ctx = await createRuntimeContext(
      {
        initiator: initiatorOf(row),
        origin: row.actionId,
        plugin,
        run: { id: row.id, log },
        signal,
      },
      options,
    );
    const step = job.step({ ctx, input: row.input, run: handle, state: row.state ?? null });
    const result = await withDeadline(step, signal, {
      graceMs: STEP_GRACE_MS,
      message: "A step ran past its time budget and was stopped.",
    });
    return { ok: true, result };
  } catch (error) {
    return { error, ok: false };
  }
};

/** What `abandonRun` needs: no lease (it runs after the run is finished). */
interface AbandonRequest {
  error: string | null;
  job: RegisteredJob;
  /** The run ended right after a step that threw (see `JobDefinition.onAbandon`). */
  lastStepFailed: boolean;
  options: EngineOptions;
  outcome: "failed" | "cancelled";
  plugin: LoadedPlugin;
  row: RunRow;
}

/**
 * Lets the job release what the run holds (its `onAbandon`) after the engine ended the run
 * without a step that settled it. Called once, after the run is finished; best effort: a fresh
 * context and one step's time budget, errors logged, never thrown or retried. The plugin may be
 * turned off by now: its context is built anyway, for this cleanup only.
 */
const abandonRun = async (request: AbandonRequest) => {
  const { job, options, outcome, plugin, row } = request;
  const { onAbandon } = job;
  if (!onAbandon) {
    return;
  }
  const log = (level: "info" | "warn" | "error", message: string) =>
    appendRunEvent(row.organizationId, row.id, level, message);
  try {
    const signal = AbortSignal.timeout(options.stepTimeoutMs ?? STEP_TIMEOUT_MS);
    const ctx = await createRuntimeContext(
      {
        initiator: initiatorOf(row),
        origin: row.actionId,
        plugin,
        run: { id: row.id, log },
        signal,
      },
      options,
    );
    const cleanup = onAbandon({
      ctx,
      error: request.error,
      input: row.input,
      lastStepFailed: request.lastStepFailed,
      outcome,
      state: row.state ?? null,
    });
    await withDeadline(cleanup, signal, {
      graceMs: STEP_GRACE_MS,
      message: "Cleaning up after the run ran past its time budget and was stopped.",
    });
  } catch (error) {
    console.error(`[runs] ${row.pluginId}/${row.jobId} cleanup after run ${row.id} failed`, error);
  }
};

/** Whether a cancel of the run has been requested by now (read fresh, not from `row`). */
const cancelRequested = async (runId: string) => {
  const [row] = await db
    .select({ cancelRequestedAt: run.cancelRequestedAt })
    .from(run)
    .where(eq(run.id, runId));
  return row !== undefined && row.cancelRequestedAt !== null;
};

const progressOf = (result: JobStepResult<JsonValue>, row: RunRow) => ({
  done: result.progress?.done ?? row.progress.done,
  label: result.progress?.label ?? null,
  total: result.progress?.total ?? null,
});

/** How the run ends after a step, or null to keep stepping. */
const settledStatus = (result: JobStepResult<JsonValue>, cancelling: boolean) => {
  if (result.done && cancelledResult.safeParse(result.result).success) {
    return "cancelled";
  }
  if (result.done) {
    return "completed";
  }
  return cancelling ? "cancelled" : null;
};

interface Invocation {
  job: RegisteredJob;
  options: EngineOptions;
  plugin: LoadedPlugin;
  startedAt: number;
  token: string;
}

/**
 * Persists a failed step; returns the run to continue with, or null when it is over. A cancel
 * requested before or while the step ran (read fresh) ends the run cancelled; otherwise it fails
 * once retries are exhausted (at once for a permanent failure). A run it ends gets the job's
 * `onAbandon`, told that its last step failed. Otherwise the failure count is saved first, then
 * the retry delay passes and the run comes back with its lease refreshed.
 */
const recordFailure = async (invocation: Invocation, row: RunRow, cause: unknown) => {
  const message = pluginFailureMessage(cause);
  console.error(`[runs] ${row.pluginId}/${row.jobId} step failed for run ${row.id}`, cause);
  await appendRunEvent(row.organizationId, row.id, "error", message);
  const failures = row.consecutiveFailures + 1;
  const cancelled = row.cancelRequestedAt !== null || (await cancelRequested(row.id));
  if (cancelled) {
    const finished = await updateLeased(row.id, invocation.token, finishValues("cancelled"));
    if (finished) {
      await abandonRun({
        ...invocation,
        error: null,
        lastStepFailed: true,
        outcome: "cancelled",
        row,
      });
    }
    return null;
  }
  if (failures >= MAX_CONSECUTIVE_FAILURES || isPermanentFailure(cause)) {
    const error = oneLine(message, MAX_ERROR_CHARS);
    const finished = await updateLeased(
      row.id,
      invocation.token,
      finishValues("failed", { consecutiveFailures: failures, error }),
    );
    if (finished) {
      await abandonRun({ ...invocation, error, lastStepFailed: true, outcome: "failed", row });
    }
    return null;
  }
  // Saved before the retry delay, so a run handed on or picked up after a crash meanwhile still
  // knows its last step failed (for `onAbandon` if the retry is then refused).
  const failed = await updateLeased(row.id, invocation.token, {
    consecutiveFailures: failures,
    heartbeatAt: sql`now()`,
    leaseUntil: leaseUntil(invocation.options.leaseMs ?? LEASE_MS),
  });
  if (!failed) {
    return null;
  }
  await sleep(RETRY_DELAY_MS * failures);
  return updateLeased(row.id, invocation.token, {
    heartbeatAt: sql`now()`,
    leaseUntil: leaseUntil(invocation.options.leaseMs ?? LEASE_MS),
  });
};

/**
 * Persists a step that returned; returns the run to continue with, or null when it is over. A
 * step that reports a `failure` ends the run failed with that message at once (no retry), or
 * cancelled when a cancel was requested — before or while the step ran (read fresh: a long step
 * mustn't turn the person's cancel into a failure); its state and progress are kept either way,
 * and the failure is logged on the run.
 */
const recordStep = async (
  invocation: Invocation,
  row: RunRow,
  result: JobStepResult<JsonValue>,
) => {
  const values = { consecutiveFailures: 0, progress: progressOf(result, row), state: result.state };
  const failure = oneLine(result.failure ?? "", MAX_ERROR_CHARS);
  if (failure) {
    await appendRunEvent(row.organizationId, row.id, "error", failure);
    const cancelled = row.cancelRequestedAt !== null || (await cancelRequested(row.id));
    await updateLeased(
      row.id,
      invocation.token,
      cancelled
        ? finishValues("cancelled", values)
        : finishValues("failed", { ...values, error: failure }),
    );
    return null;
  }
  const status = settledStatus(result, row.cancelRequestedAt !== null);
  if (status) {
    await updateLeased(
      row.id,
      invocation.token,
      finishValues(status, { ...values, result: result.done ? (result.result ?? null) : null }),
    );
    return null;
  }
  return updateLeased(row.id, invocation.token, {
    ...values,
    heartbeatAt: sql`now()`,
    leaseUntil: leaseUntil(invocation.options.leaseMs ?? LEASE_MS),
  });
};

/** Releases the lease and asks a new invocation to continue the run. */
const handOff = async (invocation: Invocation, row: RunRow) => {
  const released = await updateLeased(row.id, invocation.token, {
    heartbeatAt: sql`now()`,
    leaseToken: null,
    leaseUntil: null,
  });
  if (released) {
    await (invocation.options.handOff ?? requestContinuation)(row.id);
  }
};

const STARTER_LOST_ACCESS =
  "The key, app or person that started this run no longer has access to this workspace.";

/**
 * Whether whoever started the run may still act in its workspace: an API key that is still valid
 * (`apiKeyStillValid`), a connected app whose grant still stands and still holds the scopes the
 * app started the run with (`oauthGrantStillValid`), or a person — signed in, or through the
 * copilot — who is still a member and not banned (`personHasStanding`). A run an event handler
 * started for a key's or an app's write carries every scope (`plugins/event-dispatch.ts`), so
 * only the key's or the grant's standing counts. A run that fails this stays failed, even if a
 * ban is lifted later. Plugins and system work have no standing to lose.
 */
const starterHasAccess = async (row: RunRow): Promise<boolean> => {
  const { organizationId, startedBy } = row;
  switch (startedBy.type) {
    case "api_key": {
      return await apiKeyStillValid(startedBy.id, organizationId);
    }
    case "oauth": {
      const scopes = runScopes(row);
      return await oauthGrantStillValid(
        startedBy.id,
        organizationId,
        scopes === "all" ? [] : scopes,
      );
    }
    case "user":
    case "agent": {
      return await personHasStanding(organizationId, startedBy.id);
    }
    case "plugin":
    case "system": {
      return true;
    }
    default: {
      throw startedBy.type satisfies never;
    }
  }
};

/**
 * Why the run may not take another step, or null: its plugin was turned off (unless the step
 * would only see a cancel), or its starter lost access.
 */
const stepRefusal = async (invocation: Invocation, row: RunRow) => {
  const installation = await loadInstallation(row.organizationId, invocation.plugin.manifest);
  if (!installation.enabled && row.cancelRequestedAt === null) {
    return `${invocation.plugin.manifest.name} was turned off for this workspace.`;
  }
  return (await starterHasAccess(row)) ? null : STARTER_LOST_ACCESS;
};

/** Steps a claimed run until it settles, loses its lease or spends the invocation's budget. */
const stepUntilSettled = async (invocation: Invocation, claimed: RunRow) => {
  const { options } = invocation;
  const budgetMs = options.budgetMs ?? INVOCATION_BUDGET_MS;
  const stepTimeoutMs = options.stepTimeoutMs ?? STEP_TIMEOUT_MS;
  let row: RunRow | null = claimed;
  for (let steps = 0; row; steps += 1) {
    const remaining = budgetMs - (Date.now() - invocation.startedAt);
    if (steps > 0 && remaining < stepTimeoutMs) {
      await handOff(invocation, row);
      return;
    }
    const refusal = await stepRefusal(invocation, row);
    if (refusal) {
      await appendRunEvent(row.organizationId, row.id, "error", refusal);
      const finished = await updateLeased(
        row.id,
        invocation.token,
        finishValues("failed", { error: refusal }),
      );
      if (finished) {
        // The next step never ran. Its predecessor may have thrown (this was its retry), and then
        // what it started may not be saved.
        await abandonRun({
          ...invocation,
          error: refusal,
          lastStepFailed: row.consecutiveFailures > 0,
          outcome: "failed",
          row,
        });
      }
      return;
    }
    const signal = AbortSignal.timeout(Math.max(1000, Math.min(stepTimeoutMs, remaining)));
    const outcome = await runStep({ ...invocation, row, signal });
    row = outcome.ok
      ? await recordStep(invocation, row, outcome.result)
      : await recordFailure(invocation, row, outcome.error);
  }
};

/**
 * Drives a run in this invocation: claims its lease (or returns at once when another invocation
 * holds it or it is finished) and steps it until it settles or the budget is spent.
 */
export const driveRun = async (runId: string, options: EngineOptions = {}) => {
  const startedAt = Date.now();
  const token = randomUUID();
  const claimed = await claimRun(runId, token, options.leaseMs ?? LEASE_MS);
  if (!claimed) {
    return;
  }
  const found = findJob(registryOf(options), claimed.pluginId, claimed.jobId);
  if (!found) {
    const error = "This run's plugin or job no longer exists.";
    await appendRunEvent(claimed.organizationId, claimed.id, "error", error);
    await updateLeased(runId, token, finishValues("failed", { error }));
    return;
  }
  await stepUntilSettled({ ...found, options, startedAt, token }, claimed);
};

/**
 * A run cancelled before it ever started still gets one step that sees `isCancelled()`, so the
 * job can undo what its action prepared (e.g. cells marked queued). The run stays cancelled.
 * When that step throws, the job's `onAbandon` runs instead (cancelled, its last step failed).
 */
export const cleanUpCancelledRun = async (row: RunRow, options: EngineOptions = {}) => {
  const found = findJob(registryOf(options), row.pluginId, row.jobId);
  if (!found) {
    return;
  }
  const signal = AbortSignal.timeout(options.stepTimeoutMs ?? STEP_TIMEOUT_MS);
  const outcome = await runStep({ ...found, options, row, signal });
  if (!outcome.ok) {
    console.error(`[runs] cleanup of cancelled run ${row.id} failed`, outcome.error);
    await abandonRun({
      ...found,
      error: null,
      lastStepFailed: true,
      options,
      outcome: "cancelled",
      row,
    });
  }
};

/** Whether nothing is driving an unfinished run: its lease expired, or nobody took it in time. */
export const isAbandoned = (row: RunRow, now = Date.now()) => {
  if (row.status !== "queued" && row.status !== "running") {
    return false;
  }
  if (row.leaseUntil) {
    return row.leaseUntil.getTime() < now;
  }
  return (row.heartbeatAt ?? row.createdAt).getTime() < now - UNLEASED_GRACE_MS;
};

/** Re-kicks the abandoned runs among `rows` (readers call this: runs resume when looked at). */
export const recoverStaleRuns = (rows: readonly RunRow[], options: EngineOptions = {}) => {
  for (const row of rows) {
    if (isAbandoned(row)) {
      scheduleBackground(() => driveRun(row.id, options), `resume run ${row.id}`);
    }
  }
};
