/**
 * Keeping an `agent_session` row in step with its platform session. Webhooks are best effort,
 * unordered and absent on previews, so nothing trusts what a delivery says: the session is read
 * back from the platform and the row written as it is now (`syncAgentSession`), so a repeated or a
 * late delivery changes nothing. The webhook, the agent cron and a job's readers on a deployment
 * without webhooks all sync this way.
 *
 * A thread's row says whether it is working and why it stopped. A job's row decides how it ends,
 * at its idle stop reason (the idle gate):
 * - at the end of its turn it is done, unless a workflow run it started is still open (the run's
 *   end wakes it again) or someone stopped it;
 * - waiting on a person (a step the auto policy asks about), it is told no for each: nobody
 *   watches a job;
 * - out of budget, it ends there; any other stop is a failure.
 * An ended job is released (`retire.ts`): its session goes, its row stays.
 */
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { releaseJobSession } from "./retire";
import type { AgentPlatform, AgentSession, AgentStopReason } from "./platform";
import { AgentPlatformError } from "./platform";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { rotateSessionToken } from "./runtime";

/** What a job is told when it asks for a go-ahead: nobody is there to give one. */
export const UNATTENDED_DENIAL =
  "Nobody is watching this job, so nobody can allow this step. Carry on without it, or skip what needs it and say so in your last message.";

/** How a job ended, as its row records it (`status`, `stop_reason`). */
export type JobEnding =
  | { status: "ended"; stopReason: "budgetReached" | "cancelled" | "endTurn" }
  | { status: "failed"; stopReason: string };

/**
 * Where a session stands once idle: its last stop reason, the steps answered since, and the
 * workflow runs still open.
 */
interface IdleState {
  answered: ReadonlySet<string>;
  openWorkflowRuns: number;
  stopReason: AgentStopReason | null;
}

/** Reads the session's history, newest first, for its idle state (`IdleState`). */
const idleStateOf = async (platform: AgentPlatform, sessionId: string): Promise<IdleState> => {
  let stopReason: AgentStopReason | null = null;
  const answered = new Set<string>();
  const ended = new Set<string>();
  let openWorkflowRuns = 0;
  for await (const event of platform.listEvents(sessionId, { order: "desc" })) {
    if (event.kind === "idle") {
      stopReason ??= event.stopReason;
    } else if (event.kind === "toolConfirmation" && stopReason === null) {
      answered.add(event.toolUseId);
    } else if (event.kind === "workflowRunEnded") {
      ended.add(event.runId);
    } else if (event.kind === "workflowRunCreated" && !ended.has(event.runId)) {
      openWorkflowRuns += 1;
    }
  }
  return { answered, openWorkflowRuns, stopReason };
};

const update = async (row: AgentSessionRow, values: Partial<typeof agentSession.$inferInsert>) => {
  const [updated] = await db
    .update(agentSession)
    .set(values)
    .where(eq(agentSession.id, row.id))
    .returning();
  return updated ?? row;
};

const isJob = (row: Pick<AgentSessionRow, "kind">) => row.kind !== "thread";

const hasEnded = (row: Pick<AgentSessionRow, "status">) =>
  row.status === "ended" || row.status === "failed";

/**
 * Ends a job as `ending`, with what it spent, and releases its session after the response. A job
 * that ended already keeps its ending.
 */
export const finishJob = async (
  runtime: AgentRuntime,
  row: AgentSessionRow,
  ending: JobEnding,
  costCents: number | null,
) => {
  const finished = hasEnded(row)
    ? row
    : await update(row, {
        costCents: costCents ?? row.costCents,
        endedAt: new Date(),
        status: ending.status,
        stopReason: ending.stopReason,
      });
  runtime.background(
    () => releaseJobSession(runtime.platform, row.id),
    `release the session of job ${row.id}`,
  );
  return finished;
};

/** Says no to each step an unattended job waits on; one answered meanwhile is no failure. */
const denySteps = async (
  platform: AgentPlatform,
  sessionId: string,
  eventIds: readonly string[],
) => {
  try {
    await platform.sendEvents(
      sessionId,
      eventIds.map((toolUseId) => ({
        denyMessage: UNATTENDED_DENIAL,
        kind: "toolConfirmation",
        result: "deny",
        toolUseId,
      })),
    );
  } catch (error) {
    if (!(error instanceof AgentPlatformError) || error.failure !== "rejected") {
      throw error;
    }
  }
};

/** The ending of a job idle at `state`; null while it isn't over. */
const jobEndingAt = (row: AgentSessionRow, state: IdleState): JobEnding | null => {
  const reason = state.stopReason;
  if (row.cancelRequestedAt !== null) {
    return { status: "ended", stopReason: "cancelled" };
  }
  switch (reason?.kind) {
    case undefined:
    case "requiresAction": {
      return null;
    }
    case "endTurn": {
      return state.openWorkflowRuns > 0 ? null : { status: "ended", stopReason: "endTurn" };
    }
    case "budgetReached": {
      return { status: "ended", stopReason: "budgetReached" };
    }
    case "retriesExhausted":
    case "refusal": {
      return { status: "failed", stopReason: reason.kind };
    }
    case "other": {
      return { status: "failed", stopReason: reason.type };
    }
    default: {
      throw reason satisfies never;
    }
  }
};

/** A job at rest: ends it (`jobEndingAt`), or answers what it waits on, or leaves it running. */
const syncIdleJob = async (runtime: AgentRuntime, row: AgentSessionRow, session: AgentSession) => {
  const state = await idleStateOf(runtime.platform, session.id);
  const ending = jobEndingAt(row, state);
  if (ending !== null) {
    return finishJob(runtime, row, ending, session.costCents);
  }
  if (state.stopReason?.kind === "requiresAction") {
    const waiting = state.stopReason.eventIds.filter((id) => !state.answered.has(id));
    if (waiting.length > 0) {
      await denySteps(runtime.platform, session.id, waiting);
    }
  }
  return update(row, { costCents: session.costCents ?? row.costCents, status: "running" });
};

/** A thread at rest: idle, with why it stopped. */
const syncIdleThread = async (
  platform: AgentPlatform,
  row: AgentSessionRow,
  session: AgentSession,
) => {
  const { stopReason } = await idleStateOf(platform, session.id);
  return update(row, {
    costCents: session.costCents ?? row.costCents,
    status: "idle",
    stopReason: stopReason?.kind ?? null,
  });
};

/** A row whose platform session is gone: a retired one is done with; a live one has ended. */
const syncGone = async (runtime: AgentRuntime, row: AgentSessionRow) => {
  if (row.deletedAt !== null) {
    if (row.vaultId !== null) {
      await runtime.platform.deleteVault(row.vaultId);
    }
    await db.delete(agentSession).where(eq(agentSession.id, row.id));
    return null;
  }
  if (isJob(row)) {
    return finishJob(runtime, row, { status: "failed", stopReason: "gone" }, null);
  }
  return update(row, { status: "ended", stopReason: "gone" });
};

export interface SyncOptions {
  /** Rotates a working session's token too (the run-started webhook, the agent cron). */
  rotate?: boolean;
}

/**
 * Writes the row as its platform session is now (see the module comment); the row as written, or
 * null once a retired session's row is gone. A row still starting is left to the call starting it
 * (or, once that died, to the agent cron).
 */
export const syncAgentSession = async (
  runtime: AgentRuntime,
  row: AgentSessionRow,
  { rotate = false }: SyncOptions = {},
): Promise<AgentSessionRow | null> => {
  if (row.anthropicSessionId === null || row.status === "starting") {
    return row;
  }
  const session = await runtime.platform.getSession(row.anthropicSessionId);
  if (session === null) {
    return syncGone(runtime, row);
  }
  if (row.deletedAt !== null) {
    return row;
  }
  switch (session.status) {
    case "running":
    case "rescheduling": {
      if (rotate && row.cancelRequestedAt === null) {
        await rotateSessionToken(runtime.platform, row, session);
      }
      return update(row, { costCents: session.costCents ?? row.costCents, status: "running" });
    }
    case "idle": {
      return isJob(row)
        ? syncIdleJob(runtime, row, session)
        : syncIdleThread(runtime.platform, row, session);
    }
    case "terminated": {
      return isJob(row)
        ? finishJob(runtime, row, { status: "failed", stopReason: "terminated" }, session.costCents)
        : update(row, {
            costCents: session.costCents ?? row.costCents,
            status: "failed",
            stopReason: "terminated",
          });
    }
    default: {
      throw session.status satisfies never;
    }
  }
};
