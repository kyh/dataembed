import { definePluginServer } from "@repo/plugin-sdk/server";

import { workspaceInstructions } from "./instructions";
import { manifest } from "./manifest";

export default definePluginServer(manifest, (api) => {
  api.instructions.contribute(({ ctx }) => Promise.resolve(workspaceInstructions(ctx.settings)));
});
