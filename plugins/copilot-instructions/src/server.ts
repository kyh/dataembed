import { definePluginServer } from "@repo/plugin-sdk/server";

import { manifest } from "./manifest.ts";

export default definePluginServer(manifest, {
  instructions: async ({ ctx }) => await Promise.resolve(ctx.settings.instructions),
});
