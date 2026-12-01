import { definePluginApp } from "@repo/plugin-sdk/app";

import { ActivityPanel } from "./activity-panel.tsx";
import { GetStartedPanel } from "./get-started-panel.tsx";
import { manifest } from "./manifest.ts";
import { ObjectsPanel } from "./objects-panel.tsx";

/** The home page's sections, rendered with the page (core UI binds eagerly). */
export default definePluginApp(manifest, {
  panels: {
    activity: { Component: ActivityPanel },
    "get-started": { Component: GetStartedPanel },
    objects: { Component: ObjectsPanel },
  },
});
