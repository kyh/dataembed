import { serveAgentCron } from "@repo/service/agent/cron";

export const GET = async (request: Request) => await serveAgentCron(request);

/** A run purges sessions that may take a while to stop (`agent/retire.ts`). */
export const maxDuration = 300;
