/**
 * Vercel Cron, daily (`vercel.json`): clears the values activity entries logged more than
 * `ACTIVITY_VALUES_KEPT_DAYS` ago, so customer data stays in its own database. Refused (401) to
 * any caller without the cron's bearer.
 */
import { clearOldActivityValues } from "@repo/service/crm/activity";
import { isCronCall } from "@repo/service/cron";

import { jsonError } from "@/orpc/http";

export const GET = async (request: Request) => {
  if (!isCronCall(request.headers.get("authorization"))) {
    return jsonError(401, "UNAUTHORIZED", "Only the scheduled job may call this.");
  }
  return Response.json({ cleared: await clearOldActivityValues() });
};

/** A run clears a bounded number of batches; leave room for a slow database. */
export const maxDuration = 300;
