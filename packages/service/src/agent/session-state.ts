import type { AgentSessionEnding, AgentSessionStatus } from "@repo/contract/agent/agent-schema";
import { and, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession, aiSpend } from "@repo/db/drizzle-schema";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import type { Fact, Progress, TurnSettled } from "eve/events";

import { conflict } from "../crm/errors";
import type { AgentPlatform } from "./platform";
import { isSessionEnded } from "./platform";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { callerOf, RETIRED_WHILE_STARTING } from "./runtime";
import { cancelledForBudget } from "./thread-events";

type SessionPhase =
  | { cancelling: boolean; phase: "starting" }
  | { cancelling: boolean; phase: "working" }
  | { endedAt: Date; ending: AgentSessionEnding; phase: "finished" }
  | { phase: "retired" };

type PhasedRow = Pick<
  AgentSessionRow,
  "cancelRequestedAt" | "deletedAt" | "endedAt" | "id" | "status" | "stopReason"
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
      if (row.endedAt === null || row.stopReason === null) {
        throw new Error(`Agent session ${row.id} finished without saying how`);
      }

      return {
        endedAt: row.endedAt,
        ending: row.stopReason,
        phase: "finished",
      } satisfies SessionPhase;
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

const write = async (
  row: Pick<AgentSessionRow, "id">,
  from: readonly AgentSessionStatus[],
  values: PgUpdateSetSource<typeof agentSession>,
) => {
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
    return { row: written, written: true } satisfies Written;
  }

  const current = await db.query.agentSession.findFirst({ where: { id: row.id } });

  return { row: current ?? null, written: false } satisfies Written;
};

/** No transcript of the customer data it read outlives a finished job's eve session. */
export const releaseJobSession = async (platform: AgentPlatform, row: AgentSessionRow) => {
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

const scheduleNextRun = (runtime: AgentRuntime | null, row: AgentSessionRow) => {
  const { automationId } = row;

  if (runtime === null || automationId === null) {
    return;
  }

  runtime.background(async () => {
    const { drainAutomation } = await import("../automation/automation-runs");
    await drainAutomation(runtime, automationId);
  }, `start the next run of automation ${automationId}`);
};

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
    scheduleNextRun(runtime, finished.row);
  }

  return finished.row;
};

export const endUnrecorded = async (
  runtime: AgentRuntime,
  row: AgentSessionRow,
  eveSessionId: string,
) => {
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
  const started = await write(row, ["starting"], {
    automationClaim: null,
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
export const markRotated = async (row: AgentSessionRow, eveSessionId: string) => {
  const [rotated] = await db
    .update(agentSession)
    .set({
      copyCostCents: {},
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
  | { ending: AgentSessionEnding; kind: "turnSettled" }
  | { kind: "sessionEnded" };

const jobEndingOf = (settled: TurnSettled) => {
  switch (settled.data.outcome) {
    case "completed": {
      return "endTurn" satisfies AgentSessionEnding;
    }

    case "cancelled": {
      return (
        cancelledForBudget(settled) ? "budgetReached" : "cancelled"
      ) satisfies AgentSessionEnding;
    }

    case "failed": {
      return "retriesExhausted" satisfies AgentSessionEnding;
    }

    default: {
      return "other" satisfies AgentSessionEnding;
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
      return { ending: jobEndingOf(event), kind: "turnSettled" } satisfies EveTransition | null;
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

const lastRecorded = async (
  platform: AgentPlatform,
  row: AgentSessionRow,
  eveSessionId: string,
) => {
  const caller = callerOf(row);

  if (caller === null) {
    return null;
  }

  try {
    const events = await platform.snapshot(caller, eveSessionId);

    return events.map(eveTransitionOf).findLast((transition) => transition !== null) ?? null;
  } catch (error) {
    if (isSessionEnded(error)) {
      return { kind: "sessionEnded" } satisfies EveTransition;
    }

    throw error;
  }
};

/**
 * eve runs a hook once, so a job whose ending its hook failed to write stays at work. What its eve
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
  budgetCents: agentSession.budgetCents,
  copiesCents:
    sql`(SELECT coalesce(sum(value::int), 0) FROM jsonb_each_text(${agentSession.copyCostCents}))`.mapWith(
      Number,
    ),
  costCents: agentSession.costCents,
};

const atBudget = (
  row: { budgetCents: number; copiesCents: number; costCents: number } | undefined,
) => row !== undefined && row.costCents + row.copiesCents >= row.budgetCents;

const onEveSession = (agentSessionId: string, eveSessionNumber: number) =>
  and(eq(agentSession.id, agentSessionId), eq(agentSession.eveSessionNumber, eveSessionNumber));

/**
 * Counts what the eve session has cost so far, which only grows, so a hook run twice counts once.
 * Once it grows past its copies' work, eve has counted their cost in it, so theirs is dropped.
 * True once the session and its copies are at or over its budget.
 */
export const recordEveSessionCost = async (
  agentSessionId: string,
  eveSessionNumber: number,
  costCents: number,
) => {
  const counted = sql`greatest(${agentSession.eveSessionCostCents}, ${costCents}::int)`;

  const row = await db.transaction(async (tx) => {
    const [before] = await tx
      .select({
        eveSessionCostCents: agentSession.eveSessionCostCents,
        kind: agentSession.kind,
        organizationId: agentSession.organizationId,
      })
      .from(agentSession)
      .where(onEveSession(agentSessionId, eveSessionNumber))
      .for("update");

    const [updated] = await tx
      .update(agentSession)
      .set({
        copyCostCents: sql`CASE WHEN ${costCents}::int > ${agentSession.eveSessionCostCents} THEN '{}'::jsonb ELSE ${agentSession.copyCostCents} END`,
        costCents: sql`${agentSession.costCents} - ${agentSession.eveSessionCostCents} + ${counted}`,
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
        organizationId: before.organizationId,
      });
    }

    return updated;
  });

  return atBudget(row);
};

/** Counts what one copy `fan_out` runs has cost so far, as the eve session's own cost is counted. */
export const recordCopyCost = async (
  agentSessionId: string,
  eveSessionNumber: number,
  copySessionId: string,
  costCents: number,
) => {
  const prior = sql`coalesce((${agentSession.copyCostCents} ->> ${copySessionId}::text)::int, 0)`;

  const [row] = await db
    .update(agentSession)
    .set({
      copyCostCents: sql`jsonb_set(${agentSession.copyCostCents}, array[${copySessionId}::text], to_jsonb(greatest(${prior}, ${costCents}::int)))`,
    })
    .where(onEveSession(agentSessionId, eveSessionNumber))
    .returning(spentColumns);

  return atBudget(row);
};
