import { and, eq, gte, sum } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { aiSpend } from "@repo/db/drizzle-schema";

import { PUBLIC_DEMO_DAILY_BUDGET_CENTS } from "../agent/budgets.ts";
import { publicDemoWorkspaceId } from "./public-demo-workspace.ts";

export const PUBLIC_DEMO_OUT_OF_BUDGET =
  "The demo's copilot has used up today's budget, which every visitor shares. It's back tomorrow; the records are still yours to explore.";

const dayStart = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/** Whether a workspace is the public demo and its visitors have spent the UTC day's budget; false for any other. */
export const publicDemoSpent = async (workspaceId: string, now = new Date()) => {
  if ((await publicDemoWorkspaceId()) !== workspaceId) {
    return false;
  }

  const [spent] = await db
    .select({ cents: sum(aiSpend.cents) })
    .from(aiSpend)
    .where(and(eq(aiSpend.workspaceId, workspaceId), gte(aiSpend.recordedAt, dayStart(now))));

  return Number(spent?.cents ?? 0) >= PUBLIC_DEMO_DAILY_BUDGET_CENTS;
};
