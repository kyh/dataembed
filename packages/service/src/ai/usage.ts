import type { AiUsage } from "@repo/contract/ai/ai-schema";
import { AI_FEATURES } from "@repo/contract/ai/ai-schema";
import { and, countDistinct, eq, gte, sql, sum } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { aiSpend } from "@repo/db/drizzle-schema";

import type { WorkspaceContext } from "../workspace/workspace-context";

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/**
 * What the ledger recorded this month, by when it was spent, whatever became of its sessions: by
 * feature, with the sessions an agent's spent in, or the calls a one-shot feature made.
 */
export const aiUsage = async (workspace: WorkspaceContext, now = new Date()) => {
  const from = monthStart(now);

  const rows = await db
    .select({
      costCents: sum(aiSpend.cents),
      feature: aiSpend.feature,
      uses: countDistinct(sql`coalesce(${aiSpend.agentSessionId}, ${aiSpend.id})`),
    })
    .from(aiSpend)
    .where(and(eq(aiSpend.organizationId, workspace.organizationId), gte(aiSpend.recordedAt, from)))
    .groupBy(aiSpend.feature);

  const byFeature = AI_FEATURES.map((feature) => {
    const row = rows.find((found) => found.feature === feature);

    return {
      costCents: Math.round(Number(row?.costCents ?? 0)),
      feature,
      uses: row?.uses ?? 0,
    };
  });

  const totalCents = Math.round(rows.reduce((total, row) => total + Number(row.costCents ?? 0), 0));

  return { byFeature, from: from.toISOString(), totalCents } satisfies AiUsage;
};
