import { definePluginServer } from "@repo/plugin-sdk/server";

import { manifest } from "./manifest.ts";
import { SALES } from "./sales.ts";

export default definePluginServer(manifest, { samples: { sales: SALES } });
