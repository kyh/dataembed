/**
 * Vercel Cron, daily (`vercel.json`): clears the values activity entries logged more than
 * `ACTIVITY_VALUES_KEPT_DAYS` ago, so customer data stays in its own database. Refused (401) to
 * any caller without the cron's bearer.
 */
import { clearOldActivityValues } from "@repo/service/crm/activity";
import { serveCron } from "@repo/service/cron";

export const GET = (request: Request) =>
  serveCron(request, async () => ({ cleared: await clearOldActivityValues() }));

/** Above the prune's own budget (`PRUNE_BUDGET_MS`), so a run ends on its own with room to answer. */
export const maxDuration = 300;
