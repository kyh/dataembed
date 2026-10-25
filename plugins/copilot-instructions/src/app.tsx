import { definePluginApp } from "@repo/plugin-sdk/app";

import { manifest } from "./manifest";

/** No custom UI: the settings page renders the manifest's text setting. */
export default definePluginApp(manifest, {});
