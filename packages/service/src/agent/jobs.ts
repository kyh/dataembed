// A job is an unattended agent session a plugin action starts, with that call's scope. Without
// webhooks (a preview) reading a job syncs it. Cancelling refuses its token at once, then
// interrupts it; it ends at its next rest.
import { setTimeout as sleep } from "node:timers/promises";

import { roleReaches } from "@repo/contract/access";
import type { ActivityKind } from "@repo/contract/activity/activity-schema";
import type { AgentSessionEnding } from "@repo/contract/agent/agent-schema";
import type { EndedJobStatus, Job, JobKind } from "@repo/contract/job/job-schema";
import { jobKindSchema } from "@repo/contract/job/job-schema";
import { displayName } from "@repo/contract/workspace/display-name";
import { and, countDistinct, desc, eq, inArray, isNull, ne } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, agentSession } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";
import type { AgentApi, JobRequest } from "@repo/plugin-sdk/server";

import { forbidden, notFound } from "../crm/errors";
import { requireObjectRow } from "../crm/metadata";
import { env } from "../env";
import { accessRefusal, procedureAccess } from "../workspace/procedure-access";
import { slugOf } from "../workspace/resolve-workspace";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { FAN_OUT_AFTER, jobBudgetCents } from "./budgets";
import { launchSession } from "./launch";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { requireRuntime } from "./runtime";
import { isAtWork, phaseOf, requestCancel, syncAgentSession } from "./session-state";

const PROGRESS_KINDS: ActivityKind[] = ["record_created", "record_updated"];

const MAX_TITLE_CHARS = 120;
const MAX_JOBS_LISTED = 50;
const WAIT_POLL_MS = 1000;
/** A list syncs a running job's row once it is this old, without webhooks; a wait, every poll. */
const LIST_SYNC_AFTER_MS = 10_000;
const MAX_SYNCS_PER_LIST = 5;

const NO_SUCH_JOB = "There's no such job in this workspace.";

export interface JobReadOptions {
  sync?: boolean;
}

/** Whether reads sync jobs: without a webhook signing key nothing else would, short of the cron. */
const syncsOnRead = () => env.ANTHROPIC_WEBHOOK_SIGNING_KEY === undefined;

const ENDED_AS: Record<AgentSessionEnding, EndedJobStatus> = {
  budgetReached: "outOfBudget",
  cancelled: "cancelled",
  endTurn: "done",
  gone: "failed",
  other: "failed",
  refusal: "failed",
  retriesExhausted: "failed",
  terminated: "failed",
};

const CANCEL_ACCESS = procedureAccess("jobs", "cancel");

const mayCancel = (workspace: WorkspaceContext, row: AgentSessionRow) =>
  workspace.userId === row.userId || roleReaches(workspace.role, "admin");

/** What the router lets the call's credential do counts too: a read key cancels nothing. */
const offersCancel = (workspace: WorkspaceContext, row: AgentSessionRow) =>
  mayCancel(workspace, row) && accessRefusal(workspace, CANCEL_ACCESS) === null;

const kindOf = (row: AgentSessionRow): JobKind => jobKindSchema.parse(row.kind);

interface JobFacts {
  done: number;
  startedBy: string | null;
}

const toJob = (workspace: WorkspaceContext, row: AgentSessionRow, facts: JobFacts): Job => {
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
      return phase.cancelling
        ? { ...fields, status: "stopping" }
        : { ...fields, canCancel: offersCancel(workspace, row), status: "running" };
    }
    case "finished": {
      return { ...fields, endedAt: phase.endedAt.toISOString(), status: ENDED_AS[phase.ending] };
    }
    case "retired": {
      throw notFound(NO_SUCH_JOB);
    }
    default: {
      throw phase satisfies never;
    }
  }
};

const factsOf = async (rows: readonly AgentSessionRow[]) => {
  const ids = rows.map((row) => row.id);
  const people = [...new Set(rows.flatMap((row) => (row.userId === null ? [] : [row.userId])))];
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
      : db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, people)),
  ]);
  const done = new Map(entries.map((entry) => [entry.agentSessionId, entry.done]));
  const nameOf = new Map(names.map((person) => [person.id, person.name]));
  return (row: AgentSessionRow): JobFacts => ({
    done: done.get(row.id) ?? 0,
    startedBy: row.userId === null ? null : (nameOf.get(row.userId) ?? null),
  });
};

const presentJob = async (workspace: WorkspaceContext, row: AgentSessionRow) =>
  toJob(workspace, row, (await factsOf([row]))(row));

const jobRows = (organizationId: string) =>
  and(
    eq(agentSession.organizationId, organizationId),
    ne(agentSession.kind, "thread"),
    isNull(agentSession.deletedAt),
  );

const loadJob = async (workspace: WorkspaceContext, jobId: string) => {
  const [row] = await db
    .select()
    .from(agentSession)
    .where(and(jobRows(workspace.organizationId), eq(agentSession.id, jobId)));
  if (!row) {
    throw notFound(NO_SUCH_JOB);
  }
  return row;
};

const synced = async (
  runtime: AgentRuntime | null,
  row: AgentSessionRow,
  { staleAfterMs, sync }: { staleAfterMs: number; sync: boolean },
) => {
  if (
    !sync ||
    runtime === null ||
    !isAtWork(row) ||
    Date.now() - row.updatedAt.getTime() < staleAfterMs
  ) {
    return row;
  }
  try {
    return (await syncAgentSession(runtime, row)) ?? row;
  } catch (error) {
    console.error(`[agent] couldn't sync job ${row.id}`, error);
    return row;
  }
};

export const listJobs = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  input: { object?: string },
  { sync = syncsOnRead() }: JobReadOptions = {},
): Promise<Job[]> => {
  const object =
    input.object === undefined
      ? null
      : await requireObjectRow(db, workspace.organizationId, input.object);
  const rows = await db
    .select()
    .from(agentSession)
    .where(
      and(
        jobRows(workspace.organizationId),
        object === null ? undefined : eq(agentSession.objectId, object.id),
      ),
    )
    .orderBy(desc(agentSession.createdAt), desc(agentSession.id))
    .limit(MAX_JOBS_LISTED);
  let syncs = 0;
  const read = await Promise.all(
    rows.map((row) => {
      if (!isAtWork(row) || syncs >= MAX_SYNCS_PER_LIST) {
        return row;
      }
      syncs += 1;
      return synced(runtime, row, { staleAfterMs: LIST_SYNC_AFTER_MS, sync });
    }),
  );
  // A job retired while its sync ran is gone, not a reason to refuse the whole list.
  const current = read.filter((row) => row.deletedAt === null);
  const facts = await factsOf(current);
  return current.map((row) => toJob(workspace, row, facts(row)));
};

export const getJob = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  input: { job: string; waitSeconds: number },
  { sync = syncsOnRead() }: JobReadOptions = {},
): Promise<Job> => {
  const deadline = Date.now() + input.waitSeconds * 1000;
  const read = async () =>
    synced(runtime, await loadJob(workspace, input.job), { staleAfterMs: 0, sync });
  let row = await read();
  while (isAtWork(row) && Date.now() < deadline) {
    await sleep(Math.min(WAIT_POLL_MS, deadline - Date.now()));
    row = await read();
  }
  return presentJob(workspace, row);
};

/** One stopping or ended is answered as it is, to anyone who may read it. */
export const cancelJob = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  jobId: string,
): Promise<Job> => {
  const row = await loadJob(workspace, jobId);
  const phase = phaseOf(row);
  if (phase.phase === "finished" || (phase.phase !== "retired" && phase.cancelling)) {
    return presentJob(workspace, row);
  }
  if (!mayCancel(workspace, row)) {
    throw forbidden("Only whoever started a job, or an owner or admin, can cancel it.");
  }
  const cancelled = await requestCancel(runtime, row);
  if (cancelled === null) {
    throw notFound(NO_SUCH_JOB);
  }
  return presentJob(workspace, cancelled);
};

/** Answers the job as it started: running, or cancelled when a cancel came first. */
export const startJob = async (
  runtime: AgentRuntime | null,
  initiator: WorkspaceContext,
  request: JobRequest,
): Promise<Job> => {
  const live = requireRuntime(runtime);
  if (initiator.agentSession !== null && initiator.agentSession.kind !== "thread") {
    throw forbidden("A job can't start another job: do the work in this one.");
  }
  const { role, userId } = initiator;
  const object =
    request.objectId === undefined
      ? null
      : await requireObjectRow(db, initiator.organizationId, request.objectId);
  const title = displayName(request.title, MAX_TITLE_CHARS);
  const total = request.total ?? null;
  const [person, slug] = await Promise.all([
    db.query.user.findFirst({ columns: { name: true }, where: { id: userId } }),
    slugOf(initiator.organizationId),
  ]);
  const startedBy = person?.name ?? null;
  const row = await launchSession(live, initiator, {
    context: [
      `This session is a job, not a conversation: "${title}". Nobody reads along or answers questions, so work from the task alone. When it is done, end your turn with a last message saying what you did and what you couldn't, with no workflow run left open.`,
      `It runs for ${startedBy ?? "a member"} (${role} of the workspace "${slug}"), with what their role allows.`,
      ...(total !== null && total > FAN_OUT_AFTER
        ? [
            `It works through up to ${total} records, more than ${FAN_OUT_AFTER}: start a workflow run that works through them in batches, and wait for it to end.`,
          ]
        : []),
    ],
    message: request.task,
    principal: { kind: "person", scope: initiator.scope, userId },
    values: {
      budgetCents: jobBudgetCents(request.kind, total),
      kind: request.kind,
      objectId: object?.id ?? null,
      progressTotal: total,
      title,
    },
  });
  return toJob(initiator, row, { done: 0, startedBy });
};

/** What a plugin action's context starts jobs with: as `initiator`'s person, never the plugin. */
export const jobStarter = (
  runtime: AgentRuntime | null,
  initiator: WorkspaceContext,
): AgentApi => ({
  startJob: (request) => startJob(runtime, initiator, request),
});
