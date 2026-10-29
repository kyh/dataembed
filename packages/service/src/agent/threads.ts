/**
 * Copilot threads: a person's conversations with the built-in agent. Each thread is backed by one
 * eve session, created server-side when the thread starts (so the session is bound to the thread
 * before the browser ever sees it); the browser then streams and continues it with short-lived
 * tokens pinned to that session (`agent-token.ts`). Threads belong to the person who started them.
 */
import type { AgentThread, AgentToken, StartThreadInput } from "@repo/contract/ai/ai-schema";
import { displayName } from "@repo/contract/workspace/display-name";
import { and, desc, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentThread } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import type { CopilotCaller } from "../agent-tools/copilot-auth";
import { copilotSubject } from "../agent-tools/copilot-auth";
import { getAiSettings } from "../ai/ai-settings";
import { APP_URL, withProtectionBypass } from "../auth/app-url";
import { forbidden, notFound } from "../crm/errors";
import { env } from "../env";
import { scheduleBackground } from "../runs/background";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { mintAgentToken } from "./agent-token";

/** A thread's title: its first message on one line, at most this long. */
const MAX_TITLE_CHARS = 80;
const MAX_THREADS_LISTED = 100;
/** The server's own tokens (to create and to reset a session) only have to outlive their call. */
const SERVER_TOKEN_TTL_SECONDS = 120;
const EVE_TIMEOUT_MS = 15_000;
const RESET_TIMEOUT_MS = 5000;

const createSessionResponse = z.object({ sessionId: z.string().min(1) });

type ThreadRow = typeof agentThread.$inferSelect;

/**
 * Where the server reaches eve's HTTP channel: `EVE_ORIGIN` for split deployments, else the app's
 * own origin (the Next app mounts eve at `/eve/v1/*`).
 */
export const EVE_URL = env.EVE_ORIGIN ?? APP_URL;

const toThread = (row: ThreadRow): AgentThread => ({
  createdAt: row.createdAt.toISOString(),
  eveSessionId: row.eveSessionId,
  id: row.id,
  title: row.title,
  updatedAt: row.updatedAt.toISOString(),
});

/** The person whose threads these are (the procedures are for people signed in only). */
const personOf = (workspace: WorkspaceContext) => {
  const { userId } = workspace;
  if (!userId) {
    throw forbidden("Only people have copilot threads.");
  }
  return { organizationId: workspace.organizationId, userId };
};

type Person = ReturnType<typeof personOf>;

const ownedBy = (person: Person, threadId: string) =>
  and(
    eq(agentThread.id, threadId),
    eq(agentThread.organizationId, person.organizationId),
    eq(agentThread.userId, person.userId),
  );

const requireOwnedThread = async (workspace: WorkspaceContext, threadId: string) => {
  const person = personOf(workspace);
  const [row] = await db.select().from(agentThread).where(ownedBy(person, threadId));
  if (!row) {
    throw notFound("No such thread.");
  }
  return { person, row };
};

/** A token for the browser, pinned to the thread's session. */
const tokenFor = (person: Person, row: ThreadRow) => {
  if (!row.eveSessionId) {
    throw new ORPCError("PRECONDITION_FAILED", {
      message: "This thread has no copilot session. Start a new thread.",
    });
  }
  const minted = mintAgentToken({ ...person, eveSessionId: row.eveSessionId, threadId: row.id });
  const token: AgentToken = {
    expiresAt: minted.expiresAt.toISOString(),
    thread: toThread(row),
    token: minted.token,
  };
  return token;
};

/** The headers of the server's own calls to eve: its token (`withProtectionBypass`). */
const eveHeaders = (token: string) =>
  withProtectionBypass({ authorization: `Bearer ${token}`, "content-type": "application/json" });

/**
 * Creates the eve session with the first message. `operationId` is the thread id, so a retried
 * create returns the same session instead of starting a second conversation.
 */
const createEveSession = async (
  eveUrl: string,
  person: Person,
  threadId: string,
  input: StartThreadInput,
) => {
  const { token } = mintAgentToken(
    { ...person, eveSessionId: null, threadId },
    { ttlSeconds: SERVER_TOKEN_TTL_SECONDS },
  );
  const response = await fetch(`${eveUrl}/eve/v1/session`, {
    body: JSON.stringify({
      clientContext: input.clientContext,
      message: input.message,
      operationId: threadId,
    }),
    headers: eveHeaders(token),
    method: "POST",
    signal: AbortSignal.timeout(EVE_TIMEOUT_MS),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`eve answered ${response.status}: ${detail.slice(0, 300)}`);
  }
  return createSessionResponse.parse(await response.json()).sessionId;
};

/**
 * Starts a conversation: the thread, its eve session with the first message (at `eveUrl`), and a
 * token to stream it. Fails with a clear error — leaving no half-created thread — when AI isn't
 * configured or eve can't be reached.
 */
export const startThread = async (
  workspace: WorkspaceContext,
  input: StartThreadInput,
  eveUrl: string,
): Promise<AgentToken> => {
  const person = personOf(workspace);
  const ai = await getAiSettings(person.organizationId);
  if (!ai.ready) {
    throw new ORPCError("PRECONDITION_FAILED", {
      message: ai.statusMessage ?? "AI is not configured for this workspace.",
    });
  }
  const [created] = await db
    .insert(agentThread)
    .values({ ...person, title: displayName(input.message, MAX_TITLE_CHARS) })
    .returning();
  if (!created) {
    throw new Error("The thread could not be created.");
  }
  try {
    const eveSessionId = await createEveSession(eveUrl, person, created.id, input);
    const [bound] = await db
      .update(agentThread)
      .set({ eveSessionId })
      .where(eq(agentThread.id, created.id))
      .returning();
    return tokenFor(person, bound ?? created);
  } catch (error) {
    await db.delete(agentThread).where(eq(agentThread.id, created.id));
    console.error(`[agent] couldn't start an eve session at ${eveUrl}`, error);
    throw new ORPCError("BAD_GATEWAY", {
      cause: error,
      message: "The copilot couldn't start a conversation right now. Try again in a moment.",
    });
  }
};

/** A fresh token for one of your threads (streaming and follow-ups). */
export const threadToken = async (workspace: WorkspaceContext, threadId: string) => {
  const { person, row } = await requireOwnedThread(workspace, threadId);
  return tokenFor(person, row);
};

/** Your threads in this workspace, most recently updated first. */
export const listThreads = async (workspace: WorkspaceContext): Promise<AgentThread[]> => {
  const person = personOf(workspace);
  const rows = await db
    .select()
    .from(agentThread)
    .where(
      and(
        eq(agentThread.organizationId, person.organizationId),
        eq(agentThread.userId, person.userId),
      ),
    )
    .orderBy(desc(agentThread.updatedAt), desc(agentThread.id))
    .limit(MAX_THREADS_LISTED);
  return rows.map(toThread);
};

/**
 * Marks a thread as active now (`updatedAt`), so the thread list puts it first after a follow-up
 * message. Called by the eve channel for a verified copilot principal: the thread is the one its
 * token names, scoped to the token's workspace and person. Best effort: logs, never throws.
 */
export const touchCopilotThread = async (
  principal: Pick<CopilotCaller, "attributes" | "principalId">,
): Promise<void> => {
  const subject = copilotSubject(principal);
  if (!subject) {
    return;
  }
  try {
    await db
      .update(agentThread)
      .set({ updatedAt: sql`now()` })
      .where(ownedBy(subject, subject.threadId));
  } catch (error) {
    console.error("[agent] could not mark the copilot thread active", error);
  }
};

export const renameThread = async (
  workspace: WorkspaceContext,
  input: { threadId: string; title: string },
): Promise<AgentThread> => {
  const person = personOf(workspace);
  const [row] = await db
    .update(agentThread)
    .set({ title: input.title })
    .where(ownedBy(person, input.threadId))
    .returning();
  if (!row) {
    throw notFound("No such thread.");
  }
  return toThread(row);
};

/** Retires an eve session (best effort: a session left behind expires on its own). */
const resetEveSession = async (eveUrl: string, person: Person, row: ThreadRow) => {
  if (!row.eveSessionId) {
    return;
  }
  const { token } = mintAgentToken(
    { ...person, eveSessionId: row.eveSessionId, threadId: row.id },
    { ttlSeconds: SERVER_TOKEN_TTL_SECONDS },
  );
  const response = await fetch(
    `${eveUrl}/eve/v1/session/${encodeURIComponent(row.eveSessionId)}/reset`,
    {
      body: JSON.stringify({ reason: "Thread deleted" }),
      headers: eveHeaders(token),
      method: "POST",
      signal: AbortSignal.timeout(RESET_TIMEOUT_MS),
    },
  );
  if (!response.ok) {
    console.warn(`[agent] resetting eve session ${row.eveSessionId} returned ${response.status}`);
  }
};

/**
 * Deletes one of your threads and retires its eve session (at `eveUrl`); false when there was
 * none.
 */
export const deleteThread = async (
  workspace: WorkspaceContext,
  threadId: string,
  eveUrl: string,
): Promise<boolean> => {
  const person = personOf(workspace);
  const [row] = await db.delete(agentThread).where(ownedBy(person, threadId)).returning();
  if (!row) {
    return false;
  }
  scheduleBackground(() => resetEveSession(eveUrl, person, row), `reset eve session ${row.id}`);
  return true;
};
