import { ORPCError } from "@orpc/server";
import { and, eq, isNotNull, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { agentSessions } from "@repo/db/drizzle-schema";
import pMap from "p-map";

import type { AgentPlatform } from "./platform.ts";
import type { AgentRuntime, AgentSessionRow } from "./runtime.ts";
import { callerOf } from "./runtime.ts";

/** Nothing records an eve session on a tombstoned row, so the row as it was retired names it. */
export type RetiredRow = Pick<
  AgentSessionRow,
  "eveSessionId" | "eveSessionNumber" | "id" | "userId" | "workspaceId"
>;

export const retiredColumns = {
  eveSessionId: agentSessions.eveSessionId,
  eveSessionNumber: agentSessions.eveSessionNumber,
  id: agentSessions.id,
  userId: agentSessions.userId,
  workspaceId: agentSessions.workspaceId,
};

/** An eve session already gone counts as ended, so a failed purge is retried whole. */
export const purgeAgentSession = async (platform: AgentPlatform, row: RetiredRow) => {
  if (row.eveSessionId !== null) {
    await platform.end(callerOf(row), row.eveSessionId);
  }

  await db
    .delete(agentSessions)
    .where(
      and(
        eq(agentSessions.id, row.id),
        isNotNull(agentSessions.deletedAt),
        isNull(agentSessions.automationClaim),
      ),
    );
};

export type RetiredSessions =
  | { agentSessionId: string; status?: "starting" }
  | { workspaceId: string; userId?: string }
  | { userId: string };

const matching = (filter: RetiredSessions) =>
  and(
    "agentSessionId" in filter ? eq(agentSessions.id, filter.agentSessionId) : undefined,
    "status" in filter && filter.status !== undefined
      ? eq(agentSessions.status, filter.status)
      : undefined,
    "workspaceId" in filter ? eq(agentSessions.workspaceId, filter.workspaceId) : undefined,
    "userId" in filter && filter.userId !== undefined
      ? eq(agentSessions.userId, filter.userId)
      : undefined,
    isNull(agentSessions.deletedAt),
  );

/** In `executor`, so the tokens are refused from the moment the membership's end commits. */
export const tombstoneSessions = (executor: DbExecutor, filter: RetiredSessions) =>
  executor
    .update(agentSessions)
    .set({ deletedAt: new Date() })
    .where(matching(filter))
    .returning(retiredColumns);

/** Purges tombstoned sessions after the response; with AI off, the agent cron does it later. */
export const purgeRetired = (runtime: AgentRuntime | null, rows: readonly RetiredRow[]) => {
  if (runtime === null) {
    return;
  }

  for (const row of rows) {
    runtime.background(async () => {
      await purgeAgentSession(runtime.platform, row);
    }, `delete agent session ${row.id}`);
  }
};

export const retireAgentSessions = async (
  runtime: AgentRuntime | null,
  filter: RetiredSessions,
) => {
  const rows = await tombstoneSessions(db, filter);
  purgeRetired(runtime, rows);

  return rows;
};

const WORKSPACE_PURGE_CONCURRENCY = 8;
const WORKSPACE_PURGE_MS = 30_000;

export const purgeWorkspaceSessions = async (runtime: AgentRuntime | null, workspaceId: string) => {
  if (runtime === null) {
    return;
  }

  const rows = await db
    .select(retiredColumns)
    .from(agentSessions)
    .where(and(eq(agentSessions.workspaceId, workspaceId), isNotNull(agentSessions.deletedAt)));

  const deadline = AbortSignal.timeout(WORKSPACE_PURGE_MS);

  try {
    await pMap(
      rows,
      async (row) => {
        try {
          await purgeAgentSession(runtime.platform, row);
        } catch (error) {
          console.error(
            `[agent] couldn't delete agent session ${row.id}; the agent cron retries it`,
            error,
          );
        }
      },
      { concurrency: WORKSPACE_PURGE_CONCURRENCY, signal: deadline },
    );
  } catch (error) {
    if (!deadline.aborted) {
      throw error;
    }

    console.warn(`[agent] deleting the agent sessions of workspace ${workspaceId} took too long`);
  }
};

export const assertWorkspaceSessionsGone = async (
  executor: DbExecutor,
  runtime: AgentRuntime | null,
  workspaceId: string,
) => {
  const left = await executor
    .select({ eveSessionId: agentSessions.eveSessionId })
    .from(agentSessions)
    .where(eq(agentSessions.workspaceId, workspaceId));

  if (left.length === 0) {
    return;
  }

  if (runtime !== null) {
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      message: `${left.length} of the workspace's copilot threads and jobs couldn't be stopped yet, so the workspace wasn't deleted. Try again in a few minutes.`,
    });
  }

  const running = left.filter((row) => row.eveSessionId !== null);

  if (running.length > 0) {
    console.error(
      `[agent] ${running.length} eve sessions of a deleted workspace are left to time out: AI is off here`,
    );
  }
};
