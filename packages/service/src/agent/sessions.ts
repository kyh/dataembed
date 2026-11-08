/**
 * Copilot threads: a person's conversations with the agent, each a Claude Managed Agents session
 * (`platform.ts`) and its `agent_session` row, which belongs to the person who started it.
 *
 * Starting one provisions the session as every agent session is: a vault of its own holding a
 * token for our MCP server (`agent-token.ts`), the only way the session reaches dataembed; then the
 * session, named in the vault, with its budget and our endpoint; then the kickoff, who and where as
 * system context before the first message. Work that resumes the session rotates its token first,
 * so an hour's idle never leaves it unable to act. Deleting one tombstones the row (its token is
 * refused at once) and deletes the session and its vault on the platform after the response.
 */
import { setTimeout as sleep } from "node:timers/promises";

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
import { APP_URL } from "../auth/app-url";
import { scheduleBackground } from "../background";
import { conflict, forbidden, notFound } from "../crm/errors";
import { env } from "../env";
import { isPluginEnabled } from "../plugins/installation-store";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId } from "../workspace/workspace-context";
import { mintAgentToken } from "./agent-token";
import { AGENT_UNAVAILABLE_MESSAGE } from "./availability";
import { THREAD_BUDGET_CENTS } from "./budgets";
import type { AgentPlatform, AgentUserEvent } from "./platform";
import { AgentPlatformError, deploymentAgentPlatform } from "./platform";
import { withPageContext } from "./thread-events";

/** A thread's title: its first message on one line, at most this long. */
const MAX_TITLE_CHARS = 80;
const MAX_THREADS_LISTED = 100;
/** How long a retired session that is still working gets to stop before its delete is retried. */
const STOP_POLL_MS = 2000;
const STOP_POLLS = 10;

/** The session metadata key holding its MCP credential's id: what a rotation replaces. */
const CREDENTIAL_ID_KEY = "credential_id";

/** What the agent session services run with: the platform, and where work past the response goes. */
export interface AgentRuntime {
  /** Runs `task` after the response (`scheduleBackground`); a test runs it when it chooses. */
  background: (task: () => Promise<void>, label: string) => void;
  platform: AgentPlatform;
}

/** The deployment's runtime; null while AI is off here (`availability.ts`). */
export const deploymentAgentRuntime = (): AgentRuntime | null => {
  const platform = deploymentAgentPlatform();
  return platform && { background: scheduleBackground, platform };
};

/**
 * Where this deployment's agent sessions reach our MCP server: `AGENT_MCP_ORIGIN` (a dev tunnel,
 * since Anthropic can't reach localhost), else the app's own origin. A session's credential is
 * for exactly this URL.
 */
export const agentMcpServerUrl = () => `${env.AGENT_MCP_ORIGIN ?? APP_URL}/api/mcp`;

type SessionRow = typeof agentSession.$inferSelect;

const toThread = (row: SessionRow): AgentThread => ({
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  title: row.title,
  updatedAt: row.updatedAt.toISOString(),
});

const requireRuntime = (runtime: AgentRuntime | null) => {
  if (runtime === null) {
    throw new ORPCError("PRECONDITION_FAILED", { message: AGENT_UNAVAILABLE_MESSAGE });
  }
  return runtime;
};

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
export const platformSessionOf = (row: Pick<SessionRow, "anthropicSessionId">) => {
  if (row.anthropicSessionId === null) {
    throw conflict("This conversation never started. Start a new one.");
  }
  return row.anthropicSessionId;
};

const tokenFor = (row: Pick<SessionRow, "id" | "organizationId">, userId: string) =>
  mintAgentToken({ agentSessionId: row.id, organizationId: row.organizationId, userId });

/**
 * Gives the session `row` its platform half, recording each part on the row as it is made so a
 * failure can delete what was: a vault with a token for our MCP server, then the session, named in
 * the vault, with its budget and our endpoint. Answers the platform's id for the session.
 */
const provision = async (platform: AgentPlatform, row: SessionRow, userId: string) => {
  const metadata = { agent_session_id: row.id, organization_id: row.organizationId };
  const vault = await platform.createVault({
    displayName: `dataembed ${row.kind} ${row.id}`,
    metadata,
  });
  await db.update(agentSession).set({ vaultId: vault.id }).where(eq(agentSession.id, row.id));
  const mcpServerUrl = agentMcpServerUrl();
  const credentialId = await platform.putCredential(vault.id, {
    mcpServerUrl,
    token: tokenFor(row, userId),
  });
  const session = await platform.createSession({
    budgetCents: row.budgetCents,
    mcpServerUrl,
    metadata: { ...metadata, [CREDENTIAL_ID_KEY]: credentialId },
    title: row.title,
    vaultIds: [vault.id],
  });
  await db
    .update(agentSession)
    .set({ anthropicSessionId: session.id })
    .where(eq(agentSession.id, row.id));
  return session.id;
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

const deleteOnceStopped = async (platform: AgentPlatform, sessionId: string) => {
  let interrupted = false;
  for (let polls = 0; polls <= STOP_POLLS; polls += 1) {
    const session = await platform.getSession(sessionId);
    if (session === null) {
      return;
    }
    if (session.status !== "running" && session.status !== "rescheduling") {
      await platform.deleteSession(sessionId);
      return;
    }
    if (interrupted) {
      await sleep(STOP_POLL_MS);
    } else {
      await platform.sendEvents(sessionId, [{ kind: "interrupt" }]);
      interrupted = true;
    }
  }
  throw new Error(`Agent session ${sessionId} didn't stop, so it wasn't deleted`);
};

/**
 * Deletes a retired session's platform half and then its row; anything already gone counts as
 * deleted, so a failed purge is retried whole. A session still working is interrupted, and
 * deleted once it stops. A session that isn't retired (`deleted_at`) is left alone.
 */
export const purgeAgentSession = async (platform: AgentPlatform, agentSessionId: string) => {
  const row = await db.query.agentSession.findFirst({ where: { id: agentSessionId } });
  if (!row || row.deletedAt === null) {
    return;
  }
  if (row.anthropicSessionId !== null) {
    await deleteOnceStopped(platform, row.anthropicSessionId);
  }
  if (row.vaultId !== null) {
    await platform.deleteVault(row.vaultId);
  }
  await db.delete(agentSession).where(eq(agentSession.id, agentSessionId));
};

/** Tombstones a session (its token is refused from now on) and purges it after the response. */
const retire = async (runtime: AgentRuntime | null, agentSessionId: string) => {
  const [retired] = await db
    .update(agentSession)
    .set({ deletedAt: new Date() })
    .where(and(eq(agentSession.id, agentSessionId), isNull(agentSession.deletedAt)))
    .returning();
  if (retired && runtime) {
    runtime.background(
      () => purgeAgentSession(runtime.platform, agentSessionId),
      `delete agent session ${agentSessionId}`,
    );
  }
  return retired;
};

/**
 * Starts a conversation with its first message: the row, the session (`provision`), then its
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
    const sessionId = await provision(platform, row, userId);
    await platform.sendEvents(sessionId, [
      { kind: "system", text: context },
      { kind: "message", text: withPageContext(input.message, input.context) },
    ]);
  } catch (error) {
    await retire(runtime, row.id);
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
  row: SessionRow,
  userId: string,
  events: readonly AgentUserEvent[],
) => {
  const session = await platform.getSession(platformSessionOf(row));
  if (session === null || session.archivedAt !== null || session.status === "terminated") {
    throw conflict("This conversation has ended. Start a new one.");
  }
  const credentialId = session.metadata[CREDENTIAL_ID_KEY];
  if (row.vaultId === null || credentialId === undefined) {
    console.error(`[agent] session ${row.id} has no credential to rotate`);
  } else {
    await platform.updateCredential(row.vaultId, credentialId, tokenFor(row, userId));
  }
  await platform.sendEvents(session.id, events);
};

const markRunning = async (row: SessionRow) => {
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
    resume(platform, row, actingPersonId(workspace), [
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
  await throwingPlatformFailures(() =>
    resume(platform, row, actingPersonId(workspace), [confirmation]),
  );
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
  const retired = await retire(runtime, row.id);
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
