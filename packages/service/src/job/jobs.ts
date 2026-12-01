import { setTimeout as sleep } from "node:timers/promises";

import type { ActivityKind } from "@repo/contract/activity/activity-schema";
import type { AgentSessionEndReason } from "@repo/contract/agent/agent-schema";
import type { EndedJobStatus, Job } from "@repo/contract/job/job-schema";
import { jobKindSchema } from "@repo/contract/job/job-schema";
import { displayName } from "@repo/contract/workspace/display-name";
import { and, countDistinct, desc, eq, inArray, isNull, ne } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, agentSessions } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";
import type { AgentApi, JobRequest } from "@repo/plugin-sdk/server";

import { jobBudgetCents } from "../agent/budgets.ts";
import { launchSession } from "../agent/launch.ts";
import type { AgentRuntime, AgentSessionRow } from "../agent/runtime.ts";
import { requireRuntime } from "../agent/runtime.ts";
import { isAtWork, phaseOf, requestCancel } from "../agent/session-state.ts";
import { forbidden, notFound } from "../errors.ts";
import { requireObjectRow } from "../object/metadata.ts";
import { accessRefusal, adminRefusal, procedureAccess } from "../workspace/procedure-access.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";

const PROGRESS_KINDS: ActivityKind[] = ["record_created", "record_updated"];

const MAX_TITLE_CHARS = 120;
const MAX_JOBS_LISTED = 50;
const WAIT_POLL_MS = 1000;

const NO_SUCH_JOB = "There's no such job in this workspace.";

const ENDED_AS: Record<AgentSessionEndReason, EndedJobStatus> = {
  budgetReached: "outOfBudget",
  cancelled: "cancelled",
  endTurn: "done",
  gone: "failed",
  other: "failed",
  retriesExhausted: "failed",
};

const CANCEL_ACCESS = procedureAccess("jobs", "cancel");

const cancelRefusal = (workspace: WorkspaceContext, row: AgentSessionRow) =>
  workspace.userId === row.userId ? null : adminRefusal(workspace, "cancel another person's job");

const offersCancel = (workspace: WorkspaceContext, row: AgentSessionRow) =>
  cancelRefusal(workspace, row) === null && accessRefusal(workspace, CANCEL_ACCESS) === null;

const kindOf = (row: AgentSessionRow) => jobKindSchema.parse(row.kind);

interface JobFacts {
  done: number;
  startedBy: string | null;
}

const toJob = (workspace: WorkspaceContext, row: AgentSessionRow, facts: JobFacts) => {
  const fields = {
    budgetCents: row.budgetCents,
    costCents: Math.max(0, row.costCents),
    createdAt: row.createdAt.toISOString(),
    id: row.id,
    kind: kindOf(row),
    objectId: row.objectId,
    progress: { done: facts.done, total: row.progressTotal },
    startedBy: facts.startedBy,
    title: row.title,
  };

  const phase = phaseOf(row);

  switch (phase.phase) {
    case "starting":
    case "working": {
      return (
        phase.cancelling
          ? { ...fields, status: "stopping" }
          : { ...fields, canCancel: offersCancel(workspace, row), status: "running" }
      ) satisfies Job;
    }

    case "finished": {
      return { ...fields, endedAt: phase.endedAt.toISOString(), status: ENDED_AS[phase.endReason] };
    }

    case "retired": {
      throw notFound(NO_SUCH_JOB);
    }

    default: {
      const exhaustive: never = phase;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const factsOf = async (rows: readonly AgentSessionRow[]) => {
  const ids = rows.map((row) => row.id);
  const people = [...new Set(rows.map((row) => row.userId))];

  const [entries, names] = await Promise.all([
    ids.length === 0
      ? []
      : db
          .select({
            agentSessionId: activity.agentSessionId,
            done: countDistinct(activity.recordId),
          })
          .from(activity)
          .where(and(inArray(activity.agentSessionId, ids), inArray(activity.kind, PROGRESS_KINDS)))
          .groupBy(activity.agentSessionId),
    people.length === 0
      ? []
      : db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, people)),
  ]);

  const done = new Map(entries.map((entry) => [entry.agentSessionId, entry.done]));
  const nameOf = new Map(names.map((person) => [person.id, person.name]));

  return (row: AgentSessionRow) =>
    ({
      done: done.get(row.id) ?? 0,
      startedBy: nameOf.get(row.userId) ?? null,
    }) satisfies JobFacts;
};

/** In their order, each with its progress and who started it. */
export const presentJobRows = async (
  workspace: WorkspaceContext,
  rows: readonly AgentSessionRow[],
) => {
  const facts = await factsOf(rows);

  return rows.map((row) => toJob(workspace, row, facts(row)));
};

const presentJob = async (workspace: WorkspaceContext, row: AgentSessionRow) =>
  toJob(workspace, row, (await factsOf([row]))(row));

const jobRows = (workspaceId: string) =>
  and(
    eq(agentSessions.workspaceId, workspaceId),
    ne(agentSessions.kind, "thread"),
    isNull(agentSessions.deletedAt),
  );

const loadJob = async (workspace: WorkspaceContext, jobId: string) => {
  const [row] = await db
    .select()
    .from(agentSessions)
    .where(and(jobRows(workspace.workspaceId), eq(agentSessions.id, jobId)));

  if (!row) {
    throw notFound(NO_SUCH_JOB);
  }

  return row;
};

export const listJobs = async (workspace: WorkspaceContext, input: { object?: string }) => {
  const object =
    input.object === undefined
      ? null
      : await requireObjectRow(db, workspace.workspaceId, input.object);

  const rows = await db
    .select()
    .from(agentSessions)
    .where(
      and(
        jobRows(workspace.workspaceId),
        object === null ? undefined : eq(agentSessions.objectId, object.id),
      ),
    )
    .orderBy(desc(agentSessions.createdAt), desc(agentSessions.id))
    .limit(MAX_JOBS_LISTED);

  const facts = await factsOf(rows);

  return rows.map((row) => toJob(workspace, row, facts(row)));
};

export const getJob = async (
  workspace: WorkspaceContext,
  input: { jobId: string; waitSeconds: number },
) => {
  const deadline = Date.now() + input.waitSeconds * 1000;
  const load = async () => await loadJob(workspace, input.jobId);

  const settled: (row: Awaited<ReturnType<typeof load>>) => ReturnType<typeof load> = async (
    row,
  ) => {
    if (!isAtWork(row) || Date.now() >= deadline) {
      return row;
    }

    await sleep(Math.min(WAIT_POLL_MS, deadline - Date.now()));

    return await settled(await load());
  };

  return await presentJob(workspace, await settled(await load()));
};

/** One stopping or ended is answered as it is, to anyone who may read it. */
export const cancelJob = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  jobId: string,
) => {
  const row = await loadJob(workspace, jobId);
  const phase = phaseOf(row);

  if (phase.phase === "finished" || (phase.phase !== "retired" && phase.cancelling)) {
    return await presentJob(workspace, row);
  }

  const refusal = cancelRefusal(workspace, row);

  if (refusal !== null) {
    throw forbidden(refusal);
  }

  const cancelled = await requestCancel(runtime, row);

  if (cancelled === null) {
    throw notFound(NO_SUCH_JOB);
  }

  return await presentJob(workspace, cancelled);
};

/** Answers the job as it started: running, or cancelled when a cancel came first. */
export const startJob = async (
  runtime: AgentRuntime | null,
  initiator: WorkspaceContext,
  request: JobRequest,
) => {
  const live = requireRuntime(runtime);

  if (initiator.agentSession !== null && initiator.agentSession.kind !== "thread") {
    throw forbidden("A job can't start another job: do the work in this one.");
  }

  const { userId } = initiator;

  const object =
    request.objectId === undefined
      ? null
      : await requireObjectRow(db, initiator.workspaceId, request.objectId);

  const total = request.total ?? null;
  const person = await db.query.users.findFirst({ columns: { name: true }, where: { id: userId } });

  const { row } = await launchSession(live, initiator, {
    message: request.message,
    values: {
      budgetCents: jobBudgetCents(request.kind, total),
      kind: request.kind,
      objectId: object?.id ?? null,
      progressTotal: total,
      scope: initiator.scope,
      title: displayName(request.title, MAX_TITLE_CHARS),
    },
  });

  return toJob(initiator, row, { done: 0, startedBy: person?.name ?? null });
};

/** What a plugin action's context starts jobs with: as `initiator`'s person, never the plugin. */
export const jobStarter = (runtime: AgentRuntime | null, initiator: WorkspaceContext) =>
  ({
    startJob: async (request) => await startJob(runtime, initiator, request),
  }) satisfies AgentApi;
