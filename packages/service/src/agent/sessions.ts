import type { SendThreadMessageInput, StartThreadInput } from "@repo/contract/agent/agent-schema";
import { displayName } from "@repo/contract/workspace/display-name";
import { and, desc, eq, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions } from "@repo/db/drizzle-schema";

import { conflict, notFound, preconditionFailed } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { THREAD_BUDGET_CENTS } from "./budgets";
import { launchSession } from "./launch";
import type { AgentMessage } from "./platform";
import { AgentPlatformError, agentPlatformClientError, isSessionEnded } from "./platform";
import { retireSessions } from "./retire";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { requireCaller, requireRuntime } from "./runtime";
import { sessionPluginOff } from "./session-principal";
import { endUnrecorded, markRotated } from "./session-state";
import { threadEntityId } from "./thread-events";

const MAX_TITLE_CHARS = 80;
const MAX_THREADS_LISTED = 100;

const EVE_SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const outlived = (row: AgentSessionRow) =>
  row.status === "idle" && Date.now() - row.eveSessionStartedAt.getTime() >= EVE_SESSION_MAX_AGE_MS;

const toThread = (row: AgentSessionRow) => ({
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  title: row.title,
  updatedAt: row.updatedAt.toISOString(),
});

export const THREAD_OUT_OF_BUDGET = "This thread has spent its budget. Start a new one.";

const toSent = ({ deliveryId, row }: { deliveryId: string; row: AgentSessionRow }) => ({
  messageId: threadEntityId(row.eveSessionNumber, deliveryId),
  thread: toThread(row),
});

const platformFailure = (cause: unknown) =>
  cause instanceof AgentPlatformError ? agentPlatformClientError(cause) : cause;

const throwingPlatformFailures = async <T>(work: () => Promise<T>) => {
  try {
    return await work();
  } catch (error) {
    throw platformFailure(error);
  }
};

const ownThreads = (workspace: WorkspaceContext) =>
  and(
    eq(agentSessions.workspaceId, workspace.workspaceId),
    eq(agentSessions.userId, workspace.userId),
    eq(agentSessions.kind, "thread"),
    isNull(agentSessions.deletedAt),
  );

export const ownThread = async (workspace: WorkspaceContext, threadId: string) => {
  const [row] = await db
    .select()
    .from(agentSessions)
    .where(and(ownThreads(workspace), eq(agentSessions.id, threadId)));

  if (!row) {
    throw notFound("No such thread.");
  }

  return row;
};

export const startThread = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  input: StartThreadInput,
) => {
  const live = requireRuntime(runtime);

  const started = await launchSession(live, workspace, {
    message: input.message,
    pageContext: input.context,
    principal: { kind: "person", userId: workspace.userId },
    values: {
      budgetCents: THREAD_BUDGET_CENTS,
      kind: "thread",
      title: displayName(input.message, MAX_TITLE_CHARS),
    },
  });

  return toSent(started);
};

const rotate = (runtime: AgentRuntime, superseded: AgentSessionRow, message: AgentMessage) =>
  db.transaction(async (tx) => {
    const { platform } = runtime;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${superseded.id}))`);
    const row = await tx.query.agentSessions.findFirst({ where: { id: superseded.id } });

    if (!row || row.deletedAt !== null) {
      throw notFound("No such thread.");
    }

    if (row.eveSessionNumber !== superseded.eveSessionNumber && row.eveSessionId !== null) {
      const deliveryId = await platform.send(requireCaller(row), row.eveSessionId, message);

      return { deliveryId, row };
    }

    const next = { ...row, eveSessionNumber: row.eveSessionNumber + 1 };
    const { deliveryId, sessionId } = await platform.createSession(requireCaller(next), message);
    const rotated = await markRotated(row, sessionId);

    if (rotated === null) {
      await endUnrecorded(runtime, next, sessionId);
      throw notFound("No such thread.");
    }

    const { eveSessionId } = row;

    if (eveSessionId !== null) {
      runtime.background(async () => {
        await platform.end(requireCaller(row), eveSessionId);
      }, `end the superseded eve session of thread ${row.id}`);
    }

    return { deliveryId, row: rotated };
  });

const deliver = async (runtime: AgentRuntime, row: AgentSessionRow, message: AgentMessage) => {
  if (row.eveSessionId !== null && !outlived(row)) {
    try {
      const deliveryId = await runtime.platform.send(requireCaller(row), row.eveSessionId, message);

      return { deliveryId, row };
    } catch (error) {
      if (!isSessionEnded(error)) {
        throw error;
      }
    }
  }

  return rotate(runtime, row, message);
};

export const sendThreadMessage = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  input: SendThreadMessageInput,
) => {
  const live = requireRuntime(runtime);
  const row = await ownThread(workspace, input.thread);
  const pluginOff = await sessionPluginOff(row.workspaceId, row.kind);

  if (pluginOff !== null) {
    throw preconditionFailed(pluginOff);
  }

  if (row.costCents >= row.budgetCents) {
    throw conflict(THREAD_OUT_OF_BUDGET);
  }

  const delivered = await throwingPlatformFailures(() =>
    deliver(live, row, { pageContext: input.context, text: input.message }),
  );

  return toSent(delivered);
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
    .from(agentSessions)
    .where(ownThreads(workspace))
    .orderBy(desc(agentSessions.updatedAt))
    .limit(MAX_THREADS_LISTED);

  return rows.map(toThread);
};
