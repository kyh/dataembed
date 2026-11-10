// Work that resumes a session rotates its token first, so an hour idle never leaves it unable to act.
import type {
  AgentThread,
  ConfirmThreadToolInput,
  SendThreadMessageInput,
  StartThreadInput,
} from "@repo/contract/agent/agent-schema";
import { displayName } from "@repo/contract/workspace/display-name";
import { and, desc, eq, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { conflict, notFound } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId } from "../workspace/workspace-context";
import { THREAD_BUDGET_CENTS } from "./budgets";
import { launchSession } from "./launch";
import type { AgentPlatform, AgentUserEvent } from "./platform";
import { AgentPlatformError, agentPlatformClientError } from "./platform";
import { retireSession } from "./retire";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { requireRuntime, rotateSessionToken } from "./runtime";
import { markResumed } from "./session-state";
import { withPageContext } from "./thread-events";

const MAX_TITLE_CHARS = 80;
const MAX_THREADS_LISTED = 100;

const toThread = (row: AgentSessionRow): AgentThread => ({
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  title: row.title,
  updatedAt: row.updatedAt.toISOString(),
});

export const THREAD_ENDED = "This conversation has ended. Start a new one.";

/** A refusal of the session's state (paused, ended) is the person's to act on, worded for them. */
const platformFailure = (cause: unknown) => {
  if (!(cause instanceof AgentPlatformError)) {
    return cause;
  }
  switch (cause.failure) {
    case "rejected": {
      return conflict(
        "The copilot can't take that now: it waits for you to allow or deny a step, or this conversation has spent its budget.",
      );
    }
    case "conflict":
    case "notFound": {
      return conflict(THREAD_ENDED);
    }
    case "unauthorized":
    case "unavailable": {
      return agentPlatformClientError(cause);
    }
    default: {
      throw cause.failure satisfies never;
    }
  }
};

const throwingPlatformFailures = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    throw platformFailure(error);
  }
};

export const ownThread = async (workspace: WorkspaceContext, threadId: string) => {
  const [row] = await db
    .select()
    .from(agentSession)
    .where(
      and(
        eq(agentSession.id, threadId),
        eq(agentSession.organizationId, workspace.organizationId),
        eq(agentSession.userId, actingPersonId(workspace)),
        eq(agentSession.kind, "thread"),
        isNull(agentSession.deletedAt),
      ),
    );
  if (!row) {
    throw notFound("No such conversation.");
  }
  return row;
};

export const platformSessionOf = (row: Pick<AgentSessionRow, "anthropicSessionId">) => {
  if (row.anthropicSessionId === null) {
    throw conflict("This conversation never started. Start a new one.");
  }
  return row.anthropicSessionId;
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
      `This session is a copilot conversation in dataembed's side panel, with ${workspace.actor.name} (${workspace.role ?? "member"} of the workspace "${slug}"). You act for them, with what their role allows.`,
    ],
    message: withPageContext(input.message, input.context),
    principal: { kind: "person", userId: actingPersonId(workspace) },
    values: {
      budgetCents: THREAD_BUDGET_CENTS,
      kind: "thread",
      title: displayName(input.message, MAX_TITLE_CHARS),
    },
  });
  return toThread(row);
};

const resume = async (
  platform: AgentPlatform,
  row: AgentSessionRow,
  events: readonly AgentUserEvent[],
) => {
  const sessionId = platformSessionOf(row);
  // Rotating an ended session's token is harmless, so it doesn't wait for the read.
  const [session] = await Promise.all([
    platform.getSession(sessionId),
    rotateSessionToken(platform, row),
  ]);
  if (session === null || session.archivedAt !== null || session.status === "terminated") {
    throw conflict(THREAD_ENDED);
  }
  await platform.sendEvents(sessionId, events);
};

export const sendThreadMessage = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  input: SendThreadMessageInput,
) => {
  const { platform } = requireRuntime(runtime);
  const row = await ownThread(workspace, input.thread);
  await throwingPlatformFailures(() =>
    resume(platform, row, [
      { kind: "message", text: withPageContext(input.message, input.context) },
    ]),
  );
  return toThread(await markResumed(row));
};

export const confirmThreadTool = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  input: ConfirmThreadToolInput,
) => {
  const { platform } = requireRuntime(runtime);
  const row = await ownThread(workspace, input.thread);
  const confirmation: AgentUserEvent =
    input.result === "allow"
      ? { kind: "toolConfirmation", result: "allow", toolUseId: input.toolUse }
      : {
          denyMessage: input.denyMessage,
          kind: "toolConfirmation",
          result: "deny",
          toolUseId: input.toolUse,
        };
  await throwingPlatformFailures(() => resume(platform, row, [confirmation]));
  return toThread(await markResumed(row));
};

export const interruptThread = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  threadId: string,
) => {
  const { platform } = requireRuntime(runtime);
  const row = await ownThread(workspace, threadId);
  await throwingPlatformFailures(() =>
    platform.sendEvents(platformSessionOf(row), [{ kind: "interrupt" }]),
  );
  return toThread(row);
};

export const deleteThread = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  threadId: string,
) => {
  const row = await ownThread(workspace, threadId);
  const retired = await retireSession(runtime, row.id);
  if (!retired) {
    throw notFound("No such conversation.");
  }
  return toThread(retired);
};

export const getThread = async (workspace: WorkspaceContext, threadId: string) =>
  toThread(await ownThread(workspace, threadId));

export const listThreads = async (workspace: WorkspaceContext) => {
  const rows = await db
    .select()
    .from(agentSession)
    .where(
      and(
        eq(agentSession.organizationId, workspace.organizationId),
        eq(agentSession.userId, actingPersonId(workspace)),
        eq(agentSession.kind, "thread"),
        isNull(agentSession.deletedAt),
      ),
    )
    .orderBy(desc(agentSession.updatedAt))
    .limit(MAX_THREADS_LISTED);
  return rows.map(toThread);
};
