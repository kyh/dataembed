/**
 * Ending agent sessions for good. A session that must stop (a thread its person deleted, the
 * sessions of someone who left the workspace or whose account went) is retired: its row is
 * tombstoned first (`deleted_at`), so its token is refused and it leaves every list at once, then
 * its platform half (the session, with its history and sandbox, and its vault) is deleted after
 * the response, and then its row. A purge that fails keeps the tombstone, and the agent cron
 * retries it. A job that ended is released instead: its platform half goes, its row stays with its
 * outcome and progress.
 */
import { setTimeout as sleep } from "node:timers/promises";

import type { SQL } from "@repo/db";
import { and, eq, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import type { DbExecutor } from "../crm/db-executor";
import type { AgentPlatform } from "./platform";
import type { AgentRuntime } from "./runtime";

/** How long a retired session that is still working gets to stop before its delete is retried. */
const STOP_POLL_MS = 2000;
const STOP_POLLS = 10;

/**
 * Deletes the platform's session once it stops working: one still running is interrupted first.
 * Throws when it doesn't stop in time, for a retry; one already gone counts as deleted.
 */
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

/** A session's platform half: what deleting it on the platform takes. */
export interface PlatformHalf {
  anthropicSessionId: string | null;
  vaultId: string | null;
}

const deletePlatformHalf = async (platform: AgentPlatform, half: PlatformHalf) => {
  if (half.anthropicSessionId !== null) {
    await deleteOnceStopped(platform, half.anthropicSessionId);
  }
  if (half.vaultId !== null) {
    await platform.deleteVault(half.vaultId);
  }
};

/**
 * Deletes a retired session's platform half and then its row; anything already gone counts as
 * deleted, so a failed purge is retried whole. A session that isn't retired is left alone.
 */
export const purgeAgentSession = async (platform: AgentPlatform, agentSessionId: string) => {
  const row = await db.query.agentSession.findFirst({ where: { id: agentSessionId } });
  if (!row || row.deletedAt === null) {
    return;
  }
  await deletePlatformHalf(platform, row);
  await db.delete(agentSession).where(eq(agentSession.id, agentSessionId));
};

/**
 * Deletes an ended job's platform half, so no transcript of the customer data it read outlives
 * it, keeping its row: what it did and spent stays listed. A job still running is left alone; one
 * retired since is purged whole.
 */
export const releaseJobSession = async (platform: AgentPlatform, agentSessionId: string) => {
  const row = await db.query.agentSession.findFirst({ where: { id: agentSessionId } });
  if (!row || row.kind === "thread") {
    return;
  }
  if (row.deletedAt !== null) {
    await purgeAgentSession(platform, agentSessionId);
    return;
  }
  if (row.status !== "ended" && row.status !== "failed") {
    return;
  }
  await deletePlatformHalf(platform, row);
  await db
    .update(agentSession)
    .set({ anthropicSessionId: null, vaultId: null })
    .where(eq(agentSession.id, agentSessionId));
};

/** Which live sessions to retire: a workspace's (one person's there), or a person's anywhere. */
export type RetiredSessions = { organizationId: string; userId?: string } | { userId: string };

const matching = (filter: RetiredSessions): SQL | undefined =>
  and(
    "organizationId" in filter ? eq(agentSession.organizationId, filter.organizationId) : undefined,
    filter.userId === undefined ? undefined : eq(agentSession.userId, filter.userId),
    isNull(agentSession.deletedAt),
  );

/**
 * Tombstones the live sessions `filter` names, in `executor` (a transaction ending a membership):
 * their tokens are refused from the moment it commits. Answers their ids, for `purgeRetired` once
 * it has.
 */
export const tombstoneSessions = async (executor: DbExecutor, filter: RetiredSessions) => {
  const rows = await executor
    .update(agentSession)
    .set({ deletedAt: new Date() })
    .where(matching(filter))
    .returning({ id: agentSession.id });
  return rows.map((row) => row.id);
};

/** Purges tombstoned sessions after the response; with AI off, the agent cron does it later. */
export const purgeRetired = (runtime: AgentRuntime | null, agentSessionIds: readonly string[]) => {
  if (runtime === null) {
    return;
  }
  for (const id of agentSessionIds) {
    runtime.background(() => purgeAgentSession(runtime.platform, id), `delete agent session ${id}`);
  }
};

/** Retires the sessions `filter` names (`tombstoneSessions`, then `purgeRetired`); their ids. */
export const retireSessions = async (runtime: AgentRuntime | null, filter: RetiredSessions) => {
  const ids = await tombstoneSessions(db, filter);
  purgeRetired(runtime, ids);
  return ids;
};

/** Retires one session (see `retireSessions`); its row as tombstoned, or none when it was already. */
export const retireSession = async (runtime: AgentRuntime | null, agentSessionId: string) => {
  const [retired] = await db
    .update(agentSession)
    .set({ deletedAt: new Date() })
    .where(and(eq(agentSession.id, agentSessionId), isNull(agentSession.deletedAt)))
    .returning();
  if (retired) {
    purgeRetired(runtime, [retired.id]);
  }
  return retired;
};

/**
 * The platform halves of a workspace's sessions, read before the workspace is deleted: its rows
 * go with it, so no tombstone is left to retry from.
 */
export const platformHalvesOf = async (executor: DbExecutor, organizationId: string) => {
  const rows = await executor
    .select({ anthropicSessionId: agentSession.anthropicSessionId, vaultId: agentSession.vaultId })
    .from(agentSession)
    .where(eq(agentSession.organizationId, organizationId));
  return rows.filter((half) => half.anthropicSessionId !== null || half.vaultId !== null);
};

/**
 * Deletes the platform halves of sessions whose rows are gone, after the response. Best effort: a
 * failure is logged, and nothing is left to retry it from.
 */
export const purgePlatformHalves = (
  runtime: AgentRuntime | null,
  halves: readonly PlatformHalf[],
) => {
  if (runtime === null) {
    if (halves.length > 0) {
      console.error(
        `[agent] ${halves.length} sessions of a deleted workspace stay on the platform: AI is off here`,
      );
    }
    return;
  }
  for (const half of halves) {
    runtime.background(
      () => deletePlatformHalf(runtime.platform, half),
      `delete the agent session ${half.anthropicSessionId ?? half.vaultId ?? ""} of a deleted workspace`,
    );
  }
};
