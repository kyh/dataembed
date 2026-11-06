import { definePluginServer } from "@repo/plugin-sdk/server";

import { manifest } from "./manifest";
import { SALES } from "./sales";

export default definePluginServer(manifest, (api) => {
  api.templates.bind("sales", SALES);
});
