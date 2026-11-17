// A thread runs on one eve session at a time. When that one has ended (idle too long, or stranded
// by an eve upgrade) or is a week old, its next message starts the next, its messages carried over
// (`eve-agent.ts`).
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
import type { AgentMessage } from "./platform";
import { AgentPlatformError, agentPlatformClientError, isSessionEnded } from "./platform";
import { retireSessions } from "./retire";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { requireCaller, requireRuntime } from "./runtime";
import { sessionPluginOff } from "./session-principal";
import { markRotated } from "./session-state";
import { threadEntityId } from "./thread-events";

const MAX_TITLE_CHARS = 80;
const MAX_THREADS_LISTED = 100;

// eve records an eve session's events on the Vercel deployment that started it for as long as the
// session lives, and Vercel deletes a production deployment 30 days on, once 20 newer exist: a
// week's age plus eve's week of idle (`apps/web/agent/agent.ts`) keeps every session well inside.
const EVE_SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Only between turns, so a running turn is never cut off: a message to it steers it. */
const outlived = (row: AgentSessionRow) =>
  row.status === "idle" && Date.now() - row.eveSessionStartedAt.getTime() >= EVE_SESSION_MAX_AGE_MS;

const toThread = (row: AgentSessionRow): AgentThread => ({
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  title: row.title,
  updatedAt: row.updatedAt.toISOString(),
});

export const THREAD_OUT_OF_BUDGET = "This thread has spent its budget. Start a new one.";

/** A message as the thread took it: `messageId` is the id its events give it. */
export interface SentThreadMessage {
  messageId: string;
  thread: AgentThread;
}

/** `row` is the thread as it runs the eve session the message's delivery went to. */
const toSent = ({ deliveryId, row }: { deliveryId: string; row: AgentSessionRow }) => ({
  messageId: threadEntityId(row.eveSessionNumber, deliveryId),
  thread: toThread(row),
});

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
  input: StartThreadInput,
): Promise<SentThreadMessage> => {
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

/**
 * One message at a time starts a thread's next eve session: eve answers a repeated create with the
 * session it made, without that message. The lock is the transaction's own, so the new session's
 * hooks, writing the row, never wait on it. The superseded one is ended after the response, which
 * also ends its stream, so the relay moves on to the next (`relay.ts`).
 */
const rotate = (runtime: AgentRuntime, superseded: AgentSessionRow, message: AgentMessage) =>
  db.transaction(async (tx) => {
    const { platform } = runtime;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${superseded.id}))`);
    const row = await tx.query.agentSession.findFirst({ where: { id: superseded.id } });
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
): Promise<SentThreadMessage> => {
  const live = requireRuntime(runtime);
  const row = await ownThread(workspace, input.thread);
  const pluginOff = await sessionPluginOff(row.organizationId, row.kind);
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
    .from(agentSession)
    .where(ownThreads(workspace))
    .orderBy(desc(agentSession.updatedAt))
    .limit(MAX_THREADS_LISTED);
  return rows.map(toThread);
};
