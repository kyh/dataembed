import { clearOldActivityValues } from "@repo/service/activity/activity";
import { pruneFrames } from "@repo/service/bridge/relay";
import { serveCron } from "@repo/service/cron";

export const GET = async (request: Request) =>
  await serveCron(request, async () => ({
    cleared: await clearOldActivityValues(),
    framesPruned: await pruneFrames(),
  }));

/** Above the prune's own budget (`PRUNE_BUDGET_MS`), so a run ends on its own with room to answer. */
export const maxDuration = 300;
