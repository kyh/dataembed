// The only writer of a session row's state. Every write is guarded by the state it leaves, so a late
// delivery, a stale copy or a cancel during the start can't move a row back; a write that loses
// answers the row as it is now. Webhooks are best effort, unordered and absent on previews, so
// nothing trusts one: the session is read back from the platform. A job ends at its idle stop: at
// end of turn unless a workflow run it started is still open; each step waiting on a person is told
// no (nobody watches a job).
import type { AgentSessionEnding, AgentSessionStatus } from "@repo/contract/agent/agent-schema";
import { and, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";

import { conflict } from "../crm/errors";
import type { AgentPlatform, AgentSession, AgentStopReason } from "./platform";
import { AgentPlatformError } from "./platform";
import { deletePlatformHalf, purgeAgentSession } from "./retire";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { RETIRED_WHILE_STARTING, rotateSessionToken } from "./runtime";

export const UNATTENDED_DENIAL =
  "Nobody is watching this job, so nobody can allow this step. Carry on without it, or skip what needs it and say so in your last message.";

const CANCEL_MESSAGE =
  "This job was cancelled. Stop now: stop every workflow run you started, change nothing more, and end your turn with what you did and what you left undone.";

export type SessionPhase =
  | { cancelling: boolean; phase: "starting" }
  /** Its status is running or idle. */
  | { cancelling: boolean; phase: "working" }
  | { endedAt: Date; ending: AgentSessionEnding; phase: "finished" }
  /** Tombstoned, whatever its status: only its purge touches it. */
  | { phase: "retired" };

type PhasedRow = Pick<
  AgentSessionRow,
  "cancelRequestedAt" | "deletedAt" | "endedAt" | "id" | "status" | "stopReason"
>;

/** Throws only on a row the table's checks refuse. */
export const phaseOf = (row: PhasedRow): SessionPhase => {
  if (row.deletedAt !== null) {
    return { phase: "retired" };
  }
  const cancelling = row.cancelRequestedAt !== null;
  switch (row.status) {
    case "starting": {
      return { cancelling, phase: "starting" };
    }
    case "running":
    case "idle": {
      return { cancelling, phase: "working" };
    }
    case "ended":
    case "failed": {
      if (row.endedAt === null || row.stopReason === null) {
        throw new Error(`Agent session ${row.id} finished without saying how`);
      }
      return { endedAt: row.endedAt, ending: row.stopReason, phase: "finished" };
    }
    default: {
      throw row.status satisfies never;
    }
  }
};

export const isAtWork = (row: PhasedRow) => {
  const { phase } = phaseOf(row);
  return phase === "starting" || phase === "working";
};

const ENDING_STATUS: Record<AgentSessionEnding, "ended" | "failed"> = {
  budgetReached: "ended",
  cancelled: "ended",
  endTurn: "ended",
  gone: "failed",
  other: "failed",
  refusal: "failed",
  retriesExhausted: "failed",
  terminated: "failed",
};

const AT_WORK: readonly AgentSessionStatus[] = ["running", "idle"];

type Written =
  | { row: AgentSessionRow; written: true }
  | { row: AgentSessionRow | null; written: false };

/** One that loses re-reads the row, and runs no effects: null once the row is purged. */
const write = async (
  row: Pick<AgentSessionRow, "id">,
  from: readonly AgentSessionStatus[],
  values: PgUpdateSetSource<typeof agentSession>,
): Promise<Written> => {
  const [written] = await db
    .update(agentSession)
    .set(values)
    .where(
      and(
        eq(agentSession.id, row.id),
        isNull(agentSession.deletedAt),
        inArray(agentSession.status, [...from]),
      ),
    )
    .returning();
  if (written) {
    return { row: written, written: true };
  }
  const current = await db.query.agentSession.findFirst({ where: { id: row.id } });
  return { row: current ?? null, written: false };
};

/** No transcript of the customer data it read outlives it; the row keeps what it did and spent. */
export const releaseJobSession = async (
  platform: AgentPlatform,
  row: PhasedRow & Pick<AgentSessionRow, "anthropicSessionId" | "kind" | "vaultId">,
) => {
  if (row.kind === "thread") {
    return;
  }
  const { phase } = phaseOf(row);
  if (phase === "retired") {
    await purgeAgentSession(platform, row);
    return;
  }
  if (phase !== "finished") {
    return;
  }
  await deletePlatformHalf(platform, row);
  await db
    .update(agentSession)
    .set({ anthropicSessionId: null, vaultId: null })
    .where(and(eq(agentSession.id, row.id), inArray(agentSession.status, ["ended", "failed"])));
};

const scheduleRelease = (runtime: AgentRuntime | null, row: AgentSessionRow) => {
  if (runtime === null || row.kind === "thread") {
    return;
  }
  runtime.background(
    () => releaseJobSession(runtime.platform, row),
    `release the session of job ${row.id}`,
  );
};

/** With no runtime, the agent cron releases a job's session later. */
const finish = async (
  runtime: AgentRuntime | null,
  row: AgentSessionRow,
  ending: AgentSessionEnding,
  costCents: number | null,
) => {
  const finished = await write(row, AT_WORK, {
    costCents: costCents ?? row.costCents,
    endedAt: new Date(),
    status: ENDING_STATUS[ending],
    stopReason: ending,
  });
  if (finished.written) {
    scheduleRelease(runtime, finished.row);
  }
  return finished.row;
};

/** After the task is sent; a cancel that came meanwhile ends the job here. */
export const markStarted = async (runtime: AgentRuntime, row: AgentSessionRow) => {
  const started = await write(row, ["starting"], { status: "running" });
  const current =
    started.written && started.row.cancelRequestedAt !== null
      ? await finish(runtime, started.row, "cancelled", null)
      : started.row;
  if (current === null || current.deletedAt !== null) {
    throw conflict(RETIRED_WHILE_STARTING);
  }
  return current;
};

/** After work was sent: a thread at rest is running again. */
export const markResumed = async (row: AgentSessionRow) => {
  const resumed = await write(row, AT_WORK, { status: "running" });
  return resumed.row ?? row;
};

/**
 * Idempotent: the token is refused from the first call. A job still starting is ended by its start
 * (or, once that died, retired by the agent cron); one at work is told to stop and ends at its next
 * rest; one at rest ends now. Null when the row is gone.
 */
export const requestCancel = async (runtime: AgentRuntime | null, row: AgentSessionRow) => {
  const flagged = await write(row, ["starting", ...AT_WORK], {
    cancelRequestedAt: sql`coalesce(${agentSession.cancelRequestedAt}, now())`,
  });
  if (!flagged.written || flagged.row.status === "starting") {
    return flagged.row;
  }
  const cancelled = flagged.row;
  if (runtime === null || cancelled.anthropicSessionId === null) {
    return finish(null, cancelled, "cancelled", null);
  }
  const session = await runtime.platform.getSession(cancelled.anthropicSessionId);
  if (session?.status === "running" || session?.status === "rescheduling") {
    await runtime.platform.sendEvents(session.id, [
      { kind: "interrupt" },
      { kind: "message", text: CANCEL_MESSAGE },
    ]);
    return cancelled;
  }
  return finish(runtime, cancelled, "cancelled", session?.costCents ?? null);
};

interface IdleState {
  answered: ReadonlySet<string>;
  openWorkflowRuns: number;
  stopReason: AgentStopReason | null;
}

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

/** One answered meanwhile is no failure. */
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

/** A cancel outranks how the job stopped; null while it still has work to do. */
const endingAt = (row: AgentSessionRow, state: IdleState): AgentSessionEnding | null => {
  if (row.cancelRequestedAt !== null) {
    return "cancelled";
  }
  const reason = state.stopReason;
  switch (reason?.kind) {
    case undefined:
    case "requiresAction": {
      return null;
    }
    case "endTurn": {
      return state.openWorkflowRuns > 0 ? null : "endTurn";
    }
    case "budgetReached":
    case "retriesExhausted":
    case "refusal": {
      return reason.kind;
    }
    case "other": {
      console.warn(`[agent] job ${row.id} stopped for a reason we don't know: ${reason.type}`);
      return "other";
    }
    default: {
      throw reason satisfies never;
    }
  }
};

const syncIdleJob = async (runtime: AgentRuntime, row: AgentSessionRow, session: AgentSession) => {
  const state = await idleStateOf(runtime.platform, session.id);
  const ending = endingAt(row, state);
  if (ending !== null) {
    return finish(runtime, row, ending, session.costCents);
  }
  if (state.stopReason?.kind === "requiresAction") {
    const waiting = state.stopReason.eventIds.filter((id) => !state.answered.has(id));
    if (waiting.length > 0) {
      await denySteps(runtime.platform, session.id, waiting);
    }
  }
  const synced = await write(row, AT_WORK, {
    costCents: session.costCents ?? row.costCents,
    status: "running",
  });
  return synced.row;
};

const cancelledOr = (row: AgentSessionRow, ending: AgentSessionEnding): AgentSessionEnding =>
  row.cancelRequestedAt === null ? ending : "cancelled";

export interface SyncOptions {
  rotate?: boolean;
}

/** A row still starting is left to the call starting it (or, once that died, the agent cron). */
export const syncAgentSession = async (
  runtime: AgentRuntime,
  row: AgentSessionRow,
  { rotate = false }: SyncOptions = {},
): Promise<AgentSessionRow | null> => {
  const phase = phaseOf(row);
  if (phase.phase === "starting" || row.anthropicSessionId === null) {
    return row;
  }
  if (phase.phase === "finished") {
    scheduleRelease(runtime, row);
    return row;
  }
  const session = await runtime.platform.getSession(row.anthropicSessionId);
  if (session === null) {
    if (phase.phase === "retired") {
      await purgeAgentSession(runtime.platform, row);
      return null;
    }
    return finish(runtime, row, cancelledOr(row, "gone"), null);
  }
  if (phase.phase === "retired") {
    return row;
  }
  switch (session.status) {
    case "running":
    case "rescheduling": {
      if (rotate && !phase.cancelling) {
        await rotateSessionToken(runtime.platform, row, session);
      }
      const synced = await write(row, AT_WORK, {
        costCents: session.costCents ?? row.costCents,
        status: "running",
      });
      return synced.row;
    }
    case "idle": {
      if (row.kind !== "thread") {
        return syncIdleJob(runtime, row, session);
      }
      const synced = await write(row, AT_WORK, {
        costCents: session.costCents ?? row.costCents,
        status: "idle",
      });
      return synced.row;
    }
    case "terminated": {
      return finish(runtime, row, cancelledOr(row, "terminated"), session.costCents);
    }
    default: {
      throw session.status satisfies never;
    }
  }
};
