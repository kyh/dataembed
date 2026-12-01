import { and, asc, eq, inArray, isNotNull, isNull, lt, ne } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions } from "@repo/db/drizzle-schema";

import { pruneApprovals } from "../approval/approval-state.ts";
import { releaseClaims, sweepAutomations } from "../automation/automation-runs.ts";
import { serveCron } from "../cron.ts";
import { env } from "../env.ts";
import { pruneThreadEvents } from "../thread/thread-archive.ts";
import { purgeAgentSession, retiredColumns } from "./retire.ts";
import type { AgentRuntime } from "./runtime.ts";
import { deploymentAgentRuntime } from "./runtime.ts";
import { reconcileJob, releaseJobSession } from "./session-state.ts";

const PURGE_BATCH = 10;
const RELEASE_BATCH = 25;
const RECONCILE_BATCH = 25;

/** A session still starting this long after it began never will: its start died with its process. */
export const STRANDED_START_MS = 10 * 60_000;

/** A job at work with nothing written this long (a model step counts its cost) may have lost the hook that ends it. */
export const JOB_SILENT_MS = 30 * 60_000;

interface AgentCronSummary {
  automationRuns: number;
  failed: number;
  pruned: number;
  prunedApprovals: number;
  purged: number;
  reconciled: number;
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
  workspaceId?: string;
}

const sessionsOf = ({ workspaceId }: Sweep) =>
  workspaceId === undefined ? undefined : eq(agentSessions.workspaceId, workspaceId);

const retireStrandedStarts = async (sweep: Sweep) => {
  const rows = await db
    .update(agentSessions)
    .set({ deletedAt: sweep.now })
    .where(
      and(
        sessionsOf(sweep),
        eq(agentSessions.status, "starting"),
        lt(agentSessions.createdAt, new Date(sweep.now.getTime() - STRANDED_START_MS)),
        isNull(agentSessions.deletedAt),
      ),
    )
    .returning({ id: agentSessions.id });

  await releaseClaims(sessionsOf(sweep));

  return rows.length;
};

const purgeRetiredSessions = async (runtime: AgentRuntime, sweep: Sweep) => {
  const rows = await db
    .select(retiredColumns)
    .from(agentSessions)
    .where(and(sessionsOf(sweep), isNotNull(agentSessions.deletedAt)))
    .orderBy(asc(agentSessions.deletedAt))
    .limit(PURGE_BATCH);

  return await settleEach(
    rows,
    (row) => `delete agent session ${row.id}`,
    async (row) => {
      await purgeAgentSession(runtime.platform, row);
    },
  );
};

const releaseEndedJobs = async (runtime: AgentRuntime, sweep: Sweep) => {
  const rows = await db
    .select()
    .from(agentSessions)
    .where(
      and(
        sessionsOf(sweep),
        ne(agentSessions.kind, "thread"),
        inArray(agentSessions.status, ["ended", "failed"]),
        isNotNull(agentSessions.eveSessionId),
        isNull(agentSessions.deletedAt),
      ),
    )
    .orderBy(asc(agentSessions.endedAt))
    .limit(RELEASE_BATCH);

  return await settleEach(
    rows,
    (row) => `release the eve session of job ${row.id}`,
    async (row) => {
      await releaseJobSession(runtime.platform, row);
    },
  );
};

const reconcileSilentJobs = async (runtime: AgentRuntime, sweep: Sweep) => {
  const rows = await db
    .select()
    .from(agentSessions)
    .where(
      and(
        sessionsOf(sweep),
        ne(agentSessions.kind, "thread"),
        eq(agentSessions.status, "running"),
        lt(agentSessions.updatedAt, new Date(sweep.now.getTime() - JOB_SILENT_MS)),
        isNull(agentSessions.deletedAt),
      ),
    )
    .orderBy(asc(agentSessions.updatedAt))
    .limit(RECONCILE_BATCH);

  return await settleEach(
    rows,
    (row) => `reconcile job ${row.id} with its eve session`,
    async (row) => {
      await reconcileJob(runtime, row);
    },
  );
};

export const runAgentCron = async (
  runtime: AgentRuntime | null,
  { now = new Date(), workspaceId }: Partial<Sweep> = {},
) => {
  const sweep = { now, workspaceId };
  const retiring = retireStrandedStarts(sweep);

  const [retired, prunedApprovals, pruned, automationRuns, swept] = await Promise.all([
    retiring,
    pruneApprovals(now, workspaceId),
    pruneThreadEvents(now, workspaceId),
    retiring.then(async () => await sweepAutomations(runtime, now, workspaceId)),
    runtime === null
      ? null
      : Promise.all([
          retiring.then(async () => await purgeRetiredSessions(runtime, sweep)),
          releaseEndedJobs(runtime, sweep),
          reconcileSilentJobs(runtime, sweep),
        ]),
  ]);

  if (swept === null) {
    return {
      automationRuns,
      failed: 0,
      pruned,
      prunedApprovals,
      purged: 0,
      reconciled: 0,
      released: 0,
      retired,
    } satisfies AgentCronSummary;
  }

  const [purged, released, reconciled] = swept;

  return {
    automationRuns,
    failed: purged.failed + released.failed + reconciled.failed,
    pruned,
    prunedApprovals,
    purged: purged.done,
    reconciled: reconciled.done,
    released: released.done,
    retired,
  } satisfies AgentCronSummary;
};

export interface AgentCronOptions {
  cronSecret?: string;
  runtime?: AgentRuntime | null;
}

export const serveAgentCron = async (
  request: Request,
  { cronSecret = env.CRON_SECRET, runtime = deploymentAgentRuntime() }: AgentCronOptions = {},
) => await serveCron(request, async () => await runAgentCron(runtime), cronSecret);
