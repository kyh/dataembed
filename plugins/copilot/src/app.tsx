import { definePluginApp } from "@repo/plugin-sdk/app";

import { manifest } from "./manifest.ts";

/** The dock loads on its first render, out of every page's bundle: the column beside starts closed. */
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
