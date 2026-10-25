import { definePluginServer } from "@repo/plugin-sdk/server";

import { findRecordsAction } from "./find-records/action";
import { findRecordsJob } from "./find-records/job";
import { manifest } from "./manifest";
import { NO_PROVIDER_MESSAGE, resolveProviders } from "./search/providers/resolve-providers";
import { webSearchAction } from "./web-search-action";

export default definePluginServer(manifest, (api) => {
  api.actions.register(findRecordsAction);
  api.actions.register(webSearchAction);
  api.jobs.register(findRecordsJob);

  // Ready with any provider key, or with a workspace model on the AI Gateway (gateway search).
  api.status.check(async ({ ctx }) => {
    const providers = await resolveProviders(ctx);
    return providers.length > 0 ? { ready: true } : { message: NO_PROVIDER_MESSAGE, ready: false };
  });
});
