import { definePluginApp } from "@repo/plugin-sdk/app";

import { manifest } from "./manifest";

/** The board loads on its first render, so dnd-kit stays out of the page's bundle (O38). */
export default definePluginApp(manifest, {
  viewTypes: {
    board: {
      load: async () => {
        const { BoardView } = await import("./board/board-view");
        return BoardView;
      },
    },
  },
});
