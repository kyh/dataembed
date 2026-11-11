import { definePluginServer } from "@repo/plugin-sdk/server";

import { manifest } from "./manifest";

export default definePluginServer(manifest, (api) => {
  api.instructions.contribute(({ ctx }) => Promise.resolve(ctx.settings.instructions));
});
