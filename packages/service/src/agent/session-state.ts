// The only writer of a session row's state. Every write is guarded by the state it leaves, so a late
// hook, a cancel during the start or a second settle can't move a row back; a write that loses
// answers the row as it is now. eve's hooks move a row as its turns start and settle
// (`apps/web/agent/hooks/record.ts`), at most once each: a job whose settle went unseen ends when
// its eve session does, or when someone cancels it. A thread's running and idle are the hooks' alone:
// its turn may settle before the call that started it returns.
import type { AgentSessionEnding, AgentSessionStatus } from "@repo/contract/agent/agent-schema";
import { and, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";

import { conflict } from "../crm/errors";
import type { AgentPlatform } from "./platform";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { callerOf, RETIRED_WHILE_STARTING } from "./runtime";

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
  retriesExhausted: "failed",
};

const AT_WORK: readonly AgentSessionStatus[] = ["starting", "running", "idle"];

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

/** No transcript of the customer data it read outlives a finished job's eve session. */
export const releaseJobSession = async (
  platform: AgentPlatform,
  row: AgentSessionRow,
): Promise<void> => {
  const { eveSessionId } = row;
  if (row.kind === "thread" || eveSessionId === null || phaseOf(row).phase !== "finished") {
    return;
  }
  const caller = callerOf(row);
  if (caller === null) {
    console.error(`[agent] job ${row.id} has no caller to end its eve session as`);
    return;
  }
  await platform.end(caller, eveSessionId);
  await db
    .update(agentSession)
    .set({ eveSessionId: null })
    .where(
      and(
        eq(agentSession.id, row.id),
        eq(agentSession.eveSessionId, eveSessionId),
        inArray(agentSession.status, ["ended", "failed"]),
      ),
    );
};

const scheduleRelease = (runtime: AgentRuntime | null, row: AgentSessionRow) => {
  if (runtime === null || row.kind === "thread") {
    return;
  }
  runtime.background(
    () => releaseJobSession(runtime.platform, row),
    `release the eve session of job ${row.id}`,
  );
};

/** With no runtime, the agent cron releases a job's eve session later. */
const finish = async (
  runtime: AgentRuntime | null,
  row: AgentSessionRow,
  ending: AgentSessionEnding,
  values: PgUpdateSetSource<typeof agentSession> = {},
) => {
  const finished = await write(row, AT_WORK, {
    ...values,
    endedAt: new Date(),
    status: ENDING_STATUS[ending],
    stopReason: ending,
  });
  if (finished.written) {
    scheduleRelease(runtime, finished.row);
  }
  return finished.row;
};

/** Ends an eve session no row names any more; a failure is logged, its timeout ends it later. */
const endUnrecorded = async (runtime: AgentRuntime, row: AgentSessionRow, eveSessionId: string) => {
  const caller = callerOf(row);
  try {
    if (caller !== null) {
      await runtime.platform.end(caller, eveSessionId);
    }
  } catch (error) {
    console.error(`[agent] couldn't end eve session ${eveSessionId} of a stopped start`, error);
  }
};

/**
 * After the eve session is made; its hooks may have moved the row on already. A cancel that came
 * meanwhile ends the job here, whoever moved it to running.
 */
export const markStarted = async (
  runtime: AgentRuntime,
  row: AgentSessionRow,
  eveSessionId: string,
) => {
  const started = await write(row, ["starting"], { eveSessionId, status: "running" });
  const current =
    started.row !== null && started.row.cancelRequestedAt !== null
      ? await finish(runtime, started.row, "cancelled")
      : started.row;
  if (current === null || current.deletedAt !== null) {
    await endUnrecorded(runtime, row, eveSessionId);
    throw conflict(RETIRED_WHILE_STARTING);
  }
  return current;
};

/** A thread whose eve session ended, or grew old, goes on in another, numbered after it. */
export const markRotated = async (row: AgentSessionRow, eveSessionId: string) => {
  const [rotated] = await db
    .update(agentSession)
    .set({
      eveSessionCostCents: 0,
      eveSessionId,
      eveSessionNumber: row.eveSessionNumber + 1,
      eveSessionStartedAt: sql`now()`,
    })
    .where(
      and(
        eq(agentSession.id, row.id),
        eq(agentSession.eveSessionNumber, row.eveSessionNumber),
        isNull(agentSession.deletedAt),
      ),
    )
    .returning();
  return rotated ?? null;
};

/**
 * Idempotent: the job's tools are refused from the first call. One still starting is ended by its
 * start (or, once that died, retired by the agent cron); one at work ends now, its eve session with
 * it. Null when the row is gone.
 */
export const requestCancel = async (runtime: AgentRuntime | null, row: AgentSessionRow) => {
  const flagged = await write(row, AT_WORK, {
    cancelRequestedAt: sql`coalesce(${agentSession.cancelRequestedAt}, now())`,
  });
  if (!flagged.written || flagged.row.status === "starting") {
    return flagged.row;
  }
  return finish(runtime, flagged.row, "cancelled");
};

/** What eve recorded that moves a row: a turn starting or settling, or its eve session ending. */
export type EveTransition =
  | { kind: "turnStarted" }
  /** How a job ends at this settle; a thread just rests. */
  | { ending: AgentSessionEnding; kind: "turnSettled" }
  | { kind: "sessionEnded" };

/**
 * Its eve session is known from its first hook, which may beat the start's own write: a job that
 * ends first keeps it, so its release ends that eve session.
 */
export const applyEveTransition = async (
  runtime: AgentRuntime | null,
  row: AgentSessionRow,
  eveSessionId: string,
  transition: EveTransition,
) => {
  const known = { eveSessionId: sql`coalesce(${agentSession.eveSessionId}, ${eveSessionId})` };
  switch (transition.kind) {
    case "turnStarted": {
      await write(row, AT_WORK, { ...known, status: "running" });
      return;
    }
    case "turnSettled": {
      if (row.kind === "thread") {
        await write(row, ["starting", "running"], { ...known, status: "idle" });
        return;
      }
      const ending = row.cancelRequestedAt === null ? transition.ending : "cancelled";
      await finish(runtime, row, ending, known);
      return;
    }
    case "sessionEnded": {
      if (row.kind !== "thread") {
        await finish(runtime, row, row.cancelRequestedAt === null ? "gone" : "cancelled", known);
        return;
      }
      // A thread's next message starts another. One it moved on from ends after the next began.
      if (row.eveSessionId === null || row.eveSessionId === eveSessionId) {
        await write(row, ["starting", "running"], { ...known, status: "idle" });
      }
      return;
    }
    default: {
      throw transition satisfies never;
    }
  }
};

/**
 * Counts what the eve session has cost so far, which only grows, so a hook run twice counts once.
 * True once the session is at or over its budget.
 */
export const recordEveSessionCost = async (
  agentSessionId: string,
  eveSessionNumber: number,
  costCents: number,
) => {
  const counted = sql`greatest(${agentSession.eveSessionCostCents}, ${costCents})`;
  const [row] = await db
    .update(agentSession)
    .set({
      costCents: sql`${agentSession.costCents} - ${agentSession.eveSessionCostCents} + ${counted}`,
      eveSessionCostCents: counted,
    })
    .where(
      and(eq(agentSession.id, agentSessionId), eq(agentSession.eveSessionNumber, eveSessionNumber)),
    )
    .returning({ budgetCents: agentSession.budgetCents, costCents: agentSession.costCents });
  return row !== undefined && row.costCents >= row.budgetCents;
};
