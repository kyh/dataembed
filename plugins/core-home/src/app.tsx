import { definePluginApp } from "@repo/plugin-sdk/app";

import { ActivityPanel } from "./activity-panel";
import { GetStartedPanel } from "./get-started-panel";
import { manifest } from "./manifest";
import { ObjectsPanel } from "./objects-panel";

/** The home page's sections, rendered with the page (core UI binds eagerly, O38). */
export default definePluginApp(manifest, {
  panels: {
    activity: { Component: ActivityPanel },
    "get-started": { Component: GetStartedPanel },
    objects: { Component: ObjectsPanel },
  },
});
