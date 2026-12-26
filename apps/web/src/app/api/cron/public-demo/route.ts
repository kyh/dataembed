import { serveCron } from "@repo/service/cron";
import { refreshPublicDemo } from "@repo/service/demo/public-demo";

export const GET = async (request: Request) =>
  await serveCron(request, async () => ({ publicDemo: await refreshPublicDemo() }));

export const maxDuration = 120;
