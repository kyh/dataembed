import { definePluginApp } from "@repo/plugin-sdk/app";

import { ChartView } from "./chart-view.tsx";
import { DocumentsView } from "./documents-view.tsx";
import { manifest } from "./manifest.ts";

export default definePluginApp(manifest, {
  viewTypes: {
    chart: { Component: ChartView },
    documents: { Component: DocumentsView },
    table: { Component: ({ Original }) => <Original /> },
  },
});
