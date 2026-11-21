import type { AiUsage } from "@repo/contract/ai/ai-schema";
import { AI_USAGE_KINDS } from "@repo/contract/ai/ai-schema";
import { and, countDistinct, eq, gte, sum } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { aiSpend } from "@repo/db/drizzle-schema";

import type { WorkspaceContext } from "../workspace/workspace-context";

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** What the ledger recorded this month, by when it was spent, whatever became of its sessions. */
export const aiUsage = async (workspace: WorkspaceContext, now = new Date()) => {
  const from = monthStart(now);

  const rows = await db
    .select({
      costCents: sum(aiSpend.cents),
      kind: aiSpend.kind,
      sessions: countDistinct(aiSpend.agentSessionId),
    })
    .from(aiSpend)
    .where(and(eq(aiSpend.organizationId, workspace.organizationId), gte(aiSpend.recordedAt, from)))
    .groupBy(aiSpend.kind);

  const byKind = AI_USAGE_KINDS.map((kind) => {
    const row = rows.find((found) => found.kind === kind);

    return {
      costCents: Math.round(Number(row?.costCents ?? 0)),
      kind,
      sessions: row?.sessions ?? 0,
    };
  });

  return {
    byKind,
    from: from.toISOString(),
    totalCents: byKind.reduce((total, row) => total + row.costCents, 0),
  } satisfies AiUsage;
};
