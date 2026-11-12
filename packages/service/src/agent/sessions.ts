// A thread runs on one eve session at a time. When that one has ended (idle too long, or stranded
// by an eve upgrade), its next message starts the next, its messages carried over (`eve-agent.ts`).
import type {
  AgentThread,
  SendThreadMessageInput,
  StartThreadInput,
} from "@repo/contract/agent/agent-schema";
import { displayName } from "@repo/contract/workspace/display-name";
import { and, desc, eq, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { conflict, notFound, preconditionFailed } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { THREAD_BUDGET_CENTS } from "./budgets";
import { launchSession } from "./launch";
import type { AgentMessage, AgentPlatform } from "./platform";
import { AgentPlatformError, agentPlatformClientError, isSessionEnded } from "./platform";
import { retireSessions } from "./retire";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { requireCaller, requireRuntime } from "./runtime";
import { sessionPluginOff } from "./session-principal";
import { markRotated } from "./session-state";
import { archiveEveSession } from "./thread-archive";

const MAX_TITLE_CHARS = 80;
const MAX_THREADS_LISTED = 100;

const toThread = (row: AgentSessionRow): AgentThread => ({
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  title: row.title,
  updatedAt: row.updatedAt.toISOString(),
});

export const THREAD_OUT_OF_BUDGET = "This thread has spent its budget. Start a new one.";

const platformFailure = (cause: unknown) =>
  cause instanceof AgentPlatformError ? agentPlatformClientError(cause) : cause;

const throwingPlatformFailures = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    throw platformFailure(error);
  }
};

const ownThreads = (workspace: WorkspaceContext) =>
  and(
    eq(agentSession.organizationId, workspace.organizationId),
    eq(agentSession.userId, workspace.userId),
    eq(agentSession.kind, "thread"),
    isNull(agentSession.deletedAt),
  );

export const ownThread = async (workspace: WorkspaceContext, threadId: string) => {
  const [row] = await db
    .select()
    .from(agentSession)
    .where(and(ownThreads(workspace), eq(agentSession.id, threadId)));
  if (!row) {
    throw notFound("No such thread.");
  }
  return row;
};

export const startThread = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  slug: string,
  input: StartThreadInput,
): Promise<AgentThread> => {
  const live = requireRuntime(runtime);
  const row = await launchSession(live, workspace, {
    context: [
      `This session is a copilot conversation in dataembed's side panel, with ${workspace.actor.name} (${workspace.role} of the workspace "${slug}"). You act for them, with what their role allows.`,
    ],
    message: input.message,
    pageContext: input.context,
    principal: { kind: "person", userId: workspace.userId },
    values: {
      budgetCents: THREAD_BUDGET_CENTS,
      kind: "thread",
      title: displayName(input.message, MAX_TITLE_CHARS),
    },
  });
  return toThread(row);
};

/** What the ended session recorded that its hooks didn't: a stranded one is still readable. */
const archiveLeft = async (platform: AgentPlatform, row: AgentSessionRow, eveSessionId: string) => {
  try {
    await archiveEveSession(platform, requireCaller(row), eveSessionId);
  } catch (error) {
    if (!isSessionEnded(error)) {
      console.error(
        `[agent] couldn't archive thread ${row.id}'s eve session ${eveSessionId}`,
        error,
      );
    }
  }
};

/**
 * One message at a time starts a thread's next eve session: eve answers a repeated create with the
 * session it made, without that message, and creates that race may even get different ids. The
 * lock is the transaction's own, so the new session's hooks, writing the row, never wait on it.
 */
const rotate = (platform: AgentPlatform, ended: AgentSessionRow, message: AgentMessage) =>
  db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${ended.id}))`);
    const row = await tx.query.agentSession.findFirst({ where: { id: ended.id } });
    if (!row || row.deletedAt !== null) {
      throw notFound("No such thread.");
    }
    if (row.eveSessionNumber !== ended.eveSessionNumber && row.eveSessionId !== null) {
      await platform.send(requireCaller(row), row.eveSessionId, message);
      return row;
    }
    if (row.eveSessionId !== null) {
      await archiveLeft(platform, row, row.eveSessionId);
    }
    const next = { ...row, eveSessionNumber: row.eveSessionNumber + 1 };
    const rotated = await markRotated(
      row,
      await platform.createSession(requireCaller(next), message),
    );
    if (rotated === null) {
      throw notFound("No such thread.");
    }
    return rotated;
  });

const deliver = async (platform: AgentPlatform, row: AgentSessionRow, message: AgentMessage) => {
  if (row.eveSessionId !== null) {
    try {
      await platform.send(requireCaller(row), row.eveSessionId, message);
      return row;
    } catch (error) {
      if (!isSessionEnded(error)) {
        throw error;
      }
    }
  }
  return rotate(platform, row, message);
};

export const sendThreadMessage = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  input: SendThreadMessageInput,
) => {
  const { platform } = requireRuntime(runtime);
  const row = await ownThread(workspace, input.thread);
  const pluginOff = await sessionPluginOff(row.organizationId, row.kind);
  if (pluginOff !== null) {
    throw preconditionFailed(pluginOff);
  }
  if (row.costCents >= row.budgetCents) {
    throw conflict(THREAD_OUT_OF_BUDGET);
  }
  const delivered = await throwingPlatformFailures(() =>
    deliver(platform, row, { pageContext: input.context, text: input.message }),
  );
  return toThread(delivered);
};

/** An ended session has no turn to stop. */
export const interruptThread = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  threadId: string,
) => {
  const { platform } = requireRuntime(runtime);
  const row = await ownThread(workspace, threadId);
  const { eveSessionId } = row;
  if (eveSessionId !== null) {
    await throwingPlatformFailures(async () => {
      try {
        await platform.cancel(requireCaller(row), eveSessionId);
      } catch (error) {
        if (!isSessionEnded(error)) {
          throw error;
        }
      }
    });
  }
  return toThread(row);
};

export const deleteThread = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  threadId: string,
) => {
  const row = await ownThread(workspace, threadId);
  const [retired] = await retireSessions(runtime, { agentSessionId: row.id });
  if (!retired) {
    throw notFound("No such thread.");
  }
  return toThread(row);
};

export const getThread = async (workspace: WorkspaceContext, threadId: string) =>
  toThread(await ownThread(workspace, threadId));

export const listThreads = async (workspace: WorkspaceContext) => {
  const rows = await db
    .select()
    .from(agentSession)
    .where(ownThreads(workspace))
    .orderBy(desc(agentSession.updatedAt))
    .limit(MAX_THREADS_LISTED);
  return rows.map(toThread);
};
