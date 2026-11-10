// A retired session's row is tombstoned first, so its token is refused at once; its platform half
// is deleted after the response, then its row. A failed purge keeps the tombstone for the agent
// cron.
import { setTimeout as sleep } from "node:timers/promises";

import type { SQL } from "@repo/db";
import { and, eq, isNotNull, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import type { DbExecutor } from "../crm/db-executor";
import { DeadlineError, withDeadline } from "../deadline";
import { mapWithConcurrency } from "../map-with-concurrency";
import type { AgentPlatform } from "./platform";
import type { AgentRuntime, AgentSessionRow } from "./runtime";

const STOP_POLL_MS = 2000;
const STOP_POLLS = 10;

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

type PlatformHalf = Pick<AgentSessionRow, "anthropicSessionId" | "vaultId">;

export const deletePlatformHalf = async (platform: AgentPlatform, half: PlatformHalf) => {
  if (half.anthropicSessionId !== null) {
    await deleteOnceStopped(platform, half.anthropicSessionId);
  }
  if (half.vaultId !== null) {
    await platform.deleteVault(half.vaultId);
  }
};

/** Nothing records a part on a tombstoned row, so the row as it was retired names all of it. */
export type RetiredRow = PlatformHalf & Pick<AgentSessionRow, "id">;

export const retiredColumns = {
  anthropicSessionId: agentSession.anthropicSessionId,
  id: agentSession.id,
  vaultId: agentSession.vaultId,
};

/** Anything already gone counts as deleted, so a failed purge is retried whole. */
export const purgeAgentSession = async (platform: AgentPlatform, row: RetiredRow) => {
  await deletePlatformHalf(platform, row);
  await db
    .delete(agentSession)
    .where(and(eq(agentSession.id, row.id), isNotNull(agentSession.deletedAt)));
};

export type RetiredSessions = { organizationId: string; userId?: string } | { userId: string };

const matching = (filter: RetiredSessions): SQL | undefined =>
  and(
    "organizationId" in filter ? eq(agentSession.organizationId, filter.organizationId) : undefined,
    filter.userId === undefined ? undefined : eq(agentSession.userId, filter.userId),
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

export const retireSession = async (runtime: AgentRuntime | null, agentSessionId: string) => {
  const [retired] = await db
    .update(agentSession)
    .set({ deletedAt: new Date() })
    .where(and(eq(agentSession.id, agentSessionId), isNull(agentSession.deletedAt)))
    .returning();
  if (retired) {
    purgeRetired(runtime, [retired]);
  }
  return retired;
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
    await withDeadline(purges, WORKSPACE_PURGE_MS);
  } catch (error) {
    if (!(error instanceof DeadlineError)) {
      throw error;
    }
    console.warn(
      `[agent] deleting the agent sessions of workspace ${organizationId} took too long`,
    );
  }
};

// The delete would take the row, the only way to retry its platform half's delete. With AI off
// nothing can delete them, so they are logged and the delete goes on.
export const assertWorkspaceSessionsGone = async (
  executor: DbExecutor,
  runtime: AgentRuntime | null,
  organizationId: string,
) => {
  const left = await executor
    .select({ anthropicSessionId: agentSession.anthropicSessionId, vaultId: agentSession.vaultId })
    .from(agentSession)
    .where(eq(agentSession.organizationId, organizationId));
  if (left.length === 0) {
    return;
  }
  if (runtime !== null) {
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      message: `${left.length} of the workspace's copilot threads and jobs couldn't be deleted at Anthropic yet, so the workspace wasn't deleted. Try again in a few minutes.`,
    });
  }
  const onPlatform = left.filter(
    (half) => half.anthropicSessionId !== null || half.vaultId !== null,
  );
  if (onPlatform.length > 0) {
    console.error(
      `[agent] ${onPlatform.length} sessions of a deleted workspace stay on the platform: AI is off here`,
    );
  }
};
