// Work that resumes a session rotates its token first, so an hour idle never leaves it unable to act.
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
import { conflict, notFound, preconditionFailed } from "../crm/errors";
import { loadPluginAvailability } from "../plugins/availability";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId } from "../workspace/workspace-context";
import { THREAD_BUDGET_CENTS } from "./budgets";
import type { AgentPlatform, AgentUserEvent } from "./platform";
import { AgentPlatformError } from "./platform";
import { retireSession } from "./retire";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { provisionSession, requireRuntime, rotateSessionToken } from "./runtime";
import { withPageContext } from "./thread-events";

const MAX_TITLE_CHARS = 80;
const MAX_THREADS_LISTED = 100;

const toThread = (row: AgentSessionRow): AgentThread => ({
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  title: row.title,
  updatedAt: row.updatedAt.toISOString(),
});

/** A refusal of the session's state (paused, ended) is the person's to act on; others are logged. */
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

/** A failure retires whatever was made, so no half-started thread is listed. */
export const startThread = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  slug: string,
  input: StartThreadInput,
): Promise<AgentThread> => {
  const { platform } = requireRuntime(runtime);
  const userId = actingPersonId(workspace);
  const { organizationId } = workspace;
  const availability = await loadPluginAvailability(organizationId);
  const copilotOff = availability.refusal("copilot");
  if (copilotOff !== null) {
    throw preconditionFailed(copilotOff);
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
