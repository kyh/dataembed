/** The agent cron, called by Vercel Cron with CRON_SECRET's bearer (`serveAgentCron`). */
import { serveAgentCron } from "@repo/service/agent/cron";

export const GET = (request: Request) => serveAgentCron(request);

/** A run purges sessions that may take a while to stop (`agent/retire.ts`). */
export const maxDuration = 300;
