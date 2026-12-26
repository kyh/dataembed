import type { SendThreadMessageInput, StartThreadInput } from "@repo/contract/thread/thread-schema";
import { displayName } from "@repo/contract/workspace/display-name";
import { and, desc, eq, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions } from "@repo/db/drizzle-schema";

import { THREAD_BUDGET_CENTS } from "../agent/budgets.ts";
import { launchSession } from "../agent/launch.ts";
import type { AgentMessage } from "../agent/platform.ts";
import {
  agentPlatformClientError,
  AgentPlatformError,
  isEveSessionEnded,
} from "../agent/platform.ts";
import { retireAgentSessions } from "../agent/retire.ts";
import type { AgentRuntime, AgentSessionRow } from "../agent/runtime.ts";
import { callerOf, requireRuntime } from "../agent/runtime.ts";
import { sessionPluginOff } from "../agent/session-principal.ts";
import { endUnrecorded, isSpent, markRotated } from "../agent/session-state.ts";
import { conflict, notFound, preconditionFailed } from "../errors.ts";
import { requireWorkspaceProfile } from "../plugin/workspace-plugins.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { threadEntityId } from "./thread-events.ts";

const MAX_TITLE_CHARS = 80;
const MAX_THREADS_LISTED = 100;

const EVE_SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const outlived = (row: AgentSessionRow) =>
  row.status === "idle" && Date.now() - row.eveSessionStartedAt.getTime() >= EVE_SESSION_MAX_AGE_MS;

const toThread = (row: AgentSessionRow) => ({
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  profile: row.profile,
  spent: isSpent(row),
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

/** Whose threads: a member's, or a visitor's to the public demo, by the id we gave their browser. */
export type ThreadOwner = Pick<WorkspaceContext, "userId" | "workspaceId">;

const ownThreads = (owner: ThreadOwner) =>
  and(
    eq(agentSessions.workspaceId, owner.workspaceId),
    eq(agentSessions.userId, owner.userId),
    eq(agentSessions.kind, "thread"),
    isNull(agentSessions.deletedAt),
  );

export const ownThread = async (owner: ThreadOwner, threadId: string) => {
  const [row] = await db
    .select()
    .from(agentSessions)
    .where(and(ownThreads(owner), eq(agentSessions.id, threadId)));

  if (!row) {
    throw notFound("No such thread.");
  }

  return row;
};

export const startThread = async (
  runtime: AgentRuntime | null,
  owner: ThreadOwner,
  input: StartThreadInput,
  budgetCents = THREAD_BUDGET_CENTS,
) => {
  const live = requireRuntime(runtime);

  if (input.profile !== undefined) {
    await requireWorkspaceProfile(owner, input.profile);
  }

  const started = await launchSession(live, owner, {
    message: input.message,
    pageContext: input.context,
    values: {
      budgetCents,
      kind: "thread",
      profile: input.profile ?? null,
      title: displayName(input.message, MAX_TITLE_CHARS),
    },
  });

  return toSent(started);
};

const rotate = async (runtime: AgentRuntime, superseded: AgentSessionRow, message: AgentMessage) =>
  await db.transaction(async (tx) => {
    const { platform } = runtime;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${superseded.id}))`);
    const row = await tx.query.agentSessions.findFirst({ where: { id: superseded.id } });

    if (!row || row.deletedAt !== null) {
      throw notFound("No such thread.");
    }

    if (row.eveSessionNumber !== superseded.eveSessionNumber && row.eveSessionId !== null) {
      const deliveryId = await platform.send(callerOf(row), row.eveSessionId, message);

      return { deliveryId, row };
    }

    const next = { ...row, eveSessionNumber: row.eveSessionNumber + 1 };
    const created = await platform.createEveSession(callerOf(next), message);
    const rotated = await markRotated(tx, row, created.eveSessionId);

    if (rotated === null) {
      await endUnrecorded(runtime, next, created.eveSessionId);
      throw notFound("No such thread.");
    }

    const { eveSessionId } = row;

    if (eveSessionId !== null) {
      runtime.background(async () => {
        await platform.end(callerOf(row), eveSessionId);
      }, `end the superseded eve session of thread ${row.id}`);
    }

    return { deliveryId: created.deliveryId, row: rotated };
  });

const deliver = async (runtime: AgentRuntime, row: AgentSessionRow, message: AgentMessage) => {
  if (row.eveSessionId !== null && !outlived(row)) {
    try {
      const deliveryId = await runtime.platform.send(callerOf(row), row.eveSessionId, message);

      return { deliveryId, row };
    } catch (error) {
      if (!isEveSessionEnded(error)) {
        throw error;
      }
    }
  }

  return await rotate(runtime, row, message);
};

export const sendThreadMessage = async (
  runtime: AgentRuntime | null,
  owner: ThreadOwner,
  input: SendThreadMessageInput,
) => {
  const live = requireRuntime(runtime);
  const row = await ownThread(owner, input.threadId);
  const pluginOff = await sessionPluginOff(row.workspaceId, row.kind);

  if (pluginOff !== null) {
    throw preconditionFailed(pluginOff);
  }

  if (isSpent(row)) {
    throw conflict(THREAD_OUT_OF_BUDGET);
  }

  const delivered = await throwingPlatformFailures(
    async () => await deliver(live, row, { pageContext: input.context, text: input.message }),
  );

  return toSent(delivered);
};

/** An ended session has no turn to stop. */
export const interruptThread = async (
  runtime: AgentRuntime | null,
  owner: ThreadOwner,
  threadId: string,
) => {
  const { platform } = requireRuntime(runtime);
  const row = await ownThread(owner, threadId);
  const { eveSessionId } = row;

  if (eveSessionId !== null) {
    await throwingPlatformFailures(async () => {
      try {
        await platform.cancel(callerOf(row), eveSessionId);
      } catch (error) {
        if (!isEveSessionEnded(error)) {
          throw error;
        }
      }
    });
  }

  return toThread(row);
};

export const deleteThread = async (
  runtime: AgentRuntime | null,
  owner: ThreadOwner,
  threadId: string,
) => {
  const row = await ownThread(owner, threadId);
  const [retired] = await retireAgentSessions(runtime, { agentSessionId: row.id });

  if (!retired) {
    throw notFound("No such thread.");
  }

  return toThread(row);
};

export const getThread = async (owner: ThreadOwner, threadId: string) =>
  toThread(await ownThread(owner, threadId));

export const listThreads = async (owner: ThreadOwner) => {
  const rows = await db
    .select()
    .from(agentSessions)
    .where(ownThreads(owner))
    .orderBy(desc(agentSessions.updatedAt))
    .limit(MAX_THREADS_LISTED);

  return rows.map(toThread);
};
