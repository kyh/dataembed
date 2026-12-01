import { definePluginApp } from "@repo/plugin-sdk/app";

import { BoardView } from "./board/board-view.tsx";
import { manifest } from "./manifest.ts";

export default definePluginApp(manifest, {
  viewTypes: { board: { Component: BoardView } },
});
