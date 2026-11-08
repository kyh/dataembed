/**
 * The agent cron (`/api/cron/agent`, every 15 minutes by `vercel.json`): what keeps agent sessions
 * right when a webhook was missed or none is set up, and retries the work after a response that
 * didn't finish. One run:
 * - syncs the sessions at work longest unsynced (`syncAgentSession`), rotating their tokens: one
 *   lives an hour, and a job can work longer;
 * - retires sessions whose start died with its process (still starting long after it began);
 * - purges retired sessions whose delete failed or never ran, and releases ended jobs' sessions;
 * - stores approvals past their expiry as expired.
 * Each step takes a bounded batch, and each item is tried alone: a failure is logged, and the next
 * run tries it again. With AI off here, only what needs no platform runs.
 */
import { createHash, timingSafeEqual } from "node:crypto";

import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, ne, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession, pendingApproval } from "@repo/db/drizzle-schema";

import { env } from "../env";
import { purgeAgentSession, releaseJobSession } from "./retire";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { deploymentAgentRuntime } from "./runtime";
import { syncAgentSession } from "./session-state";

/** Sessions synced per run: the platform is read once or twice for each, all at once. */
const SYNC_BATCH = 25;
/** Retired sessions purged per run: a purge may wait for its session to stop. */
const PURGE_BATCH = 10;
const RELEASE_BATCH = 25;
/** A session still starting this long after it began never will: its start died with its process. */
export const STRANDED_START_MS = 10 * 60_000;

export interface AgentCronSummary {
  /** Approvals stored as expired. */
  expired: number;
  /** Items that failed, to retry next run. */
  failed: number;
  purged: number;
  released: number;
  /** Stranded starts retired. */
  retired: number;
  synced: number;
}

/** Runs `task` for each item at once; how many succeeded and failed, each failure logged. */
const settleEach = async <TItem, TResult>(
  items: readonly TItem[],
  label: (item: TItem) => string,
  task: (item: TItem) => Promise<TResult>,
) => {
  const results = await Promise.allSettled(items.map(task));
  let failed = 0;
  for (const [index, result] of results.entries()) {
    const item = items[index];
    if (result.status === "rejected" && item !== undefined) {
      failed += 1;
      console.error(`[agent cron] couldn't ${label(item)}`, result.reason);
    }
  }
  return { done: results.length - failed, failed };
};

/** Which sessions and approvals a run covers: one workspace's, or every one's. */
interface Sweep {
  now: Date;
  organizationId?: string;
}

const sessionsOf = ({ organizationId }: Sweep) =>
  organizationId === undefined ? undefined : eq(agentSession.organizationId, organizationId);

const syncAtWork = async (runtime: AgentRuntime, sweep: Sweep) => {
  const rows = await db
    .select()
    .from(agentSession)
    .where(
      and(
        sessionsOf(sweep),
        eq(agentSession.status, "running"),
        isNotNull(agentSession.anthropicSessionId),
        isNull(agentSession.deletedAt),
      ),
    )
    .orderBy(asc(agentSession.updatedAt))
    .limit(SYNC_BATCH);
  return settleEach(
    rows,
    (row: AgentSessionRow) => `sync agent session ${row.id}`,
    (row) => syncAgentSession(runtime, row, { rotate: true }),
  );
};

/** Tombstones stranded starts, for the purge step to delete whatever of them was made. */
const retireStrandedStarts = async (sweep: Sweep) => {
  const rows = await db
    .update(agentSession)
    .set({ deletedAt: sweep.now })
    .where(
      and(
        sessionsOf(sweep),
        eq(agentSession.status, "starting"),
        lt(agentSession.createdAt, new Date(sweep.now.getTime() - STRANDED_START_MS)),
        isNull(agentSession.deletedAt),
      ),
    )
    .returning({ id: agentSession.id });
  return rows.length;
};

const purgeRetiredSessions = async (runtime: AgentRuntime, sweep: Sweep) => {
  const rows = await db
    .select({ id: agentSession.id })
    .from(agentSession)
    .where(and(sessionsOf(sweep), isNotNull(agentSession.deletedAt)))
    .orderBy(asc(agentSession.deletedAt))
    .limit(PURGE_BATCH);
  return settleEach(
    rows,
    (row) => `delete agent session ${row.id}`,
    (row) => purgeAgentSession(runtime.platform, row.id),
  );
};

const releaseEndedJobs = async (runtime: AgentRuntime, sweep: Sweep) => {
  const rows = await db
    .select({ id: agentSession.id })
    .from(agentSession)
    .where(
      and(
        sessionsOf(sweep),
        ne(agentSession.kind, "thread"),
        inArray(agentSession.status, ["ended", "failed"]),
        or(isNotNull(agentSession.anthropicSessionId), isNotNull(agentSession.vaultId)),
        isNull(agentSession.deletedAt),
      ),
    )
    .orderBy(asc(agentSession.endedAt))
    .limit(RELEASE_BATCH);
  return settleEach(
    rows,
    (row) => `release the session of job ${row.id}`,
    (row) => releaseJobSession(runtime.platform, row.id),
  );
};

const expireApprovals = async ({ now, organizationId }: Sweep) => {
  const rows = await db
    .update(pendingApproval)
    .set({ status: "expired" })
    .where(
      and(
        organizationId === undefined
          ? undefined
          : eq(pendingApproval.organizationId, organizationId),
        eq(pendingApproval.status, "pending"),
        lte(pendingApproval.expiresAt, now),
      ),
    )
    .returning({ id: pendingApproval.id });
  return rows.length;
};

/**
 * One run of the agent cron (see the module comment), over every workspace, or the one
 * `organizationId` names.
 */
export const runAgentCron = async (
  runtime: AgentRuntime | null,
  { now = new Date(), organizationId }: Partial<Sweep> = {},
): Promise<AgentCronSummary> => {
  const sweep = { now, organizationId };
  const retired = await retireStrandedStarts(sweep);
  const expired = await expireApprovals(sweep);
  if (runtime === null) {
    return { expired, failed: 0, purged: 0, released: 0, retired, synced: 0 };
  }
  const synced = await syncAtWork(runtime, sweep);
  const [purged, released] = await Promise.all([
    purgeRetiredSessions(runtime, sweep),
    releaseEndedJobs(runtime, sweep),
  ]);
  return {
    expired,
    failed: synced.failed + purged.failed + released.failed,
    purged: purged.done,
    released: released.done,
    retired,
    synced: synced.done,
  };
};

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Whether `request` carries `Authorization: Bearer <secret>`, compared in constant time. */
export const hasCronBearer = (request: Request, secret: string | undefined) => {
  const presented = request.headers.get("authorization");
  return (
    secret !== undefined &&
    presented !== null &&
    timingSafeEqual(digest(presented), digest(`Bearer ${secret}`))
  );
};

export interface AgentCronOptions {
  /** CRON_SECRET by default. */
  cronSecret?: string;
  /** The deployment's by default. */
  runtime?: AgentRuntime | null;
}

/** The cron route: 401 without CRON_SECRET's bearer, else what one run did (`runAgentCron`). */
export const serveAgentCron = async (
  request: Request,
  { cronSecret = env.CRON_SECRET, runtime = deploymentAgentRuntime() }: AgentCronOptions = {},
): Promise<Response> => {
  if (!hasCronBearer(request, cronSecret)) {
    return Response.json({ message: "Unauthorized." }, { status: 401 });
  }
  return Response.json(await runAgentCron(runtime));
};
