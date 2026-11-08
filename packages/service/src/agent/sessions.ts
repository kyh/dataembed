/**
 * Copilot threads: a person's conversations with the agent, each a Claude Managed Agents session
 * (`platform.ts`) and its `agent_session` row, which belongs to the person who started it.
 *
 * Starting one provisions the session as every agent session is (`runtime.ts`), then sends the
 * kickoff: who and where as system context before the first message. Work that resumes the
 * session rotates its token first, so an hour's idle never leaves it unable to act. Deleting one
 * retires it (`retire.ts`): the row is tombstoned (its token is refused at once), and the session
 * and its vault are deleted on the platform after the response.
 */
import type {
  AgentSessionPrincipal,
  AgentThread,
  ConfirmThreadToolInput,
  SendThreadMessageInput,
  StartThreadInput,
} from "@repo/contract/agent/agent-schema";
import { displayName } from "@repo/contract/workspace/display-name";
import { and, desc, eq, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { workspaceNotes } from "../agent-tools/workspace-notes";
import { conflict, forbidden, notFound } from "../crm/errors";
import { isPluginEnabled } from "../plugins/installation-store";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId } from "../workspace/workspace-context";
import { THREAD_BUDGET_CENTS } from "./budgets";
import type { AgentPlatform, AgentUserEvent } from "./platform";
import { AgentPlatformError } from "./platform";
import { retireSession } from "./retire";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { provisionSession, requireRuntime, rotateSessionToken } from "./runtime";
import { withPageContext } from "./thread-events";

/** A thread's title: its first message on one line, at most this long. */
const MAX_TITLE_CHARS = 80;
const MAX_THREADS_LISTED = 100;

const toThread = (row: AgentSessionRow): AgentThread => ({
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  title: row.title,
  updatedAt: row.updatedAt.toISOString(),
});

/**
 * A failure of the platform's, in words for the person; a bug of ours stays as it was. A refusal
 * of the session's state (paused, ended) is the person's to act on; the others are logged.
 */
const platformFailure = (cause: unknown) => {
  if (!(cause instanceof AgentPlatformError)) {
    return cause;
  }
  switch (cause.failure) {
    case "unauthorized": {
      console.error("[agent] the platform refused the deployment's key", cause);
      return new ORPCError("PRECONDITION_FAILED", {
        cause,
        message:
          "The copilot isn't set up right on this deployment: its Anthropic key was refused.",
      });
    }
    case "unavailable": {
      console.error("[agent] the platform didn't answer", cause);
      return new ORPCError("SERVICE_UNAVAILABLE", {
        cause,
        message: "The copilot's platform didn't answer. Try again in a moment.",
      });
    }
    case "rejected": {
      return conflict(
        "The copilot can't take that now: it waits for you to allow or deny a step, or this conversation has spent its budget.",
      );
    }
    case "conflict":
    case "notFound": {
      return conflict("This conversation has ended. Start a new one.");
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

/** A live thread of the person's; NOT_FOUND for anyone else's, a deleted one, or none. */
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

/** The platform's session of a thread that started; CONFLICT for one whose start failed. */
export const platformSessionOf = (row: Pick<AgentSessionRow, "anthropicSessionId">) => {
  if (row.anthropicSessionId === null) {
    throw conflict("This conversation never started. Start a new one.");
  }
  return row.anthropicSessionId;
};

/** Who the copilot works for and where, and what day it is: its system context for a thread. */
const threadContext = async (workspace: WorkspaceContext, slug: string) => {
  const notes = await workspaceNotes(workspace);
  return [
    `This session is a copilot conversation in dataembed's side panel, with ${workspace.actor.name} (${workspace.role ?? "member"} of the workspace "${slug}"). You act for them, with what their role allows.`,
    `Today is ${new Date().toISOString().slice(0, 10)} (UTC); filter dates are UTC calendar days.`,
    notes,
  ]
    .filter((part) => part !== null)
    .join("\n\n");
};

/**
 * Starts a conversation with its first message: the row, the session (`provisionSession`), then its
 * system context and the message. A failure retires whatever was made, so no half-started thread
 * is listed.
 */
export const startThread = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  slug: string,
  input: StartThreadInput,
): Promise<AgentThread> => {
  const { platform } = requireRuntime(runtime);
  const userId = actingPersonId(workspace);
  const { organizationId } = workspace;
  if (!(await isPluginEnabled(organizationId, "copilot"))) {
    throw forbidden("The Copilot plugin is turned off in this workspace.");
  }
  const context = await threadContext(workspace, slug);
  const principal: AgentSessionPrincipal = { kind: "person", userId };
  const [row] = await db
    .insert(agentSession)
    .values({
      budgetCents: THREAD_BUDGET_CENTS,
      kind: "thread",
      organizationId,
      principal,
      title: displayName(input.message, MAX_TITLE_CHARS),
      userId,
    })
    .returning();
  if (!row) {
    throw new Error("The thread wasn't created.");
  }
  try {
    const sessionId = await provisionSession(platform, row, userId);
    await platform.sendEvents(sessionId, [
      { kind: "system", text: context },
      { kind: "message", text: withPageContext(input.message, input.context) },
    ]);
  } catch (error) {
    await retireSession(runtime, row.id);
    throw platformFailure(error);
  }
  const [started] = await db
    .update(agentSession)
    .set({ status: "running" })
    .where(eq(agentSession.id, row.id))
    .returning();
  return toThread(started ?? row);
};

/**
 * Sends `events` that set the session working again, its token rotated first: the vault's
 * credential is the session's only way in, and an old one may have expired while it sat idle.
 */
const resume = async (
  platform: AgentPlatform,
  row: AgentSessionRow,
  events: readonly AgentUserEvent[],
) => {
  const session = await platform.getSession(platformSessionOf(row));
  if (session === null || session.archivedAt !== null || session.status === "terminated") {
    throw conflict("This conversation has ended. Start a new one.");
  }
  await rotateSessionToken(platform, row, session);
  await platform.sendEvents(session.id, events);
};

const markRunning = async (row: AgentSessionRow) => {
  const [updated] = await db
    .update(agentSession)
    .set({ status: "running" })
    .where(eq(agentSession.id, row.id))
    .returning();
  return toThread(updated ?? row);
};

/** Sends the person's message, with their page; while the agent works, it steers it. */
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
  return markRunning(row);
};

/** The person's answer to a step the agent paused on for it. */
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
  return markRunning(row);
};

/** Stops what the agent is doing; it waits for the next message. */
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

/**
 * Deletes a thread: it is gone from the person's list at once, and its session is purged on the
 * platform after the response (`purgeAgentSession`). With AI off, the tombstone waits for it.
 */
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

/** The person's live threads in the workspace, the most recently messaged first. */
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
