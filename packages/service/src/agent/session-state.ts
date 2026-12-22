import type { AgentSessionEndReason, AgentSessionStatus } from "@repo/contract/agent/agent-schema";
import { and, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { agentSessions, aiSpend } from "@repo/db/drizzle-schema";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import type { Fact, Progress, TurnSettled } from "eve/events";

import { conflict } from "../errors.ts";
import { cancelledForBudget } from "../thread/thread-events.ts";
import type { AgentPlatform } from "./platform.ts";
import { isEveSessionEnded } from "./platform.ts";
import type { AgentRuntime, AgentSessionRow } from "./runtime.ts";
import { callerOf, RETIRED_WHILE_STARTING } from "./runtime.ts";

type SessionPhase =
  | { cancelling: boolean; phase: "starting" }
  | { cancelling: boolean; phase: "working" }
  | { endReason: AgentSessionEndReason; endedAt: Date; phase: "finished" }
  | { phase: "retired" };

type PhasedRow = Pick<
  AgentSessionRow,
  "cancelRequestedAt" | "deletedAt" | "endReason" | "endedAt" | "id" | "status"
>;

/** Throws only on a row the table's checks refuse. */
export const phaseOf = (row: PhasedRow) => {
  if (row.deletedAt !== null) {
    return { phase: "retired" } satisfies SessionPhase;
  }

  const cancelling = row.cancelRequestedAt !== null;

  switch (row.status) {
    case "starting": {
      return { cancelling, phase: "starting" } satisfies SessionPhase;
    }

    case "running":
    case "idle": {
      return { cancelling, phase: "working" } satisfies SessionPhase;
    }

    case "ended":
    case "failed": {
      if (row.endedAt === null || row.endReason === null) {
        throw new Error(`Agent session ${row.id} finished without saying how`);
      }

      return {
        endedAt: row.endedAt,
        endReason: row.endReason,
        phase: "finished",
      } satisfies SessionPhase;
    }

    default: {
      const exhaustive: never = row.status;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

export const isAtWork = (row: PhasedRow) => {
  const { phase } = phaseOf(row);

  return phase === "starting" || phase === "working";
};

const END_REASON_STATUS: Record<AgentSessionEndReason, "ended" | "failed"> = {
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

const write = async (
  row: Pick<AgentSessionRow, "id">,
  from: readonly AgentSessionStatus[],
  values: PgUpdateSetSource<typeof agentSessions>,
) => {
  const [written] = await db
    .update(agentSessions)
    .set(values.status === undefined ? values : { ...values, automationClaim: null })
    .where(
      and(
        eq(agentSessions.id, row.id),
        isNull(agentSessions.deletedAt),
        inArray(agentSessions.status, [...from]),
      ),
    )
    .returning();

  if (written) {
    return { row: written, written: true } satisfies Written;
  }

  const current = await db.query.agentSessions.findFirst({ where: { id: row.id } });

  return { row: current ?? null, written: false } satisfies Written;
};

/** No transcript of the customer data it read outlives a finished job's eve session. */
export const releaseJobSession = async (platform: AgentPlatform, row: AgentSessionRow) => {
  const { eveSessionId } = row;

  if (row.kind === "thread" || eveSessionId === null || phaseOf(row).phase !== "finished") {
    return;
  }

  await platform.end(callerOf(row), eveSessionId);
  await db
    .update(agentSessions)
    .set({ eveSessionId: null })
    .where(
      and(
        eq(agentSessions.id, row.id),
        eq(agentSessions.eveSessionId, eveSessionId),
        inArray(agentSessions.status, ["ended", "failed"]),
      ),
    );
};

const scheduleRelease = (runtime: AgentRuntime | null, row: AgentSessionRow) => {
  if (runtime === null || row.kind === "thread") {
    return;
  }

  runtime.background(async () => {
    await releaseJobSession(runtime.platform, row);
  }, `release the eve session of job ${row.id}`);
};

const scheduleNextRun = (runtime: AgentRuntime | null, row: AgentSessionRow) => {
  const { automationId } = row;

  if (runtime === null || automationId === null) {
    return;
  }

  runtime.background(async () => {
    const { drainAutomation } = await import("../automation/automation-runs.ts");
    await drainAutomation(runtime, automationId);
  }, `start the next run of automation ${automationId}`);
};

const announceJobEnded = (runtime: AgentRuntime | null, row: AgentSessionRow) => {
  if (runtime === null || row.kind === "thread") {
    return;
  }

  runtime.background(async () => {
    await runtime.platform.jobEnded(callerOf(row));
  }, `announce that job ${row.id} ended`);
};

const finish = async (
  runtime: AgentRuntime | null,
  row: AgentSessionRow,
  endReason: AgentSessionEndReason,
  values: PgUpdateSetSource<typeof agentSessions> = {},
) => {
  const finished = await write(row, AT_WORK, {
    ...values,
    endedAt: new Date(),
    endReason: sql`case when ${agentSessions.cancelRequestedAt} is null then ${endReason}::agent_session_end_reason else 'cancelled' end`,
    status: sql`case when ${agentSessions.cancelRequestedAt} is null then ${END_REASON_STATUS[endReason]}::agent_session_status else ${END_REASON_STATUS.cancelled}::agent_session_status end`,
  });

  if (finished.written) {
    scheduleRelease(runtime, finished.row);
    scheduleNextRun(runtime, finished.row);
    announceJobEnded(runtime, finished.row);
  }

  return finished.row;
};

export const endUnrecorded = async (
  runtime: AgentRuntime,
  row: AgentSessionRow,
  eveSessionId: string,
) => {
  try {
    await runtime.platform.end(callerOf(row), eveSessionId);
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
  const started = await write(row, ["starting"], {
    eveSessionId,
    status: "running",
  });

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
export const markRotated = async (
  executor: DbExecutor,
  row: AgentSessionRow,
  eveSessionId: string,
) => {
  const [rotated] = await executor
    .update(agentSessions)
    .set({
      copyCostCents: {},
      eveSessionCostCents: 0,
      eveSessionId,
      eveSessionNumber: row.eveSessionNumber + 1,
      eveSessionStartedAt: sql`now()`,
    })
    .where(
      and(
        eq(agentSessions.id, row.id),
        eq(agentSessions.eveSessionNumber, row.eveSessionNumber),
        isNull(agentSessions.deletedAt),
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
    cancelRequestedAt: sql`coalesce(${agentSessions.cancelRequestedAt}, now())`,
  });

  if (!flagged.written || flagged.row.status === "starting") {
    return flagged.row;
  }

  return await finish(runtime, flagged.row, "cancelled");
};

/** What eve recorded that moves a row: a turn starting or settling, or its eve session ending. */
export type EveTransition =
  | { kind: "turnStarted" }
  | { endReason: AgentSessionEndReason; kind: "turnSettled" }
  | { kind: "sessionEnded" };

const jobEndReasonOf = (settled: TurnSettled) => {
  switch (settled.data.outcome) {
    case "completed": {
      return "endTurn" satisfies AgentSessionEndReason;
    }

    case "cancelled": {
      return (
        cancelledForBudget(settled) ? "budgetReached" : "cancelled"
      ) satisfies AgentSessionEndReason;
    }

    case "failed": {
      return "retriesExhausted" satisfies AgentSessionEndReason;
    }

    default: {
      return "other" satisfies AgentSessionEndReason;
    }
  }
};

/** The transition an event of eve's records, if any. */
export const eveTransitionOf = (event: Fact | Progress) => {
  switch (event.type) {
    case "turn.started": {
      return { kind: "turnStarted" } satisfies EveTransition | null;
    }

    case "turn.settled": {
      return {
        endReason: jobEndReasonOf(event),
        kind: "turnSettled",
      } satisfies EveTransition | null;
    }

    case "session.ended": {
      return { kind: "sessionEnded" } satisfies EveTransition | null;
    }

    default: {
      return null;
    }
  }
};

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
  const known = { eveSessionId: sql`coalesce(${agentSessions.eveSessionId}, ${eveSessionId})` };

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

      await finish(runtime, row, transition.endReason, known);

      return;
    }

    case "sessionEnded": {
      if (row.kind !== "thread") {
        await finish(runtime, row, "gone", known);

        return;
      }

      if (row.eveSessionId === null || row.eveSessionId === eveSessionId) {
        await write(row, ["starting", "running"], { ...known, status: "idle" });
      }

      return;
    }

    default: {
      const exhaustive: never = transition;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const lastRecorded = async (
  platform: AgentPlatform,
  row: AgentSessionRow,
  eveSessionId: string,
) => {
  try {
    const events = await platform.snapshot(callerOf(row), eveSessionId);

    return events.map(eveTransitionOf).findLast((transition) => transition !== null) ?? null;
  } catch (error) {
    if (isEveSessionEnded(error)) {
      return { kind: "sessionEnded" } satisfies EveTransition;
    }

    throw error;
  }
};

/**
 * eve runs a hook once, so a job whose end its hook failed to write stays at work. What its eve
 * session recorded last moves it instead, as that hook would have: a settled turn or an ended
 * session finishes it, and a turn still running leaves it.
 */
export const reconcileJob = async (runtime: AgentRuntime, row: AgentSessionRow) => {
  const { eveSessionId } = row;

  if (row.kind === "thread" || eveSessionId === null || phaseOf(row).phase !== "working") {
    return;
  }

  const recorded = await lastRecorded(runtime.platform, row, eveSessionId);

  if (recorded !== null && recorded.kind !== "turnStarted") {
    await applyEveTransition(runtime, row, eveSessionId, recorded);
  }
};

const spentColumns = {
  budgetCents: agentSessions.budgetCents,
  copyCostCents: agentSessions.copyCostCents,
  costCents: agentSessions.costCents,
};

/** True once a session and the copies `fan_out` runs for it have spent its budget. */
export const isSpent = (
  row: Pick<AgentSessionRow, "budgetCents" | "copyCostCents" | "costCents">,
) =>
  row.costCents + Object.values(row.copyCostCents).reduce((sum, cents) => sum + cents, 0) >=
  row.budgetCents;

const onEveSession = (agentSessionId: string, eveSessionNumber: number) =>
  and(eq(agentSessions.id, agentSessionId), eq(agentSessions.eveSessionNumber, eveSessionNumber));

/**
 * Counts what the eve session has cost so far, which only grows, so a hook run twice counts once.
 * Once it grows past its copies' work, eve has counted their cost in it, so theirs is dropped.
 * True once the session and its copies are at or over its budget.
 */
export const saveEveSessionCost = async (
  agentSessionId: string,
  eveSessionNumber: number,
  costCents: number,
) => {
  const counted = sql`greatest(${agentSessions.eveSessionCostCents}, ${costCents}::int)`;

  const row = await db.transaction(async (tx) => {
    const [before] = await tx
      .select({
        eveSessionCostCents: agentSessions.eveSessionCostCents,
        kind: agentSessions.kind,
        workspaceId: agentSessions.workspaceId,
      })
      .from(agentSessions)
      .where(onEveSession(agentSessionId, eveSessionNumber))
      .for("update");

    const [updated] = await tx
      .update(agentSessions)
      .set({
        copyCostCents: sql`CASE WHEN ${costCents}::int > ${agentSessions.eveSessionCostCents} THEN '{}'::jsonb ELSE ${agentSessions.copyCostCents} END`,
        costCents: sql`${agentSessions.costCents} - ${agentSessions.eveSessionCostCents} + ${counted}`,
        eveSessionCostCents: counted,
      })
      .where(onEveSession(agentSessionId, eveSessionNumber))
      .returning(spentColumns);

    const spent = before === undefined ? 0 : costCents - before.eveSessionCostCents;

    if (before !== undefined && spent > 0) {
      await tx.insert(aiSpend).values({
        agentSessionId,
        cents: spent,
        feature: before.kind,
        workspaceId: before.workspaceId,
      });
    }

    return updated;
  });

  return row !== undefined && isSpent(row);
};

/** Counts what one copy `fan_out` runs has cost so far, as the eve session's own cost is counted. */
export const saveCopyCost = async (
  agentSessionId: string,
  eveSessionNumber: number,
  copySessionId: string,
  costCents: number,
) => {
  const prior = sql`coalesce((${agentSessions.copyCostCents} ->> ${copySessionId}::text)::int, 0)`;

  const [row] = await db
    .update(agentSessions)
    .set({
      copyCostCents: sql`jsonb_set(${agentSessions.copyCostCents}, array[${copySessionId}::text], to_jsonb(greatest(${prior}, ${costCents}::int)))`,
    })
    .where(onEveSession(agentSessionId, eveSessionNumber))
    .returning(spentColumns);

  return row !== undefined && isSpent(row);
};
