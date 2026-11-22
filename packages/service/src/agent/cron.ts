import { and, asc, eq, inArray, isNotNull, isNull, lt, ne } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { serveCron } from "../cron";
import { env } from "../env";
import { pruneApprovals } from "../approval/approval-state";
import { purgeAgentSession, retiredColumns } from "./retire";
import type { AgentRuntime } from "./runtime";
import { deploymentAgentRuntime } from "./runtime";
import { reconcileJob, releaseJobSession } from "./session-state";
import { pruneThreadEvents } from "./thread-archive";
import { restoreClaim, sweepAutomations } from "../automation/automation-runs";
import { automationClaimSchema } from "@repo/contract/automation/automation-schema";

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
  organizationId?: string;
}

const sessionsOf = ({ organizationId }: Sweep) =>
  organizationId === undefined ? undefined : eq(agentSession.organizationId, organizationId);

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
    .returning({
      automationClaim: agentSession.automationClaim,
      automationId: agentSession.automationId,
      id: agentSession.id,
    });

  for (const { automationClaim, automationId } of rows) {
    const claim = automationClaimSchema.safeParse(automationClaim);

    if (automationId !== null && claim.success) {
      await restoreClaim(automationId, claim.data.changes, claim.data.overflow);
    }
  }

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

const reconcileSilentJobs = async (runtime: AgentRuntime, sweep: Sweep) => {
  const rows = await db
    .select()
    .from(agentSession)
    .where(
      and(
        sessionsOf(sweep),
        ne(agentSession.kind, "thread"),
        eq(agentSession.status, "running"),
        lt(agentSession.updatedAt, new Date(sweep.now.getTime() - JOB_SILENT_MS)),
        isNull(agentSession.deletedAt),
      ),
    )
    .orderBy(asc(agentSession.updatedAt))
    .limit(RECONCILE_BATCH);

  return settleEach(
    rows,
    (row) => `reconcile job ${row.id} with its eve session`,
    (row) => reconcileJob(runtime, row),
  );
};

export const runAgentCron = async (
  runtime: AgentRuntime | null,
  { now = new Date(), organizationId }: Partial<Sweep> = {},
) => {
  const sweep = { now, organizationId };
  const retiring = retireStrandedStarts(sweep);

  const [retired, prunedApprovals, pruned, automationRuns, swept] = await Promise.all([
    retiring,
    pruneApprovals(now),
    pruneThreadEvents(now),
    retiring.then(() => sweepAutomations(runtime, now, organizationId)),
    runtime === null
      ? null
      : Promise.all([
          retiring.then(() => purgeRetiredSessions(runtime, sweep)),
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

export const serveAgentCron = (
  request: Request,
  { cronSecret = env.CRON_SECRET, runtime = deploymentAgentRuntime() }: AgentCronOptions = {},
) => serveCron(request, () => runAgentCron(runtime), cronSecret);
