import { definePluginServer } from "@repo/plugin-sdk/server";

import { manifest } from "./manifest";

export default definePluginServer(manifest, {
  instructions: ({ ctx }) => Promise.resolve(ctx.settings.instructions),
});
