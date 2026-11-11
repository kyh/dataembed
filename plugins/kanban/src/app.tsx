import { definePluginApp } from "@repo/plugin-sdk/app";

import { BoardView } from "./board/board-view";
import { manifest } from "./manifest";

export default definePluginApp(manifest, {
  viewTypes: { board: { Component: BoardView } },
});
