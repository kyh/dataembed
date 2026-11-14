// A retired session's row is tombstoned first, so its tokens are refused at once; its eve session is
// ended after the response, then its row deleted, a thread's history with it. A failed purge keeps
// the tombstone for the agent cron.
import type { SQL } from "@repo/db";
import { and, eq, isNotNull, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";
import pTimeout, { TimeoutError } from "p-timeout";

import type { DbExecutor } from "../crm/db-executor";
import { mapWithConcurrency } from "../map-with-concurrency";
import type { AgentPlatform } from "./platform";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { callerOf } from "./runtime";

/** Nothing records an eve session on a tombstoned row, so the row as it was retired names it. */
export type RetiredRow = Pick<
  AgentSessionRow,
  "eveSessionId" | "eveSessionNumber" | "id" | "organizationId" | "principal"
>;

export const retiredColumns = {
  eveSessionId: agentSession.eveSessionId,
  eveSessionNumber: agentSession.eveSessionNumber,
  id: agentSession.id,
  organizationId: agentSession.organizationId,
  principal: agentSession.principal,
};

/** An eve session already gone counts as ended, so a failed purge is retried whole. */
export const purgeAgentSession = async (platform: AgentPlatform, row: RetiredRow) => {
  if (row.eveSessionId !== null) {
    const caller = callerOf(row);
    if (caller === null) {
      console.error(`[agent] session ${row.id} has no caller to end its eve session as`);
    } else {
      await platform.end(caller, row.eveSessionId);
    }
  }
  await db
    .delete(agentSession)
    .where(and(eq(agentSession.id, row.id), isNotNull(agentSession.deletedAt)));
};

export type RetiredSessions =
  | { agentSessionId: string }
  | { organizationId: string; userId?: string }
  | { userId: string };

const matching = (filter: RetiredSessions): SQL | undefined =>
  and(
    "agentSessionId" in filter ? eq(agentSession.id, filter.agentSessionId) : undefined,
    "organizationId" in filter ? eq(agentSession.organizationId, filter.organizationId) : undefined,
    "userId" in filter && filter.userId !== undefined
      ? eq(agentSession.userId, filter.userId)
      : undefined,
    isNull(agentSession.deletedAt),
  );

/** In `executor`, so the tokens are refused from the moment the membership's end commits. */
export const tombstoneSessions = (
  executor: DbExecutor,
  filter: RetiredSessions,
): Promise<RetiredRow[]> =>
  executor
    .update(agentSession)
    .set({ deletedAt: new Date() })
    .where(matching(filter))
    .returning(retiredColumns);

/** Purges tombstoned sessions after the response; with AI off, the agent cron does it later. */
export const purgeRetired = (runtime: AgentRuntime | null, rows: readonly RetiredRow[]) => {
  if (runtime === null) {
    return;
  }
  for (const row of rows) {
    runtime.background(
      () => purgeAgentSession(runtime.platform, row),
      `delete agent session ${row.id}`,
    );
  }
};

export const retireSessions = async (runtime: AgentRuntime | null, filter: RetiredSessions) => {
  const rows = await tombstoneSessions(db, filter);
  purgeRetired(runtime, rows);
  return rows;
};

const WORKSPACE_PURGE_CONCURRENCY = 8;
const WORKSPACE_PURGE_MS = 30_000;

// Purged while the delete waits: the rows go with the workspace, leaving nothing to retry a purge
// from. What fails, or is still at work then, is logged and left to the agent cron.
export const purgeWorkspaceSessions = async (
  runtime: AgentRuntime | null,
  organizationId: string,
) => {
  if (runtime === null) {
    return;
  }
  const rows = await db
    .select(retiredColumns)
    .from(agentSession)
    .where(and(eq(agentSession.organizationId, organizationId), isNotNull(agentSession.deletedAt)));
  const purges = mapWithConcurrency(rows, WORKSPACE_PURGE_CONCURRENCY, async (row) => {
    try {
      await purgeAgentSession(runtime.platform, row);
    } catch (error) {
      console.error(
        `[agent] couldn't delete agent session ${row.id}; the agent cron retries it`,
        error,
      );
    }
  });
  try {
    await pTimeout(purges, { milliseconds: WORKSPACE_PURGE_MS });
  } catch (error) {
    if (!(error instanceof TimeoutError)) {
      throw error;
    }
    console.warn(
      `[agent] deleting the agent sessions of workspace ${organizationId} took too long`,
    );
  }
};

// The delete would take the row, the only way to retry its eve session's end. With AI off nothing
// can end them, so they are logged and the delete goes on.
export const assertWorkspaceSessionsGone = async (
  executor: DbExecutor,
  runtime: AgentRuntime | null,
  organizationId: string,
) => {
  const left = await executor
    .select({ eveSessionId: agentSession.eveSessionId })
    .from(agentSession)
    .where(eq(agentSession.organizationId, organizationId));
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
