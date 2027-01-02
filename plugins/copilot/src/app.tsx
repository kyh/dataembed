import { definePluginApp } from "@repo/plugin-sdk/app";

import { manifest } from "./manifest.ts";

/** The dock loads on its first render, after the page's own code: the bar holds its place until then. */
export default definePluginApp(manifest, {
  panels: {
    dock: {
      load: async () => {
        const { CopilotDock } = await import("./copilot-dock.tsx");

        return CopilotDock;
      },
    },
  },
});
