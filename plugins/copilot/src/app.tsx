import { definePluginApp } from "@repo/plugin-sdk/app";

import { manifest } from "./manifest";

/**
 * The dock loads on its first render, out of every page's bundle (O38): eve's client and the
 * markdown renderer are heavy, and the side panel starts closed.
 */
export default definePluginApp(manifest, {
  panels: {
    dock: {
      load: async () => {
        const { CopilotDock } = await import("./copilot-chat");
        return CopilotDock;
      },
    },
  },
});
