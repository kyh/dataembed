import type { AiUsage } from "@repo/contract/ai/ai-schema";
import { AI_USAGE_KINDS } from "@repo/contract/ai/ai-schema";
import { and, count, eq, gte, sum } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import type { WorkspaceContext } from "../workspace/workspace-context";

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** Counted by when a session began, deleted threads too: their spend happened. */
export const aiUsage = async (workspace: WorkspaceContext, now = new Date()) => {
  const from = monthStart(now);

  const rows = await db
    .select({ costCents: sum(agentSession.costCents), kind: agentSession.kind, sessions: count() })
    .from(agentSession)
    .where(
      and(
        eq(agentSession.organizationId, workspace.organizationId),
        gte(agentSession.createdAt, from),
      ),
    )
    .groupBy(agentSession.kind);

  const byKind = AI_USAGE_KINDS.map((kind) => {
    const row = rows.find((found) => found.kind === kind);

    return {
      costCents: Math.max(0, Math.round(Number(row?.costCents ?? 0))),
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
