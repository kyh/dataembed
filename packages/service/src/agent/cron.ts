// Keeps agent sessions right when a webhook was missed or none is set up, and retries work a
// response didn't finish. Each item is tried alone: a failure is logged and the next run retries.
import { and, asc, eq, inArray, isNotNull, isNull, lt, ne, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { serveCron } from "../cron";
import { env } from "../env";
import { expireApprovals } from "./approval-state";
import { purgeAgentSession, retiredColumns } from "./retire";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { deploymentAgentRuntime } from "./runtime";
import { releaseJobSession, syncAgentSession } from "./session-state";

/** Sessions synced per run: the platform is read once or twice for each, all at once. */
const SYNC_BATCH = 25;
/** Retired sessions purged per run: a purge may wait for its session to stop. */
const PURGE_BATCH = 10;
const RELEASE_BATCH = 25;
/** A session still starting this long after it began never will: its start died with its process. */
export const STRANDED_START_MS = 10 * 60_000;

export interface AgentCronSummary {
  expired: number;
  failed: number;
  purged: number;
  released: number;
  retired: number;
  synced: number;
}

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
    .select(retiredColumns)
    .from(agentSession)
    .where(and(sessionsOf(sweep), isNotNull(agentSession.deletedAt)))
    .orderBy(asc(agentSession.deletedAt))
    .limit(PURGE_BATCH);
  return settleEach(
    rows,
    (row) => `delete agent session ${row.id}`,
    (row) => purgeAgentSession(runtime.platform, row),
  );
};

const releaseEndedJobs = async (runtime: AgentRuntime, sweep: Sweep) => {
  const rows = await db
    .select()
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
    (row) => releaseJobSession(runtime.platform, row),
  );
};

export const runAgentCron = async (
  runtime: AgentRuntime | null,
  { now = new Date(), organizationId }: Partial<Sweep> = {},
): Promise<AgentCronSummary> => {
  const sweep = { now, organizationId };
  // Only the purge waits: it deletes what this run's retire tombstoned. The other steps read rows
  // that don't overlap, and a release a sync schedules meanwhile is idempotent.
  const retiring = retireStrandedStarts(sweep);
  const [retired, expired, swept] = await Promise.all([
    retiring,
    expireApprovals(sweep),
    runtime === null
      ? null
      : Promise.all([
          syncAtWork(runtime, sweep),
          retiring.then(() => purgeRetiredSessions(runtime, sweep)),
          releaseEndedJobs(runtime, sweep),
        ]),
  ]);
  if (swept === null) {
    return { expired, failed: 0, purged: 0, released: 0, retired, synced: 0 };
  }
  const [synced, purged, released] = swept;
  return {
    expired,
    failed: synced.failed + purged.failed + released.failed,
    purged: purged.done,
    released: released.done,
    retired,
    synced: synced.done,
  };
};

export interface AgentCronOptions {
  cronSecret?: string;
  runtime?: AgentRuntime | null;
}

export const serveAgentCron = (
  request: Request,
  { cronSecret = env.CRON_SECRET, runtime = deploymentAgentRuntime() }: AgentCronOptions = {},
): Promise<Response> => serveCron(request, () => runAgentCron(runtime), cronSecret);
