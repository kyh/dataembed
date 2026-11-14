// Retries the agent work a response or a hook didn't finish, and clears what is kept too long. Each
// item is tried alone: a failure is logged and the next run retries it.
import { and, asc, eq, inArray, isNotNull, isNull, lt, ne } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { serveCron } from "../cron";
import { env } from "../env";
import { pruneApprovals } from "./approval-state";
import { purgeAgentSession, retiredColumns } from "./retire";
import type { AgentRuntime } from "./runtime";
import { deploymentAgentRuntime } from "./runtime";
import { releaseJobSession } from "./session-state";
import { pruneThreadEvents } from "./thread-archive";

/** Retired sessions purged per run: each ends an eve session. */
const PURGE_BATCH = 10;
const RELEASE_BATCH = 25;
/** A session still starting this long after it began never will: its start died with its process. */
export const STRANDED_START_MS = 10 * 60_000;

export interface AgentCronSummary {
  failed: number;
  /** Thread events cleared after the days activity values are kept. */
  pruned: number;
  /** Approvals deleted after the same days. */
  prunedApprovals: number;
  purged: number;
  released: number;
  retired: number;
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

/** Tombstones stranded starts, for the purge step to end whatever of them was made. */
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
        isNotNull(agentSession.eveSessionId),
        isNull(agentSession.deletedAt),
      ),
    )
    .orderBy(asc(agentSession.endedAt))
    .limit(RELEASE_BATCH);
  return settleEach(
    rows,
    (row) => `release the eve session of job ${row.id}`,
    (row) => releaseJobSession(runtime.platform, row),
  );
};

export const runAgentCron = async (
  runtime: AgentRuntime | null,
  { now = new Date(), organizationId }: Partial<Sweep> = {},
): Promise<AgentCronSummary> => {
  const sweep = { now, organizationId };
  // Only the purge waits: it ends what this run's retire tombstoned. The other steps read rows
  // that don't overlap.
  const retiring = retireStrandedStarts(sweep);
  const [retired, prunedApprovals, pruned, swept] = await Promise.all([
    retiring,
    pruneApprovals(now),
    pruneThreadEvents(now),
    runtime === null
      ? null
      : Promise.all([
          retiring.then(() => purgeRetiredSessions(runtime, sweep)),
          releaseEndedJobs(runtime, sweep),
        ]),
  ]);
  if (swept === null) {
    return { failed: 0, pruned, prunedApprovals, purged: 0, released: 0, retired };
  }
  const [purged, released] = swept;
  return {
    failed: purged.failed + released.failed,
    pruned,
    prunedApprovals,
    purged: purged.done,
    released: released.done,
    retired,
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
