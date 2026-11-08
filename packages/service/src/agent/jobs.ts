/**
 * Jobs: agent sessions that work unattended, started by a plugin action (`ctx.agent.startJob`) for
 * the person whose call ran it, with that call's scope. A job is provisioned as a thread is
 * (`runtime.ts`), with a budget by its kind (`budgets.ts`), then given its context (it is a job,
 * for whom, the workspace's notes) and its task. A job session can't start another.
 *
 * Its row is kept in step by the webhook and the agent cron (`session-state.ts`); on a deployment
 * without webhooks (a preview), reading a job syncs it. Its progress is the activity entries its
 * session logged, of the total it set out to work through. Cancelling it refuses its token at once
 * (`session-principal.ts`), interrupts it and tells it to stop its workflow runs; it ends at its
 * next rest.
 */
import { setTimeout as sleep } from "node:timers/promises";

import { roleReaches } from "@repo/contract/access";
import type { ActivityKind } from "@repo/contract/activity/activity-schema";
import type { AgentSessionPrincipal } from "@repo/contract/agent/agent-schema";
import type { Job, JobKind, JobStatus } from "@repo/contract/job/job-schema";
import { jobKindSchema } from "@repo/contract/job/job-schema";
import { displayName } from "@repo/contract/workspace/display-name";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { and, countDistinct, desc, eq, inArray, isNull, ne } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, agentSession } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";
import type { JobRequest } from "@repo/plugin-sdk/server";
import { ORPCError } from "@orpc/server";

import { forbidden, notFound } from "../crm/errors";
import { requireObjectRow } from "../crm/metadata";
import { env } from "../env";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId } from "../workspace/workspace-context";
import { jobBudgetCents } from "./budgets";
import { AgentPlatformError } from "./platform";
import { retireSession } from "./retire";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { provisionSession, requireRuntime } from "./runtime";
import { finishJob, syncAgentSession } from "./session-state";

/** The activity entries that are a job's progress: a record it created or changed. */
const PROGRESS_KINDS: ActivityKind[] = ["record_created", "record_updated"];

/** A job's title, on one line, at most this long. */
const MAX_TITLE_CHARS = 120;
const MAX_JOBS_LISTED = 50;
/** How often `getJob` reads a job again while it waits for it to end. */
const WAIT_POLL_MS = 1000;
/** A list syncs a running job's row once it is this old, without webhooks; a wait, every poll. */
const LIST_SYNC_AFTER_MS = 10_000;
/** At most this many jobs are synced per list. */
const MAX_SYNCS_PER_LIST = 5;

/** What a job is told once someone stops it. */
const CANCEL_MESSAGE =
  "This job was cancelled. Stop now: stop every workflow run you started, change nothing more, and end your turn with what you did and what you left undone.";

export interface JobReadOptions {
  /** Sync a running job from the platform as it is read: a deployment without webhooks does. */
  sync?: boolean;
}

/** Whether reads sync jobs: without a webhook signing key nothing else would, short of the cron. */
const syncsOnRead = () => env.ANTHROPIC_WEBHOOK_SIGNING_KEY === undefined;

const isRunning = (row: Pick<AgentSessionRow, "status">) =>
  row.status !== "ended" && row.status !== "failed";

/** A job's status as people see it (`JobStatus`), from its row's state and why it stopped. */
const statusOf = (row: Pick<AgentSessionRow, "status" | "stopReason">): JobStatus => {
  if (isRunning(row)) {
    return "running";
  }
  if (row.status === "failed") {
    return "failed";
  }
  switch (row.stopReason) {
    case "cancelled": {
      return "cancelled";
    }
    case "budgetReached": {
      return "outOfBudget";
    }
    default: {
      return "done";
    }
  }
};

/** Whoever started a job, or an owner or admin, stops it while it runs. */
const mayCancel = (workspace: WorkspaceContext, row: AgentSessionRow) =>
  (workspace.userId !== null && workspace.userId === row.userId) ||
  (workspace.role !== null && roleReaches(workspace.role, "admin"));

const kindOf = (row: AgentSessionRow): JobKind => jobKindSchema.parse(row.kind);

interface JobFacts {
  done: number;
  startedBy: string | null;
}

const toJob = (workspace: WorkspaceContext, row: AgentSessionRow, facts: JobFacts): Job => ({
  budgetCents: row.budgetCents,
  canCancel: isRunning(row) && row.cancelRequestedAt === null && mayCancel(workspace, row),
  cancelRequested: row.cancelRequestedAt !== null,
  costCents: Math.max(0, row.costCents),
  createdAt: row.createdAt.toISOString(),
  endedAt: row.endedAt?.toISOString() ?? null,
  id: row.id,
  kind: kindOf(row),
  objectId: row.objectId,
  progress: { done: facts.done, total: row.progressTotal },
  startedBy: facts.startedBy,
  status: statusOf(row),
  title: row.title,
});

/**
 * Each job's progress (the records its session created or changed, by its activity entries: a
 * comment is no progress) and who started it, read together.
 */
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

const presented = async (workspace: WorkspaceContext, rows: readonly AgentSessionRow[]) => {
  const facts = await factsOf(rows);
  return rows.map((row) => toJob(workspace, row, facts(row)));
};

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
    throw notFound("There's no such job in this workspace.");
  }
  return row;
};

/** The row as the platform has it now, when reads sync and it is running and `staleAfterMs` old. */
const synced = async (
  runtime: AgentRuntime | null,
  row: AgentSessionRow,
  { staleAfterMs, sync }: { staleAfterMs: number; sync: boolean },
) => {
  if (
    !sync ||
    runtime === null ||
    !isRunning(row) ||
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

/** The workspace's jobs (on one object), newest first. */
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
  const current = await Promise.all(
    rows.map((row) => {
      if (!isRunning(row) || syncs >= MAX_SYNCS_PER_LIST) {
        return row;
      }
      syncs += 1;
      return synced(runtime, row, { staleAfterMs: LIST_SYNC_AFTER_MS, sync });
    }),
  );
  return presented(workspace, current);
};

/** One job, once it ends or `waitSeconds` pass, whichever is first. */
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
  while (isRunning(row) && Date.now() < deadline) {
    await sleep(Math.min(WAIT_POLL_MS, deadline - Date.now()));
    row = await read();
  }
  const [job] = await presented(workspace, [row]);
  if (!job) {
    throw notFound("There's no such job in this workspace.");
  }
  return job;
};

/**
 * Stops a job (see the module comment): one at rest ends at once; one at work is interrupted and
 * told to stop, and ends at its next rest. A job that ended already stays as it ended.
 */
export const cancelJob = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  jobId: string,
): Promise<Job> => {
  const row = await loadJob(workspace, jobId);
  if (!isRunning(row)) {
    const [job] = await presented(workspace, [row]);
    return job ?? toJob(workspace, row, { done: 0, startedBy: null });
  }
  if (!mayCancel(workspace, row)) {
    throw forbidden("Only whoever started a job, or an owner or admin, can cancel it.");
  }
  const [requested] = await db
    .update(agentSession)
    .set({ cancelRequestedAt: row.cancelRequestedAt ?? new Date() })
    .where(eq(agentSession.id, row.id))
    .returning();
  let cancelled = requested ?? row;
  if (runtime === null || cancelled.anthropicSessionId === null) {
    const [ended] = await db
      .update(agentSession)
      .set({ endedAt: new Date(), status: "ended", stopReason: "cancelled" })
      .where(eq(agentSession.id, row.id))
      .returning();
    cancelled = ended ?? cancelled;
  } else {
    const session = await runtime.platform.getSession(cancelled.anthropicSessionId);
    if (session?.status === "running" || session?.status === "rescheduling") {
      await runtime.platform.sendEvents(session.id, [
        { kind: "interrupt" },
        { kind: "message", text: CANCEL_MESSAGE },
      ]);
    } else {
      cancelled = await finishJob(
        runtime,
        cancelled,
        { status: "ended", stopReason: "cancelled" },
        session?.costCents ?? null,
      );
    }
  }
  const [job] = await presented(workspace, [cancelled]);
  return job ?? toJob(workspace, cancelled, { done: 0, startedBy: null });
};

/** A failure to start, in words for whoever ran the action; a bug of ours stays as it was. */
const startFailure = (cause: unknown) => {
  if (!(cause instanceof AgentPlatformError)) {
    return cause;
  }
  console.error("[agent] a job couldn't start", cause);
  return new ORPCError(
    cause.failure === "unauthorized" ? "PRECONDITION_FAILED" : "SERVICE_UNAVAILABLE",
    {
      cause,
      message:
        cause.failure === "unauthorized"
          ? "AI isn't set up right on this deployment: its Anthropic key was refused."
          : "The job couldn't start: the agent platform didn't answer. Try again in a moment.",
    },
  );
};

/**
 * The workspace's notes for agents. Imported when a job starts: the notes are what plugins
 * contribute, read through plugin contexts, and a plugin context is what starts a job.
 */
const notesFor = async (workspace: WorkspaceContext) => {
  const { workspaceNotes } = await import("../agent-tools/workspace-notes");
  return workspaceNotes(workspace);
};

/** What a job is told before its task: that it is one, for whom and where, and the date. */
const jobContext = async (
  workspace: WorkspaceContext,
  { role, title, userId }: { role: MemberRole; title: string; userId: string },
) => {
  const [person, team, notes] = await Promise.all([
    db.query.user.findFirst({ columns: { name: true }, where: { id: userId } }),
    db.query.organization.findFirst({
      columns: { slug: true },
      where: { id: workspace.organizationId },
    }),
    notesFor(workspace),
  ]);
  return [
    `This session is a job, not a conversation: "${title}". Nobody reads along or answers questions, so work from the task alone. When it is done, end your turn with a last message saying what you did and what you couldn't, with no workflow run left open.`,
    `It runs for ${person?.name ?? "a member"} (${role} of the workspace "${team?.slug ?? workspace.organizationId}"), with what their role allows.`,
    `Today is ${new Date().toISOString().slice(0, 10)} (UTC); filter dates are UTC calendar days.`,
    notes,
  ]
    .filter((part) => part !== null)
    .join("\n\n");
};

/**
 * Starts a job for the person `initiator` acts for, with its scope (see the module comment). A
 * failure retires whatever was made, and the caller gets why.
 */
export const startJob = async (
  runtime: AgentRuntime | null,
  initiator: WorkspaceContext,
  request: JobRequest,
): Promise<Job> => {
  const { platform } = requireRuntime(runtime);
  if (initiator.agentSession !== null && initiator.agentSession.kind !== "thread") {
    throw forbidden("A job can't start another job: do the work in this one.");
  }
  const { role } = initiator;
  if (role === null) {
    throw forbidden("A job starts from an action a member runs, not from an automation.");
  }
  const userId = actingPersonId(initiator);
  const object =
    request.objectId === undefined
      ? null
      : await requireObjectRow(db, initiator.organizationId, request.objectId);
  const title = displayName(request.title, MAX_TITLE_CHARS);
  const total = request.total ?? null;
  const principal: AgentSessionPrincipal = { kind: "person", scope: initiator.scope, userId };
  const [row] = await db
    .insert(agentSession)
    .values({
      budgetCents: jobBudgetCents(request.kind, total),
      kind: request.kind,
      objectId: object?.id ?? null,
      organizationId: initiator.organizationId,
      principal,
      progressTotal: total,
      spec: { task: request.task },
      title,
      userId,
    })
    .returning();
  if (!row) {
    throw new Error("The job wasn't created.");
  }
  try {
    const context = await jobContext(initiator, { role, title, userId });
    const sessionId = await provisionSession(platform, row, userId);
    await platform.sendEvents(sessionId, [
      { kind: "system", text: context },
      { kind: "message", text: request.task },
    ]);
  } catch (error) {
    await retireSession(runtime, row.id);
    throw startFailure(error);
  }
  const [started] = await db
    .update(agentSession)
    .set({ status: "running" })
    .where(eq(agentSession.id, row.id))
    .returning();
  const [job] = await presented(initiator, [started ?? row]);
  return job ?? toJob(initiator, started ?? row, { done: 0, startedBy: null });
};
