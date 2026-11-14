// What the eve agent (`apps/web/agent`) asks of the app, keyed by its session's caller as the
// channel admitted it (`eve-admission.ts`): the session's context and history, its dataembed tools,
// and what its hooks record of each event.
import type { AgentSessionEnding } from "@repo/contract/agent/agent-schema";
import { db } from "@repo/db/drizzle-client";
import type { Fact, Progress, TurnSettled } from "eve/events";

import type { AgentTool, AgentToolInput } from "../agent-tools/registry";
import { agentToolsFor, findAgentTool } from "../agent-tools/registry";
import { callAgentTool } from "../agent-tools/call";
import { workspaceNotes } from "../agent-tools/workspace-notes";
import { APP_URL } from "../auth/app-url";
import { countAgentSessionRequest, RATE_LIMITS } from "../rate-limit";
import { credentialWorkspace } from "../workspace/workspace-context";
import { eveCallerOf } from "./eve-admission";
import type { AgentRuntime } from "./runtime";
import { deploymentAgentRuntime } from "./runtime";
import { agentSessionPrincipal } from "./session-principal";
import type { EveTransition } from "./session-state";
import { applyEveTransition, recordEveSessionCost } from "./session-state";
import { archiveThreadEvents, threadTranscript } from "./thread-archive";
import { cancelledForBudget, recordedThreadEvent } from "./thread-events";

/** The session's caller as eve hands it back: `ctx.session.auth.current`. */
export type EveAuth = Parameters<typeof eveCallerOf>[0];

const sessionRow = async (auth: EveAuth) => {
  const { agentSessionId, organizationId } = eveCallerOf(auth);
  const row = await db.query.agentSession.findFirst({
    where: { id: agentSessionId, organizationId },
  });
  return row && row.deletedAt === null ? row : null;
};

const actingPrincipal = (auth: EveAuth) => {
  const { agentSessionId, organizationId, userId } = eveCallerOf(auth);
  return agentSessionPrincipal(agentSessionId, organizationId, userId);
};

/**
 * What the session is and whom it acts for, then the workspace's notes as they are now, so an edit
 * reaches threads already open; empty once it is retired.
 */
export const sessionContext = async (auth: EveAuth) => {
  const [row, acting] = await Promise.all([sessionRow(auth), actingPrincipal(auth)]);
  if (row === null) {
    return "";
  }
  const notes = acting.ok ? await workspaceNotes(credentialWorkspace(acting.principal)) : null;
  return notes === null ? row.context : `${row.context}\n\n${notes}`;
};

/** A new eve session's title, and the thread so far when it goes on from an earlier one. */
export const sessionOpening = async (auth: EveAuth) => {
  const row = await sessionRow(auth);
  if (row === null) {
    return {};
  }
  const history = row.kind === "thread" ? await threadTranscript(row.id) : [];
  return history.length === 0 ? { title: row.title } : { history, title: row.title };
};

/** The tools the session's person may call now: none once it can't act. */
export const agentToolNamesFor = async (auth: EveAuth) => {
  const acting = await actingPrincipal(auth);
  return acting.ok
    ? agentToolsFor(credentialWorkspace(acting.principal)).map((tool) => tool.name)
    : [];
};

export const agentToolsNamed = (names: readonly string[]) =>
  names.flatMap((name) => {
    const tool = findAgentTool(name);
    return tool ? [tool] : [];
  });

/**
 * Read afresh at every call, so a cancelled job or a removed member is refused at once. A refusal or
 * a held call throws: the model reads its message (`thread-events.ts` finds a held call's approval).
 */
export const runAgentTool = async (auth: EveAuth, tool: AgentTool, input: AgentToolInput) => {
  const acting = await actingPrincipal(auth);
  if (!acting.ok) {
    throw new Error(acting.message);
  }
  if (!(await countAgentSessionRequest(acting.principal.agentSessionId))) {
    throw new Error(RATE_LIMITS.agentSession.message);
  }
  const outcome = await callAgentTool(acting.principal, tool, input, APP_URL);
  if (outcome.kind !== "ran") {
    throw new Error(outcome.text);
  }
  return outcome.text;
};

const jobEndingOf = (settled: TurnSettled): AgentSessionEnding => {
  switch (settled.data.outcome) {
    case "completed": {
      return "endTurn";
    }
    case "cancelled": {
      return cancelledForBudget(settled) ? "budgetReached" : "cancelled";
    }
    case "failed": {
      return "retriesExhausted";
    }
    default: {
      return "other";
    }
  }
};

const transitionOf = (event: Fact | Progress): EveTransition | null => {
  switch (event.type) {
    case "turn.started": {
      return { kind: "turnStarted" };
    }
    case "turn.settled": {
      return { ending: jobEndingOf(event), kind: "turnSettled" };
    }
    case "session.ended": {
      return { kind: "sessionEnded" };
    }
    default: {
      return null;
    }
  }
};

export interface RecordedFact {
  auth: EveAuth;
  eveSessionId: string;
  /** Only facts reach a hook: progress is never recorded. */
  event: Fact | Progress;
  /** Where eve recorded it in its session: `ctx.position`. */
  position: { index: number; line: number };
}

/** A thread's event joins its history; a turn's start or settle moves the row. */
export const recordEveFact = async (
  { auth, event, eveSessionId, position }: RecordedFact,
  runtime: AgentRuntime | null = deploymentAgentRuntime(),
) => {
  const at = { ...position, session: eveCallerOf(auth).eveSessionNumber };
  const shown = recordedThreadEvent(event, at);
  const transition = transitionOf(event);
  if (shown === null && transition === null) {
    return;
  }
  const row = await sessionRow(auth);
  if (row === null) {
    return;
  }
  await Promise.all([
    shown !== null && row.kind === "thread"
      ? archiveThreadEvents(row, [{ at, event: shown }])
      : null,
    transition === null ? null : applyEveTransition(runtime, row, eveSessionId, transition),
  ]);
};

/** Counts what the eve session has cost so far; true once the session spent its budget. */
export const budgetSpent = (auth: EveAuth, sessionCostUsd: number | undefined) => {
  const { agentSessionId, eveSessionNumber } = eveCallerOf(auth);
  return recordEveSessionCost(
    agentSessionId,
    eveSessionNumber,
    Math.round((sessionCostUsd ?? 0) * 100),
  );
};
